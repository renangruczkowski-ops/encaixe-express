'use strict';
/* Encaixe Express: aplicativo (profissional e cliente). Sem dependências. */
(() => {
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DIAS_FULL = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + m; };
const fmtHora = (t) => { const m = typeof t === 'number' ? t : toMin(t); return m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${Math.floor(m / 60)}h`; };
const dateBR = (iso) => (iso ? iso.split('-').reverse().slice(0, 2).join('/') : '');
const weekday = (iso) => new Date(iso + 'T12:00:00').getDay();
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const durTxt = (m) => (m >= 60 ? (m % 60 ? `${Math.floor(m / 60)}h${m % 60}` : `${m / 60}h`) : `${m} min`);
const initial = (n) => esc((String(n || '?').trim()[0] || '?').toUpperCase());
const first = (n) => String(n || '').split(' ')[0];
const LOGO = '<img class="logo" src="/ui/logo.svg" alt="Encaixe Express">';
const STATUS = { pendente: 'Na lista de espera', convidada: 'Convite enviado', confirmado: 'Encaixe confirmado', recusado: 'Recusado', encerrado: 'Encerrado' };
const TIMES = (() => { const a = []; for (let m = 6 * 60; m <= 23 * 60; m += 15) a.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`); return a; })();
const timeOpts = (sel) => TIMES.map((t) => `<option value="${t}" ${t === sel ? 'selected' : ''}>${t}</option>`).join('');

// Modo demonstração (arquivo único, sem servidor): rotas ficam depois do # na URL.
const DEMO = !!window.EE_DEMO;
let demoRoute = DEMO ? (window.EE_DEMO.inicio || '/app') : null;
const R = {
  path: () => (DEMO ? demoRoute.split('?')[0] : location.pathname),
  search: () => (DEMO ? '?' + (demoRoute.split('?')[1] || '') : location.search),
  set: (p, replace) => {
    if (DEMO) { demoRoute = p; return; }
    if (replace) history.replaceState(null, '', p); else history.pushState(null, '', p);
  },
};
let CFG = { simulacao: false };
let ME = { profissional: null, cliente: null };
let pollTimer = null;

// ---------- API ----------
async function api(method, url, body) {
  const opt = { method, headers: { 'x-ee': '1' }, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch(url, opt);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.erro || 'Não foi possível concluir. Tente de novo.'); e.status = r.status; e.data = j; throw e; }
  return j;
}
const loadMe = async () => { ME = await api('GET', '/api/eu'); return ME; };

// ---------- UI helpers ----------
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2800); }
function modal(html, onMount) {
  const m = $('#modal'), s = $('#sheet');
  s.innerHTML = html; m.classList.add('on');
  const close = () => m.classList.remove('on');
  m.onclick = (e) => { if (e.target === m) close(); };
  $$('[data-close]', s).forEach((b) => b.addEventListener('click', close));
  if (onMount) onMount(s, close);
  return close;
}
// Pergunta de confirmação dentro da página (o confirm() do navegador é bloqueado em alguns visualizadores)
function ask(text) {
  return new Promise((resolve) => {
    modal(`<h3>${esc(text)}</h3><div class="row mt"><button class="btn" data-n>Voltar</button><button class="btn main" data-y>Confirmar</button></div>`, (s, close) => {
      $('[data-y]', s).addEventListener('click', () => { close(); resolve(true); });
      $('[data-n]', s).addEventListener('click', () => { close(); resolve(false); });
    });
  });
}
function showErr(el, e) { el.innerHTML = `<div class="err">${esc(e.message || e)}</div>`; }
async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (_) { /* sem suporte */ } t.remove(); }
}
const waLink = (phone, text) => `https://wa.me/${phone ? String(phone).replace(/\D/g, '') : ''}?text=${encodeURIComponent(text)}`;
function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.l = btn.innerHTML; btn.disabled = true; btn.innerHTML = label || 'Aguarde…'; }
  else { btn.disabled = false; if (btn.dataset.l) btn.innerHTML = btn.dataset.l; }
}
function topbar(opts = {}) {
  return `<div class="topbar">${opts.back ? `<button class="back" data-nav="${esc(opts.back)}" aria-label="Voltar">‹</button>` : ''}
    <a href="/app" data-nav="/app" aria-label="Início">${LOGO}</a><div class="sp"></div>${opts.right || ''}</div>`;
}
function bindNav(root = app) {
  $$('[data-nav]', root).forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); nav(el.dataset.nav); }));
}

// ---------- Fluxo WhatsApp + código ----------
// Etapa 1: número. Etapa 2: código. onSubmit(whatsapp, codigo) faz a chamada final (o servidor confere o código).
function phoneCode(box, { finalidade, botao = 'Receber código', extraFields = '', getExtra, onSubmit, prefill = '' }) {
  box.innerHTML = `<form class="grid" novalidate>
      ${extraFields}
      <div><label class="f" for="pc-tel">WhatsApp com DDD</label>
      <input class="in" id="pc-tel" name="whatsapp" type="tel" inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321" value="${esc(prefill)}" required></div>
      <button class="btn main block" type="submit">${esc(botao)}</button>
      <div class="msg"></div></form>`;
  const form = $('form', box), msg = $('.msg', box);
  const tel = $('#pc-tel', box);
  tel.addEventListener('input', () => {
    const d = tel.value.replace(/\D/g, '').slice(0, 11);
    tel.value = d.length > 6 ? `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}` : d.length > 2 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : d;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); msg.innerHTML = '';
    const btn = $('button[type=submit]', form);
    let extra = {};
    try { extra = getExtra ? getExtra(form) : {}; } catch (err) { showErr(msg, err); return; }
    busy(btn, true, 'Enviando código…');
    try {
      const r = await api('POST', '/api/codigo', { whatsapp: tel.value, finalidade });
      step2(tel.value, r, extra);
    } catch (err) { showErr(msg, err); busy(btn, false); }
  });
  function step2(whatsapp, r, extra) {
    box.innerHTML = `<form class="grid" novalidate>
      <p class="sub" style="margin:0">Enviamos um código de acesso para <b>${esc(r.whatsapp_fmt)}</b>. Ele serve só para confirmar que o número é seu.</p>
      ${r.codigo_simulado ? `<div class="sim">Simulação: o código seria enviado pelo provedor. Código: <b>${esc(r.codigo_simulado)}</b></div>` : ''}
      <div><label class="f" for="pc-cod">Código de acesso</label>
      <input class="in code" id="pc-cod" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" required></div>
      <button class="btn main block" type="submit">Confirmar</button>
      <button class="link-btn" type="button" data-trocar>Trocar número</button>
      <div class="msg"></div></form>`;
    const f2 = $('form', box), m2 = $('.msg', box);
    $('#pc-cod', box).focus();
    $('[data-trocar]', box).addEventListener('click', () => phoneCode(box, { finalidade, botao, extraFields, getExtra, onSubmit, prefill: whatsapp }));
    f2.addEventListener('submit', async (e) => {
      e.preventDefault(); m2.innerHTML = '';
      const btn = $('button[type=submit]', f2);
      busy(btn, true, 'Confirmando…');
      try { await onSubmit(whatsapp, $('#pc-cod', box).value, extra); }
      catch (err) { showErr(m2, err); busy(btn, false); }
    });
  }
}

// =====================================================================
// TELAS
// =====================================================================
function viewEntrada() {
  document.title = 'Encaixe Express';
  const atalhos = [];
  if (ME.profissional) atalhos.push(`<button class="btn main block mt" data-nav="/app/painel">Abrir o painel de ${esc(ME.profissional.estudio || 'meu estúdio')}</button>`);
  if (ME.cliente) atalhos.push(`<button class="btn block mt" data-nav="/app/cliente">Ver meus estúdios</button>`);
  app.innerHTML = `${topbar({ right: '<a class="link-btn" href="/">Conhecer</a>' })}
    <section class="hero"><div class="dots"></div>
      <h1 class="serif">Desmarcou? Encaixe em segundos.</h1>
      <p>Lista de espera do estúdio, busca de quem cabe na vaga e convite pronto no WhatsApp.</p></section>
    ${atalhos.join('')}
    <div class="${atalhos.length ? 'mt' : ''}">
    <button class="choice main" data-nav="/app/profissional"><div class="ic">💅</div><div><b>Sou a Profissional</b><span>Entrar no painel ou ativar a minha compra</span></div><div class="arr">›</div></button>
    <button class="choice" data-nav="/app/cliente" style="animation-delay:.08s"><div class="ic">🌸</div><div><b>Sou cliente</b><span>Pedir um encaixe no meu estúdio</span></div><div class="arr">›</div></button>
    </div>
    <p class="center mt"><button class="link-btn" data-nav="/app/entrar">Já tenho cadastro</button></p>
    <p class="foot">Suporte: <a href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">WhatsApp</a></p>`;
  bindNav();
}

function afterLogin(r) {
  if (r.profissional && r.cliente) {
    app.innerHTML = `${topbar()}<div class="card"><h2>Como você quer entrar?</h2><p class="sub">Esse WhatsApp tem um estúdio e também é cliente.</p>
      <button class="btn main block" data-nav="/app/painel">Painel do meu estúdio</button>
      <button class="btn block mt" data-nav="/app/cliente">Meus estúdios como cliente</button></div>`;
    bindNav(); return;
  }
  nav(r.profissional ? '/app/painel' : '/app/cliente');
}

function viewEntrar() {
  app.innerHTML = `${topbar({ back: '/app' })}<div class="card"><h2>Já tenho cadastro</h2>
    <p class="sub">Informe o WhatsApp do seu cadastro. Enviamos um código de acesso para confirmar.</p><div id="pc"></div></div>`;
  bindNav();
  phoneCode($('#pc'), { finalidade: 'login', onSubmit: async (whatsapp, codigo) => { const r = await api('POST', '/api/entrar', { whatsapp, codigo }); await loadMe(); afterLogin(r); } });
}

