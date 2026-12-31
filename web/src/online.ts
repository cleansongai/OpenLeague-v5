// Playing together. One player hosts: their game runs the real match, everyone else sends their controls and gets the
// state back about 30 times a second. Guests don't wait for that: they simulate ahead with the same physics, and when a
// state arrives they go back to it and replay their own controls since then.
import type { Config, HitboxInfo, Input, SimState } from '../sim/openleague-sim.ts';
import type { Link } from './net.ts';
import { answerInvite, joinRoom, makeInvite, openRoom, type Room } from './net.ts';
import type { Hunt } from './bullet.ts';
import { BODIES, DEFAULT_SETTINGS, type CarStyle } from './settings.ts';

export const PROTOCOL = 3, MAX_PEOPLE = 8, SEND_EVERY = 4;
export interface Look { name: string; style: CarStyle; preset: number | null; hitbox: HitboxInfo; }
export interface CarSetup extends Look { id: number; team: number; bot: boolean; }
export interface Setup { epoch: number; you: number; cars: CarSetup[]; mode: 'freeplay' | 'match'; config: Config; knockout: boolean; }
/** What every guest shows on screen; made by the host. */
export interface Shared {
  score: number[]; showScore: boolean; clock: string; countdown: number; mode: string; players: { id: number; name: string; lives: number; kos: number }[] | null;
  dome: { mid: number[]; r: number } | null; hunt: Hunt | null; recharge: number[]; powers: Record<number, { icon: string; name: string; ready: number }> | null;
}
/** A guest, as the host sees them. */
export interface Person { link: Link; look: Look; team: number; car: number; inputs: Map<number, NetInput>; last: NetInput; newest: number; heard: number; ready: number; ping: number; }
export interface NetInput extends Input { power?: boolean; moves?: number; }

// ---------------- controls in 6 bytes ----------------
const q8 = (v: number | undefined) => Math.max(-127, Math.min(127, Math.round((v ?? 0) * 127)));
export function packInput(v: DataView, o: number, i: NetInput) {
  v.setInt8(o, q8(i.throttle)); v.setInt8(o + 1, q8(i.steer)); v.setInt8(o + 2, q8(i.pitch)); v.setInt8(o + 3, q8(i.yaw)); v.setInt8(o + 4, q8(i.roll));
  v.setUint8(o + 5, (i.jump ? 1 : 0) | (i.boost ? 2 : 0) | (i.handbrake ? 4 : 0) | (i.power ? 8 : 0) | (((i.moves ?? 0) & 7) << 4));
}
export function unpackInput(v: DataView, o: number): NetInput {
  const f = (k: number) => Math.max(-1, v.getInt8(o + k) / 127), b = v.getUint8(o + 5); return { throttle: f(0), steer: f(1), pitch: f(2), yaw: f(3), roll: f(4), jump: !!(b & 1), boost: !!(b & 2), handbrake: !!(b & 4), power: !!(b & 8), moves: (b >> 4) & 7 };
}
/** Both sides must simulate exactly the same numbers. */
export const quantise = (i: NetInput): NetInput => { const v = new DataView(new ArrayBuffer(6)); packInput(v, 0, i); return unpackInput(v, 0); };

// ---------------- packets ----------------
export interface StatePacket { epoch: number; tick: number; margin: number; jumps: number; held: boolean; frozen: number; inputs: Map<number, NetInput>; motion: Uint8Array; /** the receiver's own custom moves */ moves: Uint8Array; }
export function packState(p: StatePacket): Uint8Array {
  const n = p.inputs.size, out = new Uint8Array(13 + p.moves.length + n * 7 + p.motion.length), v = new DataView(out.buffer);
  v.setUint8(0, 1); v.setUint8(1, p.epoch & 255); v.setUint32(2, p.tick, true); v.setInt16(6, Math.max(-32000, Math.min(32000, p.margin)), true); v.setUint8(8, p.jumps | (p.held ? 128 : 0)); v.setUint16(9, Math.min(65535, p.frozen), true); v.setUint8(11, n);
  v.setUint8(12, p.moves.length); out.set(p.moves, 13); let o = 13 + p.moves.length; for (const [id, i] of p.inputs) { v.setUint8(o, id); packInput(v, o + 1, i); o += 7; } out.set(p.motion, o); return out;
}
export function unpackState(b: Uint8Array): StatePacket | null {
  if (b.length < 13 || b[0] !== 1) return null; const v = new DataView(b.buffer, b.byteOffset, b.length), n = v.getUint8(11), at = 13 + b[12]; if (b.length < at + n * 7) return null; const inputs = new Map<number, NetInput>();
  for (let k = 0; k < n; k++) inputs.set(v.getUint8(at + k * 7), unpackInput(v, at + 1 + k * 7));
  return { epoch: v.getUint8(1), tick: v.getUint32(2, true), margin: v.getInt16(6, true), jumps: v.getUint8(8) & 127, held: v.getUint8(8) > 127, frozen: v.getUint16(9, true), inputs, moves: b.slice(13, at), motion: b.slice(at + n * 7) };
}
/** A guest's last few controls, newest first, so a lost packet costs nothing. */
export function packControls(epoch: number, newest: number, hist: (tick: number) => NetInput | undefined, count = 12): Uint8Array {
  const list: NetInput[] = []; for (let k = 0; k < count; k++) { const i = hist(newest - k); if (!i) break; list.push(i); }
  const out = new Uint8Array(7 + list.length * 6), v = new DataView(out.buffer); v.setUint8(0, 2); v.setUint8(1, epoch & 255); v.setUint32(2, newest, true); v.setUint8(6, list.length); list.forEach((i, k) => packInput(v, 7 + k * 6, i)); return out;
}
export function readControls(b: Uint8Array): { epoch: number; newest: number; list: NetInput[] } | null {
  if (b.length < 7 || b[0] !== 2) return null; const v = new DataView(b.buffer, b.byteOffset, b.length), n = v.getUint8(6); if (n > 40 || b.length < 7 + n * 6) return null;
  return { epoch: v.getUint8(1), newest: v.getUint32(2, true), list: Array.from({ length: n }, (_, k) => unpackInput(v, 7 + k * 6)) };
}

