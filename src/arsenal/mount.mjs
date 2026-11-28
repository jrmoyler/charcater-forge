// [arsenal] Equip Arsenal Forge weapons, armor, attachments and PBR material swaps on Aetherion
// fighters without editing src/lab/fighter.js.
//
// Interfaces for the coordinator and the animation / combat agents:
//   loadArmedFighter(definition, loadout)   → fighter view from mountFighter + view.arsenal
//   prepareWeapon(entry, gltf)              → weapon {scene} in the katana grip convention
//   equipArmor(bodyScene, piece, gltf, opt) → fit + bind one armor piece in bind pose
//   mountOffHandWeapon(view, entry, gltf)   → bracer / shoulder rigs moved off the swing pivot
//   attachTo(weaponFrame, weapon, attachment, gltf), applyMaterial(object, material)
// Contact stays on the existing path: view.edges() returns this weapon's edge.base / edge.tip,
// which Duel.sampleBlade samples at 30 Hz before UCSM commits any hit.
import {
  BufferAttribute, Group, Matrix3, Matrix4, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, SkinnedMesh,
  TextureLoader, Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ARMOR_SLOTS, LEGACY_WEAPONS, assetURL, lodForDistance, resolve } from './registry.mjs';
import { fitSides, transferWeights } from './fit.mjs';

const BASE = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
const loader = new GLTFLoader();
const cache = new Map();
/** Arsenal's 18 combat classes → the 10 animation sets in src/lab/animation (unknown → blade). */
export const ANIMATION_CLASS = Object.freeze({
  blade: 'blade', 'heavy-blade': 'heavy-blade', dagger: 'blade', dual: 'dual', polearm: 'polearm',
  blunt: 'blunt', 'heavy-blunt': 'blunt', fist: 'blade', flexible: 'blade', thrown: 'blade',
  bow: 'bow', crossbow: 'crossbow', firearm: 'firearm', 'heavy-firearm': 'firearm',
  focus: 'focus', channel: 'focus', shield: 'shield', deployable: 'blade',
});
export const animationClassOf = (weaponClass) => ANIMATION_CLASS[weaponClass] ?? 'blade';

/** Load a pack GLB once per URL; callers receive an independent clone of the scene. */
export function loadPackGLB(entry, level = 0) {
  const url = assetURL(entry, level, BASE);
  if (!cache.has(url)) cache.set(url, loader.loadAsync(url));
  return cache.get(url).then((gltf) => ({ ...gltf, scene: gltf.scene.clone(true) }));
}

const canonicalBones = ['root', 'hips', 'spine', 'spine1', 'spine2', 'neck', 'head', 'shoulder.L', 'upperarm.L', 'forearm.L', 'hand.L',
  'shoulder.R', 'upperarm.R', 'forearm.R', 'hand.R', 'thigh.L', 'shin.L', 'foot.L', 'toe.L', 'thigh.R', 'shin.R', 'foot.R', 'toe.R'];
const dotted = new Map(canonicalBones.map((name) => [name.replace('.', ''), name]));
const boneName = (bone) => bone.userData?.name ?? dotted.get(bone.name) ?? bone.name;

