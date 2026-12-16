'use strict';
// Service worker do Encaixe Express: deixa o app abrir rápido e mostra a última versão salva quando a internet cai.
// Sempre tenta a rede primeiro, então nenhuma atualização fica presa no cache. Nunca guarda respostas da API.
const CACHE = 'encaixe-v2';
const CORE = ['/app', '/ui/app.css', '/ui/app.js', '/ui/logo.svg', '/ui/simbolo.svg', '/ui/icon-192.png', '/ui/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/entrar/')) return;
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && (url.pathname.startsWith('/ui/') || req.mode === 'navigate')) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? '/app' : req, copy));
    }
    return res;
  }).catch(() => caches.match(req.mode === 'navigate' ? '/app' : req).then((r) => r || caches.match('/app'))));
});
