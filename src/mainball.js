// Built from src/mainball.ts (GPL-3.0). Edit the .ts source, not this file.
import { clampZone, mainBall } from "./pieces.js";
function usualBall(c) {
  const p = c.physics, s = c.zones.find((z) => z.kind === "start"), stadium = c.map.base === "arena" || c.map.pitch, r = (s?.rot ?? 90) * Math.PI / 180;
  const at = stadium ? { x: 0, y: 0, z: 0 } : { x: Math.round((s?.x ?? 0) + Math.cos(r) * 1200), y: Math.round((s?.y ?? 0) + Math.sin(r) * 1200), z: Math.round((s?.z ?? 0) + 310) };
  return clampZone({ kind: "ball", name: "Main ball", main: true, ...at, ball: { radius: p.ballRadius, mass: p.ballMass, maxSpeed: p.ballMaxSpeed, drag: p.ballDrag, hit: p.ballHitForceScale, asset: c.map.ballAsset } });
}
function syncBall(c) {
  if (!c.map.ball) {
    if (c.zones.some((z) => z.main)) c.zones = c.zones.filter((z) => !z.main);
    return;
  }
  const m = mainBall(c.zones, c.map);
  if (!m) {
    c.zones.push(usualBall(c));
    return;
  }
  if (m.ball.asset) c.map.ballAsset = m.ball.asset;
  else delete c.map.ballAsset;
}
function dropUsualBall(c) {
  const m = mainBall(c.zones, c.map);
  if (m && JSON.stringify(m) === JSON.stringify(usualBall(c))) c.zones = c.zones.filter((z) => z !== m);
}
function ballConfig(z) {
  const b = z?.ball;
  return b ? { ballRadius: b.radius, ballMass: b.mass, ballMaxSpeed: b.maxSpeed, ballDrag: b.drag, ballHitForceScale: b.hit, ballRestitution: b.bounce, ballFriction: b.friction, ballGravityScale: b.gravity } : {};
}
export {
  ballConfig,
  dropUsualBall,
  syncBall,
  usualBall
};