function viewProGate() {
  if (ME.profissional) return nav('/app/painel', true);
  const expirado = new URLSearchParams(R.search()).get('link') === 'expirado';
  app.innerHTML = `${topbar({ back: '/app' })}
    <h1 class="serif" style="font-size:26px;margin:4px 2px 12px;color:var(--vinho)">Área da profissional</h1>
    ${expirado ? '<div class="err" style="margin:0 0 12px">Esse link de entrada expirou ou já foi usado. Entre com o WhatsApp ou peça outro link.</div>' : ''}
    <div class="card"><h2>Já tenho meu estúdio</h2><p class="sub">Entre com o WhatsApp que você cadastrou.</p><div id="pc"></div></div>
    <div class="card"><h2>Comprei e quero ativar</h2>
      <p class="sub">Depois da compra aprovada, enviamos um link de ativação para o e-mail usado na Kiwify. Não recebeu? Informe o e-mail da compra.</p>
      <form id="fe" class="grid" novalidate><div><label class="f" for="em">E-mail usado na compra</label>
      <input class="in" id="em" type="email" inputmode="email" autocomplete="email" placeholder="voce@email.com" required></div>
      <button class="btn block" type="submit">Enviar link de ativação</button><div class="msg"></div></form></div>
    <p class="center muted">Ainda não comprou? <a href="/#pacotes">Ver os pacotes</a></p>`;
  bindNav();
  phoneCode($('#pc'), { finalidade: 'login', botao: 'Entrar', onSubmit: async (whatsapp, codigo) => { const r = await api('POST', '/api/entrar', { whatsapp, codigo }); await loadMe(); if (!r.profissional) throw new Error('Esse WhatsApp não tem um estúdio. Ative a sua compra pelo link enviado ao seu e-mail.'); nav('/app/painel'); } });
  $('#fe').addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = $('#fe button'), msg = $('#fe .msg');
    busy(btn, true);
    try { const r = await api('POST', '/api/acesso-por-email', { email: $('#em').value }); msg.innerHTML = `<div class="info">${esc(r.mensagem)}${CFG.simulacao ? ' (Simulação: veja o e-mail em <a href="/dev">/dev</a>.)' : ''}</div>`; }
    catch (err) { showErr(msg, err); }
    busy(btn, false);
  });
}

function viewClienteGate() {
  const c = ME.cliente;
  const colar = `<div class="card"><h2>${c ? 'Entrar em outro estúdio' : 'Tem o link do estúdio?'}</h2>
    <p class="sub">Cole o link que a sua profissional enviou.</p>
    <form id="fl" class="grid" novalidate><input class="in" id="lk" placeholder="encaixeexpress.com/studio/nome-do-estudio" autocapitalize="off" autocorrect="off">
    <button class="btn block" type="submit">Abrir estúdio</button><div class="msg"></div></form></div>`;
  if (c) {
    app.innerHTML = `${topbar({ back: '/app', right: '<button class="link-btn" id="sair">Sair</button>' })}
      <h1 class="serif" style="font-size:25px;margin:4px 2px 4px;color:var(--vinho)">Oi, ${esc(first(c.nome))}!</h1>
      <p class="muted" style="margin:0 2px 14px">Seus estúdios</p>
      ${c.estudios.length ? c.estudios.map((s, i) => `<button class="choice" data-nav="/studio/${esc(s.slug)}" style="animation-delay:${i * 60}ms"><div class="ic">💅</div><div><b>${esc(s.nome)}</b><span>com ${esc(s.profissional)}</span></div><div class="arr">›</div></button>`).join('')
        : '<div class="card empty"><span class="big">🔗</span>Você ainda não entrou em nenhum estúdio. Abra o link enviado pela sua profissional.</div>'}
      ${colar}`;
    $('#sair').addEventListener('click', logout);
  } else {
    app.innerHTML = `${topbar({ back: '/app' })}
      <h1 class="serif" style="font-size:25px;margin:4px 2px 12px;color:var(--vinho)">Área da cliente</h1>
      ${colar}
      <div class="card"><h2>Já entrei antes</h2><p class="sub">Informe seu WhatsApp para ver seus estúdios e pedidos.</p><div id="pc"></div></div>`;
    phoneCode($('#pc'), { finalidade: 'login', botao: 'Entrar', onSubmit: async (whatsapp, codigo) => { const r = await api('POST', '/api/entrar', { whatsapp, codigo }); await loadMe(); if (!r.cliente) throw new Error('Esse número ainda não é cliente de nenhum estúdio. Abra o link do estúdio.'); render(); } });
  }
  bindNav();
  $('#fl').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#lk').value.trim();
    const m = v.match(/studio\/([a-z0-9-]+)/i) || v.match(/^([a-z0-9-]+)$/i);
    if (!m) { showErr($('#fl .msg'), 'Cole o link completo do estúdio.'); return; }
    nav('/studio/' + m[1].toLowerCase());
  });
}

async function logout() {
  await api('POST', '/api/sair').catch(() => {});
  ME = { profissional: null, cliente: null };
  nav('/app');
}

// ---------- Ativação ----------
async function viewAtivar(token) {
  app.innerHTML = `${topbar()}<div class="card empty">Carregando…</div>`;
  let info;
  try { info = await api('GET', '/api/ativacao/' + encodeURIComponent(token)); }
  catch (e) {
    app.innerHTML = `${topbar()}<div class="card"><h2>Link inválido</h2><p class="sub">${esc(e.message)}</p><button class="btn main block" data-nav="/app/profissional">Ir para a área da profissional</button></div>`;
    return bindNav();
  }
  const pac = `<div class="info" style="margin:0 0 12px">Compra aprovada: <b>${esc(info.pacote || 'Encaixe Express')}</b>${info.email ? ` · ${esc(info.email)}` : ''}</div>`;
  if (info.estado !== 'pronto') {
    const txt = { usado: 'Este link já foi usado para criar ou atualizar um estúdio. Entre com o seu WhatsApp.', expirado: 'Este link expirou. Peça um novo informando o e-mail da compra.', indisponivel: info.mensagem }[info.estado];
    app.innerHTML = `${topbar()}<div class="card"><h2>Ativação</h2>${pac}<p class="sub">${esc(txt)}</p><button class="btn main block" data-nav="/app/profissional">Entrar ou pedir novo link</button></div>`;
    return bindNav();
  }
  app.innerHTML = `${topbar()}
    <section class="hero"><div class="dots"></div><h1 class="serif">Pagamento aprovado! Vamos criar o seu estúdio.</h1><p>Leva menos de um minuto.</p></section>
    ${info.conta_atual ? `<div class="card"><h2>Você já tem um estúdio</h2><p class="sub">Entrou como ${esc(info.conta_atual.nome)}. Adicione esta compra ao seu perfil.</p>${pac}
      <button class="btn main block" id="usar">Adicionar ao meu estúdio</button><div class="msg" id="um"></div></div>` : ''}
    <div class="card"><h2>${info.conta_atual ? 'Ou crie outro cadastro' : 'Seus dados'}</h2>${info.conta_atual ? '' : pac}
      <form id="fa" class="grid" novalidate>
        <div><label class="f" for="a-nome">Nome completo</label><input class="in" id="a-nome" autocomplete="name" value="${esc(info.nome_compra)}" required></div>
        <div><label class="f" for="a-tel">WhatsApp com DDD</label><input class="in" id="a-tel" type="tel" inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321" required></div>
        <div><label class="f" for="a-est">Nome do estúdio</label><input class="in" id="a-est" placeholder="Ex.: Unhas da Ana" required></div>
        <div id="a-cod-box" class="hidden"></div>
        <button class="btn main block" type="submit">Criar meu estúdio</button>
        <p class="muted center">O e-mail da compra pode ser diferente. Usamos este WhatsApp para você entrar depois.</p>
        <div class="msg"></div></form></div>`;
  const done = (r) => { nav('/app/painel' + (r.novo ? '?bem-vinda=1' : '?compra=1')); };
  if (info.conta_atual) $('#usar').addEventListener('click', async (e) => {
    busy(e.target, true);
    try { const r = await api('POST', '/api/ativacao/' + encodeURIComponent(token), { usar_conta_atual: true }); await loadMe(); done(r); }
    catch (err) { showErr($('#um'), err); busy(e.target, false); }
  });
  let precisaCodigo = false;
  $('#fa').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#fa button[type=submit]'), msg = $('#fa .msg'); msg.innerHTML = '';
    const body = { nome: $('#a-nome').value, whatsapp: $('#a-tel').value, estudio: $('#a-est').value };
    if (precisaCodigo) body.codigo = $('#a-cod').value;
    busy(btn, true, 'Criando…');
    try { const r = await api('POST', '/api/ativacao/' + encodeURIComponent(token), body); await loadMe(); done(r); }
    catch (err) {
      busy(btn, false);
      if (err.data && err.data.precisa_codigo && !precisaCodigo) {
        try {
          const c = await api('POST', '/api/codigo', { whatsapp: body.whatsapp, finalidade: 'vincular' });
          precisaCodigo = true;
          const box = $('#a-cod-box'); box.classList.remove('hidden');
          box.innerHTML = `<div class="info" style="margin:0 0 8px">Esse WhatsApp já tem um estúdio. Enviamos um código para ${esc(c.whatsapp_fmt)}: confirme para adicionar a compra ao seu perfil.</div>
            ${c.codigo_simulado ? `<div class="sim" style="margin:0 0 8px">Simulação. Código: <b>${esc(c.codigo_simulado)}</b></div>` : ''}
            <label class="f" for="a-cod">Código de acesso</label><input class="in code" id="a-cod" inputmode="numeric" maxlength="6" autocomplete="one-time-code">`;
          $('#a-est').closest('div').classList.add('hidden');
          btn.textContent = 'Confirmar e adicionar';
        } catch (e2) { showErr(msg, e2); }
      } else showErr(msg, err);
    }
  });
}

