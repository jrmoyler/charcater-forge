import test from 'node:test';
import assert from 'node:assert/strict';
import { ArenaGame } from '../src/combat/game/ArenaGame.js';
import { actionMove } from '../src/combat/core/rig.js';
import { MOVES, ARENA_MOVES } from '../src/combat/core/moves.js';
import { RECIPE_SPECS } from '../src/combat/core/recipes.js';
import { COMBOS, STANCES, GUNS, PLAYER } from '../src/combat/game/data.js';
import { groundAt, collide, PLATFORMS } from '../src/combat/game/terrain.js';

/** A foe parked in front of the player, facing it, with AI switched off. */
function duel({ arch = 'husk', dist = 1.6, facing = true } = {}) {
  const g = new ArenaGame({ waves: false });
  const id = g.spawnFoe(arch, [0, 0, -2.5 + dist]);
  const foe = g.host.fighters.get(id);
  foe.yaw = facing ? Math.PI : 0;
  g.player.yaw = 0;
  g.foes.get(id).passive = true; // a dummy: it only does what the test tells the host
  return { g, id, foe };
}

/** Run ticks, collecting controller events and the routed cue ids; keeps the presentation queue drained like the view does. */
function run(g, ticks, frame = () => ({})) {
  const events = [], cues = [];
  for (let i = 0; i < ticks; i++) {
    g.step(typeof frame === 'function' ? frame(i, g) : frame);
    cues.push(...g.host.presentation.drain().map((c) => c.presetId));
    events.push(...g.drainEvents());
  }
  return { events, cues };
}

const face = (g, id) => { const f = g.player, t = g.host.fighters.get(id); return Math.atan2(t.root[0] - f.root[0], t.root[2] - f.root[2]); };

test('arena move set: every string node resolves to a stance variant the rig can pose', () => {
  for (const [node, spec] of Object.entries(COMBOS)) {
    for (const s of Object.keys(STANCES)) {
      const m = MOVES[`${spec.move}@${s}`];
      assert.ok(m, `${node} → ${spec.move}@${s}`);
      assert.ok(m.windup > 0 && m.active > 0 && m.recovery > 0);
      assert.ok(RECIPE_SPECS[m.trail], `${m.id} trail ${m.trail} is a known recipe`);
    }
  }
  // high stance is slower than low stance
  assert.ok(ARENA_MOVES['k-cut@high'].total > ARENA_MOVES['k-cut@low'].total);
});

test('a light string lands through sweep → UCSM → router, and health loss equals committed damage', () => {
  const { g, id } = duel();
  const before = g.host.ucsm.entities.get(id).health;
  const { events, cues } = run(g, 120, (i) => ({ light: i % 8 === 0, aimYaw: face(g, id) }));
  const dmg = events.filter((e) => e.kind === 'damage' && e.targetId === id);
  assert.ok(dmg.length >= 2, `string connected (${dmg.length} hits)`);
  const lost = before - g.host.ucsm.entities.get(id).health;
  const committed = dmg.reduce((a, e) => a + e.amount, 0);
  assert.ok(Math.abs(lost - Math.min(before, committed)) < 1e-6, `lost ${lost} vs committed ${committed}`);
  assert.ok(cues.some((c) => c.startsWith('fx:contact-impact/')), 'contact recipe routed');
  assert.ok(cues.some((c) => c.startsWith('fx:weapon-trails/')), 'trail recipe routed');
  assert.ok(events.some((e) => e.kind === 'attack' && e.node === 'LL'), 'string advanced to its second node');
});

