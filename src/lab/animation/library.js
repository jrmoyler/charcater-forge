// Move, cast-archetype and weapon-class data for the layered animation system.
// Everything here is data plus small pose functions that run on the fighter's rig API
// (see README.md). Nothing in this file owns gameplay timing: callers pass phase01.

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const bump = (a, peak, b, x) => (x < peak ? smooth(a, peak, x) : 1 - smooth(peak, b, x));

/**
 * Anticipation / action / recovery remap. `keys` are the clip-normalised times where the
 * wind-up ends and contact lands. Phase 0..anticipate holds the wind-up a touch longer
 * (slow-in), the strike crosses its interval fast, and recovery eases out.
 */
export function remapPhase(phase, { anticipate = 0.32, strike = 0.48 } = {}, keys = { windup: 0.3, impact: 0.45 }) {
  const p = clamp01(phase);
  if (p < anticipate) {
    const u = p / anticipate;
    return keys.windup * (1 - (1 - u) ** 2);
  }
  if (p < strike) {
    const u = (p - anticipate) / (strike - anticipate);
    return keys.windup + (keys.impact - keys.windup) * u ** 1.6;
  }
  const u = (p - strike) / (1 - strike);
  return keys.impact + (1 - keys.impact) * (1 - (1 - u) ** 2.2);
}

// ---------------------------------------------------------------------------------
// Weapon classes (Agent B): grip, idle carry and swing shaping per class.
// `support` is the off-hand grip offset along the weapon from the primary grip (metres,
// negative = toward the pommel). Swing values shape the visible arc relative to the
// blade default; blade and heavy-blade keep the gameplay-sampled arc exactly.
// ---------------------------------------------------------------------------------
export const WEAPON_CLASSES = Object.freeze({
  blade: {
    grip: 'one', hand: 'R', mass: 1, support: null,
    rest: [0.38, 0, -0.24], carry: { height: 1.10, guard: 1.36, forward: 0.30, width: -0.20 },
    sway: { frequency: 3.4, damping: 0.42, amount: 1 },
    swings: { light: { clip: 'attack_1' }, heavy: { clip: 'attack_2' }, riposte: { clip: 'attack_3' }, special: { clip: 'attack_3' } },
  },
  'heavy-blade': {
    grip: 'two', hand: 'R', mass: 1.8, support: { along: -0.17 },
    rest: [0.38, 0, -0.24], carry: { height: 1.12, guard: 1.41, forward: 0.30, width: -0.20 },
    sway: { frequency: 2.4, damping: 0.5, amount: 0.7 },
    swings: { light: { clip: 'attack_1', windupHold: 1.15 }, heavy: { clip: 'attack_2', windupHold: 1.3 }, riposte: { clip: 'attack_3' }, special: { clip: 'attack_2' } },
  },
  polearm: {
    grip: 'two', hand: 'R', mass: 1.6, support: { along: 0.42 },
    rest: [1.05, 0.2, -0.1], carry: { height: 1.02, guard: 1.22, forward: 0.38, width: -0.16 },
    sway: { frequency: 2.2, damping: 0.48, amount: 0.8 },
    swings: { light: { clip: 'attack_3', thrust: 0.32 }, heavy: { clip: 'attack_2', sweepScale: 1.25 }, riposte: { clip: 'attack_3', thrust: 0.4 }, special: { clip: 'attack_2', sweepScale: 1.4 } },
  },
  blunt: {
    grip: 'one', hand: 'R', mass: 1.5, support: null,
    rest: [0.55, 0, -0.32], carry: { height: 1.16, guard: 1.42, forward: 0.28, width: -0.21 },
    sway: { frequency: 2.6, damping: 0.46, amount: 0.9 },
    swings: { light: { clip: 'attack_2', overhead: 0.35 }, heavy: { clip: 'attack_2', overhead: 0.7 }, riposte: { clip: 'attack_1' }, special: { clip: 'attack_2', overhead: 0.9 } },
  },
  dual: {
    grip: 'dual', hand: 'R', mass: 0.8, support: null,
    rest: [0.30, 0, -0.30], carry: { height: 1.08, guard: 1.32, forward: 0.32, width: -0.22 },
    sway: { frequency: 3.8, damping: 0.4, amount: 1 },
    swings: { light: { clip: 'attack_1', mirrorEvery: 2 }, heavy: { clip: 'attack_3' }, riposte: { clip: 'attack_3' }, special: { clip: 'attack_1', spin: 0.6 } },
  },
  bow: {
    grip: 'offhand', hand: 'L', mass: 0.7, support: null,
    rest: [0.1, 0, 0.2], carry: { height: 1.0, guard: 1.3, forward: 0.22, width: 0.22 },
    sway: { frequency: 3, damping: 0.5, amount: 0.6 },
    aim: { bowArm: [0.10, 1.38, 0.58], drawHand: [-0.06, 1.48, 0.06] },
    swings: { light: { clip: 'cast_release', draw: 1 }, heavy: { clip: 'cast_channel', draw: 1 }, riposte: { clip: 'attack_1' }, special: { clip: 'cast_release', draw: 1 } },
  },
  crossbow: {
    grip: 'two', hand: 'R', mass: 1.2, support: { along: 0.30 },
    rest: [1.45, 0, 0], carry: { height: 1.05, guard: 1.30, forward: 0.30, width: -0.12 },
    sway: { frequency: 2.8, damping: 0.55, amount: 0.5 },
    aim: { stock: [-0.08, 1.42, 0.30], fore: [0.02, 1.38, 0.55] },
    swings: { light: { clip: 'idle_combat', recoil: 0.6 }, heavy: { clip: 'idle_combat', recoil: 1 }, riposte: { clip: 'attack_1' }, special: { clip: 'idle_combat', recoil: 1 } },
  },
  firearm: {
    grip: 'two', hand: 'R', mass: 1.1, support: { along: 0.22 },
    rest: [1.45, 0, 0], carry: { height: 1.08, guard: 1.32, forward: 0.30, width: -0.12 },
    sway: { frequency: 3, damping: 0.55, amount: 0.45 },
    aim: { stock: [-0.07, 1.42, 0.28], fore: [0.03, 1.36, 0.50] },
    swings: { light: { clip: 'idle_combat', recoil: 0.5 }, heavy: { clip: 'idle_combat', recoil: 0.9 }, riposte: { clip: 'attack_1' }, special: { clip: 'idle_combat', recoil: 1 } },
  },
  focus: {
    grip: 'offhand', hand: 'L', mass: 0.4, support: null,
    rest: [0.2, 0, 0], carry: { height: 1.15, guard: 1.3, forward: 0.32, width: 0.18 },
    sway: { frequency: 2, damping: 0.35, amount: 1.2 },
    swings: { light: { clip: 'cast_release' }, heavy: { clip: 'cast_aoe' }, riposte: { clip: 'cast_release' }, special: { clip: 'cast_channel' } },
  },
  shield: {
    grip: 'offhand', hand: 'L', mass: 1.4, support: null,
    rest: [0, 0, 0], carry: { height: 1.12, guard: 1.36, forward: 0.34, width: 0.2 },
    sway: { frequency: 2.6, damping: 0.6, amount: 0.4 },
    block: [0.16, 1.28, 0.42],
    swings: { light: { clip: 'attack_1', bash: 0.6 }, heavy: { clip: 'attack_2', bash: 1 }, riposte: { clip: 'attack_3' }, special: { clip: 'attack_2', bash: 1 } },
  },
});

