import { FIGHTER_RADIUS, moves } from './rules.mjs';

export const MAX_POISE = 100;
export const MAX_AMMO = 6;
export const MAX_PRESSURE = 100;

export const stances = {
  edge: { label: 'Edge', speed: 1, guard: 1, poise: 1, parry: 4, chain: 28, focus: 1 },
  ward: { label: 'Ward', speed: 0.86, guard: 0.63, poise: 0.72, parry: 5, chain: 18, focus: 0.8 },
  stride: { label: 'Stride', speed: 1.13, guard: 1.23, poise: 1.15, parry: 3, chain: 20, focus: 1.28 },
};

export const combatMoves = {
  ...moves,
  riposte: { label: 'Riposte', startup: 4, active: 5, recovery: 9, cost: 11, damage: 10, element: 'force', stagger: 13 },
  fire: { label: 'Arc shot', startup: 5, active: 1, recovery: 11, cost: 3, damage: 4, element: 'force', stagger: 5 },
  reload: { label: 'Reload', startup: 21, active: 1, recovery: 6, cost: 0 },
};

export const melee = new Set(['light', 'heavy', 'riposte']);
export const poiseDamage = { light: 13, heavy: 32, riposte: 29, cast: 16, fire: 12 };
export const PRESSURE_COST = 25;
export const CHAIN_LIMIT = 3;

export function elevation(actor) {
  return actor.traversal?.y ?? 0;
}

export function chestHeight(actor) {
  return elevation(actor) + actor.height * 0.65;
}

export function sightHeight(actor) {
  // Standing fire stays below the plinth lip. Traversal adds physical elevation.
  return elevation(actor) + Math.min(1.06, actor.height * 0.6);
}

export function addPressure(actor, amount) {
  actor.pressure = Math.min(MAX_PRESSURE, actor.pressure + amount);
}

export function shotLine(actor) {
  const charge = actor.shotCharge;
  const spread = charge > 0.8 ? 0 : (actor.action % 2 ? 1 : -1) * actor.shotDrift * (1 - charge) * 0.15;
  const yaw = actor.yaw + spread;
  const range = 5.1 + charge * 5.3 + (actor.chargedShot ? 1.5 : 0);
  const y = sightHeight(actor);
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  const aimDistance = Math.max(0.7, Math.hypot(actor.aim.x - actor.x, actor.aim.z - actor.z));
  const slope = (actor.aim.y - y) / aimDistance;
  return {
    from: [actor.x + dx * 0.34, y + slope * 0.34, actor.z + dz * 0.34],
    to: [actor.x + dx * range, y + slope * range, actor.z + dz * range],
    charge,
  };
}

export function shotContact({ from, to, charge }, target) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const radius = FIGHTER_RADIUS + charge * 0.12;
  const directionLength = dx * dx + dz * dz;
  const relativeX = target.x - from[0];
  const relativeZ = target.z - from[2];
  const middle = (relativeX * dx + relativeZ * dz) / directionLength;
  const horizontalSquared = (relativeX - dx * middle) ** 2 + (relativeZ - dz * middle) ** 2;
  if (horizontalSquared > radius ** 2) return null;
  const halfSpan = Math.sqrt((radius ** 2 - horizontalSquared) / directionLength);
  let enter = Math.max(0, middle - halfSpan);
  let exit = Math.min(1, middle + halfSpan);
  const dy = to[1] - from[1];
  const ground = elevation(target);
  const hips = ground + target.height * 0.25;
  const shoulders = ground + target.height * 0.91;
  if (Math.abs(dy) < 0.0001) {
    if (from[1] < hips || from[1] > shoulders) return null;
  } else {
    const near = (hips - from[1]) / dy;
    const far = (shoulders - from[1]) / dy;
    enter = Math.max(enter, Math.min(near, far));
    exit = Math.min(exit, Math.max(near, far));
  }
  return enter <= exit ? enter : null;
}

// ---------------------------------------------------------------- weapon handling → frame data
// The reference weapon is the lab katana (1.1 kg, 0.854 m reach): its frame data is combatMoves.
export const REFERENCE_HANDLING = Object.freeze({
  startupScale: 1, activeScale: 1, recoveryScale: 1, hitStopScale: 1, reach: 0.854, kg: 1.1, weaponClass: 'blade', twoHanded: false,
});
const SWING_MODES = ['light', 'heavy', 'riposte'];
const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Handling for a registry weapon entry (src/arsenal/registry.mjs): timing scales, reach and mass. */
export function handlingFromWeapon(weapon) {
  if (!weapon?.timing) return REFERENCE_HANDLING;
  return Object.freeze({
    startupScale: weapon.timing.startupScale, activeScale: weapon.timing.activeScale,
    recoveryScale: weapon.timing.recoveryScale, hitStopScale: weapon.timing.hitStopScale,
    reach: weapon.reach ?? REFERENCE_HANDLING.reach, kg: weapon.weight?.kg ?? REFERENCE_HANDLING.kg,
    weaponClass: weapon.weaponClass ?? 'blade', twoHanded: Boolean(weapon.handling?.twoHanded),
  });
}

export const weaponKiScale = (kg) => clampTo((kg / REFERENCE_HANDLING.kg) ** 0.25, 0.8, 1.45);

/**
 * Per-fighter frame data. Swings take the weapon's startup / active / recovery scales (whole frames
 * at 30 Hz, never shorter than 2 / 2 / 3), stamina cost and poise damage follow mass, and reach sets
 * how far the lunge closes and where the AI engages. Shields guard better and parry a frame wider.
 */
export function frameData(handling = REFERENCE_HANDLING) {
  const h = { ...REFERENCE_HANDLING, ...handling };
  const mass = weaponKiScale(h.kg);
  const frames = { ...combatMoves };
  for (const mode of SWING_MODES) {
    const base = combatMoves[mode];
    frames[mode] = Object.freeze({
      ...base,
      startup: Math.max(2, Math.round(base.startup * h.startupScale)),
      active: Math.max(2, Math.round(base.active * h.activeScale)),
      recovery: Math.max(3, Math.round(base.recovery * h.recoveryScale)),
      cost: Math.round(base.cost * mass),
      stagger: Math.round(base.stagger * clampTo(h.hitStopScale, 0.75, 1.5)),
    });
  }
  const extra = h.reach - REFERENCE_HANDLING.reach;
  const shield = h.weaponClass === 'shield';
  return Object.freeze({
    ...frames,
    handling: Object.freeze(h),
    poise: clampTo(h.hitStopScale, 0.7, 1.6),
    hitStop: clampTo(h.hitStopScale, 0.6, 1.8),
    // Lunge stops this far from the target's centre; AI swings from inside `engage`.
    lungeStop: clampTo(0.89 + 0.6 * extra, 0.72, 1.7),
    engage: clampTo(1.45 + 0.85 * extra, 1.15, 2.6),
    threat: clampTo(1.9 + Math.max(0, extra), 1.9, 3),
    guard: shield ? 0.6 : 1,
    parryBonus: shield ? 1 : 0,
  });
}
export const REFERENCE_FRAMES = frameData();
