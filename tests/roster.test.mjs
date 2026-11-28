import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { readRig } from './helpers/glb.mjs';
import { clips, mountFighter } from '../src/lab/fighter.js';
import { summarizeFrames } from '../src/lab/frame-metrics.mjs';
import { byRosterId, candidates, fighterRoster, modelSource, roster } from '../src/roster-data.js';

test('catalog covers all 30 game rigs and 128 unique named review assets', () => {
  assert.equal(fighterRoster.length, 30);
  assert.equal(candidates.length, 128);
  assert.equal(byRosterId.size, roster.length);
  assert.equal(new Set(roster.map(modelSource)).size, roster.length);
  const counts = Object.groupBy(candidates, ({ revision }) => revision);
  assert.deepEqual([counts.r08.length, counts.r07.length, counts.r05.length], [42, 3, 83]);
  assert.ok(candidates.every(({ revision }) => revision !== 'game'));
  for (const candidate of candidates.filter(({ revision }) => revision === 'r07')) {
    assert.match(candidate.refs[0], /^assets\/references\/proposed-expansion-/);
  }
});

test('every GLB has embedded textures, a skinned mesh and named motion clips', async () => {
  for (const { id, bytes } of roster) {
    const glb = await readFile(new URL(`../public/models/${id}.glb`, import.meta.url));
    assert.equal(glb.length, bytes, id);
    assert.equal(glb.readUInt32LE(4), 2, id);
    assert.equal(glb.readUInt32LE(8), glb.length, id);
    const manifest = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
    assert.ok(manifest.images?.length && manifest.images.every((image) => Number.isInteger(image.bufferView)), id);
    assert.ok(manifest.nodes.some((node) => Number.isInteger(node.skin) && Number.isInteger(node.mesh)), id);
    assert.ok(manifest.skins[0].joints.length >= 10, id);
    assert.ok(manifest.animations.length >= 3 && manifest.animations.every((clip) => clip.name && clip.channels.length), id);
  }
});

test('all 30 fighter rigs drive both Arsenal loadouts and every combat pose', async () => {
  const weaponSources = await Promise.all(['katana', 'greatsword'].map(readRig));
  for (const { id } of fighterRoster) {
    const source = await readRig(id);
    for (const weapon of weaponSources) {
      const fighter = mountFighter({ ...source, scene: clone(source.scene) }, { ...weapon, scene: clone(weapon.scene) });
      for (const mode of Object.keys(clips)) {
        fighter.pose({ x: 0, z: 0, yaw: Math.PI / 2, mode, clock: 17, progress: 0.45 });
        const { base, tip } = fighter.edges();
        assert.ok([...base, ...tip].every(Number.isFinite), `${id}: ${mode}`);
        assert.ok(Math.hypot(...tip.map((value, index) => value - base[index])) > 0.6, `${id}: ${mode} blade length`);
      }
    }
  }
});

test('benchmark keeps tail latency and rejects invalid intervals', () => {
  const intervals = [...Array(95).fill(16), ...Array(4).fill(40), 100];
  const result = summarizeFrames(intervals);
  assert.equal(result.fps, 56.18);
  assert.equal(result.p95Ms, 16);
  assert.equal(result.p99Ms, 40);
  assert.equal(result.framesOver33Ms, 5);
  assert.equal(result.framesOver50Ms, 1);
  assert.throws(() => summarizeFrames([]));
  assert.throws(() => summarizeFrames([16, NaN]));
  assert.throws(() => summarizeFrames([0]));
});
