// Public animation hooks. See ./README.md for the contract.
import {
  CAST_ARCHETYPES, CAST_IDS, MOVE_IDS, WEAPON_CLASS_IDS, castAccent, moveAccent, remapPhase, resolveMove, weaponSet,
} from './library.js';

export { CAST_IDS, MOVE_IDS, WEAPON_CLASS_IDS, weaponSet } from './library.js';
export { resampleClip } from './clip-smoothing.js';
export { solveTwoBone, createTwoBoneIK } from './ik.js';
export { analyzeGait, planLocomotion, warpStride, gaitTime, contactAt } from './locomotion.js';
export { RagdollState, PoweredJoints } from './ragdoll.js';
export { Spring, SpringChain, FadeWeight } from './springs.js';

const controllerOf = (fighter) => {
  const controller = fighter?.animation ?? fighter;
  if (!controller?.request) throw new TypeError('Expected a fighter from mountFighter/loadFighter');
  return controller;
};

/**
 * Drive a Combat Dynamics move (string step, finisher, parry, dodge...) for one frame.
 * Call every frame while the move runs; the layer fades out ~0.25 s after the last call.
 * Gameplay modes the duel sim already owns (light/heavy/riposte/dodge...) take priority.
 */
export function playMove(fighter, moveId, phase01, params = {}) {
  const controller = controllerOf(fighter);
  const move = resolveMove(moveId, params);
  const swing = params.weaponClass ? weaponSet(params.weaponClass).swings?.[params.swing ?? 'light'] : null;
  const clip = params.clip ?? swing?.clip ?? move.clip;
  const time01 = move.fixedTime ?? remapPhase(phase01, params.timing ?? move.timing, params.keys);
  controller.request({
    clip, time01, phase01,
    params: { ...params, intensity: (params.intensity ?? 1) * (swing?.windupHold ?? 1) },
    procedural: (rig, phase, weight, p) => moveAccent(rig, move, phase, weight, p),
    ttl: params.ttl ?? 0.25,
    fadeIn: params.fadeIn ?? 7,
  });
  return { id: move.id, resolvedFrom: move.resolvedFrom ?? move.id, clip, time01 };
}

/** Pose an ability cast archetype for one frame (palm-thrust, beam-hold, throw...). */
export function castPose(fighter, archetype, phase01, params = {}) {
  const controller = controllerOf(fighter);
  const id = CAST_ARCHETYPES[archetype] ? archetype : 'palm-thrust';
  const spec = CAST_ARCHETYPES[id];
  const time01 = spec.sustain
    ? (params.loopTime ?? phase01)
    : remapPhase(phase01, { anticipate: spec.release * 0.8, strike: spec.release + 0.06 }, { windup: 0.32, impact: 0.5 });
  controller.request({
    clip: params.clip ?? spec.clip, time01, phase01, params,
    procedural: (rig, phase, weight, p) => castAccent(rig, id, phase, weight, p),
    ttl: params.ttl ?? 0.25,
    fadeIn: params.fadeIn ?? 6,
  });
  return { id, clip: spec.clip, time01 };
}

/** Switch the fighter's grip/idle/sway set. Returns the resolved weapon profile. */
export function setWeaponClass(fighter, weaponClass) {
  return controllerOf(fighter).setWeaponClass(weaponClass);
}

/** Play a weapon-class swing (light, heavy, riposte, special) through playMove. */
export function swingPose(fighter, weaponClass, swing = 'light', phase01 = 0, params = {}) {
  const move = swing === 'heavy' ? 'heavy' : swing === 'riposte' ? 'riposte' : swing === 'special' ? 'finisher' : 'string-1';
  return playMove(fighter, move, phase01, { ...params, weaponClass, swing });
}