/** Fit input for a loaded rig, in body-scene-local rest space (call before the mixer runs). */
export function bodyFromScene(scene) {
  scene.updateMatrixWorld(true);
  const toScene = scene.matrixWorld.clone().invert();
  const meshes = [];
  scene.traverse((node) => { if (node.isSkinnedMesh && !node.userData.arsenal) meshes.push(node); });
  if (!meshes.length) throw new Error('Rig has no skinned mesh');
  const skeleton = meshes[0].skeleton;
  const boneNames = skeleton.bones.map(boneName);
  const total = meshes.reduce((n, mesh) => n + mesh.geometry.attributes.position.count, 0);
  const points = new Float32Array(total * 3), dominant = new Int32Array(total);
  const joints = new Uint16Array(total * 4), weights = new Float32Array(total * 4);
  const v = new Vector3();
  let o = 0;
  for (const mesh of meshes) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const remap = mesh.skeleton.bones.map((bone) => skeleton.bones.indexOf(bone));
    const toLocal = new Matrix4().multiplyMatrices(toScene, mesh.matrixWorld);
    for (let i = 0; i < position.count; i++, o++) {
      v.fromBufferAttribute(position, i);
      mesh.applyBoneTransform(i, v);
      v.applyMatrix4(toLocal);
      points.set([v.x, v.y, v.z], o * 3);
      let best = 0;
      for (let k = 0; k < 4; k++) {
        joints[o * 4 + k] = remap[skinIndex.getComponent(i, k)];
        weights[o * 4 + k] = skinWeight.getComponent(i, k);
        if (weights[o * 4 + k] > weights[o * 4 + best]) best = k;
      }
      dominant[o] = joints[o * 4 + best];
    }
  }
  const bones = Object.fromEntries(skeleton.bones.map((bone, i) => [boneNames[i], new Matrix4().multiplyMatrices(toScene, bone.matrixWorld)]));
  return { points, dominant, joints, weights, boneNames, bones, skeleton, target: meshes[0] };
}

function piecePoints(scene) {
  scene.updateMatrixWorld(true);
  const chunks = [];
  const v = new Vector3();
  scene.traverse((node) => {
    if (!node.isMesh) return;
    const p = node.geometry.attributes.position;
    const out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(node.matrixWorld);
      out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
    }
    chunks.push(out);
  });
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const points = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { points.set(c, o); o += c.length; }
  return points;
}

function flipWinding(geometry) {
  if (geometry.index) {
    const index = geometry.index.array;
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    geometry.index.needsUpdate = true;
    return;
  }
  for (const attribute of Object.values(geometry.attributes)) {
    const n = attribute.itemSize, a = attribute.array;
    for (let i = 0; i < attribute.count; i += 3) {
      for (let c = 0; c < n; c++) [a[(i + 1) * n + c], a[(i + 2) * n + c]] = [a[(i + 2) * n + c], a[(i + 1) * n + c]];
    }
    attribute.needsUpdate = true;
  }
}

/**
 * Several roster rigs carry a prop sculpted into the body mesh and weighted to hand.R (a blade or a
 * staff). With an Arsenal weapon equipped that prop would double the weapon, so triangles whose
 * vertices are all hand.R-dominant and farther from the wrist than a hand length are dropped from
 * this loaded instance's index (source files are untouched). Returns the number of triangles removed.
 */
export function maskHeldProp(bodyScene, body, side = 'R') {
  const hand = body.boneNames.indexOf(`hand.${side}`);
  const matrix = body.bones[`hand.${side}`];
  const wrist = new Vector3().setFromMatrixPosition(matrix);
  const elbow = new Vector3().setFromMatrixPosition(body.bones[`forearm.${side}`]);
  const along = new Vector3().setFromMatrixColumn(matrix, 1).normalize();
  const forearm = wrist.distanceTo(elbow);
  // A hand is a slab about 0.75 forearm long and well under 0.3 forearm from its own axis.
  const reach = 0.78 * forearm, radius = 0.3 * forearm;
  const p = new Vector3();
  let removed = 0, o = 0;
  const meshes = [];
  const pts = body.points;
  const edge = (i, j) => Math.hypot(pts[i * 3] - pts[j * 3], pts[i * 3 + 1] - pts[j * 3 + 1], pts[i * 3 + 2] - pts[j * 3 + 2]);
  const longest = (i, j, k) => Math.max(edge(i, j), edge(j, k), edge(k, i));
  bodyScene.traverse((node) => { if (node.isSkinnedMesh && !node.userData.arsenal) meshes.push(node); });
  for (const mesh of meshes) {
    const count = mesh.geometry.attributes.position.count;
    const prop = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const v = o + i;
      if (body.dominant[v] !== hand) continue;
      p.set(body.points[v * 3], body.points[v * 3 + 1], body.points[v * 3 + 2]).sub(wrist);
      const t = p.dot(along);
      if (t > reach || t < -0.1 * forearm || p.addScaledVector(along, -t).length() > radius) prop[i] = 1;
    }
    const base = o;
    o += count;
    const index = mesh.geometry.index;
    if (!index) continue;
    const kept = [];
    for (let t = 0; t < index.count; t += 3) {
      const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
      const props = prop[a] + prop[b] + prop[c];
      // Drop prop triangles, including long prop faces that reach back into the fist.
      if (props >= 2 || (props === 1 && longest(base + a, base + b, base + c) > 0.25 * forearm)) { removed++; continue; }
      kept.push(a, b, c);
    }
    if (kept.length !== index.count) {
      mesh.geometry = mesh.geometry.clone();
      mesh.geometry.setIndex(kept);
    }
  }
  return removed;
}

