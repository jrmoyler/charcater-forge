// Ported from jrmoyler/combat-dynamics@3e82488 tests/core.test.mjs, against Character Forge's vendored UCSM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { LabHost } from '../src/combat/core/LabHost.js';
import { SCENARIOS, runScenario, FIGHTER_IDS } from '../src/combat/core/scenarios.js';
import { RECIPE_SPECS, PHASES } from '../src/combat/core/recipes.js';
import { routeOutcome, REACTION_RECIPE } from '../src/combat/core/router.js';
import { PresentationQueue, FAMILIES } from '../src/combat/core/PresentationQueue.js';
import { materialResponse, CONTACT_MATERIAL_IDS } from '../src/combat/core/materials.js';
import { ELEMENT_IDS, STATUS_OF } from '../src/ability-matrix/combat/ucsm/ontology.js';
import { pairTable, TIER } from '../src/ability-matrix/combat/ucsm/reactions.js';

const root = new URL('../', import.meta.url);
const recipes = JSON.parse(fs.readFileSync(new URL('src/combat/data/effect-recipes.72.json', root)));
const { A, B } = FIGHTER_IDS;

test('72 recipes, 12 families, every one has an authored spec', () => {
  assert.equal(recipes.length, 72);
  assert.equal(FAMILIES.length, 12);
  assert.equal(new Set(recipes.map((r) => r.id)).size, 72);
  for (const r of recipes) {
    const s = RECIPE_SPECS[r.id];
    assert.ok(s, `spec for ${r.id}`);
    for (const p of PHASES) assert.ok(Number.isFinite(s.timing[p]) && s.timing[p] >= 0, `${r.id} ${p}`);
    assert.ok(s.duration > 0, `${r.id} duration`);
    assert.ok(s.budget.fast <= s.budget.balanced && s.budget.balanced <= s.budget.ultra, `${r.id} budget tiers`);
  }
});

test('every recipe is produced by its scenario through sweep → UCSM → router', () => {
  assert.equal(SCENARIOS.length, 72);
  for (const s of SCENARIOS) {
    const cues = runScenario(new LabHost(), s);
    assert.ok(cues.some((c) => c.presetId === s.id), `${s.id} reachable`);
    for (const c of cues) assert.ok(RECIPE_SPECS[c.presetId], `${c.presetId} is a known recipe`);
  }
});

test('deterministic: the same commands produce the same cues', () => {
  const ser = (cues) => cues.map((c) => `${c.tick}|${c.eventId}|${c.position.map((v) => v.toFixed(4))}`).join('\n');
  for (const s of SCENARIOS) assert.equal(ser(runScenario(new LabHost(), s)), ser(runScenario(new LabHost(), s)), s.id);
});

test('exactly once: health loss equals committed damage, no cue renders twice', () => {
  for (const s of SCENARIOS) {
    const h = new LabHost();
    const committed = [];
    const drain = h.ucsm.drain.bind(h.ucsm);
    h.ucsm.drain = () => { const out = drain(); committed.push(...out.effects.filter((e) => e.kind === 'damage')); return out; };
    s.setup(h);
    const start = new Map([...h.ucsm.entities].map(([id, e]) => [id, e.health]));
    const cues = runScenario(h, { ...s, setup: () => {} });
    assert.equal(new Set(cues.map((c) => c.eventId)).size, cues.length, `${s.id} unique cue ids`);
    for (const [id, e] of h.ucsm.entities) {
      const s0 = start.get(id) ?? e.maxHealth;
      const lost = s0 - e.health;
      const dealt = committed.filter((d) => d.targetId === id).reduce((a, d) => a + d.amount, 0);
      assert.ok(Math.abs(lost - Math.min(dealt, s0)) < 1e-9, `${s.id}: ${id} lost ${lost} vs committed ${dealt}`);
    }
  }
});

test('a replayed hit is refused by UCSM and the presentation queue', () => {
  const h = new LabHost();
  h.addFighter({ id: 'x', teamId: 'blue' });
  h.addFighter({ id: 'y', teamId: 'red', root: [0, 0, 1] });
  const ev = { eventId: 'hit:replay', type: 'hit', ownerId: 'x', teamId: 'blue', abilityUid: 'lab/test', element: 'fire', targetIds: ['y'], damage: 3 };
  h.ucsm.submit(ev); h.ucsm.advance(); h.ucsm.submit(ev); h.ucsm.advance();
  assert.equal(h.ucsm.entities.get('y').health, 97);
  assert.ok(h.ucsm.rejected.some((r) => r.reason === 'replayed eventId'));
  const q = new PresentationQueue();
  assert.equal(q.accept({ eventId: 'e', presetId: 'fx:contact-impact/steel-clash', tick: 1 }, 1), true);
  q.drain();
  assert.equal(q.accept({ eventId: 'e', presetId: 'fx:contact-impact/steel-clash', tick: 1 }, 1), false, 'stays deduped after drain');
});

