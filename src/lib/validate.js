// Everything that arrives from another device is untrusted input.
// These helpers rebuild each object from scratch so nothing unexpected gets through.

export const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;
const COLOR_RE = /^(hsl\(\d{1,3} \d{1,3}% \d{1,3}%\)|#[0-9a-fA-F]{6})$/;
const IMG_HEAD = /^data:image\/(jpeg|png|webp|gif);base64,/;
const AUDIO_HEAD = /^data:audio\/(webm|ogg|mp4|mpeg|aac|x-m4a|wav)(;codecs=[A-Za-z0-9.,-]+)?;base64,/;
const B64_BODY = /^[A-Za-z0-9+/=]*$/;

export const AGE_MIN = 13;
export const AGE_MAX = 120;
export const GENDERS = ['male', 'female'];

const MAX_IMAGE = 3_000_000; // characters of the data URL
const MAX_AUDIO = 2_500_000;
const MAX_TEXT = 4000;

// control characters and the invisible "bidi" marks used to disguise text
const BAD_LINE = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/g;
const BAD_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g;

const line = (s, n) => String(s ?? '').replace(BAD_LINE, '').trim().slice(0, n);
const num = (v, min, max, d = 0) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d);

export function cleanProfile(p) {
  const o = p && typeof p === 'object' ? p : {};
  return {
    uid: ID_RE.test(o.uid) ? o.uid : '',
    name: line(o.name, 24) || 'Guest',
    color: COLOR_RE.test(o.color) ? o.color : '#888888',
    gender: GENDERS.includes(o.gender) ? o.gender : '',
    age: Number.isInteger(o.age) && o.age >= AGE_MIN && o.age <= AGE_MAX ? o.age : 0
  };
}

function dataUrl(src, head, max) {
  if (typeof src !== 'string' || src.length > max) return false;
  const m = head.exec(src);
  return !!m && B64_BODY.test(src.slice(m[0].length));
}

/** Returns a clean copy of a chat message, or null if it is not acceptable. `from` is decided by us, never by the sender. */
export function cleanMessage(m, room, from) {
  if (!m || typeof m !== 'object' || m.room !== room || !ID_RE.test(m.id)) return null;
  const hasTo = m.to !== undefined && m.to !== null && m.to !== '';
  if (hasTo && !ID_RE.test(m.to)) return null;
  const now = Date.now();
  const out = {
    ...(hasTo ? { to: m.to } : {}),
    id: m.id,
    room,
    ts: Number.isFinite(m.ts) && Math.abs(m.ts - now) < 86_400_000 ? Math.floor(m.ts) : now,
    from: { uid: from.uid, name: from.name, color: from.color }
  };
  if (m.kind === 'image') {
    if (!dataUrl(m.src, IMG_HEAD, MAX_IMAGE)) return null;
    return { ...out, kind: 'image', src: m.src, w: num(m.w, 1, 8192, 640), h: num(m.h, 1, 8192, 480), text: String(m.text ?? '').replace(BAD_TEXT, '').slice(0, 1000) };
  }
  if (m.kind === 'voice') {
    if (!dataUrl(m.src, AUDIO_HEAD, MAX_AUDIO)) return null;
    return { ...out, kind: 'voice', src: m.src, dur: num(m.dur, 0, 300), mime: 'audio' };
  }
  const text = String(m.text ?? '').replace(BAD_TEXT, '').slice(0, MAX_TEXT);
  if (!text.trim()) return null;
  return { ...out, kind: 'text', text };
}
