'use strict';
// Webhook da Kiwify: confirma a compra, identifica a oferta e libera o link de ativação.
// O leitor aceita variações de nomes de campos; o corpo bruto de cada evento fica em webhook_events
// para conferência quando a Kiwify enviar o primeiro evento real.
const crypto = require('node:crypto');
const config = require('./config');
const { now, randomToken, sha256, safeEqual, normPhone } = require('./util');

const PACOTES = {
  base: { nome: 'Encaixe Express', recursos: ['base'], preco: 12.90 },
  agenda: { nome: 'Encaixe Express + Agenda Completa', recursos: ['base', 'agenda'], preco: 14.89 },
  whatsapp: { nome: 'Encaixe Express + WhatsApp Automático', recursos: ['base', 'whatsapp'], preco: 14.89 },
  completo: { nome: 'Encaixe Express + Agenda Completa + WhatsApp Automático', recursos: ['base', 'agenda', 'whatsapp'], preco: 16.88 },
};

// Assinatura: a Kiwify envia ?signature=<HMAC do corpo bruto com o token do webhook>.
// Aceita HMAC-SHA1 (formato usado pela Kiwify) e HMAC-SHA256.
function verifySignature(rawBody, signature, token) {
  if (!token || !signature) return false;
  const sig = String(signature).toLowerCase();
  const h1 = crypto.createHmac('sha1', token).update(rawBody).digest('hex');
  const h256 = crypto.createHmac('sha256', token).update(rawBody).digest('hex');
  return safeEqual(sig, h1) || safeEqual(sig, h256);
}

const pick = (...vals) => vals.find((v) => v !== undefined && v !== null && v !== '');

function normalizeStatus(p) {
  const ev = String(pick(p.webhook_event_type, p.event, p.trigger, '') || '').toLowerCase();
  const st = String(pick(p.order_status, p.status, p.Order && p.Order.status, '') || '').toLowerCase();
  const s = st || ev;
  if (/refund|reembols/.test(s) || /refund|reembols/.test(ev)) return 'reembolsada';
  if (/charge.?back/.test(s) || /charge.?back/.test(ev)) return 'chargeback';
  if (/^paid$|approved|aprovad|order_approved|compra_aprovada|complete/.test(s)) return 'aprovada';
  if (/refused|recusad|rejected|canceled|cancelad/.test(s)) return 'recusada';
  if (/waiting|pending|pendente|processing|pix_created|billet_created|boleto|pix_gerado/.test(s)) return 'pendente';
  return 'desconhecido';
}

// Todos os identificadores que podem apontar a oferta comprada (código do checkout, ID da oferta, ID do produto).
function offerRefs(p) {
  const P = p.Product || p.product || {};
  const refs = [p.checkout_link, p.offer_id, p.offer && p.offer.id, P.offer_id, P.checkout_link, p.Offer && p.Offer.id,
    p.Subscription && p.Subscription.plan && p.Subscription.plan.id, P.product_id, P.id, p.product_id];
  const out = [];
  for (const r of refs) {
    if (r === undefined || r === null || r === '') continue;
    const s = String(r);
    out.push(s);
    // Aceita também o link completo: https://pay.kiwify.com.br/6uu9fod
    const m = s.match(/pay\.kiwify\.com\.br\/([A-Za-z0-9]+)/);
    if (m) out.push(m[1]);
  }
  return out;
}

function parsePayload(p) {
  const C = p.Customer || p.customer || {};
  return {
    orderId: pick(p.order_id, p.order_ref, p.id, p.Order && p.Order.id),
    status: normalizeStatus(p),
    refs: offerRefs(p),
    email: String(pick(C.email, p.email, '') || '').trim().toLowerCase(),
    name: pick(C.full_name, C.name, C.first_name, ''),
    phone: normPhone(pick(C.mobile, C.phone, C.mobile_phone, '')),
  };
}

function resolvePacote(refs) {
  for (const r of refs) if (config.OFERTAS[r] && PACOTES[config.OFERTAS[r]]) return { pacote: config.OFERTAS[r], ref: r };
  return { pacote: null, ref: refs[0] || null };
}

