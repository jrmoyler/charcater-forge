import { resolve } from '../../arsenal/registry.mjs';
import { handlingFromWeapon, weaponKiScale } from '../../lab/combat-kit.mjs';
import { MOVES } from '../core/moves.js';
import { poseAt } from '../core/rig.js';
import { sub } from '../core/math.js';
import { FOE_LOADOUT, GUN_MODELS } from './foe-roster.mjs';

function weaponProfile(id) {
  const item = resolve(id);
  if (item?.kind !== 'weapon') throw new Error(`Missing Gauntlet Arsenal weapon: ${id}`);
  const offset = (point) => {
    const [x, y, z] = sub(point, item.grip.primary);
    return Object.freeze(item.handling.frame === 'barrel' ? [-x, y, -z] : [x, y, z]);
  };
  const handling = handlingFromWeapon(item);
  return Object.freeze({
    id, ranged: item.ranged, handling,
    edgeA: offset(item.edge.base), edgeB: offset(item.edge.tip), muzzle: offset(item.muzzle.position),
    radius: item.sweep.radius,
    kiScale: weaponKiScale(handling.kg),
  });
}

export const GAUNTLET_WEAPONS = Object.freeze(Object.fromEntries(
  Object.entries(FOE_LOADOUT).map(([role, loadout]) => [role, loadout ? weaponProfile(loadout.weapon) : null]),
));
export const GAUNTLET_FIREARMS = Object.freeze(Object.fromEntries(
  Object.entries(GUN_MODELS).map(([key, id]) => [key, weaponProfile(id)]),
));

const resolved = new WeakMap();

/** Retain the stance's authored move and retime each phase independently. */
export function weaponMove(fighter, moveId) {
  const path = MOVES[moveId];
  const weapon = fighter.arsenalWeapon;
  if (!path || !weapon || weapon.ranged) return path;
  if (!resolved.has(weapon)) resolved.set(weapon, new Map());
  const moves = resolved.get(weapon);
  if (moves.has(moveId)) return moves.get(moveId);

  const h = weapon.handling;
  const windup = Math.max(2, Math.round(path.windup * h.startupScale));
  // Keep a measurable extra sweep tick for heavier weapons at 30 Hz.
  const active = Math.max(2, h.activeScale > 1.02 ? Math.ceil(path.active * h.activeScale) : Math.round(path.active * h.activeScale));
  const recovery = Math.max(3, Math.round(path.recovery * h.recoveryScale));
  const total = windup + active + recovery;
  const move = {
    ...path, path, windup, active, recovery, total,
    activeStart: windup / total, activeEnd: (windup + active) / total,
    hitStopScale: h.hitStopScale, kiScale: weapon.kiScale,
  };
  const sample = { root: [0, 0, 0], yaw: 0, arsenalWeapon: weapon, action: { move: moveId, spec: move, startTick: 0 } };
  // Forward extent of the same path the host sweeps. Sample sub-ticks so a
  // short active phase still captures a thrust's fully extended pose.
  let reach = 0;
  for (let t = windup; t <= windup + active; t += 0.25) {
    const p = poseAt(sample, t);
    reach = Math.max(reach, p.edgeA[2], p.edgeB[2]);
  }
  move.engage = reach + weapon.radius + 0.12;
  move.approach = Math.max(0.8, reach - 0.28);
  moves.set(moveId, Object.freeze(move));
  return move;
}
