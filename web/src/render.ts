// three.js scene: OpenLeague's own arena, car and ball art (no game assets), drawn from sim state.
import * as THREE from 'three';
import type { HitboxInfo, PadInfo, SimState, Body } from '../sim/openleague-sim.ts';
import { toThree } from './camera.ts';

export const TEAM_COLORS = [0x2f7cf6, 0xff8a1c];
const ARENA = { x: 4096, y: 5120, h: 2048, corner: 8064, goalW: 892.755, goalH: 642.775, goalBack: 5990 };

// ---------- helpers ----------
const v3 = new THREE.Vector3(), q = new THREE.Quaternion(), m4 = new THREE.Matrix4();
const fwd = new THREE.Vector3(), up = new THREE.Vector3(), right = new THREE.Vector3();

/** Orientation from the sim's forward/right/up basis -> three quaternion for a model built with +x fwd, +y up, +z right. */
function bodyQuat(b: Body, out: THREE.Quaternion) {
  toThree(b.rot[0], b.rot[1], b.rot[2], fwd);
  toThree(b.rot[3], b.rot[4], b.rot[5], right);
  toThree(b.rot[6], b.rot[7], b.rot[8], up);
  m4.makeBasis(fwd, up, right);
  return out.setFromRotationMatrix(m4);
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------- field ----------
function makeFloor(): THREE.Mesh {
  const W = 1024, H = Math.round(1024 * (12000 / 8192));
  const px = (x: number) => (x + 4096) / 8192 * W, py = (y: number) => (y + 6000) / 12000 * H; // canvas top = blue (-y)
  const tex = canvasTexture(W, H, (g) => {
    g.fillStyle = '#1d6b3a'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#1f733e' : '#1b6436'; g.fillRect(0, py(-5120 + i * 640), W, py(640) - py(0)); }
    // team tint per half
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(47,124,246,0.22)'); grad.addColorStop(0.5, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(255,138,28,0.22)');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 4;
    // outline (octagon)
    const c = ARENA.corner;
    const pts: [number, number][] = [[ARENA.x, -(c - ARENA.x)], [ARENA.x, c - ARENA.x], [c - ARENA.y, ARENA.y], [-(c - ARENA.y), ARENA.y],
      [-ARENA.x, c - ARENA.x], [-ARENA.x, -(c - ARENA.x)], [-(c - ARENA.y), -ARENA.y], [c - ARENA.y, -ARENA.y]];
    g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(px(x), py(y)) : g.moveTo(px(x), py(y)))); g.closePath(); g.stroke();
    // halfway line + centre circle + spot
    g.beginPath(); g.moveTo(px(-ARENA.x), py(0)); g.lineTo(px(ARENA.x), py(0)); g.stroke();
    g.beginPath(); g.ellipse(px(0), py(0), px(1000) - px(0), py(1000) - py(0), 0, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.ellipse(px(0), py(0), 6, 6, 0, 0, Math.PI * 2); g.fill();
    // goal boxes
    for (const s of [-1, 1]) {
      g.strokeRect(px(-1800), py(s < 0 ? -ARENA.y : ARENA.y - 1300), px(1800) - px(-1800), py(1300) - py(0));
      g.fillStyle = s < 0 ? 'rgba(47,124,246,0.55)' : 'rgba(255,138,28,0.55)';
      g.fillRect(px(-ARENA.goalW), py(s < 0 ? -ARENA.goalBack : ARENA.y), px(ARENA.goalW) - px(-ARENA.goalW), py(ARENA.goalBack - ARENA.y) - py(0));
    }
    g.font = 'bold 64px system-ui, sans-serif'; g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,0.18)';
    g.fillText('OPENLEAGUE', px(0), py(-2400)); g.save(); g.translate(px(0), py(2400)); g.rotate(Math.PI); g.fillText('OPENLEAGUE', 0, 0); g.restore();
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8192, 12000), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }));
  floor.rotation.x = -Math.PI / 2; // plane +v -> three -z (= sim -y), matches canvas top = blue
  floor.receiveShadow = true;
  return floor;
}