function makeKiwify(db, providers) {
  // Emite (ou renova) o token de ativação. Só o hash fica no banco.
  async function issueActivation(purchaseId) {
    const token = randomToken(32);
    await db.run('UPDATE purchases SET activation_hash = ?, activation_expires = ?, updated_at = ? WHERE id = ?',
      sha256(token), now() + config.ATIVACAO_VALIDADE_DIAS * 86400000, now(), purchaseId);
    return `${config.BASE_URL}/ativar/${token}`;
  }

  async function sendActivationEmail(purchase, link) {
    const pac = PACOTES[purchase.pacote];
    await providers.sendEmail(purchase.email, 'Seu acesso ao Encaixe Express está liberado',
      `Olá${purchase.customer_name ? ', ' + String(purchase.customer_name).split(' ')[0] : ''}!\n\n` +
      `Seu pagamento foi aprovado (${pac ? pac.nome : 'Encaixe Express'}).\n` +
      `Abra o link abaixo para criar o seu estúdio e entrar no painel:\n\n${link}\n\n` +
      `O link é pessoal e vale por ${config.ATIVACAO_VALIDADE_DIAS} dias. Se você já tem cadastro, ele adiciona o recurso ao seu perfil.`,
      { texto: 'Criar meu estúdio', url: link });
  }

  async function sendAddonEmail(purchase) {
    const pac = PACOTES[purchase.pacote];
    await providers.sendEmail(purchase.email, 'Recurso liberado no seu Encaixe Express',
      `Seu pagamento foi aprovado (${pac.nome}) e o recurso já está no seu painel.\n\n${config.BASE_URL}/app/entrar`,
      { texto: 'Abrir meu painel', url: `${config.BASE_URL}/app/entrar` });
  }

  // Processa um evento. Idempotente: o mesmo pedido + status é aplicado uma única vez.
  async function handleEvent(payload, rawBody) {
    const d = parsePayload(payload);
    if (!d.orderId) return { ok: false, motivo: 'evento sem order_id' };
    const eventKey = `${d.orderId}:${d.status}`;
    const exists = await db.one('SELECT id FROM webhook_events WHERE event_key = ?', eventKey);
    if (exists) return { ok: true, duplicado: true };

    const { pacote, ref } = resolvePacote(d.refs);
    let acao = 'nenhuma';
    let emailToSend = null;

    try { await db.tx(async () => {
      await db.run('INSERT INTO webhook_events (event_key, order_id, status, payload, received_at) VALUES (?,?,?,?,?)',
        eventKey, String(d.orderId), d.status, rawBody, now());
      let p = await db.one('SELECT * FROM purchases WHERE order_id = ?', String(d.orderId));
      const novoStatus = d.status === 'aprovada' && !pacote ? 'oferta_desconhecida' : d.status;
      if (novoStatus === 'desconhecido') { acao = 'status ignorado'; return; }
      if (!p) {
        await db.run(`INSERT INTO purchases (order_id, offer_ref, pacote, email, customer_name, customer_phone, status, created_at, updated_at)
                VALUES (?,?,?,?,?,?,?,?,?)`, String(d.orderId), ref, pacote, d.email, d.name, d.phone, novoStatus, now(), now());
        p = await db.one('SELECT * FROM purchases WHERE order_id = ?', String(d.orderId));
      } else {
        // Reembolso/chargeback são finais; um "pendente" atrasado não desfaz uma aprovação.
        if (['reembolsada', 'chargeback'].includes(p.status)) { acao = 'pedido já encerrado'; return; }
        if (p.status === 'aprovada' && novoStatus === 'pendente') { acao = 'pendente após aprovação ignorado'; return; }
        await db.run('UPDATE purchases SET status = ?, pacote = COALESCE(?, pacote), offer_ref = COALESCE(?, offer_ref), email = COALESCE(NULLIF(?, \'\'), email), updated_at = ? WHERE id = ?',
          novoStatus, pacote, ref, d.email, now(), p.id);
        p = await db.one('SELECT * FROM purchases WHERE id = ?', p.id);
      }
      acao = 'status ' + p.status;
      if (p.status === 'aprovada' && !p.professional_id) {
        // Profissional já cadastrada comprando de novo (mesmo e-mail de compra): vincula direto ao perfil.
        const prev = p.email ? await db.one(`SELECT professional_id FROM purchases WHERE email = ? AND professional_id IS NOT NULL
                                        AND id <> ? ORDER BY id LIMIT 1`, p.email, p.id) : null;
        if (prev) {
          await db.run('UPDATE purchases SET professional_id = ?, activated_at = ?, activation_hash = NULL, updated_at = ? WHERE id = ?', prev.professional_id, now(), now(), p.id);
          acao = 'vinculada ao perfil existente';
          emailToSend = { tipo: 'adicional', purchase: { ...p } };
        } else {
          const link = await issueActivation(p.id);
          acao = 'link de ativação emitido';
          emailToSend = { tipo: 'ativacao', purchase: { ...p }, link };
        }
      }
    }); } catch (e) {
      if (/UNIQUE constraint failed: webhook_events/.test(e.message)) return { ok: true, duplicado: true };
      throw e;
    }

    await db.run('UPDATE webhook_events SET result = ? WHERE event_key = ?', acao, eventKey);
    if (emailToSend && emailToSend.purchase.email) {
      try {
        if (emailToSend.tipo === 'ativacao') await sendActivationEmail(emailToSend.purchase, emailToSend.link);
        else await sendAddonEmail(emailToSend.purchase);
      } catch (e) { console.error('Falha ao enviar e-mail:', e.message); }
    }
    return { ok: true, acao, pacote, link: emailToSend && emailToSend.link };
  }

  // Pedido de reenvio pela tela "Ativar minha compra" (informando o e-mail da compra).
  async function resendByEmail(email, makeLoginLink) {
    email = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
    const pend = await db.all("SELECT * FROM purchases WHERE email = ? AND status = 'aprovada' AND professional_id IS NULL", email);
    for (const p of pend) await sendActivationEmail(p, await issueActivation(p.id));
    const linked = await db.one("SELECT professional_id FROM purchases WHERE email = ? AND professional_id IS NOT NULL LIMIT 1", email);
    if (linked && !pend.length) {
      const link = await makeLoginLink(linked.professional_id);
      await providers.sendEmail(email, 'Crie uma nova senha no Encaixe Express',
        `Toque no botão para entrar no seu painel e criar uma nova senha. Ele vale por 30 minutos.\n\n${link}\n\n` +
        `Se não foi você que pediu, é só ignorar este e-mail.`, { texto: 'Criar nova senha', url: link });
    }
  }

  return { handleEvent, issueActivation, resendByEmail, sendActivationEmail };
}

module.exports = { makeKiwify, verifySignature, parsePayload, PACOTES };