/** Hide Character Forge art (src/character-art.js) parented to bones the piece now covers. */
/**
 * Apply a fit's body tuck (see fit.mjs tuckBody) to this loaded instance: covered body vertices move
 * to just inside the armor shell in rest space. Geometry is cloned once per mesh, so the cached
 * source GLB and other fighters are untouched; body.points is updated for later fits.
 */
const ownedGeometry = new WeakSet();
export function tuckBodyMesh(bodyScene, body, tuck) {
  const meshes = [];
  bodyScene.traverse((node) => { if (node.isSkinnedMesh && !node.userData.arsenal) meshes.push(node); });
  bodyScene.updateMatrixWorld(true);
  const toScene = bodyScene.matrixWorld.clone().invert();
  const starts = [];
  let o = 0;
  for (const mesh of meshes) { starts.push(o); o += mesh.geometry.attributes.position.count; }
  const delta = new Vector3();
  const linear = [];
  for (let j = 0; j < tuck.indices.length; j++) {
    const v = tuck.indices[j];
    let m = starts.length - 1;
    while (starts[m] > v) m--;
    const mesh = meshes[m];
    if (!ownedGeometry.has(mesh.geometry)) { mesh.geometry = mesh.geometry.clone(); ownedGeometry.add(mesh.geometry); }
    const position = mesh.geometry.attributes.position;
    delta.set(tuck.positions[j * 3] - body.points[v * 3], tuck.positions[j * 3 + 1] - body.points[v * 3 + 1], tuck.positions[j * 3 + 2] - body.points[v * 3 + 2]);
    // At rest the skin transform is rigid, so a scene-local offset maps back through the mesh's linear part.
    delta.applyMatrix3(linear[m] ??= new Matrix3().setFromMatrix4(new Matrix4().multiplyMatrices(toScene, mesh.matrixWorld).invert()));
    const i = v - starts[m];
    position.setXYZ(i, position.getX(i) + delta.x, position.getY(i) + delta.y, position.getZ(i) + delta.z);
    position.needsUpdate = true;
    body.points[v * 3] = tuck.positions[j * 3]; body.points[v * 3 + 1] = tuck.positions[j * 3 + 1]; body.points[v * 3 + 2] = tuck.positions[j * 3 + 2];
  }
  return tuck.indices.length;
}

function hideCoveredArt(scene, slot) {
  const hidden = [];
  if (!slot.hides?.length) return hidden;
  scene.traverse((node) => {
    if (!node.isMesh || node.isSkinnedMesh || node.userData.arsenal) return;
    const bone = node.parent?.isBone ? node.parent.name : null;
    if (bone && slot.hides.includes(bone) && / \/ /.test(node.name)) {
      node.visible = false;
      hidden.push(node.name);
    }
  });
  return hidden;
}

/**
 * Fit and bind one armor piece onto a rig in its bind pose. Paired slots (shoulder, arm, glove, boot)
 * are worn on both sides. Each fitted side becomes a SkinnedMesh on the rig's own skeleton: rigid
 * slots are weighted 100% to one bone; garment slots take proximity-transferred body weights.
 * A piece (both sides of a pair) that fails the fit limits is not mounted unless options.force is
 * set; the returned report says which side failed and why.
 */
