import assert from 'node:assert/strict';
import test from 'node:test';
import { ARENA_RADIUS, FIGHTER_RADIUS } from '../src/lab/rules.mjs';
import {
  COVER, TRAVERSAL_MOVES, constrainTraversal, createTraversal, isAirborne,
  groundHeightAt, interruptTraversal, startTraversal, stepTraversal, traceCover,
} from '../src/lab/traversal.mjs';

function fighter(x = 0, z = 0) {
  return { id: 'kiln', x, z, yaw: 0, stamina: 100, traversal: createTraversal() };
}

function advance(actor, frames, input = {}, friction = 1) {
  const cues = [];
  for (let frame = 0; frame < frames; frame++) {
    const event = stepTraversal(actor, input, friction);
    if (event) cues.push(event);
  }
  return cues;
}

test('a skid vault carries speed and gets higher than a normal vault', () => {
  const direction = { x: 1, z: 0 };
  const normal = fighter();
  const plain = startTraversal(normal, { action: 'vault', ...direction }, 1);
  assert.equal(plain.chained, false);
  advance(normal, 12, direction);

  const boosted = fighter();
  startTraversal(boosted, { action: 'skid', ...direction }, 1);
  advance(boosted, 2, direction);
  const launch = startTraversal(boosted, { action: 'vault', ...direction }, 1);
  assert.equal(launch.chained, true);
  assert.ok(launch.speed > plain.speed);
  advance(boosted, 12, direction);
  assert.ok(boosted.traversal.y > normal.traversal.y + 0.3);
  assert.equal(boosted.stamina, 100 - TRAVERSAL_MOVES.skid.cost - TRAVERSAL_MOVES.vault.cost);
});

test('surge is limited to one per airtime and restores on actual landing', () => {
  const actor = fighter();
  startTraversal(actor, { action: 'vault' }, 1);
  assert.equal(isAirborne(actor), true);
  advance(actor, 5);
  const surge = startTraversal(actor, { action: 'surge', x: 1 }, 1);
  assert.ok(surge.speed >= 12);
  assert.equal(surge.dx, 1);
  advance(actor, 7);
  assert.equal(isAirborne(actor), true);
  assert.equal(startTraversal(actor, { action: 'surge' }, 1), null);
  const landings = advance(actor, 40);
  assert.equal(landings.length, 1);
  assert.equal(landings[0].kind, 'land');
  assert.equal(landings[0].y, 0);
  assert.equal(isAirborne(actor), false);
  assert.equal(actor.traversal.airDash, false);
  assert.equal(startTraversal(actor, { action: 'surge' }, 1).kind, 'surge');
  actor.stamina = 0;
  advance(actor, 12);
  assert.equal(startTraversal(actor, { action: 'skid' }, 1), null);
});

test('skids carry farther with low grip and the rim preserves tangential speed', () => {
  const dry = fighter();
  const icy = fighter();
  startTraversal(dry, { action: 'skid', z: 1 }, 1);
  startTraversal(icy, { action: 'skid', z: 1 }, 0.45);
  advance(dry, 30, {}, 1);
  advance(icy, 30, {}, 0.45);
  assert.ok(icy.z > dry.z + 0.7);

  const rim = fighter(ARENA_RADIUS - 0.01);
  startTraversal(rim, { action: 'surge', x: 1, z: 1 }, 1);
  advance(rim, 1);
  assert.ok(Math.abs(Math.hypot(rim.x, rim.z) - ARENA_RADIUS) < 1e-8);
  assert.ok(rim.traversal.vz > 1);
  assert.ok(Math.abs(rim.traversal.vx * rim.x + rim.traversal.vz * rim.z) < 1e-8);
});

test('interrupting in midair removes momentum while gravity still lands the fighter', () => {
  const actor = fighter();
  startTraversal(actor, { action: 'vault', x: 1 }, 1);
  advance(actor, 8);
  interruptTraversal(actor);
  const { x, z } = actor;
  assert.equal(isAirborne(actor), true);
  assert.equal(advance(actor, 40).filter(({ kind }) => kind === 'land').length, 1);
  assert.deepEqual([actor.x, actor.z, actor.traversal.y], [x, z, 0]);
});

test('cover blocks ground travel and low rays, supports vault landings, and permits stepping off', () => {
  const box = COVER[0];
  const zFront = box.z - box.depth / 2;
  const actor = fighter(box.x, zFront - 0.8);
  const from = { x: actor.x, z: actor.z };
  actor.z = box.z + box.depth;
  constrainTraversal(actor, from);
  assert.ok(Math.abs(actor.z - (zFront - FIGHTER_RADIUS)) < 1e-8);

  const hit = traceCover([box.x, 0.9, zFront - 2], [box.x, 0.9, zFront + 2]);
  assert.deepEqual(hit, { x: box.x, y: 0.9, z: zFront, t: 0.5 });
  assert.equal(traceCover([box.x, 1.4, zFront - 2], [box.x, 1.4, zFront + 2]), null);

  startTraversal(actor, { action: 'vault', z: 1 }, 1);
  const [landing] = advance(actor, 35, { z: 1 });
  assert.equal(landing.y, box.height);
  assert.equal(groundHeightAt(actor.x, actor.z), box.height);
  assert.equal(isAirborne(actor), false);
  const deck = { x: actor.x, z: actor.z };
  actor.z = box.z + box.depth;
  constrainTraversal(actor, deck);
  assert.equal(isAirborne(actor), true);
  assert.equal(advance(actor, 30)[0].y, 0);
});
