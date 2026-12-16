'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS professionals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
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
`;

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  // Migrações simples (colunas novas em bancos já existentes)
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols('professionals').includes('password_hash')) db.exec('ALTER TABLE professionals ADD COLUMN password_hash TEXT');
  if (!cols('clients').includes('password_hash')) db.exec('ALTER TABLE clients ADD COLUMN password_hash TEXT');
  if (!cols('slots').includes('margin_min')) db.exec('ALTER TABLE slots ADD COLUMN margin_min INTEGER NOT NULL DEFAULT 0');
  // Transação síncrona: BEGIN IMMEDIATE trava a escrita até o COMMIT.
  db.tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { try { db.exec('ROLLBACK'); } catch (_) { /* já revertido */ } throw e; }
  };
  db.one = (sql, ...p) => db.prepare(sql).get(...p);
  db.all = (sql, ...p) => db.prepare(sql).all(...p);
  db.run = (sql, ...p) => db.prepare(sql).run(...p);
  return db;
}

module.exports = { open };
