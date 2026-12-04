import { h, fmtDur, initials, toast } from './lib/utils.js';
import { icon } from './lib/icons.js';
import { t } from './i18n.js';

const ic = (n) => h('span', { class: 'icw', html: icon(n) });

export function mountCall(layer, call, net, me, roomName) {
  let minimized = false;
  const tiles = new Map();
  const grid = h('div', { class: 'grid' });
  const timer = h('span', { class: 'timer' }, '00:00');
  const pillTimer = h('span', { class: 'timer' }, '00:00');

  const guard = (fn) => async () => {
    try { await fn(); } catch (e) { toast(t('permissionDenied'), 'err'); }
  };

  const bMic = h('button', { class: 'cbtn', title: t('mic'), onclick: () => call.toggleMute() });
  const bCam = h('button', { class: 'cbtn', title: t('camera'), onclick: guard(() => call.toggleCam()) });
  const bShare = h('button', { class: 'cbtn', title: t('shareScreen'), onclick: guard(() => call.toggleShare()) });
  const bMin = h('button', { class: 'cbtn', title: t('minimize'), onclick: () => { minimized = true; render(); } }, ic('min'));
  const bEnd = h('button', { class: 'cbtn end', title: t('endCall'), onclick: () => call.leave() }, ic('phone'));
  if (!navigator.mediaDevices?.getDisplayMedia) bShare.hidden = true;

  const overlay = h('div', { class: 'call', hidden: true },
    h('div', { class: 'call-head' },
      h('div', {}, h('b', {}, roomName), h('small', {}, ' · ' + t('callWord'))),
      timer),
    grid,
    h('div', { class: 'controls' }, bMic, bCam, bShare, bMin, bEnd));

  const pMic = h('button', { class: 'cbtn sm', title: t('mic'), onclick: () => call.toggleMute() });
  const pill = h('div', { class: 'pill', hidden: true },
    h('span', { class: 'live' }), t('inCall') + ' ', pillTimer,
    pMic,
    h('button', { class: 'cbtn sm', title: t('expand'), onclick: () => { minimized = false; render(); } }, ic('min')),
    h('button', { class: 'cbtn sm end', title: t('endCall'), onclick: () => call.leave() }, ic('phone')));

  layer.append(overlay, pill);

  function makeTile(local) {
    const v = h('video', { autoplay: true, playsinline: true });
    v.muted = local;
    const av = h('div', { class: 'av big' }, '?');
    const name = h('span', { class: 'tname' });
    const mic = h('span', { class: 'tmic', html: icon('micOff') });
    const el = h('div', { class: 'tile' }, v, h('div', { class: 'tph' }, av), h('div', { class: 'tbar' }, name, mic));
    return { el, v, av, name, mic };
  }

  function syncTiles() {
    const ids = ['local', ...[...call.members.keys()].filter((id) => id !== me.id)];
    for (const [id, tile] of tiles) if (!ids.includes(id)) { tile.el.remove(); tiles.delete(id); }
    for (const id of ids) {
      let tile = tiles.get(id);
      if (!tile) { tile = makeTile(id === 'local'); tiles.set(id, tile); grid.append(tile.el); }
      const local = id === 'local';
      const info = local ? me : call.members.get(id);
      const stream = local ? call.view : net.entries.get(id)?.stream;
      if (tile.v.srcObject !== stream) { tile.v.srcObject = stream || null; tile.v.play?.().catch(() => {}); }
      const live = !!stream?.getVideoTracks().some((x) => x.readyState === 'live' && !x.muted);
      const camOn = local ? (call.sharing || (call.video && !call.camOff)) : info?.cam !== false;
      tile.el.classList.toggle('has-video', live && camOn);
      tile.el.classList.toggle('mirror', local && !call.sharing);
      tile.el.classList.toggle('contain', local ? call.sharing : !!info?.sharing);
      tile.name.textContent = local ? t('you') : info?.name || t('guest');
      tile.av.textContent = initials(info?.name);
      tile.av.style.background = info?.color || '#666';
      tile.mic.hidden = local ? !call.muted : info?.mic !== false;
    }
    grid.dataset.n = String(Math.min(tiles.size, 6));
  }

  function render() {
    const on = call.active;
    overlay.hidden = !on || minimized;
    pill.hidden = !on || !minimized;
    document.body.classList.toggle('in-call', on && !minimized);
    if (!on) { minimized = false; return; }
    syncTiles();
    bMic.replaceChildren(ic(call.muted ? 'micOff' : 'mic'));
    bMic.classList.toggle('off', call.muted);
    pMic.replaceChildren(ic(call.muted ? 'micOff' : 'mic'));
    const camOn = call.video && !call.camOff;
    bCam.replaceChildren(ic(camOn ? 'video' : 'videoOff'));
    bCam.classList.toggle('off', !camOn);
    bShare.replaceChildren(ic('screen'));
    bShare.classList.toggle('on', call.sharing);
  }

  call.on('change', render);
  call.on('warn', (m) => toast(m));
  net.on('stream', () => call.active && render());
  setInterval(() => {
    if (!call.active) return;
    const text = fmtDur((Date.now() - call.startedAt) / 1000);
    timer.textContent = pillTimer.textContent = text;
  }, 1000);
  render();

  return { expand: () => { minimized = false; render(); } };
}
