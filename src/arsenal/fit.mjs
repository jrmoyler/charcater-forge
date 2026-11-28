// Armor fitting against an Aetherion skinned rig, in the rig's rest (= bind) pose.
// Pure math on plain arrays so the same code runs in the browser (mount.mjs) and in Node
// (fit report and tests). A fit returns a piece-local → rig-scene-local matrix plus measured
// metrics; pieces that would need forcing are flagged instead of being stretched further.
import { Matrix4, Vector3 } from 'three';
import { ARMOR_SLOTS } from './registry.mjs';

const RECIPES = {
  helmet: { scaleBy: 'xz', align: 'top', margin: 1.12, pad: 0.014, maxScale: 1.45 },
  mask: { scaleBy: 'x', align: 'front', margin: 1.05, maxScale: 1.45 },
  chest: { scaleBy: 'xz-torso', align: 'hips-origin', margin: 1.1 },
  belt: { scaleBy: 'xz', align: 'band', margin: 1.07 },
  legs: { scaleBy: 'xyz', align: 'bottom', margin: 1.1 },
  robe: { scaleBy: 'body', align: 'neck', margin: 1, gapLimit: 0.16 },
  cloak: { scaleBy: 'body', align: 'neck', margin: 1, gapLimit: 0.18, back: true },
  shoulder: { scaleBy: 'xz', align: 'top', margin: 1.18, maxScale: 1.5 },
  arm: { scaleBy: 'xz', align: 'center', margin: 1.14, maxScale: 1.4 },
  glove: { scaleBy: 'y', align: 'center', margin: 1.04, maxScale: 1.4 },
  boot: { scaleBy: 'z', align: 'bottom', margin: 1.08, maxScale: 1.45 },
  accessory: { scaleBy: 'body', align: 'front', margin: 1, noClip: true },
};
export const LIMITS = Object.freeze({ clip: 0.06, clipCells: 0.05, anisotropy: 1.45, scaleMin: 0.55, scaleMax: 1.9, gap: 0.08, minRegion: 40, maxInflate: 1.32 });
const AUTHORED_NECK = 1.5; // neck height of the generic human the pack's garments were authored around

const percentile = (values, q) => {
  if (!values.length) return 0;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
};

function boxOf(points, count, q = 0) {
  const axes = [[], [], []];
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) axes[k].push(points[i * 3 + k]);
  return {
    min: axes.map((a) => (q ? percentile(a, q) : Math.min(...a))),
    max: axes.map((a) => (q ? percentile(a, 1 - q) : Math.max(...a))),
  };
}
const sizeOf = (box) => box.max.map((v, i) => v - box.min[i]);
const centerOf = (box) => box.max.map((v, i) => (v + box.min[i]) / 2);

/**
 * Body description: { points: Float32Array (scene-local rest), dominant: Int32Array (bone index),
 * boneNames: string[], joints, weights (4 per vertex, bone indices into boneNames), bones:
 * { [name]: Matrix4 (scene-local rest world) } }.
 */
export function boneIndexMap(body) {
  return new Map(body.boneNames.map((name, index) => [name, index]));
}

const sided = (name, side) => (['upperarm', 'forearm', 'hand', 'foot', 'toe', 'shin', 'thigh', 'shoulder'].includes(name) ? `${name}.${side}` : name);
const position = (matrix) => new Vector3().setFromMatrixPosition(matrix);

function frameFor(slotName, body, side) {
  const up = new Vector3(0, 1, 0);
  const basis = new Matrix4();
  const bone = (name) => body.bones[sided(name, side)];
  if (slotName === 'arm' || slotName === 'glove' || slotName === 'shoulder') {
    const from = position(bone(slotName === 'shoulder' ? 'upperarm' : slotName === 'arm' ? 'forearm' : 'hand'));
    const to = slotName === 'glove'
      ? from.clone().add(new Vector3().setFromMatrixColumn(bone('hand'), 1).normalize().multiplyScalar(0.1))
      : position(bone(slotName === 'shoulder' ? 'forearm' : 'hand'));
    const along = to.clone().sub(from).normalize();
    let y;
    if (slotName === 'arm') y = along;
    else if (slotName === 'glove') y = along.clone().negate();
    else {
      // Pauldron: cap axis halfway between world up and the arm's outward normal.
      const outward = new Vector3(-along.y, along.x, 0).multiplyScalar(Math.sign(along.x) || 1);
      if (outward.y < 0) outward.negate();
      y = up.clone().add(outward).normalize();
    }
    const z = new Vector3(0, 0, 1).addScaledVector(y, -y.z).normalize();
    const x = new Vector3().crossVectors(y, z).normalize();
    basis.makeBasis(x, y, z);
  }
  return basis; // rotation only; origin is chosen by the fit
}

