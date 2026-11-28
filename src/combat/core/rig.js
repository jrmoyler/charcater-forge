import { MOVES, GUARDS } from './moves.js';
import { WEAPONS } from './arsenal.js';
import { add, scale, norm, yawRotate, sampleKeys, clamp } from './math.js';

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

/** The fighter's weapon hand and blade axis in local space at `tick`. */
export function localWeaponPose(f, tick) {
  if (f.action) {
    const m = MOVES[f.action.move];
    const u = clamp((tick - f.action.startTick) / m.total);
    return { hand: sampleKeys(m.hand, u), blade: norm(sampleKeys(m.blade, u)), lunge: sampleKeys(m.lunge, u)[0], twist: sampleKeys(m.twist, u)[0], u, move: m };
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
  const hand = toWorld(f, lw.hand, offset);
  const dirW = norm(yawRotate(lw.blade, f.yaw));
  const edgeA = add(hand, scale(dirW, w.edge[0]));
  const edgeB = add(hand, scale(dirW, w.edge[1]));
  const tip = add(hand, scale(dirW, w.length));
  const base = add(hand, scale(dirW, -(w.tail ?? 0.08)));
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
  return { hand, dir: dirW, base, tip, edgeA, edgeB, zones, shield, lunge: lungeLocal[2], twist: lw.twist, u: lw.u, reaction: r, offset };
}
