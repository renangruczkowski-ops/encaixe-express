'use strict';
// Encaixe Express: servidor do sistema (API + páginas).
const path = require('node:path');
const config = require('./lib/config');
const U = require('./lib/util');
const { router, readBody, parseCookies, send, serveFile } = require('./lib/http');
const { normalizeAvailability, findFits, suggestStart, explainNoFit, describeAvailability } = require('./lib/match');
const { makeProviders } = require('./lib/providers');
const { makeKiwify, verifySignature, PACOTES } = require('./lib/kiwify');

const { HttpError, now } = U;
const SESSION_DAYS = 180;
const COOKIE = 'ee_s';

const MENSAGENS = [
  { id: 'convite', t: 'Convite para a fila', m: 'Oi, [nome]! Esse dia já está preenchido. Quer que eu te avise se abrir um encaixe para [serviço]? É só entrar pelo meu link: [link]' },
  { id: 'disp', t: 'Disponibilidade', m: 'Que dias e faixas de horário costumam funcionar para você? Assim eu só te chamo quando a vaga fizer sentido.' },
  { id: 'hoje', t: 'Vaga de hoje', m: 'Oi, [nome]! Abriu um horário hoje às [hora] para [serviço]. Você consegue vir?' },
  { id: 'outro', t: 'Vaga de outro dia', m: 'Oi, [nome]! Abriu um encaixe no dia [data], às [hora], para [serviço]. Quer ficar com esse horário?' },
  { id: 'conf', t: 'Confirmação', m: 'Combinado, [nome]. Vou te esperar [data] às [hora] para [serviço]. Se surgir algum imprevisto, me avisa por aqui.' },
  { id: 'prazo', t: 'Prazo de resposta', m: 'Vou segurar esse horário até [hora limite]. Se você puder vir, me confirma por aqui até lá.' },
  { id: 'preench', t: 'Vaga preenchida', m: 'Oi, [nome]! A vaga das [hora] já foi preenchida. Quer que eu te avise quando abrir outro encaixe?' },
  { id: 'sair', t: 'Encerramento', m: 'Combinado, [nome]. Tirei você da lista. Se quiser entrar de novo, é só me chamar.' },
];
const GUIA = [
  'Divulgue o link do seu estúdio. A cliente entra com nome e WhatsApp e pede um encaixe.',
  'Cadastre seus serviços com a duração real de cada um. É ela que decide se cabe na vaga.',
  'Uma cliente desmarcou? Abra “Encontrar encaixe”, informe a data e o intervalo livre.',
  'Toque na cliente sugerida, abra o WhatsApp com o convite pronto ou copie o texto.',
  'Quando ela aceitar, toque em “Confirmar vaga”. A vaga sai da busca e a cliente vê a confirmação.',
];

