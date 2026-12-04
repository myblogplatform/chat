import { getPair, answerPair, deletePair, kvStore, crossSite, forbidden } from '../../../shared/pairing.js';

const noStore = () => new Response(JSON.stringify({ error: 'storage' }), { status: 500 });
const ipOf = (request) => request.headers.get('CF-Connecting-IP');

export async function onRequestGet({ params, request, env }) {
  if (crossSite(request)) return forbidden();
  if (!env.PAIRS) return noStore();
  return getPair(kvStore(env.PAIRS), String(params.code), ipOf(request));
}

export async function onRequestPost({ params, request, env }) {
  if (crossSite(request)) return forbidden();
  if (!env.PAIRS) return noStore();
  let body;
  try { body = await request.json(); } catch { body = null; }
  return answerPair(kvStore(env.PAIRS), String(params.code), body, ipOf(request));
}

export async function onRequestDelete({ params, request, env }) {
  if (crossSite(request)) return forbidden();
  if (!env.PAIRS) return noStore();
  return deletePair(kvStore(env.PAIRS), String(params.code));
}
