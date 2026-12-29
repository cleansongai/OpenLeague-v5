// In-world map editor. It edits the live map: Tab drops you into it on the spot and back again, with no
// build or load step. Blender-style shortcuts (G move, R rotate, S scale, Shift+D duplicate, X delete).
import * as THREE from 'three';
import { toThree } from './camera.ts';
import type { World } from './render.ts';
import { anglesFromQuat, pieceQuat } from './mapview.ts';
import { align, rest, squareUp, type V3 } from './snap.ts';
import type { Creative } from './settings.ts';
import { BUILT_IN_MAPS } from './maps.ts';
import { MINI_GAMES } from './rounds.ts';
import { BALL_PRESETS, GAME_MODES, ballSlots, clampMap, clampPiece, clampZone, localTriangles, MAX_BALLS, PIECE_KINDS, ZONE_KINDS, zoneStyle, type Move, type Piece, type PieceKind, type Rules, type Zone, type ZoneKind } from './pieces.ts';
import { ACCEPT, importFile } from './assets.ts';

const count = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Drag from the palette (create) or of a selected object (move along surfaces). */
interface Drag {
  kind: string | null;              // null = an existing object
  node: THREE.Object3D; item: Piece | Zone; before: string; prevSel: Sel | null;
  rot: number; turn: number; tilt: { pitch: number; roll: number };
  offset: [number, number];         // from the cursor's spot to the object's centre, so it doesn't jump
  x: number; y: number; over: boolean; free: boolean; lean: boolean;
}
const isBall = (z: Zone) => z.kind === 'ball' || z.kind === 'ballspawn';

/** Small shaded drawing of a shape for its tooltip, made from the same triangles you drive on. */
const drawings = new Map<string, string>();
function drawing(kind: PieceKind): string {
  const have = drawings.get(kind); if (have) return have;
  const k = PIECE_KINDS.find((q) => q.kind === kind)!, t = localTriangles(clampPiece({ kind, w: k.w, l: k.l, h: k.h }));
  const a = -0.75, e = 0.5, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e);
  const view = (x: number, y: number, z: number) => { const u = x * ca - y * sa, v = x * sa + y * ca; return [u, -(z * ce + v * se), v * ce - z * se]; }; // right, down, depth
  const faces: { d: number; s: number; p: number[][] }[] = []; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < t.length; i += 9) {
    const p = [0, 3, 6].map((j) => view(t[i + j], t[i + j + 1], t[i + j + 2]));
    const ux = t[i + 3] - t[i], uy = t[i + 4] - t[i + 1], uz = t[i + 5] - t[i + 2], vx = t[i + 6] - t[i], vy = t[i + 7] - t[i + 1], vz = t[i + 8] - t[i + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], len = Math.hypot(...n) || 1;
    faces.push({ d: p[0][2] + p[1][2] + p[2][2], s: Math.abs(n[2] / len) * 0.55 + Math.abs(n[0] / len) * 0.3 + 0.2, p });
    for (const q of p) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
  }
  const f = Math.min(196 / (x1 - x0), 104 / (y1 - y0)), ox = 110 - ((x0 + x1) / 2) * f, oy = 60 - ((y0 + y1) / 2) * f;
  const svg = `<svg viewBox="0 0 220 120" aria-hidden="true">${faces.sort((p, q) => q.d - p.d).map((g) => { const c = `rgb(${[255, 176, 92].map((v) => Math.round(v * Math.min(1, g.s))).join()})`; return `<path d="M${g.p.map((q) => `${(q[0] * f + ox).toFixed(1)} ${(q[1] * f + oy).toFixed(1)}`).join('L')}Z" fill="${c}" stroke="${c}" stroke-width=".6"/>`; }).join('')}</svg>`;
  drawings.set(kind, svg); return svg;
}

