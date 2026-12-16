// Netlify Function: todo o servidor do Encaixe Express (API, webhook da Kiwify e links de entrada).
// Os dados ficam no Supabase (variável DATABASE_URL).
import postgres from 'postgres';
import bootMod from '../../server/lib/boot.js';
import dbMod from '../../server/lib/db.js';
import webMod from '../../server/lib/web.js';
import cfg from '../../server/lib/config.js';

dbMod.usePostgresDriver(postgres);
const { boot } = bootMod;
const { handleWebRequest } = webMod;

let starting = null;
function getApp() {
  if (!starting) starting = boot().catch((e) => { starting = null; throw e; });
  return starting;
}

function missing() {
  const faltando = cfg.checkProduction();
  if (!cfg.DATABASE_URL) faltando.unshift('DATABASE_URL (endereço de conexão do Supabase)');
  return faltando;
}

export default async (request, context) => {
  // Endereço do site: variável BASE_URL, ou URL do Netlify, ou o próprio endereço acessado.
  if (!/^https:\/\//.test(cfg.BASE_URL) || /localhost/.test(cfg.BASE_URL)) {
    cfg.BASE_URL = new URL(request.url).origin;
    cfg.COOKIE_SECURE = cfg.BASE_URL.startsWith('https://');
  }
  const faltando = missing();
  if (faltando.length) {
    console.error('Configuração incompleta. Defina no Netlify (Site configuration → Environment variables): ' + faltando.join(', '));
    return Response.json({ erro: 'O sistema ainda não foi configurado. Falta no Netlify: ' + faltando.join(', ') + '. Depois de salvar, faça um novo deploy.' }, { status: 503 });
  }
  let app;
  try { ({ app } = await getApp()); }
  catch (e) {
    console.error('Banco de dados:', e.message);
    return Response.json({ erro: 'Não foi possível conectar ao banco de dados (Supabase). Confira a DATABASE_URL.' }, { status: 503 });
  }
  return handleWebRequest(app, request, context && context.ip);
};

export const config = { path: ['/api/*', '/entrar/link/*'] };
