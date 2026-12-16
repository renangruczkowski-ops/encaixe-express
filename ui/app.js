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

const R = {
  path: () => location.pathname,
  search: () => location.search,
  set: (p, replace) => { if (replace) history.replaceState(null, '', p); else history.pushState(null, '', p); },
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

// ---------- Campos e efeitos ----------
const CAL_BIG = '<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="15" rx="3.5" stroke="#fff" stroke-width="1.6"/><path d="M3.5 9.5h17M8 3v4M16 3v4" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path class="ck" d="m9 14.5 2 2 4-4" stroke="#f6d6dd" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function telField(id, label = 'Seu WhatsApp com DDD', val = '') {
  return `<div class="fld"><label class="f" for="${id}">${label}</label><div class="inwrap"><span class="ico" aria-hidden="true">📱</span>
    <input class="in ic" id="${id}" type="tel" inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321" value="${esc(val)}" required></div></div>`;
}
function txtField(id, label, ph = '', val = '', auto = 'off', ico = '✏️') {
  return `<div class="fld"><label class="f" for="${id}">${label}</label><div class="inwrap"><span class="ico" aria-hidden="true">${ico}</span>
    <input class="in ic" id="${id}" autocomplete="${auto}" placeholder="${esc(ph)}" value="${esc(val)}" required></div></div>`;
}
function pwField(id, label = 'Senha', auto = 'current-password', hint = '') {
  return `<div class="fld"><label class="f" for="${id}">${label}</label><div class="inwrap"><span class="ico" aria-hidden="true">🔒</span>
    <input class="in ic pw" id="${id}" type="password" autocomplete="${auto}" placeholder="••••••" required>
    <button type="button" class="eye" data-eye="${id}" aria-label="Mostrar senha">👁</button></div>${hint ? `<small class="hint">${hint}</small>` : ''}</div>`;
}
function maskTel(el) {
  const d = el.value.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '').slice(0, 11);
  el.value = d.length > 6 ? `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}` : d.length > 2 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : d;
}
function bindFields(root = app) {
  $$('input[type=tel]', root).forEach((el) => { el.addEventListener('input', () => maskTel(el)); if (el.value) maskTel(el); });
  $$('[data-eye]', root).forEach((b) => b.addEventListener('click', () => {
    const i = $('#' + b.dataset.eye); const show = i.type === 'password';
    i.type = show ? 'text' : 'password'; b.classList.toggle('on', show); b.setAttribute('aria-label', show ? 'Esconder senha' : 'Mostrar senha');
  }));
}
function shake(el) { if (!el) return; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }
function confetti(n = 70) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'); box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
  const cores = ['#7a2343', '#e8a5b4', '#f6d6dd', '#c9915b', '#1f7a55', '#5b1530'];
  for (let i = 0; i < n; i++) {
    const s = document.createElement('i');
    s.style.cssText = `--x:${Math.random() * 100}vw;--dx:${(Math.random() - .5) * 40}vw;--r:${Math.random() * 720 - 360}deg;--d:${1.6 + Math.random() * 1.4}s;--w:${6 + Math.random() * 6}px;background:${cores[i % cores.length]};animation-delay:${Math.random() * .3}s;border-radius:${Math.random() > .5 ? '50%' : '2px'}`;
    box.appendChild(s);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3500);
}
function countUp(root = app) {
  $$('[data-count]', root).forEach((el) => {
    const to = +el.dataset.count; if (!to || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = to; return; }
    const t0 = performance.now(), dur = 700;
    const tick = (t) => { const k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
}
// Efeito de toque (ondinha) em botões
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.btn, .cta, .choice, .chip, .vtab');
  if (!b || b.disabled) return;
  const r = b.getBoundingClientRect(), s = document.createElement('span');
  s.className = 'ripple'; s.style.left = (e.clientX - r.left) + 'px'; s.style.top = (e.clientY - r.top) + 'px';
  b.appendChild(s); setTimeout(() => s.remove(), 650);
});
const sparkles = (n = 7) => `<div class="sparks" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i style="--i:${i}">✦</i>`).join('')}</div>`;

// =====================================================================
// TELAS
// =====================================================================
function viewEntrada() {
  document.title = 'Encaixe Express';
  app.innerHTML = `<div class="topbar"><a href="/app" data-nav="/app" aria-label="Início">${LOGO}</a><div class="sp"></div><a class="link-btn" href="/">Conhecer</a></div>
    <section class="splash">${sparkles()}<div class="blob b1"></div><div class="blob b2"></div>
      <div class="big-logo">${CAL_BIG}</div>
      <h1 class="serif"><span class="w">Desmarcou?</span> <em class="w">Encaixe em segundos.</em></h1>
      <p>Lista de espera do estúdio, quem cabe na vaga e convite pronto no WhatsApp.</p></section>
    <button class="choice main" data-nav="/app/profissional"><div class="ic">💅</div><div><b>Sou a Profissional</b><span>Comprei e quero criar o meu estúdio</span></div><div class="arr">›</div></button>
    <button class="choice" data-nav="/app/cliente"><div class="ic">🌸</div><div><b>Sou cliente</b><span>Tenho o link do meu estúdio</span></div><div class="arr">›</div></button>
    <div class="divider"><span>já usa o Encaixe Express?</span></div>
    <button class="btn soft block" data-nav="/app/entrar">🔑 Já tenho cadastro</button>
    <p class="foot">Suporte: <a href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">WhatsApp</a> · <a href="/privacidade" data-nav="/privacidade">Privacidade</a></p>`;
  bindNav();
}

function afterLogin(r) {
  if (r.profissional && r.cliente) {
    app.innerHTML = `${topbar({ back: '/app' })}<div class="auth-head"><div class="auth-ic">👋</div><h1 class="serif">Como você quer entrar?</h1><p>Esse WhatsApp tem um estúdio e também é cliente.</p></div>
      <button class="choice main" data-nav="/app/painel"><div class="ic">💅</div><div><b>Painel do meu estúdio</b><span>Vagas, fila e convites</span></div><div class="arr">›</div></button>
      <button class="choice" data-nav="/app/meus-estudios"><div class="ic">🌸</div><div><b>Meus estúdios como cliente</b><span>Pedidos de encaixe</span></div><div class="arr">›</div></button>`;
    bindNav(); return;
  }
  nav(r.profissional ? '/app/painel' : '/app/meus-estudios');
}

// "Já tenho cadastro": WhatsApp + senha
function viewEntrar() {
  const q = new URLSearchParams(R.search());
  if ((ME.profissional || ME.cliente) && !q.get('esqueci')) {
    const quem = ME.profissional ? ME.profissional.nome : ME.cliente.nome;
    app.innerHTML = `${topbar({ back: '/app' })}<div class="auth-head"><div class="auth-ic">👋</div><h1 class="serif">Oi, ${esc(first(quem))}!</h1><p>Este aparelho já está conectado na sua conta.</p></div>
      <div class="card glass"><button class="btn main block" id="cont">Continuar como ${esc(first(quem))}</button><button class="btn block mt" id="outro">Entrar com outro WhatsApp</button></div>`;
    bindNav();
    $('#cont').addEventListener('click', () => afterLogin({ profissional: !!ME.profissional, cliente: !!ME.cliente }));
    $('#outro').addEventListener('click', async () => { await api('POST', '/api/sair').catch(() => {}); ME = { profissional: null, cliente: null }; viewEntrar(); });
    return;
  }
  app.innerHTML = `${topbar({ back: '/app' })}
    ${q.get('link') === 'expirado' ? '<div class="err" style="margin:0 0 12px">Esse link expirou ou já foi usado. Entre com a senha ou peça outro em “Esqueci minha senha”.</div>' : ''}
    <div class="auth-head"><div class="auth-ic">🔑</div><h1 class="serif">Que bom te ver de novo!</h1><p>Profissional ou cliente: entre com o seu WhatsApp e a sua senha.</p></div>
    <div class="card glass" id="box"></div>
    <p class="center muted mt">Primeira vez aqui? <button class="link-btn" data-nav="/app/profissional">Sou profissional</button> · <button class="link-btn" data-nav="/app/cliente">Sou cliente</button></p>`;
  bindNav();
  const box = $('#box');
  const login = (tel = q.get('tel') || '') => {
    box.innerHTML = `<form id="fl" class="grid" novalidate>${telField('l-tel', 'WhatsApp com DDD', tel)}${pwField('l-pw', 'Senha')}
      <button class="btn main block" type="submit">Entrar</button><div class="msg"></div></form>
      <p class="center"><button class="link-btn" id="esq" type="button">Esqueci minha senha</button></p>`;
    bindFields(box);
    (tel ? $('#l-pw') : $('#l-tel')).focus();
    $('#esq').addEventListener('click', () => esqueci($('#l-tel').value));
    $('#fl').addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = $('#fl button[type=submit]'), msg = $('#fl .msg'); msg.innerHTML = '';
      busy(btn, true, 'Entrando…');
      try { const r = await api('POST', '/api/entrar', { whatsapp: $('#l-tel').value, senha: $('#l-pw').value }); await loadMe(); afterLogin(r); }
      catch (err) { busy(btn, false); showErr(msg, err); shake(box); }
    });
  };
  const esqueci = (tel = '') => {
    box.innerHTML = `<h2>Esqueci minha senha</h2><p class="sub">Informe o WhatsApp do seu cadastro.</p>
      <form id="fe" class="grid" novalidate>${telField('e-tel', 'WhatsApp com DDD', tel)}<button class="btn main block" type="submit">Continuar</button><div class="msg"></div></form>
      <p class="center"><button class="link-btn" id="volta" type="button">Voltar para entrar</button></p>`;
    bindFields(box); $('#e-tel').focus();
    $('#volta').addEventListener('click', () => login($('#e-tel').value));
    $('#fe').addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = $('#fe button'), msg = $('#fe .msg'); msg.innerHTML = '';
      const whatsapp = $('#e-tel').value;
      busy(btn, true);
      try {
        const r = await api('POST', '/api/senha/esqueci', { whatsapp });
        if (r.tipo === 'email') {
          box.innerHTML = `<div class="done-ic">📩</div><h2 class="center">Confira o seu e-mail</h2><p class="sub center">Enviamos um link para <b>${esc(r.email)}</b> (o e-mail da compra). Toque nele para entrar e criar uma nova senha. Ele vale por 30 minutos.</p>
            ${CFG.simulacao ? '<div class="sim">Simulação: o e-mail aparece na Caixa de saída (em “Simular compra”).</div>' : ''}
            <button class="btn block mt" id="volta">Voltar para entrar</button>`;
          $('#volta').addEventListener('click', () => login(whatsapp));
        } else if (r.tipo === 'estudio') codigo(whatsapp);
        else {
          box.innerHTML = `<h2>Fale com o suporte</h2><p class="sub">Não encontramos o e-mail da sua compra. Chame o suporte para recuperar o acesso.</p>
            <a class="btn wa block" href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">Falar com o suporte</a>`;
        }
      } catch (err) { busy(btn, false); showErr(msg, err); shake(box); }
    });
  };
  const codigo = (whatsapp) => {
    box.innerHTML = `<h2>Crie uma nova senha</h2>
      <div class="tipbox"><b>💬 Peça um código ao seu estúdio</b><span>Mande uma mensagem para a sua profissional. No painel dela tem o botão “Código para nova senha”: ela te envia 6 números pelo WhatsApp.</span></div>
      <form id="fn" class="grid mt" novalidate>
        <div class="fld"><label class="f" for="n-cod">Código do estúdio</label><input class="in code" id="n-cod" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" required></div>
        ${pwField('n-pw', 'Nova senha', 'new-password', 'Pelo menos 4 números ou letras.')}
        <button class="btn main block" type="submit">Salvar e entrar</button><div class="msg"></div></form>
      <p class="center"><button class="link-btn" id="volta" type="button">Voltar para entrar</button></p>`;
    bindFields(box); $('#n-cod').focus();
    $('#volta').addEventListener('click', () => login(whatsapp));
    $('#fn').addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = $('#fn button[type=submit]'), msg = $('#fn .msg'); msg.innerHTML = '';
      busy(btn, true, 'Salvando…');
      try { await api('POST', '/api/senha/codigo', { whatsapp, codigo: $('#n-cod').value, senha: $('#n-pw').value }); await loadMe(); toast('Senha nova salva ✓'); afterLogin({ cliente: true }); }
      catch (err) { busy(btn, false); showErr(msg, err); shake(box); }
    });
  };
  if (q.get('esqueci')) esqueci(q.get('tel') || ''); else login();
}