export const WEAPON_CLASS_IDS = Object.freeze(Object.keys(WEAPON_CLASSES));

export function weaponSet(weaponClass = 'blade') {
  const profile = WEAPON_CLASSES[weaponClass] ?? WEAPON_CLASSES.blade;
  return { id: WEAPON_CLASSES[weaponClass] ? weaponClass : 'blade', ...profile };
}

/** Procedural carry pose for a weapon class at rest/guard/aim (weight 0..1 each). */
export function weaponIdle(rig, profile, { guard = 0, aim = 0, weight = 1 } = {}) {
  if (weight <= 1e-3) return;
  const { toWorld, reach, scratch } = rig;
  const [t, pole] = scratch;
  if (profile.grip === 'offhand' && profile.id !== 'focus') {
    const high = profile.carry.height + (profile.carry.guard - profile.carry.height) * Math.max(guard, aim);
    toWorld(t, profile.carry.width, high, profile.carry.forward + 0.12 * Math.max(guard, aim));
    toWorld(pole, 0.62, 0.95, 0.1);
    reach('L', t, pole, weight * (0.5 + 0.5 * Math.max(guard, aim)));
    if (profile.id === 'bow' && aim > 0) {
      toWorld(t, ...profile.aim.bowArm);
      reach('L', t, pole, weight * aim);
      toWorld(t, ...profile.aim.drawHand);
      toWorld(pole, -0.62, 1.2, -0.3);
      reach('R', t, pole, weight * aim);
    }
  }
  if (profile.id === 'focus') {
    toWorld(t, 0.14, 1.12 + 0.12 * guard, 0.30 + 0.1 * aim);
    toWorld(pole, 0.6, 0.9, 0.1);
    reach('L', t, pole, weight * 0.7);
  }
  if ((profile.id === 'firearm' || profile.id === 'crossbow') && aim > 0) {
    toWorld(t, ...profile.aim.stock);
    toWorld(pole, -0.6, 0.9, 0.0);
    reach('R', t, pole, weight * aim);
  }
}

