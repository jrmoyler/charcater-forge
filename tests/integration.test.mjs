import test from 'node:test';
import assert from 'node:assert/strict';
import { GAUNTLET_MOVE_MAP, CAST_ARCHETYPE_MAP, timingFractions } from '../src/lab/animation/wire.js';
import { CAST_IDS, MOVE_IDS, WEAPON_CLASS_IDS } from '../src/lab/animation/index.js';
import { MOVES } from '../src/combat/core/moves.js';
import { ANIMATION_CLASS } from '../src/arsenal/mount.mjs';
import { weapons, WEAPON_CLASSES } from '../src/arsenal/registry.mjs';
import { setAnimationHooks, playMove } from '../src/combat/animation-hooks.mjs';

test('every gauntlet move base resolves to a polished move with contact-aligned timing', () => {
  const bases = new Set(Object.values(MOVES).map((m) => m.base ?? null).concat(Object.keys(MOVES)).filter(Boolean));
  for (const id of Object.keys(MOVES)) {
    const base = MOVES[id].base ?? id;
    const mapped = GAUNTLET_MOVE_MAP[base];
    assert.ok(mapped, `no polished move for ${base}`);
    assert.ok(MOVE_IDS.includes(mapped), `${mapped} is not a polished move id`);
    const t = timingFractions(id);
    assert.ok(t && t.anticipate >= 0 && t.strike > t.anticipate && t.strike <= 1, `bad timing for ${id}`);
  }
  assert.ok(bases.size > 0);
});

test('ability cast archetypes all land on polished cast archetypes', async () => {
  const { ARCHETYPE_IDS } = await import('../src/abilities/cast-animations.mjs');
  for (const archetype of ARCHETYPE_IDS) {
    const mapped = CAST_ARCHETYPE_MAP[archetype] ?? archetype;
    assert.ok(CAST_IDS.includes(mapped), `${archetype} → ${mapped} has no polished pose`);
  }
});

test('every Arsenal weapon class maps to a polished weapon animation set', () => {
  assert.equal(weapons.length, 75);
  for (const weapon of weapons) {
    const cls = ANIMATION_CLASS[weapon.weaponClass];
    assert.ok(WEAPON_CLASS_IDS.includes(cls), `${weapon.id}: ${weapon.weaponClass} → ${cls}`);
  }
  for (const cls of WEAPON_CLASSES) assert.ok(ANIMATION_CLASS[cls], `unmapped Arsenal class ${cls}`);
  for (const cls of Object.values(ANIMATION_CLASS)) assert.ok(WEAPON_CLASS_IDS.includes(cls), cls);
});

test('bodies without the polished controller (creature rigs) fall back to the default hook', () => {
  let animated = null;
  const creature = { animate: (state) => { animated = state; } };
  playMove(creature, 'foe-cleave', 0.5, { base: { x: 0, z: 0 }, dt: 1 / 60 });
  assert.equal(animated.mode, 'heavy');
});
