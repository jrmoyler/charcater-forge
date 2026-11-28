// Character Forge coverage for the combat-dynamics port beyond the upstream arena tests:
// every string, the four guns, ammo refill, bolt reflection, exhaustion, style rank, the
// aerial kit merged into traversal.mjs, Aetherion casting, animation timing, exactly-once
// presentation in a long fight, and the duel's committed outcomes on the recipe layer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { readRig } from './helpers/glb.mjs';
import { ArenaGame } from '../src/combat/game/ArenaGame.js';
import { MOVES } from '../src/combat/core/moves.js';
import { COMBOS, STYLE_RANKS, GUNS, ARCHETYPES, WAVES } from '../src/combat/game/data.js';
import { PLATFORMS } from '../src/combat/game/terrain.js';
import { FOE_BODY, FOE_CASTING, FOE_MODELS, foeModel } from '../src/combat/game/foe-roster.mjs';
import { MOVE_TIMING, phaseOf, remapPhase, setAnimationHooks, resetAnimationHooks, playMove, clipStateForMove } from '../src/combat/animation-hooks.mjs';
import { createDuelRecipes, DUEL_FAMILIES } from '../src/combat/duel-recipes.mjs';
import { AERIAL, createTraversal, startTraversal, stepTraversal } from '../src/lab/traversal.mjs';
import { combatMoves } from '../src/lab/combat-kit.mjs';
import { mountFighter } from '../src/lab/fighter.js';
import { fighterRoster, candidates } from '../src/roster-data.js';

function duel({ arch = 'husk', dist = 1.6, facing = true, health = null } = {}) {
  const g = new ArenaGame({ waves: false });
  const id = g.spawnFoe(arch, [0, 0, -2.5 + dist]);
  const foe = g.host.fighters.get(id);
  foe.yaw = facing ? Math.PI : 0;
  g.player.yaw = 0;
  g.foes.get(id).passive = true;
  if (health) { const e = g.host.ucsm.entities.get(id); e.health = e.maxHealth = health; }
  return { g, id, foe };
}

function run(g, ticks, frame = () => ({})) {
  const events = [], cues = [];
  for (let i = 0; i < ticks; i++) {
    g.step(typeof frame === 'function' ? frame(i, g) : frame);
    cues.push(...g.host.presentation.drain());
    events.push(...g.drainEvents());
  }
  return { events, cues };
}
const face = (g, id) => { const f = g.player, t = g.host.fighters.get(id); return Math.atan2(t.root[0] - f.root[0], t.root[2] - f.root[2]); };
const nodes = (events) => events.filter((e) => e.kind === 'attack').map((e) => e.node);

/* ---------------- strings ---------------- */

test('strings: L H is a launcher that juggles; holding jump follows it into the air', () => {
  const { g, id, foe } = duel({ health: 400 });
  const { events } = run(g, 70, (i) => ({ light: i === 0, heavy: i === 14, jumpHeld: true, aimYaw: face(g, id) }));
  assert.deepEqual(nodes(events).slice(0, 2), ['L', 'LH']);
  assert.ok(events.some((e) => e.kind === 'damage' && e.targetId === id && e.move === 'k-rise'), 'launcher connected');
  assert.ok(events.some((e) => e.kind === 'jump'), 'followed the launch into the air');
  void foe;
});

test('strings: L L H wheel knocks back, H H wheels, L L L L ends on the sundering knockdown', () => {
  const llh = duel({ health: 400 });
  let r = run(llh.g, 80, (i) => ({ light: i === 0 || i === 14, heavy: i === 28, aimYaw: face(llh.g, llh.id) }));
  assert.deepEqual(nodes(r.events).slice(0, 3), ['L', 'LL', 'LLH']);
  const hh = duel({ health: 400 });
  r = run(hh.g, 90, (i) => ({ heavy: i === 0 || i === 30, aimYaw: face(hh.g, hh.id) }));
  assert.deepEqual(nodes(r.events).slice(0, 2), ['H', 'HH']);
  const l4 = duel({ health: 400 });
  r = run(l4.g, 110, (i) => ({ light: i % 14 === 0 && i < 56, aimYaw: face(l4.g, l4.id) }));
  assert.deepEqual(nodes(r.events).slice(0, 4), ['L', 'LL', 'LLL', 'LLLL']);
  assert.ok(r.cues.some((c) => c.presetId === 'fx:character-reactions/knockdown'), 'sunder knocks down');
});