test('deterministic: the same input stream replays the same fight', () => {
  const script = (i, g) => {
    const f = g.player, foes = g._liveFoes();
    if (!foes.length) return {};
    const t = foes[0], dx = t.root[0] - f.root[0], dz = t.root[2] - f.root[2], d = Math.hypot(dx, dz);
    return { move: d > 1.8 ? [dx / d, dz / d] : [0, 0], aimYaw: Math.atan2(dx, dz), light: i % 9 === 0, heavy: i % 47 === 0, dodge: i % 61 === 30, pulse: i % 13 === 0, ability: [i === 200, i === 320, i === 260, false], aimDir: [dx / d, 0, dz / d], camPos: [f.root[0], 1.5, f.root[2]] };
  };
  const ser = () => { const g = new ArenaGame(); const { events } = run(g, 900, (i) => script(i, g)); return events.filter((e) => e.kind === 'damage').map((e) => `${e.tick}|${e.targetId}|${e.amount.toFixed(4)}|${e.health.toFixed(4)}`).join('\n'); };
  const a = ser(), b = ser();
  assert.ok(a.length > 0);
  assert.equal(a, b);
});

test('dodge frames: an attack that lands inside them is evaded, early enough is a perfect dodge (slowed time)', () => {
  const { g, id, foe } = duel({ dist: 1.3 });
  g.host.attack(id, 'foe-slash', { damage: 6 });
  const m = actionMove(foe.action);
  const hp = g.playerEntity.health + g.playerEntity.shields;
  const { events } = run(g, m.total + 4, (i, gg) => { if (gg.p.dodge) gg.p.dodge.dir = [0, 0, 0]; return { dodge: i === m.windup + 1 }; });
  assert.ok(events.some((e) => e.kind === 'evade' && e.targetId === 'player'), 'evaded');
  assert.ok(events.some((e) => e.kind === 'flow'), 'perfect dodge opened slowed time');
  assert.equal(g.playerEntity.health + g.playerEntity.shields, hp, 'no damage taken');
  void foe;
});

test('perfect parry: guard raised just before contact staggers the attacker and drains its ki', () => {
  const { g, id, foe } = duel({ dist: 1.3 });
  const kiBefore = g.host.combat(g.host.fighters.get(id)).ki;
  g.host.attack(id, 'foe-slash', { damage: 6 });
  const m = actionMove(foe.action);
  const { events, cues } = run(g, m.total + 2, (i) => ({ guard: i >= m.windup, aimYaw: face(g, id) }));
  assert.ok(events.some((e) => e.kind === 'parry' && e.targetId === 'player'), 'parried');
  assert.ok(cues.includes('fx:blocks-counters/parry-perfect'));
  assert.ok(g.host.combat(g.host.fighters.get(id)).ki < kiBefore - 30, 'attacker lost ki');
});

test('unblockable attacks crush a raised guard', () => {
  const { g, id } = duel({ arch: 'ravager', dist: 1.6 });
  g.host.attack(id, 'foe-cleave', { damage: 10, unblockable: true });
  const m = MOVES['foe-cleave'];
  const { events } = run(g, m.total + 2, () => ({ guard: true, aimYaw: face(g, id) }));
  assert.ok(events.some((e) => e.kind === 'guard-crush' && e.targetId === 'player') || events.some((e) => e.kind === 'damage' && e.targetId === 'player' && e.resolution === 'guard-crush'), 'guard crushed');
  assert.ok(!events.some((e) => e.kind === 'parry'), 'no parry on a red attack');
});

test('backstab: hitting a foe from behind multiplies the blow', () => {
  const front = duel({ facing: true }), back = duel({ facing: false });
  const hit = (d) => run(d.g, 40, (i) => ({ light: i === 0, aimYaw: face(d.g, d.id) })).events.find((e) => e.kind === 'damage' && e.targetId === d.id);
  const a = hit(front), b = hit(back);
  assert.ok(a && b);
  assert.ok(b.mods.includes('Backstab'));
  assert.ok(b.amount > a.amount * 1.3, `${b.amount} vs ${a.amount}`);
});