// "Sou a Profissional": criação do estúdio a partir da compra
function viewProGate() {
  const expirado = new URLSearchParams(R.search()).get('link') === 'expirado';
  app.innerHTML = `${topbar({ back: '/app' })}
    ${expirado ? '<div class="err" style="margin:0 0 12px">Esse link expirou ou já foi usado. Peça outro abaixo ou entre em “Já tenho cadastro”.</div>' : ''}
    <div class="auth-head"><div class="auth-ic">💅</div><h1 class="serif">Comprou? Seu estúdio fica pronto em 1 minuto.</h1></div>
    <div class="steps3">
      <div class="s3"><i>1</i><b>Abra o e-mail</b><span>“Seu acesso ao Encaixe Express está liberado”</span></div>
      <div class="s3"><i>2</i><b>Toque no link</b><span>Nome, WhatsApp, estúdio e uma senha</span></div>
      <div class="s3"><i>3</i><b>Pronto!</b><span>Seu painel e o link do estúdio</span></div>
    </div>
    <div class="card glass"><h2>Não achou o e-mail?</h2><p class="sub">Confira o spam e as promoções. Ou informe o e-mail da compra e mandamos de novo.</p>
      <form id="fe" class="grid" novalidate>${txtField('em', 'E-mail usado na compra', 'voce@email.com', '', 'email', '✉️')}
      <button class="btn main block" type="submit">Enviar o link de novo</button><div class="msg"></div></form></div>
    <p class="center muted">Ainda não comprou? <a href="/#pacotes">Ver os pacotes</a></p>
    <p class="center mt"><button class="link-btn" data-nav="/app/entrar">Já tenho cadastro</button></p>`;
  bindNav();
  $('#em').type = 'email'; $('#em').inputMode = 'email';
  $('#fe').addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = $('#fe button'), msg = $('#fe .msg');
    busy(btn, true);
    try { const r = await api('POST', '/api/acesso-por-email', { email: $('#em').value }); msg.innerHTML = `<div class="info">${esc(r.mensagem)}${CFG.simulacao ? ' (Simulação: o e-mail aparece na Caixa de saída, em “Simular compra”.)' : ''}</div>`; }
    catch (err) { showErr(msg, err); }
    busy(btn, false);
  });
}

function linkForm(titulo) {
  return `<div class="card glass"><h2>${titulo}</h2>
    <p class="sub">Cole o link que a sua profissional enviou.</p>
    <form id="fl" class="grid" novalidate>${txtField('lk', 'Link do estúdio', 'encaixeexpress.com/studio/nome-do-estudio', '', 'off', '🔗')}
    <button class="btn main block" type="submit">Abrir estúdio</button><div class="msg"></div></form></div>`;
}
function bindLinkForm() {
  $('#lk').setAttribute('autocapitalize', 'off');
  $('#fl').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#lk').value.trim();
    const m = v.match(/studio\/([a-z0-9-]+)/i) || v.match(/^([a-z0-9-]+)$/i);
    if (!m) { showErr($('#fl .msg'), 'Cole o link completo do estúdio.'); shake($('#fl')); return; }
    nav('/studio/' + m[1].toLowerCase());
  });
}

// "Sou cliente": primeira entrada, sempre pelo link do estúdio
function viewClienteGate() {
  app.innerHTML = `${topbar({ back: '/app' })}
    <div class="auth-head"><div class="auth-ic">🌸</div><h1 class="serif">Quer um encaixe?</h1><p>Abra o link do seu estúdio, faça um cadastro rapidinho e diga quando pode ir. Se abrir um horário que combine, a profissional te chama.</p></div>
    ${linkForm('Tem o link do estúdio?')}
    <p class="center mt"><button class="link-btn" data-nav="/app/entrar">Já tenho cadastro</button></p>`;
  bindNav(); bindLinkForm();
}

function senhaModal() {
  modal(`<h3 class="serif">Trocar senha</h3><form id="ts" class="grid mt" novalidate>${pwField('t-pw', 'Nova senha', 'new-password', ME.profissional ? 'Pelo menos 6 caracteres.' : 'Pelo menos 4 números ou letras.')}
    <button class="btn main block" type="submit">Salvar senha</button><div class="msg"></div></form><button class="btn block mt" data-close>Voltar</button>`, (s, close) => {
    bindFields(s); $('#t-pw', s).focus();
    $('#ts', s).addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('POST', '/api/conta/senha', { senha: $('#t-pw', s).value }); close(); toast('Senha nova salva ✓'); }
      catch (err) { showErr($('#ts .msg', s), err); }
    });
  });
}

// Estúdios da cliente já cadastrada (depois de "Já tenho cadastro")
function viewMeusEstudios() {
  const c = ME.cliente;
  if (!c) return nav('/app/entrar', true);
  app.innerHTML = `${topbar({ back: '/app', right: '<button class="link-btn" id="sair">Sair</button>' })}
    <div class="auth-head left"><h1 class="serif">Oi, ${esc(first(c.nome))}! <span class="wave">👋</span></h1><p>Seus estúdios</p></div>
    ${c.estudios.length ? c.estudios.map((s) => `<button class="choice" data-nav="/studio/${esc(s.slug)}"><div class="ic mono-s">${initial(s.nome)}</div><div><b>${esc(s.nome)}</b><span>com ${esc(s.profissional)}</span></div><div class="arr">›</div></button>`).join('')
      : '<div class="card empty"><span class="big">🔗</span>Você ainda não entrou em nenhum estúdio. Abra o link enviado pela sua profissional.</div>'}
    ${linkForm('Entrar em outro estúdio')}
    <p class="center"><button class="link-btn" id="tsen">Trocar senha</button> · <button class="link-btn" id="exc" style="color:var(--no)">Excluir minha conta</button></p>
    <p class="foot"><a href="/privacidade" data-nav="/privacidade">Privacidade e dados</a></p>`;
  $('#sair').addEventListener('click', logout);
  $('#tsen').addEventListener('click', senhaModal);
  $('#exc').addEventListener('click', () => modal(`<h3 class="serif">Excluir minha conta</h3>
    <p class="sub">Seu nome e WhatsApp são apagados de todos os estúdios e os pedidos abertos são cancelados. Não dá para desfazer.</p>
    <form id="fx" class="grid" novalidate>${pwField('x-pw', 'Confirme com a sua senha')}<button class="btn no block" type="submit">Excluir definitivamente</button><div class="msg"></div></form>
    <button class="btn block mt" data-close>Voltar</button>`, (sh, close) => {
    bindFields(sh);
    $('#fx', sh).addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('POST', '/api/cliente/excluir-conta', { senha: $('#x-pw', sh).value }); close(); await logout(); toast('Sua conta foi excluída.'); }
      catch (err) { showErr($('#fx .msg', sh), err); }
    });
  }));
  bindNav(); bindLinkForm();
}

async function logout() {
  await api('POST', '/api/sair').catch(() => {});
  ME = { profissional: null, cliente: null };
  nav('/app');
}

