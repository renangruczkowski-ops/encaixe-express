'use strict';
const http = require('node:http');
const config = require('./lib/config');
const { open } = require('./lib/db');
const { createApp } = require('./app');

const faltando = config.checkProduction();
if (!config.SIMULACAO && faltando.length) {
  console.error('Configuração de produção incompleta. Defina:\n - ' + faltando.join('\n - '));
  console.error('Para testar sem integrações reais, rode com SIMULACAO=1.');
  process.exit(1);
}

const db = open(config.DB_FILE);
const app = createApp({ db });
const server = http.createServer((req, res) => { app.handle(req, res); });

server.listen(config.PORT, () => {
  console.log(`Encaixe Express rodando em ${config.BASE_URL} (porta ${config.PORT})`);
  if (config.SIMULACAO) console.log('MODO SIMULAÇÃO (só para testes): e-mails e mensagens ficam na caixa de saída em /dev');
});

// Lembretes automáticos (adicional WhatsApp Automático): verifica a cada minuto.
const timer = setInterval(() => { app.runReminders().catch((e) => console.error('Lembretes:', e.message)); }, 60000);
timer.unref();

// Limpeza diária de sessões e códigos vencidos
setInterval(() => {
  const t = Date.now();
  db.run('DELETE FROM sessions WHERE expires_at < ?', t);
  db.run('DELETE FROM otp_codes WHERE expires_at < ?', t - 86400000);
  db.run('DELETE FROM login_links WHERE expires_at < ?', t);
  db.run('DELETE FROM admin_sessions WHERE expires_at < ?', t);
}, 3600000).unref();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); db.close(); process.exit(0); });