export function equipArmor(bodyScene, piece, gltf, { body = bodyFromScene(bodyScene), force = false } = {}) {
  const slot = ARMOR_SLOTS[piece.slot];
  const points = piecePoints(gltf.scene);
  const reports = [];
  const group = new Group();
  group.name = `arsenal armor ${piece.id}`;
  group.userData.arsenal = { kind: 'armor', id: piece.id };
  const target = body.target;
  const sceneToTarget = new Matrix4().multiplyMatrices(target.matrixWorld.clone().invert(), bodyScene.matrixWorld);
  reports.push(...fitSides(piece.slot, body, { points, bounds: piece.bounds }));
  // A pair (boots, gloves, bracers, pauldrons) is worn only when both sides fit.
  const wearable = force || reports.every((fit) => fit.ok);
  for (const fit of reports) {
    const side = fit.side ?? 'C';
    if (!fit.matrix || !wearable) continue;
    const toTarget = new Matrix4().multiplyMatrices(sceneToTarget, new Matrix4().fromArray(fit.matrix));
    if (fit.tuck) tuckBodyMesh(bodyScene, body, fit.tuck);
    let offset = 0;
    gltf.scene.traverse((node) => {
      if (!node.isMesh) return;
      const geometry = node.geometry.clone();
      geometry.deleteAttribute('tangent');
      geometry.applyMatrix4(new Matrix4().multiplyMatrices(toTarget, node.matrixWorld));
      if (toTarget.determinant() * node.matrixWorld.determinant() < 0) flipWinding(geometry);
      // Conformed positions (scene-local rest) replace the rigidly placed ones, vertex for vertex.
      const count = geometry.attributes.position.count;
      if (fit.points) {
        const position = geometry.attributes.position;
        const w = new Vector3();
        for (let i = 0; i < count; i++) {
          const j = (offset + i) * 3;
          w.set(fit.points[j], fit.points[j + 1], fit.points[j + 2]).applyMatrix4(sceneToTarget);
          position.setXYZ(i, w.x, w.y, w.z);
        }
        position.needsUpdate = true;
        geometry.computeBoundingSphere();
      }
      offset += count;
      // Weights are computed in scene-local rest space.
      const scenePts = new Float32Array(geometry.attributes.position.count * 3);
      const v = new Vector3();
      const targetToScene = sceneToTarget.clone().invert();
      for (let i = 0; i < geometry.attributes.position.count; i++) {
        v.fromBufferAttribute(geometry.attributes.position, i).applyMatrix4(targetToScene);
        scenePts[i * 3] = v.x; scenePts[i * 3 + 1] = v.y; scenePts[i * 3 + 2] = v.z;
      }
      let skin;
      if (fit.mode === 'rigid') {
        const bone = body.boneNames.indexOf(fit.bone);
        const n = scenePts.length / 3;
        skin = { joints: new Uint16Array(n * 4), weights: new Float32Array(n * 4) };
        for (let i = 0; i < n; i++) { skin.joints[i * 4] = bone; skin.weights[i * 4] = 1; }
      } else {
        skin = transferWeights(body, fit.skinBones, scenePts);
      }
      geometry.setAttribute('skinIndex', new BufferAttribute(skin.joints, 4));
      geometry.setAttribute('skinWeight', new BufferAttribute(skin.weights, 4));
      const mesh = new SkinnedMesh(geometry, node.material);
      mesh.name = `${piece.id} ${side} / ${node.name}`;
      mesh.userData.arsenal = { kind: 'armor', id: piece.id, side };
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.position.copy(target.position);
      mesh.quaternion.copy(target.quaternion);
      mesh.scale.copy(target.scale);
      mesh.bind(body.skeleton, target.bindMatrix);
      group.add(mesh);
    });
  }
  // Keep the meshes as direct siblings of the rig mesh so they share its transform.
  const meshes = [...group.children];
  for (const mesh of meshes) target.parent.add(mesh);
  const mounted = wearable ? reports.filter((r) => r.matrix).length : 0;
  const hidden = mounted ? hideCoveredArt(bodyScene, slot) : [];
  return { id: piece.id, slot: piece.slot, mounted, sides: reports, hiddenArt: hidden, meshes };
}

