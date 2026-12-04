// Short pairing codes: two devices find each other with an 8-character code.
// The same logic runs in Cloudflare Pages Functions (KV) and in the Vite dev server (memory).

export const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols, no I / O / 0 / 1
export const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
export const PAIR_TTL = 180; // seconds
const MAX_BODY = 16 * 1024;
const MAX_SDP = 12 * 1024;
const MAX_MISSES = 12; // wrong guesses per minute for one address
const MAX_CREATES = 10; // new codes per minute for one address
const MAX_FINDS = 20; // roulette searches per minute for one address
const GENDERS = ['male', 'female'];
const WANTS = ['any', ...GENDERS];

export function newCode() {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const code = [...bytes].map((b) => ALPHABET[b % 32]).join('');
    if (/[A-Z]/.test(code) && /[2-9]/.test(code)) return code; // always letters AND digits
  }
}

export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });

/** A connection description must look exactly like one and nothing else. */
function validSdp(text, type) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_BODY) return false;
  try {
    const o = JSON.parse(text);
    return o && o.type === type && typeof o.sdp === 'string' && o.sdp.startsWith('v=0') && o.sdp.length <= MAX_SDP;
  } catch {
    return false;
  }
}

/** Requests must come from our own pages, never from another website. */
export function crossSite(request) {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return true;
  const origin = request.headers.get('origin');
  if (origin) {
    try { return new URL(origin).host !== new URL(request.url).host; } catch { return true; }
  }
  return false;
}

export const forbidden = () => json({ error: 'forbidden' }, 403);

async function count(store, key) {
  return Number((await store.get(key)) || 0);
}
async function bump(store, key, ip) {
  if (ip) await store.put(`${key}:${ip}`, String(1 + (await count(store, `${key}:${ip}`))), 60);
}
const tooMany = async (store, key, max, ip) => !!ip && (await count(store, `${key}:${ip}`)) >= max;

/** Who a roulette seeker may be matched with: { gender, want, adult }. Nothing else about them is stored. */
function validSeeker(s) {
  return !!s && typeof s === 'object' && GENDERS.includes(s.gender) && WANTS.includes(s.want) && typeof s.adult === 'boolean';
}

// waiting people are kept as keys: rq:<their gender>:<who they want>:<a|m>:<code>   (a = adult, m = under 18)
const queueKey = (s, code) => `rq:${s.gender}:${s.want}:${s.adult ? 'a' : 'm'}:${code}`;

export async function createPair(store, body, ip) {
  if (await tooMany(store, 'rc', MAX_CREATES, ip)) return json({ error: 'slow_down' }, 429);
  if (!validSdp(body?.offer, 'offer')) return json({ error: 'bad_request' }, 400);
  if (body.roulette !== undefined && !validSeeker(body.roulette)) return json({ error: 'bad_request' }, 400);
  await bump(store, 'rc', ip);
  for (let i = 0; i < 6; i++) {
    const code = newCode();
    if (await store.get(code)) continue;
    await store.put(code, JSON.stringify({ offer: body.offer }), PAIR_TTL);
    if (body.roulette) await store.put(queueKey(body.roulette, code), '1', PAIR_TTL);
    return json({ code, ttl: PAIR_TTL });
  }
  return json({ error: 'busy' }, 503);
}

/**
 * Roulette: hand out the code of someone who is waiting and fits both sides' wishes.
 * Under-18s and adults are never matched with each other.
 */
export async function findRoulette(store, body, ip) {
  if (await tooMany(store, 'rf', MAX_FINDS, ip)) return json({ error: 'slow_down' }, 429);
  if (!validSeeker(body)) return json({ error: 'bad_request' }, 400);
  await bump(store, 'rf', ip);
  const hostGenders = body.want === 'any' ? GENDERS : [body.want];
  const group = body.adult ? 'a' : 'm';
  const found = [];
  for (const g of hostGenders) {
    for (const key of await store.list(`rq:${g}:`)) {
      const [, , want, grp, code] = key.split(':');
      if (grp !== group || (want !== 'any' && want !== body.gender) || !CODE_RE.test(code)) continue;
      if (code !== body.skip) found.push({ key, code });
    }
  }
  for (let i = found.length - 1; i > 0; i--) { // random pick, not always the oldest
    const j = Math.floor(Math.random() * (i + 1));
    [found[i], found[j]] = [found[j], found[i]];
  }
  for (const { key, code } of found) {
    const raw = await store.get(code);
    await store.delete(key); // taken off the waiting list either way
    if (raw && !JSON.parse(raw).answer) return json({ code });
  }
  return json({ none: true });
}

export async function getPair(store, code, ip) {
  if (await tooMany(store, 'rm', MAX_MISSES, ip)) return json({ error: 'slow_down' }, 429);
  if (!CODE_RE.test(code)) { await bump(store, 'rm', ip); return json({ error: 'bad_code' }, 400); }
  const raw = await store.get(code);
  if (!raw) { await bump(store, 'rm', ip); return json({ error: 'not_found' }, 404); }
  return json(JSON.parse(raw));
}

export async function answerPair(store, code, body, ip) {
  if (await tooMany(store, 'rm', MAX_MISSES, ip)) return json({ error: 'slow_down' }, 429);
  if (!CODE_RE.test(code) || !validSdp(body?.answer, 'answer')) { await bump(store, 'rm', ip); return json({ error: 'bad_request' }, 400); }
  const raw = await store.get(code);
  if (!raw) { await bump(store, 'rm', ip); return json({ error: 'not_found' }, 404); }
  const rec = JSON.parse(raw);
  if (rec.answer) return json({ error: 'used' }, 409);
  rec.answer = body.answer;
  await store.put(code, JSON.stringify(rec), PAIR_TTL);
  return json({ ok: true });
}

export async function deletePair(store, code) {
  if (CODE_RE.test(code)) await store.delete(code);
  return json({ ok: true });
}

/** Cloudflare KV adapter (binding name: PAIRS). */
export const kvStore = (kv) => ({
  get: (k) => kv.get(`pair:${k}`),
  put: (k, v, ttl) => kv.put(`pair:${k}`, v, { expirationTtl: Math.max(60, ttl) }),
  delete: (k) => kv.delete(`pair:${k}`),
  list: async (prefix) => (await kv.list({ prefix: `pair:${prefix}`, limit: 200 })).keys.map((k) => k.name.slice(5))
});
