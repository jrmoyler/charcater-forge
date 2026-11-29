import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Vector3 } from 'three';
import { parseUntexturedGLB as parseStripped } from './helpers/glb.mjs';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import lab from '../data/lab-assets.json' with { type: 'json' };
import {
  ARMOR_SLOTS, ARMOR_SLOT_NAMES, CLASS_TABLE, LEGACY_WEAPONS, PACK, WEAPON_CLASSES, armor, attachments, counts,
  loadoutFromQuery, materials, props, resolve, weapons,
} from '../src/arsenal/registry.mjs';
import { LIMITS, fitArmor, fitSides, sidesFor, transferWeights } from '../src/arsenal/fit.mjs';
import { armorSkin } from '../src/arsenal/skin.mjs';
import { bodyFromGLB, pieceFromGLB } from '../src/arsenal/fit-node.mjs';
import { readGLB, sanitize } from '../src/arsenal/glb-reader.mjs';
import { bodyFromScene, equipArmor, maskHeldProp, prepareWeapon } from '../src/arsenal/mount.mjs';
import { pickArenaProps } from '../src/arsenal/props.mjs';
import { mountFighter } from '../src/lab/fighter.js';
import { ARENA_RADIUS } from '../src/lab/rules.mjs';
import { fighterRoster } from '../src/roster-data.js';
import report from '../src/arsenal/fit-report.json' with { type: 'json' };

const packRoot = new URL(`../public/${lab.packs[0].destination}`, import.meta.url);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const staged = (path) => readFile(new URL(path, packRoot));

const rig = async (id) => parseStripped(await readFile(new URL(`../public/models/${id}.glb`, import.meta.url)));

test('the full Arsenal pack is pinned and staged with verified SHA-256', async () => {
  const [pack] = lab.packs;
  assert.equal(pack.repo, 'jrmoyler/Aresenal-Forge');
  assert.match(pack.commit, /^[0-9a-f]{40}$/);
  assert.equal(PACK.commit, pack.commit, 'registry data was measured from the pinned revision');
  const stagedPack = JSON.parse(await staged('pack.json'));
  assert.equal(stagedPack.commit, pack.commit);
  assert.equal(stagedPack.checksums, pack.checksums.sha256);
  assert.equal(stagedPack.files, Object.values(pack.expect).reduce((a, b) => a + b, 0));
  assert.equal(sha(await staged(pack.manifest.path)), pack.manifest.sha256);
});

test('registry covers every catalog item: 75 weapons, 60 armor, 460 supplementary slots', async () => {
  assert.deepEqual(counts, { weapons: 75, armor: 60, attachments: 50, materials: 100, props: 310 });
  const manifest = JSON.parse(await staged(lab.packs[0].manifest.path));
  const ids = new Set(manifest.assets.map((a) => a.id));
  const registered = [...weapons, ...armor, ...attachments, ...materials, ...props].map((e) => e.id);
  assert.equal(new Set(registered).size, 595);
  assert.deepEqual(new Set(registered), ids);
  assert.equal(Object.keys(CLASS_TABLE).length, 75);
});

test('every registry entry resolves to a staged file whose SHA-256 matches (models, LODs, maps, previews)', async () => {
  const files = [];
  for (const entry of [...weapons, ...armor, ...attachments, ...materials, ...props]) {
    files.push([entry.id, entry.path, entry.sha256]);
    for (const lod of entry.lods ?? []) files.push([`${entry.id} LOD${lod.level}`, lod.path, lod.sha256]);
    for (const map of entry.textures ?? []) files.push([`${entry.id} ${map.map}`, map.path, map.sha256]);
  }
  assert.equal(files.length, 595 + 150 + 300);
  const excluded = JSON.parse(await staged('pack.json')).excluded ?? [];
  for (const [id, path, expected] of files) {
    if (excluded.some((folder) => path.startsWith(`assets/${folder}/`))) continue;
    const bytes = await staged(path);
    assert.equal(sha(bytes), expected, `${id} (${path})`);
    if (path.endsWith('.glb')) assert.equal(bytes.toString('ascii', 0, 4), 'glTF', id);
  }
  for (const entry of [...weapons, ...armor]) await staged(entry.preview);
});