test('ki break → finisher: a broken foe is obliterated, drops health orbs', () => {
  const { g, id, foe } = duel();
  g.host.combat(foe).ki = 1;
  let ev = run(g, 40, (i) => ({ light: i === 0, aimYaw: face(g, id) })).events;
  assert.ok(ev.some((e) => e.kind === 'broken' && e.targetId === id), 'broken');
  g.playerEntity.health = 50;
  ev = run(g, 90, (i) => ({ finisher: i === 0 })).events;
  assert.ok(ev.some((e) => e.kind === 'finisher-start'), 'finisher started');
  assert.ok(ev.some((e) => e.kind === 'damage' && e.targetId === id && e.killed && e.tag === 'finisher'), 'killed by the finisher through UCSM');
  const orbs = g.pickups.filter((p) => p.kind === 'health').length + ev.filter((e) => e.kind === 'pickup' && e.item === 'health').length;
  assert.ok(orbs >= 3, `health orbs dropped (${orbs})`);
  assert.ok(g.playerEntity.health > 50, 'orbs heal');
});

test('ki pulse: pressing R in the window after a string recovers spent ki', () => {
  const { g, id } = duel();
  run(g, 1, { light: true, aimYaw: face(g, id) });
  const c = g.host.combat(g.player);
  const spent = PLAYER.ki - c.ki;
  assert.ok(spent > 0);
  const m = MOVES[g.player.action.move];
  run(g, m.windup + m.active + 4);
  const kiBefore = c.ki;
  const { events } = run(g, 1, { pulse: true });
  const pulse = events.find((e) => e.kind === 'ki-pulse');
  assert.ok(pulse, 'pulse fired');
  assert.ok(c.ki > kiBefore, 'ki recovered');
});

test('blade mode: a cut on a weakened foe severs it and opens the core (zandatsu heals fully)', () => {
  const { g, id } = duel({ dist: 1.8 });
  g.host.ucsm.entities.get(id).health = 8;
  g.playerEntity.health = 40;
  let { events } = run(g, 4, (i) => ({ blade: true, cut: i === 2, cutAngle: 0.6, aimYaw: face(g, id) }));
  events = events.concat(run(g, 3, { blade: true, aimYaw: face(g, id) }).events);
  assert.ok(events.some((e) => e.kind === 'sever' && e.targetId === id), 'severed');
  assert.ok(g.p.core, 'core exposed');
  run(g, 1, { finisher: true });
  assert.equal(g.playerEntity.health, g.playerEntity.maxHealth, 'zandatsu restored health');
});

test('guns: hitscan pellets commit through UCSM, headshots are flagged, platforms block line of fire', () => {
  const { g, id } = duel({ dist: 4 });
  run(g, 1, { swap: true });
  assert.equal(g.p.mode, 'gun');
  const foe = g.host.fighters.get(id);
  const aimAt = (y) => { const f = g.player; const to = [foe.root[0] - f.root[0], foe.root[1] + y - (f.root[1] + 1.5), foe.root[2] - f.root[2]]; const d = Math.hypot(...to); return { aimYaw: face(g, id), aimDir: to.map((v) => v / d), camPos: [f.root[0], f.root[1] + 1.5, f.root[2]] }; };
  g.p.gun = 'lancet';
  const { events } = run(g, 30, (i) => ({ ...aimAt(1.65), fire: i % 5 === 0, fireHeld: true, aim: true }));
  const hits = events.filter((e) => e.kind === 'damage' && e.targetId === id);
  assert.ok(hits.length > 0, 'rifle hits');
  assert.ok(hits.some((e) => e.mods.includes('Headshot')), 'headshot');
  assert.ok(events.some((e) => e.kind === 'shot'), 'shot notification for tracers');
  // platform cover: a ray straight into a platform side stops there
  const p = PLATFORMS[0];
  const o = [p.x * 1.4, 0.5, p.z * 1.4], d = [-p.x, 0, -p.z].map((v, _, a) => v / Math.hypot(a[0], a[2]));
  assert.equal(g.host.raycast(o, d, 30).kind, 'platform');
});

