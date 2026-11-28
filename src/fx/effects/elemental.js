import { THREE, P, D, S, flareAt, ringAt } from './common.js';

/**
 * elemental-reactions: drawn only for reactions UCSM actually committed (the
 * cue carries the reaction's name, tier, elements and radius). Each is built
 * on the mechanism its rule describes: steam displaces and blinds, glacial
 * bloom grows ice before it breaks, conduction jumps along wet ground,
 * wildfire spreads outward at a bounded rate, standing waves shake crystal
 * apart, gravity drags matter into orbit.
 */
const R = (c) => c.radius ?? 2;

function iceSpikes(count, center, radius) {
  const geo = new THREE.ConeGeometry(0.14, 1, 5); geo.translate(0, 0.5, 0);
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xcfeaff, roughness: 0.06, transmission: 0.55, thickness: 0.3, ior: 1.31, emissive: new THREE.Color(0.15, 0.35, 0.55), emissiveIntensity: 0.4, flatShading: true });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.castShadow = true;
  const spikes = [];
  let seed = 5; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * radius;
    spikes.push({ x: center[0] + Math.cos(a) * d, z: center[2] + Math.sin(a) * d, h: 0.45 + r() * 1.3 * (1 - d / radius * 0.6), tilt: new THREE.Euler((r() - 0.5) * 0.7, r() * 6, (r() - 0.5) * 0.7), delay: d / radius * 0.25 });
  }
  return { mesh, spikes };
}

