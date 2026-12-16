'use strict';
// Build do Netlify: monta a pasta "public" só com as telas do sistema (nada do servidor vai para o público).
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'public');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'ui'), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'ui'))) fs.copyFileSync(path.join(ROOT, 'ui', f), path.join(OUT, 'ui', f));
fs.copyFileSync(path.join(ROOT, 'ui', 'sw.js'), path.join(OUT, 'sw.js'));
fs.writeFileSync(path.join(OUT, 'robots.txt'), 'User-agent: *\nAllow: /$\nDisallow: /app\nDisallow: /studio/\nDisallow: /ativar/\nDisallow: /admin\nDisallow: /api/\n');
console.log('Encaixe Express: pasta public pronta (' + fs.readdirSync(path.join(OUT, 'ui')).length + ' arquivos de tela).');