// ---------------------------------------------------------------------------------
// Combat Dynamics moves (Agent A). Each move names a base clip, the phase map and the
// root/procedural accents. Unknown ids resolve through `resolveMove` by keyword.
// ---------------------------------------------------------------------------------
const MOVES = {
  'string-1': { clip: 'attack_1', lunge: 0.25, twist: 0.25, timing: { anticipate: 0.28, strike: 0.42 } },
  'string-2': { clip: 'attack_3', lunge: 0.3, twist: -0.3, timing: { anticipate: 0.26, strike: 0.4 } },
  'string-3': { clip: 'attack_1', lunge: 0.35, twist: 0.35, mirror: true, timing: { anticipate: 0.26, strike: 0.4 } },
  'string-4': { clip: 'attack_2', lunge: 0.45, twist: -0.4, timing: { anticipate: 0.34, strike: 0.5 } },
  light: { clip: 'attack_1', lunge: 0.2, twist: 0.2 },
  heavy: { clip: 'attack_2', lunge: 0.35, twist: -0.35, crouch: 0.05, timing: { anticipate: 0.38, strike: 0.52 } },
  finisher: { clip: 'attack_2', lunge: 0.6, twist: -0.55, crouch: 0.09, overshoot: 1.4, timing: { anticipate: 0.42, strike: 0.54 } },
  launcher: { clip: 'attack_3', lunge: 0.3, rise: 0.08, twist: 0.2, timing: { anticipate: 0.3, strike: 0.44 } },
  riposte: { clip: 'attack_3', lunge: 0.45, twist: 0.3, timing: { anticipate: 0.18, strike: 0.32 } },
  counter: { clip: 'attack_3', lunge: 0.35, twist: 0.25, timing: { anticipate: 0.16, strike: 0.3 } },
  sweep: { clip: 'attack_2', crouch: 0.14, twist: -0.5, timing: { anticipate: 0.3, strike: 0.46 } },
  parry: { clip: 'idle_combat', parry: 1, fixedTime: 0.1 },
  'guard-break': { clip: 'hit', flinch: 1.2 },
  stagger: { clip: 'hit', flinch: 0.8 },
  'dodge-back': { clip: 'dodge', dodge: { x: 0, z: -1 } },
  'dodge-forward': { clip: 'dodge', dodge: { x: 0, z: 1 } },
  'dodge-left': { clip: 'dodge', dodge: { x: 1, z: 0 } },
  'dodge-right': { clip: 'dodge', dodge: { x: -1, z: 0 } },
  roll: { clip: 'dodge', dodge: { x: 0, z: 1 }, crouch: 0.18 },
};
export const MOVE_IDS = Object.freeze(Object.keys(MOVES));

export function resolveMove(moveId = 'light', params = {}) {
  if (MOVES[moveId]) return { id: moveId, ...MOVES[moveId] };
  const id = String(moveId).toLowerCase();
  const pick = (key) => ({ id: moveId, ...MOVES[key], resolvedFrom: key });
  if (id.includes('parry') || id.includes('deflect')) return pick('parry');
  if (id.includes('dodge') || id.includes('evade') || id.includes('sidestep')) {
    const dir = params.direction;
    if (dir) return { ...pick('dodge-back'), dodge: dir };
    return pick(id.includes('left') ? 'dodge-left' : id.includes('right') ? 'dodge-right' : id.includes('forward') ? 'dodge-forward' : 'dodge-back');
  }
  if (id.includes('roll')) return pick('roll');
  if (id.includes('finish') || id.includes('execute')) return pick('finisher');
  if (id.includes('launch') || id.includes('uppercut')) return pick('launcher');
  if (id.includes('sweep') || id.includes('low')) return pick('sweep');
  if (id.includes('riposte')) return pick('riposte');
  if (id.includes('counter')) return pick('counter');
  if (id.includes('break')) return pick('guard-break');
  if (id.includes('stagger') || id.includes('hit')) return pick('stagger');
  if (id.includes('heavy') || id.includes('breaker')) return pick('heavy');
  const step = Number(id.match(/(\d+)/)?.[1] ?? 1);
  return pick(`string-${Math.min(4, Math.max(1, step))}`);
}

