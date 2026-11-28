import * as THREE from 'three';
import { Particles, P } from './Particles.js';
import { Debris } from './Debris.js';
import { Decals, D } from './Decals.js';
import { Trails } from './Trails.js';
import * as S from './Shapes.js';
import { RECIPE_SPECS, phaseAt } from '../combat/core/recipes.js';
import { EFFECTS } from './effects/index.js';
import { ELEMENT_STYLE, elementSignature } from './elements.js';

/**
 * Ported from jrmoyler/combat-dynamics@3e82488 (src/fx/FxDirector.js). Character
 * Forge changes (marked [combat-dynamics]): the camera rig, grade pass and view are
 * optional so the duel can share this director (src/lab/fx.js) with the gauntlet.
 *
 * Runs presentation cues. Every cue becomes an instance of its recipe's
 * effect, stepped through the authored phases (anticipation → onset →
 * impact → decay → cleanup) on the FX clock. All GPU resources come from
 * pools or are disposed in cleanup; the director reports its live counts so
 * soak tests can prove nothing leaks.
 */
export class FxDirector {
  constructor({ scene, camera, cameraRig, grade, audio, view, lights = 6 }) {
    this.scene = scene; this.camera = camera; this.cam = cameraRig; this.gradePass = grade; this.audio = audio; this.view = view;
    this.particles = new Particles(scene);
    this.debris = new Debris(scene);
    this.decals = new Decals(scene);
    this.trails = new Trails(scene);
    this.instances = [];
    this.tweens = [];
    this.meshes = new Set();
    this.time = 0;
    this.fxScale = 1; this._stopTimer = 0; this._stopScale = 1;
    this.settings = { flash: 1, shake: 1, hitStop: true, reducedMotion: false, quality: 'balanced' };
    this.lights = Array.from({ length: lights }, () => { const l = new THREE.PointLight(0xffffff, 0, 6, 2); scene.add(l); return { l, t: 0, dur: 1, peak: 0 }; });
    this.grade = { waves: [], flash: { c: [1, 1, 1], a: 0, decay: 8 }, chroma: 0, radial: { p: [0, 0, 0], a: 0 }, desat: 0, desatGoal: 0, letterbox: 0, letterGoal: 0, danger: 0, dangerGoal: 0 };
    this.stats = { played: 0, byFamily: {}, active: 0 };
    this.onPlay = null;
  }

  /* ---------------- ctx API used by effects ---------------- */

