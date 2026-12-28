// Esc menu: Play (freeplay / matches vs bots), Garage, Creative (physics, car builder, arena builder,
// game-mode scripts, .olmod files), Camera and Controls.
import * as THREE from 'three';
import type { OpenLeagueSim, HitboxInfo } from '../sim/openleague-sim.ts';
import { CarModel, resolveStyle } from './render.ts';
import { DEFAULT_CAMERA } from './camera.ts';
import { DEFAULT_KEYS, type Controls } from './input.ts';
import { BODIES, SHADES, ACCENTS, RIMS, FLAMES, DECALS, ACTIONS, hitboxOf, keyLabel, DEFAULT_CREATIVE,
  type Settings, type CarStyle } from './settings.ts';
import { DIFFICULTIES } from './bots.ts';
import { PIECE_KINDS, pieceTriangles, clampPiece, type Piece, type PieceKind } from './pieces.ts';
import { PHYSICS_PRESETS, PHYSICS_LIMITS, exportMod, importMod, modToText, modFromText, sanitizeCar } from './mod.ts';
import { EXAMPLE_SCRIPTS } from './script.ts';

export type Change = 'car' | 'camera' | 'keys' | 'game' | 'match' | 'physics' | 'arena' | 'creative-car' | 'script' | 'mod';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const PHYS_SLIDERS: [string, string, number][] = [
  ['gravityZ', 'Gravity', 10], ['ballRadius', 'Ball radius', 1], ['ballMass', 'Ball mass', 1], ['ballDrag', 'Ball drag', 0.01],
  ['ballMaxSpeed', 'Ball max speed', 50], ['boostAccelGround', 'Boost power', 10], ['boostUsedPerSecond', 'Boost use / s', 1],
  ['jumpAccel', 'Jump power', 10], ['ballHitForceScale', 'Hit power', 0.05], ['bumpForceScale', 'Bump power', 0.05],
];

export class Menu {
  open = false;
  private tab = 'play';
  private sub = 'physics';
  private preview: Preview | null = null;
  private selPiece = -1;
  private addKind: PieceKind = 'ramp';
  private modStatus = '';
  private exported: Uint8Array | null = null;
  private scriptTimer = 0;
  private root: HTMLElement; private sim: OpenLeagueSim; private s: Settings; private controls: Controls;
  private onChange: (what: Change) => void;

  constructor(root: HTMLElement, sim: OpenLeagueSim, s: Settings, controls: Controls, onChange: (what: Change) => void) {
    this.root = root; this.sim = sim; this.s = s; this.controls = controls; this.onChange = onChange;
    root.addEventListener('click', (e) => this.click(e));
    root.addEventListener('input', (e) => this.input(e));
    root.addEventListener('change', (e) => this.changed(e));
  }

  toggle(force?: boolean) {
    this.open = force ?? !this.open;
    this.root.hidden = !this.open;
    this.controls.suspended = this.open;
    if (this.open) this.render(); else { this.preview?.dispose(); this.preview = null; }
  }

  private render() {
    const tabs = [['play', 'Play'], ['garage', 'Garage'], ['creative', 'Creative'], ['camera', 'Camera'], ['controls', 'Controls']];
    this.root.innerHTML = `
      <div class="menu-card" role="dialog" aria-label="Menu">
        <header><nav>${tabs.map(([id, n]) => `<button data-tab="${id}" class="${this.tab === id ? 'on' : ''}">${n}</button>`).join('')}</nav>
        <button data-close class="close" aria-label="Close menu">Resume</button></header>
        <div class="menu-body">${this.body()}</div>
      </div>`;
    this.preview?.dispose(); this.preview = null;
    const cv = this.root.querySelector('#preview') as HTMLCanvasElement | null;
    if (cv) {
      const c = this.s.creative.car;
      const useCustom = this.tab === 'creative' && c.enabled;
      this.preview = new Preview(cv, useCustom ? this.customHitbox() : this.sim.hitbox(hitboxOf(this.s.car.body)), this.s.car, useCustom ? c.model : null);
    }
    if (this.tab === 'creative' && this.sub === 'arena') this.bindArenaEditor();
  }