// ---------- Estúdio (link público) ----------
async function viewStudio(slug) {
  clearInterval(pollTimer);
  app.innerHTML = `${topbar()}<div class="card empty">Carregando…</div>`;
  let st;
  try { st = await api('GET', '/api/estudios/' + encodeURIComponent(slug)); }
  catch (e) { app.innerHTML = `${topbar({ back: '/app' })}<div class="card empty"><span class="big">🔎</span>${esc(e.message)}</div>`; return bindNav(); }
  document.title = st.nome + ' · Encaixe Express';
  if (st.sessao_cliente && st.sessao_cliente.membro) return viewClientArea(slug);
  app.innerHTML = `${topbar({ back: '/app' })}
    <div class="card studio-hero"><div class="mono">${initial(st.nome)}</div><h1 class="serif">${esc(st.nome)}</h1>
      <p class="muted">Estúdio de ${esc(st.profissional)}</p>
      ${st.ativo ? '' : '<div class="err">Este estúdio não está recebendo pedidos no momento.</div>'}
      <button class="btn main block mt" id="sou">Sou cliente</button></div>
    <div id="cad"></div>
    <p class="foot">Você entra só com nome e WhatsApp. Sem senha, sem e-mail e sem pagamento.</p>`;
  bindNav();
  $('#sou').addEventListener('click', () => {
    $('#sou').classList.add('hidden');
    const cad = $('#cad');
    if (st.sessao_cliente) {
      cad.innerHTML = `<div class="card"><h2>Continuar como ${esc(first(st.sessao_cliente.nome))}?</h2><p class="sub">Você já tem cadastro. Vamos adicionar ${esc(st.nome)} aos seus estúdios.</p>
        <button class="btn main block" id="entrar">Entrar no estúdio</button><button class="link-btn mt" id="outro">Não sou eu</button><div class="msg"></div></div>`;
      $('#entrar').addEventListener('click', async (e) => {
        busy(e.target, true);
        try { await api('POST', `/api/estudios/${encodeURIComponent(slug)}/entrar`); await loadMe(); viewClientArea(slug); }
        catch (err) { showErr($('#cad .msg'), err); busy(e.target, false); }
      });
      $('#outro').addEventListener('click', async () => { await api('POST', '/api/sair').catch(() => {}); ME = { profissional: null, cliente: null }; viewStudio(slug); });
      return;
    }
    cad.innerHTML = '<div class="card"><h2>Seus dados</h2><p class="sub">Informe seu nome e WhatsApp. Enviamos um código de acesso para confirmar o número.</p><div id="pc"></div></div>';
    phoneCode($('#pc'), {
      finalidade: 'cadastro', botao: 'Continuar',
      extraFields: '<div><label class="f" for="c-nome">Seu nome</label><input class="in" id="c-nome" autocomplete="name" required></div>',
      getExtra: () => { const n = $('#c-nome').value.trim(); if (n.length < 2) throw new Error('Informe o seu nome.'); return { nome: n }; },
      onSubmit: async (whatsapp, codigo, extra) => {
        await api('POST', `/api/estudios/${encodeURIComponent(slug)}/cliente`, { nome: extra.nome, whatsapp, codigo });
        await loadMe(); viewClientArea(slug);
      },
    });
    $('#c-nome').focus();
  });
}

// Editor de disponibilidade (dias da semana ou data específica + faixa de horário)
function availabilityEditor(box) {
  let wins = [{ modo: 'semana', dias: [], data: '', inicio: '09:00', fim: '18:00' }];
  function draw() {
    box.innerHTML = wins.map((w, i) => `<div class="win" data-i="${i}">
      <div class="top"><div class="seg"><button type="button" data-modo="semana" class="${w.modo === 'semana' ? 'on' : ''}">Dias da semana</button><button type="button" data-modo="data" class="${w.modo === 'data' ? 'on' : ''}">Data específica</button></div>
      ${wins.length > 1 ? '<button type="button" class="link-btn" data-rm>Remover</button>' : ''}</div>
      ${w.modo === 'semana' ? `<div class="chips">${DIAS.map((d, k) => `<span class="chip ${w.dias.includes(k) ? 'on' : ''}" data-d="${k}" role="button" tabindex="0">${d}</span>`).join('')}</div>`
        : `<input class="in" type="date" min="${todayISO()}" value="${esc(w.data)}" data-date>`}
      <div class="grid g2 mt"><div><label class="f">Posso chegar a partir de</label><select class="in" data-ini>${timeOpts(w.inicio)}</select></div>
      <div><label class="f">Preciso sair até</label><select class="in" data-fim>${timeOpts(w.fim)}</select></div></div></div>`).join('')
      + '<button type="button" class="btn sm" data-add>+ Adicionar outro horário</button>';
    $$('.win', box).forEach((el) => {
      const w = wins[+el.dataset.i];
      $$('[data-modo]', el).forEach((b) => b.addEventListener('click', () => { w.modo = b.dataset.modo; draw(); }));
      $$('[data-d]', el).forEach((c) => c.addEventListener('click', () => { const d = +c.dataset.d; w.dias = w.dias.includes(d) ? w.dias.filter((x) => x !== d) : [...w.dias, d]; c.classList.toggle('on'); }));
      const dt = $('[data-date]', el); if (dt) dt.addEventListener('change', () => { w.data = dt.value; });
      $('[data-ini]', el).addEventListener('change', (e) => { w.inicio = e.target.value; });
      $('[data-fim]', el).addEventListener('change', (e) => { w.fim = e.target.value; });
      const rm = $('[data-rm]', el); if (rm) rm.addEventListener('click', () => { wins.splice(+el.dataset.i, 1); draw(); });
    });
    $('[data-add]', box).addEventListener('click', () => { wins.push({ modo: 'semana', dias: [], data: '', inicio: '09:00', fim: '18:00' }); draw(); });
  }
  draw();
  return {
    value: () => wins.map((w) => (w.modo === 'data' ? { data: w.data, inicio: w.inicio, fim: w.fim } : { dias: w.dias, inicio: w.inicio, fim: w.fim })),
    reset: () => { wins = [{ modo: 'semana', dias: [], data: '', inicio: '09:00', fim: '18:00' }]; draw(); },
  };
}

function statusLine(p) {
  if (p.status === 'confirmado') return `Encaixe confirmado: ${dateBR(p.data)} (${DIAS_FULL[weekday(p.data)]}) às ${fmtHora(p.inicio)}`;
  if (p.status === 'convidada') return 'A profissional te chamou para um horário. Confira o seu WhatsApp.';
  if (p.status === 'pendente') return 'Na lista de espera. Você será chamada quando abrir um horário que combine.';
  if (p.status === 'recusado') return p.motivo || 'Pedido recusado pelo estúdio.';
  return p.motivo || 'Pedido encerrado.';
}

