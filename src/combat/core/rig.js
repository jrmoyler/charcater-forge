import { MOVES, GUARDS } from './moves.js';
import { WEAPONS } from './arsenal.js';
import { add, scale, norm, yawRotate, sampleKeys, clamp, cross } from './math.js';

/**
 * Analytic fighter pose — the engine-neutral socket provider the host sweeps
 * against. The renderer reads the same functions, so the character's IK hand,
 * the drawn weapon and the authoritative sweep cannot disagree.
 */
export const TICK_RATE = 30;

/** Reaction root motion, authored per class. `t` in ticks since the reaction began. */
export const REACTIONS = Object.freeze({
  'light-stagger': { ticks: 10, slide: 0.12, lean: 0.22, lift: 0 },
  'heavy-stagger': { ticks: 20, slide: 0.42, lean: 0.48, lift: 0 },
  knockback: { ticks: 22, slide: 1.7, lean: 0.62, lift: 0.05 },
  knockdown: { ticks: 62, slide: 1.05, lean: 1.0, lift: 0, down: [10, 46] },
  'air-juggle': { ticks: 40, slide: 0.7, lean: 0.55, lift: 1, up: 5.6 },
  recovery: { ticks: 24, slide: 0, lean: 0.0, lift: 0 }
});

const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);

/** Root displacement (world, along `dir` on the floor) and body state for a reaction. */
export function reactionOffset(reaction, tick) {
  if (!reaction) return { dx: 0, dy: 0, dz: 0, lean: 0, down: 0, active: false };
  const spec = REACTIONS[reaction.kind];
  const t = tick - reaction.startTick;
  if (!spec || t < 0 || t > spec.ticks) return { dx: 0, dy: 0, dz: 0, lean: 0, down: 0, active: false, done: t > (spec?.ticks ?? 0) };
  const u = t / spec.ticks;
  const s = spec.slide * easeOut(Math.min(1, u * 2.2)) * (reaction.scale ?? 1);
  let dy = 0;
  if (spec.up) { const sec = t / TICK_RATE, v = spec.up; dy = Math.max(0, v * sec - 0.5 * 18 * sec * sec); }
  let down = 0;
  if (spec.down) {
    const [a, b] = spec.down;
    down = t < a ? t / a : t < b ? 1 : Math.max(0, 1 - (t - b) / (spec.ticks - b));
  }
  // Lean snaps in and springs back with one overshoot.
  const lean = spec.lean * Math.exp(-u * 4) * Math.cos(u * 7.5) * (spec.down ? 0.4 : 1);
  return { dx: reaction.dir[0] * s, dy, dz: reaction.dir[2] * s, lean, down, active: true };
}

export function actionMove(action) {
  return action.spec ?? MOVES[action.move];
}

/** During hit-stop the pose holds at the contact tick instead of rewinding. */
export function actionElapsed(action, tick) {
  return Math.max(action.heldAt ?? -Infinity, tick - action.startTick);
}

function pathPhase(move, u) {
  const p = move.path;
  if (!p) return u;
  if (u < move.activeStart) return u / move.activeStart * p.activeStart;
  if (u < move.activeEnd) return p.activeStart + (u - move.activeStart) / (move.activeEnd - move.activeStart) * (p.activeEnd - p.activeStart);
  return p.activeEnd + (u - move.activeEnd) / (1 - move.activeEnd) * (1 - p.activeEnd);
}

/** Weapon wrapper axes in world space. Melee points along +Y, barrels along -Z. */
function weaponBasis(localDir, yaw, ranged) {
  if (ranged) {
    const dir = yawRotate(localDir, yaw);
    const z = scale(dir, -1);
    const x = norm(cross([0, 1, 0], z));
    return [x, cross(z, x), z];
  }
  // Shortest rotation from +Y to the authored blade axis, then fighter yaw.
  const [x, y, z] = localDir;
  const d = 1 + y;
  const right = d > 1e-7 ? [1 - x * x / d, -x, -x * z / d] : [1, 0, 0];
  const forward = d > 1e-7 ? [-x * z / d, -z, 1 - z * z / d] : [0, 0, -1];
  return [right, localDir, forward].map((axis) => yawRotate(axis, yaw));
}

