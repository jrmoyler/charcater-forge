// Weapon handling → frame data, shield guard data, conform/tuck armor fitting, gauntlet loadouts,
// the HDR highlight shoulder and the adaptive resolution governor.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { armor, resolve, weapons } from '../src/arsenal/registry.mjs';
import { LIMITS, clearance, conformShell, fitSides, tuckBody } from '../src/arsenal/fit.mjs';
import { bodyFromGLB, pieceFromGLB } from '../src/arsenal/fit-node.mjs';
import report from '../src/arsenal/fit-report.json' with { type: 'json' };
import { REFERENCE_FRAMES, combatMoves, frameData, handlingFromWeapon } from '../src/lab/combat-kit.mjs';
import { Duel, poseState } from '../src/lab/duel.mjs';
import { duration } from '../src/lab/rules.mjs';
import { FOE_LOADOUT, GAUNTLET_ARSENAL, GUN_MODELS } from '../src/combat/game/foe-roster.mjs';
import { GUN_ORDER } from '../src/combat/game/data.js';
import { shoulder } from '../src/fx/highlight.js';
import { ResolutionGovernor } from '../src/lab/quality.mjs';

const frames = (key) => frameData(handlingFromWeapon(resolve(key)));

test('weapon weight and reach set swing frame data', () => {
  const katana = frames('katana');
  for (const mode of ['light', 'heavy', 'riposte']) {
    assert.ok(Math.abs(duration(katana[mode]) - duration(combatMoves[mode])) <= 1, `katana ${mode} stays at the reference timing`);
  }
  const heavy = frames('greatsword'), halberd = frames('halberd'), dagger = frames('dagger');
  assert.ok(heavy.light.startup > katana.light.startup && heavy.heavy.recovery > katana.heavy.recovery, 'greatsword winds up and recovers slower');
  assert.ok(dagger.light.startup <= katana.light.startup && duration(dagger.light) < duration(katana.light), 'dagger is quicker');
  assert.ok(heavy.light.cost > dagger.light.cost, 'mass sets stamina cost');
  assert.ok(heavy.hitStop > dagger.hitStop && heavy.poise > dagger.poise);
  assert.ok(halberd.lungeStop > katana.lungeStop && halberd.engage > katana.engage, 'reach stops the lunge and the AI farther out');
  for (const w of weapons) {
    const f = frameData(handlingFromWeapon(w));
    for (const mode of ['light', 'heavy', 'riposte']) assert.ok(f[mode].startup >= 2 && f[mode].active >= 2 && f[mode].recovery >= 3, `${w.id} ${mode}`);
  }
  const shield = frames('round-shield');
  assert.equal(shield.parryBonus, 1);
  assert.ok(shield.guard < 1);
  assert.equal(resolve('round-shield').handling.guardPose, 'shield-block');
  assert.ok(!resolve('round-shield').flags.includes('needs-shield-guard-pose'));
});

test('the duel runs each fighter on its own weapon frames, and the pose state carries them', () => {
  const duel = new Duel({
    opponent: 'dummy',
    handling: [handlingFromWeapon(resolve('greatsword')), null],
    sampleBlade: (_id, a) => ({ base: [a.x, 1, a.z], tip: [a.x + Math.sin(a.yaw), 1, a.z + Math.cos(a.yaw)] }),
  });
  const [player, rival] = duel.actors;
  assert.equal(rival.frames, REFERENCE_FRAMES);
  duel.step({ action: 'light' });
  let ticks = 1;
  while (player.mode === 'light' && ticks < 120) { duel.step({}); ticks++; }
  assert.equal(ticks, duration(player.frames.light) + 1, 'the swing lasts its scaled duration (plus the input tick)');
  assert.ok(ticks > duration(combatMoves.light));
  player.mode = 'heavy'; player.age = 3;
  assert.deepEqual(poseState(player, duel.tick).moveFrames, player.frames.heavy);
});

