export const blobToDataURL = (blob) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });

export async function compressImage(file, max = 1280, quality = 0.8) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s);
  const hh = Math.round(bmp.height * s);
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, hh);
  ctx.drawImage(bmp, 0, 0, w, hh);
  bmp.close?.();
  return { src: c.toDataURL('image/jpeg', quality), w, h: hh };
}

export class VoiceRecorder {
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 } }
    });
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t));
    this.rec = new MediaRecorder(this.stream, { audioBitsPerSecond: 64000, ...(mimeType ? { mimeType } : {}) });
    this.chunks = [];
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.t0 = Date.now();
    this.rec.start(250);
  }
  get elapsed() { return (Date.now() - this.t0) / 1000; }
  stop() {
    return new Promise((res) => {
      this.rec.onstop = async () => {
        const type = this.rec.mimeType || 'audio/webm';
        const blob = new Blob(this.chunks, { type });
        this.#release();
        res({ src: await blobToDataURL(blob), dur: (Date.now() - this.t0) / 1000, mime: type });
      };
      this.rec.stop();
    });
  }
  cancel() {
    try { this.rec.onstop = null; this.rec.stop(); } catch { /* already stopped */ }
    this.#release();
  }
  #release() { this.stream?.getTracks().forEach((t) => t.stop()); }
}
