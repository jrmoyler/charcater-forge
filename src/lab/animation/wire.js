// Connects the polished animation system (this folder) to the two systems that
// were built against stub hooks: the Combat Dynamics gauntlet and the Ability
// Matrix cast performances. Imported once for its side effect from main.js.
import * as polished from './index.js';
import { setAnimationHooks, defaultAnimationHooks, MOVE_TIMING } from '../../combat/animation-hooks.mjs';
import { MOVES } from '../../combat/core/moves.js';
import { setCastPoseImplementation } from '../../abilities/cast-animations.mjs';

// Gauntlet / Combat Dynamics move ids → polished move library ids.
export const GAUNTLET_MOVE_MAP = Object.freeze({
  'k-cut': 'string-1', 'k-return': 'string-2', 'k-air': 'string-1', 'k-air2': 'string-2',
  'k-pierce': 'riposte', 'k-lunge': 'riposte', 'k-sunder': 'string-4', 'k-heavy': 'heavy',
  'k-rise': 'launcher', 'k-wheel': 'sweep', 'k-plunge': 'heavy', 'k-exec': 'finisher',
  'foe-slash': 'string-1', 'foe-stab': 'riposte', 'foe-bash': 'heavy', 'foe-lance': 'riposte',
  'foe-cleave': 'heavy', 'foe-sweep': 'sweep',
  slash: 'string-1', heavy: 'heavy', stab: 'riposte', thrust: 'riposte', lash: 'string-2', palm: 'counter',
});

// Ability Matrix has two archetypes the polished library names differently.
export const CAST_ARCHETYPE_MAP = Object.freeze({ 'whip-lash': 'throw', 'skyward-call': 'two-hand-channel' });

const baseId = (moveId) => MOVES[moveId]?.base ?? String(moveId).split('@')[0];
const hasController = (body) => !!(body?.animation?.request ?? body?.request);

/** Anticipation and strike fractions taken from the authoritative timing, so the visible contact lands with the sweep. */
export function timingFractions(moveId, move) {
  if (move) return { anticipate: move.activeStart, strike: move.activeEnd };
  const t = MOVE_TIMING[moveId] ?? MOVE_TIMING[baseId(moveId)];
  if (!t || !t.total) return undefined;
  return { anticipate: t.anticipation / t.total, strike: (t.anticipation + t.contact) / t.total };
}

function playMove(body, moveId, phase01, params = {}) {
  if (!hasController(body)) return defaultAnimationHooks.playMove(body, moveId, phase01, params);
  const id = GAUNTLET_MOVE_MAP[baseId(moveId)] ?? baseId(moveId);
  const weaponClass = body.arsenal?.weaponClass ?? (body.view ? body.animation.weaponClass : undefined);
  // The blade's combo clips stay distinct. The spear uses its two-handed thrust profile.
  polished.playMove(body, id, phase01, {
    timing: timingFractions(moveId, params.move),
    weaponClass: weaponClass === 'polearm' ? weaponClass : body.arsenal?.weaponClass,
    swing: params.move?.kind === 'piercing' ? 'riposte' : params.move?.kind === 'heavy' ? 'heavy' : 'light',
    intensity: params.intensity ?? 1,
  });
  // The body keeps locomotion/look-at/IK from its base state; the request owns the action channel.
  const base = params.base ?? {};
  body.animate({ ...base, mode: base.moving ? 'move' : 'idle', action: params.actionKey ?? 0, age: params.age ?? 0 }, params.dt ?? 0);
}

setAnimationHooks({ playMove });

setCastPoseImplementation((fighter, archetype, phase01, params = {}) => {
  if (!hasController(fighter)) return undefined;
  return polished.castPose(fighter, CAST_ARCHETYPE_MAP[archetype] ?? archetype, phase01, {
    intensity: params.intensity ?? params.weight ?? 1,
  });
});
