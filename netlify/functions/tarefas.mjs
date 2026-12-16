// Netlify Scheduled Function: lembretes automáticos (adicional WhatsApp Automático) e limpeza.
// Roda a cada 10 minutos (horário UTC; o intervalo não depende do fuso).
import postgres from 'postgres';
import bootMod from '../../server/lib/boot.js';
import dbMod from '../../server/lib/db.js';
import cfg from '../../server/lib/config.js';

dbMod.usePostgresDriver(postgres);
const { boot, cleanup } = bootMod;
let starting = null;

export default async () => {
  if (!cfg.DATABASE_URL) return;
  if (!starting) starting = boot().catch((e) => { starting = null; throw e; });
  const { app, db } = await starting;
  const enviados = await app.runReminders();
  if (enviados) console.log(`Lembretes enviados: ${enviados}`);
  if (new Date().getUTCMinutes() < 10) await cleanup(db); // uma vez por hora
};

export const config = { schedule: '*/10 * * * *' };
