import { createPair, kvStore, crossSite, forbidden } from '../../../shared/pairing.js';

export async function onRequestPost({ request, env }) {
  if (crossSite(request)) return forbidden();
  if (!env.PAIRS) return new Response(JSON.stringify({ error: 'storage' }), { status: 500 });
  let body;
  try { body = await request.json(); } catch { body = null; }
  return createPair(kvStore(env.PAIRS), body, request.headers.get('CF-Connecting-IP'));
}
