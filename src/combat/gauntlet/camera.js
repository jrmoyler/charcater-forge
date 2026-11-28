import * as THREE from 'three';

/**
 * Gauntlet follow camera, ported from jrmoyler/combat-dynamics@3e82488
 * (src/render/CameraRig.js, follow mode): an over-the-shoulder boom driven by
 * mouse look that tightens on aim, with directional shake (a damped spring
 * along the hit direction), a positional kick, FOV punch and a focus shift.
 * The FX director calls `shake`, `impulse`, `punch`; reduced motion disables all three.
 */
export class FollowCamera {
  constructor(camera) {
    this.camera = camera;
    this.target = new THREE.Vector3(0, 1.05, 0);
    this.fovPunch = 0;
    this.shakes = [];
    this.kick = new THREE.Vector3(); this.kickV = new THREE.Vector3();
    this.settings = { shake: 1, reducedMotion: false };
    this.focusOverride = null;
    this.follow = null;
  }

  /** Directional shake: `dir` is the world hit direction; the camera recoils along it. */
  shake(dir, amp = 0.05, { freq = 18, decay = 9, roll = 0.6 } = {}) {
    if (this.settings.reducedMotion) return;
    const s = this.settings.shake;
    if (s <= 0) return;
    this.shakes.push({ dir: new THREE.Vector3(...dir).normalize(), amp: amp * s, freq, decay, roll, t: 0 });
    if (this.shakes.length > 6) this.shakes.shift();
  }

  impulse(dir, amount = 0.08) {
    if (this.settings.reducedMotion) return;
    this.kickV.addScaledVector(new THREE.Vector3(...dir).normalize(), amount * 10 * this.settings.shake);
  }

  punch(deg = -3) { if (!this.settings.reducedMotion) this.fovPunch += deg * Math.min(1, this.settings.shake + 0.3); }

  focus(point, { dist = null, hold = 1.2 } = {}) {
    this.focusOverride = { point: new THREE.Vector3(...point), dist, hold, t: 0 };
  }

  setFollow(getTarget) {
    this.follow = getTarget ? { get: getTarget, yaw: this.follow?.yaw ?? Math.PI, pitch: 0.12, dist: 4.4, shoulder: 0.55, pos: null, aim: 0, fov: 0 } : null;
    this.focusOverride = null;
  }

  look(dx, dy) {
    if (!this.follow) return;
    this.follow.yaw -= dx;
    this.follow.pitch = THREE.MathUtils.clamp(this.follow.pitch + dy, -0.95, 1.1);
  }

  /** World aim: camera position and the ray through the crosshair. */
  aimRay() {
    const d = new THREE.Vector3(); this.camera.getWorldDirection(d);
    return { pos: this.camera.position.toArray(), dir: d.toArray() };
  }

  _updateFollow(dt) {
    const F = this.follow, g = F.get();
    const k = 1 - Math.exp(-dt * 14);
    F.aim += ((g.aim ? 1 : 0) - F.aim) * Math.min(1, dt * 10);
    const dist = THREE.MathUtils.lerp(g.dist ?? 4.4, 2.1, F.aim) * (g.zoom ?? 1);
    const shoulder = THREE.MathUtils.lerp(0.62, 0.72, F.aim);
    const focus = new THREE.Vector3(...g.pos).add(new THREE.Vector3(0, THREE.MathUtils.lerp(1.55, 1.62, F.aim), 0));
    if (!F.focus) F.focus = focus.clone();
    F.focus.lerp(focus, Math.min(1, dt * 18));
    const cp = Math.cos(F.pitch), back = new THREE.Vector3(Math.sin(F.yaw) * cp, Math.sin(F.pitch), Math.cos(F.yaw) * cp);
    const right = new THREE.Vector3(Math.cos(F.yaw), 0, -Math.sin(F.yaw));
    const want = F.focus.clone().addScaledVector(back, dist).addScaledVector(right, shoulder);
    want.y = Math.max(0.35, want.y);
    if (!F.pos) F.pos = want.clone();
    F.pos.lerp(want, k);
    const w0 = 22;
    this.kickV.addScaledVector(this.kick, -w0 * w0 * dt).multiplyScalar(Math.exp(-2 * w0 * dt * 0.5));
    this.kick.addScaledVector(this.kickV, dt);
    const off = new THREE.Vector3(); let roll = 0;
    this.shakes = this.shakes.filter((s) => (s.t += dt) < 1.2);
    for (const s of this.shakes) {
      const e = s.amp * Math.exp(-s.decay * s.t) * 0.7;
      const osc = Math.sin(s.t * s.freq * Math.PI * 2);
      off.addScaledVector(s.dir, e * osc).add(new THREE.Vector3(0, e * Math.sin(s.t * s.freq * 1.37 * Math.PI * 2 + 1.3) * 0.6, 0));
      roll += e * osc * s.roll;
    }
    this.camera.position.copy(F.pos).add(off).add(this.kick);
    const look = F.pos.clone().addScaledVector(back, -10);
    if (this.focusOverride) {
      const f = this.focusOverride; f.t += dt;
      const w = Math.min(1, f.t * 4) * (f.t > f.hold ? Math.max(0, 1 - (f.t - f.hold) * 1.5) : 1);
      look.lerp(f.point, w * 0.35);
      if (f.t > f.hold + 0.7) this.focusOverride = null;
    }
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(look.addScaledVector(off, 0.4));
    this.camera.rotateZ(roll + (g.roll ?? 0));
    this.fovPunch *= Math.exp(-dt * 7);
    F.fov += ((g.fov ?? 0) - F.fov) * Math.min(1, dt * 8);
    this.camera.fov = THREE.MathUtils.lerp(62, 44, F.aim) + F.fov + this.fovPunch;
    this.camera.updateProjectionMatrix();
    this.target.copy(F.focus);
  }

  update(dt) { if (this.follow) this._updateFollow(dt); }
}
