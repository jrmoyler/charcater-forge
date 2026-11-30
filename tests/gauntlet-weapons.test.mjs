import test from 'node:test';
import assert from 'node:assert/strict';
import { ArenaGame } from '../src/combat/game/ArenaGame.js';
import { MOVES } from '../src/combat/core/moves.js';
import { actionElapsed, actionMove, poseAt } from '../src/combat/core/rig.js';
import { clipStateForMove } from '../src/combat/animation-hooks.mjs';
import { combatMoves } from '../src/lab/combat-kit.mjs';
import { COMBOS, KI_PULSE } from '../src/combat/game/data.js';
import { resolve } from '../src/arsenal/registry.mjs';

const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('equipped weapon retimes each swing phase without swapping the weapon or scaling its edge', () => {
  const game = new ArenaGame({ waves: false });
  const host = game.host;
  const husk = host.fighters.get(game.spawnFoe('husk', [0, 0, 0]));
  host.attack(husk.id, 'foe-stab');
  const move = actionMove(husk.action);
  const sword = resolve('swords/longsword');
  assert.equal(husk.weapon, 'sword');
  assert.equal(move.windup, Math.round(MOVES['foe-stab'].windup * sword.timing.startupScale));
  assert.ok(move.active > MOVES['foe-stab'].active);
  assert.ok(move.recovery > MOVES['foe-stab'].recovery);
  assert.ok(move.kiScale > 1);
  const pose = poseAt(husk, husk.action.startTick + move.windup);
  near(distance(pose.edgeA, pose.edgeB), distance(sword.edge.base, sword.edge.tip));
  near(distance(pose.hand, pose.tip), distance(sword.grip.primary, sword.edge.tip));

  const clip = combatMoves.riposte;
  const clipTotal = clip.startup + clip.active + clip.recovery;
  near(clipStateForMove(move.id, move.activeStart, { move }).progress, clip.startup / clipTotal);
  near(clipStateForMove(move.id, move.activeEnd, { move }).progress, (clip.startup + clip.active) / clipTotal);

  const ravager = host.fighters.get(game.spawnFoe('ravager', [3, 0, 0]));
  host.attack(ravager.id, 'foe-cleave');
  assert.equal(actionMove(ravager.action), MOVES['foe-cleave']);
  assert.equal(ravager.weapon, 'greatblade');
});

test('a live swing commits within its contact window and hit-stop holds the pose and delays the ki pulse', () => {
  const game = new ArenaGame({ waves: false });
  const id = game.spawnFoe('husk', [0, 0, -1.2]);
  game.foes.get(id).passive = true;
  const target = game.host.ucsm.entities.get(id);
  const health = target.health;
  game.step({ light: true });
  const { player, host } = game;
  const swing = player.action;
  const move = actionMove(swing);
  const originalStart = swing.startTick;
  const damage = [];
  let contactTick;
  for (let i = 0; i < move.total + 10; i++) {
    game.step();
    const hits = game.drainEvents().filter((e) => e.kind === 'damage' && e.targetId === id);
    damage.push(...hits);
    if (!hits.length) continue;
    contactTick = hits[0].tick;
    assert.ok(contactTick > originalStart + move.windup && contactTick <= originalStart + move.windup + move.active);
    assert.ok(swing.holdUntil > contactTick);
    assert.equal(actionElapsed(swing, contactTick), contactTick - originalStart);
    assert.equal(actionElapsed(swing, swing.holdUntil), contactTick - originalStart);
  }
  assert.equal(damage.length, 1);
  near(health - target.health, damage[0].amount);
  assert.equal(game.p.pulse.open, swing.startTick + move.windup + move.active + KI_PULSE.open);
  assert.equal(game.p.pulse.spent, COMBOS.L.ki * move.kiScale);
  assert.equal(player.action, null);
  assert.ok(host.stats.committed > 0);
});

test('Lancer uses attack reach and pays its weapon ki cost when it claims a turn', () => {
  const game = new ArenaGame({ waves: false });
  const id = game.spawnFoe('lancer', [0, 0, 0]);
  const foe = game.host.fighters.get(id);
  const move = game.host.moveFor(foe, 'foe-lance');
  const ki = game.host.combat(foe);
  const state = game.foes.get(id);
  state.nextAttack = 0;
  game.host.place(game.player.id, [0, 0, -(move.engage + 0.25)]);
  game.step();
  assert.equal(foe.action, null);
  game.host.place(game.player.id, [0, 0, -(move.engage - 0.1)]);
  const before = ki.ki;
  game.step();
  assert.equal(actionMove(foe.action), move);
  near(before - ki.ki, 9 * move.kiScale);
  assert.equal(game.drainEvents().find((e) => e.kind === 'tell')?.windup, move.windup);
});
