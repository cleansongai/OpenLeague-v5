// Built from src/mapview.ts (GPL-3.0). Edit the .ts source, not this file.
import * as THREE from "three";
import { toThree } from "./camera.js";
import { assetObject } from "./assets.js";
import { localTriangles, rotation, anglesOf, isMoving, motionOf, motionPose, zoneStyle } from "./pieces.js";
import { ballObject } from "./ballview.js";
const DEFAULT_COLOR = { ramp: "#e2e8f0", kicker: "#fbbf24", curve: "#cbd5e1", halfpipe: "#cbd5e1", ring: "#38bdf8", tube: "#a5b4fc", pillar: "#94a3b8", wall: "#cbd5e1", sphere: "#f0abfc", road: "#e2e8f0", block: "#d9dfe8" };
function pieceQuat(p) {
  const m = rotation(p), M = new THREE.Matrix4().set(m[0], m[2], m[1], 0, m[6], m[8], m[7], 0, m[3], m[5], m[4], 0, 0, 0, 0, 1);
  return new THREE.Quaternion().setFromRotationMatrix(M);
}
function anglesFromQuat(q) {
  const e = new THREE.Matrix4().makeRotationFromQuaternion(q).elements, at = (r, c) => e[c * 4 + r], p = [0, 2, 1], m = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m.push(at(p[r], p[c]));
  return anglesOf(m);
}
function gridMaterial(color) {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vP; varying vec3 vN;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = position; vN = normal;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vP; varying vec3 vN;").replace("#include <color_fragment>", `#include <color_fragment>
      vec3 an = abs(normalize(vN)); vec2 g = an.y > max(an.x, an.z) ? vP.xz : (an.x > an.z ? vP.zy : vP.xy);
      vec2 gw = max(fwidth(g), vec2(0.5)); vec2 gd = abs(fract(g / 200.0 - 0.5) - 0.5) * 200.0;
      vec2 ln = 1.0 - smoothstep(vec2(2.0), vec2(2.0) + gw * 1.5, gd); float fade = 1.0 - smoothstep(20.0, 80.0, max(gw.x, gw.y));
      diffuseColor.rgb *= 1.0 - 0.22 * max(ln.x, ln.y) * fade;`);
  };
  mat.customProgramCacheKey = () => "ol-grid";
  return mat;
}
function geometryFor(p) {
  const t = localTriangles(p), pos = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    pos[i] = t[i];
    pos[i + 1] = t[i + 2];
    pos[i + 2] = t[i + 1];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
function zoneObject(z, editing) {
  const g = new THREE.Group(), c = new THREE.Color(zoneStyle(z.kind).color);
  if (z.kind === "goal") c.set(z.team === 1 ? "#ff8a1c" : "#2f7cf6");
  const glass = (o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide });
  const box = new THREE.BoxGeometry(z.l, z.h, z.w), edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: c }));
  edges.position.y = z.h / 2;
  if (z.kind === "ball") {
    if (editing) {
      const b = ballObject(z.ball);
      b.position.y = z.ball.radius;
      g.add(b);
    }
    return g;
  }
  if (z.kind === "ballspawn") {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(z.l, 6, z.w), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.4, transparent: true, opacity: editing || !z.target ? 1 : 0.35 }));
    pad.position.y = 4;
    g.add(pad);
    if (editing) {
      const b = ballObject(z.ball);
      b.position.y = z.h + z.ball.radius;
      g.add(b);
      if (z.power) arrow(g, z, c);
    }
  }
  if (z.kind === "coin") {
    const r = Math.min(z.w, z.h) * 0.42, gold = new THREE.MeshStandardMaterial({ color: 16436245, emissive: 11817737, emissiveIntensity: 0.45, metalness: 0.6, roughness: 0.3 });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 14, 28), gold), rim = new THREE.Mesh(new THREE.TorusGeometry(r, 7, 8, 28), gold);
    disc.rotation.z = Math.PI / 2;
    rim.rotation.y = Math.PI / 2;
    disc.position.y = rim.position.y = z.h * 0.55;
    g.add(disc, rim);
  }
  if (editing) {
    const m = new THREE.Mesh(box, glass(z.kind === "boost" ? 0.05 : 0.16));
    m.position.y = z.h / 2;
    g.add(m, edges);
    if (z.kind === "boost") {
      edges.material.transparent = true;
      edges.material.opacity = 0.35;
      boostPad(g, z);
    }
    if (!["boost", "kill", "trigger", "goal", "ballspawn", "coin", "hide"].includes(z.kind)) arrow(g, z, c);
    return g;
  }
  if (["start", "trigger", "ballspawn", "hide", "coin"].includes(z.kind)) return g;
  if (z.kind === "kill") {
    const m = new THREE.Mesh(box, glass(0.12));
    m.position.y = z.h / 2;
    g.add(m);
    return g;
  }
  if (z.kind === "boost") {
    boostPad(g, z);
    return g;
  }
  if (z.kind === "launch") {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(z.l, 6, z.w), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.5 }));
    pad.position.y = 4;
    g.add(pad);
    arrow(g, z, new THREE.Color("#ffffff"));
    return g;
  }
  if (z.kind === "goal") {
    const m = new THREE.Mesh(box, glass(0.22));
    m.position.y = z.h / 2;
    g.add(m, edges);
    return g;
  }
  if (z.fly) {
    const m = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.7 }), rim = new THREE.Mesh(new THREE.TorusGeometry(z.w / 2, 9, 8, 40), m), disc = new THREE.Mesh(new THREE.CircleGeometry(z.w / 2, 40), glass(0.1));
    rim.scale.y = disc.scale.y = z.h / z.w;
    rim.rotation.y = disc.rotation.y = Math.PI / 2;
    rim.position.y = disc.position.y = z.h / 2;
    disc.name = "sheet";
    g.add(rim, disc);
    return g;
  }
  const t = 28, mat = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.7 });
  mat.name = "gate";
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(t, z.h, t), mat);
    post.position.set(0, z.h / 2, s * z.w / 2);
    g.add(post);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(t, t, z.w + t), mat);
  bar.position.y = z.h;
  g.add(bar);
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(z.w, z.h), glass(z.kind === "teleport" ? 0.4 : 0.1));
  sheet.rotation.y = Math.PI / 2;
  sheet.position.y = z.h / 2;
  sheet.name = "sheet";
  g.add(sheet);
  return g;
}
function boostPad(g, z) {
  const big = z.power >= 50, mat = () => new THREE.MeshStandardMaterial({ color: 16765562, emissive: 16747008, emissiveIntensity: 1.1, transparent: true, opacity: 0.9 });
  const r = Math.min(z.w, z.l), orb = new THREE.Mesh(new THREE.SphereGeometry(big ? Math.min(z.h, r) * 0.28 : r * 0.12, 20, 14), mat()), ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.3, r * 0.035, 8, 32), mat());
  orb.position.y = z.h * (big ? 0.5 : 0.25);
  orb.name = "orb";
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 6;
  g.add(orb, ring);
}
function arrow(g, z, color) {
  const shoots = z.kind === "launch" || z.kind === "ballspawn", a = shoots ? z.angle * Math.PI / 180 : 0, len = shoots ? 150 + z.power * 0.15 : Math.max(120, Math.min(z.l, 400));
  const h = new THREE.ArrowHelper(new THREE.Vector3(Math.cos(a), Math.sin(a), 0), new THREE.Vector3(0, z.kind === "ballspawn" ? z.h + z.ball.radius : 14, 0), len, color, 70, 50);
  g.add(h);
}
const SKIES = {
  night: { top: 396056, mid: 1319743, low: 2834275, fog: 1319743, hemi: [13624319, 2502719, 0.9], sun: [16777215, 1.5] },
  day: { top: 3112918, mid: 8830448, low: 14478585, fog: 12179442, hemi: [15266815, 7307128, 0.8], sun: [16774368, 1.9] },
  sunset: { top: 2565711, mid: 12605035, low: 16757355, fog: 12876402, hemi: [16767426, 4864597, 0.75], sun: [16764826, 1.7] }
};
class MapView {
  group = new THREE.Group();
  nodes = [];
  movers = [];
  zones = [];
  sky;
  skyMat;
  scene;
  hemi;
  sun;
  open = false;
  shadows = false;
  /** Painted lines for the stadium's floor. */
  pitchTexture = null;
  constructor(scene, hemi, sun) {
    this.scene = scene;
    this.hemi = hemi;
    this.sun = sun;
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, low: { value: new THREE.Color() } },
      vertexShader: "varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }",
      fragmentShader: "varying vec3 d; uniform vec3 top, mid, low; void main(){ float y = normalize(d).y; vec3 c = y > 0.0 ? mix(low, mix(mid, top, smoothstep(0.15, 0.8, y)), smoothstep(0.0, 0.3, y)) : mix(low, mid, smoothstep(0.0, -0.5, y)); gl_FragColor = vec4(c, 1.0);\n#include <colorspace_fragment>\n}"
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 20), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky, this.group);
    sun.shadow.mapSize.set(2048, 2048);
    const c = sun.shadow.camera;
    c.left = c.bottom = -1800;
    c.right = c.top = 1800;
    c.near = 100;
    c.far = 12e3;
    sun.shadow.bias = -5e-4;
    sun.shadow.normalBias = 4;
    scene.add(sun.target);
  }
  set(pieces, zones, map, editing) {
    this.clear();
    this.zones = zones;
    this.open = map.base === "open" && !map.pitch;
    this.shadows = this.open || pieces.length > 0;
    this.sky.visible = true;
    const s = SKIES[map.sky];
    ["top", "mid", "low"].forEach((k) => this.skyMat.uniforms[k].value.set(s[k]));
    const fog = this.scene.fog;
    fog.color.set(s.fog);
    fog.near = this.open ? 14e3 : 9e3;
    fog.far = this.open ? 45e3 : 2e4;
    this.hemi.color.set(s.hemi[0]);
    this.hemi.groundColor.set(s.hemi[1]);
    this.hemi.intensity = s.hemi[2] * (this.open ? 1 : 1.7);
    this.sun.color.set(s.sun[0]);
    this.sun.intensity = s.sun[1];
    this.sun.castShadow = this.shadows;
    pieces.forEach((p, index) => {
      const node = new THREE.Group();
      toThree(p.x, p.y, p.z, node.position);
      node.quaternion.copy(pieceQuat(p));
      if (p.kind === "mesh") {
        const src = p.asset ? assetObject(p.asset) : null;
        if (src) {
          const o = src.clone(true), size = o.userData.size ?? new THREE.Box3().setFromObject(src).getSize(new THREE.Vector3());
          src.userData.size = size;
          o.scale.set(p.w / (size.x || 1), p.h / (size.y || 1), p.l / (size.z || 1));
          node.add(o);
        } else node.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(p.w, p.h, p.l)), new THREE.LineBasicMaterial({ color: 16281969 })));
      } else if (p.kind === "stadium") {
        node.add(this.stadiumPart(p, editing));
      } else {
        const m = new THREE.Mesh(geometryFor(p), gridMaterial(p.color ?? (p.lava ? "#ff5a1f" : DEFAULT_COLOR[p.kind])));
        if (p.lava) {
          const mt = m.material;
          mt.emissive.set(p.kind === "ring" ? p.color ?? "#ff5a1f" : "#ff3d00");
          mt.emissiveIntensity = p.kind === "ring" ? 0.35 : 0.7;
        }
        m.castShadow = m.receiveShadow = true;
        m.userData.own = true;
        if (p.ghost) {
          const mt = m.material;
          mt.transparent = true;
          mt.opacity = 0.35;
          m.castShadow = false;
        }
        node.add(m);
      }
      this.add(node, "piece", index);
      if (isMoving(p)) this.movers.push({ node, p, m: motionOf(p), q: node.quaternion.clone() });
    });
    zones.forEach((z, index) => {
      const node = zoneObject(z, editing);
      toThree(z.x, z.y, z.z, node.position);
      node.rotation.y = -z.rot * Math.PI / 180;
      node.traverse((n) => {
        if (!n.isMesh || !z.ball?.asset || n.parent === node) n.userData.own = true;
      });
      this.add(node, "zone", index);
    });
    this.group.updateMatrixWorld(true);
  }
  /** Looks like the built-in stadium: painted floor, see-through walls. While editing, walls only show from the inside. */
  stadiumPart(p, editing) {
    const g = geometryFor(p), floor = p.part === "floor" && !p.color && !p.lava, pos = g.getAttribute("position");
    let mat;
    if (floor) {
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uv[i * 2] = pos.getX(i) / p.w + 0.5;
        uv[i * 2 + 1] = 0.5 - pos.getZ(i) / p.l * (11980 / 12e3);
      }
      g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      mat = new THREE.MeshStandardMaterial({ map: this.pitchTexture, roughness: 0.92 });
    } else {
      mat = gridMaterial(p.color ?? (p.lava ? "#ff5a1f" : p.part === "ceiling" ? "#1a2533" : p.part === "floor" ? "#1d6b3a" : "#8aa0b8"));
      if (p.part !== "floor") {
        mat.transparent = true;
        mat.opacity = p.lava ? 0.9 : p.ghost ? 0.15 : p.part === "side" ? 0.4 : p.part === "ceiling" ? 0.55 : 0.82;
      }
      if (p.lava) {
        mat.emissive.set("#ff3d00");
        mat.emissiveIntensity = 0.7;
      }
    }
    mat.side = editing ? THREE.BackSide : THREE.DoubleSide;
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = p.part === "floor";
    m.userData.own = true;
    return m;
  }
  add(obj, type, index) {
    obj.userData.node = { type, index };
    this.nodes.push({ obj, type, index });
    this.group.add(obj);
  }
  /** Pitch black apart from what's close to the camera. */
  goDark() {
    const f = this.scene.fog;
    f.color.set(0);
    f.near = 250;
    f.far = 1700;
    this.sky.visible = false;
  }
  /** The object being dragged in the editor: leave its pose alone. */
  held = /* @__PURE__ */ new Set();
  /** Pose movers for a (fractional) tick (null = at rest) and light up the next checkpoint. */
  update(tick, focus, eye, course) {
    this.sky.position.copy(eye);
    for (const { node, p, m, q } of this.movers) {
      if (this.held.has(node)) continue;
      if (tick === null) {
        toThree(p.x, p.y, p.z, node.position);
        node.quaternion.copy(q);
        continue;
      }
      const { offset, angle } = motionPose(m, tick);
      toThree(p.x + offset[0], p.y + offset[1], p.z + offset[2], node.position);
      node.quaternion.setFromAxisAngle(toThree(m.axis[0], m.axis[1], m.axis[2]), -angle).multiply(q);
    }
    if (this.shadows) {
      this.sun.target.position.copy(focus);
      this.sun.position.set(focus.x + 300, focus.y + 6e3, focus.z + 200);
    }
    if (course) {
      for (const n of this.nodes) if (n.type === "zone") {
        const z = this.zones[n.index];
        if (!z) continue;
        if (z.kind === "boost") {
          const o = n.obj.getObjectByName("orb");
          if (o) o.visible = !course.recharge[n.index];
        }
        if (z.kind === "coin") {
          n.obj.visible = !!course.taken && !course.taken.has(n.index);
          n.obj.rotation.y = (tick ?? 0) * 0.02;
        }
        if (z.kind === "checkpoint" || z.kind === "finish") {
          const on = z === course.next, sheet = n.obj.getObjectByName("sheet");
          if (sheet) sheet.material.opacity = on ? 0.32 : 0.04;
          const post = n.obj.children[0];
          if (post) post.material.emissiveIntensity = on ? 1.3 : 0.12;
        }
      }
    }
  }
  clear() {
    this.group.traverse((n) => {
      if (n.userData.own) {
        const m = n;
        m.geometry?.dispose();
        const mt = m.material;
        if (mt) (Array.isArray(mt) ? mt : [mt]).forEach((q) => q.dispose());
      }
    });
    this.group.clear();
    this.nodes = [];
    this.movers = [];
    this.held = /* @__PURE__ */ new Set();
  }
}
export {
  MapView,
  anglesFromQuat,
  pieceQuat
};
