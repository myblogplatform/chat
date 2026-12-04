import { Emitter, uid } from './lib/utils.js';
import { CODE_RE, normalizeCode } from '../shared/pairing.js';
import { Peer } from './peer.js';
import { t } from './i18n.js';
import { ID_RE, cleanProfile, cleanMessage } from './lib/validate.js';

const PAIR_MS = 180 * 1000;
const APPROVE_MS = 120 * 1000;

async function api(method, path, body) {
  const r = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  if (!r.ok) throw Object.assign(new Error('api'), { status: r.status });
  return r.json();
}

/**
 * Who can do what:
 *  - Tabs of this browser (same user) talk over BroadcastChannel and are trusted.
 *  - Another device ("p2p") is untrusted until BOTH people approve the connection.
 *    Everything it sends is rebuilt from scratch, and it can only ever speak for itself:
 *    its identity is fixed by the connection, never by what it claims in a message.
 *  - Nothing a remote device sends can change our settings, camera, microphone or files.
 */
export class Net extends Emitter {
  constructor(me, room) {
    super();
    this.me = me;
    this.room = room;
    this.entries = new Map(); // id -> { info, kind: 'tab'|'p2p', peer, stream, active, ... }
    this.seen = new Set();
    this.localStream = null;
    this.bc = new BroadcastChannel(`orbit:${room}`);
    this.bc.onmessage = (e) => this.onBC(e.data);
    addEventListener('pagehide', () => this.bc.postMessage({ t: 'bye', from: me.id }));
    this.bc.postMessage({ t: 'hello', from: me });
  }

  mark(id) {
    this.seen.add(id);
    if (this.seen.size > 5000) this.seen.delete(this.seen.values().next().value);
  }

  addEntry(info, kind) {
    const e = {
      info: { ...info }, kind, peer: null, stream: null,
      active: kind === 'tab', localOk: false, remoteOk: false, helloDone: false,
      bucket: { n: 40, t: Date.now() }, strikes: 0, timer: 0
    };
    this.entries.set(info.id, e);
    return e;
  }

  /* ---------- tabs of this browser ---------- */
  onBC(d) {
    if (!d || typeof d !== 'object') return;
    switch (d.t) {
      case 'hello': {
        const f = d.from;
        if (!f || f.id === this.me.id || !ID_RE.test(f.id)) return;
        const prof = cleanProfile(f);
        const info = { id: f.id, ...prof, uid: prof.uid || f.id };
        let e = this.entries.get(f.id);
        const isNew = !e;
        if (isNew) e = this.addEntry(info, 'tab');
        else if (e.kind === 'tab') Object.assign(e.info, info);
        else return;
        if (!d.reply) this.bc.postMessage({ t: 'hello', from: this.me, reply: true });
        if (isNew && this.me.id < f.id) this.connect(e, true);
        this.emit('roster');
        break;
      }
      case 'bye':
        if (this.entries.get(d.from)?.kind === 'tab') this.drop(d.from);
        break;
      case 'signal': {
        if (d.to !== this.me.id || !ID_RE.test(d.from)) return;
        let e = this.entries.get(d.from);
        if (!e) e = this.addEntry({ id: d.from, uid: d.from, name: t('guest'), color: '#888888', gender: '', age: 0 }, 'tab');
        if (e.kind !== 'tab') return;
        if (!e.peer) this.connect(e, false);
        e.peer.handleSignal(d.data);
        break;
      }
      case 'msg':
      case 'call':
        this.receive(d, 'bc');
        break;
    }
  }

  connect(entry, initiator, manual = false) {
    const p = new Peer(entry.info.id, { initiator, manual });
    entry.peer = p;
    if (!manual) {
      p.on('signal', (data) =>
        this.bc.postMessage({ t: 'signal', to: entry.info.id, from: this.me.id, data })
      );
    }
    p.on('open', () => {
      this.emit('roster');
      if (entry.kind === 'p2p') {
        // before approval we only introduce ourselves by name
        p.send({ t: 'hello', from: { uid: this.me.uid, name: this.me.name, color: this.me.color } });
        this.watchApproval(entry);
      } else {
        this.emit('peer-open', entry.info.id);
      }
    });
    p.on('data', (d) => this.onPeerData(entry, d));
    p.on('state', () => this.emit('roster'));
    p.on('stable', () => this.applyQuality());
    p.on('stream', (s) => { entry.stream = s; this.emit('stream', entry.info.id, s); });
    p.on('close', () => { if (entry.kind === 'p2p') this.drop(entry.info.id); });
    if (this.localStream && entry.active) p.addStream(this.localStream);
    return p;
  }

