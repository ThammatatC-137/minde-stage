import { scoped, relayTakeover, relayRelease, randomId } from '../shared/protocol.js';

/**
 * ONE active operator page (round 7).
 *
 * Same browser: a localStorage lock { id, ts, act } refreshed every second + a BroadcastChannel for
 * instant takeover. A page that loads while another page holds a FRESH lock becomes STANDBY: it
 * posts nothing, plays nothing, runs no camera and fires nothing until the operator presses
 * "Take over". The page id lives in sessionStorage, so reloading the active tab keeps control;
 * a lock that is stale (tab crashed / closed) is taken silently on load.
 * Other browsers / machines: the relay server accepts posts only from its owner (409 -> standby).
 *
 * Events: 'change' { active, reason, initial }
 */
const LOCK_KEY = scoped('minde-stage:operator-lock');
const ID_KEY = scoped('minde-stage:operator-id');
const REFRESH_MS = 1000;
const FRESH_MS = 3500; // a lock refreshed this recently belongs to a live page
const PROBE_MS = 500; // older lock: wait this long for the holder to answer before taking it

export class OperatorLock extends EventTarget {
  constructor() {
    super();
    let id = '';
    try {
      id = sessionStorage.getItem(ID_KEY) || '';
      if (!id) sessionStorage.setItem(ID_KEY, (id = `op-${randomId()}${randomId()}`));
    } catch {
      id = `op-${randomId()}${randomId()}`;
    }
    this.id = id;
    this.active = false;
    this.reason = ''; // standby reason: 'tab' (another tab in this browser) | 'server' (another browser / machine)
    this.other = null; // who holds control
    this.actAt = 0; // when this page became active (outputs follow the newest activation)

    this.bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(scoped('minde-stage:operator-lock')) : null;
    if (this.bc) {
      this.bc.onmessage = (e) => {
        const m = e.data;
        if (!m || m.id === this.id) return;
        if (m.type === 'takeover' && this.active) this.setStandby('tab', { id: m.id });
        // a page deciding whether an old-looking lock is still alive
        else if (m.type === 'ping' && this.active) this.bc.postMessage({ type: 'pong', id: this.id, act: this.actAt });
        else if (m.type === 'pong' && this.probing) {
          this.probing = false;
          this.other = { id: m.id };
        }
      };
    }
    const cur = this.read();
    if (!cur || cur.id === this.id) this.setActive(true); // free, or this same tab reloading
    else if (Date.now() - cur.ts < FRESH_MS) this.setStandby('tab', cur, true);
    else {
      // old timestamp: the holder crashed / closed — or it is a live tab whose timers the browser
      // throttles (hidden window). Ask it; take control only if nobody answers.
      this.setStandby('tab', cur, true);
      this.probing = !!this.bc;
      this.bc?.postMessage({ type: 'ping', id: this.id });
      setTimeout(() => {
        if (this.probing || !this.bc) {
          this.probing = false;
          this.setActive(false);
        }
      }, PROBE_MS);
    }

    setInterval(() => this.beat(), REFRESH_MS);
    window.addEventListener('storage', (e) => e.key === LOCK_KEY && this.check());
    // closing / reloading the active tab frees the lock at once (a reload re-takes it with the same id)
    window.addEventListener('pagehide', () => {
      if (!this.active) return;
      if (this.read()?.id === this.id) localStorage.removeItem(LOCK_KEY);
      relayRelease(this.id);
    });
  }

  read() {
    try {
      return JSON.parse(localStorage.getItem(LOCK_KEY) || 'null');
    } catch {
      return null;
    }
  }

  write() {
    try {
      localStorage.setItem(LOCK_KEY, JSON.stringify({ id: this.id, ts: Date.now(), act: this.actAt }));
    } catch {
      /* storage disabled: BroadcastChannel + server owner still apply */
    }
  }

  beat() {
    if (!this.active) return;
    this.check();
    if (this.active) this.write();
  }

  /** another tab took the lock after we did (missed BroadcastChannel message, timers throttled) */
  check() {
    const cur = this.read();
    if (this.active && cur && cur.id !== this.id && (cur.act || 0) > this.actAt && Date.now() - cur.ts < FRESH_MS) this.setStandby('tab', cur);
  }

  setActive(initial = false) {
    this.active = true;
    this.reason = '';
    this.other = null;
    this.actAt = Date.now();
    this.write();
    if (!initial) this.bc?.postMessage({ type: 'takeover', id: this.id });
    this.dispatchEvent(new CustomEvent('change', { detail: { active: true, initial } }));
  }

  setStandby(reason, other = null, initial = false) {
    const was = this.active;
    this.active = false;
    this.reason = reason;
    this.other = other;
    if (was || initial) this.dispatchEvent(new CustomEvent('change', { detail: { active: false, reason, initial } }));
  }

  /** relay server answered 409: another operator (other browser / machine) owns the server */
  serverRejected(info) {
    if (this.active) this.setStandby('server', info?.owner || null);
  }

  /** "ใช้หน้านี้เป็นหน้าหลัก" — make this page the active operator (tabs AND relay server) */
  async takeOver() {
    const ok = await relayTakeover(this.id);
    this.setActive(false);
    return ok;
  }
}
