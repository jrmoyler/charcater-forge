/**
 * Lab arena layout, shared by the host (Biome Triad `materialAt`) and the
 * renderer (floor shader). A stone duelling floor in the middle, eight
 * terrain bays around it, each a real Biome Triad base material.
 */
export const DUEL_RADIUS = 3.4;
export const ARENA_RADIUS = 11;

export const BAYS = Object.freeze([
  { id: 'sand', material: 'sand', label: 'Dune sand' },
  { id: 'snow', material: 'snow', label: 'Packed snow' },
  { id: 'water', material: 'water', label: 'Shallow water' },
  { id: 'ice', material: 'ice', label: 'Black ice' },
  { id: 'mud', material: 'soil', label: 'Wet soil (mud)', seedWet: true },
  { id: 'ash', material: 'ash', label: 'Ash bed' },
  { id: 'grass', material: 'vegetation', label: 'Dry grass' },
  { id: 'deck', material: 'wood', label: 'Timber deck' }
]);

const SECTOR = (Math.PI * 2) / BAYS.length;

/** Which bay a floor point belongs to, or null on the duel floor. */
export function bayAt(x, z) {
  const r = Math.hypot(x, z);
  if (r < DUEL_RADIUS) return null;
  let a = Math.atan2(x, z);
  if (a < 0) a += Math.PI * 2;
  return BAYS[Math.floor(a / SECTOR) % BAYS.length];
}

/** Biome Triad material id at a floor point. */
export function materialAt(x, z) {
  return bayAt(x, z)?.material ?? 'stone';
}

/** Centre of a bay at a given radius. */
export function bayCenter(id, r = 6.8) {
  const i = BAYS.findIndex((b) => b.id === id);
  const a = (i + 0.5) * SECTOR;
  return [Math.sin(a) * r, 0, Math.cos(a) * r];
}

export const BAY_ANGLE = SECTOR;
