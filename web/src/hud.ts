// HTML overlay: boost meter, speed, score, toasts, rewind timeline and the help card.

export interface HudState {
  boost: number; speed: number; supersonic: boolean; unlimited: boolean;
  showScore: boolean; score: number[]; paused: boolean; timeline: { pos: number; len: number } | null;
  ballCam: boolean; gamepad: string;
  clock: string; countdown: number; mode: string; blackout: string | null; power: { icon: string; name: string; key: string; ready: number } | null;
}

export class Hud {
  private boostNum: HTMLElement; private boostRing: SVGCircleElement; private speed: HTMLElement;
  private score: HTMLElement; private toastEl: HTMLElement; private help: HTMLElement; private timeline: HTMLElement;
  private bar: HTMLElement; private camLabel: HTMLElement; private pad: HTMLElement;
  private toastTimer = 0;
  private clock: HTMLElement; private countdown: HTMLElement; private bannerEl: HTMLElement; private modeEl: HTMLElement; private scriptEl: HTMLElement; private dark: HTMLElement; private power: HTMLElement; private powerWas = '';

  constructor(root: HTMLElement) {
    const $ = (s: string) => root.querySelector(s) as HTMLElement;
    this.boostNum = $('#boost-num'); this.boostRing = root.querySelector('#boost-ring') as SVGCircleElement;
    this.speed = $('#speed'); this.score = $('#score'); this.toastEl = $('#toast'); this.help = $('#help');
    this.timeline = $('#timeline'); this.bar = $('#timeline-bar'); this.camLabel = $('#cam'); this.pad = $('#pad');
    this.clock = $('#clock'); this.countdown = $('#countdown'); this.bannerEl = $('#banner'); this.modeEl = $('#mode'); this.scriptEl = $('#script-status'); this.dark = $('#blackout'); this.power = $('#power');
  }

  banner(title: string, sub: string) {
    this.bannerEl.innerHTML = '';
    const b = document.createElement('b'); b.textContent = title;
    const s = document.createElement('span'); s.textContent = sub;
    this.bannerEl.append(b, s); this.bannerEl.hidden = false;
  }

  hideBanner() { this.bannerEl.hidden = true; }

  setScriptStatus(text: string) { this.scriptEl.textContent = text; this.scriptEl.hidden = !text; }

  update(s: HudState) {
    this.boostNum.textContent = s.unlimited ? '∞' : String(Math.round(s.boost));
    const c = 2 * Math.PI * 52;
    this.boostRing.style.strokeDasharray = `${c}`;
    this.boostRing.style.strokeDashoffset = `${c * (1 - (s.unlimited ? 1 : s.boost / 100))}`;
    this.speed.textContent = `${Math.round(s.speed * 0.036)} km/h`;
    this.speed.classList.toggle('ss', s.supersonic);
    this.score.innerHTML = `<b class="blue">${s.score[0]}</b><span>–</span><b class="orange">${s.score[1]}</b>`;
    this.score.hidden = !s.showScore; this.clock.classList.toggle('top', !s.showScore);
    this.timeline.hidden = !s.timeline;
    if (s.timeline) this.bar.style.width = `${(100 * s.timeline.pos) / Math.max(1, s.timeline.len)}%`;
    this.camLabel.textContent = s.ballCam ? 'Ball cam' : 'Car cam';
    this.pad.textContent = s.gamepad ? 'Controller connected' : '';
    this.clock.textContent = s.clock; this.clock.hidden = !s.clock;
    this.countdown.textContent = s.countdown ? String(s.countdown) : ''; this.countdown.hidden = !s.countdown;
    this.modeEl.textContent = s.mode;
    this.power.hidden = !s.power;
    if (s.power) { const p = s.power; this.power.style.setProperty('--r', `${Math.round(p.ready * 100)}%`); if (p.icon + p.name !== this.powerWas) { this.powerWas = p.icon + p.name; this.power.innerHTML = '<i></i><b></b><span></span>'; (this.power.children[0] as HTMLElement).textContent = p.icon; (this.power.children[1] as HTMLElement).textContent = p.name; (this.power.children[2] as HTMLElement).textContent = p.key; this.power.classList.toggle('on', !!p.icon); } }
    this.dark.hidden = s.blackout === null; if (s.blackout !== null) (this.dark.firstElementChild as HTMLElement).textContent = s.blackout;
  }

  toast(text: string, ms = 1400) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove('on'), ms) as unknown as number;
  }

  goal(team: number, score: number[]) {
    this.toast(`${team === 0 ? 'Blue' : 'Orange'} scores!  ${score[0]} – ${score[1]}`, 2400);
    document.body.dataset.goal = team === 0 ? 'blue' : 'orange';
    setTimeout(() => delete document.body.dataset.goal, 900);
  }

  toggleHelp() { this.help.hidden = !this.help.hidden; }
}
