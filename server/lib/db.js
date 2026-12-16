'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS professionals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS studios (
  id INTEGER PRIMARY KEY,
  professional_id INTEGER NOT NULL UNIQUE REFERENCES professionals(id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  lembrete_horas INTEGER NOT NULL DEFAULT 24,
  created_at INTEGER NOT NULL
);

-- Uma linha por pedido da Kiwify (order_id único: eventos repetidos não duplicam)
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  offer_ref TEXT,
  pacote TEXT,
  email TEXT,
  customer_name TEXT,
  customer_phone TEXT,
  status TEXT NOT NULL,              -- aprovada | pendente | reembolsada | chargeback | recusada | oferta_desconhecida
  professional_id INTEGER REFERENCES professionals(id),
  activation_hash TEXT UNIQUE,
  activation_expires INTEGER,
  activated_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS purchases_prof ON purchases(professional_id);
CREATE INDEX IF NOT EXISTS purchases_email ON purchases(email);

CREATE TABLE IF NOT EXISTS webhook_events (
  id INTEGER PRIMARY KEY,
  event_key TEXT NOT NULL UNIQUE,
  order_id TEXT,
  status TEXT,
  payload TEXT NOT NULL,
  result TEXT,
  received_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  verified_at INTEGER,
  password_hash TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS memberships (
  client_id INTEGER NOT NULL REFERENCES clients(id),
  studio_id INTEGER NOT NULL REFERENCES studios(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (client_id, studio_id)
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY,
  studio_id INTEGER NOT NULL REFERENCES studios(id),
  name TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

-- Vaga aberta por cancelamento
CREATE TABLE IF NOT EXISTS slots (
  id INTEGER PRIMARY KEY,
  studio_id INTEGER NOT NULL REFERENCES studios(id),
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  margin_min INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aberta',  -- aberta | preenchida | cancelada
  created_at INTEGER NOT NULL
);

-- Pedido de encaixe (a lista de espera)
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY,
  studio_id INTEGER NOT NULL REFERENCES studios(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  service_id INTEGER NOT NULL REFERENCES services(id),
  availability TEXT NOT NULL,       -- JSON
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | convidada | confirmado | recusado | encerrado
  slot_id INTEGER REFERENCES slots(id),
  scheduled_date TEXT,
  scheduled_start INTEGER,
  closed_reason TEXT,
  origem TEXT NOT NULL DEFAULT 'cliente',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS requests_studio ON requests(studio_id, status);
-- A mesma vaga só pode ter um encaixe confirmado
CREATE UNIQUE INDEX IF NOT EXISTS one_confirmed_per_slot ON requests(slot_id) WHERE status = 'confirmado';

CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES requests(id),
  slot_id INTEGER NOT NULL REFERENCES slots(id),
  start_min INTEGER NOT NULL,
  canal TEXT NOT NULL,             -- whatsapp | copia
  resultado TEXT,                  -- null | nao_pode
  created_at INTEGER NOT NULL
);

-- Agenda Completa
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY,
  studio_id INTEGER NOT NULL REFERENCES studios(id),
  client_id INTEGER REFERENCES clients(id),
  client_name TEXT NOT NULL,
  client_phone TEXT,
  service_id INTEGER REFERENCES services(id),
  service_name TEXT NOT NULL,
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'marcado',  -- marcado | cancelado
  request_id INTEGER REFERENCES requests(id),
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS appointments_studio ON appointments(studio_id, date);

CREATE TABLE IF NOT EXISTS otp_codes (
  id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL,
  code_hash TEXT,
  provider TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS otp_phone ON otp_codes(phone, created_at);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  professional_id INTEGER REFERENCES professionals(id),
  client_id INTEGER REFERENCES clients(id),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Links enviados por e-mail para a profissional criar uma nova senha
CREATE TABLE IF NOT EXISTS login_links (
  token_hash TEXT PRIMARY KEY,
  professional_id INTEGER NOT NULL REFERENCES professionals(id),
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Número comercial conectado (adicional WhatsApp Automático)
CREATE TABLE IF NOT EXISTS wa_connections (
  studio_id INTEGER PRIMARY KEY REFERENCES studios(id),
  phone_number_id TEXT NOT NULL,
  token_enc TEXT NOT NULL,
  display_phone TEXT,
  template_confirmacao TEXT NOT NULL DEFAULT 'encaixe_confirmacao',
  template_lembrete TEXT NOT NULL DEFAULT 'encaixe_lembrete',
  connected_at INTEGER NOT NULL
);

-- Cada mensagem automática é enviada uma única vez
CREATE TABLE IF NOT EXISTS auto_messages (
  id INTEGER PRIMARY KEY,
  studio_id INTEGER NOT NULL,
  kind TEXT NOT NULL,              -- confirmacao | lembrete
  ref_type TEXT NOT NULL,          -- request | appointment
  ref_id INTEGER NOT NULL,
  ref_when INTEGER NOT NULL DEFAULT 0, -- horário do atendimento (remarcar gera novo lembrete)
  status TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (kind, ref_type, ref_id, ref_when)
);

-- Registro de tudo que sairia do sistema (e-mail, código, WhatsApp). Em simulação é a "caixa de saída".
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT,
  body TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Configurações internas (ex.: chave gerada automaticamente)
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Limite de tentativas (login, senha): funciona mesmo com vários servidores
CREATE TABLE IF NOT EXISTS rate_hits (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_hits_key ON rate_hits(key, at);
`;


// O mesmo SQL roda em dois bancos:
//  - SQLite (arquivo local): VPS, Docker e testes;
//  - Postgres (Supabase): Netlify, quando DATABASE_URL está definido.
// Toda consulta é assíncrona: await db.one / db.all / db.run / db.tx.
const { AsyncLocalStorage } = require('node:async_hooks');

const PG_SCHEMA = SCHEMA
  .replace(/^PRAGMA .*$/gm, '')
  .replace(/\bid INTEGER PRIMARY KEY\b/g, 'id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY')
  .replace(/\bINTEGER\b/g, 'BIGINT');

// "?" -> "$1, $2..." (ignora "?" dentro de textos entre aspas simples)
function toPg(sql) {
  let out = '', n = 0, inStr = false;
  for (const ch of sql) {
    if (ch === "'") inStr = !inStr;
    out += (!inStr && ch === '?') ? '$' + (++n) : ch;
  }
  return out;
}

function openSqlite(file) {
  const { DatabaseSync } = require('node:sqlite');
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec(SCHEMA);
  // Migrações simples (bancos criados antes destas colunas)
  const cols = (t) => raw.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols('professionals').includes('password_hash')) raw.exec('ALTER TABLE professionals ADD COLUMN password_hash TEXT');
  if (!cols('clients').includes('password_hash')) raw.exec('ALTER TABLE clients ADD COLUMN password_hash TEXT');
  if (!cols('slots').includes('margin_min')) raw.exec('ALTER TABLE slots ADD COLUMN margin_min INTEGER NOT NULL DEFAULT 0');

  // Uma conexão só: enquanto uma transação está aberta, as outras consultas esperam a vez.
  const als = new AsyncLocalStorage();
  let lock = Promise.resolve();
  let busy = false;
  // Fora de transação: espera até nenhuma transação estar aberta e roda a consulta no mesmo instante,
  // sem pausa entre a verificação e a consulta.
  async function guarded(fn) { if (!als.getStore()) while (busy) await lock; return fn(); }
  const plain = (row) => (row ? { ...row } : row);
  const fix = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
  const db = {
    kind: 'sqlite',
    one: (sql, ...p) => guarded(() => plain(raw.prepare(sql).get(...fix(p)))),
    all: (sql, ...p) => guarded(() => raw.prepare(sql).all(...fix(p)).map(plain)),
    run: (sql, ...p) => guarded(() => {
      const r = raw.prepare(sql).run(...fix(p));
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    }),
    exec: (sql) => guarded(() => { raw.exec(sql); }),
    async tx(fn) {
      if (als.getStore()) return fn(); // já dentro de uma transação
      const prev = lock; let release;
      lock = new Promise((r) => { release = r; });
      await prev;
      try {
        busy = true;
        return await als.run(true, async () => {
          raw.exec('BEGIN IMMEDIATE');
          try { const r = await fn(); raw.exec('COMMIT'); return r; }
          catch (e) { try { raw.exec('ROLLBACK'); } catch (_) { /* já revertido */ } throw e; }
        });
      } finally { busy = false; release(); }
    },
    async close() { raw.close(); },
  };
  return db;
}

// No Netlify a biblioteca é importada pela função e entregue aqui (assim ela vai junto no pacote).
let PG_DRIVER = null;
function usePostgresDriver(d) { PG_DRIVER = d; }

function openPostgres(url) {
  const postgres = PG_DRIVER || require('postgres');
  const sql = postgres(url, {
    max: Number(process.env.DB_POOL || 3),
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false, // necessário no "Transaction pooler" do Supabase
    // Conexão cifrada (Supabase); no computador local não precisa
    ssl: /sslmode=|@(localhost|127\.0\.0\.1)[:/]/.test(url) ? undefined : 'require',
    onnotice: () => {},
    types: { bigint: { to: 20, from: [20, 1700], serialize: (x) => String(x), parse: (x) => Number(x) } },
  });
  const als = new AsyncLocalStorage();
  const conn = () => als.getStore() || sql;
  const fix = (p) => p.map((v) => (v === undefined || (typeof v === 'number' && Number.isNaN(v)) ? null : v));
  async function q(text, p) {
    try { return await conn().unsafe(toPg(text), fix(p)); }
    catch (e) {
      // Mesma mensagem do SQLite, para o resto do sistema tratar igual
      if (e.code === '23505') { const err = new Error(`UNIQUE constraint failed: ${e.table_name || ''}`); err.code = e.code; throw err; }
      throw e;
    }
  }
  let ready = null;
  const db = {
    kind: 'postgres',
    // Cria as tabelas na primeira vez (uma instância por vez, com trava)
    init() {
      if (!ready) {
        ready = sql.begin(async (t) => {
          await t.unsafe('SELECT pg_advisory_xact_lock(424242)');
          await t.unsafe(PG_SCHEMA);
        }).catch((e) => { ready = null; throw e; });
      }
      return ready;
    },
    async one(text, ...p) { const r = await q(text, p); return r[0] ? { ...r[0] } : undefined; },
    async all(text, ...p) { const r = await q(text, p); return r.map((x) => ({ ...x })); },
    async run(text, ...p) {
      let t = text;
      if (/^\s*INSERT\b/i.test(t) && !/\bRETURNING\b/i.test(t)) t += ' RETURNING *';
      const r = await q(t, p);
      return { changes: r.count, lastInsertRowid: r[0] && r[0].id !== undefined ? Number(r[0].id) : undefined };
    },
    async exec(text) { await conn().unsafe(text); },
    async tx(fn) {
      if (als.getStore()) return fn();
      return sql.begin((t) => als.run(t, fn));
    },
    async close() { await sql.end({ timeout: 5 }); },
  };
  return db;
}

// open(':memory:' | arquivo) => SQLite; open('postgres://...') => Postgres
async function open(target) {
  if (/^postgres(ql)?:\/\//.test(String(target))) {
    const db = openPostgres(target);
    await db.init();
    return db;
  }
  return openSqlite(target);
}

module.exports = { open, toPg, usePostgresDriver, SCHEMA, PG_SCHEMA };