  private customHitbox(): HitboxInfo {
    const c = this.s.creative.car, base = this.sim.hitbox(c.base);
    const sx = c.size[0] / base.size[0], sy = c.size[1] / base.size[1];
    return { size: [...c.size], offset: [base.offset[0] * sx, 0, c.offsetZ],
      frontWheel: { ...base.frontWheel, radius: c.frontRadius, offset: [base.frontWheel.offset[0] * sx, base.frontWheel.offset[1] * sy, base.frontWheel.offset[2]] },
      backWheel: { ...base.backWheel, radius: c.backRadius, offset: [base.backWheel.offset[0] * sx, base.backWheel.offset[1] * sy, base.backWheel.offset[2]] } };
  }

  private chips(group: string, names: readonly string[], sel: number) {
    return `<div class="chips">${names.map((n, i) => `<button data-pick="${group}" data-i="${i}" class="${i === sel ? 'on' : ''}">${esc(n)}</button>`).join('')}</div>`;
  }

  private body() {
    const s = this.s;
    if (this.tab === 'play') {
      const tg = (k: 'ballCam' | 'unlimitedBoost' | 'bot' | 'prediction', label: string) =>
        `<label class="toggle"><input type="checkbox" id="g-${k}" data-game="${k}" ${s[k] ? 'checked' : ''}><span>${label}</span></label>`;
      const diff = DIFFICULTIES.findIndex((d) => d.id === s.difficulty);
      return `<div class="cols">
        <div><h3>Mode</h3>${this.chips('mode', ['Freeplay', 'Match vs bots'], s.mode === 'match' ? 1 : 0)}
          <h3>Team size <small>you plus bot teammates</small></h3>${this.chips('teamSize', ['1v1', '2v2', '3v3'], s.teamSize - 1)}
          <h3>Bot difficulty</h3>${this.chips('difficulty', DIFFICULTIES.map((d) => d.name), diff)}
          <p class="hint">${esc(DIFFICULTIES[diff].blurb)}</p>
          <h3>Match length</h3>${this.chips('minutes', ['2 min', '5 min', '10 min'], [2, 5, 10].indexOf(s.matchMinutes))}
          <p class="hint">Matches start with a 3 s countdown; a tie at 0:00 goes to sudden-death overtime.</p></div>
        <div><h3>Freeplay</h3><div class="toggles">${tg('unlimitedBoost', 'Unlimited boost')}${tg('bot', 'Bot opponent')}</div>
          <h3>Both modes</h3><div class="toggles">${tg('ballCam', 'Ball cam by default')}${tg('prediction', 'Ball prediction line')}</div>
          <p class="hint">Settings and your loadout are saved in this browser.</p></div></div>`;
    }
    if (this.tab === 'garage') {
      const c = s.car;
      const swatch = (group: string, colors: string[], sel: number, names?: string[]) =>
        `<div class="swatches">${colors.map((col, i) => `<button data-pick="${group}" data-i="${i}" class="sw ${i === sel ? 'on' : ''}" style="--c:${col}" title="${esc(names?.[i] ?? col)}" aria-label="${esc(names?.[i] ?? col)}"></button>`).join('')}</div>`;
      const body = BODIES.findIndex((b) => b.id === c.body);
      return `<div class="garage">
        <div class="stage"><canvas id="preview"></canvas><div class="bodyname"><b>${esc(BODIES[body].name)}</b><span>${esc(BODIES[body].blurb)}</span></div></div>
        <div class="opts">
          <h3>Body <small>sets the hitbox</small></h3>${this.chips('body', BODIES.map((b) => b.name), body)}
          <h3>Paint</h3>${swatch('shade', SHADES.map((x) => x.blue), c.shade, SHADES.map((x) => x.name))}
          <h3>Accent</h3>${swatch('accent', ACCENTS, c.accent)}
          <h3>Wheels</h3>${this.chips('rims', RIMS.map((r) => r.name), c.rims)}
          <h3>Boost</h3>${swatch('flame', FLAMES.map((f) => f.outer), c.flame, FLAMES.map((f) => f.name))}
          <h3>Decal</h3>${this.chips('decal', DECALS, c.decal)}
          ${s.creative.car.enabled ? '<p class="hint">A custom car from Creative is active; turn it off there to drive these bodies.</p>' : ''}
        </div></div>`;
    }
    if (this.tab === 'camera') {
      const cam = s.camera;
      const sl = (k: keyof typeof cam, label: string, min: number, max: number, step: number) =>
        `<label class="slider"><span>${label}</span><input type="range" id="cam-${k}" data-cam="${k}" min="${min}" max="${max}" step="${step}" value="${cam[k]}"><output>${cam[k]}</output></label>`;
      return `<div class="sliders">${sl('fov', 'Field of view', 60, 110, 1)}${sl('distance', 'Distance', 100, 400, 10)}${sl('height', 'Height', 40, 200, 10)}
        ${sl('angle', 'Angle', -15, 0, 1)}${sl('stiffness', 'Stiffness', 0, 1, 0.05)}</div>
        <p class="hint">Defaults are the common community settings. <button data-camreset>Reset camera</button></p>`;
    }
    if (this.tab === 'controls') {
      return `<div class="binds">${ACTIONS.map(([id, label]) => {
        const code = s.keys[id] ?? DEFAULT_KEYS[id]?.[0] ?? '';
        return `<div><span>${esc(label)}</span><button data-bind="${id}">${esc(keyLabel(code))}</button></div>`;
      }).join('')}</div>
      <p class="hint">Click a key, then press the new one (Esc cancels). Controllers use the standard layout. <button data-keyreset>Reset keys</button></p>`;
    }
    // creative
    const subs = [['physics', 'Physics'], ['car', 'Car builder'], ['arena', 'Arena'], ['script', 'Mode script'], ['mod', 'Mod file']];
    return `<nav class="subnav">${subs.map(([id, n]) => `<button data-sub="${id}" class="${this.sub === id ? 'on' : ''}">${n}</button>`).join('')}</nav>
      <div class="sub">${this.creativeBody()}</div>`;
  }