/**
 * Wrap a weapon GLB so its +Y leaves the fist on the thumb side (the katana convention the fighter
 * rig's pivot and rest grip are tuned for). The wrapper keeps identity transform for mountFighter.
 */
export function prepareWeapon(entry, gltf) {
  const wrapper = new Group();
  wrapper.name = `arsenal weapon ${entry.id}`;
  wrapper.userData.arsenal = { kind: 'weapon', id: entry.id };
  // Registry markers marked 'derived' replace degenerate authored nodes, so contact (edges()) and
  // the grip use the same positions the registry reports.
  gltf.scene.updateMatrixWorld(true);
  const place = (name, position) => {
    let node = gltf.scene.getObjectByName(name.replaceAll('.', ''));
    if (!node) {
      node = new Group();
      node.name = name.replaceAll('.', '');
      gltf.scene.add(node);
    }
    node.position.copy(node.parent.worldToLocal(new Vector3(...position)));
    node.updateMatrixWorld(true);
  };
  if (entry.grip.source === 'derived') place('grip.primary', entry.grip.primary);
  if (entry.edge.source === 'derived') { place('edge.base', entry.edge.base); place('edge.tip', entry.edge.tip); }
  const frame = new Group();
  frame.name = 'arsenal grip frame';
  if (entry.handling.frame === 'barrel') frame.rotation.y = Math.PI;
  frame.add(gltf.scene);
  wrapper.add(frame);
  gltf.scene.traverse((node) => {
    if (node.isMesh) node.userData.arsenalLOD = 0;
  });
  return { scene: wrapper, frame, animations: gltf.animations ?? [] };
}

const scratch = new Vector3();
/**
 * Bracers (fist / gauntlet classes) ride forearm.R; the shoulder rig rides spine2. These are moved
 * off the swing pivot after mountFighter, so the visible item stays on the limb while contact still
 * samples its edge markers.
 */
export function mountOffHandWeapon(bodyScene, prepared, entry, body) {
  const wrapper = prepared.scene;
  const bounds = entry.bounds;
  if (entry.handling.mount === 'forearm') {
    const forearm = bodyScene.getObjectByName('forearmR');
    const hand = bodyScene.getObjectByName('handR');
    const length = hand.position.length();
    // Forearm thickness: median radial distance of forearm.R-dominant vertices from the bone axis.
    const a = new Vector3().setFromMatrixPosition(body.bones['forearm.R']);
    const b = new Vector3().setFromMatrixPosition(body.bones['hand.R']);
    const axis = b.clone().sub(a);
    const radii = [];
    const fi = body.boneNames.indexOf('forearm.R');
    for (let i = 0; i < body.dominant.length; i++) {
      if (body.dominant[i] !== fi) continue;
      scratch.set(body.points[i * 3], body.points[i * 3 + 1], body.points[i * 3 + 2]).sub(a);
      const t = scratch.dot(axis) / axis.lengthSq();
      if (t < 0.2 || t > 0.95) continue;
      radii.push(scratch.addScaledVector(axis, -t).length());
    }
    radii.sort((x, y) => x - y);
    const radius = radii.length ? radii[Math.floor(radii.length * 0.75)] : 0.045;
    const sleeve = Math.min(bounds.max[0] - bounds.min[0], bounds.max[2] - bounds.min[2]) * 0.5 * 0.82;
    const k = Math.min(1.7, Math.max(0.6, (radius + 0.01) / sleeve));
    wrapper.removeFromParent();
    forearm.add(wrapper);
    // Bracer top (knuckle plate) sits just past the knuckles, about 0.3 forearm beyond the wrist.
    wrapper.position.set(0, length * 1.3 - bounds.max[1] * k, 0);
    wrapper.quaternion.identity();
    wrapper.scale.setScalar(k);
    return { bone: 'forearm.R', scale: k, forearmRadius: radius };
  }
  if (entry.handling.mount === 'shoulder') {
    const spine = bodyScene.getObjectByName('spine2');
    const shoulder = bodyScene.getObjectByName('shoulderR');
    const at = spine.worldToLocal(shoulder.getWorldPosition(new Vector3()));
    const k = 0.62 * (new Vector3().setFromMatrixPosition(body.bones.neck).y / 1.5);
    wrapper.removeFromParent();
    spine.add(wrapper);
    wrapper.position.set(at.x * 0.75, at.y + 0.04, at.z - 0.16);
    wrapper.quaternion.identity();
    wrapper.scale.setScalar(k);
    return { bone: 'spine2', scale: k };
  }
  return null;
}

