// three.js scene: OpenLeague's own arena, car and ball art (no game assets), drawn from sim state.
import * as THREE from 'three';
import { mainBall } from './pieces.ts';
import type { MapInfo, Piece, Zone } from './pieces.ts';
import type { HitboxInfo, PadInfo, SimState, Body } from '../sim/openleague-sim.ts';
import { toThree } from './camera.ts';
import { MapView } from './mapview.ts';
import { ballObject, disposeBall, type BallLook } from './ballview.ts';
import { assetObject } from './assets.ts';
import { SHADES, ACCENTS, RIMS, FLAMES, BODIES, type BodyId, type CarStyle } from './settings.ts';

// ---------- modelled cars (web/assets/cars, converted from the source STLs in assets/source/cars) ----------
// GLBs are already in car space: uu, +x forward, +y up, +z right; body origin on the ground under its centre.
// Measured from the full-detail source STLs (assets/source/cars/fit.py):
//   front/back  arch centres along x (circle fit to each wheel opening, both sides agree within 0.05 uu)
//   wheelZ      lateral wheel centre: the middle of the wheel well, between its inner liner and the fender
//               (every tyre clears both by 1.2-1.9 uu)
//   wheelRadius the designed wheel radius (hub sits this high, tyre on the ground)
//   rest        the car origin's rest height for the body's hitbox class, measured in the sim, so the
//               body's ground line lands exactly on the arena floor
const CAR_FIT: Record<string, { front: number; back: number; wheelZ: number; wheelRadius: number; rest: number }> = {
  pivot: { front: 39.5, back: -38.48, wheelZ: 39.99, wheelRadius: 12.5, rest: 16.96 },
  slab: { front: 44.23, back: -43.12, wheelZ: 40.74, wheelRadius: 13.0, rest: 17.04 },
  blade: { front: 46.96, back: -46.02, wheelZ: 42.28, wheelRadius: 12.0, rest: 18.55 },
  arrow: { front: 47.63, back: -46.71, wheelZ: 38.9, wheelRadius: 12.5, rest: 18.36 },
  brick: { front: 38.25, back: -36.96, wheelZ: 39.92, wheelRadius: 14.0, rest: 18.69 },
};
/** Named parts written by assets/source/cars/convert.py: paint glass trim accent metal head tail / wheel. */
interface CarAsset { body: Map<string, THREE.BufferGeometry>; wheel: THREE.BufferGeometry; wheelRadius: number; }
const assetCache = new Map<string, Promise<CarAsset>>();
const sharedGeometry = new Set<THREE.BufferGeometry>(); // model geometry is shared by every car of that body

export function loadCarAsset(name: string): Promise<CarAsset> {
  let p = assetCache.get(name);
  if (!p) {
    p = import('three/addons/loaders/GLTFLoader.js').then(async ({ GLTFLoader }) => {
      const loader = new GLTFLoader();
      const [b, w] = await Promise.all([loader.loadAsync(`assets/cars/${name}/body.glb`), loader.loadAsync(`assets/cars/${name}/wheel.glb`)]);
      const parts = (root: THREE.Object3D) => {
        const out = new Map<string, THREE.BufferGeometry>();
        root.traverse((n) => {
          const m = n as THREE.Mesh; if (!m.isMesh) return;
          if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
          sharedGeometry.add(m.geometry); out.set(m.name, m.geometry);
        });
        return out;
      };
      const body = parts(b.scene), wheel = parts(w.scene).get('wheel');
      if (!body.get('paint') || !wheel) throw new Error('car model is missing parts');
      wheel.computeBoundingBox();
      return { body, wheel, wheelRadius: wheel.boundingBox!.max.y };
    });
    assetCache.set(name, p);
  }
  return p;
}

