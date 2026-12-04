import { h, uid, hueColor, initials, fmtTime, sameDay, dayLabel, fmtDur, linkify, isSafeSrc, toast } from './lib/utils.js';
import { icon } from './lib/icons.js';
import { compressImage, VoiceRecorder } from './lib/media.js';
import { saveMessage, loadMessages, clearRoom } from './db.js';
import { Roulette } from './roulette.js';
import { Net } from './net.js';
import { Call } from './call.js';
import { mountCall } from './callui.js';
import { t, getLang, setLang, LANGS } from './i18n.js';
import { AGE_MIN, AGE_MAX, GENDERS } from './lib/validate.js';

const ic = (n, cls) => h('span', { class: `icw ${cls || ''}`, html: icon(n) });
const LS = { profile: 'orbit.profile', theme: 'orbit.theme', rooms: 'orbit.rooms', accept: 'orbit.acceptCalls' };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const TITLE = 'Orbit — private chat';

/** A heading whose letters rise in one after another. Plain text nodes only; the full text stays readable for screen readers. */
function kinetic(text) {
  let i = 0;
  return h('h3', { class: 'kin', 'aria-label': text },
    ...text.split(' ').map((word) => h('span', { class: 'w', 'aria-hidden': 'true' },
      ...[...word].map((ch) => h('span', { class: 'c', style: `--i:${i++}` }, ch)))));
}

const ADJ = ['sun', 'star', 'dawn', 'cloud', 'sea', 'fire', 'wind', 'moon'];
const NOUN = ['orbit', 'signal', 'comet', 'light', 'galaxy', 'horizon', 'wave', 'ship'];
const rnd = (a) => a[Math.floor(Math.random() * a.length)];
const roomId = () => `${rnd(ADJ)}-${rnd(NOUN)}-${Math.floor(Math.random() * 90 + 10)}`;

function getRoom() {
  let r = decodeURIComponent(location.hash.slice(1)).toLowerCase().replace(/[^a-z0-9Ѐ-ӿ-]/g, '-').slice(0, 40);
  if (!r) {
    r = roomId();
    history.replaceState(null, '', `#${r}`);
  }
  return r;
}

const avatar = (p, cls = '') =>
  h('div', { class: `av ${cls}`, style: { background: p.color || hueColor(p.name) } }, initials(p.name));