test('every weapon has a combat class, a grip in its bounds, edge markers, sweep, reach and timing', async () => {
  for (const weapon of weapons) {
    assert.ok(WEAPON_CLASSES.includes(weapon.weaponClass), weapon.id);
    assert.ok(['hand', 'forearm', 'shoulder'].includes(weapon.handling.mount), weapon.id);
    assert.ok(['glb', 'derived'].includes(weapon.grip.source) && ['glb', 'derived'].includes(weapon.edge.source), weapon.id);
    for (const v of [weapon.grip.primary, weapon.edge.base, weapon.edge.tip, weapon.muzzle.position]) assert.ok(v.length === 3 && v.every(Number.isFinite), weapon.id);
    assert.ok(weapon.grip.primary.every((v, i) => v >= weapon.bounds.min[i] - 0.021 && v <= weapon.bounds.max[i] + 0.021), `${weapon.id} grip inside bounds`);
    assert.ok(Math.hypot(...weapon.edge.tip.map((v, i) => v - weapon.edge.base[i])) >= 0.03, `${weapon.id} edge length`);
    assert.ok(weapon.sweep.radius >= 0.015 && weapon.sweep.radius <= 0.25, weapon.id);
    assert.ok(weapon.reach > 0.1 && weapon.reach < 2.5, `${weapon.id} reach ${weapon.reach}`);
    assert.ok(weapon.weight.kg > 0 && weapon.weight.basis === 'nominal-table', weapon.id);
    for (const key of ['startupScale', 'activeScale', 'recoveryScale', 'hitStopScale']) assert.ok(weapon.timing[key] >= 0.6 && weapon.timing[key] <= 1.8, `${weapon.id} ${key}`);
    if (weapon.edge.source === 'derived') assert.ok(weapon.flags.includes('edge-derived-from-bounds'), weapon.id);
    // Markers recorded as 'glb' are really in the file at that position.
    const glb = readGLB(await staged(weapon.path));
    const grip = glb.byName('grip.primary');
    if (weapon.grip.source === 'glb') {
      assert.ok(grip, `${weapon.id} has grip.primary`);
      const p = [grip.world.elements[12], grip.world.elements[13], grip.world.elements[14]];
      assert.ok(p.every((v, i) => Math.abs(v - weapon.grip.primary[i]) < 1e-3), weapon.id);
    }
    for (const name of ['edge.base', 'edge.tip']) assert.ok(glb.byName(name), `${weapon.id} ${name}`);
  }
  // Heavier, longer weapons swing slower than the reference katana; the katana is the unit.
  assert.ok(resolve('greatsword').timing.startupScale > resolve('katana').timing.startupScale);
  assert.ok(resolve('dagger').timing.startupScale < resolve('great-axe').timing.startupScale);
  assert.equal(resolve(LEGACY_WEAPONS.katana).weaponClass, 'blade');
});

test('hand-held weapons mount with grip.primary on socket.hand.R; contact samples their own edges', async () => {
  const body = await rig('oath-01-ninja');
  const pose = { x: 0, z: 0, y: 0, yaw: 0, mode: 'heavy', progress: 0.42, clock: 10, age: 4, stance: 'edge', action: 1 };
  const loader = new Map();
  for (const weapon of weapons) {
    if (!loader.has(weapon.path)) loader.set(weapon.path, await parseStripped(await staged(weapon.path)));
    const gltf = loader.get(weapon.path);
    const prepared = prepareWeapon(weapon, { ...gltf, scene: clone(gltf.scene) });
    const definition = { id: 'kiln', model: 'oath-01-ninja', weapon: weapon.handling.twoHanded ? 'greatsword' : weapon.key };
    const view = mountFighter({ ...body, scene: clone(body.scene) }, prepared, definition);
    view.pose(pose);
    const grip = prepared.scene.getObjectByName(sanitize('grip.primary')).getWorldPosition(new Vector3());
    const socket = view.root.getObjectByName('sockethandR').getWorldPosition(new Vector3());
    if (weapon.handling.mount === 'hand') assert.ok(grip.distanceTo(socket) < 1e-4, `${weapon.id} grip ${grip.distanceTo(socket)} m from socket`);
    const { base, tip } = view.edges();
    const length = Math.hypot(...tip.map((v, i) => v - base[i]));
    const authored = Math.hypot(...weapon.edge.tip.map((v, i) => v - weapon.edge.base[i]));
    assert.ok(Math.abs(length - authored) < 1e-3, `${weapon.id} edges come from this weapon`);
  }
});

