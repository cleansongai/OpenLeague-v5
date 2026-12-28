// .olmod packages (docs/mod-format.md): a zip with manifest.json, physics, arena pieces, a custom car
// (with an optional glTF look) and a Lua game mode. Every file is listed in the manifest with its sha256;
// import rejects unlisted or altered files and clamps every value to a safe range.
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { Config } from '../sim/openleague-sim.ts';
import { clampPiece, PIECE_KINDS, type Piece } from './pieces.ts';
import { DEFAULT_CREATIVE, type Creative, type CustomCar } from './settings.ts';

export const MOD_FORMAT = 1;
const MAX_MOD_BYTES = 16 * 1024 * 1024;

/** Physics fields a mod may set, with allowed ranges. */
export const PHYSICS_LIMITS: Partial<Record<keyof Config, [number, number]>> = {
  gravityZ: [-3000, 1000], carMass: [50, 1000], ballMass: [1, 500], ballRadius: [40, 300], ballMaxSpeed: [500, 20000],
  ballDrag: [0, 1], jumpAccel: [0, 10000], jumpImmediateForce: [0, 3000], boostAccelGround: [0, 10000],
  boostAccelAir: [0, 10000], boostUsedPerSecond: [0, 500], carSpawnBoost: [0, 100], ballHitForceScale: [0, 10], bumpForceScale: [0, 10],
};
const PHYSICS_FLAGS: (keyof Config)[] = ['unlimitedFlips', 'unlimitedDoubleJumps', 'demosEnabled'];

export const PHYSICS_PRESETS: { name: string; physics: Partial<Config> }[] = [
  { name: 'Standard', physics: {} },
  { name: 'Moon', physics: { gravityZ: -200 } },
  { name: 'Heavy ball', physics: { ballMass: 60, ballRadius: 110 } },
  { name: 'Beach ball', physics: { ballRadius: 160, ballMass: 8, ballDrag: 0.3 } },
  { name: 'Hyper boost', physics: { boostAccelGround: 2 * 2975 / 3, boostAccelAir: 2 * 3175 / 3 } },
  { name: 'Rocket jumps', physics: { jumpAccel: 2 * 4375 / 3, unlimitedDoubleJumps: true } },
  { name: 'Pinball', physics: { ballHitForceScale: 2, bumpForceScale: 3, ballMaxSpeed: 9000 } },
];

export function sanitizePhysics(p: Record<string, unknown>): Partial<Config> {
  const out: Partial<Config> = {};
  for (const [k, [lo, hi]] of Object.entries(PHYSICS_LIMITS) as [keyof Config, [number, number]][]) {
    const v = Number(p[k]);
    if (k in p && Number.isFinite(v)) (out as Record<string, number>)[k] = Math.max(lo, Math.min(hi, v));
  }
  for (const k of PHYSICS_FLAGS) if (typeof p[k] === 'boolean') (out as Record<string, boolean>)[k] = p[k] as boolean;
  return out;
}

export function sanitizeCar(c: Partial<CustomCar>): CustomCar {
  const n = (v: unknown, lo: number, hi: number, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d; };
  const d = DEFAULT_CREATIVE.car;
  const size = Array.isArray(c.size) ? c.size : d.size;
  return {
    enabled: !!c.enabled, base: Math.trunc(n(c.base, 0, 5, 0)),
    size: [n(size[0], 40, 300, d.size[0]), n(size[1], 40, 200, d.size[1]), n(size[2], 15, 120, d.size[2])],
    offsetZ: n(c.offsetZ, 0, 60, d.offsetZ), frontRadius: n(c.frontRadius, 6, 40, d.frontRadius), backRadius: n(c.backRadius, 6, 40, d.backRadius),
    model: typeof c.model === 'string' && c.model.startsWith('data:') ? c.model : null,
    modelName: String(c.modelName ?? '').slice(0, 80),
  };
}

export function sanitizePieces(list: unknown): Piece[] {
  if (!Array.isArray(list)) return [];
  const kinds = new Set(PIECE_KINDS.map((k) => k.kind));
  return list.slice(0, 200).filter((p) => p && kinds.has(p.kind))
    .map((p) => clampPiece({ kind: p.kind, x: +p.x, y: +p.y, rot: +p.rot, w: +p.w, l: +p.l, h: +p.h }));
}

