/**
 * Authored melee moves. Engine-neutral: each move is a keyed path for the
 * weapon hand (grip point) and the blade axis, in fighter-local space, plus
 * a root lunge and a torso twist. The host sweeps the blade along this path
 * at 30 Hz for authoritative contact; the renderer solves IK so the
 * character's hand lands exactly on the same path. One source of truth: the
 * trail you see is the sweep that hit.
 *
 * Local frame: origin between the feet, +Y up, +Z forward. The fighter's
 * right side is -X, so authoring goes through L(right, up, forward).
 * Phase ticks are at the 30 Hz UCSM rate.
 */
const L = (r, u, f) => [-r, u, f];

const move = (m) => {
  const total = m.windup + m.active + m.recovery;
  const wrap = (k) => k.map(([t, v]) => [t, Array.isArray(v) ? v : [v]]);
  return Object.freeze({ ...m, lunge: wrap(m.lunge), twist: wrap(m.twist), total, activeStart: m.windup / total, activeEnd: (m.windup + m.active) / total });
};

const MOVE_TABLE = {
  slash: move({
    id: 'slash', label: 'Rising cross-slash', weapon: 'sword', kind: 'edged', windup: 9, active: 5, recovery: 13,
    damage: 6, impulse: 5, trail: 'fx:weapon-trails/blade-sweep',
    hand: [[0, L(0.22, 1.08, 0.28)], [0.3, L(0.5, 1.52, -0.08)], [0.34, L(0.52, 1.45, 0.12)], [0.43, L(0.08, 1.28, 0.56)], [0.52, L(-0.38, 1.18, 0.38)], [0.7, L(-0.2, 1.12, 0.3)], [1, L(0.22, 1.08, 0.28)]],
    blade: [[0, [0.1, 0.78, 0.62]], [0.3, [-0.55, 0.62, -0.56]], [0.34, [-0.88, 0.2, 0.42]], [0.43, [0.02, 0.04, 1]], [0.52, [0.86, -0.06, 0.5]], [0.7, [0.5, 0.5, 0.7]], [1, [0.1, 0.78, 0.62]]],
    lunge: [[0, 0], [0.34, -0.04], [0.45, 0.16], [0.7, 0.12], [1, 0]], twist: [[0, 0], [0.32, 0.55], [0.45, -0.1], [0.55, -0.45], [1, 0]]
  }),
  heavy: move({
    id: 'heavy', label: 'Overhead cleave', weapon: 'greatblade', kind: 'heavy', windup: 16, active: 5, recovery: 18,
    damage: 10, impulse: 14, trail: 'fx:weapon-trails/greatblade-arc',
    hand: [[0, L(0.25, 1.05, 0.3)], [0.36, L(0.14, 1.98, -0.24)], [0.41, L(0.1, 1.9, 0.1)], [0.47, L(0.04, 1.35, 0.52)], [0.54, L(-0.02, 0.72, 0.6)], [0.75, L(0.05, 0.85, 0.5)], [1, L(0.25, 1.05, 0.3)]],
    blade: [[0, [0.15, 0.8, 0.58]], [0.36, [-0.05, 0.42, -0.9]], [0.41, [0, 0.96, 0.28]], [0.47, [0, 0.25, 0.97]], [0.54, [0, -0.62, 0.78]], [0.75, [0, -0.4, 0.9]], [1, [0.15, 0.8, 0.58]]],
    lunge: [[0, 0], [0.36, -0.12], [0.5, 0.32], [0.75, 0.28], [1, 0]], twist: [[0, 0], [0.36, 0.25], [0.5, -0.05], [1, 0]]
  }),
  stab: move({
    id: 'stab', label: 'Rondel stab', weapon: 'dagger', kind: 'piercing', windup: 4, active: 3, recovery: 8,
    damage: 4, impulse: 3, trail: 'fx:weapon-trails/dagger-streak',
    hand: [[0, L(0.24, 1.15, 0.25)], [0.27, L(0.32, 1.28, -0.12)], [0.36, L(0.16, 1.32, 0.42)], [0.47, L(0.05, 1.34, 0.86)], [0.7, L(0.12, 1.25, 0.5)], [1, L(0.24, 1.15, 0.25)]],
    blade: [[0, [0, 0.3, 0.95]], [0.27, [0.1, 0.1, 0.99]], [0.47, [0.02, 0.02, 1]], [1, [0, 0.3, 0.95]]],
    lunge: [[0, 0], [0.27, -0.05], [0.47, 0.42], [0.8, 0.2], [1, 0]], twist: [[0, 0], [0.27, 0.3], [0.47, -0.25], [1, 0]]
  }),
  thrust: move({
    id: 'thrust', label: 'Partisan thrust', weapon: 'spear', kind: 'piercing', windup: 10, active: 4, recovery: 14,
    damage: 7, impulse: 8, trail: 'fx:weapon-trails/polearm-thrust',
    hand: [[0, L(0.2, 1.1, 0.15)], [0.36, L(0.25, 1.18, -0.3)], [0.42, L(0.15, 1.22, 0.1)], [0.5, L(0.06, 1.28, 0.62)], [0.72, L(0.12, 1.2, 0.3)], [1, L(0.2, 1.1, 0.15)]],
    blade: [[0, [0, 0.15, 0.99]], [0.36, [0.05, 0.08, 1]], [0.5, [0, 0.03, 1]], [1, [0, 0.15, 0.99]]],
    lunge: [[0, 0], [0.36, -0.1], [0.5, 0.36], [0.8, 0.2], [1, 0]], twist: [[0, 0], [0.36, 0.35], [0.5, -0.2], [1, 0]]
  }),
  lash: move({
    id: 'lash', label: 'Chain lash', weapon: 'whip', kind: 'flexible', windup: 11, active: 6, recovery: 14,
    damage: 5, impulse: 6, trail: 'fx:weapon-trails/whip-ribbon',
    hand: [[0, L(0.25, 1.1, 0.25)], [0.3, L(0.45, 1.75, -0.2)], [0.36, L(0.35, 1.7, 0.1)], [0.46, L(0.0, 1.35, 0.5)], [0.56, L(-0.25, 1.05, 0.35)], [1, L(0.25, 1.1, 0.25)]],
    blade: [[0, [0.1, -0.9, 0.3]], [0.3, [-0.3, 0.5, -0.8]], [0.36, [-0.2, 0.9, 0.2]], [0.46, [0.02, 0.0, 1]], [0.56, [0.6, -0.4, 0.6]], [1, [0.1, -0.9, 0.3]]],
    lunge: [[0, 0], [0.46, 0.1], [1, 0]], twist: [[0, 0], [0.3, 0.6], [0.5, -0.3], [1, 0]]
  }),
  palm: move({
    id: 'palm', label: 'Kinetic palm', weapon: 'gauntlet', kind: 'kinetic', windup: 7, active: 4, recovery: 12,
    damage: 7, impulse: 18, trail: 'fx:weapon-trails/kinetic-trail',
    hand: [[0, L(0.22, 1.1, 0.25)], [0.3, L(0.32, 1.2, -0.25)], [0.4, L(0.18, 1.3, 0.5)], [0.48, L(0.05, 1.32, 0.95)], [0.7, L(0.12, 1.25, 0.55)], [1, L(0.22, 1.1, 0.25)]],
    blade: [[0, [0, 0, 1]], [1, [0, 0, 1]]],
    lunge: [[0, 0], [0.3, -0.15], [0.48, 0.62], [0.8, 0.45], [1, 0]], twist: [[0, 0], [0.3, 0.5], [0.48, -0.35], [1, 0]]
  })
};
/** The lab's six authored moves stay the first keys; the arena set is appended below. */
export const MOVES = MOVE_TABLE;