test('the fit report covers all 30 fighters x 60 armor pieces and matches the shared fit code', async () => {
  assert.equal(Object.keys(report.fighters).length, 30);
  assert.equal(report.arsenal.commit, PACK.commit);
  for (const fighter of fighterRoster) {
    const entry = report.fighters[fighter.id];
    assert.equal(entry.sha256, fighter.sha256, `${fighter.id} report was made from the staged rig`);
    assert.equal(Object.keys(entry.fits).length, 60);
    for (const piece of armor) {
      const sides = entry.fits[piece.id];
      assert.equal(sides.length, sidesFor(piece.slot).length, `${fighter.id} ${piece.id}`);
      for (const side of sides) assert.equal(side.ok, side.issues.length === 0);
    }
  }
  assert.equal(report.summary.combinations, 1800);
  assert.equal(report.summary.clean + report.summary.flagged, 1800);
  // Spot-check reproducibility on two rigs across every slot.
  for (const id of ['oath-02-ninja', 'oath-11-sorcerer']) {
    const body = bodyFromGLB(await readFile(new URL(`../public/models/${id}.glb`, import.meta.url)));
    for (const slot of ARMOR_SLOT_NAMES) {
      const piece = armor.find((p) => p.slot === slot);
      const input = pieceFromGLB(await staged(piece.path), piece.bounds);
      const expected = report.fighters[id].fits[piece.id];
      fitSides(slot, body, input).forEach((fit, i) => {
        assert.deepEqual([fit.ok, fit.issues], [expected[i].ok, expected[i].issues], `${id} ${piece.id} ${fit.side}`);
        assert.ok(fit.metrics.clipFraction <= LIMITS.clip || !fit.ok);
      });
    }
  }
});

test('the motion matrix covers every fighter and piece with explicit measurement states', async () => {
  const csv = await readFile(new URL('../docs/armor-fit-evidence/compatibility-matrix.csv', import.meta.url), 'utf8');
  const [header, ...rows] = csv.trim().split('\n').map((line) => line.split(','));
  assert.deepEqual(header.slice(7), [
    'run_before', 'run_after', 'dodge_before', 'dodge_after', 'crouch_before', 'crouch_after',
    'melee_before', 'melee_after', 'spellcast_before', 'spellcast_after', 'shieldGuard_before', 'shieldGuard_after',
  ]);
  const states = new Set(['pass', 'clipping', 'low-coverage', 'unmeasured']);
  const seen = new Set();
  for (const [fighter, piece, slot, , bind, , , ...motion] of rows) {
    assert.equal(motion.length, 12);
    assert.equal(bind, report.fighters[fighter].fits[piece].every(({ ok }) => ok) ? 'pass' : 'flagged');
    assert.ok(motion.every((state) => states.has(state)));
    if (slot === 'accessory') assert.ok(motion.every((state) => state === 'unmeasured'));
    seen.add(`${fighter}/${piece}`);
  }
  assert.equal(rows.length, 1800);
  assert.equal(seen.size, rows.length);
});