// ---------- Ativação ----------
async function viewAtivar(token) {
  app.innerHTML = `${topbar()}<div class="card empty"><div class="spin"></div>Carregando…</div>`;
  let info;
  try { info = await api('GET', '/api/ativacao/' + encodeURIComponent(token)); }
  catch (e) {
    app.innerHTML = `${topbar()}<div class="card"><h2>Link inválido</h2><p class="sub">${esc(e.message)}</p><button class="btn main block" data-nav="/app/profissional">Pedir um link novo</button></div>`;
    return bindNav();
  }
  const pac = `<div class="okbox">✓ Compra aprovada: <b>${esc(info.pacote || 'Encaixe Express')}</b>${info.email ? `<span>${esc(info.email)}</span>` : ''}</div>`;
  if (info.estado !== 'pronto') {
    const txt = { usado: 'Este link já foi usado para criar ou atualizar um estúdio. Entre com o seu WhatsApp e senha.', expirado: 'Este link expirou. Peça um novo informando o e-mail da compra.', indisponivel: info.mensagem }[info.estado];
    app.innerHTML = `${topbar()}<div class="card"><h2>Ativação</h2>${pac}<p class="sub mt">${esc(txt)}</p><button class="btn main block" data-nav="${info.estado === 'usado' ? '/app/entrar' : '/app/profissional'}">${info.estado === 'usado' ? 'Já tenho cadastro' : 'Pedir novo link'}</button></div>`;
    return bindNav();
  }
  app.innerHTML = `${topbar()}
    <section class="splash small">${sparkles(5)}<div class="big-logo">${CAL_BIG}</div><h1 class="serif">Pagamento aprovado!</h1><p>Vamos criar o seu estúdio. Leva menos de um minuto.</p></section>
    ${info.conta_atual ? `<div class="card glass"><h2>Você já tem um estúdio</h2><p class="sub">Entrou como ${esc(info.conta_atual.nome)}. Adicione esta compra ao seu perfil.</p>${pac}
      <button class="btn main block mt" id="usar">Adicionar ao meu estúdio</button><div class="msg" id="um"></div></div>` : ''}
    <div class="card glass" id="cbox"><h2>${info.conta_atual ? 'Ou crie outro cadastro' : 'Seus dados'}</h2>${info.conta_atual ? '' : pac}
      <form id="fa" class="grid mt" novalidate>
        ${txtField('a-nome', 'Nome completo', 'Ex.: Ana Souza', info.nome_compra, 'name', '🙂')}
        ${telField('a-tel', 'WhatsApp com DDD')}
        <div id="novo-box" class="grid">${txtField('a-est', 'Nome do estúdio', 'Ex.: Unhas da Ana', '', 'organization', '💅')}
        ${pwField('a-pw', 'Crie uma senha', 'new-password', 'Pelo menos 6 caracteres. Você entra com o WhatsApp e esta senha.')}</div>
        <div id="ja-box" class="hidden"></div>
        <button class="btn main block" type="submit">Criar meu estúdio</button>
        <p class="muted center">O e-mail da compra pode ser diferente do WhatsApp.</p>
        <div class="msg"></div></form></div>`;
  bindFields();
  const done = (r) => { confetti(); setTimeout(() => nav('/app/painel' + (r.novo ? '?bem-vinda=1' : '?compra=1')), 700); };
  if (info.conta_atual) $('#usar').addEventListener('click', async (e) => {
    const b = e.currentTarget; busy(b, true);
    try { const r = await api('POST', '/api/ativacao/' + encodeURIComponent(token), { usar_conta_atual: true }); await loadMe(); done(r); }
    catch (err) { showErr($('#um'), err); busy(b, false); }
  });
  let jaTem = false;
  $('#fa').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#fa button[type=submit]'), msg = $('#fa .msg'); msg.innerHTML = '';
    const body = { nome: $('#a-nome').value, whatsapp: $('#a-tel').value };
    if (jaTem) body.senha_atual = $('#a-sa').value; else { body.estudio = $('#a-est').value; body.senha = $('#a-pw').value; }
    busy(btn, true, 'Criando…');
    try { const r = await api('POST', '/api/ativacao/' + encodeURIComponent(token), body); await loadMe(); done(r); }
    catch (err) {
      busy(btn, false);
      if (err.data && err.data.precisa_senha && !jaTem) {
        jaTem = true;
        $('#novo-box').classList.add('hidden');
        const box = $('#ja-box'); box.classList.remove('hidden');
        box.innerHTML = `<div class="tipbox"><b>👋 Esse WhatsApp já tem um estúdio</b><span>Digite a senha dele para juntar esta compra ao seu perfil.</span></div>${pwField('a-sa', 'Senha do seu estúdio')}
          <p class="center"><button class="link-btn" type="button" data-nav="/app/entrar?esqueci=1">Esqueci minha senha</button></p>`;
        bindFields(box); bindNav(box); $('#a-sa').focus();
        btn.textContent = 'Juntar ao meu estúdio';
      } else { showErr(msg, err); shake($('#cbox')); }
    }
  });
}

// ---------- Estúdio (link público) ----------
async function viewStudio(slug) {
  clearInterval(pollTimer);
  app.innerHTML = `${topbar()}<div class="card empty"><div class="spin"></div>Carregando…</div>`;
  let st;
  try { st = await api('GET', '/api/estudios/' + encodeURIComponent(slug)); }
  catch (e) { app.innerHTML = `${topbar({ back: '/app' })}<div class="card empty"><span class="big">🔎</span>${esc(e.message)}</div>`; return bindNav(); }
  document.title = st.nome + ' · Encaixe Express';
  if (st.sessao_cliente && st.sessao_cliente.membro) return viewClientArea(slug);
  app.innerHTML = `${topbar({ back: '/app' })}
    <div class="card studio-hero">${sparkles(5)}<div class="mono">${initial(st.nome)}</div><h1 class="serif">${esc(st.nome)}</h1>
      <p class="muted">Estúdio de ${esc(st.profissional)}</p>
      <p class="pitch">Peça encaixe e seja chamada quando abrir um horário que combine com você.</p>
      ${st.ativo ? '' : '<div class="err">Este estúdio não está recebendo pedidos no momento.</div>'}</div>
    <div class="card glass" id="cad"></div>
    <p class="foot">Sem e-mail e sem pagamento. Seu WhatsApp só é usado pelo estúdio para te chamar. <a href="/privacidade" data-nav="/privacidade">Privacidade</a></p>`;
  bindNav();
  const cad = $('#cad');
  if (st.sessao_cliente) {
    cad.innerHTML = `<h2>Continuar como ${esc(first(st.sessao_cliente.nome))}?</h2><p class="sub">Você já tem cadastro. Vamos adicionar ${esc(st.nome)} aos seus estúdios.</p>
      <button class="btn main block" id="entrar">Entrar no estúdio</button><p class="center"><button class="link-btn mt" id="outro">Não sou eu</button></p><div class="msg"></div>`;
    $('#entrar').addEventListener('click', async (e) => {
      const b = e.currentTarget; busy(b, true);
      try { await api('POST', `/api/estudios/${encodeURIComponent(slug)}/entrar`); await loadMe(); viewClientArea(slug); }
      catch (err) { showErr($('#cad .msg'), err); busy(b, false); }
    });
    $('#outro').addEventListener('click', async () => { await api('POST', '/api/sair').catch(() => {}); ME = { profissional: null, cliente: null }; viewStudio(slug); });
    return;
  }
  cad.innerHTML = `<h2 id="cad-t">Entre para pedir encaixe</h2><p class="sub" id="cad-s">É rapidinho: nome, WhatsApp e uma senha.</p>
    <form id="fc" class="grid" novalidate>
      <div id="nome-box">${txtField('c-nome', 'Seu nome', 'Como a profissional te chama', '', 'name', '🙂')}</div>
      ${telField('pc-tel')}
      ${pwField('c-pw', 'Crie uma senha', 'new-password', 'Pelo menos 4 números ou letras. É com ela que você entra de novo.')}
      <button class="btn main block" type="submit" id="c-go">Entrar no estúdio</button><div class="msg"></div></form>`;
  bindFields(cad);
  let ja = false;
  $('#fc').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#c-go'), msg = $('#fc .msg'); msg.innerHTML = '';
    busy(btn, true, 'Entrando…');
    try {
      await api('POST', `/api/estudios/${encodeURIComponent(slug)}/cliente`, { nome: $('#c-nome').value, whatsapp: $('#pc-tel').value, senha: $('#c-pw').value || undefined });
      await loadMe(); toast('Bem-vinda! 🌸'); viewClientArea(slug);
    } catch (err) {
      busy(btn, false);
      if (err.data && err.data.ja_cadastrada && !ja) {
        ja = true;
        $('#nome-box').classList.add('hidden');
        $('#cad-t').textContent = `Oi${err.data.nome ? ', ' + err.data.nome : ''}! Você já tem cadastro.`;
        $('#cad-s').innerHTML = `Digite a sua senha para entrar em ${esc(st.nome)}. <button class="link-btn" type="button" id="esq2">Esqueci minha senha</button>`;
        $('#esq2').addEventListener('click', () => nav('/app/entrar?esqueci=1&tel=' + encodeURIComponent($('#pc-tel').value)));
        $('label[for=c-pw]').textContent = 'Sua senha';
        $('#c-pw').setAttribute('autocomplete', 'current-password');
        const hint = $('#fc .hint'); if (hint) hint.remove();
        btn.textContent = 'Entrar';
        $('#c-pw').value = ''; $('#c-pw').focus();
        shake(cad);
      } else { showErr(msg, err); shake(cad); }
    }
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
  app.innerHTML = `${topbar({ right: '<button class="link-btn" data-nav="/app/meus-estudios">Meus estúdios</button>' })}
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
// PAINEL DA PROFISSIONAL (mesmo visual do app dos vídeos)
// =====================================================================
let P = null; // dados do painel
let MSGS = null;
const MAIN_TABS = [['vaga', 'Vaga'], ['fila', 'Fila'], ['mensagens', 'Mensagens']];
const EXTRA = { servicos: 'Serviços', historico: 'Histórico', agenda: 'Agenda Completa', whatsapp: 'WhatsApp Automático', conta: 'Conta e pacote' };
const has = (f) => P && P.recursos.includes(f);
const CAL_ICON = '<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="15" rx="3.5" stroke="#fff" stroke-width="1.8"/><path d="M3.5 9.5h17M8 3v4M16 3v4" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/><path d="m9 14.5 2 2 4-4" stroke="#f6d6dd" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function vhead() {
  return `<header class="vhead"><div class="vlogo" aria-hidden="true">${CAL_ICON}</div>
    <div class="vbrand"><b class="serif">Encaixe Express</b><span>Desmarcou? Veja quem cabe na vaga.</span></div>
    <button class="hbtn" id="hguia" type="button">Como usar</button></header>`;
}
function bindHead() {
  $('#hguia').addEventListener('click', showGuide);
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => nav('/app/painel/' + b.dataset.go)));
  $$('[data-inst]').forEach((b) => b.addEventListener('click', installApp));
  const sair = $('#hsair'); if (sair) sair.addEventListener('click', logout);
}
async function showGuide() {
  if (!MSGS) MSGS = await api('GET', '/api/pro/mensagens');
  modal(`<h3 class="serif">Como usar em 30 segundos</h3>${MSGS.guia.map((g, i) => `<div class="guide-step"><i>${i + 1}</i><p>${esc(g)}</p></div>`).join('')}
    <p class="note muted mt">${has('whatsapp') ? 'Com o WhatsApp Automático conectado, a confirmação e o lembrete saem sozinhos.' : 'O envio pelo WhatsApp é manual: você confere e envia da sua conta.'}</p>
    <button class="btn main block mt" data-close>Entendi</button>`);
}
function showMenu() {
  const lock = (f) => (has(f) ? '' : '<span>🔒 adicional</span>');
  modal(`<h3 class="serif">Menu</h3>
    ${[['servicos', '💅 Serviços', `<span>${P.contagem.servicos}</span>`], ['historico', '🗂️ Histórico', ''], ['agenda', '🗓️ Agenda Completa', lock('agenda')], ['whatsapp', '💬 WhatsApp Automático', lock('whatsapp')], ['conta', '👤 Conta e pacote', '']]
      .map(([k, l, x]) => `<button class="menu-item" data-go="${k}">${l}${x}</button>`).join('')}
    <button class="menu-item" id="msair">↩︎ Sair</button>`, (s, close) => {
    $$('[data-go]', s).forEach((b) => b.addEventListener('click', () => { close(); nav('/app/painel/' + b.dataset.go); }));
    $('#msair', s).addEventListener('click', () => { close(); logout(); });
  });
}
// ---------- App no celular (PWA) ----------
let installEvt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });
if ('serviceWorker' in navigator && location.protocol === 'https:') window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
async function installApp() {
  if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice.catch(() => ({})); installEvt = null; if (r.outcome === 'accepted') toast('App instalado ✓'); return; }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  modal(`<h3 class="serif">📲 Instalar no celular</h3><p class="sub">O Encaixe Express vira um ícone na tela inicial e abre como aplicativo.</p>
    ${ios ? '<div class="guide-step"><i>1</i><p>No Safari, toque em <b>Compartilhar</b> (o quadrado com a seta para cima).</p></div><div class="guide-step"><i>2</i><p>Escolha <b>Adicionar à Tela de Início</b>.</p></div><div class="guide-step"><i>3</i><p>Toque em <b>Adicionar</b>.</p></div>'
      : '<div class="guide-step"><i>1</i><p>No Chrome, toque nos <b>três pontinhos</b> no canto de cima.</p></div><div class="guide-step"><i>2</i><p>Escolha <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</p></div>'}
    <button class="btn main block mt" data-close>Entendi</button>`);
}

function shortcuts(active) {
  const lock = (f) => (has(f) ? '' : ' 🔒');
  return `<div class="short" role="navigation" aria-label="Mais opções">${standalone() ? '' : '<button class="chip inst" data-inst type="button">📲 Instalar app</button>'}${[['servicos', '💅 Serviços'], ['historico', '🗂️ Histórico'], ['agenda', '🗓️ Agenda' + lock('agenda')], ['whatsapp', '💬 WhatsApp Automático' + lock('whatsapp')], ['conta', '👤 Conta']]
    .map(([k, l]) => `<button class="chip ${k === active ? 'on' : ''}" data-go="${k}" type="button">${l}</button>`).join('')}<button class="chip" id="hsair" type="button">↩︎ Sair</button></div>`;
}
function shareMsg() {
  return `Oi! Agora você pode pedir encaixe no ${P.estudio.nome} pelo meu link: ${P.estudio.link}\nÉ só entrar com seu nome e WhatsApp e dizer quando pode vir. Se abrir um horário que combine, eu te chamo.`;
}
function footer() {
  return `<p class="vfoot">${has('whatsapp') ? 'Confirmações e lembretes saem pelo seu WhatsApp comercial quando ele está conectado.' : 'O envio pelo WhatsApp é manual: você confere e envia da sua conta.'}<br>Suporte: <a href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">WhatsApp</a> · <a href="/privacidade" data-nav="/privacidade">Privacidade</a></p>`;
}

