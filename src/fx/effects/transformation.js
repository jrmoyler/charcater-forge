import { THREE, P, D, S, flareAt, ringAt, feet, chest } from './common.js';

/**
 * transformation: stance, armour call, weapon summon, instability. Each one
 * is written onto the body itself through a skinned shell that rides the
 * fighter's skeleton, so the aura bends with the arms and the armour front
 * sweeps up the real silhouette.
 */
const styleOf = (fx, el) => fx.style(el ?? 'arcane');

export default {
  'fx:transformation/stance-start': {
    start(fx, c) {
      const st = styleOf(fx, c.element);
      const v = fx.fighter(c.fighterId);
      const p = feet(fx, c.fighterId);
      fx.decal({ type: D.SIGIL, pos: p, size: 2.2, life: 1.2, color: st.core, params: [1, 1] });
      const col = fx.timed(S.column({ color: st.glow, height: 2.6, radius: 0.55 }), 0.9, (m, u) => { m.material.uniforms.uAlpha.value = Math.sin(Math.PI * u) * 0.45; m.material.uniforms.uTime.value = u * 2; m.scale.set(1 - u * 0.4, 0.6 + u * 0.5, 1 - u * 0.4); });
      col.position.set(p[0], 0, p[2]);
      fx.emit({ type: P.MOTE, pos: [p[0], 0.1, p[2]], ring: 1.1, ringY: 0, dir: [0, 1, 0], spread: 0.2, speed: [-1.2, -0.6], life: [0.5, 0.7], size: [0.012, 0.02], color: st.core, count: 60 });
      const aura = v ? S.skinnedShell(v, { color: st.glow, mode: 'aura', inflate: 0.016 }) : null;
      fx.sound('chime', { pos: chest(fx, c.fighterId), element: c.element });
      return { aura, p, el: c.element, id: c.fighterId };
    },
    update(fx, s, t, ph, u) {
      const a = ph === 'anticipation' ? u * 0.3 : ph === 'onset' ? 0.3 + u * 0.7 : ph === 'impact' ? 1 : 1 - u;
      s.aura?.set(0, t, a * 0.5);
      if (ph === 'impact' && !s.burst) { s.burst = true; fx.signature(s.el, chest(fx, s.id), [0, 1, 0], 1.4); ringAt(fx, s.p, { color: styleOf(fx, s.el).core, radius: 1.6, dur: 0.4, width: 0.05 }); fx.flash(styleOf(fx, s.el).glow.map((x) => x * 0.3), 0.1, 10); }
    },
    end(fx, s) { s.aura?.dispose(); }
  },
  'fx:transformation/stance-loop': {
    start(fx, c) {
      const st = styleOf(fx, c.element);
      const v = fx.fighter(c.fighterId);
      const aura = v ? S.skinnedShell(v, { color: st.glow, mode: 'aura', inflate: 0.016 }) : null;
      const sigil = fx.decal({ type: D.SIGIL, pos: feet(fx, c.fighterId), size: 1.8, life: 600, color: st.glow, params: [0.8, 1] });
      const loopId = `stance:${c.fighterId}`;
      fx.audio?.loop(loopId, { pos: chest(fx, c.fighterId), element: c.element });
      return { aura, sigil, id: c.fighterId, el: c.element, st, hold: true, loopId, a: 0 };
    },
    update(fx, s, t, ph, u, dt) {
      const f = fx.hostFighter(s.id);
      const live = !!f?.stance && !f.stance.unstable;
      s.a += ((live ? 1 : 0) - s.a) * Math.min(1, dt * 6);
      s.aura?.set(0, t, s.a * (0.38 + 0.12 * Math.sin(t * 5)));
      const p = feet(fx, s.id);
      if (s.sigil) { s.sigil.mesh.position.set(p[0], 0.01, p[2]); s.sigil.mesh.material.uniforms.uParams.value.x = 0.8 * s.a; }
      // element motes orbit the stance at waist height
      if (live) for (let i = 0; i < 2; i++) { const a = t * 2.2 + i * Math.PI; fx.emit({ type: P.MOTE, pos: [p[0] + Math.cos(a) * 0.55, 0.9 + Math.sin(t * 3 + i) * 0.3, p[2] + Math.sin(a) * 0.55], dir: [0, 1, 0], spread: 0.3, speed: [0.05, 0.2], life: [0.5, 0.9], size: [0.01, 0.018], color: s.st.core, count: 1, drag: 1 }); }
      if (!live && s.a < 0.02) s.finished = true;
    },
    end(fx, s) { s.aura?.dispose(); if (s.sigil) s.sigil.life = s.sigil.age + 0.01; fx.audio?.stop(s.loopId); }
  },
  'fx:transformation/stance-end': {
    start(fx, c) {
      const st = styleOf(fx, c.element);
      const p = chest(fx, c.fighterId);
      // the aura collapses into the body and vents once
      fx.emit({ type: P.MOTE, pos: p, ring: 0.8, dir: [0, 1, 0], spread: Math.PI, speed: [-3, -2], life: [0.25, 0.32], size: [0.01, 0.018], color: st.core, count: 50 });
      fx.tween(0.3, () => {}, () => { fx.emit({ type: P.GLOW, pos: p, dir: [0, 1, 0], spread: Math.PI, speed: [1, 3], life: [0.3, 0.6], size: [0.03, 0.06], color: st.core, count: 30, drag: 3 }); ringAt(fx, feet(fx, c.fighterId), { color: st.glow, radius: 1.3, dur: 0.4, width: 0.04 }); });
      fx.sound('chime', { pos: p, element: 'void' });
      return {};
    }
  },
  'fx:transformation/armor-materialize': {
    start(fx, c) {
      const st = styleOf(fx, c.element ?? 'holy');
      const v = fx.fighter(c.fighterId);
      const p = feet(fx, c.fighterId);
      const shell = v ? S.skinnedShell(v, { color: st.core, mode: 'armor', inflate: 0.02 }) : null;
      const col = fx.timed(S.column({ color: st.glow, height: 2.4, radius: 0.6 }), 1.1, (m, u) => { m.material.uniforms.uAlpha.value = Math.sin(Math.PI * u) * 0.7; m.material.uniforms.uTime.value = u * 3; });
      col.position.set(p[0], 0, p[2]);
      fx.sound('armor-break', { pos: chest(fx, c.fighterId), energy: 0.4 });
      fx.sound('chime', { pos: chest(fx, c.fighterId), element: 'holy' });
      return { shell, base: p[1], v, el: c.element };
    },
    update(fx, s, t, ph, u) {
      // the front sweeps from the boots to the crown, leaving lattice behind, then settles into the plate
      const sweep = ph === 'anticipation' ? 0 : ph === 'onset' ? u : 1;
      const alpha = ph === 'decay' ? 1 - u : ph === 'cleanup' ? 0 : 1;
      s.shell?.set(sweep, t, alpha, -0.1);
      if (ph === 'impact' && !s.done) { s.done = true; s.v?.hitFlash(0.9); flareAt(fx, chest(fx, s.v.id), { color: fx.style(s.el ?? 'holy').core, size: 1.0, dur: 0.12, spikes: 6 }); }
      if (ph === 'onset' && s.v) { const h = sweep * 1.9; const p = feet(fx, s.v.id); fx.emit({ type: P.SPARK, pos: [p[0], h, p[2]], ring: 0.3, ringY: 0, dir: [0, 1, 0], spread: 1.2, flatten: 0.3, speed: [0.5, 1.5], life: [0.15, 0.3], size: [0.005, 0.009], stretch: 3, color: fx.style(s.el ?? 'holy').core, count: 4 }); }
    },
    end(fx, s) { s.shell?.dispose(); }
  },
  'fx:transformation/weapon-summon': {
    start(fx, c) {
      const st = styleOf(fx, c.element);
      const v = fx.fighter(c.fighterId);
      return { v, st, id: c.fighterId, el: c.element };
    },
    update(fx, s, t, ph, u) {
      const f = fx.hostFighter(s.id);
      const v = s.v;
      if (!v || !f) return;
      const hand = v.bones.rHand.getWorldPosition(new THREE.Vector3()).toArray();
      if (ph === 'anticipation' || ph === 'onset') {
        // motes stream into the open hand from a ring around it
        fx.emit({ type: P.MOTE, pos: hand, ring: 0.7, dir: [0, 1, 0], spread: Math.PI, speed: [-3.2, -2.4], life: [0.2, 0.28], size: [0.01, 0.016], color: s.st.core, count: 6 });
        if (v.weapon) v.weapon.visible = f.summon ? Math.random() < u * 0.6 : true;
      }
      if (ph === 'impact' && !s.flash) {
        s.flash = true;
        if (v.weapon) v.weapon.visible = true;
        flareAt(fx, hand, { color: s.st.core, size: 1.2, dur: 0.12, spikes: 8, sharp: 40 });
        ringAt(fx, hand, { color: s.st.glow, radius: 0.7, dur: 0.3, width: 0.06, normal: [0, 1, 0] });
        fx.light(hand, [1, 0.8, 1.2], 18, 0.3);
        fx.sound('chime', { pos: hand, element: s.el });
        fx.sound('whoosh', { pos: hand, energy: 0.8, dur: 0.3 });
      }
    },
    end(fx, s) { if (s.v?.weapon) s.v.weapon.visible = true; }
  },
  'fx:transformation/instability': {
    start(fx, c) {
      const v = fx.fighter(c.fighterId);
      const st = styleOf(fx, c.element);
      const shell = v ? S.skinnedShell(v, { color: st.core, mode: 'tear', inflate: 0.022 }) : null;
      fx.sound('glitch', { pos: chest(fx, c.fighterId) });
      return { shell, v, st, id: c.fighterId, next: 0 };
    },
    update(fx, s, t, ph, u) {
      const a = ph === 'onset' ? u : ph === 'impact' ? 1 : 1 - u;
      s.shell?.set(0, t, a);
      if (t > s.next && ph !== 'cleanup') {
        // the stance is past its safe hold: it sheds energy in jagged, unscheduled pulses
        s.next = t + 0.08 + Math.random() * 0.12;
        const p = chest(fx, s.id, 1.1);
        fx.emit({ type: P.SPARK, pos: [p[0] + (Math.random() - 0.5) * 0.4, p[1] + (Math.random() - 0.5) * 0.8, p[2] + (Math.random() - 0.5) * 0.4], dir: [Math.random() - 0.5, Math.random(), Math.random() - 0.5], spread: 0.6, speed: [2, 5], life: [0.06, 0.16], size: [0.005, 0.009], stretch: 4, color: s.st.core, count: 8 });
        fx.chroma(0.01 * a);
        s.v?.hitFlash(0.25 * a);
        if (Math.random() < 0.3) fx.decal({ type: D.CRACK, pos: feet(fx, s.id), size: 0.8 + Math.random() * 0.6, rot: Math.random() * 6, life: 3, color: [1, 1, 1] });
        if (Math.random() < 0.4) fx.sound('glitch', { pos: p, energy: 0.5 });
      }
    },
    end(fx, s) { s.shell?.dispose(); }
  }
};
