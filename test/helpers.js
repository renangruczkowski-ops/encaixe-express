'use strict';
// Sobe o servidor em memória (modo simulação) para os testes.
process.env.SIMULACAO = '1';
process.env.ADMIN_SENHA = process.env.ADMIN_SENHA || 'senha-do-dono-teste';
process.env.KIWIFY_WEBHOOK_TOKEN = process.env.KIWIFY_WEBHOOK_TOKEN || 'token-de-teste';
const http = require('node:http');
const crypto = require('node:crypto');
const { boot } = require('../server/lib/boot');

// TEST_DATABASE_URL=postgres://... roda os mesmos testes no Postgres (como no Supabase).
async function resetPostgres(url) {
  const postgres = require('postgres');
  const sql = postgres(url, { onnotice: () => {} });
  await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await sql.end();
}
async function startServer(file = process.env.TEST_DATABASE_URL || ':memory:') {
  if (/^postgres/.test(file)) await resetPostgres(file);
  const { db, app } = await boot(file);
  const server = http.createServer((q, s) => app.handle(q, s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { app, db, server, base, close: () => new Promise((r) => { server.close(() => db.close().then(r)); }) };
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
    get: async (p) => await call('GET', p), post: async (p, b) => await call('POST', p, b === undefined ? {} : b), patch: async (p, b) => await call('PATCH', p, b), del: async (p) => await call('DELETE', p),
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
async function lastActivationToken(db, email) {
  const row = await db.one("SELECT body FROM outbox WHERE channel = 'email' AND recipient = ? AND body LIKE '%/ativar/%' ORDER BY id DESC LIMIT 1", email);
  if (!row) return null;
  return row.body.match(/\/ativar\/([A-Za-z0-9_-]+)/)[1];
}

// Fluxo completo: compra aprovada -> ativação -> profissional logada no aparelho
async function buyAndActivate(srv, { order, pacote = 'base', email, nome, whatsapp, estudio, senha = 'senha123' }) {
  const ev = await kiwifyEvent(srv.base, purchasePayload(order, pacote, email));
  if (ev.status !== 200) throw new Error('webhook falhou ' + JSON.stringify(ev));
  const token = await lastActivationToken(srv.db, email);
  const pro = device(srv.base);
  const r = await pro.post('/api/ativacao/' + token, { nome, whatsapp, estudio, senha });
  if (r.status !== 200) throw new Error('ativação falhou ' + JSON.stringify(r.body));
  return { pro, token, ativacao: r.body };
}

// Cliente entra pelo link do estúdio com nome + WhatsApp + senha
async function clientJoin(srv, dev, slug, nome, whatsapp, senha = '1234') {
  return dev.post(`/api/estudios/${slug}/cliente`, { nome, whatsapp, senha });
}

module.exports = { startServer, device, kiwifyEvent, purchasePayload, lastActivationToken, buyAndActivate, clientJoin, sign, CODES };
