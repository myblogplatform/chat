import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { createPair, getPair, answerPair, deletePair, findRoulette, PAIR_TTL } from './shared/pairing.js';

/** Dev-only stand-in for the Cloudflare Pages Functions (in-memory store). */
function pairingDev() {
  const mem = new Map();
  const store = {
    get: async (k) => {
      const e = mem.get(k);
      if (!e || e.exp < Date.now()) { mem.delete(k); return null; }
      return e.v;
    },
    put: async (k, v, ttl = PAIR_TTL) => { mem.set(k, { v, exp: Date.now() + ttl * 1000 }); },
    delete: async (k) => { mem.delete(k); },
    list: async (prefix) => [...mem.entries()].filter(([k, e]) => k.startsWith(prefix) && e.exp >= Date.now()).map(([k]) => k)
  };
  const readBody = (req) =>
    new Promise((res) => {
      let s = '';
      req.on('data', (c) => { s += c; if (s.length > 64 * 1024) req.destroy(); });
      req.on('end', () => { try { res(JSON.parse(s)); } catch { res(null); } });
    });
  return {
    name: 'pairing-dev',
    configureServer: mount,
    configurePreviewServer: mount
  };
  function mount(server) {
      server.middlewares.use('/api/pair', async (req, res) => {
        const code = (req.url || '/').split('?')[0].replace(/^\/+/, '');
        const ip = req.socket.remoteAddress || 'dev';
        let r;
        if (req.method === 'POST' && code === 'roulette') r = await findRoulette(store, await readBody(req), ip);
        else if (req.method === 'POST' && !code) r = await createPair(store, await readBody(req), ip);
        else if (req.method === 'GET' && code) r = await getPair(store, code, ip);
        else if (req.method === 'POST' && code) r = await answerPair(store, code, await readBody(req), ip);
        else if (req.method === 'DELETE' && code) r = await deletePair(store, code);
        else r = new Response('{}', { status: 405 });
        res.statusCode = r.status;
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'no-store');
        res.end(await r.text());
      });
  }
}

/** Apply the same security headers as Cloudflare Pages (public/_headers) to `vite preview`, so they can be tested locally. */
function pagesHeaders() {
  const out = {};
  let on = false;
  const text = readFileSync(new URL('./public/_headers', import.meta.url), 'utf8');
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (!raw.startsWith(' ')) { on = raw.trim() === '/*'; continue; }
    if (on) { const i = raw.indexOf(':'); out[raw.slice(0, i).trim()] = raw.slice(i + 1).trim(); }
  }
  return out;
}

export default defineConfig({
  base: './',
  plugins: [pairingDev()],
  build: { target: 'es2022', outDir: 'dist', sourcemap: false },
  server: { port: 5173 },
  preview: { headers: pagesHeaders() }
});