  private creativeBody() {
    const cr = this.s.creative;
    if (this.sub === 'physics') {
      const def = this.sim.defaultConfig() as unknown as Record<string, number | boolean>;
      const cur = { ...def, ...cr.physics } as Record<string, number | boolean>;
      const sliders = PHYS_SLIDERS.map(([k, label, step]) => {
        const [lo, hi] = PHYSICS_LIMITS[k as keyof typeof PHYSICS_LIMITS]!;
        const v = Number(cur[k]), changed = cr.physics[k as keyof typeof cr.physics] !== undefined;
        return `<label class="slider"><span>${label}${changed ? ' •' : ''}</span><input type="range" id="ph-${k}" data-phys="${k}" min="${lo}" max="${Math.min(hi, k === 'gravityZ' ? 0 : hi)}" step="${step}" value="${v}"><output>${+v.toFixed(2)}</output></label>`;
      }).join('');
      const flags = [['unlimitedFlips', 'Unlimited flips'], ['unlimitedDoubleJumps', 'Unlimited double jumps'], ['demosEnabled', 'Demolitions']]
        .map(([k, l]) => `<label class="toggle"><input type="checkbox" id="ph-${k}" data-physflag="${k}" ${cur[k] ? 'checked' : ''}><span>${l}</span></label>`).join('');
      return `<h3>Presets</h3><div class="chips">${PHYSICS_PRESETS.map((p, i) => `<button data-preset="${i}">${esc(p.name)}</button>`).join('')}</div>
        <div class="sliders">${sliders}</div><div class="toggles">${flags}</div>
        <p class="hint">Changes apply live, deterministically (• = changed from standard). <button data-physreset>Standard physics</button></p>`;
    }
    if (this.sub === 'car') {
      const c = cr.car;
      const sl = (k: string, label: string, min: number, max: number, v: number) =>
        `<label class="slider"><span>${label}</span><input type="range" id="car-${k}" data-carp="${k}" min="${min}" max="${max}" step="0.5" value="${v}"><output>${v}</output></label>`;
      return `<div class="garage"><div class="stage"><canvas id="preview"></canvas><div class="bodyname"><b>${c.enabled ? 'Custom car' : 'Custom car (off)'}</b><span>${esc(c.modelName || 'procedural body')}</span></div></div>
        <div class="opts">
          <label class="toggle"><input type="checkbox" id="car-enabled" data-carflag="enabled" ${c.enabled ? 'checked' : ''}><span>Drive the custom car</span></label>
          <h3>Start from</h3>${this.chips('carbase', BODIES.map((b) => b.name), c.base)}
          <h3>Hitbox <small>uu, sets the physics</small></h3>
          <div class="sliders">${sl('len', 'Length', 40, 300, c.size[0])}${sl('wid', 'Width', 40, 200, c.size[1])}${sl('hgt', 'Height', 15, 120, c.size[2])}
          ${sl('offsetZ', 'Ride height', 0, 60, c.offsetZ)}${sl('frontRadius', 'Front wheels', 6, 40, c.frontRadius)}${sl('backRadius', 'Back wheels', 6, 40, c.backRadius)}</div>
          <h3>Look</h3><p class="hint">Import a glTF binary (.glb, up to 8 MB). It's fitted to the hitbox; the hitbox still decides the physics.</p>
          <div class="chips"><label class="filebtn">Import .glb<input type="file" id="glb" accept=".glb,model/gltf-binary"></label>${c.model ? '<button data-clearmodel>Remove model</button>' : ''}</div>
        </div></div>`;
    }
    if (this.sub === 'arena') {
      const p = cr.pieces[this.selPiece];
      const sl = (k: keyof Piece, label: string, min: number, max: number, step: number) =>
        `<label class="slider"><span>${label}</span><input type="range" id="pc-${k}" data-piece="${k}" min="${min}" max="${max}" step="${step}" value="${p![k]}"><output>${p![k]}</output></label>`;
      return `<div class="arena-ed">
        <svg id="field" viewBox="-4400 -6200 8800 12400" role="img" aria-label="Top-down arena editor"></svg>
        <div class="opts">
          <h3>Add a piece</h3><div class="chips">${PIECE_KINDS.map((k) => `<button data-addpiece="${k.kind}">${k.name}</button>`).join('')}</div>
          <p class="hint">Pieces drop at the centre spot. Drag them on the map; click one to edit it. Ramps rise towards the arrow.</p>
          ${p ? `<h3>Selected: ${esc(PIECE_KINDS.find((k) => k.kind === p.kind)!.name)}</h3>
            <div class="sliders">${sl('rot', 'Rotation', 0, 359, 1)}${sl('w', 'Width', 50, 3000, 10)}${sl('l', 'Length', 50, 3000, 10)}${sl('h', 'Height', 20, 1900, 10)}</div>
            <div class="chips"><button data-delpiece>Delete piece</button><button data-duppiece>Duplicate</button></div>` : ''}
          <p class="hint">${cr.pieces.length} piece${cr.pieces.length === 1 ? '' : 's'}. ${cr.pieces.length ? '<button data-clearpieces>Clear all</button>' : ''}</p>
        </div></div>`;
    }
    if (this.sub === 'script') {
      return `<h3>Examples</h3><div class="chips">${EXAMPLE_SCRIPTS.map((e, i) => `<button data-example="${i}">${esc(e.name)}</button>`).join('')}</div>
        <textarea id="script" spellcheck="false" aria-label="Lua game-mode script" placeholder="-- Lua 5.3. Hooks: on_start(), on_tick(tick), on_goal(team)">${esc(cr.script)}</textarea>
        <label class="toggle"><input type="checkbox" id="script-on" data-scripton ${cr.scriptOn ? 'checked' : ''}><span>Run this script</span></label>
        <p class="hint">API: <code>ol.ball()</code>, <code>ol.cars()</code>, <code>ol.set_ball(x,y,z,vx,vy,vz)</code>, <code>ol.set_boost(id, n)</code>,
        <code>ol.message(text)</code>, <code>ol.add_score(team, n)</code>, <code>ol.reset()</code>, <code>ol.tick()</code>. Scripts run sandboxed
        (no files, network or OS access) with a time budget each tick. Rewind is off while a script runs.</p>`;
    }
    // mod file
    return `<label class="field"><span>Mod name</span><input id="mod-name" data-modname value="${esc(cr.name)}" maxlength="60"></label>
      <p class="hint">An .olmod holds this physics, arena, custom car and mode script. Contents: ${[
        Object.keys(cr.physics).length ? 'physics' : '', cr.pieces.length ? `${cr.pieces.length} arena pieces` : '', cr.car.enabled ? 'custom car' : '', cr.script.trim() ? 'mode script' : '',
      ].filter(Boolean).join(', ') || 'nothing yet'}.</p>
      <div class="chips"><button data-export>Export .olmod</button><button data-copymod>Copy as text</button>
        <label class="filebtn">Import .olmod<input type="file" id="mod-file" accept=".olmod,application/zip"></label><button data-resetcreative>Reset creative</button></div>
      <textarea id="mod-text" spellcheck="false" aria-label="Mod as text" placeholder="Paste a mod copied as text (starts with OLMOD1:)"></textarea>
      <div class="chips"><button data-pastemod>Import pasted text</button></div>
      <p class="hint" id="mod-status" role="status">${esc(this.modStatus)}</p>
      <p class="hint">Mods can't contain programs, and anything matching your own extracted game files is refused.</p>`;
  }