export async function mountApp(root) {
  /* ---------- state ---------- */
  let profile = read(LS.profile, null);
  if (!profile) {
    const seed = uid();
    profile = { uid: seed, name: `${t('guest')} ${Math.floor(Math.random() * 900 + 100)}`, color: hueColor(seed) };
    write(LS.profile, profile);
  }
  const needsOnboarding = !GENDERS.includes(profile.gender) || !profile.age;
  const room = getRoom();
  const me = {
    id: uid(), uid: profile.uid, name: profile.name, color: profile.color,
    gender: GENDERS.includes(profile.gender) ? profile.gender : '', age: profile.age || 0
  };
  const net = new Net(me, room);
  const call = new Call(net, me);
  call.acceptIncoming = read(LS.accept, false) === true; // incoming calls are off by default
  const isRoulette = room === 'roulette';
  const roulette = isRoulette ? new Roulette(net, me) : null;
  const visible = (m) => !m.to || m.to === me.uid || m.from?.uid === me.uid;
  let messages = [];
  if (isRoulette) clearRoom(room); // chats with strangers are never kept
  else messages = (await loadMessages(room)).filter(visible);

  const recent = read(LS.rooms, []).filter((r) => r.id !== room && r.id !== 'roulette');
  if (!isRoulette) recent.unshift({ id: room, ts: Date.now() });
  write(LS.rooms, recent.slice(0, 8));

  const theme = read(LS.theme, matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  document.documentElement.dataset.theme = theme;

  addEventListener('hashchange', () => location.reload());

  /* ---------- skeleton ---------- */
  const peopleList = h('ul', { class: 'people' });
  const peopleCount = h('span', { class: 'count' });
  const roomsList = h('ul', { class: 'rooms' });
  const feed = h('div', { class: 'feed', id: 'feed' });
  const status = h('small', { class: 'sub' });
  const banner = h('div', { class: 'banner', hidden: true });
  const profileChip = h('button', { class: 'chip', title: t('editProfile'), onclick: () => profileDialog() });
  const acceptSwitch = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(call.acceptIncoming), 'aria-label': t('acceptCalls'), onclick: toggleAccept });
  const themeBtn = h('button', { class: 'ibtn', title: t('theme'), onclick: toggleTheme });
  const langBtn = h('button', { class: 'ibtn lang', title: t('language'), onclick: () => switchLang(getLang() === 'en' ? 'ru' : 'en') }, getLang().toUpperCase());

  const side = h('aside', { class: 'side' },
    h('div', { class: 'brand' },
      h('span', { class: 'logo' }, h('i', {})),
      h('div', {}, h('b', {}, 'Orbit'), h('small', {}, t('tagline')))),
    isRoulette
      ? h('section', { class: 'card' },
        h('label', {}, t('roulette')),
        h('p', { class: 'hint' }, t('rouletteHint')),
        h('button', { class: 'btn ghost wide', onclick: leaveRoulette }, ic('menu'), t('backToChat')))
      : h('section', { class: 'card' },
        h('label', {}, t('room')),
        h('div', { class: 'roomcode' },
          h('span', {}, '#' + room),
          h('button', { class: 'ibtn sm', title: t('copyLink'), onclick: copyLink }, ic('link'))),
        h('p', { class: 'hint' }, t('roomHint')),
        h('button', { class: 'btn ghost wide', onclick: newRoom }, ic('plus'), t('newRoom'))),
    h('section', {}, h('h4', {}, ic('users'), t('people') + ' ', peopleCount), peopleList),
    isRoulette ? null : h('button', { class: 'btn wide', onclick: () => { location.hash = 'roulette'; } }, ic('shuffle'), t('roulette')),
    isRoulette ? null : h('button', { class: 'btn primary wide', onclick: () => connectDialog() }, ic('devices'), t('connectDevice')),
    h('section', { class: 'card toggle' },
      h('div', {}, h('b', {}, t('acceptCalls')), h('small', {}, t('acceptCallsHint'))),
      acceptSwitch),
    h('section', { class: 'grow' }, h('h4', {}, t('recentRooms')), roomsList),
    h('footer', {},
      profileChip,
      langBtn,
      themeBtn,
      h('button', { class: 'ibtn', title: t('clearHistory'), onclick: wipe }, ic('trash'))));

  let target = null; // { uid, name } while writing privately to one person
  const names = new Map(); // uid -> name, for labels on private messages
  const toChip = h('div', { class: 'toline', hidden: true });
  const attachTray = h('div', { class: 'tray', hidden: true });
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const ta = h('textarea', { rows: 1, placeholder: t('typeMessage'), enterkeyhint: 'send', 'aria-label': t('message') });
  const sendBtn = h('button', { class: 'send', type: 'submit', title: t('send') }, ic('send'));
  const micBtn = h('button', { class: 'ibtn mic', type: 'button', title: t('voiceMessage'), onclick: startRec }, ic('mic'));
  const recTime = h('span', { class: 'rt' }, '0:00');
  const recBar = h('div', { class: 'recbar', hidden: true },
    h('button', { class: 'ibtn', type: 'button', title: t('cancel'), onclick: () => stopRec(false) }, ic('trash')),
    h('span', { class: 'recdot' }), recTime, h('span', { class: 'wave' }, h('i'), h('i'), h('i'), h('i'), h('i')),
    h('button', { class: 'send', type: 'button', title: t('send'), onclick: () => stopRec(true) }, ic('send')));
  const composerRow = h('div', { class: 'crow' },
    h('button', { class: 'ibtn', type: 'button', title: t('image'), onclick: () => fileInput.click() }, ic('image')),
    ta, micBtn, sendBtn);
  const composer = h('form', { class: 'composer', onsubmit: onSubmit }, toChip, attachTray, composerRow, recBar, fileInput);

  const onlineCount = h('span', { class: 'bdg' }, '1');
  const callBtns = h('div', { class: 'actions' },
    h('button', { class: 'ibtn pbtn', title: t('onlineTitle'), onclick: () => peopleDialog() }, ic('users'), onlineCount),
    h('button', { class: 'ibtn', title: t('audioCall'), onclick: () => startCall(false) }, ic('phone')),
    h('button', { class: 'ibtn', title: t('videoCall'), onclick: () => startCall(true) }, ic('video')));

  /* roulette controls: who to meet, find / next / stop */
  const wantSeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('wantLabel') });
  const rGo = h('button', { class: 'btn primary', type: 'button', onclick: findNext });
  const rStop = h('button', { class: 'btn', type: 'button', onclick: () => roulette.stop() }, t('stop'));
  const rbar = isRoulette ? h('div', { class: 'rbar' }, wantSeg, h('div', { class: 'rbtns' }, rGo, rStop)) : null;

  const main = h('main', { class: 'main' },
    h('header', { class: 'top' },
      h('button', { class: 'ibtn menu', title: t('menu'), onclick: () => root.classList.toggle('open') }, ic('menu')),
      h('div', { class: 'ttl' }, h('b', {}, isRoulette ? t('roulette') : '#' + room), status),
      callBtns),
    banner, rbar, feed, composer);

  const scrim = h('div', { class: 'scrim', onclick: () => root.classList.remove('open') });
  const callLayer = h('div', { class: 'call-layer' });
  root.className = 'shell';
  root.append(
    h('div', { class: 'backdrop', 'aria-hidden': 'true' }, // drifting light and two slow orbits
      h('i', { class: 'blob b1' }), h('i', { class: 'blob b2' }), h('i', { class: 'blob b3' }),
      h('i', { class: 'ring r1' }), h('i', { class: 'ring r2' })),
    side, main, scrim);
  document.body.append(callLayer);
  const callUI = mountCall(callLayer, call, net, me, '#' + room);
  if (import.meta.env.DEV) window.__orbit = { net, call }; // dev-only handle for testing

  /* ---------- dialog helper ---------- */
  function dialog(cls, ...kids) {
    const d = h('dialog', { class: cls }, ...kids);
    d.addEventListener('close', () => d.remove());
    d.addEventListener('cancel', (e) => { if (d.dataset.locked) e.preventDefault(); });
    d.addEventListener('click', (e) => { if (e.target === d && !d.dataset.locked) d.close(); });
    document.body.append(d);
    d.showModal();
    return d;
  }

  function switchLang(l) {
    if (l === getLang()) return;
    if (call.active) return toast(t('endCallFirst'));
    setLang(l);
    location.reload();
  }

  /* ---------- sidebar ---------- */
  const genderText = (p) => [p.gender ? t(p.gender) : '', p.age || ''].filter(Boolean).join(', ');

  /** One person can have several entries (tabs, devices): list each person once. */
  function peopleRows() {
    const shown = [...net.entries.values()].filter((e) => !isRoulette || e.kind === 'tab' || e.active); // roulette: no half-open connections in the list
    const list = [{ info: me, self: true }, ...shown.map((e) => ({ info: e.info, e }))];
    const online = list.filter((p) => p.self || p.e.kind === 'tab' || p.e.active).length;
    const rows = list.map((p) => {
      const same = !p.self && p.info.uid === me.uid;
      const live = p.self || p.e.kind === 'tab' || p.e.active;
      const where = p.self ? t('thisTab') : p.e.kind === 'tab' ? (same ? t('otherTab') : t('sameBrowser')) : live ? t('remoteDevice') : p.e.helloDone ? t('awaiting') : t('connecting');
      const about = genderText(p.info);
      const canWrite = live && !p.self && !!p.info.uid; // also your own other tab: it never leaves this browser
      if (canWrite) names.set(p.info.uid, p.info.name);
      const chosen = canWrite && target?.uid === p.info.uid;
      return h('li', { class: (chosen ? 'sel ' : '') + (canWrite ? 'can' : ''), onclick: canWrite ? () => pickTarget(p.info) : null }, avatar(p.info), h('div', { class: 'pi' },
        h('b', {}, p.info.name + (p.self ? ' ' + t('youSuffix') : '')),
        h('small', {}, about ? `${where} · ${about}` : where)),
        canWrite ? h('button', { class: 'ibtn sm wr', type: 'button', title: t('writeTo', { name: p.info.name }), 'aria-pressed': String(chosen), onclick: (e) => { e.stopPropagation(); pickTarget(p.info); } }, ic('send')) : null,
        h('i', { class: `dot ${live ? 'on' : ''}` }));
    });
    return { rows, online, others: list.filter((p) => !p.self && (p.e.kind === 'tab' || p.e.active) && p.info.uid) };
  }

  function renderPeople() {
    const { rows, online, others } = peopleRows();
    if (target && !others.some((p) => p.info.uid === target.uid)) {
      toast(t('wentOffline', { name: target.name }));
      setTarget(null, false);
    }
    peopleCount.textContent = String(online);
    if (onlineCount.textContent !== String(online)) { // the badge hops when someone arrives or leaves
      onlineCount.classList.remove('bump');
      void onlineCount.offsetWidth;
      onlineCount.classList.add('bump');
    }
    onlineCount.textContent = String(online);
    peopleList.replaceChildren(...rows);
    paintPeopleDialog();
    status.textContent = isRoulette ? rouletteStatus() : `${t('online', { n: online })} · ${call.active ? t('inCallShort') : t('p2p')}`;
    roomsList.replaceChildren(...read(LS.rooms, []).map((r) =>
      h('li', { class: r.id === room ? 'cur' : '' }, h('a', { href: `#${r.id}` }, '#' + r.id))));
    profileChip.replaceChildren(avatar(me, 'xs'), h('span', {}, me.name));
    themeBtn.replaceChildren(ic(document.documentElement.dataset.theme === 'light' ? 'moon' : 'sun'));
  }
  net.on('roster', renderPeople);

  /* ---------- chat roulette ---------- */
  function rouletteStatus() {
    if (roulette.state === 'searching') return t('searching');
    if (roulette.state !== 'chatting') return t('rIdle');
    const p = roulette.partner?.info;
    return p ? [t('rConnected', { name: p.name }), genderText(p)].filter(Boolean).join(' · ') : t('searching');
  }

  function sysLine(text) { return h('div', { class: 'day sys' }, h('span', {}, text)); }

  function findNext() {
    messages = [];
    renderFeed();
    roulette.start();
  }

  function leaveRoulette() {
    roulette?.stop();
    location.hash = read(LS.rooms, [])[0]?.id || roomId();
  }

  function renderRoulette() {
    const st = roulette.state;
    wantSeg.replaceChildren(...[['any', 'wantAny'], ['female', 'wantFemale'], ['male', 'wantMale']].map(([v, k]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(roulette.want === v), class: roulette.want === v ? 'sel' : '', onclick: () => roulette.setWant(v) }, t(k))));
    rGo.replaceChildren(ic('shuffle'), t(st === 'idle' ? 'start' : 'next'));
    rStop.hidden = st === 'idle';
    composer.classList.toggle('locked', st !== 'chatting');
    ta.disabled = st !== 'chatting';
    ta.placeholder = st === 'chatting' ? t('typeMessage') : t('rWaitPlaceholder');
    callBtns.querySelectorAll('button:not(.pbtn)').forEach((b) => { b.disabled = st !== 'chatting'; });
    status.textContent = rouletteStatus();
  }

  if (roulette) {
    roulette.on('change', () => { renderRoulette(); renderPeople(); });
    roulette.on('matched', (e) => {
      messages = [];
      feed.replaceChildren(sysLine(rouletteStatus()));
      if (!document.hidden) ta.focus();
    });
    roulette.on('left', (info) => feed.append(sysLine(t('rLeft', { name: info.name }))));
    roulette.on('trouble', () => toast(t('netFail'), 'err'));
  }

  /* ---------- online list + private messages ---------- */
  let dlgEl = null; // the open "Online now" dialog, if any
  let dlgList = null;

  function paintPeopleDialog() {
    if (!dlgList) return;
    const { rows, online, others } = peopleRows();
    const all = h('li', { class: 'can all' + (target ? '' : ' sel'), onclick: () => { setTarget(null); dlgEl?.close(); } },
      h('span', { class: 'av sm allav' }, ic('users')),
      h('div', { class: 'pi' }, h('b', {}, t('everyone')), h('small', {}, t('online', { n: online }))));
    dlgList.replaceChildren(all, ...rows, ...(others.some((p) => p.info.uid !== me.uid) ? [] : [h('li', { class: 'none' }, t('noOneElse'))]));
  }

  function peopleDialog() {
    dlgList = h('ul', { class: 'people big' });
    const d = dialog('modal',
      h('div', { class: 'row between' }, h('h3', {}, t('onlineTitle')),
        h('button', { class: 'ibtn sm', type: 'button', title: t('close'), onclick: () => d.close() }, ic('x'))),
      dlgList);
    dlgEl = d;
    d.addEventListener('close', () => { dlgEl = null; dlgList = null; });
    paintPeopleDialog();
  }

  function setTarget(info, repaint = true) {
    target = info ? { uid: info.uid, name: info.name } : null;
    toChip.hidden = !target;
    toChip.replaceChildren(...(target ? [
      ic('lock'),
      h('span', {}, t('privateTo', { name: target.name })),
      h('button', { class: 'ibtn sm', type: 'button', title: t('everyone'), onclick: () => setTarget(null) }, ic('x'))] : []));
    ta.placeholder = target ? t('privateTo', { name: target.name }) : t('typeMessage');
    composer.classList.toggle('private', !!target);
    if (repaint) renderPeople();
  }

  function pickTarget(info) {
    setTarget(target?.uid === info.uid ? null : info);
    dlgEl?.close();
    root.classList.remove('open');
    if (target) ta.focus();
  }

  function renderBanner() {
    if (!call.incoming) { banner.hidden = true; return; }
    const names = [...call.members.values()].map((m) => m.name).join(', ');
    const hasVideo = [...call.members.values()].some((m) => m.video);
    banner.hidden = false;
    banner.replaceChildren(
      h('span', { class: 'live' }),
      h('div', { class: 'bt' }, h('b', {}, names), h('small', {}, hasVideo ? t('inVideoCall') : t('inAudioCall'))),
      h('button', { class: 'btn sm', onclick: () => startCall(false) }, ic('phone'), t('audio')),
      h('button', { class: 'btn sm primary', onclick: () => startCall(true) }, ic('video'), t('video')));
  }
  call.on('change', () => { renderBanner(); renderPeople(); });

  /* ---------- messages ---------- */
  function msgBody(m) {
    if (m.kind === 'image' && isSafeSrc(m.src, 'image')) {
      const img = h('img', { src: m.src, alt: t('photoAlt'), loading: 'lazy', width: m.w, height: m.h });
      const wrap = h('div', { class: isRoulette && m.from.uid !== me.uid ? 'imgwrap veil' : 'imgwrap' }, img);
      img.addEventListener('click', () => {
        if (wrap.classList.contains('veil')) return wrap.classList.remove('veil'); // pictures from strangers stay blurred until tapped
        dialog('lightbox', h('img', { src: m.src, alt: '' }));
      });
      return [wrap, m.text ? h('div', { class: 'txt' }, linkify(m.text)) : null];
    }
    if (m.kind === 'voice' && isSafeSrc(m.src, 'audio')) return voicePlayer(m);
    return h('div', { class: 'txt' }, linkify(m.text || ''));
  }

  function voicePlayer(m) {
    const audio = new Audio(m.src);
    audio.preload = 'metadata';
    const btn = h('button', { class: 'vplay', type: 'button' }, ic('play'));
    const fill = h('i');
    const dur = h('span', { class: 'vd' }, fmtDur(m.dur || 0));
    const bar = h('div', { class: 'vbar' }, fill);
    btn.onclick = () => {
      if (audio.paused) {
        document.querySelectorAll('.voice').forEach((v) => v._pause?.());
        audio.play().catch(() => toast(t('playFailed'), 'err'));
      } else audio.pause();
    };
    audio.onplay = () => btn.replaceChildren(ic('pause'));
    audio.onpause = () => btn.replaceChildren(ic('play'));
    audio.ontimeupdate = () => {
      const total = m.dur || audio.duration || 1;
      fill.style.width = `${Math.min(100, (audio.currentTime / total) * 100)}%`;
      dur.textContent = fmtDur(audio.paused && audio.currentTime === 0 ? total : audio.currentTime);
    };
    audio.onended = () => { fill.style.width = '0'; dur.textContent = fmtDur(m.dur || 0); btn.replaceChildren(ic('play')); };
    bar.onclick = (e) => {
      const r = bar.getBoundingClientRect();
      audio.currentTime = ((e.clientX - r.left) / r.width) * (m.dur || audio.duration || 0);
    };
    const el = h('div', { class: 'voice' }, btn, bar, dur);
    el._pause = () => audio.pause();
    return el;
  }

  function msgNode(m, prev) {
    const mine = m.from.uid === me.uid;
    const group = prev && prev.from.uid === m.from.uid && m.ts - prev.ts < 180000 && sameDay(m.ts, prev.ts);
    const frag = document.createDocumentFragment();
    if (!prev || !sameDay(m.ts, prev.ts)) frag.append(h('div', { class: 'day' }, h('span', {}, dayLabel(m.ts))));
    const tag = m.to ? (mine ? (names.has(m.to) ? t('privateTagTo', { name: names.get(m.to) }) : t('privateTag')) : t('privateTag')) : '';
    frag.append(h('div', { class: `msg ${mine ? 'mine' : ''} ${group ? 'grp' : ''} ${m.kind || 'text'} ${m.to ? 'private' : ''}`, 'data-id': m.id },
      !mine ? (group ? h('div', { class: 'av-sp' }) : avatar(m.from, 'sm')) : null,
      h('div', { class: 'col' },
        !mine && !group ? h('div', { class: 'author', style: { color: m.from.color } }, m.from.name) : null,
        m.to ? h('div', { class: 'ptag' }, ic('lock'), tag) : null,
        h('div', { class: 'bubble' }, msgBody(m), h('span', { class: 'meta' }, fmtTime(m.ts))))));
    return frag;
  }

  function renderFeed() {
    feed.replaceChildren();
    if (!messages.length) {
      feed.append(h('div', { class: 'empty' },
        h('div', { class: 'orb' }),
        kinetic(isRoulette ? t('rouletteTitle') : t('emptyTitle')),
        h('p', {}, isRoulette ? t('rouletteText') : t('emptyText')),
        isRoulette ? h('p', { class: 'hint' }, t('rouletteAge')) : null,
        isRoulette ? null : h('div', { class: 'eact' },
          h('button', { class: 'btn primary', type: 'button', onclick: () => connectDialog() }, ic('devices'), t('connectDevice')),
          h('button', { class: 'btn', type: 'button', onclick: () => { location.hash = 'roulette'; } }, ic('shuffle'), t('roulette')))));
      return;
    }
    messages.forEach((m, i) => feed.append(msgNode(m, messages[i - 1])));
    feed.scrollTop = feed.scrollHeight;
  }

  function addMessage(m, persist = true) {
    if (!m || !m.from || typeof m.ts !== 'number') return;
    if (messages.some((x) => x.id === m.id)) return;
    const last = messages[messages.length - 1];
    const near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 160;
    messages.push(m);
    if (persist && !isRoulette) saveMessage(m);
    if (last && m.ts < last.ts) {
      messages.sort((a, b) => a.ts - b.ts);
      renderFeed();
      return;
    }
    if (feed.querySelector('.empty')) feed.replaceChildren();
    feed.append(msgNode(m, last));
    if (near || m.from.uid === me.uid) feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
  }

  net.on('msg', (m) => {
    if (m.room !== room || !visible(m)) return;
    addMessage(m);
    if (document.hidden && m.from.uid !== me.uid) document.title = `● ${m.from.name} — ${TITLE}`;
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = TITLE; });

  function send(part) {
    const m = { id: uid(), room, ts: Date.now(), from: { uid: me.uid, name: me.name, color: me.color }, ...(target ? { to: target.uid } : {}), ...part };
    addMessage(m);
    net.broadcast({ t: 'msg', msg: m });
  }

  /* ---------- composer ---------- */
  let pending = [];
  function renderTray() {
    attachTray.hidden = !pending.length;
    attachTray.replaceChildren(...pending.map((p, i) =>
      h('div', { class: 'thumb' }, h('img', { src: p.src, alt: '' }),
        h('button', { type: 'button', class: 'x', onclick: () => { pending.splice(i, 1); renderTray(); } }, ic('x')))));
    syncSend();
  }

  async function addFiles(files) {
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      try { pending.push(await compressImage(f)); } catch { toast(t('imageFailed'), 'err'); }
    }
    renderTray();
  }
  fileInput.onchange = () => { addFiles([...fileInput.files]); fileInput.value = ''; };
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.some((f) => f.type.startsWith('image/'))) { e.preventDefault(); addFiles(files); }
  });
  main.addEventListener('dragover', (e) => e.preventDefault());
  main.addEventListener('drop', (e) => { e.preventDefault(); addFiles([...(e.dataTransfer?.files || [])]); });

  function onSubmit(e) {
    e.preventDefault();
    const text = ta.value.trim();
    if (pending.length) {
      pending.forEach((p, i) => send({ kind: 'image', src: p.src, w: p.w, h: p.h, text: i === 0 ? text : '' }));
      pending = [];
      renderTray();
    } else if (text) send({ kind: 'text', text });
    ta.value = '';
    autosize();
    syncSend();
  }

  const coarse = matchMedia('(pointer: coarse)').matches;
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !coarse) { e.preventDefault(); composer.requestSubmit(); }
  });
  function autosize() {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
    ta.style.overflowY = ta.scrollHeight > 140 ? 'auto' : 'hidden'; // scroll arrows only when the text really is taller
  }
  function syncSend() {
    composer.classList.toggle('has-text', !!(ta.value.trim() || pending.length));
  }
  ta.addEventListener('input', () => { autosize(); syncSend(); });

  /* voice message */
  let rec = null;
  let recTimer = 0;
  async function startRec() {
    if (rec) return;
    try {
      rec = new VoiceRecorder();
      await rec.start();
    } catch {
      rec = null;
      toast(t('micDenied'), 'err');
      return;
    }
    composerRow.hidden = true;
    recBar.hidden = false;
    recTimer = setInterval(() => {
      recTime.textContent = fmtDur(rec.elapsed);
      if (rec.elapsed >= 120) stopRec(true);
    }, 200);
  }
  async function stopRec(sendIt) {
    if (!rec) return;
    const r = rec;
    rec = null;
    clearInterval(recTimer);
    recBar.hidden = true;
    composerRow.hidden = false;
    recTime.textContent = '0:00';
    if (!sendIt) return r.cancel();
    const out = await r.stop();
    if (out.dur < 0.6) return toast(t('tooShort'));
    send({ kind: 'voice', src: out.src, dur: out.dur, mime: out.mime });
  }

  /* ---------- calls ---------- */
  async function startCall(video) {
    if (call.active) return callUI.expand();
    if (!navigator.mediaDevices?.getUserMedia) return toast(t('needHttps'), 'err');
    try { await call.join(video); } catch { toast(t('permissionDenied'), 'err'); }
  }

  /* ---------- actions ---------- */
  async function copyLink() {
    try { await navigator.clipboard.writeText(location.href); toast(t('linkCopied'), 'ok'); }
    catch { toast(location.href); }
  }
  function newRoom() { location.hash = roomId(); }
  async function wipe() {
    if (!confirm(t('wipeConfirm'))) return;
    await clearRoom(room);
    messages = [];
    renderFeed();
  }
  function toggleAccept() {
    const on = !call.acceptIncoming;
    call.setAccept(on);
    write(LS.accept, on);
    acceptSwitch.setAttribute('aria-checked', String(on));
    toast(t(on ? 'acceptOn' : 'acceptOff'));
  }
  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    write(LS.theme, next);
    renderPeople();
  }

  /* ---------- profile (name, gender, age) ---------- */
  function profileDialog(first = false) {
    let gender = me.gender || '';
    let color = me.color;
    const input = h('input', { type: 'text', maxlength: 24, value: first ? '' : me.name, placeholder: t('namePh'), autocomplete: 'nickname', 'aria-label': t('name') });
    const ageInput = h('input', { type: 'number', inputmode: 'numeric', min: AGE_MIN, max: AGE_MAX, value: me.age || '', placeholder: t('agePh'), 'aria-label': t('age') });
    const prev = avatar({ name: first ? me.name : me.name, color }, 'lg');
    const err = h('p', { class: 'err', role: 'alert' });

    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('gender') });
    const paintSeg = () => seg.replaceChildren(...GENDERS.map((g) =>
      h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(gender === g), class: gender === g ? 'sel' : '',
        onclick: () => { gender = g; paintSeg(); }
      }, t(g))));

    const sw = h('div', { class: 'swatches' });
    const palette = [me.color, ...[12, 48, 140, 190, 230, 280, 330].map((x) => `hsl(${x} 75% 58%)`)];
    const paint = () => {
      sw.replaceChildren(...palette.map((c) =>
        h('button', { type: 'button', class: c === color ? 'sel' : '', style: { background: c }, 'aria-label': 'color', onclick: () => { color = c; paint(); } })));
      prev.style.background = color;
      prev.textContent = initials(input.value || me.name);
    };
    input.addEventListener('input', paint);

    const langs = h('div', { class: 'seg small', role: 'radiogroup', 'aria-label': t('language') },
      ...LANGS.map((l) => h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(getLang() === l), class: getLang() === l ? 'sel' : '',
        onclick: () => switchLang(l)
      }, l.toUpperCase())));

    const save = () => {
      const name = input.value.trim();
      const age = Number(ageInput.value);
      if (!name) { err.textContent = t('errName'); return input.focus(); }
      if (!gender) { err.textContent = t('errGender'); return; }
      if (!Number.isInteger(age) || age < AGE_MIN || age > AGE_MAX) {
        err.textContent = t('errAge', { min: AGE_MIN, max: AGE_MAX });
        return ageInput.focus();
      }
      Object.assign(me, { name, color, gender, age });
      profile = { ...profile, name, color, gender, age };
      write(LS.profile, profile);
      net.updateMe();
      renderPeople();
      delete d.dataset.locked;
      d.close();
    };

    const d = dialog('modal',
      h('div', { class: 'row between' }, h('h3', {}, first ? t('welcome') : t('profile')), langs),
      h('p', { class: 'hint' }, t('profileHint')),
      h('div', { class: 'pf' }, prev, input),
      h('div', { class: 'field' }, h('label', {}, t('gender')), seg),
      h('div', { class: 'field' }, h('label', {}, t('age')), ageInput),
      sw, err,
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', type: 'button', onclick: save }, first ? t('continue') : t('save'))));
    if (first) d.dataset.locked = '1';
    d.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
    paintSeg();
    paint();
    input.focus();
  }

  /* ---------- connect another device (8-character code) ---------- */
  function connectDialog() {
    let session = null;
    let entry = null;
    let connected = false;
    let tick = 0;
    const statusEl = h('p', { class: 'cstatus', role: 'status' });

    const watch = () => {
      const off = net.on('roster', () => {
        if (entry?.peer?.dcOpen) {
          connected = true;
          off();
          d.close();
        }
      });
      d.addEventListener('close', off, { once: true });
    };

    /* A: create a code */
    const codeBox = h('div', { class: 'codebox', 'aria-live': 'polite' });
    const timerEl = h('small', { class: 'hint' });
    const hostWrap = h('div', { hidden: true },
      h('label', {}, t('step1')), codeBox,
      h('div', { class: 'row between' }, timerEl,
        h('button', { class: 'btn sm', type: 'button', onclick: async () => {
          try { await navigator.clipboard.writeText(session.code); toast(t('copied'), 'ok'); } catch { /* clipboard blocked */ }
        } }, ic('copy'), t('copy'))));
    const genBtn = h('button', { class: 'btn primary wide', type: 'button' }, t('genInvite'));
    const resetHost = () => {
      clearInterval(tick);
      hostWrap.hidden = true;
      genBtn.hidden = false;
      genBtn.disabled = false;
      genBtn.textContent = t('genInvite');
    };
    genBtn.onclick = async () => {
      genBtn.disabled = true;
      genBtn.textContent = t('generating');
      statusEl.textContent = '';
      try {
        session = await net.hostInvite();
      } catch {
        resetHost();
        statusEl.textContent = t('netFail');
        return;
      }
      entry = session.entry;
      codeBox.textContent = session.code;
      hostWrap.hidden = false;
      genBtn.hidden = true;
      statusEl.textContent = t('waitJoin');
      const upd = () => { timerEl.textContent = t('expiresIn', { time: fmtDur((session.expiresAt - Date.now()) / 1000) }); };
      upd();
      tick = setInterval(upd, 1000);
      watch();
      session.wait.then((ok) => {
        if (ok || connected || !d.isConnected) return;
        resetHost();
        statusEl.textContent = t('expired');
      });
    };
    const panelA = h('div', { class: 'panel' }, genBtn, hostWrap);

    /* B: enter a code */
    const codeIn = h('input', {
      type: 'text', class: 'codeinput', maxlength: 8, placeholder: t('codePh'), autocomplete: 'off',
      autocapitalize: 'characters', spellcheck: 'false', inputmode: 'text', 'aria-label': t('enterCode')
    });
    codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    const joinBtn = h('button', { class: 'btn primary wide', type: 'button' }, t('joinBtn'));
    joinBtn.onclick = async () => {
      if (codeIn.value.length !== 8) { statusEl.textContent = t('enterCode'); return codeIn.focus(); }
      joinBtn.disabled = true;
      statusEl.textContent = t('connecting');
      try {
        ({ entry } = await net.joinInvite(codeIn.value));
        watch();
      } catch (err) {
        statusEl.textContent = [400, 404, 409].includes(err?.status) ? t('codeNotFound') : t('netFail');
      } finally {
        joinBtn.disabled = false;
      }
    };
    codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinBtn.click(); });
    const panelB = h('div', { class: 'panel', hidden: true }, h('label', {}, t('enterCode')), codeIn, joinBtn);

    const tabA = h('button', { class: 'tab sel', type: 'button', onclick: () => sel(true) }, t('tabCreate'));
    const tabB = h('button', { class: 'tab', type: 'button', onclick: () => sel(false) }, t('tabJoin'));
    const sel = (a) => {
      tabA.classList.toggle('sel', a); tabB.classList.toggle('sel', !a);
      panelA.hidden = !a; panelB.hidden = a;
      statusEl.textContent = '';
      if (!a) codeIn.focus();
    };

    const d = dialog('modal',
      h('div', { class: 'row between' }, h('h3', {}, t('connectTitle')),
        h('button', { class: 'ibtn', title: t('cancel'), onclick: () => d.close() }, ic('x'))),
      h('p', { class: 'hint' }, t('connectHint')),
      h('div', { class: 'tabs' }, tabA, tabB), panelA, panelB, statusEl);
    d.addEventListener('close', () => {
      clearInterval(tick);
      if (!connected) session?.cancel();
    }, { once: true });
  }

  /* ---------- approving another device ---------- */
  net.on('approve', (entry, code) => {
    if (!code) return net.reject(entry);
    let done = false;
    const off = net.on('roster', () => {
      if (!net.entries.has(entry.info.id)) { done = true; off(); d.close(); }
    });
    const finish = (ok) => {
      if (done) return;
      done = true;
      off();
      if (ok) net.approve(entry); else net.reject(entry);
      d.close();
    };
    const d = dialog('modal',
      h('h3', {}, t('approveTitle')),
      h('p', { class: 'hint' }, t('approveText', { name: entry.info.name })),
      h('div', { class: 'codebox' }, code),
      h('div', { class: 'row end' },
        h('button', { class: 'btn', type: 'button', onclick: () => finish(false) }, t('block')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => finish(true) }, t('allow'))));
    d.dataset.locked = '1';
    d.addEventListener('keydown', (e) => { if (e.key === 'Escape') finish(false); });
    d.addEventListener('close', () => finish(false), { once: true });
  });
  net.on('peer-active', (entry) => { if (!isRoulette) toast(t('connected', { name: entry.info.name }), 'ok'); });
  net.on('declined', () => toast(t('declined'), 'err'));

  /* ---------- start ---------- */
  renderFeed();
  renderPeople();
  if (roulette) renderRoulette();
  renderBanner();
  syncSend();
  if (needsOnboarding) profileDialog(true);
}