async function viewPainel(tab = 'vaga') {
  clearInterval(pollTimer);
  if (tab === 'inicio' || tab === 'encaixe') tab = 'vaga';
  if (tab === 'lista') tab = 'fila';
  try { P = await api('GET', '/api/pro/painel'); }
  catch (e) { if (e.status === 401) return nav('/app/entrar', true); app.innerHTML = `${topbar()}<div class="card">${esc(e.message)}</div>`; return; }
  document.title = P.estudio.nome + ' · Encaixe Express';
  if (!P.ativo) {
    app.innerHTML = `${topbar({ right: '<button class="link-btn" id="sair">Sair</button>' })}<div class="card"><h2>Acesso inativo</h2>
      <p class="sub">Não encontramos uma compra ativa para ${esc(P.estudio.nome)}. Se você foi reembolsada, o acesso foi encerrado. Se acha que é um engano, fale com o suporte.</p>
      <a class="btn wa block" href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">Falar com o suporte</a></div>`;
    $('#sair').addEventListener('click', logout); return;
  }
  const q = new URLSearchParams(R.search());
  // Páginas do menu
  if (EXTRA[tab]) {
    app.innerHTML = `${vhead()}<div class="row" style="margin:-4px 0 10px"><button class="btn sm" data-nav="/app/painel">‹ Voltar ao painel</button><b style="margin-left:6px">${EXTRA[tab]}</b></div>${shortcuts(tab)}<div id="view"></div>${footer()}`;
    bindHead(); bindNav();
    const views = { servicos: tabServicos, historico: tabHistorico, agenda: tabAgenda, whatsapp: tabWhatsapp, conta: tabConta };
    return views[tab]($('#view'));
  }
  const tabIdx = Math.max(0, MAIN_TABS.findIndex(([k]) => k === tab));
  app.innerHTML = `${vhead()}
    ${q.get('bem-vinda') ? '<div class="welcome"><b>🎉 Estúdio criado!</b><span>Cadastre seus serviços e compartilhe o seu link com as clientes.</span></div>' : ''}
    ${q.get('compra') ? '<div class="info" style="margin:0 0 12px">Compra adicionada ao seu estúdio.</div>' : ''}
    <section class="hero"><div class="dots"></div>${sparkles(5)}
      <h1 class="serif">Uma cliente desmarcou?</h1>
      <p>Informe a vaga, veja quem já pediu encaixe e copie um convite pronto para mandar no WhatsApp.</p>
      <div class="hrow"><button class="cta light" id="cp" type="button">🔗 Copiar link do estúdio</button><a class="cta ghost" id="shwa" href="${esc(waLink('', shareMsg()))}" target="_blank" rel="noopener">Compartilhar no WhatsApp</a></div>
      <a class="url" id="slink" href="${esc(P.estudio.link)}" target="_blank" rel="noopener">${esc(P.estudio.link.replace(/^https?:\/\//, ''))}</a>
    </section>
    ${shortcuts()}
    ${!P.contagem.servicos ? '<div class="card"><h2>Primeiro passo</h2><p class="sub">Cadastre seus serviços e a duração de cada um. Sem isso, suas clientes não conseguem pedir encaixe.</p><button class="btn main block" data-nav="/app/painel/servicos">Cadastrar serviços</button></div>' : ''}
    <div class="stats"><div class="stat"><b data-count="${P.contagem.pendentes}">0</b><span>na fila</span></div><div class="stat"><b data-count="${P.contagem.convites}">0</b><span>convites feitos</span></div><div class="stat"><b data-count="${P.contagem.confirmados}">0</b><span>vagas preenchidas</span></div></div>
    ${has('agenda') && P.lembretes && P.lembretes.length ? `<div class="card"><h2>🔔 Lembretes: hoje e amanhã</h2>${P.lembretes.map((a) => `<div class="appt"><div class="h">${fmtHora(a.inicio)}</div><div class="main"><b>${esc(a.cliente)}</b><div class="meta">${a.data === todayISO() ? 'Hoje' : 'Amanhã'} · ${esc(a.servico)}</div></div></div>`).join('')}</div>` : ''}
    <nav class="vtabs" id="tabs"><div class="pill" style="transform:translateX(${tabIdx * 100}%)"></div>${MAIN_TABS.map(([k, l]) => `<button class="vtab ${k === MAIN_TABS[tabIdx][0] ? 'on' : ''}" data-tab="${k}" type="button">${l}${k === 'fila' ? `<span class="n">${P.contagem.pendentes}</span>` : ''}</button>`).join('')}</nav>
    <div id="view"></div>${footer()}`;
  bindHead(); bindNav(); countUp();
  if (q.get('bem-vinda')) confetti();
  $('#cp').addEventListener('click', async () => { await copy(P.estudio.link); toast('Link copiado ✓'); });
  $$('#tabs .vtab').forEach((b, i) => b.addEventListener('click', () => {
    $('#tabs .pill').style.transform = `translateX(${i * 100}%)`;
    $$('#tabs .vtab').forEach((x) => x.classList.toggle('on', x === b));
    R.set('/app/painel/' + b.dataset.tab, true);
    openTab(b.dataset.tab);
  }));
  await openTab(MAIN_TABS[tabIdx][0]);
  pollTimer = setInterval(async () => {
    if (!R.path().startsWith('/app/painel')) return clearInterval(pollTimer);
    try {
      const n = await api('GET', '/api/pro/painel');
      if (n.contagem && n.contagem.pendentes > P.contagem.pendentes) { toast('Novo pedido na fila de encaixe'); P.contagem = n.contagem; const badge = $('#tabs .n'); if (badge) badge.textContent = n.contagem.pendentes; }
    } catch (_) { /* offline */ }
  }, 20000);
}
async function openTab(k) {
  const v = $('#view');
  v.innerHTML = '';
  if (k === 'fila') return tabFila(v);
  if (k === 'mensagens') return tabMensagens(v);
  return tabVaga(v);
}

// ---------- Mensagens (editáveis, como no app dos vídeos) ----------
const msgKey = () => 'ee-msgs-' + (P ? P.estudio.slug : '');
function myTemplates() { try { return JSON.parse(localStorage.getItem(msgKey()) || '{}'); } catch (_) { return {}; } }
function saveTemplate(id, text) { try { const t = myTemplates(); t[id] = text; localStorage.setItem(msgKey(), JSON.stringify(t)); } catch (_) { /* sem armazenamento */ } }
const tplText = (id) => myTemplates()[id] || MSGS.mensagens.find((m) => m.id === id).m;
function fillMsg(text, p, vaga, hora) {
  const hl = new Date(); hl.setMinutes(hl.getMinutes() + 30);
  return text.replaceAll('[nome]', first(p.cliente.nome)).replaceAll('[serviço]', p.servico.toLowerCase())
    .replaceAll('[hora limite]', `${hl.getHours()}h${String(hl.getMinutes()).padStart(2, '0')}`)
    .replaceAll('[hora]', fmtHora(hora)).replaceAll('[data]', dateBR(vaga.data)).replaceAll('[link]', P.estudio.link);
}
async function tabMensagens(v) {
  if (!MSGS) MSGS = await api('GET', '/api/pro/mensagens');
  v.innerHTML = `<div class="card rose"><h2>8 mensagens por situação</h2><p class="sub" style="margin:0">Edite como você fala. Os campos entre colchetes são preenchidos na hora do convite.</p></div>
    ${MSGS.mensagens.map((m, i) => `<div class="tpl" style="animation-delay:${i * 50}ms"><b>${i + 1}. ${esc(m.t)}</b>
      <p contenteditable="true" spellcheck="true" data-id="${m.id}">${esc(tplText(m.id))}</p><button type="button" data-c="${m.id}">Copiar texto</button></div>`).join('')}`;
  $$('.tpl p', v).forEach((p) => p.addEventListener('blur', () => { saveTemplate(p.dataset.id, p.textContent.trim()); toast('Mensagem salva'); }));
  $$('[data-c]', v).forEach((b) => b.addEventListener('click', async () => { await copy(tplText(b.dataset.c).replaceAll('[link]', P.estudio.link)); toast('Copiado ✓'); }));
}