  // ---------------- arena editor ----------------
  private bindArenaEditor() {
    const svg = this.root.querySelector('#field') as SVGSVGElement;
    const draw = () => {
      const ns = 'http://www.w3.org/2000/svg';
      const W = 4096, Y = 5120, C = 8064;
      const outline = [[W, -(C - W)], [W, C - W], [C - Y, Y], [-(C - Y), Y], [-W, C - W], [-W, -(C - W)], [-(C - Y), -Y], [C - Y, -Y]];
      // SVG y grows downward; draw blue (-y) at the bottom like a broadcast view: use -y
      const pt = (x: number, y: number) => `${x},${-y}`;
      let h = `<polygon points="${outline.map(([x, y]) => pt(x, y)).join(' ')}" class="pitch"/>
        <rect x="-893" y="${-5990}" width="1786" height="870" class="goal orange"/><rect x="-893" y="5120" width="1786" height="870" class="goal blue"/>
        <line x1="-4096" y1="0" x2="4096" y2="0" class="line"/><circle cx="0" cy="0" r="1000" class="line"/>`;
      this.s.creative.pieces.forEach((p, i) => {
        const tris = pieceTriangles(p);
        // footprint: convex hull-ish = rotated rectangle / circle
        const r = (p.rot * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
        const corner = (x: number, y: number) => pt(p.x + x * cs - y * sn, p.y + x * sn + y * cs);
        const cls = `piece${i === this.selPiece ? ' sel' : ''}`;
        if (p.kind === 'pillar') h += `<circle data-pi="${i}" cx="${p.x}" cy="${-p.y}" r="${Math.min(p.w, p.l) / 2}" class="${cls}"/>`;
        else h += `<polygon data-pi="${i}" points="${[[-p.w / 2, -p.l / 2], [p.w / 2, -p.l / 2], [p.w / 2, p.l / 2], [-p.w / 2, p.l / 2]].map(([x, y]) => corner(x, y)).join(' ')}" class="${cls}"/>`;
        if (p.kind === 'ramp' || p.kind === 'kicker') h += `<polyline points="${corner(0, -p.l * 0.3)} ${corner(0, p.l * 0.3)} ${corner(-p.w * 0.15, p.l * 0.12)} ${corner(0, p.l * 0.3)} ${corner(p.w * 0.15, p.l * 0.12)}" class="arrow"/>`;
        void tris; void ns;
      });
      svg.innerHTML = h;
    };
    draw();
    let drag: { i: number; dx: number; dy: number; moved: boolean } | null = null;
    const toField = (e: PointerEvent) => {
      const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
      const q = p.matrixTransform(svg.getScreenCTM()!.inverse());
      return { x: q.x, y: -q.y };
    };
    svg.addEventListener('pointerdown', (e) => {
      const t = (e.target as Element).closest('[data-pi]');
      if (!t) { this.selPiece = -1; this.render(); return; }
      const i = Number(t.getAttribute('data-pi')), f = toField(e), p = this.s.creative.pieces[i];
      drag = { i, dx: f.x - p.x, dy: f.y - p.y, moved: false };
      svg.setPointerCapture(e.pointerId);
      if (this.selPiece !== i) { this.selPiece = i; draw(); }
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const f = toField(e), list = this.s.creative.pieces;
      list[drag.i] = clampPiece({ ...list[drag.i], x: Math.round((f.x - drag.dx) / 10) * 10, y: Math.round((f.y - drag.dy) / 10) * 10 });
      drag.moved = true; draw();
    });
    svg.addEventListener('pointerup', () => {
      if (drag?.moved) this.onChange('arena');
      drag = null; this.render();
    });
  }

  // ---------------- events ----------------
  private click(e: Event) {
    const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!t) return;
    const s = this.s, cr = s.creative, d = t.dataset;
    if (d.tab) { this.tab = d.tab; this.render(); return; }
    if (d.sub) { this.sub = d.sub; this.render(); return; }
    if ('close' in d) { this.toggle(false); return; }
    if (d.pick) {
      const i = Number(d.i);
      const car = s.car as unknown as Record<string, unknown>;
      switch (d.pick) {
        case 'mode': s.mode = i ? 'match' : 'freeplay'; this.onChange('match'); break;
        case 'teamSize': s.teamSize = (i + 1) as 1 | 2 | 3; this.onChange('match'); break;
        case 'difficulty': s.difficulty = DIFFICULTIES[i].id; this.onChange('match'); break;
        case 'minutes': s.matchMinutes = [2, 5, 10][i]; this.onChange('match'); break;
        case 'carbase': {
          const hb = this.sim.hitbox(BODIES[i].hitbox);
          cr.car = { ...cr.car, base: BODIES[i].hitbox, size: [...hb.size], offsetZ: hb.offset[2], frontRadius: hb.frontWheel.radius, backRadius: hb.backWheel.radius };
          if (cr.car.enabled) this.onChange('creative-car'); else this.onChange('game');
          break;
        }
        default: car[d.pick] = d.pick === 'body' ? BODIES[i].id : i; this.onChange('car');
      }
      this.render(); return;
    }
    if (d.preset) { cr.physics = { ...PHYSICS_PRESETS[Number(d.preset)].physics }; this.onChange('physics'); this.render(); return; }
    if ('physreset' in d) { cr.physics = {}; this.onChange('physics'); this.render(); return; }
    if ('clearmodel' in d) { cr.car = { ...cr.car, model: null, modelName: '' }; this.onChange('creative-car'); this.render(); return; }
    if (d.addpiece) {
      const k = PIECE_KINDS.find((x) => x.kind === d.addpiece)!;
      cr.pieces.push(clampPiece({ kind: k.kind, x: 0, y: -1500 + (cr.pieces.length % 5) * 600, rot: 0, w: k.w, l: k.l, h: k.h }));
      this.selPiece = cr.pieces.length - 1; this.onChange('arena'); this.render(); return;
    }
    if ('delpiece' in d && this.selPiece >= 0) { cr.pieces.splice(this.selPiece, 1); this.selPiece = -1; this.onChange('arena'); this.render(); return; }
    if ('duppiece' in d && this.selPiece >= 0) { const p = cr.pieces[this.selPiece]; cr.pieces.push(clampPiece({ ...p, x: p.x + 400 })); this.selPiece = cr.pieces.length - 1; this.onChange('arena'); this.render(); return; }
    if ('clearpieces' in d) { cr.pieces = []; this.selPiece = -1; this.onChange('arena'); this.render(); return; }
    if (d.example) { cr.script = EXAMPLE_SCRIPTS[Number(d.example)].code; cr.name = EXAMPLE_SCRIPTS[Number(d.example)].name; this.onChange('script'); this.render(); return; }
    if ('export' in d || 'copymod' in d) { this.doExport('copymod' in d); return; }
    if ('pastemod' in d) {
      const txt = (this.root.querySelector('#mod-text') as HTMLTextAreaElement).value;
      this.doImport(() => modFromText(txt)); return;
    }
    if ('resetcreative' in d) { s.creative = structuredClone(DEFAULT_CREATIVE); this.modStatus = 'Creative settings reset'; this.onChange('mod'); this.render(); return; }
    if ('camreset' in d) { s.camera = { ...DEFAULT_CAMERA }; this.onChange('camera'); this.render(); return; }
    if ('keyreset' in d) { s.keys = {}; this.onChange('keys'); this.render(); return; }
    if (d.bind) {
      const id = d.bind as keyof Settings['keys'];
      t.textContent = 'Press a key…'; t.classList.add('on');
      this.controls.captureNextKey((code) => { if (code) { s.keys[id] = code; this.onChange('keys'); } this.render(); });
    }
  }