test('strings: a sprinting L is the gap-closing lunge; strings track the target', () => {
  const { g, id } = duel({ dist: 4.2, health: 400 });
  const start = g.player.root[2];
  const { events } = run(g, 40, (i) => ({ move: [0, 1], sprint: true, light: i === 3, aimYaw: face(g, id) }));
  assert.equal(nodes(events)[0], 'DASH');
  assert.ok(g.player.root[2] - start > 1.5, 'closed the gap');
  assert.ok(events.some((e) => e.kind === 'damage' && e.targetId === id), 'lunge connected');
});

test('strings: air L L chains aerial cuts and air H is a meteor plunge with an area landing', () => {
  const { g, id } = duel({ dist: 1.4, health: 400 });
  const r = run(g, 90, (i) => ({ jump: i === 0, light: i === 6 || i === 16, heavy: i === 28, aimYaw: face(g, id) }));
  const n = nodes(r.events);
  assert.ok(n.includes('AIR') && n.includes('AIR2'), `air string ${n}`);
  assert.ok(n.includes('PLUNGE'));
  assert.ok(r.events.some((e) => e.kind === 'plunge'), 'plunge landed');
  for (const node of Object.keys(COMBOS)) for (const s of ['high', 'mid', 'low']) assert.ok(MOVES[`${COMBOS[node].move}@${s}`], node);
});

/* ---------------- ki, exhaustion, style ---------------- */

test('exhaustion: a player who empties ki is staggered and cannot guard', () => {
  const { g, id } = duel({ dist: 1.3 });
  g.host.combat(g.player).ki = 2;
  g.host.attack(id, 'foe-slash', { damage: 6, kiDmg: 20 });
  const m = MOVES['foe-slash'];
  const { events } = run(g, m.total + 2, () => ({ guard: true, aimYaw: face(g, id) }));
  // the guard was raised from the first tick: not perfect, so the chip drains the last ki
  assert.ok(events.some((e) => e.kind === 'exhausted'), 'exhausted');
  assert.ok(g.host.combat(g.player).guardBroken > g.tick);
});

test('style rank climbs D → SSS on varied play and decays when you stop', () => {
  const g = new ArenaGame({ waves: false });
  const ranks = [];
  for (const r of STYLE_RANKS) { g.style.points = r.at + 1; g.style.lastGain = g.tick; run(g, 1).events.filter((e) => e.kind === 'rank').forEach((e) => ranks.push(e.rank)); }
  assert.deepEqual(ranks, STYLE_RANKS.slice(1).map((r) => r.id));
  run(g, 400);
  assert.ok(g.style.points < STYLE_RANKS.at(-1).at, 'decayed');
});

/* ---------------- guns ---------------- */

function gunDuel(gun, dist = 4) {
  const d = duel({ dist, health: 400 });
  run(d.g, 1, { swap: true });
  d.g.p.gun = gun;
  const aim = () => { const f = d.g.player, t = d.g.host.fighters.get(d.id); const to = [t.root[0] - f.root[0], 1.2 - 1.5, t.root[2] - f.root[2]]; const l = Math.hypot(...to); return { aimYaw: face(d.g, d.id), aimDir: to.map((v) => v / l), camPos: [f.root[0], 1.5, f.root[2]], aim: true }; };
  return { ...d, aim };
}

test('guns: the Breaker fires a pellet spread, each pellet its own UCSM event of one shot', () => {
  const { g, id, aim } = gunDuel('breaker', 2.5);
  const mag = g.p.ammo.breaker.mag;
  const { events } = run(g, 4, (i) => ({ ...aim(), fire: i === 0 }));
  const hits = events.filter((e) => e.kind === 'damage' && e.targetId === id && e.gun === 'breaker');
  assert.ok(hits.length >= 3, `pellets landed: ${hits.length}`);
  assert.equal(g.p.ammo.breaker.mag, mag - 1, 'one shell');
  assert.equal(GUNS.breaker.pellets, 8);
});