/** Distance-based LOD for a mounted weapon. LOD files are loaded on first need, never up front. */
function lodController(entry, prepared) {
  let level = 0, pending = null;
  const levels = new Map([[0, prepared.frame.children[0]]]);
  const show = (next) => {
    for (const [key, scene] of levels) {
      scene.traverse((node) => { if (node.isMesh) node.visible = key === next; });
    }
    level = next;
  };
  return {
    get level() { return level; },
    update(distance) {
      const want = entry.lods.length ? lodForDistance(distance) : 0;
      if (want === level || pending) return;
      if (levels.has(want)) { show(want); return; }
      pending = loadPackGLB(entry, want).then((gltf) => {
        // LOD files share the LOD0 origin; markers stay on the LOD0 nodes.
        gltf.scene.traverse((node) => { if (node.isMesh) { node.castShadow = true; node.visible = false; } });
        prepared.frame.add(gltf.scene);
        levels.set(want, gltf.scene);
        show(want);
      }).catch(() => {}).finally(() => { pending = null; });
    },
  };
}

/** Find a sanitized marker node inside a prepared weapon. */
export const marker = (prepared, name) => prepared.scene.getObjectByName(name.replaceAll('.', ''));

/**
 * Load a fighter with an Arsenal loadout, using the existing mountFighter so pose(), animate(),
 * edges() and the 30 Hz sweep → UCSM path are unchanged.
 * loadout: { weapon?: id|slug|key, armor?: (id|"armor/<slot>/<nn>")[], attachments?: id[], material?: id }
 */
