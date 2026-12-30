// Player settings: garage loadout, camera, bindings, toggles. Saved in this browser only (localStorage).
import { DEFAULT_CAMERA, type CameraSettings } from './camera.ts';
import type { Difficulty } from './bots.ts';
import type { Config } from '../sim/openleague-sim.ts';
import { clampMap, clampPiece, clampZone, DEFAULT_MAP, type MapInfo, type Piece, type Zone } from './pieces.ts';
import type { AssetRef } from './assets.ts';
import { clampMoves, NO_MOVES, type MoveSet } from './moves.ts';

/** Car builder: a custom hitbox on top of a preset, plus an optional imported glTF look. */
export interface CustomCar {
  enabled: boolean;
  base: number;                              // hitbox preset it starts from
  size: [number, number, number];            // full hitbox size (uu)
  offsetZ: number;                           // hitbox height offset (uu)
  frontRadius: number; backRadius: number;   // wheel radii (uu)
  model: string | null;                      // glTF/GLB as a data: URL (visual only)
  modelName: string;
}

/** Everything a creative-mode mod can change. Exported/imported as .olmod. */
export interface Creative {
  name: string;
  physics: Partial<Config>;
  moves: MoveSet;            // custom moves
  map: MapInfo;
  pieces: Piece[];
  zones: Zone[];
  assets: AssetRef[];        // imported 3D files the map uses (their bytes live in IndexedDB)
  car: CustomCar;
  script: string;            // Lua game-mode script ('' = none)
  scriptOn: boolean;
}

export const DEFAULT_CREATIVE: Creative = {
  name: 'My mod',
  physics: {},
  moves: NO_MOVES,
  map: { ...DEFAULT_MAP },
  pieces: [],
  zones: [],
  assets: [],
  car: { enabled: false, base: 0, size: [120.5, 86.7, 38.7], offsetZ: 20.8, frontRadius: 12.5, backRadius: 15, model: null, modelName: '' },
  script: '',
  scriptOn: false,
};

export type BodyId = 'pivot' | 'slab' | 'blade' | 'arrow' | 'hybrid' | 'brick';

/** Original OpenLeague bodies, one per community hitbox preset (the preset decides the physics). */
export const BODIES: { id: BodyId; name: string; hitbox: number; blurb: string; model: string | null }[] = [
  { id: 'pivot', name: 'Pivot', hitbox: 0, blurb: 'Compact all-rounder with a hood scoop', model: 'pivot' },
  { id: 'slab', name: 'Slab', hitbox: 1, blurb: 'Long and low, scoop and wing', model: 'slab' },
  { id: 'blade', name: 'Blade', hitbox: 2, blurb: 'Flat, wide and sleek', model: 'blade' },
  { id: 'arrow', name: 'Arrow', hitbox: 3, blurb: 'Low wedge with a big wing', model: 'arrow' },
  { id: 'hybrid', name: 'Hybrid', hitbox: 4, blurb: 'Between Pivot and Slab (placeholder body)', model: null },
  { id: 'brick', name: 'Brick', hitbox: 5, blurb: 'Tall and boxy', model: 'brick' },
];
/** Bodies were renamed when the modelled cars arrived; keep old saved loadouts working. */
const OLD_BODY_IDS: Record<string, BodyId> = { striker: 'pivot', lancer: 'slab', dart: 'arrow' };

export const SHADES = [
  { name: 'Classic', blue: '#2f7cf6', orange: '#ff8a1c' },
  { name: 'Deep', blue: '#1c48c9', orange: '#e2541a' },
  { name: 'Bright', blue: '#28b4f5', orange: '#ffb01c' },
  { name: 'Metal', blue: '#5b78b8', orange: '#c98a4f' },
];
export const ACCENTS = ['#ffffff', '#15181f', '#e8e04a', '#e0364f', '#3ddc84', '#b06bff'];
export const RIMS = [
  { name: 'Silver', color: '#c9ced6', spokes: 6 },
  { name: 'Black', color: '#22252c', spokes: 5 },
  { name: 'Gold', color: '#d9a23a', spokes: 8 },
  { name: 'Accent', color: 'accent', spokes: 4 },
];
export const FLAMES = [
  { name: 'Fire', outer: '#ff5a1f', core: '#fff3c4' },
  { name: 'Plasma', outer: '#3d7bff', core: '#d9e8ff' },
  { name: 'Toxic', outer: '#39d353', core: '#eaffd9' },
  { name: 'Violet', outer: '#a24dff', core: '#f3e6ff' },
];
export const DECALS = ['Stripe', 'Twin stripes', 'None'] as const;

export interface CarStyle { body: BodyId; shade: number; accent: number; rims: number; flame: number; decal: number; }

