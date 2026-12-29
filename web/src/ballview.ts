// How a ball looks: OpenLeague's own ball, tinted if asked, or a 3D model the player uploaded.
import * as THREE from 'three';
import { assetObject } from './assets.ts';

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
let tex: THREE.Texture | null = null;
function ballTexture() {
  return tex ??= canvas(1024, 512, (g) => {
    g.fillStyle = '#e9edf2'; g.fillRect(0, 0, 1024, 512);
    g.strokeStyle = '#5b6673'; g.lineWidth = 5;
    // panel seams: hexagon tiling, readable spin at any speed
    const r = 52, h = r * Math.sqrt(3);
    for (let row = -1; row < 512 / h + 1; row++) for (let col = -1; col < 1024 / (r * 1.5) + 1; col++) {
      const cx = col * r * 1.5, cy = row * h + (col % 2 ? h / 2 : 0);
      g.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i; g[i ? 'lineTo' : 'moveTo'](cx + r * Math.cos(a), cy + r * Math.sin(a)); } g.closePath(); g.stroke();
      if ((row * 7 + col * 3) % 5 === 0) { g.fillStyle = '#c9d2dc'; g.fill(); }
    }
    g.fillStyle = '#2f7cf6'; g.fillRect(0, 248, 1024, 8);
  });
}

export interface BallLook { radius: number; color?: string; asset?: string; }

/** A ball centred on its origin. An uploaded model is scaled so its longest side fits the ball's width. */
export function ballObject(b: BallLook): THREE.Group {
  const g = new THREE.Group(), src = b.asset ? assetObject(b.asset) : null;
  if (src) {
    const o = src.clone(true), box = new THREE.Box3().setFromObject(src), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    const k = (b.radius * 2) / (Math.max(size.x, size.y, size.z) || 1);
    const holder = new THREE.Group(); o.position.sub(mid); holder.add(o); holder.scale.setScalar(k); g.add(holder);
    g.traverse((n) => { n.castShadow = true; });
    return g;
  }
  const m = new THREE.Mesh(new THREE.SphereGeometry(b.radius, 40, 28), new THREE.MeshStandardMaterial({ map: ballTexture(), color: b.color ?? '#ffffff', roughness: 0.45, metalness: 0.05 }));
  m.castShadow = true; m.userData.own = true; g.add(m);
  return g;
}
export function disposeBall(g: THREE.Object3D) { g.traverse((n) => { if (n.userData.own) { const m = n as THREE.Mesh; m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); }