// ---------------- never trust what arrives ----------------
const num = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; }, int = (v: unknown, lo: number, hi: number) => Math.round(num(v, lo, hi, lo));
export const cleanName = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 16);
const vec = (v: unknown, m: number): [number, number, number] => { const a = Array.isArray(v) ? v : []; return [num(a[0], -m, m, 0), num(a[1], -m, m, 0), num(a[2], -m, m, 0)]; };
const wheel = (w: Partial<HitboxInfo['frontWheel']> | undefined) => ({ radius: num(w?.radius, 4, 60, 12), suspensionRest: num(w?.suspensionRest, 1, 80, 38), offset: vec(w?.offset, 200) });
export function cleanLook(m: Partial<Look> | undefined, fallback = 'Player'): Look {
  const s = (m?.style ?? {}) as Partial<CarStyle>, h = m?.hitbox, size = vec(h?.size, 400).map((v) => Math.max(10, v)) as [number, number, number];
  return { name: cleanName(m?.name) || fallback, preset: m?.preset === null || m?.preset === undefined ? null : int(m.preset, 0, 5), hitbox: { size, offset: vec(h?.offset, 200), frontWheel: wheel(h?.frontWheel), backWheel: wheel(h?.backWheel) },
    style: { body: BODIES.some((b) => b.id === s.body) ? s.body! : DEFAULT_SETTINGS.car.body, shade: int(s.shade, 0, 3), accent: int(s.accent, 0, 5), rims: int(s.rims, 0, 3), flame: int(s.flame, 0, 3), decal: int(s.decal, 0, 2) } };
}

/** What the game does for the online side, and the other way round. */
export interface OnlineGame {
  myLook(): Look; build: string;
  /** Host: people came, went, or changed; put them on the pitch. */
  rosterChanged(why: string): void; left(p: Person): void; mapBytes(): Promise<Uint8Array>;
  /** Guest */
  guestStart(): void; guestMap(b: Uint8Array): Promise<void>; guestSetup(s: Setup): void; guestState(p: StatePacket): void; guestEvent(m: Record<string, unknown>): void; guestEnd(why: string): void;
  say(t: string): void; changed(): void;
}
export class Online {
  role: 'off' | 'host' | 'guest' = 'off'; busy = ''; error = ''; room: Room | null = null; people: Person[] = []; private g: OnlineGame; private link: Link | null = null; private invites: Awaited<ReturnType<typeof makeInvite>> | null = null; inviteText = ''; replyText = '';
  roster: { name: string; team: number; host: boolean; ping: number }[] = []; epoch = 0; private queue: Promise<unknown> = Promise.resolve(); private sentMap = ''; private mapKey = 0; ping = 0; private pinger = 0;
  constructor(g: OnlineGame) { this.g = g; }
  get hosting() { return this.role === 'host' && this.people.length > 0; }
  get guest() { return this.role === 'guest'; }
  private async run(what: string, f: () => Promise<void>) { if (this.busy) return; this.busy = what; this.error = ''; this.g.changed(); try { await f(); } catch (e) { this.error = (e as Error).message; } this.busy = ''; this.g.changed(); }