  /* ---------- another device: approval + untrusted data ---------- */
  watchApproval(entry) {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { if (!entry.active) this.reject(entry); }, APPROVE_MS);
  }

  async askApproval(entry) {
    if (entry.auto) return this.approve(entry); // roulette: pressing Start already means "let me meet someone new"
    const code = await entry.peer.securityCode();
    this.emit('approve', entry, code);
  }

  approve(entry) {
    entry.localOk = true;
    entry.peer?.send({ t: 'accept' });
    this.maybeActivate(entry);
  }

  reject(entry) {
    entry.peer?.send({ t: 'reject' });
    setTimeout(() => this.drop(entry.info.id), 150);
  }

  maybeActivate(entry) {
    if (entry.active || !entry.localOk || !entry.remoteOk) return;
    clearTimeout(entry.timer);
    entry.active = true;
    entry.peer.send({ t: 'hello', from: this.me }); // full profile only now
    if (this.localStream) entry.peer.addStream(this.localStream);
    this.emit('roster');
    this.emit('peer-active', entry);
    this.emit('peer-open', entry.info.id);
    this.applyQuality();
  }

  allow(entry) {
    const b = entry.bucket;
    const now = Date.now();
    b.n = Math.min(40, b.n + ((now - b.t) / 1000) * 3); // 3 messages per second, bursts of 40
    b.t = now;
    if (b.n < 1) {
      if (++entry.strikes > 300) this.drop(entry.info.id);
      return false;
    }
    b.n -= 1;
    return true;
  }

  onPeerData(entry, d) {
    if (entry.kind !== 'p2p' || !d || typeof d !== 'object' || !this.allow(entry)) return;
    switch (d.t) {
      case 'hello': {
        const p = cleanProfile(d.from);
        if (!entry.helloDone) {
          const clash = p.uid === this.me.uid || [...this.entries.values()].some((x) => x !== entry && x.info.uid === p.uid);
          if (!p.uid || clash) return this.reject(entry);
          entry.info = { ...entry.info, ...p, gender: '', age: 0 };
          entry.helloDone = true;
          this.askApproval(entry);
        } else if (entry.active) {
          entry.info = { ...entry.info, name: p.name, color: p.color, gender: p.gender, age: p.age }; // uid never changes
        }
        this.emit('roster');
        break;
      }
      case 'accept':
        entry.remoteOk = true;
        this.maybeActivate(entry);
        break;
      case 'reject':
        this.emit('declined', entry);
        this.drop(entry.info.id);
        break;
      case 'msg':
      case 'call':
        if (entry.active) this.receive(d, 'dc', entry);
        break;
    }
  }

  receive(d, via, entry) {
    if (typeof d.id !== 'string' || !ID_RE.test(d.id) || this.seen.has(d.id)) return;
    if (d.t === 'msg') {
      const from = via === 'dc' ? entry.info : cleanProfile(d.msg?.from);
      if (d.msg?.id !== d.id || !from.uid) return;
      const msg = cleanMessage(d.msg, this.room, from);
      if (!msg) return;
      if (msg.to && msg.from.uid !== this.me.uid && msg.to !== this.me.uid) return; // a private message for someone else
      this.mark(d.id);
      this.emit('msg', msg);
      const env = { t: 'msg', id: d.id, msg };
      if (via === 'dc') this.bc.postMessage(env); // show it in our other tabs
      else if (msg.from.uid === this.me.uid) this.toPeers(env, msg.to); // only our own words go to other devices
    } else if (d.t === 'call') {
      const sender = via === 'dc' ? entry : this.entries.get(d.from?.id);
      if (!sender || !['join', 'leave', 'state'].includes(d.a)) return;
      this.mark(d.id);
      // a device can only ever speak about itself
      this.emit('call', {
        t: 'call', id: d.id, a: d.a, reply: !!d.reply,
        from: { ...sender.info, id: sender.info.id },
        video: !!d.video, cam: !!d.cam, mic: !!d.mic, sharing: !!d.sharing
      });
    }
  }

  /** Send to every approved remote device, or only to the one person named in `only` (private messages). */
  toPeers(obj, only) {
    for (const e of this.entries.values()) {
      if (e.kind !== 'p2p' || !e.active || !e.peer?.dcOpen) continue;
      if (only && e.info.uid !== only) continue;
      e.peer.send(obj);
    }
  }

  broadcast(obj) {
    obj.id ||= obj.msg?.id || uid();
    this.mark(obj.id);
    this.bc.postMessage(obj);
    this.toPeers(obj, obj.msg?.to);
    return obj.id;
  }

  updateMe() {
    this.bc.postMessage({ t: 'hello', from: this.me, reply: true });
    for (const e of this.entries.values()) {
      if (e.kind === 'p2p' && e.active) e.peer?.send({ t: 'hello', from: this.me });
    }
  }

  drop(id) {
    const e = this.entries.get(id);
    if (!e) return;
    clearTimeout(e.timer);
    this.entries.delete(id);
    e.peer?.close();
    this.emit('roster');
    this.emit('peer-left', id);
    this.applyQuality();
  }

  /* ---------- connect another device with a short code ---------- */
  async hostInvite({ auto = false, roulette } = {}) {
    const e = this.addEntry({ id: 'p2p-' + uid(), uid: '', name: t('waiting'), color: '#888888', gender: '', age: 0 }, 'p2p');
    e.auto = auto;
    const p = this.connect(e, true, true);
    const desc = await new Promise((res) => p.once('manual', res));
    this.emit('roster');
    let code;
    try {
      ({ code } = await api('POST', '/api/pair', { offer: JSON.stringify({ type: desc.type, sdp: desc.sdp }), ...(roulette ? { roulette } : {}) }));
    } catch (err) {
      this.drop(e.info.id);
      throw err;
    }
    let stopped = false;
    const expiresAt = Date.now() + PAIR_MS;
    const wait = (async () => {
      while (!stopped && Date.now() < expiresAt) {
        await new Promise((r) => setTimeout(r, 1500));
        if (stopped) break;
        try {
          const rec = await api('GET', `/api/pair/${code}`);
          if (rec.answer) {
            const a = JSON.parse(rec.answer);
            await p.handleSignal({ description: { type: 'answer', sdp: String(a.sdp) } });
            api('DELETE', `/api/pair/${code}`).catch(() => {});
            return true;
          }
        } catch { /* try again on the next tick */ }
      }
      return false;
    })();
    const cancel = () => {
      stopped = true;
      api('DELETE', `/api/pair/${code}`).catch(() => {});
      if (!e.peer?.dcOpen) this.drop(e.info.id);
    };
    return { entry: e, code, expiresAt, wait, cancel };
  }

  async joinInvite(raw, { auto = false } = {}) {
    const code = normalizeCode(raw);
    if (!CODE_RE.test(code)) throw Object.assign(new Error('bad_code'), { status: 400 });
    const rec = await api('GET', `/api/pair/${code}`);
    if (rec.answer) throw Object.assign(new Error('used'), { status: 409 });
    const offer = JSON.parse(rec.offer);
    const e = this.addEntry({ id: 'p2p-' + uid(), uid: '', name: t('waiting'), color: '#888888', gender: '', age: 0 }, 'p2p');
    e.auto = auto;
    const p = this.connect(e, false, true);
    const answer = new Promise((res) => p.once('manual', res));
    await p.handleSignal({ description: { type: 'offer', sdp: String(offer.sdp) } });
    const a = await answer;
    try {
      await api('POST', `/api/pair/${code}`, { answer: JSON.stringify({ type: a.type, sdp: a.sdp }) });
    } catch (err) {
      this.drop(e.info.id);
      throw err;
    }
    this.emit('roster');
    return { entry: e };
  }

  /** Roulette: the code of someone who is waiting and fits, or null. `skip` is our own waiting code. */
  async findRoulette(seeker, skip) {
    const r = await api('POST', '/api/pair/roulette', { ...seeker, ...(skip ? { skip } : {}) });
    return r.code || null;
  }

  /* ---------- media ---------- */
  addLocalStream(stream) {
    this.localStream = stream;
    for (const e of this.entries.values()) if (e.active) e.peer?.addStream(stream);
    this.applyQuality();
  }

  /** More people in a call means a smaller share of our upload for each of them. */
  applyQuality() {
    const peers = [...this.entries.values()].filter((e) => e.active && e.peer).map((e) => e.peer);
    const n = peers.length;
    const video = n <= 1 ? 2_500_000 : n === 2 ? 1_500_000 : n === 3 ? 1_000_000 : 650_000;
    for (const p of peers) p.tune({ video, audio: 64_000 });
  }

  removeLocalStream() {
    for (const e of this.entries.values()) e.peer?.removeStream();
    this.localStream = null;
  }

  replaceVideo(track, stream, opts) {
    for (const e of this.entries.values()) if (e.active) e.peer?.replaceVideo(track, stream, opts);
  }
}