// ---------- Fila ----------
function qItem(p, i) {
  return `<div class="q-item" style="animation-delay:${i * 50}ms"><span class="pos">${i + 1}</span><div class="av">${initial(p.cliente.nome)}</div>
    <div class="m-main"><b>${esc(p.cliente.nome)}</b>${p.status === 'convidada' ? '<span class="st convidada">convidada</span>' : ''}${p.origem === 'profissional' ? '' : ''}
    <div class="meta">${esc(p.servico)} · ${durTxt(p.duracao)} · ${esc(p.disponibilidade_texto)}</div>
    <div class="meta"><a href="${esc(waLink(p.cliente.whatsapp, ''))}" target="_blank" rel="noopener">${esc(p.cliente.whatsapp_fmt)}</a>${p.observacao ? ` · “${esc(p.observacao)}”` : ''}</div></div>
    <button class="del" data-del="${p.id}" data-cli="${p.cliente.id}" data-n="${esc(p.cliente.nome)}" aria-label="Opções de ${esc(p.cliente.nome)}">⋯</button></div>`;
}
async function tabFila(v) {
  const [{ pedidos }, { servicos }, painel] = await Promise.all([api('GET', '/api/pro/lista'), api('GET', '/api/pro/servicos'), api('GET', '/api/pro/painel')]);
  v.innerHTML = `${servicos.length ? `<div class="card"><h2><span class="step">+</span>Quem pediu encaixe?</h2><p class="sub">Suas clientes entram sozinhas pelo link do estúdio. Pediu por mensagem? Coloque aqui.</p>
      <button class="btn block" id="abrir">Colocar alguém na fila</button><form id="fm" class="grid hidden" novalidate>
      <div class="grid g2"><div><label class="f">Apelido</label><input class="in" id="m-nome" placeholder="Ex.: Ju"></div><div><label class="f">WhatsApp</label><input class="in" id="m-tel" type="tel" inputmode="tel" placeholder="(11) 98765-4321"></div></div>
      <div><label class="f">Serviço</label><select class="in" id="m-svc">${servicos.map((s) => `<option value="${s.id}">${esc(s.nome)} · ${durTxt(s.duracao)}</option>`).join('')}</select></div>
      <div><label class="f">Dias que pode</label><div class="chips" id="m-dias">${DIAS.map((d, k) => `<span class="chip ${k > 0 ? 'on' : ''}" data-d="${k}" role="button">${d}</span>`).join('')}</div></div>
      <div class="grid g2"><div><label class="f">A partir das</label><select class="in" id="m-ini">${timeOpts('08:00')}</select></div><div><label class="f">Até as</label><select class="in" id="m-fim">${timeOpts('20:00')}</select></div></div>
      <button class="cta main" type="submit">Colocar na fila</button><div class="msg"></div></form></div>` : '<div class="card"><h2>Cadastre seus serviços</h2><p class="sub">A duração de cada serviço decide quem cabe na vaga.</p><button class="btn main block" data-nav="/app/painel/servicos">Cadastrar serviços</button></div>'}
    <div class="listhead"><h3>Fila de encaixe</h3><span>ordem de pedido</span></div>
    ${pedidos.length ? pedidos.map(qItem).join('') : '<div class="empty"><span class="big">💅</span>A fila está vazia. Compartilhe o link do estúdio: quem pedir encaixe aparece aqui.</div>'}
    <div class="listhead" style="margin-top:18px"><h3>Encaixes confirmados</h3><span>próximos dias</span></div>
    ${painel.confirmados.length ? painel.confirmados.map((p, i) => `<div class="q-item" style="animation-delay:${i * 50}ms"><div class="av">${initial(p.cliente.nome)}</div><div class="m-main"><b>${esc(p.cliente.nome)}</b><span class="st confirmado">confirmado</span>
      <div class="meta">${dateBR(p.data)} às ${fmtHora(p.inicio)} · ${esc(p.servico)}</div></div></div>`).join('') : '<p class="muted" style="margin:0 2px">Nenhum encaixe confirmado para os próximos dias.</p>'}
    <p class="center mt"><button class="link-btn" data-nav="/app/painel/historico">Ver histórico</button></p>`;
  bindNav(v);
  const ab = $('#abrir', v);
  if (ab) {
    ab.addEventListener('click', () => { ab.classList.add('hidden'); $('#fm').classList.remove('hidden'); $('#m-nome').focus(); });
    $$('#m-dias .chip', v).forEach((c) => c.addEventListener('click', () => c.classList.toggle('on')));
    $('#fm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const dias = $$('#m-dias .chip.on', v).map((c) => +c.dataset.d);
      try { await api('POST', '/api/pro/lista', { nome: $('#m-nome').value, whatsapp: $('#m-tel').value, servico_id: +$('#m-svc').value, disponibilidade: [{ dias, inicio: $('#m-ini').value, fim: $('#m-fim').value }] }); toast('Colocada na fila ✓'); viewPainel('fila'); }
      catch (err) { showErr($('#fm .msg'), err); }
    });
  }
  $$('[data-del]', v).forEach((b) => b.addEventListener('click', () => modal(`<h3>${esc(b.dataset.n)}</h3><p class="sub">O que você quer fazer?</p>
      <button class="menu-item" data-cod>🔑 Código para nova senha<span>se ela esqueceu</span></button>
      <button class="menu-item" data-a="encerrar">✓ Encerrar pedido<span>sai da fila</span></button>
      <button class="menu-item" data-a="recusar" style="color:var(--no)">✕ Recusar pedido</button>
      <button class="btn block mt" data-close>Voltar</button>`, (s, close) => {
    $('[data-cod]', s).addEventListener('click', async () => {
      try {
        const r = await api('POST', `/api/pro/clientes/${b.dataset.cli}/codigo`, {});
        s.innerHTML = `<h3>Código para ${esc(first(b.dataset.n))}</h3><p class="sub">Mande para ela. Com ele, ela cria uma nova senha em “Já tenho cadastro → Esqueci minha senha”. Vale por 24 horas.</p>
          <div class="bigcode">${esc(r.codigo).split('').map((c, i) => `<i style="animation-delay:${i * 70}ms">${c}</i>`).join('')}</div>
          <a class="btn wa block mt" href="${esc(r.whatsapp_link)}" target="_blank" rel="noopener">Enviar no WhatsApp dela</a>
          <button class="btn block mt" id="cpcod">Copiar mensagem</button><button class="btn block mt" data-close>Fechar</button>`;
        $('#cpcod', s).addEventListener('click', async () => { await copy(r.mensagem); toast('Mensagem copiada ✓'); });
        $$('[data-close]', s).forEach((x) => x.addEventListener('click', close));
      } catch (e) { toast(e.message); }
    });
    $$('[data-a]', s).forEach((x) => x.addEventListener('click', async () => {
      const acao = x.dataset.a;
      if (!(await ask(acao === 'recusar' ? `Recusar o pedido de ${b.dataset.n}?` : `Encerrar o pedido de ${b.dataset.n}?`))) return;
      try { await api('POST', `/api/pro/pedidos/${b.dataset.del}/${acao}`, {}); toast(acao === 'recusar' ? 'Pedido recusado' : 'Pedido encerrado'); viewPainel('fila'); }
      catch (e) { toast(e.message); }
    }));
  })));
}

