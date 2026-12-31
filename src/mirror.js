// Built from src/mirror.ts (GPL-3.0). Edit the .ts source, not this file.
import { clampPiece, clampZone } from "./pieces.js";
const MIRRORS = [
  { id: "x", name: "Side to side", help: "The two long sides of a pitch match." },
  { id: "y", name: "End to end", help: "Both goal ends match, and goals swap teams." },
  { id: "both", name: "Four corners", help: "Everything appears in all four corners." },
  { id: "turn", name: "Half turn", help: "The other half is turned around the middle, so both teams see exactly the same." }
];
const ways = (m) => m === "both" ? ["x", "y", "turn"] : [m];
const deg = (a) => {
  const r = Math.round((a % 360 + 360) % 360 * 100) / 100;
  return r === 360 ? 0 : r;
}, flip = (v) => v === 0 ? 0 : -v;
const spot = (x, y, w) => [w === "y" ? x : flip(x), w === "x" ? y : flip(y)];
function mirrorPiece(p, w) {
  const q = structuredClone(p);
  [q.x, q.y] = spot(p.x, p.y, w);
  if (w === "turn") q.rot = deg(p.rot + 180);
  else {
    q.rot = deg(w === "x" ? -p.rot : 180 - p.rot);
    q.roll = deg(-p.roll);
    if (q.points) q.points = q.points.map(([x, y, z]) => [flip(x), y, z]);
  }
  if (q.move) {
    [q.move.dx, q.move.dy] = spot(q.move.dx, q.move.dy, w);
    if (w !== "turn" && q.move.axis !== "x") q.move.rpm = flip(q.move.rpm);
  }
  return clampPiece(q);
}
function mirrorZone(z, w) {
  const q = structuredClone(z);
  [q.x, q.y] = spot(z.x, z.y, w);
  q.rot = deg(w === "x" ? 180 - z.rot : w === "y" ? -z.rot : z.rot + 180);
  delete q.main;
  if (z.kind === "goal" && w !== "x") q.team = z.team ? 0 : 1;
  return clampZone(q);
}
const near = (a, b) => a.kind === b.kind && Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 3;
function mirrorEdit(before, after, mode, name) {
  let n = 0;
  const side = (old, now, turn, fresh) => {
    const J = (t) => JSON.stringify(t);
    if (now.length < old.length) {
      const left = /* @__PURE__ */ new Map();
      for (const t of now) left.set(J(t), (left.get(J(t)) ?? 0) + 1);
      const gone = old.filter((t) => {
        const k = J(t), c = left.get(k) ?? 0;
        if (c) left.set(k, c - 1);
        return !c;
      });
      if (now.length && gone.length <= old.length / 2 + 1) for (const g of gone) for (const w of ways(mode)) {
        const m = turn(g, w), i = now.findIndex((t) => near(t, m));
        if (i >= 0) {
          now.splice(i, 1);
          n++;
        }
      }
      return;
    }
    const done = /* @__PURE__ */ new Set();
    for (let i = 0; i < old.length; i++) {
      if (J(old[i]) === J(now[i]) || done.has(i)) continue;
      done.add(i);
      for (const w of ways(mode)) {
        const was = turn(old[i], w), j = old.findIndex((t, k) => k !== i && !done.has(k) && near(t, was));
        if (j < 0) continue;
        const m = turn(now[i], w);
        if ("name" in m) m.name = old[j].name;
        if ("order" in m && old[j].order) m.order = old[j].order;
        now[j] = m;
        done.add(j);
        n++;
      }
    }
    for (let i = old.length, end = now.length; i < end; i++) for (const w of ways(mode)) {
      const m = turn(now[i], w);
      if (now.some((t) => near(t, m))) continue;
      now.push(fresh(m));
      n++;
    }
  };
  side(before.pieces, after.pieces, mirrorPiece, (p) => p);
  side(before.zones, after.zones, mirrorZone, (z) => {
    const q = { ...z, name: name(z) };
    if (q.order && ["checkpoint", "finish"].includes(q.kind)) q.order = Math.max(...after.zones.map((o) => o.order ?? 0)) + 1;
    return q;
  });
  return n;
}
export {
  MIRRORS,
  mirrorEdit,
  mirrorPiece,
  mirrorZone
};