  get ctx() { return this; }
  emit(o) { this.particles.emit(o); }
  addMesh(m) { this.scene.add(m); this.meshes.add(m); return m; }
  removeMesh(m) { if (!m) return; this.scene.remove(m); this.meshes.delete(m); m.geometry?.dispose?.(); if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose()); else m.material?.dispose?.(); }
  decal(o) { return this.decals.add(o); }
  shards(o) { this.debris.spawn(o); }
  style(el) { return ELEMENT_STYLE[el] ?? ELEMENT_STYLE.force; }
  signature(el, pos, dir, scale = 1) { if (el && el !== 'force') elementSignature(this, el, pos, dir, scale); }
  sound(name, o) { this.audio?.play(name, o); }

  /** A short animation on the FX clock (so hit stop and slow motion apply). fn(u, t) → return false to stop early. */
  tween(dur, fn, onEnd) { this.tweens.push({ dur, t: 0, fn, onEnd }); }

  /** A mesh that lives for `dur` seconds, animated by fn(mesh, u, t), then disposed. */
  timed(mesh, dur, fn) { this.addMesh(mesh); this.tween(dur, (u, t) => fn?.(mesh, u, t), () => this.removeMesh(mesh)); return mesh; }

  light(pos, color, intensity, dur = 0.25, dist = 6) {
    if (!this.lights.length) return null;
    const slot = this.lights.reduce((a, b) => (b.peak * Math.max(0, 1 - b.t / b.dur) < a.peak * Math.max(0, 1 - a.t / a.dur) ? b : a));
    slot.l.position.set(...pos); slot.l.color.setRGB(...color); slot.l.distance = dist;
    slot.peak = intensity * 0.3; slot.t = 0; slot.dur = dur;
    return slot;
  }

  flash(color = [1, 1, 1], amount = 0.3, decay = 10) {
    const a = amount * 0.45 * this.settings.flash;
    if (a <= this.grade.flash.a) return;
    this.grade.flash = { c: color, a, decay };
  }

  wave(pos, strength = 0.012, { speed = 1.6, width = 0.06, life = 0.5 } = {}) {
    if (this.settings.reducedMotion) strength *= 0.3;
    const g = this.grade.waves;
    if (g.length >= 4) g.shift();
    g.push({ pos: new THREE.Vector3(...pos), strength, speed, width, life, t: 0 });
  }

  chroma(a) { this.grade.chroma = Math.max(this.grade.chroma, a * 0.5 * this.settings.flash); }
  radial(pos, a) { if (!this.settings.reducedMotion) this.grade.radial = { p: pos, a: Math.max(this.grade.radial.a, a) }; }
  desat(goal) { this.grade.desatGoal = goal; }
  letterbox(goal) { this.grade.letterGoal = goal; }
  danger(goal) { this.grade.dangerGoal = goal; }

  // [combat-dynamics] a host without a camera rig (the duel) still gets every other layer
  shake(dir, amp, o) { this.cam?.shake(dir, amp, o); }
  kick(dir, amt) { this.cam?.impulse(dir, amt); }
  punch(deg) { this.cam?.punch(deg); }

  /** FX time dilation for hit stop (the host freezes the bodies; the FX freeze with them). */
  hitStop(seconds) {
    if (!this.settings.hitStop) return;
    this._stopTimer = Math.max(this._stopTimer, seconds);
    this._stopScale = 0.06;
  }

  /** Global slow motion (scales the host step and the FX clock together). */
  slowMo(scale, seconds) {
    if (this.settings.reducedMotion) return;
    this.view?.slowMo?.(scale, seconds);
  }

  fighter(id) { return this.view?.fighterView?.(id) ?? null; }
  hostFighter(id) { return this.view?.host?.fighters?.get(id) ?? null; }
  renderTick() { return this.view?.renderTick?.() ?? 0; }

  /* ---------------- lifecycle ---------------- */

  play(cue) {
    const spec = RECIPE_SPECS[cue.presetId];
    const fx = EFFECTS[cue.presetId];
    if (!spec || !fx) { console.warn('no effect for', cue.presetId); this.diagnostic?.(`missing effect ${cue.presetId}`); return; }
    const inst = { cue, spec, fx, t: 0, state: {}, phase: 'anticipation', done: false };
    try { inst.state = fx.start?.(this, cue, inst) ?? {}; } catch (e) { console.error(cue.presetId, e); return; }
    this.instances.push(inst);
    this.stats.played++;
    this.stats.byFamily[spec.family] = (this.stats.byFamily[spec.family] ?? 0) + 1;
    this.onPlay?.(cue);
  }

  update(realDt) {
    // hit stop: the FX clock nearly stops for its duration, then snaps back
    if (this._stopTimer > 0) { this._stopTimer -= realDt; this.fxScale = this._stopScale; } else this.fxScale += (1 - this.fxScale) * Math.min(1, realDt * 30);
    const dt = realDt * this.fxScale * (this.view?.timeScale ?? 1);
    this.time += dt;
    for (const inst of this.instances) {
      inst.t += dt;
      const { phase, u } = phaseAt(inst.cue.presetId, inst.t);
      inst.phase = phase;
      if (phase === 'done' && !inst.state.hold) { inst.done = true; continue; }
      try { inst.fx.update?.(this, inst.state, inst.t, phase, u, dt, inst); } catch (e) { console.error(inst.cue.presetId, e); inst.done = true; }
      if (inst.state.finished) inst.done = true;
    }
    for (const inst of this.instances) if (inst.done && !inst.cleaned) { inst.cleaned = true; try { inst.fx.end?.(this, inst.state, inst); } catch (e) { console.error(e); } }
    this.instances = this.instances.filter((i) => !i.done);
    this.stats.active = this.instances.length;
    this.tweens = this.tweens.filter((tw) => {
      tw.t += dt;
      const u = Math.min(1, tw.t / tw.dur);
      const r = tw.fn?.(u, tw.t);
      if (u >= 1 || r === false) { tw.onEnd?.(); return false; }
      return true;
    });
    this.particles.update(dt);
    this.debris.update(dt);
    this.decals.update(dt);
    this.trails.update(dt);
    for (const s of this.lights) { s.t += dt; s.l.intensity = s.peak * Math.pow(Math.max(0, 1 - s.t / s.dur), 2); }
    this._updateGrade(realDt);
  }

  _updateGrade(dt) {
    const u = this.gradePass?.uniforms, g = this.grade;
    if (!u?.uWaves || !this.camera) return; // [combat-dynamics] the duel keeps its own grade pass
    const proj = (p) => { const v = p.clone().project(this.camera); return [v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, v.z]; };
    g.waves = g.waves.filter((w) => (w.t += dt) < w.life);
    for (let i = 0; i < 4; i++) {
      const w = g.waves[i];
      if (!w) { u.uWaves.value[i].set(0, 0, -1, 0); continue; }
      const [x, y, z] = proj(w.pos);
      if (z > 1) { u.uWaves.value[i].set(0, 0, -1, 0); continue; }
      const k = w.t / w.life;
      u.uWaves.value[i].set(x, y, w.speed * w.t * 0.5, w.strength * (1 - k) * (1 - k));
      u.uWaveWidth.value.setComponent(i, w.width * (1 + k));
    }
    g.flash.a *= Math.exp(-dt * g.flash.decay);
    u.uFlash.value.set(g.flash.c[0], g.flash.c[1], g.flash.c[2], g.flash.a);
    g.chroma *= Math.exp(-dt * 9); u.uChroma.value = g.chroma;
    g.radial.a *= Math.exp(-dt * 6);
    const rp = proj(new THREE.Vector3(...g.radial.p));
    u.uRadial.value.set(rp[0], rp[1], g.radial.a);
    g.desat += (g.desatGoal - g.desat) * Math.min(1, dt * 5); u.uDesat.value = g.desat;
    g.letterbox += (g.letterGoal - g.letterbox) * Math.min(1, dt * 4); u.uLetterbox.value = g.letterbox;
    g.danger += (g.dangerGoal - g.danger) * Math.min(1, dt * 10); u.uDanger.value = g.danger * 0.45 * this.settings.flash;
  }

  clear() {
    for (const inst of this.instances) { try { inst.fx.end?.(this, inst.state, inst); } catch { /* ignore */ } }
    this.instances = [];
    for (const tw of this.tweens) tw.onEnd?.();
    this.tweens = [];
    for (const m of [...this.meshes]) this.removeMesh(m);
    this.particles.clear(); this.debris.clear(); this.decals.clear(); this.trails.clear();
    this.audio?.stopAll();
    Object.assign(this.grade, { waves: [], desatGoal: 0, letterGoal: 0, dangerGoal: 0, chroma: 0 });
    this.grade.flash.a = 0;
  }

  /** Live resource counts for the soak test. */
  resources() {
    return { instances: this.instances.length, tweens: this.tweens.length, meshes: this.meshes.size, particles: this.particles.live, debris: this.debris.live, decals: this.decals.live, trails: this.trails.live };
  }
}

export { P, D, S };
