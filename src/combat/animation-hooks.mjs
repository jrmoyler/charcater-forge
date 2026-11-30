/**
 * Animation hooks: the one seam between combat authority and character motion.
 *
 * Combat code never poses bones. Each frame the gauntlet view describes what a
 * body is doing as a move id plus a 0..1 phase and calls `playMove`,
 * `playReaction`, `playTraversal` or `playLocomotion`. The default
 * implementation below drives Character Forge's existing fighter mount
 * (src/lab/fighter.js `animate(state, dt)`, the clip bank and rig-motion
 * layers) by translating the move into the duel-shaped state that mount
 * already understands, with the move's contact window remapped onto the
 * clip's own contact window so the visible strike lands when the host sweep
 * does.
 *
 * Agent D's polished implementations (src/lab/animation/) plug in with
 * `setAnimationHooks({ playMove, playReaction, playTraversal, playLocomotion })`;
 * every hook receives the same arguments, including the authoritative grip
 * path (`params.grip`: hand, blade tip and edge points from the 30 Hz sweep
 * pose) so an IK pass can put the visible blade on the swept edge.
 *
 * Pure module: no three.js import, so the timing table is node-tested.
 */
import { MOVES } from './core/moves.js';
import { REACTIONS, TICK_RATE } from './core/rig.js';
import { combatMoves } from '../lab/combat-kit.mjs';
import { TRAVERSAL_MOVES } from '../lab/traversal.mjs';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * Anticipation / contact / recovery, in 30 Hz ticks, for every move a body can
 * play. Gauntlet moves come from the authored grip paths (windup / active /
 * recovery); duel moves from the Cinder Ring rules (startup / active /
 * recovery); reactions and traversal from their authored spans with an
 * explicit anticipation and settle so nothing pops.
 */
export const MOVE_TIMING = Object.freeze(Object.fromEntries([
  ...Object.entries(MOVES).map(([id, m]) => [id, Object.freeze({
    anticipation: m.windup, contact: m.active, recovery: m.recovery, total: m.total, source: 'gauntlet', kind: m.kind,
  })]),
  ...Object.entries(combatMoves).filter(([, m]) => m.active > 0).map(([id, m]) => [`duel:${id}`, Object.freeze({
    anticipation: m.startup, contact: m.active, recovery: m.recovery, total: m.startup + m.active + m.recovery, source: 'duel',
  })]),
  ...Object.entries(REACTIONS).map(([id, r]) => {
    // A reaction's "contact" is the snap of the blow; its recovery is the spring back and get-up.
    const contact = Math.max(2, Math.round(r.ticks * (r.down ? 0.16 : 0.3)));
    const anticipation = 0;
    return [`reaction:${id}`, Object.freeze({ anticipation, contact, recovery: r.ticks - contact, total: r.ticks, source: 'reaction' })];
  }),
  ...Object.entries(TRAVERSAL_MOVES).map(([id, t]) => [`traversal:${id}`, Object.freeze({
    anticipation: Math.max(1, Math.round(t.span * 0.17)), contact: Math.max(1, Math.round(t.span * 0.5)),
    recovery: t.span - Math.max(1, Math.round(t.span * 0.17)) - Math.max(1, Math.round(t.span * 0.5)), total: t.span, source: 'traversal',
  })]),
  ['traversal:dodge', Object.freeze({ anticipation: 1, contact: 8, recovery: 4, total: 13, source: 'traversal' })],
  ['traversal:slide', Object.freeze({ anticipation: 2, contact: 15, recovery: 4, total: 21, source: 'traversal' })],
  ['traversal:double-jump', Object.freeze({ anticipation: 1, contact: 6, recovery: 10, total: 17, source: 'traversal' })],
  ['traversal:bullet-jump', Object.freeze({ anticipation: 2, contact: 8, recovery: 14, total: 24, source: 'traversal' })],
]));

/** Which phase a body is in `tick` ticks into `moveId`, with local 0..1 progress. */
export function phaseOf(moveId, tick) {
  const t = MOVE_TIMING[moveId];
  if (!t) return { phase: 'none', local: 0, u: 0 };
  const u = clamp01(tick / t.total);
  if (tick < t.anticipation) return { phase: 'anticipation', local: t.anticipation ? tick / t.anticipation : 1, u };
  if (tick < t.anticipation + t.contact) return { phase: 'contact', local: (tick - t.anticipation) / t.contact, u };
  return { phase: 'recovery', local: clamp01((tick - t.anticipation - t.contact) / Math.max(1, t.recovery)), u };
}

/**
 * Remap a gauntlet move's normalised time onto a clip whose own timing is
 * `target` (anticipation/contact/recovery), so both contact windows coincide.
 */
