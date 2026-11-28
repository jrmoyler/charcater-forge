import { bayCenter } from './layout.js';

/**
 * One reproducible scenario per recipe. A scenario only issues player-level
 * commands (attack, guard, walk, fire, cast, stance, anchor); the recipe has
 * to come out of the real chain — sweep → UCSM → router — or the test fails.
 *
 * `at` maps a host tick to commands; `ticks` is how long to run.
 * `frame` tells the camera where to look.
 */
const A = 'blue:vanguard', B = 'red:warden';

function duel(h, { gap = 1.56, bWeapon = 'sword', bOffhand = null, bArmor = 'armor', bHealth = 100, bYaw = Math.PI, aHealth = 100 } = {}) {
  h.addFighter({ id: A, teamId: 'blue', root: [0, 0, -gap / 2], yaw: 0, weapon: 'sword', health: aHealth });
  h.addFighter({ id: B, teamId: 'red', root: [0, 0, gap / 2], yaw: bYaw, weapon: bWeapon, offhand: bOffhand, armor: bArmor, health: bHealth });
}

const solo = (h, root = [0, 0, -0.6], yaw = 0) => {
  h.addFighter({ id: A, teamId: 'blue', root, yaw });
  h.addFighter({ id: B, teamId: 'red', root: [-7, 0, -5], yaw: 0.6 });
};

const S = (id, setup, at, ticks = 60, frame = 'duel') => ({ id, setup, at, ticks, frame });
const walkBay = (bay) => S(`fx:terrain-contacts/${bay.recipe}`, (h) => {
  const from = bayCenter(bay.id, 4.4), to = bayCenter(bay.id, 9.2);
  h.addFighter({ id: A, teamId: 'blue', root: [0, 0, -1.5], yaw: 0 });
  h.addFighter({ id: B, teamId: 'red', root: from, yaw: Math.atan2(to[0] - from[0], to[2] - from[2]) });
}, { 2: (h) => h.walk(B, bayCenter(bay.id, 9.2), 48) }, 60, `bay:${bay.id}`);