export const MOVE_IDS = Object.freeze(Object.keys(MOVES));

/** Guard poses: a held, non-attacking hand/blade position. */
export const GUARDS = Object.freeze({
  sword: { hand: L(-0.1, 1.15, 0.5), blade: [0, 0.7, 0.2] },
  shield: { hand: L(-0.04, 1.22, 0.4), blade: [0, 0, 1] },
  idle: { hand: L(0.22, 1.08, 0.28), blade: [0.1, 0.78, 0.62] }
});

/* ------------------------------------------------------------------ */
/* Arena move set (derived from the authored paths above)              */
/* ------------------------------------------------------------------ */

/** Mirror a move across the fighter's sagittal plane (a backhand of the same cut). */
function mirrorKeys(keys) { return keys.map(([t, v]) => [t, [-v[0], v[1], v[2]]]); }
/** Play a path backwards (an overhead cleave read in reverse is a rising cut). */
function reverseKeys(keys) { return keys.map(([t, v]) => [1 - t, [...v]]).reverse(); }

function derive(base, { id, label, weapon = base.weapon, kind = base.kind, mirror = false, reverse = false, timing = 1, windup, active, recovery, damage = base.damage, impulse = base.impulse, trail = base.trail, lungeScale = 1 }) {
  let hand = base.hand, blade = base.blade, lunge = base.lunge.map(([t, v]) => [t, v[0]]), twist = base.twist.map(([t, v]) => [t, v[0]]);
  if (mirror) { hand = mirrorKeys(hand); blade = mirrorKeys(blade); twist = twist.map(([t, v]) => [t, -v]); }
  if (reverse) {
    hand = reverseKeys(hand); blade = reverseKeys(blade);
    lunge = lunge.map(([t, v]) => [1 - t, v]).reverse(); twist = twist.map(([t, v]) => [1 - t, v]).reverse();
  }
  lunge = lunge.map(([t, v]) => [t, v * lungeScale]);
  const w = Math.max(2, Math.round((windup ?? base.windup) * timing));
  const a = Math.max(2, Math.round((active ?? base.active) * Math.min(1, timing + 0.1)));
  const r = Math.max(4, Math.round((recovery ?? base.recovery) * timing));
  return move({ id, label, weapon, kind, windup: w, active: a, recovery: r, damage, impulse, trail, hand, blade, lunge, twist });
}

