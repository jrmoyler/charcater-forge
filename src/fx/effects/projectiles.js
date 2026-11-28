import { THREE, P, D, S, flareAt, ringAt, norm, tint, glowTint } from './common.js';
import { poseAt } from '../../combat/core/rig.js';

/**
 * projectiles: the body of each projectile follows the host's simulated
 * position every frame (it is never animated on its own path). Impacts are
 * separate cues; these effects draw flight, launch and the secondary moments
 * (bounce, burst, dive and eruption) the host reports.
 */
const find = (fx, id) => fx.view.host.projectiles.find((p) => p.id === id);

function boltMesh(color = [1, 0.8, 0.5]) {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.42, 6), new THREE.MeshStandardMaterial({ color: 0x5a3c22, roughness: 0.6 }));
  shaft.rotation.x = Math.PI / 2; g.add(shaft);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.07, 4), new THREE.MeshStandardMaterial({ color: 0xb8bcc4, metalness: 1, roughness: 0.25 }));
  head.rotation.x = Math.PI / 2; head.position.z = 0.24; g.add(head);
  for (let i = 0; i < 3; i++) {
    const v = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.07), new THREE.MeshStandardMaterial({ color: 0xd9d3c4, roughness: 0.8, side: THREE.DoubleSide }));
    v.position.z = -0.17; v.rotation.set(Math.PI / 2, (i / 3) * Math.PI * 2, 0); v.rotateX(-Math.PI / 2); v.translateX(0.015);
    g.add(v);
  }
  const glint = S.flare({ color, spikes: 2, sharp: 120, stretch: 2 });
  glint.material.uniforms.uScale.value = 0.18; glint.position.z = 0.26; g.add(glint);
  g.traverse((o) => { o.castShadow = o.isMesh && !o.material.isShaderMaterial; });
  return g;
}

const orient = (obj, vel) => { const v = new THREE.Vector3(...vel); if (v.lengthSq() > 1e-6) obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v.normalize()); };

const follow = (makeMesh, { trail, onGone } = {}) => ({
  start(fx, c) {
    const p = find(fx, c.projectileId);
    if (!p) return { finished: true };
    const mesh = fx.addMesh(makeMesh(fx, c, p));
    fx.sound('launch', { pos: p.pos });
    flareAt(fx, p.pos, { color: tint(fx, p.element, [2.4, 2, 1.6]), size: 0.3, dur: 0.06 });
    return { id: c.projectileId, mesh, hold: true, last: [...p.pos], el: p.element };
  },
  update(fx, s, t, ph, u, dt) {
    const p = find(fx, s.id);
    if (!p || p.ticks > 1e8) { s.finished = true; return; }
    const a = fx.view.host.alpha;
    const pos = [p.pos[0] + p.vel[0] * a / 30, p.pos[1] + p.vel[1] * a / 30, p.pos[2] + p.vel[2] * a / 30];
    s.mesh.position.set(...pos);
    orient(s.mesh, p.vel);
    s.mesh.visible = p.mode !== 'burrow';
    trail?.(fx, s, p, pos, dt);
    s.last = pos;
  },
  end(fx, s) { fx.removeMesh(s.mesh); onGone?.(fx, s); }
});