test('elemental setup: Deluge soaks, Tempest then sets off a committed UCSM reaction', () => {
  const { g, id } = duel({ dist: 3.5 });
  g.p.energy = 100;
  const foe = g.host.fighters.get(id);
  const at = (f) => { const p = g.player.root; const to = [f.root[0] - p[0], 0 - 1.5 - p[1], f.root[2] - p[2]]; const d = Math.hypot(...to); return { aimDir: to.map((v) => v / d), camPos: [p[0], p[1] + 1.5, p[2]] }; };
  let ev = run(g, 6, (i) => ({ ...at(foe), ability: [false, false, i === 0, false] })).events;
  assert.ok(ev.some((e) => e.kind === 'ability' && e.ability === 'deluge'));
  ev = run(g, 10, (i) => ({ ...at(foe), ability: [false, i === 0, false, false] })).events;
  assert.ok(ev.some((e) => e.kind === 'reaction'), `a reaction fired: ${ev.filter((e) => e.kind === 'reaction').map((e) => e.name)}`);
});

test('tactical focus: the world freezes while planning, previews name reactions, execution commits once', () => {
  const { g, id } = duel({ dist: 4 });
  g.tactical.charges = 3;
  g.host.cast('player', 'water', g.host.fighters.get(id).root, { radius: 2, durationTicks: 300 });
  run(g, 2);
  assert.ok(g.enterTactical());
  const tick = g.tick;
  run(g, 30);
  assert.equal(g.tick, tick, 'no ticks while planning');
  g.tactical.element = 'storm';
  const pv = g.previewAction('cast', id);
  assert.ok(pv.ok && pv.regions.some((r) => r.element === 'water'));
  assert.ok(pv.reactions.length > 0, `preview names the reaction (${pv.reactions})`);
  const strike = g.previewAction('strike', id);
  assert.ok(strike.mods.includes('Backstab') && strike.damage[1] > strike.damage[0]);
  assert.ok(g.planAction('strike', id));
  assert.ok(g.planAction('shove', id));
  assert.ok(g.executeTactical());
  assert.equal(g.tactical.charges, 1);
  const { events } = run(g, 120);
  const dmg = events.filter((e) => e.kind === 'damage' && e.targetId === id && e.tag === 'plan');
  assert.equal(dmg.length, 2, 'each planned action committed exactly once');
  assert.ok(events.some((e) => e.kind === 'roll'), 'd20 rolled');
  assert.ok(!g.tactical.executing);
});

test('enemies take turns: never more than the token count swing at once', () => {
  const g = new ArenaGame({ waves: false });
  for (let i = 0; i < 5; i++) g.spawnFoe('husk', [Math.sin(i) * 3, 0, Math.cos(i) * 3]);
  let maxSwinging = 0;
  run(g, 400, () => { const n = g._liveFoes().filter((f) => f.action).length; maxSwinging = Math.max(maxSwinging, n); return { guard: true }; });
  assert.ok(maxSwinging >= 1 && maxSwinging <= 2, `max simultaneous attackers ${maxSwinging}`);
});

test('waves spawn, clear and advance', () => {
  const g = new ArenaGame();
  let ev = run(g, 120).events;
  assert.ok(ev.some((e) => e.kind === 'wave' && e.index === 0));
  assert.equal(g._liveFoes().length, 3);
  for (const f of g._liveFoes()) g.host.directHit(g.player, f, { damage: 100, abilityUid: 'test/kill', castId: `t:${f.id}` });
  ev = run(g, 260).events;
  assert.ok(ev.some((e) => e.kind === 'wave-clear'));
  assert.ok(ev.some((e) => e.kind === 'wave' && e.index === 1));
});

test('terrain: platforms raise the floor and push bodies out of their sides', () => {
  const p = PLATFORMS[0];
  assert.equal(groundAt(p.x, p.z), p.h);
  const [x, z] = collide(p.x, p.z, 0, 0.4);
  assert.ok(Math.hypot(x - p.x, z - p.z) > 1, 'pushed out');
  const [x2, z2] = collide(p.x, p.z, p.h, 0.4);
  assert.ok(Math.hypot(x2 - p.x, z2 - p.z) < 1e-9, 'standing on top is fine');
  assert.ok(GUNS.breaker.pellets > 1);
});