  private input(e: Event) {
    const t = e.target as HTMLInputElement;
    const d = t.dataset, cr = this.s.creative;
    const out = t.nextElementSibling as HTMLOutputElement | null;
    if (out?.tagName === 'OUTPUT') out.textContent = String(+Number(t.value).toFixed(2));
    if (d.cam) { (this.s.camera as unknown as Record<string, number>)[d.cam] = Number(t.value); this.onChange('camera'); }
    if (d.piece && this.selPiece >= 0) {
      const p = cr.pieces[this.selPiece];
      cr.pieces[this.selPiece] = clampPiece({ ...p, [d.piece]: Number(t.value) });
    }
    if (t.id === 'script') {
      cr.script = t.value.slice(0, 100_000);
      clearTimeout(this.scriptTimer);
      this.scriptTimer = setTimeout(() => this.onChange('script'), 600) as unknown as number;
    }
    if ('modname' in d) cr.name = t.value.slice(0, 60);
  }

  private changed(e: Event) {
    const t = e.target as HTMLInputElement;
    const d = t.dataset, cr = this.s.creative;
    if (d.game) { (this.s as unknown as Record<string, boolean>)[d.game] = t.checked; this.onChange('game'); }
    if (d.phys) { (cr.physics as Record<string, number>)[d.phys] = Number(t.value); this.onChange('physics'); this.render(); }
    if (d.physflag) { (cr.physics as Record<string, boolean>)[d.physflag] = t.checked; this.onChange('physics'); }
    if (d.piece) { this.onChange('arena'); this.render(); }
    if (d.carflag) { cr.car = { ...cr.car, enabled: t.checked }; this.onChange('creative-car'); this.render(); }
    if (d.carp) {
      const v = Number(t.value), c = { ...cr.car, size: [...cr.car.size] as [number, number, number] };
      if (d.carp === 'len') c.size[0] = v; else if (d.carp === 'wid') c.size[1] = v; else if (d.carp === 'hgt') c.size[2] = v;
      else (c as unknown as Record<string, number>)[d.carp] = v;
      cr.car = sanitizeCar(c); this.onChange(cr.car.enabled ? 'creative-car' : 'game'); this.render();
    }
    if ('scripton' in d) { cr.scriptOn = t.checked; this.onChange('script'); }
    if ('modname' in d) this.onChange('mod');
    if (t.id === 'glb' && t.files?.[0]) {
      const f = t.files[0];
      if (f.size > 8 * 1024 * 1024) { alertInPage(t, 'That model is over 8 MB'); return; }
      const r = new FileReader();
      r.onload = () => { cr.car = { ...cr.car, model: String(r.result).replace(/^data:[^;]*;/, 'data:model/gltf-binary;'), modelName: f.name.slice(0, 80) }; this.onChange('creative-car'); this.render(); };
      r.readAsDataURL(f);
    }
    if (t.id === 'mod-file' && t.files?.[0]) { const f = t.files[0]; this.doImport(async () => new Uint8Array(await f.arrayBuffer())); }
  }

