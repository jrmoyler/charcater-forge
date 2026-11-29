// Sample the production fighter animation offline and measure body / armor clearance
// in a co-moving frame. See docs/ARMOR_FIT.md for interpretation and limitations.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Matrix4, Vector3 } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { armor, ARMOR_SLOTS, PACK, resolve as resolveArsenal } from '../src/arsenal/registry.mjs';
import { clearance, frameFor, invalidateWeightSource, LIMITS, regionMask } from '../src/arsenal/fit.mjs';
import { prepareWeapon } from '../src/arsenal/mount.mjs';
import { armorSkin as currentSkin } from '../src/arsenal/skin.mjs';
import { bodyFromGLB, pieceFromGLB } from '../src/arsenal/fit-node.mjs';
import { fighterRoster, commit as rosterCommit } from '../src/roster-data.js';
import { parseUntexturedGLB } from '../tests/helpers/glb.mjs';
import { MOTIONS, SCENARIOS, WEAPONS, playFitScenario, sceneBoneDeltas } from './armor-fit-poses.mjs';

const legacy = process.env.ARMOR_BASELINE_CHECKOUT;
const fitModule = legacy
  ? pathToFileURL(resolve(legacy, 'src/arsenal/fit.mjs'))
  : new URL('../src/arsenal/fit.mjs', import.meta.url);
const { fitSides, transferWeights } = await import(fitModule);
const armorSkin = legacy ? legacySkin : currentSkin;

function legacySkin(body, fit, points) {
  if (fit.mode !== 'rigid') return transferWeights(body, fit.skinBones, points);
  const joints = new Uint16Array(points.length / 3 * 4), weights = new Float32Array(joints.length);
  const index = body.boneNames.indexOf(fit.bone);
  for (let i = 0; i < joints.length; i += 4) { joints[i] = index; weights[i] = 1; }
  return { joints, weights };
}

async function verified(path, sha256) {
  const bytes = await readFile(new URL(`../public/${path}`, import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`Hash mismatch: ${path}`);
  return bytes;
}

async function readWeapons() {
  const weapons = {};
  for (const [profile, key] of Object.entries(WEAPONS)) {
    const entry = resolveArsenal(key);
    const bytes = await verified(`arsenal/${entry.path}`, entry.sha256);
    weapons[profile] = { entry, gltf: await parseUntexturedGLB(bytes) };
  }
  return weapons;
}

const referenceJoint = {
  helmet: 'head', mask: 'head', chest: 'spine1', belt: 'hips', legs: 'hips',
  robe: 'hips', cloak: 'spine2', shoulder: 'upperarm', arm: 'forearm', glove: 'hand',
  boot: 'foot', accessory: 'spine2',
};
const round = (n) => Math.round(n * 10000) / 10000;

function project(points, skin, matrices, frame, indices = null, overrides = null) {
  const count = indices?.length ?? points.length / 3;
  const out = new Float32Array(count * 3);
  const source = new Vector3(), target = new Vector3(), tmp = new Vector3();
  for (let i = 0; i < count; i++) {
    const v = indices?.[i] ?? i;
    source.fromArray(points, v * 3);
    if (overrides?.has(v)) source.fromArray(overrides.get(v));
    target.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const weight = skin.weights[v * 4 + k];
      if (weight > 0) target.addScaledVector(tmp.copy(source).applyMatrix4(matrices[skin.joints[v * 4 + k]]), weight);
    }
    target.applyMatrix4(frame).toArray(out, i * 3);
  }
  return out;
}

function sampleSide(body, fit, points, skin, poses, slot, indices, tucked) {
  const side = fit.side ?? 'L';
  const rotation = frameFor(slot, body, side).invert();
  const reference = body.boneNames.indexOf(fit.bone ?? (ARMOR_SLOTS[slot].paired ? `${referenceJoint[slot]}.${side}` : referenceJoint[slot]));
  const minCoverage = Math.max(1, Math.ceil(fit.metrics.tested / 2));
  const stats = {};
  for (const [motion, variants] of Object.entries(MOTIONS)) {
    let frames = 0, failed = 0, uncovered = 0, worst = null;
    for (const variant of variants) for (const { step, delta } of poses[variant]) {
      const frame = rotation.clone().multiply(delta[reference].clone().invert());
      const shell = project(points, skin, delta, frame);
      const region = project(body.points, body, delta, frame, indices, tucked);
      const metric = clearance(region, shell, { split: Boolean(ARMOR_SLOTS[slot].split) });
      frames++;
      if (metric.tested < minCoverage) uncovered++;
      if (!metric.tested) continue;
      if (metric.clipFraction > LIMITS.clip || metric.clipCells > LIMITS.clipCells) failed++;
      const score = Math.max(metric.clipFraction / LIMITS.clip, metric.clipCells / LIMITS.clipCells);
      if (!worst || score > worst.score) worst = { variant, step, score, ...metric };
    }
    if (worst) {
      delete worst.score;
      worst.clipFraction = round(worst.clipFraction);
      worst.clipCells = round(worst.clipCells);
      worst.meanGap = round(worst.meanGap);
    }
    stats[motion] = { frames, failed, uncovered, worst };
  }
  return stats;
}