export default {
  'fx:projectiles/bolt-flight': follow(() => boltMesh(), {
    trail(fx, s, p, pos) {
      fx.emit({ type: P.SPARK, pos, velocity: [p.vel[0] * 0.02, p.vel[1] * 0.02, p.vel[2] * 0.02], dir: norm(p.vel), spread: 0.01, speed: 0.5, life: 0.07, size: 0.012, stretch: 10, color: [2.4, 1.8, 1.1], count: 1 });
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos, dir: [0, 1, 0], spread: 0.3, speed: [0, 0.1], life: [0.25, 0.4], size: [0.02, 0.03], sizeEnd: 2, color: [0.75, 0.75, 0.75], alpha: 0.18, count: 1, drag: 1 }); }
  }),
  'fx:projectiles/beam': {
    start(fx, c) {
      const p = find(fx, c.projectileId);
      if (!p) return { finished: true };
      const el = p.element;
      const beam = fx.addMesh(S.beam({ color: glowTint(fx, el, [1, 0.8, 0.5]), core: tint(fx, el, [4, 3.6, 2.6]), scroll: 9, pulse: 1 }));
      const halo = fx.addMesh(S.flare({ color: tint(fx, el, [3, 2.6, 1.8]), spikes: 6, sharp: 40 }));
      fx.audio?.loop(`beam:${c.projectileId}`, { pos: p.pos, element: el });
      return { id: c.projectileId, beam, halo, el, hold: true, charge: 0 };
    },
    update(fx, s, t, ph, u, dt) {
      const p = find(fx, s.id);
      const f = fx.hostFighter(p?.ownerId ?? '');
      if (!p || !f) { s.fading = (s.fading ?? 0) + dt; if (s.fading > 0.25) s.finished = true; s.beam.material.uniforms.uAlpha.value = Math.max(0, 1 - s.fading * 4); return; }
      const pose = poseAt(f, fx.renderTick());
      const from = new THREE.Vector3(...pose.hand);
      const dir = new THREE.Vector3(...p.dir);
      // length to the first body it meets (the host's own beam test), else full range
      let len = 14;
      for (const o of fx.view.host.fighters.values()) {
        if (o.teamId === f.teamId) continue;
        const to = new THREE.Vector3(o.root[0], 1.2, o.root[2]).sub(from);
        const along = to.dot(dir), off = to.clone().sub(dir.clone().multiplyScalar(along)).length();
        if (along > 0 && off < 0.3) len = Math.min(len, along - 0.15);
      }
      s.charge = Math.min(1, s.charge + dt * 6);
      const w = 0.032 + 0.01 * Math.sin(t * 50);
      s.beam.position.copy(from); s.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir); s.beam.scale.set(w * s.charge, w * s.charge, len * s.charge);
      s.beam.material.uniforms.uTime.value = t;
      s.halo.position.copy(from); s.halo.material.uniforms.uScale.value = 0.35 + 0.1 * Math.sin(t * 40); s.halo.material.uniforms.uAlpha.value = s.charge;
      const end = from.clone().addScaledVector(dir, len * s.charge);
      fx.emit({ type: P.SPARK, pos: end.toArray(), dir: dir.clone().negate().toArray(), spread: 1.1, speed: [2, 5], life: [0.08, 0.2], size: [0.005, 0.009], stretch: 3, color: tint(fx, s.el, [4, 3, 2]), count: 3, drag: 3 });
      fx.light(end.toArray(), [1, 0.9, 0.7], 8, 0.05, 4);
    },
    end(fx, s) { fx.removeMesh(s.beam); fx.removeMesh(s.halo); fx.audio?.stop(`beam:${s.id}`); }
  },
  'fx:projectiles/missile': follow((fx, c, p) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.18, 4, 10), new THREE.MeshStandardMaterial({ color: 0x2c2f35, metalness: 0.8, roughness: 0.35 }));
    body.rotation.x = Math.PI / 2; g.add(body);
    const nozzle = S.flare({ color: tint(fx, p.element, [5, 2, 0.6]), spikes: 2, sharp: 6, stretch: 1 });
    nozzle.material.uniforms.uScale.value = 0.22; nozzle.position.z = -0.14; g.add(nozzle);
    return g;
  }, {
    trail(fx, s, p, pos, dt) {
      const back = norm([-p.vel[0], -p.vel[1], -p.vel[2]]);
      const at = [pos[0] + back[0] * 0.15, pos[1] + back[1] * 0.15, pos[2] + back[2] * 0.15];
      fx.emit({ type: P.FLAME, pos: at, dir: back, spread: 0.2, speed: [1, 2], life: [0.08, 0.14], size: [0.05, 0.08], sizeEnd: 0.4, color: tint(fx, s.el, [4, 1.6, 0.4]), count: 2 });
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos: at, jitter: 0.02, dir: back, spread: 0.5, speed: [0.2, 0.6], life: [0.9, 1.5], size: [0.05, 0.08], sizeEnd: 5, color: [0.5, 0.48, 0.46], alpha: 0.4, count: 2, drag: 1.4, gravity: -0.1, turbulence: 0.8, puff: true });
      fx.light(at, [1, 0.55, 0.2], 6, 0.06, 4);
    }
  }),
  'fx:projectiles/fragment': {
    start(fx, c) {
      if (c.burst) {
        const at = c.position;
        flareAt(fx, at, { color: tint(fx, c.element, [3, 2.4, 3.6]), size: 0.9, dur: 0.1, spikes: 8, sharp: 40 });
        ringAt(fx, at, { color: glowTint(fx, c.element, [1, 0.8, 1.6]), radius: 1.2, dur: 0.3, width: 0.06 });
        fx.wave(at, 0.012, { speed: 1.8, width: 0.05, life: 0.35 });
        fx.sound('shatter', { pos: at });
        // the shards are real host projectiles: follow each child
        const kids = fx.view.host.projectiles.filter((p) => p.parentId === c.projectileId).map((p) => p.id);
        return { kids, hold: true, el: c.element };
      }
      return follow((fx2, c2, p) => { const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), new THREE.MeshStandardMaterial({ color: 0x9aa7c7, metalness: 0.6, roughness: 0.2, emissive: new THREE.Color(...tint(fx2, p.element, [1, 1, 1])).multiplyScalar(0.25) })); m.scale.set(1, 1, 1.8); return m; }, {
        trail(fx2, s, p, pos) { fx2.emit({ type: P.GLOW, pos, dir: [0, 1, 0], spread: 0.2, speed: 0, life: 0.18, size: 0.05, sizeEnd: 0.2, color: tint(fx2, p.element, [1.6, 1.4, 2.4]), alpha: 0.6, count: 1 }); }
      }).start(fx, c);
    },
    update(fx, s, t, ph, u, dt) {
      if (s.kids) {
        const live = s.kids.map((id) => find(fx, id)).filter(Boolean);
        for (const p of live) fx.emit({ type: P.SPARK, pos: p.pos, dir: norm(p.vel), spread: 0.05, speed: 0.5, life: 0.12, size: 0.01, stretch: 2, color: tint(fx, s.el, [3, 2.4, 3.6]), count: 1 });
        if (!live.length && t > 0.3) s.finished = true;
        return;
      }
      return follow(() => null).update.call(this, fx, s, t, ph, u, dt);
    },
    end(fx, s) { if (s.mesh) fx.removeMesh(s.mesh); }
  },
  'fx:projectiles/ricochet': {
    start(fx, c) {
      if (c.bounce) {
        flareAt(fx, c.position, { color: [4, 3.6, 3], size: 0.45, dur: 0.07, spikes: 4, sharp: 70 });
        fx.emit({ type: P.SPARK, pos: c.position, dir: c.dir, spread: 0.5, speed: [3, 7], life: [0.1, 0.3], size: [0.005, 0.009], stretch: 4, color: [5, 3.4, 1.6], colorEnd: [1, 0.3, 0.05], count: 26, gravity: 9.8, drag: 1.2 });
        fx.sound('clash', { pos: c.position, energy: 0.5 });
        return { finished: true };
      }
      return follow(() => boltMesh([1, 1, 1]), { trail(fx2, s, p, pos) { fx2.emit({ type: P.GLOW, pos, dir: [0, 1, 0], spread: 0.1, speed: 0, life: 0.12, size: 0.03, color: [1.4, 1.4, 1.6], alpha: 0.5, count: 1 }); } }).start(fx, c);
    },
    update(fx, s, t, ph, u, dt) { if (!s.finished) follow(() => null, { trail(fx2, s2, p, pos) { fx2.emit({ type: P.GLOW, pos, dir: [0, 1, 0], spread: 0.1, speed: 0, life: 0.12, size: 0.03, color: [1.4, 1.4, 1.6], alpha: 0.5, count: 1 }); } }).update(fx, s, t, ph, u, dt); },
    end(fx, s) { if (s.mesh) fx.removeMesh(s.mesh); }
  },
  'fx:projectiles/ground-penetration': {
    start(fx, c) {
      if (c.erupt) {
        // the shot comes back up: a burst of rock spikes, a dust column, a crack
        const at = c.position;
        fx.shards({ kind: 'rubble', count: 22, pos: at, dir: [0, 1, 0], spread: 0.45, speed: [4, 8], size: [0.04, 0.1], life: [1.6, 2.4] });
        fx.emit({ blend: 'alpha', type: P.DUST, pos: at, jitter: 0.2, dir: [0, 1, 0], spread: 0.5, speed: [1, 4], life: [1.2, 2.2], size: [0.2, 0.4], sizeEnd: 3, color: [0.48, 0.4, 0.3], alpha: 0.7, count: 24, drag: 2, puff: true, turbulence: 1 });
        fx.decal({ type: D.CRACK, pos: at, size: 1.8, rot: Math.random() * 6, life: 10 });
        fx.wave(at, 0.016, { speed: 1.2, width: 0.07, life: 0.5 });
        fx.shake([0, 1, 0], 0.05);
        fx.sound('blunt-stone', { pos: at, energy: 1.4 });
        return { finished: true };
      }
      const st = follow(() => boltMesh([1, 0.8, 0.5])).start(fx, c);
      st.burrowLast = null;
      return st;
    },
    update(fx, s, t, ph, u, dt) {
      if (s.finished) return;
      const p = find(fx, s.id);
      if (!p) { s.finished = true; return; }
      if (p.mode === 'burrow') {
        s.mesh.visible = false;
        if (!s.dove) { s.dove = true; fx.emit({ blend: 'alpha', type: P.DUST, pos: p.pos, dir: [0, 1, 0], spread: 0.6, speed: [1, 3], life: [0.8, 1.4], size: [0.12, 0.24], sizeEnd: 2.6, color: [0.48, 0.4, 0.3], alpha: 0.6, count: 14, drag: 2.5, puff: true }); fx.shards({ kind: 'rubble', count: 8, pos: p.pos, dir: [0, 1, 0], spread: 0.6, speed: [2, 4], size: [0.02, 0.04] }); fx.sound('blunt-stone', { pos: p.pos, energy: 0.6 }); }
        // a travelling ridge: the ground heaves above the burrowing shot
        fx.emit({ blend: 'alpha', type: P.DUST, pos: [p.pos[0], 0.04, p.pos[2]], jitter: 0.08, dir: [0, 1, 0], spread: 0.7, speed: [0.3, 1.2], life: [0.6, 1.1], size: [0.08, 0.16], sizeEnd: 2.2, color: [0.45, 0.38, 0.29], alpha: 0.5, count: 2, drag: 3, puff: true });
        if (Math.random() < 0.4) fx.shards({ kind: 'rubble', count: 1, pos: [p.pos[0], 0.03, p.pos[2]], dir: [0, 1, 0], spread: 0.5, speed: [1, 2.2], size: [0.015, 0.03], life: [0.8, 1.2] });
        return;
      }
      follow(() => null).update(fx, s, t, ph, u, dt);
    },
    end(fx, s) { if (s.mesh) fx.removeMesh(s.mesh); }
  }
};