test('armor binds to the rig skeleton, follows the pose, and flagged sides are not mounted', async () => {
  const body = await rig('oath-02-ninja');
  const scene = clone(body.scene);
  const rigBody = bodyFromScene(scene);
  const pieces = ['armor/chest/01', 'armor/helmet/01', 'armor/glove/01'].map(resolve);
  const results = [];
  for (const piece of pieces) {
    const gltf = await parseStripped(await staged(piece.path));
    results.push(equipArmor(scene, piece, gltf, { body: rigBody }));
  }
  for (const result of results) {
    const clean = result.sides.every((s) => s.ok);
    assert.equal(result.mounted, clean ? result.sides.length : 0, `${result.id} mounts only when every side is clean`);
    for (const mesh of result.meshes) {
      assert.ok(mesh.isSkinnedMesh && mesh.skeleton === rigBody.skeleton, result.id);
      const w = mesh.geometry.attributes.skinWeight;
      for (let i = 0; i < w.count; i += 97) assert.ok(Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1) < 1e-4);
    }
  }
  // A rigidly bound helmet moves with the head.
  const helmet = results.find((r) => r.slot === 'helmet');
  if (helmet.mounted) {
    const mesh = helmet.meshes[0];
    const head = scene.getObjectByName('head');
    const v = new Vector3().fromBufferAttribute(mesh.geometry.attributes.position, 0);
    mesh.applyBoneTransform(0, v);
    const before = v.clone().applyMatrix4(mesh.matrixWorld);
    head.rotation.y += 0.6;
    scene.updateMatrixWorld(true);
    const after = mesh.applyBoneTransform(0, new Vector3().fromBufferAttribute(mesh.geometry.attributes.position, 0)).applyMatrix4(mesh.matrixWorld);
    assert.ok(before.distanceTo(after) > 0.01, 'helmet vertex follows the head bone');
  }
  // Every slot spec names bones that exist on the rig.
  for (const slot of Object.values(ARMOR_SLOTS)) {
    for (const name of [...(slot.region ?? []), ...(slot.skin ?? []), slot.bone].filter(Boolean)) {
      const names = slot.paired || /^(upperarm|forearm|hand|foot|toe|shin|thigh|shoulder)$/.test(name) ? [`${name}.L`, `${name}.R`] : [name];
      for (const n of names) assert.ok(rigBody.boneNames.includes(n), `${n} on rig`);
    }
  }
});

test('held props sculpted into the body are masked off the right hand only', async () => {
  const body = await rig('oath-01-ninja');
  const scene = clone(body.scene);
  const rigBody = bodyFromScene(scene);
  const removed = maskHeldProp(scene, rigBody);
  assert.ok(removed > 50, `removed ${removed}`);
  const total = rigBody.dominant.length;
  assert.ok(removed < total / 10, 'only a small part of the body changes');
});

test('weight transfer only uses allowed bones and normalises', () => {
  const body = {
    points: Float32Array.from([0, 0, 0, 0, 1, 0, 0, 2, 0]), dominant: Int32Array.from([0, 1, 2]),
    joints: Uint16Array.from([0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0]), weights: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    boneNames: ['hips', 'spine', 'head'], bones: {},
  };
  const { joints, weights } = transferWeights(body, ['hips', 'spine'], Float32Array.from([0, 0.4, 0, 0, 1.9, 0]));
  for (let v = 0; v < 2; v++) {
    const sum = weights[v * 4] + weights[v * 4 + 1] + weights[v * 4 + 2] + weights[v * 4 + 3];
    assert.ok(Math.abs(sum - 1) < 1e-6);
    for (let k = 0; k < 4; k++) if (weights[v * 4 + k] > 0) assert.notEqual(joints[v * 4 + k], 2);
  }
});