/** The fighter's weapon hand and blade axis in local space at `tick`. */
export function localWeaponPose(f, tick) {
  if (f.action) {
    const m = actionMove(f.action);
    const u = clamp(actionElapsed(f.action, tick) / m.total);
    const path = pathPhase(m, u);
    return { hand: sampleKeys(m.hand, path), blade: norm(sampleKeys(m.blade, path)), lunge: sampleKeys(m.lunge, path)[0], twist: sampleKeys(m.twist, path)[0], u, move: m };
  }
  // A raised firearm: the arena host writes the aimed hand and barrel axis (local space) every tick.
  if (f.aim) return { hand: [...f.aim.hand], blade: norm(f.aim.dir), lunge: 0, twist: f.aim.twist ?? 0, u: 0, move: null };
  const g = f.guard ? (f.offhand === 'shield' && f.guard.kind === 'shield' ? GUARDS.idle : GUARDS.sword) : GUARDS.idle;
  return { hand: [...g.hand], blade: norm(g.blade), lunge: 0, twist: 0, u: 0, move: null };
}

const toWorld = (f, p, extra) => add(add(yawRotate(p, f.yaw), f.root), extra);

/** Full pose: weapon edge segment, tip, shield disc and hit zones, in world space. */
export function poseAt(f, tick) {
  const lw = localWeaponPose(f, tick);
  const r = reactionOffset(f.reaction, tick);
  const lungeLocal = [0, 0, lw.lunge];
  const offset = add(yawRotate(lungeLocal, f.yaw), [r.dx, r.dy, r.dz]);
  const w = WEAPONS[f.weapon];
  const equipped = f.arsenalGuns?.[f.weapon] ?? f.arsenalWeapon;
  const basis = equipped ? weaponBasis(lw.blade, f.yaw, equipped.ranged) : null;
  const hand = toWorld(f, lw.hand, offset);
  const dirW = norm(yawRotate(lw.blade, f.yaw));
  const marker = ([x, y, z]) => add(hand, add(scale(basis[0], x), add(scale(basis[1], y), scale(basis[2], z))));
  const edgeA = equipped ? marker(equipped.edgeA) : add(hand, scale(dirW, w.edge[0]));
  const edgeB = equipped ? marker(equipped.edgeB) : add(hand, scale(dirW, w.edge[1]));
  const tip = equipped ? edgeB : add(hand, scale(dirW, w.length));
  const base = add(hand, scale(dirW, -(w?.tail ?? 0.08)));
  // Body zones lean back along the hit direction and drop when floored.
  const lean = r.lean, down = r.down;
  const leanW = f.reaction ? [f.reaction.dir[0] * lean * 0.32, 0, f.reaction.dir[2] * lean * 0.32] : [0, 0, 0];
  const h = 1 - down * 0.78;
  const at = (y, k) => add(add(f.root, offset), [leanW[0] * k, y * h, leanW[2] * k]);
  const zones = [
    { zone: 'head', a: at(1.6, 1.4), b: at(1.7, 1.5), r: 0.13, material: f.helm ? 'steel' : 'organic' },
    { zone: 'torso', a: at(0.98, 0.6), b: at(1.42, 1), r: 0.2, material: f.armor ?? 'armor' },
    { zone: 'legs', a: at(0.12, 0), b: at(0.92, 0.4), r: 0.15, material: 'cloth' }
  ];
  let shield = null;
  if (f.offhand === 'shield') {
    const sl = f.guard?.kind === 'shield' ? GUARDS.shield.hand : [0.3, 1.0, 0.12];
    const c = toWorld(f, sl, offset);
    const n = norm(yawRotate(f.guard?.kind === 'shield' ? [0, 0.05, 1] : [0.6, 0, 0.8], f.yaw));
    shield = { center: c, normal: n, r: WEAPONS.shield.radius };
  }
  return { hand, dir: dirW, base, tip, edgeA, edgeB, basis, muzzle: equipped?.ranged ? marker(equipped.muzzle) : null, edgeRadius: equipped && !equipped.ranged ? equipped.radius : 0, hasBlade: !equipped?.ranged, zones, shield, lunge: lungeLocal[2], twist: lw.twist, u: lw.u, reaction: r, offset };
}
