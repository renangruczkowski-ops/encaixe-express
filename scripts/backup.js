'use strict';
// Cópia de segurança do banco, com o sistema rodando: node scripts/backup.js [pasta]
// Gera backups/encaixe-AAAA-MM-DD-HHMM.db e mantém os 30 mais recentes.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../server/lib/config');

const dir = path.resolve(process.argv[2] || path.join(path.dirname(config.DB_FILE), 'backups'));
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const dest = path.join(dir, `encaixe-${stamp}.db`);
if (fs.existsSync(dest)) fs.unlinkSync(dest);
const db = new DatabaseSync(config.DB_FILE);
db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
db.close();
const antigos = fs.readdirSync(dir).filter((f) => /^encaixe-.*\.db$/.test(f)).sort().reverse().slice(30);
for (const f of antigos) fs.unlinkSync(path.join(dir, f));
console.log('Backup salvo em ' + dest);
