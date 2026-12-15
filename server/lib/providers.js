'use strict';
// Provedores externos: código de acesso, e-mail e WhatsApp automático.
// Em "simulacao" nada sai do servidor: tudo vai para a tabela outbox (caixa de saída).
const crypto = require('node:crypto');
const config = require('./config');
const { now, sha256 } = require('./util');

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

  // ---------- Código de acesso ----------
  const OTP_TTL = 10 * 60 * 1000;

  async function sendOtp(phone) {
    const provider = config.OTP_PROVIDER;
    const expires = now() + OTP_TTL;
    if (provider === 'twilio_verify') {
      const auth = Buffer.from(`${config.TWILIO_ACCOUNT_SID}:${config.TWILIO_AUTH_TOKEN}`).toString('base64');
      const r = await fetchFn(`https://verify.twilio.com/v2/Services/${config.TWILIO_VERIFY_SERVICE_SID}/Verifications`, {
        method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: '+' + phone, Channel: config.TWILIO_CANAL }),
      });
      if (!r.ok) throw new Error('Twilio Verify recusou o envio (' + r.status + ')');
      db.run('INSERT INTO otp_codes (phone, code_hash, provider, expires_at, created_at) VALUES (?,?,?,?,?)', phone, null, provider, expires, now());
      log('codigo', phone, null, 'Código enviado pelo Twilio Verify', provider, 'enviado');
      return {};
    }
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    db.run('INSERT INTO otp_codes (phone, code_hash, provider, expires_at, created_at) VALUES (?,?,?,?,?)', phone, sha256(phone + ':' + code), provider, expires, now());
    if (provider === 'whatsapp_cloud') {
      await graphTemplate(config.WA_PLATAFORMA_PHONE_NUMBER_ID, config.WA_PLATAFORMA_TOKEN, phone, config.WA_OTP_TEMPLATE, config.WA_TEMPLATE_IDIOMA, [
        { type: 'body', parameters: [{ type: 'text', text: code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      ]);
      log('codigo', phone, null, 'Código de acesso enviado pelo WhatsApp', provider, 'enviado');
      return {};
    }
    // simulação
    log('codigo', phone, null, `Seu código do Encaixe Express é ${code}. Ele vale por 10 minutos.`, 'simulacao', 'simulado');
    return { codigoSimulado: code };
  }

  // Retorna true se o código confere. Limita a 5 tentativas por código.
  async function verifyOtp(phone, code) {
    code = String(code || '').replace(/\D/g, '');
    if (code.length < 4 || code.length > 8) return false;
    const row = db.one('SELECT * FROM otp_codes WHERE phone = ? AND used_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1', phone, now());
    if (!row || row.attempts >= 5) return false;
    db.run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
    let ok = false;
    if (row.provider === 'twilio_verify') {
      const auth = Buffer.from(`${config.TWILIO_ACCOUNT_SID}:${config.TWILIO_AUTH_TOKEN}`).toString('base64');
      const r = await fetchFn(`https://verify.twilio.com/v2/Services/${config.TWILIO_VERIFY_SERVICE_SID}/VerificationCheck`, {
        method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: '+' + phone, Code: code }),
      });
      const j = await r.json().catch(() => ({}));
      ok = r.ok && j.status === 'approved';
    } else {
      ok = row.code_hash === sha256(phone + ':' + code);
    }
    if (ok) db.run('UPDATE otp_codes SET used_at = ? WHERE id = ?', now(), row.id);
    return ok;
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

  return { sendOtp, verifyOtp, sendEmail, sendStudioTemplate, log };
}

module.exports = { makeProviders };
