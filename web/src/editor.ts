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
import { assetTriangles } from './assets.ts';
import { BUILD_MODES, COMMANDS, problems, run, type BuildMode, type Command, type Draft } from './commands.ts';
import { BALL_PRESETS, GAME_MODES, ballSlots, clampMap, clampPiece, clampZone, MAX_BALLS, PIECE_KINDS, ZONE_KINDS, zoneStyle, type Move, type Piece, type PieceKind, type Rules, type Zone, type ZoneKind } from './pieces.ts';
import { ACCEPT, hydrate, importFile } from './assets.ts';
import { BUILDER_ICONS, CATEGORIES, drawing, layPart, loadParts, makePart, middle, partPicture, saveParts, shift, TOOL_ICONS, ZONE_ICONS, type Part } from './inventory.ts';
import { STADIUM_PARTS } from './stadium.ts';
import { dropUsualBall, syncBall } from './mainball.ts';
import { mirrorEdit, mirrorPiece, mirrorZone, MIRRORS, type MirrorMode } from './mirror.ts';

const count = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Drag from the palette (create) or of a selected object (move along surfaces). */
interface Drag {
  kind: string | null;              // null = an existing object
  node: THREE.Object3D; item: Piece | Zone; before: string; prevSel: Sel | null;
  rot: number; turn: number; tilt: { pitch: number; roll: number };
  offset: [number, number];         // from the cursor's spot to the object's centre, so it doesn't jump
  x: number; y: number; over: boolean; free: boolean; lean: boolean;
}
/** Several objects moving as one: a selected group, or a saved part coming out of the inventory. */
interface GroupDrag { base: (Piece | Zone)[]; at: V3; d: V3; turn: number; from: V3 | null; before: string; prev: Sel[]; fresh: boolean; x: number; y: number; over: boolean; free: boolean; }
type Tool = 'paint' | 'erase' | null;
const PAINTS = ['#e2e8f0', '#64748b', '#1e293b', '#ef4444', '#fb923c', '#facc15', '#22c55e', '#2dd4bf', '#3b82f6', '#a855f7', '#f472b6'];
const isBall = (z: Zone) => z.kind === 'ball' || z.kind === 'ballspawn';

export interface EditorHost {
  creative(): Creative;
  save(): void;
  /** Leave the editor and play. `from` drops the car there, facing `yaw` (degrees). */
  play(from?: { pos: [number, number, number]; yaw: number }): void;
  menu(): void;
  menuOpen(): boolean;
  tutorial(): void;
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
  /** The selected object. With several selected it's the last one, and `group` has them all. */
  private one: Sel | null = null; private group: Sel[] = [];
  private get sel() { return this.one; } private set sel(s: Sel | null) { this.one = s; this.group = []; this.wall = null; }
  private wall: { x: number; y: number } | null = null; // where the built-in stadium was clicked
  private tool: Tool = null; private brush = '#3b82f6';
  private mirror: MirrorMode | null = null; private lastMirror: MirrorMode | null = null; private quiet = false; private planes = new THREE.Group(); private twins: THREE.Object3D[] = [];
  private pivot = new THREE.Object3D(); private pivotAt: V3 = [0, 0, 0]; private groupDrag: GroupDrag | null = null;
  private box: { x0: number; y0: number; x1: number; y1: number; add: boolean } | null = null; private boxEl!: HTMLElement;
  private cat = 'blocks'; private mapOpen = false; private parts: Part[] = loadParts(); private partName = '';
  private mouse: { x: number; y: number } | null = null; private hovered: THREE.Object3D | null = null; private stroke: THREE.Object3D | null = null;
  private html = new Map<string, string>();
  private gizmo: Controls | null = null;
  private mode: 'translate' | 'rotate' | 'scale' = 'translate';
  private snap = true;
  private keys = new Set<string>(); private sink = 0; // sink: seconds Ctrl has been held; -1 = it's part of a shortcut or a click
  private look: { x: number; y: number } | null = null;
  private pan: { x: number; y: number; depth: number; height: number } | null = null;
  private yaw = -Math.PI / 2; private pitch = -0.45; private speed = 2600;
  private undoStack: string[] = []; private redoStack: string[] = []; private before = '';
  private outlines: THREE.BoxHelper[] = [];
  private ray = new THREE.Raycaster();
  private downAt: { x: number; y: number } | null = null;
  private busy = '';
  private tip = document.createElement('div');
  private hint = document.createElement('div');
  private arm: { x: number; y: number; piece?: PieceKind; zone?: ZoneKind; part?: number; group?: boolean } | null = null;
  private drag: Drag | null = null;
  private level = 0;                 // height of the last surface dragged over, for placing past its edge
  private guides: THREE.BoxHelper[] = [];
  private noClickUntil = 0;
  private build: BuildMode | 'free' = 'free';
  private vals: Record<string, Record<string, unknown>> = {};  // what's typed into the build tools
  private road: { base: string; points: V3[]; dots: THREE.Mesh[]; closed: boolean } | null = null; // being drawn
  private report: string[] | null = null;
  private did = { looked: 0, flew: 0, panned: 0, undone: 0 }; // for the lessons
  private openTools = new Set(['ring_run', 'road', 'gates', 'pitch', 'sumo', 'building']);

