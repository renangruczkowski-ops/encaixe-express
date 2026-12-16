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
  // No Netlify, o endereço do site vem sozinho (variável URL).
  BASE_URL: env('BASE_URL', process.env.URL || 'http://localhost:3000').replace(/\/$/, ''),
  DB_FILE: env('DB_FILE', path.join(ROOT, 'data', 'encaixe.db')),
  // Banco Postgres (Supabase). Quando definido, é usado no lugar do arquivo DB_FILE.
  DATABASE_URL: env('DATABASE_URL', ''),
  // Chave usada para cifrar tokens do WhatsApp guardados no banco (32+ caracteres).
  // Se ficar vazia, o sistema cria uma sozinho e guarda no banco.
  APP_SECRET: env('APP_SECRET', ''),
  // Modo simulação: provedores falsos e caixa de saída visível em /dev/caixa-de-saida.
  SIMULACAO: env('SIMULACAO', '0') === '1',
  // Fuso: o Brasil não tem horário de verão desde 2019. São Paulo = -03:00.
  TZ_OFFSET_MIN: Number(env('TZ_OFFSET_MIN', -180)),

  KIWIFY_WEBHOOK_TOKEN: env('KIWIFY_WEBHOOK_TOKEN', ''),
  OFERTAS: ofertas,
  ATIVACAO_VALIDADE_DIAS: Number(env('ATIVACAO_VALIDADE_DIAS', 30)),

  WA_TEMPLATE_IDIOMA: env('WA_TEMPLATE_IDIOMA', 'pt_BR'),
  WA_GRAPH_VERSION: env('WA_GRAPH_VERSION', 'v21.0'),

  // E-mail do link de ativação e de "esqueci minha senha": simulacao | resend
  EMAIL_PROVIDER: env('EMAIL_PROVIDER', env('SIMULACAO', '0') === '1' ? 'simulacao' : 'resend'),
  RESEND_API_KEY: env('RESEND_API_KEY', ''),
  EMAIL_REMETENTE: env('EMAIL_REMETENTE', 'Encaixe Express <acesso@encaixeexpress.com>'),

  // Envio automático para clientes (adicional WhatsApp Automático): simulacao | whatsapp_cloud
  WHATSAPP_AUTO_PROVIDER: env('WHATSAPP_AUTO_PROVIDER', env('SIMULACAO', '0') === '1' ? 'simulacao' : 'whatsapp_cloud'),

  // Atrás de proxy/hospedagem (Render, Railway, Nginx): usa o IP real do cabeçalho X-Forwarded-For
  TRUST_PROXY: env('TRUST_PROXY', '0') === '1',

  SUPORTE_WHATSAPP: env('SUPORTE_WHATSAPP', '5547999275123'),

  // Senha do painel do dono em /admin (12+ caracteres). Vazio = painel desligado.
  ADMIN_SENHA: env('ADMIN_SENHA', ''),
};

config.COOKIE_SECURE = config.BASE_URL.startsWith('https://');
if (config.SIMULACAO && !config.KIWIFY_WEBHOOK_TOKEN) config.KIWIFY_WEBHOOK_TOKEN = 'token-de-simulacao';

function checkProduction() {
  const faltando = [];
  if (config.SIMULACAO) return faltando;
  if (!config.KIWIFY_WEBHOOK_TOKEN) faltando.push('KIWIFY_WEBHOOK_TOKEN');
  if (config.APP_SECRET && config.APP_SECRET.length < 32) faltando.push('APP_SECRET (32+ caracteres, ou deixe vazio)');
  if (config.EMAIL_PROVIDER === 'simulacao') faltando.push('EMAIL_PROVIDER=resend');
  if (config.EMAIL_PROVIDER === 'resend' && !config.RESEND_API_KEY) faltando.push('RESEND_API_KEY');
  if (config.EMAIL_PROVIDER === 'resend' && !process.env.EMAIL_REMETENTE) faltando.push('EMAIL_REMETENTE (ex.: Encaixe Express <acesso@seudominio.com.br>)');
  if (!config.COOKIE_SECURE) faltando.push('BASE_URL com https://');
  return faltando;
}
config.checkProduction = checkProduction;

module.exports = config;