function createApp({ db, fetch: fetchFn } = {}) {
  const providers = makeProviders(db, { fetch: fetchFn });
  const kiwify = makeKiwify(db, providers);
  const r = router();

  // ---------- limite de tentativas (no banco: vale para todos os servidores) ----------
  async function limit(key, max, windowMs) {
    const t = now();
    const n = (await db.one('SELECT COUNT(*) AS n FROM rate_hits WHERE key = ? AND at > ?', key, t - windowMs)).n;
    if (n >= max) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.');
    await db.run('INSERT INTO rate_hits (key, at) VALUES (?,?)', key, t);
  }

  // ---------- sessão ----------
  async function getSession(req) {
    const tok = parseCookies(req.headers.cookie)[COOKIE];
    if (!tok) return null;
    const s = await db.one('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?', U.sha256(tok), now());
    return s || null;
  }
  function cookieHeader(token, maxAgeSec) {
    return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${config.COOKIE_SECURE ? '; Secure' : ''}`;
  }
  // Cria ou atualiza a sessão do aparelho. Retorna o header Set-Cookie (ou null se só atualizou).
  async function setSession(ctx, { professionalId, clientId }) {
    const s = ctx.session;
    if (s) {
      const pro = professionalId !== undefined ? professionalId : s.professional_id;
      const cli = clientId !== undefined ? clientId : s.client_id;
      await db.run('UPDATE sessions SET professional_id = ?, client_id = ? WHERE token_hash = ?', pro, cli, s.token_hash);
      ctx.session = { ...s, professional_id: pro, client_id: cli };
      return;
    }
    const token = U.randomToken(32);
    await db.run('INSERT INTO sessions (token_hash, professional_id, client_id, expires_at, created_at) VALUES (?,?,?,?,?)',
      U.sha256(token), professionalId || null, clientId || null, now() + SESSION_DAYS * 86400000, now());
    ctx.session = { token_hash: U.sha256(token), professional_id: professionalId || null, client_id: clientId || null };
    ctx.setCookie = cookieHeader(token, SESSION_DAYS * 86400);
  }

  // ---------- permissões ----------
  async function recursos(proId) {
    const rows = await db.all("SELECT DISTINCT pacote FROM purchases WHERE professional_id = ? AND status = 'aprovada' AND pacote IS NOT NULL", proId);
    const set = new Set();
    for (const row of rows) for (const f of (PACOTES[row.pacote] || { recursos: [] }).recursos) set.add(f);
    return set;
  }
  async function requirePro(ctx, feature = 'base') {
    const id = ctx.session && ctx.session.professional_id;
    if (!id) throw new HttpError(401, 'Entre como profissional para continuar.');
    const pro = await db.one('SELECT * FROM professionals WHERE id = ?', id);
    if (!pro) throw new HttpError(401, 'Entre como profissional para continuar.');
    const studio = await db.one('SELECT * FROM studios WHERE professional_id = ?', id);
    const feats = await recursos(id);
    if (feature && !feats.has(feature)) {
      const nomes = { base: 'Seu acesso está inativo. Fale com o suporte.', agenda: 'Este recurso faz parte do adicional Agenda Completa.', whatsapp: 'Este recurso faz parte do adicional WhatsApp Automático.' };
      throw new HttpError(403, nomes[feature] || 'Recurso não liberado.', { recurso: feature });
    }
    return { pro, studio, feats };
  }
  async function requireClient(ctx) {
    const id = ctx.session && ctx.session.client_id;
    if (!id) throw new HttpError(401, 'Entre com o seu WhatsApp para continuar.');
    const c = await db.one('SELECT * FROM clients WHERE id = ?', id);
    if (!c) throw new HttpError(401, 'Entre com o seu WhatsApp para continuar.');
    return c;
  }
  async function studioBySlug(slug) {
    const s = await db.one('SELECT * FROM studios WHERE slug = ?', String(slug || '').toLowerCase());
    if (!s) throw new HttpError(404, 'Estúdio não encontrado. Confira o link.');
    return s;
  }
  async function memberStudio(client, slug) {
    const s = await studioBySlug(slug);
    const m = await db.one('SELECT 1 FROM memberships WHERE client_id = ? AND studio_id = ?', client.id, s.id);
    if (!m) throw new HttpError(403, 'Você ainda não entrou neste estúdio. Abra o link do estúdio.');
    return s;
  }

  // ---------- helpers ----------
  const str = (v, max = 80) => String(v === undefined || v === null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, max);
  function phoneOrFail(v) {
    const p = U.normPhone(v);
    if (!p) throw new HttpError(400, 'Informe um WhatsApp válido com DDD, por exemplo (11) 98765-4321.');
    return p;
  }
  function nameOrFail(v, campo = 'seu nome') {
    const n = str(v, 80);
    if (n.length < 2) throw new HttpError(400, `Informe ${campo}.`);
    return n;
  }
  async function uniqueSlug(name) {
    const base = U.slugify(name);
    let slug = base, i = 2;
    while (await db.one('SELECT 1 FROM studios WHERE slug = ?', slug) || ['app', 'admin', 'api'].includes(slug)) slug = `${base}-${i++}`;
    return slug;
  }
  const studioLink = (s) => `${config.BASE_URL}/studio/${s.slug}`;
  const firstName = (n) => String(n || '').split(' ')[0];

  function publicRequest(row) {
    const av = typeof row.availability === 'string' ? JSON.parse(row.availability) : row.availability;
    return {
      id: row.id, status: row.status, criado_em: row.created_at, atualizado_em: row.updated_at,
      servico: row.service_name, duracao: row.duration_min, disponibilidade: av, disponibilidade_texto: describeAvailability(av),
      observacao: row.note || '', data: row.scheduled_date, inicio: row.scheduled_start !== null ? U.hhmm(row.scheduled_start) : null,
      motivo: row.closed_reason || null,
    };
  }
  const REQ_SELECT = `SELECT r.*, s.name AS service_name, s.duration_min, c.name AS client_name, c.phone AS client_phone
                      FROM requests r JOIN services s ON s.id = r.service_id JOIN clients c ON c.id = r.client_id`;
  function proRequest(row) {
    return { ...publicRequest(row), cliente: { id: row.client_id, nome: row.client_name, whatsapp: row.client_phone, whatsapp_fmt: U.fmtPhone(row.client_phone) }, origem: row.origem };
  }
  async function getStudioRequest(studioId, id) {
    const row = await db.one(`${REQ_SELECT} WHERE r.id = ? AND r.studio_id = ?`, Number(id), studioId);
    if (!row) throw new HttpError(404, 'Pedido não encontrado.');
    return row;
  }
  async function getStudioSlot(studioId, id) {
    const s = await db.one('SELECT * FROM slots WHERE id = ? AND studio_id = ?', Number(id), studioId);
    if (!s) throw new HttpError(404, 'Vaga não encontrada.');
    return s;
  }
  async function fitsForSlot(studio, slot) {
    const rows = await db.all(`${REQ_SELECT} WHERE r.studio_id = ? AND r.status IN ('pendente','convidada')`, studio.id);
    const margem = slot.margin_min || 0;
    const cands = rows.map((row) => ({ ...row, availability: JSON.parse(row.availability), need: row.duration_min + margem }));
    const invited = new Set((await db.all('SELECT request_id FROM invites WHERE slot_id = ? AND resultado IS NULL', slot.id)).map((x) => x.request_id));
    const declined = new Set((await db.all("SELECT request_id FROM invites WHERE slot_id = ? AND resultado = 'nao_pode'", slot.id)).map((x) => x.request_id));
    const fits = findFits(cands, slot).filter((c) => !declined.has(c.id));
    const fitIds = new Set(fits.map((c) => c.id));
    return {
      compativeis: fits.map((c, i) => ({
        posicao: i + 1, pedido: proRequest(c), sugestao: U.hhmm(c.sugestao), sugestao_fmt: U.fmtHora(c.sugestao),
        fim: U.hhmm(c.sugestao + c.duration_min), convidada_nesta_vaga: invited.has(c.id),
      })),
      nao_cabem: cands.filter((c) => !fitIds.has(c.id)).map((c) => ({
        pedido: proRequest(c),
        motivo: declined.has(c.id) ? 'Não pode dessa vez' : explainNoFit(c.availability, slot, c.need, c.duration_min),
      })),
    };
  }
  const needFor = (row, slot) => row.duration_min + (slot.margin_min || 0);
  function slotOut(s) {
    return { id: s.id, data: s.date, inicio: U.hhmm(s.start_min), fim: U.hhmm(s.end_min), margem: s.margin_min || 0, status: s.status };
  }

  // ---------- WhatsApp Automático ----------
  async function autoSend(studio, kind, refType, refId, refWhen, to, vars) {
    const feats = await recursos(studio.professional_id);
    if (!feats.has('whatsapp')) return { enviado: false, motivo: 'sem adicional' };
    const conn = await db.one('SELECT * FROM wa_connections WHERE studio_id = ?', studio.id);
    if (!conn) return { enviado: false, motivo: 'número comercial não conectado' };
    try {
      await db.run('INSERT INTO auto_messages (studio_id, kind, ref_type, ref_id, ref_when, status, created_at) VALUES (?,?,?,?,?,?,?)',
        studio.id, kind, refType, refId, refWhen, 'enviando', now());
    } catch (e) { return { enviado: false, motivo: 'já enviada' }; }
    const tpl = kind === 'confirmacao' ? conn.template_confirmacao : conn.template_lembrete;
    const texto = kind === 'confirmacao'
      ? `Oi, ${vars.nome}! Seu horário no ${studio.name} está confirmado: ${vars.data} às ${vars.hora}, ${vars.servico}.`
      : `Oi, ${vars.nome}! Lembrete do ${studio.name}: ${vars.data} às ${vars.hora}, ${vars.servico}.`;
    try {
      await providers.sendStudioTemplate(conn, U.decrypt, to, tpl, [vars.nome, vars.data, vars.hora, vars.servico, studio.name], texto);
      await db.run("UPDATE auto_messages SET status = 'enviada' WHERE kind = ? AND ref_type = ? AND ref_id = ? AND ref_when = ?", kind, refType, refId, refWhen);
      return { enviado: true };
    } catch (e) {
      await db.run("UPDATE auto_messages SET status = 'erro', detail = ? WHERE kind = ? AND ref_type = ? AND ref_id = ? AND ref_when = ?", e.message, kind, refType, refId, refWhen);
      return { enviado: false, motivo: e.message };
    }
  }

  // Lembretes automáticos às clientes. Chamado a cada minuto pelo servidor (e direto nos testes).
  async function runReminders(at = now()) {
    let enviados = 0;
    const studios = await db.all('SELECT st.* FROM studios st JOIN wa_connections w ON w.studio_id = st.id');
    for (const st of studios) {
      if (!(await recursos(st.professional_id)).has('whatsapp')) continue;
      const janela = st.lembrete_horas * 3600000;
      const confirmed = await db.all(`${REQ_SELECT} WHERE r.studio_id = ? AND r.status = 'confirmado'
        AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.request_id = r.id)`, st.id);
      for (const q of confirmed) {
        const when = U.localToEpoch(q.scheduled_date, q.scheduled_start);
        if (when > at && when - at <= janela) {
          const rr = await autoSend(st, 'lembrete', 'request', q.id, when, q.client_phone,
            { nome: firstName(q.client_name), data: U.dateBR(q.scheduled_date), hora: U.fmtHora(q.scheduled_start), servico: q.service_name.toLowerCase() });
          if (rr.enviado) enviados++;
        }
      }
      const appts = await db.all("SELECT * FROM appointments WHERE studio_id = ? AND status = 'marcado' AND client_phone IS NOT NULL", st.id);
      for (const a of appts) {
        const when = U.localToEpoch(a.date, a.start_min);
        if (when > at && when - at <= janela) {
          const rr = await autoSend(st, 'lembrete', 'appointment', a.id, when, a.client_phone,
            { nome: firstName(a.client_name), data: U.dateBR(a.date), hora: U.fmtHora(a.start_min), servico: a.service_name.toLowerCase() });
          if (rr.enviado) enviados++;
        }
      }
    }
    return enviados;
  }

  async function makeLoginLink(proId) {
    const token = U.randomToken(32);
    await db.run('INSERT INTO login_links (token_hash, professional_id, expires_at) VALUES (?,?,?)', U.sha256(token), proId, now() + 30 * 60000);
    return `${config.BASE_URL}/entrar/link/${token}`;
  }

  // =====================================================================
  // ROTAS PÚBLICAS
  // =====================================================================
  r.get('/api/saude', async () => { await db.one('SELECT 1 AS ok'); return { ok: true }; });
  r.get('/api/config', () => ({ simulacao: config.SIMULACAO, suporte: config.SUPORTE_WHATSAPP, base_url: config.BASE_URL }));

  const PW_MIN = { pro: 6, cli: 4 };
  function passwordOrFail(v, min) {
    const pw = String(v === undefined || v === null ? '' : v);
    if (pw.length < min) throw new HttpError(400, `Crie uma senha com pelo menos ${min} caracteres.`);
    if (pw.length > 100) throw new HttpError(400, 'Senha muito longa.');
    return pw;
  }

  // "Já tenho cadastro": WhatsApp + senha. Abre a conta de profissional e/ou de cliente desse número.
  r.post('/api/entrar', async (ctx) => {
    const phone = phoneOrFail(ctx.body.whatsapp);
    await limit('login-ip:' + ctx.ip, 60, 3600000);
    await limit('login-tel:' + phone, 10, 15 * 60000);
    const senha = String(ctx.body.senha || '');
    const pro = await db.one('SELECT id, password_hash FROM professionals WHERE phone = ?', phone);
    const cli = await db.one('SELECT id, password_hash FROM clients WHERE phone = ?', phone);
    if (!pro && !cli) throw new HttpError(404, 'Não encontramos cadastro com esse WhatsApp. Se você é cliente, abra o link do seu estúdio. Se é profissional, ative a sua compra.', { sem_cadastro: true });
    const proOk = !!pro && U.verifyPassword(senha, pro.password_hash);
    const cliOk = !!cli && U.verifyPassword(senha, cli.password_hash);
    if (!proOk && !cliOk) {
      if (!pro && cli && !cli.password_hash) throw new HttpError(401, 'Você ainda não criou uma senha. Abra o link do seu estúdio para criar.', { sem_senha: true });
      throw new HttpError(401, 'WhatsApp ou senha não conferem.');
    }
    ctx.session = null; // nova sessão para este número
    await setSession(ctx, { professionalId: proOk ? pro.id : null, clientId: cliOk ? cli.id : null });
    return { ok: true, profissional: proOk, cliente: cliOk };
  });

  // Esqueci minha senha. Profissional: link no e-mail da compra. Cliente: código gerado pelo estúdio.
  r.post('/api/senha/esqueci', async (ctx) => {
    const phone = phoneOrFail(ctx.body.whatsapp);
    await limit('esqueci-ip:' + ctx.ip, 10, 3600000);
    const pro = await db.one('SELECT id FROM professionals WHERE phone = ?', phone);
    if (pro) {
      const pur = await db.one('SELECT email FROM purchases WHERE professional_id = ? AND email IS NOT NULL ORDER BY id DESC LIMIT 1', pro.id);
      if (pur) {
        await limit('esqueci-tel:' + phone, 3, 3600000);
        const link = await makeLoginLink(pro.id);
        await providers.sendEmail(pur.email, 'Crie uma nova senha no Encaixe Express',
          `Toque no botão para entrar no seu painel e criar uma nova senha. Ele vale por 30 minutos.\n\n${link}\n\nSe não foi você que pediu, é só ignorar este e-mail.`,
          { texto: 'Criar nova senha', url: link });
        return { ok: true, tipo: 'email', email: U.maskEmail(pur.email) };
      }
    }
    if (await db.one('SELECT 1 FROM clients WHERE phone = ?', phone)) return { ok: true, tipo: 'estudio' };
    if (pro) return { ok: true, tipo: 'suporte' };
    throw new HttpError(404, 'Não encontramos cadastro com esse WhatsApp.');
  });

  // Cliente cria uma nova senha com o código que o estúdio gerou para ela.
  r.post('/api/senha/codigo', async (ctx) => {
    const phone = phoneOrFail(ctx.body.whatsapp);
    await limit('cod-ip:' + ctx.ip, 30, 3600000);
    const senha = passwordOrFail(ctx.body.senha, PW_MIN.cli);
    const code = String(ctx.body.codigo || '').replace(/\D/g, '');
    const cli = await db.one('SELECT id FROM clients WHERE phone = ?', phone);
    const row = await db.one("SELECT * FROM otp_codes WHERE phone = ? AND provider = 'estudio' AND used_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1", phone, now());
    if (!cli || !row || row.attempts >= 5) throw new HttpError(400, 'Código incorreto ou expirado. Peça um novo ao estúdio.');
    await db.run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
    if (!U.safeEqual(row.code_hash, U.sha256(phone + ':' + code))) throw new HttpError(400, 'Código incorreto. Confira e tente de novo.');
    await db.run('UPDATE otp_codes SET used_at = ? WHERE id = ?', now(), row.id);
    await db.run('UPDATE clients SET password_hash = ?, verified_at = COALESCE(verified_at, ?) WHERE id = ?', U.hashPassword(senha), now(), cli.id);
    ctx.session = null;
    await setSession(ctx, { clientId: cli.id });
    return { ok: true };
  });

  // Troca de senha de quem já está dentro (profissional e/ou cliente desta sessão).
  r.post('/api/conta/senha', async (ctx) => {
    const s = ctx.session;
    if (!s || (!s.professional_id && !s.client_id)) throw new HttpError(401, 'Entre na sua conta para trocar a senha.');
    const senha = passwordOrFail(ctx.body.senha, s.professional_id ? PW_MIN.pro : PW_MIN.cli);
    const h = U.hashPassword(senha);
    if (s.professional_id) await db.run('UPDATE professionals SET password_hash = ? WHERE id = ?', h, s.professional_id);
    if (s.client_id) await db.run('UPDATE clients SET password_hash = ? WHERE id = ?', h, s.client_id);
    return { ok: true };
  });

  r.post('/api/sair', async (ctx) => {
    if (ctx.session) await db.run('DELETE FROM sessions WHERE token_hash = ?', ctx.session.token_hash);
    ctx.setCookie = cookieHeader('', 0);
    return { ok: true };
  });

  r.get('/api/eu', async (ctx) => {
    const s = ctx.session;
    const out = { profissional: null, cliente: null };
    if (s && s.professional_id) {
      const p = await db.one('SELECT * FROM professionals WHERE id = ?', s.professional_id);
      const st = await db.one('SELECT * FROM studios WHERE professional_id = ?', s.professional_id);
      if (p) out.profissional = { nome: p.name, estudio: st ? st.name : null, slug: st ? st.slug : null };
    }
    if (s && s.client_id) {
      const c = await db.one('SELECT * FROM clients WHERE id = ?', s.client_id);
      if (c) {
        out.cliente = {
          nome: c.name, whatsapp_fmt: U.fmtPhone(c.phone),
          estudios: (await db.all(`SELECT st.name AS nome, st.slug, p.name AS profissional FROM memberships m JOIN studios st ON st.id = m.studio_id
                            JOIN professionals p ON p.id = st.professional_id WHERE m.client_id = ? ORDER BY m.created_at`, c.id))
            .map((x) => ({ ...x, profissional: firstName(x.profissional) })),
        };
      }
    }
    return out;
  });

  // ---------- ativação da compra ----------
  async function purchaseByToken(token) {
    const p = await db.one('SELECT * FROM purchases WHERE activation_hash = ?', U.sha256(String(token || '')));
    if (!p) throw new HttpError(404, 'Link de ativação inválido. Peça um novo em “Ativar minha compra”.');
    return p;
  }
  r.get('/api/ativacao/:token', async (ctx) => {
    const p = await purchaseByToken(ctx.params.token);
    const pac = PACOTES[p.pacote];
    const base = { pacote: pac ? pac.nome : null, recursos: pac ? pac.recursos : [], email: U.maskEmail(p.email), nome_compra: p.customer_name || '' };
    if (p.status !== 'aprovada') return { ...base, estado: 'indisponivel', mensagem: p.status === 'pendente' ? 'O pagamento ainda não foi aprovado.' : 'Esta compra não está ativa.' };
    if (p.activated_at) return { ...base, estado: 'usado' };
    if (p.activation_expires < now()) return { ...base, estado: 'expirado' };
    const logged = ctx.session && ctx.session.professional_id ? await db.one('SELECT name FROM professionals WHERE id = ?', ctx.session.professional_id) : null;
    return { ...base, estado: 'pronto', conta_atual: logged ? { nome: logged.name } : null };
  });

  r.post('/api/ativacao/:token', async (ctx) => {
    await limit('ativ-ip:' + ctx.ip, 30, 3600000);
    const tokenHash = U.sha256(String(ctx.params.token || ''));
    const b = ctx.body;
    // 1) Já logada como profissional: vincula a compra ao perfil atual.
    // 2) WhatsApp já cadastrado como profissional: exige o código de acesso e vincula ao perfil existente.
    // 3) Senão: cria perfil + estúdio.
    let existingProId = null;
    if (b.usar_conta_atual && ctx.session && ctx.session.professional_id) existingProId = ctx.session.professional_id;
    let phone = null, nome = null, estudio = null, senhaNova = null;
    if (!existingProId) {
      nome = nameOrFail(b.nome, 'o seu nome completo');
      phone = phoneOrFail(b.whatsapp);
      const known = await db.one('SELECT id, password_hash FROM professionals WHERE phone = ?', phone);
      if (known) {
        if (!b.senha_atual) throw new HttpError(409, 'Este WhatsApp já tem um estúdio. Digite a senha dele para juntar esta compra ao seu perfil.', { precisa_senha: true });
        await limit('ativ-tel:' + phone, 10, 15 * 60000);
        if (!U.verifyPassword(b.senha_atual, known.password_hash)) throw new HttpError(401, 'Senha incorreta.', { precisa_senha: true });
        existingProId = known.id;
      } else {
        estudio = nameOrFail(b.estudio, 'o nome do estúdio');
        senhaNova = passwordOrFail(b.senha, PW_MIN.pro);
      }
    }
    const result = await db.tx(async () => {
      const p = await db.one('SELECT * FROM purchases WHERE activation_hash = ?', tokenHash);
      if (!p) throw new HttpError(404, 'Link de ativação inválido.');
      if (p.status !== 'aprovada') throw new HttpError(403, 'Esta compra não está aprovada.');
      if (p.activated_at) throw new HttpError(409, 'Este link já foi usado. Entre com o seu WhatsApp e senha.', { usado: true });
      if (p.activation_expires < now()) throw new HttpError(410, 'Este link expirou. Peça um novo em “Ativar minha compra”.');
      let proId = existingProId;
      if (!proId) {
        const ins = await db.run('INSERT INTO professionals (name, phone, password_hash, created_at) VALUES (?,?,?,?)', nome, phone, U.hashPassword(senhaNova), now());
        proId = Number(ins.lastInsertRowid);
        await db.run('INSERT INTO studios (professional_id, name, slug, created_at) VALUES (?,?,?,?)', proId, estudio, await uniqueSlug(estudio), now());
      }
      await db.run('UPDATE purchases SET professional_id = ?, activated_at = ?, updated_at = ? WHERE id = ?', proId, now(), now(), p.id);
      return { proId, novo: !existingProId };
    });
    await setSession(ctx, { professionalId: result.proId });
    const st = await db.one('SELECT * FROM studios WHERE professional_id = ?', result.proId);
    return { ok: true, novo: result.novo, estudio: { nome: st.name, slug: st.slug, link: studioLink(st) } };
  });

  r.post('/api/acesso-por-email', async (ctx) => {
    await limit('email-ip:' + ctx.ip, 10, 3600000);
    await kiwify.resendByEmail(ctx.body.email, makeLoginLink);
    return { ok: true, mensagem: 'Se houver uma compra aprovada com esse e-mail, enviamos o link de acesso para ele.' };
  });

  // ---------- webhook da Kiwify ----------
  r.post('/api/webhooks/kiwify', async (ctx) => {
    if (!verifySignature(ctx.raw, ctx.query.get('signature'), config.KIWIFY_WEBHOOK_TOKEN)) throw new HttpError(401, 'assinatura inválida');
    let payload;
    try { payload = JSON.parse(ctx.raw.toString('utf8')); } catch { throw new HttpError(400, 'JSON inválido'); }
    const { link, ...out } = await kiwify.handleEvent(payload, ctx.raw.toString('utf8'));
    if (!config.SIMULACAO) console.log(`Kiwify: pedido ${String(payload.order_id || '?').slice(0, 40)} → ${out.duplicado ? 'evento repetido' : out.acao || 'ok'}${out.pacote ? ' (' + out.pacote + ')' : ''}`);
    return out;
  });

  // ---------- estúdio público e entrada da cliente ----------
  r.get('/api/estudios/:slug', async (ctx) => {
    const st = await studioBySlug(ctx.params.slug);
    const p = await db.one('SELECT name FROM professionals WHERE id = ?', st.professional_id);
    const cli = ctx.session && ctx.session.client_id ? await db.one('SELECT id, name FROM clients WHERE id = ?', ctx.session.client_id) : null;
    const membro = cli ? !!await db.one('SELECT 1 FROM memberships WHERE client_id = ? AND studio_id = ?', cli.id, st.id) : false;
    return {
      nome: st.name, slug: st.slug, profissional: p.name, ativo: (await recursos(st.professional_id)).has('base'),
      sessao_cliente: cli ? { nome: cli.name, membro } : null,
    };
  });

  // Cadastro/entrada da cliente pelo link do estúdio: nome + WhatsApp + senha.
  // Se o WhatsApp já tem cadastro, basta a senha (o nome é ignorado).
  r.post('/api/estudios/:slug/cliente', async (ctx) => {
    const st = await studioBySlug(ctx.params.slug);
    const phone = phoneOrFail(ctx.body.whatsapp);
    await limit('cli-ip:' + ctx.ip, 40, 3600000);
    const existing = await db.one('SELECT * FROM clients WHERE phone = ?', phone);
    if (existing && existing.password_hash) {
      await limit('cli-tel:' + phone, 10, 15 * 60000);
      if (!ctx.body.senha) throw new HttpError(409, 'Este WhatsApp já tem cadastro. Digite a sua senha.', { ja_cadastrada: true, nome: firstName(existing.name) });
      if (!U.verifyPassword(ctx.body.senha, existing.password_hash)) throw new HttpError(401, 'Senha incorreta.', { ja_cadastrada: true, nome: firstName(existing.name) });
    }
    const nome = existing ? existing.name : nameOrFail(ctx.body.nome);
    const novaSenha = existing && existing.password_hash ? null : passwordOrFail(ctx.body.senha, PW_MIN.cli);
    const clientId = await db.tx(async () => {
      let id;
      if (!existing) {
        id = Number((await db.run('INSERT INTO clients (name, phone, password_hash, verified_at, created_at) VALUES (?,?,?,?,?)', nome, phone, U.hashPassword(novaSenha), now(), now())).lastInsertRowid);
      } else {
        id = existing.id;
        if (novaSenha) await db.run('UPDATE clients SET password_hash = ?, verified_at = COALESCE(verified_at, ?) WHERE id = ?', U.hashPassword(novaSenha), now(), id);
      }
      await db.run('INSERT INTO memberships (client_id, studio_id, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', id, st.id, now());
      return id;
    });
    await setSession(ctx, { clientId });
    return { ok: true, slug: st.slug, nome: firstName(nome) };
  });

  // Cliente já identificada entrando em mais um estúdio.
  r.post('/api/estudios/:slug/entrar', async (ctx) => {
    const c = await requireClient(ctx);
    const st = await studioBySlug(ctx.params.slug);
    await db.run('INSERT INTO memberships (client_id, studio_id, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', c.id, st.id, now());
    return { ok: true, slug: st.slug };
  });

  // =====================================================================
  // ÁREA DA CLIENTE
  // =====================================================================
  r.get('/api/cliente/estudios/:slug', async (ctx) => {
    const c = await requireClient(ctx);
    const st = await memberStudio(c, ctx.params.slug);
    const p = await db.one('SELECT name FROM professionals WHERE id = ?', st.professional_id);
    return {
      cliente: { nome: c.name, whatsapp_fmt: U.fmtPhone(c.phone) },
      estudio: { nome: st.name, slug: st.slug, profissional: p.name, ativo: (await recursos(st.professional_id)).has('base') },
      servicos: await db.all('SELECT id, name AS nome, duration_min AS duracao FROM services WHERE studio_id = ? AND active = 1 ORDER BY name', st.id),
      pedidos: (await db.all(`${REQ_SELECT} WHERE r.studio_id = ? AND r.client_id = ? ORDER BY r.created_at DESC`, st.id, c.id)).map(publicRequest),
    };
  });

  r.post('/api/cliente/estudios/:slug/pedidos', async (ctx) => {
    const c = await requireClient(ctx);
    const st = await memberStudio(c, ctx.params.slug);
    if (!(await recursos(st.professional_id)).has('base')) throw new HttpError(403, 'Este estúdio não está recebendo pedidos no momento.');
    const svc = await db.one('SELECT * FROM services WHERE id = ? AND studio_id = ? AND active = 1', Number(ctx.body.servico_id), st.id);
    if (!svc) throw new HttpError(400, 'Escolha um serviço da lista.');
    const av = normalizeAvailability(ctx.body.disponibilidade);
    if (av.error) throw new HttpError(400, av.error);
    const open = (await db.one("SELECT COUNT(*) AS n FROM requests WHERE studio_id = ? AND client_id = ? AND status IN ('pendente','convidada')", st.id, c.id)).n;
    if (open >= 3) throw new HttpError(400, 'Você já tem 3 pedidos abertos neste estúdio.');
    const t = now();
    const ins = await db.run('INSERT INTO requests (studio_id, client_id, service_id, availability, note, status, origem, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
      st.id, c.id, svc.id, JSON.stringify(av.value), str(ctx.body.observacao, 200), 'pendente', 'cliente', t, t);
    return { ok: true, id: Number(ins.lastInsertRowid) };
  });

  // LGPD: a cliente apaga os dados pessoais. Os pedidos abertos são encerrados; o histórico do estúdio fica sem nome e sem WhatsApp.
  r.post('/api/cliente/excluir-conta', async (ctx) => {
    const c = await requireClient(ctx);
    await limit('excluir:' + c.id, 5, 15 * 60000);
    if (!U.verifyPassword(ctx.body.senha, c.password_hash)) throw new HttpError(401, 'Senha incorreta.');
    await db.tx(async () => {
      await db.run("UPDATE requests SET status = 'encerrado', closed_reason = 'A cliente excluiu a conta', updated_at = ? WHERE client_id = ? AND status IN ('pendente','convidada')", now(), c.id);
      await db.run("UPDATE requests SET note = NULL WHERE client_id = ?", c.id);
      await db.run("UPDATE clients SET name = 'Cliente removida', phone = ?, password_hash = NULL, verified_at = NULL WHERE id = ?", 'x' + c.id + '-' + U.randomToken(4), c.id);
      await db.run('DELETE FROM memberships WHERE client_id = ?', c.id);
      await db.run('UPDATE sessions SET client_id = NULL WHERE client_id = ?', c.id);
      await db.run("DELETE FROM otp_codes WHERE phone = ?", c.phone);
    });
    return { ok: true };
  });

  r.post('/api/cliente/pedidos/:id/cancelar', async (ctx) => {
    const c = await requireClient(ctx);
    const row = await db.one('SELECT * FROM requests WHERE id = ? AND client_id = ?', Number(ctx.params.id), c.id);
    if (!row) throw new HttpError(404, 'Pedido não encontrado.');
    if (!['pendente', 'convidada'].includes(row.status)) throw new HttpError(409, 'Esse pedido não pode mais ser cancelado por aqui. Fale com o estúdio.');
    await db.run("UPDATE requests SET status = 'encerrado', closed_reason = 'Cancelado pela cliente', updated_at = ? WHERE id = ?", now(), row.id);
    return { ok: true };
  });

  // =====================================================================
  // PAINEL DA PROFISSIONAL
  // =====================================================================
  r.get('/api/pro/painel', async (ctx) => {
    const { pro, studio, feats } = await requirePro(ctx, null);
    const compras = (await db.all("SELECT pacote, status, created_at FROM purchases WHERE professional_id = ? ORDER BY created_at", pro.id))
      .map((p) => ({ pacote: PACOTES[p.pacote] ? PACOTES[p.pacote].nome : p.pacote, status: p.status, data: p.created_at }));
    const out = {
      profissional: { nome: pro.name, whatsapp_fmt: U.fmtPhone(pro.phone) },
      estudio: { nome: studio.name, slug: studio.slug, link: studioLink(studio), lembrete_horas: studio.lembrete_horas },
      recursos: [...feats], ativo: feats.has('base'), compras,
    };
    if (!feats.has('base')) return out;
    const counts = Object.fromEntries((await db.all('SELECT status, COUNT(*) AS n FROM requests WHERE studio_id = ? GROUP BY status', studio.id)).map((x) => [x.status, x.n]));
    out.contagem = { pendentes: (counts.pendente || 0) + (counts.convidada || 0), confirmados: counts.confirmado || 0,
      convites: (await db.one('SELECT COUNT(*) AS n FROM invites i JOIN requests r ON r.id = i.request_id WHERE r.studio_id = ?', studio.id)).n, clientes: (await db.one('SELECT COUNT(*) AS n FROM memberships WHERE studio_id = ?', studio.id)).n,
      servicos: (await db.one('SELECT COUNT(*) AS n FROM services WHERE studio_id = ? AND active = 1', studio.id)).n };
    out.pendentes = (await db.all(`${REQ_SELECT} WHERE r.studio_id = ? AND r.status IN ('pendente','convidada') ORDER BY r.created_at LIMIT 5`, studio.id)).map(proRequest);
    out.confirmados = (await db.all(`${REQ_SELECT} WHERE r.studio_id = ? AND r.status = 'confirmado' AND r.scheduled_date >= ? ORDER BY r.scheduled_date, r.scheduled_start LIMIT 10`, studio.id, U.todayLocal())).map(proRequest);
    out.vagas_abertas = (await db.all("SELECT * FROM slots WHERE studio_id = ? AND status = 'aberta' AND date >= ? ORDER BY date, start_min", studio.id, U.todayLocal())).map(slotOut);
    if (feats.has('agenda')) {
      const hoje = U.todayLocal();
      out.lembretes = (await db.all("SELECT * FROM appointments WHERE studio_id = ? AND status = 'marcado' AND date IN (?, ?) ORDER BY date, start_min", studio.id, hoje, U.addDays(hoje, 1))).map(apptOut);
    }
    return out;
  });

  r.patch('/api/pro/estudio', async (ctx) => {
    const { studio, feats } = await requirePro(ctx);
    if (ctx.body.nome !== undefined) await db.run('UPDATE studios SET name = ? WHERE id = ?', nameOrFail(ctx.body.nome, 'o nome do estúdio'), studio.id);
    if (ctx.body.lembrete_horas !== undefined) {
      if (!feats.has('whatsapp')) throw new HttpError(403, 'Este recurso faz parte do adicional WhatsApp Automático.');
      const h = Number(ctx.body.lembrete_horas);
      if (![2, 3, 6, 12, 24, 48].includes(h)) throw new HttpError(400, 'Escolha 2, 3, 6, 12, 24 ou 48 horas.');
      await db.run('UPDATE studios SET lembrete_horas = ? WHERE id = ?', h, studio.id);
    }
    return { ok: true };
  });

  r.get('/api/pro/mensagens', async (ctx) => { await requirePro(ctx); return { mensagens: MENSAGENS, guia: GUIA }; });

  // ---------- serviços ----------
  r.get('/api/pro/servicos', async (ctx) => {
    const { studio } = await requirePro(ctx);
    return { servicos: await db.all('SELECT id, name AS nome, duration_min AS duracao FROM services WHERE studio_id = ? AND active = 1 ORDER BY name', studio.id) };
  });
  function durationOrFail(v) {
    const d = Number(v);
    if (!Number.isInteger(d) || d < 5 || d > 600) throw new HttpError(400, 'Informe a duração em minutos (entre 5 e 600).');
    return d;
  }
  r.post('/api/pro/servicos', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const nome = nameOrFail(ctx.body.nome, 'o nome do serviço');
    const ins = await db.run('INSERT INTO services (studio_id, name, duration_min, created_at) VALUES (?,?,?,?)', studio.id, nome, durationOrFail(ctx.body.duracao), now());
    return { ok: true, id: Number(ins.lastInsertRowid) };
  });
  r.patch('/api/pro/servicos/:id', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const s = await db.one('SELECT * FROM services WHERE id = ? AND studio_id = ? AND active = 1', Number(ctx.params.id), studio.id);
    if (!s) throw new HttpError(404, 'Serviço não encontrado.');
    await db.run('UPDATE services SET name = ?, duration_min = ? WHERE id = ?',
      ctx.body.nome !== undefined ? nameOrFail(ctx.body.nome, 'o nome do serviço') : s.name,
      ctx.body.duracao !== undefined ? durationOrFail(ctx.body.duracao) : s.duration_min, s.id);
    return { ok: true };
  });
  r.del('/api/pro/servicos/:id', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const res = await db.run('UPDATE services SET active = 0 WHERE id = ? AND studio_id = ?', Number(ctx.params.id), studio.id);
    if (!res.changes) throw new HttpError(404, 'Serviço não encontrado.');
    return { ok: true };
  });

  // ---------- lista de espera ----------
  // Cliente esqueceu a senha: o estúdio gera um código (vale 24 h) e manda pelo próprio WhatsApp.
  r.post('/api/pro/clientes/:id/codigo', async (ctx) => {
    const { studio } = await requirePro(ctx);
    await limit('gerar-cod:' + studio.id, 30, 3600000);
    const c = await db.one(`SELECT c.* FROM clients c WHERE c.id = ? AND (
        EXISTS (SELECT 1 FROM memberships m WHERE m.client_id = c.id AND m.studio_id = ?)
        OR EXISTS (SELECT 1 FROM requests r WHERE r.client_id = c.id AND r.studio_id = ?))`, Number(ctx.params.id), studio.id, studio.id);
    if (!c) throw new HttpError(404, 'Cliente não encontrada.');
    const code = String(require('node:crypto').randomInt(0, 1000000)).padStart(6, '0');
    await db.run("UPDATE otp_codes SET used_at = ? WHERE phone = ? AND provider = 'estudio' AND used_at IS NULL", now(), c.phone);
    await db.run("INSERT INTO otp_codes (phone, code_hash, provider, expires_at, created_at) VALUES (?,?,'estudio',?,?)", c.phone, U.sha256(c.phone + ':' + code), now() + 86400000, now());
    const texto = `Oi, ${firstName(c.name)}! Seu código para criar uma nova senha no ${studio.name} é ${code}. ` +
      `Abra ${config.BASE_URL}/app/entrar, toque em "Esqueci minha senha" e use este código. Ele vale por 24 horas.`;
    return { ok: true, codigo: code, mensagem: texto, whatsapp_link: `https://wa.me/${c.phone}?text=${encodeURIComponent(texto)}` };
  });

  r.get('/api/pro/lista', async (ctx) => {
    const { studio } = await requirePro(ctx);
    return { pedidos: (await db.all(`${REQ_SELECT} WHERE r.studio_id = ? AND r.status IN ('pendente','convidada') ORDER BY r.created_at, r.id`, studio.id)).map(proRequest) };
  });
  // Profissional anota um pedido que chegou por fora (ex.: conversa no WhatsApp).
  r.post('/api/pro/lista', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const nome = nameOrFail(ctx.body.nome, 'o nome da cliente');
    const phone = phoneOrFail(ctx.body.whatsapp);
    const svc = await db.one('SELECT * FROM services WHERE id = ? AND studio_id = ? AND active = 1', Number(ctx.body.servico_id), studio.id);
    if (!svc) throw new HttpError(400, 'Escolha um serviço.');
    const av = normalizeAvailability(ctx.body.disponibilidade);
    if (av.error) throw new HttpError(400, av.error);
    const id = await db.tx(async () => {
      let c = await db.one('SELECT id FROM clients WHERE phone = ?', phone);
      if (!c) c = { id: Number((await db.run('INSERT INTO clients (name, phone, created_at) VALUES (?,?,?)', nome, phone, now())).lastInsertRowid) };
      await db.run('INSERT INTO memberships (client_id, studio_id, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', c.id, studio.id, now());
      const t = now();
      return Number((await db.run("INSERT INTO requests (studio_id, client_id, service_id, availability, note, status, origem, created_at, updated_at) VALUES (?,?,?,?,?,'pendente','profissional',?,?)",
        studio.id, c.id, svc.id, JSON.stringify(av.value), str(ctx.body.observacao, 200), t, t)).lastInsertRowid);
    });
    return { ok: true, id };
  });

  r.post('/api/pro/pedidos/:id/recusar', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const row = await getStudioRequest(studio.id, ctx.params.id);
    if (!['pendente', 'convidada'].includes(row.status)) throw new HttpError(409, 'Esse pedido já foi finalizado.');
    await db.run("UPDATE requests SET status = 'recusado', closed_reason = ?, updated_at = ? WHERE id = ?", str(ctx.body.motivo, 140) || 'Recusado pelo estúdio', now(), row.id);
    return { ok: true };
  });
  r.post('/api/pro/pedidos/:id/encerrar', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const row = await getStudioRequest(studio.id, ctx.params.id);
    if (!['pendente', 'convidada'].includes(row.status)) throw new HttpError(409, 'Esse pedido já foi finalizado.');
    await db.run("UPDATE requests SET status = 'encerrado', closed_reason = ?, updated_at = ? WHERE id = ?", str(ctx.body.motivo, 140) || 'Encerrado pelo estúdio', now(), row.id);
    return { ok: true };
  });

  // ---------- encontrar encaixe ----------
  r.post('/api/pro/vagas', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const { data, inicio, fim } = ctx.body;
    const a = U.toMin(inicio), b = U.toMin(fim);
    const margem = ctx.body.margem === undefined ? 0 : Number(ctx.body.margem);
    if (!Number.isInteger(margem) || margem < 0 || margem > 60) throw new HttpError(400, 'Margem inválida.');
    if (!U.isDate(data)) throw new HttpError(400, 'Informe a data da vaga.');
    if (a === null || b === null || b <= a) throw new HttpError(400, 'O horário final precisa ser depois do inicial.');
    if (data < U.addDays(U.todayLocal(), -1)) throw new HttpError(400, 'Essa data já passou.');
    let slot = await db.one("SELECT * FROM slots WHERE studio_id = ? AND date = ? AND start_min = ? AND end_min = ? AND status = 'aberta'", studio.id, data, a, b);
    if (slot && slot.margin_min !== margem) { await db.run('UPDATE slots SET margin_min = ? WHERE id = ?', margem, slot.id); slot.margin_min = margem; }
    if (!slot) {
      const id = Number((await db.run('INSERT INTO slots (studio_id, date, start_min, end_min, margin_min, created_at) VALUES (?,?,?,?,?,?)', studio.id, data, a, b, margem, now())).lastInsertRowid);
      slot = await db.one('SELECT * FROM slots WHERE id = ?', id);
    }
    return { vaga: slotOut(slot), ...await fitsForSlot(studio, slot) };
  });
  r.get('/api/pro/vagas/:id', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const slot = await getStudioSlot(studio.id, ctx.params.id);
    const conf = await db.one(`${REQ_SELECT} WHERE r.slot_id = ? AND r.status = 'confirmado'`, slot.id);
    const f = slot.status === 'aberta' ? await fitsForSlot(studio, slot) : { compativeis: [], nao_cabem: [] };
    return { vaga: slotOut(slot), ...f, confirmado: conf ? proRequest(conf) : null };
  });
  r.post('/api/pro/vagas/:id/cancelar', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const slot = await getStudioSlot(studio.id, ctx.params.id);
    if (slot.status !== 'aberta') throw new HttpError(409, 'Essa vaga não está mais aberta.');
    await db.tx(async () => {
      await db.run("UPDATE slots SET status = 'cancelada' WHERE id = ?", slot.id);
      await db.run(`UPDATE requests SET status = 'pendente', updated_at = ? WHERE status = 'convidada' AND id IN
              (SELECT request_id FROM invites WHERE slot_id = ? AND resultado IS NULL)`, now(), slot.id);
    });
    return { ok: true };
  });

  // Registrar convite enviado (WhatsApp ou texto copiado)
  r.post('/api/pro/pedidos/:id/convite', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const row = await getStudioRequest(studio.id, ctx.params.id);
    const slot = await getStudioSlot(studio.id, ctx.body.vaga_id);
    if (slot.status !== 'aberta') throw new HttpError(409, 'Essa vaga já foi preenchida.');
    if (!['pendente', 'convidada'].includes(row.status)) throw new HttpError(409, 'Esse pedido já foi finalizado.');
    const start = suggestStart(JSON.parse(row.availability), slot, needFor(row, slot));
    if (start === null) throw new HttpError(409, 'Essa cliente não cabe nessa vaga.');
    await db.tx(async () => {
      await db.run('INSERT INTO invites (request_id, slot_id, start_min, canal, created_at) VALUES (?,?,?,?,?)', row.id, slot.id, start, ctx.body.canal === 'copia' ? 'copia' : 'whatsapp', now());
      await db.run("UPDATE requests SET status = 'convidada', updated_at = ? WHERE id = ?", now(), row.id);
    });
    return { ok: true };
  });
  // A cliente não pode nesse horário: volta para a fila
  r.post('/api/pro/pedidos/:id/nao-pode', async (ctx) => {
    const { studio } = await requirePro(ctx);
    const row = await getStudioRequest(studio.id, ctx.params.id);
    const slot = await getStudioSlot(studio.id, ctx.body.vaga_id);
    if (!['pendente', 'convidada'].includes(row.status)) throw new HttpError(409, 'Esse pedido já foi finalizado.');
    await db.tx(async () => {
      const inv = await db.one('SELECT id FROM invites WHERE request_id = ? AND slot_id = ? AND resultado IS NULL ORDER BY id DESC LIMIT 1', row.id, slot.id);
      if (inv) await db.run("UPDATE invites SET resultado = 'nao_pode' WHERE id = ?", inv.id);
      else await db.run("INSERT INTO invites (request_id, slot_id, start_min, canal, resultado, created_at) VALUES (?,?,?,?,'nao_pode',?)", row.id, slot.id, slot.start_min, 'whatsapp', now());
      await db.run("UPDATE requests SET status = 'pendente', updated_at = ? WHERE id = ?", now(), row.id);
    });
    return { ok: true };
  });

  // Confirmar a vaga. Só um encaixe por vaga: transação + índice único no banco.
  r.post('/api/pro/pedidos/:id/confirmar', async (ctx) => {
    const { studio, feats } = await requirePro(ctx);
    const reqId = Number(ctx.params.id), slotId = Number(ctx.body.vaga_id);
    let conf;
    try {
      conf = await db.tx(async () => {
        const slot = await getStudioSlot(studio.id, slotId);
        if (slot.status !== 'aberta') throw new HttpError(409, 'Essa vaga já foi preenchida por outro encaixe.', { preenchida: true });
        const row = await getStudioRequest(studio.id, reqId);
        if (!['pendente', 'convidada'].includes(row.status)) throw new HttpError(409, 'Esse pedido já foi finalizado.');
        const start = suggestStart(JSON.parse(row.availability), slot, needFor(row, slot));
        if (start === null) throw new HttpError(409, 'Essa cliente não cabe nessa vaga.');
        await db.run("UPDATE requests SET status = 'confirmado', slot_id = ?, scheduled_date = ?, scheduled_start = ?, updated_at = ? WHERE id = ?", slot.id, slot.date, start, now(), row.id);
        const upd = await db.run("UPDATE slots SET status = 'preenchida' WHERE id = ? AND status = 'aberta'", slot.id);
        if (!upd.changes) throw new HttpError(409, 'Essa vaga já foi preenchida por outro encaixe.', { preenchida: true });
        // Quem tinha sido convidada para esta vaga volta para a fila
        await db.run(`UPDATE requests SET status = 'pendente', updated_at = ? WHERE status = 'convidada' AND id <> ? AND id IN
                (SELECT request_id FROM invites WHERE slot_id = ? AND resultado IS NULL)`, now(), row.id, slot.id);
        let apptId = null;
        if (feats.has('agenda')) {
          apptId = Number((await db.run(`INSERT INTO appointments (studio_id, client_id, client_name, client_phone, service_id, service_name, date, start_min, duration_min, request_id, notes, created_at, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, studio.id, row.client_id, row.client_name, row.client_phone, row.service_id, row.service_name,
          slot.date, start, row.duration_min, row.id, 'Encaixe confirmado', now(), now())).lastInsertRowid);
        }
        return { row, slot, start, apptId };
      });
    } catch (e) {
      if (/UNIQUE constraint failed/.test(e.message)) throw new HttpError(409, 'Essa vaga já foi preenchida por outro encaixe.', { preenchida: true });
      throw e;
    }
    const vars = { nome: firstName(conf.row.client_name), data: U.dateBR(conf.slot.date), hora: U.fmtHora(conf.start), servico: conf.row.service_name.toLowerCase() };
    const auto = await autoSend(studio, 'confirmacao', conf.apptId ? 'appointment' : 'request', conf.apptId || conf.row.id,
      U.localToEpoch(conf.slot.date, conf.start), conf.row.client_phone, vars);
    return { ok: true, horario: U.hhmm(conf.start), data: conf.slot.date, whatsapp_automatico: auto };
  });

  r.get('/api/pro/historico', async (ctx) => {
    const { studio } = await requirePro(ctx);
    return { pedidos: (await db.all(`${REQ_SELECT} WHERE r.studio_id = ? AND r.status IN ('confirmado','recusado','encerrado') ORDER BY r.updated_at DESC LIMIT 300`, studio.id)).map(proRequest) };
  });

  // =====================================================================
  // AGENDA COMPLETA (adicional)
  // =====================================================================
  function apptOut(a) {
    return { id: a.id, cliente: a.client_name, whatsapp: a.client_phone, whatsapp_fmt: a.client_phone ? U.fmtPhone(a.client_phone) : '', servico: a.service_name,
      servico_id: a.service_id, data: a.date, inicio: U.hhmm(a.start_min), fim: U.hhmm(a.start_min + a.duration_min), duracao: a.duration_min,
      status: a.status, observacao: a.notes || '', encaixe: !!a.request_id };
  }
  async function checkConflict(studioId, date, start, dur, ignoreId) {
    const c = await db.one(`SELECT * FROM appointments WHERE studio_id = ? AND date = ? AND status = 'marcado' AND id <> ?
                      AND start_min < ? AND start_min + duration_min > ?`, studioId, date, ignoreId || 0, start + dur, start);
    if (c) throw new HttpError(409, `Conflito com ${c.client_name} às ${U.fmtHora(c.start_min)}.`);
  }
  r.get('/api/pro/agenda', async (ctx) => {
    const { studio } = await requirePro(ctx, 'agenda');
    const de = U.isDate(ctx.query.get('de')) ? ctx.query.get('de') : U.todayLocal();
    const ate = U.isDate(ctx.query.get('ate')) ? ctx.query.get('ate') : U.addDays(de, 6);
    return { de, ate, atendimentos: (await db.all("SELECT * FROM appointments WHERE studio_id = ? AND date BETWEEN ? AND ? AND status = 'marcado' ORDER BY date, start_min", studio.id, de, ate)).map(apptOut) };
  });
  r.post('/api/pro/agenda', async (ctx) => {
    const { studio } = await requirePro(ctx, 'agenda');
    const b = ctx.body;
    const nome = nameOrFail(b.cliente, 'o nome da cliente');
    const phone = b.whatsapp ? phoneOrFail(b.whatsapp) : null;
    const svc = await db.one('SELECT * FROM services WHERE id = ? AND studio_id = ? AND active = 1', Number(b.servico_id), studio.id);
    if (!svc) throw new HttpError(400, 'Escolha um serviço.');
    if (!U.isDate(b.data)) throw new HttpError(400, 'Informe a data.');
    const start = U.toMin(b.inicio);
    if (start === null) throw new HttpError(400, 'Informe o horário.');
    const id = await db.tx(async () => {
      await checkConflict(studio.id, b.data, start, svc.duration_min);
      const cli = phone ? await db.one('SELECT id FROM clients WHERE phone = ?', phone) : null;
      return Number((await db.run(`INSERT INTO appointments (studio_id, client_id, client_name, client_phone, service_id, service_name, date, start_min, duration_min, notes, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, studio.id, cli ? cli.id : null, nome, phone, svc.id, svc.name, b.data, start, svc.duration_min, str(b.observacao, 200), now(), now())).lastInsertRowid);
    });
    let auto = null;
    if (phone) auto = await autoSend(studio, 'confirmacao', 'appointment', id, U.localToEpoch(b.data, start), phone, { nome: firstName(nome), data: U.dateBR(b.data), hora: U.fmtHora(start), servico: svc.name.toLowerCase() });
    return { ok: true, id, whatsapp_automatico: auto };
  });
  r.patch('/api/pro/agenda/:id', async (ctx) => {
    const { studio } = await requirePro(ctx, 'agenda');
    const a = await db.one("SELECT * FROM appointments WHERE id = ? AND studio_id = ? AND status = 'marcado'", Number(ctx.params.id), studio.id);
    if (!a) throw new HttpError(404, 'Atendimento não encontrado.');
    const date = ctx.body.data !== undefined ? ctx.body.data : a.date;
    const start = ctx.body.inicio !== undefined ? U.toMin(ctx.body.inicio) : a.start_min;
    if (!U.isDate(date) || start === null) throw new HttpError(400, 'Data ou horário inválido.');
    await db.tx(async () => {
      await checkConflict(studio.id, date, start, a.duration_min, a.id);
      await db.run('UPDATE appointments SET date = ?, start_min = ?, updated_at = ? WHERE id = ?', date, start, now(), a.id);
      if (a.request_id) await db.run('UPDATE requests SET scheduled_date = ?, scheduled_start = ?, updated_at = ? WHERE id = ?', date, start, now(), a.request_id);
    });
    let auto = null;
    if (a.client_phone) auto = await autoSend(studio, 'confirmacao', 'appointment', a.id, U.localToEpoch(date, start), a.client_phone, { nome: firstName(a.client_name), data: U.dateBR(date), hora: U.fmtHora(start), servico: a.service_name.toLowerCase() });
    return { ok: true, whatsapp_automatico: auto };
  });
  r.post('/api/pro/agenda/:id/cancelar', async (ctx) => {
    const { studio } = await requirePro(ctx, 'agenda');
    const a = await db.one("SELECT * FROM appointments WHERE id = ? AND studio_id = ? AND status = 'marcado'", Number(ctx.params.id), studio.id);
    if (!a) throw new HttpError(404, 'Atendimento não encontrado.');
    await db.run("UPDATE appointments SET status = 'cancelado', updated_at = ? WHERE id = ?", now(), a.id);
    if (a.request_id) await db.run("UPDATE requests SET status = 'encerrado', closed_reason = 'Atendimento cancelado', updated_at = ? WHERE id = ?", now(), a.request_id);
    // A vaga liberada já sai pronta para buscar um encaixe
    return { ok: true, vaga: { data: a.date, inicio: U.hhmm(a.start_min), fim: U.hhmm(a.start_min + a.duration_min) } };
  });
  r.get('/api/pro/lembretes', async (ctx) => {
    const { studio } = await requirePro(ctx, 'agenda');
    const hoje = U.todayLocal();
    return { lembretes: (await db.all("SELECT * FROM appointments WHERE studio_id = ? AND status = 'marcado' AND date IN (?, ?) ORDER BY date, start_min", studio.id, hoje, U.addDays(hoje, 1))).map(apptOut) };
  });

  // =====================================================================
  // WHATSAPP AUTOMÁTICO (adicional)
  // =====================================================================
  r.get('/api/pro/whatsapp', async (ctx) => {
    const { studio } = await requirePro(ctx, 'whatsapp');
    const c = await db.one('SELECT * FROM wa_connections WHERE studio_id = ?', studio.id);
    return {
      conectado: !!c, numero: c ? c.display_phone : null, phone_number_id: c ? c.phone_number_id : null,
      template_confirmacao: c ? c.template_confirmacao : 'encaixe_confirmacao', template_lembrete: c ? c.template_lembrete : 'encaixe_lembrete',
      lembrete_horas: studio.lembrete_horas, provedor: config.WHATSAPP_AUTO_PROVIDER,
      envios: await db.all('SELECT kind, ref_type, status, detail, created_at FROM auto_messages WHERE studio_id = ? ORDER BY id DESC LIMIT 30', studio.id),
    };
  });
  r.post('/api/pro/whatsapp/conectar', async (ctx) => {
    const { studio } = await requirePro(ctx, 'whatsapp');
    const pnid = str(ctx.body.phone_number_id, 40);
    const token = String(ctx.body.token || '').trim();
    const numero = U.normPhone(ctx.body.numero);
    if (!/^\d{6,30}$/.test(pnid)) throw new HttpError(400, 'Informe o Phone Number ID do seu número comercial (só números).');
    if (token.length < 20) throw new HttpError(400, 'Informe o token de acesso da integração oficial (WhatsApp Cloud API).');
    if (!numero) throw new HttpError(400, 'Informe o número comercial com DDD.');
    const tc = str(ctx.body.template_confirmacao, 60) || 'encaixe_confirmacao';
    const tl = str(ctx.body.template_lembrete, 60) || 'encaixe_lembrete';
    if (config.WHATSAPP_AUTO_PROVIDER === 'whatsapp_cloud') {
      // Confere o número na Graph API antes de salvar
      const resp = await (fetchFn || globalThis.fetch)(`https://graph.facebook.com/${config.WA_GRAPH_VERSION}/${pnid}?fields=display_phone_number,verified_name`, { headers: { Authorization: `Bearer ${token}` } });
      if (!resp.ok) throw new HttpError(400, 'A Meta não aceitou esse Phone Number ID e token. Confira os dados.');
    }
    await db.run(`INSERT INTO wa_connections (studio_id, phone_number_id, token_enc, display_phone, template_confirmacao, template_lembrete, connected_at) VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(studio_id) DO UPDATE SET phone_number_id = excluded.phone_number_id, token_enc = excluded.token_enc, display_phone = excluded.display_phone,
            template_confirmacao = excluded.template_confirmacao, template_lembrete = excluded.template_lembrete, connected_at = excluded.connected_at`,
    studio.id, pnid, U.encrypt(token), U.fmtPhone(numero), tc, tl, now());
    return { ok: true };
  });
  r.post('/api/pro/whatsapp/desconectar', async (ctx) => {
    const { studio } = await requirePro(ctx, 'whatsapp');
    await db.run('DELETE FROM wa_connections WHERE studio_id = ?', studio.id);
    return { ok: true };
  });

  // =====================================================================
  // SIMULAÇÃO (somente com SIMULACAO=1)
  // =====================================================================
  if (config.SIMULACAO) {
    r.get('/api/dev/caixa-de-saida', async () => ({ itens: await db.all('SELECT * FROM outbox ORDER BY id DESC LIMIT 100') }));
    r.get('/api/dev/compras', async () => ({ compras: await db.all('SELECT id, order_id, pacote, status, email, professional_id, activated_at FROM purchases ORDER BY id DESC LIMIT 50'),
      eventos: await db.all('SELECT event_key, result, received_at FROM webhook_events ORDER BY id DESC LIMIT 50') }));
    // Simula um evento assinado da Kiwify (o mesmo caminho do webhook real).
    r.post('/api/dev/simular-kiwify', async (ctx) => {
      const b = ctx.body;
      const code = Object.keys(config.OFERTAS).find((k) => config.OFERTAS[k] === b.pacote) || b.oferta;
      const status = { aprovada: 'paid', pendente: 'waiting_payment', reembolsada: 'refunded' }[b.status || 'aprovada'];
      const evType = { aprovada: 'order_approved', pendente: 'pix_created', reembolsada: 'order_refunded' }[b.status || 'aprovada'];
      const payload = { order_id: b.order_id || 'SIM-' + U.randomToken(6), order_status: status, webhook_event_type: evType, checkout_link: code,
        Customer: { email: b.email || 'cliente.teste@example.com', full_name: b.nome || 'Compradora Teste' } };
      const raw = Buffer.from(JSON.stringify(payload));
      const res = await kiwify.handleEvent(payload, raw.toString('utf8'));
      const ultimo = await db.one("SELECT body FROM outbox WHERE channel = 'email' ORDER BY id DESC LIMIT 1");
      const link = ultimo && (ultimo.body.match(/https?:\/\/\S+\/ativar\/\S+/) || [])[0];
      return { ...res, order_id: payload.order_id, link_ativacao: res.acao === 'link de ativação emitido' ? link : null };
    });
    r.post('/api/dev/lembretes', async () => ({ enviados: await runReminders() }));
  }

  // =====================================================================
  // PAINEL DO DONO (/admin): compras, profissionais, webhooks e suporte
  // =====================================================================
  const ADMIN_COOKIE = 'ee_a';
  const adminOn = () => config.ADMIN_SENHA.length >= 12;
  async function requireAdmin(ctx) {
    if (!adminOn()) throw new HttpError(404, 'Painel do dono desligado. Defina ADMIN_SENHA no .env.');
    const tok = parseCookies(ctx.req.headers.cookie)[ADMIN_COOKIE];
    if (!tok || !await db.one('SELECT 1 FROM admin_sessions WHERE token_hash = ? AND expires_at > ?', U.sha256(tok), now())) throw new HttpError(401, 'Entre com a senha do painel.');
  }
  const adminCookie = (token, maxAge) => `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.COOKIE_SECURE ? '; Secure' : ''}`;
  r.post('/api/admin/entrar', async (ctx) => {
    if (!adminOn()) throw new HttpError(404, 'Painel do dono desligado. Defina ADMIN_SENHA no .env.');
    await limit('admin-ip:' + ctx.ip, 8, 15 * 60000);
    if (!U.safeEqual(U.sha256(String(ctx.body.senha || '')), U.sha256(config.ADMIN_SENHA))) throw new HttpError(401, 'Senha incorreta.');
    const token = U.randomToken(32);
    await db.run('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?,?)', U.sha256(token), now() + 12 * 3600000);
    ctx.setCookie = adminCookie(token, 12 * 3600);
    return { ok: true };
  });
  r.post('/api/admin/sair', async (ctx) => {
    const tok = parseCookies(ctx.req.headers.cookie)[ADMIN_COOKIE];
    if (tok) await db.run('DELETE FROM admin_sessions WHERE token_hash = ?', U.sha256(tok));
    ctx.setCookie = adminCookie('', 0);
    return { ok: true };
  });
  r.get('/api/admin/resumo', async (ctx) => {
    await requireAdmin(ctx);
    const n = async (sql, ...a) => (await db.one(sql, ...a)).n;
    const vendas = await db.all("SELECT pacote, COUNT(*) AS qtd FROM purchases WHERE status = 'aprovada' AND order_id NOT LIKE 'CORTESIA-%' GROUP BY pacote");
    const dia = 86400000;
    return {
      estudios: await n('SELECT COUNT(*) n FROM studios'),
      estudios_ativos_7d: await n("SELECT COUNT(DISTINCT studio_id) n FROM requests WHERE updated_at > ?", now() - 7 * dia),
      clientes: await n("SELECT COUNT(*) n FROM clients WHERE phone NOT LIKE 'x%'"),
      pedidos_na_fila: await n("SELECT COUNT(*) n FROM requests WHERE status IN ('pendente','convidada')"),
      encaixes_confirmados: await n("SELECT COUNT(*) n FROM requests WHERE status = 'confirmado'"),
      encaixes_30d: await n("SELECT COUNT(*) n FROM requests WHERE status = 'confirmado' AND updated_at > ?", now() - 30 * dia),
      compras: {
        aprovadas: await n("SELECT COUNT(*) n FROM purchases WHERE status = 'aprovada'"),
        pendentes: await n("SELECT COUNT(*) n FROM purchases WHERE status = 'pendente'"),
        reembolsadas: await n("SELECT COUNT(*) n FROM purchases WHERE status IN ('reembolsada','chargeback')"),
        sem_ativar: await n("SELECT COUNT(*) n FROM purchases WHERE status = 'aprovada' AND professional_id IS NULL"),
        oferta_desconhecida: await n("SELECT COUNT(*) n FROM purchases WHERE status = 'oferta_desconhecida'"),
        hoje: await n("SELECT COUNT(*) n FROM purchases WHERE status = 'aprovada' AND created_at > ?", now() - dia),
      },
      vendas: vendas.map((v) => ({ pacote: PACOTES[v.pacote] ? PACOTES[v.pacote].nome : v.pacote, qtd: v.qtd, total: Math.round(v.qtd * ((PACOTES[v.pacote] || {}).preco || 0) * 100) / 100 })),
      faturamento: Math.round(vendas.reduce((a, v) => a + v.qtd * ((PACOTES[v.pacote] || {}).preco || 0), 0) * 100) / 100,
    };
  });
  r.get('/api/admin/compras', async (ctx) => {
    await requireAdmin(ctx);
    const q = '%' + str(ctx.query.get('q'), 80).toLowerCase() + '%';
    return { compras: (await db.all(`SELECT p.id, p.order_id, p.pacote, p.email, p.customer_name, p.status, p.created_at, p.activated_at, p.professional_id,
        st.name AS estudio, st.slug, pr.phone AS whatsapp
      FROM purchases p LEFT JOIN professionals pr ON pr.id = p.professional_id LEFT JOIN studios st ON st.professional_id = p.professional_id
      WHERE lower(COALESCE(p.email,'')) LIKE ? OR lower(COALESCE(p.customer_name,'')) LIKE ? OR lower(p.order_id) LIKE ? OR lower(COALESCE(st.name,'')) LIKE ?
      ORDER BY p.id DESC LIMIT 100`, q, q, q, q)).map((p) => ({ ...p, pacote_nome: PACOTES[p.pacote] ? PACOTES[p.pacote].nome : p.pacote, whatsapp_fmt: p.whatsapp ? U.fmtPhone(p.whatsapp) : null })) };
  });
  // Gera um link de ativação novo (o anterior deixa de valer) para mandar pelo WhatsApp do suporte.
  r.post('/api/admin/compras/:id/link', async (ctx) => {
    await requireAdmin(ctx);
    const p = await db.one('SELECT * FROM purchases WHERE id = ?', Number(ctx.params.id));
    if (!p) throw new HttpError(404, 'Compra não encontrada.');
    if (p.status !== 'aprovada') throw new HttpError(409, 'Só compras aprovadas têm link de ativação.');
    if (p.professional_id) throw new HttpError(409, 'Esta compra já está ligada a um estúdio. Use “Link para nova senha” na profissional.');
    return { ok: true, link: await kiwify.issueActivation(p.id) };
  });
  r.post('/api/admin/compras/:id/reenviar', async (ctx) => {
    await requireAdmin(ctx);
    const p = await db.one('SELECT * FROM purchases WHERE id = ?', Number(ctx.params.id));
    if (!p || !p.email) throw new HttpError(404, 'Compra sem e-mail.');
    await kiwify.resendByEmail(p.email, makeLoginLink);
    return { ok: true, mensagem: 'E-mail reenviado para ' + p.email };
  });
  // Acesso de cortesia (ou compra feita fora da Kiwify): cria a compra e devolve o link de ativação.
  r.post('/api/admin/cortesia', async (ctx) => {
    await requireAdmin(ctx);
    const email = str(ctx.body.email, 120).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Informe um e-mail válido.');
    const pacote = PACOTES[ctx.body.pacote] ? ctx.body.pacote : null;
    if (!pacote) throw new HttpError(400, 'Escolha o pacote.');
    const code = Object.keys(config.OFERTAS).find((k) => config.OFERTAS[k] === pacote);
    const payload = { order_id: 'CORTESIA-' + U.randomToken(6), order_status: 'paid', webhook_event_type: 'order_approved', checkout_link: code,
      Customer: { email, full_name: str(ctx.body.nome, 80) } };
    const out = await kiwify.handleEvent(payload, JSON.stringify(payload));
    return { ok: true, acao: out.acao, link: out.link || null };
  });
  r.get('/api/admin/profissionais', async (ctx) => {
    await requireAdmin(ctx);
    const q = '%' + str(ctx.query.get('q'), 80).toLowerCase() + '%';
    const digits = String(ctx.query.get('q') || '').replace(/\D/g, '');
    const rows = await db.all(`SELECT pr.id, pr.name, pr.phone, pr.created_at, st.name AS estudio, st.slug,
        (SELECT COUNT(*) FROM services s WHERE s.studio_id = st.id AND s.active = 1) AS servicos,
        (SELECT COUNT(*) FROM memberships m WHERE m.studio_id = st.id) AS clientes,
        (SELECT COUNT(*) FROM requests r WHERE r.studio_id = st.id AND r.status = 'confirmado') AS encaixes,
        (SELECT MAX(r.updated_at) FROM requests r WHERE r.studio_id = st.id) AS ultimo_uso
      FROM professionals pr LEFT JOIN studios st ON st.professional_id = pr.id
      WHERE lower(pr.name) LIKE ? OR lower(COALESCE(st.name,'')) LIKE ? OR pr.phone LIKE ?
      ORDER BY pr.id DESC LIMIT 100`, q, q, digits ? '%' + digits + '%' : '-');
    const out = [];
    for (const p of rows) out.push({ ...p, whatsapp_fmt: U.fmtPhone(p.phone), link: p.slug ? `${config.BASE_URL}/studio/${p.slug}` : null, recursos: [...await recursos(p.id)] });
    return { profissionais: out };
  });
  r.post('/api/admin/profissionais/:id/link-senha', async (ctx) => {
    await requireAdmin(ctx);
    const p = await db.one('SELECT id FROM professionals WHERE id = ?', Number(ctx.params.id));
    if (!p) throw new HttpError(404, 'Profissional não encontrada.');
    return { ok: true, link: await makeLoginLink(p.id), validade: '30 minutos' };
  });
  r.get('/api/admin/webhooks', async (ctx) => {
    await requireAdmin(ctx);
    return { eventos: await db.all('SELECT id, order_id, status, result, received_at FROM webhook_events ORDER BY id DESC LIMIT 60') };
  });

  // =====================================================================
  // HTTP
  // =====================================================================
  const UI_DIR = path.join(config.ROOT, 'ui');
  const SPA = /^\/(app(\/.*)?|ativar\/[^/]+|studio\/[^/]+(\/.*)?|dev|admin|privacidade)$/;
  const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
  const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
    ...(config.COOKIE_SECURE ? { 'Strict-Transport-Security': 'max-age=15552000' } : {}) };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const ctx = { req, query: url.searchParams, ip: (config.TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '', body: {}, params: {} };
    try {
      if (p.startsWith('/api/')) {
        const m = r.match(req.method, p);
        if (!m) throw new HttpError(404, 'Rota não encontrada.');
        ctx.params = m.params;
        if (req.method !== 'GET') {
          // Proteção CSRF: o app sempre envia este cabeçalho; outro site não consegue enviá-lo sem CORS.
          if (p !== '/api/webhooks/kiwify' && req.headers['x-ee'] !== '1') throw new HttpError(403, 'Requisição recusada.');
          ctx.raw = await readBody(req);
          if (p !== '/api/webhooks/kiwify' && ctx.raw.length) {
            try { ctx.body = JSON.parse(ctx.raw.toString('utf8')) || {}; } catch { throw new HttpError(400, 'JSON inválido.'); }
          }
        }
        ctx.session = await getSession(req);
        const out = await m.handler(ctx);
        return send(res, 200, out, { ...SEC, ...(ctx.setCookie ? { 'Set-Cookie': ctx.setCookie } : {}) });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método não permitido');
      // Link de entrada por e-mail
      const ml = /^\/entrar\/link\/([^/]+)$/.exec(p);
      if (ml) {
        const row = await db.one('SELECT * FROM login_links WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?', U.sha256(ml[1]), now());
        if (!row) { res.writeHead(302, { Location: '/app/entrar?link=expirado' }); return res.end(); }
        await db.run('UPDATE login_links SET used_at = ? WHERE token_hash = ?', now(), row.token_hash);
        ctx.session = await getSession(req);
        if (ctx.session && ctx.session.professional_id !== row.professional_id) ctx.session = null;
        await setSession(ctx, { professionalId: row.professional_id });
        res.writeHead(302, { Location: '/app/painel/conta?nova_senha=1', ...(ctx.setCookie ? { 'Set-Cookie': ctx.setCookie } : {}) });
        return res.end();
      }
      if (SPA.test(p)) {
        if (p === '/dev' && !config.SIMULACAO) return send(res, 404, 'Não encontrado');
        return serveFile(req, res, UI_DIR, 'index.html', { ...SEC, 'Content-Security-Policy': CSP, 'Cache-Control': 'no-cache' });
      }
      if (p === '/sw.js') return serveFile(req, res, UI_DIR, 'sw.js', { 'Cache-Control': 'no-cache' }) || send(res, 404, 'Não encontrado');
      if (p.startsWith('/ui/') && serveFile(req, res, UI_DIR, p.slice(4), { 'Cache-Control': 'no-cache' })) return;
      if (p === '/' || p === '/index.html') {
        if (serveFile(req, res, config.ROOT, 'index.html', { ...SEC, 'Cache-Control': 'no-cache' })) return;
        res.writeHead(302, { Location: '/app' });
        return res.end();
      }
      if (p === '/robots.txt') return send(res, 200, 'User-agent: *\nAllow: /$\nDisallow: /app\nDisallow: /studio/\nDisallow: /ativar/\nDisallow: /admin\nDisallow: /api/\n', { 'Content-Type': 'text/plain; charset=utf-8' });
      if (p.startsWith('/assets/') && serveFile(req, res, path.join(config.ROOT, 'assets'), p.slice(8), { 'Cache-Control': 'public, max-age=3600' })) return;
      return send(res, 404, 'Não encontrado');
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      if (!p.startsWith('/api/')) return send(res, status, 'Erro');
      return send(res, status, { erro: status === 500 ? 'Erro interno. Tente de novo.' : e.message, ...(e.extra || {}) }, SEC);
    }
  }

  return { handle, runReminders, db, providers };
}

module.exports = { createApp };
