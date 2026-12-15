/**
 * Lock-on single-hand tracking (scenes with hands = 1, e.g. the flashlight scene 3).
 *
 * MediaPipe runs with numHands = 2 and THIS class picks the hand in software:
 *   - acquire: lock onto one hand (prefer the one near the last lost position if it comes back
 *     quickly, otherwise the raised hand when several appear together, otherwise the most
 *     confident). A candidate must be seen ACQUIRE_FRAMES detections in a row (no one-frame ghosts).
 *   - track:   every detection, match the locked hand to the candidate nearest its predicted
 *     position (last position + damped velocity), same handedness label preferred, max jump
 *     growing with the time since it was last seen. Every other hand is ignored completely.
 *   - lost:    no match -> keep the lock (and the torch glued at the last spot) for `holdMs`;
 *     only after that the lock is released and the next hand can be acquired. While lost, the
 *     OTHER hands that were already being ignored stay ignored (they are tracked too, so the
 *     growing match radius can't grab them).
 *
 * Pure logic (no MediaPipe, no DOM) so it can be unit-tested with synthetic detections.
 * Candidate: { u, v, s?, label?, raise?, li? }   raw camera coords 0..1; raise = smaller is higher
 */
export const LOCK_DEFAULTS = {
  holdMs: 800, // lost time before release (camera.js: max(calibration hold, 600 ms))
  baseJump: 0.12, // max match distance right after a detection (camera units)
  jumpPerSec: 1.6, // + this much per second since the hand was last seen
  maxJump: 0.45,
  labelPenalty: 0.06, // a different handedness label costs this much extra distance
  acquireFrames: 2,
  acquireDist: 0.08, // a pending candidate must stay within this to count as the same
  returnMs: 1500, // after a release: a hand reappearing near the old spot within this time wins
  returnDist: 0.25,
  raiseMargin: 0.05, // acquisition: "raised" must be this much higher than the others to win
};

let nextTrackId = 1;

export class HandLock {
  constructor(opts = {}) {
    this.o = { ...LOCK_DEFAULTS, ...opts };
    this.reset();
  }

  reset() {
    this.track = null; // { id, u, v, vu, vv, label, seenAt, s, open }
    this.pend = null; // acquisition candidate { u, v, n, label }
    this.released = null; // { u, v, t } last released position
    this.state = 'none'; // none | acquiring | locked | lost
    this.index = -1; // index of the locked candidate in the last update (-1 if none)
    this.others = []; // ignored hands of recent detections [{ u, v, t }]
  }

  /** current lock position (for hints / overlays), or null */
  get pos() {
    return this.track ? { u: this.track.u, v: this.track.v } : null;
  }

