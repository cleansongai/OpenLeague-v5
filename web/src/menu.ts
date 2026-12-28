// Esc menu: Garage (with a live 3D preview), Camera, Controls (rebinding) and Game toggles.
import * as THREE from 'three';
import type { OpenLeagueSim } from '../sim/openleague-sim.ts';
import { CarModel, resolveStyle } from './render.ts';
import { DEFAULT_CAMERA } from './camera.ts';
import { DEFAULT_KEYS, type Controls } from './input.ts';
import { BODIES, SHADES, ACCENTS, RIMS, FLAMES, DECALS, ACTIONS, hitboxOf, keyLabel, type Settings, type CarStyle } from './settings.ts';

export type Change = 'car' | 'camera' | 'keys' | 'game';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class Menu {
  open = false;
  private tab = 'garage';
  private preview: Preview | null = null;

  constructor(private root: HTMLElement, private sim: OpenLeagueSim, private s: Settings, private controls: Controls,
              private onChange: (what: Change) => void) {
    root.addEventListener('click', (e) => this.click(e));
    root.addEventListener('input', (e) => this.input(e));
  }

  toggle(force?: boolean) {
    this.open = force ?? !this.open;
    this.root.hidden = !this.open;
    this.controls.suspended = this.open;
    if (this.open) this.render(); else { this.preview?.dispose(); this.preview = null; }
  }

  private render() {
    const tabs = [['garage', 'Garage'], ['camera', 'Camera'], ['controls', 'Controls'], ['game', 'Game']];
    this.root.innerHTML = `
      <div class="menu-card" role="dialog" aria-label="Menu">
        <header><nav>${tabs.map(([id, n]) => `<button data-tab="${id}" class="${this.tab === id ? 'on' : ''}">${n}</button>`).join('')}</nav>
        <button data-close class="close" aria-label="Close menu">Resume</button></header>
        <div class="menu-body">${this.body()}</div>
      </div>`;
    this.preview?.dispose(); this.preview = null;
    if (this.tab === 'garage') {
      const cv = this.root.querySelector('#preview') as HTMLCanvasElement;
      this.preview = new Preview(cv, this.sim, this.s.car);
    }
  }

  private body() {
    const c = this.s.car;
    const swatch = (group: string, colors: string[], sel: number, names?: string[]) =>
      `<div class="swatches">${colors.map((col, i) => `<button data-pick="${group}" data-i="${i}" class="sw ${i === sel ? 'on' : ''}" style="--c:${col}" title="${esc(names?.[i] ?? col)}" aria-label="${esc(names?.[i] ?? col)}"></button>`).join('')}</div>`;
    const chips = (group: string, names: readonly string[], sel: number) =>
      `<div class="chips">${names.map((n, i) => `<button data-pick="${group}" data-i="${i}" class="${i === sel ? 'on' : ''}">${esc(n)}</button>`).join('')}</div>`;
    if (this.tab === 'garage') {
      const body = BODIES.findIndex((b) => b.id === c.body);
      return `<div class="garage">
        <div class="stage"><canvas id="preview"></canvas><div class="bodyname"><b>${esc(BODIES[body].name)}</b><span>${esc(BODIES[body].blurb)}</span></div></div>
        <div class="opts">
          <h3>Body <small>sets the hitbox</small></h3>${chips('body', BODIES.map((b) => b.name), body)}
          <h3>Paint</h3>${swatch('shade', SHADES.map((x) => x.blue), c.shade, SHADES.map((x) => x.name))}
          <h3>Accent</h3>${swatch('accent', ACCENTS, c.accent)}
          <h3>Wheels</h3>${chips('rims', RIMS.map((r) => r.name), c.rims)}
          <h3>Boost</h3>${swatch('flame', FLAMES.map((f) => f.outer), c.flame, FLAMES.map((f) => f.name))}
          <h3>Decal</h3>${chips('decal', DECALS, c.decal)}
        </div></div>`;
    }
    if (this.tab === 'camera') {
      const cam = this.s.camera;
      const sl = (k: keyof typeof cam, label: string, min: number, max: number, step: number) =>
        `<label class="slider"><span>${label}</span><input type="range" id="cam-${k}" data-cam="${k}" min="${min}" max="${max}" step="${step}" value="${cam[k]}"><output>${cam[k]}</output></label>`;
      return `<div class="sliders">${sl('fov', 'Field of view', 60, 110, 1)}${sl('distance', 'Distance', 100, 400, 10)}${sl('height', 'Height', 40, 200, 10)}
        ${sl('angle', 'Angle', -15, 0, 1)}${sl('stiffness', 'Stiffness', 0, 1, 0.05)}</div>
        <p class="hint">Defaults are the common community settings. <button data-camreset>Reset camera</button></p>`;
    }
    if (this.tab === 'controls') {
      return `<div class="binds">${ACTIONS.map(([id, label]) => {
        const code = this.s.keys[id] ?? DEFAULT_KEYS[id]?.[0] ?? '';
        return `<div><span>${esc(label)}</span><button data-bind="${id}">${esc(keyLabel(code))}</button></div>`;
      }).join('')}</div>
      <p class="hint">Click a key, then press the new one (Esc cancels). Controllers use the standard layout. <button data-keyreset>Reset keys</button></p>`;
    }
    const tg = (k: 'ballCam' | 'unlimitedBoost' | 'bot' | 'prediction', label: string) =>
      `<label class="toggle"><input type="checkbox" id="g-${k}" data-game="${k}" ${this.s[k] ? 'checked' : ''}><span>${label}</span></label>`;
    return `<div class="toggles">${tg('ballCam', 'Ball cam by default')}${tg('unlimitedBoost', 'Unlimited boost')}${tg('bot', 'Bot opponent')}${tg('prediction', 'Ball prediction')}</div>
      <p class="hint">Settings are saved in this browser.</p>`;
  }

  private click(e: Event) {
    const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!t) return;
    if (t.dataset.tab) { this.tab = t.dataset.tab; this.render(); return; }
    if ('close' in t.dataset) { this.toggle(false); return; }
    if (t.dataset.pick) {
      const i = Number(t.dataset.i), car = this.s.car as unknown as Record<string, unknown>;
      car[t.dataset.pick] = t.dataset.pick === 'body' ? BODIES[i].id : i;
      this.onChange('car'); this.render(); return;
    }
    if ('camreset' in t.dataset) { this.s.camera = { ...DEFAULT_CAMERA }; this.onChange('camera'); this.render(); return; }
    if ('keyreset' in t.dataset) { this.s.keys = {}; this.onChange('keys'); this.render(); return; }
    if (t.dataset.bind) {
      const id = t.dataset.bind as keyof Settings['keys'];
      t.textContent = 'Press a key…'; t.classList.add('on');
      this.controls.captureNextKey((code) => {
        if (code) { this.s.keys[id] = code; this.onChange('keys'); }
        this.render();
      });
    }
  }

  private input(e: Event) {
    const t = e.target as HTMLInputElement;
    if (t.dataset.cam) {
      (this.s.camera as unknown as Record<string, number>)[t.dataset.cam] = Number(t.value);
      (t.nextElementSibling as HTMLOutputElement).textContent = t.value;
      this.onChange('camera');
    }
    if (t.dataset.game) {
      (this.s as unknown as Record<string, boolean>)[t.dataset.game] = t.checked;
      this.onChange('game');
    }
  }
}

/** Small turntable renderer for the garage. */
class Preview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(32, 1, 5, 4000);
  private model: CarModel;
  private raf = 0;
  private ro: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement, sim: OpenLeagueSim, style: CarStyle) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene.add(new THREE.HemisphereLight(0xdde9ff, 0x223322, 1.8));
    const key = new THREE.DirectionalLight(0xffffff, 2); key.position.set(300, 500, 200); this.scene.add(key);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(170, 48), new THREE.MeshStandardMaterial({ color: 0x1b3a2a, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; this.scene.add(floor);
    this.model = new CarModel(sim.hitbox(hitboxOf(style.body)), resolveStyle(style, 0), this.scene);
    this.model.update(new THREE.Vector3(0, 17, 0), new THREE.Quaternion(), 0, true, false, 0, 0);
    this.cam.position.set(260, 150, 260); this.cam.lookAt(0, 25, 0);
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
