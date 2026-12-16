'use strict';
// Provedores externos: e-mail e WhatsApp automático.
// Em "simulacao" nada sai do servidor: tudo vai para a tabela outbox (caixa de saída).
const config = require('./config');
const { now } = require('./util');

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Modelo de e-mail com a identidade do Encaixe Express (tabelas e estilos em linha: funciona no Gmail, Outlook e celular).
function emailHtml(subject, text, botao) {
  const paras = String(text).split(/\n\n+/).map((p) => p.trim()).filter((p) => p && !(botao && p === botao.url));
  const body = paras.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#3d2a30">${escHtml(p)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#7a2343;word-break:break-all">$1</a>').replace(/\n/g, '<br>')}</p>`).join('');
  const btn = botao ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 20px"><tr><td style="border-radius:14px;background:#7a2343">
    <a href="${escHtml(botao.url)}" style="display:inline-block;padding:15px 26px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:14px">${escHtml(botao.texto)}</a></td></tr></table>` : '';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#fbeaee;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbeaee;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:22px;overflow:hidden">
<tr><td style="background:#5b1530;padding:22px 26px;color:#ffffff;font-size:20px;font-weight:800;font-family:Georgia,serif">Encaixe Express</td></tr>
<tr><td style="padding:26px">
<h1 style="margin:0 0 16px;font-size:21px;line-height:1.25;color:#5b1530;font-family:Georgia,serif">${escHtml(subject)}</h1>
${body}${btn}
</td></tr>
<tr><td style="padding:16px 26px;background:#fff8f1;color:#7d6a70;font-size:12px;line-height:1.5">Suporte pelo WhatsApp: <a href="https://wa.me/${escHtml(config.SUPORTE_WHATSAPP)}" style="color:#7a2343">clique aqui</a><br>Você recebeu este e-mail por causa de uma compra ou de um pedido feito no Encaixe Express.</td></tr>
</table></td></tr></table></body></html>`;
}

function makeProviders(db, opts = {}) {
  const fetchFn = opts.fetch || globalThis.fetch;

  async function log(channel, recipient, subject, body, provider, status) {
    await db.run('INSERT INTO outbox (channel, recipient, subject, body, provider, status, created_at) VALUES (?,?,?,?,?,?,?)',
      channel, recipient, subject || null, body, provider, status, now());
  }

  async function graphTemplate(phoneNumberId, token, to, template, lang, components) {
    const r = await fetchFn(`https://graph.facebook.com/${config.WA_GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: { name: template, language: { code: lang }, components } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`WhatsApp Cloud API ${r.status}: ${(j.error && j.error.message) || 'erro'}`);
    return j;
  }

  // ---------- E-mail ----------
  // botao: { texto, url } vira um botão no e-mail em HTML (o texto puro continua com o link escrito).
  async function sendEmail(to, subject, text, botao) {
    if (config.EMAIL_PROVIDER === 'resend') {
      const r = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: config.EMAIL_REMETENTE, to: [to], subject, text, html: emailHtml(subject, text, botao) }),
      });
      await log('email', to, subject, text, 'resend', r.ok ? 'enviado' : 'erro ' + r.status);
      if (!r.ok) throw new Error('Resend recusou o e-mail (' + r.status + ')');
      return;
    }
    await log('email', to, subject, text, 'simulacao', 'simulado');
  }

  // ---------- WhatsApp Automático (número comercial do estúdio) ----------
  // params: [nome, data, hora, serviço, estúdio]
  async function sendStudioTemplate(conn, decryptFn, to, template, params, previewText) {
    if (config.WHATSAPP_AUTO_PROVIDER === 'whatsapp_cloud') {
      await graphTemplate(conn.phone_number_id, decryptFn(conn.token_enc), to, template, config.WA_TEMPLATE_IDIOMA, [
        { type: 'body', parameters: params.map((t) => ({ type: 'text', text: String(t) })) },
      ]);
      await log('whatsapp', to, template, previewText, 'whatsapp_cloud', 'enviado');
      return;
    }
    await log('whatsapp', to, template, previewText, 'simulacao', 'simulado');
  }

  return { sendEmail, sendStudioTemplate, log };
}

module.exports = { makeProviders, emailHtml };
