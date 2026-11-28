import { BASE_MATERIALS } from '../../vendor/surface/materials.mjs';
import { clamp } from './math.js';

/**
 * Contact material profiles (presentation only — `gameplayAuthority: false`).
 *
 * The kit's 18 contact materials, each with the 8 interaction parameters.
 * Terrain materials resolve through the installed Biome Triad surface layer
 * first (BIOME_TO_CONTACT); values Biome Triad does not publish fall back to
 * the documented presets below, never to invented per-hit numbers.
 */
const P = (hardness, density, elasticity, brittleness, conductivity, flammability, extra = {}) =>
  Object.freeze({ hardness, density, elasticity, brittleness, conductivity, flammability, ...extra });

export const CONTACT_MATERIALS = Object.freeze({
  steel: P(0.92, 0.95, 0.62, 0.08, 0.95, 0, { spark: 1, ring: 1, debris: 'none', tone: 'metal' }),
  iron: P(0.85, 0.92, 0.48, 0.14, 0.9, 0, { spark: 0.8, ring: 0.7, debris: 'none', tone: 'metal' }),
  bronze: P(0.7, 0.9, 0.55, 0.06, 0.85, 0, { spark: 0.45, ring: 0.9, debris: 'none', tone: 'metal' }),
  wood: P(0.45, 0.5, 0.35, 0.4, 0.03, 0.9, { spark: 0, ring: 0, debris: 'splinter', tone: 'wood' }),
  stone: P(0.95, 0.85, 0.12, 0.6, 0.09, 0, { spark: 0.25, ring: 0, debris: 'chunk', tone: 'stone' }),
  sand: P(0.3, 0.6, 0.05, 0, 0.07, 0, { spark: 0, ring: 0, debris: 'grain', tone: 'granular' }),
  soil: P(0.3, 0.55, 0.08, 0.1, 0.16, 0.12, { spark: 0, ring: 0, debris: 'clod', tone: 'granular' }),
  mud: P(0.12, 0.7, 0.02, 0, 0.3, 0, { spark: 0, ring: 0, debris: 'glob', tone: 'wet' }),
  ice: P(0.7, 0.4, 0.1, 0.85, 0.09, 0, { spark: 0.05, ring: 0.3, debris: 'shard', tone: 'glass' }),
  snow: P(0.1, 0.2, 0.05, 0.1, 0.06, 0, { spark: 0, ring: 0, debris: 'powder', tone: 'soft' }),
  water: P(0, 0.45, 0, 0, 0.56, 0, { spark: 0, ring: 0, debris: 'droplet', tone: 'wet' }),
  glass: P(0.75, 0.6, 0.1, 0.95, 0.05, 0, { spark: 0.1, ring: 0.6, debris: 'shard', tone: 'glass' }),
  crystal: P(0.83, 0.62, 0.15, 0.9, 0.21, 0, { spark: 0.2, ring: 1, debris: 'shard', tone: 'glass' }),
  leather: P(0.3, 0.4, 0.4, 0.05, 0.05, 0.3, { spark: 0, ring: 0, debris: 'none', tone: 'soft' }),
  cloth: P(0.1, 0.2, 0.3, 0.02, 0.03, 0.7, { spark: 0, ring: 0, debris: 'fiber', tone: 'soft' }),
  organic: P(0.2, 0.5, 0.45, 0.1, 0.19, 0.4, { spark: 0, ring: 0, debris: 'fluid', tone: 'flesh' }),
  armor: P(0.88, 0.9, 0.5, 0.18, 0.85, 0, { spark: 0.85, ring: 0.55, debris: 'plate', tone: 'metal' }),
  energy: P(0.5, 0.05, 0.9, 0, 1, 0, { spark: 0.6, ring: 0.4, debris: 'none', tone: 'energy' })
});

export const CONTACT_MATERIAL_IDS = Object.freeze(Object.keys(CONTACT_MATERIALS));

/** Biome Triad surface material → contact material. */
export const BIOME_TO_CONTACT = Object.freeze({
  soil: 'soil', sand: 'sand', stone: 'stone', basalt: 'stone', crystal: 'crystal', wood: 'wood',
  vegetation: 'organic', water: 'water', ice: 'ice', snow: 'snow', metal: 'steel', marble: 'stone',
  masonry: 'stone', ash: 'sand', organic: 'soil'
});

export const BIOME_MATERIAL_IDS = Object.freeze(Object.keys(BASE_MATERIALS));

/**
 * Presentation response for a contact. Never authoritative. Inputs follow the
 * kit's `materialResponse` signature and extend it with angle, energy and the
 * live surface sample (wetness, temperature, snow, ice, scorch).
 */
export function materialResponse({ material, wetness = 0, impulse = 0, angle = 0, energy = 0, surface = null }) {
  if (!material) throw Error('material required');
  const m = CONTACT_MATERIALS[material];
  if (!m) throw Error(`unknown contact material ${material}`);
  const w = clamp(surface?.wetness ?? wetness);
  const glancing = clamp(Math.abs(Math.sin(angle)));
  const e = Math.max(impulse, energy);
  return {
    material,
    wetness: w,
    impactClass: e >= 10 ? 'heavy' : 'light',
    overlay: w > 0.5 ? 'wet' : 'dry',
    sparks: m.spark * (1 - w * 0.6) * (0.4 + glancing * 0.6) * clamp(e / 8, 0.3, 1.6),
    debris: m.debris,
    debrisAmount: clamp((m.brittleness * 0.6 + (1 - m.hardness) * 0.4) * e / 8, 0, 2),
    ring: m.ring,
    tone: m.tone,
    steam: (surface?.temperature ?? 20) > 60 && w > 0.2,
    frosted: (surface?.ice ?? 0) > 0.3 || (surface?.snow ?? 0) > 0.3,
    scorched: (surface?.scorch ?? 0) > 0.3,
    gameplayAuthority: false
  };
}