export async function loadArmedFighter(definition, loadout = {}) {
  const [{ mountFighter }, { modelURL }, { applyCharacterArt }] = await Promise.all([
    import('../lab/fighter.js'), import('../roster-data.js'), import('../character-art.js'),
  ]);
  const weapon = resolve(loadout.weapon) ?? resolve(LEGACY_WEAPONS[definition.weapon]);
  if (!weapon || weapon.kind !== 'weapon') throw new Error(`Unknown Arsenal weapon: ${loadout.weapon ?? definition.weapon}`);
  const pieces = (loadout.armor ?? []).map((id) => resolve(id) ?? resolve(`armor/${id}`)).filter((p) => p?.kind === 'armor');
  const extras = (loadout.attachments ?? []).map(resolve).filter((a) => a?.kind === 'attachment');
  const material = loadout.material ? resolve(loadout.material) : null;
  const [body, weaponGLTF, armorGLTF, extraGLTF] = await Promise.all([
    loader.loadAsync(modelURL(definition.model)),
    loadPackGLB(weapon),
    Promise.all(pieces.map((piece) => loadPackGLB(piece))),
    Promise.all(extras.map((entry) => loadPackGLB(entry))),
  ]);
  applyCharacterArt(body.scene, definition.model);
  const rigBody = bodyFromScene(body.scene);
  const maskedPropTriangles = loadout.keepHeldProp ? 0 : maskHeldProp(body.scene, rigBody);
  const armorReports = pieces.map((piece, i) => equipArmor(body.scene, piece, armorGLTF[i], { body: rigBody, force: Boolean(loadout.forceArmor) }));
  const prepared = prepareWeapon(weapon, weaponGLTF);
  // mountFighter reads twoHanded for the support grip, weaponClass for the grip/idle/swing set,
  // and ranged to fire from the weapon's own vfx.muzzle instead of the left-hand projector.
  const mountDefinition = {
    ...definition, weapon: weapon.key, weaponId: weapon.id, twoHanded: weapon.handling.twoHanded,
    weaponClass: animationClassOf(weapon.weaponClass), ranged: Boolean(weapon.ranged),
  };
  const view = mountFighter(body, prepared, mountDefinition);
  const offHand = mountOffHandWeapon(body.scene, prepared, weapon, rigBody);
  const attachmentReports = extras.map((entry, i) => attachTo(prepared, weapon, entry, extraGLTF[i], body.scene));
  const materialReport = material ? await applyMaterial(prepared.scene, material) : null;
  const lod = lodController(weapon, prepared);
  const muzzle = marker(prepared, 'vfx.muzzle');
  view.arsenal = {
    weapon, armor: armorReports, attachments: attachmentReports, material: materialReport, offHand, lod, maskedPropTriangles,
    weaponClass: weapon.weaponClass, timing: weapon.timing, sweep: weapon.sweep, reach: weapon.reach,
    markers: { gripPrimary: marker(prepared, 'grip.primary'), gripSecondary: marker(prepared, 'grip.secondary'), edgeBase: marker(prepared, 'edge.base'), edgeTip: marker(prepared, 'edge.tip'), muzzle },
    /** World position of the weapon's own muzzle (vfx.muzzle). The lab's anchor('muzzle') is the left-hand projector. */
    muzzle(out = new Vector3()) { return muzzle.getWorldPosition(out); },
    /** Call once per rendered frame with the camera's world position. */
    updateLOD(cameraPosition) { lod.update(muzzle.getWorldPosition(scratch).distanceTo(cameraPosition)); },
  };
  return view;
}

// ---------------------------------------------------------------- attachments and materials

function attachmentPlacement(weapon, attachment) {
  const g = weapon.grip.primary, s = weapon.grip.secondary ?? weapon.grip.primary;
  const { min, max } = weapon.bounds;
  const tip = weapon.muzzle.position, base = weapon.edge.base;
  const a = attachment.bounds;
  const c = a.min.map((v, i) => (v + a.max[i]) / 2);
  // `anchor`: point on the weapon (weapon-local); `face`: the attachment point placed on it.
  switch (attachment.rule.at) {
    case 'muzzle': return { anchor: tip, face: [c[0], c[1], a.min[2]] };
    case 'barrel-top': return { anchor: [0, max[1], (g[2] + base[2]) / 2 + 0.04], face: [c[0], a.min[1], c[2]] };
    case 'muzzle-under': return { anchor: [tip[0], tip[1] - 0.035, tip[2] - 0.02], face: [c[0], a.max[1], a.min[2]], rotateX: Math.PI / 2, longY: true };
    case 'receiver-under': return { anchor: [0, g[1] + 0.02, g[2] + 0.13], face: [c[0], a.max[1], c[2]] };
    case 'secondary-grip': return { anchor: [s[0], Math.min(s[1], g[1]), s[2]], face: [c[0], a.max[1], c[2]] };
    case 'stock': return { anchor: [0, g[1] + 0.05, min[2]], face: [c[0], c[1], a.max[2]] };
    case 'receiver-side': return { anchor: [max[0], (g[1] + max[1]) / 2, (g[2] + base[2]) / 2], face: [a.min[0], c[1], c[2]] };
    case 'pommel': return { anchor: [0, min[1], 0], face: [c[0], a.max[1], c[2]] };
    default: return null; // 'hip' / 'back': worn on the fighter
  }
}