// ---------- Vaga: encontrar encaixe ----------
let vagaState = null;
async function tabVaga(v) {
  if (!MSGS) MSGS = await api('GET', '/api/pro/mensagens');
  const q = new URLSearchParams(R.search());
  vagaState = { data: q.get('data') || todayISO(), inicio: q.get('inicio') || '15:00', fim: q.get('fim') || '16:30', margem: 0, res: null, sel: null };
  v.innerHTML = `<div class="card"><h2><span class="step">1</span>Qual horário abriu?</h2><p class="sub">Digite a janela que realmente ficou livre.</p>
    <form id="fv" class="grid" novalidate>
      <div><label class="f">Dia</label><div class="chips" id="dch"><span class="chip" data-dd="0" role="button">Hoje</span><span class="chip" data-dd="1" role="button">Amanhã</span><span class="chip" data-dd="x" role="button">Outro dia</span><span class="dlabel" id="dlab"></span></div>
      <input class="in mt hidden" type="date" id="v-data" value="${esc(vagaState.data)}"></div>
      <div class="grid g2"><div><label class="f" for="v-ini">Das</label><select class="in" id="v-ini">${timeOpts(vagaState.inicio)}</select></div>
      <div><label class="f" for="v-fim">Até</label><select class="in" id="v-fim">${timeOpts(vagaState.fim)}</select></div></div>
      <div><label class="f">Margem para preparar o próximo atendimento</label><div class="chips" id="mch">${[[0, 'Sem margem'], [10, '10 min'], [15, '15 min'], [20, '20 min']].map(([m, l]) => `<span class="chip ${m === 0 ? 'on' : ''}" data-m="${m}" role="button">${l}</span>`).join('')}</div></div>
      <div class="tl" id="tl"></div>
      <button class="cta main" type="submit">Ver quem cabe nessa vaga</button><div class="msg"></div></form></div>
    ${P.vagas_abertas.length ? `<div class="card"><h3>Vagas abertas</h3>${P.vagas_abertas.map((s) => `<div class="appt"><div class="h">${fmtHora(s.inicio)}</div><div class="main"><b>${dateBR(s.data)} · ${fmtHora(s.inicio)}–${fmtHora(s.fim)}</b></div><button class="btn sm" data-vaga="${s.id}" type="button">Ver quem cabe</button></div>`).join('')}</div>` : ''}
    <div id="res"></div>`;
  const setDay = (dd) => {
    if (dd === 'x') { $('#v-data').classList.remove('hidden'); } else { $('#v-data').classList.add('hidden'); $('#v-data').value = addDays(todayISO(), +dd); }
    vagaState.data = $('#v-data').value; drawDay(dd);
  };
  const drawDay = (dd) => {
    const d = $('#v-data').value;
    const k = dd ?? (d === todayISO() ? '0' : d === addDays(todayISO(), 1) ? '1' : 'x');
    $$('#dch .chip', v).forEach((c) => c.classList.toggle('on', c.dataset.dd === k));
    if (k === 'x') $('#v-data').classList.remove('hidden');
    $('#dlab').textContent = d ? `${dateBR(d)} · ${DIAS_FULL[weekday(d)]}` : '';
    drawTimeline();
  };
  $$('#dch .chip', v).forEach((c) => c.addEventListener('click', () => setDay(c.dataset.dd)));
  $('#v-data').addEventListener('change', () => { vagaState.data = $('#v-data').value; drawDay(); });
  $('#v-ini').addEventListener('change', drawTimeline); $('#v-fim').addEventListener('change', drawTimeline);
  $$('#mch .chip', v).forEach((c) => c.addEventListener('click', () => { $$('#mch .chip', v).forEach((x) => x.classList.toggle('on', x === c)); vagaState.margem = +c.dataset.m; drawTimeline(); }));
  $$('[data-vaga]', v).forEach((b) => b.addEventListener('click', () => loadSlot(b.dataset.vaga)));
  $('#fv').addEventListener('submit', async (e) => {
    e.preventDefault(); $('#fv .msg').innerHTML = '';
    try { const r = await api('POST', '/api/pro/vagas', { data: $('#v-data').value, inicio: $('#v-ini').value, fim: $('#v-fim').value, margem: vagaState.margem }); showFits(r, true); }
    catch (err) { showErr($('#fv .msg'), err); }
  });
  drawDay();
  if (q.get('vaga')) loadSlot(q.get('vaga'));
}
async function loadSlot(id) {
  try {
    const r = await api('GET', '/api/pro/vagas/' + encodeURIComponent(id));
    $('#v-data').value = r.vaga.data; $('#v-ini').value = r.vaga.inicio; $('#v-fim').value = r.vaga.fim;
    vagaState.margem = r.vaga.margem || 0;
    $$('#mch .chip').forEach((x) => x.classList.toggle('on', +x.dataset.m === vagaState.margem));
    $('#v-data').dispatchEvent(new Event('change'));
    showFits(r, true);
  } catch (e) { toast(e.message); }
}
function drawTimeline(fill) {
  const tl = $('#tl'); if (!tl) return;
  const s = toMin($('#v-ini').value), e = toMin($('#v-fim').value), len = e - s, d = $('#v-data').value;
  let bar = '<div class="tl-free">Escolha um intervalo válido</div>';
  if (len > 0) {
    if (fill) {
      const off = (fill.start - s) / len * 100, pct = Math.min(100 - off, fill.dur / len * 100), mp = Math.min(100 - off - pct, vagaState.margem / len * 100);
      bar = `<div class="tl-fill" style="left:calc(${off}% + 4px);width:calc(${pct}% - 8px)">${esc(fill.name)} · ${fmtHora(fill.start)}–${fmtHora(fill.start + fill.dur)}</div>${mp > 0 ? `<div class="tl-margin" style="left:${off + pct}%;width:${mp}%"></div>` : ''}`;
    } else bar = `<div class="tl-free">${durTxt(len)} livres</div>`;
  }
  tl.innerHTML = `<div class="tl-top"><span>${fmtHora(s)}</span><span>${d ? `${dateBR(d)} · ${DIAS_FULL[weekday(d)]}` : ''}</span><span>${fmtHora(e)}</span></div><div class="tl-bar">${bar}</div>`;
}
function fitCard(f, i) {
  const p = f.pedido;
  return `<div class="match fit ${vagaState.sel === p.id ? 'sel' : ''}" data-id="${p.id}" style="animation-delay:${i * 90}ms" role="button" tabindex="0">
    <div class="av">${initial(p.cliente.nome)}</div><div class="m-main"><b>${esc(p.cliente.nome)}</b>${f.convidada_nesta_vaga ? '<span class="st convidada" style="margin-left:6px">convidada</span>' : ''}
    <div class="meta">${esc(p.servico)} · ${durTxt(p.duracao)} · ${esc(p.disponibilidade_texto)}</div>
    <span class="tag ok">✓ Cabe: ${fmtHora(f.sugestao)}–${fmtHora(f.fim)}</span></div><div class="go">›</div></div>`;
}
function noFitCard(n, i) {
  const p = n.pedido;
  return `<div class="match nofit" style="animation-delay:${i * 90}ms"><div class="av">${initial(p.cliente.nome)}</div><div class="m-main"><b>${esc(p.cliente.nome)}</b>
    <div class="meta">${esc(p.servico)} · ${durTxt(p.duracao)} · ${esc(p.disponibilidade_texto)}</div><span class="tag no">✕ ${esc(n.motivo)}</span></div></div>`;
}
function showFits(r, scroll) {
  const res = $('#res'), vaga = r.vaga;
  vagaState.res = r;
  R.set('/app/painel/vaga?vaga=' + vaga.id, true);
  if (vaga.status !== 'aberta') {
    res.innerHTML = `<div class="card"><h2>Vaga ${vaga.status === 'preenchida' ? 'preenchida ✓' : 'cancelada'}</h2>${r.confirmado ? `<p class="sub">${esc(r.confirmado.cliente.nome)} · ${dateBR(r.confirmado.data)} às ${fmtHora(r.confirmado.inicio)} · ${esc(r.confirmado.servico)}</p>` : ''}<button class="btn block mt" id="nova" type="button">Nova vaga</button></div>`;
    $('#nova').addEventListener('click', () => nav('/app/painel/vaga')); return;
  }
  const fits = r.compativeis, no = r.nao_cabem || [];
  if (vagaState.sel && !fits.find((f) => f.pedido.id === vagaState.sel)) vagaState.sel = null;
  res.innerHTML = `<div class="res-head"><h3>${fits.length ? (fits.length === 1 ? '1 cliente cabe nessa vaga' : fits.length + ' clientes cabem nessa vaga') : 'Ninguém da fila cabe'}</h3><span>${fmtHora(vaga.inicio)}–${fmtHora(vaga.fim)}</span></div>
    ${!fits.length && !no.length ? '<div class="empty"><span class="big">💅</span>Sua fila está vazia. Compartilhe o link do estúdio para as clientes pedirem encaixe.</div>' : ''}
    ${!fits.length && no.length ? '<div class="empty"><span class="big">🗓️</span>Nenhuma cliente da fila encaixa nesse intervalo. Veja os motivos abaixo.</div>' : ''}
    ${fits.map(fitCard).join('')}
    ${no.length ? `<details class="others" ${fits.length ? '' : 'open'}><summary>${no.length} não ${no.length > 1 ? 'cabem' : 'cabe'} nessa vaga</summary>${no.map(noFitCard).join('')}</details>` : ''}
    <div id="composer"></div>
    <p class="center"><button class="link-btn" id="cancv" type="button">Cancelar esta vaga</button></p>`;
  $('#cancv').addEventListener('click', async () => { if (!(await ask('Cancelar esta vaga?'))) return; try { await api('POST', `/api/pro/vagas/${vaga.id}/cancelar`, {}); toast('Vaga cancelada'); nav('/app/painel/vaga'); } catch (e) { toast(e.message); } });
  $$('#res .match.fit').forEach((el) => el.addEventListener('click', () => pick(+el.dataset.id, true)));
  const f = vagaState.sel && fits.find((x) => x.pedido.id === vagaState.sel);
  drawTimeline(f ? { name: first(f.pedido.cliente.nome), start: toMin(f.sugestao), dur: f.pedido.duracao } : null);
  if (f) composer(f, vaga, false);
  if (scroll) res.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function pick(id, scroll) {
  vagaState.sel = id;
  const f = vagaState.res.compativeis.find((x) => x.pedido.id === id);
  $$('#res .match.fit').forEach((el) => el.classList.toggle('sel', +el.dataset.id === id));
  drawTimeline({ name: first(f.pedido.cliente.nome), start: toMin(f.sugestao), dur: f.pedido.duracao });
  composer(f, vagaState.res.vaga, scroll);
}
const hhmmNow = () => new Date().toTimeString().slice(0, 5);
function composer(f, vaga, scroll) {
  const box = $('#composer'), p = f.pedido;
  const hoje = vaga.data === todayISO();
  const msg = fillMsg(tplText(hoje ? 'hoje' : 'outro'), p, vaga, f.sugestao);
  box.innerHTML = `<div class="composer"><div class="who"><div class="av">${initial(p.cliente.nome)}</div><div><b>Convite para ${esc(first(p.cliente.nome))}</b>
      <span>${hoje ? 'Vaga de hoje' : 'Vaga de ' + dateBR(vaga.data)} · ${fmtHora(f.sugestao)} · ${esc(p.servico)}</span></div></div>
    <label class="f" for="cmsg">Mensagem editável</label><textarea class="in" id="cmsg">${esc(msg)}</textarea>
    <div class="bubble" id="prev">${esc(msg)}<small>prévia · ${hhmmNow()} ✓✓</small></div>
    <div class="actions">
      <button class="btn copy full" id="bcp" type="button">📋 Copiar convite</button>
      <a class="btn wa2" id="bwa" href="${esc(waLink(p.cliente.whatsapp, msg))}" target="_blank" rel="noopener">Abrir no WhatsApp</a>
      <button class="btn" id="bprazo" type="button">+ Prazo de resposta</button>
      <button class="btn" id="bconf" type="button">✓ Ela confirmou</button>
      <button class="btn" id="bnext" type="button">Chamar a próxima</button>
    </div>
    <p class="center"><button class="link-btn" id="benc" type="button" style="font-size:12.5px">Encerrar o pedido de ${esc(first(p.cliente.nome))}</button></p>
    <div class="msg"></div></div>`;
  const ta = $('#cmsg'), prev = $('#prev'), bwa = $('#bwa');
  const sync = () => { prev.innerHTML = `${esc(ta.value)}<small>prévia · ${hhmmNow()} ✓✓</small>`; bwa.href = waLink(p.cliente.whatsapp, ta.value); };
  ta.addEventListener('input', sync);
  const registra = (canal) => fetch(`/api/pro/pedidos/${p.id}/convite`, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'x-ee': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ vaga_id: vaga.id, canal }) }).catch(() => {});
  bwa.addEventListener('click', () => { registra('whatsapp'); toast('Convite registrado'); });
  $('#bcp').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    await copy(ta.value); registra('copia');
    b.classList.add('done'); b.textContent = '✓ Convite copiado';
    toast(`Copiado! Cole na conversa com ${first(p.cliente.nome)} no WhatsApp`);
    setTimeout(() => { b.classList.remove('done'); b.textContent = '📋 Copiar convite'; }, 2600);
  });
  $('#bprazo').addEventListener('click', () => { ta.value = ta.value.trim() + '\n\n' + fillMsg(tplText('prazo'), p, vaga, f.sugestao); sync(); });
  $('#bnext').addEventListener('click', async () => {
    try {
      await api('POST', `/api/pro/pedidos/${p.id}/nao-pode`, { vaga_id: vaga.id });
      const r = await api('GET', '/api/pro/vagas/' + vaga.id);
      const nx = r.compativeis[0];
      vagaState.sel = nx ? nx.pedido.id : null;
      showFits(r, false);
      toast(nx ? `${first(p.cliente.nome)} continua na fila. Agora: ${first(nx.pedido.cliente.nome)}` : `${first(p.cliente.nome)} continua na fila. Não há outra cliente para essa vaga.`);
    } catch (e) { showErr($('.msg', box), e); }
  });
  $('#benc').addEventListener('click', async () => { if (!(await ask('Encerrar o pedido de ' + p.cliente.nome + '?'))) return; try { await api('POST', `/api/pro/pedidos/${p.id}/encerrar`, {}); toast('Pedido encerrado'); vagaState.sel = null; showFits(await api('GET', '/api/pro/vagas/' + vaga.id)); } catch (e) { showErr($('.msg', box), e); } });
  $('#bconf').addEventListener('click', async (e) => {
    const bc = e.currentTarget;
    busy(bc, true, 'Confirmando…');
    try {
      const r = await api('POST', `/api/pro/pedidos/${p.id}/confirmar`, { vaga_id: vaga.id });
      const conf = fillMsg(tplText('conf'), p, vaga, f.sugestao);
      const auto = r.whatsapp_automatico && r.whatsapp_automatico.enviado;
      confetti();
      $('#res').innerHTML = `<div class="card center celebrate"><div class="party">🎉</div><h2>Vaga confirmada!</h2>
        <p class="sub">${esc(p.cliente.nome)} · ${dateBR(r.data)} às ${fmtHora(r.horario)} · ${esc(p.servico)}</p>
        ${auto ? '<div class="info">Confirmação enviada automaticamente pelo seu WhatsApp comercial.</div>' : `<div class="bubble" style="text-align:left">${esc(conf)}<small>prévia · ${hhmmNow()} ✓✓</small></div>
        <div class="actions"><button class="btn copy" id="cc" type="button">📋 Copiar confirmação</button><a class="btn wa2" href="${esc(waLink(p.cliente.whatsapp, conf))}" target="_blank" rel="noopener">Abrir no WhatsApp</a></div>`}
        <p class="muted mt">A cliente já vê o encaixe confirmado na área dela.</p>
        <button class="btn block mt" id="nova" type="button">Nova vaga</button></div>`;
      $('#nova').addEventListener('click', () => nav('/app/painel/vaga'));
      const cc = $('#cc'); if (cc) cc.addEventListener('click', async () => { await copy(conf); cc.classList.add('done'); cc.textContent = '✓ Copiado'; });
      drawTimeline({ name: first(p.cliente.nome), start: toMin(r.horario), dur: p.duracao });
    } catch (err) {
      busy(bc, false); showErr($('.msg', box), err);
      if (err.data && err.data.preenchida) setTimeout(async () => { try { showFits(await api('GET', '/api/pro/vagas/' + vaga.id)); } catch (_) { /* */ } }, 1200);
    }
  });
  if (scroll) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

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
function reqItem(p, i) {
  return `<div class="q-item" style="animation-delay:${i * 40}ms"><div class="av">${initial(p.cliente.nome)}</div><div class="m-main">
    <b>${esc(p.cliente.nome)}</b><span class="st ${esc(p.status)}">${esc(STATUS[p.status])}</span>
    <div class="meta">${esc(p.servico)} · ${durTxt(p.duracao)}${p.status === 'confirmado' && p.data ? ` · ${dateBR(p.data)} às ${fmtHora(p.inicio)}` : ''}</div>
    ${p.motivo && p.status !== 'confirmado' ? `<div class="meta">${esc(p.motivo)}</div>` : ''}
    <div class="meta"><a href="${esc(waLink(p.cliente.whatsapp, ''))}" target="_blank" rel="noopener">${esc(p.cliente.whatsapp_fmt)}</a></div></div></div>`;
}
async function tabHistorico(v) {
  const { pedidos } = await api('GET', '/api/pro/historico');
  let filtro = 'todos';
  const draw = () => {
    const list = pedidos.filter((p) => filtro === 'todos' || p.status === filtro);
    $('#hl', v).innerHTML = list.length ? list.map((p, i) => reqItem(p, i)).join('') : '<div class="empty">Nada por aqui ainda.</div>';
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
        $('#ver', s).addEventListener('click', () => { close(); nav(`/app/painel/vaga?data=${r.vaga.data}&inicio=${r.vaga.inicio}&fim=${r.vaga.fim}`); });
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

// ---------- Conta ----------
async function tabConta(v) {
  const nomes = { base: 'Painel, link, lista, busca de encaixe e mensagens', agenda: 'Agenda Completa', whatsapp: 'WhatsApp Automático' };
  const nova = new URLSearchParams(R.search()).get('nova_senha');
  v.innerHTML = `<div class="card glass ${nova ? 'highlight' : ''}" id="csen"><h2>${nova ? '🔑 Crie a sua nova senha' : '🔑 Senha'}</h2>
      <p class="sub">${nova ? 'Você entrou pelo link do e-mail. Escolha uma senha nova para os próximos acessos.' : 'Você entra com o WhatsApp ' + esc(P.profissional.whatsapp_fmt) + ' e a sua senha.'}</p>
      <form id="fs" class="grid" novalidate>${pwField('n-pw', 'Nova senha', 'new-password', 'Pelo menos 6 caracteres.')}<button class="btn ${nova ? 'main' : ''} block" type="submit">Salvar nova senha</button><div class="msg"></div></form></div>
    <div class="card"><h2>${esc(P.profissional.nome)}</h2><p class="sub">${esc(P.profissional.whatsapp_fmt)}</p>
    <form id="fc" class="grid"><div><label class="f">Nome do estúdio</label><input class="in" id="c-e" value="${esc(P.estudio.nome)}"></div>
    <p class="muted">O link continua o mesmo: ${esc(P.estudio.link)}</p><button class="btn block" type="submit">Salvar nome</button></form></div>
    <div class="card"><h2>Recursos liberados</h2>${P.recursos.map((r) => `<div class="row" style="padding:6px 0">✓ ${esc(nomes[r] || r)}</div>`).join('')}
      <h3 class="mt">Compras</h3>${P.compras.map((c) => `<div class="appt"><div class="main"><b>${esc(c.pacote)}</b><div class="meta">${new Date(c.data).toLocaleDateString('pt-BR')} · ${esc(c.status)}</div></div></div>`).join('')}</div>
    <a class="btn wa block" href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">Suporte no WhatsApp</a>
    <button class="btn block mt" id="sair">Sair</button>`;
  bindFields(v);
  if (nova) $('#n-pw').focus();
  $('#fs', v).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/conta/senha', { senha: $('#n-pw').value }); toast('Senha nova salva ✓'); R.set('/app/painel/conta', true); viewPainel('conta'); }
    catch (err) { showErr($('#fs .msg'), err); shake($('#csen')); }
  });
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
// PAINEL DO DONO (/admin)
// =====================================================================
const brl = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
const dtBR = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const ST_COMPRA = { aprovada: ['ok', 'aprovada'], pendente: ['warn', 'pendente'], reembolsada: ['no', 'reembolsada'], chargeback: ['no', 'chargeback'], recusada: ['no', 'recusada'], oferta_desconhecida: ['warn', 'oferta desconhecida'] };
function linkSheet(titulo, texto, link, phone) {
  modal(`<h3>${esc(titulo)}</h3><p class="sub">${esc(texto)}</p><pre class="box">${esc(link)}</pre>
    <button class="btn main block mt" id="cl">📋 Copiar link</button>
    ${phone !== undefined ? `<a class="btn wa block mt" href="${esc(waLink(phone, 'Oi! Aqui está o seu link do Encaixe Express: ' + link))}" target="_blank" rel="noopener">Mandar no WhatsApp</a>` : ''}
    <button class="btn block mt" data-close>Fechar</button>`, (s) => {
    $('#cl', s).addEventListener('click', async (e) => { await copy(link); e.currentTarget.textContent = '✓ Link copiado'; });
  });
}
async function viewAdmin(tab = 'compras') {
  clearInterval(pollTimer);
  document.title = 'Painel do dono · Encaixe Express';
  app.classList.add('wide');
  let resumo;
  try { resumo = await api('GET', '/api/admin/resumo'); }
  catch (e) {
    if (e.status !== 401) { app.innerHTML = `${topbar()}<div class="card"><h2>Painel do dono</h2><p class="sub">${esc(e.message)}</p></div>`; return; }
    app.innerHTML = `${topbar()}<div class="auth-head"><div class="auth-ic">🛡️</div><h1 class="serif">Painel do dono</h1><p>Compras, estúdios e suporte.</p></div>
      <div class="card glass" id="box"><form id="fa" class="grid" novalidate>${pwField('ad-pw', 'Senha do painel')}<button class="btn main block" type="submit">Entrar</button><div class="msg"></div></form></div>`;
    bindFields(); $('#ad-pw').focus();
    $('#fa').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try { await api('POST', '/api/admin/entrar', { senha: $('#ad-pw').value }); viewAdmin(); }
      catch (err) { showErr($('#fa .msg'), err); shake($('#box')); }
    });
    return;
  }
  const c = resumo.compras;
  const TABS = [['compras', 'Compras'], ['profissionais', 'Estúdios'], ['cortesia', 'Cortesia'], ['webhooks', 'Kiwify']];
  const idx = Math.max(0, TABS.findIndex(([k]) => k === tab));
  app.innerHTML = `<div class="topbar"><a href="/app" data-nav="/app">${LOGO}</a><div class="sp"></div><span class="badge-adm">Painel do dono</span><button class="link-btn" id="asair">Sair</button></div>
    ${c.oferta_desconhecida ? `<div class="err" style="margin:0 0 12px">⚠️ ${c.oferta_desconhecida} compra(s) com oferta desconhecida: a Kiwify mandou um identificador que o sistema não reconhece. Veja a aba Kiwify e fale com o suporte técnico.</div>` : ''}
    ${c.sem_ativar ? `<div class="info" style="margin:0 0 12px">${c.sem_ativar} compra(s) aprovada(s) ainda sem estúdio criado. Na aba Compras você pode reenviar o e-mail ou mandar o link pelo WhatsApp.</div>` : ''}
    <div class="kpis">
      <div class="kpi big"><span>Faturamento (aprovadas)</span><b>${brl(resumo.faturamento)}</b><small>${c.aprovadas} compras · ${c.hoje} nas últimas 24 h</small></div>
      <div class="kpi"><span>Estúdios</span><b data-count="${resumo.estudios}">0</b><small>${resumo.estudios_ativos_7d} usaram na semana</small></div>
      <div class="kpi"><span>Clientes</span><b data-count="${resumo.clientes}">0</b><small>${resumo.pedidos_na_fila} na fila agora</small></div>
      <div class="kpi"><span>Encaixes</span><b data-count="${resumo.encaixes_confirmados}">0</b><small>${resumo.encaixes_30d} nos últimos 30 dias</small></div>
      <div class="kpi"><span>Reembolsos</span><b data-count="${c.reembolsadas}">0</b><small>${c.pendentes} pagamentos pendentes</small></div>
    </div>
    ${resumo.vendas.length ? `<div class="card"><h3>Vendas por pacote</h3>${resumo.vendas.map((v) => `<div class="vrow"><span>${esc(v.pacote)}</span><b>${v.qtd} · ${brl(v.total)}</b></div>`).join('')}</div>` : ''}
    <nav class="vtabs t4" id="atabs"><div class="pill" style="transform:translateX(${idx * 100}%)"></div>${TABS.map(([k, l], i) => `<button class="vtab ${i === idx ? 'on' : ''}" data-tab="${k}" type="button">${l}</button>`).join('')}</nav>
    <div id="view"></div>`;
  bindNav(); countUp();
  $('#asair').addEventListener('click', async () => { await api('POST', '/api/admin/sair').catch(() => {}); app.classList.remove('wide'); viewAdmin(); });
  $$('#atabs .vtab').forEach((b, i) => b.addEventListener('click', () => {
    $('#atabs .pill').style.transform = `translateX(${i * 100}%)`;
    $$('#atabs .vtab').forEach((x) => x.classList.toggle('on', x === b));
    adminTab(b.dataset.tab);
  }));
  adminTab(TABS[idx][0]);
}
async function adminTab(k) {
  const v = $('#view');
  if (k === 'compras' || k === 'profissionais') {
    v.innerHTML = `<div class="card"><form id="fq" class="row" novalidate><input class="in" id="q" placeholder="${k === 'compras' ? 'Buscar por e-mail, nome, pedido ou estúdio' : 'Buscar por nome, estúdio ou WhatsApp'}" style="flex:1"><button class="btn main" type="submit">Buscar</button></form></div><div id="lst"><div class="spin"></div></div>`;
    const load = async () => {
      const q = encodeURIComponent($('#q').value.trim());
      const lst = $('#lst');
      if (k === 'compras') {
        const { compras } = await api('GET', '/api/admin/compras?q=' + q);
        lst.innerHTML = compras.length ? compras.map((p, i) => { const st = ST_COMPRA[p.status] || ['', p.status]; return `<div class="q-item" style="animation-delay:${i * 30}ms;align-items:flex-start"><div class="av">${initial(p.customer_name || p.email)}</div>
          <div class="m-main"><b>${esc(p.customer_name || p.email || 'Sem nome')}</b> <span class="pill-st ${st[0]}">${esc(st[1])}</span>
          <div class="meta">${esc(p.email || '')} · ${esc(p.pacote_nome || '—')}</div>
          <div class="meta">Pedido ${esc(p.order_id)} · ${dtBR(p.created_at)}</div>
          <div class="meta">${p.estudio ? `✓ Estúdio <b>${esc(p.estudio)}</b> · ${esc(p.whatsapp_fmt || '')}` : p.status === 'aprovada' ? '⏳ Ainda não criou o estúdio' : ''}</div>
          ${p.status === 'aprovada' && !p.professional_id ? `<div class="acts"><button class="btn sm main" data-lk="${p.id}">Gerar link de ativação</button><button class="btn sm" data-re="${p.id}">Reenviar e-mail</button></div>` : ''}</div></div>`; }).join('') : '<div class="empty">Nenhuma compra encontrada.</div>';
        $$('[data-lk]', lst).forEach((b) => b.addEventListener('click', async () => {
          if (!(await ask('Gerar um link novo? O link enviado antes deixa de valer.'))) return;
          try { const r = await api('POST', `/api/admin/compras/${b.dataset.lk}/link`); linkSheet('Link de ativação', 'Mande para a compradora. Ela cria o estúdio com nome, WhatsApp e senha. Vale por 30 dias.', r.link, ''); } catch (e) { toast(e.message); }
        }));
        $$('[data-re]', lst).forEach((b) => b.addEventListener('click', async () => { try { const r = await api('POST', `/api/admin/compras/${b.dataset.re}/reenviar`); toast(r.mensagem); } catch (e) { toast(e.message); } }));
      } else {
        const { profissionais } = await api('GET', '/api/admin/profissionais?q=' + q);
        const lock = { base: 'Básico', agenda: 'Agenda', whatsapp: 'WhatsApp' };
        lst.innerHTML = profissionais.length ? profissionais.map((p, i) => `<div class="q-item" style="animation-delay:${i * 30}ms;align-items:flex-start"><div class="av">${initial(p.estudio || p.name)}</div>
          <div class="m-main"><b>${esc(p.estudio || '—')}</b> ${p.recursos.length ? p.recursos.map((r) => `<span class="pill-st ok">${lock[r] || r}</span>`).join(' ') : '<span class="pill-st no">sem acesso</span>'}
          <div class="meta">${esc(p.name)} · <a href="${esc(waLink(p.phone, ''))}" target="_blank" rel="noopener">${esc(p.whatsapp_fmt)}</a></div>
          <div class="meta">${p.servicos} serviços · ${p.clientes} clientes · ${p.encaixes} encaixes · último uso ${dtBR(p.ultimo_uso)}</div>
          ${p.link ? `<div class="meta"><a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(p.link.replace(/^https?:\/\//, ''))}</a></div>` : ''}
          <div class="acts"><button class="btn sm" data-ls="${p.id}" data-ph="${esc(p.phone)}">🔑 Link para nova senha</button></div></div></div>`).join('') : '<div class="empty">Nenhum estúdio encontrado.</div>';
        $$('[data-ls]', lst).forEach((b) => b.addEventListener('click', async () => {
          try { const r = await api('POST', `/api/admin/profissionais/${b.dataset.ls}/link-senha`); linkSheet('Link para nova senha', 'Ela toca no link, entra no painel e cria uma senha nova. Vale por 30 minutos e funciona uma vez.', r.link, b.dataset.ph); } catch (e) { toast(e.message); }
        }));
      }
    };
    $('#fq').addEventListener('submit', (e) => { e.preventDefault(); load(); });
    return load();
  }
  if (k === 'cortesia') {
    v.innerHTML = `<div class="card glass"><h2>Liberar acesso sem a Kiwify</h2><p class="sub">Para parceiras, sorteios ou vendas fora da Kiwify. Não entra no faturamento. A pessoa recebe o e-mail de ativação e você também pode mandar o link pelo WhatsApp.</p>
      <form id="fc" class="grid" novalidate>${txtField('co-nome', 'Nome', 'Ex.: Ana Souza', '', 'off', '🙂')}${txtField('co-em', 'E-mail', 'nome@email.com', '', 'off', '✉️')}
      <div><label class="f" for="co-p">Pacote</label><select class="in" id="co-p"><option value="base">Encaixe Express</option><option value="agenda">+ Agenda Completa</option><option value="whatsapp">+ WhatsApp Automático</option><option value="completo">Completo</option></select></div>
      <button class="btn main block" type="submit">Liberar acesso</button><div class="msg"></div></form></div>`;
    $('#fc').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const r = await api('POST', '/api/admin/cortesia', { nome: $('#co-nome').value, email: $('#co-em').value, pacote: $('#co-p').value });
        if (r.link) linkSheet('Acesso liberado ✓', 'Também enviamos o link por e-mail.', r.link, ''); else toast('Liberado: ' + r.acao);
        $('#fc').reset();
      } catch (err) { showErr($('#fc .msg'), err); }
    });
    return;
  }
  const { eventos } = await api('GET', '/api/admin/webhooks');
  v.innerHTML = `<div class="card"><h2>Eventos recebidos da Kiwify</h2><p class="sub">Cada compra, Pix, reembolso etc. que a Kiwify mandou. Se aparecer “oferta desconhecida”, o produto ou a oferta não está mapeado.</p>
    ${eventos.length ? eventos.map((e) => `<div class="vrow"><span><b>${esc(e.order_id)}</b><br><small class="muted">${dtBR(e.received_at)} · ${esc(e.status)}</small></span><span class="pill-st ${/desconhecida|ignorado/.test(e.result || '') ? 'warn' : 'ok'}">${esc(e.result || '—')}</span></div>`).join('') : '<div class="empty">Nenhum evento ainda. Use “Testar webhook” na Kiwify.</div>'}</div>`;
}

// =====================================================================
// PRIVACIDADE
// =====================================================================
function viewPrivacidade() {
  document.title = 'Privacidade · Encaixe Express';
  app.innerHTML = `${topbar({ back: '/app' })}<div class="card legal"><h1 class="serif">Privacidade e dados</h1>
    <p class="muted">Como o Encaixe Express trata os dados pessoais, de acordo com a LGPD (Lei 13.709/2018).</p>
    <h3>Quais dados guardamos</h3>
    <p><b>Profissional:</b> nome, WhatsApp, nome do estúdio, e-mail da compra, serviços e encaixes. <b>Cliente:</b> nome, WhatsApp, os pedidos de encaixe e os dias e horários em que pode ir. As senhas ficam guardadas de forma cifrada: ninguém consegue lê-las.</p>
    <h3>Para que usamos</h3>
    <p>Só para o funcionamento do sistema: mostrar a fila de espera ao estúdio, encontrar quem cabe numa vaga, permitir que o estúdio chame a cliente pelo WhatsApp e confirmar o encaixe. Não vendemos nem compartilhamos dados com terceiros para propaganda.</p>
    <h3>Quem vê</h3>
    <p>Cada estúdio vê só as próprias clientes e pedidos. A cliente vê só os próprios pedidos. Pagamentos são processados pela Kiwify e os e-mails saem pelo Resend; se o estúdio contratar o WhatsApp Automático, as mensagens saem pela conta comercial dele na Meta.</p>
    <h3>Por quanto tempo</h3>
    <p>Enquanto a conta existir. A cliente pode excluir a conta a qualquer momento em “Meus estúdios → Excluir minha conta”: o nome e o WhatsApp são apagados e os pedidos abertos são encerrados. A profissional pode pedir a exclusão pelo suporte.</p>
    <h3>Seus direitos</h3>
    <p>Você pode pedir acesso, correção ou exclusão dos seus dados pelo WhatsApp do suporte: <a href="https://wa.me/${esc(CFG.suporte)}" target="_blank" rel="noopener">falar com o suporte</a>.</p>
    <p class="muted mt">Cookies: usamos apenas o cookie que mantém você conectada. Não há cookies de propaganda.</p></div>`;
  bindNav();
}

// =====================================================================
// ROTEADOR
// =====================================================================
function nav(path, replace) {
  R.set(path, replace);
  window.scrollTo(0, 0);
  render();
}
// Animação de entrada de cada tela
new MutationObserver((list) => {
  if (!list.some((m) => m.target === app)) return;
  app.classList.remove('enter'); void app.offsetWidth; app.classList.add('enter');
}).observe(app, { childList: true });
window.addEventListener('popstate', render);
$('#modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#modal').classList.remove('on'); });

async function render() {
  $('#modal').classList.remove('on');
  app.classList.remove('wide');
  const p = R.path().replace(/\/+$/, '') || '/app';
  let m;
  if (p === '/app') return viewEntrada();
  if (p === '/app/entrar') return viewEntrar();
  if (p === '/app/profissional') return viewProGate();
  if (p === '/app/cliente') return viewClienteGate();
  if (p === '/app/meus-estudios') return viewMeusEstudios();
  if ((m = p.match(/^\/app\/painel(?:\/([a-z]+))?$/))) return viewPainel(m[1] || 'vaga');
  if ((m = p.match(/^\/ativar\/([^/]+)$/))) return viewAtivar(m[1]);
  if ((m = p.match(/^\/studio\/([a-z0-9-]+)/i))) return viewStudio(m[1].toLowerCase());
  if (p === '/dev') return viewDev();
  if (p === '/admin') return viewAdmin();
  if (p === '/privacidade') return viewPrivacidade();
  return viewEntrada();
}

(async () => {
  try { CFG = await api('GET', '/api/config'); await loadMe(); } catch (_) { /* segue com padrão */ }
  if (localStorage.getItem('ee-avisos') === '1' && ME.profissional) startNotifLoop();
  render();
})();
})();