export default {
  'fx:elemental-reactions/steam-cloud': {
    start(fx, c) {
      const r = R(c) * 1.2;
      flareAt(fx, [c.position[0], 0.5, c.position[2]], { color: [2.4, 2.2, 2], size: 1.4, dur: 0.15, spikes: 4, sharp: 8 });
      fx.sound('hiss', { pos: c.position, dur: 3 });
      fx.sound('fire-whoomp', { pos: c.position, energy: 0.6 });
      return { p: c.position, r };
    },
    update(fx, s, t, ph, u) {
      // a pressure front pushes out first, then the cloud billows and hangs, thinning from the edges
      if (ph === 'onset' || ph === 'impact') {
        const k = ph === 'onset' ? 1 : 0.6;
        fx.emit({ blend: 'alpha', type: P.SMOKE, pos: [s.p[0], 0.15, s.p[2]], ring: s.r * 0.45, ringY: 0.1, dir: [0, 1, 0], spread: 1.2, speed: [0.5, 2.0], life: [2.2, 4.0], size: [0.25, 0.6], sizeEnd: 3.6, color: [0.7, 0.74, 0.78], alpha: 0.2 * k, count: 3, drag: 1.4, gravity: -0.35, turbulence: 1.6, puff: true, colorVary: 0.15 });
        if (ph === 'onset') fx.emit({ blend: 'alpha', type: P.SMOKE, pos: [s.p[0], 0.1, s.p[2]], ring: 0.3, ringY: 0, dir: [0, 0.1, 0], spread: Math.PI, flatten: 0.1, speed: [3, 5], life: [0.8, 1.4], size: [0.25, 0.4], sizeEnd: 2.5, color: [0.85, 0.86, 0.88], alpha: 0.35, count: 6, drag: 3, puff: true });
        fx.emit({ blend: 'alpha', type: P.DROP, pos: [s.p[0], 1.6, s.p[2]], jitter: s.r * 0.5, dir: [0, -1, 0], spread: 0.3, speed: [0.5, 1], life: [0.5, 0.9], size: [0.006, 0.01], stretch: 1.5, color: [0.7, 0.8, 0.9], alpha: 0.6, count: 2, gravity: 6 });
      }
      if (ph === 'impact' && !s.dim) { s.dim = true; fx.desat(0.15); }
      if (ph === 'decay' && s.dim) { s.dim = false; fx.desat(0); }
    },
    end(fx) { fx.desat(0); }
  },
  'fx:elemental-reactions/ice-shatter': {
    start(fx, c) {
      const r = Math.min(2.2, R(c));
      const ice = iceSpikes(46, c.position, r);
      fx.addMesh(ice.mesh);
      fx.decal({ type: D.FROST, pos: c.position, size: r * 1.9, life: 9 });
      fx.emit({ blend: 'alpha', type: P.SMOKE, pos: [c.position[0], 0.1, c.position[2]], ring: r * 0.6, ringY: 0, dir: [0, 1, 0], spread: 0.8, speed: [0.2, 0.6], life: [1.4, 2.2], size: [0.2, 0.35], sizeEnd: 2.6, color: [0.75, 0.88, 1], alpha: 0.35, count: 20, gravity: 0.2, drag: 1.5, puff: true });
      fx.sound('ice-crack', { pos: c.position });
      return { ice, p: c.position, r, m: new THREE.Matrix4() };
    },
    update(fx, s, t, ph, u) {
      // bloom: the spikes grow out from the centre, hold, then break in one wave
      const grow = (sp) => Math.min(1, Math.max(0, (t - sp.delay) / 0.22));
      const broken = ph === 'decay' || ph === 'cleanup';
      if (broken && !s.broke) {
        s.broke = true;
        const pts = s.ice.spikes.map((sp) => [sp.x, sp.h * 0.5, sp.z]);
        fx.shards({ kind: 'ice', count: 60, positions: pts, dir: [0, 1, 0], spread: 1, speed: [1.5, 4.5], size: [0.03, 0.08], life: [1.2, 2] });
        fx.emit({ type: P.GLOW, positions: pts, dir: [0, 1, 0], spread: Math.PI, speed: [0.5, 2], life: [0.3, 0.7], size: [0.02, 0.04], color: [2, 3, 4], count: 40, drag: 2 });
        fx.wave(s.p, 0.016, { speed: 1.4, width: 0.05, life: 0.45 });
        fx.sound('shatter', { pos: s.p });
      }
      s.ice.spikes.forEach((sp, i) => {
        const g = broken ? 0 : grow(sp);
        s.m.compose(new THREE.Vector3(sp.x, 0, sp.z), new THREE.Quaternion().setFromEuler(sp.tilt), new THREE.Vector3(1, sp.h * g + 1e-4, 1).multiplyScalar(g > 0 ? 1 : 0.0001));
        s.ice.mesh.setMatrixAt(i, s.m);
      });
      s.ice.mesh.instanceMatrix.needsUpdate = true;
    },
    end(fx, s) { fx.removeMesh(s.ice.mesh); }
  },
  'fx:elemental-reactions/conductive-arc': {
    start(fx, c) {
      const r = R(c);
      const bolts = Array.from({ length: 5 }, () => { const b = new S.Bolt({ color: [0.7, 0.9, 1.6], width: 0.035, segments: 20, branches: 2 }); fx.addMesh(b.mesh); return b; });
      fx.sound('zap', { pos: c.position, energy: 1.4 });
      return { p: c.position, r, bolts, next: 0, frame: 0 };
    },
    update(fx, s, t, ph, u) {
      // the charge runs through the wet ground: arcs jump between points on the water and up into bodies standing in it
      s.frame++;
      const fade = ph === 'decay' ? 1 - u : ph === 'cleanup' ? 0 : 1;
      if (t >= s.next && fade > 0) {
        s.next = t + 0.06;
        const bodies = [...fx.view.host.fighters.values()].filter((f) => Math.hypot(f.root[0] - s.p[0], f.root[2] - s.p[2]) < s.r * 1.3);
        s.bolts.forEach((b, i) => {
          const a = (i / s.bolts.length) * Math.PI * 2 + t * 3;
          const from = [s.p[0] + Math.cos(a) * s.r * 0.4, 0.06, s.p[2] + Math.sin(a) * s.r * 0.4];
          const tgt = bodies.length && i % 2 ? [bodies[i % bodies.length].root[0], 1.0, bodies[i % bodies.length].root[2]] : [s.p[0] + Math.cos(a + 1.7) * s.r, 0.06, s.p[2] + Math.sin(a + 1.7) * s.r];
          b.set(from, tgt, fx.camera, { jag: 0.22, arch: 0.8, width: 0.045 });
          b.mat.uniforms.uAlpha.value = fade * (Math.random() < 0.75 ? 1 : 0.2);
          fx.emit({ type: P.SPARK, pos: tgt, dir: [0, 1, 0], spread: 1.2, speed: [2, 5], life: [0.05, 0.14], size: [0.004, 0.007], stretch: 3, color: [2.6, 3.2, 5], count: 4 });
        });
        fx.light([s.p[0], 0.6, s.p[2]], [0.5, 0.7, 1.4], 30 * fade * (0.5 + Math.random()), 0.06, 8);
        if (Math.random() < 0.35) fx.sound('zap', { pos: s.p, energy: 0.5 });
        if (Math.random() < 0.3) fx.flash([0.6, 0.75, 1], 0.05 * fade, 25);
      }
    },
    end(fx, s) { for (const b of s.bolts) fx.removeMesh(b.mesh); }
  },
  'fx:elemental-reactions/burning-spread': {
    start(fx, c) {
      fx.sound('fire-whoomp', { pos: c.position, energy: 1.2 });
      const loopId = `wildfire:${c.eventId}`;
      fx.audio?.loop(loopId, { pos: c.position, element: 'fire' });
      return { p: c.position, r: R(c) * 1.4, front: 0, scorched: 0, loopId };
    },
    update(fx, s, t, ph, u, dt) {
      // a burning front moving outward at a bounded rate; it leaves scorch and smoke behind it
      const spreading = ph === 'onset' || ph === 'impact';
      if (spreading) s.front = Math.min(s.r, s.front + dt * 1.1);
      const fade = ph === 'decay' ? 1 - u : ph === 'cleanup' ? 0 : 1;
      const n = Math.ceil(6 * fade);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = spreading ? s.front * (0.8 + Math.random() * 0.25) : Math.random() * s.front;
        const p = [s.p[0] + Math.cos(a) * d, 0.03, s.p[2] + Math.sin(a) * d];
        fx.emit({ type: P.FLAME, pos: p, dir: [0, 1, 0], spread: 0.3, speed: [0.4, 1.4], life: [0.35, 0.8], size: [0.12, 0.26], sizeEnd: 0.35, color: [1.9, 0.7, 0.14], count: 1, gravity: -2.5, turbulence: 1 });
        if (Math.random() < 0.35) fx.emit({ blend: 'alpha', type: P.SMOKE, pos: [p[0], 0.5, p[2]], dir: [0, 1, 0], spread: 0.4, speed: [0.5, 1.1], life: [2, 3.2], size: [0.2, 0.35], sizeEnd: 4, color: [0.13, 0.12, 0.11], alpha: 0.45, count: 1, gravity: -0.4, turbulence: 0.8, puff: true });
        if (Math.random() < 0.3) fx.emit({ type: P.EMBER, pos: p, dir: [0, 1, 0], spread: 0.6, speed: [0.5, 1.6], life: [1, 2], size: [0.006, 0.011], color: [3, 1, 0.2], colorEnd: [0.5, 0.08, 0], count: 1, gravity: -0.6, turbulence: 2 });
      }
      while (spreading && s.scorched < s.front) { s.scorched += 0.45; const a = Math.random() * Math.PI * 2; fx.decal({ type: D.SCORCH, pos: [s.p[0] + Math.cos(a) * s.scorched * 0.8, 0, s.p[2] + Math.sin(a) * s.scorched * 0.8], size: 1.1 + Math.random() * 0.6, rot: Math.random() * 6, life: 12, params: [0.4, 1] }); }
      fx.light([s.p[0], 0.7, s.p[2]], [1, 0.45, 0.12], 26 * fade * (0.85 + 0.3 * Math.sin(t * 17)), 0.05, 9);
    },
    end(fx, s) { fx.audio?.stop(s.loopId); }
  },
  'fx:elemental-reactions/resonance-fracture': {
    start(fx, c) {
      const r = R(c);
      const ice = iceSpikes(18, c.position, r * 0.8);
      ice.mesh.material = new THREE.MeshPhysicalMaterial({ color: 0xd6c8ff, roughness: 0.05, transmission: 0.5, thickness: 0.3, ior: 1.6, emissive: new THREE.Color(0.45, 0.3, 0.9), emissiveIntensity: 0.5, flatShading: true });
      fx.addMesh(ice.mesh);
      fx.sound('resonance', { pos: c.position });
      return { ice, p: c.position, r, m: new THREE.Matrix4(), ringT: 0 };
    },
    update(fx, s, t, ph, u, dt) {
      // standing waves: concentric rings at fixed nodes; the crystals ring with them, faster and harder, until they fracture
      const broken = ph === 'decay' || ph === 'cleanup';
      s.ringT += dt;
      if (!broken && s.ringT > 0.09) { s.ringT = 0; ringAt(fx, [s.p[0], 0.03, s.p[2]], { color: [2.2, 1.8, 3.4], radius: s.r * 1.2, dur: 0.35, width: 0.04, noise: 0.1, ease: 1 }); }
      const amp = ph === 'impact' ? 0.04 + u * 0.1 : 0.03;
      s.ice.spikes.forEach((sp, i) => {
        const g = broken ? 0 : Math.min(1, t / 0.2);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(sp.tilt.x + Math.sin(t * 80 + i) * amp, sp.tilt.y, sp.tilt.z + Math.cos(t * 75 + i) * amp));
        s.m.compose(new THREE.Vector3(sp.x, 0, sp.z), q, new THREE.Vector3(1, sp.h * g + 1e-4, 1).multiplyScalar(g > 0 ? 1 : 0.0001));
        s.ice.mesh.setMatrixAt(i, s.m);
      });
      s.ice.mesh.instanceMatrix.needsUpdate = true;
      if (broken && !s.broke) {
        s.broke = true;
        const pts = s.ice.spikes.map((sp) => [sp.x, sp.h * 0.5, sp.z]);
        fx.shards({ kind: 'crystal', count: 50, positions: pts, dir: [0, 1, 0], spread: 1, speed: [2, 5], size: [0.03, 0.07], life: [1.4, 2.2] });
        flareAt(fx, [s.p[0], 0.8, s.p[2]], { color: [3, 2.4, 4.4], size: 2, dur: 0.14, spikes: 6, sharp: 40 });
        fx.wave([s.p[0], 0.8, s.p[2]], 0.028, { speed: 1.6, width: 0.04, life: 0.5 });
        fx.sound('shatter', { pos: s.p, energy: 1.3 });
      }
    },
    end(fx, s) { fx.removeMesh(s.ice.mesh); }
  },
  'fx:elemental-reactions/orbital-well': {
    start(fx, c) {
      const r = R(c);
      const v = fx.addMesh(S.vortex({ color: [0.7, 0.35, 1.4], color2: [2.4, 1.6, 3.2], arms: 4 }));
      v.position.set(c.position[0], 0.04, c.position[2]); v.rotation.x = -Math.PI / 2; v.scale.setScalar(r * 1.1);
      const core = fx.addMesh(S.flare({ color: [2.4, 1.4, 3.6], spikes: 4, sharp: 10 }));
      core.position.set(c.position[0], 1.1, c.position[2]);
      // real debris, caught in orbit (positions integrated here, released at the end)
      const bits = Array.from({ length: 22 }, (_, i) => ({ a: (i / 22) * Math.PI * 2, r: r * (0.4 + (i % 5) * 0.12), y: 0.2 + (i % 7) * 0.15, w: 2.4 + (i % 3) * 0.7 }));
      const mesh = fx.addMesh(new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x5e5a54, roughness: 0.9, flatShading: true }), bits.length));
      mesh.castShadow = true;
      fx.sound('orbital', { pos: c.position });
      return { v, core, p: c.position, r, bits, mesh, m: new THREE.Matrix4(), q: new THREE.Quaternion() };
    },
    update(fx, s, t, ph, u) {
      const un = s.v.material.uniforms; un.uTime.value = t;
      const k = ph === 'anticipation' ? u : ph === 'decay' || ph === 'cleanup' ? 1 - (ph === 'decay' ? u : 1) : 1;
      un.uAlpha.value = k;
      s.core.material.uniforms.uScale.value = 0.5 + Math.sin(t * 9) * 0.05; s.core.material.uniforms.uAlpha.value = k;
      for (const b of s.bits) {
        b.a += b.w * (1 / 60) * (1 + (1 - b.r / s.r));
        b.r = Math.max(0.25, b.r - 0.002);
        b.y = Math.min(1.8, b.y + 0.004);
        const p = [s.p[0] + Math.cos(b.a) * b.r, b.y, s.p[2] + Math.sin(b.a) * b.r];
        if (k > 0.1) fx.emit({ type: P.SPARK, pos: p, dir: [-Math.sin(b.a), 0, Math.cos(b.a)], spread: 0.05, speed: 0.2, life: 0.1, size: 0.012, stretch: 2, color: [2, 1.2, 3], count: 1 });
        s.q.setFromEuler(new THREE.Euler(b.a * 2, b.a, 0));
        s.m.compose(new THREE.Vector3(...p), s.q, new THREE.Vector3(1, 1, 1).multiplyScalar(s.flung ? 0.0001 : 0.03 + (b.w - 2.4) * 0.03));
        s.mesh.setMatrixAt(s.bits.indexOf(b), s.m);
      }
      s.mesh.instanceMatrix.needsUpdate = true;
      if (ph === 'decay' && !s.flung) {
        s.flung = true;
        fx.shards({ kind: 'rubble', count: 22, positions: s.bits.map((b) => [s.p[0] + Math.cos(b.a) * b.r, b.y, s.p[2] + Math.sin(b.a) * b.r]), dir: [0, 0.4, 0], spread: 1.2, speed: [3, 6], size: [0.03, 0.07] });
        ringAt(fx, [s.p[0], 0.05, s.p[2]], { color: [2.4, 1.4, 3.4], radius: s.r * 2, dur: 0.5, width: 0.05 });
        fx.wave([s.p[0], 1, s.p[2]], -0.025, { speed: 1.2, width: 0.06, life: 0.5 });
      }
      if (ph === 'impact' && Math.random() < 0.3) fx.wave([s.p[0], 1, s.p[2]], -0.006, { speed: 0.8, width: 0.08, life: 0.4 });
    },
    end(fx, s) { fx.removeMesh(s.v); fx.removeMesh(s.core); fx.removeMesh(s.mesh); }
  }
};