/** Root and spine accents shared by every move: lunge, twist, crouch, rise. */
export function moveAccent(rig, move, phase, weight, params) {
  const { anticipate = 0.3, strike: contactEnd = 0.46 } = params.timing ?? move.timing ?? {};
  const strike = bump(anticipate, contactEnd, 0.92, phase);
  const wind = bump(0, anticipate, contactEnd + 0.05, phase);
  const intensity = params.intensity ?? 1;
  const mirror = (move.mirror ? -1 : 1) * (params.mirror ? -1 : 1);
  // Anticipation leans away from the strike; the strike drives through and overshoots.
  rig.lean((-0.06 * wind + 0.13 * strike * (move.overshoot ?? 1)) * (move.lunge ?? 0.2) * 3 * weight * intensity, 0);
  rig.twist((move.twist ?? 0) * (-0.6 * wind + strike) * weight * intensity * mirror);
  if (move.crouch) rig.crouch(move.crouch * Math.max(wind, strike) * weight * intensity);
  if (move.rise) rig.crouch(-move.rise * strike * weight * intensity);
  if (move.parry) {
    const snap = bump(0, 0.18, 0.7, phase);
    const [t, pole] = rig.scratch;
    rig.toWorld(t, -0.18 - 0.12 * snap, 1.32 + 0.16 * snap, 0.40 + 0.08 * snap);
    rig.toWorld(pole, -0.62, 0.95, 0.05);
    rig.reach('R', t, pole, weight * (0.55 + 0.45 * snap));
    rig.twist(-0.25 * snap * weight);
  }
  if (move.dodge) {
    const d = params.direction ?? move.dodge;
    const travel = bump(0, 0.22, 0.85, phase);
    rig.lean(-0.22 * (d.z ?? 0) * travel * weight, 0.28 * (d.x ?? 0) * travel * weight);
    rig.crouch((0.08 + (move.crouch ?? 0)) * travel * weight);
  }
  if (move.flinch) rig.flinch(move.flinch * bump(0, 0.08, 0.6, phase) * weight, params.direction);
}

// ---------------------------------------------------------------------------------
// Ability cast archetypes (Agent C). Each is a base clip plus a pose function driving
// hand IK and spine/pelvis accents through anticipation -> release -> recovery.
// ---------------------------------------------------------------------------------
export const CAST_ARCHETYPES = Object.freeze({
  'palm-thrust': { clip: 'cast_release', release: 0.42 },
  'two-hand-channel': { clip: 'cast_channel', release: 0.3, sustain: true },
  'overhead-slam': { clip: 'cast_aoe', release: 0.52 },
  'ground-sweep': { clip: 'cast_aoe', release: 0.5 },
  'summon-kneel': { clip: 'cast_aoe', release: 0.55 },
  'sigil-draw': { clip: 'cast_channel', release: 0.7, sustain: true },
  'beam-hold': { clip: 'cast_channel', release: 0.25, sustain: true },
  'self-charge': { clip: 'cast_channel', release: 0.75 },
  throw: { clip: 'attack_1', release: 0.48 },
  'dash-strike': { clip: 'attack_3', release: 0.4 },
});
export const CAST_IDS = Object.freeze(Object.keys(CAST_ARCHETYPES));