  private async doExport(asText: boolean) {
    try {
      const bytes = await exportMod(this.s.creative);
      this.exported = bytes;
      if (asText) {
        await navigator.clipboard.writeText(modToText(bytes));
        this.modStatus = `Copied (${(bytes.length / 1024).toFixed(1)} KB zipped). Paste it anywhere to share.`;
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
        a.download = `${(this.s.creative.name || 'mod').replace(/[^a-z0-9 _-]/gi, '').trim() || 'mod'}.olmod`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        this.modStatus = `Exported ${(bytes.length / 1024).toFixed(1)} KB. If no download appeared, this viewer blocks downloads: use Copy as text.`;
      }
    } catch (err) { this.modStatus = `Export failed: ${(err as Error).message}`; }
    this.render();
  }

  private async doImport(get: () => Uint8Array | Promise<Uint8Array>) {
    try {
      const c = await importMod(await get());
      this.s.creative = c;
      this.modStatus = `Loaded "${c.name}"`;
      this.onChange('mod');
    } catch (err) { this.modStatus = `Import failed: ${(err as Error).message}`; }
    this.render();
  }
}

function alertInPage(near: HTMLElement, text: string) {
  const p = document.createElement('p'); p.className = 'hint'; p.textContent = text; near.closest('.opts')?.append(p);
}