async function inspect(fighter, pieces, weapons) {
  const bytes = await verified(`models/${fighter.id}.glb`, fighter.sha256);
  const body = bodyFromGLB(bytes);
  const gltf = await parseUntexturedGLB(bytes);
  const inverseRest = body.boneNames.map((name) => body.bones[name].clone().invert());
  const poses = {};
  for (const scenario of Object.values(MOTIONS).flat()) {
    const clip = { ...gltf, scene: clone(gltf.scene) };
    poses[scenario] = [];
    const { entry, gltf: source } = weapons[SCENARIOS[scenario].weaponClass ?? 'blade'];
    const weapon = prepareWeapon(entry, { ...source, scene: source.scene.clone(true) });
    playFitScenario(clip, weapon, fighter, scenario, (step, scene) => {
      poses[scenario].push({ step, delta: sceneBoneDeltas(scene, body, inverseRest) });
    });
  }
  const regions = new Map();
  const fits = {};
  for (const { piece, input } of pieces) {
    const fitted = fitSides(piece.slot, body, input);
    const skinBody = { ...body };
    const tucked = new Map();
    const shells = fitted.map((fit) => {
      if (!fit.matrix || piece.slot === 'accessory') return null;
      // Match the order in which equipArmor applies tucks and binds each side.
      if (fit.tuck) {
        if (skinBody.points === body.points) skinBody.points = body.points.slice();
        fit.tuck.indices.forEach((index, i) => {
          const point = fit.tuck.positions.subarray(i * 3, i * 3 + 3);
          tucked.set(index, point);
          skinBody.points.set(point, index * 3);
        });
        invalidateWeightSource(skinBody);
      }
      const points = fit.points ?? Float32Array.from(input.points);
      if (!fit.points) {
        const matrix = new Matrix4().fromArray(fit.matrix);
        const v = new Vector3();
        for (let i = 0; i < points.length; i += 3) v.fromArray(points, i).applyMatrix4(matrix).toArray(points, i);
      }
      return { points, skin: armorSkin(skinBody, fit, points) };
    });
    fits[piece.id] = fitted.map((fit, i) => {
      const { side, ok, issues, scale, metrics } = fit;
      let motion = null;
      if (shells[i]) {
        const key = `${piece.slot}:${side}`;
        if (!regions.has(key)) {
          const mask = regionMask(piece.slot, ARMOR_SLOTS[piece.slot], body, side ?? 'L');
          regions.set(key, [...mask.keys()].filter((vertex) => mask[vertex]));
        }
        const { points, skin } = shells[i];
        motion = sampleSide(body, fit, points, skin, poses, piece.slot, regions.get(key), tucked);
      }
      return { side, ok, issues, scale, metrics, motion };
    });
  }
  return { sha256: fighter.sha256, fits };
}

async function shard(fighters) {
  const only = process.env.ARMOR_AUDIT_PIECES?.split(',');
  const entries = only ? armor.filter((piece) => only.includes(piece.slug)) : armor;
  if (!entries.length) throw new Error('No matching armor pieces');
  const pieces = await Promise.all(entries.map(async (piece) => ({
    piece, input: pieceFromGLB(await verified(`arsenal/${piece.path}`, piece.sha256), piece.bounds),
  })));
  const weapons = await readWeapons();
  const results = {};
  for (const fighter of fighters) {
    results[fighter.id] = await inspect(fighter, pieces, weapons);
    console.log(`Audited ${fighter.id}`);
  }
  return results;
}

if (!isMainThread) {
  parentPort.postMessage(await shard(workerData));
} else {
  const [out = 'src/arsenal/motion-report.json', filter] = process.argv.slice(2);
  const fighters = filter ? fighterRoster.filter(({ id }) => filter.split(',').includes(id)) : fighterRoster;
  if (!fighters.length) throw new Error('No matching fighters');
  const count = Math.min(availableParallelism(), 6, fighters.length);
  const blocks = Array.from({ length: count }, (_, i) => fighters.filter((_, j) => j % count === i));
  const results = Object.assign({}, ...await Promise.all(blocks.map((workerData) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => { if (code) reject(new Error(`Audit worker exited with ${code}`)); });
  }))));
  const report = {
    schemaVersion: 1, arsenal: PACK.commit, roster: rosterCommit, limits: LIMITS, sampleRate: 10,
    motions: MOTIONS, scenarios: SCENARIOS, weapons: WEAPONS,
    fighters: Object.fromEntries(fighters.map(({ id }) => [id, results[id]])),
  };
  await writeFile(out, `${JSON.stringify(report)}\n`);
}