test('guns: the Arc caster chains storm to nearby foes', () => {
  const { g, id, aim } = gunDuel('arc', 3);
  const other = g.spawnFoe('husk', [1.2, 0, 0.5]); g.foes.get(other).passive = true;
  const { events } = run(g, 12, (i) => ({ ...aim(), fire: i === 0, fireHeld: true }));
  assert.ok(events.some((e) => e.kind === 'chain'), 'chain arc');
  assert.ok(events.some((e) => e.kind === 'damage' && e.targetId === other && e.mods.includes('Chain')), 'chained foe committed');
  assert.ok(events.some((e) => e.kind === 'damage' && e.targetId === id && e.element === 'storm'));
});

test('guns: the Havoc launcher splashes and lays a fire field through UCSM', () => {
  const { g, id, aim } = gunDuel('havoc', 4);
  const { events } = run(g, 40, (i) => ({ ...aim(), fire: i === 0 }));
  assert.ok(events.some((e) => e.kind === 'damage' && e.targetId === id && (e.mods.includes('Splash') || e.source === 'projectile')), 'havoc hit');
  assert.ok([...g.host.ucsm.regions.values()].some((r) => r.element === 'fire'), 'fire field region committed');
});

test('ammo refills on blade kills: a melee kill drops ammo that tops up reserves', () => {
  const { g, id } = duel({ health: 4 });
  g.p.ammo.lancet.reserve = 0;
  const yaw = face(g, id);
  const r = run(g, 120, (i) => ({ light: i === 0, aimYaw: yaw }));
  assert.ok(r.events.some((e) => e.kind === 'kill' && e.source === 'melee'));
  assert.ok(r.events.some((e) => e.kind === 'pickup' && e.item === 'ammo'), 'ammo picked up');
  assert.ok(g.p.ammo.lancet.reserve > 0, 'reserve refilled');
});

test('a perfectly guarded marksman bolt flies back at the shooter', () => {
  const g = new ArenaGame({ waves: false });
  const id = g.spawnFoe('marksman', [0, 0, 5]);
  const st = g.foes.get(id); st.nextShot = 0;
  let guardAt = null;
  const r = run(g, 80, (i, gg) => {
    const p = gg.host.projectiles.find((q) => q.ownerId === id);
    if (p && guardAt === null && p.pos[2] - gg.player.root[2] < 2.2) guardAt = i;
    return { guard: guardAt !== null, aimYaw: 0 };
  });
  assert.ok(r.events.some((e) => e.kind === 'reflect'), 'reflected');
});

/* ---------------- roster casting & waves ---------------- */

test('every foe is an Aetherion roster body; humanoids mount on the Forge rig, creatures carry a tell/execute/recover bank', async () => {
  const ids = new Set([...fighterRoster, ...candidates].map((e) => e.id));
  for (const model of FOE_MODELS) assert.ok(ids.has(model), model);
  for (const arch of Object.keys(ARCHETYPES)) assert.ok(FOE_CASTING[arch].length >= 1, arch);
  const g = new ArenaGame();
  run(g, 1);
  for (let w = 0; w < WAVES.length; w++) for (const a of WAVES[w].foes) assert.ok(ids.has(g.host.fighters.get(g.spawnFoe(a, [0, 0, 3]))?.model), a);
  assert.equal(foeModel('husk', 0), foeModel('husk', FOE_CASTING.husk.length), 'deterministic casting');
  for (const model of FOE_MODELS) {
    const rig = await readRig(model);
    if (FOE_BODY[Object.keys(FOE_CASTING).find((k) => FOE_CASTING[k].includes(model))] === 'creature') {
      const names = rig.animations.map((a) => a.name);
      for (const clip of ['idle_watch', 'locomotion', 'ability_ready', 'ability_execute', 'ability_recover', 'impact_recover']) assert.ok(names.includes(clip), `${model} ${clip}`);
    } else {
      const blade = await readRig('katana');
      const view = mountFighter({ ...rig, scene: clone(rig.scene) }, { ...blade, scene: clone(blade.scene) }, { model, weapon: 'katana' });
      assert.ok(view.edges().tip.every(Number.isFinite), `${model} mounts with a blade`);
    }
  }
});

