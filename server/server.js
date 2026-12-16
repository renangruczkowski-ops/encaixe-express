'use strict';
const http = require('node:http');
const config = require('./lib/config');
const { boot, cleanup } = require('./lib/boot');

const faltando = config.checkProduction();
if (!config.SIMULACAO && faltando.length) {
  console.error('Configuração de produção incompleta. Defina:\n - ' + faltando.join('\n - '));
  console.error('Para testar sem integrações reais, rode com SIMULACAO=1.');
  process.exit(1);
}

boot().then(({ db, app }) => {
  const server = http.createServer((req, res) => { app.handle(req, res); });
  server.listen(config.PORT, () => {
    console.log(`Encaixe Express rodando em ${config.BASE_URL} (porta ${config.PORT}) · banco: ${db.kind}`);
    if (config.SIMULACAO) console.log('MODO SIMULAÇÃO (só para testes): e-mails e mensagens ficam na caixa de saída em /dev');
  });
  // Lembretes automáticos (adicional WhatsApp Automático): verifica a cada minuto.
  setInterval(() => { app.runReminders().catch((e) => console.error('Lembretes:', e.message)); }, 60000).unref();
  // Limpeza de hora em hora
  setInterval(() => { cleanup(db).catch((e) => console.error('Limpeza:', e.message)); }, 3600000).unref();
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); db.close().finally(() => process.exit(0)); });
}).catch((e) => {
  console.error('Não foi possível ligar o sistema:', e.message);
  process.exit(1);
});
