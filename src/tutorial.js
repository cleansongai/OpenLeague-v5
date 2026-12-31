// Built from src/tutorial.ts (GPL-3.0). Edit the .ts source, not this file.
import { LESSONS } from "./lessons.js";
import { backupMap } from "./settings.js";
import { clampMap, clampPiece, clampZone } from "./pieces.js";
const SAVED = "openleague.beforelesson", DONE = "openleague.lessons";
const keep = ({ name, physics, map, pieces, zones, assets, script, scriptOn }) => structuredClone({ name, physics, map, pieces, zones, assets, script, scriptOn });
const read = (k, or) => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "null") ?? or;
  } catch {
    return or;
  }
};
const write = (k, v) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
  } catch {
  }
};
const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const rich = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
function recoverMap(c) {
  const m = read(SAVED, null);
  if (!m) return;
  write(SAVED, null);
  Object.assign(c, { ...m, map: clampMap(m.map, m.zones), pieces: m.pieces.map((p) => clampPiece(p)), zones: m.zones.map((z) => clampZone(z)) });
}
class Tutorial {
  lesson = null;
  i = 0;
  mine = null;
  was;
  advance = 0;
  lit = null;
  shown = "";
  picker = false;
  ended = false;
  busy = false;
  hinted = 0;
  root;
  host;
  constructor(root, host) {
    this.root = root;
    this.host = host;
    root.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const d = b.dataset;
      b.blur();
      if (d.lesson) this.start(d.lesson);
      else if (d.do === "skip") this.next();
      else if (d.do === "exit") this.finish(false);
      else if (d.do === "mine") this.finish(false);
      else if (d.do === "keep") this.finish(true);
      else if (d.do === "close") {
        this.picker = false;
        this.draw();
      }
      this.host.focus();
    });
  }
  get active() {
    return !!this.lesson;
  }
  /** What's been completed, by lesson id. */
  static get done() {
    return read(DONE, []);
  }
  /** Show the choice of lessons. */
  choose() {
    this.picker = !this.picker || this.active;
    this.draw();
  }
  start(id) {
    const l = LESSONS.find((q) => q.id === id);
    if (!l) return;
    const c = this.host.creative();
    if (!this.lesson) {
      this.mine = keep(c);
      write(SAVED, this.mine);
    }
    this.lesson = l;
    this.i = 0;
    this.picker = false;
    this.ended = false;
    this.advance = 0;
    Object.assign(c, { name: `${l.name} lesson`, physics: {}, map: structuredClone(l.start.map), pieces: structuredClone(l.start.pieces), zones: structuredClone(l.start.zones), assets: [], script: "", scriptOn: false });
    this.busy = true;
    this.host.changed();
    this.host.enter(l.cam);
    this.busy = false;
    this.begin();
  }
  /** Later steps compare with the map as it is now. */
  mark() {
    const { map, pieces, zones } = this.host.creative();
    this.was = structuredClone({ map, pieces, zones });
    this.host.count();
  }
  begin(marked = false) {
    if (!marked) this.mark();
    this.hinted = 0;
    this.draw();
  }
  next(marked = false) {
    this.advance = 0;
    if (!this.lesson) return;
    if (++this.i < this.lesson.steps.length) {
      this.begin(marked);
      return;
    }
    this.ended = true;
    const d = new Set(Tutorial.done);
    d.add(this.lesson.id);
    write(DONE, [...d]);
    this.draw();
  }
  /** Leave the lesson. `stay`: keep the practice map (the old map stays one click away in the menu). */
  finish(stay) {
    if (!this.lesson || !this.mine) return;
    const c = this.host.creative(), mine = this.mine;
    this.lesson = null;
    this.mine = null;
    this.ended = false;
    this.light(null);
    write(SAVED, null);
    if (stay) {
      if (mine.pieces.length || mine.zones.length) backupMap(mine);
      c.name = "My lesson map";
      c.physics = mine.physics;
    } else Object.assign(c, mine);
    this.busy = true;
    this.host.changed();
    this.busy = false;
    this.draw();
  }
  /** Another map was loaded from the menu: the lesson is over, but the player's own map must not be lost. */
  mapReplaced() {
    if (!this.lesson || this.busy) return;
    const mine = this.mine;
    this.lesson = null;
    this.mine = null;
    this.light(null);
    write(SAVED, null);
    this.host.creative().physics = mine.physics;
    if (mine.pieces.length || mine.zones.length) backupMap(mine);
    this.draw();
  }
  /** Every frame. */
  tick(dt) {
    if (!this.lesson || this.ended || this.host.menuOpen()) {
      this.light(null);
      this.root.classList.toggle("under", this.host.menuOpen());
      return;
    }
    this.root.classList.remove("under");
    if (this.advance > 0) {
      if ((this.advance -= dt) <= 0) this.next(true);
      return;
    }
    if (this.host.dragging()) return;
    const step = this.lesson.steps[this.i], { map, pieces, zones } = this.host.creative(), s = { ...this.host.state(), now: { map, pieces, zones }, was: this.was };
    if (step.done(s)) {
      this.advance = 0.9;
      this.mark();
      this.light(null);
      this.draw(true);
      return;
    }
    this.light(s.playing || !step.target ? null : this.host.find(typeof step.target === "function" ? step.target(s) : step.target));
    if (step.hint && (this.hinted += dt) > 12 && this.hinted - dt <= 12) this.draw();
  }
  light(el) {
    if (el === this.lit) return;
    this.lit?.classList.remove("lesson-target");
    this.lit = el;
    if (!el) return;
    el.classList.add("lesson-target");
    el.closest(".tiles") && el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const box = el.closest(".ed-side");
    if (box) {
      const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.top < b.top + 8 || r.bottom > b.bottom - 8) box.scrollTop += r.top - b.top - b.height / 2;
    }
  }
  draw(ok = false) {
    const l = this.lesson;
    let h = "";
    if (this.picker) h = `<h2>Learn the editor</h2><p>Hands-on lessons on a practice map. Your own map is put away and comes back when you're done.</p><div class="levels">${LESSONS.map((q) => `<button data-lesson="${q.id}"><b>${q.name}${Tutorial.done.includes(q.id) ? " <i>done</i>" : ""}</b><span>${q.blurb}</span></button>`).join("")}</div><div class="row"><button data-do="close">Close</button></div>`;
    else if (l && this.ended) {
      const n = LESSONS[LESSONS.indexOf(l) + 1];
      h = `<h2>${l.name} lesson done</h2><p>${esc(l.end)}</p><div class="row">${n ? `<button data-lesson="${n.id}" class="go">Next: ${n.name}</button>` : ""}<button data-do="mine"${n ? "" : ' class="go"'}>Back to my map</button><button data-do="keep">Keep this map</button></div>`;
    } else if (l) {
      const s = l.steps[this.i];
      h = `<div class="bar"><i style="width:${(this.i + (ok ? 1 : 0)) / l.steps.length * 100}%"></i></div><small>${l.name} \xB7 ${this.i + 1} of ${l.steps.length}</small><h2>${ok ? '<span class="tickmark">\u2713</span> ' : ""}${esc(s.title)}</h2><p>${rich(s.text)}</p>${s.hint && this.hinted > 12 ? `<p class="hint">${rich(s.hint)}</p>` : ""}<div class="row"><button data-do="skip"${ok ? " disabled" : ""}>Skip step</button><button data-do="exit">Leave lesson</button></div>`;
    }
    if (h === this.shown) return;
    this.shown = h;
    this.root.innerHTML = h;
    this.root.hidden = !h;
    document.body.classList.toggle("lesson", !!h);
  }
}
export {
  Tutorial,
  recoverMap
};