export function remapPhase(fromId, u, target, move) {
  const a = move ? { anticipation: move.windup, contact: move.active, recovery: move.recovery, total: move.total } : MOVE_TIMING[fromId];
  if (!a || !target) return clamp01(u);
  const tick = clamp01(u) * a.total;
  const bTotal = target.anticipation + target.contact + target.recovery;
  let out;
  if (tick < a.anticipation) out = (tick / Math.max(1e-6, a.anticipation)) * target.anticipation;
  else if (tick < a.anticipation + a.contact) out = target.anticipation + ((tick - a.anticipation) / a.contact) * target.contact;
  else out = target.anticipation + target.contact + ((tick - a.anticipation - a.contact) / Math.max(1, a.recovery)) * target.recovery;
  return clamp01(out / bTotal);
}

/** Character Forge clip slot each gauntlet move plays on the default fighter mount. */
export const CLIP_FOR_MOVE = Object.freeze({
  'k-cut': 'light', 'k-return': 'light', 'k-air': 'light', 'k-air2': 'light',
  'k-pierce': 'riposte', 'k-lunge': 'riposte',
  'k-sunder': 'heavy', 'k-heavy': 'heavy', 'k-rise': 'heavy', 'k-wheel': 'heavy', 'k-plunge': 'heavy', 'k-exec': 'heavy',
  'foe-slash': 'light', 'foe-stab': 'riposte', 'foe-bash': 'light', 'foe-lance': 'riposte', 'foe-cleave': 'heavy', 'foe-sweep': 'heavy',
  slash: 'light', heavy: 'heavy', stab: 'riposte', thrust: 'riposte', lash: 'light', palm: 'riposte',
});

const baseOf = (moveId) => MOVES[moveId]?.base ?? moveId.split('@')[0];

function duelTiming(mode) {
  const m = combatMoves[mode];
  return m ? { anticipation: m.startup, contact: m.active, recovery: m.recovery } : null;
}

/** Duel-shaped state the existing fighter mount animates from. */
export function clipStateForMove(moveId, phase01, params = {}) {
  const mode = CLIP_FOR_MOVE[baseOf(moveId)] ?? 'light';
  return { ...params.base, mode, progress: remapPhase(moveId, phase01, duelTiming(mode), params.move), action: params.actionKey ?? 0, age: params.age ?? 0 };
}

const REACTION_MODE = { 'light-stagger': 'stagger', 'heavy-stagger': 'stagger', knockback: 'stagger', knockdown: 'stagger', recovery: 'idle', 'air-juggle': 'stagger' };

/* ---------------- default implementation (existing clips + rig-motion) ---------------- */

const defaults = {
  /** A strike: anticipation, contact and recovery land on the clip's own windows. */
  playMove(body, moveId, phase01, params = {}) {
    body.animate(clipStateForMove(moveId, phase01, params), params.dt ?? 0);
  },
  /** A hit reaction or death. `params.killed` holds the death clip. */
  playReaction(body, kind, phase01, params = {}) {
    const mode = params.killed ? 'down' : REACTION_MODE[kind] ?? 'stagger';
    const progress = mode === 'down' ? clamp01(phase01 * 1.4) : kind === 'knockdown' ? clamp01(phase01 * 2.2) : phase01;
    body.animate({ ...params.base, mode, progress, action: params.actionKey ?? 0, age: params.age ?? 0 }, params.dt ?? 0);
  },
  /** Slides, dodges, jumps and glides on the existing traversal clips (vault/skid/land/dodge). */
  playTraversal(body, kind, phase01, params = {}) {
    const base = params.base ?? {};
    if (kind === 'dodge') return body.animate({ ...base, mode: 'dodge', progress: phase01, dash: params.dir ?? [0, 1], action: params.actionKey ?? 0, age: params.age ?? 0 }, params.dt ?? 0);
    const phase = kind === 'slide' ? 'skid' : kind === 'land' ? 'land' : 'vault';
    const traversal = { phase, progress: phase01, grounded: phase !== 'vault', dx: params.dir?.[0], dz: params.dir?.[1] };
    body.animate({ ...base, mode: 'move', traversal, progress: phase01 }, params.dt ?? 0);
  },
  /** Idle, walk, run, guard and aim: the mount reads velocity from successive positions. */
  playLocomotion(body, params = {}) {
    const base = params.base ?? {};
    const mode = params.guard ? 'guard' : params.firing ? 'fire' : params.moving ? 'move' : 'idle';
    body.animate({ ...base, mode, progress: params.firing ?? 0, aiming: !!params.aiming }, params.dt ?? 0);
  },
};

let active = { ...defaults };

/** Install polished implementations; any hook left out keeps the default. */
export function setAnimationHooks(next = {}) { active = { ...defaults, ...next }; return active; }
export function resetAnimationHooks() { active = { ...defaults }; }
export const defaultAnimationHooks = Object.freeze({ ...defaults });

export function playMove(body, moveId, phase01, params) { return active.playMove(body, moveId, phase01, params); }
export function playReaction(body, kind, phase01, params) { return active.playReaction(body, kind, phase01, params); }
export function playTraversal(body, kind, phase01, params) { return active.playTraversal(body, kind, phase01, params); }
export function playLocomotion(body, params) { return active.playLocomotion(body, params); }

export { TICK_RATE };
