import assert from 'node:assert/strict';
import test from 'node:test';
import { combatMoves } from '../src/lab/combat-kit.mjs';
import { fighters, mountFighter } from '../src/lab/fighter.js';
import { duration } from '../src/lab/rules.mjs';
import { readRig } from './helpers/glb.mjs';

const idle = { mode: 'idle', stance: 'edge', x: 0, z: 0, yaw: 0, progress: 0, clock: 0, action: 0 };

async function viewOf(fighter) {
  const [body, weapon] = await Promise.all([readRig(fighter.model), readRig(fighter.weapon)]);
  return mountFighter(body, weapon, fighter);
}

test('displayed blade matches the fixed-step blade during active frames after a guard and impact', async () => {
  const view = await viewOf(fighters[1]);
  for (const mode of ['light', 'heavy', 'riposte']) {
    for (let frame = 0; frame < 12; frame++) view.animate({ ...idle, mode: 'guard', stance: 'ward' }, 1 / 60);
    view.impact(1, 0, 1);

    const move = combatMoves[mode];
    const age = move.startup + 1;
    const strike = {
      ...idle, mode, age, action: 1, yaw: Math.PI * 0.63, x: 0.25, z: 0.1, stance: 'ward',
      progress: age / duration(move), traversal: { phase: 'vault', progress: 0.4, y: 0.8, dx: 0, dz: 1 },
    };
    view.animate(strike, 1 / 60);
    const rendered = view.edges();
    view.pose(strike);
    const sampled = view.edges();
    for (const key of ['base', 'tip']) {
      assert.ok(rendered[key].every((value, axis) => Math.abs(value - sampled[key][axis]) < 1e-7), mode);
    }
  }
});

test('the visible projector muzzle follows its aiming hand and world elevation', async () => {
  const view = await viewOf(fighters[0]);
  const state = { ...idle, mode: 'fire', progress: combatMoves.fire.startup / duration(combatMoves.fire) };
  view.pose(state);
  const hand = view.anchor('handL');
  const muzzle = view.anchor('muzzle');
  assert.ok(muzzle.z > hand.z + 0.24);

  view.pose({ ...state, y: 1.2 });
  const raisedMuzzle = view.anchor('muzzle');
  assert.ok(Math.abs(raisedMuzzle.y - muzzle.y - 1.2) < 1e-7);
  assert.ok(Math.abs(raisedMuzzle.z - muzzle.z) < 1e-7);
});
