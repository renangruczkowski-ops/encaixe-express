'use strict';
// Liga o sistema a ambientes "sem servidor" (Netlify Functions): converte Request/Response da web
// para o formato que o roteador do sistema já usa (req/res do Node).
const { Readable, Writable } = require('node:stream');

async function handleWebRequest(app, request, ip = '') {
  const url = new URL(request.url);
  const body = ['GET', 'HEAD'].includes(request.method) ? Buffer.alloc(0) : Buffer.from(await request.arrayBuffer());
  const req = Readable.from(body.length ? [body] : []);
  req.method = request.method;
  req.url = url.pathname + url.search;
  req.headers = Object.fromEntries([...request.headers].map(([k, v]) => [k.toLowerCase(), v]));
  req.socket = { remoteAddress: ip };
  req.destroy = () => {};

  return new Promise((resolve) => {
    const chunks = [];
    let status = 200; let headers = {};
    const res = new Writable({
      write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); },
      final(cb) {
        const h = new Headers();
        for (const [k, v] of Object.entries(headers)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) v.forEach((x) => h.append(k, String(x))); else h.set(k, String(v));
        }
        const buf = Buffer.concat(chunks);
        resolve(new Response([204, 304].includes(status) || request.method === 'HEAD' ? null : buf, { status, headers: h }));
        cb();
      },
    });
    res.writeHead = (s, hd = {}) => { status = s; headers = { ...headers, ...hd }; return res; };
    res.setHeader = (k, v) => { headers[k] = v; };
    res.getHeader = (k) => headers[k];
    const origEnd = res.end.bind(res);
    res.end = (data, ...rest) => { if (data !== undefined && data !== null && typeof data !== 'function') res.write(data); return origEnd(...rest.filter((x) => typeof x === 'function')); };
    Promise.resolve(app.handle(req, res)).catch((e) => {
      console.error(e);
      resolve(new Response(JSON.stringify({ erro: 'Erro interno. Tente de novo.' }), { status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8' } }));
    });
  });
}

module.exports = { handleWebRequest };
