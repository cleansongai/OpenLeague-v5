// The editor tutorial: three hands-on lessons. Plain data and checks, no DOM, so they can be tested on their own.
// A step is finished by doing it, whichever way: each check looks at the map or at what the player did.
import { clampMap, clampPiece, clampZone, type MapInfo, type Piece, type Zone } from './pieces.ts';

export interface LessonMap { map: MapInfo; pieces: Piece[]; zones: Zone[]; }
export interface LessonState {
  now: LessonMap; was: LessonMap;          // the map, and how it was when this step began
  playing: boolean;                        // driving, not editing
  build: string; drawing: boolean; checked: boolean; selected: Piece | Zone | null;
  // counted from the start of the step
  looked: number; flew: number; panned: number; undone: number; goals: number;
  finished: boolean; passed: number;       // the run being driven
  open(tool: string): boolean;             // is this build tool unfolded?
}
export interface Step { title: string; text: string; hint?: string; target?: string | ((s: LessonState) => string); done(s: LessonState): boolean; }
export interface Lesson { id: 'basic' | 'intermediate' | 'advanced'; name: string; blurb: string; start: LessonMap; cam: { pos: number[]; yaw: number; pitch: number }; steps: Step[]; end: string; }

const count = (m: LessonMap, k: string) => m.pieces.filter((p) => p.kind === k).length + m.zones.filter((z) => z.kind === k).length;
const more = (s: LessonState, k: string) => count(s.now, k) > count(s.was, k);
const moved = (a: Piece[], b: Piece[], d: number) => a.length === b.length && a.some((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y, p.z - b[i].z) >= d);
const open = (killZ = -900): MapInfo => clampMap({ base: 'open', sky: 'day', ball: false, killZ });
const drive = (title: string, text: string, done: Step['done'], hint?: string): Step => ({ title, text, hint, target: '[data-act=play]', done });
const back = (text = 'Press **Tab** again. You land back in the editor, right where the car is, so you can fix what you just noticed.'): Step => ({ title: 'Back to building', text, done: (s) => !s.playing });