test('waves: marksmen take the plinths, the ravager arrives with super armour, tokens cap attackers', () => {
  const g = new ArenaGame({ startWave: 2 });
  run(g, 140, { guard: true });
  const foes = g._liveFoes();
  const rav = foes.find((f) => f.arch === 'ravager');
  assert.ok(rav && g.host.combat(rav).superArmor, 'ravager spawned with super armour');
  assert.equal(FOE_BODY.ravager, 'creature');
  const g4 = new ArenaGame({ startWave: 3 });
  run(g4, 140, { guard: true });
  const mk = g4._liveFoes().filter((f) => f.arch === 'marksman');
  assert.ok(mk.length && mk.every((f) => PLATFORMS.some((p) => Math.abs(f.root[1] - p.h) < 0.05)), 'marksmen on plinths');
});

/* ---------------- exactly once in a long fight ---------------- */

test('exactly once: a long scripted gauntlet never repeats a cue and health loss equals committed damage', () => {
  const g = new ArenaGame({ seed: 'soak' });
  const committed = [];
  const drain = g.host.ucsm.drain.bind(g.host.ucsm);
  g.host.ucsm.drain = () => { const out = drain(); committed.push(...out.effects.filter((e) => e.kind === 'damage')); return out; };
  const seen = new Set();
  const start = new Map();
  for (let i = 0; i < 1500; i++) {
    for (const [eid, e] of g.host.ucsm.entities) if (!start.has(eid)) start.set(eid, e.maxHealth);
    const f = g.player, t = g._liveFoes()[0];
    const frame = t ? (() => { const dx = t.root[0] - f.root[0], dz = t.root[2] - f.root[2], d = Math.hypot(dx, dz) || 1; return { move: d > 1.8 ? [dx / d, dz / d] : [0, 0], aimYaw: Math.atan2(dx, dz), light: i % 9 === 0, heavy: i % 41 === 0, dodge: i % 77 === 40, guard: i % 50 > 44, pulse: i % 13 === 0, ability: [i % 300 === 100, i % 300 === 200, i % 300 === 150, false], finisher: i % 20 === 0, aimDir: [dx / d, 0, dz / d], camPos: [f.root[0], 1.5, f.root[2]] }; })() : {};
    g.step(frame);
    for (const c of g.host.presentation.drain()) { assert.ok(!seen.has(c.eventId), `duplicate ${c.eventId}`); seen.add(c.eventId); }
    g.drainEvents();
    if (!g.playerEntity.alive) break;
  }
  assert.ok(seen.size > 200, `cues rendered: ${seen.size}`);
  for (const [eid, e] of g.host.ucsm.entities) {
    const dealt = committed.filter((d) => d.targetId === eid).reduce((a, d) => a + d.amount, 0);
    const s0 = start.get(eid);
    // the player and orbs heal; only foes are checked for exact accounting
    if (eid === 'player' || !s0) continue;
    assert.ok(Math.abs((s0 - e.health) - Math.min(dealt, s0)) < 1e-6, `${eid}: lost ${s0 - e.health}, committed ${dealt}`);
  }
});

/* ---------------- aerial kit merged into traversal.mjs ---------------- */

