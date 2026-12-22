/**
 * Phone <-> backdrop link for the "Mineral Scan" scene (WebRTC through PeerJS).
 *
 *   phone  (scanner.html)  = ScanSender    sends its canvas stream (IR picture + HUD) + small data messages
 *   backdrop (stage.html)  = ScanReceiver  owns a fixed PeerJS id derived from the room code, answers the call
 *
 * The receiver lives as long as the backdrop page does (not only while the scene is on screen), so
 * leaving the scene and coming back never needs a new pairing. Both sides retry by themselves
 * (broker lost, phone asleep, network blip, page reload) — nothing has to be pressed again.
 *
 * Signalling goes through the free public PeerJS broker (0.peerjs.com); PeerJS' default ICE list
 * already holds a public STUN and TURN relay. Only the room code travels through the broker.
 */
import { Peer } from 'peerjs';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
export const ROOM_LEN = 6;
export const peerIdFor = (room) => `minde-scan-${room}`;
export const normRoom = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_LEN);
export function newRoom() {
  const a = new Uint8Array(ROOM_LEN);
  crypto.getRandomValues(a);
  return [...a].map((n) => ALPHABET[n % ALPHABET.length]).join('');
}

const RETRY_MS = 2000;

/** status callback payload: { state: 'idle'|'broker'|'waiting'|'live'|'lost', live: boolean, detail } */
function makeStatus(cb) {
  let last = '';
  return (state, detail = '') => {
    const key = `${state}|${detail}`;
    if (key === last) return;
    last = key;
    cb?.({ state, live: state === 'live', detail });
  };
}

/**
 * Watch a peer connection and call `dead()` when it will not recover on its own: 'failed' / 'closed' at once,
 * 'disconnected' (often a blip on Wi-Fi) only if it is still down after a few seconds.
 */
function watchIce(pc, dead, alive) {
  if (!pc) return;
  let t = 0;
  pc.addEventListener('iceconnectionstatechange', () => {
    const s = pc.iceConnectionState;
    clearTimeout(t);
    if (s === 'connected' || s === 'completed') alive?.();
    else if (s === 'failed' || s === 'closed') dead();
    else if (s === 'disconnected') t = setTimeout(() => pc.iceConnectionState === 'disconnected' && dead(), 5000);
  });
}

export class ScanReceiver {
  /**
   * @param {string} room
   * @param {{onStream:(s:MediaStream|null)=>void, onData:(m:any)=>void, onStatus:(s:any)=>void}} h
   */
  constructor(room, h) {
    this.room = room;
    this.h = h;
    this.status = makeStatus(h.onStatus);
    this.peer = null;
    this.call = null;
    this.conn = null;
    this.timer = 0;
    this.dead = false;
    this.start();
  }

  start() {
    if (this.dead) return;
    this.status('broker', 'connecting to the PeerJS broker');
    const peer = new Peer(peerIdFor(this.room));
    this.peer = peer;
    peer.on('open', () => this.status(this.call ? 'live' : 'waiting'));
    peer.on('disconnected', () => {
      // lost the broker: an existing call keeps running; re-register so a new phone can still find us
      if (this.dead || this.peer !== peer) return;
      if (!this.call) this.status('broker', 'broker lost - reconnecting');
      setTimeout(() => !this.dead && this.peer === peer && !peer.destroyed && peer.reconnect(), RETRY_MS);
    });
    peer.on('close', () => this.restart());
    peer.on('error', (e) => {
      // 'unavailable-id' = our id is still held by the previous page / session: wait until the broker frees it
      if (e?.type === 'peer-unavailable') return;
      this.status('broker', e?.type || 'error');
      this.restart();
    });
    peer.on('connection', (conn) => {
      this.conn?.close?.();
      this.conn = conn;
      conn.on('data', (m) => this.h.onData?.(m));
      conn.on('close', () => this.conn === conn && (this.conn = null));
    });
    peer.on('call', (call) => {
      const old = this.call;
      this.call = call;
      call.answer(); // receive only
      call.on('stream', (stream) => {
        if (this.call !== call) return;
        this.h.onStream?.(stream);
        this.status('live');
        watchIce(call.peerConnection, () => this.lost(call));
      });
      call.on('close', () => this.lost(call));
      call.on('error', () => this.lost(call));
      if (old && old !== call) old.close();
    });
  }

