// Ability Matrix in the Cinder Ring: catalog, vendored source, cast archetypes and a
// headless run of every castable through the real engines and the duel's UCSM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Euler, Vector3 } from 'three';
import source from '../src/abilities/vendor/SOURCE.json' with { type: 'json' };
import library from '../src/abilities/vendor/presets/library.json' with { type: 'json' };
import { treeDigest } from '../scripts/vendor-digest.mjs';
import { ARCHIVED, BY_UID, CASTABLES, DESIGN_ROSTER, ELEMENT_IDS, GROUPS, MOVES, counts, implementedState, resolveCastable } from '../src/abilities/catalog.mjs';
import { ARCHETYPE_IDS, castPhase, castPose, castTiming } from '../src/abilities/cast-animations.mjs';
import { makeFighterView, makeHarness, runCast } from './helpers/headless-abilities.mjs';

const root = new URL('../', import.meta.url);
const sha = (path) => createHash('sha256').update(readFileSync(new URL(path, root))).digest('hex');

test('the vendored Ability Matrix tree is the pinned upstream, byte for byte', () => {
  assert.equal(source.commit, '6c0f22f480033aef5cc6077a73e44bf02c36e2a6');
  const tree = treeDigest(new URL('src/abilities/vendor/sandbox/src', root).pathname);
  assert.deepEqual(tree, { files: source.trees['sandbox/src'].files, sha256: source.trees['sandbox/src'].digest });
  for (const [file, meta] of Object.entries(source.files)) assert.equal(sha(`src/abilities/vendor/${file}`), meta.sha256, file);
  // The forge's own UCSM copy is the same code the hosted engines were written against.
  for (const f of ['CombatStateManager.js', 'ontology.js', 'reactions.js']) {
    assert.equal(sha(`src/ability-matrix/combat/ucsm/${f}`), sha(`src/abilities/vendor/sandbox/src/combat/ucsm/${f}`), f);
  }
});

test('catalog reconciles to upstream: 279 castables, 10 groups, 23 elements, moves and archived listed', () => {
  const c = counts();
  assert.equal(c.castables, 279);
  assert.deepEqual(c.kind, { ability: 274, buff: 3, summon: 2 });
  assert.equal(GROUPS.length, 10);
  assert.equal(new Set(CASTABLES.map((e) => e.uid)).size, 279);
  assert.deepEqual(Object.keys(c.element).sort(), [...ELEMENT_IDS].sort());
  assert.equal(ELEMENT_IDS.length, 23);
  assert.ok(ELEMENT_IDS.includes('storm') && !ELEMENT_IDS.includes('lightning'));
  for (const element of ELEMENT_IDS) assert.ok(c.element[element] >= 10, element);
  assert.equal(MOVES.length, 11);
  assert.equal(ARCHIVED.length, 7);
  // Every castable has its preset (the settings block it is cast with).
  for (const entry of CASTABLES) {
    if (entry.pack === 'matrix-expansion') {
      const preset = JSON.parse(readFileSync(new URL(`src/abilities/vendor/presets/expansion/${entry.uid.split("/")[1]}.json`, root)));
      assert.equal(preset.uid, entry.uid);
    } else assert.ok(library.presets[entry.uid], entry.uid);
  }
});

test('the 161-entry design roster is classified from what exists; proposed moves are not executable', () => {
  assert.equal(DESIGN_ROSTER.length, 161);
  const c = counts().design;
  assert.equal(c.castable + c['upstream-mechanic'] + c.proposed, 161);
  assert.equal(c.proposed, 93);
  for (const entry of DESIGN_ROSTER) {
    assert.equal(entry.executable, BY_UID.has(entry.uid), entry.uid);
    if (entry.state === 'proposed') {
      assert.equal(implementedState(entry.uid), 'proposed');
      assert.throws(() => resolveCastable(entry.uid), /not castable \(proposed\)/);
    }
  }
});

test('every castable maps to exactly one cast archetype with anticipation, release and follow-through', () => {
  for (const entry of CASTABLES) {
    assert.ok(ARCHETYPE_IDS.includes(entry.archetype), `${entry.uid} → ${entry.archetype}`);
    const t = castTiming(entry.archetype);
    assert.ok(t.anticipation > 0 && t.release > 0 && t.follow > 0 && t.releaseAt > 0 && t.releaseAt < 1, entry.uid);
  }
  assert.equal(BY_UID.get('linear-ext/boost').archetype, 'self-charge');
  assert.equal(BY_UID.get('handcast/drone').archetype, 'summon-kneel');
  assert.equal(BY_UID.get('linear/beam').archetype, 'beam-hold');
  assert.equal(BY_UID.get('collective/blink').archetype, 'dash-strike');
  assert.equal(BY_UID.get('linear-ext/firePortal').archetype, 'sigil-draw');
  // Every archetype is used.
  assert.deepEqual([...new Set(CASTABLES.map((e) => e.archetype))].sort(), [...ARCHETYPE_IDS].sort());
});

