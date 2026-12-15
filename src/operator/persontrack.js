/**
 * Person identity for the person spotlight (round 8): keeps the SAME spotlight on the SAME person
 * by nearest-match tracking (predicted position + size), not by MediaPipe's detection order, so
 * two people never swap lights. Lost people are held (glued) for `holdMs`, then dropped.
 * Pure logic (no MediaPipe / DOM): unit-testable with synthetic detections.
 *
 * update(people, now) with people = [{ u, v, w, h, ... }] (camera coords, box size)
 *   -> tracks [{ id, n (1|2 label), u, v, w, h, lost, seenAt, ...latest detection fields }]
 */
export class PersonTracker {
  constructor({ holdMs = 800, max = 2 } = {}) {
    this.holdMs = holdMs;
    this.max = max;
    this.tracks = [];
    this.nextId = 1;
  }

  reset() {
    this.tracks = [];
  }

  update(people, now) {
    const T = this.tracks;
    // all pair costs, greedy cheapest-first
    const pairs = [];
    T.forEach((t, ti) => {
      const dt = Math.max(0, (now - t.seenAt) / 1000);
      const k = Math.min(dt, 0.25);
      const pu = t.u + t.vu * k;
      const pv = t.v + t.vv * k;
      const reach = Math.min(0.5, 0.18 + 1.2 * dt);
      people.forEach((p, pi) => {
        const d = Math.min(Math.hypot(p.u - pu, p.v - pv), Math.hypot(p.u - t.u, p.v - t.v));
        const cost = d + 0.4 * Math.abs(p.h - t.h);
        if (d <= reach) pairs.push({ ti, pi, cost });
      });
    });
    pairs.sort((a, b) => a.cost - b.cost);
    const usedT = new Set();
    const usedP = new Set();
    for (const { ti, pi } of pairs) {
      if (usedT.has(ti) || usedP.has(pi)) continue;
      usedT.add(ti);
      usedP.add(pi);
      const t = T[ti];
      const p = people[pi];
      const dt = Math.max(1e-3, (now - t.seenAt) / 1000);
      t.vu = t.vu * 0.5 + ((p.u - t.u) / dt) * 0.5;
      t.vv = t.vv * 0.5 + ((p.v - t.v) / dt) * 0.5;
      Object.assign(t, p, { seenAt: now, lost: false });
    }
    // lost tracks: keep (glued) until hold expires
    this.tracks = T.filter((t, ti) => {
      if (usedT.has(ti)) return true;
      t.lost = true;
      return now - t.seenAt < this.holdMs;
    });
    // new people -> new tracks (up to max), label 1 / 2 = first free
    people.forEach((p, pi) => {
      if (usedP.has(pi) || this.tracks.length >= this.max) return;
      const taken = new Set(this.tracks.map((t) => t.n));
      let n = 1;
      while (taken.has(n)) n++;
      this.tracks.push({ ...p, id: this.nextId++, n, vu: 0, vv: 0, seenAt: now, lost: false });
    });
    return this.tracks;
  }
}
