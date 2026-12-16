'use strict';
// Teste de ponta a ponta no celular (iPhone 13 emulado), em modo simulação.
// Uso: npm run test:celular   (precisa do Playwright com Chromium instalado)
process.removeAllListeners('warning');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const H = require('./helpers');

const PORT = 3200 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = path.join(__dirname, 'screens');
const ROOT = path.resolve(__dirname, '..');
const DIA = (() => { const d = new Date(Date.now() - 3 * 3600000); d.setUTCDate(d.getUTCDate() + 2); return d.toISOString().slice(0, 10); })();
const resultados = [];

function step(nome, ok, extra = '') { resultados.push({ nome, ok, extra }); console.log(`${ok ? '✔' : '✘'} ${nome}${extra ? ' — ' + extra : ''}`); }

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ee-')), 'e2e.db');
  const srv = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'server/server.js'], {
    cwd: ROOT, env: { ...process.env, SIMULACAO: '1', PORT: String(PORT), BASE_URL: BASE, DB_FILE: dbFile, KIWIFY_WEBHOOK_TOKEN: 'token-e2e', ADMIN_SENHA: 'senha-do-dono-e2e' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((r) => srv.stdout.on('data', (d) => { if (String(d).includes('rodando')) r(); }));
  const browser = await chromium.launch();
  const erros = [];
  const phone = async () => {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'pt-BR' });
    // Links do WhatsApp: em vez de sair para a internet, registra a URL aberta
    await ctx.route(/https:\/\/(wa\.me|api\.whatsapp\.com)\/.*/, (route) => route.fulfill({ contentType: 'text/html', body: '<h1>WhatsApp</h1>' }));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => erros.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.text()) && !/ERR_|Failed to load resource/.test(m.text())) erros.push(m.text()); });
    return { ctx, page };
  };
  const shot = (page, nome) => page.screenshot({ path: path.join(SHOTS, nome + '.png'), fullPage: false });
  const noOverflow = async (page, nome) => { const w = await page.evaluate(() => document.documentElement.scrollWidth); step(`sem rolagem lateral: ${nome}`, w <= 390, `largura ${w}px`); };

  try {
    // ---------- 1. Compra aprovada → ativação → cadastro → painel ----------
    const dev = H.device(BASE);
    const compra = await dev.post('/api/dev/simular-kiwify', { pacote: 'base', email: 'ana.compra@example.com', nome: 'Ana Souza' });
    step('Kiwify (simulado): compra aprovada gera link de ativação', !!compra.body.link_ativacao);

    const pro = await phone();
    await pro.page.goto(compra.body.link_ativacao);
    await pro.page.getByText('Pagamento aprovado').waitFor();
    await shot(pro.page, '01-ativacao');
    await pro.page.fill('#a-nome', 'Ana Souza');
    await pro.page.fill('#a-tel', '(11) 98888-1111');
    await pro.page.fill('#a-est', 'Unhas da Ana');
    await pro.page.fill('#a-pw', 'ana12345');
    await pro.page.click('text=Criar meu estúdio');
    await pro.page.waitForURL('**/app/painel**');
    await pro.page.locator('#slink').waitFor();
    const link = await pro.page.textContent('#slink');
    step('Ativação → cadastro → painel com link do estúdio', /\/studio\/unhas-da-ana$/.test(link), link);
    const share = await pro.page.getAttribute('#shwa', 'href');
    step('Botão "Compartilhar no WhatsApp" leva o link do estúdio', share.startsWith('https://wa.me/?text=') && decodeURIComponent(share).includes('/studio/unhas-da-ana'));
    await pro.ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE }).catch(() => {});
    await pro.page.click('#cp');
    await pro.page.getByText('Link copiado').waitFor();
    step('Botão "Copiar link" funciona', true);
    await shot(pro.page, '02-painel-inicio');
    await noOverflow(pro.page, 'painel');

    // Serviços
    // aparência do app dos vídeos
    const visual = await pro.page.evaluate(() => ({ hero: document.querySelector('.hero h1').textContent, tabs: [...document.querySelectorAll('.vtab')].map((t) => t.textContent.replace(/\d+/g, '').trim()), comoUsar: !!document.querySelector('#hguia') }));
    step('Painel no visual dos vídeos (Uma cliente desmarcou? · Vaga/Fila/Mensagens · Como usar)', visual.hero === 'Uma cliente desmarcou?' && visual.tabs.join() === 'Vaga,Fila,Mensagens' && visual.comoUsar, visual.tabs.join(' / '));
    await pro.page.click('.short [data-go=servicos]');
    for (const [n, d] of [['Manutenção', '60'], ['Alongamento', '90']]) {
      await pro.page.fill('#s-nome', n); await pro.page.fill('#s-dur', d);
      await pro.page.click('text=Adicionar serviço');
      await pro.page.locator('.appt b', { hasText: n }).waitFor();
    }
    step('Serviços cadastrados com duração', true);
    await shot(pro.page, '03-servicos');
    // Pacote básico: Agenda bloqueada
    await pro.page.click('.short [data-go=agenda]');
    await pro.page.getByText('Este recurso não está no seu pacote').waitFor();
    step('Pacote R$ 12,90: aba Agenda aparece bloqueada', true);
    await shot(pro.page, '04-agenda-bloqueada');

    // ---------- 2. Link do estúdio → cadastro da cliente ----------
    async function clienteEntra(nome, tel, svc, inicio, fim, shotName) {
      const c = await phone();
      await c.page.goto(BASE + '/studio/unhas-da-ana');
      await c.page.getByText('Estúdio de Ana Souza').waitFor();
      if (shotName) await shot(c.page, shotName + '-a-estudio');
      await c.page.fill('#c-nome', nome);
      await c.page.fill('#pc-tel', tel);
      await c.page.fill('#c-pw', 'senha' + nome.toLowerCase());
      if (shotName) await shot(c.page, shotName + '-b-cadastro');
      await c.page.click('#c-go');
      await c.page.locator('#pedir').waitFor();
      await c.page.click('#pedir');
      await c.page.selectOption('#p-svc', { label: svc });
      await c.page.click('.seg button[data-modo=data]');
      await c.page.fill('[data-date]', DIA);
      await c.page.selectOption('[data-ini]', inicio);
      await c.page.selectOption('[data-fim]', fim);
      if (shotName) await shot(c.page, shotName + '-c-pedido');
      await c.page.click('text=Enviar pedido');
      await c.page.locator('.st', { hasText: 'Na lista de espera' }).waitFor();
      return c;
    }
    const bia = await clienteEntra('Bia', '(11) 94444-1111', 'Alongamento · 1h30', '16:00', '20:00');
    const ju = await clienteEntra('Ju', '(11) 92222-3333', 'Manutenção · 1h', '15:00', '19:00', '05-cliente');
    step('Cliente entra pelo link com nome + WhatsApp + senha (sem código) e pede encaixe no estúdio certo', true);
    await shot(ju.page, '06-cliente-meus-pedidos');
    await noOverflow(ju.page, 'área da cliente');

    // ---------- 4. Profissional recebe o pedido, encontra a cliente e confirma ----------
    await pro.page.click('[data-nav="/app/painel"]');
    await pro.page.click('.vtab[data-tab=fila]');
    await pro.page.locator('.q-item b', { hasText: 'Ju' }).waitFor();
    const ordem = await pro.page.$$eval('.q-item .m-main > b', (els) => els.map((e) => e.textContent));
    step('Lista de espera na ordem de entrada', JSON.stringify(ordem) === '["Bia","Ju"]', ordem.join(', '));
    await shot(pro.page, '07-lista-de-espera');
    await pro.page.click('.vtab[data-tab=vaga]');
    await pro.page.click('#dch [data-dd=x]');
    await pro.page.fill('#v-data', DIA);
    await pro.page.dispatchEvent('#v-data', 'change');
    await pro.page.selectOption('#v-ini', '15:00');
    await pro.page.selectOption('#v-fim', '16:30');
    await shot(pro.page, '08a-qual-horario-abriu');
    await pro.page.click('text=Ver quem cabe nessa vaga');
    await pro.page.locator('.match.fit').first().waitFor();
    const nomes = await pro.page.$$eval('.match.fit b', (els) => els.map((e) => e.textContent));
    const sug = await pro.page.textContent('.match.fit .tag');
    step('Vaga 15h–16h30 sugere somente a Ju, às 15h', nomes.length === 1 && nomes[0] === 'Ju' && sug.includes('Cabe: 15h–16h'), `${nomes.join(',')} · ${sug.trim()}`);
    await pro.page.click('details.others summary');
    const motivo = await pro.page.textContent('.match.nofit .tag');
    step('Bia aparece em "não cabem" com o motivo', motivo.includes('Só a partir das 16h: faltam 60 min'), motivo.trim());
    await shot(pro.page, '08-encontrar-encaixe');
    await pro.page.click('.match.fit');
    await pro.page.click('#bcp');
    await pro.page.locator('#bcp.done').waitFor();
    step('"Copiar convite" fica verde: ✓ Convite copiado', true);
    await pro.page.locator('#bwa').waitFor();
    const waHref = await pro.page.getAttribute('#bwa', 'href');
    const [popup] = await Promise.all([pro.ctx.waitForEvent('page'), pro.page.click('#bwa')]);
    await popup.waitForLoadState();
    const aberto = decodeURIComponent(popup.url());
    step('Convite abre o WhatsApp da cliente com a mensagem preenchida', aberto.startsWith('https://wa.me/5511922223333?text=') && aberto.includes('às 15h') && aberto.includes('manutenção'), aberto.slice(0, 110) + '…');
    await popup.close();
    await shot(pro.page, '09-convite');
    await new Promise((r) => setTimeout(r, 400));
    await pro.page.click('#bconf');
    await pro.page.getByText('Vaga confirmada!').waitFor();
    step('Profissional confirma a vaga', true);
    await shot(pro.page, '10-confirmada');

    // Cliente vê a confirmação
    await ju.page.reload();
    await ju.page.locator('.st', { hasText: 'Encaixe confirmado' }).waitFor();
    const linha = await ju.page.textContent('#mp');
    step('Área da cliente mostra o encaixe confirmado', linha.includes('às 15h'));
    await shot(ju.page, '11-cliente-confirmado');
    const biaStatus = await bia.page.reload().then(() => bia.page.textContent('#mp'));
    step('Bia continua na lista de espera', biaStatus.includes('Na lista de espera'));

    // ---------- 3. Cliente volta e entra em um segundo estúdio ----------
    const compra2 = await dev.post('/api/dev/simular-kiwify', { pacote: 'base', email: 'rita@example.com' });
    const rita = H.device(BASE);
    const tk = compra2.body.link_ativacao.split('/ativar/')[1];
    await rita.post('/api/ativacao/' + tk, { nome: 'Rita Alves', whatsapp: '31955554444', estudio: 'Esmalteria Rita', senha: 'rita1234' });
    await rita.post('/api/pro/servicos', { nome: 'Esmaltação', duracao: 40 });

    const volta = await phone();
    await volta.page.goto(BASE + '/app');
    await shot(volta.page, '12-entrada');
    await noOverflow(volta.page, 'tela de entrada');
    const entrada = await volta.page.$$eval('input[type=password]', (e) => e.length);
    step('Tela de entrada não pede login: só "Já tenho cadastro" leva ao login', entrada === 0);
    await volta.page.click('text=Sou a Profissional');
    const proGate = await volta.page.evaluate(() => ({ login: !!document.querySelector('input[type=password]'), ativar: !!document.querySelector('#em') }));
    step('"Sou a Profissional" é só para ativar a compra', !proGate.login && proGate.ativar);
    await shot(volta.page, '12b-sou-a-profissional');
    await volta.page.click('.back');
    await volta.page.click('text=Sou cliente');
    const cliGate = await volta.page.evaluate(() => ({ login: !!document.querySelector('input[type=password]'), link: !!document.querySelector('#lk') }));
    step('"Sou cliente" é só para entrar pelo link do estúdio', !cliGate.login && cliGate.link);
    await volta.page.click('.back');
    await volta.page.click('text=Já tenho cadastro');
    await volta.page.fill('#l-tel', '11922223333');
    await volta.page.fill('#l-pw', 'errada');
    await volta.page.click('#fl button[type=submit]');
    await volta.page.getByText('WhatsApp ou senha não conferem').waitFor();
    step('Senha errada não entra', true);
    await volta.page.fill('#l-pw', 'senhaju');
    await shot(volta.page, '12c-ja-tenho-cadastro');
    await volta.page.click('#fl button[type=submit]');
    await volta.page.waitForURL('**/app/meus-estudios');
    await volta.page.locator('.choice b', { hasText: 'Unhas da Ana' }).waitFor();
    await shot(volta.page, '13-cliente-meus-estudios');
    await volta.page.click('.choice:has-text("Unhas da Ana")');
    await volta.page.locator('.st', { hasText: 'Encaixe confirmado' }).waitFor();
    step('Cliente volta em outro aparelho com WhatsApp + senha e encontra os pedidos', true);
    await volta.page.goto(BASE + '/studio/esmalteria-rita');
    await volta.page.getByText('Continuar como Ju?').waitFor();
    await volta.page.click('#entrar');
    await volta.page.locator('h1', { hasText: 'Esmalteria Rita' }).waitFor();
    await volta.page.locator('#pedir').waitFor();
    step('Mesma conta entra em um segundo estúdio', true);
    await shot(volta.page, '14-segundo-estudio');
    await volta.page.goto(BASE + '/app/meus-estudios');
    await volta.page.locator('.choice b', { hasText: 'Esmalteria Rita' }).waitFor();
    const estudios = await volta.page.$$eval('.choice b', (els) => els.map((e) => e.textContent));
    step('Tela da cliente lista os dois estúdios', estudios.includes('Unhas da Ana') && estudios.includes('Esmalteria Rita'), estudios.join(', '));

    // ---------- Esqueci a senha (cliente): código gerado pelo estúdio ----------
    await pro.page.goto(BASE + '/app/painel/fila');
    await pro.page.locator('.q-item', { hasText: 'Bia' }).locator('.del').click();
    await pro.page.click('[data-cod]');
    await pro.page.locator('.bigcode').waitFor();
    const codigo = (await pro.page.textContent('.bigcode')).replace(/\D/g, '');
    await shot(pro.page, '17-codigo-nova-senha');
    const esq = await phone();
    await esq.page.goto(BASE + '/app/entrar');
    await esq.page.fill('#l-tel', '11944441111');
    await esq.page.click('#esq');
    await esq.page.click('#fe button[type=submit]');
    await esq.page.locator('#n-cod').waitFor();
    await esq.page.fill('#n-cod', codigo);
    await esq.page.fill('#n-pw', 'biaNova1');
    await shot(esq.page, '18-cliente-nova-senha');
    await esq.page.click('#fn button[type=submit]');
    await esq.page.waitForURL('**/app/meus-estudios');
    const esq2 = H.device(BASE);
    const relog = await esq2.post('/api/entrar', { whatsapp: '11944441111', senha: 'biaNova1' });
    step('Cliente esqueceu a senha: estúdio gera o código e ela cria outra', codigo.length === 6 && relog.body.cliente === true, 'código ' + codigo.length + ' dígitos');

    // ---------- Cliente que já tem cadastro abre um link novo: só pede a senha ----------
    const nova = await phone();
    await nova.page.goto(BASE + '/studio/esmalteria-rita');
    await nova.page.fill('#c-nome', 'Bia');
    await nova.page.fill('#pc-tel', '11944441111');
    await nova.page.fill('#c-pw', 'outraqualquer');
    await nova.page.click('#c-go');
    await nova.page.getByText('Você já tem cadastro').waitFor();
    const nomeEscondido = await nova.page.evaluate(() => document.querySelector('#nome-box').classList.contains('hidden'));
    await nova.page.fill('#c-pw', 'biaNova1');
    await nova.page.click('#c-go');
    await nova.page.locator('#pedir').waitFor();
    step('WhatsApp já cadastrado em link novo: pede só a senha', nomeEscondido);

    // ---------- 5. Isolamento visto pelo navegador ----------
    const r = await rita.get('/api/pro/lista');
    step('Rita não vê a lista da Ana', r.body.pedidos.length === 0);

    // ---------- Pacote completo no celular ----------
    const compra3 = await dev.post('/api/dev/simular-kiwify', { pacote: 'completo', email: 'gabi@example.com' });
    const g = await phone();
    await g.page.goto(compra3.body.link_ativacao);
    await g.page.fill('#a-nome', 'Gabi Rocha'); await g.page.fill('#a-tel', '48999990003'); await g.page.fill('#a-est', 'Gabi Studio'); await g.page.fill('#a-pw', 'gabi1234');
    await g.page.click('text=Criar meu estúdio');
    await g.page.waitForURL('**/app/painel**');
    await g.page.click('.short [data-go=agenda]');
    await g.page.getByText('+ Novo atendimento').waitFor();
    await shot(g.page, '15-agenda-liberada');
    await g.page.click('.short [data-go=whatsapp]');
    await g.page.getByText('Conectar número comercial').waitFor();
    await shot(g.page, '16-whatsapp-automatico');
    step('Pacote R$ 16,88: Agenda e WhatsApp Automático liberados no celular', true);

    // ---------- Painel do dono ----------
    const dono = await phone();
    await dono.page.goto(BASE + '/admin');
    await dono.page.fill('#ad-pw', 'errada');
    await dono.page.click('#fa button[type=submit]');
    await dono.page.getByText('Senha incorreta').waitFor();
    await dono.page.fill('#ad-pw', 'senha-do-dono-e2e');
    await dono.page.click('#fa button[type=submit]');
    await dono.page.locator('.kpi.big').waitFor();
    await dono.page.locator('#lst .q-item').first().waitFor();
    const fat = await dono.page.textContent('.kpi.big b');
    await shot(dono.page, '19-painel-do-dono');
    await noOverflow(dono.page, 'painel do dono');
    await dono.page.click('.vtab[data-tab=profissionais]');
    await dono.page.locator('#lst .q-item', { hasText: 'Unhas da Ana' }).waitFor();
    await dono.page.locator('#lst .q-item', { hasText: 'Unhas da Ana' }).locator('[data-ls]').click();
    const linkSenha = await dono.page.textContent('.sheet pre.box');
    step('Painel do dono: senha, faturamento, estúdios e link de suporte', fat.includes('R$') && /\/entrar\/link\//.test(linkSenha), fat.trim());
    await dono.page.goto(BASE + '/privacidade');
    await dono.page.getByText('Privacidade e dados').waitFor();
    step('Página de privacidade (LGPD) no ar', true);
    await pro.page.goto(BASE + '/app/painel');
    await pro.page.locator('.short').waitFor();
    const inst = await pro.page.locator('[data-inst]').count();
    const man = await (await fetch(BASE + '/ui/manifest.webmanifest')).json();
    step('App instalável: manifesto e botão "Instalar app" no painel', inst === 1 && man.display === 'standalone' && man.icons.length === 3);

    step('Sem erros de JavaScript nas páginas', erros.length === 0, erros.slice(0, 3).join(' | '));
  } catch (e) {
    step('Execução', false, e.message);
  } finally {
    await browser.close();
    srv.kill();
  }
  const falhas = resultados.filter((x) => !x.ok).length;
  console.log(`\n${resultados.length - falhas}/${resultados.length} verificações ok. Capturas em test/screens/`);
  fs.writeFileSync(path.join(SHOTS, 'resultado.json'), JSON.stringify(resultados, null, 1));
  process.exit(falhas ? 1 : 0);
}
main();
