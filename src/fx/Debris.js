import * as THREE from 'three';

/**
 * Rigid debris: instanced chunks with simple rigid-body motion (gravity,
 * floor bounce with friction, spin damping), then they settle and shrink
 * away. Each kind has its own geometry and material so stone reads as
 * stone and a crystal shard catches light like one.
 */
function jitterGeo(geo, amount, seed) {
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const p = geo.attributes.position;
  const map = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!map.has(k)) map.set(k, [1 + (r() - 0.5) * amount, 1 + (r() - 0.5) * amount, 1 + (r() - 0.5) * amount]);
    const j = map.get(k);
    p.setXYZ(i, p.getX(i) * j[0], p.getY(i) * j[1], p.getZ(i) * j[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

const KINDS = {
  stone: () => [jitterGeo(new THREE.IcosahedronGeometry(1, 1), 0.45, 3), new THREE.MeshStandardMaterial({ color: 0x6f6b64, roughness: 0.92, flatShading: true })],
  rubble: () => [jitterGeo(new THREE.IcosahedronGeometry(1, 0), 0.7, 11), new THREE.MeshStandardMaterial({ color: 0x5e5a54, roughness: 0.95, flatShading: true })],
  wood: () => { const g = new THREE.BoxGeometry(0.18, 1, 0.12, 1, 3, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (1 - Math.abs(y) * 1.2)); } g.computeVertexNormals(); return [g, new THREE.MeshStandardMaterial({ color: 0x8a5f37, roughness: 0.8 })]; },
  charcoal: () => [jitterGeo(new THREE.BoxGeometry(0.3, 1, 0.3), 0.5, 5), new THREE.MeshStandardMaterial({ color: 0x141110, roughness: 1, emissive: new THREE.Color(0.9, 0.25, 0.04), emissiveIntensity: 0.6, flatShading: true })],
  crystal: () => { const g = new THREE.OctahedronGeometry(1, 0); g.scale(0.45, 1.3, 0.45); return [g, new THREE.MeshPhysicalMaterial({ color: 0xbfe3ff, metalness: 0, roughness: 0.05, transmission: 0.6, thickness: 0.2, ior: 1.6, emissive: new THREE.Color(0.25, 0.5, 0.9), emissiveIntensity: 0.6, flatShading: true })]; },
  ice: () => { const g = jitterGeo(new THREE.TetrahedronGeometry(1, 0), 0.5, 19); g.scale(0.7, 1.2, 0.7); return [g, new THREE.MeshPhysicalMaterial({ color: 0xd8f0ff, roughness: 0.08, transmission: 0.45, thickness: 0.1, emissive: new THREE.Color(0.2, 0.4, 0.55), emissiveIntensity: 0.25, flatShading: true })]; },
  plate: () => { const g = new THREE.BoxGeometry(1, 0.08, 0.7, 4, 1, 3); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, p.getY(i) + x * x * 0.35); } g.computeVertexNormals(); return [g, new THREE.MeshStandardMaterial({ color: 0x9a9da3, metalness: 1, roughness: 0.32 })]; },
  brick: () => [new THREE.BoxGeometry(1, 0.5, 0.48), new THREE.MeshStandardMaterial({ color: 0x6d655c, roughness: 0.92 })],
  glow: () => [new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1) })]
};

export class Debris {
  constructor(scene, cap = 160) {
    this.scene = scene;
    this.kinds = {};
    for (const [k, make] of Object.entries(KINDS)) {
      const [geo, mat] = make();
      const mesh = new THREE.InstancedMesh(geo, mat, cap);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.count = 0; mesh.frustumCulled = false;
      if (k === 'glow') { mesh.castShadow = false; mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); }
      scene.add(mesh);
      this.kinds[k] = { mesh, items: [], cap };
    }
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._e = new THREE.Euler();
    this._seed = 9;
  }
  rnd() { this._seed = (this._seed * 16807) % 2147483647; return this._seed / 2147483647; }

  spawn({ kind = 'stone', count = 8, pos, dir = [0, 1, 0], spread = 1, speed = [2, 5], size = [0.04, 0.09], spin = 10, life = [1.6, 2.6], bounce = 0.32, positions = null, color = null, stretch = [1, 1, 1] }) {
    const K = this.kinds[kind];
    for (let i = 0; i < count; i++) {
      if (K.items.length >= K.cap) K.items.shift();
      const d = new THREE.Vector3(...dir).normalize();
      const r = new THREE.Vector3(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).multiplyScalar(2 * spread);
      const v = d.add(r).normalize().multiplyScalar(speed[0] + (speed[1] - speed[0]) * this.rnd());
      const p0 = positions ? positions[i % positions.length] : pos;
      const s = size[0] + (size[1] - size[0]) * this.rnd();
      K.items.push({ p: new THREE.Vector3(...p0), v, q: new THREE.Quaternion().setFromEuler(new THREE.Euler(this.rnd() * 6, this.rnd() * 6, this.rnd() * 6)), w: new THREE.Vector3(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).multiplyScalar(spin), s, sv: new THREE.Vector3(stretch[0], stretch[1], stretch[2]), age: 0, life: life[0] + (life[1] - life[0]) * this.rnd(), bounce, color });
    }
  }

  update(dt) {
    for (const [k, K] of Object.entries(this.kinds)) {
      K.items = K.items.filter((it) => (it.age += dt) < it.life);
      let n = 0;
      for (const it of K.items) {
        it.v.y -= 9.8 * dt;
        it.p.addScaledVector(it.v, dt);
        const half = it.s * 0.6;
        if (it.p.y < half) {
          it.p.y = half;
          if (it.v.y < 0) { it.v.y = -it.v.y * it.bounce; it.v.x *= 0.55; it.v.z *= 0.55; it.w.multiplyScalar(0.5); }
        }
        it.w.multiplyScalar(Math.exp(-dt * 0.8));
        const wl = it.w.length();
        if (wl > 1e-4) { this._q.setFromAxisAngle(this._s.copy(it.w).divideScalar(wl), wl * dt); it.q.premultiply(this._q); }
        const shrink = Math.min(1, (it.life - it.age) / 0.45);
        this._s.copy(it.sv).multiplyScalar(it.s * shrink);
        this._m.compose(it.p, it.q, this._s);
        K.mesh.setMatrixAt(n, this._m);
        if (K.mesh.instanceColor && it.color) K.mesh.instanceColor.setXYZ(n, it.color[0] * shrink, it.color[1] * shrink, it.color[2] * shrink);
        n++;
      }
      K.mesh.count = n;
      K.mesh.instanceMatrix.needsUpdate = true;
      if (K.mesh.instanceColor) K.mesh.instanceColor.needsUpdate = true;
    }
  }

  get live() { return Object.values(this.kinds).reduce((a, K) => a + K.items.length, 0); }
  clear() { for (const K of Object.values(this.kinds)) { K.items.length = 0; K.mesh.count = 0; } }
}