// ---------- Área da cliente ----------
async function viewClientArea(slug) {
  clearInterval(pollTimer);
  let d;
  try { d = await api('GET', `/api/cliente/estudios/${encodeURIComponent(slug)}`); }
  catch (e) { if (e.status === 401 || e.status === 403) return viewStudio(slug); app.innerHTML = `${topbar()}<div class="card">${esc(e.message)}</div>`; return; }
  document.title = d.estudio.nome + ' · Encaixe Express';
  const pedidosHtml = (list) => (list.length ? list.map((p, i) => `<div class="item" style="animation-delay:${i * 50}ms"><div class="av">💅</div><div class="main">
      <b>${esc(p.servico)}</b> <span class="muted">· ${durTxt(p.duracao)}</span>
      <div class="meta">${esc(p.disponibilidade_texto)}</div>
      <span class="st ${esc(p.status)}">${esc(STATUS[p.status])}</span>
      <div class="meta" style="margin-top:6px">${esc(statusLine(p))}</div>
      ${['pendente', 'convidada'].includes(p.status) ? `<div class="acts"><button class="btn sm no" data-cancel="${p.id}">Cancelar pedido</button></div>` : ''}</div></div>`).join('')
    : '<div class="empty"><span class="big">🗓️</span>Você ainda não pediu encaixe aqui.</div>');
  app.innerHTML = `${topbar({ right: '<button class="link-btn" data-nav="/app/cliente">Meus estúdios</button>' })}
    <div class="card studio-hero" style="padding:20px"><div class="mono">${initial(d.estudio.nome)}</div><h1 class="serif">${esc(d.estudio.nome)}</h1>
      <p class="muted">com ${esc(d.estudio.profissional)} · você entrou como ${esc(first(d.cliente.nome))}</p>
      ${d.estudio.ativo && d.servicos.length ? '<button class="btn main block mt" id="pedir">Pedir encaixe</button>' : ''}
      ${!d.estudio.ativo ? '<div class="err">Este estúdio não está recebendo pedidos no momento.</div>' : ''}
      ${d.estudio.ativo && !d.servicos.length ? '<div class="info">O estúdio ainda está cadastrando os serviços. Volte em breve.</div>' : ''}</div>
    <div id="form"></div>
    <div class="card"><h2>Serviços</h2>${d.servicos.length ? d.servicos.map((s) => `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--linha)"><span>${esc(s.nome)}</span><span class="muted">${durTxt(s.duracao)}</span></div>`).join('') : '<p class="muted">Nenhum serviço cadastrado ainda.</p>'}</div>
    <div class="card"><h2>Meus pedidos</h2><p class="sub">O status atualiza sozinho.</p><div id="mp">${pedidosHtml(d.pedidos)}</div></div>
    <p class="center"><button class="link-btn" id="sair">Sair</button></p>`;
  bindNav();
  $('#sair').addEventListener('click', logout);
  const bindCancel = () => $$('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await ask('Cancelar este pedido de encaixe?'))) return;
    try { await api('POST', `/api/cliente/pedidos/${b.dataset.cancel}/cancelar`); toast('Pedido cancelado'); viewClientArea(slug); } catch (e) { toast(e.message); }
  }));
  bindCancel();
  const pedir = $('#pedir');
  if (pedir) pedir.addEventListener('click', () => {
    pedir.classList.add('hidden');
    $('#form').innerHTML = `<div class="card"><h2>Pedir encaixe</h2><p class="sub">Conte o serviço e quando você pode ir. Você será chamada se abrir uma vaga que combine.</p>
      <form id="fp" class="grid" novalidate>
        <div><label class="f" for="p-svc">Serviço</label><select class="in" id="p-svc">${d.servicos.map((s) => `<option value="${s.id}">${esc(s.nome)} · ${durTxt(s.duracao)}</option>`).join('')}</select></div>
        <div><label class="f">Quando você pode ir?</label><div id="av"></div></div>
        <div><label class="f" for="p-obs">Observação (opcional)</label><input class="in" id="p-obs" maxlength="200" placeholder="Ex.: prefiro o fim da tarde"></div>
        <button class="btn main block" type="submit">Enviar pedido</button><div class="msg"></div></form></div>`;
    const ed = availabilityEditor($('#av'));
    $('#form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#fp').addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = $('#fp button[type=submit]');
      busy(btn, true, 'Enviando…');
      try {
        await api('POST', `/api/cliente/estudios/${encodeURIComponent(slug)}/pedidos`, { servico_id: +$('#p-svc').value, disponibilidade: ed.value(), observacao: $('#p-obs').value });
        toast('Pedido enviado ✨'); viewClientArea(slug);
      } catch (err) { showErr($('#fp .msg'), err); busy(btn, false); }
    });
  });
  // Atualização do status
  pollTimer = setInterval(async () => {
    if (!R.path().startsWith('/studio/')) return clearInterval(pollTimer);
    try {
      const n = await api('GET', `/api/cliente/estudios/${encodeURIComponent(slug)}`);
      const mp = $('#mp');
      if (mp && JSON.stringify(n.pedidos) !== JSON.stringify(d.pedidos)) { d.pedidos = n.pedidos; mp.innerHTML = pedidosHtml(n.pedidos); bindCancel(); toast('Seus pedidos foram atualizados'); }
    } catch (_) { /* sem conexão */ }
  }, 15000);
}

// =====================================================================
// PAINEL DA PROFISSIONAL
// =====================================================================
let P = null; // dados do painel
let MSGS = null;
const TABS = [
  ['inicio', 'Início'], ['lista', 'Lista de espera'], ['encaixe', 'Encontrar encaixe'], ['servicos', 'Serviços'],
  ['historico', 'Histórico'], ['agenda', 'Agenda'], ['whatsapp', 'WhatsApp Automático'], ['mensagens', 'Mensagens'], ['conta', 'Conta'],
];
const has = (f) => P && P.recursos.includes(f);

async function viewPainel(tab = 'inicio') {
  clearInterval(pollTimer);
  try { P = await api('GET', '/api/pro/painel'); }
  catch (e) { if (e.status === 401) return nav('/app/profissional', true); app.innerHTML = `${topbar()}<div class="card">${esc(e.message)}</div>`; return; }
  document.title = P.estudio.nome + ' · Painel';
  if (!P.ativo) {
    app.innerHTML = `${topbar({ right: '<button class="link-btn" id="sair">Sair</button>' })}<div class="card"><h2>Acesso inativo</h2>
      <p class="sub">Não encontramos uma compra ativa para ${esc(P.estudio.nome)}. Se você foi reembolsada, o acesso foi encerrado. Se acha que é um engano, fale com o suporte.</p>
      <a class="btn wa block" href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">Falar com o suporte</a></div>`;
    $('#sair').addEventListener('click', logout); return;
  }
  const q = new URLSearchParams(R.search());
  app.innerHTML = `${topbar({ right: `<span class="muted" style="font-weight:600">${esc(first(P.profissional.nome))}</span>` })}
    ${q.get('bem-vinda') ? `<div class="info" style="margin:0 0 12px">Estúdio criado! Cadastre seus serviços e compartilhe o seu link.</div>` : ''}
    ${q.get('compra') ? `<div class="info" style="margin:0 0 12px">Compra adicionada ao seu estúdio.</div>` : ''}
    <nav class="tabs" id="tabs">${TABS.map(([k, l]) => `<button class="tab ${k === tab ? 'on' : ''}" data-tab="${k}">${l}${k === 'lista' && P.contagem.pendentes ? `<span class="n">${P.contagem.pendentes}</span>` : ''}${(k === 'agenda' && !has('agenda')) || (k === 'whatsapp' && !has('whatsapp')) ? ' 🔒' : ''}</button>`).join('')}</nav>
    <div id="view"></div>`;
  $$('#tabs .tab').forEach((b) => b.addEventListener('click', () => nav('/app/painel/' + b.dataset.tab)));
  const on = $('#tabs .tab.on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  const v = $('#view');
  const views = { inicio: tabInicio, lista: tabLista, encaixe: tabEncaixe, servicos: tabServicos, historico: tabHistorico, agenda: tabAgenda, whatsapp: tabWhatsapp, mensagens: tabMensagens, conta: tabConta };
  await (views[tab] || tabInicio)(v);
  if (tab === 'inicio' || tab === 'lista') {
    pollTimer = setInterval(async () => {
      if (!R.path().startsWith('/app/painel')) return clearInterval(pollTimer);
      try { const n = await api('GET', '/api/pro/painel'); if (n.contagem && n.contagem.pendentes !== P.contagem.pendentes) { toast('Novo pedido na lista de espera'); viewPainel(tab); } } catch (_) { /* offline */ }
    }, 20000);
  }
}

function shareCard() {
  const msg = `Oi! Agora você pode pedir encaixe no ${P.estudio.nome} pelo meu link: ${P.estudio.link}\nÉ só entrar com seu nome e WhatsApp e dizer quando pode vir. Se abrir um horário que combine, eu te chamo.`;
  return `<div class="share"><h2>Link do seu estúdio</h2><a class="url" href="${esc(P.estudio.link)}" target="_blank" rel="noopener" id="slink">${esc(P.estudio.link.replace(/^https?:\/\//, ''))}</a>
    <div class="row"><button class="btn ghost" id="cp">Copiar link</button><a class="btn wa" id="shwa" href="${esc(waLink('', msg))}" target="_blank" rel="noopener">Compartilhar no WhatsApp</a></div></div>`;
}
function bindShare(v) {
  $('#cp', v).addEventListener('click', async () => { await copy(P.estudio.link); toast('Link copiado ✓'); });
}

function reqItem(p, i, actions = true) {
  return `<div class="item" style="animation-delay:${i * 40}ms"><div class="av">${initial(p.cliente.nome)}</div><div class="main">
    <b>${esc(p.cliente.nome)}</b> <a class="muted" href="${esc(waLink(p.cliente.whatsapp, ''))}" target="_blank" rel="noopener">${esc(p.cliente.whatsapp_fmt)}</a>
    <div class="meta">${esc(p.servico)} · ${durTxt(p.duracao)}</div>
    <div class="meta">🕒 ${esc(p.disponibilidade_texto)}</div>
    ${p.observacao ? `<div class="meta">“${esc(p.observacao)}”</div>` : ''}
    <span class="st ${esc(p.status)}">${esc(STATUS[p.status])}${p.status === 'confirmado' && p.data ? ` · ${dateBR(p.data)} às ${fmtHora(p.inicio)}` : ''}</span>
    ${p.motivo && p.status !== 'confirmado' ? `<div class="meta">${esc(p.motivo)}</div>` : ''}
    ${actions ? `<div class="acts"><button class="btn sm" data-enc="${p.id}">Encerrar</button><button class="btn sm no" data-rec="${p.id}">Recusar</button></div>` : ''}
    </div></div>`;
}
function bindReqActions(v, reload) {
  $$('[data-enc]', v).forEach((b) => b.addEventListener('click', async () => { if (!(await ask('Encerrar este pedido? Ele vai para o histórico.'))) return; try { await api('POST', `/api/pro/pedidos/${b.dataset.enc}/encerrar`, {}); toast('Pedido encerrado'); reload(); } catch (e) { toast(e.message); } }));
  $$('[data-rec]', v).forEach((b) => b.addEventListener('click', async () => { if (!(await ask('Recusar este pedido? A cliente verá que foi recusado.'))) return; try { await api('POST', `/api/pro/pedidos/${b.dataset.rec}/recusar`, {}); toast('Pedido recusado'); reload(); } catch (e) { toast(e.message); } }));
}

