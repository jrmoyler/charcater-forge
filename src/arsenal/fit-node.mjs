// Node adapters: build fit inputs from raw GLB bytes (used by the fit report and tests).
import { readGLB, skinnedRest, worldPositions } from './glb-reader.mjs';

export function bodyFromGLB(bytes) {
  const glb = readGLB(bytes);
  const chunks = skinnedRest(glb);
  const boneNames = chunks[0].jointNames;
  const total = chunks.reduce((n, c) => n + c.positions.length / 3, 0);
  const points = new Float32Array(total * 3), dominant = new Int32Array(total);
  const joints = new Uint16Array(total * 4), weights = new Float32Array(total * 4);
  let o = 0;
  for (const c of chunks) {
    const n = c.positions.length / 3;
    points.set(c.positions, o * 3);
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let k = 0; k < 4; k++) {
        joints[(o + i) * 4 + k] = c.joints[i * 4 + k];
        weights[(o + i) * 4 + k] = c.weights[i * 4 + k];
        if (c.weights[i * 4 + k] > c.weights[i * 4 + best]) best = k;
      }
      dominant[o + i] = c.joints[i * 4 + best];
    }
    o += n;
  }
  const bones = Object.fromEntries(boneNames.map((name) => [name, glb.byName(name).world.clone()]));
  return { points, dominant, joints, weights, boneNames, bones };
}

export function pieceFromGLB(bytes, bounds) {
  const glb = readGLB(bytes);
  const chunks = worldPositions(glb);
  const total = chunks.reduce((n, c) => n + c.positions.length, 0);
  const points = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { points.set(c.positions, o); o += c.positions.length; }
  return { points, bounds };
}
