/**
 * Cue router: authoritative outcome → presentation presets.
 *
 * Pure and deterministic. It reads outcomes the host built *after* UCSM
 * committed them (damage, statuses, reactions) and returns which of the 72
 * recipes render, with their parameters. It has no handle on UCSM, so a
 * visual cue can never become a second authoritative hit.
 */
const fx = (family, name) => `fx:${family}/${name}`;

/** UCSM reaction name → elemental-reactions recipe. Everything else falls back to the element signature. */
export const REACTION_RECIPE = Object.freeze({
  'Vapor Dominion': 'steam-cloud', 'Toxic Fumes': 'steam-cloud', Squall: 'steam-cloud',
  'Glacial Bloom': 'ice-shatter', 'Thermal Shock': 'ice-shatter', 'Shatter Rush': 'ice-shatter', 'Splinter Break': 'ice-shatter', 'Crush Shatter': 'ice-shatter', Permafrost: 'ice-shatter',
  'Storm Conduction': 'conductive-arc', 'Arc Prism': 'conductive-arc', Overload: 'conductive-arc', 'Static Squall': 'conductive-arc', Superconduct: 'conductive-arc', 'Plasma Arc': 'conductive-arc',
  Wildfire: 'burning-spread', Firestorm: 'burning-spread', 'Magma Seam': 'burning-spread',
  'Resonance Fracture': 'resonance-fracture', 'Fracture Chorus': 'resonance-fracture', Tremor: 'resonance-fracture',
  'Celestial Orbit': 'orbital-well', 'Gravity Slingshot': 'orbital-well', 'Starfall Delay': 'orbital-well', 'Crushing Momentum': 'orbital-well'
});

/** Biome surface sample → terrain-contacts recipe. */
export function terrainRecipe(sample) {
  if (!sample) return 'dust-impact';
  const m = sample.material;
  if (m === 'water' || (sample.wetness > 0.75 && m !== 'soil')) return 'water-splash';
  if (m === 'snow' || sample.snow > 0.35) return 'footstep-snow';
  if (m === 'ice' || sample.ice > 0.4) return 'ice-footprint';
  if (m === 'soil' && sample.wetness > 0.45) return 'mud-imprint';
  if (m === 'ash' || sample.scorch > 0.45) return 'ash-scatter';
  return 'dust-impact';
}

const CONTACT_BY_MATERIAL = { steel: 'steel-clash', iron: 'steel-clash', bronze: 'steel-clash', armor: 'pierce-metal', stone: 'blunt-stone', wood: 'wood-splinter', organic: 'flesh-impact', cloth: 'flesh-impact', leather: 'flesh-impact' };

function meleeContact(o) {
  const c = o.contact;
  if (o.resolution === 'clash' || c.kind === 'blade') return 'steel-clash';
  if (c.kind === 'shield') return 'shield-rebound';
  if (c.kind === 'prop') return o.move.kind === 'heavy' || c.material === 'stone' ? (c.material === 'wood' ? 'wood-splinter' : 'blunt-stone') : CONTACT_BY_MATERIAL[c.material] ?? 'blunt-stone';
  if (c.kind === 'floor') return c.material === 'stone' ? 'blunt-stone' : null;
  if (c.material === 'armor' || c.material === 'steel') return o.move.kind === 'piercing' ? 'pierce-metal' : 'steel-clash';
  return 'flesh-impact';
}

