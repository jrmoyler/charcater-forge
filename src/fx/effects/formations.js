import { THREE, P, D, S, flareAt, ringAt } from './common.js';

/**
 * formations: anchors are physical pylons that exist for as long as the host
 * says they do. Conduits and the field are drawn only between live anchors,
 * so breaking one visibly takes its links with it.
 */
const anchorLive = (fx, id) => { const a = fx.view.host.anchors.get(id); return a && !a.broken; };

function pylon(color) {
  const g = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: 0x2a2730, roughness: 0.45, metalness: 0.3 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, 1.35, 6), stone); body.position.y = 0.675; body.castShadow = true; g.add(body);
  const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(...color) })); cap.position.y = 1.5; g.add(cap);
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.008, 6, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(...color) })); band.rotation.x = Math.PI / 2; band.position.y = 0.95; g.add(band);
  g.userData.cap = cap; g.userData.band = band;
  return g;
}

export default {
  'fx:formations/anchor-spawn': {
    start(fx, c) {
      const st = fx.style(c.element ?? 'arcane');
      const g = fx.addMesh(pylon(st.core));
      g.position.set(c.position[0], -1.5, c.position[2]);
      const sigil = fx.decal({ type: D.SIGIL, pos: c.position, size: 1.3, life: 999, color: st.glow, params: [1.1, 1] });
      fx.emit({ blend: 'alpha', type: P.DUST, pos: c.position, ring: 0.2, ringY: 0, dir: [0, 0.3, 0], spread: Math.PI, flatten: 0.3, speed: [0.8, 1.6], life: [0.8, 1.3], size: [0.08, 0.16], sizeEnd: 2.2, color: [0.4, 0.38, 0.36], alpha: 0.5, count: 16, drag: 3, puff: true });
      fx.shards({ kind: 'rubble', count: 6, pos: c.position, dir: [0, 1, 0], spread: 0.6, speed: [1, 2.5], size: [0.02, 0.04] });
      fx.sound('chime', { pos: c.position, element: c.element });
      fx.sound('blunt-stone', { pos: c.position, energy: 0.4 });
      return { g, sigil, id: c.anchorId, hold: true, el: c.element, st };
    },
    update(fx, s, t) {
      const rise = Math.min(1, t / 0.4);
      s.g.position.y = -1.5 * Math.pow(1 - rise, 3);
      s.g.userData.cap.rotation.y = t * 1.4;
      s.g.userData.cap.position.y = 1.5 + Math.sin(t * 2.4) * 0.04;
      if (!anchorLive(fx, s.id)) {
        s.killAt ??= t + (fx.view.host.anchors.get(s.id)?.breakDelay ?? 0) / 30;
        if (t >= s.killAt) s.finished = true;
      }
    },
    end(fx, s) { fx.removeMesh(s.g); if (s.sigil) s.sigil.life = s.sigil.age + 0.3; }
  },
  'fx:formations/conduit': {
    start(fx, c) {
      const st = fx.style(c.element ?? 'arcane');
      const beam = fx.addMesh(S.beam({ color: st.glow, core: st.core, scroll: 4, pulse: 1 }));
      fx.sound('zap', { pos: c.position, energy: 0.4 });
      return { beam, from: c.from, to: c.to, a: new THREE.Vector3(c.a[0], 1.5, c.a[2]), b: new THREE.Vector3(c.b[0], 1.5, c.b[2]), hold: true, grow: 0 };
    },
    update(fx, s, t, ph, u, dt) {
      if (!anchorLive(fx, s.from) || !anchorLive(fx, s.to)) { s.finished = true; return; }
      s.grow = Math.min(1, s.grow + dt * 4);
      const d = s.b.clone().sub(s.a);
      s.beam.position.copy(s.a); s.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().normalize());
      const w = 0.018 + Math.sin(t * 30) * 0.003;
      s.beam.scale.set(w, w, d.length() * s.grow);
      s.beam.material.uniforms.uTime.value = t;
    },
    end(fx, s) { fx.removeMesh(s.beam); }
  },
  'fx:formations/triangle-field': {
    start(fx, c) {
      const st = fx.style(c.element ?? 'arcane');
      const m = fx.addMesh(S.fieldTriangle(c.points, { color: st.glow }));
      const ids = [...fx.view.host.anchors.values()].filter((a) => !a.broken).slice(-3).map((a) => a.id);
      fx.audio?.loop(`field:${c.eventId}`, { pos: c.position, element: c.element ?? 'arcane' });
      return { m, ids, hold: true, loopId: `field:${c.eventId}` };
    },
    update(fx, s, t) {
      if (s.ids.some((id) => !anchorLive(fx, id))) { s.finished = true; return; }
      const un = s.m.material.uniforms; un.uU.value = Math.min(1, t / 0.4); un.uTime.value = t;
    },
    end(fx, s) { fx.removeMesh(s.m); fx.audio?.stop(s.loopId); }
  },
  'fx:formations/trigger-cross': {
    start(fx, c) {
      const st = fx.style(c.element ?? 'arcane');
      const p = [c.position[0], 1.1, c.position[2]];
      flareAt(fx, p, { color: st.core, size: 1.0, dur: 0.1, spikes: 6 });
      // the tripped conduit discharges into the body that crossed it, from both anchors
      const live = [...fx.view.host.anchors.values()].filter((a) => !a.broken);
      for (const a of live) {
        const b = new S.Bolt({ color: st.glow, width: 0.03, segments: 18, branches: 2 });
        fx.addMesh(b.mesh);
        let n = 0;
        fx.tween(0.3, (u) => { n++; b.set([a.position[0], 1.5, a.position[2]], p, fx.camera, { jag: 0.25 }); b.mat.uniforms.uAlpha.value = (1 - u) * (n % 2 ? 1 : 0.5); }, () => fx.removeMesh(b.mesh));
      }
      ringAt(fx, [c.position[0], 0.02, c.position[2]], { color: st.core, radius: 1, dur: 0.3, width: 0.06 });
      fx.light(p, [0.8, 0.6, 1.4], 20, 0.25);
      fx.sound('zap', { pos: p });
      return {};
    }
  },
  'fx:formations/overload': {
    start(fx, c) {
      const st = fx.style(c.element ?? 'arcane');
      const v = fx.addMesh(S.vortex({ color: st.glow, color2: st.core }));
      v.position.set(c.position[0], 0.05, c.position[2]); v.rotation.x = -Math.PI / 2;
      fx.sound('overload', { pos: c.position });
      return { v, p: c.position, st };
    },
    update(fx, s, t, ph, u) {
      const un = s.v.material.uniforms; un.uTime.value = t;
      if (ph === 'anticipation') { s.v.scale.setScalar(0.6 + u * 1.6); un.uAlpha.value = u; fx.emit({ type: P.MOTE, pos: [s.p[0], 0.4, s.p[2]], ring: 2.2, ringY: 0.3, dir: [0, 1, 0], spread: Math.PI, speed: [-5, -4], life: [0.3, 0.4], size: [0.01, 0.018], color: s.st.core, count: 8 }); fx.danger(u * 0.5); }
      if (ph === 'onset' && !s.boom) {
        s.boom = true;
        fx.danger(0);
        const at = [s.p[0], 0.8, s.p[2]];
        flareAt(fx, at, { color: s.st.core, size: 3, dur: 0.18, spikes: 8, sharp: 20 });
        ringAt(fx, [s.p[0], 0.03, s.p[2]], { color: s.st.core, radius: 4.5, dur: 0.6, width: 0.05, noise: 0.5 });
        fx.emit({ type: P.SPARK, pos: at, dir: [0, 1, 0], spread: Math.PI, speed: [6, 14], life: [0.3, 0.6], size: [0.008, 0.014], stretch: 4, color: s.st.core, count: 120, drag: 2, gravity: 2 });
        fx.wave(at, 0.03, { speed: 1.4, width: 0.06, life: 0.6 });
        fx.flash(s.st.glow.map((x) => x * 0.4), 0.3, 6);
        fx.light(at, [1, 0.8, 1.4], 60, 0.5, 10);
      }
      if (ph === 'impact' || ph === 'decay') { un.uAlpha.value = Math.max(0, 1 - (ph === 'decay' ? u : 0)) * 0.8; s.v.scale.setScalar(2.2 + (ph === 'decay' ? u : 0) * 1.5); }
    },
    end(fx, s) { fx.removeMesh(s.v); fx.danger(0); }
  },
  'fx:formations/anchor-break': {
    start(fx, c) {
      const st = fx.style(c.element ?? 'arcane');
      return { p: c.position, st, delay: (c.delay ?? 0) / 30 };
    },
    update(fx, s, t) {
      if (s.done || t < s.delay) return;
      s.done = true;
      const top = [s.p[0], 1.3, s.p[2]];
      fx.shards({ kind: 'stone', count: 10, positions: [[s.p[0], 0.4, s.p[2]], [s.p[0], 0.8, s.p[2]], top], dir: [0, 0.6, 0], spread: 0.9, speed: [1.5, 3.5], size: [0.04, 0.08], life: [1.6, 2.4] });
      fx.shards({ kind: 'crystal', count: 8, pos: [s.p[0], 1.5, s.p[2]], dir: [0, 1, 0], spread: 1, speed: [2, 4], size: [0.03, 0.06] });
      flareAt(fx, top, { color: s.st.core, size: 0.9, dur: 0.1, spikes: 6 });
      fx.emit({ type: P.MOTE, pos: top, dir: [0, 1, 0], spread: Math.PI, speed: [1, 3], life: [0.4, 0.9], size: [0.01, 0.02], color: s.st.core, count: 30, drag: 2 });
      fx.sound('shatter', { pos: top, energy: 0.7 });
    }
  }
};