function makeArena(arenaTris: Float32Array): THREE.Group {
  const g = new THREE.Group();
  g.add(makeFloor());

  // Sim-generated collision mesh (back walls, corners, ramps, goals): colour by region
  const pos = new Float32Array(arenaTris.length), col = new Float32Array(arenaTris.length);
  const wall = new THREE.Color(0x9fb3c8), blue = new THREE.Color(TEAM_COLORS[0]), orange = new THREE.Color(TEAM_COLORS[1]);
  for (let t = 0; t < arenaTris.length / 9; t++) {
    let cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) { cy += arenaTris[t * 9 + k * 3 + 1]; cz += arenaTris[t * 9 + k * 3 + 2]; }
    cy /= 3; cz /= 3;
    const inGoal = Math.abs(cy) > ARENA.y + 1;
    const team = cy < 0 ? blue : orange;
    const c = inGoal ? team.clone().multiplyScalar(0.8) : wall.clone().lerp(team, 0.18 + 0.25 * (1 - Math.min(cz / 600, 1)));
    for (let k = 0; k < 3; k++) {
      const i = t * 9 + k * 3;
      toThree(arenaTris[i], arenaTris[i + 1], arenaTris[i + 2], v3);
      pos.set([v3.x, v3.y, v3.z], i); col.set([c.r, c.g, c.b], i);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6, transparent: true, opacity: 0.82 })));

  // Side walls and ceiling are infinite planes in the sim; draw them as panels
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x8aa0b8, side: THREE.DoubleSide, transparent: true, opacity: 0.35, roughness: 0.4 });
  const sideLen = 2 * (ARENA.corner - ARENA.x);
  for (const sx of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(sideLen, ARENA.h), panelMat);
    p.position.copy(toThree(sx * ARENA.x, 0, ARENA.h / 2)); p.rotation.y = Math.PI / 2;
    g.add(p);
  }
  const c = ARENA.corner, shape = new THREE.Shape();
  const oct: [number, number][] = [[ARENA.x, -(c - ARENA.x)], [ARENA.x, c - ARENA.x], [c - ARENA.y, ARENA.y], [-(c - ARENA.y), ARENA.y],
    [-ARENA.x, c - ARENA.x], [-ARENA.x, -(c - ARENA.x)], [-(c - ARENA.y), -ARENA.y], [c - ARENA.y, -ARENA.y]];
  oct.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  const ceil = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshStandardMaterial({ color: 0x1a2533, side: THREE.DoubleSide, transparent: true, opacity: 0.55 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.y = ARENA.h; // shape (x, y) -> three (x, h, y)
  g.add(ceil);

  // Wall edge lines for depth cues + glowing goal frames
  const lines: number[] = [];
  const addLine = (a: [number, number, number], b: [number, number, number]) => { lines.push(...toThree(...a).toArray(), ...toThree(...b).toArray()); };
  oct.forEach(([x, y], i) => { const [nx, ny] = oct[(i + 1) % oct.length]; addLine([x, y, ARENA.h], [nx, ny, ARENA.h]); addLine([x, y, 0], [x, y, ARENA.h]); });
  const lineGeo = new THREE.BufferGeometry(); lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  g.add(new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0xcfe0f5, transparent: true, opacity: 0.35 })));
  for (const [s, color] of [[-1, TEAM_COLORS[0]], [1, TEAM_COLORS[1]]] as const) {
    const y = s * ARENA.y, w = ARENA.goalW, h = ARENA.goalH;
    const frame = new THREE.BufferGeometry().setFromPoints([toThree(-w, y, 0), toThree(-w, y, h), toThree(w, y, h), toThree(w, y, 0)]);
    g.add(new THREE.Line(frame, new THREE.LineBasicMaterial({ color })));
    const glow = new THREE.PointLight(color, 3, 2200, 1.4); glow.position.copy(toThree(0, s * (ARENA.y + 400), 300)); g.add(glow);
  }
  return g;
}

// ---------- car (original low-poly design, sized from the sim hitbox) ----------
export class CarModel {
  readonly root = new THREE.Group();
  private wheels: THREE.Mesh[] = [];
  private flame: THREE.Mesh;
  private wheelSpin = 0;
  private shadow: THREE.Mesh;

