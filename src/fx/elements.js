import { P } from './Particles.js';
import { D } from './Decals.js';
import * as S from './Shapes.js';

/**
 * The 23 elemental signatures (UCSM ontology ids; Lightning is `storm`).
 * Each has its own palette and its own motion, so an imbued hit is
 * recognisable without colour alone: fire rises and licks, frost crystallises
 * and falls, storm forks, gravity collapses inward, time drifts slowly,
 * motion streaks along the hit, void implodes.
 * Colours are linear HDR (values above 1 bloom).
 */
export const ELEMENT_STYLE = Object.freeze({
  fire: { core: [4, 1.4, 0.3], glow: [2.2, 0.55, 0.08], dark: [0.2, 0.05, 0.02], label: 'Fire' },
  frost: { core: [2.2, 3.2, 4.2], glow: [0.55, 1.1, 1.9], dark: [0.6, 0.75, 0.9], label: 'Frost' },
  storm: { core: [2.6, 3.2, 5], glow: [0.6, 0.9, 2.6], dark: [0.1, 0.12, 0.2], label: 'Lightning' },
  water: { core: [1.2, 2.2, 3], glow: [0.2, 0.6, 1.2], dark: [0.15, 0.3, 0.42], label: 'Water' },
  earth: { core: [2, 1.4, 0.8], glow: [0.7, 0.45, 0.22], dark: [0.32, 0.25, 0.18], label: 'Earth' },
  crystal: { core: [2.6, 2.2, 4.4], glow: [0.9, 0.7, 2.2], dark: [0.4, 0.4, 0.6], label: 'Crystal' },
  wind: { core: [2.2, 2.8, 2.6], glow: [0.6, 0.9, 0.8], dark: [0.6, 0.7, 0.7], label: 'Wind' },
  sound: { core: [2.6, 2.4, 3.4], glow: [0.9, 0.8, 1.6], dark: [0.4, 0.4, 0.5], label: 'Sound' },
  nature: { core: [1.4, 3, 0.8], glow: [0.4, 1.1, 0.2], dark: [0.12, 0.26, 0.06], label: 'Nature' },
  poison: { core: [1.6, 3.4, 0.5], glow: [0.4, 1.2, 0.1], dark: [0.16, 0.3, 0.05], label: 'Poison' },
  light: { core: [5, 4.4, 3], glow: [2, 1.6, 0.9], dark: [0.9, 0.85, 0.7], label: 'Light' },
  holy: { core: [4.4, 3.6, 1.8], glow: [1.8, 1.3, 0.5], dark: [0.9, 0.8, 0.5], label: 'Holy' },
  cosmic: { core: [3.2, 1.6, 4.6], glow: [1.2, 0.4, 2], dark: [0.1, 0.05, 0.2], label: 'Cosmic' },
  gravity: { core: [1.8, 1.2, 3.4], glow: [0.5, 0.25, 1.2], dark: [0.04, 0.02, 0.08], label: 'Gravity' },
  shadow: { core: [1.4, 0.6, 2.2], glow: [0.4, 0.12, 0.7], dark: [0.02, 0.01, 0.03], label: 'Shadow' },
  void: { core: [2.2, 0.8, 3.4], glow: [0.6, 0.15, 1.1], dark: [0.0, 0.0, 0.0], label: 'Void' },
  blood: { core: [3.2, 0.25, 0.3], glow: [1.2, 0.05, 0.06], dark: [0.22, 0.0, 0.01], label: 'Blood' },
  arcane: { core: [2.8, 1.4, 4.2], glow: [1, 0.4, 1.8], dark: [0.2, 0.1, 0.3], label: 'Arcane' },
  illusion: { core: [3.4, 1.6, 3], glow: [0.6, 1.4, 1.6], dark: [0.4, 0.3, 0.45], label: 'Illusion' },
  time: { core: [3.4, 3, 1.6], glow: [1.1, 0.9, 0.4], dark: [0.4, 0.35, 0.2], label: 'Time' },
  motion: { core: [2.8, 3, 3.2], glow: [0.9, 1, 1.1], dark: [0.5, 0.5, 0.55], label: 'Motion' },
  tech: { core: [1, 3.4, 3.8], glow: [0.15, 1.1, 1.4], dark: [0.05, 0.2, 0.25], label: 'Tech' },
  force: { core: [2.6, 2.8, 3.2], glow: [0.8, 0.9, 1.2], dark: [0.5, 0.5, 0.55], label: 'Force' }
});

