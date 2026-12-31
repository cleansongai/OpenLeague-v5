// Built from src/online.ts (GPL-3.0). Edit the .ts source, not this file.
import { answerInvite, joinRoom, makeInvite, openRoom } from "./net.js";
import { BODIES, DEFAULT_SETTINGS } from "./settings.js";
const PROTOCOL = 3, MAX_PEOPLE = 8, SEND_EVERY = 4;
const q8 = (v) => Math.max(-127, Math.min(127, Math.round((v ?? 0) * 127)));
function packInput(v, o, i) {
  v.setInt8(o, q8(i.throttle));
  v.setInt8(o + 1, q8(i.steer));
  v.setInt8(o + 2, q8(i.pitch));
  v.setInt8(o + 3, q8(i.yaw));
  v.setInt8(o + 4, q8(i.roll));
  v.setUint8(o + 5, (i.jump ? 1 : 0) | (i.boost ? 2 : 0) | (i.handbrake ? 4 : 0) | (i.power ? 8 : 0) | ((i.moves ?? 0) & 7) << 4);
}
function unpackInput(v, o) {
  const f = (k) => Math.max(-1, v.getInt8(o + k) / 127), b = v.getUint8(o + 5);
  return { throttle: f(0), steer: f(1), pitch: f(2), yaw: f(3), roll: f(4), jump: !!(b & 1), boost: !!(b & 2), handbrake: !!(b & 4), power: !!(b & 8), moves: b >> 4 & 7 };
}
const quantise = (i) => {
  const v = new DataView(new ArrayBuffer(6));
  packInput(v, 0, i);
  return unpackInput(v, 0);
};
function packState(p) {
  const n = p.inputs.size, out = new Uint8Array(13 + p.moves.length + n * 7 + p.motion.length), v = new DataView(out.buffer);
  v.setUint8(0, 1);
  v.setUint8(1, p.epoch & 255);
  v.setUint32(2, p.tick, true);
  v.setInt16(6, Math.max(-32e3, Math.min(32e3, p.margin)), true);
  v.setUint8(8, p.jumps | (p.held ? 128 : 0));
  v.setUint16(9, Math.min(65535, p.frozen), true);
  v.setUint8(11, n);
  v.setUint8(12, p.moves.length);
  out.set(p.moves, 13);
  let o = 13 + p.moves.length;
  for (const [id, i] of p.inputs) {
    v.setUint8(o, id);
    packInput(v, o + 1, i);
    o += 7;
  }
  out.set(p.motion, o);
  return out;
}
function unpackState(b) {
  if (b.length < 13 || b[0] !== 1) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.length), n = v.getUint8(11), at = 13 + b[12];
  if (b.length < at + n * 7) return null;
  const inputs = /* @__PURE__ */ new Map();
  for (let k = 0; k < n; k++) inputs.set(v.getUint8(at + k * 7), unpackInput(v, at + 1 + k * 7));
  return { epoch: v.getUint8(1), tick: v.getUint32(2, true), margin: v.getInt16(6, true), jumps: v.getUint8(8) & 127, held: v.getUint8(8) > 127, frozen: v.getUint16(9, true), inputs, moves: b.slice(13, at), motion: b.slice(at + n * 7) };
}
function packControls(epoch, newest, hist, count = 12) {
  const list = [];
  for (let k = 0; k < count; k++) {
    const i = hist(newest - k);
    if (!i) break;
    list.push(i);
  }
  const out = new Uint8Array(7 + list.length * 6), v = new DataView(out.buffer);
  v.setUint8(0, 2);
  v.setUint8(1, epoch & 255);
  v.setUint32(2, newest, true);
  v.setUint8(6, list.length);
  list.forEach((i, k) => packInput(v, 7 + k * 6, i));
  return out;
}
function readControls(b) {
  if (b.length < 7 || b[0] !== 2) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.length), n = v.getUint8(6);
  if (n > 40 || b.length < 7 + n * 6) return null;
  return { epoch: v.getUint8(1), newest: v.getUint32(2, true), list: Array.from({ length: n }, (_, k) => unpackInput(v, 7 + k * 6)) };
}
const num = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
}, int = (v, lo, hi) => Math.round(num(v, lo, hi, lo));
const cleanName = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 16);
const vec = (v, m) => {
  const a = Array.isArray(v) ? v : [];
  return [num(a[0], -m, m, 0), num(a[1], -m, m, 0), num(a[2], -m, m, 0)];
};
const wheel = (w) => ({ radius: num(w?.radius, 4, 60, 12), suspensionRest: num(w?.suspensionRest, 1, 80, 38), offset: vec(w?.offset, 200) });
function cleanLook(m, fallback = "Player") {
  const s = m?.style ?? {}, h = m?.hitbox, size = vec(h?.size, 400).map((v) => Math.max(10, v));
  return {
    name: cleanName(m?.name) || fallback,
    preset: m?.preset === null || m?.preset === void 0 ? null : int(m.preset, 0, 5),
    hitbox: { size, offset: vec(h?.offset, 200), frontWheel: wheel(h?.frontWheel), backWheel: wheel(h?.backWheel) },
    style: { body: BODIES.some((b) => b.id === s.body) ? s.body : DEFAULT_SETTINGS.car.body, shade: int(s.shade, 0, 3), accent: int(s.accent, 0, 5), rims: int(s.rims, 0, 3), flame: int(s.flame, 0, 3), decal: int(s.decal, 0, 2) }
  };
}
class Online {
  role = "off";
  busy = "";
  error = "";
  room = null;
  people = [];
  g;
  link = null;
  invites = null;
  inviteText = "";
  replyText = "";
  roster = [];
  epoch = 0;
  queue = Promise.resolve();
  sentMap = "";
  mapKey = 0;
  ping = 0;
  pinger = 0;
  constructor(g) {
    this.g = g;
  }
  get hosting() {
    return this.role === "host" && this.people.length > 0;
  }
  get guest() {
    return this.role === "guest";
  }
  async run(what, f) {
    if (this.busy) return;
    this.busy = what;
    this.error = "";
    this.g.changed();
    try {
      await f();
    } catch (e) {
      this.error = e.message;
    }
    this.busy = "";
    this.g.changed();
  }
  // ---------------- host ----------------
  host() {
    return this.run("Opening your game\u2026", async () => {
      if (this.role !== "off") return;
      this.room = await openRoom((l) => this.arrive(l), (w) => {
        this.error = w;
        this.g.changed();
      });
      this.become("host");
    });
  }
  /** Host without the code server: text for one friend. */
  invite() {
    return this.run("Making an invite\u2026", async () => {
      this.invites?.cancel();
      this.invites = await makeInvite();
      this.inviteText = this.invites.text;
      if (this.role === "off") this.become("host");
    });
  }
  accept(reply) {
    return this.run("Connecting\u2026", async () => {
      const i = this.invites;
      if (!i) throw new Error("Make an invite first.");
      const l = await i.accept(reply);
      this.invites = null;
      this.inviteText = "";
      this.arrive(l);
    });
  }
  become(r) {
    this.role = r;
    clearInterval(this.pinger);
    this.pinger = setInterval(() => {
      for (const l of this.links()) l.send({ t: "ping", at: performance.now() });
      if (r === "host") {
        this.sendRoster();
        this.g.changed();
      }
    }, 2e3);
  }
  links() {
    return this.role === "host" ? this.people.map((p) => p.link) : this.link ? [this.link] : [];
  }
  arrive(l) {
    let p = null;
    const late = setTimeout(() => {
      if (!p) l.close();
    }, 1e4);
    l.onClose = () => {
      if (!p) return;
      this.people = this.people.filter((q) => q !== p);
      this.g.left(p);
      this.sendRoster();
      this.g.changed();
    };
    l.onMessage = (m) => {
      if (m.t === "hello" && !p) {
        clearTimeout(late);
        const no = m.v !== PROTOCOL || m.build !== this.g.build ? "You have different versions of the game. Both of you need the same one." : this.people.length >= MAX_PEOPLE - 1 ? "That game is full." : "";
        if (no) {
          l.send({ t: "no", why: no });
          setTimeout(() => l.close(), 500);
          return;
        }
        const look = cleanLook(m.look, `Player ${this.people.length + 2}`), blue = this.people.filter((q2) => q2.team === 0).length + 1;
        p = { link: l, look, team: blue > this.people.length + 1 - blue ? 1 : 0, car: -1, inputs: /* @__PURE__ */ new Map(), last: {}, newest: 0, heard: 0, ready: -1, ping: 0 };
        this.people.push(p);
        this.sentMap = "";
        l.send({ t: "hi" });
        this.g.rosterChanged(`${look.name} joined`);
        this.sendRoster();
        this.g.changed();
        return;
      }
      if (!p) return;
      const q = p;
      if (m.t === "ping") l.send({ t: "pong", at: Number(m.at) });
      else if (m.t === "pong") q.ping = Math.round(performance.now() - Number(m.at));
      else if (m.t === "ready") q.ready = Number(m.epoch);
      else if (m.t === "look") {
        q.look = cleanLook(m.look, q.look.name);
        this.sendRoster();
        this.g.changed();
      } else if (m.t === "team") {
        q.team = q.team ? 0 : 1;
        this.g.rosterChanged(`${q.look.name} changed sides`);
        this.sendRoster();
      } else if (m.t === "again") this.g.say(`${q.look.name} wants another round`);
    };
    l.onFast = (b) => {
      const c = p && readControls(b);
      if (!c || !p || c.epoch !== (this.epoch & 255)) return;
      c.list.forEach((i, k) => {
        const t = c.newest - k;
        if (t > p.newest - 200) p.inputs.set(t, i);
      });
      p.newest = Math.max(p.newest, c.newest);
      p.heard = performance.now();
      if (p.inputs.size > 400) {
        const keep = [...p.inputs].sort((a, b2) => b2[0] - a[0]).slice(0, 200);
        p.inputs = new Map(keep);
      }
    };
  }
  sendRoster() {
    const me = this.g.myLook();
    this.roster = [{ name: me.name, team: 0, host: true, ping: 0 }, ...this.people.map((p) => ({ name: p.look.name, team: p.team, host: false, ping: p.ping }))];
    for (const p of this.people) p.link.send({ t: "roster", list: this.roster });
  }
  /** What this person was pressing for a tick. Missing: the last we know, then nothing if they've gone quiet. */
  controls(p, tick) {
    const i = p.inputs.get(tick);
    if (i) p.last = i;
    else if (performance.now() - p.heard > 600) p.last = {};
    else p.last = { ...p.last, power: false };
    for (const t of p.inputs.keys()) if (t <= tick) p.inputs.delete(t);
    else break;
    return p.last;
  }
  /** Tell everyone about a new arena: the map if it changed, then who drives what. */
  announce(cars, o, mapKey) {
    const epoch = ++this.epoch, fresh = mapKey !== this.sentMap;
    this.sentMap = mapKey;
    if (fresh) this.mapKey++;
    const key = this.mapKey;
    for (const p of this.people) {
      p.inputs.clear();
      p.newest = 0;
      p.last = {};
      p.heard = performance.now();
      p.link.send({ t: "wait", text: "" });
    }
    this.queue = this.queue.then(async () => {
      if (epoch !== this.epoch && !fresh) return;
      const map = fresh ? await this.g.mapBytes() : null;
      for (const p of this.people) {
        if (map) p.link.blob(`map${key}`, map);
        if (epoch === this.epoch) p.link.send({ t: "setup", setup: { ...o, cars, epoch, you: p.car } });
      }
    }).catch((e) => console.warn("Could not send the map", e));
  }
  tell(m, car) {
    for (const p of this.people) if (car === void 0 || p.car === car) p.link.send(m);
  }
  /** Send the state after a tick. */
  broadcast(tick, motion, inputs, info) {
    for (const p of this.people) if (p.ready === this.epoch) {
      const i = info(p.car);
      p.link.fast(packState({ epoch: this.epoch, tick, margin: p.newest ? p.newest - tick : 0, ...i, inputs, motion }));
    }
  }
  // ---------------- guest ----------------
  join(code) {
    return this.run("Looking for the game\u2026", async () => {
      if (this.role !== "off") return;
      if (code.trim().length < 4) throw new Error("Type the code your friend gave you.");
      await this.enter(await joinRoom(code));
    });
  }
  answered = null;
  answer(invite) {
    return this.run("Reading the invite\u2026", async () => {
      this.answered?.cancel();
      const a = await answerInvite(invite);
      this.answered = a;
      this.replyText = a.text;
      a.link.then((l) => {
        this.replyText = "";
        this.answered = null;
        return this.enter(l);
      }).catch((e) => {
        this.replyText = "";
        this.error = e.message;
        this.g.changed();
      });
    });
  }
  enter(l) {
    return new Promise((ok, no) => {
      let inside = false;
      let work = Promise.resolve();
      const then = (f) => {
        work = work.then(f).catch((e) => {
          console.warn(e);
          this.leave(`The host's map couldn't be loaded: ${e.message}`);
        });
      };
      const late = setTimeout(() => {
        if (!inside) {
          l.close();
          no(new Error("The host did not answer."));
        }
      }, 12e3);
      l.onClose = () => {
        clearTimeout(late);
        if (inside && this.role === "guest") this.leave("The host left the game");
        else no(new Error(this.error || "The connection was closed."));
      };
      l.onBlob = (tag, b) => {
        if (inside && tag.startsWith("map")) then(() => this.g.guestMap(b));
      };
      l.onFast = (b) => {
        const s = inside && unpackState(b);
        if (s && s.epoch === (this.epoch & 255)) this.g.guestState(s);
      };
      l.onMessage = (m) => {
        if (m.t === "no") {
          this.error = String(m.why).slice(0, 200);
          l.close();
          return;
        }
        if (m.t === "hi" && !inside) {
          inside = true;
          clearTimeout(late);
          this.link = l;
          this.become("guest");
          this.g.guestStart();
          this.g.changed();
          ok();
          return;
        }
        if (!inside) return;
        if (m.t === "ping") l.send({ t: "pong", at: Number(m.at) });
        else if (m.t === "pong") this.ping = Math.round(performance.now() - Number(m.at));
        else if (m.t === "roster") {
          this.roster = (Array.isArray(m.list) ? m.list : []).slice(0, MAX_PEOPLE).map((r) => ({ name: cleanName(r.name) || "Player", team: r.team ? 1 : 0, host: !!r.host, ping: Number(r.ping) || 0 }));
          this.g.changed();
        } else if (m.t === "setup") {
          const s = m.setup;
          this.epoch = -1;
          then(() => {
            this.g.guestSetup({ ...s, cars: s.cars.slice(0, MAX_PEOPLE).map((c) => ({ ...cleanLook(c), id: Number(c.id), team: c.team ? 1 : 0, bot: !!c.bot })) });
            this.epoch = s.epoch;
            l.send({ t: "ready", epoch: s.epoch });
          });
        } else then(() => this.g.guestEvent(m));
      };
      l.send({ t: "hello", v: PROTOCOL, build: this.g.build, look: this.g.myLook() });
    });
  }
  sendControls(newest, hist) {
    this.link?.fast(packControls(this.epoch, newest, hist));
  }
  ask(t) {
    if (this.guest) this.link?.send(t === "look" ? { t, look: this.g.myLook() } : { t });
  }
  leave(why = "") {
    const was = this.role;
    this.role = "off";
    clearInterval(this.pinger);
    this.room?.close();
    this.room = null;
    this.invites?.cancel();
    this.invites = null;
    this.answered?.cancel();
    this.answered = null;
    this.inviteText = this.replyText = "";
    const l = this.link, all = this.people;
    this.link = null;
    this.people = [];
    this.roster = [];
    this.sentMap = "";
    l?.close();
    for (const p of all) p.link.close();
    this.error = why;
    if (was === "guest") this.g.guestEnd(why);
    else if (was === "host" && all.length) this.g.rosterChanged("");
    this.g.changed();
  }
}
export {
  MAX_PEOPLE,
  Online,
  PROTOCOL,
  SEND_EVERY,
  cleanLook,
  cleanName,
  packControls,
  packInput,
  packState,
  quantise,
  readControls,
  unpackInput,
  unpackState
};