  constructor(hb: HitboxInfo, team: number, scene: THREE.Scene) {
    const [L, W, H] = hb.size, [ox, , oz] = hb.offset;
    const color = new THREE.Color(TEAM_COLORS[team]);
    const body = new THREE.Group(); this.root.add(body);
    // Side profile (x forward, y up), extruded across the width
    const back = ox - L / 2, front = ox + L / 2, bot = oz - H / 2, top = oz + H / 2;
    const prof = new THREE.Shape();
    prof.moveTo(back, bot + 4); prof.lineTo(front - 6, bot + 4); prof.lineTo(front, bot + H * 0.35);
    prof.lineTo(front - L * 0.28, bot + H * 0.62); prof.lineTo(ox - L * 0.02, top + 6); prof.lineTo(back + L * 0.2, top + 4);
    prof.lineTo(back, top - 4); prof.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(prof, { depth: W * 0.88, bevelEnabled: true, bevelSize: 3, bevelThickness: 3, bevelSegments: 2 });
    bodyGeo.translate(0, 0, -W * 0.44);
    const paint = new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.35 });
    const bodyMesh = new THREE.Mesh(bodyGeo, paint); bodyMesh.castShadow = true; body.add(bodyMesh);
    // Canopy
    const glass = new THREE.Mesh(new THREE.BoxGeometry(L * 0.3, H * 0.32, W * 0.62), new THREE.MeshStandardMaterial({ color: 0x0b1020, metalness: 0.6, roughness: 0.15 }));
    glass.position.set(ox - L * 0.06, top + 2, 0); glass.rotation.z = -0.12; body.add(glass);
    // Stripe + spoiler
    const dark = new THREE.MeshStandardMaterial({ color: 0x15181f, roughness: 0.6 });
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(L * 0.86, 1.5, W * 0.12), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
    stripe.position.set(ox, top + 5.5, 0); stripe.rotation.z = -0.05; body.add(stripe);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(10, 3, W * 0.95), dark); wing.position.set(back + 6, top + 12, 0); body.add(wing);
    for (const sz of [-1, 1]) { const strut = new THREE.Mesh(new THREE.BoxGeometry(4, 10, 3), dark); strut.position.set(back + 8, top + 5, sz * W * 0.3); body.add(strut); }

    // Wheels at the sim's wheel connection points, resting at their radius height
    const tire = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.9 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xc9ced6, metalness: 0.8, roughness: 0.3 });
    const restZ = 17;
    for (const wp of [hb.frontWheel, hb.backWheel]) {
      for (const side of [-1, 1]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wp.radius, wp.radius, 12, 18), tire);
        wheel.rotation.x = Math.PI / 2;
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(wp.radius * 0.55, wp.radius * 0.55, 12.6, 6), rim);
        wheel.add(hub);
        const holder = new THREE.Group();
        holder.position.set(wp.offset[0], wp.radius - restZ + 1, side * (wp.offset[1] + 4));
        holder.add(wheel); this.root.add(holder);
        wheel.castShadow = true;
        this.wheels.push(wheel);
      }
    }
    // Boost flame
    this.flame = new THREE.Mesh(new THREE.ConeGeometry(12, 78, 14, 1, true), new THREE.MeshBasicMaterial({ color: 0xff5a1f, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    const core = new THREE.Mesh(new THREE.ConeGeometry(6, 44, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff3c4, depthWrite: false }));
    core.position.y = 12; this.flame.add(core);
    this.flame.rotation.z = Math.PI / 2; this.flame.position.set(back - 38, oz, 0); this.flame.visible = false;
    this.root.add(this.flame);
    // Blob shadow (cheap and readable from any camera)
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(70, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.renderOrder = 1;
    scene.add(this.shadow);
    scene.add(this.root);
  }

  update(pos: THREE.Vector3, quat: THREE.Quaternion, forwardSpeed: number, boosting: boolean, demoed: boolean, dt: number, t: number) {
    this.root.visible = !demoed;
    this.root.position.copy(pos); this.root.quaternion.copy(quat);
    this.wheelSpin += (forwardSpeed / 14) * dt;
    for (const w of this.wheels) w.rotation.y = -this.wheelSpin;
    this.flame.visible = boosting && !demoed;
    if (boosting) { const s = 0.8 + 0.35 * Math.sin(t * 60) ** 2; this.flame.scale.set(1, s, 1); }
    this.shadow.visible = !demoed && pos.y < 900;
    this.shadow.position.set(pos.x, 1.5, pos.z);
    const k = Math.max(0.25, 1 - pos.y / 900); this.shadow.scale.setScalar(k);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.35 * k;
  }

  dispose(scene: THREE.Scene) { scene.remove(this.root); scene.remove(this.shadow); }
}

// ---------- ball ----------
function makeBall(radius: number): { mesh: THREE.Mesh; shadow: THREE.Mesh } {
  const tex = canvasTexture(1024, 512, (g) => {
    g.fillStyle = '#e9edf2'; g.fillRect(0, 0, 1024, 512);
    g.strokeStyle = '#5b6673'; g.lineWidth = 5;
    // panel seams: hexagon tiling, readable spin at any speed
    const r = 52, h = r * Math.sqrt(3);
    for (let row = -1; row < 512 / h + 1; row++) for (let col = -1; col < 1024 / (r * 1.5) + 1; col++) {
      const cx = col * r * 1.5, cy = row * h + (col % 2 ? h / 2 : 0);
      g.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i; g[i ? 'lineTo' : 'moveTo'](cx + r * Math.cos(a), cy + r * Math.sin(a)); } g.closePath(); g.stroke();
      if ((row * 7 + col * 3) % 5 === 0) { g.fillStyle = '#c9d2dc'; g.fill(); }
    }
    g.fillStyle = '#2f7cf6'; g.fillRect(0, 248, 1024, 8);
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.05 }));
  mesh.castShadow = true;
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(radius * 1.05, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  return { mesh, shadow };
}