  constructor(root: HTMLElement, canvas: HTMLCanvasElement, world: World, host: EditorHost) {
    this.root = root; this.canvas = canvas; this.world = world; this.host = host;
    this.cam.position.set(0, 1800, -3800);
    root.innerHTML = `<div class="ed-bar" role="toolbar" aria-label="Editor"></div><div class="ed-rail" role="toolbar" aria-label="Tools" aria-orientation="vertical"></div><div class="ed-strip"></div><div class="ed-side ed-add"></div><div class="ed-side ed-ins"></div><div class="ed-dock"></div><div id="ed-box" hidden></div>`;
    this.boxEl = root.querySelector('#ed-box')!; world.scene.add(this.pivot, this.planes); this.planes.visible = false;
    root.addEventListener('click', (e) => this.click(e));
    root.addEventListener('change', (e) => this.changed(e));
    root.addEventListener('toggle', (e) => { const t = e.target as HTMLDetailsElement; if (!t.isConnected || !t.dataset?.tool) return; if (t.open) this.openTools.add(t.dataset.tool); else this.openTools.delete(t.dataset.tool); }, true);
    root.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).matches('input,select')) e.stopPropagation(); });
    addEventListener('keydown', (e) => this.key(e), true);
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    // Ctrl+W (down and forward) closes the tab and a page can't stop that, only have the browser ask first
    addEventListener('beforeunload', (e) => { if (this.active && (this.keys.has('ControlLeft') || this.keys.has('ControlRight'))) e.preventDefault(); });
    addEventListener('blur', () => { this.keys.clear(); this.look = this.pan = null; this.endDrag(false); });
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      canvas.focus(); if (e.button === 0 && e.ctrlKey) this.sink = -1;
      if (e.button === 2) { this.look = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); }
      if (e.button === 1) { e.preventDefault(); this.pan = { x: e.clientX, y: e.clientY, ...this.grab(e.clientX, e.clientY) }; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; }
      if (e.button === 0 && !this.gizmo?.axis) {
        this.downAt = { x: e.clientX, y: e.clientY };
        const top = this.nodeAt(e.clientX, e.clientY);
        if (this.tool === 'paint') { this.stroke = null; this.paint(top); }
        else if (!this.tool && !this.road && top && this.nodes().includes(top)) this.arm = { x: e.clientX, y: e.clientY, group: this.group.length > 0 };
      }
    });
    // Drag from the palette, or drag the selected object. A press without movement is still an ordinary click.
    root.addEventListener('pointerdown', (e) => {
      const b = (e.target as HTMLElement).closest?.('[data-add],[data-zone],[data-part]') as HTMLElement | null;
      if (this.active && b && e.button === 0 && e.pointerType !== 'touch') this.arm = { x: e.clientX, y: e.clientY, piece: b.dataset.add as PieceKind, zone: b.dataset.zone as ZoneKind, part: b.dataset.part ? Number(b.dataset.part) : undefined };
    });
    addEventListener('pointermove', (e) => {
      if (!this.arm && !this.drag && !this.groupDrag) return;
      if (!(e.buttons & 1)) { this.arm = null; this.endDrag(false); return; }
      if (this.arm && Math.hypot(e.clientX - this.arm.x, e.clientY - this.arm.y) > 6) { const a = this.arm; this.arm = null; if (a.group || a.part !== undefined) this.beginGroup(a); else this.beginDrag(a); }
      const d = this.drag ?? this.groupDrag; if (!d) return;
      d.x = e.clientX; d.y = e.clientY; d.free = e.ctrlKey || e.metaKey; if ('lean' in d) d.lean = e.shiftKey; d.over = document.elementFromPoint(e.clientX, e.clientY) === this.canvas;
    });
    addEventListener('pointerup', (e) => { if (e.button !== 0) return; this.arm = null; if (this.noClickUntil > performance.now()) this.noClickUntil = performance.now() + 80; const g = this.drag ?? this.groupDrag; if (g) { this.noClickUntil = performance.now() + 80; this.downAt = null; this.endDrag(g.over); } }, true);
    addEventListener('pointercancel', () => { this.arm = null; this.endDrag(false); });
    addEventListener('keyup', (e) => this.dragKeys(e), true);
    addEventListener('wheel', (e) => { const g = this.drag ?? this.groupDrag; if (!g) return; e.preventDefault(); e.stopImmediatePropagation(); g.turn += Math.sign(e.deltaY || e.deltaX) * 15; }, { passive: false, capture: true });
    this.hint.id = 'ed-hint'; this.hint.hidden = true; document.body.append(this.hint);
    canvas.addEventListener('pointerleave', () => { this.mouse = null; });
    canvas.addEventListener('pointermove', (e) => {
      this.mouse = { x: e.clientX, y: e.clientY };
      if (this.active && this.downAt && (e.buttons & 1) && !this.arm && !this.drag && !this.groupDrag && !this.gizmo?.dragging && !this.road) {
        if (this.tool === 'paint') this.paint(this.nodeAt(e.clientX, e.clientY));
        else if (!this.tool && (this.box || Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 6)) {
          this.box = { x0: Math.min(e.clientX, this.downAt.x), y0: Math.min(e.clientY, this.downAt.y), x1: Math.max(e.clientX, this.downAt.x), y1: Math.max(e.clientY, this.downAt.y), add: e.shiftKey };
          const b = this.box; this.boxEl.hidden = false; Object.assign(this.boxEl.style, { left: `${b.x0}px`, top: `${b.y0}px`, width: `${b.x1 - b.x0}px`, height: `${b.y1 - b.y0}px` });
        }
      }
      if (this.pan && (!this.active || !(e.buttons & 4))) this.endPan();
      if (this.active && this.pan) { this.panTo(e.clientX, e.clientY); this.pan.x = e.clientX; this.pan.y = e.clientY; return; }
      if (!this.active || !this.look) return;
      this.did.looked += Math.hypot(e.clientX - this.look.x, e.clientY - this.look.y); this.yaw += (e.clientX - this.look.x) * 0.0032; this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - (e.clientY - this.look.y) * 0.0032));
      this.look = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button === 1) this.endPan();
      if (!this.active) return;
      if (e.button === 2) this.look = null;
      if (e.button === 0 && this.downAt && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) < 5) if (this.road) this.roadPoint(e.clientX, e.clientY); else if (this.tool === 'erase') this.erase(e.clientX, e.clientY); else if (this.tool !== 'paint') this.pick(e.clientX, e.clientY, e.shiftKey || e.ctrlKey || e.metaKey);
      if (e.button === 0 && this.box) this.endBox();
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
  /** The map was changed from outside. */
  reload() { this.road?.dots.forEach((d) => this.world.scene.remove(d)); this.road = null; this.sel = null; this.refresh(); this.panel(); this.attach(); }
  /** A camera for pictures: from a place looking at another (sim axes), or over the whole map. */
  viewFrom(from?: number[], at?: number[]) {
    const keep = { p: this.cam.position.clone(), yaw: this.yaw, pitch: this.pitch }, cam = this.cam.clone();
    if (from && at) { toThree(from[0], from[1], from[2], cam.position); cam.lookAt(toThree(at[0], at[1], at[2])); }
    else { this.yaw = -Math.PI / 2 + 0.35; this.overview(); cam.position.copy(this.cam.position); cam.lookAt(this.cam.position.clone().add(this.dir())); this.cam.position.copy(keep.p); this.yaw = keep.yaw; this.pitch = keep.pitch; }
    cam.updateMatrixWorld(true); return cam;
  }

  // ---------------- build modes ----------------
  private args(cmd: Command) { const v = (this.vals[cmd.id] ??= {}); for (const a of cmd.args) if (!a.hidden && !(a.id in v)) v[a.id] = a.def; return v; }
  /** Something is on the cursor or a gizmo is held. */
  get dragging() { return !!this.drag || !!this.groupDrag || !!this.gizmo?.dragging; }
  /** What a lesson can check. */
  lessonState() { return { ...this.did, build: this.build as string, drawing: !!this.road, checked: !!this.report, selected: this.item() ?? null, open: (tool: string) => this.openTools.has(tool) }; }
  resetCounts() { this.did = { looked: 0, flew: 0, panned: 0, undone: 0 }; }
  /** A clean slate: another map, nothing to undo into, camera at a place (sim axes, degrees). */
  begin(cam?: { pos: number[]; yaw: number; pitch: number }) {
    if (this.road) { this.road.dots.forEach((d) => this.world.scene.remove(d)); this.road = null; }
    this.undoStack.length = this.redoStack.length = 0; this.sel = null; this.build = 'free'; this.mode = 'translate'; this.tool = null; this.mapOpen = false; this.setMirror(null); this.applyMode();
    if (cam) { toThree(cam.pos[0], cam.pos[1], cam.pos[2], this.cam.position); this.yaw = (cam.yaw * Math.PI) / 180; this.pitch = (cam.pitch * Math.PI) / 180; }
    this.refresh(); this.panel(); this.attach();
  }
  private command(cmd: Command, extra: Record<string, unknown> = {}) {
    const empty = !this.c.pieces.length, raw: Record<string, unknown> = { ...this.args(cmd), ...extra };
    if (cmd.place && !('x' in raw)) {
      const [x, y, z] = empty ? [0, 0, 0] : this.dropPoint(); Object.assign(raw, { x, y, z, facing: empty ? 90 : this.facing() });
      if (cmd.id === 'ring') { const p = this.cam.position, d = this.dir(); Object.assign(raw, { x: p.x + d.x * 500, y: p.z + d.z * 500, z: p.y + d.y * 500, facing: (this.yaw * 180) / Math.PI, climb: (this.pitch * 180) / Math.PI }); }
    }
    if (['gates', 'obstacles'].includes(cmd.id) && this.sel?.type === 'piece' && (this.item() as Piece).kind === 'road') raw.piece = this.sel.index;
    this.quiet = !['ring', 'hoop'].includes(cmd.id); // whole builds have their own idea of symmetry
    try { let msg = ''; this.edit(() => { msg = run(this.c as unknown as Draft, cmd.id, raw, { assets: assetTriangles }); this.sel = null; this.report = null; }); this.host.toast(msg, 3000); if (empty && this.c.pieces.length && cmd.id !== 'take_apart') this.overview(); }
    catch (e) { this.host.toast((e as Error).message, 5000); }
    this.quiet = false;
  }
  private startRoad() { this.tool = null; this.sel = null; this.attach(); this.road = { base: this.snapshot(), points: [], dots: [], closed: false }; this.level = Math.max(this.level, 0); this.panel(); }
  private roadPoint(x: number, y: number) {
    const r = this.road!, n = this.world.map.nodes.find((q) => r.points.length > 1 && q.type === 'piece' && q.index === this.c.pieces.length - 1)?.obj ?? null, s = this.surfaceAt(x, y, n), rise = Number(this.args(COMMANDS.find((q) => q.id === 'road')!).rise ?? 0), last = r.points[r.points.length - 1];
    let p: V3 | null = s && s.normal[2] > 0.4 && !last ? [s.point[0], s.point[1], s.point[2] + 5] : null;
    if (!p) { const z = last ? last[2] : this.level, o = this.cam.position, d = this.ray.ray.direction, t = (z - o.y) / d.y; if (t > 0 && t < 16000) p = [o.x + d.x * t, o.z + d.z * t, z]; } // level with the point before
    if (!p) { this.host.toast('Look down at where the road should go, or press P to put a point where you are'); return; }
    this.addPoint([p[0], p[1], p[2] + (last ? rise : 0)]);
  }
  private addPoint(p: V3) { const q = p.map((v) => (this.snap ? Math.round(v / 50) * 50 : Math.round(v))) as V3, l = this.road!.points[this.road!.points.length - 1]; if (l && Math.hypot(q[0] - l[0], q[1] - l[1], q[2] - l[2]) < 150) return; this.road!.points.push(q); this.drawRoad(); }
  private drawRoad() {
    const r = this.road!, a = this.args(COMMANDS.find((q) => q.id === 'road')!); Object.assign(this.c, JSON.parse(r.base));
    if (r.points.length > 1) try { run(this.c as unknown as Draft, 'road', { width: a.width, bank: a.bank, rails: a.rails, points: r.points, closed: r.closed }); } catch (e) { r.points.pop(); this.host.toast((e as Error).message, 4000); }
    this.refresh(); r.dots.forEach((d) => { this.world.scene.remove(d); d.geometry.dispose(); });
    r.dots = r.points.map((p) => { const d = new THREE.Mesh(new THREE.SphereGeometry(45, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffb020 })); toThree(p[0], p[1], p[2] + 40, d.position); this.world.scene.add(d); return d; }); this.panel();
  }
  private endRoad(keep: boolean) {
    const r = this.road; if (!r) return; r.dots.forEach((d) => { this.world.scene.remove(d); d.geometry.dispose(); }); this.road = null;
    if (!keep || r.points.length < 2) Object.assign(this.c, JSON.parse(r.base)); else { this.sel = { type: 'piece', index: this.c.pieces.length - 1 }; this.record(r.base); this.host.toast('Road done. "Gates along a road" turns it into a race.', 3500); }
    this.refresh(); this.panel(); this.attach();
  }
  private field(cmd: Command, a: Command['args'][number]) {
    const v = this.args(cmd)[a.id] ?? a.def, d = `data-cmd="${cmd.id}" data-arg="${a.id}"${a.help ? ` title="${esc(a.help)}"` : ''}`;
    if (a.type === 'check') return `<label class="tick"><input type="checkbox" ${d}${v ? ' checked' : ''}><span>${esc(a.label)}</span></label>`;
    if (a.type === 'select') return `<label><span>${esc(a.label)}</span><select ${d}>${a.options!.map(([k, n]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
    return `<label><span>${esc(a.label)}</span><input type="number" ${d} step="${a.step ?? 1}" min="${a.min}" max="${a.max}" value="${v}"></label>`;
  }
  private tools(mode: BuildMode) {
    const m = BUILD_MODES.find((q) => q.id === mode)!, list = COMMANDS.filter((q) => q.mode === mode); let h = `<p>${m.blurb}</p>`;
    if (mode === 'twists') return `${h}${list.map((q) => { const id = q.id.slice(6), on = !!this.c.map.twists && id in this.c.map.twists, t = q.args[1], v = this.c.map.twists?.[id] ?? this.args(q).value; return `<div class="twist${on ? ' on' : ''}"><label class="tick" data-tip="${esc(q.help)}"><input type="checkbox" data-twist="${id}"${on ? ' checked' : ''}><span>${q.title}</span></label>${t.min === t.max ? '' : `<label><span>${t.label}</span><input type="number" data-twistval="${id}" step="${t.step}" min="${t.min}" max="${t.max}" value="${v}"></label>`}</div>`; }).join('')}<p>Twists work in every mode, matches against bots included. Combine as many as you like.</p>`;
    for (const q of list) {
      const fields = q.args.filter((a) => !a.hidden).map((a) => this.field(q, a)).join('');
      if (q.id === 'road') {
        const r = this.road, rise = Number(this.args(q).rise ?? 0);
        h += `<details data-tool="road"${this.openTools.has('road') || r ? ' open' : ''}><summary>Draw a road</summary><p>${r ? 'Click where the road should go. Press P to put a point where you are, for roads in the sky.' : 'Click points on the map and a smooth road follows them.'}</p><div class="grid2">${fields}<label><span>Climb per point</span><input type="number" data-cmd="road" data-arg="rise" step="50" value="${rise}"></label></div>
          <div class="chips">${r ? `<button data-act="road-end" class="on">Finish <kbd>Enter</kbd></button><button data-act="road-back"${r.points.length ? '' : ' disabled'}>Undo point</button><button data-act="road-loop"${r.points.length > 2 ? '' : ' disabled'}${r.closed ? ' class="on"' : ''}>Loop</button><button data-act="road-cancel">Cancel</button>` : '<button data-act="road-start" class="on">Start drawing</button>'}</div></details>`; continue;
      }
      h += `<details data-tool="${q.id}"${this.openTools.has(q.id) ? ' open' : ''}><summary>${q.title}</summary><p>${q.help}</p>${fields ? `<div class="grid2">${fields}</div>` : ''}<div class="chips"><button data-run="${q.id}" class="on">${q.button ?? q.title}${q.id === 'ring' ? ' <kbd>P</kbd>' : ''}</button></div></details>`;
    }
    return h;
  }

  async open(at?: { pos: [number, number, number]; yaw: number }) {
    this.active = true; this.planes.visible = !!this.mirror; this.root.hidden = false; document.body.classList.add('editing');
    if (at) {
      const back = (at.yaw * Math.PI) / 180;
      this.cam.position.copy(toThree(at.pos[0] - Math.cos(back) * 900, at.pos[1] - Math.sin(back) * 900, at.pos[2] + 500));
      this.yaw = Math.atan2(Math.sin(back), Math.cos(back)); this.pitch = -0.4;
    }
    this.refresh(); this.panel();
    if (!this.gizmo) {
      const { TransformControls } = await import('three/addons/controls/TransformControls.js');
      const g = new TransformControls(this.cam, this.canvas) as unknown as Controls;
      g.addEventListener('dragging-changed', (e) => { this.world.map.held = new Set(e.value ? this.nodes() : []); if (e.value) { this.before = this.snapshot(); this.pivotAt = [this.pivot.position.x, this.pivot.position.z, this.pivot.position.y]; } else if (this.group.length) this.commitGroup(); else this.commitGizmo(); });
      this.gizmo = g; this.world.scene.add(g.getHelper()); this.applyMode();
    }
    if (this.active) this.attach();
  }
  close() {
    this.arm = null; this.endDrag(false);
    this.active = false; dropUsualBall(this.c); this.host.save(); this.root.hidden = true; this.tip.hidden = true; document.body.classList.remove('editing'); this.keys.clear(); this.look = null; this.endPan();
    this.gizmo?.detach(); this.setOutline(); this.planes.visible = false; this.clearTwins(); this.box = null; this.boxEl.hidden = true; this.hovered = null;
  }
  /** Tooltip beside the button: a drawing of the shape, what it's for and its starting size. */
  private showTip(t: HTMLElement) {
    const [type, kind] = t.dataset.tip!.split(':'); let html = '';
    if (type === 'piece') { const k = PIECE_KINDS.find((q) => q.kind === kind)!; html = `${drawing(k.kind)}<b>${k.name}</b><p>${k.help}</p><small>Starts at ${k.w} × ${k.l} × ${k.h} uu. A car is about 118 long and 36 tall.</small>`; }
    else if (type === 'zone') { const k = zoneStyle(kind as ZoneKind); html = `<b style="color:${k.color}">${k.name}</b><p>${k.help}</p>`; }
    else if (type === 'part') { const q = this.parts[Number(kind)]; if (!q) return; html = `${partPicture(q)}<b>${esc(q.name)}</b><p>${count(q.pieces.length, 'shape')}, ${count(q.zones.length, 'zone')}. Drag it onto any map.</p>`; }
    else html = `<p>${esc(t.dataset.tip!)}</p>`;
    this.tip.innerHTML = html; this.tip.hidden = false;
    const r = t.getBoundingClientRect(), dock = t.closest('.ed-dock')?.getBoundingClientRect();
    if (dock || t.closest('.ed-bar,.ed-strip')) { const w = this.tip.offsetWidth; this.tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`; this.tip.style.top = `${dock ? Math.max(8, dock.top - this.tip.offsetHeight - 8) : r.bottom + 10}px`; return; }
    const side = t.closest('.ed-side,.ed-rail')?.getBoundingClientRect() ?? r, w = this.tip.offsetWidth, h = this.tip.offsetHeight;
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
    this.did.panned += Math.hypot(x - this.pan!.x, y - this.pan!.y);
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
    if (!typing && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space'].some((q) => k.has(q))) this.did.flew += d;
    // Ctrl alone flies down, but not for the blink it takes to press Ctrl+Z or Ctrl+click, nor while it means "no snapping"
    const ctrl = k.has('ControlLeft') || k.has('ControlRight'); this.sink = !ctrl ? 0 : this.sink < 0 || this.dragging ? -1 : this.sink + dt;
    const down = k.has('KeyQ') || (this.sink > 0 && (this.sink > 0.2 || !!this.look || ['KeyW', 'KeyA', 'KeyS', 'KeyD'].some((q) => k.has(q)))), up = k.has('KeyE') || k.has('Space');
    if (!typing) this.move(new THREE.Vector3(((k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0)) * d, ((up ? 1 : 0) - (down ? 1 : 0)) * d, ((k.has('KeyS') ? 1 : 0) - (k.has('KeyW') ? 1 : 0)) * d));
    this.cam.lookAt(this.cam.position.clone().add(this.dir()));
    if (this.drag) this.dragFrame();
    if (this.groupDrag) this.groupFrame(); else if (this.group.length && this.gizmo?.dragging) this.poseGroup(this.members().map((m) => this.at(m)!), ...this.pivotMove());
    this.hover(); this.showTwins();
    this.outlines.forEach((o) => o.update());
    // Moving pieces rest while something is selected or dragged, so there's something still to hold
    this.world.map.update(this.sel || this.drag || this.groupDrag ? null : time * 120, this.cam.position.clone().addScaledVector(this.dir(), 1500), this.cam.position, null);
  }

  // ---------------- data ----------------
  private snapshot() { const { pieces, zones, map, assets } = this.c; return JSON.stringify({ pieces, zones, map, assets }); }
  get midAction() { return !!this.road || !!this.drag || !!this.groupDrag || !!this.gizmo?.dragging; }
  private edit(f: () => void) { const b = this.snapshot(); f(); syncBall(this.c); this.record(b); this.refresh(); this.panel(); this.attach(); }
  private record(before: string) {
    if (before === this.snapshot()) return;
    if (this.mirror && !this.quiet) {
      const c = this.c; let n = c.zones.length; mirrorEdit(JSON.parse(before), c, this.mirror, (z) => `${zoneStyle(z.kind).name} ${++n}`);
      while (ballSlots(c.zones).length > MAX_BALLS) c.zones.splice(c.zones.findLastIndex(isBall), 1);
      if (this.sel && !this.item()) this.sel = null;
    }
    this.undoStack.push(before); if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack.length = 0; this.host.save();
  }
  private step(from: string[], to: string[]) {
    if (from === this.undoStack && from.length) this.did.undone++;
    const s = from.pop(); if (!s) { this.host.toast('Nothing to ' + (from === this.undoStack ? 'undo' : 'redo')); return; }
    to.push(this.snapshot()); Object.assign(this.c, JSON.parse(s)); this.sel = null; this.host.save(); this.refresh(); this.panel(); this.attach();
  }
  refresh() { syncBall(this.c); this.report = null; this.gizmo?.detach(); const c = this.c; this.world.setMap(c.pieces, c.zones, c.map, true); }
  private at(s: Sel | null): Piece | Zone | null { return s ? (s.type === 'piece' ? this.c.pieces[s.index] : this.c.zones[s.index]) ?? null : null; }
  private item() { return this.at(this.sel); }
  private members(): Sel[] { return this.group.length ? this.group : this.sel ? [this.sel] : []; }
  private nodes() { return this.members().map((m) => this.nodeOf(m)).filter((n) => !!n) as THREE.Object3D[]; }
  private nodeOf(s: Sel) { return this.world.map.nodes.find((n) => n.type === s.type && n.index === s.index)?.obj ?? null; }
  private node() { return this.sel ? this.nodeOf(this.sel) : null; }
  private setOutline(...o: THREE.Object3D[]) {
    this.outlines.forEach((q) => { this.world.scene.remove(q); q.dispose(); });
    this.outlines = o.map((q) => { const l = new THREE.BoxHelper(q, this.tool === 'erase' ? 0xf87171 : 0xffb020); this.world.scene.add(l); return l; });
  }
  private attach() {
    const n = this.nodes(); this.hovered = null; this.setOutline(...n); if (!this.gizmo) return; this.gizmo.detach(); if (!n.length || this.tool) return;
    if (this.group.length) { if (this.mode === 'scale') return; toThree(...middle(this.members().map((m) => this.at(m)!)), this.pivot.position); this.pivot.quaternion.identity(); this.pivot.updateMatrixWorld(true); this.gizmo.attach(this.pivot); }
    else this.gizmo.attach(n[0]);
    this.applyMode();
  }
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
      if (this.mode === 'scale' && next.points) next.points = next.points.map((q) => [r2(q[0] * Math.abs(s.x)), r2(q[1] * Math.abs(s.z)), r2(q[2] * Math.abs(s.y))]); // a road gets longer, not thicker
      else if (this.mode === 'scale') { next.w = r2(it.w * Math.abs(s.x)); next.h = r2(it.h * Math.abs(s.y)); next.l = r2(it.l * Math.abs(s.z)); }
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
  private pick(x: number, y: number, add = false) {
    const found: Sel[] = [];
    for (const h of this.hit(x, y)) { let o: THREE.Object3D | null = h.object; while (o && !o.userData.node) o = o.parent; if (o && !found.some((f) => f.type === o!.userData.node.type && f.index === o!.userData.node.index)) found.push(o.userData.node); }
    if (add) { if (found.length) this.toggle(found[0]); return; }
    // Clicking the same spot again steps through what's behind
    const i = this.group.length ? -1 : found.findIndex((f) => this.sel && f.type === this.sel.type && f.index === this.sel.index);
    const had = !!this.sel || !!this.wall; this.sel = found.length ? found[(i + 1) % found.length] : null;
    if (!found.length && !had && this.c.map.base === 'arena' && this.surfaceAt(x, y, null)) this.wall = { x, y };
    this.panel(); this.attach();
  }

  /** Swap the built-in stadium for its parts and pick the one that was clicked. */
  private takeApart() { const w = this.wall; this.command(COMMANDS.find((q) => q.id === 'take_apart')!); this.sel = null; if (w) this.pick(w.x, w.y); }

  // ---------------- several at once ----------------
  private select(list: Sel[]) { this.sel = list[list.length - 1] ?? null; if (list.length > 1) this.group = list; this.panel(); this.attach(); }
  private toggle(s: Sel) { const m = this.members(), rest = m.filter((q) => q.type !== s.type || q.index !== s.index); this.select(rest.length < m.length ? rest : [...m, s]); }
  private endBox() {
    const b = this.box!, v = new THREE.Vector3(), r = this.canvas.getBoundingClientRect(); this.box = null; this.boxEl.hidden = true; this.cam.updateMatrixWorld(true);
    const inside = this.world.map.nodes.filter((n) => { // most of it has to be in the box, so a floor under everything isn't swept up
      const s = new THREE.Box3().setFromObject(n.obj); let hits = 0; if (s.isEmpty()) return false;
      for (let i = 0; i < 9; i++) {
        if (i < 8) v.set(i & 1 ? s.max.x : s.min.x, i & 2 ? s.max.y : s.min.y, i & 4 ? s.max.z : s.min.z); else s.getCenter(v);
        v.project(this.cam); const x = r.left + ((v.x + 1) / 2) * r.width, y = r.top + ((1 - v.y) / 2) * r.height, ok = v.z < 1 && x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
        if (i < 8) hits += ok ? 1 : 0; else return ok && hits >= 4;
      }
      return false;
    }).map((n) => ({ type: n.type, index: n.index }) as Sel);
    const keep = b.add ? this.members() : []; this.select([...keep, ...inside.filter((s) => !keep.some((k) => k.type === s.type && k.index === s.index))]);
  }
  private pose(n: THREE.Object3D, it: Piece | Zone) { toThree(it.x, it.y, it.z, n.position); if ('name' in it) n.rotation.set(0, (-it.rot * Math.PI) / 180, 0); else n.quaternion.copy(pieceQuat(it)); }
  /** Show the group moved by d and turned around p, without touching the map yet. */
  private poseGroup(base: (Piece | Zone)[], p: V3, d: V3, turn: number) { this.members().forEach((m, i) => { const n = this.nodeOf(m); if (n && base[i]) { this.pose(n, shift(base[i], p, d, turn)); n.updateMatrixWorld(true); } }); }
  private pivotMove(): [V3, V3, number] { const p = this.pivot.position, q = this.pivot.quaternion, a = this.pivotAt; return [a, [p.x - a[0], p.z - a[1], p.y - a[2]], (-2 * Math.atan2(q.y, q.w) * 180) / Math.PI]; }
  private put(list: Sel[], p: V3, d: V3, turn: number, base = list.map((m) => this.at(m)!)) { list.forEach((m, i) => { (m.type === 'piece' ? this.c.pieces : this.c.zones)[m.index] = shift(base[i], p, d, turn) as Piece & Zone; }); }
  private commitGroup() { this.put(this.members(), ...this.pivotMove()); this.record(this.before); this.refresh(); this.panel(); this.attach(); }
  /** Move whatever is selected by an exact amount and/or turn it on the spot. */
  private nudge(d: V3, turn = 0) {
    const m = this.members(); if (!m.length) return; const g = this.group, p = m.length === 1 ? this.at(m[0])! : null;
    this.edit(() => { this.put(m, p ? [p.x, p.y, p.z] : middle(m.map((q) => this.at(q)!)), d, turn); }); if (g.length) this.group = g;
  }
  /** Drop the selection onto whatever is below it. */
  private ground() {
    const m = this.members(), items = m.map((q) => this.at(q)!); if (!items.length) return; const [x, y, z] = middle(items), skip = new Set(this.nodes());
    const from = z + Math.max(...items.map((i) => i.h)); this.ray.set(toThree(x, y, from), new THREE.Vector3(0, -1, 0));
    const h = this.ray.intersectObjects(this.world.surfaces(skip), true)[0], to = h ? h.point.y : this.c.map.base === 'arena' ? 0 : null;
    if (to === null) { this.host.toast('There is nothing below it to stand on'); return; } this.nudge([0, 0, Math.round((to - z) * 100) / 100]);
  }
  private beginGroup(a: { x: number; y: number; part?: number }) {
    const before = this.snapshot(), prev = this.members(), fresh = a.part !== undefined; this.tip.hidden = true;
    if (fresh) { if (!this.lay(this.parts[a.part!], [0, 0, 0])) return; this.refresh(); }
    const base = this.members().map((m) => structuredClone(this.at(m)!)), at = middle(base); this.gizmo?.detach(); const nodes = this.nodes(); this.setOutline(...nodes); this.world.map.held = new Set(nodes);
    let from: V3 | null = null; if (!fresh) { const h = this.hit(a.x, a.y)[0]; from = h ? [h.point.x, h.point.z, h.point.y] : at; }
    if (fresh) nodes.forEach((n) => { n.visible = false; });
    this.groupDrag = { base, at, d: [0, 0, 0], turn: 0, from, before, prev, fresh, x: a.x, y: a.y, over: !fresh, free: false }; document.body.classList.add('dragging');
    this.hint.innerHTML = '<span><kbd>Wheel</kbd> turn</span><span><kbd>Ctrl</kbd> no snapping</span><span><kbd>Esc</kbd> cancel</span>'; this.hint.hidden = false;
  }
  private groupFrame() {
    const g = this.groupDrag!, nodes = this.nodes(); nodes.forEach((n) => { n.visible = g.over; }); if (!g.over) return;
    const q = (v: number) => (this.snap && !g.free ? Math.round(v / 50) * 50 : Math.round(v)); let to: V3 | null = null;
    if (g.fresh) { const s = this.surfaceAt(g.x, g.y, new Set(nodes)); if (s) { to = s.point; if (s.normal[2] > 0.5) this.level = s.point[2]; } } else this.surfaceAt(g.x, g.y, null); // aims the ray either way
    if (!to) { const h = g.from ? g.from[2] : this.level, o = this.cam.position, r = this.ray.ray.direction, t = (h - o.y) / r.y; if (t > 0 && t < 20000) to = [o.x + r.x * t, o.z + r.z * t, h]; }
    if (to) { const f = g.from ?? g.at; g.d = [q(to[0] - f[0]), q(to[1] - f[1]), g.fresh ? Math.round(to[2] - f[2]) : 0]; }
    this.poseGroup(g.base, g.at, g.d, g.turn);
  }
  private endGroup(keep: boolean) {
    const g = this.groupDrag; if (!g) return; if (keep) this.groupFrame(); this.groupDrag = null; this.hint.hidden = true; document.body.classList.remove('dragging');
    const m = this.members(); if (keep) { this.put(m, g.at, g.d, g.turn, g.base); this.record(g.before); } else Object.assign(this.c, JSON.parse(g.before));
    this.refresh(); this.select(keep ? m : g.prev);
  }
  /** Add a part's objects to the map (without saving) and select them. */
  private lay(p: Part, at: V3): boolean {
    const c = this.c, l = layPart(p, at, c.zones, (k) => zoneStyle(k).name); if (ballSlots([...c.zones, ...l.zones]).length > MAX_BALLS) { this.host.toast(`${MAX_BALLS} balls at most, counting each spawner's limit`); return false; }
    const need = p.assets.filter((a) => !c.assets.some((q) => q.id === a.id)); c.assets.push(...need);
    const s: Sel[] = [...l.pieces.map((_, i) => ({ type: 'piece' as const, index: c.pieces.length + i })), ...l.zones.map((_, i) => ({ type: 'zone' as const, index: c.zones.length + i }))];
    c.pieces.push(...l.pieces); c.zones.push(...l.zones); this.sel = s[s.length - 1] ?? null; if (s.length > 1) this.group = s;
    if (need.length) hydrate(need).then((gone) => { if (gone.length) this.host.toast(`Missing 3D file: ${gone.join(', ')}`); else if (this.active && !this.midAction) { this.refresh(); this.attach(); } });
    return true;
  }
  private addPart(p: Part, at: V3) { let g: Sel[] = []; this.edit(() => { this.lay(p, at); g = this.group; }); this.group = g; }
  private savePart() {
    const m = this.members(); if (!m.length) return; const get = (t: Sel['type']) => m.filter((q) => q.type === t).map((q) => this.at(q)!);
    const p = makePart(this.partName || `Part ${this.parts.length + 1}`, { pieces: get('piece') as Piece[], zones: get('zone') as Zone[] }, this.c.assets); this.partName = '';
    if (this.parts.length >= 60) { this.host.toast('60 parts at most. Remove one first.'); return; }
    this.parts.push(p); this.cat = 'mine'; this.host.toast(saveParts(this.parts) ? `${p.name} is in My parts, ready for any map` : `${p.name} is in My parts until you close the page`, 3500); this.panel();
  }

  // ---------------- paint, erase, mirror ----------------
  private setTool(t: Tool) { this.tool = t; if (t) this.sel = null; this.applyMode(); this.panel(); this.attach(); }
  private paint(n: THREE.Object3D | null) {
    if (!n || n === this.stroke) return; this.stroke = n; const s = n.userData.node as Sel, p = this.at(s) as Piece; if (!p || s.type !== 'piece') return;
    if (p.kind === 'mesh' && this.brush !== 'lava') { this.host.toast('Imported models keep the colours they came with'); return; }
    if (this.brush === 'lava' ? p.lava : p.color === this.brush && !p.lava) return;
    this.edit(() => { if (this.brush === 'lava') p.lava = true; else { p.color = this.brush; delete p.lava; } }); this.stroke = this.nodeOf(s);
  }
  private erase(x: number, y: number) { const n = this.nodeAt(x, y); if (!n) return; this.sel = n.userData.node as Sel; this.remove(); }
  /** Paint and erase show what a click would hit. */
  private hover() {
    if (!this.tool || this.look || this.pan) return; const n = this.mouse ? this.nodeAt(this.mouse.x, this.mouse.y) : null, hit = this.tool === 'paint' && n?.userData.node.type === 'zone' ? null : n;
    if (hit !== this.hovered) { this.hovered = hit; this.setOutline(...(hit ? [hit] : [])); }
  }
  /** On and off. The first time, across the middle of what you're looking at: left and right of the view match. */
  private flipMirror() { this.setMirror(this.mirror ? null : this.lastMirror ?? (Math.abs(Math.sin(this.yaw)) > Math.abs(Math.cos(this.yaw)) ? 'x' : 'y')); }
  private setMirror(m: MirrorMode | null) {
    this.mirror = m; if (m) this.lastMirror = m; const g = this.planes; g.children.slice().forEach((o) => { g.remove(o); (o as THREE.Mesh).geometry.dispose(); ((o as THREE.Mesh).material as THREE.Material).dispose(); }); g.visible = !!m && this.active; if (!m) { this.clearTwins(); return; }
    const mat = () => new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }), edge = (o: THREE.BufferGeometry, p: THREE.Object3D) => { const l = new THREE.LineSegments(new THREE.EdgesGeometry(o), new THREE.LineBasicMaterial({ color: 0x7dd3fc })); l.position.copy(p.position); l.rotation.copy(p.rotation); g.add(l); };
    const add = (geo: THREE.BufferGeometry, turn: number, y: number) => { const o = new THREE.Mesh(geo, mat()); o.rotation.y = turn; o.position.y = y; g.add(o); edge(geo, o); };
    if (m === 'x' || m === 'both') add(new THREE.PlaneGeometry(12000, 2000), Math.PI / 2, 1000);
    if (m === 'y' || m === 'both') add(new THREE.PlaneGeometry(12000, 2000), 0, 1000);
    if (m === 'turn') add(new THREE.CylinderGeometry(60, 60, 3000, 16, 1), 0, 1500);
  }
  private clearTwins() { this.twins.forEach((t) => this.world.scene.remove(t)); this.twins = []; }
  /** While something is being moved, show its reflection moving along. */
  private showTwins() {
    this.clearTwins(); const m = this.mirror; if (!m || !(this.drag?.over || this.groupDrag?.over || this.gizmo?.dragging)) return;
    for (const s of this.members().slice(0, 24)) {
      const n = this.nodeOf(s), it = this.at(s); if (!n || !it) continue; const now = { ...it, x: n.position.x, y: n.position.z, z: n.position.y };
      if (s.type === 'piece') Object.assign(now, anglesFromQuat(n.quaternion)); else now.rot = (-2 * Math.atan2(n.quaternion.y, n.quaternion.w) * 180) / Math.PI;
      for (const w of m === 'both' ? (['x', 'y', 'turn'] as const) : [m]) { const t = n.clone(); this.pose(t, s.type === 'piece' ? mirrorPiece(now as Piece, w) : mirrorZone(now as Zone, w)); t.visible = true; this.world.scene.add(t); this.twins.push(t); }
    }
  }
  /** Where a new object goes: the surface in the middle of the view, else just ahead. */
  private dropPoint(): [number, number, number] {
    const r = this.canvas.getBoundingClientRect(), h = this.hit(r.left + r.width / 2, r.top + r.height / 2)[0];
    let p = h && h.distance < 6000 ? h.point : null; const d = this.dir();
    if (!p && this.c.map.base === 'arena' && d.y < -0.05) { const t = -this.cam.position.y / d.y; if (t > 0 && t < 9000) p = this.cam.position.clone().addScaledVector(d, t); }
    if (!p && this.c.pieces.length && d.y < -0.05) { const t = (this.level - this.cam.position.y) / d.y; if (t > 0 && t < 12000) p = this.cam.position.clone().addScaledVector(d, t); } // level with the last surface used, not in mid-air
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
  private dragKeys(e: KeyboardEvent) { if (this.groupDrag) this.groupDrag.free = e.ctrlKey || e.metaKey; if (this.drag) { this.drag.free = e.ctrlKey || e.metaKey; this.drag.lean = e.shiftKey; } }
  private nodeAt(x: number, y: number) { let o: THREE.Object3D | null = this.hit(x, y)[0]?.object ?? null; while (o && !o.userData.node) o = o.parent; return o; }

  /** The solid surface under a screen point, ignoring the dragged object. */
  private surfaceAt(x: number, y: number, skip: THREE.Object3D | Set<THREE.Object3D> | null): { point: V3; normal: V3; piece: Piece | null; dist: number } | null {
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
    this.gizmo?.detach(); this.setOutline(node); this.world.map.held = new Set([node]);
    if (s && s.normal[2] > 0.5) this.level = s.point[2]; else if (fresh && this.c.map.base === 'arena') this.level = 0;
    this.drag = { kind: fresh ? a.piece ?? a.zone! : null, node, item, before, prevSel, rot: item.rot, turn: 0, tilt: { pitch: p.pitch ?? 0, roll: p.roll ?? 0 },
      offset: s && s.normal[2] > 0.5 ? [off(item.x - s.point[0]), off(item.y - s.point[1])] : [0, 0], x: a.x, y: a.y, over: !fresh, free: false, lean: false };
    node.visible = !fresh; document.body.classList.add('dragging');
    this.hint.innerHTML = '<span><kbd>Wheel</kbd> turn</span><span><kbd>Shift</kbd> tilt to surface</span><span><kbd>Ctrl</kbd> no snapping</span><span><kbd>Esc</kbd> cancel</span>'; this.hint.hidden = false;
  }

  /** The top of the flat piece the cursor is just beside, so it can be carried on without crossing it first. */
  private levelNear(reach: number, skip: Piece): number | null {
    const o = this.cam.position, r = this.ray.ray.direction; let best = reach, level: number | null = null;
    for (const p of this.c.pieces) {
      if (p === skip || p.kind !== 'block' || p.pitch || p.roll) continue; const top = p.z + p.h, t = (top - o.y) / r.y; if (!(t > 0 && t < 12000)) continue;
      const a = (-p.rot * Math.PI) / 180, x = o.x + r.x * t - p.x, y = o.z + r.z * t - p.y, dx = Math.abs(x * Math.cos(a) - y * Math.sin(a)) - p.w / 2, dy = Math.abs(x * Math.sin(a) + y * Math.cos(a)) - p.l / 2;
      const d = Math.hypot(Math.max(0, dx), Math.max(0, dy)); if (d < best) { best = d; level = top; }
    }
    return level;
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
      const o = this.cam.position, r = this.ray.ray.direction; this.level = this.levelNear(Math.max(it.w, it.l), p) ?? this.level; const t = (this.level - o.y) / r.y;
      if (t > 0 && t < 12000) { dist = t; const flush = isPiece && p.kind === 'block'; pos = [o.x + r.x * t + d.offset[0], o.z + r.z * t + d.offset[1], this.level - (flush ? p.h : 0)]; normal = [0, 0, 1]; }
      else pos = [o.x + r.x * 2500, o.z + r.z * 2500, o.y + r.y * 2500 - it.h / 2];
    }
    let near: Piece[] = [];
    if (snap && !(d.lean && isPiece)) {
      const px = (2 * Math.tan((this.cam.fov * Math.PI) / 360) * dist) / this.canvas.clientHeight;
      const a = align(it, pos, this.c.pieces.filter((q) => q !== it && q.kind !== 'road'), normal, Math.max(25, Math.min(400, px * 16))); pos = a.pos; near = a.with;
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
    if (this.groupDrag) { this.endGroup(keep); return; }
    const d = this.drag; if (!d) return;
    if (keep) this.dragFrame(); // the pointer may have moved since the last frame
    this.drag = null; this.showGuides([]); this.hint.hidden = true; document.body.classList.remove('dragging');
    if (keep) {
      if (this.sel!.type === 'piece') this.c.pieces[this.sel!.index] = clampPiece(d.item as Piece); else this.c.zones[this.sel!.index] = clampZone(d.item as Zone);
      this.record(d.before);
    } else { Object.assign(this.c, JSON.parse(d.before)); this.sel = d.prevSel; }
    this.refresh(); this.panel(); this.attach();
  }
  private remove() {
    const m = this.members(); if (!m.length) return; const gone = (t: Sel['type']) => new Set(m.filter((s) => s.type === t).map((s) => s.index)), p = gone('piece'), z = gone('zone');
    this.edit(() => { if (this.c.zones.some((q, i) => q.main && z.has(i))) this.c.map.ball = false; this.c.pieces = this.c.pieces.filter((_, i) => !p.has(i)); this.c.zones = this.c.zones.filter((_, i) => !z.has(i)); this.sel = null; });
  }
  private duplicate() {
    const it = this.item(); if (!it || !this.sel) return;
    if (this.group.length) { const g = this.group, get = (t: Sel['type']) => g.filter((q) => q.type === t).map((q) => this.at(q)!), at = middle(g.map((q) => this.at(q)!)); this.addPart(makePart('copy', { pieces: get('piece') as Piece[], zones: get('zone') as Zone[] }, this.c.assets), [at[0] + 200, at[1] + 200, at[2]]); return; }
    this.edit(() => {
      const copy = structuredClone(it); copy.x += 200; copy.y += 200;
      if (this.sel!.type === 'piece') { this.c.pieces.push(copy as Piece); this.sel = { type: 'piece', index: this.c.pieces.length - 1 }; }
      else { const z = copy as Zone; delete z.main; if (z.order) z.order = Math.max(...this.c.zones.map((q) => q.order ?? 0)) + 1; z.name = `${zoneStyle(z.kind).name} ${this.c.zones.length + 1}`; this.c.zones.push(z); this.sel = { type: 'zone', index: this.c.zones.length - 1 }; }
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
    if (m === 'mini') return g === 'coins' ? (has('coin') ? null : 'Still needs some Coins.') : g === 'survive' ? (has('ballspawn') ? null : 'Still needs a Ball spawner or two.') : g === 'sumo' || g === 'knockout' || g === 'bullet' ? (has('start') ? null : 'Still needs a platform with Starts. Party Arenas makes one.') : !has('goal') && c.map.base === 'open' ? 'Still needs a Goal.' : !has('ball') && !c.map.ball ? 'Still needs a ball.' : null;
    if (m === 'hide' && c.map.base === 'open' && !c.pieces.length) return 'Still needs ground to drive on.';
    return null;
  }

  /** Clear out the map. Every one of these can be undone. */
  private wipe(what: 'balls' | 'objects' | 'all') {
    const c = this.c, n = { p: c.pieces.length, z: c.zones.length }, had = c.map.ball; this.quiet = true;
    this.edit(() => {
      if (what === 'balls') { c.zones = c.zones.filter((z) => !isBall(z)); c.map.ball = false; }
      if (what === 'objects') { c.pieces = []; c.zones = c.zones.filter(isBall); }
      if (what === 'all') { c.pieces = []; c.zones = []; c.assets = []; c.map.ball = false; delete c.map.ballAsset; }
      this.sel = null;
    });
    this.quiet = false; const gone = n.p - c.pieces.length + n.z - c.zones.length + (had && !c.map.ball ? 1 : 0);
    this.host.toast(gone ? `Removed ${gone} thing${gone === 1 ? '' : 's'}. Ctrl+Z brings ${gone === 1 ? 'it' : 'them'} back.` : 'Nothing to remove', 3500);
  }

  /** A 3D file worn by a ball: the selected one, or the map's main ball. It still rolls as a sphere. */
  private async importBall(f: File, main: boolean) {
    const target = main ? null : (this.item() as Zone | null);
    try {
      const { ref } = await importFile(f.name, new Uint8Array(await f.arrayBuffer())), c = this.c;
      if (target && !c.zones.includes(target)) return; // deleted or undone while it was loading
      this.edit(() => { if (!c.assets.some((a) => a.id === ref.id)) c.assets.push(ref); if (target) target.ball!.asset = ref.id; else { c.map.ballAsset = ref.id; const m = c.zones.find((z) => z.main); if (m) m.ball!.asset = ref.id; } });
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

  private setWorld(to: string) {
    const c = this.c; if (to === 'pitch') { if (c.map.base === 'arena') this.takeApart(); else this.edit(() => { c.map.base = 'arena'; delete c.map.pitch; run(c as unknown as Draft, 'take_apart'); }); return; }
    this.edit(() => { // the parts, the pads and the goals that came with them make way for the built-in ones
      if (c.map.pitch) { c.pieces = c.pieces.filter((p) => p.kind !== 'stadium'); c.zones = c.zones.filter((z) => !(z.kind === 'boost' && /^Boost \d+$/.test(z.name)) && !(z.kind === 'goal' && /^(Blue|Orange) goal$/.test(z.name))); }
      delete c.map.pitch; c.map.base = to === 'open' ? 'open' : 'arena'; this.sel = null;
    });
  }
  /** Another copy of a 3D file that's already in the map. */
  private addAssetPiece(id: string) {
    const c = this.c, used = c.pieces.find((p) => p.asset === id), s = assetTriangles(id)?.size, p = this.dropPoint(); if (!used && !s) { this.host.toast('That file is still loading'); return; }
    this.edit(() => { c.pieces.push(clampPiece({ kind: 'mesh', asset: id, x: p[0], y: p[1], z: p[2], w: used?.w ?? s![0], l: used?.l ?? s![1], h: used?.h ?? s![2] })); this.sel = { type: 'piece', index: c.pieces.length - 1 }; });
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
    if (this.drag || this.groupDrag) { // only cancelling and flying while something is on the cursor
      stop(); this.dragKeys(e); if (e.code === 'Escape') { this.box = null; this.noClickUntil = performance.now() + 5000; this.endDrag(false); } else if (/^(Key[WASDQE]|Space)$/.test(e.code)) this.keys.add(e.code);
      return;
    }
    if (ctrl && !/^(Control|Key[WASDQE]$|Space|Shift)/.test(e.code)) this.sink = -1;
    if (this.road) {
      if (e.code === 'Enter') { stop(); this.endRoad(true); return; } if (e.code === 'Escape') { stop(); this.endRoad(false); return; }
      if (e.code === 'Backspace' || (ctrl && e.code === 'KeyZ')) { stop(); this.road.points.pop(); this.drawRoad(); return; }
      if (e.code === 'KeyP') { stop(); const p = this.cam.position, d = this.dir(); this.addPoint([p.x + d.x * 400, p.z + d.z * 400, p.y + d.y * 400]); return; }
      if (e.code === 'Tab') { stop(); this.endRoad(true); this.host.play(); return; }
    } else if (e.code === 'KeyP' && !ctrl && this.build === 'rings') { stop(); this.command(COMMANDS.find((q) => q.id === 'ring')!); return; }
    if (e.code === 'Tab') { stop(); this.host.play(); return; }
    if (e.code === 'Escape') { stop(); if (this.tool) this.setTool(null); else if (this.sel) { this.sel = null; this.panel(); this.attach(); } else if (this.build !== 'free' || this.mapOpen) { this.build = 'free'; this.mapOpen = false; this.panel(); } else this.host.menu(); return; }
    if (ctrl && e.code === 'KeyZ') { stop(); if (e.shiftKey) this.step(this.redoStack, this.undoStack); else this.step(this.undoStack, this.redoStack); return; }
    if (ctrl && e.code === 'KeyY') { stop(); this.step(this.redoStack, this.undoStack); return; }
    if (e.shiftKey && e.code === 'KeyD' && !this.look && this.sel) { stop(); this.duplicate(); return; }
    if (e.code === 'KeyX' || e.code === 'Delete' || e.code === 'Backspace') { stop(); this.remove(); return; }
    if (e.code === 'KeyT') { stop(); this.playHere(); return; }
    if (e.code === 'KeyF') { stop(); this.focusSel(); return; }
    if (!ctrl && e.code === 'KeyM') { stop(); this.flipMirror(); this.panel(); return; }
    if (!ctrl && e.code === 'KeyN') { stop(); this.snap = !this.snap; this.applyMode(); this.panel(); return; }
    if (!ctrl && e.code === 'KeyH') { stop(); if (this.root.classList.toggle('bare')) this.host.toast('Tools hidden. H brings them back.', 2500); return; }
    if (!ctrl && e.code === 'End') { stop(); this.ground(); return; }
    if (!ctrl && /^Digit[1-5]$/.test(e.code)) { stop(); const k = Number(e.code[5]); if (k < 4) { this.tool = null; this.mode = (['translate', 'rotate', 'scale'] as const)[k - 1]; this.setTool(null); } else this.setTool(k === 4 ? 'paint' : 'erase'); return; }
    if (this.sel && /^(Arrow|Bracket)/.test(e.code)) {
      stop(); const by = this.snap && !e.altKey ? 50 : 5, a = Math.round(this.yaw / (Math.PI / 2)) * (Math.PI / 2), f = [Math.round(Math.cos(a)), Math.round(Math.sin(a))]; // the way the camera looks, squared up
      const go: Record<string, [V3, number]> = { ArrowUp: e.shiftKey ? [[0, 0, by], 0] : [[f[0] * by, f[1] * by, 0], 0], ArrowDown: e.shiftKey ? [[0, 0, -by], 0] : [[-f[0] * by, -f[1] * by, 0], 0], ArrowRight: [[-f[1] * by, f[0] * by, 0], 0], ArrowLeft: [[f[1] * by, -f[0] * by, 0], 0], BracketLeft: [[0, 0, 0], this.snap ? -15 : -1], BracketRight: [[0, 0, 0], this.snap ? 15 : 1] };
      if (go[e.code]) this.nudge(...go[e.code]); return;
    }
    // S scales a selected object, as in Blender; while looking around (right mouse) it flies backwards
    const modes: Record<string, typeof this.mode> = { KeyG: 'translate', KeyR: 'rotate', ...(this.look || !this.sel ? {} : { KeyS: 'scale' }) };
    if (!ctrl && modes[e.code]) { stop(); this.mode = modes[e.code]; this.setTool(null); return; }
    this.keys.add(e.code); if (!ctrl || /^(Key[WASDQE]|Space)$/.test(e.code)) stop(); // Ctrl+S and Ctrl+D are flying here, not the browser's
  }
  private click(e: Event) {
    if (performance.now() < this.noClickUntil) return; // the end of a drag, not a click
    const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null; if (!t) return;
    const d = t.dataset; t.blur();
    if (d.act === 'tutorial') this.host.tutorial();
    else if (d.build) { if (this.road) this.endRoad(true); this.build = d.build as typeof this.build; this.panel(); this.root.querySelector('.ed-add')?.scrollTo(0, 0); }
    else if (d.cat) { this.cat = d.cat; this.panel(); }
    else if (d.act === 'mirror') { this.flipMirror(); this.panel(); }
    else if (d.mirror) { this.setMirror(d.mirror as MirrorMode); this.panel(); }
    else if (d.act === 'map') { if (this.sel) { this.sel = null; this.mapOpen = true; this.attach(); } else this.mapOpen = !this.mapOpen; this.panel(); }
    else if (d.run) this.command(COMMANDS.find((q) => q.id === d.run)!);
    else if (d.act === 'road-start') this.startRoad();
    else if (d.act === 'road-end') this.endRoad(true);
    else if (d.act === 'road-cancel') this.endRoad(false);
    else if (d.act === 'road-back') { this.road!.points.pop(); this.drawRoad(); }
    else if (d.act === 'road-loop') { this.road!.closed = !this.road!.closed; this.drawRoad(); }
    else if (d.act === 'check') { this.report = problems(this.c as unknown as Draft, { assets: assetTriangles }); this.panel(); }
    else if (this.road && !['play', 'here', 'menu'].includes(d.act ?? '')) this.host.toast('Finish or cancel the road first');
    else if (d.add || d.zone) this.add(d.add as PieceKind, d.zone as ZoneKind);
    else if (d.mode) { this.mode = d.mode as typeof this.mode; this.setTool(null); }
    else if (d.tool) this.setTool(this.tool === d.tool ? null : (d.tool as Tool));
    else if (d.paint) { this.brush = d.paint; this.panel(); }
    else if (d.part) this.addPart(this.parts[Number(d.part)], this.dropPoint());
    else if (d.unpart) { const [p] = this.parts.splice(Number(d.unpart), 1); saveParts(this.parts); this.host.toast(`${p.name} removed from My parts. Maps that use it keep it.`, 3000); this.panel(); }
    else if (d.asset) this.addAssetPiece(d.asset);
    else if (d.act === 'draw') { this.build = 'rings'; this.openTools.add('road'); this.startRoad(); }
    else if (d.act === 'ground') this.ground();
    else if (d.act === 'apart') this.takeApart();
    else if (d.act === 'save-part') this.savePart();
    else if (d.turn) this.nudge([0, 0, 0], Number(d.turn));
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
    if (d.paintpick) { this.brush = t.value; this.panel(); return; }
    if (d.partname) { this.partName = t.value; return; }
    if (d.g) { const g = this.group; this.edit(() => { for (const m of g) if (m.type === 'piece') { const p = this.at(m) as Piece; if (d.g === 'color') { if (p.kind !== 'mesh') p.color = t.value; } else if (t.checked) p.lava = true; else delete p.lava; } }); this.group = g; return; }
    if (t.type === 'file') { const f = t.files?.[0]; if (f) { if (d.ballmodel) this.importBall(f, d.ballmodel === 'main'); else this.importModel(f); } t.value = ''; return; }
    if (d.cmd) { const v = (this.vals[d.cmd] ??= {}); v[d.arg!] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Number(t.value) : t.value; if (d.cmd === 'road' && this.road) this.drawRoad(); return; }
    if (d.twist || d.twistval) { const id = (d.twist ?? d.twistval)!, q = COMMANDS.find((k) => k.id === `twist_${id}`)!, v = this.root.querySelector(`[data-twistval="${id}"]`) as HTMLInputElement | null, on = this.root.querySelector(`[data-twist="${id}"]`) as HTMLInputElement; this.args(q).value = Number(v?.value ?? 1); if (d.twistval && !on.checked) return; this.edit(() => { run(this.c as unknown as Draft, q.id, { on: on.checked, value: Number(v?.value ?? 1) }); }); return; }
    if (d.rule) { this.edit(() => { const m = this.c.map as unknown as { rules: Record<string, unknown> }; m.rules[d.rule!] = t.type === 'number' ? Number(t.value) : t.value; this.c.map.rules = clampMap(this.c.map).rules; }); return; }
    if ('template' in d) { const m = BUILT_IN_MAPS[Number(t.value)]; if (t.value && m) { this.quiet = true; this.edit(() => { const k = structuredClone(m); Object.assign(this.c, { map: k.map, pieces: k.pieces, zones: k.zones, name: k.name }); this.report = null; this.c.scriptOn = false; this.sel = null; }); this.quiet = false; this.overview(); this.host.toast(`${m.name} loaded. Ctrl+Z brings your map back.`, 3500); } return; }
    if (d.map === 'base') { this.setWorld(t.value); return; }
    if (d.map === 'ballAsset') { const m = this.c.zones.find((z) => z.main); if (m) { this.edit(() => { if (t.value) m.ball!.asset = t.value; else delete m.ball!.asset; }); return; } }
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
      ${gm.id === 'mini' ? `<label><span>Game</span><select data-rule="game">${MINI_GAMES.map((m) => `<option value="${m.id}"${m.id === r.game ? ' selected' : ''}>${m.name}</option>`).join('')}</select></label>${r.game === 'survive' ? '' : rn('roundTime', 'Round time (s)', 10)}${r.game === 'sumo' || r.game === 'knockout' || r.game === 'bullet' ? rn('rivals', 'Bots (1-7)', 1) : ''}${r.game === 'knockout' || r.game === 'bullet' ? rn('lives', 'Lives (1-9)', 1) : ''}` : ''}</div>
      <p${missing ? ' class="warn"' : ''}>${missing ?? gm.needs}</p><h3>Map</h3><div class="grid2">
      <label><span>World</span><select data-map="base"><option value="arena"${c.map.base === 'arena' ? ' selected' : ''}>Stadium</option><option value="pitch"${c.map.pitch ? ' selected' : ''}>Stadium, in parts</option><option value="open"${c.map.base === 'open' && !c.map.pitch ? ' selected' : ''}>Open world</option></select></label>
      <label><span>Sky</span><select data-map="sky">${['night', 'day', 'sunset'].map((s) => `<option${s === c.map.sky ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      <label><span>Reset below</span><input type="number" data-map="killZ" step="100" value="${c.map.killZ}"></label>
      <label class="tick"><input type="checkbox" data-map="ball"${c.map.ball ? ' checked' : ''}><span>Main ball</span></label><label class="tick"><input type="checkbox" data-map="freeBoost"${c.map.freeBoost ? ' checked' : ''}><span>Unlimited boost</span></label></div>
      ${c.map.ball ? this.ballModel('main', c.map.ballAsset) : ''}
      <p>${count(c.pieces.length, 'piece')}, ${count(c.zones.length, 'zone')}${c.assets.length ? `, ${count(c.assets.length, 'imported file')}` : ''}</p>
      <button data-act="check" data-tip="Looks for things that would stop the map from playing: missing starts, places no car can reach, teleports to nowhere.">Check this map</button>${this.report ? `<ul class="report${this.report.length ? '' : ' good'}">${this.report.length ? this.report.slice(0, 8).map((q) => `<li>${esc(q)}</li>`).join('') : '<li>No problems found.</li>'}</ul>` : ''}
      <h3>Clear</h3><div class="chips">
        <button data-wipe="balls" data-tip="Removes placed balls and spawners, and turns the main ball off.">All balls</button>
        <button data-wipe="objects" data-tip="Removes every shape, imported model and gameplay zone. Balls stay.">All objects</button>
        <button data-wipe="all" class="danger" data-tip="Removes objects, balls and imported files. World and sky stay as they are.">Everything</button></div>
`;
    if (this.wall) ins = '<h3>Built-in stadium</h3><p>This stadium comes in one piece. Take it apart to change it: the floor, ceiling, walls, corners, goals and boost pads each become something you can move, resize, paint or delete.</p><button data-act="apart" class="go">Take it apart</button><p>It plays the same, bots and matches included. Ctrl+Z puts it back. The ball can be changed either way: just click it.</p>';
    if (this.group.length) {
      const ps = this.group.filter((m) => m.type === 'piece').map((m) => this.at(m) as Piece);
      ins = `<h3>${this.group.length} things selected</h3><p>Move, turn, copy or paint them as one. Shift+click adds or drops one.</p><div class="chips"><button data-turn="-90">Turn left</button><button data-turn="90">Turn right</button></div>
        ${ps.length ? `<div class="grid2"><label><span>Colour all</span><input type="color" data-g="color" value="${ps.find((p) => p.color)?.color ?? '#d9dfe8'}"></label><label class="tick"><input type="checkbox" data-g="lava"${ps.every((p) => p.lava) ? ' checked' : ''}><span>Lava</span></label></div>` : ''}`;
    } else if (it && this.sel?.type === 'piece') {
      const p = it as Piece, m = p.move, name = p.kind === 'mesh' ? c.assets.find((a) => a.id === p.asset)?.name ?? '3D model' : p.kind === 'stadium' ? STADIUM_PARTS[p.part!].name : PIECE_KINDS.find((k) => k.kind === p.kind)!.name;
      ins = `<h3>${esc(name)}</h3><div class="grid3">${n('x', 'X', p.x, 50)}${n('y', 'Y', p.y, 50)}${n('z', 'Height', p.z, 50)}${n('rot', 'Turn°', p.rot, 5)}${n('pitch', 'Pitch°', p.pitch, 5)}${n('roll', 'Roll°', p.roll, 5)}${n('w', 'Width', p.w, 50)}${n('l', 'Length', p.l, 50)}${n('h', 'Tall', p.h, 50)}</div>
        <div class="grid2">${p.kind !== 'mesh' ? `<label><span>Colour</span><input type="color" data-f="color" value="${p.color ?? '#d9dfe8'}"></label>` : ''}<label class="tick"><input type="checkbox" data-f="ghost"${p.ghost ? ' checked' : ''}><span>No collision</span></label><label class="tick"><input type="checkbox" data-f="lava"${p.lava ? ' checked' : ''}><span>Lava</span></label>${p.kind === 'road' ? `<label class="tick"><input type="checkbox" data-f="rails"${p.rails ? ' checked' : ''}><span>Side rails</span></label><label class="tick"><input type="checkbox" data-f="closed"${p.closed ? ' checked' : ''}><span>Loop</span></label>${n('bank', 'Lean°', p.bank ?? 20, 5)}` : ''}</div>${p.lava ? '<p>Touching lava sends you back, or knocks you out in Sumo and Survive.</p>' : ''}
        <button data-act="motion"${on(!!m)}>${m ? 'Moving piece: on' : 'Make it move'}</button>
        ${m ? `<div class="grid3">${this.mv('dx', 'Move X', m, 50)}${this.mv('dy', 'Move Y', m, 50)}${this.mv('dz', 'Move up', m, 50)}${this.mv('period', 'Seconds', m, 0.5)}${this.mv('phase', 'Offset 0-1', m, 0.1)}${this.mv('rpm', 'Spin rpm', m, 1)}
          <label><span>Spin axis</span><select data-f="move.axis">${[['z', 'Up'], ['x', 'Side'], ['y', 'Forward']].map(([v, l]) => `<option value="${v}"${m.axis === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>` : ''}`;
    } else if (it) {
      const z = it as Zone, k = zoneStyle(z.kind), size = z.kind !== 'ball', b = z.ball;
      ins = `<h3 style="color:${k.color}">${z.main ? 'Main ball' : k.name}</h3><p>${z.main ? 'The ball for kickoffs, matches and bots.' : k.help}</p><label><span>Name</span><input data-f="name" maxlength="40" value="${esc(z.name)}"></label>
        <div class="grid3">${n('x', 'X', z.x, 50)}${n('y', 'Y', z.y, 50)}${n('z', 'Height', z.z, 50)}${size ? n('w', 'Width', z.w, 50) + n('l', 'Depth', z.l, 50) + n('h', 'Tall', z.h, 50) + n('rot', 'Facing°', z.rot, 5) : ''}
        ${z.kind === 'checkpoint' ? n('order', 'Number', z.order!, 1) : ''}${z.kind === 'launch' ? n('power', 'Speed', z.power!, 50) + n('angle', 'Angle°', z.angle!, 5) : ''}${z.kind === 'boost' ? n('power', 'Amount', z.power!, 1) + n('every', 'Recharge s', z.every ?? 4, 1) : ''}</div>
        ${z.kind === 'teleport' ? `<label><span>Comes out at</span><select data-f="target"><option value="">choose a zone</option>${c.zones.filter((q) => q !== z).map((q) => `<option${q.name === z.target ? ' selected' : ''}>${esc(q.name)}</option>`).join('')}</select></label>` : ''}
        ${z.kind === 'goal' ? `<label><span>Scores for</span><select data-f="team" data-num="1"><option value="0"${z.team ? '' : ' selected'}>Blue</option><option value="1"${z.team ? ' selected' : ''}>Orange</option></select></label>${n('worth', 'Points', z.worth ?? 1, 1)}` : ''}${z.kind === 'checkpoint' || z.kind === 'finish' ? `<label class="tick"><input type="checkbox" data-f="fly"${z.fly ? ' checked' : ''}><span>In the air: come back flying</span></label>` : ''}
        ${z.kind === 'ballspawn' ? `<label><span>Spawns when a car enters</span><select data-f="target"><option value="">this spawner's own area</option>${c.zones.filter((q) => q !== z && !isBall(q) && q.kind !== 'start').map((q) => `<option${q.name === z.target ? ' selected' : ''}>${esc(q.name)}</option>`).join('')}</select></label>
          <div class="grid2">${n('every', 'Also every (s, 0 = off)', z.every!, 1)}${n('max', 'Balls at once', z.max!, 1)}${n('power', 'Launch speed', z.power!, 100)}${n('angle', 'Launch angle°', z.angle!, 5)}</div>` : ''}
        ${b ? `<h3>Ball physics</h3><label><span>Start from</span><select data-f="preset"><option value="">choose a preset</option>${BALL_PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}</select></label>
          <div class="grid2">${n('ball.radius', 'Radius', b.radius, 5)}${n('ball.mass', 'Weight (car 180)', b.mass, 5)}${n('ball.bounce', 'Bounce 0-1.5', b.bounce, 0.05)}${n('ball.friction', 'Grip', b.friction, 0.05)}${n('ball.gravity', 'Gravity ×', b.gravity, 0.1)}${n('ball.drag', 'Air drag 0-1', b.drag, 0.01)}${n('ball.hit', 'Hit power ×', b.hit, 0.1)}${n('ball.maxSpeed', 'Top speed', b.maxSpeed, 100)}
          <label><span>Colour</span><input type="color" data-f="ball.color" value="${b.color ?? '#ffffff'}"></label>${z.kind === 'ball' ? `<label class="tick"><input type="checkbox" data-f="hover"${z.hover ? ' checked' : ''}><span>Hang until hit</span></label>` : ''}<label><span>Seeker</span><select data-f="ball.seeker"><option value="">No</option><option value="goal"${b.seeker === true ? ' selected' : ''}>Seeks goals</option><option value="player"${b.seeker === 'player' ? ' selected' : ''}>Seeks players</option></select></label></div>
          ${this.ballModel('sel', b.asset)}` : ''}`;
    }
    if (it) ins += `<div class="chips acts"><button data-act="dup">Copy <kbd>Shift D</kbd></button><button data-act="ground" data-tip="Lowers or lifts it onto whatever is below.">On the ground <kbd>End</kbd></button><button data-act="del">Delete <kbd>X</kbd></button></div>
      <details class="keep"><summary>Save as a part</summary><p>Keeps a copy in My parts, for this and every other map.</p><div class="row"><input data-partname="1" maxlength="30" placeholder="Part ${this.parts.length + 1}" value="${esc(this.partName)}" aria-label="Name of the part"><button data-act="save-part">Save</button></div></details>`;
    const bm = BUILD_MODES.find((q) => q.id === this.build), $ = (q: string) => this.root.querySelector(q) as HTMLElement, sideTop = $('.ed-add').scrollTop, insTop = $('.ed-ins').scrollTop, saving = ($('.keep') as HTMLDetailsElement | null)?.open;
    // Toolbars are only redrawn when they change, so hovering and scrolling aren't disturbed
    const set = (q: string, h: string) => { if (this.html.get(q) === h) return; this.html.set(q, h); const el = $(q), row = el.querySelector('.tiles:not([hidden])'), x = row?.scrollLeft ?? 0, id = (row as HTMLElement | null)?.dataset.group; el.innerHTML = h; el.hidden = !h; const r2 = el.querySelector('.tiles:not([hidden])') as HTMLElement | null; if (r2 && r2.dataset.group === id) r2.scrollLeft = x; };
    this.tip.hidden = true;
    set('.ed-bar', `<button data-act="play" class="go">Play <kbd>Tab</kbd></button><button data-act="here" data-tip="Drops the car where you are looking.">Drive from here <kbd>T</kbd></button><i></i>
      <button data-act="undo"${this.undoStack.length ? '' : ' disabled'} data-tip="Ctrl+Z">Undo</button><button data-act="redo"${this.redoStack.length ? '' : ' disabled'} data-tip="Ctrl+Y">Redo</button><i></i>
      <button data-act="map"${on(this.mapOpen && !it)} aria-expanded="${this.mapOpen && !it}" data-tip="${esc(missing ?? 'Game mode, world, sky, rules, map check and clearing.')}">Map${missing ? '<b class="dot" aria-label="needs something"></b>' : ''}</button><button data-act="tutorial">Tutorial</button><button data-act="menu">Menu</button>`);
    const tl = (attr: string, icon: string, name: string, key: string, is: boolean, tip: string) => `<button ${attr}${on(is)} aria-pressed="${is}" aria-label="${name}" data-tip="${tip}">${icon}<span>${name}</span><kbd>${key}</kbd></button>`, md = (m: string) => !this.tool && this.mode === m;
    set('.ed-rail', tl('data-mode="translate"', TOOL_ICONS.move, 'Move', '1', md('translate'), 'Move things. Click one to select it, drag a box around several. Also G. Arrow keys move by exact steps.')
      + tl('data-mode="rotate"', TOOL_ICONS.rotate, 'Turn', '2', md('rotate'), 'Turn things. Also R. The [ and ] keys turn in exact steps.') + tl('data-mode="scale"', TOOL_ICONS.scale, 'Size', '3', md('scale'), 'Stretch things. Also S, with something selected.')
      + tl('data-tool="paint"', TOOL_ICONS.paint, 'Paint', '4', this.tool === 'paint', 'Click or drag over shapes to colour them, or turn them into lava.') + tl('data-tool="erase"', TOOL_ICONS.erase, 'Erase', '5', this.tool === 'erase', 'Click things to remove them. Ctrl+Z brings them back.') + '<i></i>'
      + tl('data-act="mirror"', TOOL_ICONS.mirror, 'Mirror', 'M', !!this.mirror, 'Whatever you build on one side is built on the other side too.') + tl('data-act="snap"', TOOL_ICONS.snap, 'Snap', 'N', this.snap, 'Line things up in steps of 50. Hold Ctrl while dragging to switch it off for a moment.'));
    set('.ed-strip', (this.tool === 'paint' ? `<div role="group" aria-label="Paint">${PAINTS.map((p) => `<button class="sw${this.brush === p ? ' on' : ''}" data-paint="${p}" style="--c:${p}" aria-label="Colour ${p}" aria-pressed="${this.brush === p}"></button>`).join('')}<label class="sw pick" style="--c:${this.brush === 'lava' ? '#888888' : this.brush}" data-tip="Any colour"><input type="color" data-paintpick="1" value="${this.brush === 'lava' ? '#888888' : this.brush}" aria-label="Any colour"></label><button data-paint="lava"${on(this.brush === 'lava')}>Lava</button></div>` : '')
      + (this.tool === 'erase' ? '<div><span>Click things to remove them</span></div>' : '')
      + (this.mirror ? `<div role="group" aria-label="Mirror"><span>Mirror</span>${MIRRORS.map((m) => `<button data-mirror="${m.id}"${on(this.mirror === m.id)} aria-pressed="${this.mirror === m.id}" data-tip="${m.help}">${m.name}</button>`).join('')}</div>` : ''));
    const add = $('.ed-add'); add.hidden = !bm; add.innerHTML = bm ? `<div class="head" style="--m:${bm.color}"><h3>${bm.name}</h3><button data-build="free" aria-label="Close ${bm.name}">Close</button></div>${this.tools(bm.id)}` : ''; add.scrollTop = sideTop;
    const side = $('.ed-ins'); side.hidden = !it && !this.mapOpen && !this.wall; side.innerHTML = side.hidden ? '' : ins; side.scrollTop = insTop; if (saving) { const k = $('.keep') as HTMLDetailsElement | null; if (k) k.open = true; }
    const tile = (attr: string, pic: string, name: string, color = '') => `<button class="tile" ${attr}${color ? ` style="--c:${color}"` : ''}><span class="pic">${pic}</span><span>${name}</span></button>`;
    const inside = (id: string) => {
      const g = CATEGORIES.find((q) => q.id === id)!;
      if (id === 'builders') return BUILD_MODES.map((q) => tile(`data-build="${q.id}"${on(this.build === q.id).replace('class="on"', 'aria-pressed="true"')} data-tip="${esc(q.blurb)}"`, BUILDER_ICONS[q.id], q.name, q.color)).join('');
      if (id === 'mine') return `<label class="tile" data-tip="A .glb, .fbx, .obj or .stl file, straight from Blender. You can also drop it on the map. Collision is automatic."><span class="pic">${TOOL_ICONS.import}</span><span>${this.busy ? esc(this.busy) : 'Import 3D file'}</span><input type="file" accept="${ACCEPT}" aria-label="Import a 3D file"></label>`
        + c.assets.map((a) => tile(`data-asset="${a.id}" data-tip="Adds another copy of this 3D file."`, '<b class="ext">.' + esc(a.ext) + '</b>', esc(a.name))).join('') + this.parts.map((p, i) => `<div class="part">${tile(`data-part="${i}" data-tip="part:${i}"`, partPicture(p), esc(p.name))}<button data-unpart="${i}" aria-label="Remove ${esc(p.name)}">×</button></div>`).join('')
        + (this.parts.length ? '' : '<p>Select something you built and choose "Save as a part". It shows up here on every map.</p>');
      return `${id === 'track' ? tile('data-act="draw" data-tip="Click points on the map and a smooth road follows them."', TOOL_ICONS.pen, 'Draw a road', g.color) : ''}${g.shapes.map((k) => { const q = PIECE_KINDS.find((z) => z.kind === k)!; return tile(`data-add="${k}" data-tip="piece:${k}" aria-description="${esc(q.help)}"`, drawing(k), q.name); }).join('')}${g.zones.map((k) => { const q = ZONE_KINDS.find((z) => z.kind === k)!; return tile(`data-zone="${k}" data-tip="zone:${k}" aria-description="${esc(q.help)}"`, ZONE_ICONS[k], q.name, q.color); }).join('')}`;
    };
    set('.ed-dock', `<div class="cats" role="tablist" aria-label="Inventory">${CATEGORIES.map((g) => `<button role="tab" data-cat="${g.id}" aria-selected="${g.id === this.cat}"${on(g.id === this.cat)} style="--m:${g.color}">${g.name}</button>`).join('')}</div>${CATEGORIES.map((g) => `<div class="tiles" role="tabpanel" aria-label="${g.name}" data-group="${g.id}"${g.id === this.cat ? '' : ' hidden'}>${inside(g.id)}</div>`).join('')}`);
  }
  /** The thing to press to get at `q`: itself, or the tab or button that brings it up. */
  wayTo(q: string): Element | null {
    const el = this.root.querySelector(q), g = el?.closest('[data-group]') as HTMLElement | null; if (g?.hidden) return this.root.querySelector(`[data-cat=${g.dataset.group}]`);
    return el ?? (/^\[data-(rule|map=|act=check)/.test(q) ? this.root.querySelector('[data-act=map]') : null);
  }
  /** Pick or upload the 3D model a ball wears. */
  private ballModel(which: 'main' | 'sel', asset?: string) {
    const attr = which === 'main' ? 'data-map="ballAsset"' : 'data-f="ball.asset"';
    return `<label><span>${which === 'main' ? 'Main ball model' : 'Model'}</span><select ${attr}><option value="">OpenLeague ball</option>${this.c.assets.map((a) => `<option value="${a.id}"${a.id === asset ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="filebtn">Upload a ball model<input type="file" accept="${ACCEPT}" data-ballmodel="${which}"></label>`;
  }
  private mv(k: keyof Move, label: string, m: Move, step: number) { return `<label><span>${label}</span><input type="number" data-f="move.${k}" step="${step}" value="${m[k]}"></label>`; }
}
