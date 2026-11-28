import assert from 'node:assert/strict';
import test from 'node:test';
import { Duel, MAX_AMMO, PRESSURE_COST, sightHeight } from '../src/lab/duel.mjs';
import { MAX_HEALTH } from '../src/lab/rules.mjs';
import { COVER } from '../src/lab/traversal.mjs';

function match(opponent = 'dummy', range = 1.16) {
  const duel = new Duel({
    opponent,
    sampleBlade(_id, actor) {
      const y = actor.y + 1;
      return {
        base: [actor.x, y, actor.z],
        tip: [actor.x + Math.sin(actor.yaw) * 1.3, y, actor.z + Math.cos(actor.yaw) * 1.3],
      };
    },
  });
  duel.actors[0].x = -range / 2;
  duel.actors[1].x = range / 2;
  return duel;
}

function advance(duel, ticks, input = {}) {
  const cues = [];
  for (let index = 0; index < ticks; index++) {
    duel.step(index === 0 ? input : { ...input, action: undefined });
    cues.push(...duel.cues);
  }
  return cues;
}

test('fresh guard parries a cut and grants a single riposte', () => {
  const duel = match('duel');
  duel.decide = () => (duel.tick === 0 ? { action: 'light' } : {});
  const [player, rival] = duel.actors;
  advance(duel, 4);
  const defensive = advance(duel, 2, { guard: true });
  assert.equal(defensive.find((cue) => cue.kind === 'parry')?.owner, player.id);
  assert.equal(duel.combat.entities.get(player.id).health, MAX_HEALTH);
  const counter = advance(duel, 18, { action: 'riposte' });
  assert.equal(counter.find((cue) => cue.kind === 'counter')?.owner, player.id);
  assert.equal(counter.find((cue) => cue.kind === 'hit')?.attack, 'riposte');
  assert.equal(duel.combat.entities.get(rival.id).health, MAX_HEALTH - 10);
  assert.equal(advance(duel, 18, { action: 'riposte' }).some((cue) => cue.kind === 'counter'), false);
});

test('Ward stance can absorb a Breaker until its poise is exhausted', () => {
  const duel = match('duel');
  duel.decide = () => ({ guard: true, stance: 'ward' });
  advance(duel, 7);
  const [, rival] = duel.actors;
  const first = advance(duel, 36, { action: 'heavy' }).find((cue) => cue.kind === 'hit');
  assert.equal(first?.guard, true);
  assert.equal(first?.damage, 1);
  rival.poise = 10;
  rival.poiseRegen = duel.tick + 20;
  const next = advance(duel, 16, { action: 'heavy' });
  assert.equal(next.find((cue) => cue.kind === 'hit')?.poiseBroken, true);
  assert.equal(next.filter((cue) => cue.kind === 'poise').length, 1);
  assert.equal(rival.mode, 'stagger');
});

test('connected light can cancel recovery into a breaker and power an aimed shot', () => {
  const duel = match();
  const [player] = duel.actors;
  assert.equal(advance(duel, 9, { action: 'light' }).find((cue) => cue.kind === 'hit')?.attack, 'light');
  const followup = advance(duel, 20, { action: 'heavy' });
  assert.equal(followup.find((cue) => cue.kind === 'chain')?.chain, 2);
  assert.equal(followup.find((cue) => cue.kind === 'hit')?.attack, 'heavy');
  assert.equal(player.chain, 2);
  assert.ok(player.pressure >= PRESSURE_COST);
  advance(duel, 29, { aim: true });
  const pressure = player.pressure;
  const shot = advance(duel, 17, { aim: true, action: 'fire', element: 'storm' });
  assert.equal(shot.find((cue) => cue.kind === 'hit')?.damage, 6);
  assert.equal(shot.find((cue) => cue.kind === 'shot')?.element, 'storm');
  assert.equal(player.pressure, pressure - PRESSURE_COST);
  const punish = advance(duel, 10, { action: 'light' });
  assert.equal(punish.find((cue) => cue.kind === 'hit')?.damage, 9);
  assert.equal(punish.find((cue) => cue.kind === 'advantage')?.source, 'melee');
});

test('ranged shots stop at plinths and elevated shooters can clear the line', () => {
  const duel = match();
  const [player, rival] = duel.actors;
  const cover = COVER[0];
  Object.assign(player, { x: cover.x, z: cover.z - 1.36 });
  Object.assign(rival, { x: cover.x, z: cover.z + 1.36 });
  const blocked = advance(duel, 17, { action: 'fire' }).find((cue) => cue.kind === 'shot');
  assert.equal(blocked?.cover, true);
  assert.equal(blocked?.hit, false);
  assert.equal(blocked?.to[2], cover.z - cover.depth / 2);
  assert.equal(player.ammo, MAX_AMMO - 1);
  assert.equal(duel.combat.entities.get(rival.id).health, MAX_HEALTH);
  Object.assign(player, { z: cover.z });
  player.traversal.y = cover.height;
  const clear = advance(duel, 17, { action: 'fire' }).find((cue) => cue.kind === 'shot');
  assert.equal(clear?.cover, false);
  assert.equal(clear?.hit, true);
});

test('pointer direction controls a shot and reload only refills when it completes', () => {
  const duel = match('dummy', 4.8);
  const [player, rival] = duel.actors;
  player.ammo = 1;
  const aimPoint = { x: rival.x, y: sightHeight(rival), z: rival.z + 2 };
  const miss = advance(duel, 17, { aim: true, aimPoint, action: 'fire' });
  assert.equal(miss.find((cue) => cue.kind === 'shot')?.hit, false);
  assert.equal(player.ammo, 0);
  assert.equal(advance(duel, 1, { action: 'fire' }).filter((cue) => cue.kind === 'empty').length, 1);
  advance(duel, 21, { action: 'reload' });
  assert.equal(player.ammo, 0);
  assert.equal(advance(duel, 1).find((cue) => cue.kind === 'reload')?.ammo, MAX_AMMO);
});

test('a reload input after the shot survives the firing recovery', () => {
  const duel = match('dummy', 4.8);
  const [player] = duel.actors;
  const cues = advance(duel, 6, { action: 'fire' });
  assert.ok(cues.some((cue) => cue.kind === 'shot'));
  assert.equal(player.ammo, MAX_AMMO - 1);
  const reloaded = advance(duel, 37, { action: 'reload' });
  assert.ok(reloaded.some((cue) => cue.kind === 'reload'));
  assert.equal(player.ammo, MAX_AMMO);
});
