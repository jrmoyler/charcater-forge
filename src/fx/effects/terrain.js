import { P, D, ringAt, yawOf } from './common.js';

/**
 * terrain-contacts: read from the Biome Triad sample carried on the cue
 * (material, wetness, snow, ice, scorch). A footstep and a body landing use
 * the same recipe at different energies; prints stay on the floor for as long
 * as the material would hold them.
 */
const base = (fx, c) => ({ p: [c.position[0], 0.01, c.position[2]], rot: (c.yaw ?? yawOf(c.dir ?? [0, 0, 1])), big: c.impact ? 2.4 : 1, side: c.foot === 'L' ? 1 : -1 });
const step = (fx, c, k) => fx.sound(c.impact ? 'land' : 'step', { pos: c.position, surface: c.surface, energy: k });

export default {
  'fx:terrain-contacts/footstep-snow': {
    start(fx, c) {
      const b = base(fx, c);
      if (!c.impact) fx.decal({ type: D.SNOWPRINT, pos: b.p, size: 0.13, sizeZ: 0.3, rot: b.rot, life: 9 });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: b.p, jitter: 0.05, dir: [0, 1, 0], spread: 1.2, speed: [0.3, 1.1 * b.big], life: [0.5, 1], size: [0.04, 0.08 * b.big], sizeEnd: 2.4, color: [0.9, 0.94, 1], alpha: 0.55, count: 8 * b.big, drag: 3, gravity: 0.6, puff: true });
      fx.emit({ type: P.MOTE, pos: b.p, jitter: 0.08, dir: [0, 1, 0], spread: 1, speed: [0.4, 1.2], life: [0.4, 0.8], size: [0.006, 0.01], color: [1.4, 1.5, 1.7], count: 10 * b.big, gravity: 2, drag: 1 });
      step(fx, c, 1);
      return {};
    }
  },
  'fx:terrain-contacts/water-splash': {
    start(fx, c) {
      const b = base(fx, c);
      // a crown of droplets, a spray sheet and rings that keep moving across the surface
      fx.emit({ blend: 'alpha', type: P.DROP, pos: b.p, ring: 0.08 * b.big, ringY: 0, dir: [0, 1, 0], spread: 0.55, speed: [1.2, 2.8 * Math.sqrt(b.big)], life: [0.4, 0.75], size: [0.01, 0.02], stretch: 2.4, color: [0.62, 0.72, 0.8], alpha: 0.85, count: 26 * b.big, gravity: 9.8 });
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos: b.p, dir: [0, 1, 0], spread: 0.9, speed: [0.2, 0.6], life: [0.3, 0.6], size: [0.06, 0.1 * b.big], sizeEnd: 2.2, color: [0.8, 0.86, 0.9], alpha: 0.3, count: 4, drag: 3, puff: true });
      for (let i = 0; i < 3; i++) ringAt(fx, [b.p[0], 0.015, b.p[2]], { color: [0.16, 0.2, 0.24], radius: (0.35 + i * 0.25) * b.big, dur: 0.7 + i * 0.25, width: 0.07, noise: 0.7, ease: 1.2 });
      fx.decal({ type: D.WET, pos: b.p, size: 0.6 * b.big, life: 4 });
      step(fx, c, 1);
      return {};
    }
  },
  'fx:terrain-contacts/dust-impact': {
    start(fx, c) {
      const b = base(fx, c);
      const m = c.surface?.material;
      const col = m === 'sand' ? [0.72, 0.6, 0.44] : m === 'wood' ? [0.5, 0.42, 0.34] : m === 'vegetation' ? [0.5, 0.46, 0.3] : [0.52, 0.5, 0.46];
      fx.emit({ blend: 'alpha', type: P.DUST, pos: b.p, ring: 0.06 * b.big, ringY: 0, dir: [0, 0.6, 0], spread: 1.3, flatten: 0.5, speed: [0.3, 1.3 * b.big], life: [0.8, 1.6], size: [0.05, 0.12 * b.big], sizeEnd: 2.6, color: col, alpha: 0.5, count: 9 * b.big, drag: 2.6, gravity: -0.05, puff: true, turbulence: 0.4 });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: b.p, dir: [0, 1, 0], spread: 0.9, speed: [0.6, 1.8], life: [0.3, 0.6], size: [0.006, 0.01], color: col.map((x) => x * 0.8), alpha: 1, count: 14 * b.big, gravity: 9.8, bounce: 0.1 });
      if (m === 'sand') fx.decal({ type: D.BOOT, pos: b.p, size: 0.12, sizeZ: 0.28, rot: b.rot, life: 8, color: [0.62, 0.5, 0.36] });
      step(fx, c, 1);
      return {};
    }
  },
  'fx:terrain-contacts/ash-scatter': {
    start(fx, c) {
      const b = base(fx, c);
      fx.emit({ blend: 'alpha', type: P.DUST, pos: b.p, jitter: 0.04, dir: [0, 1, 0], spread: 1.1, speed: [0.2, 0.9 * b.big], life: [1.2, 2.2], size: [0.06, 0.12 * b.big], sizeEnd: 3, color: [0.2, 0.195, 0.19], alpha: 0.5, count: 8 * b.big, drag: 1.8, gravity: -0.15, puff: true, turbulence: 1 });
      // disturbed ash lets the buried embers breathe
      fx.emit({ type: P.EMBER, pos: b.p, jitter: 0.05, dir: [0, 1, 0], spread: 0.8, speed: [0.3, 1], life: [0.6, 1.4], size: [0.005, 0.009], color: [3, 1, 0.2], colorEnd: [0.5, 0.06, 0], count: 4 * b.big, gravity: -0.5, turbulence: 2 });
      fx.decal({ type: D.ASH, pos: b.p, size: 0.13, sizeZ: 0.3, rot: b.rot, life: 8, color: [0.48, 0.46, 0.44] });
      step(fx, c, 1);
      return {};
    }
  },
  'fx:terrain-contacts/ice-footprint': {
    start(fx, c) {
      const b = base(fx, c);
      fx.decal({ type: D.ICEPRINT, pos: b.p, size: 0.13, sizeZ: 0.3, rot: b.rot, life: 8 });
      fx.emit({ type: P.GLOW, pos: b.p, jitter: 0.06, dir: [0, 1, 0], spread: 1, speed: [0.2, 0.8], life: [0.2, 0.4], size: [0.008, 0.014], color: [2, 2.6, 3.4], count: 6 * b.big, gravity: 4 });
      fx.emit({ blend: 'alpha', type: P.SHARD, pos: b.p, dir: [0, 1, 0], spread: 1.2, flatten: 0.4, speed: [0.5, 1.6], life: [0.3, 0.6], size: [0.006, 0.012], color: [0.85, 0.95, 1.05], alpha: 1, count: 6 * b.big, gravity: 9.8, bounce: 0.3, spin: 20 });
      step(fx, c, 1);
      return {};
    }
  },
  'fx:terrain-contacts/mud-imprint': {
    start(fx, c) {
      const b = base(fx, c);
      fx.decal({ type: D.MUD, pos: b.p, size: 0.14, sizeZ: 0.32, rot: b.rot, life: 12 });
      fx.emit({ blend: 'alpha', type: P.DROP, pos: b.p, dir: [0, 1, 0], spread: 0.9, speed: [0.6, 1.8 * Math.sqrt(b.big)], life: [0.35, 0.6], size: [0.012, 0.024], stretch: 1.2, color: [0.12, 0.08, 0.05], alpha: 1, count: 10 * b.big, gravity: 9.8 });
      step(fx, c, 1);
      return {};
    }
  }
};