async function tabInicio(v) {
  v.innerHTML = `${shareCard()}
    <div class="stats"><div class="stat"><b>${P.contagem.pendentes}</b><span>pedidos pendentes</span></div><div class="stat"><b>${P.contagem.confirmados}</b><span>encaixes confirmados</span></div><div class="stat"><b>${P.contagem.clientes}</b><span>clientes no link</span></div></div>
    ${!P.contagem.servicos ? '<div class="card"><h2>Primeiro passo</h2><p class="sub">Cadastre seus serviços e a duração de cada um. Sem isso, suas clientes não conseguem pedir encaixe.</p><button class="btn main block" data-nav="/app/painel/servicos">Cadastrar serviços</button></div>' : ''}
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Uma cliente desmarcou?</h2></div><p class="sub">Informe a vaga e veja quem da lista cabe nela.</p><button class="btn main block" data-nav="/app/painel/encaixe">Encontrar encaixe</button></div>
    ${has('agenda') && P.lembretes && P.lembretes.length ? `<div class="card"><h2>🔔 Lembretes: hoje e amanhã</h2>${P.lembretes.map((a) => `<div class="appt"><div class="h">${fmtHora(a.inicio)}</div><div class="main"><b>${esc(a.cliente)}</b><div class="meta">${a.data === todayISO() ? 'Hoje' : 'Amanhã'} · ${esc(a.servico)}</div></div></div>`).join('')}</div>` : ''}
    ${P.vagas_abertas.length ? `<div class="card"><h2>Vagas abertas</h2>${P.vagas_abertas.map((s) => `<div class="appt"><div class="h">${fmtHora(s.inicio)}</div><div class="main"><b>${dateBR(s.data)} · ${fmtHora(s.inicio)}–${fmtHora(s.fim)}</b></div><button class="btn sm" data-nav="/app/painel/encaixe?vaga=${s.id}">Ver quem cabe</button></div>`).join('')}</div>` : ''}
    <div class="card"><h2>Pedidos pendentes</h2>${P.pendentes.length ? P.pendentes.map((p, i) => reqItem(p, i, false)).join('') + (P.contagem.pendentes > P.pendentes.length ? '<button class="btn block" data-nav="/app/painel/lista">Ver lista completa</button>' : '') : '<div class="empty"><span class="big">💅</span>Nenhum pedido ainda. Compartilhe o link do estúdio.</div>'}</div>
    <div class="card"><h2>Encaixes confirmados</h2>${P.confirmados.length ? P.confirmados.map((p, i) => reqItem(p, i, false)).join('') : '<p class="muted">Nenhum encaixe confirmado para os próximos dias.</p>'}</div>`;
  bindShare(v); bindNav(v);
}

