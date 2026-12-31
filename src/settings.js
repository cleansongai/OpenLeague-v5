// Built from src/settings.ts (GPL-3.0). Edit the .ts source, not this file.
import { DEFAULT_CAMERA } from "./camera.js";
import { clampMap, clampPiece, clampZone, DEFAULT_MAP } from "./pieces.js";
import { clampMoves, NO_MOVES } from "./moves.js";
const DEFAULT_CREATIVE = {
  name: "My mod",
  physics: {},
  moves: NO_MOVES,
  map: { ...DEFAULT_MAP },
  pieces: [],
  zones: [],
  assets: [],
  car: { enabled: false, base: 0, size: [120.5, 86.7, 38.7], offsetZ: 20.8, frontRadius: 12.5, backRadius: 15, model: null, modelName: "" },
  script: "",
  scriptOn: false
};
const BODIES = [
  { id: "pivot", name: "Pivot", hitbox: 0, blurb: "Compact all-rounder with a hood scoop", model: "pivot" },
  { id: "slab", name: "Slab", hitbox: 1, blurb: "Long and low, scoop and wing", model: "slab" },
  { id: "blade", name: "Blade", hitbox: 2, blurb: "Flat, wide and sleek", model: "blade" },
  { id: "arrow", name: "Arrow", hitbox: 3, blurb: "Low wedge with a big wing", model: "arrow" },
  { id: "hybrid", name: "Hybrid", hitbox: 4, blurb: "Between Pivot and Slab (placeholder body)", model: null },
  { id: "brick", name: "Brick", hitbox: 5, blurb: "Tall and boxy", model: "brick" }
];
const OLD_BODY_IDS = { striker: "pivot", lancer: "slab", dart: "arrow" };
const SHADES = [
  { name: "Classic", blue: "#2f7cf6", orange: "#ff8a1c" },
  { name: "Deep", blue: "#1c48c9", orange: "#e2541a" },
  { name: "Bright", blue: "#28b4f5", orange: "#ffb01c" },
  { name: "Metal", blue: "#5b78b8", orange: "#c98a4f" }
];
const ACCENTS = ["#ffffff", "#15181f", "#e8e04a", "#e0364f", "#3ddc84", "#b06bff"];
const RIMS = [
  { name: "Silver", color: "#c9ced6", spokes: 6 },
  { name: "Black", color: "#22252c", spokes: 5 },
  { name: "Gold", color: "#d9a23a", spokes: 8 },
  { name: "Accent", color: "accent", spokes: 4 }
];
const FLAMES = [
  { name: "Fire", outer: "#ff5a1f", core: "#fff3c4" },
  { name: "Plasma", outer: "#3d7bff", core: "#d9e8ff" },
  { name: "Toxic", outer: "#39d353", core: "#eaffd9" },
  { name: "Violet", outer: "#a24dff", core: "#f3e6ff" }
];
const DECALS = ["Stripe", "Twin stripes", "None"];
const ACTIONS = [
  ["forward", "Drive forward"],
  ["back", "Reverse"],
  ["left", "Steer left"],
  ["right", "Steer right"],
  ["jump", "Jump"],
  ["boost", "Boost"],
  ["slide", "Powerslide / air roll"],
  ["rollLeft", "Air roll left"],
  ["rollRight", "Air roll right"],
  ["ballCam", "Ball cam"],
  ["reset", "Reset"],
  ["kickoff", "Kickoff"],
  ["pause", "Pause / rewind"],
  ["pop", "Pop ball"],
  ["power", "Use power-up"],
  ["move1", "Custom move 1"],
  ["move2", "Custom move 2"],
  ["move3", "Custom move 3"]
];
const DEFAULT_SETTINGS = {
  car: { body: "pivot", shade: 0, accent: 0, rims: 0, flame: 0, decal: 0 },
  camera: { ...DEFAULT_CAMERA },
  keys: {},
  ballCam: true,
  unlimitedBoost: true,
  bot: false,
  prediction: true,
  mode: "freeplay",
  teamSize: 1,
  difficulty: "pro",
  matchMinutes: 5,
  creative: DEFAULT_CREATIVE
};
const STORE = "openleague.settings.v1";
function loadSettings(extra = {}) {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORE) ?? "{}");
  } catch {
  }
  const merged = { ...DEFAULT_SETTINGS, ...saved, ...extra };
  const car = { ...DEFAULT_SETTINGS.car, ...saved.car, ...extra.car };
  car.body = OLD_BODY_IDS[car.body] ?? (BODIES.some((b) => b.id === car.body) ? car.body : "pivot");
  const cr = { ...saved.creative, ...extra.creative };
  return {
    ...merged,
    car,
    camera: { ...DEFAULT_SETTINGS.camera, ...saved.camera, ...extra.camera },
    keys: { ...saved.keys, ...extra.keys },
    creative: {
      ...structuredClone(DEFAULT_CREATIVE),
      ...saved.creative,
      ...extra.creative,
      map: clampMap(cr.map, cr.zones),
      moves: clampMoves(cr.moves),
      pieces: (cr.pieces ?? []).map((p) => clampPiece(p)),
      zones: (cr.zones ?? []).map((z) => clampZone(z)),
      assets: cr.assets ?? [],
      car: { ...DEFAULT_CREATIVE.car, ...saved.creative?.car, ...extra.creative?.car }
    }
  };
}
function saveSettings(s) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    try {
      localStorage.setItem(STORE, JSON.stringify({ ...s, creative: { ...s.creative, car: { ...s.creative.car, model: null } } }));
    } catch {
    }
  }
}
const hitboxOf = (body) => BODIES.find((b) => b.id === body)?.hitbox ?? 0;
const KEY_NAMES = {
  Mouse0: "Left mouse",
  Mouse1: "Middle mouse",
  Mouse2: "Right mouse",
  Mouse3: "Mouse 4",
  Mouse4: "Mouse 5",
  Space: "Space",
  ShiftLeft: "Shift",
  ShiftRight: "Right Shift",
  ControlLeft: "Ctrl",
  ControlRight: "Right Ctrl",
  AltLeft: "Alt",
  AltRight: "Right Alt",
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Period: ".",
  Slash: "/",
  ArrowUp: "\u2191",
  ArrowDown: "\u2193",
  ArrowLeft: "\u2190",
  ArrowRight: "\u2192",
  Enter: "Enter",
  Tab: "Tab",
  Backquote: "`",
  Semicolon: ";",
  Quote: "'",
  Minus: "-",
  Equal: "=",
  Backslash: "\\"
};
function keyLabel(code) {
  return KEY_NAMES[code] ?? code.replace(/^Key|^Digit|^Numpad/, "");
}
const LAST_MAP = "openleague.lastmap";
const mapPart = ({ name, map, pieces, zones, assets, script, scriptOn }) => ({ name, map, pieces, zones, assets, script, scriptOn });
function backupMap(c) {
  try {
    localStorage.setItem(LAST_MAP, JSON.stringify(mapPart(c)));
  } catch {
  }
}
function lastMap() {
  try {
    const m = JSON.parse(localStorage.getItem(LAST_MAP) ?? "null");
    return m ? { ...m, map: clampMap(m.map, m.zones), pieces: m.pieces.map((p) => clampPiece(p)), zones: m.zones.map((z) => clampZone(z)) } : null;
  } catch {
    return null;
  }
}
export {
  ACCENTS,
  ACTIONS,
  BODIES,
  DECALS,
  DEFAULT_CREATIVE,
  DEFAULT_SETTINGS,
  FLAMES,
  RIMS,
  SHADES,
  backupMap,
  hitboxOf,
  keyLabel,
  lastMap,
  loadSettings,
  saveSettings
};