/** Lay an element's signature on top of a contact. Bounded counts per call. */
export function elementSignature(fx, el, pos, dir, k = 1) {
  const st = ELEMENT_STYLE[el];
  if (!st) return;
  const up = [0, 1, 0];
  const n = (c) => Math.round(c * k);
  switch (el) {
    case 'fire':
      fx.emit({ type: P.FLAME, pos, jitter: 0.08, dir: up, spread: 0.6, speed: [0.6, 1.6], life: [0.35, 0.7], size: [0.1, 0.2], sizeEnd: 0.3, color: [2.2, 0.8, 0.16], colorEnd: [1, 0.25, 0.04], alpha: 0.8, count: n(10), gravity: -2.2, drag: 2 });
      fx.emit({ type: P.EMBER, pos, dir, spread: 1, speed: [1, 4], life: [0.6, 1.4], size: [0.012, 0.025], color: st.core, colorEnd: [1.4, 0.2, 0.02], count: n(22), gravity: -0.6, drag: 1.5, turbulence: 3 });
      fx.light(pos, [1, 0.45, 0.12], 9 * k, 0.5);
      break;
    case 'frost':
      fx.shards({ kind: 'ice', count: n(7), pos, dir, spread: 0.8, speed: [1.5, 3.5], size: [0.025, 0.05], life: [0.8, 1.4] });
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos, jitter: 0.1, dir, spread: 1.2, speed: [0.3, 0.9], life: [0.6, 1.1], size: [0.12, 0.22], sizeEnd: 2.2, color: [0.75, 0.9, 1.05], alpha: 0.5, count: n(8), gravity: 0.4, drag: 2, puff: true });
      fx.emit({ type: P.MOTE, pos, jitter: 0.15, dir: up, spread: 1.5, speed: [0.1, 0.5], life: [0.8, 1.6], size: [0.008, 0.014], color: st.core, count: n(18), gravity: 0.3, drag: 1, turbulence: 1 });
      break;
    case 'storm': {
      fx.emit({ type: P.SPARK, pos, dir, spread: 1.4, speed: [4, 9], life: [0.08, 0.2], size: [0.008, 0.014], stretch: 3, color: st.core, count: n(26), drag: 3 });
      const bolts = [];
      for (let i = 0; i < Math.max(1, n(3)); i++) {
        const b = new S.Bolt({ color: st.glow, width: 0.018, segments: 10, branches: 1 });
        fx.addMesh(b.mesh); bolts.push(b);
      }
      let frame = 0;
      fx.tween(0.18, (u) => {
        frame++;
        bolts.forEach((b, i) => {
          const a = i * 2.1 + frame * 0.7;
          b.set(pos, [pos[0] + Math.cos(a) * 0.5, pos[1] + Math.sin(frame * 1.3 + i) * 0.35, pos[2] + Math.sin(a) * 0.5], fx.camera, { jag: 0.5 });
          b.mat.uniforms.uAlpha.value = (1 - u) * (frame % 2 ? 1 : 0.4);
        });
      }, () => bolts.forEach((b) => fx.removeMesh(b.mesh)));
      fx.light(pos, [0.5, 0.7, 1.4], 14 * k, 0.2);
      break;
    }
    case 'water':
      fx.emit({ blend: 'alpha', type: P.DROP, pos, dir, spread: 1, speed: [2, 5], life: [0.4, 0.8], size: [0.012, 0.024], stretch: 2, color: [0.6, 0.75, 0.85], alpha: 0.9, count: n(28), gravity: 9.8, bounce: 0 });
      fx.emit({ type: P.RING, pos, dir, spread: 0.01, speed: 0, life: 0.35, size: [0.05, 0.05], sizeEnd: 8, color: st.glow, alpha: 0.6, count: 1 });
      break;
    case 'earth':
      fx.shards({ kind: 'rubble', count: n(8), pos, dir: [dir[0], dir[1] + 0.8, dir[2]], spread: 0.7, speed: [1.5, 3.5], size: [0.03, 0.07] });
      fx.emit({ blend: 'alpha', type: P.DUST, pos, jitter: 0.1, dir: up, spread: 1.3, speed: [0.4, 1.4], life: [0.8, 1.5], size: [0.15, 0.3], sizeEnd: 2.4, color: [0.5, 0.42, 0.32], alpha: 0.55, count: n(10), drag: 2.5, gravity: -0.1, puff: true });
      break;
    case 'crystal':
      fx.shards({ kind: 'crystal', count: n(8), pos, dir, spread: 0.9, speed: [2, 5], size: [0.02, 0.05], life: [1, 1.6] });
      fx.emit({ type: P.GLOW, pos, jitter: 0.12, dir, spread: 1.4, speed: [0.5, 2], life: [0.3, 0.7], size: [0.03, 0.06], color: st.core, count: n(14), drag: 3 });
      break;
    case 'wind':
      fx.emit({ type: P.SPARK, pos, jitter: 0.2, dir, spread: 0.5, speed: [5, 9], life: [0.2, 0.4], size: [0.006, 0.01], stretch: 6, color: st.glow, alpha: 0.7, count: n(20), drag: 2, turbulence: 14 });
      fx.emit({ blend: 'alpha', type: P.DUST, pos, jitter: 0.1, dir, spread: 0.9, speed: [2, 4], life: [0.4, 0.8], size: [0.1, 0.2], sizeEnd: 3, color: [0.75, 0.8, 0.8], alpha: 0.25, count: n(6), drag: 3, puff: true });
      break;
    case 'sound':
      for (let i = 0; i < 3; i++) fx.emit({ type: P.RING, pos, dir, spread: 0.001, speed: 0.6, life: 0.4 + i * 0.12, age: -i * 0.07, size: [0.05, 0.05], sizeEnd: 10 + i * 4, color: st.glow, alpha: 0.8, count: 1 });
      fx.wave(pos, 0.01, { speed: 1.8, width: 0.05, life: 0.45 });
      break;
    case 'nature':
      fx.emit({ blend: 'alpha', type: P.SHARD, pos, dir, spread: 1.1, speed: [1, 3], life: [0.9, 1.6], size: [0.025, 0.045], color: [0.25, 0.5, 0.12], alpha: 1, count: n(16), gravity: 1.6, drag: 2.4, spin: 9, turbulence: 4 });
      fx.emit({ type: P.MOTE, pos, jitter: 0.2, dir: up, spread: 1.2, speed: [0.1, 0.5], life: [1, 1.8], size: [0.008, 0.014], color: [1.4, 2.4, 0.5], count: n(16), gravity: -0.2, turbulence: 1.5 });
      break;
    case 'poison':
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos, jitter: 0.12, dir: up, spread: 1.2, speed: [0.2, 0.7], life: [1, 1.8], size: [0.15, 0.28], sizeEnd: 2.4, color: [0.3, 0.55, 0.1], alpha: 0.6, count: n(10), drag: 1.5, gravity: -0.15, puff: true, turbulence: 1 });
      fx.emit({ blend: 'alpha', type: P.DROP, pos, dir, spread: 0.8, speed: [1, 3], life: [0.4, 0.8], size: [0.01, 0.02], stretch: 2, color: [0.4, 0.85, 0.12], count: n(12), gravity: 9.8 });
      break;
    case 'light':
      fx.emit({ type: P.SPARK, pos, dir: up, spread: Math.PI, speed: [3, 6], life: [0.15, 0.3], size: [0.01, 0.016], stretch: 5, color: st.core, count: n(24), drag: 6 });
      fx.flash([1, 0.95, 0.8], 0.12 * k, 12);
      fx.light(pos, [1, 0.95, 0.8], 16 * k, 0.3);
      break;
    case 'holy':
      fx.emit({ type: P.RING, pos: [pos[0], pos[1] + 0.3, pos[2]], dir: up, spread: 0.001, speed: 0, life: 0.6, size: [0.1, 0.1], sizeEnd: 7, color: st.core, alpha: 0.7, count: 1 });
      fx.emit({ type: P.MOTE, pos, jitter: 0.2, dir: up, spread: 0.5, speed: [0.5, 1.4], life: [0.8, 1.4], size: [0.01, 0.02], color: st.core, count: n(22), gravity: -0.8, drag: 1.2 });
      break;
    case 'cosmic':
      fx.emit({ type: P.MOTE, pos, ring: 0.35, dir: up, spread: Math.PI, speed: [0.05, 0.3], life: [0.8, 1.4], size: [0.008, 0.018], color: [3, 2.6, 4.5], count: n(30), turbulence: 2 });
      fx.emit({ type: P.GLOW, pos, dir, spread: 0.8, speed: [0.3, 1], life: [0.3, 0.6], size: [0.08, 0.16], color: st.glow, count: n(6) });
      break;
    case 'gravity':
      // particles born on a shell, pulled into the point
      fx.emit({ type: P.SPARK, pos, ring: 0.55, dir: up, spread: Math.PI, speed: [-3, -2], life: [0.18, 0.26], size: [0.008, 0.012], stretch: 4, color: st.core, count: n(30) });
      fx.emit({ blend: 'alpha', type: P.GLOW, pos, dir: up, spread: 0.1, speed: 0, life: 0.35, size: 0.22, sizeEnd: 0.1, color: [0.02, 0.01, 0.04], alpha: 0.9, count: 1 });
      fx.wave(pos, -0.012, { speed: 1, width: 0.08, life: 0.4 });
      break;
    case 'shadow':
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos, jitter: 0.1, dir, spread: 1.2, speed: [0.4, 1.2], life: [0.6, 1.1], size: [0.14, 0.26], sizeEnd: 2, color: [0.02, 0.015, 0.03], alpha: 0.85, count: n(12), drag: 2.4, puff: true, turbulence: 2 });
      fx.emit({ type: P.SPARK, pos, dir, spread: 1, speed: [2, 4], life: [0.15, 0.3], size: [0.006, 0.01], stretch: 3, color: st.core, count: n(14), drag: 4 });
      break;
    case 'void': {
      const r = S.ring({ color: st.core, width: 0.08, noise: 0.8 });
      r.position.set(...pos); r.lookAt(fx.camera.position); r.scale.setScalar(0.6 * k);
      fx.timed(r, 0.4, (m, u) => { m.material.uniforms.uU.value = 1 - u; m.material.uniforms.uAlpha.value = Math.min(1, u * 8); });
      fx.emit({ blend: 'alpha', type: P.GLOW, pos, dir: up, spread: 0.1, speed: 0, life: 0.4, size: 0.3 * k, sizeEnd: 0.02, color: [0, 0, 0], alpha: 1, count: 1 });
      fx.wave(pos, -0.02, { speed: 1.2, width: 0.07, life: 0.4 });
      break;
    }
    case 'blood':
      fx.emit({ blend: 'alpha', type: P.DROP, pos, dir, spread: 0.7, speed: [1.5, 4.5], life: [0.4, 0.9], size: [0.01, 0.022], stretch: 2.5, color: [0.3, 0.01, 0.02], alpha: 1, count: n(26), gravity: 9.8, bounce: 0 });
      fx.emit({ type: P.GLOW, pos, dir, spread: 0.6, speed: [0.5, 1.5], life: [0.2, 0.4], size: [0.04, 0.08], color: st.glow, count: n(6) });
      break;
    case 'arcane':
      fx.emit({ type: P.RING, pos, dir, spread: 0.001, speed: 0, life: 0.5, size: [0.06, 0.06], sizeEnd: 6, color: st.core, alpha: 0.9, count: 1 });
      fx.emit({ type: P.MOTE, pos, ring: 0.25, dir: up, spread: Math.PI, speed: [0.3, 0.9], life: [0.6, 1.2], size: [0.01, 0.018], color: st.core, count: n(22), drag: 1.5, turbulence: 3 });
      break;
    case 'illusion':
      // split-channel afterimages: the same burst three times, offset in hue and place
      for (const [c, off] of [[[3, 0.6, 1.6], -0.06], [[0.6, 2.4, 2.6], 0.06], [[2, 2, 2], 0]]) fx.emit({ type: P.GLOW, pos: [pos[0] + off, pos[1], pos[2] - off], dir, spread: 1.2, speed: [0.6, 1.6], life: [0.25, 0.5], size: [0.04, 0.07], color: c, count: n(8), drag: 3 });
      fx.chroma(0.008 * k);
      break;
    case 'time':
      fx.emit({ type: P.RING, pos, dir, spread: 0.001, speed: 0, life: 0.9, size: [0.08, 0.08], sizeEnd: 5, color: st.core, alpha: 0.7, count: 1 });
      fx.emit({ type: P.MOTE, pos, jitter: 0.25, dir: up, spread: Math.PI, speed: [0.02, 0.12], life: [1.6, 2.4], size: [0.01, 0.016], color: st.core, count: n(24), drag: 0.5 });
      break;
    case 'motion':
      fx.emit({ type: P.SPARK, pos, jitter: 0.12, dir, spread: 0.12, speed: [7, 12], life: [0.12, 0.25], size: [0.006, 0.01], stretch: 8, color: st.glow, alpha: 0.8, count: n(22), drag: 3 });
      break;
    case 'tech':
      fx.emit({ type: P.SHARD, pos, dir, spread: 1.2, speed: [1.5, 4], life: [0.3, 0.7], size: [0.012, 0.022], color: st.core, count: n(18), drag: 3, spin: 12 });
      fx.emit({ type: P.RING, pos, dir: up, spread: 0.001, speed: 0, life: 0.3, size: [0.05, 0.05], sizeEnd: 7, color: st.glow, alpha: 0.9, count: 1 });
      break;
    default: break;
  }
}

export { D };