// ---------- boost pads ----------
class Pads {
  readonly group = new THREE.Group();
  private orbs: (THREE.Mesh | null)[] = [];
  private rings: THREE.Mesh[] = [];
  constructor(pads: PadInfo[]) {
    const ringMat = new THREE.MeshStandardMaterial({ color: 0xffc04d, emissive: 0xff9a00, emissiveIntensity: 0.6 });
    const offMat = new THREE.MeshStandardMaterial({ color: 0x55504a });
    for (const p of pads) {
      const r = p.big ? 150 : 80;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, p.big ? 14 : 9, 6, 32), ringMat);
      ring.rotation.x = Math.PI / 2; ring.position.copy(toThree(p.pos[0], p.pos[1], 4));
      ring.userData = { on: ringMat, off: offMat };
      this.group.add(ring); this.rings.push(ring);
      if (p.big) {
        const orb = new THREE.Mesh(new THREE.SphereGeometry(55, 20, 14), new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xff8a00, emissiveIntensity: 1.1, transparent: true, opacity: 0.9 }));
        orb.position.copy(toThree(p.pos[0], p.pos[1], 95)); this.group.add(orb); this.orbs.push(orb);
      } else this.orbs.push(null);
    }
  }
  update(active: boolean[], t: number) {
    active.forEach((on, i) => {
      const ring = this.rings[i]; if (!ring) return;
      ring.material = on ? ring.userData.on : ring.userData.off;
      const orb = this.orbs[i];
      if (orb) { orb.visible = on; orb.position.y = 95 + Math.sin(t * 2 + i) * 10; orb.rotation.y = t; }
    });
  }
}

// ---------- the whole view ----------
export class World {
  readonly scene = new THREE.Scene();
  readonly renderer: THREE.WebGLRenderer;
  private cars = new Map<number, CarModel>();
  private ball: { mesh: THREE.Mesh; shadow: THREE.Mesh };
  private pads: Pads;
  private predLine: THREE.Line;
  private ballSpin = new THREE.Quaternion();
  private hitboxes: (team: number, id: number) => HitboxInfo;
  private teams = new Map<number, number>();

