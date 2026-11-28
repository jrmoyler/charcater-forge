/**
 * Authored runtime specs for the kit's 72 recipe briefs.
 *
 * The kit leaves every phase timing null ("author shot- and animation-
 * derived values"). These are the authored values, in seconds, measured
 * against the lab's 30 Hz move data (a slash's active window is 5 ticks =
 * 0.167 s, so its contact flash cannot outlive the swing by much).
 * Phases: anticipation, onset, impact, decay, cleanup.
 *
 * `budget` is the max live instances per quality tier (fast/balanced/ultra).
 * `state` follows the kit's progress vocabulary and is never raised above
 * what was actually verified.
 */
const T = (anticipation, onset, impact, decay, cleanup) => ({ anticipation, onset, impact, decay, cleanup });

export const PHASES = Object.freeze(['anticipation', 'onset', 'impact', 'decay', 'cleanup']);

const SPEC = {
  'contact-impact/steel-clash': [T(0, 0.016, 0.05, 0.32, 0.2), [3, 6, 10]],
  'contact-impact/pierce-metal': [T(0, 0.016, 0.07, 0.4, 0.2), [3, 6, 10]],
  'contact-impact/blunt-stone': [T(0, 0.02, 0.1, 0.9, 0.6), [2, 4, 6]],
  'contact-impact/wood-splinter': [T(0, 0.02, 0.08, 1.1, 0.4), [2, 4, 6]],
  'contact-impact/flesh-impact': [T(0, 0.016, 0.06, 0.45, 0.2), [3, 6, 10]],
  'contact-impact/shield-rebound': [T(0, 0.016, 0.08, 0.5, 0.2), [2, 4, 6]],
  'weapon-trails/blade-sweep': [T(0, 0.03, 0.17, 0.22, 0.05), [2, 4, 6]],
  'weapon-trails/greatblade-arc': [T(0, 0.04, 0.17, 0.35, 0.05), [2, 3, 4]],
  'weapon-trails/dagger-streak': [T(0, 0.02, 0.1, 0.14, 0.04), [3, 6, 8]],
  'weapon-trails/polearm-thrust': [T(0, 0.03, 0.13, 0.25, 0.05), [2, 4, 6]],
  'weapon-trails/whip-ribbon': [T(0, 0.04, 0.2, 0.3, 0.05), [2, 3, 4]],
  'weapon-trails/kinetic-trail': [T(0, 0.03, 0.13, 0.4, 0.1), [2, 3, 4]],
  'projectiles/bolt-flight': [T(0.05, 0.03, 0, 0.3, 0.1), [8, 16, 24]],
  'projectiles/beam': [T(0.15, 0.08, 1.0, 0.3, 0.1), [2, 3, 4]],
  'projectiles/missile': [T(0.2, 0.1, 0, 1.4, 0.4), [4, 8, 12]],
  'projectiles/fragment': [T(0.05, 0.03, 0.05, 0.8, 0.3), [4, 8, 12]],
  'projectiles/ricochet': [T(0.05, 0.02, 0.06, 0.4, 0.1), [4, 8, 12]],
  'projectiles/ground-penetration': [T(0.05, 0.05, 0.12, 1.2, 0.6), [2, 4, 6]],
  'blocks-counters/parry-perfect': [T(0, 0.016, 0.12, 0.45, 0.15), [2, 3, 4]],
  'blocks-counters/parry-partial': [T(0, 0.016, 0.08, 0.35, 0.1), [2, 3, 4]],
  'blocks-counters/guard-crush': [T(0, 0.02, 0.15, 0.6, 0.2), [2, 2, 3]],
  'blocks-counters/shield-ripple': [T(0, 0.016, 0.1, 0.5, 0.1), [2, 3, 4]],
  'blocks-counters/deflection': [T(0, 0.016, 0.06, 0.35, 0.1), [2, 3, 4]],
  'blocks-counters/counter-window': [T(0, 0.05, 0.47, 0.1, 0.05), [2, 2, 2]],
  'destruction/stone-fracture': [T(0, 0.03, 0.2, 2.2, 1.0), [1, 2, 3]],
  'destruction/crystal-shatter': [T(0, 0.02, 0.12, 1.8, 0.6), [1, 2, 3]],
  'destruction/charred-wood': [T(0, 0.2, 0.4, 3.5, 1.5), [1, 2, 3]],
  'destruction/armor-break': [T(0, 0.02, 0.12, 1.6, 0.5), [1, 2, 3]],
  'destruction/structural-debris': [T(0.1, 0.05, 0.3, 2.6, 1.2), [1, 1, 2]],
  'destruction/scorch-decal': [T(0, 0.25, 0.6, 6, 2), [4, 8, 16]],
  'character-reactions/light-stagger': [T(0, 0.016, 0.1, 0.23, 0), [4, 6, 8]],
  'character-reactions/heavy-stagger': [T(0, 0.02, 0.2, 0.45, 0), [4, 6, 8]],
  'character-reactions/knockback': [T(0, 0.02, 0.25, 0.5, 0), [4, 6, 8]],
  'character-reactions/knockdown': [T(0, 0.03, 0.33, 1.7, 0), [2, 4, 6]],
  'character-reactions/air-juggle': [T(0, 0.02, 0.3, 1.0, 0), [2, 4, 6]],
  'character-reactions/recovery': [T(0, 0.1, 0.4, 0.3, 0), [2, 4, 6]],
  'transformation/stance-start': [T(0.15, 0.2, 0.25, 0.3, 0), [2, 3, 4]],
  'transformation/stance-loop': [T(0, 0.2, 0, 0, 0.3), [2, 3, 4]],
  'transformation/stance-end': [T(0, 0.08, 0.15, 0.5, 0.2), [2, 3, 4]],
  'transformation/armor-materialize': [T(0.1, 0.3, 0.2, 0.4, 0.1), [1, 2, 3]],
  'transformation/weapon-summon': [T(0.15, 0.3, 0.12, 0.4, 0.1), [1, 2, 3]],
  'transformation/instability': [T(0, 0.1, 1.2, 0.3, 0.1), [1, 2, 3]],
  'formations/anchor-spawn': [T(0.1, 0.15, 0.1, 0.4, 0), [4, 6, 8]],
  'formations/conduit': [T(0, 0.12, 0, 0, 0.3), [6, 9, 12]],
  'formations/triangle-field': [T(0, 0.3, 0, 0, 0.5), [2, 3, 4]],
  'formations/trigger-cross': [T(0, 0.016, 0.1, 0.5, 0.1), [3, 6, 8]],
  'formations/overload': [T(0.3, 0.1, 0.2, 0.8, 0.3), [1, 2, 2]],
  'formations/anchor-break': [T(0, 0.02, 0.12, 0.8, 0.3), [4, 6, 8]],
  'elemental-reactions/steam-cloud': [T(0, 0.15, 0.4, 3.5, 1.2), [1, 2, 3]],
  'elemental-reactions/ice-shatter': [T(0, 0.12, 0.75, 1.6, 0.6), [1, 2, 3]],
  'elemental-reactions/conductive-arc': [T(0, 0.03, 0.8, 0.4, 0.1), [1, 2, 3]],
  'elemental-reactions/burning-spread': [T(0, 0.3, 1.2, 3.0, 1.0), [1, 2, 3]],
  'elemental-reactions/resonance-fracture': [T(0.1, 0.15, 0.85, 1.2, 0.4), [1, 2, 3]],
  'elemental-reactions/orbital-well': [T(0.1, 0.3, 1.6, 0.6, 0.3), [1, 2, 3]],
  'terrain-contacts/footstep-snow': [T(0, 0.016, 0.06, 0.8, 6), [8, 16, 32]],
  'terrain-contacts/water-splash': [T(0, 0.016, 0.08, 0.9, 0.3), [8, 16, 24]],
  'terrain-contacts/dust-impact': [T(0, 0.016, 0.08, 1.2, 0.4), [8, 16, 24]],
  'terrain-contacts/ash-scatter': [T(0, 0.016, 0.08, 1.6, 4), [8, 16, 24]],
  'terrain-contacts/ice-footprint': [T(0, 0.016, 0.05, 0.4, 6), [8, 16, 32]],
  'terrain-contacts/mud-imprint': [T(0, 0.016, 0.07, 0.6, 8), [8, 16, 32]],
  'camera-cinematic/hit-stop': [T(0, 0, 0.17, 0.05, 0), [1, 1, 1]],
  'camera-cinematic/directional-shake': [T(0, 0.016, 0.06, 0.35, 0), [2, 3, 3]],
  'camera-cinematic/telegraph': [T(0, 0.1, 0.43, 0.08, 0), [2, 3, 4]],
  'camera-cinematic/finisher': [T(0, 0.08, 0.5, 0.8, 0.3), [1, 1, 1]],
  'camera-cinematic/slow-motion': [T(0, 0.05, 0.45, 0.4, 0), [1, 1, 1]],
  'camera-cinematic/focus-shift': [T(0, 0.2, 0.8, 0.6, 0), [1, 1, 1]],
  'audio-feedback/blade-contact': [T(0, 0, 0.02, 1.4, 0), [6, 10, 16]],
  'audio-feedback/heavy-recoil': [T(0, 0, 0.05, 1.2, 0), [3, 5, 8]],
  'audio-feedback/counter-cue': [T(0, 0, 0.03, 0.9, 0), [2, 3, 4]],
  'audio-feedback/elemental-loop': [T(0, 0.3, 0, 0, 0.6), [2, 4, 6]],
  'audio-feedback/terrain-response': [T(0, 0, 0.02, 0.4, 0), [8, 12, 16]],
  'audio-feedback/spatial-impact': [T(0, 0, 0.03, 1.6, 0), [6, 10, 16]]
};

export const RECIPE_SPECS = Object.freeze(Object.fromEntries(Object.entries(SPEC).map(([k, [timing, [fast, balanced, ultra]]]) => {
  const id = `fx:${k}`;
  return [id, Object.freeze({ id, family: k.split('/')[0], name: k.split('/')[1], timing: Object.freeze(timing), duration: Object.values(timing).reduce((a, b) => a + b, 0), budget: Object.freeze({ fast, balanced, ultra }) })];
})));

/** Which phase a recipe is in `t` seconds after its cue. */
export function phaseAt(id, t) {
  const s = RECIPE_SPECS[id];
  let acc = 0;
  for (const p of PHASES) {
    const d = s.timing[p];
    if (t < acc + d) return { phase: p, u: d > 0 ? (t - acc) / d : 1 };
    acc += d;
  }
  return { phase: 'done', u: 1 };
}

/**
 * Progress matrix vocabulary from the kit: missing / authored / integrated /
 * visually-approved / tested. Automated tests can only prove `tested` for the
 * engine chain; `visually-approved` is a human decision, never set by code.
 */
export const PROGRESS_STATES = Object.freeze(['missing', 'authored', 'integrated', 'visually-approved', 'tested']);