export const SCENARIOS = [
  // contact-impact
  S('fx:contact-impact/steel-clash', (h) => duel(h), { 0: (h) => h.guard(B, 'sword'), 2: (h) => h.attack(A, 'slash') }, 40),
  S('fx:contact-impact/pierce-metal', (h) => duel(h, { gap: 2.3 }), { 2: (h) => h.attack(A, 'thrust') }, 40),
  S('fx:contact-impact/blunt-stone', (h) => { solo(h); h.addProp({ id: 'prop:pillar', kind: 'pillar', material: 'stone', position: [0.05, 0, 0.95], radius: 0.34, height: 2.4, health: 30 }); }, { 2: (h) => h.attack(A, 'heavy') }, 50),
  S('fx:contact-impact/wood-splinter', (h) => { solo(h); h.addProp({ id: 'prop:post', kind: 'post', material: 'wood', position: [-0.15, 0, 0.95], radius: 0.16, height: 1.9, health: 40 }); }, { 2: (h) => h.attack(A, 'slash') }, 40),
  S('fx:contact-impact/flesh-impact', (h) => duel(h, { bArmor: 'cloth' }), { 2: (h) => h.attack(A, 'slash') }, 40),
  S('fx:contact-impact/shield-rebound', (h) => duel(h, { bOffhand: 'shield' }), { 0: (h) => h.guard(B, 'shield'), 2: (h) => h.attack(A, 'slash') }, 40),
  // weapon-trails (swings in the clear: the trail is the swept edge)
  ...[['blade-sweep', 'slash'], ['greatblade-arc', 'heavy'], ['dagger-streak', 'stab'], ['polearm-thrust', 'thrust'], ['whip-ribbon', 'lash'], ['kinetic-trail', 'palm']].map(([r, mv]) =>
    S(`fx:weapon-trails/${r}`, (h) => solo(h), { 2: (h) => h.attack(A, mv) }, 50)),
  // projectiles
  S('fx:projectiles/bolt-flight', (h) => duel(h, { gap: 7 }), { 2: (h) => h.fire(A, 'bolt-flight', { target: B }) }, 40, 'range'),
  S('fx:projectiles/beam', (h) => duel(h, { gap: 7 }), { 2: (h) => h.fire(A, 'beam', { target: B, element: 'light' }) }, 45, 'range'),
  S('fx:projectiles/missile', (h) => duel(h, { gap: 7 }), { 2: (h) => h.fire(A, 'missile', { target: B, element: 'fire' }) }, 70, 'range'),
  S('fx:projectiles/fragment', (h) => duel(h, { gap: 7 }), { 2: (h) => h.fire(A, 'fragment', { target: B, element: 'crystal' }) }, 60, 'range'),
  S('fx:projectiles/ricochet', (h) => duel(h, { gap: 7, bOffhand: 'shield' }), { 0: (h) => h.guard(B, 'shield'), 2: (h) => h.fire(A, 'ricochet', { target: B }) }, 60, 'range'),
  S('fx:projectiles/ground-penetration', (h) => duel(h, { gap: 7 }), { 2: (h) => h.fire(A, 'ground-penetration', { target: B, element: 'earth', speed: 20 }) }, 70, 'range'),
  // blocks-counters
  S('fx:blocks-counters/parry-perfect', (h) => duel(h), { 2: (h) => h.attack(A, 'slash'), 12: (h) => h.guard(B, 'sword') }, 50),
  S('fx:blocks-counters/parry-partial', (h) => duel(h), { 0: (h) => h.guard(B, 'sword'), 2: (h) => h.attack(A, 'slash') }, 40),
  S('fx:blocks-counters/guard-crush', (h) => duel(h, { gap: 1.7 }), { 0: (h) => h.guard(B, 'sword'), 2: (h) => h.attack(A, 'heavy') }, 60),
  S('fx:blocks-counters/shield-ripple', (h) => duel(h, { bOffhand: 'shield' }), { 0: (h) => h.guard(B, 'shield'), 2: (h) => h.attack(A, 'slash') }, 40),
  S('fx:blocks-counters/deflection', (h) => duel(h, { bOffhand: 'shield', bYaw: Math.PI + 1.4, gap: 1.2 }), { 0: (h) => h.guard(B, 'shield'), 2: (h) => h.attack(A, 'stab') }, 40),
  S('fx:blocks-counters/counter-window', (h) => duel(h), { 2: (h) => h.attack(A, 'slash'), 12: (h) => h.guard(B, 'sword') }, 50),
  // destruction
  S('fx:destruction/stone-fracture', (h) => { solo(h); h.addProp({ id: 'prop:pillar', kind: 'pillar', material: 'stone', position: [0.05, 0, 0.95], radius: 0.34, height: 2.4, health: 9 }); }, { 2: (h) => h.attack(A, 'heavy') }, 60),
  S('fx:destruction/crystal-shatter', (h) => { solo(h); h.addProp({ id: 'prop:geode', kind: 'cluster', material: 'crystal', position: [-0.1, 0, 0.95], radius: 0.3, height: 1.5, health: 5 }); }, { 2: (h) => h.attack(A, 'slash') }, 50),
  S('fx:destruction/charred-wood', (h) => { solo(h); h.addProp({ id: 'prop:post', kind: 'post', material: 'wood', position: [-0.15, 0, 0.95], radius: 0.16, height: 1.9, health: 40 }); }, { 2: (h) => h.attack(A, 'slash', { element: 'fire' }), 34: (h) => h.attack(A, 'slash', { element: 'fire' }) }, 70),
  S('fx:destruction/armor-break', (h) => { duel(h); h.fighters.get(B).armorIntegrity = 0.3; }, { 2: (h) => h.attack(A, 'slash') }, 40),
  S('fx:destruction/structural-debris', (h) => { solo(h); h.addProp({ id: 'prop:wall', kind: 'wall', material: 'stone', position: [0, 0, 1.0], radius: 0.4, height: 2.6, health: 9 }); }, { 2: (h) => h.attack(A, 'heavy') }, 70),
  S('fx:destruction/scorch-decal', (h) => solo(h), { 2: (h) => h.cast(A, 'fire', bayCenter('deck', 5.5), { radius: 1.6, durationTicks: 60 }) }, 60, 'bay:deck'),
  // character-reactions
  S('fx:character-reactions/light-stagger', (h) => duel(h, { bArmor: 'cloth' }), { 2: (h) => h.attack(A, 'slash') }, 40),
  S('fx:character-reactions/heavy-stagger', (h) => duel(h, { gap: 1.7 }), { 2: (h) => h.attack(A, 'heavy') }, 60),
  S('fx:character-reactions/knockback', (h) => duel(h, { gap: 1.5 }), { 2: (h) => h.attack(A, 'palm') }, 50),
  S('fx:character-reactions/knockdown', (h) => duel(h, { bHealth: 4 }), { 2: (h) => h.attack(A, 'slash') }, 80),
  S('fx:character-reactions/air-juggle', (h) => duel(h, { gap: 1.5 }), { 2: (h) => h.attack(A, 'palm', { launch: true }) }, 60),
  S('fx:character-reactions/recovery', (h) => duel(h, { gap: 1.7 }), { 2: (h) => h.attack(A, 'heavy', { knockdown: true }) }, 120),
  // transformation
  S('fx:transformation/stance-start', (h) => solo(h), { 2: (h) => h.enterStance(A, 'storm') }, 30),
  S('fx:transformation/stance-loop', (h) => solo(h), { 2: (h) => h.enterStance(A, 'storm') }, 50),
  S('fx:transformation/stance-end', (h) => solo(h), { 2: (h) => h.enterStance(A, 'storm'), 70: (h) => h.exitStance(A) }, 90),
  S('fx:transformation/armor-materialize', (h) => solo(h), { 2: (h) => h.materializeArmor(A, 'holy') }, 50),
  S('fx:transformation/weapon-summon', (h) => solo(h), { 2: (h) => h.summonWeapon(A, 'greatblade', 'arcane') }, 50),
  S('fx:transformation/instability', (h) => solo(h), { 2: (h) => h.enterStance(A, 'void', { maxTicks: 40 }) }, 95),
  // formations
  ...['anchor-spawn', 'conduit', 'triangle-field', 'overload'].map((r) => S(`fx:formations/${r}`, (h) => solo(h, [0, 0, -2.6]), {
    2: (h) => h.placeAnchor(A, [-1.6, 0, 0.4]), 10: (h) => h.placeAnchor(A, [1.6, 0, 0.4]), 18: (h) => h.placeAnchor(A, [0, 0, 2.6]),
    ...(r === 'overload' ? { 40: (h) => h.placeAnchor(A, [0, 0, 1.1]) } : {})
  }, 70, 'formation')),
  S('fx:formations/trigger-cross', (h) => { solo(h, [0, 0, -2.6]); h.place(B, [-2.6, 0, 1.0], Math.PI / 2); }, { 2: (h) => h.placeAnchor(A, [0, 0, -0.4]), 10: (h) => h.placeAnchor(A, [0, 0, 2.6]), 14: (h) => h.walk(B, [2.6, 0, 1.0], 40) }, 70, 'formation'),
  S('fx:formations/anchor-break', (h) => solo(h, [0, 0, -0.6]), { 2: (h) => h.placeAnchor(B, [-0.1, 0, 0.95]), 6: (h) => h.attack(A, 'slash') }, 50),
  // elemental-reactions (two real casts; UCSM names the reaction)
  ...[['steam-cloud', 'fire', 'water'], ['ice-shatter', 'water', 'frost'], ['conductive-arc', 'water', 'storm'], ['burning-spread', 'nature', 'fire'], ['resonance-fracture', 'crystal', 'sound'], ['orbital-well', 'cosmic', 'gravity']].map(([r, a, b]) =>
    S(`fx:elemental-reactions/${r}`, (h) => solo(h, [0, 0, -3]), { 2: (h) => h.cast(A, a, [0, 0, 1.2], { radius: 2, durationTicks: 120 }), 14: (h) => h.cast(A, b, [0.3, 0, 1.4], { radius: 1.8, durationTicks: 90 }) }, 70, 'field')),
  // terrain-contacts (a fighter walks through the real bay)
  ...[{ id: 'snow', recipe: 'footstep-snow' }, { id: 'water', recipe: 'water-splash' }, { id: 'sand', recipe: 'dust-impact' }, { id: 'ash', recipe: 'ash-scatter' }, { id: 'ice', recipe: 'ice-footprint' }, { id: 'mud', recipe: 'mud-imprint' }].map(walkBay),
  // camera-cinematic
  S('fx:camera-cinematic/hit-stop', (h) => duel(h, { gap: 1.7 }), { 2: (h) => h.attack(A, 'heavy') }, 60),
  S('fx:camera-cinematic/directional-shake', (h) => duel(h, { gap: 1.7 }), { 2: (h) => h.attack(A, 'heavy') }, 60),
  S('fx:camera-cinematic/telegraph', (h) => duel(h, { gap: 1.7 }), { 2: (h) => h.attack(A, 'heavy') }, 60),
  ...['finisher', 'slow-motion', 'focus-shift'].map((r) => S(`fx:camera-cinematic/${r}`, (h) => duel(h, { bHealth: 4 }), { 2: (h) => h.attack(A, 'slash') }, 80)),
  // audio-feedback
  S('fx:audio-feedback/blade-contact', (h) => duel(h), { 0: (h) => h.guard(B, 'sword'), 2: (h) => h.attack(A, 'slash') }, 40),
  S('fx:audio-feedback/heavy-recoil', (h) => duel(h, { gap: 1.7 }), { 2: (h) => h.attack(A, 'heavy') }, 60),
  S('fx:audio-feedback/counter-cue', (h) => duel(h), { 2: (h) => h.attack(A, 'slash'), 12: (h) => h.guard(B, 'sword') }, 50),
  S('fx:audio-feedback/elemental-loop', (h) => solo(h, [0, 0, -3]), { 2: (h) => h.cast(A, 'storm', [0, 0, 1.2], { radius: 1.8, durationTicks: 120 }) }, 60, 'field'),
  S('fx:audio-feedback/terrain-response', (h) => { h.addFighter({ id: A, teamId: 'blue', root: [0, 0, -1.5] }); const f = bayCenter('deck', 4.4); h.addFighter({ id: B, teamId: 'red', root: f, yaw: Math.atan2(bayCenter('deck', 9)[0] - f[0], bayCenter('deck', 9)[2] - f[2]) }); }, { 2: (h) => h.walk(B, bayCenter('deck', 9.4), 40) }, 50, 'bay:deck'),
  S('fx:audio-feedback/spatial-impact', (h) => duel(h, { gap: 9 }), { 2: (h) => h.fire(A, 'bolt-flight', { target: B }) }, 45, 'range')
];

export const SCENARIO_BY_ID = Object.freeze(Object.fromEntries(SCENARIOS.map((s) => [s.id, s])));
export const FIGHTER_IDS = Object.freeze({ A, B });

/** Run a scenario headless. Returns every accepted cue in order. */
export function runScenario(host, scenario, { onTick } = {}) {
  scenario.setup(host);
  const cues = [];
  const off = host.onCue((c) => cues.push(c));
  for (let i = 0; i < scenario.ticks; i++) {
    scenario.at[host.tick]?.(host);
    host.advance();
    host.presentation.drain();
    onTick?.(host);
  }
  off();
  return cues;
}