export function castAccent(rig, archetype, phase, weight, params = {}) {
  const spec = CAST_ARCHETYPES[archetype] ?? CAST_ARCHETYPES['palm-thrust'];
  const r = spec.release;
  const wind = bump(0, r * 0.75, r + 0.04, phase);
  const hit = bump(r - 0.06, r + 0.02, Math.min(1, r + 0.45), phase);
  const hold = spec.sustain ? smooth(r * 0.6, r, phase) * (1 - smooth(0.88, 1, phase)) : hit;
  const [t, pole, t2] = rig.scratch;
  const hand = params.hand === 'R' ? 'R' : 'L';
  const side = hand === 'L' ? 1 : -1;
  const w = weight * (params.intensity ?? 1);
  const P = (out, x, y, z) => rig.toWorld(out, x, y, z);
  switch (archetype) {
    case 'two-hand-channel': {
      const tremble = Math.sin(phase * 80) * 0.006 * hold;
      P(t, 0.09, 1.30 + tremble, 0.34 + 0.12 * hold); P(pole, 0.6, 0.9, 0); rig.reach('L', t, pole, w * Math.max(wind, hold));
      P(t2, -0.09, 1.30 - tremble, 0.34 + 0.12 * hold); P(pole, -0.6, 0.9, 0); rig.reach('R', t2, pole, w * Math.max(wind, hold));
      rig.lean(0.05 * hold * w, 0); rig.crouch(0.04 * hold * w);
      break;
    }
    case 'overhead-slam': {
      const up = wind * (1 - hit);
      const y = 1.25 + 0.55 * up - 0.45 * hit, z = 0.18 + 0.32 * hit;
      P(t, 0.10, y, z); P(pole, 0.6, 1.1, -0.2); rig.reach('L', t, pole, w * Math.max(wind, hit));
      P(t2, -0.10, y, z); P(pole, -0.6, 1.1, -0.2); rig.reach('R', t2, pole, w * Math.max(wind, hit));
      rig.lean((-0.12 * up + 0.32 * hit) * w, 0); rig.crouch((-0.03 * up + 0.16 * hit) * w);
      break;
    }
    case 'ground-sweep': {
      const arc = -1 + 2 * smooth(r - 0.1, r + 0.25, phase);
      P(t, side * 0.35 * arc, 0.55 + 0.25 * (1 - hit), 0.38); P(pole, side * 0.6, 0.9, 0.1); rig.reach(hand, t, pole, w * Math.max(wind, hit));
      rig.crouch(0.2 * Math.max(wind, hit) * w); rig.twist(-0.5 * arc * hit * w * side); rig.lean(0.25 * hit * w, 0);
      break;
    }
    case 'summon-kneel': {
      const kneel = smooth(0, r, phase) * (1 - smooth(0.82, 1, phase));
      P(t, side * 0.12, 0.12 + 0.3 * (1 - kneel), 0.45); P(pole, side * 0.6, 0.6, 0.2); rig.reach(hand, t, pole, w * kneel);
      rig.crouch(0.38 * kneel * w); rig.lean(0.32 * kneel * w, 0); rig.look(0.35 * kneel * w);
      break;
    }
    case 'sigil-draw': {
      const a = phase * Math.PI * 4;
      const draw = smooth(0.1, 0.25, phase) * (1 - smooth(0.85, 1, phase));
      P(t, -side * (0.05 + Math.cos(a) * 0.13), 1.32 + Math.sin(a) * 0.13, 0.48);
      P(pole, -side * 0.6, 0.9, 0); rig.reach(hand === 'L' ? 'R' : 'L', t, pole, w * draw);
      rig.twist(0.12 * Math.cos(a) * draw * w);
      break;
    }
    case 'beam-hold': {
      const shake = (Math.sin(phase * 97) + Math.sin(phase * 61)) * 0.006 * hold;
      P(t, 0.06, 1.34 + shake, 0.55); P(pole, 0.6, 1, 0); rig.reach('L', t, pole, w * Math.max(wind, hold));
      P(t2, -0.06, 1.33 - shake, 0.53); P(pole, -0.6, 1, 0); rig.reach('R', t2, pole, w * Math.max(wind, hold));
      rig.lean((-0.06 * hold + 0.03 * wind) * w, 0); rig.crouch(0.07 * hold * w);
      break;
    }
    case 'self-charge': {
      const gather = smooth(0, r, phase) * (1 - hit);
      P(t, 0.10, 1.12, 0.16); P(pole, 0.7, 0.8, -0.1); rig.reach('L', t, pole, w * gather);
      P(t2, -0.10, 1.12, 0.16); P(pole, -0.7, 0.8, -0.1); rig.reach('R', t2, pole, w * gather);
      rig.crouch((0.1 * gather - 0.05 * hit) * w); rig.lean((0.18 * gather - 0.16 * hit) * w, 0);
      break;
    }
    case 'throw': {
      const back = wind * (1 - hit);
      P(t, -side * (0.25 - 0.1 * hit), 1.5 + 0.1 * back - 0.25 * hit, -0.25 * back + 0.55 * hit);
      P(pole, -side * 0.7, 1.2, -0.3); rig.reach(hand === 'L' ? 'R' : 'L', t, pole, w * Math.max(wind, hit));
      rig.twist((0.45 * back - 0.55 * hit) * w * side); rig.lean((-0.08 * back + 0.2 * hit) * w, 0);
      break;
    }
    case 'dash-strike': {
      rig.lean((0.1 * wind + 0.38 * hit) * w, 0); rig.crouch((0.12 * wind + 0.06 * hit) * w); rig.twist(0.3 * hit * w);
      break;
    }
    case 'palm-thrust':
    default: {
      P(t, side * 0.16, 1.36 - 0.12 * hit, 0.30 + 0.34 * hit); P(pole, side * 0.72, 1.35, 0.15);
      rig.reach(hand, t, pole, w * Math.max(wind * 0.6, hit));
      rig.twist(-0.3 * hit * w * side + 0.15 * wind * w * side); rig.lean((-0.05 * wind + 0.16 * hit) * w, 0);
      rig.crouch(0.05 * hit * w);
    }
  }
}
