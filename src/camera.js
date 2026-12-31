// Built from src/camera.ts (GPL-3.0). Edit the .ts source, not this file.
import * as THREE from "three";
const DEFAULT_CAMERA = { fov: 110, distance: 270, height: 110, angle: -3, stiffness: 0.45 };
const toThree = (x, y, z, out = new THREE.Vector3()) => out.set(x, z, y);
class ChaseCamera {
  cam;
  ballCam = true;
  walls = true;
  settings = { ...DEFAULT_CAMERA };
  pos = new THREE.Vector3(0, 300, -4500);
  look = new THREE.Vector3();
  dir = new THREE.Vector3(0, 0, 1);
  flat = new THREE.Vector3(0, 0, 1);
  initialized = false;
  constructor() {
    this.cam = new THREE.PerspectiveCamera(70, 16 / 9, 8, 6e4);
  }
  resize(w, h) {
    const aspect = w / h;
    this.cam.aspect = aspect;
    const hfov = THREE.MathUtils.degToRad(this.settings.fov);
    const vfov = 2 * Math.atan(Math.tan(hfov / 2) / aspect);
    this.cam.fov = Math.min(THREE.MathUtils.radToDeg(vfov), 100);
    this.cam.updateProjectionMatrix();
  }
  snap() {
    this.initialized = false;
  }
  /** car/ball in three coords; carForward = car's forward vector in three coords. */
  update(dt, car, carForward, carVel, ball) {
    const s = this.settings;
    const target = new THREE.Vector3();
    if (this.ballCam) {
      target.subVectors(ball, car);
    } else {
      const hv = new THREE.Vector3(carVel.x, 0, carVel.z);
      target.copy(hv.lengthSq() > 250 * 250 ? hv : new THREE.Vector3(carForward.x, 0, carForward.z));
    }
    if (target.lengthSq() < 1) target.copy(this.dir);
    target.normalize();
    const k = this.initialized ? 1 - Math.exp(-dt * (4 + 26 * s.stiffness)) : 1;
    this.dir.lerp(target, k).normalize();
    const horiz = new THREE.Vector3(this.dir.x, 0, this.dir.z);
    if (horiz.lengthSq() > 0.02 || !this.initialized) {
      if (horiz.lengthSq() < 1e-6) horiz.set(carForward.x, 0, carForward.z);
      this.flat.lerp(horiz.normalize(), this.initialized ? 1 - Math.exp(-dt * 12) : 1).normalize();
    }
    const desired = car.clone().addScaledVector(this.flat, -s.distance);
    desired.y += s.height;
    if (this.walls) {
      desired.y = Math.min(Math.max(desired.y, 30), 2e3);
      desired.x = Math.min(Math.max(desired.x, -4050), 4050);
    }
    const kp = this.initialized ? 1 - Math.exp(-dt * (10 + 30 * s.stiffness)) : 1;
    this.pos.lerp(desired, kp);
    const pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(this.dir.y, -1, 1)), -0.35, 0.5) + THREE.MathUtils.degToRad(s.angle);
    const lookDir = this.flat.clone().multiplyScalar(Math.cos(pitch)).add(new THREE.Vector3(0, Math.sin(pitch), 0));
    const lookTarget = car.clone().addScaledVector(lookDir, 1e3);
    lookTarget.y += s.height * 0.35;
    this.look.lerp(lookTarget, this.initialized ? 1 - Math.exp(-dt * 18) : 1);
    this.cam.position.copy(this.pos);
    this.cam.lookAt(this.look);
    this.initialized = true;
  }
}
export {
  ChaseCamera,
  DEFAULT_CAMERA,
  toThree
};
