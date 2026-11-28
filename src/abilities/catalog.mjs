/**
 * Ability Matrix catalog, as the forge sees it.
 *
 * Reads the vendored, pinned catalogs (`vendor/presets/`) and the sandbox's own
 * design registry. Nothing here is hand-maintained: every castable comes from
 * Ability Matrix's generated `catalog.json` (230: the original groups) plus the
 * Matrix Expansion catalog (49), so the counts reconcile to upstream (279).
 *
 * Node-safe (no DOM, no three): the tests import it directly.
 */
import catalog from './vendor/presets/catalog.json' with { type: 'json' };
import expansion from './vendor/presets/expansion/catalog.json' with { type: 'json' };
import { EXPANSION_REGISTRY } from './vendor/sandbox/src/combat/ucsm/registry.js';
import { archetypeOf } from './cast-animations.mjs';
import elements from '../../shared/ELEMENTS.json' with { type: 'json' };

export const SOURCE = Object.freeze({
  repo: 'jrmoyler/Ability-Matrix',
  commit: '6c0f22f480033aef5cc6077a73e44bf02c36e2a6',
});

/** Packs whose engine is a vendored source pack, hosted through its own runtime. */
export const VENDOR_PACKS = Object.freeze(['linear', 'linear-ext', 'linear-extended', 'handcast', 'casting']);
/** Packs that run on the sandbox's native engine. */
export const NATIVE_PACKS = Object.freeze(['collective', 'matrix-new', 'atlas', 'codex', 'matrix-expansion']);
export const ELEMENT_IDS = Object.freeze([...elements]);

const CASTABLE_KINDS = new Set(['ability', 'buff', 'summon']);

function normalise(entry) {
  const engine = VENDOR_PACKS.includes(entry.pack) ? 'vendor' : 'native';
  const kind = entry.kind;
  const base = {
    uid: entry.uid, pack: entry.pack, id: entry.id, kind, element: entry.element,
    label: entry.label, hint: entry.hint ?? '', accent: entry.accent ?? '#ffffff',
    cast: entry.cast, castAnim: entry.castAnim ?? null, cooldown: entry.cooldown ?? 0,
    range: entry.range ?? null, minRange: entry.minRange ?? null, zoneRadius: entry.zoneRadius ?? null,
    glyph: entry.glyph ?? '', status: entry.status, engine,
  };
  return Object.freeze({ ...base, archetype: archetypeOf(base) });
}

const groupOf = (pack) => catalog.packs.find?.((p) => p.pack === pack)?.title
  ?? ({ collective: 'Collective Originals', 'matrix-new': 'Matrix New', atlas: 'Ability Atlas', codex: 'Elemental Codex', 'matrix-expansion': 'Matrix Expansion' })[pack] ?? pack;

/** Every castable ability, buff and summon: 279. */
export const CASTABLES = Object.freeze([
  ...catalog.abilities.filter((a) => a.status === 'live' && CASTABLE_KINDS.has(a.kind)),
  ...expansion.abilities.filter((a) => a.status === 'live' && CASTABLE_KINDS.has(a.kind)),
].map(normalise));

export const BY_UID = new Map(CASTABLES.map((c) => [c.uid, c]));
/** Character moves (walk, run, dash …) — the forge fighter owns locomotion; listed for reconciliation. */
export const MOVES = Object.freeze(catalog.abilities.filter((a) => a.kind === 'move').map((a) => ({ uid: a.uid, label: a.label, status: a.status })));
/** Archived effects: unreachable upstream, never castable. */
export const ARCHIVED = Object.freeze(catalog.abilities.filter((a) => a.status === 'archived').map((a) => ({ uid: a.uid, label: a.label })));
export const GROUPS = Object.freeze([...new Set(CASTABLES.map((c) => c.pack))].map((pack) => ({ pack, title: groupOf(pack), count: CASTABLES.filter((c) => c.pack === pack).length })));

/**
 * The Unified Combat Spec design roster (161: 46 standard + 115 mechanic
 * moves). Each entry is classified from what actually exists, never assumed:
 *
 *  - `castable`     — a live Matrix Expansion cast this runtime hosts;
 *  - `upstream-mechanic` — implemented in Ability Matrix's MechanicHost, which
 *                     the forge does not host (not a castable, not faked);
 *  - `proposed`     — design only; not executable anywhere.
 */
export const DESIGN_ROSTER = Object.freeze(EXPANSION_REGISTRY.map((entry) => {
  const hosted = BY_UID.has(entry.uid);
  const state = hosted ? 'castable' : entry.selectable ? 'upstream-mechanic' : 'proposed';
  return Object.freeze({ uid: entry.uid, name: entry.name, element: entry.element, mechanic: entry.mechanic, state, executable: hosted });
}));

/** Implemented state of any uid: a castable, a design-roster entry, a move, archived, or unknown. */
export function implementedState(uid) {
  if (BY_UID.has(uid)) return 'castable';
  const design = DESIGN_ROSTER.find((d) => d.uid === uid);
  if (design) return design.state;
  if (MOVES.some((m) => m.uid === uid)) return 'move';
  if (ARCHIVED.some((a) => a.uid === uid)) return 'archived';
  return 'unknown';
}

/** Resolve a uid to its castable, or throw with the honest reason it cannot be cast. */
export function resolveCastable(uid) {
  const entry = BY_UID.get(uid);
  if (entry) return entry;
  const state = implementedState(uid);
  throw new Error(`${uid} is not castable (${state})`);
}

export function counts() {
  const by = (key) => Object.fromEntries([...new Set(CASTABLES.map((c) => c[key]))].map((v) => [v, CASTABLES.filter((c) => c[key] === v).length]));
  return {
    castables: CASTABLES.length, kind: by('kind'), element: by('element'), pack: by('pack'), archetype: by('archetype'),
    moves: MOVES.length, archived: ARCHIVED.length,
    design: { total: DESIGN_ROSTER.length, ...Object.fromEntries(['castable', 'upstream-mechanic', 'proposed'].map((s) => [s, DESIGN_ROSTER.filter((d) => d.state === s).length])) },
  };
}

/** One representative uid per element, for evidence runs (first native line/zone cast). */
export function representatives() {
  return ELEMENT_IDS.map((element) => {
    const pool = CASTABLES.filter((c) => c.element === element && c.kind === 'ability');
    return (pool.find((c) => c.pack === 'codex') ?? pool[0])?.uid;
  });
}
