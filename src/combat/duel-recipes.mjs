/**
 * The rival duel on the 72-recipe presentation layer.
 *
 * The duel already renders its own trails, shots, guards and traversal through
 * src/lab/fx.js. This adds the combat-dynamics recipes for the outcomes the duel
 * gets *from UCSM* — committed hits (`hit` cues are emitted in
 * `Duel.commitFeedback`, after `combat.drain()`) and committed elemental
 * reactions (`reaction` cues straight from UCSM) — so both modes share one
 * material-aware contact, guard, terrain and reaction vocabulary.
 *
 * Exactly once: every routed cue carries an eventId derived from the committed
 * effect, and a PresentationQueue rejects any replay. Nothing here can reach
 * UCSM. Families the duel already presents itself (trails, camera beats, body
 * reactions) are filtered out so nothing doubles.
 */
import { routeOutcome } from './core/router.js';
import { PresentationQueue } from './core/PresentationQueue.js';

export const DUEL_FAMILIES = Object.freeze(new Set(['contact-impact', 'blocks-counters', 'elemental-reactions', 'terrain-contacts', 'destruction', 'audio-feedback']));

const family = (presetId) => presetId.slice(3).split('/')[0];

/** Duel cue → combat-dynamics outcome (or null when the duel cue is not a committed result). */
export function duelOutcome(cue, surface = null) {
  if (cue.kind === 'reaction') return { kind: 'ucsm-reaction', cue, position: cue.position };
  if (cue.kind !== 'hit') return null;
  const position = [cue.x, (cue.y ?? 0) + 1.2, cue.z];
  if (cue.weapon) {
    return {
      kind: 'projectile-impact', projectile: { id: cue.attack ?? 'shot', recipe: 'bullet', depth: 0 },
      contact: { kind: cue.guard ? 'shield' : 'body', material: cue.guard ? 'steel' : 'organic', point: position },
      damage: cue.damage, position, dir: [0, 0, 1], surface,
    };
  }
  const resolution = cue.guard ? 'parry-partial' : cue.broken ? 'guard-crush' : 'hit';
  return {
    kind: 'melee', resolution, move: { id: cue.attack, kind: cue.heavy ? 'heavy' : 'edged' },
    contact: { kind: cue.guard ? 'blade' : 'body', material: cue.guard ? 'steel' : 'organic', point: position },
    damage: cue.damage, element: cue.element, killed: false, position, dir: [0, 0, 1], listenerDistance: 4,
  };
}

export function createDuelRecipes() {
  const queue = new PresentationQueue({ maxQueued: 64 });
  return {
    queue,
    /** Recipe cues for one duel cue at `tick`; each eventId renders once. */
    route(cue, tick, surface = null) {
      const outcome = duelOutcome(cue, surface);
      if (!outcome) return [];
      const base = cue.kind === 'reaction' ? `duel:rx:${cue.reactionId}` : `duel:${cue.effectId ?? `${cue.targetId}:${tick}:${cue.attack}`}`;
      const out = [];
      for (const item of routeOutcome(outcome)) {
        if (!DUEL_FAMILIES.has(family(item.presetId))) continue;
        const routed = {
          ...item, eventId: `${base}#${item.presetId}`, parentId: base, tick, depth: cue.depth ?? 0,
          position: outcome.position, dir: outcome.dir ?? [0, 0, 1], normal: [0, 1, 0],
          element: item.element ?? outcome.element ?? cue.element ?? 'force', sourceId: null, targetId: cue.targetId ?? null,
          intensity: cue.heavy ? 1.3 : 1, outcome: outcome.kind, resolution: outcome.resolution ?? null, damage: outcome.damage ?? null,
        };
        if (queue.accept(routed, tick)) out.push(routed);
      }
      queue.drain();
      return out;
    },
  };
}
