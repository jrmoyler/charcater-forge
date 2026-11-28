export const RATE = 30;
export const STEP = 1 / RATE;
export const ARENA_RADIUS = 7.9;
export const FIGHTER_RADIUS = 0.34;
export const MAX_HEALTH = 60;
export const MAX_STAMINA = 100;

export const moves = {
  light: { label: 'Quick cut', startup: 5, active: 6, recovery: 9, cost: 13, damage: 7, element: 'force', stagger: 8 },
  heavy: { label: 'Breaker', startup: 12, active: 7, recovery: 15, cost: 25, damage: 10, element: 'force', stagger: 15 },
  cast: { label: 'Elemental seal', startup: 13, active: 1, recovery: 17, cost: 30, damage: 8, element: 'fire', stagger: 9 },
  dodge: { label: 'Evade', startup: 2, active: 7, recovery: 7, cost: 20 },
  stagger: { startup: 0, active: 0, recovery: 10 },
  down: { startup: 0, active: 0, recovery: 34 },
};

export const duration = (move) => move.startup + move.active + move.recovery;

export function angleTo(a, b) {
  return Math.atan2(b.x - a.x, b.z - a.z);
}

function segmentDistanceSquared(point, start, end) {
  const dx = end[0] - start[0];
  const dz = end[2] - start[2];
  const length = dx * dx + dz * dz;
  const t = length ? Math.max(0, Math.min(1, ((point.x - start[0]) * dx + (point.z - start[2]) * dz) / length)) : 0;
  return (point.x - start[0] - t * dx) ** 2 + (point.z - start[2] - t * dz) ** 2;
}

export function bladeContact(previous, current, target) {
  // Four subdivisions cover between-tick weapon motion. Each intermediate edge is tested
  // against the standing torso capsule, including a vertical rejection step.
  const height = (target.height ?? 1.8) / 1.8;
  const elevation = target.traversal?.y ?? target.y ?? 0;
  const hips = elevation + 0.45 * height;
  const shoulders = elevation + 1.65 * height;
  for (let index = 0; index <= 4; index++) {
    const t = index / 4;
    const base = previous.base.map((value, axis) => value + (current.base[axis] - value) * t);
    const tip = previous.tip.map((value, axis) => value + (current.tip[axis] - value) * t);
    const dy = tip[1] - base[1];
    const entry = dy ? (hips - base[1]) / dy : 0;
    const exit = dy ? (shoulders - base[1]) / dy : 1;
    if (!dy && (base[1] < hips || base[1] > shoulders)) continue;
    const from = Math.max(0, Math.min(entry, exit));
    const to = Math.min(1, Math.max(entry, exit));
    if (from > to) continue;
    const at = (amount) => base.map((value, axis) => value + (tip[axis] - value) * amount);
    if (segmentDistanceSquared(target, at(from), at(to)) <= (FIGHTER_RADIUS + 0.07) ** 2) return true;
  }
  return false;
}
