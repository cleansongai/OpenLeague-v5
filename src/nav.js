// Built from src/nav.ts (GPL-3.0). Edit the .ts source, not this file.
const CELL = 200;
const STEP = 95, HALF_CAR = 60, BIN = 400, MAX_NODES = 9e3;
class Nav {
  nodes = [];
  t;
  bins = /* @__PURE__ */ new Map();
  at = /* @__PURE__ */ new Map();
  stamp;
  pass = 0;
  stadium;
  /** Triangles from this index on are lava: they block the way and can't be stood on. */
  lavaFrom;
  constructor(tris, stadium, seeds, lavaFrom = Infinity) {
    this.lavaFrom = lavaFrom;
    this.t = tris;
    this.stadium = stadium;
    this.stamp = new Uint32Array(tris.length / 9);
    for (let i = 0; i < tris.length / 9; i++) {
      const o = i * 9, x0 = Math.min(tris[o], tris[o + 3], tris[o + 6]), x1 = Math.max(tris[o], tris[o + 3], tris[o + 6]), y0 = Math.min(tris[o + 1], tris[o + 4], tris[o + 7]), y1 = Math.max(tris[o + 1], tris[o + 4], tris[o + 7]);
      for (let a = Math.floor(x0 / BIN); a <= Math.floor(x1 / BIN); a++) for (let b = Math.floor(y0 / BIN); b <= Math.floor(y1 / BIN); b++) {
        const k = this.key(a, b);
        let l = this.bins.get(k);
        if (!l) this.bins.set(k, l = []);
        l.push(i);
      }
    }
    const queue = [];
    for (const s of seeds) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const n = this.reach(Math.round(s[0] / CELL) + dx, Math.round(s[1] / CELL) + dy, s[2], 250);
      if (n >= 0 && !queue.includes(n)) queue.push(n);
    }
    for (let q = 0; q < queue.length && this.nodes.length < MAX_NODES; q++) {
      const i = queue[q], a = this.nodes[i], cx = Math.round(a.x / CELL), cy = Math.round(a.y / CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        const before = this.nodes.length, j = this.reach(cx + dx, cy + dy, a.z, dx && dy ? STEP * 1.4 : STEP);
        if (j < 0) continue;
        const ok = this.fits(a, this.nodes[j]);
        if (this.nodes.length > before) {
          if (ok) queue.push(j);
          else {
            this.forget(j);
            continue;
          }
        }
        if (ok) a.out.push(j);
      }
      a.open = a.out.length;
    }
  }
  key(a, b) {
    return (a + 2048) * 4096 + b + 2048;
  }
  forget(j) {
    const n = this.nodes.pop(), k = `${Math.round(n.x / CELL)},${Math.round(n.y / CELL)}`;
    this.at.get(k).splice(this.at.get(k).indexOf(j), 1);
  }
  /** Heights of everything flat enough to stand on at (x, y). */
  floors(x, y) {
    const out = [], hot = [], t = this.t;
    if (this.stadium && Math.abs(x) < 3800 && Math.abs(y) < 4850 && Math.abs(x) + Math.abs(y) < 7600) out.push(0);
    for (const i of this.bins.get(this.key(Math.floor(x / BIN), Math.floor(y / BIN))) ?? []) {
      const o = i * 9, ax = t[o], ay = t[o + 1], bx = t[o + 3], by = t[o + 4], cx = t[o + 6], cy = t[o + 7], d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-6) continue;
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d, w = 1 - u - v;
      if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
      const e1 = [bx - ax, by - ay, t[o + 5] - t[o + 2]], e2 = [cx - ax, cy - ay, t[o + 8] - t[o + 2]], n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      if (Math.abs(n[2]) / (Math.hypot(n[0], n[1], n[2]) || 1) > 0.75) (i >= this.lavaFrom ? hot : out).push(u * t[o + 2] + v * t[o + 5] + w * t[o + 8]);
    }
    return hot.length ? out.filter((f) => !hot.some((h) => h >= f - 1 && h < f + 60)) : out;
  }
  /** The node at a grid cell within `step` of height z (made if needed), or -1. */
  reach(cx, cy, z, step) {
    const k = `${cx},${cy}`, have = this.at.get(k);
    if (have) {
      for (const i of have) if (Math.abs(this.nodes[i].z - z) <= step) return i;
    }
    let best = null;
    for (const f of this.floors(cx * CELL, cy * CELL)) if (Math.abs(f - z) <= step && (best === null || f > best)) best = f;
    if (best === null) return -1;
    this.nodes.push({ x: cx * CELL, y: cy * CELL, z: best, out: [], open: 0 });
    if (have) have.push(this.nodes.length - 1);
    else this.at.set(k, [this.nodes.length - 1]);
    return this.nodes.length - 1;
  }
  /** Does anything solid cross the segment? */
  blocked(ax, ay, az, bx, by, bz) {
    const t = this.t, dx = bx - ax, dy = by - ay, dz = bz - az, steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (BIN * 0.45))), pass = ++this.pass;
    let last = -1;
    for (let s = 0; s <= steps; s++) {
      const x = ax + dx * s / steps, y = ay + dy * s / steps;
      for (const [ox, oy] of s === 0 || s === steps ? [[0, 0]] : [[0, 0], [90, 90], [-90, 90], [90, -90], [-90, -90]]) {
        const k = this.key(Math.floor((x + ox) / BIN), Math.floor((y + oy) / BIN));
        if (k === last) continue;
        last = k;
        for (const i of this.bins.get(k) ?? []) {
          if (this.stamp[i] === pass) continue;
          this.stamp[i] = pass;
          const o = i * 9, e1x = t[o + 3] - t[o], e1y = t[o + 4] - t[o + 1], e1z = t[o + 5] - t[o + 2], e2x = t[o + 6] - t[o], e2y = t[o + 7] - t[o + 1], e2z = t[o + 8] - t[o + 2];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-9) continue;
          const qx = ax - t[o], qy = ay - t[o + 1], qz = az - t[o + 2], u = (qx * px + qy * py + qz * pz) / det;
          if (u < 0 || u > 1) continue;
          const rx = qy * e1z - qz * e1y, ry = qz * e1x - qx * e1z, rz = qx * e1y - qy * e1x, v = (dx * rx + dy * ry + dz * rz) / det;
          if (v < 0 || u + v > 1) continue;
          const h = (e2x * rx + e2y * ry + e2z * rz) / det;
          if (h >= 0 && h <= 1) return true;
        }
      }
    }
    return false;
  }
  /** Can a car get straight from a to b? Checks both sides of the car, just above the ground. */
  fits(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, sx = -dy / l * HALF_CAR, sy = dx / l * HALF_CAR;
    for (const s of [-1, 0, 1]) if (this.blocked(a.x + sx * s, a.y + sy * s, a.z + 45, b.x + sx * s, b.y + sy * s, b.z + 45)) return false;
    return true;
  }
  /** Line of sight between two cars (positions are car centres). */
  sees(a, b) {
    return !this.blocked(a[0], a[1], a[2] + 30, b[0], b[1], b[2] + 15);
  }
  /** Closest drivable node, or -1 if there's none within `range`. */
  nearest(x, y, z, range = 700) {
    let best = -1, d = range;
    const r = Math.ceil(range / CELL), cx = Math.round(x / CELL), cy = Math.round(y / CELL);
    for (let ring = 0; ring <= r; ring++) {
      for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        for (const n of this.at.get(`${cx + i},${cy + j}`) ?? []) {
          const q = this.nodes[n], e = Math.hypot(q.x - x, q.y - y, (q.z - z) * 1.5);
          if (e < d) {
            d = e;
            best = n;
          }
        }
      }
      if (best >= 0 && ring * CELL > d) break;
    }
    return best;
  }
  /** Driving distance from a node to every node (Infinity = can't get there). */
  field(from) {
    return this.search(from, -1).d;
  }
  /** Nodes to drive through, or null. */
  path(from, to, avoid) {
    if (from < 0 || to < 0) return null;
    const { d, via } = this.search(from, to, avoid);
    if (d[to] === Infinity) return null;
    const p = [to];
    while (p[p.length - 1] !== from) p.push(via[p[p.length - 1]]);
    return p.reverse();
  }
  search(from, to, avoid) {
    const N = this.nodes, d = new Float32Array(N.length).fill(Infinity), via = new Int32Array(N.length).fill(-1), heap = [[0, from]];
    d[from] = 0;
    const goal = to >= 0 ? N[to] : null, h = (n) => goal ? Math.hypot(n.x - goal.x, n.y - goal.y) : 0;
    while (heap.length) {
      const top = heap[0], end = heap.pop();
      if (heap.length) {
        heap[0] = end;
        for (let i2 = 0; ; ) {
          let c = 2 * i2 + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= heap[i2][0]) break;
          [heap[c], heap[i2]] = [heap[i2], heap[c]];
          i2 = c;
        }
      }
      const i = top[1];
      if (i === to) break;
      if (top[0] > d[i] + h(N[i]) + 0.5) continue;
      for (const j of N[i].out) {
        const a = N[i], b = N[j], c = d[i] + Math.hypot(a.x - b.x, a.y - b.y) * (b.open < 8 ? 1.5 : 1) + (avoid?.(b) ?? 0);
        if (c < d[j] - 0.01) {
          d[j] = c;
          via[j] = i;
          heap.push([c + h(b), j]);
          for (let k = heap.length - 1; k > 0; ) {
            const p = k - 1 >> 1;
            if (heap[p][0] <= heap[k][0]) break;
            [heap[p], heap[k]] = [heap[k], heap[p]];
            k = p;
          }
        }
      }
    }
    return { d, via };
  }
}
export {
  CELL,
  Nav
};