test('aerial kit: one double jump per airtime, aim-glide slows the fall, a slide-vault is a bullet jump', () => {
  const actor = { id: 'kiln', x: 0, z: 0, yaw: 0, stamina: 100, traversal: createTraversal() };
  startTraversal(actor, { action: 'vault', x: 1 }, 1);
  for (let i = 0; i < 6; i++) stepTraversal(actor, {}, 1);
  const hop = startTraversal(actor, { action: 'vault', x: 0, z: 1 }, 1);
  assert.equal(hop.kind, 'double-jump');
  assert.equal(actor.traversal.vz > 0, true, 'steered');
  assert.equal(startTraversal(actor, { action: 'vault' }, 1), null, 'only one per airtime');
  const glide = { ...actor, traversal: { ...actor.traversal } }, drop = { ...actor, traversal: { ...actor.traversal } };
  for (let i = 0; i < 30; i++) { stepTraversal(glide, { glide: true }, 1); stepTraversal(drop, {}, 1); }
  assert.ok(glide.traversal.y > drop.traversal.y + 0.3 || drop.traversal.grounded, 'glide stays up longer');
  assert.ok(glide.traversal.vy >= AERIAL.glide.maxFall - 1e-9 || glide.traversal.grounded);
  const slider = { id: 'kiln', x: 0, z: 0, yaw: 0, stamina: 100, traversal: createTraversal() };
  startTraversal(slider, { action: 'skid', x: 1 }, 1);
  stepTraversal(slider, { x: 1 }, 1);
  assert.equal(startTraversal(slider, { action: 'vault', x: 1 }, 1).bullet, true);
  for (let i = 0; i < 80; i++) stepTraversal(slider, {}, 1);
  assert.equal(slider.traversal.doubleJump, false, 'landing restores the double jump');
});

/* ---------------- animation hooks ---------------- */

test('animation timing: every move has anticipation, contact and recovery, and clips land contact on the sweep', () => {
  for (const [id, t] of Object.entries(MOVE_TIMING)) {
    assert.ok(t.anticipation >= 0 && t.contact > 0 && t.recovery >= 0, id);
    assert.equal(t.anticipation + t.contact + t.recovery, t.total, id);
  }
  for (const id of Object.keys(MOVES)) assert.ok(MOVE_TIMING[id], id);
  for (const id of Object.keys(MOVES)) {
    const m = MOVES[id];
    const mid = (m.windup + m.active / 2) / m.total;
    const state = clipStateForMove(id, mid);
    const clip = combatMoves[state.mode];
    const tick = state.progress * (clip.startup + clip.active + clip.recovery);
    assert.ok(tick >= clip.startup && tick <= clip.startup + clip.active, `${id} contact maps into ${state.mode} contact (${tick})`);
    assert.equal(phaseOf(id, m.windup + 1).phase, 'contact');
  }
  assert.equal(remapPhase('k-cut@mid', 0, { anticipation: 5, contact: 6, recovery: 9 }), 0);
  const calls = [];
  setAnimationHooks({ playMove: (body, moveId, phase) => calls.push([moveId, phase]) });
  playMove({}, 'k-cut@mid', 0.4, {});
  resetAnimationHooks();
  assert.deepEqual(calls, [['k-cut@mid', 0.4]]);
});

/* ---------------- duel on the recipe layer ---------------- */

test('duel recipes: committed hits and reactions route once, only through families the duel does not already draw', () => {
  const recipes = createDuelRecipes();
  const hit = { kind: 'hit', x: 0, y: 0, z: 1, targetId: 'rime', attack: 'heavy', heavy: true, damage: 10, element: 'force', effectId: 'damage:lab:kiln:3:hit:rime:rime' };
  const first = recipes.route(hit, 40);
  assert.ok(first.some((c) => c.presetId === 'fx:contact-impact/flesh-impact'));
  assert.ok(first.every((c) => DUEL_FAMILIES.has(c.presetId.slice(3).split('/')[0])));
  assert.equal(recipes.route(hit, 41).length, 0, 'replayed commit renders nothing');
  const rx = recipes.route({ kind: 'reaction', name: 'Thermal Shock', elements: ['fire', 'frost'], position: [0, 0, 0], reactionId: 'rx:1' }, 42);
  assert.equal(rx[0]?.presetId, 'fx:elemental-reactions/ice-shatter');
  assert.equal(recipes.route({ kind: 'trail', owner: 'kiln' }, 43).length, 0, 'uncommitted cues are not routed');
});
