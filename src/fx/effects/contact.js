import { P, D, spray, flareAt, ringAt, UP, norm, tint, flat, yawOf } from './common.js';

/**
 * contact-impact: what the struck material does at the instant of contact.
 * Spray direction comes from the surface normal and the reflected blow, so
 * sparks leave the blade the way the blade was travelling.
 */
const metalSparks = (fx, c, { count = 60, speed = [4, 11], hot = [6, 3.6, 1.4], cool = [1.6, 0.4, 0.05], spread = 0.7 } = {}) => {
  const d = spray(c);
  fx.emit({ type: P.SPARK, pos: c.position, dir: d, spread, speed, life: [0.18, 0.55], size: [0.006, 0.012], stretch: 4, color: hot, colorEnd: cool, count, gravity: 9.8, drag: 1.6, bounce: 0.35 });
  fx.emit({ type: P.EMBER, pos: c.position, dir: d, spread: 1.2, speed: [0.8, 2.5], life: [0.4, 0.9], size: [0.006, 0.011], color: hot, colorEnd: cool, count: Math.round(count * 0.25), gravity: 4, drag: 2 });
};

export default {
  'fx:contact-impact/steel-clash': {
    start(fx, c) {
      const e = c.element;
      metalSparks(fx, c, { count: Math.round(70 * c.intensity) });
      flareAt(fx, c.position, { color: [3.2, 2.8, 2.2], size: 0.55 * c.intensity, dur: 0.08, spikes: 6, sharp: 60, stretch: 4 });
      ringAt(fx, c.position, { color: [2.4, 2, 1.6], radius: 0.38, dur: 0.16, width: 0.08, normal: c.dir, noise: 0.2 });
      fx.light(c.position, [1, 0.82, 0.55], 12 * c.intensity, 0.12, 4);
      fx.chroma(0.006);
      fx.sound('clash', { pos: c.position, energy: c.intensity });
      fx.signature(e, c.position, spray(c), 0.9);
      return {};
    }
  },
  'fx:contact-impact/pierce-metal': {
    start(fx, c) {
      // a tight jet out of the puncture, plus a burr of scraped flecks that falls
      const d = norm(c.dir);
      fx.emit({ type: P.SPARK, pos: c.position, dir: spray(c, 0.85), spread: 0.28, speed: [6, 13], life: [0.12, 0.35], size: [0.006, 0.01], stretch: 6, color: [6, 4, 1.8], colorEnd: [1.4, 0.3, 0.04], count: 45, gravity: 6, drag: 1.2 });
      fx.emit({ type: P.SPARK, pos: c.position, dir: [-d[0], 0.2, -d[2]], spread: 0.6, speed: [1.5, 3.5], life: [0.25, 0.5], size: [0.005, 0.009], stretch: 3, color: [4, 2.4, 0.8], colorEnd: [0.8, 0.15, 0.02], count: 20, gravity: 9.8, bounce: 0.3 });
      fx.shards({ kind: 'plate', count: 4, pos: c.position, dir: spray(c), spread: 0.5, speed: [1.5, 3], size: [0.012, 0.022], life: [1, 1.6], spin: 25 });
      flareAt(fx, c.position, { color: [4, 3.4, 2.6], size: 0.4, dur: 0.07, spikes: 4, sharp: 80, stretch: 6 });
      fx.light(c.position, [1, 0.75, 0.45], 14, 0.12, 4);
      fx.sound('pierce', { pos: c.position });
      fx.signature(c.element, c.position, d, 0.8);
      return {};
    }
  },
  'fx:contact-impact/blunt-stone': {
    start(fx, c) {
      const p = c.position, d = spray(c, 0.3);
      fx.shards({ kind: 'stone', count: 16, pos: p, dir: d, spread: 0.7, speed: [2, 5.5], size: [0.025, 0.07], life: [1.6, 2.6] });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: p, jitter: 0.1, dir: d, spread: 1.1, speed: [0.6, 2.4], life: [1.1, 2], size: [0.18, 0.34], sizeEnd: 3, color: [0.55, 0.52, 0.47], alpha: 0.7, count: 22, drag: 2.6, gravity: -0.1, puff: true, turbulence: 1 });
      fx.emit({ type: P.SPARK, pos: p, dir: d, spread: 0.9, speed: [3, 7], life: [0.1, 0.25], size: [0.006, 0.01], stretch: 3, color: [4, 2.6, 1.2], colorEnd: [1, 0.3, 0.05], count: 16, gravity: 9.8, drag: 1 });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: p, dir: d, spread: 0.6, speed: [3, 6], life: [0.4, 0.8], size: [0.01, 0.02], color: [0.42, 0.4, 0.37], alpha: 1, count: 40, gravity: 9.8, bounce: 0.2 });
      if (p[1] < 0.6) fx.decal({ type: D.CRACK, pos: p, size: 1.3, rot: Math.random() * 6, life: 9 });
      fx.wave(p, 0.014, { speed: 1.4, width: 0.06, life: 0.45 });
      fx.light(p, [1, 0.7, 0.4], 10, 0.15);
      fx.sound('blunt-stone', { pos: p, energy: c.intensity });
      fx.signature(c.element, p, d, 1);
      return {};
    }
  },
  'fx:contact-impact/wood-splinter': {
    start(fx, c) {
      const p = c.position, d = spray(c, 0.7);
      fx.shards({ kind: 'wood', count: 14, pos: p, dir: d, spread: 0.6, speed: [2.5, 6], size: [0.03, 0.08], stretch: [0.3, 1, 0.3], life: [1.4, 2.4], spin: 22, bounce: 0.25 });
      fx.emit({ blend: 'alpha', type: P.SHARD, pos: p, dir: d, spread: 0.9, speed: [1.5, 4], life: [0.5, 1.1], size: [0.01, 0.02], color: [0.55, 0.38, 0.22], alpha: 1, count: 30, gravity: 9.8, drag: 1.5, spin: 18, bounce: 0.2 });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: p, jitter: 0.06, dir: d, spread: 1, speed: [0.4, 1.4], life: [0.8, 1.4], size: [0.08, 0.16], sizeEnd: 2.5, color: [0.62, 0.5, 0.36], alpha: 0.45, count: 10, drag: 3, puff: true });
      fx.sound('wood', { pos: p, energy: c.intensity });
      fx.signature(c.element, p, d, 0.9);
      return {};
    }
  },
  'fx:contact-impact/flesh-impact': {
    start(fx, c) {
      const p = c.position, d = spray(c, 0.2);
      const t = fx.fighter(c.targetId);
      t?.hitFlash(0.7);
      // compression ring at the struck body, cloth dust, a restrained dark mist (no gore)
      ringAt(fx, p, { color: [1.6, 1.4, 1.2], radius: 0.32, dur: 0.14, width: 0.12, normal: c.normal, noise: 0.5 });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: p, jitter: 0.05, dir: d, spread: 0.9, speed: [0.5, 1.8], life: [0.5, 0.9], size: [0.06, 0.12], sizeEnd: 2.4, color: [0.45, 0.42, 0.4], alpha: 0.4, count: 10, drag: 4, puff: true });
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos: p, jitter: 0.03, dir: d, spread: 0.5, speed: [0.6, 1.6], life: [0.25, 0.45], size: [0.05, 0.08], sizeEnd: 2.2, color: [0.2, 0.02, 0.02], alpha: 0.35, count: 4, drag: 5 });
      fx.emit({ type: P.SPARK, pos: p, dir: d, spread: 0.7, speed: [2, 4], life: [0.06, 0.14], size: [0.005, 0.008], stretch: 3, color: [2.5, 2.2, 2], count: 10 });
      fx.sound('flesh', { pos: p, energy: c.intensity });
      fx.signature(c.element, p, d, 1.1);
      return {};
    }
  },
  'fx:contact-impact/shield-rebound': {
    start(fx, c) {
      const p = c.position;
      const n = norm(c.normal);
      metalSparks(fx, c, { count: 36, speed: [3, 7], spread: 0.9 });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: p, dir: n, spread: 0.8, speed: [0.4, 1.2], life: [0.5, 0.9], size: [0.06, 0.12], sizeEnd: 2.4, color: [0.5, 0.4, 0.32], alpha: 0.35, count: 8, drag: 4, puff: true });
      flareAt(fx, p, { color: [3.2, 2.8, 2.2], size: 0.5, dur: 0.07, spikes: 4 });
      ringAt(fx, p, { color: [1.8, 1.6, 1.2], radius: 0.5, dur: 0.2, width: 0.06, normal: n });
      // the shield takes the blow: a damped wobble of the board
      const v = fx.fighter(c.targetId);
      const sh = v?.shield;
      if (sh) fx.tween(0.45, (u) => { sh.rotateX(Math.sin(u * 40) * Math.exp(-u * 6) * 0.06); });
      fx.sound('shield', { pos: p, energy: c.intensity });
      fx.signature(c.element, p, n, 0.8);
      return {};
    }
  }
};
export { tint, flat, yawOf, UP };