async function tabLista(v) {
  const [{ pedidos }, { servicos }] = await Promise.all([api('GET', '/api/pro/lista'), api('GET', '/api/pro/servicos')]);
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><div><h2>Lista de espera</h2><p class="sub" style="margin:0">Ordem de entrada na fila. ${pedidos.length} pedido(s).</p></div>
    ${servicos.length ? '<button class="btn sm" id="add">+ Anotar pedido</button>' : ''}</div></div>
    <div id="addf"></div>
    ${pedidos.length ? pedidos.map((p, i) => reqItem(p, i)).join('') : '<div class="card empty"><span class="big">🗒️</span>A lista está vazia. Quando uma cliente pedir encaixe pelo seu link, ela aparece aqui.</div>'}`;
  bindReqActions(v, () => viewPainel('lista'));
  const add = $('#add', v);
  if (add) add.addEventListener('click', () => {
    add.classList.add('hidden');
    $('#addf').innerHTML = `<div class="card"><h2>Anotar pedido</h2><p class="sub">Para quem pediu encaixe por mensagem ou pessoalmente.</p><form id="fm" class="grid" novalidate>
      <div class="grid g2"><div><label class="f">Nome da cliente</label><input class="in" id="m-nome"></div><div><label class="f">WhatsApp com DDD</label><input class="in" id="m-tel" type="tel" inputmode="tel"></div></div>
      <div><label class="f">Serviço</label><select class="in" id="m-svc">${servicos.map((s) => `<option value="${s.id}">${esc(s.nome)} · ${durTxt(s.duracao)}</option>`).join('')}</select></div>
      <div><label class="f">Disponibilidade</label><div id="m-av"></div></div>
      <button class="btn main block" type="submit">Adicionar à lista</button><div class="msg"></div></form></div>`;
    const ed = availabilityEditor($('#m-av'));
    $('#fm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('POST', '/api/pro/lista', { nome: $('#m-nome').value, whatsapp: $('#m-tel').value, servico_id: +$('#m-svc').value, disponibilidade: ed.value() }); toast('Adicionada à lista'); viewPainel('lista'); }
      catch (err) { showErr($('#fm .msg'), err); }
    });
  });
}

// ---------- Encontrar encaixe ----------
async function tabEncaixe(v) {
  if (!MSGS) MSGS = await api('GET', '/api/pro/mensagens');
  const q = new URLSearchParams(R.search());
  const pre = { data: q.get('data') || todayISO(), inicio: q.get('inicio') || '15:00', fim: q.get('fim') || '16:30' };
  v.innerHTML = `<div class="card"><h2>Encontrar encaixe</h2><p class="sub">Informe a data e o intervalo da vaga que abriu.</p>
    <form id="fv" class="grid" novalidate>
      <div class="chips" id="dch"><span class="chip" data-dd="0" role="button">Hoje</span><span class="chip" data-dd="1" role="button">Amanhã</span><span class="chip" data-dd="x" role="button">Outra data</span></div>
      <input class="in" type="date" id="v-data" value="${esc(pre.data)}">
      <div class="grid g2"><div><label class="f" for="v-ini">Das</label><select class="in" id="v-ini">${timeOpts(pre.inicio)}</select></div>
      <div><label class="f" for="v-fim">Até</label><select class="in" id="v-fim">${timeOpts(pre.fim)}</select></div></div>
      <button class="btn main block" type="submit">Ver quem cabe</button><div class="msg"></div></form></div>
    <div id="res"></div>`;
  const setChip = () => { const d = $('#v-data').value; $$('#dch .chip').forEach((c) => c.classList.toggle('on', (c.dataset.dd === '0' && d === todayISO()) || (c.dataset.dd === '1' && d === addDays(todayISO(), 1)) || (c.dataset.dd === 'x' && d !== todayISO() && d !== addDays(todayISO(), 1)))); };
  setChip();
  $$('#dch .chip').forEach((c) => c.addEventListener('click', () => { if (c.dataset.dd !== 'x') $('#v-data').value = addDays(todayISO(), +c.dataset.dd); else $('#v-data').showPicker?.(); setChip(); }));
  $('#v-data').addEventListener('change', setChip);
  $('#fv').addEventListener('submit', async (e) => {
    e.preventDefault(); $('#fv .msg').innerHTML = '';
    try { const r = await api('POST', '/api/pro/vagas', { data: $('#v-data').value, inicio: $('#v-ini').value, fim: $('#v-fim').value }); showFits(r); }
    catch (err) { showErr($('#fv .msg'), err); }
  });
  if (q.get('vaga')) {
    try { const r = await api('GET', '/api/pro/vagas/' + encodeURIComponent(q.get('vaga'))); $('#v-data').value = r.vaga.data; $('#v-ini').value = r.vaga.inicio; $('#v-fim').value = r.vaga.fim; setChip(); showFits(r); } catch (e) { toast(e.message); }
  }
}

function fillMsg(text, p, vaga, hora) {
  const hl = new Date(); hl.setMinutes(hl.getMinutes() + 30);
  return text.replaceAll('[nome]', first(p.cliente.nome)).replaceAll('[serviço]', p.servico.toLowerCase())
    .replaceAll('[hora limite]', `${hl.getHours()}h${String(hl.getMinutes()).padStart(2, '0')}`)
    .replaceAll('[hora]', fmtHora(hora)).replaceAll('[data]', dateBR(vaga.data)).replaceAll('[link]', P.estudio.link);
}
const tplText = (id) => MSGS.mensagens.find((m) => m.id === id).m;

function showFits(r) {
  const res = $('#res'), vaga = r.vaga;
  R.set('/app/painel/encaixe?vaga=' + vaga.id, true);
  if (vaga.status !== 'aberta') {
    res.innerHTML = `<div class="card"><h2>Vaga ${vaga.status === 'preenchida' ? 'preenchida ✓' : 'cancelada'}</h2>${r.confirmado ? reqItem(r.confirmado, 0, false) : ''}<button class="btn block mt" id="nova">Nova busca</button></div>`;
    $('#nova').addEventListener('click', () => nav('/app/painel/encaixe')); return;
  }
  const fits = r.compativeis;
  res.innerHTML = `<div class="row" style="justify-content:space-between;margin:2px 2px 10px"><h3 style="font-size:16px">${fits.length ? (fits.length === 1 ? '1 cliente cabe nessa vaga' : fits.length + ' clientes cabem nessa vaga') : 'Ninguém da lista cabe'}</h3>
      <span class="muted">${dateBR(vaga.data)} · ${fmtHora(vaga.inicio)}–${fmtHora(vaga.fim)}</span></div>
    ${fits.length ? fits.map((f, i) => `<button class="match" data-i="${i}" style="animation-delay:${i * 80}ms"><span class="pos">${f.posicao}º</span><div class="av" style="width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font-weight:800;color:#fff;background:linear-gradient(135deg,var(--rose),var(--vinho-2));flex:none">${initial(f.pedido.cliente.nome)}</div>
      <div style="flex:1;min-width:0"><b>${esc(f.pedido.cliente.nome)}</b><div class="muted">${esc(f.pedido.servico)} · ${durTxt(f.pedido.duracao)}</div>
      <span class="tag">✓ Sugestão: ${fmtHora(f.sugestao)}–${fmtHora(f.fim)}</span>${f.convidada_nesta_vaga ? ' <span class="st convidada">Convite enviado</span>' : ''}</div><span style="font-size:22px;color:var(--vinho)">›</span></button><div class="cmp" id="cmp-${i}"></div>`).join('')
      : '<div class="card empty"><span class="big">🗓️</span>Nenhuma cliente da lista está disponível nesse intervalo com um serviço que caiba inteiro.</div>'}
    <button class="btn block sm mt" id="cancv">Cancelar esta vaga</button>`;
  $('#cancv').addEventListener('click', async () => { if (!(await ask('Cancelar esta vaga?'))) return; try { await api('POST', `/api/pro/vagas/${vaga.id}/cancelar`, {}); toast('Vaga cancelada'); nav('/app/painel/encaixe'); } catch (e) { toast(e.message); } });
  $$('.match', res).forEach((b) => b.addEventListener('click', () => {
    $$('.match', res).forEach((x) => x.classList.toggle('sel', x === b));
    $$('.cmp', res).forEach((c) => { c.innerHTML = ''; });
    composer($('#cmp-' + b.dataset.i), fits[+b.dataset.i], vaga);
  }));
  res.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function composer(box, f, vaga) {
  const p = f.pedido;
  const tid = vaga.data === todayISO() ? 'hoje' : 'outro';
  const msg = fillMsg(tplText(tid), p, vaga, f.sugestao);
  box.innerHTML = `<div class="composer"><h3>Convite para ${esc(first(p.cliente.nome))}</h3>
    <label class="f" for="cmsg">Mensagem (você pode editar)</label><textarea class="in" id="cmsg">${esc(msg)}</textarea>
    <div class="bubble" id="prev">${esc(msg)}</div>
    <div class="actions">
      <a class="btn wa full" id="bwa" href="${esc(waLink(p.cliente.whatsapp, msg))}" target="_blank" rel="noopener">Abrir no WhatsApp</a>
      <button class="btn" id="bcp">Copiar texto</button><button class="btn" id="bprazo">+ Prazo</button>
      <button class="btn main full" id="bconf">Confirmar vaga às ${fmtHora(f.sugestao)}</button>
      <button class="btn" id="bnp">Não pode dessa vez</button><button class="btn no" id="benc">Encerrar pedido</button>
    </div><div class="msg"></div></div>`;
  const ta = $('#cmsg', box), prev = $('#prev', box), bwa = $('#bwa', box);
  const sync = () => { prev.textContent = ta.value; bwa.href = waLink(p.cliente.whatsapp, ta.value); };
  ta.addEventListener('input', sync);
  const registra = (canal) => fetch(`/api/pro/pedidos/${p.id}/convite`, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'x-ee': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ vaga_id: vaga.id, canal }) }).catch(() => {});
  bwa.addEventListener('click', () => { registra('whatsapp'); toast('Convite registrado'); });
  $('#bcp', box).addEventListener('click', async () => { await copy(ta.value); registra('copia'); toast('Texto copiado ✓ Convite registrado'); });
  $('#bprazo', box).addEventListener('click', () => { ta.value = ta.value.trim() + '\n\n' + fillMsg(tplText('prazo'), p, vaga, f.sugestao); sync(); });
  $('#bnp', box).addEventListener('click', async () => { try { await api('POST', `/api/pro/pedidos/${p.id}/nao-pode`, { vaga_id: vaga.id }); toast('Ela continua na lista. Chame a próxima.'); refreshSlot(vaga.id); } catch (e) { showErr($('.msg', box), e); } });
  $('#benc', box).addEventListener('click', async () => { if (!(await ask('Encerrar o pedido de ' + p.cliente.nome + '?'))) return; try { await api('POST', `/api/pro/pedidos/${p.id}/encerrar`, {}); toast('Pedido encerrado'); refreshSlot(vaga.id); } catch (e) { showErr($('.msg', box), e); } });
  $('#bconf', box).addEventListener('click', async (e) => {
    busy(e.target, true, 'Confirmando…');
    try {
      const r = await api('POST', `/api/pro/pedidos/${p.id}/confirmar`, { vaga_id: vaga.id });
      const conf = fillMsg(tplText('conf'), p, vaga, f.sugestao);
      const auto = r.whatsapp_automatico && r.whatsapp_automatico.enviado;
      $('#res').innerHTML = `<div class="card center"><div style="font-size:44px">🎉</div><h2>Vaga confirmada!</h2>
        <p class="sub">${esc(p.cliente.nome)} · ${dateBR(r.data)} às ${fmtHora(r.horario)} · ${esc(p.servico)}</p>
        ${auto ? '<div class="info">Confirmação enviada automaticamente pelo seu WhatsApp comercial.</div>' : `<div class="bubble" style="text-align:left">${esc(conf)}</div>
        <div class="row"><a class="btn wa" href="${esc(waLink(p.cliente.whatsapp, conf))}" target="_blank" rel="noopener">Enviar confirmação</a><button class="btn" id="cc">Copiar</button></div>`}
        <p class="muted mt">A cliente já vê o encaixe confirmado na área dela.</p>
        <button class="btn block mt" data-nav="/app/painel">Voltar ao início</button></div>`;
      bindNav($('#res'));
      const cc = $('#cc'); if (cc) cc.addEventListener('click', async () => { await copy(conf); toast('Copiado ✓'); });
    } catch (err) {
      busy(e.target, false); showErr($('.msg', box), err);
      if (err.data && err.data.preenchida) setTimeout(() => refreshSlot(vaga.id), 1200);
    }
  });
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function refreshSlot(id) { try { showFits(await api('GET', '/api/pro/vagas/' + id)); } catch (e) { toast(e.message); } }

// ---------- Serviços ----------
async function tabServicos(v) {
  const { servicos } = await api('GET', '/api/pro/servicos');
  v.innerHTML = `<div class="card"><h2>Serviços</h2><p class="sub">A duração decide se a cliente cabe na vaga. Use o tempo real do atendimento.</p>
    <form id="fs" class="grid" novalidate><div class="grid g2"><div><label class="f" for="s-nome">Procedimento</label><input class="in" id="s-nome" placeholder="Ex.: Manutenção em gel"></div>
    <div><label class="f" for="s-dur">Duração (min)</label><input class="in" id="s-dur" type="number" inputmode="numeric" min="5" max="600" step="5" placeholder="60"></div></div>
    <div class="chips">${[30, 45, 60, 90, 120].map((m) => `<span class="chip" data-m="${m}" role="button">${durTxt(m)}</span>`).join('')}</div>
    <button class="btn main block" type="submit">Adicionar serviço</button><div class="msg"></div></form></div>
    <div class="card">${servicos.length ? servicos.map((s) => `<div class="appt"><div class="main"><b>${esc(s.nome)}</b><div class="meta">${durTxt(s.duracao)}</div></div>
      <button class="btn sm" data-ed="${s.id}" data-n="${esc(s.nome)}" data-d="${s.duracao}">Editar</button><button class="btn sm no" data-del="${s.id}">Remover</button></div>`).join('') : '<div class="empty"><span class="big">💅</span>Nenhum serviço cadastrado.</div>'}</div>`;
  $$('[data-m]', v).forEach((c) => c.addEventListener('click', () => { $('#s-dur').value = c.dataset.m; }));
  $('#fs').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/pro/servicos', { nome: $('#s-nome').value, duracao: +$('#s-dur').value }); toast('Serviço adicionado'); viewPainel('servicos'); }
    catch (err) { showErr($('#fs .msg'), err); }
  });
  $$('[data-del]', v).forEach((b) => b.addEventListener('click', async () => { if (!(await ask('Remover este serviço? Pedidos já feitos continuam na lista.'))) return; await api('DELETE', '/api/pro/servicos/' + b.dataset.del); viewPainel('servicos'); }));
  $$('[data-ed]', v).forEach((b) => b.addEventListener('click', () => modal(`<h3>Editar serviço</h3><form class="grid mt" id="fe2">
      <div><label class="f">Procedimento</label><input class="in" id="e-n" value="${esc(b.dataset.n)}"></div>
      <div><label class="f">Duração (min)</label><input class="in" id="e-d" type="number" inputmode="numeric" value="${esc(b.dataset.d)}"></div>
      <button class="btn main block" type="submit">Salvar</button><button class="btn block" type="button" data-close>Cancelar</button><div class="msg"></div></form>`, (s, close) => {
    $('#fe2', s).addEventListener('submit', async (e) => { e.preventDefault(); try { await api('PATCH', '/api/pro/servicos/' + b.dataset.ed, { nome: $('#e-n', s).value, duracao: +$('#e-d', s).value }); close(); viewPainel('servicos'); } catch (err) { showErr($('.msg', s), err); } });
  })));
}

// ---------- Histórico ----------
async function tabHistorico(v) {
  const { pedidos } = await api('GET', '/api/pro/historico');
  let filtro = 'todos';
  const draw = () => {
    const list = pedidos.filter((p) => filtro === 'todos' || p.status === filtro);
    $('#hl', v).innerHTML = list.length ? list.map((p, i) => reqItem(p, i, false)).join('') : '<div class="empty">Nada por aqui ainda.</div>';
  };
  v.innerHTML = `<div class="card"><h2>Histórico</h2><p class="sub">Pedidos confirmados, recusados e encerrados.</p>
    <div class="chips" id="hf">${[['todos', 'Todos'], ['confirmado', 'Confirmados'], ['recusado', 'Recusados'], ['encerrado', 'Encerrados']].map(([k, l]) => `<span class="chip ${k === 'todos' ? 'on' : ''}" data-f="${k}" role="button">${l}</span>`).join('')}</div></div><div id="hl"></div>`;
  $$('#hf .chip', v).forEach((c) => c.addEventListener('click', () => { filtro = c.dataset.f; $$('#hf .chip', v).forEach((x) => x.classList.toggle('on', x === c)); draw(); }));
  draw();
}

function lockCard(v, nome, texto) {
  v.innerHTML = `<div class="card"><h2>${esc(nome)} 🔒</h2><p class="sub">${esc(texto)}</p>
    <div class="lock">Este recurso não está no seu pacote. Ele é liberado quando você compra um pacote que o inclui, usando o mesmo e-mail da sua compra.</div>
    <a class="btn block mt" href="/#pacotes">Ver pacotes</a></div>`;
}

// ---------- Agenda (adicional) ----------
let agendaDe = null;
async function tabAgenda(v) {
  if (!has('agenda')) return lockCard(v, 'Agenda Completa', 'Calendário, criação e remarcação de atendimentos e lembretes para você.');
  if (!agendaDe) agendaDe = todayISO();
  const ate = addDays(agendaDe, 6);
  const [{ atendimentos }, { servicos }] = await Promise.all([api('GET', `/api/pro/agenda?de=${agendaDe}&ate=${ate}`), api('GET', '/api/pro/servicos')]);
  const dias = Array.from({ length: 7 }, (_, i) => addDays(agendaDe, i));
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><button class="btn sm" id="prev">‹ Semana</button><b>${dateBR(agendaDe)} a ${dateBR(ate)}</b><button class="btn sm" id="next">Semana ›</button></div>
    <div class="row mt"><button class="btn main" id="novo">+ Novo atendimento</button><button class="btn" id="notif">🔔 Avisos no aparelho</button></div></div>
    ${dias.map((d) => { const list = atendimentos.filter((a) => a.data === d); return `<div class="day"><h3>${DIAS_FULL[weekday(d)]}, ${dateBR(d)}${d === todayISO() ? ' · hoje' : ''}</h3>
      ${list.length ? list.map((a) => `<div class="appt"><div class="h">${fmtHora(a.inicio)}</div><div class="main"><b>${esc(a.cliente)}</b>${a.encaixe ? ' <span class="st confirmado">encaixe</span>' : ''}<div class="meta">${esc(a.servico)} · até ${fmtHora(a.fim)}${a.whatsapp_fmt ? ' · ' + esc(a.whatsapp_fmt) : ''}</div></div>
        <button class="btn sm" data-rem="${a.id}">Remarcar</button><button class="btn sm no" data-can="${a.id}">Cancelar</button></div>`).join('') : '<p class="muted" style="margin:0 2px 6px">Livre</p>'}</div>`; }).join('')}`;
  $('#prev', v).addEventListener('click', () => { agendaDe = addDays(agendaDe, -7); tabAgenda(v); });
  $('#next', v).addEventListener('click', () => { agendaDe = addDays(agendaDe, 7); tabAgenda(v); });
  $('#notif', v).addEventListener('click', enableNotifications);
  $('#novo', v).addEventListener('click', () => {
    if (!servicos.length) return toast('Cadastre um serviço primeiro');
    modal(`<h3>Novo atendimento</h3><form class="grid mt" id="fn">
      <div><label class="f">Cliente</label><input class="in" id="n-c"></div>
      <div><label class="f">WhatsApp (opcional)</label><input class="in" id="n-t" type="tel" inputmode="tel"></div>
      <div><label class="f">Serviço</label><select class="in" id="n-s">${servicos.map((s) => `<option value="${s.id}">${esc(s.nome)} · ${durTxt(s.duracao)}</option>`).join('')}</select></div>
      <div class="grid g2"><div><label class="f">Data</label><input class="in" type="date" id="n-d" value="${agendaDe}"></div><div><label class="f">Horário</label><select class="in" id="n-h">${timeOpts('09:00')}</select></div></div>
      <button class="btn main block" type="submit">Salvar</button><button class="btn block" type="button" data-close>Cancelar</button><div class="msg"></div></form>`, (s, close) => {
      $('#fn', s).addEventListener('submit', async (e) => { e.preventDefault(); try { await api('POST', '/api/pro/agenda', { cliente: $('#n-c', s).value, whatsapp: $('#n-t', s).value || undefined, servico_id: +$('#n-s', s).value, data: $('#n-d', s).value, inicio: $('#n-h', s).value }); close(); toast('Atendimento marcado'); tabAgenda(v); } catch (err) { showErr($('.msg', s), err); } });
    });
  });
  $$('[data-rem]', v).forEach((b) => b.addEventListener('click', () => {
    const a = atendimentos.find((x) => x.id === +b.dataset.rem);
    modal(`<h3>Remarcar ${esc(a.cliente)}</h3><form class="grid mt" id="fr"><div class="grid g2"><div><label class="f">Data</label><input class="in" type="date" id="r-d" value="${a.data}"></div><div><label class="f">Horário</label><select class="in" id="r-h">${timeOpts(a.inicio)}</select></div></div>
      <button class="btn main block" type="submit">Remarcar</button><button class="btn block" type="button" data-close>Cancelar</button><div class="msg"></div></form>`, (s, close) => {
      $('#fr', s).addEventListener('submit', async (e) => { e.preventDefault(); try { await api('PATCH', '/api/pro/agenda/' + a.id, { data: $('#r-d', s).value, inicio: $('#r-h', s).value }); close(); toast('Remarcado'); tabAgenda(v); } catch (err) { showErr($('.msg', s), err); } });
    });
  }));
  $$('[data-can]', v).forEach((b) => b.addEventListener('click', async () => {
    if (!(await ask('Cancelar este atendimento?'))) return;
    try {
      const r = await api('POST', `/api/pro/agenda/${b.dataset.can}/cancelar`, {});
      modal(`<h3>Atendimento cancelado</h3><p class="sub">Abriu uma vaga em ${dateBR(r.vaga.data)}, ${fmtHora(r.vaga.inicio)}–${fmtHora(r.vaga.fim)}. Quer ver quem da lista cabe nela?</p>
        <button class="btn main block" id="ver">Encontrar encaixe</button><button class="btn block mt" data-close>Agora não</button>`, (s, close) => {
        $('#ver', s).addEventListener('click', () => { close(); nav(`/app/painel/encaixe?data=${r.vaga.data}&inicio=${r.vaga.inicio}&fim=${r.vaga.fim}`); });
      });
      tabAgenda(v);
    } catch (e) { toast(e.message); }
  }));
}
// Lembretes para a profissional: avisos do navegador enquanto o painel estiver aberto + card "hoje e amanhã" no início.
let notifTimer = null;
async function enableNotifications() {
  if (!('Notification' in window)) return toast('Este aparelho não permite avisos do navegador');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('Avisos não autorizados');
  localStorage.setItem('ee-avisos', '1'); startNotifLoop(); toast('Avisos ligados: 30 min antes de cada atendimento');
}
function startNotifLoop() {
  if (notifTimer || !('Notification' in window) || Notification.permission !== 'granted') return;
  const avisados = new Set(JSON.parse(localStorage.getItem('ee-avisados') || '[]'));
  const tick = async () => {
    if (!has('agenda')) return;
    try {
      const { lembretes } = await api('GET', '/api/pro/lembretes');
      const agora = Date.now();
      for (const a of lembretes) {
        const t = new Date(`${a.data}T${a.inicio}:00`).getTime();
        const key = `${a.id}:${a.data}:${a.inicio}`;
        if (t - agora <= 30 * 60000 && t > agora && !avisados.has(key)) {
          new Notification('Encaixe Express', { body: `${fmtHora(a.inicio)} · ${a.cliente} · ${a.servico}`, icon: '/ui/simbolo.svg' });
          avisados.add(key); localStorage.setItem('ee-avisados', JSON.stringify([...avisados].slice(-200)));
        }
      }
    } catch (_) { /* offline */ }
  };
  tick(); notifTimer = setInterval(tick, 60000);
}

