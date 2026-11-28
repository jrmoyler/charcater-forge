import { AnimationMixer, MathUtils, Vector3 } from 'three';

const SAMPLES = 48;
const smooth = (a, b, x) => {
  const t = MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrap01 = (x) => ((x % 1) + 1) % 1;
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Measure a locomotion clip on its own skeleton: stance-foot ground speed and direction,
 * per-foot contact curves, the phase where the left foot plants and the mean foot offsets.
 * These numbers drive stride-matched playback instead of hand-tuned constants.
 */
export function analyzeGait(scene, clip, feet) {
  const saved = [];
  scene.traverse((node) => { if (node.isBone || node === scene) saved.push([node, node.position.clone(), node.quaternion.clone(), node.scale.clone()]); });
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip).play();
  const left = [], right = [];
  const p = new Vector3();
  scene.updateMatrixWorld(true);
  for (let i = 0; i < SAMPLES; i++) {
    action.time = (i / SAMPLES) * clip.duration;
    mixer.update(0);
    scene.updateMatrixWorld(true);
    left.push(scene.worldToLocal(feet.L.getWorldPosition(p)).clone());
    right.push(scene.worldToLocal(feet.R.getWorldPosition(p)).clone());
  }
  action.stop();
  mixer.uncacheClip(clip);
  mixer.uncacheRoot(scene);
  for (const [node, position, quaternion, scale] of saved) {
    node.position.copy(position); node.quaternion.copy(quaternion); node.scale.copy(scale);
  }
  scene.updateMatrixWorld(true);
  return gaitFromSamples(clip.name, clip.duration, { L: left, R: right });
}

/** Pure part of the analysis so it can be tested on synthetic trajectories. */
export function gaitFromSamples(name, duration, samples) {
  const n = samples.L.length;
  const dt = duration / n;
  const result = { name, duration, contact: {}, mean: {}, plant: {}, lift: {} };
  let vx = 0, vz = 0, count = 0;
  for (const side of ['L', 'R']) {
    const track = samples[side];
    const floor = Math.min(...track.map((q) => q.y));
    const low = track.map((q) => 1 - smooth(floor + 0.03, floor + 0.07, q.y));
    const velocity = track.map((q, i) => {
      const next = track[(i + 1) % n];
      return { x: (next.x - q.x) / dt, z: (next.z - q.z) / dt };
    });
    // Pass 1: the stance direction is where low frames move on balance. Low frames moving
    // the other way are swing scuffs or landing slides, not support.
    let sx = 0, sz = 0;
    for (let i = 0; i < n; i++) { sx += velocity[i].x * low[i]; sz += velocity[i].z * low[i]; }
    const sl = Math.hypot(sx, sz) || 1;
    sx /= sl; sz /= sl;
    const curve = low.map((w, i) => {
      const v = velocity[i], speed = Math.hypot(v.x, v.z);
      const align = speed < 0.05 ? 1 : (v.x * sx + v.z * sz) / speed;
      return w * smooth(-0.2, 0.45, align);
    });
    result.contact[side] = curve;
    result.mean[side] = {
      x: track.reduce((s, q) => s + q.x, 0) / n,
      z: track.reduce((s, q) => s + q.z, 0) / n,
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (curve[i] > 0.6) {
        vx += velocity[i].x * curve[i];
        vz += velocity[i].z * curve[i];
        count += curve[i];
      }
      if (curve[i] <= 0.5 && curve[j] > 0.5 && result.plant[side] === undefined) result.plant[side] = j / n;
      if (curve[i] > 0.5 && curve[j] <= 0.5 && result.lift[side] === undefined) result.lift[side] = j / n;
    }
    result.plant[side] ??= 0;
    result.lift[side] ??= 0.5;
  }
  // The body travels opposite to the stance feet.
  vx = count ? -vx / count : 0;
  vz = count ? -vz / count : 0;
  result.speed = Math.hypot(vx, vz);
  result.direction = result.speed > 1e-4 ? { x: vx / result.speed, z: vz / result.speed } : { x: 0, z: 1 };
  result.stride = result.speed * duration;
  result.cadence = 1 / duration;
  // Authored stance feet accelerate through the support phase (slow after heel strike, fast
  // at push-off). Re-time the cycle so the supporting foot travels at a constant rate:
  // stride matching then holds through the whole stance, not just on average.
  const progress = new Float64Array(n + 1);
  const average = Math.max(1e-4, result.speed) * dt;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let stance = 0, weight = 0;
    for (const side of ['L', 'R']) {
      const c = result.contact[side][i];
      const a = samples[side][i], b = samples[side][j];
      stance += c * Math.max(0, -((b.x - a.x) * result.direction.x + (b.z - a.z) * result.direction.z));
      weight += c;
    }
    const share = Math.min(1, weight);
    const stanceStep = weight > 1e-3 ? stance / weight : average;
    progress[i + 1] = progress[i] + Math.max(average * 0.15, share * stanceStep + (1 - share) * average);
  }
  for (let i = 0; i <= n; i++) progress[i] /= progress[n];
  result.progress = progress;
  return result;
}