  constructor(canvas: HTMLCanvasElement, arenaTris: Float32Array, pads: PadInfo[], ballRadius: number, hitboxFor: (team: number, id: number) => HitboxInfo) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.hitboxes = hitboxFor;
    const s = this.scene;
    s.background = new THREE.Color(0x0b1220);
    s.fog = new THREE.Fog(0x0b1220, 9000, 20000);
    s.add(new THREE.HemisphereLight(0xcfe3ff, 0x1d3b24, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(2000, 6000, -1500); s.add(sun);
    s.add(makeArena(arenaTris));
    this.pads = new Pads(pads); s.add(this.pads.group);
    this.ball = makeBall(ballRadius); s.add(this.ball.mesh); s.add(this.ball.shadow);
    this.predLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 60, gapSize: 40, transparent: true, opacity: 0.7 }));
    this.predLine.frustumCulled = false;
    s.add(this.predLine);
  }

  resize(w: number, h: number) { this.renderer.setSize(w, h, false); }

  setPrediction(points: number[] | null) {
    this.predLine.visible = !!points && points.length > 3;
    if (!points) return;
    const arr: number[] = [];
    for (let i = 0; i < points.length; i += 3) arr.push(...toThree(points[i], points[i + 1], points[i + 2]).toArray());
    this.predLine.geometry.dispose();
    this.predLine.geometry = new THREE.BufferGeometry();
    this.predLine.geometry.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    this.predLine.computeLineDistances();
  }

  /** Draw an interpolated frame between two sim states (alpha 0..1). */
  draw(prev: SimState, cur: SimState, alpha: number, boosting: Map<number, boolean>, dt: number, t: number) {
    // Ball
    const bp = lerpPos(prev.ball, cur.ball, alpha);
    this.ball.mesh.position.copy(bp);
    const w = toThree(cur.ball.angVel[0], cur.ball.angVel[1], cur.ball.angVel[2]);
    const speed = w.length();
    if (speed > 1e-4) { q.setFromAxisAngle(w.normalize(), -speed * dt); this.ballSpin.premultiply(q); }
    this.ball.mesh.quaternion.copy(this.ballSpin);
    const bk = Math.max(0.2, 1 - bp.y / 1800);
    this.ball.shadow.position.set(bp.x, 1, bp.z); this.ball.shadow.scale.setScalar(bk);
    (this.ball.shadow.material as THREE.MeshBasicMaterial).opacity = 0.45 * bk;

    // Cars (create/remove models as cars come and go)
    const seen = new Set<number>();
    for (const c of cur.cars) {
      seen.add(c.id);
      let model = this.cars.get(c.id);
      if (!model || this.teams.get(c.id) !== c.team) {
        model?.dispose(this.scene);
        model = new CarModel(this.hitboxes(c.team, c.id), c.team, this.scene);
        this.cars.set(c.id, model); this.teams.set(c.id, c.team);
      }
      const p = prev.cars.find((x) => x.id === c.id) ?? c;
      const pos = lerpPos(p.body, c.body, alpha);
      const qa = bodyQuat(p.body, new THREE.Quaternion()), qb = bodyQuat(c.body, new THREE.Quaternion());
      const fv = c.body.rot[0] * c.body.vel[0] + c.body.rot[1] * c.body.vel[1] + c.body.rot[2] * c.body.vel[2];
      model.update(pos, qa.slerp(qb, alpha), fv, boosting.get(c.id) ?? false, c.isDemoed, dt, t);
    }
    for (const [id, model] of this.cars) if (!seen.has(id)) { model.dispose(this.scene); this.cars.delete(id); this.teams.delete(id); }
    this.pads.update(cur.padActive, t);
  }

  render(cam: THREE.Camera) { this.renderer.render(this.scene, cam); }
}

export function lerpPos(a: Body, b: Body, t: number) {
  // Don't interpolate across teleports (resets, respawns)
  const dx = b.pos[0] - a.pos[0], dy = b.pos[1] - a.pos[1], dz = b.pos[2] - a.pos[2];
  if (dx * dx + dy * dy + dz * dz > 400 * 400) t = 1;
  return toThree(a.pos[0] + dx * t, a.pos[1] + dy * t, a.pos[2] + dz * t);
}

export { bodyQuat };