// ---------- WhatsApp Automático (adicional) ----------
async function tabWhatsapp(v) {
  if (!has('whatsapp')) return lockCard(v, 'WhatsApp Automático', 'Envio automático de confirmações e lembretes às clientes pelo seu número comercial.');
  const w = await api('GET', '/api/pro/whatsapp');
  v.innerHTML = `<div class="card"><h2>WhatsApp Automático</h2>
    <p class="sub">Quando você confirma um encaixe${has('agenda') ? ' ou marca um atendimento' : ''}, a cliente recebe a confirmação no WhatsApp dela. E recebe um lembrete antes do horário.</p>
    ${w.conectado ? `<div class="info">✓ Conectado: <b>${esc(w.numero)}</b></div>` : '<div class="lock">Conecte o seu número comercial pela integração oficial (WhatsApp Cloud API da Meta) para começar.</div>'}
    ${w.provedor === 'simulacao' ? '<div class="sim">Simulação: as mensagens não saem do servidor. Elas aparecem na caixa de saída em /dev.</div>' : ''}</div>
    <div class="card"><h2>${w.conectado ? 'Atualizar conexão' : 'Conectar número comercial'}</h2>
    <form id="fw" class="grid" novalidate>
      <div><label class="f">Número comercial</label><input class="in" id="w-n" type="tel" inputmode="tel" placeholder="(11) 3333-4444"></div>
      <div><label class="f">Phone Number ID (Meta)</label><input class="in" id="w-id" inputmode="numeric" value="${esc(w.phone_number_id || '')}"></div>
      <div><label class="f">Token de acesso permanente</label><input class="in" id="w-tk" type="password" autocomplete="off" placeholder="${w.conectado ? 'Guardado com segurança. Preencha só para trocar.' : 'EAAG…'}"></div>
      <div class="grid g2"><div><label class="f">Modelo de confirmação</label><input class="in" id="w-tc" value="${esc(w.template_confirmacao)}"></div><div><label class="f">Modelo de lembrete</label><input class="in" id="w-tl" value="${esc(w.template_lembrete)}"></div></div>
      <button class="btn main block" type="submit">${w.conectado ? 'Salvar' : 'Conectar'}</button>
      ${w.conectado ? '<button class="btn no block" type="button" id="desc">Desconectar</button>' : ''}<div class="msg"></div></form></div>
    <div class="card"><h2>Lembrete antes do horário</h2><select class="in" id="w-h">${[2, 3, 6, 12, 24, 48].map((h) => `<option value="${h}" ${h === w.lembrete_horas ? 'selected' : ''}>${h} horas antes</option>`).join('')}</select></div>
    <div class="card"><h2>Últimos envios</h2>${w.envios.length ? w.envios.map((e) => `<div class="appt"><div class="main"><b>${e.kind === 'confirmacao' ? 'Confirmação' : 'Lembrete'}</b><div class="meta">${new Date(e.created_at).toLocaleString('pt-BR')} · ${esc(e.status)}${e.detail ? ' · ' + esc(e.detail) : ''}</div></div></div>`).join('') : '<p class="muted">Nenhum envio ainda.</p>'}</div>`;
  $('#fw', v).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/pro/whatsapp/conectar', { numero: $('#w-n').value, phone_number_id: $('#w-id').value, token: $('#w-tk').value, template_confirmacao: $('#w-tc').value, template_lembrete: $('#w-tl').value }); toast('WhatsApp conectado'); tabWhatsapp(v); }
    catch (err) { showErr($('#fw .msg'), err); }
  });
  const desc = $('#desc', v); if (desc) desc.addEventListener('click', async () => { if (!(await ask('Desconectar o número?'))) return; await api('POST', '/api/pro/whatsapp/desconectar', {}); tabWhatsapp(v); });
  $('#w-h', v).addEventListener('change', async (e) => { try { await api('PATCH', '/api/pro/estudio', { lembrete_horas: +e.target.value }); toast('Lembrete ajustado'); } catch (err) { toast(err.message); } });
}

