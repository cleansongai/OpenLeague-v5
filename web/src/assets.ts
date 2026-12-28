// Imported 3D files (Blender, Maya, anything that exports glTF/FBX/OBJ/STL). One file gives both the visuals
// (materials and textures kept) and the collision, so nothing has to be set up by hand.
//
// Names inside the file can say what an object is for:
//   UCX_wall, wall_col        collision only (invisible); the usual Unreal prefix works
//   grass_nocol, sign_ghost   visible only, no collision
//   OL_start, OL_checkpoint_1, OL_finish, OL_boost, OL_launch, OL_teleport, OL_kill, OL_goal, OL_trigger_door
//                             becomes a zone, using the object's place, size and direction (+X = facing)
import * as THREE from 'three';
import { clampZone, zoneStyle, ZONE_KINDS, type AssetLookup, type Zone, type ZoneKind } from './pieces.ts';

export interface AssetRef { id: string; name: string; ext: string; }
interface Parsed { tris: Float32Array; size: [number, number, number]; object: THREE.Object3D; base: [number, number, number]; zones: Zone[]; }
interface Entry extends AssetRef { bytes: Uint8Array; parsed: Parsed | null; }

export const MAX_ASSET_BYTES = 40 * 1024 * 1024;
export const MAX_TRIS = 150_000;
const EXTS = ['glb', 'fbx', 'obj', 'stl'];
export const ACCEPT = '.glb,.fbx,.obj,.stl';
const store = new Map<string, Entry>();

export const assetTriangles: AssetLookup = (id) => store.get(id)?.parsed ?? null;
export const assetObject = (id: string) => store.get(id)?.parsed?.object ?? null;
export const assetBytes = (id: string) => store.get(id)?.bytes ?? null;

async function parse(ext: string, bytes: Uint8Array): Promise<THREE.Object3D> {
  const buf = bytes.slice().buffer;
  if (ext === 'glb') {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const g = (await new GLTFLoader().parseAsync(buf, '')) as { scene: THREE.Object3D };
    g.scene.scale.multiplyScalar(100); // glTF is in metres; 1 uu = 1 cm
    return g.scene;
  }
  if (ext === 'fbx') { const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js'); return new FBXLoader().parse(buf, ''); } // centimetres
  if (ext === 'obj') { const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js'); const o = new OBJLoader().parse(new TextDecoder().decode(bytes)); o.scale.setScalar(100); return o; }
  const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
  const geo = new STLLoader().parse(buf); geo.rotateX(-Math.PI / 2); // STL is Z-up and has no units: 1 = 1 uu
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xc9d2de, roughness: 0.7 }));
}

const COL = /^UCX_|_col(?:lision)?(?:[._]?\d+)?$/i;
const zoneOf = (name: string): { kind: ZoneKind; rest: string } | null => {
  const m = /^OL[_ .-]([a-z]+)[_ .-]?(.*)$/i.exec(name); if (!m) return null;
  const k = ZONE_KINDS.find((z) => z.kind === m[1].toLowerCase());
  return k ? { kind: k.kind, rest: m[2].replace(/\.\d+$/, '') } : null;
};

