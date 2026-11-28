/**
 * Gauntlet casting: which Aetherion body plays each foe archetype.
 *
 * Every foe is a real entry of data/roster.json (pinned source GLB with its
 * checksum), never a placeholder capsule. Humanoid archetypes use the 30
 * playable combat rigs (they carry the attack/hit/death/dodge clip bank and
 * hand sockets the fighter mount expects). The Ravager, a super-armoured
 * greatblade brute, is cast from the creature guardians whose clip bank has a
 * full tell → execute → recover cycle (ability_ready / ability_execute /
 * ability_recover) plus impact_recover and locomotion.
 */
import catalog from '../../../data/roster.json' with { type: 'json' };

const ids = new Set([...catalog.fighters, ...catalog.candidates].map((entry) => entry.id));
const pick = (list) => Object.freeze(list.filter((id) => ids.has(id)));

const ninja = (n) => `oath-${String(n).padStart(2, '0')}-ninja`;
const sorcerer = (n) => `oath-${String(n).padStart(2, '0')}-sorcerer`;

// Two bodies per archetype keeps a full gauntlet to ten GLBs (the view preloads them once
// and clones per spawn) while still reading as a varied Aetherion cast.
export const FOE_CASTING = Object.freeze({
  husk: pick([3, 9].map(ninja)),
  lancer: pick([4, 12].map(ninja)),
  warden: pick([6, 11].map(sorcerer)),
  marksman: pick([7, 13].map(sorcerer)),
  ravager: pick(['creature-o01-guardian', 'creature-o02-guardian']),
});

export const FOE_MODELS = Object.freeze([...new Set(Object.values(FOE_CASTING).flat())]);

/** Body kind the view must mount: `fighter` (humanoid rig) or `creature`. */
export const FOE_BODY = Object.freeze({ husk: 'fighter', lancer: 'fighter', warden: 'fighter', marksman: 'fighter', ravager: 'creature' });

/** Arsenal Forge blade each humanoid foe carries (the two staged weapon GLBs). */
export const FOE_BLADE = Object.freeze({ husk: 'katana', lancer: 'katana', warden: 'katana', marksman: 'katana', ravager: null, player: 'katana' });

/** Deterministic: the n-th spawn of an archetype always gets the same body. */
export function foeModel(arch, n = 0) {
  const list = FOE_CASTING[arch];
  if (!list?.length) throw new Error(`no Aetherion body cast for archetype ${arch}`);
  return list[((n % list.length) + list.length) % list.length];
}

export function rosterEntry(id) {
  return [...catalog.fighters, ...catalog.candidates].find((entry) => entry.id === id) ?? null;
}