// ---------- Mensagens e guia ----------
async function tabMensagens(v) {
  if (!MSGS) MSGS = await api('GET', '/api/pro/mensagens');
  v.innerHTML = `<div class="card"><h2>Guia rápido</h2>${MSGS.guia.map((g, i) => `<div class="row" style="align-items:flex-start;gap:10px;margin-top:10px"><span class="st" style="margin:0">${i + 1}</span><p style="flex:1;font-size:14.5px">${esc(g)}</p></div>`).join('')}</div>
    <div class="card"><h2>8 mensagens prontas</h2><p class="sub">Toque para copiar. Os campos entre colchetes são preenchidos no convite.</p>
    ${MSGS.mensagens.map((m, i) => `<div class="item" style="display:block"><b style="color:var(--vinho)">${i + 1}. ${esc(m.t)}</b><p style="font-size:14px;margin-top:6px">${esc(m.m.replaceAll('[link]', P.estudio.link))}</p><button class="btn sm mt" data-c="${i}">Copiar texto</button></div>`).join('')}</div>`;
  $$('[data-c]', v).forEach((b) => b.addEventListener('click', async () => { await copy(MSGS.mensagens[+b.dataset.c].m.replaceAll('[link]', P.estudio.link)); toast('Copiado ✓'); }));
}

// ---------- Conta ----------
async function tabConta(v) {
  const nomes = { base: 'Painel, link, lista, busca de encaixe e mensagens', agenda: 'Agenda Completa', whatsapp: 'WhatsApp Automático' };
  v.innerHTML = `<div class="card"><h2>${esc(P.profissional.nome)}</h2><p class="sub">${esc(P.profissional.whatsapp_fmt)}</p>
    <form id="fc" class="grid"><div><label class="f">Nome do estúdio</label><input class="in" id="c-e" value="${esc(P.estudio.nome)}"></div>
    <p class="muted">O link continua o mesmo: ${esc(P.estudio.link)}</p><button class="btn block" type="submit">Salvar nome</button></form></div>
    <div class="card"><h2>Recursos liberados</h2>${P.recursos.map((r) => `<div class="row" style="padding:6px 0">✓ ${esc(nomes[r] || r)}</div>`).join('')}
      <h3 class="mt">Compras</h3>${P.compras.map((c) => `<div class="appt"><div class="main"><b>${esc(c.pacote)}</b><div class="meta">${new Date(c.data).toLocaleDateString('pt-BR')} · ${esc(c.status)}</div></div></div>`).join('')}</div>
    <a class="btn wa block" href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">Suporte no WhatsApp</a>
    <button class="btn block mt" id="sair">Sair</button>`;
  $('#fc', v).addEventListener('submit', async (e) => { e.preventDefault(); try { await api('PATCH', '/api/pro/estudio', { nome: $('#c-e').value }); toast('Nome salvo'); viewPainel('conta'); } catch (err) { toast(err.message); } });
  $('#sair', v).addEventListener('click', logout);
}

// ---------- Simulação ----------
async function viewDev() {
  const [{ itens }, { compras, eventos }] = await Promise.all([api('GET', '/api/dev/caixa-de-saida'), api('GET', '/api/dev/compras')]);
  app.innerHTML = `${topbar({ back: '/app' })}<div class="card"><h2>Modo simulação</h2>
    <p class="sub">Simula eventos da Kiwify pelo mesmo caminho do webhook real e mostra o que seria enviado por e-mail, código e WhatsApp.</p>
    <form id="fk" class="grid"><div><label class="f">E-mail da compra</label><input class="in" id="k-e" value="compradora@example.com"></div>
    <div><label class="f">Pacote</label><select class="in" id="k-p"><option value="base">R$ 12,90 · Encaixe Express</option><option value="agenda">R$ 14,89 · + Agenda Completa</option><option value="whatsapp">R$ 14,89 · + WhatsApp Automático</option><option value="completo">R$ 16,88 · + os dois</option></select></div>
    <div><label class="f">Status</label><select class="in" id="k-s"><option value="aprovada">Aprovada</option><option value="pendente">Pendente (Pix gerado)</option><option value="reembolsada">Reembolsada</option></select></div>
    <div><label class="f">ID do pedido (para reembolso ou para repetir o evento)</label><input class="in" id="k-o" placeholder="em branco = novo pedido"></div>
    <button class="btn main block" type="submit">Enviar evento simulado</button><div class="msg"></div></form></div>
    <div class="card"><h2>Caixa de saída</h2>${itens.map((i) => `<div class="item" style="display:block"><b>${esc(i.channel)}</b> → ${esc(i.recipient)} <span class="muted">${new Date(i.created_at).toLocaleTimeString('pt-BR')}</span>${i.subject ? `<div class="meta">${esc(i.subject)}</div>` : ''}<pre class="box">${esc(i.body).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</pre></div>`).join('') || '<p class="muted">Vazia.</p>'}</div>
    <div class="card"><h2>Compras</h2><pre class="box">${esc(JSON.stringify(compras, null, 1))}</pre><h3 class="mt">Eventos recebidos</h3><pre class="box">${esc(JSON.stringify(eventos, null, 1))}</pre></div>`;
  bindNav();
  $('#fk').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('POST', '/api/dev/simular-kiwify', { email: $('#k-e').value, pacote: $('#k-p').value, status: $('#k-s').value, order_id: $('#k-o').value || undefined });
      $('#fk .msg').innerHTML = `<div class="info">Pedido <b>${esc(r.order_id)}</b>: ${esc(r.acao || (r.duplicado ? 'evento repetido ignorado' : ''))}${r.link_ativacao ? `<br><a href="${esc(r.link_ativacao)}">Abrir link de ativação</a>` : ''}</div>`;
      $('#k-o').value = r.order_id;
    } catch (err) { showErr($('#fk .msg'), err); }
  });
}

// =====================================================================
// ROTEADOR
// =====================================================================
function nav(path, replace) {
  R.set(path, replace);
  window.scrollTo(0, 0);
  render();
}
window.addEventListener('popstate', render);
if (DEMO) {
  window.EE_DEMO.nav = nav;
  // Links para o próprio sistema viram rotas internas; links para a página de vendas abrem a página publicada.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a || a.dataset.nav) return;
    const href = a.getAttribute('href');
    const base = (CFG.base_url || '').replace(/\/$/, '');
    if (base && href.startsWith(base + '/')) { e.preventDefault(); nav(href.slice(base.length)); return; }
    if (href === '/' || href.startsWith('/#')) { a.setAttribute('href', window.EE_DEMO.paginaVendas); a.target = '_blank'; return; }
    if (href.startsWith('/')) { e.preventDefault(); nav(href); }
  }, true);
}
$('#modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#modal').classList.remove('on'); });

async function render() {
  $('#modal').classList.remove('on');
  const p = R.path().replace(/\/+$/, '') || '/app';
  let m;
  if (p === '/app') return viewEntrada();
  if (p === '/app/entrar') return viewEntrar();
  if (p === '/app/profissional') return viewProGate();
  if (p === '/app/cliente') return viewClienteGate();
  if ((m = p.match(/^\/app\/painel(?:\/([a-z]+))?$/))) return viewPainel(m[1] || 'inicio');
  if ((m = p.match(/^\/ativar\/([^/]+)$/))) return viewAtivar(m[1]);
  if ((m = p.match(/^\/studio\/([a-z0-9-]+)/i))) return viewStudio(m[1].toLowerCase());
  if (p === '/dev') return viewDev();
  return viewEntrada();
}

(async () => {
  try { CFG = await api('GET', '/api/config'); await loadMe(); } catch (_) { /* segue com padrão */ }
  if (localStorage.getItem('ee-avisos') === '1' && ME.profissional) startNotifLoop();
  render();
})();
})();