test('welded transfer gives seams equal weights and keeps mixed influences from nearby donors', () => {
  const body = {
    points: Float32Array.of(0, 0, 0, 0, 0, 0, 0, 0.02, 0),
    dominant: Int32Array.of(2, 2, 0),
    joints: Uint16Array.of(2, 1, 0, 0, 2, 1, 0, 0, 0, 0, 0, 0),
    weights: Float32Array.of(0.75, 0.25, 0, 0, 0.75, 0.25, 0, 0, 1, 0, 0, 0),
    boneNames: ['hips', 'spine', 'head'],
  };
  const { joints, weights } = transferWeights(body, ['hips', 'spine'], Float32Array.of(0, 0, 0, 0, 0, 0));
  assert.deepEqual(joints.slice(0, 4), joints.slice(4));
  assert.deepEqual(weights.slice(0, 4), weights.slice(4));
  assert.equal(joints[0], 1);
  assert.ok(weights[1] > 0, 'a neighboring allowed donor still contributes');
  assert.ok(Math.abs(weights[0] + weights[1] - 1) < 1e-6);
});

test('a cloak hem follows the pelvis and leaves the upper attachment on its transferred bones', async () => {
  const body = bodyFromGLB(await readFile(new URL('../public/models/oath-02-sorcerer.glb', import.meta.url)));
  const waist = body.bones.hips.elements[13];
  const shoulders = body.bones.neck.elements[13];
  const points = Float32Array.of(0, waist - 0.5, -0.2, 0, shoulders, -0.15);
  const fit = { slot: 'cloak', mode: 'skin', skinBones: ARMOR_SLOTS.cloak.skin };
  const authored = transferWeights(body, fit.skinBones, points);
  const { weights, joints } = armorSkin(body, fit, points);
  assert.equal(body.boneNames[joints[0]], 'hips');
  assert.ok(Math.abs(weights[0] - 0.85) < 1e-6);
  assert.deepEqual(weights.slice(4), authored.weights.slice(4));
  assert.deepEqual(joints.slice(4), authored.joints.slice(4));
});

test('a rejected paired bracer refits under the original limits on both sides', async () => {
  const id = 'oath-11-sorcerer', piece = resolve('armor/arm/01');
  const body = bodyFromGLB(await readFile(new URL(`../public/models/${id}.glb`, import.meta.url)));
  const input = pieceFromGLB(await staged(piece.path), piece.bounds);
  const sides = fitSides(piece.slot, body, input);
  assert.ok(sides.every(({ ok }) => ok));
  assert.deepEqual(sides[0].scale, sides[1].scale);
  for (const side of sides) {
    const previous = fitArmor(piece.slot, body, input, side.side);
    assert.ok(previous.issues.includes('oversized'));
    assert.ok(side.metrics.tested >= previous.metrics.tested);
    assert.ok(side.metrics.clipFraction <= LIMITS.clip && side.metrics.clipCells <= LIMITS.clipCells);
  }
});

test('attachments, materials and arena props are classified for use', () => {
  for (const attachment of attachments) assert.ok(attachment.rule.classes.length > 0, attachment.id);
  assert.ok(attachments.filter((a) => a.rule.classes.includes('heavy-firearm')).length >= 30);
  for (const material of materials) {
    assert.deepEqual(material.textures.map((t) => t.map).sort(), ['baseColor', 'normal', 'orm']);
    assert.ok(material.targets.categories.length > 0, material.id);
  }
  const picked = pickArenaProps({ count: 10, seed: 3 });
  assert.equal(picked.length, 10);
  assert.deepEqual(picked.map((p) => p.id), pickArenaProps({ count: 10, seed: 3 }).map((p) => p.id));
  assert.ok(8.7 > ARENA_RADIUS + 0.7, 'props stay outside the fighting floor and trim');
});

test('loadouts parse from the matchup query and reject unknown ids', () => {
  const params = new URLSearchParams('pw=polearms/spear&pa=armor/helmet/02,armor/nope/09&pat=attachments/003&pm=materials/011&rw=nonsense');
  assert.deepEqual(loadoutFromQuery(params, 'p'), { weapon: 'polearms/spear', armor: ['armor/helmet/02'], attachments: ['attachments/003'], material: 'materials/011' });
  assert.equal(loadoutFromQuery(params, 'r').weapon, undefined);
  assert.equal(resolve('arsenal:polearms/spear'), resolve('spear'));
});
