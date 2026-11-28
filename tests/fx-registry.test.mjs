// Ported from jrmoyler/combat-dynamics@3e82488 tests/fx-registry.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EFFECTS } from '../src/fx/effects/index.js';
import { ELEMENT_STYLE } from '../src/fx/elements.js';
import { ELEMENT_IDS } from '../src/ability-matrix/combat/ucsm/ontology.js';

const recipes = JSON.parse(fs.readFileSync(new URL('../src/combat/data/effect-recipes.72.json', import.meta.url)));

test('every recipe has a presentation effect with a start()', () => {
  for (const r of recipes) assert.equal(typeof EFFECTS[r.id]?.start, 'function', r.id);
  assert.equal(Object.keys(EFFECTS).length, 72);
});

test('every one of the 23 elements has a signature style', () => {
  for (const e of ELEMENT_IDS) assert.ok(ELEMENT_STYLE[e]?.core, e);
  assert.equal(ELEMENT_STYLE.storm.label, 'Lightning');
});

test('effects that hold resources release them in end()', () => {
  for (const [id, fx] of Object.entries(EFFECTS)) {
    const src = fx.start.toString() + (fx.update?.toString() ?? '');
    if (/addMesh\(|skinnedShell\(|\.loop\(/.test(src) && !/timed\(|removeMesh\(/.test(src)) assert.equal(typeof fx.end, 'function', `${id} must clean up`);
  }
});
