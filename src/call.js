import { Emitter } from './lib/utils.js';
import { t } from './i18n.js';

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 } };
const VIDEO = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 }, facingMode: 'user' };

/** Qo'ng'iroq holati: lokal media + qatnashchilar (signaling `call` xabarlari orqali). */
export class Call extends Emitter {
  constructor(net, me) {
    super();
    this.net = net;
    this.me = me;
    this.active = false;
    this.video = false;
    this.muted = false;
    this.camOff = false;
    this.sharing = false;
    this.members = new Map();
    this.stream = null;
    this.screen = null;
    this.view = new MediaStream();
    this.startedAt = 0;
    this.acceptIncoming = false; // off until the person turns it on

    net.on('call', (d) => this.onCall(d));
    net.on('peer-left', (id) => { if (this.members.delete(id)) this.emit('change'); });
    net.on('peer-open', () => { if (this.active) this.announce('join', true); });
  }

  setAccept(on) {
    this.acceptIncoming = !!on;
    if (!on && !this.active) { this.members.clear(); this.emit('change'); }
  }

  get incoming() { return !this.active && this.members.size > 0; }

  announce(a, reply = false) {
    this.net.broadcast({
      t: 'call', a, reply, from: this.me,
      video: this.video, cam: this.video && !this.camOff, mic: !this.muted, sharing: this.sharing
    });
  }

  onCall(d) {
    const f = d.from;
    if (!f || f.id === this.me.id) return;
    if (d.a === 'join' || d.a === 'state') {
      if (!this.active && !this.acceptIncoming) return; // not receiving calls: stay silent
      this.members.set(f.id, { ...f, video: d.video, cam: d.cam, mic: d.mic, sharing: d.sharing });
      if (d.a === 'join' && this.active && !d.reply) this.announce('join', true);
    } else if (d.a === 'leave') {
      this.members.delete(f.id);
    }
    this.emit('change');
  }

  syncView() {
    const vt = this.sharing ? this.screen?.getVideoTracks()[0] : this.stream?.getVideoTracks()[0];
    this.view = new MediaStream(vt ? [vt] : []);
  }

  async join(video) {
    if (this.active) return;
    const audio = AUDIO;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio,
        video: video ? VIDEO : false
      });
    } catch (err) {
      if (!video) throw err;
      stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
      video = false;
      this.emit('warn', t('cameraFailed'));
    }
    this.stream = stream;
    this.video = video;
    this.muted = false;
    this.camOff = false;
    this.sharing = false;
    this.syncView();
    this.net.addLocalStream(stream);
    this.active = true;
    this.startedAt = Date.now();
    this.announce('join');
    this.emit('change');
  }

  leave() {
    if (!this.active) return;
    this.screen?.getTracks().forEach((t) => t.stop());
    this.stream?.getTracks().forEach((t) => t.stop());
    this.net.removeLocalStream();
    this.active = false;
    this.sharing = false;
    this.screen = this.stream = null;
    this.view = new MediaStream();
    this.net.broadcast({ t: 'call', a: 'leave', from: this.me });
    this.emit('change');
  }

  toggleMute() {
    if (!this.active) return;
    this.muted = !this.muted;
    this.stream.getAudioTracks().forEach((t) => (t.enabled = !this.muted));
    this.announce('state');
    this.emit('change');
  }

  async toggleCam() {
    if (!this.active) return;
    let vt = this.stream.getVideoTracks()[0];
    if (!vt) {
      const s = await navigator.mediaDevices.getUserMedia({ video: VIDEO });
      vt = s.getVideoTracks()[0];
      this.stream.addTrack(vt);
      this.video = true;
      this.camOff = false;
      if (!this.sharing) this.net.replaceVideo(vt, this.stream);
    } else {
      this.camOff = !this.camOff;
      vt.enabled = !this.camOff;
    }
    this.syncView();
    this.announce('state');
    this.emit('change');
  }

  async toggleShare() {
    if (!this.active) return;
    if (this.sharing) return this.stopShare();
    const ds = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
    const t = ds.getVideoTracks()[0];
    t.onended = () => this.stopShare();
    this.screen = ds;
    this.sharing = true;
    this.net.replaceVideo(t, this.stream, { screen: true });
    this.syncView();
    this.announce('state');
    this.emit('change');
  }

  stopShare() {
    if (!this.sharing) return;
    this.screen?.getTracks().forEach((t) => t.stop());
    this.sharing = false;
    const vt = this.stream?.getVideoTracks()[0] || null;
    this.net.replaceVideo(vt, this.stream, { screen: false });
    this.syncView();
    this.announce('state');
    this.emit('change');
  }
}