function regionMask(slotName, slot, body, side) {
  const names = new Set(slot.region.map((name) => sided(name, side)));
  if (slotName === 'shoulder') names.add(`shoulder.${side}`);
  const index = boneIndexMap(body);
  const wanted = new Set([...names].map((n) => index.get(n)).filter((i) => i !== undefined));
  const mask = new Uint8Array(body.dominant.length);
  const hips = position(body.bones.hips);
  const neck = position(body.bones.neck);
  const scale = neck.y / AUTHORED_NECK;
  const ankle = body.bones[`foot.${side}`] ? position(body.bones[`foot.${side}`]) : null;
  const upperarm = body.bones[`upperarm.${side}`] ? position(body.bones[`upperarm.${side}`]) : null;
  const forearm = body.bones[`forearm.${side}`] ? position(body.bones[`forearm.${side}`]) : null;
  for (let i = 0; i < mask.length; i++) {
    if (!wanted.has(body.dominant[i])) continue;
    const y = body.points[i * 3 + 1];
    if (slotName === 'belt' && Math.abs(y - hips.y) > 0.075 * scale) continue;
    if (slotName === 'boot' && y > ankle.y + 0.24 * scale) continue;
    if (slotName === 'shoulder' && upperarm && forearm) {
      const p = new Vector3(body.points[i * 3], y, body.points[i * 3 + 2]);
      const axis = forearm.clone().sub(upperarm);
      if (p.sub(upperarm).dot(axis) / axis.lengthSq() > 0.45) continue;
    }
    mask[i] = 1;
  }
  return mask;
}

function gather(points, mask, transform) {
  const out = [];
  const v = new Vector3();
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    v.set(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]).applyMatrix4(transform);
    out.push(v.x, v.y, v.z);
  }
  return Float32Array.from(out);
}

function sliceWidths(points) {
  const slices = new Map();
  for (let i = 0; i < points.length; i += 3) {
    const k = Math.floor(points[i + 1] / 0.04);
    if (!slices.has(k)) slices.set(k, [[], []]);
    slices.get(k)[0].push(points[i]);
    slices.get(k)[1].push(points[i + 2]);
  }
  const widths = [...slices.values()].filter(([x]) => x.length >= 12)
    .map(([x, z]) => [percentile(x, 0.97) - percentile(x, 0.03), percentile(z, 0.97) - percentile(z, 0.03)]);
  if (widths.length < 3) return null;
  return [percentile(widths.map((w) => w[0]), 0.6), percentile(widths.map((w) => w[1]), 0.6)];
}

