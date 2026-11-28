import { P, ringAt, norm, tint, glowTint } from './common.js';
import { poseAt } from '../../combat/core/rig.js';
import { MOVES } from '../../combat/core/moves.js';

/**
 * weapon-trails: a ribbon of the edge the host actually swept. Each weapon
 * family has its own read: a steel arc, a heavy smouldering cleave, a
 * needle-thin dagger streak, a pierce cone, a whip tip that cracks, and a
 * kinetic fist that leaves after-images and a pressure ring.
 */
const swingTrail = (style) => ({
  start(fx, c) {
    const f = fx.hostFighter(c.fighterId);
    if (!f?.action) return { finished: true };
    const el = f.action.imbue;
    const st = { ...style, core: tint(fx, el, style.core), edge: glowTint(fx, el, style.edge) };
    const m = MOVES[f.action.move];
    const v = fx.fighter(c.fighterId);
    const extra = style.chain ? { chain: () => { const pts = v?.weapon?.userData.chainWorld; const p = pts?.[pts.length - 1]; return p ? [p.x, p.y, p.z] : poseAt(f, fx.renderTick()).tip; } } : {};
    fx.trails.swing(f, f.action.swingId, st, () => fx.renderTick(), extra);
    fx.sound('whoosh', { pos: poseAt(f, fx.renderTick()).tip, energy: style.whoosh ?? 1, dur: (m.active / 30) * 2.2 });
    return { f, swingId: f.action.swingId, m, el, v };
  },
  update(fx, s, t) {
    if (s.finished) return;
    style.during?.(fx, s, t);
  }
});

