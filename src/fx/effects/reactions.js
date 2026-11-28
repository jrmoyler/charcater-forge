import { THREE, P, D, ringAt, feet, chest, yawOf, norm } from './common.js';

/**
 * character-reactions: the body motion itself is the host's reaction curve
 * (lean, slide, launch, fall) applied to the rig. These effects add what the
 * ground and the body say about it: the flinch flash, the skid the feet cut,
 * the dust a fall throws up, the air a launch displaces.
 */
const skid = (fx, s, dt, { amount = 1, color = [0.5, 0.45, 0.38] } = {}) => {
  const p = feet(fx, s.id);
  const moved = s.last ? Math.hypot(p[0] - s.last[0], p[2] - s.last[2]) : 0;
  s.last = p;
  if (moved < 0.002) return;
  const surf = fx.view.host.surface.sample(p[0], p[2]);
  const c = surf.material === 'snow' ? [0.85, 0.9, 0.96] : surf.material === 'water' ? [0.55, 0.62, 0.68] : color;
  fx.emit({ blend: 'alpha', type: P.DUST, pos: p, jitter: 0.08, dir: [-s.dir[0], 0.6, -s.dir[2]], spread: 0.6, speed: [0.3, 1.2], life: [0.5, 1], size: [0.06, 0.14], sizeEnd: 2.4, color: c, alpha: 0.5 * amount, count: Math.ceil(moved * 60 * amount), drag: 3, puff: true });
  if (s.gouge && moved > 0.01 && Math.random() < 0.4) fx.decal({ type: D.GOUGE, pos: p, size: 0.25, sizeZ: 0.08, rot: yawOf(s.dir) + Math.PI / 2, life: 6 });
};

const reaction = ({ flash = 0.5, gouge = false, dust = 1, onStart, onUpdate } = {}) => ({
  start(fx, c) {
    const id = c.fighterId;
    const f = fx.hostFighter(id);
    fx.fighter(id)?.hitFlash(flash);
    const s = { id, dir: f?.reaction?.dir ?? norm(c.dir), gouge, last: null };
    onStart?.(fx, c, s);
    return s;
  },
  update(fx, s, t, ph, u, dt) { if (dust) skid(fx, s, dt, { amount: dust }); onUpdate?.(fx, s, t, ph, u, dt); }
});

export default {
  'fx:character-reactions/light-stagger': reaction({ flash: 0.45, dust: 0.6 }),
  'fx:character-reactions/heavy-stagger': reaction({ flash: 0.9, gouge: true, dust: 1.2, onStart(fx, c, s) { ringAt(fx, feet(fx, s.id), { color: [1, 0.9, 0.8], radius: 0.7, dur: 0.3, width: 0.05 }); } }),
  'fx:character-reactions/knockback': reaction({
    flash: 1, gouge: true, dust: 1.6,
    onStart(fx, c, s) {
      const p = chest(fx, s.id);
      ringAt(fx, p, { color: [1.6, 2.2, 3], radius: 0.8, dur: 0.25, width: 0.08, normal: s.dir });
      fx.wave(p, 0.018, { speed: 1.6, width: 0.05, life: 0.35 });
      fx.emit({ type: P.SPARK, pos: p, dir: s.dir, spread: 0.35, speed: [5, 9], life: [0.12, 0.25], size: [0.005, 0.008], stretch: 7, color: [1.6, 2.2, 2.8], count: 24, drag: 2 });
    }
  }),
  'fx:character-reactions/knockdown': reaction({
    flash: 1, gouge: true, dust: 1,
    onUpdate(fx, s, t) {
      // the body meets the floor ~10 ticks in: a broad dust slap where the shoulders land
      if (!s.landed && t > 0.33) {
        s.landed = true;
        const p = feet(fx, s.id);
        const at = [p[0] + s.dir[0] * 0.9, 0.05, p[2] + s.dir[2] * 0.9];
        fx.emit({ blend: 'alpha', type: P.DUST, pos: at, ring: 0.3, ringY: 0, dir: [0, 0.3, 0], spread: Math.PI, flatten: 0.2, speed: [1, 2.2], life: [0.9, 1.6], size: [0.14, 0.28], sizeEnd: 2.4, color: [0.5, 0.46, 0.4], alpha: 0.6, count: 24, drag: 2.6, puff: true });
        fx.shake([0, -1, 0], 0.025, { freq: 14, decay: 8 });
      }
    }
  }),
  'fx:character-reactions/air-juggle': reaction({
    flash: 1, dust: 0,
    onStart(fx, c, s) {
      // the launch: an upward column of displaced air and a ground ring under the body
      const p = feet(fx, s.id);
      ringAt(fx, p, { color: [1.6, 2, 2.6], radius: 1.1, dur: 0.35, width: 0.05 });
      fx.emit({ type: P.SPARK, pos: p, ring: 0.3, ringY: 0, dir: [0, 1, 0], spread: 0.15, speed: [5, 9], life: [0.18, 0.32], size: [0.005, 0.008], stretch: 8, color: [1.6, 2, 2.6], count: 30, drag: 3 });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: p, ring: 0.2, ringY: 0, dir: [0, 0.2, 0], spread: Math.PI, flatten: 0.2, speed: [1.5, 3], life: [0.7, 1.2], size: [0.12, 0.22], sizeEnd: 2.4, color: [0.5, 0.46, 0.4], alpha: 0.5, count: 18, drag: 3, puff: true });
    },
    onUpdate(fx, s, t) {
      // afterimage cores at the hips while airborne
      const v = fx.fighter(s.id);
      if (!v || t > 0.9) return;
      const h = v.bones.hips.getWorldPosition(new THREE.Vector3());
      if (h.y > 1.2) fx.emit({ type: P.GLOW, pos: h.toArray(), dir: [0, 1, 0], spread: 0.1, speed: 0, life: 0.2, size: 0.2, sizeEnd: 0.5, color: [0.6, 0.9, 1.4], alpha: 0.35, count: 1 });
    }
  }),
  'fx:character-reactions/recovery': reaction({
    flash: 0, dust: 0,
    onStart(fx, c, s) {
      const p = feet(fx, s.id);
      // braced get-up: grit brushed off, the visor comes back to full
      fx.emit({ blend: 'alpha', type: P.DUST, pos: [p[0], 0.5, p[2]], jitter: 0.25, dir: [0, -1, 0], spread: 1, speed: [0.2, 0.8], life: [0.8, 1.4], size: [0.04, 0.08], sizeEnd: 2, color: [0.5, 0.46, 0.4], alpha: 0.45, count: 18, gravity: 1.2, drag: 2, puff: true });
      ringAt(fx, p, { color: [0.9, 1.2, 1.6], radius: 0.8, dur: 0.4, width: 0.04 });
      const v = fx.fighter(s.id);
      if (v) fx.tween(0.5, (u) => { for (const m of v.materials) if (/visor/i.test(m.name)) m.emissiveIntensity = m.userData.baseEmissiveIntensity * (0.3 + u * 1.2); }, () => { for (const m of v.materials) if (/visor/i.test(m.name)) m.emissiveIntensity = m.userData.baseEmissiveIntensity; });
      fx.sound('step', { pos: p, energy: 1.2 });
    }
  })
};