test('conform and tuck clear a shell without moving uncovered skin', () => {
  // A unit cylinder of "body" inside a thinner cylinder shell.
  const ring = (r, n = 64, rows = 10) => {
    const out = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI; out.push(Math.cos(a) * r, 0.02 + j * 0.03, Math.sin(a) * r); }
    return Float32Array.from(out);
  };
  const body = ring(0.1), shell = ring(0.08);
  assert.ok(clearance(body, shell).clipFraction > 0.9);
  const conformed = conformShell(body, shell, { maxPush: 0.05 });
  assert.equal(conformed.points.length, shell.length);
  assert.ok(conformed.maxPush > 0.01 && conformed.maxPush <= 0.05 + 1e-6);
  assert.equal(clearance(body, conformed.points).clipFraction, 0);
  // A cap the push cannot cover leaves clipping for tuck, which pulls the body in; skin outside the shell's height stays.
  const capped = conformShell(body, shell, { maxPush: 0.004 });
  assert.ok(clearance(body, capped.points).clipFraction > 0.5, 'the cap leaves clipping');
  const outside = Float32Array.from([...body, 0.1, 0.9, 0]);
  const tucked = tuckBody(outside, capped.points, { maxTuck: 0.03 });
  assert.equal(clearance(tucked.points, capped.points).clipFraction, 0);
  assert.deepEqual([...tucked.points.slice(-3)], [0.1, 0.9, 0].map(Math.fround));
});

test('gloves, masks and leggings now fit real rigs, with conformed geometry and paired sizing', async () => {
  const s = report.summary;
  assert.ok(s.clean >= 1500, `clean fits ${s.clean}`);
  for (const slot of ['glove', 'mask', 'legs']) assert.ok(s.bySlot[slot].clean > 100, slot);
  const body = bodyFromGLB(await readFile(new URL('../public/models/oath-02-ninja.glb', import.meta.url)));
  const glove = armor.find((p) => p.slot === 'glove');
  const input = pieceFromGLB(await readFile(new URL(`../public/arsenal/${glove.path}`, import.meta.url)), glove.bounds);
  const sides = fitSides('glove', body, input);
  assert.deepEqual(sides[0].scale, sides[1].scale, 'left and right gloves are one size');
  for (const fit of sides) {
    assert.ok(fit.ok, fit.issues.join());
    assert.equal(fit.points.length, input.points.length);
    assert.ok(fit.metrics.clipFraction <= LIMITS.clip);
    if (fit.tuck) for (const i of fit.tuck.indices) assert.ok(i >= 0 && i < body.dominant.length);
  }
});

test('gauntlet foes and guns map onto Arsenal items of the right class', () => {
  assert.equal(resolve(FOE_LOADOUT.husk.weapon).weaponClass, 'blade');
  assert.equal(resolve(FOE_LOADOUT.lancer.weapon).weaponClass, 'polearm');
  assert.equal(resolve(FOE_LOADOUT.warden.offhand).weaponClass, 'shield');
  assert.equal(resolve(FOE_LOADOUT.marksman.weapon).weaponClass, 'crossbow');
  assert.equal(FOE_LOADOUT.ravager, null);
  assert.deepEqual(Object.keys(GUN_MODELS).sort(), [...GUN_ORDER].sort());
  for (const id of Object.values(GUN_MODELS)) assert.ok(resolve(id).ranged, id);
  for (const id of GAUNTLET_ARSENAL) assert.equal(resolve(id)?.kind, 'weapon', id);
});

test('the highlight shoulder keeps hue and leaves normal values alone', () => {
  assert.deepEqual(shoulder([0.8, 0.5, 0.2]), [0.8, 0.5, 0.2]);
  assert.deepEqual(shoulder([NaN, 1, 1]), [0, 0, 0]);
  const hot = shoulder([30, 12, 3]);
  assert.ok(Math.max(...hot) <= 5);
  assert.ok(hot[2] / hot[0] < 3 / 30 && hot[1] / hot[0] < 12 / 30, 'weak channels fall faster: saturation survives');
  const white = shoulder([20, 20, 20]);
  assert.ok(Math.abs(white[0] - white[2]) < 1e-9, 'neutral stays neutral');
});

test('the resolution governor trims on slow windows and recovers on calm ones', () => {
  const g = new ResolutionGovernor({ base: 1.6, window: 10 });
  let changed = null;
  for (let i = 0; i < 10; i++) changed = g.sample(30) ?? changed;
  assert.equal(changed, 1.44);
  for (let i = 0; i < 200; i++) g.sample(40);
  assert.equal(g.ratio, g.min);
  for (let i = 0; i < 2000; i++) g.sample(8);
  assert.equal(g.ratio, 1.6);
  assert.equal(g.sample(900), null, 'stalls are ignored');
});
