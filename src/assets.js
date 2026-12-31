// Built from src/assets.ts (GPL-3.0). Edit the .ts source, not this file.
import * as THREE from "three";
import { clampZone, zoneStyle, ZONE_KINDS } from "./pieces.js";
const MAX_ASSET_BYTES = 40 * 1024 * 1024;
const MAX_TRIS = 15e4;
const EXTS = ["glb", "fbx", "obj", "stl"];
const ACCEPT = ".glb,.fbx,.obj,.stl";
const store = /* @__PURE__ */ new Map();
const assetTriangles = (id) => store.get(id)?.parsed ?? null;
const assetObject = (id) => store.get(id)?.parsed?.object ?? null;
const assetBytes = (id) => store.get(id)?.bytes ?? null;
async function parse(ext, bytes) {
  const buf = bytes.slice().buffer;
  if (ext === "glb") {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const g = await new GLTFLoader().parseAsync(buf, "");
    g.scene.scale.multiplyScalar(100);
    return g.scene;
  }
  if (ext === "fbx") {
    const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
    return new FBXLoader().parse(buf, "");
  }
  if (ext === "obj") {
    const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
    const o = new OBJLoader().parse(new TextDecoder().decode(bytes));
    o.scale.setScalar(100);
    return o;
  }
  const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
  const geo = new STLLoader().parse(buf);
  geo.rotateX(-Math.PI / 2);
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 13226718, roughness: 0.7 }));
}
const COL = /^UCX_|_col(?:lision)?(?:[._]?\d+)?$/i;
const zoneOf = (name) => {
  const m = /^OL[_ .-]([a-z]+)[_ .-]?(.*)$/i.exec(name);
  if (!m) return null;
  const k = ZONE_KINDS.find((z) => z.kind === m[1].toLowerCase());
  return k ? { kind: k.kind, rest: m[2].replace(/\.\d+$/, "") } : null;
};
function digest(root) {
  root.updateMatrixWorld(true);
  const chunks = [], zones = [], drop = [], v = new THREE.Vector3();
  let count = 0, hasCol = false;
  root.traverse((n) => {
    if (n.isMesh && COL.test(n.name)) hasCol = true;
  });
  root.traverse((n) => {
    const z = zoneOf(n.name);
    if (z) {
      const pos2 = new THREE.Vector3(), rot = new THREE.Quaternion(), scale = new THREE.Vector3();
      n.matrixWorld.decompose(pos2, rot, scale);
      const face = new THREE.Vector3(1, 0, 0).applyQuaternion(rot), d = zoneStyle(z.kind), geo = n.isMesh ? n.geometry : null;
      let size = new THREE.Vector3(d.l, d.h, d.w), centre = pos2.clone();
      if (geo) {
        geo.computeBoundingBox();
        size = geo.boundingBox.getSize(new THREE.Vector3()).multiply(scale);
        centre = geo.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(n.matrixWorld);
      }
      const order = Number(/\d+/.exec(z.rest)?.[0] ?? zones.filter((q) => q.kind === "checkpoint").length + 1);
      zones.push(clampZone({
        kind: z.kind,
        name: z.rest ? `${z.kind} ${z.rest}` : `${z.kind} ${zones.length + 1}`,
        x: centre.x,
        y: centre.z,
        z: geo ? centre.y - Math.abs(size.y) / 2 : centre.y,
        rot: Math.atan2(face.z, face.x) * 180 / Math.PI,
        l: Math.abs(size.x),
        h: Math.abs(size.y),
        w: Math.abs(size.z),
        order,
        ...z.kind === "launch" ? { angle: Math.asin(Math.max(-1, Math.min(1, face.y))) * 180 / Math.PI || 45 } : {},
        team: /orange/i.test(z.rest) ? 1 : 0
      }));
      drop.push(n);
      return;
    }
    const m = n;
    if (!m.isMesh) return;
    for (let q = m.parent; q; q = q.parent) if (drop.includes(q)) return;
    const colOnly = COL.test(m.name), noCol = /_(?:nocol|ghost)(?:\.\d+)?$/i.test(m.name);
    if (colOnly) drop.push(m);
    m.castShadow = m.receiveShadow = true;
    if (noCol || hasCol && !colOnly) return;
    const pos = m.geometry.getAttribute("position"), idx = m.geometry.index, cnt = idx ? idx.count : pos.count;
    count += cnt / 3;
    if (count > MAX_TRIS) return;
    const out = [];
    for (let i = 0; i + 2 < cnt; i += 3) for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(m.matrixWorld);
      out.push(v.x, v.z, v.y);
    }
    chunks.push(out);
  });
  if (count > MAX_TRIS) throw new Error(`${Math.round(count).toLocaleString("en")} collision triangles; the limit is ${MAX_TRIS.toLocaleString("en")}. Name detailed parts "_nocol", or add simple UCX_ shapes.`);
  drop.forEach((n) => n.removeFromParent());
  const total = chunks.reduce((a, c) => a + c.length, 0), tris = new Float32Array(total);
  let o = 0;
  for (const c of chunks) {
    tris.set(c, o);
    o += c.length;
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const visual = new THREE.Box3().setFromObject(root);
  if (!visual.isEmpty()) [visual.min.x, visual.min.z, visual.min.y].forEach((q, i) => {
    lo[i] = q;
    hi[i] = [visual.max.x, visual.max.z, visual.max.y][i];
  });
  for (let i = 0; i < tris.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], tris[i]);
    hi[i % 3] = Math.max(hi[i % 3], tris[i]);
  }
  if (!Number.isFinite(lo[0])) {
    if (zones.length) {
      lo.fill(0);
      hi.fill(0);
    } else throw new Error("There is no geometry in that file");
  }
  const base = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
  for (let i = 0; i < tris.length; i++) {
    tris[i] -= base[i % 3];
    if (!Number.isFinite(tris[i])) throw new Error("The file has invalid coordinates");
  }
  const holder = new THREE.Group();
  root.position.x -= base[0];
  root.position.y -= base[2];
  root.position.z -= base[1];
  holder.add(root);
  return { tris, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], object: holder, base, zones };
}
async function addAsset(ref, bytes, persist = true) {
  const have = store.get(ref.id);
  if (have?.parsed) return have.parsed;
  if (!EXTS.includes(ref.ext)) throw new Error(`Can't read .${ref.ext} files. Use ${EXTS.map((e) => "." + e).join(", ")}.`);
  if (bytes.length > MAX_ASSET_BYTES) throw new Error("That file is over 40 MB");
  const parsed = digest(await parse(ref.ext, bytes));
  store.set(ref.id, { ...ref, bytes, parsed });
  if (persist) await idb("readwrite", (s) => s.put(bytes, ref.id)).catch(() => {
  });
  return parsed;
}
async function importFile(name, bytes) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();
  if (ext === "gltf" || ext === "blend") throw new Error("Export as glTF Binary (.glb) from Blender: File > Export > glTF 2.0");
  const ref = { id: Array.from(h.subarray(0, 10), (b) => b.toString(16).padStart(2, "0")).join(""), name: name.replace(/\.[^.]*$/, "").slice(0, 60), ext };
  return { ref, parsed: await addAsset(ref, bytes) };
}
async function hydrate(refs) {
  const missing = [];
  for (const r of refs) {
    if (store.get(r.id)?.parsed) continue;
    try {
      const b = await idb("readonly", (s) => s.get(r.id));
      if (!b) throw new Error("missing");
      await addAsset(r, b, false);
    } catch {
      missing.push(r.name);
    }
  }
  return missing;
}
function idb(mode, f) {
  return new Promise((res, rej) => {
    const open = indexedDB.open("openleague", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("assets");
    open.onerror = () => rej(open.error);
    open.onsuccess = () => {
      const db = open.result, q = f(db.transaction("assets", mode).objectStore("assets"));
      q.onsuccess = () => {
        res(q.result);
        db.close();
      };
      q.onerror = () => {
        rej(q.error);
        db.close();
      };
    };
  });
}
export {
  ACCEPT,
  MAX_ASSET_BYTES,
  MAX_TRIS,
  addAsset,
  assetBytes,
  assetObject,
  assetTriangles,
  hydrate,
  importFile
};