function digest(root: THREE.Object3D): Parsed {
  root.updateMatrixWorld(true);
  const chunks: number[][] = [], zones: Zone[] = [], drop: THREE.Object3D[] = [], v = new THREE.Vector3();
  let count = 0, hasCol = false;
  // If the file brings its own UCX_/_col shapes, only those collide (as in Unreal)
  root.traverse((n) => { if ((n as THREE.Mesh).isMesh && COL.test(n.name)) hasCol = true; });
  root.traverse((n) => {
    const z = zoneOf(n.name);
    if (z) {
      const pos = new THREE.Vector3(), rot = new THREE.Quaternion(), scale = new THREE.Vector3(); n.matrixWorld.decompose(pos, rot, scale);
      const face = new THREE.Vector3(1, 0, 0).applyQuaternion(rot), d = zoneStyle(z.kind), geo = (n as THREE.Mesh).isMesh ? (n as THREE.Mesh).geometry : null;
      let size = new THREE.Vector3(d.l, d.h, d.w), centre = pos.clone();
      if (geo) { geo.computeBoundingBox(); size = geo.boundingBox!.getSize(new THREE.Vector3()).multiply(scale); centre = geo.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(n.matrixWorld); }
      const order = Number(/\d+/.exec(z.rest)?.[0] ?? zones.filter((q) => q.kind === 'checkpoint').length + 1);
      zones.push(clampZone({ kind: z.kind, name: z.rest ? `${z.kind} ${z.rest}` : `${z.kind} ${zones.length + 1}`, x: centre.x, y: centre.z, z: geo ? centre.y - Math.abs(size.y) / 2 : centre.y,
        rot: (Math.atan2(face.z, face.x) * 180) / Math.PI, l: Math.abs(size.x), h: Math.abs(size.y), w: Math.abs(size.z), order,
        ...(z.kind === 'launch' ? { angle: (Math.asin(Math.max(-1, Math.min(1, face.y))) * 180) / Math.PI || 45 } : {}), team: /orange/i.test(z.rest) ? 1 : 0 }));
      drop.push(n); return;
    }
    const m = n as THREE.Mesh; if (!m.isMesh) return;
    for (let q: THREE.Object3D | null = m.parent; q; q = q.parent) if (drop.includes(q)) return;
    const colOnly = COL.test(m.name), noCol = /_(?:nocol|ghost)(?:\.\d+)?$/i.test(m.name);
    if (colOnly) drop.push(m);
    m.castShadow = m.receiveShadow = true;
    if (noCol || (hasCol && !colOnly)) return;
    const pos = m.geometry.getAttribute('position'), idx = m.geometry.index, cnt = idx ? idx.count : pos.count;
    count += cnt / 3; if (count > MAX_TRIS) return;
    const out: number[] = [];
    for (let i = 0; i + 2 < cnt; i += 3) for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(m.matrixWorld); out.push(v.x, v.z, v.y); }
    chunks.push(out);
  });
  if (count > MAX_TRIS) throw new Error(`${Math.round(count).toLocaleString('en')} collision triangles; the limit is ${MAX_TRIS.toLocaleString('en')}. Name detailed parts "_nocol", or add simple UCX_ shapes.`);
  drop.forEach((n) => n.removeFromParent());
  const total = chunks.reduce((a, c) => a + c.length, 0), tris = new Float32Array(total);
  let o = 0; for (const c of chunks) { tris.set(c, o); o += c.length; }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const visual = new THREE.Box3().setFromObject(root);
  if (!visual.isEmpty()) [visual.min.x, visual.min.z, visual.min.y].forEach((q, i) => { lo[i] = q; hi[i] = [visual.max.x, visual.max.z, visual.max.y][i]; });
  for (let i = 0; i < tris.length; i++) { lo[i % 3] = Math.min(lo[i % 3], tris[i]); hi[i % 3] = Math.max(hi[i % 3], tris[i]); }
  if (!Number.isFinite(lo[0])) { if (zones.length) { lo.fill(0); hi.fill(0); } else throw new Error('There is no geometry in that file'); }
  const base: [number, number, number] = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
  for (let i = 0; i < tris.length; i++) { tris[i] -= base[i % 3]; if (!Number.isFinite(tris[i])) throw new Error('The file has invalid coordinates'); }
  const holder = new THREE.Group(); root.position.x -= base[0]; root.position.y -= base[2]; root.position.z -= base[1]; holder.add(root);
  return { tris, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], object: holder, base, zones };
}

export async function addAsset(ref: AssetRef, bytes: Uint8Array, persist = true): Promise<Parsed> {
  const have = store.get(ref.id); if (have?.parsed) return have.parsed;
  if (!EXTS.includes(ref.ext)) throw new Error(`Can't read .${ref.ext} files. Use ${EXTS.map((e) => '.' + e).join(', ')}.`);
  if (bytes.length > MAX_ASSET_BYTES) throw new Error('That file is over 40 MB');
  const parsed = digest(await parse(ref.ext, bytes));
  store.set(ref.id, { ...ref, bytes, parsed });
  if (persist) await idb('readwrite', (s) => s.put(bytes, ref.id)).catch(() => { /* private mode: lasts until reload */ });
  return parsed;
}

/** Import a file the player picked. Same bytes = same id, so re-importing never duplicates data. */
export async function importFile(name: string, bytes: Uint8Array): Promise<{ ref: AssetRef; parsed: Parsed }> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)), ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
  if (ext === 'gltf' || ext === 'blend') throw new Error('Export as glTF Binary (.glb) from Blender: File > Export > glTF 2.0');
  const ref = { id: Array.from(h.subarray(0, 10), (b) => b.toString(16).padStart(2, '0')).join(''), name: name.replace(/\.[^.]*$/, '').slice(0, 60), ext };
  return { ref, parsed: await addAsset(ref, bytes) };
}

/** Load the saved files a map uses. Returns the names of any that are missing. */
export async function hydrate(refs: AssetRef[]): Promise<string[]> {
  const missing: string[] = [];
  for (const r of refs) {
    if (store.get(r.id)?.parsed) continue;
    try { const b = await idb<Uint8Array | undefined>('readonly', (s) => s.get(r.id)); if (!b) throw new Error('missing'); await addAsset(r, b, false); } catch { missing.push(r.name); }
  }
  return missing;
}

function idb<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((res, rej) => {
    const open = indexedDB.open('openleague', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('assets');
    open.onerror = () => rej(open.error);
    open.onsuccess = () => { const db = open.result, q = f(db.transaction('assets', mode).objectStore('assets')); q.onsuccess = () => { res(q.result as T); db.close(); }; q.onerror = () => { rej(q.error); db.close(); }; };
  });
}
