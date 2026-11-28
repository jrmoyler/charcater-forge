import { THREE, P, D, flareAt, ringAt, norm, spray, chest } from './common.js';

/**
 * destruction: props break along their own structure — the pillar falls apart
 * in drums and wedges, the geode in prisms, the wall in courses of block —
 * and they leave something behind (rubble, a crater, char, a scorch that is
 * also written into the Biome Triad surface).
 */
function pillarChunks(prop, n = 18) {
  const pts = [];
  const h = prop.height ?? 2.4, r = prop.radius ?? 0.34;
  for (let i = 0; i < n; i++) {
    const a = (i % 6) / 6 * Math.PI * 2, y = (Math.floor(i / 6) + 0.5) / Math.ceil(n / 6) * h;
    pts.push([prop.position[0] + Math.cos(a) * r * 0.55, y, prop.position[2] + Math.sin(a) * r * 0.55]);
  }
  return pts;
}

export default {
  'fx:destruction/stone-fracture': {
    start(fx, c) {
      if (c.small || !c.targetId) {
        // a heavy blow into the stone floor: a crater, thrown chips, settling grit
        const p = [c.position[0], 0.02, c.position[2]];
        fx.decal({ type: D.CRACK, pos: p, size: 1.9, rot: Math.random() * 6, life: 12 });
        fx.shards({ kind: 'stone', count: 12, pos: p, dir: [0, 1, 0], spread: 0.6, speed: [2, 4.5], size: [0.02, 0.05] });
        fx.emit({ blend: 'alpha', type: P.DUST, pos: p, jitter: 0.15, dir: [0, 1, 0], spread: 1.2, speed: [0.5, 2], life: [1, 1.8], size: [0.15, 0.3], sizeEnd: 3, color: [0.5, 0.48, 0.44], alpha: 0.6, count: 18, drag: 2.5, puff: true });
        return { finished: true };
      }
      const prop = fx.view.host.props.get(c.targetId);
      fx.view.propView(c.targetId)?.break();
      const pts = pillarChunks(prop);
      const d = norm([c.dir[0], 0.25, c.dir[2]]);
      fx.shards({ kind: 'stone', count: 18, positions: pts, dir: d, spread: 0.55, speed: [1.2, 4], size: [0.07, 0.13], life: [3, 3.8], spin: 4, bounce: 0.18 });
      fx.shards({ kind: 'rubble', count: 30, positions: pts, dir: d, spread: 0.9, speed: [1.5, 5], size: [0.03, 0.08], life: [2.4, 3.4] });
      fx.emit({ blend: 'alpha', type: P.DUST, positions: pts, jitter: 0.15, dir: [0, 1, 0], spread: 1.4, speed: [0.3, 1.6], life: [1.8, 3], size: [0.25, 0.45], sizeEnd: 3, color: [0.55, 0.52, 0.48], alpha: 0.6, count: 36, drag: 2, gravity: 0.2, puff: true, turbulence: 0.8 });
      fx.decal({ type: D.CRACK, pos: prop.position, size: 2.2, rot: 0.7, life: 14 });
      fx.wave(c.position, 0.016, { speed: 1.1, width: 0.07, life: 0.55 });
      fx.sound('crumble', { pos: prop.position });
      return { prop, t2: false };
    },
    update(fx, s, t) {
      // the settling: a second, low dust roll when the drums land
      if (!s.t2 && t > 0.55 && s.prop) { s.t2 = true; fx.emit({ blend: 'alpha', type: P.DUST, pos: [s.prop.position[0], 0.1, s.prop.position[2]], ring: 0.5, ringY: 0, dir: [0, 0.2, 0], spread: Math.PI, flatten: 0.15, speed: [1.2, 2.4], life: [1.2, 2], size: [0.2, 0.35], sizeEnd: 2.6, color: [0.52, 0.49, 0.45], alpha: 0.5, count: 26, drag: 2.2, puff: true }); fx.sound('blunt-stone', { pos: s.prop.position, energy: 0.7 }); }
    }
  },
  'fx:destruction/crystal-shatter': {
    start(fx, c) {
      const prop = fx.view.host.props.get(c.targetId);
      const pv = fx.view.propView(c.targetId);
      pv?.break();
      const base = prop?.position ?? c.position;
      const pts = Array.from({ length: 12 }, (_, i) => [base[0] + Math.cos(i) * 0.18, 0.3 + (i % 4) * 0.3, base[2] + Math.sin(i) * 0.18]);
      fx.shards({ kind: 'crystal', count: 26, positions: pts, dir: norm([c.dir[0], 0.5, c.dir[2]]), spread: 0.9, speed: [2, 6], size: [0.04, 0.11], life: [1.8, 2.6], spin: 14, bounce: 0.3 });
      fx.emit({ type: P.GLOW, positions: pts, dir: [0, 1, 0], spread: Math.PI, speed: [0.5, 2.5], life: [0.4, 1], size: [0.02, 0.05], color: [2.2, 2.6, 4.4], count: 50, drag: 2.5 });
      fx.emit({ type: P.SPARK, pos: c.position, dir: spray(c), spread: 1.2, speed: [4, 9], life: [0.1, 0.3], size: [0.005, 0.009], stretch: 5, color: [3, 3.4, 5], count: 40, drag: 2 });
      flareAt(fx, c.position, { color: [3, 3.4, 5], size: 1.1, dur: 0.14, spikes: 6, sharp: 50 });
      fx.wave(c.position, 0.02, { speed: 1.7, width: 0.04, life: 0.45 });
      fx.light(c.position, [0.6, 0.75, 1.2], 30, 0.5, 6);
      fx.sound('shatter', { pos: c.position });
      return {};
    }
  },
  'fx:destruction/charred-wood': {
    start(fx, c) {
      const pv = fx.view.propView(c.targetId);
      fx.sound('fire-whoomp', { pos: c.position });
      const loopId = `char:${c.eventId}`;
      fx.audio?.loop(loopId, { pos: c.position, element: 'fire' });
      return { pv, p: c.position, prop: fx.view.host.props.get(c.targetId), loopId };
    },
    update(fx, s, t, ph, u, dt) {
      // the post chars from the strike outward; smoke and embers lift off it while it smoulders
      const k = Math.min(1, t / 0.6);
      s.pv?.setChar(k, t);
      const h = s.prop?.height ?? 1.9;
      const top = [s.prop?.position[0] ?? s.p[0], 0.2 + Math.random() * h, s.prop?.position[2] ?? s.p[2]];
      const fade = ph === 'decay' ? 1 - u : ph === 'cleanup' ? 0 : 1;
      if (Math.random() < 0.7 * fade) fx.emit({ type: P.FLAME, pos: top, jitter: 0.05, dir: [0, 1, 0], spread: 0.3, speed: [0.3, 0.9], life: [0.3, 0.6], size: [0.06, 0.12], sizeEnd: 0.3, color: [3.4, 1.2, 0.25], count: 1, gravity: -2 });
      if (Math.random() < 0.5 * fade) fx.emit({ blend: 'alpha', type: P.SMOKE, pos: top, dir: [0, 1, 0], spread: 0.3, speed: [0.3, 0.7], life: [1.6, 2.6], size: [0.08, 0.14], sizeEnd: 5, color: [0.16, 0.15, 0.14], alpha: 0.5, count: 1, gravity: -0.4, turbulence: 0.6, puff: true });
      if (Math.random() < 0.4 * fade) fx.emit({ type: P.EMBER, pos: top, dir: [0, 1, 0], spread: 0.8, speed: [0.3, 1.2], life: [0.8, 1.6], size: [0.006, 0.01], color: [3, 1, 0.2], colorEnd: [0.6, 0.1, 0], count: 1, gravity: -0.5, turbulence: 2 });
      fx.light([top[0], 1, top[2]], [1, 0.45, 0.12], 5 * fade * (0.8 + 0.4 * Math.sin(t * 20)), 0.05, 4);
    },
    end(fx, s) { fx.audio?.stop(s.loopId); }
  },
  'fx:destruction/armor-break': {
    start(fx, c) {
      const v = fx.fighter(c.targetId);
      v?.hitFlash(1.2);
      const p = chest(fx, c.targetId);
      const d = norm([c.dir[0], 0.4, c.dir[2]]);
      fx.shards({ kind: 'plate', count: 9, pos: p, dir: d, spread: 0.8, speed: [2, 5], size: [0.05, 0.1], life: [2.2, 3], spin: 16, bounce: 0.35 });
      fx.emit({ type: P.SPARK, pos: p, dir: d, spread: 1.1, speed: [3, 8], life: [0.2, 0.45], size: [0.006, 0.01], stretch: 4, color: [5, 3.4, 1.6], colorEnd: [1, 0.3, 0.05], count: 50, gravity: 9.8, bounce: 0.3 });
      flareAt(fx, p, { color: [4, 3.4, 2.6], size: 0.8, dur: 0.1, spikes: 6 });
      ringAt(fx, p, { color: [2, 1.8, 1.4], radius: 0.5, dur: 0.2, width: 0.1, normal: d });
      // the visor flickers as the armor fails
      if (v) fx.tween(0.6, (u) => { for (const m of v.materials) if (/visor/i.test(m.name)) m.emissiveIntensity = (Math.sin(u * 60) > 0 ? 0.3 : 2.4); }, () => { for (const m of v.materials) if (/visor/i.test(m.name)) m.emissiveIntensity = m.userData.baseEmissiveIntensity; });
      fx.sound('armor-break', { pos: p });
      return {};
    }
  },
  'fx:destruction/structural-debris': {
    start(fx, c) {
      const prop = fx.view.host.props.get(c.targetId);
      fx.view.propView(c.targetId)?.break();
      return { prop, d: norm([c.dir[0], 0, c.dir[2]]), next: 0, i: 0 };
    },
    update(fx, s, t) {
      // the wall comes down course by course, top first, a beat apart
      if (!s.prop || s.i >= 6 || t < s.next) return;
      const y = (s.prop.height ?? 2.6) * (1 - s.i / 6);
      const p = s.prop.position;
      const pts = Array.from({ length: 5 }, (_, k) => [p[0] + (k - 2) * 0.32, y, p[2] + (Math.random() - 0.5) * 0.15]);
      fx.shards({ kind: 'brick', count: 6, positions: pts, dir: [s.d[0], 0.3, s.d[2]], spread: 0.4, speed: [0.6, 2.2], size: [0.13, 0.17], life: [3.2, 4], spin: 3, bounce: 0.15 });
      fx.emit({ blend: 'alpha', type: P.DUST, positions: pts, jitter: 0.12, dir: [0, -1, 0], spread: 1.2, speed: [0.2, 0.8], life: [1.6, 2.6], size: [0.22, 0.38], sizeEnd: 2.6, color: [0.55, 0.51, 0.46], alpha: 0.5, count: 10, drag: 2, puff: true });
      if (s.i === 5) {
        fx.emit({ blend: 'alpha', type: P.DUST, pos: [p[0], 0.15, p[2]], ring: 0.6, ringY: 0, dir: [0, 0.1, 0], spread: Math.PI, flatten: 0.1, speed: [2, 3.5], life: [1.6, 2.6], size: [0.25, 0.4], sizeEnd: 2.4, color: [0.52, 0.49, 0.45], alpha: 0.55, count: 34, drag: 1.8, puff: true });
        fx.shake([0, 1, 0], 0.04, { freq: 12, decay: 5 });
        fx.decal({ type: D.CRACK, pos: p, size: 2.6, life: 14 });
      }
      fx.sound(s.i % 2 ? 'blunt-stone' : 'crumble', { pos: [p[0], y, p[2]], energy: 0.8 });
      s.i++; s.next = t + 0.16;
    }
  },
  'fx:destruction/scorch-decal': {
    start(fx, c) {
      const r = c.radius ?? 1.6;
      fx.decal({ type: D.SCORCH, pos: c.position, size: r * 2.3, rot: Math.random() * 6, life: 10, params: [0.35, 1], grow: 0.15 });
      fx.emit({ type: P.FLAME, pos: c.position, ring: r * 0.6, ringY: 0, dir: [0, 1, 0], spread: 0.4, speed: [0.5, 1.5], life: [0.4, 0.9], size: [0.14, 0.3], sizeEnd: 0.4, color: [4, 1.5, 0.3], count: 40, gravity: -2.5 });
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos: c.position, ring: r * 0.5, ringY: 0, dir: [0, 1, 0], spread: 0.5, speed: [0.4, 1], life: [2, 3.4], size: [0.25, 0.4], sizeEnd: 4, color: [0.12, 0.11, 0.1], alpha: 0.55, count: 18, gravity: -0.4, turbulence: 0.6, puff: true });
      fx.wave(c.position, 0.012, { speed: 1, width: 0.08, life: 0.6 });
      fx.light([c.position[0], 0.6, c.position[2]], [1, 0.45, 0.12], 30, 1.2, 8);
      fx.sound('fire-whoomp', { pos: c.position });
      return { p: c.position, r };
    },
    update(fx, s, t, ph, u) {
      if (ph === 'onset' || ph === 'impact' || (ph === 'decay' && u < 0.4)) {
        // heat shimmer off the burnt patch while it is still hot
        if (Math.random() < 0.15) fx.wave([s.p[0] + (Math.random() - 0.5) * s.r, 0.5, s.p[2] + (Math.random() - 0.5) * s.r], 0.003, { speed: 0.6, width: 0.1, life: 0.6 });
        if (Math.random() < 0.6) fx.emit({ type: P.EMBER, pos: [s.p[0] + (Math.random() - 0.5) * s.r * 1.4, 0.05, s.p[2] + (Math.random() - 0.5) * s.r * 1.4], dir: [0, 1, 0], spread: 0.6, speed: [0.3, 1], life: [0.8, 1.6], size: [0.006, 0.01], color: [3, 1, 0.2], colorEnd: [0.5, 0.08, 0], count: 1, gravity: -0.6, turbulence: 2 });
      }
    }
  }
};
export { THREE };