const SLICE = 0.025, SECTORS = 16;
const CLIP_TOLERANCE = 0.01; // about one plate / cloth thickness
/** Shell clearance: per height slice and angular sector, compare body radius to the piece's outer radius. */
export function clearance(bodyPts, piecePts, { split = false } = {}) {
  const cells = new Map();
  const key = (s, side, slice, sector) => `${s}|${side}|${slice}|${sector}`;
  const centers = new Map();
  const sideOf = (x) => (split ? (x < 0 ? 0 : 1) : 0);
  for (let i = 0; i < piecePts.length; i += 3) {
    const side = sideOf(piecePts[i]);
    const slice = Math.floor(piecePts[i + 1] / SLICE);
    const c = centers.get(`${side}|${slice}`) ?? [0, 0, 0];
    c[0] += piecePts[i]; c[1] += piecePts[i + 2]; c[2]++;
    centers.set(`${side}|${slice}`, c);
  }
  for (let i = 0; i < piecePts.length; i += 3) {
    const side = sideOf(piecePts[i]);
    const slice = Math.floor(piecePts[i + 1] / SLICE);
    const c = centers.get(`${side}|${slice}`);
    const dx = piecePts[i] - c[0] / c[2], dz = piecePts[i + 2] - c[1] / c[2];
    const sector = Math.floor(((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
    const k = key('p', side, slice, sector);
    cells.set(k, Math.max(cells.get(k) ?? 0, Math.hypot(dx, dz)));
  }
  let tested = 0, clipped = 0;
  const bodyMax = new Map();
  for (let i = 0; i < bodyPts.length; i += 3) {
    const side = sideOf(bodyPts[i]);
    const slice = Math.floor(bodyPts[i + 1] / SLICE);
    const c = centers.get(`${side}|${slice}`);
    if (!c) continue;
    const dx = bodyPts[i] - c[0] / c[2], dz = bodyPts[i + 2] - c[1] / c[2];
    const sector = Math.floor(((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
    const shell = cells.get(key('p', side, slice, sector));
    if (shell === undefined) continue; // open side of the piece (cloak front, mask back)
    const r = Math.hypot(dx, dz);
    tested++;
    if (r > shell + CLIP_TOLERANCE) clipped++;
    const k = key('b', side, slice, sector);
    bodyMax.set(k, Math.max(bodyMax.get(k) ?? 0, r));
  }
  let gapSum = 0, gapCount = 0, clippedCells = 0;
  for (const [k, r] of bodyMax) {
    const shell = cells.get(`p${k.slice(1)}`);
    gapSum += Math.max(0, shell - r);
    gapCount++;
    if (r > shell + CLIP_TOLERANCE) clippedCells++;
  }
  // clipCells: share of covered (height, direction) cells where the body breaks the shell. Unlike
  // the vertex share it is not diluted by dense geometry elsewhere, so a whole clipping front shows.
  return { tested, clipFraction: tested ? clipped / tested : 0, clipCells: gapCount ? clippedCells / gapCount : 0, meanGap: gapCount ? gapSum / gapCount : 0 };
}

/**
 * Fit one armor piece (one side for paired slots). `piece.points` are piece-local positions.
 * Returns { side, matrix: number[16], scale, metrics, ok, issues, bone, skinBones }.
 */
export function fitArmor(slotName, body, piece, side = 'L') {
  const slot = ARMOR_SLOTS[slotName];
  const recipe = RECIPES[slotName];
  if (!slot || !recipe) throw new Error(`Unknown armor slot ${slotName}`);
  const rotation = frameFor(slotName, body, side);
  const toFrame = rotation.clone().invert();
  const mask = regionMask(slotName, slot, body, side);
  const region = gather(body.points, mask, toFrame);
  const count = region.length / 3;
  const issues = [];
  const neckY = position(body.bones.neck).y;
  const bodyScale = neckY / AUTHORED_NECK;
  if (count < LIMITS.minRegion) {
    return { slot: slotName, side, ok: false, issues: ['no-region'], matrix: null, scale: [0, 0, 0], metrics: { regionVertices: count } };
  }
  const rBox = boxOf(region, count, 0.03);
  const rSize = sizeOf(rBox), rCenter = centerOf(rBox);
  // Widths from the median height slice, so shoulder pads, sleeves and props at one height do not
  // set the size of a whole torso or limb piece.
  const sliced = sliceWidths(region);
  if (sliced) { rSize[0] = Math.min(rSize[0], sliced[0]); rSize[2] = Math.min(rSize[2], sliced[1]); }

  // Paired pieces are authored for the left side; the right side is a mirror across X.
  const mirror = slot.paired && side !== slot.authoredSide ? -1 : 1;
  const pBox = piece.bounds;
  const pSize = sizeOf(pBox), pCenter = centerOf(pBox);
  const m = recipe.margin;
  const neckFrame = position(body.bones.neck).applyMatrix4(toFrame);
  const hipsFrame = position(body.bones.hips).applyMatrix4(toFrame);
  let s;
  switch (recipe.scaleBy) {
    case 'xz': { const k = Math.max(rSize[0] * m / pSize[0], rSize[2] * m / pSize[2]); s = [k, k, k]; break; }
    case 'x': { const k = rSize[0] * m / pSize[0]; s = [k, k, k]; break; }
    case 'z': { const k = rSize[2] * m / pSize[2]; s = [k, k, k]; break; }
    case 'y': { const k = rSize[1] * m / pSize[1]; s = [k, k, k]; break; }
    case 'xyz': s = [rSize[0] * m / pSize[0], rSize[1] / pSize[1], rSize[2] * m / pSize[2]]; break;
    // The pack's cuirasses are authored with their origin at the hip joint and their top at the neck.
    case 'xz-torso': s = [rSize[0] * m / pSize[0], (neckFrame.y - hipsFrame.y) / pBox.max[1], rSize[2] * m / pSize[2]]; break;
    default: s = [bodyScale, bodyScale, bodyScale];
  }
  // Keep proportions believable: limit stretch between axes before measuring clearance.
  const meanXZ = (s[0] + s[2]) / 2;
  s[1] = Math.min(Math.max(s[1], meanXZ / 1.3), meanXZ * 1.3);

  function place(scale) {
    const t = [rCenter[0] - pCenter[0] * scale[0] * mirror, 0, rCenter[2] - pCenter[2] * scale[2]];
    switch (recipe.align) {
      case 'top': t[1] = rBox.max[1] + (recipe.pad ?? 0) - pBox.max[1] * scale[1]; break;
      case 'bottom': t[1] = rBox.min[1] - pBox.min[1] * scale[1]; break;
      case 'band': t[1] = hipsFrame.y - pCenter[1] * scale[1]; break;
      case 'hips-origin': t[1] = hipsFrame.y; break;
      case 'neck': t[1] = neckFrame.y + 0.03 * bodyScale - pBox.max[1] * scale[1]; break;
      case 'front':
        t[1] = slotName === 'mask' ? rBox.min[1] + 0.42 * rSize[1] - pCenter[1] * scale[1] : rBox.max[1] - 0.12 * bodyScale - pBox.max[1] * scale[1];
        t[2] = rBox.max[2] + 0.008 - pBox.max[2] * scale[2] + (slotName === 'mask' ? 0 : 0.012);
        break;
      default: t[1] = rCenter[1] - pCenter[1] * scale[1];
    }
    if (recipe.back) t[2] = rCenter[2] - pCenter[2] * scale[2] - 0.02 * bodyScale;
    const local = new Matrix4().makeScale(scale[0] * mirror, scale[1], scale[2]).setPosition(...t);
    return new Matrix4().multiplyMatrices(rotation, local);
  }
  function transformPiece(matrix) {
    const out = new Float32Array(piece.points.length);
    const v = new Vector3();
    const intoFrame = new Matrix4().multiplyMatrices(toFrame, matrix);
    for (let i = 0; i < piece.points.length; i += 3) {
      v.set(piece.points[i], piece.points[i + 1], piece.points[i + 2]).applyMatrix4(intoFrame);
      out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
    }
    return out;
  }

  let matrix = place(s);
  let metrics = recipe.noClip ? { tested: 0, clipFraction: 0, clipCells: 0, meanGap: 0 } : clearance(region, transformPiece(matrix), { split: Boolean(slot.split) });
  // Grow the piece uniformly until the body clears the shell; keep the smallest growth that gets
  // within 1% of the best clearance found, so pieces that cannot clear are not inflated for nothing.
  const trials = [{ inflate: 1, matrix, metrics }];
  const worse = (m) => Math.max(m.clipFraction, m.clipCells);
  for (let inflate = 1.04; !recipe.noClip && worse(metrics) > 0.03 && inflate <= LIMITS.maxInflate + 1e-9; inflate += 0.04) {
    matrix = place(s.map((v) => v * inflate));
    metrics = clearance(region, transformPiece(matrix), { split: Boolean(slot.split) });
    trials.push({ inflate, matrix, metrics });
  }
  const best = Math.min(...trials.map((t) => worse(t.metrics)));
  const chosen = trials.find((t) => worse(t.metrics) <= best + 0.01);
  ({ matrix, metrics } = chosen);
  const inflate = chosen.inflate;
  const scale = s.map((v) => v * inflate);
  const anisotropy = Math.max(...scale) / Math.min(...scale);
  if (metrics.clipFraction > LIMITS.clip || metrics.clipCells > LIMITS.clipCells) issues.push('clipping');
  if (recipe.maxScale && Math.max(...scale) > recipe.maxScale * bodyScale) issues.push('oversized');
  if (anisotropy > LIMITS.anisotropy) issues.push('distorted');
  if (Math.min(...scale) < LIMITS.scaleMin * bodyScale || Math.max(...scale) > LIMITS.scaleMax * bodyScale) issues.push('scale-out-of-range');
  if (metrics.meanGap > (recipe.gapLimit ?? LIMITS.gap)) issues.push('floating');
  const bone = slot.mode === 'rigid' ? sided(slot.bone, side) : null;
  const skinBones = slot.mode === 'skin' ? slot.skin.map((name) => sided(name, side)) : [bone];
  return {
    slot: slotName, side: slot.paired ? side : null, ok: issues.length === 0, issues,
    matrix: matrix.toArray().map((v) => Math.round(v * 1e5) / 1e5), scale: scale.map((v) => Math.round(v * 1e3) / 1e3),
    metrics: {
      regionVertices: count, tested: metrics.tested, clipFraction: Math.round(metrics.clipFraction * 1e3) / 1e3, clipCells: Math.round(metrics.clipCells * 1e3) / 1e3,
      meanGap: Math.round(metrics.meanGap * 1e4) / 1e4, anisotropy: Math.round(anisotropy * 1e3) / 1e3, inflate: Math.round(inflate * 100) / 100,
    },
    bone, skinBones, mode: slot.mode,
  };
}

/** Sides a slot is worn on. */
export const sidesFor = (slotName) => (ARMOR_SLOTS[slotName].paired ? ['L', 'R'] : ['C']);

/**
 * Proximity weight transfer: each target vertex takes the inverse-distance blend of the skin
 * weights of its nearest allowed body vertices, keeping the strongest four bones.
 */
export function transferWeights(body, allowedBones, targetPoints, k = 6) {
  const index = boneIndexMap(body);
  const allowed = new Set(allowedBones.map((n) => index.get(n)).filter((i) => i !== undefined));
  const cell = 0.04;
  const grid = new Map();
  const hash = (x, y, z) => `${x},${y},${z}`;
  for (let i = 0; i < body.dominant.length; i++) {
    if (!allowed.has(body.dominant[i])) continue;
    const h = hash(Math.floor(body.points[i * 3] / cell), Math.floor(body.points[i * 3 + 1] / cell), Math.floor(body.points[i * 3 + 2] / cell));
    if (!grid.has(h)) grid.set(h, []);
    grid.get(h).push(i);
  }
  const n = targetPoints.length / 3;
  const joints = new Uint16Array(n * 4), weights = new Float32Array(n * 4);
  const fallback = [...allowed][0] ?? 0;
  const near = [];
  for (let t = 0; t < n; t++) {
    const x = targetPoints[t * 3], y = targetPoints[t * 3 + 1], z = targetPoints[t * 3 + 2];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    near.length = 0;
    for (let ring = 0; ring < 8 && near.length < k; ring++) {
      for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) for (let dz = -ring; dz <= ring; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== ring) continue;
        const bucket = grid.get(hash(cx + dx, cy + dy, cz + dz));
        if (!bucket) continue;
        for (const i of bucket) {
          const d = Math.hypot(body.points[i * 3] - x, body.points[i * 3 + 1] - y, body.points[i * 3 + 2] - z);
          near.push([d, i]);
        }
      }
    }
    const blend = new Map();
    if (!near.length) blend.set(fallback, 1);
    near.sort((a, b) => a[0] - b[0]);
    for (const [d, i] of near.slice(0, k)) {
      const w = 1 / (d + 0.01);
      for (let j = 0; j < 4; j++) {
        const bw = body.weights[i * 4 + j];
        if (bw <= 0) continue;
        const b = body.joints[i * 4 + j];
        if (!allowed.has(b)) continue;
        blend.set(b, (blend.get(b) ?? 0) + w * bw);
      }
    }
    if (!blend.size) blend.set(body.dominant[near[0]?.[1]] ?? fallback, 1);
    const top = [...blend].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((sum, [, w]) => sum + w, 0);
    top.forEach(([b, w], j) => { joints[t * 4 + j] = b; weights[t * 4 + j] = w / total; });
  }
  return { joints, weights };
}
