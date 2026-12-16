'use strict';
// Provedores externos: e-mail e WhatsApp automático.
// Em "simulacao" nada sai do servidor: tudo vai para a tabela outbox (caixa de saída).
const config = require('./config');
const { now } = require('./util');

function makeProviders(db, opts = {}) {
  const fetchFn = opts.fetch || globalThis.fetch;

  function log(channel, recipient, subject, body, provider, status) {
    db.run('INSERT INTO outbox (channel, recipient, subject, body, provider, status, created_at) VALUES (?,?,?,?,?,?,?)',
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
  async function sendEmail(to, subject, text) {
    if (config.EMAIL_PROVIDER === 'resend') {
      const r = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: config.EMAIL_REMETENTE, to: [to], subject, text }),
      });
      log('email', to, subject, text, 'resend', r.ok ? 'enviado' : 'erro ' + r.status);
      if (!r.ok) throw new Error('Resend recusou o e-mail (' + r.status + ')');
      return;
    }
    log('email', to, subject, text, 'simulacao', 'simulado');
  }

  // ---------- WhatsApp Automático (número comercial do estúdio) ----------
  // params: [nome, data, hora, serviço, estúdio]
  async function sendStudioTemplate(conn, decryptFn, to, template, params, previewText) {
    if (config.WHATSAPP_AUTO_PROVIDER === 'whatsapp_cloud') {
      await graphTemplate(conn.phone_number_id, decryptFn(conn.token_enc), to, template, config.WA_TEMPLATE_IDIOMA, [
        { type: 'body', parameters: params.map((t) => ({ type: 'text', text: String(t) })) },
      ]);
      log('whatsapp', to, template, previewText, 'whatsapp_cloud', 'enviado');
      return;
    }
    log('whatsapp', to, template, previewText, 'simulacao', 'simulado');
  }

  return { sendEmail, sendStudioTemplate, log };
}

module.exports = { makeProviders };