export const ACTIONS = [
  ['forward', 'Drive forward'], ['back', 'Reverse'], ['left', 'Steer left'], ['right', 'Steer right'],
  ['jump', 'Jump'], ['boost', 'Boost'], ['slide', 'Powerslide / air roll'], ['rollLeft', 'Air roll left'], ['rollRight', 'Air roll right'],
  ['ballCam', 'Ball cam'], ['reset', 'Reset'], ['kickoff', 'Kickoff'], ['pause', 'Pause / rewind'], ['pop', 'Pop ball'], ['power', 'Use power-up / swing'], ['move1', 'Custom move 1'], ['move2', 'Custom move 2'], ['move3', 'Custom move 3'],
] as const;
export type ActionId = typeof ACTIONS[number][0];

export interface Settings {
  car: CarStyle;
  camera: CameraSettings;
  keys: Partial<Record<ActionId, string>>; // overrides of the primary key for an action
  ballCam: boolean; unlimitedBoost: boolean; bot: boolean; prediction: boolean;
  mode: 'freeplay' | 'match';
  teamSize: 1 | 2 | 3;
  difficulty: Difficulty;
  matchMinutes: number;
  creative: Creative;
  name?: string; // shown to friends online
}

export const DEFAULT_SETTINGS: Settings = {
  car: { body: 'pivot', shade: 0, accent: 0, rims: 0, flame: 0, decal: 0 },
  camera: { ...DEFAULT_CAMERA },
  keys: {},
  ballCam: true, unlimitedBoost: true, bot: false, prediction: true,
  mode: 'freeplay', teamSize: 1, difficulty: 'pro', matchMinutes: 5,
  creative: DEFAULT_CREATIVE,
};

const STORE = 'openleague.settings.v1';

export function loadSettings(extra: Partial<Settings> = {}): Settings {
  let saved: Partial<Settings> = {};
  try { saved = JSON.parse(localStorage.getItem(STORE) ?? '{}'); } catch { /* storage unavailable */ }
  const merged = { ...DEFAULT_SETTINGS, ...saved, ...extra };
  const car = { ...DEFAULT_SETTINGS.car, ...saved.car, ...extra.car };
  car.body = OLD_BODY_IDS[car.body] ?? (BODIES.some((b) => b.id === car.body) ? car.body : 'pivot');
  const cr = { ...saved.creative, ...extra.creative }; // maps saved before pieces had height and tilt load too
  return {
    ...merged,
    car,
    camera: { ...DEFAULT_SETTINGS.camera, ...saved.camera, ...extra.camera },
    keys: { ...saved.keys, ...extra.keys },
    creative: { ...structuredClone(DEFAULT_CREATIVE), ...saved.creative, ...extra.creative, map: clampMap(cr.map, cr.zones), moves: clampMoves(cr.moves),
      pieces: (cr.pieces ?? []).map((p) => clampPiece(p)), zones: (cr.zones ?? []).map((z) => clampZone(z)), assets: cr.assets ?? [],
      car: { ...DEFAULT_CREATIVE.car, ...saved.creative?.car, ...extra.creative?.car } },
  };
}

export function saveSettings(s: Settings) {
  try { localStorage.setItem(STORE, JSON.stringify(s)); }
  catch {
    // Most likely a big imported model over the storage quota: keep everything except the model
    try { localStorage.setItem(STORE, JSON.stringify({ ...s, creative: { ...s.creative, car: { ...s.creative.car, model: null } } })); } catch { /* unavailable */ }
  }
}

export const hitboxOf = (body: BodyId) => BODIES.find((b) => b.id === body)?.hitbox ?? 0;

const KEY_NAMES: Record<string, string> = {
  Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5', Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl',
  AltLeft: 'Alt', AltRight: 'Right Alt', BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Tab: 'Tab', Backquote: '`',
  Semicolon: ';', Quote: "'", Minus: '-', Equal: '=', Backslash: '\\',
};
/** Readable name for a KeyboardEvent.code */
export function keyLabel(code: string) {
  return KEY_NAMES[code] ?? code.replace(/^Key|^Digit|^Numpad/, '');
}

// Loading a template replaces the map you're on, so the last one you built is kept to go back to.
const LAST_MAP = 'openleague.lastmap';
type MapPart = Pick<Creative, 'name' | 'map' | 'pieces' | 'zones' | 'assets' | 'script' | 'scriptOn'>;
const mapPart = ({ name, map, pieces, zones, assets, script, scriptOn }: Creative): MapPart => ({ name, map, pieces, zones, assets, script, scriptOn });
export function backupMap(c: Creative) { try { localStorage.setItem(LAST_MAP, JSON.stringify(mapPart(c))); } catch { /* full or unavailable */ } }
export function lastMap(): MapPart | null {
  try { const m = JSON.parse(localStorage.getItem(LAST_MAP) ?? 'null') as MapPart | null; return m ? { ...m, map: clampMap(m.map, m.zones), pieces: m.pieces.map((p) => clampPiece(p)), zones: m.zones.map((z) => clampZone(z)) } : null; } catch { return null; }
}
