import { Emitter } from './lib/utils.js';

const RTC_CONFIG = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }]
};
const CHUNK = 15000;
const MAX_PARTS = 260; // about 3.9 MB per message

/**
 * Bitta RTCPeerConnection. Perfect negotiation + "chat" datachannel.
 * manual=true: boshlang'ich offer/answer qo'lda almashiladi (trickle yo'q),
 * datachannel ochilgach signaling shu kanal orqali ketadi.
 */
export class Peer extends Emitter {
  constructor(id, { initiator = false, manual = false } = {}) {
    super();
    this.id = id;
    this.initiator = initiator;
    this.polite = !initiator;
    this.manual = manual;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.dcOpen = false;
    this.pending = [];
    this.parts = new Map();
    this.senders = [];
    this.ch = null;

    const pc = (this.pc = new RTCPeerConnection(RTC_CONFIG));
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && !(this.manual && !this.dcOpen)) this.signal({ candidate: candidate.toJSON() });
    };
    pc.onnegotiationneeded = () => this.negotiate();
    pc.ontrack = (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      this.remoteStream = stream;
      const upd = () => this.emit('stream', stream);
      e.track.onmute = e.track.onunmute = e.track.onended = upd;
      stream.onremovetrack = stream.onaddtrack = upd;
      upd();
    };
    pc.onconnectionstatechange = () => {
      this.emit('state', pc.connectionState);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.emit('close');
    };
    pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') this.emit('stable'); };
    pc.ondatachannel = (e) => this.bindChannel(e.channel);
    if (initiator) this.bindChannel(pc.createDataChannel('chat'));
  }

  bindChannel(ch) {
    this.ch = ch;
    ch.onopen = () => { this.dcOpen = true; this.emit('open'); };
    ch.onclose = () => { this.dcOpen = false; this.emit('close'); };
    ch.onmessage = ({ data }) => {
      // the other side is untrusted: ignore anything oversized or malformed
      if (typeof data !== 'string' || data.length > CHUNK + 300) return;
      let o;
      try { o = JSON.parse(data); } catch { return; }
      if (!o || typeof o !== 'object') return;
      if (o.__c) {
        if (typeof o.__c !== 'string' || !Number.isInteger(o.n) || !Number.isInteger(o.i)) return;
        if (o.n < 1 || o.n > MAX_PARTS || o.i < 0 || o.i >= o.n || typeof o.d !== 'string') return;
        let p = this.parts.get(o.__c);
        if (!p) {
          if (this.parts.size >= 6) this.parts.delete(this.parts.keys().next().value);
          p = { n: o.n, a: [], c: 0 };
          this.parts.set(o.__c, p);
        }
        if (p.n !== o.n) return;
        if (p.a[o.i] === undefined) { p.a[o.i] = o.d; p.c++; }
        if (p.c < p.n) return;
        this.parts.delete(o.__c);
        try { o = JSON.parse(p.a.join('')); } catch { return; }
        if (!o || typeof o !== 'object') return;
      }
      if (o.t === 'signal') {
        if (o.data && typeof o.data === 'object') this.handleSignal(o.data);
      } else this.emit('data', o);
    };
  }

  send(obj) {
    const ch = this.ch;
    if (!ch || ch.readyState !== 'open') return false;
    const s = JSON.stringify(obj);
    if (s.length <= CHUNK) { ch.send(s); return true; }
    const id = Math.random().toString(36).slice(2, 10);
    const n = Math.ceil(s.length / CHUNK);
    for (let i = 0; i < n; i++) ch.send(JSON.stringify({ __c: id, i, n, d: s.slice(i * CHUNK, (i + 1) * CHUNK) }));
    return true;
  }

  signal(data) {
    if (this.dcOpen) this.send({ t: 'signal', data });
    else this.emit('signal', data);
  }

  gathered() {
    return new Promise((res) => {
      const pc = this.pc;
      if (pc.iceGatheringState === 'complete') return res();
      const f = () => {
        if (pc.iceGatheringState === 'complete') { pc.removeEventListener('icegatheringstatechange', f); res(); }
      };
      pc.addEventListener('icegatheringstatechange', f);
      setTimeout(res, 4000);
    });
  }

  async publishLocal() {
    const manualInit = this.manual && !this.dcOpen;
    if (manualInit) {
      await this.gathered();
      const d = this.pc.localDescription;
      this.emit('manual', { type: d.type, sdp: d.sdp });
    } else {
      const d = this.pc.localDescription;
      this.signal({ description: { type: d.type, sdp: d.sdp } });
    }
  }

  async negotiate() {
    if (this.manual && !this.dcOpen && !this.initiator) return;
    try {
      this.makingOffer = true;
      await this.pc.setLocalDescription();
      await this.publishLocal();
    } catch (e) {
      console.warn('negotiate', e);
    } finally {
      this.makingOffer = false;
    }
  }

  async handleSignal({ description, candidate } = {}) {
    try {
      if (description) {
        if (!['offer', 'answer'].includes(description.type) || typeof description.sdp !== 'string' || description.sdp.length > 30000) return;
        const collision = description.type === 'offer' && (this.makingOffer || this.pc.signalingState !== 'stable');
        this.ignoreOffer = !this.polite && collision;
        if (this.ignoreOffer) return;
        await this.pc.setRemoteDescription(description);
        for (const c of this.pending.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
        if (description.type === 'offer') {
          await this.pc.setLocalDescription();
          await this.publishLocal();
        }
      } else if (candidate) {
        if (!this.pc.remoteDescription) this.pending.push(candidate);
        else await this.pc.addIceCandidate(candidate).catch((e) => { if (!this.ignoreOffer) throw e; });
      }
    } catch (e) {
      console.warn('signal', e);
    }
  }

  addStream(stream) {
    for (const t of stream.getTracks()) {
      t.contentHint = t.kind === 'audio' ? 'speech' : 'motion';
      this.senders.push({ sender: this.pc.addTrack(t, stream), kind: t.kind });
    }
  }

  removeStream() {
    for (const { sender } of this.senders) { try { this.pc.removeTrack(sender); } catch { /* closed */ } }
    this.senders = [];
  }

  async replaceVideo(track, stream, { screen = false } = {}) {
    if (track) track.contentHint = screen ? 'detail' : 'motion';
    const rec = this.senders.find((s) => s.kind === 'video');
    if (rec) await rec.sender.replaceTrack(track);
    else if (track) this.senders.push({ sender: this.pc.addTrack(track, stream), kind: 'video' });
    this.tune();
  }

  /** Quality limits for the outgoing media: { video, audio } in bits per second. */
  async tune(q) {
    if (q) this.q = q;
    if (!this.q) return;
    for (const { sender, kind } of this.senders) {
      const track = sender.track;
      if (!track) continue;
      try {
        const p = sender.getParameters();
        if (!p.encodings?.length) p.encodings = [{}];
        const enc = p.encodings[0];
        if (kind === 'audio') {
          enc.maxBitrate = this.q.audio;
          enc.priority = 'high';
          enc.networkPriority = 'high';
        } else {
          const screen = track.contentHint === 'detail';
          enc.maxBitrate = this.q.video;
          enc.maxFramerate = screen ? 15 : 30;
          enc.priority = 'high';
        }
        await sender.setParameters(p);
      } catch { /* not negotiated yet; retried when the connection becomes stable */ }
    }
  }

  /** A short code both people can compare: it is built from both devices' connection fingerprints. */
  async securityCode() {
    const fp = (sdp) => (sdp || '').split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('a=fingerprint:'))?.split(' ')[1]?.toUpperCase();
    const a = fp(this.pc.localDescription?.sdp);
    const b = fp(this.pc.remoteDescription?.sdp);
    if (!a || !b) return '';
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode([a, b].sort().join('|'))));
    const n = ((hash[0] << 24) | (hash[1] << 16) | (hash[2] << 8) | hash[3]) >>> 0;
    const s = String(n % 100000000).padStart(8, '0');
    return `${s.slice(0, 4)} ${s.slice(4)}`;
  }

  close() {
    try { this.ch?.close(); this.pc.close(); } catch { /* already closed */ }
  }
}