/** Stance timing (Nioh-style): high is slow and heavy, low is quick and light. */
export const STANCE_TIMING = Object.freeze({ high: 1.22, mid: 1, low: 0.8 });

const ARENA_BASE = {
  'k-cut': (t) => derive(MOVES.slash, { id: 'k-cut', label: 'Rising cut', weapon: 'katana', timing: t * 0.85, damage: 6 }),
  'k-return': (t) => derive(MOVES.slash, { id: 'k-return', label: 'Return cut', weapon: 'katana', mirror: true, timing: t * 0.85, damage: 6 }),
  'k-pierce': (t) => derive(MOVES.stab, { id: 'k-pierce', label: 'Piercing step', weapon: 'katana', timing: t * 1.1, damage: 7, lungeScale: 1.4 }),
  'k-sunder': (t) => derive(MOVES.heavy, { id: 'k-sunder', label: 'Sundering drop', weapon: 'katana', kind: 'heavy', timing: t * 0.8, damage: 10, trail: 'fx:weapon-trails/blade-sweep' }),
  'k-heavy': (t) => derive(MOVES.heavy, { id: 'k-heavy', label: 'Heaven splitter', weapon: 'katana', kind: 'heavy', timing: t * 0.9, damage: 10, trail: 'fx:weapon-trails/greatblade-arc' }),
  'k-rise': (t) => derive(MOVES.heavy, { id: 'k-rise', label: 'Skyward launcher', weapon: 'katana', kind: 'heavy', reverse: true, timing: t * 0.75, damage: 7, trail: 'fx:weapon-trails/blade-sweep' }),
  'k-wheel': (t) => derive(MOVES.slash, { id: 'k-wheel', label: 'Cyclone wheel', weapon: 'katana', kind: 'heavy', mirror: true, timing: t, damage: 8, trail: 'fx:weapon-trails/greatblade-arc', lungeScale: 0.4 }),
  'k-lunge': (t) => derive(MOVES.thrust, { id: 'k-lunge', label: 'Swallow lunge', weapon: 'katana', kind: 'piercing', timing: t * 0.7, damage: 8, lungeScale: 2.6, trail: 'fx:weapon-trails/dagger-streak' }),
  'k-air': (t) => derive(MOVES.slash, { id: 'k-air', label: 'Aerial cut', weapon: 'katana', timing: t * 0.7, damage: 5, lungeScale: 0.3 }),
  'k-air2': (t) => derive(MOVES.slash, { id: 'k-air2', label: 'Aerial return', weapon: 'katana', mirror: true, timing: t * 0.7, damage: 5, lungeScale: 0.3 }),
  'k-plunge': (t) => derive(MOVES.heavy, { id: 'k-plunge', label: 'Meteor plunge', weapon: 'katana', kind: 'heavy', timing: t * 0.6, damage: 10, lungeScale: 0.2, trail: 'fx:weapon-trails/greatblade-arc' }),
  'k-exec': () => derive(MOVES.heavy, { id: 'k-exec', label: 'Obliteration', weapon: 'katana', kind: 'heavy', timing: 0.7, damage: 10, trail: 'fx:weapon-trails/greatblade-arc' })
};

/** Every arena move, per stance: `k-cut@high`, `k-cut@mid`, `k-cut@low`… */
export const ARENA_MOVES = Object.freeze(Object.fromEntries(Object.entries(ARENA_BASE).flatMap(([id, make]) =>
  Object.entries(STANCE_TIMING).map(([s, t]) => { const m = make(t); return [`${id}@${s}`, Object.freeze({ ...m, id: `${id}@${s}`, base: id, stance: s })]; }))));

/** Enemy moves: the authored lab paths, retimed per archetype. */
export const FOE_MOVES = Object.freeze({
  'foe-slash': derive(MOVES.slash, { id: 'foe-slash', label: 'Husk slash', timing: 1.15, damage: 6 }),
  'foe-stab': derive(MOVES.stab, { id: 'foe-stab', label: 'Husk stab', timing: 1.3, damage: 5 }),
  'foe-cleave': derive(MOVES.heavy, { id: 'foe-cleave', label: 'Ravager cleave', timing: 1.2, damage: 10 }),
  'foe-sweep': derive(MOVES.slash, { id: 'foe-sweep', label: 'Ravager sweep', weapon: 'greatblade', kind: 'heavy', mirror: true, timing: 1.35, damage: 9, trail: 'fx:weapon-trails/greatblade-arc' }),
  'foe-lance': derive(MOVES.thrust, { id: 'foe-lance', label: 'Lancer drive', timing: 1.1, damage: 8, lungeScale: 2.2 }),
  'foe-bash': derive(MOVES.slash, { id: 'foe-bash', label: 'Warden cut', timing: 1.2, damage: 6 })
});

// One table: the rig and the host read every move by id from MOVES.
Object.assign(MOVE_TABLE, ARENA_MOVES, FOE_MOVES);