/** Small turntable renderer for the garage and car builder. */
class Preview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(32, 1, 5, 4000);
  private model: CarModel;
  private raf = 0;
  private ro: ResizeObserver;
  private hitboxLines: THREE.LineSegments;

  constructor(canvas: HTMLCanvasElement, hb: HitboxInfo, style: CarStyle, modelUrl: string | null) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene.add(new THREE.HemisphereLight(0xdde9ff, 0x223322, 1.8));
    const key = new THREE.DirectionalLight(0xffffff, 2); key.position.set(300, 500, 200); this.scene.add(key);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(200, 48), new THREE.MeshStandardMaterial({ color: 0x1b3a2a, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; this.scene.add(floor);
    this.model = new CarModel(hb, resolveStyle(style, 0), this.scene);
    // Hitbox outline, so builders see exactly what collides
    const box = new THREE.BoxGeometry(hb.size[0], hb.size[2], hb.size[1]);
    this.hitboxLines = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: 0xffd27a }));
    this.hitboxLines.position.set(hb.offset[0], hb.offset[2], 0);
    this.model.root.add(this.hitboxLines);
    if (modelUrl) import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) =>
      new GLTFLoader().load(modelUrl, (g: { scene: THREE.Object3D }) => this.model.setCustomBody(g.scene)));
    const r = Math.max(260, hb.size[0] * 2.2);
    this.cam.position.set(r, r * 0.58, r); this.cam.lookAt(0, 25, 0);
    this.ro = new ResizeObserver(() => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (w && h) { this.renderer.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); }
    });
    this.ro.observe(canvas);
    const loop = (t: number) => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t / 2400);
      this.model.update(new THREE.Vector3(0, 17, 0), q, 0, Math.sin(t / 600) > 0, false, 0.016, t / 1000);
      this.renderer.render(this.scene, this.cam);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.model.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
