import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { Duel } from '../src/lab/duel.mjs';
import { fighters, mountFighter } from '../src/lab/fighter.js';
import { bladeContact, MAX_HEALTH } from '../src/lab/rules.mjs';

const input = { x: 0, z: 0 };

async function readRig(name) {
  const source = await readFile(new URL(`../public/models/${name}.glb`, import.meta.url));
  const end = 20 + source.readUInt32LE(12);
  const manifest = JSON.parse(source.toString('utf8', 20, end));
  // Preserve real bones, animation data and attachments. Headless Node has no image decoder.
  for (const property of ['images', 'textures', 'samplers', 'materials']) delete manifest[property];
  for (const mesh of manifest.meshes) for (const primitive of mesh.primitives) delete primitive.material;
  const json = Buffer.from(JSON.stringify(manifest));
  const padding = Buffer.alloc((4 - json.length % 4) % 4, 32);
  const glb = Buffer.concat([source.subarray(0, 20), json, padding, source.subarray(end)]);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(json.length + padding.length, 12);
  const data = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  return new GLTFLoader().parseAsync(data, '');
}

const sources = await Promise.all(fighters.map(async (f) => [f.id, await readRig(f.model), await readRig(f.weapon)]));
function match(opponent = 'dummy', climate = 'dry') {
  const views = new Map(sources.map(([id, body, weapon]) => [id, mountFighter({ ...body, scene: clone(body.scene) }, { ...weapon, scene: clone(weapon.scene) })]));
  return new Duel({
    opponent,
    climate,
    sampleBlade(id, state) {
      const view = views.get(id);
      view.pose(state);
      return view.edges();
    },
  });
}

function advance(duel, ticks, next = input) {
  const cues = [];
  for (let tick = 0; tick < ticks; tick++) {
    duel.step(tick === 0 ? next : { ...next, action: undefined });
    cues.push(...duel.cues);
  }
  return cues;
}

function approach(duel) {
  advance(duel, 44, { x: 1, z: 0 });
}

test('real Aetherion grip and Arsenal edge nodes land once per swing', () => {
  const duel = match();
  assert.equal(advance(duel, 22, { ...input, action: 'light' }).some((c) => c.kind === 'hit'), false);
  approach(duel);
  const cut = advance(duel, 26, { ...input, action: 'light' }).filter((c) => c.kind === 'hit');
  assert.deepEqual(cut.map((c) => c.damage), [7]);
  const breaker = advance(duel, 38, { ...input, action: 'heavy' }).filter((c) => c.kind === 'hit');
  assert.deepEqual(breaker.map((c) => c.damage), [10]);
  assert.equal(duel.combat.entities.get('rime').health, MAX_HEALTH - 17);
});

test('guard reduces a quick cut and a breaker spends guard stamina and staggers', () => {
  const duel = match('guard');
  approach(duel);
  const cut = advance(duel, 25, { ...input, action: 'light' }).find((c) => c.kind === 'hit');
  assert.equal(cut.guard, true);
  assert.equal(cut.damage, 1);
  const heavy = advance(duel, 16, { ...input, action: 'heavy' }).find((c) => c.kind === 'hit');
  assert.equal(heavy.broken, true);
  assert.equal(duel.actors[1].mode, 'stagger');
  assert.ok(duel.actors[1].stamina < 60);
});

test('fire and frost create a single thermal shock on wet stone', () => {
  const duel = match('dummy', 'rain');
  advance(duel, 100);
  assert.ok(duel.surface.sample(0, 0).wetness > 0);
  const first = advance(duel, 37, { ...input, action: 'cast', element: 'fire' });
  assert.equal(first.filter((c) => c.kind === 'hit').length, 1);
  const second = advance(duel, 34, { ...input, action: 'cast', element: 'frost' });
  assert.equal(second.filter((c) => c.kind === 'reaction' && c.name === 'Thermal Shock').length, 1);
  assert.equal(duel.combat.recentEvents.filter((event) => event.type === 'terrain-impact' && event.depth === 0).length, 2);
  assert.ok(duel.surface.sample(2.4, 0).ice > 0);
});

test('sweeps reject space above the character and catch crossings between ticks', () => {
  const above = { base: [0, 2, -1], tip: [0, 2, 1] };
  assert.equal(bladeContact(above, above, { x: 0, z: 0 }), false);
  const left = { base: [-1, 1, -1], tip: [-1, 1, 1] };
  const right = { base: [1, 1, -1], tip: [1, 1, 1] };
  assert.equal(bladeContact(left, right, { x: 0, z: 0 }), true);
});
