'use strict';
// Liga o sistema: abre o banco (arquivo SQLite ou Postgres/Supabase), garante a chave interna e cria o app.
const crypto = require('node:crypto');
const config = require('./config');
const { open } = require('./db');
const { createApp } = require('../app');

async function ensureSecret(db) {
  if (config.APP_SECRET || config.SIMULACAO) return;
  let row = await db.one("SELECT value FROM settings WHERE key = 'app_secret'");
  if (!row) {
    await db.run("INSERT INTO settings (key, value) VALUES ('app_secret', ?) ON CONFLICT (key) DO NOTHING", crypto.randomBytes(32).toString('base64url'));
    row = await db.one("SELECT value FROM settings WHERE key = 'app_secret'");
  }
  config.APP_SECRET = row.value;
}

async function boot(target = config.DATABASE_URL || config.DB_FILE, opts = {}) {
  const db = await open(target);
  await ensureSecret(db);
  const app = createApp({ db, ...opts });
  return { db, app };
}

// Limpeza de sessões, códigos e tentativas vencidas
async function cleanup(db) {
  const t = Date.now();
  await db.run('DELETE FROM sessions WHERE expires_at < ?', t);
  await db.run('DELETE FROM otp_codes WHERE expires_at < ?', t - 86400000);
  await db.run('DELETE FROM login_links WHERE expires_at < ?', t);
  await db.run('DELETE FROM admin_sessions WHERE expires_at < ?', t);
  await db.run('DELETE FROM rate_hits WHERE at < ?', t - 86400000);
}

module.exports = { boot, cleanup, ensureSecret };