/** Mount an attachment on a prepared weapon (or on the fighter for scabbards and quivers). */
export function attachTo(prepared, weapon, attachment, gltf, bodyScene = null) {
  const compatible = attachment.rule.classes.includes(weapon.weaponClass);
  if (!compatible) return { id: attachment.id, mounted: false, reason: `not for ${weapon.weaponClass}` };
  const holder = new Group();
  holder.name = `arsenal attachment ${attachment.id}`;
  holder.userData.arsenal = { kind: 'attachment', id: attachment.id };
  holder.add(gltf.scene);
  gltf.scene.traverse((node) => { if (node.isMesh) node.castShadow = true; });
  const place = attachmentPlacement(weapon, attachment);
  if (place) {
    if (place.rotateX) {
      gltf.scene.rotation.x = place.rotateX;
      // After the rotation the attachment's +Y runs along +Z; express the face in the rotated frame.
      const [x, y, z] = place.face;
      place.face = [x, -z, y];
    }
    holder.position.set(...place.anchor.map((v, i) => v - place.face[i]));
    prepared.frame.children[0].add(holder);
    return { id: attachment.id, mounted: true, at: attachment.rule.at, anchor: place.anchor, derived: true };
  }
  if (!bodyScene) return { id: attachment.id, mounted: false, reason: 'worn attachment needs a fighter' };
  const bone = bodyScene.getObjectByName(attachment.rule.at === 'hip' ? 'hips' : 'spine2');
  bone.add(holder);
  if (attachment.rule.at === 'hip') {
    holder.position.set(0.17, -0.02, 0.04);
    holder.rotation.set(0.35, 0, -0.5);
  } else {
    holder.position.set(0.08, 0.05, -0.2);
    holder.rotation.set(0.25, 0, 0.35);
  }
  return { id: attachment.id, mounted: true, at: attachment.rule.at, bone: bone.name, derived: true };
}

const textureLoader = new TextureLoader();
const textureCache = new Map();
function texture(path, color) {
  const url = `${BASE}arsenal/${path}`;
  if (!textureCache.has(url)) {
    textureCache.set(url, textureLoader.loadAsync(url).then((map) => {
      map.wrapS = map.wrapT = RepeatWrapping;
      map.repeat.set(2, 2);
      if (color) map.colorSpace = SRGBColorSpace;
      return map;
    }));
  }
  return textureCache.get(url);
}

/**
 * Swap matching authored materials for a PBR specimen (baseColor / normal / ORM maps). Materials are
 * matched by the category before " / " in their glTF name; returns which were replaced.
 */
export async function applyMaterial(object, entry) {
  const byMap = Object.fromEntries(entry.textures.map((t) => [t.map, t.path]));
  const [map, normalMap, orm] = await Promise.all([texture(byMap.baseColor, true), texture(byMap.normal), texture(byMap.orm)]);
  const replaced = [];
  const swapped = new Map();
  object.traverse((node) => {
    if (!node.isMesh || !node.material || node.userData.arsenalLOD === undefined && node.userData.arsenal?.kind === 'attachment') return;
    const category = String(node.material.name ?? '').split(' / ')[0].trim().toLowerCase();
    // 'tempered steel', 'oxblood leather' and 'aged bronze' match on their material word.
    if (!entry.targets.categories.some((word) => category === word || category.split(/\s+/).includes(word))) return;
    if (!swapped.has(node.material)) {
      swapped.set(node.material, new MeshStandardMaterial({
        name: `${category} / ${entry.name}`, map, normalMap, roughnessMap: orm, metalnessMap: orm, aoMap: orm,
        metalness: entry.targets.metalness, roughness: 1, envMapIntensity: 1.4,
      }));
      replaced.push(node.material.name);
    }
    node.material = swapped.get(node.material);
  });
  return { id: entry.id, replaced };
}