/** Car paint with the decal drawn in the shader (crisp at any distance, follows every curve). */
function paintMaterial(st: ResolvedStyle, roofOnly: boolean) {
  const mat = new THREE.MeshPhysicalMaterial(roofOnly
    ? { color: 0x0a0f18, metalness: 0.1, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.04 }
    : { color: st.paint, metalness: 0.45, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.12 });
  const uniforms = { uPaint: { value: new THREE.Color(st.paint) }, uAccent: { value: new THREE.Color(st.accent) }, uDecal: { value: st.decal } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLocal; varying vec3 vLocalN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocal = position; vLocalN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLocal; varying vec3 vLocalN; uniform vec3 uPaint; uniform vec3 uAccent; uniform int uDecal;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float up = normalize(vLocalN).y, az = abs(vLocal.z);
        float aa = max(fwidth(az), 0.02);
        float stripe = uDecal == 0 ? 1.0 - smoothstep(7.0 - aa, 7.0 + aa, az)
          : uDecal == 1 ? smoothstep(5.0 - aa, 5.0 + aa, az) * (1.0 - smoothstep(11.0 - aa, 11.0 + aa, az)) : 0.0;
        ${roofOnly ? `float roof = smoothstep(0.955, 0.965, up);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(uPaint, uAccent, stripe), roof);`
        : 'diffuseColor.rgb = mix(diffuseColor.rgb, uAccent, stripe * smoothstep(0.25, 0.35, up));'}`);
  };
  mat.customProgramCacheKey = () => (roofOnly ? 'ol-glass' : 'ol-paint');
  return mat;
}

/** One wheel mesh: rim colour inside the bead radius, rubber outside. */
function wheelMaterial(st: ResolvedStyle, R: number) {
  const mat = new THREE.MeshStandardMaterial({ color: st.rim, metalness: 0.6, roughness: 0.3 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBead = { value: R * 0.66 };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWheel;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWheel = position.xy;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vWheel; uniform float uBead;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wr = length(vWheel); float rubber = smoothstep(uBead - max(fwidth(wr), 0.02), uBead + max(fwidth(wr), 0.02), wr);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.008, 0.009, 0.011), rubber);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.92, rubber);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.0, rubber);');
  };
  mat.customProgramCacheKey = () => 'ol-wheel';
  return mat;
}

/** Soft studio reflections (generated, no image files) so paint, glass and metal look like themselves. */
export function applyEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene, intensity: number) {
  import('three/addons/environments/RoomEnvironment.js').then(({ RoomEnvironment }) => {
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = intensity;
    pm.dispose();
  }).catch(() => { /* reflections are optional */ });
}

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
    g.fillText('OPENLEAGUE', px(0), py(2400)); g.save(); g.translate(px(0), py(-2400)); g.rotate(Math.PI); g.fillText('OPENLEAGUE', 0, 0); g.restore(); // each half reads the right way up from its own goal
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

// ---------- car (original low-poly designs, sized from the sim hitbox) ----------
type P = [number, number]; // side profile points (x forward, y up) in 0..1 of length/height, from the back-bottom

/** Original body profiles. Each is drawn over its hitbox; the hitbox (not the art) decides the physics. */
const PROFILES: Record<BodyId, { pts: P[]; canopy: [number, number, number, number]; wing: boolean }> = {
  // canopy: [x centre, length, height, tilt] as fractions of hitbox length/height
  pivot: { pts: [[0, .1], [.97, .1], [1, .35], [.72, .62], [.48, 1.15], [.2, 1.1], [0, .9]], canopy: [.44, .3, .32, -.12], wing: true },
  slab: { pts: [[0, .12], [.98, .12], [1, .32], [.66, .55], [.42, 1.05], [.12, 1.0], [0, .78]], canopy: [.36, .32, .28, -.08], wing: true },
  blade: { pts: [[0, .15], [.99, .15], [1, .3], [.6, .55], [.4, .82], [.12, .8], [0, .6]], canopy: [.36, .28, .2, -.05], wing: false },
  arrow: { pts: [[0, .1], [.9, .1], [1, .18], [.6, .7], [.35, 1.12], [.08, 1.18], [0, 1.0]], canopy: [.38, .3, .3, -.2], wing: true },
  hybrid: { pts: [[0, .1], [.97, .1], [1, .34], [.7, .58], [.45, 1.1], [.16, 1.06], [0, .85]], canopy: [.4, .3, .3, -.1], wing: true },
  brick: { pts: [[0, .08], [.95, .08], [1, .5], [.86, .75], [.7, 1.2], [.06, 1.2], [0, 1.0]], canopy: [.52, .34, .34, -.06], wing: false },
};

export interface ResolvedStyle { body: BodyId; paint: string; accent: string; rim: string; spokes: number; flameOuter: string; flameCore: string; decal: number; }

export function resolveStyle(style: CarStyle, team: number): ResolvedStyle {
  const shade = SHADES[style.shade] ?? SHADES[0];
  const accent = ACCENTS[style.accent] ?? ACCENTS[0];
  const rims = RIMS[style.rims] ?? RIMS[0];
  const flame = FLAMES[style.flame] ?? FLAMES[0];
  return { body: style.body, paint: team === 0 ? shade.blue : shade.orange, accent, rim: rims.color === 'accent' ? accent : rims.color,
    spokes: rims.spokes, flameOuter: flame.outer, flameCore: flame.core, decal: style.decal };
}

export class CarModel {
  readonly root = new THREE.Group();
  private wheels: THREE.Mesh[] = [];
  private flame: THREE.Mesh;
  private wheelSpin = 0;
  private shadow: THREE.Mesh;
  private body!: THREE.Group;
  private hb: HitboxInfo;
  private scene: THREE.Object3D;
  private wheelHolders: THREE.Group[] = [];
  private modelWheels: THREE.Group[] = [];
  private disposed = false;

  constructor(hb: HitboxInfo, st: ResolvedStyle, scene: THREE.Object3D) {
    this.scene = scene; this.hb = hb;
    const [L, W, H] = hb.size, [ox, , oz] = hb.offset;
    const prof = PROFILES[st.body] ?? PROFILES.pivot;
    const body = new THREE.Group(); this.root.add(body); this.body = body;
    const back = ox - L / 2, bot = oz - H / 2;
    const at = (fx: number, fy: number): P => [back + fx * L, bot + fy * H];
    const shape = new THREE.Shape();
    prof.pts.forEach(([fx, fy], i) => { const [x, y] = at(fx, fy); if (i) shape.lineTo(x, y); else shape.moveTo(x, y); });
    shape.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: W * 0.88, bevelEnabled: true, bevelSize: 3, bevelThickness: 3, bevelSegments: 2 });
    bodyGeo.translate(0, 0, -W * 0.44);
    const paint = new THREE.MeshStandardMaterial({ color: st.paint, metalness: 0.35, roughness: 0.35 });
    const bodyMesh = new THREE.Mesh(bodyGeo, paint); bodyMesh.castShadow = true; body.add(bodyMesh);
    // Height of the body's top surface at fraction fx of the length (walks the upper edges of the profile)
    const pts = prof.pts;
    const topAt = (fx: number) => {
      let best = 0;
      for (let i = 2; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        const lo = Math.min(x0, x1), hi = Math.max(x0, x1);
        if (fx >= lo && fx <= hi && hi > lo) best = Math.max(best, y0 + (y1 - y0) * (fx - x0) / (x1 - x0));
      }
      return bot + best * H;
    };
    const [cx, cl, ch, tilt] = prof.canopy;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(L * cl, H * ch, W * 0.62), new THREE.MeshStandardMaterial({ color: 0x0b1020, metalness: 0.6, roughness: 0.15 }));
    glass.position.set(back + cx * L, topAt(cx) + H * ch * 0.1, 0); glass.rotation.z = tilt; body.add(glass);
    const accent = new THREE.MeshStandardMaterial({ color: st.accent, roughness: 0.4, metalness: 0.2 });
    // Decal stripes follow each upper edge of the profile (nose to tail)
    if (st.decal === 0 || st.decal === 1) {
      const offsets = st.decal === 0 ? [0] : [-W * 0.16, W * 0.16];
      for (let i = 2; i < pts.length; i++) {
        const [ax, ay] = at(...pts[i - 1]), [bx, by] = at(...pts[i]);
        if (Math.min(ay, by) < bot + H * 0.3) continue; // skip the underside and the nose tip
        const len = Math.hypot(bx - ax, by - ay), ang = Math.atan2(by - ay, bx - ax);
        for (const z of offsets) {
          const seg = new THREE.Mesh(new THREE.BoxGeometry(len + 1, 1.6, W * (st.decal === 0 ? 0.14 : 0.07)), accent);
          seg.position.set((ax + bx) / 2, (ay + by) / 2 + 3.6, z); seg.rotation.z = ang; body.add(seg);
        }
      }
    }
    if (prof.wing) {
      const base = topAt(0.06);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(10, 3, W * 0.95), accent); wing.position.set(back + 6, base + 12, 0); body.add(wing);
      for (const sz of [-1, 1]) { const strut = new THREE.Mesh(new THREE.BoxGeometry(4, 12, 3), accent); strut.position.set(back + 8, base + 5, sz * W * 0.3); body.add(strut); }
    }
    // Side skirts in the accent colour
    for (const sz of [-1, 1]) { const sk = new THREE.Mesh(new THREE.BoxGeometry(L * 0.5, 3, 2), accent); sk.position.set(ox, bot + H * 0.22, sz * (W * 0.44 + 3.5)); body.add(sk); }

    // Wheels at the sim's wheel connection points, resting at their radius height
    const tire = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.9 });
    const rim = new THREE.MeshStandardMaterial({ color: st.rim, metalness: 0.75, roughness: 0.3 });
    const restZ = 17;
    for (const wp of [hb.frontWheel, hb.backWheel]) {
      for (const side of [-1, 1]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wp.radius, wp.radius, 12, 18), tire);
        wheel.rotation.x = Math.PI / 2;
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(wp.radius * 0.58, wp.radius * 0.58, 12.6, st.spokes), rim);
        wheel.add(hub);
        const holder = new THREE.Group();
        holder.position.set(wp.offset[0], wp.radius - restZ + 1, side * (wp.offset[1] + 4));
        holder.add(wheel); this.root.add(holder); this.wheelHolders.push(holder);
        wheel.castShadow = true;
        this.wheels.push(wheel);
      }
    }
    // Boost flame
    this.flame = new THREE.Mesh(new THREE.ConeGeometry(12, 78, 14, 1, true), new THREE.MeshBasicMaterial({ color: st.flameOuter, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    const core = new THREE.Mesh(new THREE.ConeGeometry(6, 44, 10, 1, true), new THREE.MeshBasicMaterial({ color: st.flameCore, depthWrite: false }));
    core.position.y = 12; this.flame.add(core);
    this.flame.rotation.z = Math.PI / 2; this.flame.position.set(back - 38, oz, 0); this.flame.visible = false;
    this.root.add(this.flame);
    // Blob shadow (cheap and readable from any camera)
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(70, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.renderOrder = 1;
    scene.add(this.shadow);
    scene.add(this.root);
    const model = BODIES.find((b) => b.id === st.body)?.model;
    if (model) loadCarAsset(model).then((a) => { if (!this.disposed) this.applyAsset(model, a, st); })
      .catch((e) => console.warn(`Car model ${model} failed to load; keeping the placeholder`, e));
  }

  /** Swap the placeholder for the modelled body and wheels (placement from CAR_FIT). */
  private applyAsset(name: string, a: CarAsset, st: ResolvedStyle) {
    const hb = this.hb, fit = CAR_FIT[name];
    if (!fit) return;
    const ground = -fit.rest;                               // arena floor in car space
    // Line the model's arches up with the physics axles (centre to centre)
    const axleMid = (hb.frontWheel.offset[0] + hb.backWheel.offset[0]) / 2;
    const bodyX = axleMid - (fit.front + fit.back) / 2;
    const mats: Record<string, () => THREE.Material> = {
      paint: () => paintMaterial(st, false),
      glass: () => paintMaterial(st, true),
      trim: () => new THREE.MeshStandardMaterial({ color: 0x14161b, metalness: 0.2, roughness: 0.7 }),
      accent: () => new THREE.MeshStandardMaterial({ color: st.accent, metalness: 0.3, roughness: 0.4 }),
      metal: () => new THREE.MeshStandardMaterial({ color: 0x8d949e, metalness: 0.9, roughness: 0.35 }),
      head: () => new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeaf4ff, emissiveIntensity: 1.6 }),
      tail: () => new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff1a1a, emissiveIntensity: 1.4 }),
    };
    for (const [part, geo] of a.body) {
      const mesh = new THREE.Mesh(geo, (mats[part] ?? mats.paint)());
      mesh.position.set(bodyX, ground, 0);
      mesh.castShadow = part === 'paint' || part === 'glass';
      this.root.add(mesh);
    }
    this.body.visible = false;
    for (const h of this.wheelHolders) h.visible = false;
    const wheelMat = wheelMaterial(st, a.wheelRadius);
    const k = fit.wheelRadius / a.wheelRadius;              // ~1: wheels keep their designed size
    for (const ax of [fit.front, fit.back]) {
      for (const side of [1, -1]) {
        const g = new THREE.Group();
        g.position.set(bodyX + ax, ground + fit.wheelRadius, side * fit.wheelZ);
        const spin = new THREE.Group(); g.add(spin);
        spin.scale.set(k, k, k * side);                     // mirror the left side so its rim faces out
        spin.add(new THREE.Mesh(a.wheel, wheelMat));
        spin.traverse((n) => { (n as THREE.Mesh).castShadow = true; });
        this.root.add(g);
        this.modelWheels.push(spin);
      }
    }
  }

  /** Replace the procedural body with an imported model, fitted to the hitbox (keeps wheels and flame). */
  setCustomBody(obj: THREE.Object3D) {
    const [L, W, H] = this.hb.size, [ox, , oz] = this.hb.offset;
    const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
    // Assume the model's longest horizontal axis is its length; rotate so it points +x
    if (size.z > size.x) obj.rotation.y = Math.PI / 2;
    const holder = new THREE.Group(); holder.add(obj);
    obj.position.sub(centre.applyEuler(obj.rotation));
    const fitted = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3());
    holder.scale.set(L / fitted.x, H * 1.3 / fitted.y, W / fitted.z);
    holder.position.set(ox, oz, 0);
    holder.traverse((n) => { (n as THREE.Mesh).castShadow = true; });
    this.body.visible = false;
    this.root.add(holder);
  }

  update(pos: THREE.Vector3, quat: THREE.Quaternion, forwardSpeed: number, boosting: boolean, demoed: boolean, dt: number, t: number) {
    this.root.visible = !demoed;
    this.root.position.copy(pos); this.root.quaternion.copy(quat);
    this.wheelSpin += (forwardSpeed / 14) * dt;
    for (const w of this.wheels) w.rotation.y = -this.wheelSpin;
    for (const w of this.modelWheels) w.rotation.z = -this.wheelSpin;
    this.flame.visible = boosting && !demoed;
    if (boosting) { const s = 0.8 + 0.35 * Math.sin(t * 60) ** 2; this.flame.scale.set(1, s, 1); }
    this.shadow.visible = !demoed && pos.y < 900;
    this.shadow.position.set(pos.x, pos.y - 15, pos.z);
    this.shadow.position.y = 1.5;
    const k = Math.max(0.25, 1 - pos.y / 900); this.shadow.scale.setScalar(k);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.35 * k;
  }

  hideShadow() { this.shadow.visible = false; }

  dispose() {
    this.disposed = true;
    this.scene.remove(this.root); this.scene.remove(this.shadow);
    const free = (o: THREE.Object3D) => o.traverse((n) => { const m = n as THREE.Mesh; if (m.geometry && !sharedGeometry.has(m.geometry)) m.geometry.dispose(); });
    free(this.root); free(this.shadow);
  }
}

// ---------- ball ----------
interface BallView { mesh: THREE.Group; shadow: THREE.Mesh; spin: THREE.Quaternion; look: string; }
function makeBall(b: BallLook): BallView {
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(b.radius * 1.05, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  return { mesh: ballObject(b), shadow, spin: new THREE.Quaternion(), look: JSON.stringify([b, !!b.asset && !!assetObject(b.asset)]) };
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
  private ball: BallView;
  private extra: BallView[] = [];
  private ballAsset: string | undefined;
  private pads: Pads;
  private predLine: THREE.Line;
  private hitboxes: (team: number, id: number) => HitboxInfo;
  private styles: (team: number, id: number) => ResolvedStyle;
  private styleKeys = new Map<number, string>();
  private models: (id: number) => string | null;
  private gltfCache = new Map<string, Promise<THREE.Object3D>>();
  readonly map: MapView;
  private showBall = true; private ballColor?: string;
  private ghost: CarModel | null = null;
  private focus = new THREE.Vector3();
  private stadium!: THREE.Group;
  private ballRadius: number;

  constructor(canvas: HTMLCanvasElement, arenaTris: Float32Array, pads: PadInfo[], ballRadius: number,
    hitboxFor: (team: number, id: number) => HitboxInfo, styleFor: (team: number, id: number) => ResolvedStyle,
    modelFor: (id: number) => string | null = () => null) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.hitboxes = hitboxFor;
    this.styles = styleFor;
    this.models = modelFor;
    this.ballRadius = ballRadius;
    const s = this.scene;
    s.background = new THREE.Color(0x0b1220);
    s.fog = new THREE.Fog(0x0b1220, 9000, 20000);
    const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x1d3b24, 1.6); s.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(2000, 6000, -1500); s.add(sun);
    this.map = new MapView(s, hemi, sun);
    applyEnvironment(this.renderer, s, 0.45);
    this.stadium = makeArena(arenaTris); s.add(this.stadium); this.map.pitchTexture = ((this.stadium.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map;
    this.pads = new Pads(pads); s.add(this.pads.group);
    this.ball = makeBall({ radius: ballRadius }); s.add(this.ball.mesh); s.add(this.ball.shadow);
    this.predLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 60, gapSize: 40, transparent: true, opacity: 0.7 }));
    this.predLine.frustumCulled = false;
    s.add(this.predLine);
  }

  resize(w: number, h: number) { this.renderer.setSize(w, h, false); }

  // Slow machine? Lower the render resolution step by step (and raise it again if there's headroom)
  private slow = 0; private frames = 0; private scale = 1;
  adapt(dt: number) {
    if (dt <= 0 || document.hidden) return;
    this.slow += dt; if (++this.frames < 90) return;
    const fps = this.frames / this.slow; this.slow = this.frames = 0;
    const next = fps < 45 ? Math.max(0.5, this.scale - 0.15) : fps > 58 ? Math.min(1, this.scale + 0.05) : this.scale;
    if (next !== this.scale) { this.scale = next; this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * next); }
  }

  setBallRadius(r: number) { this.ballRadius = r; this.refreshBall(); }
  private refreshBall() {
    const next = { radius: this.ballRadius, asset: this.ballAsset, color: this.ballColor }; if (this.ball.look === JSON.stringify([next, !!next.asset && !!assetObject(next.asset)])) return;
    this.dropBall(this.ball); this.ball = makeBall(next); this.ball.mesh.visible = this.showBall; this.scene.add(this.ball.mesh, this.ball.shadow); this.glow();
  }
  private dropBall(b: BallView) { this.scene.remove(b.mesh, b.shadow); disposeBall(b.mesh); b.shadow.geometry.dispose(); (b.shadow.material as THREE.Material).dispose(); }
  /** Looks of the map's extra balls, in the sim's order. */
  setExtraBalls(looks: BallLook[]) {
    this.extra.forEach((b) => this.dropBall(b));
    this.extra = looks.map((l) => { const b = makeBall(l); b.mesh.visible = b.shadow.visible = false; this.scene.add(b.mesh, b.shadow); return b; });
  }
  private drawBall(b: BallView, prev: Body, cur: Body, alpha: number, dt: number, flat: boolean) {
    const p = lerpPos(prev, cur, alpha), w = toThree(cur.angVel[0], cur.angVel[1], cur.angVel[2]), speed = w.length();
    b.mesh.position.copy(p);
    if (speed > 1e-4) { q.setFromAxisAngle(w.normalize(), -speed * dt); b.spin.premultiply(q); }
    b.mesh.quaternion.copy(b.spin); b.shadow.visible = flat;
    const k = Math.max(0.2, 1 - p.y / 1800);
    b.shadow.position.set(p.x, 1, p.z); b.shadow.scale.setScalar(k); (b.shadow.material as THREE.MeshBasicMaterial).opacity = 0.45 * k;
  }

  /** Swap in a map (stadium or open world, pieces and zones). `editing` draws zones as editable boxes. */
  setMap(pieces: Piece[], zones: Zone[], map: MapInfo, editing = false) {
    this.map.set(pieces, zones, map, editing);
    this.stadium.visible = this.pads.group.visible = map.base === 'arena';
    const main = mainBall(zones, map); this.showBall = map.ball && !(editing && main); this.ballAsset = main ? main.ball!.asset : map.ballAsset; this.ballColor = main?.ball!.color; this.refreshBall();
    this.ball.mesh.visible = this.showBall; this.ball.shadow.visible = false;
    (this.scene.background as THREE.Color).set(0x0b1220); this.dark = false;
    if (editing) this.setExtraBalls([]); // the editor draws them as objects you can grab
  }

  private dark = false;
  /** Only the balls can be seen from far away. Until the next setMap. */
  goDark() { this.dark = true; this.map.goDark(); (this.scene.background as THREE.Color).set(0); this.glow(); }
  private glow() { if (this.dark) for (const b of [this.ball, ...this.extra]) b.mesh.traverse((n) => { const m = (n as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m && !Array.isArray(m)) { m.fog = false; m.emissive?.set('#ffffff'); if (m.map) m.emissiveMap = m.map; m.emissiveIntensity = 0.35; m.needsUpdate = true; } }); }
  private bursts: { m: THREE.Mesh; t: number }[] = [];
  /** A quick expanding ring where a power was used. */
  burst(at: number[], kind: string) {
    const c = { punch: 0xff8a1c, shove: 0xf87171, freeze: 0x7dd3fc, magnet: 0xf472b6, swap: 0xa78bfa, grapple: 0x4ade80, sticky: 0xfacc15, twister: 0xcbd5e1, dash: 0xfef08a }[kind] ?? 0xffffff;
    const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 8, 40), new THREE.MeshBasicMaterial({ color: c, transparent: true, depthWrite: false })); m.rotation.x = Math.PI / 2; toThree(at[0], at[1], at[2], m.position); this.scene.add(m); this.bursts.push({ m, t: 0 });
  }
  private drawBursts(dt: number) { for (const b of this.bursts) { b.t += dt; b.m.scale.setScalar(80 + b.t * 1500); (b.m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - b.t * 2); if (b.t > 0.5) { this.scene.remove(b.m); b.m.geometry.dispose(); (b.m.material as THREE.Material).dispose(); } } this.bursts = this.bursts.filter((b) => b.t <= 0.5); }

  /** One picture from a given camera, as a data URL. */
  picture(cam: THREE.PerspectiveCamera, width = 1024): string {
    const c = this.renderer.domElement, w = c.width, h = c.height; this.renderer.render(this.scene, cam);
    const out = document.createElement('canvas'); out.width = Math.min(width, w); out.height = Math.round((out.width * h) / w); out.getContext('2d')!.drawImage(c, 0, 0, out.width, out.height); return out.toDataURL('image/jpeg', 0.85);
  }

  /** Everything solid you can put things on: the map's pieces, plus the stadium when it's there. */
  surfaces(skip: THREE.Object3D | Set<THREE.Object3D> | null): THREE.Object3D[] {
    const list: THREE.Object3D[] = this.map.nodes.filter((n) => n.type === 'piece' && n.obj !== skip && !(skip instanceof Set && skip.has(n.obj))).map((n) => n.obj);
    return this.stadium.visible ? [...list, this.stadium] : list;
  }

  /** See-through car that follows the best run. */
  setGhost(pose: { pos: number[]; quat: number[] } | null, hb: HitboxInfo, st: ResolvedStyle) {
    if (!pose) { if (this.ghost) this.ghost.root.visible = false; return; }
    if (!this.ghost) this.ghost = new CarModel(hb, { ...st, paint: '#ffffff' }, this.scene);
    this.ghost.update(new THREE.Vector3(...pose.pos), new THREE.Quaternion(...pose.quat), 0, false, false, 0, 0);
    this.ghost.hideShadow();
    this.ghost.root.traverse((n) => {
      const m = (n as THREE.Mesh).material as THREE.Material | undefined;
      if (m && !m.userData.ghosted) { m.userData.ghosted = true; m.transparent = true; m.opacity = 0.28; m.depthWrite = false; } n.castShadow = false;
    });
  }
  clearGhost() { this.ghost?.dispose(); this.ghost = null; }

  private loadModel(url: string): Promise<THREE.Object3D> {
    let p = this.gltfCache.get(url);
    if (!p) {
      p = import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) =>
        new Promise<THREE.Object3D>((res, rej) => new GLTFLoader().load(url, (g: { scene: THREE.Object3D }) => res(g.scene), undefined, rej)));
      this.gltfCache.set(url, p);
    }
    return p;
  }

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
    const flat = !this.map.shadows; // blob shadows only make sense on the flat stadium floor
    this.ball.mesh.visible = this.showBall;
    if (this.showBall) this.drawBall(this.ball, prev.ball, cur.ball, alpha, dt, flat); else this.ball.shadow.visible = false;
    this.extra.forEach((b, i) => {
      const c = cur.balls[i], on = !!c?.active; b.mesh.visible = on; b.shadow.visible = false;
      if (on) this.drawBall(b, prev.balls[i]?.active ? prev.balls[i].body : c.body, c.body, alpha, dt, flat);
    });

    if (this.bursts.length) this.drawBursts(dt);
    // Cars (create/remove models as cars come and go)
    const seen = new Set<number>(), spots = new Map<number, THREE.Vector3>();
    for (const c of cur.cars) {
      seen.add(c.id);
      let model = this.cars.get(c.id);
      const st = this.styles(c.team, c.id), url0 = this.models(c.id), key = JSON.stringify(st) + c.team + JSON.stringify(this.hitboxes(c.team, c.id)) + (url0 ? url0.length + url0.slice(-64) : '');
      if (!model || this.styleKeys.get(c.id) !== key) {
        model?.dispose();
        model = new CarModel(this.hitboxes(c.team, c.id), st, this.scene);
        this.cars.set(c.id, model); this.styleKeys.set(c.id, key);
        const url = this.models(c.id);
        if (url) {
          const target = model;
          this.loadModel(url).then((obj) => { if (this.cars.get(c.id) === target) target.setCustomBody(obj.clone(true)); })
            .catch((e) => console.warn('Could not load car model', e));
        }
      }
      const p = prev.cars.find((x) => x.id === c.id) ?? c;
      const pos = lerpPos(p.body, c.body, alpha);
      const qa = bodyQuat(p.body, new THREE.Quaternion()), qb = bodyQuat(c.body, new THREE.Quaternion());
      const fv = c.body.rot[0] * c.body.vel[0] + c.body.rot[1] * c.body.vel[1] + c.body.rot[2] * c.body.vel[2];
      if (this.names.size) spots.set(c.id, pos.clone()); model.update(pos, qa.slerp(qb, alpha), fv, boosting.get(c.id) ?? false, c.isDemoed, dt, t);
      if (!flat) model.hideShadow();
    }
    for (const [id, model] of this.cars) if (!seen.has(id)) { model.dispose(); this.cars.delete(id); this.styleKeys.delete(id); }
    if (this.dome && this.bare) this.dome.visible = false;
    { const c = this.prey === null || this.bare ? undefined : cur.cars.find((q) => q.id === this.prey), m = this.preyRing; m.visible = !!c; (m.material as THREE.MeshBasicMaterial).color.setHex(this.ice ? 0x38bdf8 : 0xf43f5e); if (c) { const p = prev.cars.find((q) => q.id === c.id) ?? c; m.position.copy(lerpPos(p.body, c.body, alpha)); m.scale.setScalar(95 + Math.sin(t * 12) * 8); } }
    if (this.names.size || this.tags.size) this.drawTags(cur.cars, (id) => spots.get(id) ?? null);
    this.pads.update(cur.padActive, t);
  }

  // ---------- other players ----------
  private tags = new Map<number, { s: THREE.Sprite; name: string }>(); private names = new Map<number, string>();
  /** Names to float over cars (everyone's but your own). */
  setNames(names: Map<number, string>) { this.names = names; }
  /** Name tags and the safe zone are for playing: the editor hides them. */
  bare = false;
  private drawTags(cars: SimState['cars'], at: (id: number) => THREE.Vector3 | null) {
    for (const [id, t] of this.tags) if (this.bare || this.names.get(id) !== t.name || !cars.some((c) => c.id === id)) { this.scene.remove(t.s); t.s.material.map?.dispose(); t.s.material.dispose(); this.tags.delete(id); }
    for (const c of cars) {
      const name = this.bare ? '' : this.names.get(c.id), p = at(c.id); if (!name || !p) continue; let t = this.tags.get(c.id);
      if (!t) {
        const tex = canvasTexture(512, 96, (g) => { g.font = '700 46px "Space Grotesk", Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; const w = Math.min(500, g.measureText(name).width + 44); g.fillStyle = 'rgba(8,14,26,.72)'; g.beginPath(); g.roundRect(256 - w / 2, 12, w, 72, 20); g.fill(); g.fillStyle = c.team ? '#ffb26b' : '#8fc4ff'; g.fillText(name, 256, 50, 470); });
        t = { name, s: new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false })) }; t.s.scale.set(0.24, 0.045, 1); t.s.renderOrder = 10; this.scene.add(t.s); this.tags.set(c.id, t);
      }
      t.s.position.set(p.x, p.y + 125, p.z); t.s.visible = !c.isDemoed;
    }
  }
  private dome: THREE.Mesh | null = null;
  /** Bullet Ball: a ring around the car the ball is after. */
  prey: number | null = null; ice = false; private made: THREE.Mesh | null = null;
  private get preyRing() { if (!this.made) { this.made = new THREE.Mesh(new THREE.TorusGeometry(1, 0.04, 8, 40), new THREE.MeshBasicMaterial({ color: 0xf43f5e })); this.made.rotation.x = Math.PI / 2; this.scene.add(this.made); } return this.made; }
  /** Knockout's safe zone. */
  setDome(d: { mid: number[]; r: number } | null) {
    if (!d) { if (this.dome) this.dome.visible = false; return; }
    if (!this.dome) {
      this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 28), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: 'varying vec3 n; varying vec3 v; varying vec3 o; void main(){ o=position; n=normalize(normalMatrix*normal); vec4 p=modelViewMatrix*vec4(position,1.); v=normalize(-p.xyz); gl_Position=projectionMatrix*p; }',
        fragmentShader: 'varying vec3 n; varying vec3 v; varying vec3 o; void main(){ float r=pow(1.-abs(dot(normalize(n),normalize(v))),2.); float g=smoothstep(.93,1.,abs(fract(atan(o.z,o.x)*7.64)-.5)*2.)+smoothstep(.93,1.,abs(fract(o.y*8.)-.5)*2.); gl_FragColor=vec4(.35,.75,1.,.05+.35*r+.10*g); }' })); this.scene.add(this.dome);
    }
    this.dome.visible = true; toThree(d.mid[0], d.mid[1], d.mid[2], this.dome.position); this.dome.scale.setScalar(d.r);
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
