'use strict';
// Sobe o servidor em memória (modo simulação) para os testes.
process.env.SIMULACAO = '1';
process.env.KIWIFY_WEBHOOK_TOKEN = process.env.KIWIFY_WEBHOOK_TOKEN || 'token-de-teste';
const http = require('node:http');
const crypto = require('node:crypto');
const { open } = require('../server/lib/db');
const { createApp } = require('../server/app');

async function startServer(file = ':memory:') {
  const db = open(file);
  const app = createApp({ db });
  const server = http.createServer((q, s) => app.handle(q, s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { app, db, server, base, close: () => new Promise((r) => { server.close(r); db.close(); }) };
}

// Um "aparelho": guarda o cookie de sessão como um navegador.
function device(base) {
  let cookie = '';
  async function call(method, path, body, extraHeaders = {}) {
    const headers = { 'x-ee': '1', ...extraHeaders };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json, headers: r.headers };
  }
  return {
    get: (p) => call('GET', p), post: (p, b) => call('POST', p, b === undefined ? {} : b), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p),
    raw: call, get cookie() { return cookie; },
  };
}

function sign(raw, token = process.env.KIWIFY_WEBHOOK_TOKEN) {
  return crypto.createHmac('sha1', token).update(raw).digest('hex');
}
async function kiwifyEvent(base, payload, { token, badSig } = {}) {
  const raw = JSON.stringify(payload);
  const sig = badSig ? 'deadbeef' : sign(raw, token);
  const r = await fetch(`${base}/api/webhooks/kiwify?signature=${sig}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
  return { status: r.status, body: await r.json() };
}
const CODES = { base: '6uu9fod', agenda: 'ATH6p6C', whatsapp: 'x2UvqtT', completo: 'gCkpF73' };
function purchasePayload(orderId, pacote, email, status = 'paid', event = 'order_approved') {
  return { order_id: orderId, order_status: status, webhook_event_type: event, checkout_link: CODES[pacote],
    Product: { product_id: 'prod-encaixe', product_name: 'Encaixe Express' }, Customer: { email, full_name: 'Ana Souza', mobile: '+5511900000000' } };
}

// Último link de ativação enviado para um e-mail (caixa de saída da simulação)
function lastActivationToken(db, email) {
  const row = db.one("SELECT body FROM outbox WHERE channel = 'email' AND recipient = ? AND body LIKE '%/ativar/%' ORDER BY id DESC LIMIT 1", email);
  if (!row) return null;
  return row.body.match(/\/ativar\/([A-Za-z0-9_-]+)/)[1];
}
function lastCode(db, phone) {
  const row = db.one("SELECT body FROM outbox WHERE channel = 'codigo' AND recipient = ? ORDER BY id DESC LIMIT 1", phone);
  return row && row.body.match(/(\d{6})/)[1];
}

// Fluxo completo: compra aprovada -> ativação -> profissional logada no aparelho
async function buyAndActivate(srv, { order, pacote = 'base', email, nome, whatsapp, estudio }) {
  const ev = await kiwifyEvent(srv.base, purchasePayload(order, pacote, email));
  if (ev.status !== 200) throw new Error('webhook falhou ' + JSON.stringify(ev));
  const token = lastActivationToken(srv.db, email);
  const pro = device(srv.base);
  const r = await pro.post('/api/ativacao/' + token, { nome, whatsapp, estudio });
  if (r.status !== 200) throw new Error('ativação falhou ' + JSON.stringify(r.body));
  return { pro, token, ativacao: r.body };
}

// Cliente entra pelo link do estúdio com nome + WhatsApp + código
async function clientJoin(srv, dev, slug, nome, whatsapp) {
  const c = await dev.post('/api/codigo', { whatsapp, finalidade: 'cadastro' });
  if (c.status !== 200) throw new Error('código falhou ' + JSON.stringify(c.body));
  return dev.post(`/api/estudios/${slug}/cliente`, { nome, whatsapp, codigo: c.body.codigo_simulado });
}

module.exports = { startServer, device, kiwifyEvent, purchasePayload, lastActivationToken, lastCode, buyAndActivate, clientJoin, sign, CODES };
