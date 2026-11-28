import contact from './contact.js';
import trails from './trails.js';
import projectiles from './projectiles.js';
import blocks from './blocks.js';
import destruction from './destruction.js';
import reactions from './reactions.js';
import transformation from './transformation.js';
import formations from './formations.js';
import elemental from './elemental.js';
import terrain from './terrain.js';
import cameraAudio from './camera-audio.js';

/** Every recipe id → its effect. tests/fx-registry.test.mjs checks this covers all 72. */
export const EFFECTS = Object.freeze({ ...contact, ...trails, ...projectiles, ...blocks, ...destruction, ...reactions, ...transformation, ...formations, ...elemental, ...terrain, ...cameraAudio });
