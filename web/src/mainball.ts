// The main ball as something you can grab: while editing it's a ball zone marked `main`. If it's left as it was, it
// goes away again when you stop editing, so an untouched map stays untouched.
import { clampZone, mainBall, type MapInfo, type Zone } from './pieces.ts';
interface MapLike { physics: Record<string, unknown>; map: MapInfo; zones: Zone[]; }

/** The usual main ball of this map: where it kicks off and how it behaves. */
export function usualBall(c: MapLike): Zone {
  const p = c.physics as Record<string, number | undefined>, s = c.zones.find((z) => z.kind === 'start'), stadium = c.map.base === 'arena' || c.map.pitch, r = ((s?.rot ?? 90) * Math.PI) / 180;
  const at = stadium ? { x: 0, y: 0, z: 0 } : { x: Math.round((s?.x ?? 0) + Math.cos(r) * 1200), y: Math.round((s?.y ?? 0) + Math.sin(r) * 1200), z: Math.round((s?.z ?? 0) + 310) };
  return clampZone({ kind: 'ball', name: 'Main ball', main: true, ...at, ball: { radius: p.ballRadius, mass: p.ballMass, maxSpeed: p.ballMaxSpeed, drag: p.ballDrag, hit: p.ballHitForceScale, asset: c.map.ballAsset } as Zone['ball'] });
}
/** Keep the zone and the map's settings telling the same story. */
export function syncBall(c: MapLike) {
  if (!c.map.ball) { if (c.zones.some((z) => z.main)) c.zones = c.zones.filter((z) => !z.main); return; }
  const m = mainBall(c.zones, c.map); if (!m) { c.zones.push(usualBall(c)); return; }
  if (m.ball!.asset) c.map.ballAsset = m.ball!.asset; else delete c.map.ballAsset;
}
export function dropUsualBall(c: MapLike) { const m = mainBall(c.zones, c.map); if (m && JSON.stringify(m) === JSON.stringify(usualBall(c))) c.zones = c.zones.filter((z) => z !== m); }
/** Its physics, as the sim's config. */
export function ballConfig(z: Zone | undefined) { const b = z?.ball; return b ? { ballRadius: b.radius, ballMass: b.mass, ballMaxSpeed: b.maxSpeed, ballDrag: b.drag, ballHitForceScale: b.hit, ballRestitution: b.bounce, ballFriction: b.friction, ballGravityScale: b.gravity } : {}; }