test('castPose moves the rig through wind-up and release, keeps it finite, and leaves the legs to locomotion when moving', () => {
  for (const archetype of ARCHETYPE_IDS) {
    const view = makeFighterView('kiln');
    const state = { x: 0, z: 0, yaw: 0 };
    const hand = (name) => view.bones.get(name).getWorldPosition(new Vector3());
    view.animate(state);
    const rest = [hand('handL'), hand('handR')];
    const { releaseAt } = castTiming(archetype);
    assert.equal(castPhase(archetype, 0).envelope, 0);
    let moved = 0;
    for (const p of [releaseAt * 0.9, releaseAt + 0.02]) {
      view.animate(state);
      castPose(view, archetype, p, {});
      const now = [hand('handL'), hand('handR')];
      for (const v of now) assert.ok(Number.isFinite(v.x + v.y + v.z), archetype);
      moved = Math.max(moved, now[0].distanceTo(rest[0]), now[1].distanceTo(rest[1]));
    }
    assert.ok(moved > 0.08, `${archetype} hands moved ${moved.toFixed(3)} m`);
    // Moving: the legs stay on the locomotion pose.
    view.animate(state);
    const feet = ['footL', 'footR'].map((n) => hand(n));
    const thighs = ['thighL', 'thighR'].map((n) => new Euler().setFromQuaternion(view.bones.get(n).quaternion).x);
    castPose(view, archetype, releaseAt + 0.02, { moving: 1 });
    ['thighL', 'thighR'].forEach((n, i) => assert.ok(Math.abs(new Euler().setFromQuaternion(view.bones.get(n).quaternion).x - thighs[i]) < 1e-6, `${archetype} ${n}`));
    ['footL', 'footR'].forEach((n, i) => assert.ok(hand(n).distanceTo(feet[i]) < 1e-6, `${archetype} ${n}`));
  }
});

/**
 * Upstream casts whose rules need a condition a stationary, non-attacking rival
 * never meets. They still run and commit their cast and footprint.
 */
const CONDITIONAL = {
  'atlas/sanctuary': 'support zone: heals allies, deals no damage',
  'matrix-expansion/thunderhead-parasite': 'shocks only when the attached target attacks',
  'matrix-expansion/predatory-canopy': 'lashes the first target that enters its roots',
  'matrix-expansion/nightshade-inheritance': 'strikes on the marked enemy\'s defeat',
  'matrix-expansion/pulse-covenant': 'needs two different casts landed on its beat',
};
const AIMS = [null, [1.2, 0], [2.2, 0], [0, 1.6], [0.6, -1.2]];

test('headless: every castable resolves, performs its archetype, fires from the fighter and commits through UCSM exactly once', { timeout: 600000 }, async () => {
  const harness = await makeHarness();
  const rows = [];
  for (const entry of CASTABLES) {
    let r;
    for (const offset of AIMS) {
      r = await runCast(harness, entry.uid, { offset });
      if (!r.ok || r.hits > 0 || entry.kind === 'buff' || CONDITIONAL[entry.uid]) break;
    }
    const result = harness.host.report(r.castId);
    const commits = result?.all ?? [];
    const starts = commits.filter((c) => c.type === 'cast-start');
    const ids = commits.map((c) => c.eventId);
    const perTarget = {};
    for (const hit of result?.hits ?? []) for (const id of hit.targetIds) perTarget[id] = (perTarget[id] ?? 0) + 1;
    rows.push({ uid: entry.uid, archetype: entry.archetype, ok: r.ok, error: r.error, hits: r.hits, perTarget, starts: starts.length, types: [...new Set(commits.map((c) => c.type))], aim: r.offset, conditional: CONDITIONAL[entry.uid] ?? null });

    assert.ok(r.ok, `${entry.uid}: ${r.error ?? r.reason}`);
    assert.ok(r.released, `${entry.uid} never reached its release frame`);
    assert.equal(starts.length, 1, `${entry.uid} cast-start committed ${starts.length}×`);
    assert.equal(ids.length, new Set(ids).size, `${entry.uid} committed an event twice`);
    // Legacy engines report a body struck by a cast once: one hit per target per cast.
    if (entry.pack !== 'matrix-expansion' && entry.kind === 'ability') {
      for (const [id, n] of Object.entries(perTarget)) assert.equal(n, 1, `${entry.uid} hit ${id} ${n}×`);
    }
    if (entry.kind === 'buff') assert.ok(commits.some((c) => c.type === 'status' && c.targetIds.includes('kiln')), `${entry.uid} status`);
    else if (!CONDITIONAL[entry.uid]) assert.ok(r.hits >= 1, `${entry.uid} committed no hit on the rival`);
  }
  // The evidence: what ran, and what it committed (refresh with WRITE_ABILITY_EVIDENCE=1).
  const dir = process.env.WRITE_ABILITY_EVIDENCE ? new URL('docs/ability-evidence/', root) : new URL(`file://${tmpdir()}/forge-ability-evidence/`);
  mkdirSync(dir, { recursive: true });
  const summary = {
    source: 'jrmoyler/Ability-Matrix@6c0f22f', castables: rows.length,
    ran: rows.filter((r) => r.ok).length,
    committedHit: rows.filter((r) => r.hits > 0).length,
    buffStatus: rows.filter((r) => r.types.includes('status') && BY_UID.get(r.uid).kind === 'buff').length,
    conditional: rows.filter((r) => r.conditional).map((r) => ({ uid: r.uid, reason: r.conditional })),
    offsetAim: rows.filter((r) => r.aim).map((r) => ({ uid: r.uid, aim: r.aim })),
    rows,
  };
  writeFileSync(new URL('headless-run.json', dir), `${JSON.stringify(summary, null, 1)}\n`);
  assert.equal(summary.ran, 279);
});