async function sha256(data: Uint8Array) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return 'sha256:' + Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hashes of the player's own extracted official assets (written by the optional AssetKit). Never shared. */
function officialFingerprints(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem('openleague.official-fingerprints') ?? '[]')); } catch { return new Set(); }
}

function dataUrlToBytes(url: string) {
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToDataUrl(bytes: Uint8Array, mime: string) {
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(s)}`;
}

export async function exportMod(c: Creative, author = 'player'): Promise<Uint8Array> {
  const id = (c.name || 'mod').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'mod';
  const files: Record<string, Uint8Array> = {};
  const provides: string[] = [];
  if (Object.keys(c.physics).length) { files['physics/main.json'] = strToU8(JSON.stringify(c.physics, null, 2)); provides.push('physics'); }
  if (c.pieces.length) { files['arenas/main/pieces.json'] = strToU8(JSON.stringify(c.pieces, null, 2)); provides.push('arena'); }
  if (c.car.enabled) {
    const { model, ...car } = c.car;
    files['cars/main/car.json'] = strToU8(JSON.stringify(car, null, 2));
    if (model) files['cars/main/body.glb'] = dataUrlToBytes(model);
    provides.push('car');
  }
  if (c.script.trim()) { files['modes/main/main.lua'] = strToU8(c.script); provides.push('mode'); }

  // Refuse to package anything matching the player's own extracted official assets
  const official = officialFingerprints();
  const hashes: Record<string, string> = {};
  for (const [path, data] of Object.entries(files)) {
    hashes[path] = await sha256(data);
    if (official.has(hashes[path])) throw new Error(`${path} matches an official game asset and can't be shared`);
  }
  const manifest = { format: MOD_FORMAT, id: `${author}.${id}`, name: c.name || 'My mod', version: '1.0.0', author,
    license: 'CC-BY-4.0', openleague: '>=0.5.0', provides, scriptOn: c.scriptOn, files: hashes };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(files, { level: 6 });
}

export async function importMod(bytes: Uint8Array): Promise<Creative> {
  if (bytes.length > MAX_MOD_BYTES) throw new Error('Mod is larger than 16 MB');
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error('Not a valid .olmod (zip) file'); }
  if (!files['manifest.json']) throw new Error('manifest.json is missing');
  const m = JSON.parse(strFromU8(files['manifest.json']));
  if (m.format !== MOD_FORMAT) throw new Error(`Unsupported mod format ${m.format}`);
  const listed = m.files ?? {};
  for (const path of Object.keys(files)) {
    if (path === 'manifest.json' || path.endsWith('/')) continue;
    if (!(path in listed)) throw new Error(`${path} is not listed in the manifest`);
    if ((await sha256(files[path])) !== listed[path]) throw new Error(`${path} does not match its hash`);
    if (/\.(exe|dll|so|dylib|js|wasm|bat|sh)$/i.test(path)) throw new Error(`${path}: executables are not allowed in mods`);
  }
  const json = (p: string) => (files[p] ? JSON.parse(strFromU8(files[p])) : null);
  const car = json('cars/main/car.json');
  return {
    name: String(m.name ?? 'Imported mod').slice(0, 60),
    physics: sanitizePhysics(json('physics/main.json') ?? {}),
    pieces: sanitizePieces(json('arenas/main/pieces.json')),
    car: car ? sanitizeCar({ ...car, enabled: true, model: files['cars/main/body.glb'] ? bytesToDataUrl(files['cars/main/body.glb'], 'model/gltf-binary') : null })
      : { ...DEFAULT_CREATIVE.car },
    script: files['modes/main/main.lua'] ? strFromU8(files['modes/main/main.lua']).slice(0, 100_000) : '',
    scriptOn: !!m.scriptOn && !!files['modes/main/main.lua'],
  };
}

/** Text form for copy/paste (downloads are blocked in some viewers). */
export const modToText = (b: Uint8Array) => 'OLMOD1:' + bytesToDataUrl(b, 'application/zip').split(',')[1];
export function modFromText(t: string) {
  const s = t.trim();
  if (!s.startsWith('OLMOD1:')) throw new Error('That text is not an OpenLeague mod');
  return dataUrlToBytes('x,' + s.slice(7));
}
