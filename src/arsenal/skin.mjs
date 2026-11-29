import { transferWeights } from './fit.mjs';

/** Bind rigid pieces and the anchored sections of flexible garments in rig rest space. */
export function armorSkin(body, fit, points) {
  if (fit.mode === 'rigid') {
    const count = points.length / 3;
    const joints = new Uint16Array(count * 4), weights = new Float32Array(count * 4);
    const bone = body.boneNames.indexOf(fit.bone);
    for (let i = 0; i < count; i++) {
      joints[i * 4] = bone;
      weights[i * 4] = 1;
    }
    return { joints, weights };
  }

  // Waistbands bridge the pelvis and lower spine. A hip pouch should not follow
  // the neighboring thigh when the fighter runs or crouches.
  const allowed = fit.slot === 'belt' ? ['hips', 'spine'] : fit.skinBones;
  const skin = transferWeights(body, allowed, points);
  if (fit.slot === 'cloak') anchorCapeHem(body, points, skin);
  return skin;
}

function anchorCapeHem(body, points, { joints, weights }) {
  const pelvis = body.boneNames.indexOf('hips');
  const spine = body.boneNames.indexOf('spine');
  const waist = body.bones.hips.elements[13];
  const blendHeight = 0.42 * (body.bones.neck.elements[13] - waist);
  for (let i = 0; i < points.length / 3; i++) {
    // Preserve shoulder attachment. Below the waist, fall toward a pelvis anchor
    // so the free hem doesn't inherit sharp shoulder twists during a cast.
    const t = Math.min(1, Math.max(0, (waist + blendHeight - points[3 * i + 1]) / (2 * blendHeight)));
    const anchor = t * t * (3 - 2 * t);
    if (!anchor) continue;
    const blend = new Map([[pelvis, anchor * 0.85], [spine, anchor * 0.15]]);
    for (let j = 0; j < 4; j++) {
      const bone = joints[i * 4 + j];
      blend.set(bone, (blend.get(bone) ?? 0) + weights[i * 4 + j] * (1 - anchor));
    }
    const top = [...blend].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 4);
    const total = top.reduce((sum, [, weight]) => sum + weight, 0);
    top.forEach(([joint, weight], j) => {
      joints[i * 4 + j] = joint;
      weights[i * 4 + j] = weight / total;
    });
  }
}