/** Route one authoritative outcome. Returns `[{presetId, ...params}]` in a fixed order. */
export function routeOutcome(o) {
  const out = [];
  const push = (family, name, extra = {}) => out.push({ presetId: fx(family, name), ...extra });

  switch (o.kind) {
    case 'melee': {
      const c = o.contact;
      const contact = meleeContact(o);
      if (contact) push('contact-impact', contact, { material: c.material });
      // Blocks and counters
      if (o.resolution === 'parry-perfect') push('blocks-counters', 'parry-perfect');
      if (o.resolution === 'parry-partial') push('blocks-counters', 'parry-partial');
      if (o.resolution === 'guard-crush') push('blocks-counters', 'guard-crush');
      if (o.resolution === 'deflection') push('blocks-counters', 'deflection');
      if (c.kind === 'shield' && o.resolution !== 'deflection') push('blocks-counters', 'shield-ripple');
      if (o.counterWindowTicks) push('blocks-counters', 'counter-window', { durationTicks: o.counterWindowTicks, fighterId: o.targetId });
      // Destruction
      if (o.armorBroke) push('destruction', 'armor-break');
      if (o.propBroke === 'stone') push('destruction', 'stone-fracture');
      if (o.propBroke === 'crystal') push('destruction', 'crystal-shatter');
      if (o.propBroke === 'wall') push('destruction', 'structural-debris');
      if (o.charred) push('destruction', 'charred-wood');
      if (c.kind === 'floor' && c.material === 'stone' && o.move.kind === 'heavy') push('destruction', 'stone-fracture', { small: true });
      // Character reactions (host decided the class from the committed outcome)
      if (o.reaction) push('character-reactions', o.reaction, { fighterId: o.reactorId ?? o.targetId });
      // Camera
      const heavy = o.move.kind === 'heavy' || o.resolution === 'guard-crush' || o.move.kind === 'kinetic';
      if (o.killed) { push('camera-cinematic', 'finisher'); push('camera-cinematic', 'slow-motion'); push('camera-cinematic', 'focus-shift', { fighterId: o.targetId }); }
      else if (o.resolution === 'parry-perfect') push('camera-cinematic', 'slow-motion', { short: true });
      if (heavy || o.killed || o.resolution === 'parry-perfect' || o.resolution === 'clash') push('camera-cinematic', 'hit-stop', { ticks: o.hitStopTicks });
      if (heavy || o.killed) push('camera-cinematic', 'directional-shake');
      // Audio
      if (['steel-clash', 'pierce-metal', 'shield-rebound'].includes(contact) || o.resolution.startsWith('parry')) push('audio-feedback', 'blade-contact', { material: c.material });
      if (heavy) push('audio-feedback', 'heavy-recoil');
      if (o.resolution === 'parry-perfect' || o.counterWindowTicks) push('audio-feedback', 'counter-cue');
      if (o.listenerDistance > 6) push('audio-feedback', 'spatial-impact');
      break;
    }
    case 'swing': // a move's active window opened: the trail follows the blade's real path
      push('weapon-trails', o.move.trail.split('/')[1], { fighterId: o.attackerId, move: o.move.id });
      break;
    case 'telegraph':
      push('camera-cinematic', 'telegraph', { fighterId: o.attackerId, durationTicks: o.windupTicks });
      break;
    case 'projectile-launch':
      push('projectiles', o.projectile.recipe, { projectileId: o.projectile.id });
      break;
    case 'projectile-impact': {
      const p = o.projectile;
      if (p.recipe === 'ricochet' && o.bounce) push('projectiles', 'ricochet', { projectileId: p.id, bounce: true });
      if (p.recipe === 'fragment' && o.burst) push('projectiles', 'fragment', { projectileId: p.id, burst: true });
      if (p.recipe === 'ground-penetration' && o.surface) push('projectiles', 'ground-penetration', { projectileId: p.id, erupt: true });
      if (o.contact?.kind === 'body') push('contact-impact', o.contact.material === 'armor' ? 'pierce-metal' : 'flesh-impact', { material: o.contact.material });
      if (o.contact?.kind === 'shield') push('contact-impact', 'shield-rebound', { material: 'steel' });
      if (o.surface) push('terrain-contacts', terrainRecipe(o.surface), { surface: o.surface, impact: true });
      if (o.reaction) push('character-reactions', o.reaction, { fighterId: o.targetId });
      push('audio-feedback', 'spatial-impact');
      break;
    }
    case 'footstep':
    case 'landing': {
      push('terrain-contacts', terrainRecipe(o.surface), { surface: o.surface, foot: o.foot, impact: o.kind === 'landing' });
      if (o.kind === 'landing' || o.loud) push('audio-feedback', 'terrain-response', { surface: o.surface });
      break;
    }
    case 'ucsm-reaction': {
      const name = REACTION_RECIPE[o.cue.name];
      if (name) push('elemental-reactions', name, { reaction: o.cue.name, elements: o.cue.elements, radius: o.cue.radius, tier: o.cue.tier });
      break;
    }
    case 'ucsm-region': {
      if (o.cue.element === 'fire' && o.scorched) push('destruction', 'scorch-decal', { radius: o.cue.shape.r });
      if (o.sustained) push('audio-feedback', 'elemental-loop', { element: o.cue.element, regionId: o.cue.regionId, durationTicks: o.durationTicks });
      break;
    }
    case 'reaction-phase': push('character-reactions', o.reaction, { fighterId: o.fighterId }); break;
    case 'stance': push('transformation', `stance-${o.phase}`, { fighterId: o.fighterId, element: o.element }); break;
    case 'instability': push('transformation', 'instability', { fighterId: o.fighterId, element: o.element }); break;
    case 'armor-materialize': push('transformation', 'armor-materialize', { fighterId: o.fighterId, element: o.element }); break;
    case 'weapon-summon': push('transformation', 'weapon-summon', { fighterId: o.fighterId, weapon: o.weapon, element: o.element }); break;
    case 'formation': push('formations', o.phase, { ...o.params }); if (o.phase === 'overload') push('camera-cinematic', 'directional-shake', { soft: true }); break;
    default: break;
  }
  return out;
}
