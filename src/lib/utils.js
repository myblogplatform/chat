import { t, getLang } from '../i18n.js';

export class Emitter {
  #m = new Map();
  on(e, f) {
    if (!this.#m.has(e)) this.#m.set(e, new Set());
    this.#m.get(e).add(f);
    return () => this.off(e, f);
  }
  off(e, f) { this.#m.get(e)?.delete(f); }
  once(e, f) {
    const off = this.on(e, (...a) => { off(); f(...a); });
    return off;
  }
  emit(e, ...a) {
    this.#m.get(e)?.forEach((f) => { try { f(...a); } catch (err) { console.error(err); } });
  }
}

export const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);

export const hueColor = (s = '') => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 58%)`;
};

export const initials = (n = '?') =>
  n.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?';

/** Xavfsiz DOM yaratish: matn faqat text node sifatida qo'shiladi. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // faqat ichki (ishonchli) SVG uchun
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return el;
}

export const fmtTime = (ts) =>
  new Date(ts).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });

export const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

export function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return t('today');
  if (d.toDateString() === y.toDateString()) return t('yesterday');
  return d.toLocaleDateString(getLang(), { day: 'numeric', month: 'long', year: 'numeric' });
}

export const fmtDur = (s) => {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Matndagi havolalarni xavfsiz <a> ga aylantiradi. */
export function linkify(text) {
  return text.split(/(https?:\/\/[^\s<]+)/g).map((part, i) =>
    i % 2
      ? h('a', { href: part, target: '_blank', rel: 'noopener noreferrer' }, part)
      : part
  );
}

export const isSafeSrc = (s, kind) =>
  typeof s === 'string' && s.startsWith(kind === 'image' ? 'data:image/' : 'data:audio/');

export function toast(msg, type = '') {
  const t = h('div', { class: `toast ${type}` }, msg);
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts' }); document.body.append(box); }
  box.append(t);
  setTimeout(() => t.classList.add('out'), 3200);
  setTimeout(() => t.remove(), 3600);
}
