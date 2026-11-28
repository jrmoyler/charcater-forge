import { AnimationClip, Quaternion, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three';

/**
 * The Aetherion clips are authored at 10-14 keys per second with linear interpolation.
 * Played back as-is, every joint moves at constant velocity between poses and changes
 * direction instantly at each key: the stop-motion puppet read. Resampling through a
 * centripetal-free uniform Catmull-Rom spline restores slow-in/slow-out and arcs while
 * passing exactly through every authored key, so contact poses and gameplay timing
 * stay where the animator put them.
 */
export function resampleClip(clip, { fps = 60, loop = false, name = clip.name } = {}) {
  const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times = new Float32Array(frames);
  for (let i = 0; i < frames; i++) times[i] = Math.min(clip.duration, (i / (frames - 1)) * clip.duration);
  const tracks = clip.tracks.map((track) => {
    const size = track.getValueSize();
    const quaternion = track instanceof QuaternionKeyframeTrack;
    const keys = track.times.length;
    if (keys < 2) return track.clone();
    const values = quaternion ? alignedQuaternions(track.values, keys) : track.values;
    const out = new Float32Array(frames * size);
    const scratch = new Float64Array(size);
    for (let f = 0; f < frames; f++) {
      sampleCatmull(track.times, values, size, keys, times[f], clip.duration, loop, scratch);
      if (quaternion) normalize(scratch);
      out.set(scratch, f * size);
    }
    const Type = quaternion ? QuaternionKeyframeTrack : track.constructor === VectorKeyframeTrack ? VectorKeyframeTrack : track.constructor;
    return new Type(track.name, times, out);
  });
  return new AnimationClip(name, clip.duration, tracks, clip.blendMode);
}

function alignedQuaternions(source, keys) {
  // Keep each key in the hemisphere of its predecessor so the spline takes the short way.
  const values = Float64Array.from(source);
  for (let k = 1; k < keys; k++) {
    const a = (k - 1) * 4, b = k * 4;
    const dot = values[a] * values[b] + values[a + 1] * values[b + 1] + values[a + 2] * values[b + 2] + values[a + 3] * values[b + 3];
    if (dot < 0) for (let c = 0; c < 4; c++) values[b + c] = -values[b + c];
  }
  return values;
}

function normalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  for (let c = 0; c < 4; c++) q[c] /= l;
}

function keyAt(values, size, index, component) {
  return values[index * size + component];
}

function sampleCatmull(times, values, size, keys, t, duration, loop, out) {
  let i = 0;
  while (i < keys - 2 && times[i + 1] <= t) i++;
  const t0 = times[i], t1 = times[i + 1];
  const span = Math.max(1e-6, t1 - t0);
  const u = Math.min(1, Math.max(0, (t - t0) / span));
  const prev = i > 0 ? i - 1 : loop ? keys - 2 : 0;
  const next = i + 2 < keys ? i + 2 : loop ? 1 : keys - 1;
  // Non-uniform key spacing: scale tangents by neighbouring interval lengths.
  const tPrev = i > 0 ? times[i - 1] : loop ? times[keys - 2] - duration : t0 - span;
  const tNext = i + 2 < keys ? times[i + 2] : loop ? times[1] + duration : t1 + span;
  const u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  const sameStart = prev === i, sameEnd = next === i + 1;
  for (let c = 0; c < size; c++) {
    const p0 = keyAt(values, size, prev, c), p1 = keyAt(values, size, i, c);
    const p2 = keyAt(values, size, i + 1, c), p3 = keyAt(values, size, next, c);
    let m1 = sameStart ? 0 : (p2 - p0) / Math.max(1e-6, t1 - tPrev) * span;
    let m2 = sameEnd ? 0 : (p3 - p1) / Math.max(1e-6, tNext - t0) * span;
    // Clamp tangents on held poses so a deliberate hold never overshoots.
    if ((p1 - p0) * (p2 - p1) <= 0) m1 *= 0.35;
    if ((p2 - p1) * (p3 - p2) <= 0) m2 *= 0.35;
    out[c] = h00 * p1 + h10 * m1 + h01 * p2 + h11 * m2;
  }
}

const scratchQ = new Quaternion();
/** Peak per-sample change in angular speed: large where motion ticks at a linear key. */
export function angularRoughness(track, samples = 120, duration = track.times[track.times.length - 1]) {
  const interpolant = track.createInterpolant();
  const qs = [];
  for (let i = 0; i <= samples; i++) {
    const v = interpolant.evaluate((i / samples) * duration);
    qs.push(scratchQ.fromArray(v).clone());
  }
  let peak = 0;
  for (let i = 1; i < qs.length - 1; i++) {
    const a = qs[i - 1].angleTo(qs[i]), b = qs[i].angleTo(qs[i + 1]);
    peak = Math.max(peak, Math.abs(b - a));
  }
  return peak;
}
