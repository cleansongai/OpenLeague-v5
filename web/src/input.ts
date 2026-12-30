// Keyboard, mouse and gamepad -> sim input. Bindings are KeyboardEvent codes, or Mouse0 (left), Mouse1 (middle),
// Mouse2 (right) and so on, so keys and buttons are interchangeable.
import type { Input } from '../sim/openleague-sim.ts';

export interface Actions {
  throttle: number; steer: number; pitch: number; yaw: number; roll: number;
  jump: boolean; boost: boolean; slide: boolean; // slide = powerslide on ground, air roll in the air
  ballCamToggle: boolean; reset: boolean; kickoff: boolean; pause: boolean; help: boolean;
  scrubBack: boolean; scrubFwd: boolean; bot: boolean; unlimited: boolean; pop: boolean; prediction: boolean; power: boolean;
  /** Which custom-move keys are down: 1, 2, 4. */
  moves: number;
}

export const DEFAULT_KEYS: Record<string, string[]> = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  rollLeft: ['KeyQ'], rollRight: ['KeyE'], jump: ['Mouse2'], boost: ['Mouse0'], slide: ['ShiftLeft', 'ShiftRight'],
  ballCam: ['Space', 'KeyC'], reset: ['KeyR'], kickoff: ['KeyT'], pause: ['KeyP'], help: ['KeyH', 'Slash'],
  scrubBack: ['BracketLeft', 'Comma'], scrubFwd: ['BracketRight', 'Period'], bot: ['KeyN'], unlimited: ['KeyU'], pop: ['KeyF'], prediction: ['KeyV'], power: ['Mouse1', 'KeyG'],
  move1: ['KeyX', 'Mouse3'], move2: ['KeyZ', 'Mouse4'], move3: ['KeyB'],
};
export let KEYS = { ...DEFAULT_KEYS };

/** Apply the player's rebinds: a rebound action uses only its new key. */
export function applyBindings(overrides: Partial<Record<string, string>>) {
  KEYS = { ...DEFAULT_KEYS };
  for (const [action, code] of Object.entries(overrides)) if (code && KEYS[action]) KEYS[action] = [code];
}

// Standard gamepad mapping (https://w3c.github.io/gamepad/#remapping)
const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, DPAD_U: 12, DPAD_D: 13, DPAD_L: 14, DPAD_R: 15 };
const DEADZONE = 0.12;

export class Controls {
  private down = new Set<string>();
  private tapped = new Set<string>(); // pressed since the last read, so a click shorter than a frame still counts
  private prevEdges: Record<string, boolean> = {};
  private capture: ((code: string) => void) | null = null;
  gamepadName = '';
  /** While true (menu open), gameplay keys are ignored. */
  suspended = false;

  /** The next key press goes to cb instead of the game (for rebinding). Escape cancels. */
  captureNextKey(cb: (code: string | null) => void) { this.capture = (c) => cb(c === 'Escape' ? null : c); }

