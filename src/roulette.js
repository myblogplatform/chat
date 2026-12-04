import { Emitter } from './lib/utils.js';

const POLL_MS = 6000; // a waiting person looks again, in case someone arrived after them
const SETTLE_MS = 25000; // time allowed for a match to turn into an open chat
const LISTING_MS = 60000; // a waiting person puts themselves up again this often (a listing that was taken but never answered must not hang around)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Chat roulette: find a random person, optionally only girls or only boys.
 * Under-18s and adults are never matched with each other (also double-checked here).
 * The matching service only hands out a connection code; the chat itself is direct.
 */
export class Roulette extends Emitter {
  constructor(net, me) {
    super();
    this.net = net;
    this.me = me;
    this.state = 'idle'; // idle | searching | chatting
    this.want = 'any'; // any | female | male
    this.partner = null;
    this.run = 0; // every start/stop gets a new number, so an old search knows it must give up
    this.host = null;
  }

  get seeker() {
    return { gender: this.me.gender, want: this.want, adult: this.me.age >= 18 };
  }

  set(state) {
    this.state = state;
    this.emit('change');
  }

  /** Look for someone (again). Ends any current chat. */
  async start(want = this.want) {
    this.want = want;
    this.halt();
    const run = this.run;
    this.set('searching');
    let failures = 0;
    while (run === this.run) {
      let entry = null;
      try {
        entry = await this.attempt(run);
        failures = 0;
      } catch {
        if (run === this.run && ++failures === 3) this.emit('trouble');
        await sleep(2500);
      }
      if (run !== this.run) {
        if (entry) this.net.drop(entry.info.id);
        return;
      }
      if (!entry) { await sleep(400); continue; }
      if (!this.fits(entry.info)) { this.net.drop(entry.info.id); continue; }
      this.partner = entry;
      this.set('chatting');
      this.emit('matched', entry);
      await this.gone(entry);
      if (run !== this.run) return;
      this.partner = null;
      this.emit('left', entry.info);
      this.set('searching');
    }
  }

  next() { return this.start(); }

  stop() {
    this.halt();
    this.set('idle');
  }

  /** Change who we want to meet. While searching it restarts the search; in a chat it applies to the next one. */
  setWant(want) {
    this.want = want;
    if (this.state === 'searching') this.start(want);
    else this.emit('change');
  }

  halt() {
    this.run++;
    this.host?.cancel();
    this.host = null;
    if (this.partner) this.net.drop(this.partner.info.id);
    this.partner = null;
  }

  fits(info) {
    if (this.want !== 'any' && info.gender !== this.want) return false;
    return !!info.age && (info.age >= 18) === (this.me.age >= 18);
  }

  async attempt(run) {
    const seeker = this.seeker;
    const code = await this.net.findRoulette(seeker);
    if (run !== this.run) return null;
    if (code) {
      const joined = await this.join(code);
      if (joined) return joined;
    }
    // nobody suitable is waiting: wait here, so the next person can find us
    const host = await this.net.hostInvite({ auto: true, roulette: seeker });
    if (run !== this.run) { host.cancel(); return null; }
    this.host = host;
    let over = false;
    const poll = (async () => {
      while (!over && run === this.run) {
        await sleep(POLL_MS);
        if (over || run !== this.run) break;
        try {
          const c = await this.net.findRoulette(seeker, host.code);
          if (c) return c;
        } catch { /* try again */ }
      }
      return null;
    })();
    const first = await Promise.race([host.wait.then((ok) => ({ ok })), poll.then((c) => ({ c })), sleep(LISTING_MS).then(() => ({ refresh: true }))]);
    over = true;
    if (this.host === host) this.host = null;
    if (first.c) { // someone else was waiting too: go to them and take our own listing down
      host.cancel();
      return run === this.run ? this.join(first.c) : null;
    }
    if (!first.ok) { host.cancel(); return null; } // listing expired, was refreshed, or the search stopped
    return this.settle(host.entry);
  }

  async join(code) {
    try {
      const { entry } = await this.net.joinInvite(code, { auto: true });
      return await this.settle(entry);
    } catch {
      return null; // taken by someone else first, or expired
    }
  }

  /** Resolves with the entry once the other side is connected and has told us who they are. */
  settle(entry) {
    return new Promise((resolve) => {
      const offs = [];
      let ended = false;
      const finish = (ok) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        offs.forEach((off) => off());
        if (!ok) this.net.drop(entry.info.id);
        resolve(ok ? entry : null);
      };
      const check = () => { if (entry.active && entry.info.age) finish(true); };
      const timer = setTimeout(() => finish(false), SETTLE_MS);
      offs.push(
        this.net.on('roster', check),
        this.net.on('peer-active', check),
        this.net.on('peer-left', (id) => { if (id === entry.info.id) finish(false); }));
      check();
    });
  }

  gone(entry) {
    return new Promise((resolve) => {
      if (!this.net.entries.has(entry.info.id)) return resolve();
      const off = this.net.on('peer-left', (id) => { if (id === entry.info.id) { off(); resolve(); } });
    });
  }
}
