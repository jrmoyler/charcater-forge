import {
  BoxGeometry, CylinderGeometry, Group, MathUtils, Mesh, MeshStandardMaterial, Object3D,
  OctahedronGeometry, Quaternion, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const smoothstep = (from, to, value) => {
  const t = MathUtils.clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

export const pulse = (start, rise, fall, end, t) =>
  smoothstep(start, rise, t) * (1 - smoothstep(fall, end, t));

/** Point a two-bone limb at a world-space target while keeping elbow or knee clearance. */
export function limbTarget(upper, lower, end) {
  const origin = new Vector3(), joint = new Vector3(), endpoint = new Vector3();
  const axis = new Vector3(), bend = new Vector3(), goalJoint = new Vector3(), goalEnd = new Vector3();
  const current = new Vector3(), desired = new Vector3();
  const delta = new Quaternion(), parent = new Quaternion(), world = new Quaternion();

  function turn(bone, childPosition, goal, position, weight) {
    current.copy(childPosition).sub(position).normalize();
    desired.copy(goal).sub(position).normalize();
    delta.setFromUnitVectors(current, desired);
    bone.getWorldQuaternion(world).premultiply(delta);
    bone.parent.getWorldQuaternion(parent).invert();
    bone.quaternion.slerp(world.premultiply(parent), weight);
  }

  return (target, pole, weight = 1) => {
    upper.getWorldPosition(origin);
    lower.getWorldPosition(joint);
    end.getWorldPosition(endpoint);
    const upperLength = origin.distanceTo(joint), lowerLength = joint.distanceTo(endpoint);
    axis.copy(target).sub(origin);
    const reach = axis.length();
    if (reach < 1e-5 || weight < 1e-4) return;
    axis.multiplyScalar(1 / reach);
    const distance = MathUtils.clamp(reach, Math.abs(upperLength - lowerLength) + 0.001, upperLength + lowerLength - 0.001);
    const projection = (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
    bend.copy(pole).sub(origin);
    bend.addScaledVector(axis, -bend.dot(axis));
    if (bend.lengthSq() < 1e-5) {
      bend.copy(joint).sub(origin);
      bend.addScaledVector(axis, -bend.dot(axis));
    }
    if (bend.lengthSq() < 1e-5) return;
    bend.normalize();
    goalJoint.copy(origin).addScaledVector(axis, projection).addScaledVector(bend, Math.sqrt(Math.max(0, upperLength ** 2 - projection ** 2)));
    goalEnd.copy(origin).addScaledVector(axis, distance);
    turn(upper, joint, goalJoint, origin, weight);
    lower.getWorldPosition(joint);
    end.getWorldPosition(endpoint);
    turn(lower, endpoint, goalEnd, joint, weight);
  };
}

/** The left-hand aether projector shares its rendered muzzle with the effect system. */
export function buildProjector(color) {
  const handle = new Group();
  handle.name = 'Aether projector';
  const shell = new Group();
  handle.add(shell);
  const muzzle = new Group();
  muzzle.name = 'Projector muzzle';
  muzzle.position.set(0, 0.065, 0.34);
  shell.add(muzzle);
  const casing = new MeshStandardMaterial({ color: 0x263742, roughness: 0.4, metalness: 0.7 });
  const edge = new MeshStandardMaterial({ color: 0x979a81, roughness: 0.3, metalness: 0.76 });
  const grip = new MeshStandardMaterial({ color: 0x18232c, roughness: 0.78, metalness: 0.15 });
  const crystalMaterial = new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.3, roughness: 0.28 });
  const staticPieces = new Map();
  function piece(geometry, material, x, y, z) {
    const transform = new Object3D();
    transform.position.set(x, y, z);
    if (!staticPieces.has(material)) staticPieces.set(material, []);
    staticPieces.get(material).push({ geometry, transform });
    return transform;
  }
  piece(new BoxGeometry(0.085, 0.127, 0.072), grip, 0, -0.039, 0.007).rotation.x = -0.24;
  piece(new BoxGeometry(0.119, 0.085, 0.218), casing, 0, 0.058, 0.084);
  piece(new BoxGeometry(0.123, 0.045, 0.069), edge, 0, 0.095, 0.007);
  for (const side of [-1, 1]) {
    piece(new BoxGeometry(0.026, 0.065, 0.224), edge, side * 0.053, 0.068, 0.207);
    piece(new BoxGeometry(0.012, 0.026, 0.142), crystalMaterial, side * 0.068, 0.063, 0.151);
    piece(new BoxGeometry(0.047, 0.04, 0.024), casing, side * 0.043, 0.117, 0.259).rotation.z = side * -0.34;
  }
  const nozzle = piece(new CylinderGeometry(0.045, 0.058, 0.036, 6), edge, 0, 0.063, 0.313);
  nozzle.rotation.x = Math.PI / 2;
  piece(new CylinderGeometry(0.027, 0.027, 0.012, 6), crystalMaterial, 0, 0.065, 0.334).rotation.x = Math.PI / 2;
  for (const [material, parts] of staticPieces) {
    const geometries = parts.map(({ geometry, transform }) => {
      transform.updateMatrix();
      return geometry.applyMatrix4(transform.matrix);
    });
    const mesh = new Mesh(mergeGeometries(geometries), material);
    mesh.castShadow = true;
    shell.add(mesh);
    for (const geometry of geometries) geometry.dispose();
  }
  const core = new Mesh(new OctahedronGeometry(0.066), crystalMaterial);
  core.position.set(0, 0.113, 0.114);
  core.scale.set(0.64, 0.56, 1.5);
  shell.add(core);
  return { handle, shell, muzzle, core, crystalMaterial };
}