/** Clip-normalised time to uniform gait progress, and back. */
export function progressOfTime(gait, time01) {
  const table = gait.progress;
  if (!table) return wrap01(time01);
  const n = table.length - 1;
  const x = wrap01(time01) * n, i = Math.min(n - 1, Math.floor(x));
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}

export function timeOfProgress(gait, progress01) {
  const table = gait.progress;
  if (!table) return wrap01(progress01);
  const n = table.length - 1;
  const p = wrap01(progress01);
  let lo = 0, hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (table[mid] <= p) lo = mid; else hi = mid;
  }
  const span = table[lo + 1] - table[lo] || 1;
  return (lo + (p - table[lo]) / span) / n;
}

/** Contact weight (0 swing .. 1 planted) of one foot at a clip-normalised time. */
export function contactAt(gait, side, time01) {
  const curve = gait.contact[side];
  const x = wrap01(time01) * curve.length;
  const i = Math.floor(x) % curve.length, j = (i + 1) % curve.length;
  return MathUtils.lerp(curve[i], curve[j], x - Math.floor(x));
}

/**
 * Clip time for a shared locomotion phase. Phase 0 is the left-foot plant in every gait,
 * so blended clips put their feet down together. Reversed playback (running backwards
 * with the forward cycle) plants where the forward clip lifts.
 */
export function gaitTime(gait, phase, reversed = false) {
  const anchor = progressOfTime(gait, reversed ? gait.lift.L : gait.plant.L);
  return timeOfProgress(gait, reversed ? anchor - phase : anchor + phase);
}

/**
 * Velocity-driven blend plan. Returns per-gait weights, the shared cadence (cycles per
 * second), the stride warp that makes planted feet match ground speed, the lower-body
 * orientation warp, and whether the fast cycle runs reversed.
 *
 * Gait keys: walk, back, left, right (slow set) and run, sprint (fast set).
 * localVelocity: { forward, lateral } in m/s, lateral > 0 is to the fighter's right.
 */
export function planLocomotion(localVelocity, gaits, { sprint = 0, maxWarp = 1.05, runFrom = 1.7, runTo = 2.05 } = {}) {
  const forward = localVelocity.forward, lateral = localVelocity.lateral;
  const speed = Math.hypot(forward, lateral);
  const heading = Math.atan2(lateral, forward);
  const weights = { walk: 0, back: 0, left: 0, right: 0, run: 0, sprint: 0 };
  if (speed < 1e-4) return { speed: 0, heading: 0, weights, cadence: 0, warp: 0, reversed: false, strideScale: 1, axisAngle: 0 };
  const fast = smooth(runFrom, runTo, speed);
  const fw = (forward / speed) ** 2, sw = (lateral / speed) ** 2;
  const slow = 1 - fast;
  weights.walk = slow * (forward > 0 ? fw : 0);
  weights.back = slow * (forward < 0 ? fw : 0);
  weights.right = slow * (lateral > 0 ? sw : 0);
  weights.left = slow * (lateral < 0 ? sw : 0);
  const reversed = Math.abs(heading) > Math.PI * 0.56;
  const local = reversed ? wrapAngle(heading - Math.PI) : heading;
  const warp = fast * MathUtils.clamp(local, -maxWarp, maxWarp);
  weights.run = fast * (1 - sprint);
  weights.sprint = fast * sprint;

  let stride = 0, cadenceMin = 0, cadenceMax = 0, total = 0;
  for (const [key, weight] of Object.entries(weights)) {
    const gait = gaits[key];
    if (!weight || !gait) continue;
    stride += weight * gait.stride;
    cadenceMin += weight * gait.cadence * 0.6;
    cadenceMax += weight * gait.cadence * 1.6;
    total += weight;
  }
  if (total < 1e-6) return { speed, heading, weights, cadence: 0, warp, reversed, strideScale: 1, axisAngle: heading };
  stride /= total; cadenceMin /= total; cadenceMax /= total;
  const cadence = MathUtils.clamp(speed / stride, cadenceMin, cadenceMax);
  const strideScale = MathUtils.clamp(speed / (stride * cadence), 0.45, 1.8);
  return { speed, heading, weights, cadence, warp, reversed, strideScale, axisAngle: heading };
}

/**
 * Stride warping: redirect and rescale the foot's oscillation about its cycle mean so
 * the stance foot moves backwards at exactly ground speed along the travel direction.
 * offset/mean/axis/travel are {x, z} in world space; returns a new {x, z}.
 */
export function warpStride(offset, mean, clipAxis, travel, scale, out = { x: 0, z: 0 }) {
  const dx = offset.x - mean.x, dz = offset.z - mean.z;
  const along = dx * clipAxis.x + dz * clipAxis.z;
  const px = dx - along * clipAxis.x, pz = dz - along * clipAxis.z;
  out.x = mean.x + px + along * scale * travel.x;
  out.z = mean.z + pz + along * scale * travel.z;
  return out;
}