  // ---------------- host ----------------
  host() { return this.run('Opening your game…', async () => { if (this.role !== 'off') return; this.room = await openRoom((l) => this.arrive(l), (w) => { this.error = w; this.g.changed(); }); this.become('host'); }); }
  /** Host without the code server: text for one friend. */
  invite() { return this.run('Making an invite…', async () => { this.invites?.cancel(); this.invites = await makeInvite(); this.inviteText = this.invites.text; if (this.role === 'off') this.become('host'); }); }
  accept(reply: string) { return this.run('Connecting…', async () => { const i = this.invites; if (!i) throw new Error('Make an invite first.'); const l = await i.accept(reply); this.invites = null; this.inviteText = ''; this.arrive(l); }); }
  private become(r: 'host' | 'guest') { this.role = r; clearInterval(this.pinger); this.pinger = setInterval(() => { for (const l of this.links()) l.send({ t: 'ping', at: performance.now() }); if (r === 'host') { this.sendRoster(); this.g.changed(); } }, 2000) as unknown as number; }
  private links() { return this.role === 'host' ? this.people.map((p) => p.link) : this.link ? [this.link] : []; }
  private arrive(l: Link) {
    let p: Person | null = null; const late = setTimeout(() => { if (!p) l.close(); }, 10000);
    l.onClose = () => { if (!p) return; this.people = this.people.filter((q) => q !== p); this.g.left(p); this.sendRoster(); this.g.changed(); };
    l.onMessage = (m) => {
      if (m.t === 'hello' && !p) {
        clearTimeout(late); const no = m.v !== PROTOCOL || m.build !== this.g.build ? 'You have different versions of the game. Both of you need the same one.' : this.people.length >= MAX_PEOPLE - 1 ? 'That game is full.' : ''; if (no) { l.send({ t: 'no', why: no }); setTimeout(() => l.close(), 500); return; }
        const look = cleanLook(m.look as Look, `Player ${this.people.length + 2}`), blue = this.people.filter((q) => q.team === 0).length + 1; p = { link: l, look, team: blue > this.people.length + 1 - blue ? 1 : 0, car: -1, inputs: new Map(), last: {}, newest: 0, heard: 0, ready: -1, ping: 0 };
        this.people.push(p); this.sentMap = ''; l.send({ t: 'hi' }); this.g.rosterChanged(`${look.name} joined`); this.sendRoster(); this.g.changed(); return;
      }
      if (!p) return; const q = p;
      if (m.t === 'ping') l.send({ t: 'pong', at: Number(m.at) }); else if (m.t === 'pong') q.ping = Math.round(performance.now() - Number(m.at));
      else if (m.t === 'ready') q.ready = Number(m.epoch); else if (m.t === 'look') { q.look = cleanLook(m.look as Look, q.look.name); this.sendRoster(); this.g.changed(); }
      else if (m.t === 'team') { q.team = q.team ? 0 : 1; this.g.rosterChanged(`${q.look.name} changed sides`); this.sendRoster(); } else if (m.t === 'again') this.g.say(`${q.look.name} wants another round`);
    };
    l.onFast = (b) => {
      const c = p && readControls(b); if (!c || !p || c.epoch !== (this.epoch & 255)) return; c.list.forEach((i, k) => { const t = c.newest - k; if (t > p!.newest - 200) p!.inputs.set(t, i); }); p.newest = Math.max(p.newest, c.newest); p.heard = performance.now();
      if (p.inputs.size > 400) { const keep = [...p.inputs].sort((a, b2) => b2[0] - a[0]).slice(0, 200); p.inputs = new Map(keep); }
    };
  }
  private sendRoster() { const me = this.g.myLook(); this.roster = [{ name: me.name, team: 0, host: true, ping: 0 }, ...this.people.map((p) => ({ name: p.look.name, team: p.team, host: false, ping: p.ping }))]; for (const p of this.people) p.link.send({ t: 'roster', list: this.roster }); }
  /** What this person was pressing for a tick. Missing: the last we know, then nothing if they've gone quiet. */
  controls(p: Person, tick: number): NetInput { const i = p.inputs.get(tick); if (i) p.last = i; else if (performance.now() - p.heard > 600) p.last = {}; else p.last = { ...p.last, power: false }; for (const t of p.inputs.keys()) if (t <= tick) p.inputs.delete(t); else break; return p.last; }
  /** Tell everyone about a new arena: the map if it changed, then who drives what. */
  announce(cars: CarSetup[], o: Omit<Setup, 'epoch' | 'you' | 'cars'>, mapKey: string) {
    const epoch = ++this.epoch, fresh = mapKey !== this.sentMap; this.sentMap = mapKey; if (fresh) this.mapKey++; const key = this.mapKey; for (const p of this.people) { p.inputs.clear(); p.newest = 0; p.last = {}; p.heard = performance.now(); p.link.send({ t: 'wait', text: '' }); }
    this.queue = this.queue.then(async () => { if (epoch !== this.epoch && !fresh) return; const map = fresh ? await this.g.mapBytes() : null; for (const p of this.people) { if (map) p.link.blob(`map${key}`, map); if (epoch === this.epoch) p.link.send({ t: 'setup', setup: { ...o, cars, epoch, you: p.car } }); } }).catch((e) => console.warn('Could not send the map', e));
  }
  tell(m: Record<string, unknown>, car?: number) { for (const p of this.people) if (car === undefined || p.car === car) p.link.send(m); }
  /** Send the state after a tick. */
  broadcast(tick: number, motion: Uint8Array, inputs: Map<number, Input>, info: (car: number) => { jumps: number; held: boolean; frozen: number; moves: Uint8Array }) {
    for (const p of this.people) if (p.ready === this.epoch) { const i = info(p.car); p.link.fast(packState({ epoch: this.epoch, tick, margin: p.newest ? p.newest - tick : 0, ...i, inputs: inputs as Map<number, NetInput>, motion })); }
  }