export default {
  'fx:weapon-trails/blade-sweep': swingTrail({ core: [2.2, 2.4, 2.9], edge: [0.12, 0.18, 0.38], window: 4.5, fade: 1.7, baseFrac: 0.25, streak: 0.6, opacity: 0.8 }),
  'fx:weapon-trails/greatblade-arc': swingTrail({
    core: [2.4, 1.6, 0.95], edge: [0.35, 0.12, 0.04], window: 6, fade: 1.8, baseFrac: 0.4, streak: 0.9, opacity: 0.5, whoosh: 0.6, tailTicks: 2,
    during(fx, s, t) {
      // heat shimmer and grit thrown off the heavy edge
      if (!s.f.action || s.f.action.swingId !== s.swingId) return;
      const p = poseAt(s.f, fx.renderTick());
      const rel = fx.renderTick() - s.f.action.startTick - s.m.windup;
      if (rel > 0 && rel < s.m.active) fx.emit({ type: P.EMBER, pos: p.tip, dir: p.dir, spread: 1.2, speed: [0.2, 0.8], life: [0.3, 0.6], size: [0.008, 0.012], color: [3, 1.4, 0.4], colorEnd: [0.6, 0.1, 0], count: 2, drag: 2, gravity: 1 });
      if (!s.waved && rel > s.m.active * 0.5) { s.waved = true; fx.wave(p.tip, 0.006, { speed: 1, width: 0.08, life: 0.35 }); }
    }
  }),
  'fx:weapon-trails/dagger-streak': swingTrail({
    core: [3, 3.4, 3.8], edge: [0.3, 0.5, 0.8], window: 3, fade: 2.4, baseFrac: 0.62, streak: 0.2, opacity: 1, whoosh: 1.6, tailTicks: 0.8,
    during(fx, s) {
      if (!s.f.action || s.f.action.swingId !== s.swingId || s.glint) return;
      const rel = fx.renderTick() - s.f.action.startTick - s.m.windup;
      if (rel > 1) { s.glint = true; const p = poseAt(s.f, fx.renderTick()); fx.emit({ type: P.GLOW, pos: p.tip, dir: p.dir, spread: 0.1, speed: 0, life: 0.08, size: 0.08, color: [4, 4.4, 5], count: 1 }); }
    }
  }),
  'fx:weapon-trails/polearm-thrust': swingTrail({
    core: [2.8, 3, 3.3], edge: [0.25, 0.35, 0.55], window: 4, fade: 1.8, baseFrac: 0.74, streak: 0.4, opacity: 0.9, whoosh: 1.2,
    during(fx, s) {
      if (!s.f.action || s.f.action.swingId !== s.swingId) return;
      const rel = fx.renderTick() - s.f.action.startTick - s.m.windup;
      if (rel > 1.5 && !s.cone) {
        // the pierce drives air ahead of the point: stacked pressure rings along the line
        s.cone = true;
        const p = poseAt(s.f, fx.renderTick());
        for (let i = 0; i < 3; i++) ringAt(fx, [p.tip[0] + p.dir[0] * i * 0.18, p.tip[1] + p.dir[1] * i * 0.18, p.tip[2] + p.dir[2] * i * 0.18], { color: [1.4, 1.5, 1.8], radius: 0.12 + i * 0.07, dur: 0.18 + i * 0.05, width: 0.12, normal: p.dir, noise: 0.6 });
        fx.emit({ type: P.SPARK, pos: p.tip, dir: p.dir, spread: 0.08, speed: [6, 10], life: [0.08, 0.16], size: [0.004, 0.007], stretch: 7, color: [2, 2.2, 2.6], count: 12 });
      }
    }
  }),
  'fx:weapon-trails/whip-ribbon': swingTrail({
    core: [3.4, 2.2, 1.6], edge: [0.6, 0.18, 0.08], window: 6, fade: 1.3, baseFrac: 0.82, streak: 0.9, opacity: 0.85, chain: true, whoosh: 0.9,
    during(fx, s) {
      if (!s.f.action || s.f.action.swingId !== s.swingId || s.cracked) return;
      const rel = fx.renderTick() - s.f.action.startTick - s.m.windup;
      if (rel > s.m.active * 0.55) {
        // the tip goes supersonic: a crack, a tiny shock cone and a flash at the tip
        s.cracked = true;
        const pts = s.v?.weapon?.userData.chainWorld;
        const p = pts ? [pts[pts.length - 1].x, pts[pts.length - 1].y, pts[pts.length - 1].z] : poseAt(s.f, fx.renderTick()).tip;
        ringAt(fx, p, { color: [2.4, 2.2, 2], radius: 0.3, dur: 0.12, width: 0.1, normal: fx.camera.position.clone().sub({ x: p[0], y: p[1], z: p[2] }).normalize().toArray() });
        fx.emit({ type: P.SPARK, pos: p, dir: [0, 1, 0], spread: Math.PI, speed: [3, 6], life: [0.05, 0.12], size: [0.004, 0.006], stretch: 4, color: [3, 2.6, 2], count: 16 });
        fx.wave(p, 0.008, { speed: 2.2, width: 0.03, life: 0.2 });
        fx.sound('zap', { pos: p, energy: 0.5 });
      }
    }
  }),
  'fx:weapon-trails/kinetic-trail': swingTrail({
    core: [1.6, 2.8, 3.6], edge: [0.12, 0.4, 0.8], window: 5, fade: 1.4, baseFrac: 0, streak: 0.7, opacity: 0.7, whoosh: 0.8,
    during(fx, s) {
      if (!s.f.action || s.f.action.swingId !== s.swingId) return;
      const tick = fx.renderTick();
      const rel = tick - s.f.action.startTick - s.m.windup;
      const p = poseAt(s.f, tick);
      if (rel > -1 && rel < s.m.active + 1) {
        // after-images of the fist: bright cores left along the path
        fx.emit({ type: P.GLOW, pos: p.hand, dir: [0, 1, 0], spread: 0.1, speed: 0, life: 0.16, size: 0.09, sizeEnd: 0.4, color: [0.8, 1.6, 2.4], alpha: 0.7, count: 1 });
        fx.emit({ type: P.SPARK, pos: p.hand, dir: norm([-p.dir[0], -p.dir[1], -p.dir[2]]), spread: 0.4, speed: [2, 4], life: [0.1, 0.2], size: [0.004, 0.007], stretch: 5, color: [1.4, 2.4, 3], count: 2, drag: 4 });
      }
      if (rel > s.m.active * 0.6 && !s.ring) {
        s.ring = true;
        ringAt(fx, p.hand, { color: [1.6, 2.4, 3.2], radius: 0.55, dur: 0.22, width: 0.09, normal: p.dir });
        fx.wave(p.hand, 0.014, { speed: 1.8, width: 0.05, life: 0.3 });
      }
    }
  })
};