export const LESSONS: Lesson[] = [
  {
    id: 'basic', name: 'Basic', blurb: 'Fly around, place and move things, then drive your first track.',
    start: { map: open(), pieces: [clampPiece({ kind: 'block', x: 0, y: 0, z: -60, w: 2600, l: 7000, h: 60, color: '#e2e8f0' })], zones: [] },
    cam: { pos: [0, -5600, 2300], yaw: 90, pitch: -26 },
    steps: [
      { title: 'Look and fly', text: 'Hold the **right mouse button** and move the mouse to look around. Keep holding it and press **W A S D** to fly.', hint: '**Space** goes up, **Ctrl** goes down, Shift is faster.', done: (s) => s.looked > 60 && s.flew > 300 },
      { title: 'Slide the view', text: 'Drag with the **middle mouse button** to slide across the map.', hint: 'No middle button? Skip this one, flying does the same job.', done: (s) => s.panned > 60 },
      { title: 'Add a ramp', text: 'The things you can place are at the bottom, sorted into tabs. Open **Ramps**, then drag **Ramp** onto the road. It snaps to the surface by itself.', hint: 'Clicking the picture adds it in the middle of your view.', target: '[data-add=ramp]', done: (s) => more(s, 'ramp') },
      { title: 'Move it', text: 'The ramp is selected. Grab the ramp itself and slide it along the road, or drag its **red** or **blue** arrow. The green arrow lifts it.', hint: 'Floating above the road? Press **End** to set it down. Lost the selection? Click the ramp.', target: '[data-mode=translate]', done: (s) => moved(s.now.pieces, s.was.pieces, 50) && s.now.pieces.every((p, i) => Math.abs(p.z - s.was.pieces[i].z) < 5) },
      { title: 'Turn it', text: 'Press **R** (or pick **Turn** on the left) and drag a circle to turn it. Or type a number into **Turn°** on the right.', hint: 'G goes back to moving, S changes the size. The number keys 1 to 5 pick the tools on the left.', target: '[data-mode=rotate]', done: (s) => s.now.pieces.length === s.was.pieces.length && s.now.pieces.some((p, i) => Math.abs(p.rot - s.was.pieces[i].rot) + Math.abs(p.pitch - s.was.pieces[i].pitch) + Math.abs(p.roll - s.was.pieces[i].roll) > 1) },
      { title: 'Take it back', text: 'Press **Ctrl+Z** to undo. Nothing you do in here is permanent, so try things.', target: '[data-act=undo]', done: (s) => s.undone > 0 },
      { title: 'Say where to start', text: 'Drag a **Start** onto the near end of the road. The arrow is the way the car will face. It is under **Track**.', target: '[data-zone=start]', done: (s) => more(s, 'start') },
      { title: 'And where to finish', text: 'Drag a **Finish** onto the far end. A Start and a Finish make a timed run.', hint: 'It needs some distance from the Start.', target: '[data-zone=finish]', done: (s) => { const a = s.now.zones.find((z) => z.kind === 'start'); return !!a && s.now.zones.some((z) => z.kind === 'finish' && Math.hypot(z.x - a.x, z.y - a.y) > 1200); } },
      drive('Drive it', 'Press **Tab** to play, then drive to the finish.', (s) => s.playing && s.finished, 'Fell off? You go back to the Start by yourself. Tab brings you back here if something needs moving.'),
      back(),
    ],
    end: 'You can build and drive a track. Everything else is more of the same with better tools.',
  },
  {
    id: 'intermediate', name: 'Intermediate', blurb: 'Draw a road, turn it into a race, and add things that move and burn.',
    start: { map: open(), pieces: [], zones: [] },
    cam: { pos: [0, -6800, 5600], yaw: 90, pitch: -50 },
    steps: [
      { title: 'Open a builder', text: 'Builders make whole pieces of a map for you. Open the **Builders** tab at the bottom and choose **Rings & Races**.', target: '[data-build=rings]', done: (s) => s.build === 'rings' },
      { title: 'Draw a road', text: 'Press **Start drawing**, click **four or more** points on the map, then press **Enter**. The road bends smoothly through them.', hint: 'Backspace takes a point back. "Climb per point" makes it go uphill.', target: (s) => (s.drawing ? '[data-act=road-end]' : '[data-act=road-start]'), done: (s) => !s.drawing && s.now.pieces.some((p) => p.kind === 'road' && (p.points?.length ?? 0) >= 4) },
      { title: 'Make it a race', text: 'Under **Gates along a road**, press the button. You get a start, numbered checkpoints, boosts and a finish.', target: '[data-run=gates]', done: (s) => ['start', 'checkpoint', 'finish'].every((k) => count(s.now, k) > 0) },
      { title: 'Put a wall in the way', text: 'Drag a **Wall** from **Blocks** onto the road, somewhere after the start.', target: '[data-add=wall]', done: (s) => more(s, 'wall') },
      { title: 'Make it move', text: 'With the wall selected, press **Make it move** on the right. Set how far with **Move X**, **Move Y** or **Move up**, or make it spin.', target: '[data-act=motion]', done: (s) => s.now.pieces.some((p) => p.kind === 'wall' && !!p.move) },
      { title: 'Make it dangerous', text: 'Tick **Lava** on the wall. Touching it now sends the car back to the last checkpoint.', target: '[data-f=lava]', done: (s) => s.now.pieces.some((p) => p.lava) },
      { title: 'Copy it', text: 'Press **Shift+D** to copy the wall, then drag the copy further along.', hint: 'Copies keep their movement and their lava.', target: '[data-act=dup]', done: (s) => s.now.pieces.filter((p) => p.lava).length > s.was.pieces.filter((p) => p.lava).length },
      { title: 'Check the map', text: 'Press **Map** at the top, then **Check this map** on the right. It looks for things that would stop the map from playing.', target: '[data-act=check]', done: (s) => s.checked },
      drive('Race', 'Press **Tab** and get through **two checkpoints** in order.', (s) => s.playing && (s.passed >= 2 || s.finished), 'Reset puts you back at the last checkpoint.'),
      back('Press **Tab** to come back. Your best time is saved, and the next run has a ghost to race.'),
    ],
    end: 'That is a full race course. To share it: Esc, Creative, Mod file.',
  },
  {
    id: 'advanced', name: 'Advanced', blurb: 'Build an arena with exact numbers, fair sides, your own ball physics and bent rules.',
    start: { map: open(), pieces: [], zones: [] },
    cam: { pos: [0, -7600, 5200], yaw: 90, pitch: -36 },
    steps: [
      { title: 'Sports & Goals', text: 'Open the **Builders** tab and choose **Sports & Goals**.', target: '[data-build=sports]', done: (s) => s.build === 'sports' },
      { title: 'A pitch in one go', text: 'In **Pitch maker**, pick a kind and sizes you like and press **Make the pitch**.', hint: 'Every number has a sensible default.', target: '[data-run=pitch]', done: (s) => count(s.now, 'goal') >= 2 },
      { title: 'Place by numbers', text: 'Add a **Pillar** from **Blocks**, then type its position on the right: **X 1000**, **Y -1500** and **Height 0**. Press Enter after each.', hint: 'Holding Ctrl while dragging turns snapping off for a moment.', target: (s) => ((s.selected as Piece | null)?.kind === 'pillar' ? '[data-f=x]' : '[data-add=pillar]'), done: (s) => s.now.pieces.some((p) => p.kind === 'pillar' && Math.abs(p.x - 1000) < 1 && Math.abs(p.y + 1500) < 1 && Math.abs(p.z) < 1) },
      { title: 'Make it fair', text: 'Open **Fair sides** and press **Copy to the other side**. Your half is copied, turned around the middle, so both teams get the same.', hint: 'Mirror (M) does this live, while you build: try Half turn next time.', target: (s) => (s.open('turn_copy') ? '[data-run=turn_copy]' : 'details[data-tool=turn_copy] summary'), done: (s) => s.now.pieces.some((p) => p.kind === 'pillar' && Math.abs(p.x + 1000) < 1 && Math.abs(p.y - 1500) < 1) },
      { title: 'Change the ball', text: 'Click the **ball** in the middle. On the right, change its **Gravity**, **Bounce** or **Radius**, or start from a preset.', hint: 'Gravity 0.5 makes it floaty.', target: "[data-f='ball.gravity']", done: (s) => JSON.stringify(s.now.zones.map((z) => z.ball)) !== JSON.stringify(s.was.zones.map((z) => z.ball)) },
      { title: 'Launch cars', text: 'Add a **Launcher** from **Movers**, then change its **Speed** or **Angle** on the right.', target: (s) => ((s.selected as Zone | null)?.kind === 'launch' ? '[data-f=power]' : '[data-zone=launch]'), done: (s) => { const d = clampZone({ kind: 'launch' }); return s.now.zones.some((z) => z.kind === 'launch' && (z.power !== d.power || z.angle !== d.angle)); } },
      { title: 'Bend a rule', text: 'Choose the **Twists** builder and tick one.', target: (s) => (s.build === 'twists' ? '[data-twist]' : '[data-build=twists]'), done: (s) => Object.keys(s.now.map.twists ?? {}).length > 0 },
      { title: 'Set the round', text: 'Press **Map** at the top. The mode is MiniGame, Goal rush. Set **Round time** to **60**.', target: '[data-rule=roundTime]', done: (s) => s.now.map.mode === 'mini' && s.now.map.rules.game === 'goals' && s.now.map.rules.roundTime === 60 },
      drive('Test it', 'Press **Tab** and score **one goal**, any goal.', (s) => s.goals > 0, 'Too hard? Tab back, make the ball bigger or the goals wider. That is level design.'),
      back('Press **Tab** to come back.'),
    ],
    end: 'You know the whole editor. Next steps: game rules in Lua (Esc, Creative, Script), your own models from Blender, or an AI helper that builds with you (docs/mcp.md).',
  },
];
