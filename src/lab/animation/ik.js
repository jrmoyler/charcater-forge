import { MathUtils, Quaternion, Vector3 } from 'three';

/**
 * Analytic two-bone IK. Returns the solved joint (knee/elbow) and end (foot/hand)
 * positions for a chain rooted at `root` with fixed segment lengths, bending toward
 * `pole`. Reach is softened near full extension so a straightening knee eases in
 * instead of snapping (the classic IK pop).
 */
export function solveTwoBone(root, upperLength, lowerLength, target, pole, { softness = 0.04 } = {}, out = {}) {
  const joint = out.joint ?? new Vector3();
  const end = out.end ?? new Vector3();
  const axis = new Vector3().subVectors(target, root);
  const reach = axis.length();
  const total = upperLength + lowerLength;
  if (reach < 1e-6) {
    joint.copy(root);
    end.copy(root);
    return { joint, end, reach: 0, stretched: false };
  }
  axis.multiplyScalar(1 / reach);
  const soft = softness * total;
  const hard = total - soft;
  let distance = reach;
  if (soft > 0 && reach > hard) distance = hard + soft * (1 - Math.exp(-(reach - hard) / soft));
  distance = MathUtils.clamp(distance, Math.abs(upperLength - lowerLength) + 1e-4, total - 1e-5);
  const along = (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
  const height = Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2));
  const bend = new Vector3().subVectors(pole, root);
  bend.addScaledVector(axis, -bend.dot(axis));
  if (bend.lengthSq() < 1e-10) bend.set(axis.y, -axis.x, 0).cross(axis);
  bend.normalize();
  joint.copy(root).addScaledVector(axis, along).addScaledVector(bend, height);
  end.copy(root).addScaledVector(axis, distance);
  return { joint, end, reach, stretched: reach > distance + 1e-5 };
}

const delta = new Quaternion(), parentWorld = new Quaternion(), world = new Quaternion();
const from = new Vector3(), to = new Vector3();

/** Rotate `bone` (in world space) so the direction to `childWorld` points at `goalWorld`. */
export function aimBone(bone, originWorld, childWorld, goalWorld, weight = 1) {
  from.subVectors(childWorld, originWorld);
  to.subVectors(goalWorld, originWorld);
  if (from.lengthSq() < 1e-12 || to.lengthSq() < 1e-12) return;
  delta.setFromUnitVectors(from.normalize(), to.normalize());
  bone.getWorldQuaternion(world).premultiply(delta);
  bone.parent.getWorldQuaternion(parentWorld).invert();
  const goal = world.premultiply(parentWorld);
  if (weight >= 1) bone.quaternion.copy(goal);
  else bone.quaternion.slerp(goal, weight);
  bone.updateMatrixWorld(true);
}

/** Rotate a bone about a world-space axis through its own pivot. */
export function rotateWorld(bone, axis, angle) {
  if (Math.abs(angle) < 1e-7) return;
  bone.parent.getWorldQuaternion(parentWorld);
  delta.setFromAxisAngle(axis, angle);
  // local' = parent^-1 * delta * parent * local
  world.copy(parentWorld).invert().multiply(delta).multiply(parentWorld);
  bone.quaternion.premultiply(world);
}

/**
 * Bone-level two-bone IK. Keeps the end bone's world orientation (a planted foot stays
 * flat) and reports how far the target was beyond reach so the pelvis can drop.
 */
export function createTwoBoneIK(upper, lower, end) {
  const root = new Vector3(), knee = new Vector3(), tip = new Vector3(), goal = new Vector3();
  const endWorld = new Quaternion(), endParent = new Quaternion();
  const solved = { joint: new Vector3(), end: new Vector3() };
  const lengths = { upper: 0, lower: 0 };
  function measure() {
    upper.getWorldPosition(root);
    lower.getWorldPosition(knee);
    end.getWorldPosition(tip);
    lengths.upper = root.distanceTo(knee);
    lengths.lower = knee.distanceTo(tip);
  }
  return {
    lengths,
    /** Distance from the chain root to `target` minus the reachable length (positive = overreach). */
    overreach(target) {
      measure();
      return root.distanceTo(target) - (lengths.upper + lengths.lower) * 0.985;
    },
    solve(target, pole, weight = 1, { keepEnd = true, softness = 0.035 } = {}) {
      if (weight <= 1e-4) return 0;
      measure();
      if (keepEnd) end.getWorldQuaternion(endWorld);
      goal.copy(tip).lerp(target, weight);
      solveTwoBone(root, lengths.upper, lengths.lower, goal, pole, { softness }, solved);
      aimBone(upper, root, knee, solved.joint);
      lower.getWorldPosition(knee);
      end.getWorldPosition(tip);
      aimBone(lower, knee, tip, solved.end);
      if (keepEnd) {
        end.parent.getWorldQuaternion(endParent).invert();
        end.quaternion.copy(endWorld.premultiply(endParent));
        end.updateMatrixWorld(true);
      }
      return solved.end.distanceTo(goal);
    },
  };
}