  constructor(target: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (this.capture) { e.preventDefault(); e.stopImmediatePropagation(); const cb = this.capture; this.capture = null; cb(e.code); return; }
      if (e.repeat || this.suspended) return; // keys pressed in the menu or map editor aren't driving input
      this.down.add(e.code); this.tapped.add(e.code);
      if (Object.values(KEYS).some((k) => k.includes(e.code))) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => { this.down.clear(); this.tapped.clear(); });
    // Rebinding to a mouse button
    addEventListener('mousedown', (e) => {
      if (!this.capture) return;
      e.preventDefault(); e.stopImmediatePropagation(); const cb = this.capture; this.capture = null; cb(`Mouse${e.button}`);
    }, true);
    target.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); if (this.suspended) return; this.down.add(`Mouse${e.button}`); this.tapped.add(`Mouse${e.button}`); });
    addEventListener('mouseup', (e) => this.down.delete(`Mouse${e.button}`));
    // The right button is a game button: no browser menu, except in text fields
    addEventListener('contextmenu', (e) => { if (!(e.target as HTMLElement).closest?.('input,textarea')) e.preventDefault(); });
  }

  private key(list: string[]) { return list.some((k) => this.down.has(k) || this.tapped.has(k)); }

  /** Rising edge: true once per press. */
  private edge(name: string, held: boolean) {
    const was = this.prevEdges[name] ?? false;
    this.prevEdges[name] = held;
    return held && !was;
  }

  read(): Actions {
    if (this.suspended) { this.down.clear(); this.tapped.clear(); }
    const k = KEYS;
    let throttle = (this.key(k.forward) ? 1 : 0) - (this.key(k.back) ? 1 : 0);
    let steer = (this.key(k.right) ? 1 : 0) - (this.key(k.left) ? 1 : 0);
    let pitch = -throttle; // keyboard: forward = nose down, like the default controller layout
    let roll = (this.key(k.rollRight) ? 1 : 0) - (this.key(k.rollLeft) ? 1 : 0);
    let jump = this.key(k.jump);
    let boost = this.key(k.boost);
    let slide = this.key(k.slide);
    const btn = { ballCam: this.key(k.ballCam), reset: this.key(k.reset), kickoff: this.key(k.kickoff), pause: this.key(k.pause),
      help: this.key(k.help), scrubBack: this.key(k.scrubBack), scrubFwd: this.key(k.scrubFwd), bot: this.key(k.bot),
      unlimited: this.key(k.unlimited), pop: this.key(k.pop), prediction: this.key(k.prediction), power: this.key(k.power) };
    let moves = (this.key(k.move1) ? 1 : 0) | (this.key(k.move2) ? 2 : 0) | (this.key(k.move3) ? 4 : 0);
    this.tapped.clear();

    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = Array.from(pads ?? []).find((p) => p && p.connected);
    this.gamepadName = gp?.id ?? '';
    if (gp) {
      const ax = (i: number) => { const v = gp.axes[i] ?? 0; return Math.abs(v) < DEADZONE ? 0 : (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE); };
      const b = (i: number) => !!gp.buttons[i]?.pressed;
      const t = (i: number) => gp.buttons[i]?.value ?? 0;
      const lx = ax(0), ly = ax(1);
      const trig = t(PAD.RT) - t(PAD.LT);
      if (Math.abs(trig) > 0.05) throttle = trig;
      if (lx) steer = lx;
      if (ly) pitch = ly; // stick up (negative) = nose down
      if (b(PAD.LB)) roll = -1;
      if (b(PAD.RB)) roll = 1;
      jump ||= b(PAD.A); boost ||= b(PAD.B); slide ||= b(PAD.X);
      btn.ballCam ||= b(PAD.Y); btn.reset ||= b(PAD.BACK); btn.pause ||= b(PAD.START);
      moves |= (b(PAD.DPAD_U) ? 1 : 0) | (b(PAD.DPAD_D) ? 2 : 0) | (b(PAD.L3) ? 4 : 0); btn.power ||= b(PAD.R3); btn.scrubBack ||= b(PAD.DPAD_L); btn.scrubFwd ||= b(PAD.DPAD_R);
    }

    // Air roll: while "slide" is held, left/right rolls instead of yawing (like the default bindings)
    const yaw = slide ? 0 : steer;
    if (slide && !roll) roll = steer;

    return {
      throttle, steer, pitch, yaw, roll, jump, boost, slide,
      ballCamToggle: this.edge('ballCam', btn.ballCam), reset: this.edge('reset', btn.reset),
      kickoff: this.edge('kickoff', btn.kickoff), pause: this.edge('pause', btn.pause), help: this.edge('help', btn.help),
      scrubBack: btn.scrubBack, scrubFwd: btn.scrubFwd, bot: this.edge('bot', btn.bot),
      unlimited: this.edge('unlimited', btn.unlimited), pop: this.edge('pop', btn.pop), prediction: this.edge('prediction', btn.prediction), power: this.edge('power', btn.power), moves,
    };
  }
}

export function toSimInput(a: Actions): Input & { moves?: number } {
  return { throttle: a.throttle, steer: a.steer, pitch: a.pitch, yaw: a.yaw, roll: a.roll, jump: a.jump, boost: a.boost, handbrake: a.slide, moves: a.moves };
}