export interface EditorHost {
  creative(): Creative;
  save(): void;
  /** Leave the editor and play. `from` drops the car there, facing `yaw` (degrees). */
  play(from?: { pos: [number, number, number]; yaw: number }): void;
  menu(): void;
  menuOpen(): boolean;
  toast(t: string, ms?: number): void;
}
type Sel = { type: 'piece' | 'zone'; index: number };
type Controls = { attach(o: THREE.Object3D): void; detach(): void; setMode(m: string): void; setSpace(s: string): void; getHelper(): THREE.Object3D; object?: THREE.Object3D; dragging: boolean; axis: string | null;
  setTranslationSnap(v: number | null): void; setRotationSnap(v: number | null): void; setScaleSnap(v: number | null): void; addEventListener(t: string, f: (e: { value: boolean }) => void): void; showX: boolean; showY: boolean; showZ: boolean };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class Editor {
  active = false;
  readonly cam = new THREE.PerspectiveCamera(65, 16 / 9, 8, 80000);
  private root: HTMLElement; private canvas: HTMLCanvasElement; private world: World; private host: EditorHost;
  private sel: Sel | null = null;
  private gizmo: Controls | null = null;
  private mode: 'translate' | 'rotate' | 'scale' = 'translate';
  private snap = true;
  private keys = new Set<string>();
  private look: { x: number; y: number } | null = null;
  private pan: { x: number; y: number; depth: number; height: number } | null = null;
  private yaw = -Math.PI / 2; private pitch = -0.45; private speed = 2600;
  private undoStack: string[] = []; private redoStack: string[] = []; private before = '';
  private outline: THREE.BoxHelper | null = null;
  private ray = new THREE.Raycaster();
  private downAt: { x: number; y: number } | null = null;
  private busy = '';
  private tip = document.createElement('div');
  private hint = document.createElement('div');
  private arm: { x: number; y: number; piece?: PieceKind; zone?: ZoneKind } | null = null;
  private drag: Drag | null = null;
  private level = 0;                 // height of the last surface dragged over, for placing past its edge
  private guides: THREE.BoxHelper[] = [];
  private noClickUntil = 0;

  constructor(root: HTMLElement, canvas: HTMLCanvasElement, world: World, host: EditorHost) {
    this.root = root; this.canvas = canvas; this.world = world; this.host = host;
    this.cam.position.set(0, 1800, -3800);
    root.addEventListener('click', (e) => this.click(e));
    root.addEventListener('change', (e) => this.changed(e));
    root.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).matches('input,select')) e.stopPropagation(); });
    addEventListener('keydown', (e) => this.key(e), true);
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.look = this.pan = null; this.endDrag(false); });
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      canvas.focus();
      if (e.button === 2) { this.look = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); }
      if (e.button === 1) { e.preventDefault(); this.pan = { x: e.clientX, y: e.clientY, ...this.grab(e.clientX, e.clientY) }; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; }
      if (e.button === 0 && !this.gizmo?.axis) {
        this.downAt = { x: e.clientX, y: e.clientY };
        const top = this.nodeAt(e.clientX, e.clientY); if (this.sel && top && top === this.node()) this.arm = { x: e.clientX, y: e.clientY };
      }
    });
    // Drag from the palette, or drag the selected object. A press without movement is still an ordinary click.
    root.addEventListener('pointerdown', (e) => {
      const b = (e.target as HTMLElement).closest?.('[data-add],[data-zone]') as HTMLElement | null;
      if (this.active && b && e.button === 0 && e.pointerType !== 'touch') this.arm = { x: e.clientX, y: e.clientY, piece: b.dataset.add as PieceKind, zone: b.dataset.zone as ZoneKind };
    });
    addEventListener('pointermove', (e) => {
      if (!this.arm && !this.drag) return;
      if (!(e.buttons & 1)) { this.arm = null; this.endDrag(false); return; }
      if (this.arm && Math.hypot(e.clientX - this.arm.x, e.clientY - this.arm.y) > 6) { const a = this.arm; this.arm = null; this.beginDrag(a); }
      const d = this.drag; if (!d) return;
      d.x = e.clientX; d.y = e.clientY; d.free = e.ctrlKey || e.metaKey; d.lean = e.shiftKey; d.over = document.elementFromPoint(e.clientX, e.clientY) === this.canvas;
    });
    addEventListener('pointerup', (e) => { if (e.button !== 0) return; this.arm = null; if (this.noClickUntil > performance.now()) this.noClickUntil = performance.now() + 80; if (this.drag) { this.noClickUntil = performance.now() + 80; this.downAt = null; this.endDrag(this.drag.over); } }, true);
    addEventListener('pointercancel', () => { this.arm = null; this.endDrag(false); });
    addEventListener('keyup', (e) => this.dragKeys(e), true);
    addEventListener('wheel', (e) => { if (!this.drag) return; e.preventDefault(); e.stopImmediatePropagation(); this.drag.turn += Math.sign(e.deltaY || e.deltaX) * 15; }, { passive: false, capture: true });
    this.hint.id = 'ed-hint'; this.hint.hidden = true; document.body.append(this.hint);
    canvas.addEventListener('pointermove', (e) => {
      if (this.pan && (!this.active || !(e.buttons & 4))) this.endPan();
      if (this.active && this.pan) { this.panTo(e.clientX, e.clientY); this.pan.x = e.clientX; this.pan.y = e.clientY; return; }
      if (!this.active || !this.look) return;
      this.yaw += (e.clientX - this.look.x) * 0.0032; this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - (e.clientY - this.look.y) * 0.0032));
      this.look = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button === 1) this.endPan();
      if (!this.active) return;
      if (e.button === 2) this.look = null;
      if (e.button === 0 && this.downAt && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) < 5) this.pick(e.clientX, e.clientY);
      this.downAt = null;
    });
    canvas.addEventListener('wheel', (e) => { if (!this.active) return; e.preventDefault(); this.move(new THREE.Vector3(0, 0, -Math.sign(e.deltaY) * this.speed * 0.12)); }, { passive: false });
    this.tip.id = 'ed-tip'; this.tip.setAttribute('role', 'tooltip'); this.tip.hidden = true; document.body.append(this.tip);
    const show = (e: Event) => { const t = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null; if (t) this.showTip(t); else this.tip.hidden = true; };
    root.addEventListener('pointerover', show); root.addEventListener('focusin', (e) => { if ((e.target as HTMLElement).matches(':focus-visible')) show(e); });
    root.addEventListener('pointerleave', () => { this.tip.hidden = true; }); root.addEventListener('focusout', () => { this.tip.hidden = true; }); root.addEventListener('scroll', () => { this.tip.hidden = true; }, true);
    addEventListener('dragover', (e) => { if (this.active) e.preventDefault(); });
    addEventListener('drop', (e) => { if (!this.active) return; e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) this.importModel(f); });
  }

  private get c() { return this.host.creative(); }

  async open(at?: { pos: [number, number, number]; yaw: number }) {
    this.active = true; this.root.hidden = false; document.body.classList.add('editing');
    if (at) {
      const back = (at.yaw * Math.PI) / 180;
      this.cam.position.copy(toThree(at.pos[0] - Math.cos(back) * 900, at.pos[1] - Math.sin(back) * 900, at.pos[2] + 500));
      this.yaw = Math.atan2(Math.sin(back), Math.cos(back)); this.pitch = -0.4;
    }
    this.refresh(); this.panel();
    if (!this.gizmo) {
      const { TransformControls } = await import('three/addons/controls/TransformControls.js');
      const g = new TransformControls(this.cam, this.canvas) as unknown as Controls;
      g.addEventListener('dragging-changed', (e) => { this.world.map.held = e.value ? this.node() : null; if (e.value) this.before = this.snapshot(); else this.commitGizmo(); });
      this.gizmo = g; this.world.scene.add(g.getHelper()); this.applyMode();
    }
    if (this.active) this.attach();
  }
  close() {
    this.arm = null; this.endDrag(false);
    this.active = false; this.root.hidden = true; this.tip.hidden = true; document.body.classList.remove('editing'); this.keys.clear(); this.look = null; this.endPan();
    this.gizmo?.detach(); this.setOutline(null);
  }
  /** Tooltip beside the button: a drawing of the shape, what it's for and its starting size. */
  private showTip(t: HTMLElement) {
    const [type, kind] = t.dataset.tip!.split(':'); let html = '';
    if (type === 'piece') { const k = PIECE_KINDS.find((q) => q.kind === kind)!; html = `${drawing(k.kind)}<b>${k.name}</b><p>${k.help}</p><small>Starts at ${k.w} × ${k.l} × ${k.h} uu. A car is about 118 long and 36 tall.</small>`; }
    else if (type === 'zone') { const k = zoneStyle(kind as ZoneKind); html = `<b style="color:${k.color}">${k.name}</b><p>${k.help}</p>`; }
    else html = `<p>${esc(t.dataset.tip!)}</p>`;
    this.tip.innerHTML = html; this.tip.hidden = false;
    const r = t.getBoundingClientRect(), side = t.closest('.ed-side')?.getBoundingClientRect() ?? r, w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    this.tip.style.left = `${side.left < innerWidth / 2 ? Math.min(side.right + 8, innerWidth - w - 8) : Math.max(8, side.left - w - 8)}px`;
    this.tip.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, r.top + r.height / 2 - h / 2))}px`;
  }
  resize(w: number, h: number) { this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); }

  private dir() { return new THREE.Vector3(Math.cos(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.sin(this.yaw) * Math.cos(this.pitch)); }
  /** Move in camera space: x right, y up, z forward (negative = forward). */
  private move(v: THREE.Vector3) {
    const f = this.dir(), r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
    this.cam.position.addScaledVector(r, v.x).addScaledVector(f, -v.z); this.cam.position.y += v.y;
  }
  private endPan() { if (this.pan) this.canvas.style.cursor = ''; this.pan = null; }
  /** What the cursor grabs: its distance and height. Empty sky grabs a level 2500 uu ahead. */
  private grab(x: number, y: number) {
    let d = this.hit(x, y)[0]?.distance ?? Infinity; const dir = this.ray.ray.direction;
    if (this.c.map.base === 'arena' && dir.y < -0.02) { const floor = -this.cam.position.y / dir.y; if (floor > 0) d = Math.min(d, floor); }
    const depth = Number.isFinite(d) ? Math.max(200, Math.min(9000, d)) : 2500;
    return { depth, height: this.cam.position.y + dir.y * depth };
  }
  /** Slide level across the map so the grabbed spot stays under the cursor. */
  private panTo(x: number, y: number) {
    const p = this.pan!, at = (px: number, py: number) => {
      const r = this.canvas.getBoundingClientRect();
      this.ray.setFromCamera(new THREE.Vector2(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1), this.cam);
      const t = (p.height - this.cam.position.y) / this.ray.ray.direction.y;
      return t > 0 && t < p.depth * 3 ? this.ray.ray.direction.clone().multiplyScalar(t) : null;
    };
    this.cam.updateMatrixWorld(true);
    const a = at(p.x, p.y), b = at(x, y), c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    if (a && b) { this.cam.position.x += a.x - b.x; this.cam.position.z += a.z - b.z; return; }
    // Looking along the horizon there's no spot to follow, so move by the grab distance instead
    const k = (2 * Math.tan((this.cam.fov * Math.PI) / 360) * p.depth) / this.canvas.clientHeight, fwd = (y - p.y) * k * 1.5, side = (p.x - x) * k;
    this.cam.position.x += c * fwd - s * side; this.cam.position.z += s * fwd + c * side;
  }
  frame(dt: number, time: number) {
    const k = this.keys, fast = k.has('ShiftLeft') || k.has('ShiftRight') ? 3 : 1, d = this.speed * fast * dt;
    const typing = document.activeElement?.matches('input,select,textarea') && this.root.contains(document.activeElement);
    if (!typing) this.move(new THREE.Vector3(((k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0)) * d, ((k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0)) * d, ((k.has('KeyS') ? 1 : 0) - (k.has('KeyW') ? 1 : 0)) * d));
    this.cam.lookAt(this.cam.position.clone().add(this.dir()));
    if (this.drag) this.dragFrame();
    this.outline?.update();
    // Moving pieces rest while something is selected or dragged, so there's something still to hold
    this.world.map.update(this.sel || this.drag ? null : time * 120, this.cam.position.clone().addScaledVector(this.dir(), 1500), this.cam.position, null);
  }

  // ---------------- data ----------------
  private snapshot() { const { pieces, zones, map, assets } = this.c; return JSON.stringify({ pieces, zones, map, assets }); }
  private edit(f: () => void) { const b = this.snapshot(); f(); this.record(b); this.refresh(); this.panel(); this.attach(); }
  private record(before: string) {
    if (before === this.snapshot()) return;
    this.undoStack.push(before); if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack.length = 0; this.host.save();
  }
  private step(from: string[], to: string[]) {
    const s = from.pop(); if (!s) { this.host.toast('Nothing to ' + (from === this.undoStack ? 'undo' : 'redo')); return; }
    to.push(this.snapshot()); Object.assign(this.c, JSON.parse(s)); this.sel = null; this.host.save(); this.refresh(); this.panel(); this.attach();
  }
  refresh() { this.gizmo?.detach(); const c = this.c; this.world.setMap(c.pieces, c.zones, c.map, true); }
  private item(): Piece | Zone | null { return this.sel ? (this.sel.type === 'piece' ? this.c.pieces[this.sel.index] : this.c.zones[this.sel.index]) ?? null : null; }
  private node() { return this.sel ? this.world.map.nodes.find((n) => n.type === this.sel!.type && n.index === this.sel!.index)?.obj ?? null : null; }
  private setOutline(o: THREE.Object3D | null) {
    if (this.outline) { this.world.scene.remove(this.outline); this.outline.dispose(); this.outline = null; }
    if (o) { this.outline = new THREE.BoxHelper(o, 0xffb020); this.world.scene.add(this.outline); }
  }
  private attach() { const n = this.node(); this.setOutline(n); if (!this.gizmo) return; if (n) { this.gizmo.attach(n); this.applyMode(); } else this.gizmo.detach(); }
  private applyMode() {
    const g = this.gizmo; if (!g) return;
    g.setMode(this.mode); g.setSpace(this.mode === 'translate' ? 'world' : 'local');
    g.setTranslationSnap(this.snap ? 50 : null); g.setRotationSnap(this.snap ? Math.PI / 12 : null); g.setScaleSnap(this.snap ? 0.1 : null);
    g.showX = g.showZ = !(this.mode === 'rotate' && this.sel?.type === 'zone'); g.showY = true; // zones only turn around the vertical
  }
  private commitGizmo() {
    const n = this.node(), it = this.item(); if (!n || !it || !this.sel) return;
    const pos = n.position, s = n.scale, r2 = (v: number) => Math.round(v * 100) / 100;
    const next = { ...it, x: r2(pos.x), y: r2(pos.z), z: r2(pos.y) } as Piece & Zone;
    if (this.sel.type === 'piece') {
      if (this.mode === 'rotate') { const a = anglesFromQuat(n.quaternion); next.rot = r2(a.rot); next.pitch = r2(a.pitch); next.roll = r2(a.roll); }
      if (this.mode === 'scale') { next.w = r2(it.w * Math.abs(s.x)); next.h = r2(it.h * Math.abs(s.y)); next.l = r2(it.l * Math.abs(s.z)); }
      this.c.pieces[this.sel.index] = clampPiece(next);
    } else {
      if (this.mode === 'rotate') { const f = new THREE.Vector3(1, 0, 0).applyQuaternion(n.quaternion); next.rot = r2((Math.atan2(f.z, f.x) * 180) / Math.PI); }
      if (this.mode === 'scale') { next.l = r2(it.l * Math.abs(s.x)); next.h = r2(it.h * Math.abs(s.y)); next.w = r2(it.w * Math.abs(s.z)); }
      if (this.mode === 'scale' && it.kind === 'ball') { const k = [s.x, s.y, s.z].map(Math.abs).sort((a, b) => Math.abs(Math.log(b)) - Math.abs(Math.log(a)))[0]; next.ball = { ...(it as Zone).ball!, radius: (it as Zone).ball!.radius * k }; } // balls stay round
      this.c.zones[this.sel.index] = clampZone(next);
    }
    this.record(this.before); this.refresh(); this.panel(); this.attach();
  }

  private hit(x: number, y: number) {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.cam); this.ray.params.Line = { threshold: 15 };
    return this.ray.intersectObjects(this.world.map.group.children, true);
  }
  private pick(x: number, y: number) {
    const found: Sel[] = [];
    for (const h of this.hit(x, y)) { let o: THREE.Object3D | null = h.object; while (o && !o.userData.node) o = o.parent; if (o && !found.some((f) => f.type === o!.userData.node.type && f.index === o!.userData.node.index)) found.push(o.userData.node); }
    // Clicking the same spot again steps through what's behind
    const i = found.findIndex((f) => this.sel && f.type === this.sel.type && f.index === this.sel.index);
    this.sel = found.length ? found[(i + 1) % found.length] : null; this.panel(); this.attach();
  }
  /** Where a new object goes: the surface in the middle of the view, else just ahead. */
  private dropPoint(): [number, number, number] {
    const r = this.canvas.getBoundingClientRect(), h = this.hit(r.left + r.width / 2, r.top + r.height / 2)[0];
    let p = h && h.distance < 6000 ? h.point : null; const d = this.dir();
    if (!p && this.c.map.base === 'arena' && d.y < -0.05) { const t = -this.cam.position.y / d.y; if (t > 0 && t < 9000) p = this.cam.position.clone().addScaledVector(d, t); }
    p ??= this.cam.position.clone().addScaledVector(d, 1800);
    const q = (v: number) => (this.snap ? Math.round(v / 50) * 50 : Math.round(v)); return [q(p.x), q(p.z), q(p.y)];
  }
  private facing() { const d = Math.round((this.yaw * 180) / Math.PI / 15) * 15; return ((d % 360) + 360) % 360; }

  /** Add an object to the map's lists (without saving). Returns false if it isn't allowed. */
  private create(piece: PieceKind | undefined, zone: ZoneKind | undefined, x: number, y: number, z: number): boolean {
    const c = this.c;
    if (piece) {
      const k = PIECE_KINDS.find((q) => q.kind === piece)!;
      c.pieces.push(clampPiece({ kind: piece, x, y, z, rot: this.facing() - 90, w: k.w, l: k.l, h: k.h })); this.sel = { type: 'piece', index: c.pieces.length - 1 }; return true;
    }
    const kind = zone!, n = c.zones.filter((q) => q.kind === kind).length + 1;
    if (isBall({ kind } as Zone) && ballSlots(c.zones).length >= MAX_BALLS) { this.host.toast(`${MAX_BALLS} balls at most, counting each spawner's limit`); return false; }
    c.zones.push(clampZone({ kind, name: `${zoneStyle(kind).name} ${n}`, x, y, z, rot: this.facing(), order: Math.max(0, ...c.zones.map((q) => q.order ?? 0)) + 1 }));
    this.sel = { type: 'zone', index: c.zones.length - 1 }; return true;
  }
  private add(piece?: PieceKind, zone?: ZoneKind) { const p = this.dropPoint(); this.edit(() => { this.create(piece, zone, ...p); }); }

  // ---------------- drag to place ----------------
  private dragKeys(e: KeyboardEvent) { if (this.drag) { this.drag.free = e.ctrlKey || e.metaKey; this.drag.lean = e.shiftKey; } }
  private nodeAt(x: number, y: number) { let o: THREE.Object3D | null = this.hit(x, y)[0]?.object ?? null; while (o && !o.userData.node) o = o.parent; return o; }

  /** The solid surface under a screen point, ignoring the dragged object. */
  private surfaceAt(x: number, y: number, skip: THREE.Object3D | null): { point: V3; normal: V3; piece: Piece | null; dist: number } | null {
    const r = this.canvas.getBoundingClientRect(); this.cam.updateMatrixWorld(true);
    this.ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.cam);
    for (const h of this.ray.intersectObjects(this.world.surfaces(skip), true)) {
      if (!(h.object as THREE.Mesh).isMesh || !h.face || h.distance > 30000) continue;
      const n = h.face.normal.clone().transformDirection(h.object.matrixWorld); if (n.dot(this.ray.ray.direction) > 0) n.negate();
      let o: THREE.Object3D | null = h.object; while (o && !o.userData.node) o = o.parent;
      const point: V3 = [h.point.x, h.point.z, h.point.y], normal: V3 = [n.x, n.z, n.y];
      if (!o) { // stadium: look through its walls and roof when the camera is outside
        const inGoal = Math.abs(point[1]) > 5125, mid: V3 = inGoal ? [0, Math.sign(point[1]) * 5500, 320] : [0, 0, 1022];
        if (normal[0] * (mid[0] - point[0]) + normal[1] * (mid[1] - point[1]) + normal[2] * (mid[2] - point[2]) < 0) continue; // seen from its outer side
      }
      return { point, normal, piece: o ? this.c.pieces[o.userData.node.index] : null, dist: h.distance };
    }
    return null;
  }

  private beginDrag(a: { x: number; y: number; piece?: PieceKind; zone?: ZoneKind }) {
    const before = this.snapshot(), prevSel = this.sel, fresh = !!(a.piece || a.zone); this.tip.hidden = true;
    if (fresh) { if (!this.create(a.piece, a.zone, 0, 0, 0)) return; this.refresh(); }
    const node = this.node(), item = this.item(); if (!node || !item) return;
    const p = item as Piece, s = fresh ? null : this.surfaceAt(a.x, a.y, node), lim = Math.max(item.w, item.l) / 2;
    const off = (v: number) => Math.max(-lim, Math.min(lim, v));
    this.gizmo?.detach(); this.setOutline(node); this.world.map.held = node;
    if (s && s.normal[2] > 0.5) this.level = s.point[2]; else if (fresh && this.c.map.base === 'arena') this.level = 0;
    this.drag = { kind: fresh ? a.piece ?? a.zone! : null, node, item, before, prevSel, rot: item.rot, turn: 0, tilt: { pitch: p.pitch ?? 0, roll: p.roll ?? 0 },
      offset: s && s.normal[2] > 0.5 ? [off(item.x - s.point[0]), off(item.y - s.point[1])] : [0, 0], x: a.x, y: a.y, over: !fresh, free: false, lean: false };
    node.visible = !fresh; document.body.classList.add('dragging');
    this.hint.innerHTML = '<span><kbd>Wheel</kbd> turn</span><span><kbd>Shift</kbd> tilt to surface</span><span><kbd>Ctrl</kbd> no snapping</span><span><kbd>Esc</kbd> cancel</span>'; this.hint.hidden = false;
  }

  /** Once per frame while dragging, so flying around at the same time works too. */
  private dragFrame() {
    const d = this.drag!, it = d.item, p = it as Piece, isPiece = this.sel!.type === 'piece';
    d.node.visible = d.over; if (!d.over) { this.showGuides([]); return; }
    const s = this.surfaceAt(d.x, d.y, d.node), snap = this.snap && !d.free; let pos: V3, normal: V3 | null = null, dist = 2500;
    it.rot = d.rot + d.turn;
    if (isPiece) { p.pitch = d.tilt.pitch; p.roll = d.tilt.roll; }
    if (s) {
      dist = s.dist; normal = s.normal;
      if (d.kind && snap && s.piece && !(s.piece.pitch % 360) && !(s.piece.roll % 360)) it.rot = squareUp(d.rot, s.piece.rot) + d.turn; // new objects square up with what they land on
      if (normal[2] > 0.5) this.level = s.point[2];
      const on = normal[2] > 0.5 ? ([s.point[0] + d.offset[0], s.point[1] + d.offset[1], s.point[2]] as V3) : s.point;
      if (d.lean && isPiece) {
        const up = new THREE.Vector3(normal[0], normal[2], normal[1]), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up).multiply(pieceQuat({ rot: it.rot }));
        const a = anglesFromQuat(q); p.rot = a.rot; p.pitch = a.pitch; p.roll = a.roll; pos = s.point;
      } else pos = rest(it, { point: on, normal });
      // Against a wall, don't sink below the foot of what it's pressed to (or the pitch)
      if (normal[2] < 0.5 && !d.lean) pos[2] = Math.max(pos[2], s.piece && !d.free ? s.piece.z : this.c.map.base === 'arena' ? 0 : -Infinity);
    } else {
      // Nothing there: carry on level with the last surface, so a road can be extended past its edge
      const o = this.cam.position, r = this.ray.ray.direction, t = (this.level - o.y) / r.y;
      if (t > 0 && t < 12000) { dist = t; const flush = isPiece && p.kind === 'block'; pos = [o.x + r.x * t + d.offset[0], o.z + r.z * t + d.offset[1], this.level - (flush ? p.h : 0)]; normal = [0, 0, 1]; }
      else pos = [o.x + r.x * 2500, o.z + r.z * 2500, o.y + r.y * 2500 - it.h / 2];
    }
    let near: Piece[] = [];
    if (snap && !(d.lean && isPiece)) {
      const px = (2 * Math.tan((this.cam.fov * Math.PI) / 360) * dist) / this.canvas.clientHeight;
      const a = align(it, pos, this.c.pieces.filter((q) => q !== it), normal, Math.max(25, Math.min(400, px * 16))); pos = a.pos; near = a.with;
    }
    it.x = pos[0]; it.y = pos[1]; it.z = pos[2];
    toThree(it.x, it.y, it.z, d.node.position);
    if (isPiece) d.node.quaternion.copy(pieceQuat(p)); else d.node.rotation.set(0, (-it.rot * Math.PI) / 180, 0);
    d.node.updateMatrixWorld(true);
    this.showGuides(near);
  }
  /** Blue outlines around the pieces it's lined up with. */
  private showGuides(list: Piece[]) {
    this.guides.forEach((g) => { this.world.scene.remove(g); g.dispose(); });
    this.guides = list.map((p) => { const n = this.world.map.nodes.find((q) => q.type === 'piece' && this.c.pieces[q.index] === p)!; const g = new THREE.BoxHelper(n.obj, 0x38bdf8); this.world.scene.add(g); return g; });
  }
  private endDrag(keep: boolean) {
    const d = this.drag; if (!d) return;
    if (keep) this.dragFrame(); // the pointer may have moved since the last frame
    this.drag = null; this.showGuides([]); this.hint.hidden = true; document.body.classList.remove('dragging');
    if (keep) {
      if (this.sel!.type === 'piece') this.c.pieces[this.sel!.index] = clampPiece(d.item as Piece); else this.c.zones[this.sel!.index] = clampZone(d.item as Zone);
      this.record(d.before);
    } else { Object.assign(this.c, JSON.parse(d.before)); this.sel = d.prevSel; }
    this.refresh(); this.panel(); this.attach();
  }
  private remove() { if (!this.sel) return; const s = this.sel; this.edit(() => { (s.type === 'piece' ? this.c.pieces : this.c.zones).splice(s.index, 1); this.sel = null; }); }
  private duplicate() {
    const it = this.item(); if (!it || !this.sel) return;
    this.edit(() => {
      const copy = structuredClone(it); copy.x += 200; copy.y += 200;
      if (this.sel!.type === 'piece') { this.c.pieces.push(copy as Piece); this.sel = { type: 'piece', index: this.c.pieces.length - 1 }; }
      else { const z = copy as Zone; if (z.order) z.order = Math.max(...this.c.zones.map((q) => q.order ?? 0)) + 1; z.name = `${zoneStyle(z.kind).name} ${this.c.zones.length + 1}`; this.c.zones.push(z); this.sel = { type: 'zone', index: this.c.zones.length - 1 }; }
    });
  }
  private focusSel() { const n = this.node(); if (!n) return; const b = new THREE.Box3().setFromObject(n), r = Math.max(400, b.getSize(new THREE.Vector3()).length()); this.cam.position.copy(b.getCenter(new THREE.Vector3())).addScaledVector(this.dir(), -r * 1.1); }

  /** Look down on the whole map. */
  private overview() {
    const b = new THREE.Box3(); for (const n of this.world.map.nodes) if (n.type === 'piece' && this.c.pieces[n.index]?.y !== undefined && this.c.pieces[n.index].z > -1500) b.expandByObject(n.obj);
    if (b.isEmpty()) b.set(new THREE.Vector3(-3000, 0, -3000), new THREE.Vector3(3000, 500, 3000));
    const r = Math.min(7000, b.getSize(new THREE.Vector3()).length() * 0.5); this.pitch = -0.75; this.cam.position.copy(b.getCenter(new THREE.Vector3())).addScaledVector(this.dir(), -r * 1.15);
  }
  /** What the chosen mode still needs before it can be played, or null. */
  private missing(): string | null {
    const c = this.c, has = (k: ZoneKind) => c.zones.some((z) => z.kind === k), m = c.map.mode, g = c.map.rules.game;
    if (m === 'trials') return !has('start') && !has('finish') ? 'Still needs a Start and a Finish.' : !has('finish') ? 'Still needs a Finish.' : !has('start') ? 'Still needs a Start.' : null;
    if (m === 'mini') return g === 'coins' ? (has('coin') ? null : 'Still needs some Coins.') : g === 'survive' ? (has('ballspawn') ? null : 'Still needs a Ball spawner or two.') : !has('goal') && c.map.base === 'open' ? 'Still needs a Goal.' : !has('ball') && !c.map.ball ? 'Still needs a ball.' : null;
    if (m === 'hide' && c.map.base === 'open' && !c.pieces.length) return 'Still needs ground to drive on.';
    return null;
  }

  /** Clear out the map. Every one of these can be undone. */
  private wipe(what: 'balls' | 'objects' | 'all') {
    const c = this.c, n = { p: c.pieces.length, z: c.zones.length }, had = c.map.ball;
    this.edit(() => {
      if (what === 'balls') { c.zones = c.zones.filter((z) => !isBall(z)); c.map.ball = false; }
      if (what === 'objects') { c.pieces = []; c.zones = c.zones.filter(isBall); }
      if (what === 'all') { c.pieces = []; c.zones = []; c.assets = []; c.map.ball = false; delete c.map.ballAsset; }
      this.sel = null;
    });
    const gone = n.p - c.pieces.length + n.z - c.zones.length + (had && !c.map.ball ? 1 : 0);
    this.host.toast(gone ? `Removed ${gone} thing${gone === 1 ? '' : 's'}. Ctrl+Z brings ${gone === 1 ? 'it' : 'them'} back.` : 'Nothing to remove', 3500);
  }

  /** A 3D file worn by a ball: the selected one, or the map's main ball. It still rolls as a sphere. */
  private async importBall(f: File, main: boolean) {
    const target = main ? null : (this.item() as Zone | null);
    try {
      const { ref } = await importFile(f.name, new Uint8Array(await f.arrayBuffer())), c = this.c;
      if (target && !c.zones.includes(target)) return; // deleted or undone while it was loading
      this.edit(() => { if (!c.assets.some((a) => a.id === ref.id)) c.assets.push(ref); if (target) target.ball!.asset = ref.id; else c.map.ballAsset = ref.id; });
      this.host.toast(`${main ? 'The main ball' : target!.name} now looks like ${ref.name}`, 3000);
    } catch (e) { this.host.toast(`Import failed: ${(e as Error).message}`, 6000); }
  }

  async importModel(f: File) {
    this.busy = `Reading ${f.name}…`; this.panel();
    try {
      const { ref, parsed } = await importFile(f.name, new Uint8Array(await f.arrayBuffer())), c = this.c; this.busy = '';
      this.edit(() => {
        if (!c.assets.some((a) => a.id === ref.id)) c.assets.push(ref);
        if (parsed.size.some((s) => s > 0)) { c.pieces.push(clampPiece({ kind: 'mesh', asset: ref.id, x: parsed.base[0], y: parsed.base[1], z: parsed.base[2], w: Math.max(10, parsed.size[0]), l: Math.max(10, parsed.size[1]), h: Math.max(10, parsed.size[2]) })); this.sel = { type: 'piece', index: c.pieces.length - 1 }; }
        c.zones.push(...parsed.zones);
      });
      this.focusSel();
      this.host.toast(`${ref.name}: ${(parsed.tris.length / 9).toLocaleString('en')} collision triangles${parsed.zones.length ? `, ${parsed.zones.length} zones` : ''}. Press Tab to drive on it.`, 4500);
    } catch (e) { this.busy = ''; this.panel(); this.host.toast(`Import failed: ${(e as Error).message}`, 6000); }
  }

  playHere() {
    const [x, y, z] = this.dropPoint();
    this.host.play({ pos: [x, y, z + 30], yaw: (this.yaw * 180) / Math.PI });
  }

  // ---------------- input ----------------
  private key(e: KeyboardEvent) {
    if (!this.active || this.host.menuOpen()) return;
    if ((e.target as HTMLElement).matches?.('input,select,textarea')) { if (e.code === 'Escape' || e.code === 'Enter') (e.target as HTMLElement).blur(); return; }
    const ctrl = e.ctrlKey || e.metaKey, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (this.drag) { // only cancelling and flying while something is on the cursor
      stop(); this.dragKeys(e); if (e.code === 'Escape') { this.noClickUntil = performance.now() + 5000; this.endDrag(false); } else if (/^Key[WASDQE]$/.test(e.code)) this.keys.add(e.code);
      return;
    }
    if (e.code === 'Tab') { stop(); this.host.play(); return; }
    if (e.code === 'Escape') { stop(); if (this.sel) { this.sel = null; this.panel(); this.attach(); } else this.host.menu(); return; }
    if (ctrl && e.code === 'KeyZ') { stop(); if (e.shiftKey) this.step(this.redoStack, this.undoStack); else this.step(this.undoStack, this.redoStack); return; }
    if (ctrl && e.code === 'KeyY') { stop(); this.step(this.redoStack, this.undoStack); return; }
    if (e.shiftKey && e.code === 'KeyD' && !this.look && this.sel) { stop(); this.duplicate(); return; }
    if (e.code === 'KeyX' || e.code === 'Delete' || e.code === 'Backspace') { stop(); this.remove(); return; }
    if (e.code === 'KeyT') { stop(); this.playHere(); return; }
    if (e.code === 'KeyF') { stop(); this.focusSel(); return; }
    // S scales a selected object, as in Blender; while looking around (right mouse) it flies backwards
    const modes: Record<string, typeof this.mode> = { KeyG: 'translate', KeyR: 'rotate', ...(this.look || !this.sel ? {} : { KeyS: 'scale' }) };
    if (!ctrl && modes[e.code]) { stop(); this.mode = modes[e.code]; this.applyMode(); this.panel(); return; }
    this.keys.add(e.code); if (!ctrl) stop();
  }
  private click(e: Event) {
    if (performance.now() < this.noClickUntil) return; // the end of a drag, not a click
    const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null; if (!t) return;
    const d = t.dataset; t.blur();
    if (d.add || d.zone) this.add(d.add as PieceKind, d.zone as ZoneKind);
    else if (d.mode) { this.mode = d.mode as typeof this.mode; this.applyMode(); this.panel(); }
    else if (d.act === 'play') this.host.play();
    else if (d.act === 'here') this.playHere();
    else if (d.act === 'menu') this.host.menu();
    else if (d.act === 'snap') { this.snap = !this.snap; this.applyMode(); this.panel(); }
    else if (d.act === 'undo') this.step(this.undoStack, this.redoStack);
    else if (d.act === 'redo') this.step(this.redoStack, this.undoStack);
    else if (d.act === 'dup') this.duplicate();
    else if (d.act === 'del') this.remove();
    else if (d.wipe) this.wipe(d.wipe as 'balls' | 'objects' | 'all');
    else if (d.act === 'motion') this.edit(() => { const p = this.item() as Piece; if (p.move) delete p.move; else p.move = { dx: 0, dy: 0, dz: 600, period: 6, phase: 0, axis: 'z', rpm: 0 }; });
  }
  private changed(e: Event) {
    const t = e.target as HTMLInputElement, d = t.dataset;
    if (t.type === 'file') { const f = t.files?.[0]; if (f) { if (d.ballmodel) this.importBall(f, d.ballmodel === 'main'); else this.importModel(f); } t.value = ''; return; }
    if (d.rule) { this.edit(() => { const m = this.c.map as unknown as { rules: Record<string, unknown> }; m.rules[d.rule!] = t.type === 'number' ? Number(t.value) : t.value; this.c.map.rules = clampMap(this.c.map).rules; }); return; }
    if ('template' in d) { const m = BUILT_IN_MAPS[Number(t.value)]; if (t.value && m) { this.edit(() => { const k = structuredClone(m); Object.assign(this.c, { map: k.map, pieces: k.pieces, zones: k.zones, name: k.name }); this.c.scriptOn = false; this.sel = null; }); this.overview(); this.host.toast(`${m.name} loaded. Ctrl+Z brings your map back.`, 3500); } return; }
    if (d.map) { this.edit(() => { const m = this.c.map as unknown as Record<string, unknown>; m[d.map!] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Number(t.value) : t.value; }); return; }
    if (!d.f || !this.sel) return;
    this.edit(() => {
      const it = this.item() as unknown as Record<string, unknown>, v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Number(t.value) : t.value;
      if (d.f === 'preset') { const p = BALL_PRESETS.find((q) => q.id === v); if (p) { const b = it.ball as Zone['ball']; it.ball = { ...p.props, color: b?.color, asset: b?.asset }; } }
      else if (d.f!.startsWith('ball.')) (it.ball as Record<string, unknown>)[d.f!.slice(5)] = v;
      else if (d.f === 'name') { const old = it.name; it.name = v; for (const z of this.c.zones) if (z.target && z.target === old) z.target = String(v).slice(0, 40); } // keep links working
      else if (d.f!.startsWith('move.')) (it.move as Record<string, unknown>)[d.f!.slice(5)] = v; else it[d.f!] = d.num ? Number(v) : v;
      if (this.sel!.type === 'piece') this.c.pieces[this.sel!.index] = clampPiece(it as Partial<Piece>); else this.c.zones[this.sel!.index] = clampZone(it as Partial<Zone>);
    });
  }

  // ---------------- panels ----------------
  private panelTimer = 0;
  /** Redraw after the event has finished, so tabbing from field to field keeps the keyboard focus. */
  private panel() {
    clearTimeout(this.panelTimer);
    this.panelTimer = setTimeout(() => {
      const a = document.activeElement as HTMLElement | null, f = a && this.root.contains(a) ? a.dataset.f : undefined;
      this.draw();
      if (f) { const el = this.root.querySelector(`[data-f="${f}"]`) as HTMLInputElement | null; el?.focus(); if (el?.type === 'number') el.select(); }
    }, 0) as unknown as number;
  }
  private draw() {
    const c = this.c, it = this.item(), on = (b: boolean) => (b ? ' class="on"' : '');
    const n = (f: string, label: string, v: number, step = 10) => `<label><span>${label}</span><input type="number" data-f="${f}" step="${step}" value="${+v.toFixed(2)}"></label>`;
    const r = c.map.rules, gm = GAME_MODES.find((g) => g.id === c.map.mode)!, rn = (f: keyof Rules, label: string, step: number) => `<label><span>${label}</span><input type="number" data-rule="${f}" step="${step}" value="${r[f]}"></label>`;
    const missing = this.missing();
    let ins = `<h3>Game mode</h3><label><span>Mode</span><select data-map="mode">${GAME_MODES.map((g) => `<option value="${g.id}"${g.id === gm.id ? ' selected' : ''}>${g.name}</option>`).join('')}</select></label>
      <label><span>Start from a template</span><select data-template><option value="">choose</option>${BUILT_IN_MAPS.map((m, i) => (m.mode === gm.id ? `<option value="${i}">${esc(m.name)}</option>` : '')).join('')}</select></label><div class="grid2">
      ${gm.id === 'hide' ? `<label><span>Player</span><select data-rule="role"><option value="seek"${r.role === 'seek' ? ' selected' : ''}>Seeks</option><option value="hide"${r.role === 'hide' ? ' selected' : ''}>Hides</option></select></label>${rn('hiders', 'Hiders (1-7)', 1)}${rn('hideTime', 'Time to hide (s)', 5)}${rn('roundTime', 'Round time (s)', 10)}` : ''}
      ${gm.id === 'mini' ? `<label><span>Game</span><select data-rule="game">${MINI_GAMES.map((m) => `<option value="${m.id}"${m.id === r.game ? ' selected' : ''}>${m.name}</option>`).join('')}</select></label>${r.game === 'survive' ? '' : rn('roundTime', 'Round time (s)', 10)}` : ''}</div>
      <p${missing ? ' class="warn"' : ''}>${missing ?? gm.needs}</p><h3>Map</h3><div class="grid2">
      <label><span>World</span><select data-map="base"><option value="arena"${c.map.base === 'arena' ? ' selected' : ''}>Stadium</option><option value="open"${c.map.base === 'open' ? ' selected' : ''}>Open world</option></select></label>
      <label><span>Sky</span><select data-map="sky">${['night', 'day', 'sunset'].map((s) => `<option${s === c.map.sky ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      <label><span>Reset below</span><input type="number" data-map="killZ" step="100" value="${c.map.killZ}"></label>
      <label class="tick"><input type="checkbox" data-map="ball"${c.map.ball ? ' checked' : ''}><span>Main ball</span></label></div>
      ${c.map.ball ? this.ballModel('main', c.map.ballAsset) : ''}
      <p>${count(c.pieces.length, 'piece')}, ${count(c.zones.length, 'zone')}${c.assets.length ? `, ${count(c.assets.length, 'imported file')}` : ''}</p>
      <h3>Clear</h3><div class="chips">
        <button data-wipe="balls" data-tip="Removes placed balls and spawners, and turns the main ball off.">All balls</button>
        <button data-wipe="objects" data-tip="Removes every shape, imported model and gameplay zone. Balls stay.">All objects</button>
        <button data-wipe="all" class="danger" data-tip="Removes objects, balls and imported files. World and sky stay as they are.">Everything</button></div>
      <p>Drag shapes from the left onto the map: they snap to what's under the cursor. Click something to edit it, then drag it to slide it along surfaces. Drag with the middle mouse button to move around the map, hold the right button to look, W A S D to fly, Q E down and up, Shift faster.</p>`;
    if (it && this.sel?.type === 'piece') {
      const p = it as Piece, m = p.move, name = p.kind === 'mesh' ? c.assets.find((a) => a.id === p.asset)?.name ?? '3D model' : PIECE_KINDS.find((k) => k.kind === p.kind)!.name;
      ins = `<h3>${esc(name)}</h3><div class="grid3">${n('x', 'X', p.x, 50)}${n('y', 'Y', p.y, 50)}${n('z', 'Height', p.z, 50)}${n('rot', 'Turn°', p.rot, 5)}${n('pitch', 'Pitch°', p.pitch, 5)}${n('roll', 'Roll°', p.roll, 5)}${n('w', 'Width', p.w, 50)}${n('l', 'Length', p.l, 50)}${n('h', 'Tall', p.h, 50)}</div>
        <div class="grid2">${p.kind !== 'mesh' ? `<label><span>Colour</span><input type="color" data-f="color" value="${p.color ?? '#d9dfe8'}"></label>` : ''}<label class="tick"><input type="checkbox" data-f="ghost"${p.ghost ? ' checked' : ''}><span>No collision</span></label></div>
        <button data-act="motion"${on(!!m)}>${m ? 'Moving piece: on' : 'Make it move'}</button>
        ${m ? `<div class="grid3">${this.mv('dx', 'Move X', m, 50)}${this.mv('dy', 'Move Y', m, 50)}${this.mv('dz', 'Move up', m, 50)}${this.mv('period', 'Seconds', m, 0.5)}${this.mv('phase', 'Offset 0-1', m, 0.1)}${this.mv('rpm', 'Spin rpm', m, 1)}
          <label><span>Spin axis</span><select data-f="move.axis">${[['z', 'Up'], ['x', 'Side'], ['y', 'Forward']].map(([v, l]) => `<option value="${v}"${m.axis === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>` : ''}`;
    } else if (it) {
      const z = it as Zone, k = zoneStyle(z.kind), size = z.kind !== 'ball', b = z.ball;
      ins = `<h3 style="color:${k.color}">${k.name}</h3><p>${k.help}</p><label><span>Name</span><input data-f="name" maxlength="40" value="${esc(z.name)}"></label>
        <div class="grid3">${n('x', 'X', z.x, 50)}${n('y', 'Y', z.y, 50)}${n('z', 'Height', z.z, 50)}${size ? n('w', 'Width', z.w, 50) + n('l', 'Depth', z.l, 50) + n('h', 'Tall', z.h, 50) + n('rot', 'Facing°', z.rot, 5) : ''}
        ${z.kind === 'checkpoint' ? n('order', 'Number', z.order!, 1) : ''}${z.kind === 'launch' ? n('power', 'Speed', z.power!, 50) + n('angle', 'Angle°', z.angle!, 5) : ''}${z.kind === 'boost' ? n('power', 'Amount', z.power!, 1) : ''}</div>
        ${z.kind === 'teleport' ? `<label><span>Comes out at</span><select data-f="target"><option value="">choose a zone</option>${c.zones.filter((q) => q !== z).map((q) => `<option${q.name === z.target ? ' selected' : ''}>${esc(q.name)}</option>`).join('')}</select></label>` : ''}
        ${z.kind === 'goal' ? `<label><span>Scores for</span><select data-f="team" data-num="1"><option value="0"${z.team ? '' : ' selected'}>Blue</option><option value="1"${z.team ? ' selected' : ''}>Orange</option></select></label>` : ''}
        ${z.kind === 'ballspawn' ? `<label><span>Spawns when a car enters</span><select data-f="target"><option value="">this spawner's own area</option>${c.zones.filter((q) => q !== z && !isBall(q) && q.kind !== 'start').map((q) => `<option${q.name === z.target ? ' selected' : ''}>${esc(q.name)}</option>`).join('')}</select></label>
          <div class="grid2">${n('every', 'Also every (s, 0 = off)', z.every!, 1)}${n('max', 'Balls at once', z.max!, 1)}${n('power', 'Launch speed', z.power!, 100)}${n('angle', 'Launch angle°', z.angle!, 5)}</div>` : ''}
        ${b ? `<h3>Ball physics</h3><label><span>Start from</span><select data-f="preset"><option value="">choose a preset</option>${BALL_PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}</select></label>
          <div class="grid2">${n('ball.radius', 'Radius', b.radius, 5)}${n('ball.mass', 'Weight (car 180)', b.mass, 5)}${n('ball.bounce', 'Bounce 0-1.5', b.bounce, 0.05)}${n('ball.friction', 'Grip', b.friction, 0.05)}${n('ball.gravity', 'Gravity ×', b.gravity, 0.1)}${n('ball.drag', 'Air drag 0-1', b.drag, 0.01)}${n('ball.hit', 'Hit power ×', b.hit, 0.1)}${n('ball.maxSpeed', 'Top speed', b.maxSpeed, 100)}
          <label><span>Colour</span><input type="color" data-f="ball.color" value="${b.color ?? '#ffffff'}"></label>${z.kind === 'ball' ? `<label class="tick"><input type="checkbox" data-f="hover"${z.hover ? ' checked' : ''}><span>Hang until hit</span></label>` : ''}</div>
          ${this.ballModel('sel', b.asset)}` : ''}`;
    }
    const chips = (balls: boolean) => ZONE_KINDS.filter((k) => isBall({ kind: k.kind } as Zone) === balls).map((k) => `<button data-zone="${k.kind}" data-tip="zone:${k.kind}" aria-description="${esc(k.help)}"><b style="background:${k.color}"></b>${k.name}</button>`).join('');
    this.tip.hidden = true;
    this.root.innerHTML = `<div class="ed-bar" role="toolbar" aria-label="Editor tools">
        <button data-act="play" class="go">Play <kbd>Tab</kbd></button><button data-act="here">Drive from here <kbd>T</kbd></button><i></i>
        <button data-mode="translate"${on(this.mode === 'translate')}>Move <kbd>G</kbd></button><button data-mode="rotate"${on(this.mode === 'rotate')}>Rotate <kbd>R</kbd></button><button data-mode="scale"${on(this.mode === 'scale')}>Scale <kbd>S</kbd></button><button data-act="snap"${on(this.snap)} aria-pressed="${this.snap}">Snap</button><i></i>
        <button data-act="undo"${this.undoStack.length ? '' : ' disabled'}>Undo</button><button data-act="redo"${this.redoStack.length ? '' : ' disabled'}>Redo</button><button data-act="menu">Menu</button></div>
      <div class="ed-side ed-add"><h3>Import a 3D file</h3><label class="filebtn">Choose or drop a file<input type="file" accept="${ACCEPT}"></label><p>${this.busy ? esc(this.busy) : '.glb .fbx .obj .stl, straight from Blender. Collision is automatic.'}</p>
        <h3>Shapes</h3><p>Drag onto the map, or click to add in the middle.</p><div class="chips">${PIECE_KINDS.map((k) => `<button data-add="${k.kind}" data-tip="piece:${k.kind}" aria-description="${esc(k.help)}">${k.name}</button>`).join('')}</div>
        <h3>Balls</h3><div class="chips">${chips(true)}</div>
        <h3>Gameplay</h3><div class="chips">${chips(false)}</div></div>
      <div class="ed-side ed-ins">${ins}${it ? '<div class="chips"><button data-act="dup">Duplicate <kbd>Shift D</kbd></button><button data-act="del">Delete <kbd>X</kbd></button></div>' : ''}</div>`;
  }
  /** Pick or upload the 3D model a ball wears. */
  private ballModel(which: 'main' | 'sel', asset?: string) {
    const attr = which === 'main' ? 'data-map="ballAsset"' : 'data-f="ball.asset"';
    return `<label><span>${which === 'main' ? 'Main ball model' : 'Model'}</span><select ${attr}><option value="">OpenLeague ball</option>${this.c.assets.map((a) => `<option value="${a.id}"${a.id === asset ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="filebtn">Upload a ball model<input type="file" accept="${ACCEPT}" data-ballmodel="${which}"></label>`;
  }
  private mv(k: keyof Move, label: string, m: Move, step: number) { return `<label><span>${label}</span><input type="number" data-f="move.${k}" step="${step}" value="${m[k]}"></label>`; }
}