  // ---------------- guest ----------------
  join(code: string) { return this.run('Looking for the game…', async () => { if (this.role !== 'off') return; if (code.trim().length < 4) throw new Error('Type the code your friend gave you.'); await this.enter(await joinRoom(code)); }); }
  private answered: { cancel(): void } | null = null;
  answer(invite: string) { return this.run('Reading the invite…', async () => { this.answered?.cancel(); const a = await answerInvite(invite); this.answered = a; this.replyText = a.text; a.link.then((l) => { this.replyText = ''; this.answered = null; return this.enter(l); }).catch((e) => { this.replyText = ''; this.error = (e as Error).message; this.g.changed(); }); }); }
  private enter(l: Link) {
    return new Promise<void>((ok, no) => {
      let inside = false; let work: Promise<unknown> = Promise.resolve(); const then = (f: () => unknown) => { work = work.then(f).catch((e) => { console.warn(e); this.leave(`The host's map couldn't be loaded: ${(e as Error).message}`); }); }; // in order: a map has to be in before the setup that uses it
      const late = setTimeout(() => { if (!inside) { l.close(); no(new Error('The host did not answer.')); } }, 12000);
      l.onClose = () => { clearTimeout(late); if (inside && this.role === 'guest') this.leave('The host left the game'); else no(new Error(this.error || 'The connection was closed.')); };
      l.onBlob = (tag, b) => { if (inside && tag.startsWith('map')) then(() => this.g.guestMap(b)); };
      l.onFast = (b) => { const s = inside && unpackState(b); if (s && s.epoch === (this.epoch & 255)) this.g.guestState(s); };
      l.onMessage = (m) => {
        if (m.t === 'no') { this.error = String(m.why).slice(0, 200); l.close(); return; }
        if (m.t === 'hi' && !inside) { inside = true; clearTimeout(late); this.link = l; this.become('guest'); this.g.guestStart(); this.g.changed(); ok(); return; } if (!inside) return;
        if (m.t === 'ping') l.send({ t: 'pong', at: Number(m.at) }); else if (m.t === 'pong') this.ping = Math.round(performance.now() - Number(m.at));
        else if (m.t === 'roster') { this.roster = (Array.isArray(m.list) ? m.list : []).slice(0, MAX_PEOPLE).map((r) => ({ name: cleanName(r.name) || 'Player', team: r.team ? 1 : 0, host: !!r.host, ping: Number(r.ping) || 0 })); this.g.changed(); }
        else if (m.t === 'setup') { const s = m.setup as Setup; this.epoch = -1; then(() => { this.g.guestSetup({ ...s, cars: s.cars.slice(0, MAX_PEOPLE).map((c) => ({ ...cleanLook(c), id: Number(c.id), team: c.team ? 1 : 0, bot: !!c.bot })) }); this.epoch = s.epoch; l.send({ t: 'ready', epoch: s.epoch }); }); }
        else then(() => this.g.guestEvent(m));
      };
      l.send({ t: 'hello', v: PROTOCOL, build: this.g.build, look: this.g.myLook() });
    });
  }
  sendControls(newest: number, hist: (t: number) => NetInput | undefined) { this.link?.fast(packControls(this.epoch, newest, hist)); }
  ask(t: 'team' | 'again' | 'look') { if (this.guest) this.link?.send(t === 'look' ? { t, look: this.g.myLook() } : { t }); }

  leave(why = '') {
    const was = this.role; this.role = 'off'; clearInterval(this.pinger); this.room?.close(); this.room = null; this.invites?.cancel(); this.invites = null; this.answered?.cancel(); this.answered = null; this.inviteText = this.replyText = ''; const l = this.link, all = this.people; this.link = null; this.people = []; this.roster = []; this.sentMap = '';
    l?.close(); for (const p of all) p.link.close(); this.error = why; if (was === 'guest') this.g.guestEnd(why); else if (was === 'host' && all.length) this.g.rosterChanged(''); this.g.changed();
  }
}
export type { SimState };
