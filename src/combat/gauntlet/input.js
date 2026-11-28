/**
 * Ported from jrmoyler/combat-dynamics@3e82488 (src/game/Input.js).
 *
 * Keyboard + mouse for the gauntlet. Presses are latched until the next fixed
 * tick consumes them, so a tap shorter than a tick is never lost; held keys
 * are sampled. Mouse look goes to the camera; in blade mode the mouse sets
 * the cutting angle instead.
 */
export const BINDINGS = Object.freeze([
  ['WASD', 'Move'], ['Shift', 'Sprint'], ['Space', 'Jump · double jump'], ['C', 'Slide (while running) · Space from a slide = bullet jump'],
  ['Q', 'Dodge (invulnerable frames)'], ['LMB', 'Light string / fire'], ['RMB', 'Heavy / aim (glide in the air)'], ['F', 'Guard (tap on impact = perfect parry)'],
  ['E', 'Finisher on a broken foe · grab core after a sever · quick melee'], ['R', 'Ki pulse (after a string) · reload'], ['Z', 'Stance: mid → high → low'],
  ['Tab', 'Blade ↔ gun'], ['X / wheel', 'Next gun'], ['1–4', 'Abilities'], ['Hold V', 'Blade mode: mouse sets the cut, LMB cuts'], ['T', 'Tactical focus (pause and plan)'], ['Esc', 'Release mouse · pause']
]);

export class Input {
  constructor(dom, cam) {
    this.dom = dom; this.cam = cam;
    this.down = new Set();
    this.edges = new Set();
    this.mouse = { l: false, r: false };
    this.wheel = 0;
    this.sens = 0.0024;
    this.cutAngle = 0; this._cutV = [1, 0];
    this.enabled = false;
    this.locked = false;
    this.onKey = null;
    this._bind();
  }

  _bind() {
    const map = (e) => (e.code === 'Space' ? 'space' : e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.code.startsWith('Digit') ? e.code.slice(5) : e.code.toLowerCase());
    addEventListener('keydown', (e) => {
      if (!this.enabled || e.target.matches?.('input, select, textarea')) return;
      const k = map(e);
      if (['tab', 'space', 'shiftleft', 'controlleft', 'altleft'].includes(k) || /^[a-z0-9]$/.test(k)) e.preventDefault();
      if (!this.down.has(k)) this.edges.add(k);
      this.down.add(k);
      this.onKey?.(k, e);
    });
    addEventListener('keyup', (e) => { this.down.delete(map(e)); });
    addEventListener('blur', () => { this.down.clear(); this.mouse.l = this.mouse.r = false; });
    this.dom.addEventListener('contextmenu', (e) => { if (this.enabled) e.preventDefault(); });
    this.dom.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (!this.locked && !this.tacticalMode) { this.dom.requestPointerLock?.(); }
      if (e.button === 0) { this.mouse.l = true; this.edges.add('lmb'); }
      if (e.button === 2) { this.mouse.r = true; this.edges.add('rmb'); }
      if (e.button === 1) { this.edges.add('mmb'); e.preventDefault(); }
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.l = false; if (e.button === 2) this.mouse.r = false; });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === this.dom; });
    addEventListener('mousemove', (e) => {
      if (!this.enabled || !this.locked) return;
      if (this.down.has('v')) {
        // blade mode: the swipe direction is the cut
        this._cutV = [this._cutV[0] * 0.7 + e.movementX * 0.3, this._cutV[1] * 0.7 - e.movementY * 0.3];
        if (Math.hypot(...this._cutV) > 2) this.cutAngle = Math.atan2(this._cutV[1], this._cutV[0]);
        return;
      }
      this.cam.look(e.movementX * this.sens, e.movementY * this.sens);
    });
    this.dom.addEventListener('wheel', (e) => { if (this.enabled) { this.wheel += Math.sign(e.deltaY); e.preventDefault(); } }, { passive: false });
  }

  release() {
    if (document.pointerLockElement) document.exitPointerLock?.();
    this.stick = null;
    this.down.clear();
    this.mouse.l = this.mouse.r = false;
  }

  /** Virtual buttons (touch.js): the same latched edge + held state a key or mouse button gives. */
  press(key) {
    if (!this.enabled) return;
    if (key === 'lmb') this.mouse.l = true;
    else if (key === 'rmb') this.mouse.r = true;
    else if (!this.down.has(key)) this.down.add(key);
    this.edges.add(key);
  }

  lift(key) {
    if (key === 'lmb') this.mouse.l = false;
    else if (key === 'rmb') this.mouse.r = false;
    else this.down.delete(key);
  }

  /** Touch swipe in blade mode sets the cut, like mouse movement with V held. */
  swipe(dx, dy) {
    this._cutV = [this._cutV[0] * 0.6 + dx * 0.4, this._cutV[1] * 0.6 - dy * 0.4];
    if (Math.hypot(...this._cutV) > 2) this.cutAngle = Math.atan2(this._cutV[1], this._cutV[0]);
  }

  /** One fixed-tick input frame, with the camera's aim. Consumes the latched presses. */
  frame() {
    const d = this.down, e = this.edges, held = (k) => d.has(k);
    const F = this.cam.follow;
    const camYaw = F ? F.yaw : 0;
    // camera-relative move: forward is where the camera looks
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
    const rx = Math.cos(camYaw), rz = -Math.sin(camYaw);
    let mf = (held('w') ? 1 : 0) - (held('s') ? 1 : 0), mr = (held('d') ? 1 : 0) - (held('a') ? 1 : 0);
    const l = Math.hypot(mf, mr) || 1;
    mf /= l; mr /= l;
    // Touch stick (touch.js): analog, already clamped to the unit disc.
    if (this.stick && Math.hypot(this.stick[0], this.stick[1]) > 0.08) { mr = this.stick[0]; mf = -this.stick[1]; }
    const move = [fx * mf + rx * mr, fz * mf + rz * mr];
    const ray = this.cam.aimRay();
    const blade = held('v');
    const frame = {
      move, sprint: held('shiftleft') || held('shiftright'),
      jump: e.has('space'), jumpHeld: held('space'), slide: e.has('c') || e.has('controlleft'), crouch: held('c') || held('controlleft'),
      dodge: e.has('q'), light: !blade && e.has('lmb'), heavy: e.has('rmb'), fire: !blade && e.has('lmb'), fireHeld: !blade && this.mouse.l, aim: this.mouse.r,
      guard: held('f'), finisher: e.has('e'), pulse: e.has('r'), stance: e.has('z'), swap: e.has('tab'), cycle: (e.has('x') ? 1 : 0) || Math.sign(this.wheel),
      ability: [e.has('1'), e.has('2'), e.has('3'), e.has('4')], blade, cut: blade && e.has('lmb'), cutAngle: this.cutAngle,
      aimYaw: camYaw + Math.PI, aimPitch: Math.asin(Math.max(-1, Math.min(1, ray.dir[1]))), camPos: ray.pos, aimDir: ray.dir
    };
    this.edges.clear();
    this.wheel = 0;
    // scripted input (QA bridge, demos): merged over the real devices
    if (this.inject) { Object.assign(frame, this.inject); if (this.injectOnce) { Object.assign(frame, this.injectOnce); this.injectOnce = null; } }
    return frame;
  }
}
