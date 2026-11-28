import { THREE, P, D, S, flareAt, ringAt, norm, spray, feet } from './common.js';

/**
 * blocks-counters: the guard reads before the damage does. A perfect parry
 * is the brightest, cleanest moment in the lab (and the only one that
 * stalls time); a partial parry grinds; a guard crush breaks the ring of
 * the guard itself. The counter window is drawn as a timer that empties on
 * the exact authoritative tick the window closes.
 */
export default {
  'fx:blocks-counters/parry-perfect': {
    start(fx, c) {
      const p = c.position;
      flareAt(fx, p, { color: [3, 2.7, 2], size: 0.6, dur: 0.12, spikes: 8, sharp: 90, stretch: 6 });
      fx.emit({ type: P.SPARK, pos: p, dir: norm(c.normal), spread: 1.4, speed: [5, 12], life: [0.25, 0.55], size: [0.006, 0.011], stretch: 5, color: [6, 5, 3.2], colorEnd: [2, 0.8, 0.2], count: 90, gravity: 3, drag: 2.2 });
      ringAt(fx, p, { color: [3.4, 3, 2.2], color2: [1, 0.6, 0.2], radius: 0.9, dur: 0.32, width: 0.05, normal: fx.camera.position.clone().sub(new THREE.Vector3(...p)).normalize().toArray(), noise: 0.15 });
      ringAt(fx, [p[0], 0.02, p[2]], { color: [2, 1.6, 0.9], radius: 2.4, dur: 0.5, width: 0.03, noise: 0.3 });
      fx.flash([1, 0.92, 0.75], 0.12, 10);
      fx.chroma(0.012);
      fx.wave(p, 0.02, { speed: 1.6, width: 0.045, life: 0.4 });
      fx.light(p, [1, 0.9, 0.7], 12, 0.2, 5);
      fx.sound('parry-perfect', { pos: p });
      fx.desat(0.35);
      return {};
    },
    end(fx) { fx.desat(0); }
  },
  'fx:blocks-counters/parry-partial': {
    start(fx, c) {
      flareAt(fx, c.position, { color: [3.2, 2.4, 1.4], size: 0.45, dur: 0.07, spikes: 4 });
      return { p: c.position, d: spray(c, 0.6) };
    },
    update(fx, s, t, ph) {
      // blade-on-blade grind: a stream of sparks for the length of the contact, sliding down the guard
      if (ph === 'onset' || ph === 'impact') {
        const p = [s.p[0], s.p[1] - t * 0.25, s.p[2]];
        fx.emit({ type: P.SPARK, pos: p, dir: s.d, spread: 0.5, speed: [2, 5], life: [0.12, 0.3], size: [0.005, 0.008], stretch: 4, color: [5, 3, 1.2], colorEnd: [1, 0.25, 0.03], count: 6, gravity: 9.8, bounce: 0.3 });
        fx.light(p, [1, 0.6, 0.3], 8, 0.05, 3);
      }
    }
  },
  'fx:blocks-counters/guard-crush': {
    start(fx, c) {
      const p = c.position;
      flareAt(fx, p, { color: [5, 2.4, 0.9], size: 1.1, dur: 0.12, spikes: 6, sharp: 20 });
      fx.emit({ type: P.SPARK, pos: p, dir: norm(c.dir), spread: 1.1, speed: [4, 10], life: [0.25, 0.6], size: [0.007, 0.012], stretch: 4, color: [6, 3, 1], colorEnd: [1.4, 0.2, 0.02], count: 80, gravity: 9.8, drag: 1.4, bounce: 0.3 });
      // the guard breaks: a ring of the defender's stance shatters into glowing fragments
      const f = feet(fx, c.targetId);
      const pts = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return [f[0] + Math.cos(a) * 0.7, 0.9 + Math.sin(i * 1.7) * 0.15, f[2] + Math.sin(a) * 0.7]; });
      fx.shards({ kind: 'glow', count: 18, positions: pts, dir: norm(c.dir), spread: 0.9, speed: [1.5, 4], size: [0.02, 0.04], life: [0.6, 1.0], color: [3, 1.5, 0.5], spin: 20 });
      ringAt(fx, [f[0], 0.9, f[2]], { color: [3.2, 1.6, 0.5], radius: 0.8, dur: 0.18, width: 0.15, noise: 0.9 });
      fx.radial(p, 0.35);
      fx.flash([1, 0.55, 0.3], 0.18, 8);
      fx.light(p, [1, 0.55, 0.25], 30, 0.3, 6);
      fx.sound('guard-crush', { pos: p, energy: 1.3 });
      return {};
    }
  },
  'fx:blocks-counters/shield-ripple': {
    start(fx, c) {
      const v = fx.fighter(c.targetId);
      const center = v?._shieldPos?.clone() ?? new THREE.Vector3(...c.position);
      const b = fx.addMesh(S.bubble({ color: [0.9, 0.75, 0.45], radius: 0.62 }));
      b.position.copy(center);
      const hit = new THREE.Vector3(...c.position).sub(center).normalize();
      b.material.uniforms.uHit.value.copy(hit);
      b.scale.set(1, 1.1, 0.55);
      if (v?._shieldNormal) b.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v._shieldNormal);
      b.material.uniforms.uHit.value.copy(hit.applyQuaternion(b.quaternion.clone().invert()));
      return { b, v };
    },
    update(fx, s, t) {
      const life = 0.63;
      const u = Math.min(1, t / life);
      s.b.material.uniforms.uRipple.value = u;
      s.b.material.uniforms.uAlpha.value = Math.min(1, t * 20) * (1 - u);
      s.b.material.uniforms.uTime.value = t;
      if (s.v?._shieldPos) s.b.position.copy(s.v._shieldPos);
    },
    end(fx, s) { fx.removeMesh(s.b); }
  },
  'fx:blocks-counters/deflection': {
    start(fx, c) {
      // a glancing blow: sparks skate along the face of the shield, the point is turned aside
      const n = new THREE.Vector3(...c.normal).normalize();
      const d = new THREE.Vector3(...c.dir).normalize();
      const tang = d.clone().sub(n.clone().multiplyScalar(d.dot(n))).normalize();
      const p = c.position;
      for (let i = 0; i < 6; i++) {
        const q = new THREE.Vector3(...p).addScaledVector(tang, i * 0.05).toArray();
        fx.emit({ type: P.SPARK, pos: q, dir: tang.clone().addScaledVector(n, 0.25).toArray(), spread: 0.25, speed: [4, 8], life: [0.12, 0.3], size: [0.005, 0.008], stretch: 5, color: [5, 3.6, 1.8], colorEnd: [1, 0.3, 0.05], count: 6, gravity: 6 });
      }
      flareAt(fx, p, { color: [3.6, 3, 2.2], size: 0.4, dur: 0.06, spikes: 2, sharp: 140, stretch: 8, rot: Math.atan2(tang.y, tang.x) });
      fx.sound('pierce', { pos: p, energy: 0.6 });
      fx.sound('ring', { pos: p, energy: 0.5 });
      return {};
    }
  },
  'fx:blocks-counters/counter-window': {
    start(fx, c) {
      const v = fx.fighter(c.fighterId);
      if (!v) return { finished: true };
      const dur = (c.durationTicks ?? 14) / 30;
      const aura = S.skinnedShell(v, { color: [2.2, 1.6, 0.5], mode: 'aura', inflate: 0.014 });
      const timer = fx.decal({ type: D.SIGIL, pos: feet(fx, c.fighterId), size: 1.5, life: dur + 0.15, color: [2.6, 1.8, 0.6], params: [1.4, 3] });
      fx.danger(0);
      return { aura, dur, timer, v, hold: true };
    },
    update(fx, s, t) {
      // the aura burns down linearly: empty at the window's last authoritative tick
      const left = Math.max(0, 1 - t / s.dur);
      s.aura.set(0, t, left * 0.4);
      if (s.timer) { const g = feet(fx, s.v.id); s.timer.mesh.position.set(g[0], 0.01, g[2]); s.timer.mesh.scale.setScalar(0.6 + left * 0.9); }
      if (t > s.dur) s.finished = true;
    },
    end(fx, s) { s.aura?.dispose(); }
  }
};