test('presentation cannot author gameplay', () => {
  for (const f of ['src/combat/core/router.js', 'src/combat/core/PresentationQueue.js', 'src/combat/core/materials.js', 'src/combat/duel-recipes.mjs', 'src/combat/animation-hooks.mjs', 'src/fx/FxDirector.js', 'src/lab/fx.js', 'src/lab/sound.js']) {
    const src = fs.readFileSync(new URL(f, root), 'utf8');
    assert.ok(!/CombatStateManager|\.submit\(/.test(src), `${f} has no route to UCSM`);
  }
  for (const m of CONTACT_MATERIAL_IDS) assert.equal(materialResponse({ material: m, impulse: 99 }).gameplayAuthority, false);
  const q = new PresentationQueue();
  assert.throws(() => q.accept({ presetId: 'x' }, 0));
  assert.equal(q.accept({ eventId: 'old', presetId: 'fx:projectiles/beam', tick: 0 }, 500), false, 'stale cue dropped');
});

test('23 elemental signatures: an imbued hit lays the UCSM status and carries the element to the cue', () => {
  assert.equal(ELEMENT_IDS.length, 23);
  assert.ok(ELEMENT_IDS.includes('storm') && !ELEMENT_IDS.includes('lightning'));
  for (const el of ELEMENT_IDS) {
    const h = new LabHost();
    h.addFighter({ id: A, teamId: 'blue', root: [0, 0, -0.78] });
    h.addFighter({ id: B, teamId: 'red', root: [0, 0, 0.78], yaw: Math.PI, armor: 'cloth' });
    const cues = [];
    h.onCue((c) => cues.push(c));
    h.attack(A, 'slash', { element: el });
    for (let i = 0; i < 30; i++) h.advance();
    const tags = h.ucsm.entities.get(B).statuses.map((s) => s.tag);
    assert.ok(tags.includes(STATUS_OF[el]), `${el} → ${STATUS_OF[el]} on target (${tags})`);
    const hit = cues.find((c) => c.presetId === 'fx:contact-impact/flesh-impact');
    assert.equal(hit?.element, el);
  }
});

test('276 element pairs: authored and rule reactions route; generic and refused pairs do not fake a bespoke effect', () => {
  const table = pairTable();
  assert.equal(table.length, 276);
  let routed = 0;
  for (const r of table) {
    const out = routeOutcome({ kind: 'ucsm-reaction', cue: { name: r.name, elements: [r.lead, r.catalyst], tier: r.tier } });
    if (r.tier >= TIER.GENERIC) assert.equal(out.length, 0, `${r.key} generic stays generic`);
    if (out.length) { routed++; assert.equal(out[0].presetId, `fx:elemental-reactions/${REACTION_RECIPE[r.name]}`); }
  }
  assert.ok(routed >= 20, `bespoke reaction visuals for ${routed} pairs`);
});

test('negative cases: unknown inputs are refused and reported, never rendered', () => {
  const h = new LabHost();
  h.addFighter({ id: A, teamId: 'blue', root: [0, 0, -0.78] });
  h.addFighter({ id: B, teamId: 'red', root: [0, 0, 0.78], yaw: Math.PI });
  const cues = [];
  h.onCue((c) => cues.push(c));
  h.attack(A, 'slash', { element: 'lightning' }); // not an ontology id: Lightning is `storm`
  for (let i = 0; i < 30; i++) h.advance();
  assert.equal(cues.filter((c) => c.outcome === 'melee').length, 0);
  assert.ok(h.diagnostics.some((d) => /UCSM refused/.test(d.msg)));
  assert.equal(h.attack(A, 'no-such-move'), null);
  assert.equal(h.ucsm.entities.get(B).health, 100);
});

test('terrain contacts read the installed Biome Triad surface layer', () => {
  for (const [bay, want] of [['snow', 'snow'], ['water', 'water'], ['ice', 'ice'], ['ash', 'ash'], ['sand', 'sand']]) {
    const s = SCENARIOS.find((x) => x.frame === `bay:${bay}`);
    const cues = runScenario(new LabHost(), s);
    const step = cues.find((c) => c.presetId.startsWith('fx:terrain-contacts/'));
    assert.equal(step.surface.material, want, bay);
  }
  const h = new LabHost();
  const mud = SCENARIOS.find((x) => x.frame === 'bay:mud');
  const step = runScenario(h, mud).find((c) => c.presetId === 'fx:terrain-contacts/mud-imprint');
  assert.ok(step.surface.wetness > 0.45 && step.surface.material === 'soil', 'mud is real wet soil');
});

test('vendored UCSM and surface layer match the pins recorded for the combat-dynamics port', () => {
  const m = JSON.parse(fs.readFileSync(new URL('src/combat/SOURCES.json', root)));
  for (const e of m.entries) {
    const got = crypto.createHash('sha256').update(fs.readFileSync(new URL(e.local, root))).digest('hex');
    assert.equal(got, e.sha256, e.local);
  }
});

test('parry window is measured in authoritative ticks', () => {
  const perfect = runScenario(new LabHost(), SCENARIOS.find((s) => s.id === 'fx:blocks-counters/parry-perfect'));
  const late = runScenario(new LabHost(), SCENARIOS.find((s) => s.id === 'fx:blocks-counters/parry-partial'));
  assert.ok(perfect.some((c) => c.presetId === 'fx:blocks-counters/parry-perfect' && c.damage === 0));
  assert.ok(late.some((c) => c.presetId === 'fx:blocks-counters/parry-partial' && c.damage > 0));
  const win = perfect.find((c) => c.presetId === 'fx:blocks-counters/counter-window');
  assert.equal(win.durationTicks, 14);
});
