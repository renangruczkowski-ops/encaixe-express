'use strict';
// Toda a configuração vem de variáveis de ambiente. Veja .env.example.
const fs = require('node:fs');
const path = require('node:path');

// Carrega um arquivo .env simples (CHAVE=valor), se existir, sem sobrescrever o ambiente.
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
const ROOT = path.resolve(__dirname, '..', '..');
loadDotEnv(path.join(ROOT, '.env'));

const env = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);

const DEFAULT_OFERTAS = {
  // código do link de checkout (ou ID da oferta/produto na Kiwify) -> pacote
  '6uu9fod': 'base',
  'ATH6p6C': 'agenda',
  'x2UvqtT': 'whatsapp',
  'gCkpF73': 'completo',
};

let ofertas = DEFAULT_OFERTAS;
if (env('KIWIFY_OFERTAS')) {
  try { ofertas = JSON.parse(env('KIWIFY_OFERTAS')); }
  catch (e) { throw new Error('KIWIFY_OFERTAS não é um JSON válido'); }
}

const config = {
  ROOT,
  PORT: Number(env('PORT', 3000)),
  BASE_URL: env('BASE_URL', 'http://localhost:3000').replace(/\/$/, ''),
  DB_FILE: env('DB_FILE', path.join(ROOT, 'data', 'encaixe.db')),
  // Chave usada para cifrar tokens do WhatsApp guardados no banco (32+ caracteres).
  APP_SECRET: env('APP_SECRET', ''),
  // Modo simulação: provedores falsos e caixa de saída visível em /dev/caixa-de-saida.
  SIMULACAO: env('SIMULACAO', '0') === '1',
  // Fuso: o Brasil não tem horário de verão desde 2019. São Paulo = -03:00.
  TZ_OFFSET_MIN: Number(env('TZ_OFFSET_MIN', -180)),

  KIWIFY_WEBHOOK_TOKEN: env('KIWIFY_WEBHOOK_TOKEN', ''),
  OFERTAS: ofertas,
  ATIVACAO_VALIDADE_DIAS: Number(env('ATIVACAO_VALIDADE_DIAS', 30)),

  // Código de acesso (verificação do número): simulacao | whatsapp_cloud | twilio_verify
  OTP_PROVIDER: env('OTP_PROVIDER', 'simulacao'),
  // WhatsApp Cloud API (Meta) da plataforma, usado para enviar o código de acesso
  WA_PLATAFORMA_PHONE_NUMBER_ID: env('WA_PLATAFORMA_PHONE_NUMBER_ID', ''),
  WA_PLATAFORMA_TOKEN: env('WA_PLATAFORMA_TOKEN', ''),
  WA_OTP_TEMPLATE: env('WA_OTP_TEMPLATE', 'codigo_acesso'),
  WA_TEMPLATE_IDIOMA: env('WA_TEMPLATE_IDIOMA', 'pt_BR'),
  WA_GRAPH_VERSION: env('WA_GRAPH_VERSION', 'v21.0'),
  // Twilio Verify (SMS ou WhatsApp)
  TWILIO_ACCOUNT_SID: env('TWILIO_ACCOUNT_SID', ''),
  TWILIO_AUTH_TOKEN: env('TWILIO_AUTH_TOKEN', ''),
  TWILIO_VERIFY_SERVICE_SID: env('TWILIO_VERIFY_SERVICE_SID', ''),
  TWILIO_CANAL: env('TWILIO_CANAL', 'whatsapp'),

  // E-mail do link de ativação: simulacao | resend
  EMAIL_PROVIDER: env('EMAIL_PROVIDER', 'simulacao'),
  RESEND_API_KEY: env('RESEND_API_KEY', ''),
  EMAIL_REMETENTE: env('EMAIL_REMETENTE', 'Encaixe Express <acesso@encaixeexpress.com>'),

  // Envio automático para clientes (adicional WhatsApp Automático): simulacao | whatsapp_cloud
  WHATSAPP_AUTO_PROVIDER: env('WHATSAPP_AUTO_PROVIDER', 'simulacao'),

  // Atrás de proxy/hospedagem (Render, Railway, Nginx): usa o IP real do cabeçalho X-Forwarded-For
  TRUST_PROXY: env('TRUST_PROXY', '0') === '1',

  SUPORTE_WHATSAPP: env('SUPORTE_WHATSAPP', '5547999275123'),
};

config.COOKIE_SECURE = config.BASE_URL.startsWith('https://');
if (config.SIMULACAO && !config.KIWIFY_WEBHOOK_TOKEN) config.KIWIFY_WEBHOOK_TOKEN = 'token-de-simulacao';

function checkProduction() {
  const faltando = [];
  if (config.SIMULACAO) return faltando;
  if (!config.KIWIFY_WEBHOOK_TOKEN) faltando.push('KIWIFY_WEBHOOK_TOKEN');
  if (!config.APP_SECRET || config.APP_SECRET.length < 32) faltando.push('APP_SECRET (32+ caracteres)');
  if (config.OTP_PROVIDER === 'simulacao') faltando.push('OTP_PROVIDER (whatsapp_cloud ou twilio_verify)');
  if (config.OTP_PROVIDER === 'whatsapp_cloud' && (!config.WA_PLATAFORMA_PHONE_NUMBER_ID || !config.WA_PLATAFORMA_TOKEN)) faltando.push('WA_PLATAFORMA_PHONE_NUMBER_ID / WA_PLATAFORMA_TOKEN');
  if (config.OTP_PROVIDER === 'twilio_verify' && (!config.TWILIO_ACCOUNT_SID || !config.TWILIO_AUTH_TOKEN || !config.TWILIO_VERIFY_SERVICE_SID)) faltando.push('TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_VERIFY_SERVICE_SID');
  if (config.EMAIL_PROVIDER === 'simulacao') faltando.push('EMAIL_PROVIDER=resend');
  if (config.EMAIL_PROVIDER === 'resend' && !config.RESEND_API_KEY) faltando.push('RESEND_API_KEY');
  if (config.WHATSAPP_AUTO_PROVIDER === 'simulacao') faltando.push('WHATSAPP_AUTO_PROVIDER=whatsapp_cloud');
  if (!config.COOKIE_SECURE) faltando.push('BASE_URL com https://');
  return faltando;
}
config.checkProduction = checkProduction;

module.exports = config;