  /**
   * Feed one detection result. Returns the locked candidate (or null when none / lost).
   * `hint` (optional {u, v}) biases ACQUISITION towards a position (e.g. the torch lock of another model).
   */
  update(cands, now, hint = null) {
    const o = this.o;
    this.index = -1;
    const T = this.track;
    if (T) {
      const dtS = Math.max(0, (now - T.seenAt) / 1000);
      // damped constant-velocity prediction (keeps hands from swapping when they cross)
      const k = Math.min(dtS, 0.25);
      const pu = T.u + T.vu * k;
      const pv = T.v + T.vv * k;
      const reach = Math.min(o.maxJump, o.baseJump + o.jumpPerSec * dtS);
      let best = -1;
      let bc = Infinity;
      const others = this.others.filter((x) => now - x.t < o.holdMs + 200);
      cands.forEach((c, i) => {
        const d = Math.min(Math.hypot(c.u - pu, c.v - pv), Math.hypot(c.u - T.u, c.v - T.v));
        if (d > reach) return;
        // while the lock is lost: a hand continuing an already-ignored hand is not ours
        if (dtS > 0.05 && others.some((x) => Math.hypot(c.u - x.u, c.v - x.v) < Math.min(d, o.baseJump + o.jumpPerSec * ((now - x.t) / 1000)))) return;
        const cost = d + (T.label && c.label && c.label !== T.label ? o.labelPenalty : 0);
        if (cost < bc) {
          bc = cost;
          best = i;
        }
      });
      if (best >= 0) {
        const c = cands[best];
        const dt = Math.max(1e-3, (now - T.seenAt) / 1000);
        const a = 0.5; // velocity smoothing
        T.vu = T.vu * (1 - a) + ((c.u - T.u) / dt) * a;
        T.vv = T.vv * (1 - a) + ((c.v - T.v) / dt) * a;
        T.u = c.u;
        T.v = c.v;
        T.seenAt = now;
        T.s = c.s;
        T.open = c.open;
        if (c.label) T.label = c.label;
        this.state = 'locked';
        this.index = best;
        this.others = cands.filter((x, i) => i !== best).map((x) => ({ u: x.u, v: x.v, t: now }));
        return c;
      }
      if (now - T.seenAt < o.holdMs) {
        this.state = 'lost';
        // keep following the ignored hands (match each old one to its nearest new candidate)
        const next = cands.map((x) => ({ u: x.u, v: x.v, t: now }));
        for (const x of others) if (!next.some((n) => Math.hypot(n.u - x.u, n.v - x.v) < o.baseJump + o.jumpPerSec * ((now - x.t) / 1000))) next.push(x);
        this.others = next;
        return null;
      }
      this.others = [];
      // lost for longer than hold -> release, then try to acquire from this same frame
      this.released = { u: T.u, v: T.v, t: now };
      this.track = null;
      this.pend = null;
    }
    return this.acquire(cands, now, hint);
  }

  acquire(cands, now, hint) {
    const o = this.o;
    if (!cands.length) {
      this.pend = null;
      this.state = 'none';
      return null;
    }
    const pick = this.choose(cands, now, hint);
    const c = cands[pick];
    const P = this.pend;
    if (P && Math.hypot(c.u - P.u, c.v - P.v) < o.acquireDist + o.jumpPerSec * Math.min(0.2, (now - P.t) / 1000)) P.n++;
    else this.pend = { n: 1 };
    Object.assign(this.pend, { u: c.u, v: c.v, t: now, label: c.label });
    if (this.pend.n < o.acquireFrames) {
      this.state = 'acquiring';
      return null;
    }
    this.track = { id: nextTrackId++, u: c.u, v: c.v, vu: 0, vv: 0, label: c.label || '', seenAt: now, s: c.s, open: c.open };
    this.pend = null;
    this.released = null;
    this.state = 'locked';
    this.index = pick;
    return c;
  }

  /** acquisition preference: pending candidate > hint / quick return > raised hand > most confident */
  choose(cands, now, hint) {
    const o = this.o;
    const nearest = (p, maxD) => {
      let best = -1;
      let bd = maxD;
      cands.forEach((c, i) => {
        const d = Math.hypot(c.u - p.u, c.v - p.v);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      return best;
    };
    if (this.pend) {
      const i = nearest(this.pend, o.acquireDist * 2);
      if (i >= 0) return i;
    }
    if (hint) {
      const i = nearest(hint, o.returnDist);
      if (i >= 0) return i;
    }
    if (this.released && now - this.released.t < o.returnMs) {
      const i = nearest(this.released, o.returnDist);
      if (i >= 0) return i;
    }
    if (cands.length > 1 && cands.every((c) => typeof c.raise === 'number')) {
      const order = cands.map((c, i) => i).sort((a, b) => cands[a].raise - cands[b].raise);
      if (cands[order[1]].raise - cands[order[0]].raise > o.raiseMargin) return order[0];
    }
    let best = 0;
    cands.forEach((c, i) => {
      if ((c.s ?? 0) > (cands[best].s ?? 0)) best = i;
    });
    return best;
  }

  /** small snapshot for the CAM overlay */
  snapshot(now) {
    const T = this.track;
    return {
      state: this.state,
      index: this.index,
      id: T?.id || 0,
      u: T?.u,
      v: T?.v,
      lostFor: T && this.state === 'lost' ? now - T.seenAt : 0,
      holdMs: this.o.holdMs,
    };
  }
}