  lost(call) {
    if (this.call !== call) return;
    this.call = null;
    this.h.onStream?.(null);
    this.status('lost', 'phone disconnected - waiting for it to come back');
    // stay registered: the phone redials by itself
    setTimeout(() => !this.call && !this.dead && this.status(this.peer?.open ? 'waiting' : 'broker'), 1500);
  }

  restart() {
    if (this.dead) return;
    clearTimeout(this.timer);
    try {
      this.peer?.destroy();
    } catch {
      /* already gone */
    }
    this.peer = null;
    this.timer = setTimeout(() => this.start(), 3000);
  }

  stop() {
    this.dead = true;
    clearTimeout(this.timer);
    try {
      this.call?.close();
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
    this.h.onStream?.(null);
    this.status('idle');
  }
}

export class ScanSender {
  /**
   * @param {string} room
   * @param {MediaStream} stream canvas stream to send
   * @param {{onStatus:(s:any)=>void}} h
   */
  constructor(room, stream, h) {
    this.room = room;
    this.stream = stream;
    this.status = makeStatus(h.onStatus);
    this.peer = null;
    this.call = null;
    this.conn = null;
    this.timer = 0;
    this.dead = false;
    this.last = null; // last data message, re-sent whenever the data channel (re)opens
    this.start();
  }

  start() {
    if (this.dead) return;
    this.status('broker', 'connecting');
    const peer = new Peer();
    this.peer = peer;
    peer.on('open', () => this.dial());
    peer.on('disconnected', () => setTimeout(() => !this.dead && this.peer === peer && !peer.destroyed && peer.reconnect(), RETRY_MS));
    peer.on('close', () => this.restart());
    peer.on('error', (e) => {
      if (e?.type === 'peer-unavailable') {
        this.status('searching', 'looking for the stage computer'); // backdrop not open yet: keep trying
        this.later('peer-unavailable');
      } else {
        this.status('broker', e?.type || 'error');
        if (['network', 'server-error', 'socket-error', 'socket-closed', 'unavailable-id', 'browser-incompatible'].includes(e?.type) || !peer.open) this.restart();
      }
    });
  }

  dial() {
    if (this.dead || !this.peer?.open) return;
    this.drop();
    const id = peerIdFor(this.room);
    this.status('searching', 'looking for the stage computer');
    const conn = this.peer.connect(id, { reliable: true });
    this.conn = conn;
    conn.on('open', () => this.last && conn.send(this.last));
    conn.on('close', () => this.conn === conn && this.later('conn closed'));
    const call = this.peer.call(id, this.stream);
    this.call = call;
    call.on('close', () => this.call === call && this.later('call closed'));
    call.on('error', () => this.call === call && this.later('call error'));
    watchIce(
      call.peerConnection,
      () => this.call === call && this.later('ice dead'),
      () => this.call === call && this.status('live'),
    );
    // a call nobody answers (stage page not there yet) never errors on some browsers: give up after a while and redial
    clearTimeout(this.giveUp);
    this.giveUp = setTimeout(() => this.call === call && !this.isLive() && this.later('no answer'), 20000);
  }

  isLive() {
    const s = this.call?.peerConnection?.iceConnectionState;
    return s === 'connected' || s === 'completed';
  }

  drop() {
    try {
      this.call?.close();
      this.conn?.close();
    } catch {
      /* ignore */
    }
    this.call = null;
    this.conn = null;
  }

  later(why = '') {
    (this.trace ||= []).push(`${Math.round(performance.now())} ${why}`);
    if (this.dead || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = 0;
      if (this.peer?.open) this.dial();
      else this.restart();
    }, RETRY_MS);
  }

  restart() {
    if (this.dead) return;
    clearTimeout(this.timer);
    this.timer = 0;
    this.drop();
    try {
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
    this.peer = null;
    this.timer = setTimeout(() => {
      this.timer = 0;
      this.start();
    }, 2500);
  }

  send(msg) {
    this.last = msg;
    if (this.conn?.open) this.conn.send(msg);
  }

  stop() {
    this.dead = true;
    clearTimeout(this.timer);
    clearTimeout(this.giveUp);
    this.drop();
    try {
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
    this.status('idle');
  }
}
