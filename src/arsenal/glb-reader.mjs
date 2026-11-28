// Minimal, dependency-free GLB reader for build scripts and tests (Node). It reads the node tree,
// world transforms and uncompressed accessors; it never decodes textures. The browser uses GLTFLoader.
import { Matrix4, Quaternion, Vector3 } from 'three';

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

/** Same transform GLTFLoader applies to node names (PropertyBinding.sanitizeNodeName). */
export const sanitize = (name) => String(name ?? '').replace(/\s/g, '_').replace(/[[\]\.:\/]/g, '');

export function readGLB(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB');
  let offset = 12, json = null, bin = null;
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, true), type = view.getUint32(offset + 4, true);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    offset += 8 + length;
  }
  if (!json) throw new Error('GLB has no JSON chunk');

  const nodes = (json.nodes ?? []).map((node, index) => {
    const local = new Matrix4();
    if (node.matrix) local.fromArray(node.matrix);
    else local.compose(new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
    return { index, name: node.name ?? '', parent: -1, local, world: new Matrix4(), mesh: node.mesh, skin: node.skin, children: node.children ?? [] };
  });
  for (const node of nodes) for (const child of node.children) nodes[child].parent = node.index;
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.filter((n) => n.parent < 0).map((n) => n.index);
  const order = [];
  const visit = (index, parentWorld) => {
    const node = nodes[index];
    node.world.multiplyMatrices(parentWorld, node.local);
    order.push(node);
    for (const child of node.children) visit(child, node.world);
  };
  for (const root of roots) visit(root, new Matrix4());

  function accessor(index) {
    const acc = json.accessors[index];
    const Type = ARRAYS[acc.componentType];
    const size = COMPONENTS[acc.type];
    const out = new Type(acc.count * size);
    if (acc.bufferView === undefined) return out;
    const bv = json.bufferViews[acc.bufferView];
    const start = bin.byteOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = bv.byteStride ?? size * Type.BYTES_PER_ELEMENT;
    const data = new DataView(bin.buffer);
    const getter = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[acc.componentType];
    for (let i = 0; i < acc.count; i++) {
      for (let c = 0; c < size; c++) out[i * size + c] = data[getter](start + i * stride + c * Type.BYTES_PER_ELEMENT, true);
    }
    if (acc.normalized && Type !== Float32Array) {
      const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[acc.componentType];
      return Float32Array.from(out, (v) => Math.max(v / max, -1));
    }
    return out;
  }

  const byName = (name) => order.find((node) => node.name === name || sanitize(node.name) === sanitize(name)) ?? null;
  return { json, bin, nodes: order, all: nodes, byName, accessor };
}

/** World-space position of every vertex of every mesh primitive in the default scene. */
export function worldPositions(glb, { skinned } = {}) {
  const chunks = [];
  for (const node of glb.nodes) {
    if (node.mesh === undefined) continue;
    if (skinned !== undefined && (node.skin !== undefined) !== skinned) continue;
    for (const primitive of glb.json.meshes[node.mesh].primitives) {
      const positions = glb.accessor(primitive.attributes.POSITION);
      const out = new Float32Array(positions.length);
      const v = new Vector3();
      for (let i = 0; i < positions.length; i += 3) {
        v.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(node.world);
        out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
      }
      chunks.push({ node, primitive, positions: out });
    }
  }
  return chunks;
}

/**
 * Rest-pose positions of skinned primitives, skinned on the CPU with the node rest transforms, plus
 * each vertex's joint names and weights. This is the same space a loaded Three.js scene shows before
 * its mixer runs.
 */
export function skinnedRest(glb) {
  const out = [];
  for (const node of glb.nodes) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const skin = glb.json.skins[node.skin];
    const ibm = glb.accessor(skin.inverseBindMatrices);
    const jointNodes = skin.joints.map((j) => glb.all[j]);
    const skinMatrices = jointNodes.map((joint, i) => new Matrix4().multiplyMatrices(joint.world, new Matrix4().fromArray(ibm, i * 16)));
    for (const primitive of glb.json.meshes[node.mesh].primitives) {
      const positions = glb.accessor(primitive.attributes.POSITION);
      const joints = glb.accessor(primitive.attributes.JOINTS_0);
      const weights = glb.accessor(primitive.attributes.WEIGHTS_0);
      const count = positions.length / 3;
      const rest = new Float32Array(positions.length);
      const v = new Vector3(), acc = new Vector3(), tmp = new Vector3();
      for (let i = 0; i < count; i++) {
        v.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
        acc.set(0, 0, 0);
        let total = 0;
        for (let k = 0; k < 4; k++) {
          const w = weights[i * 4 + k];
          if (!w) continue;
          acc.addScaledVector(tmp.copy(v).applyMatrix4(skinMatrices[joints[i * 4 + k]]), w);
          total += w;
        }
        if (total > 0) acc.multiplyScalar(1 / total); else acc.copy(v);
        rest[i * 3] = acc.x; rest[i * 3 + 1] = acc.y; rest[i * 3 + 2] = acc.z;
      }
      out.push({ node, primitive, positions: rest, joints, weights, jointNames: jointNodes.map((j) => j.name) });
    }
  }
  return out;
}
