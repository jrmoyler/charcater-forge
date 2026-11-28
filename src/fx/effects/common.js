import * as THREE from 'three';
import { P } from '../Particles.js';
import { D } from '../Decals.js';
import * as S from '../Shapes.js';

export { P, D, S, THREE };
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sc = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const flat = (a) => norm([a[0], 0, a[2]]);
export const neg = (a) => [-a[0], -a[1], -a[2]];
export const UP = [0, 1, 0];
export const yawOf = (d) => Math.atan2(d[0], d[2]);

/** The struck surface's outward normal blended with the reflection of the incoming blow. */
export function spray(cue, k = 0.55) {
  const n = norm(cue.normal ?? UP), d = norm(cue.dir ?? [0, 0, 1]);
  const dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
  const r = [d[0] - 2 * dn * n[0], d[1] - 2 * dn * n[1], d[2] - 2 * dn * n[2]];
  return norm([n[0] * (1 - k) + r[0] * k, n[1] * (1 - k) + r[1] * k + 0.15, n[2] * (1 - k) + r[2] * k]);
}

/** A star flare at a point for `dur` seconds. */
export function flareAt(fx, pos, { color = [3, 2.6, 2], size = 0.6, dur = 0.09, spikes = 4, sharp = 30, stretch = 3, rot = null } = {}) {
  const f = S.flare({ color, spikes, sharp, stretch });
  f.position.set(...pos);
  f.material.uniforms.uRot.value = rot ?? Math.random() * Math.PI;
  return fx.timed(f, dur, (m, u) => { m.material.uniforms.uScale.value = size * (1 + u * 0.6); m.material.uniforms.uAlpha.value = Math.pow(1 - u, 1.6); });
}

/** An expanding ring mesh. `normal` orients it (default: lying on the floor). */
export function ringAt(fx, pos, { color = [2, 2, 2], color2 = null, radius = 1, dur = 0.4, width = 0.1, noise = 0.4, normal = UP, ease = 2 } = {}) {
  const r = S.ring({ color, color2, width, noise });
  r.position.set(...pos);
  const n = new THREE.Vector3(...normal).normalize();
  r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  r.scale.setScalar(radius);
  return fx.timed(r, dur, (m, u) => { m.material.uniforms.uU.value = 1 - Math.pow(1 - u, ease); });
}

/** Sustained element motes and shared tints. */
export const tint = (fx, el, base) => (el && el !== 'force' ? fx.style(el).core : base);
export const glowTint = (fx, el, base) => (el && el !== 'force' ? fx.style(el).glow : base);

/** Feet position of a fighter view (floor contact point). */
export function feet(fx, id) {
  const v = fx.fighter(id);
  if (!v) return [0, 0, 0];
  const p = v.group.position;
  return [p.x, 0.02, p.z];
}

export function chest(fx, id, h = 1.2) {
  const v = fx.fighter(id);
  if (!v) return [0, h, 0];
  const b = v.bones.spine2.getWorldPosition(new THREE.Vector3());
  return [b.x, b.y, b.z];
}
