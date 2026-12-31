// Built from src/hud.ts (GPL-3.0). Edit the .ts source, not this file.
class Hud {
  boostNum;
  boostRing;
  speed;
  score;
  toastEl;
  help;
  timeline;
  bar;
  camLabel;
  pad;
  toastTimer = 0;
  clock;
  countdown;
  bannerEl;
  modeEl;
  scriptEl;
  dark;
  power;
  powerWas = "";
  list;
  listWas = "";
  note;
  moves;
  movesWas = "";
  constructor(root) {
    const $ = (s) => root.querySelector(s);
    this.boostNum = $("#boost-num");
    this.boostRing = root.querySelector("#boost-ring");
    this.speed = $("#speed");
    this.score = $("#score");
    this.toastEl = $("#toast");
    this.help = $("#help");
    this.timeline = $("#timeline");
    this.bar = $("#timeline-bar");
    this.camLabel = $("#cam");
    this.pad = $("#pad");
    this.clock = $("#clock");
    this.countdown = $("#countdown");
    this.bannerEl = $("#banner");
    this.modeEl = $("#mode");
    this.scriptEl = $("#script-status");
    this.dark = $("#blackout");
    this.power = $("#power");
    this.list = $("#players");
    this.note = $("#watching");
    this.moves = $("#moves");
  }
  banner(title, sub) {
    this.bannerEl.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = title;
    const s = document.createElement("span");
    s.textContent = sub;
    this.bannerEl.append(b, s);
    this.bannerEl.hidden = false;
  }
  hideBanner() {
    this.bannerEl.hidden = true;
  }
  setScriptStatus(text) {
    this.scriptEl.textContent = text;
    this.scriptEl.hidden = !text;
  }
  update(s) {
    this.boostNum.textContent = s.unlimited ? "\u221E" : String(Math.round(s.boost));
    const c = 2 * Math.PI * 52;
    this.boostRing.style.strokeDasharray = `${c}`;
    this.boostRing.style.strokeDashoffset = `${c * (1 - (s.unlimited ? 1 : s.boost / 100))}`;
    this.speed.textContent = `${Math.round(s.speed * 0.036)} km/h`;
    this.speed.classList.toggle("ss", s.supersonic);
    this.score.innerHTML = `<b class="blue">${s.score[0]}</b><span>\u2013</span><b class="orange">${s.score[1]}</b>`;
    this.score.hidden = !s.showScore;
    this.clock.classList.toggle("top", !s.showScore);
    this.timeline.hidden = !s.timeline;
    if (s.timeline) this.bar.style.width = `${100 * s.timeline.pos / Math.max(1, s.timeline.len)}%`;
    this.camLabel.textContent = s.ballCam ? "Ball cam" : "Car cam";
    this.pad.textContent = s.gamepad ? "Controller connected" : "";
    this.clock.textContent = s.clock;
    this.clock.hidden = !s.clock;
    this.countdown.textContent = s.countdown ? String(s.countdown) : "";
    this.countdown.hidden = !s.countdown;
    this.modeEl.textContent = s.mode;
    this.note.hidden = !s.note;
    this.note.textContent = s.note;
    const key = s.players ? JSON.stringify([s.players, s.me]) : "";
    if (key !== this.listWas) {
      this.listWas = key;
      this.list.hidden = !s.players;
      this.list.replaceChildren(...(s.players ?? []).map((p) => {
        const r = document.createElement("div"), n = document.createElement("b"), l = document.createElement("span"), k = document.createElement("i");
        r.classList.toggle("me", p.id === s.me);
        r.classList.toggle("out", p.lives <= 0);
        n.textContent = p.name;
        l.textContent = p.lives > 0 ? "\u25CF".repeat(p.lives) : "out";
        l.setAttribute("aria-label", `${p.lives} lives`);
        k.textContent = `${p.kos} KO`;
        r.append(n, l, k);
        return r;
      }));
    }
    const mk = (s.moves ?? []).map((m) => m.key + m.name).join("|");
    if (mk !== this.movesWas) {
      this.movesWas = mk;
      this.moves.hidden = !mk;
      this.moves.replaceChildren(...(s.moves ?? []).map((m) => {
        const r = document.createElement("div"), k = document.createElement("kbd"), n = document.createElement("span");
        k.textContent = m.key;
        n.textContent = m.name;
        r.append(k, n);
        return r;
      }));
    }
    s.moves?.forEach((m, i) => {
      const e = this.moves.children[i];
      e.style.setProperty("--r", `${Math.round(m.ready * 100)}%`);
      e.classList.toggle("ready", m.ready >= 1);
    });
    document.body.classList.toggle("hunted", s.hunted);
    this.power.hidden = !s.power;
    if (s.power) {
      const p = s.power;
      this.power.style.setProperty("--r", `${Math.round(p.ready * 100)}%`);
      if (p.icon + p.name !== this.powerWas) {
        this.powerWas = p.icon + p.name;
        this.power.innerHTML = "<i></i><b></b><span></span>";
        this.power.children[0].textContent = p.icon;
        this.power.children[1].textContent = p.name;
        this.power.children[2].textContent = p.key;
        this.power.classList.toggle("on", !!p.icon);
      }
    }
    this.dark.hidden = s.blackout === null;
    if (s.blackout !== null) this.dark.firstElementChild.textContent = s.blackout;
  }
  toast(text, ms = 1400) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add("on");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove("on"), ms);
  }
  goal(team, score) {
    this.toast(`${team === 0 ? "Blue" : "Orange"} scores!  ${score[0]} \u2013 ${score[1]}`, 2400);
    document.body.dataset.goal = team === 0 ? "blue" : "orange";
    setTimeout(() => delete document.body.dataset.goal, 900);
  }
  toggleHelp() {
    this.help.hidden = !this.help.hidden;
  }
}
export {
  Hud
};
