// .olmod packages (docs/mod-format.md): a zip with manifest.json, physics, arena pieces, a custom car
// (with an optional glTF look) and a Lua game mode. Every file is listed in the manifest with its sha256;
// import rejects unlisted or altered files and clamps every value to a safe range.
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { Config } from '../sim/openleague-sim.ts';
import { clampMap, clampPiece, clampZone, PIECE_KINDS, type Piece, type Zone } from './pieces.ts';
import type { AssetRef } from './assets.ts';

/** How exportMod/importMod reach imported 3D files (passed in, so this file also runs in Node tests). */
export interface AssetAccess { bytes(id: string): Uint8Array | null; add(ref: AssetRef, bytes: Uint8Array): Promise<unknown>; }
const NO_ASSETS: AssetAccess = { bytes: () => null, add: async () => { throw new Error('this mod has 3D files, which can\'t be loaded here'); } };
import { DEFAULT_CREATIVE, type Creative, type CustomCar } from './settings.ts';

import { clampMoves, hasMoves } from './moves.ts';
export const MOD_FORMAT = 1;
const MAX_MOD_BYTES = 64 * 1024 * 1024;
export const MAX_PIECES = 1000, MAX_ZONES = 300;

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
  const kinds = new Set<string>([...PIECE_KINDS.map((k) => k.kind), 'mesh', 'stadium']);
  return list.slice(0, MAX_PIECES).filter((p) => p && kinds.has(p.kind)).map((p) => clampPiece(p));
}
export function sanitizeZones(list: unknown): Zone[] {
  return Array.isArray(list) ? list.slice(0, MAX_ZONES).filter((z) => z && typeof z === 'object').map((z) => clampZone(z)) : [];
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

export async function exportMod(c: Creative, author = 'player', assets: AssetAccess = NO_ASSETS): Promise<Uint8Array> {
  const id = (c.name || 'mod').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'mod';
  const files: Record<string, Uint8Array> = {};
  const provides: string[] = [];
  if (Object.keys(c.physics).length) { files['physics/main.json'] = strToU8(JSON.stringify(c.physics, null, 2)); provides.push('physics'); }
  if (c.moves && hasMoves(c.moves)) { files['moves/main.json'] = strToU8(JSON.stringify(c.moves, null, 2)); provides.push('moves'); }
  if (c.pieces.length || c.zones.length || c.map.base === 'open' || !c.map.ball || c.map.ballAsset || c.map.mode !== 'default' || c.map.twists || c.map.freeBoost) {
    files['arenas/main/map.json'] = strToU8(JSON.stringify(c.map, null, 2));
    files['arenas/main/pieces.json'] = strToU8(JSON.stringify(c.pieces, null, 2));
    files['arenas/main/zones.json'] = strToU8(JSON.stringify(c.zones, null, 2));
    const used = c.assets.filter((a) => c.pieces.some((p) => p.asset === a.id) || c.zones.some((z) => z.ball?.asset === a.id) || c.map.ballAsset === a.id);
    if (used.length) files['arenas/main/assets.json'] = strToU8(JSON.stringify(used, null, 2));
    for (const a of used) {
      const b = assets.bytes(a.id); if (!b) throw new Error(`"${a.name}" isn't loaded, so the map can't be packed. Import that file again.`);
      files[`arenas/main/assets/${a.id}.${a.ext}`] = b;
    }
    provides.push('arena');
  }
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
    license: 'CC-BY-4.0', openleague: '>=0.7.0', provides, scriptOn: c.scriptOn, files: hashes };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(files, { level: 6 });
}

export async function importMod(bytes: Uint8Array, assets: AssetAccess = NO_ASSETS): Promise<Creative> {
  if (bytes.length > MAX_MOD_BYTES) throw new Error('Mod is larger than 64 MB');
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
  const refs: AssetRef[] = [];
  for (const a of (json('arenas/main/assets.json') ?? []).slice(0, 200)) {
    const id = String(a.id), ext = String(a.ext); if (!/^[0-9a-f]{20}$/.test(id) || !/^(glb|fbx|obj|stl)$/.test(ext)) throw new Error('The map lists an invalid 3D file');
    const b = files[`arenas/main/assets/${id}.${ext}`]; if (!b) throw new Error('A 3D file listed by the map is missing');
    if (!(await sha256(b)).startsWith(`sha256:${id}`)) throw new Error('A 3D file does not match its id');
    const ref = { id, name: String(a.name ?? 'model').slice(0, 60), ext }; await assets.add(ref, b); refs.push(ref);
  }
  return {
    name: String(m.name ?? 'Imported mod').slice(0, 60),
    physics: sanitizePhysics(json('physics/main.json') ?? {}),
    moves: clampMoves(json('moves/main.json')),
    map: clampMap(json('arenas/main/map.json') ?? undefined, sanitizeZones(json('arenas/main/zones.json'))),
    pieces: sanitizePieces(json('arenas/main/pieces.json')),
    zones: sanitizeZones(json('arenas/main/zones.json')),
    assets: refs,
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
