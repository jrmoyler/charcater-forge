import * as THREE from 'three';

/**
 * Pooled particle system. CPU-simulated (deterministic seeded variation),
 * drawn as one instanced quad per particle with procedural shapes in the
 * shader — no sprite sheets, no stock textures.
 *
 * Shapes: glow, spark (velocity-stretched with a hot head), smoke (lit fbm
 * billow), shard (faceted, rotating), ember (flickering), droplet
 * (stretched, specular), dust (grainy puff), ring, flame (licking tongue),
 * mote.
 */
export const P = Object.freeze({ GLOW: 0, SPARK: 1, SMOKE: 2, SHARD: 3, EMBER: 4, DROP: 5, DUST: 6, RING: 7, FLAME: 8, MOTE: 9 });

const VERT = /* glsl */`
attribute vec3 iPos; attribute vec3 iVel; attribute vec4 iCol; attribute vec4 iSize; attribute vec4 iMisc;
varying vec4 vCol; varying vec2 vUv; varying vec4 vMisc; varying float vFade;
uniform float uFloorFade;
void main(){
  vCol = iCol; vUv = uv; vMisc = iMisc;
  float type = iMisc.y;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  vec2 q = position.xy;
  float size = iSize.x;
  if (type == 1.0 || type == 5.0) {
    // stretch along the screen-space velocity: a spark is a streak, not a dot
    vec3 v1 = (modelViewMatrix * vec4(iPos + iVel * 0.016, 1.0)).xyz;
    vec2 d = (v1.xy / -v1.z) - (mv.xy / -mv.z);
    float l = length(d);
    vec2 ax = l > 1e-6 ? d / l : vec2(1.0, 0.0);
    vec2 ay = vec2(-ax.y, ax.x);
    float stretch = 1.0 + iSize.y * length(iVel) * 0.06;
    mv.xy += (ax * q.x * size * stretch + ay * q.y * size * 0.35);
  } else {
    float c = cos(iMisc.x), s = sin(iMisc.x);
    mv.xy += mat2(c, -s, s, c) * q * size;
  }
  // fade where the quad would slice into the floor or the near plane
  vFade = clamp(iPos.y / max(size * uFloorFade, 0.001) + 0.15, 0.0, 1.0) * clamp((-mv.z - 0.3) / 0.6, 0.0, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */`
varying vec4 vCol; varying vec2 vUv; varying vec4 vMisc; varying float vFade;
uniform float uTime;
float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),u.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*n2(p); p*=2.1; a*=0.5; } return s; }
void main(){
  vec2 p = vUv * 2.0 - 1.0; float r = length(p);
  float type = vMisc.y, life = vMisc.z, seed = vMisc.w;
  float a = 0.0; vec3 col = vCol.rgb;
  if (type == 0.0) { a = exp(-r * r * 4.5) ; }
  else if (type == 1.0) { float core = exp(-p.y*p.y*14.0) * smoothstep(1.0, 0.2, abs(p.x)); a = core * (0.55 + 0.45 * smoothstep(-1.0, 0.8, p.x)); col *= 1.0 + 1.5 * exp(-p.y*p.y*60.0); }
  else if (type == 2.0) {
    float n = fbm(p * 1.6 + seed * 17.0 + vec2(0.0, life * 0.8));
    float m = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.9);
    float lit = 0.6 + 0.55 * clamp(-p.y * 0.6 + (n - 0.5), -1.0, 1.0);
    a = m * (0.55 + 0.45 * n); col *= lit;
  }
  else if (type == 3.0) {
    vec2 q = abs(p); float tri = max(q.x * 0.9 + p.y * 0.45, -p.y) ; float d = 1.0 - tri;
    a = smoothstep(0.0, 0.08, d); col *= 0.6 + 0.9 * smoothstep(0.35, 0.0, abs(p.x - p.y * 0.3)) + 0.4 * (1.0 - d);
  }
  else if (type == 4.0) { float fl = 0.65 + 0.35 * sin(uTime * 23.0 + seed * 40.0); a = exp(-r * r * 9.0) * fl; col *= 1.0 + exp(-r*r*40.0); }
  else if (type == 5.0) { a = smoothstep(1.0, 0.5, r) ; col = mix(col, vec3(1.2), smoothstep(0.5, 0.0, length(p - vec2(0.3, 0.3)))); }
  else if (type == 6.0) { float n = fbm(p * 2.5 + seed * 9.0); a = smoothstep(1.0, 0.1, r + (n - 0.5) * 0.7) * (0.35 + 0.65 * n) * (0.7 + 0.3 * h(floor(p * 18.0) + seed)); col *= 0.75 + 0.45 * n; }
  else if (type == 7.0) { a = smoothstep(0.1, 0.0, abs(r - 0.8)) ; }
  else if (type == 8.0) {
    float n = fbm(vec2(p.x * 2.0, p.y * 1.4 - uTime * 3.5) + seed * 13.0);
    float shape = smoothstep(1.0, 0.0, length(vec2(p.x * (1.4 + p.y * 0.6), (p.y + 0.35) * 0.75)) + (n - 0.5) * 0.8);
    a = shape; col = mix(col, col * vec3(1.4, 0.8, 0.5), smoothstep(-0.6, 0.8, p.y)); col *= 0.6 + n;
  }
  else { a = exp(-r * r * 12.0); }
  a *= vCol.a * vFade;
  if (a < 0.002) discard;
  gl_FragColor = vec4(col * a, a);
}`;

function makeMaterial(additive) {
  // Premultiplied output: the additive pool adds light, the alpha pool composites smoke over the scene.
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    uniforms: { uTime: { value: 0 }, uFloorFade: { value: 0.6 } },
    transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor
  });
}

class Pool {
  constructor(scene, cap, additive, renderOrder) {
    this.cap = cap;
    this.n = 0;
    this.p = new Float32Array(cap * 3); this.v = new Float32Array(cap * 3);
    this.c0 = new Float32Array(cap * 4); this.c1 = new Float32Array(cap * 4);
    this.size = new Float32Array(cap * 2); this.stretch = new Float32Array(cap);
    this.life = new Float32Array(cap); this.age = new Float32Array(cap);
    this.rot = new Float32Array(cap); this.spin = new Float32Array(cap); this.type = new Float32Array(cap); this.seed = new Float32Array(cap);
    this.phys = new Float32Array(cap * 4); // gravity, drag, bounce, turbulence
    this.alphaCurve = new Float32Array(cap); // 0: fade out, 1: puff (in then out)
    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 2);
    geo.index = quad.index; geo.attributes.position = quad.attributes.position; geo.attributes.uv = quad.attributes.uv;
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aVel = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aMisc = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.aPos); geo.setAttribute('iVel', this.aVel); geo.setAttribute('iCol', this.aCol); geo.setAttribute('iSize', this.aSize); geo.setAttribute('iMisc', this.aMisc);
    geo.instanceCount = 0;
    this.geo = geo;
    this.mat = makeMaterial(additive);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    scene.add(this.mesh);
  }
  spawn() {
    if (this.n >= this.cap) return -1;
    return this.n++;
  }
  kill(i) {
    const j = --this.n;
    if (i === j) return;
    const cp = (arr, k) => { for (let q = 0; q < k; q++) arr[i * k + q] = arr[j * k + q]; };
    cp(this.p, 3); cp(this.v, 3); cp(this.c0, 4); cp(this.c1, 4); cp(this.size, 2); cp(this.phys, 4);
    for (const a of [this.stretch, this.life, this.age, this.rot, this.spin, this.type, this.seed, this.alphaCurve]) a[i] = a[j];
  }
}

export class Particles {
  constructor(scene, { cap = 7000 } = {}) {
    this.add = new Pool(scene, cap, true, 20);
    this.alpha = new Pool(scene, Math.floor(cap * 0.6), false, 10);
    this.time = 0;
    this._seed = 1;
    this.scale = 1;
  }

  rnd() { this._seed = (this._seed * 16807) % 2147483647; return this._seed / 2147483647; }
  range(r) { return Array.isArray(r) ? r[0] + (r[1] - r[0]) * this.rnd() : r; }

  /**
   * Emit a burst. `dir` + `spread` (radians) define a cone; `shell` emits on a
   * sphere shell; `velocity` adds an inherited velocity (from a weapon).
   */
  emit(o) {
    const pool = o.blend === 'alpha' ? this.alpha : this.add;
    const count = Math.round((o.count ?? 10) * this.scale);
    const dir = o.dir ? new THREE.Vector3(...o.dir).normalize() : new THREE.Vector3(0, 1, 0);
    const tmp = new THREE.Vector3(), ortho1 = new THREE.Vector3(), ortho2 = new THREE.Vector3();
    ortho1.copy(Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).cross(dir).normalize();
    ortho2.crossVectors(dir, ortho1);
    const spread = o.spread ?? Math.PI;
    for (let k = 0; k < count; k++) {
      const i = pool.spawn();
      if (i < 0) return;
      // direction inside the cone (uniform on the cap)
      const cosT = 1 - this.rnd() * (1 - Math.cos(spread));
      const sinT = Math.sqrt(1 - cosT * cosT), ph = this.rnd() * Math.PI * 2;
      tmp.copy(dir).multiplyScalar(cosT).addScaledVector(ortho1, Math.cos(ph) * sinT).addScaledVector(ortho2, Math.sin(ph) * sinT);
      if (o.flatten) { tmp.y *= o.flatten; tmp.normalize(); }
      const sp = this.range(o.speed ?? [1, 3]);
      const jit = o.jitter ?? 0;
      const base = o.positions ? o.positions[k % o.positions.length] : o.pos;
      pool.p[i * 3] = base[0] + (this.rnd() - 0.5) * 2 * jit + (o.ring ? tmp.x * o.ring : 0);
      pool.p[i * 3 + 1] = base[1] + (this.rnd() - 0.5) * 2 * jit * (o.jitterY ?? 1) + (o.ring ? tmp.y * o.ring * (o.ringY ?? 1) : 0);
      pool.p[i * 3 + 2] = base[2] + (this.rnd() - 0.5) * 2 * jit + (o.ring ? tmp.z * o.ring : 0);
      const iv = o.velocity ?? [0, 0, 0];
      pool.v[i * 3] = tmp.x * sp + iv[0]; pool.v[i * 3 + 1] = tmp.y * sp + iv[1]; pool.v[i * 3 + 2] = tmp.z * sp + iv[2];
      const c = o.color ?? [1, 1, 1], ce = o.colorEnd ?? c;
      const vary = o.colorVary ?? 0, cv = 1 - vary + this.rnd() * vary * 2;
      pool.c0.set([c[0] * cv, c[1] * cv, c[2] * cv, o.alpha ?? 1], i * 4);
      pool.c1.set([ce[0] * cv, ce[1] * cv, ce[2] * cv, o.alphaEnd ?? 0], i * 4);
      const s0 = this.range(o.size ?? 0.05);
      pool.size[i * 2] = s0; pool.size[i * 2 + 1] = s0 * (o.sizeEnd ?? 1);
      pool.stretch[i] = o.stretch ?? 0;
      pool.life[i] = this.range(o.life ?? [0.3, 0.6]); pool.age[i] = o.age ?? 0;
      pool.rot[i] = this.rnd() * Math.PI * 2; pool.spin[i] = (this.rnd() - 0.5) * 2 * (o.spin ?? 0);
      pool.type[i] = o.type ?? 0; pool.seed[i] = this.rnd();
      pool.phys.set([o.gravity ?? 0, o.drag ?? 0, o.bounce ?? -1, o.turbulence ?? 0], i * 4);
      pool.alphaCurve[i] = o.puff ? 1 : 0;
    }
  }

  update(dt) {
    this.time += dt;
    for (const pool of [this.add, this.alpha]) {
      pool.mat.uniforms.uTime.value = this.time;
      let i = 0;
      while (i < pool.n) {
        pool.age[i] += dt;
        if (pool.age[i] >= pool.life[i]) { pool.kill(i); continue; }
        if (pool.age[i] < 0) { i++; continue; }
        const g = pool.phys[i * 4], drag = pool.phys[i * 4 + 1], bounce = pool.phys[i * 4 + 2], turb = pool.phys[i * 4 + 3];
        const d = Math.exp(-drag * dt);
        let vx = pool.v[i * 3] * d, vy = pool.v[i * 3 + 1] * d - g * dt, vz = pool.v[i * 3 + 2] * d;
        if (turb > 0) {
          const px = pool.p[i * 3], pz = pool.p[i * 3 + 2], s = pool.seed[i] * 10;
          vx += Math.sin(pz * 2.3 + this.time * 1.7 + s) * turb * dt;
          vz += Math.cos(px * 2.1 + this.time * 1.3 + s) * turb * dt;
          vy += Math.sin(px * 1.7 + pz * 1.1 + this.time + s) * turb * 0.4 * dt;
        }
        let y = pool.p[i * 3 + 1] + vy * dt;
        if (bounce >= 0 && y < 0.005) { y = 0.005; vy = -vy * bounce; vx *= 0.6; vz *= 0.6; }
        pool.p[i * 3] += vx * dt; pool.p[i * 3 + 1] = y; pool.p[i * 3 + 2] += vz * dt;
        pool.v[i * 3] = vx; pool.v[i * 3 + 1] = vy; pool.v[i * 3 + 2] = vz;
        pool.rot[i] += pool.spin[i] * dt;
        i++;
      }
      // upload
      for (let k = 0; k < pool.n; k++) {
        const born = pool.age[k] >= 0 ? 1 : 0;
        const u = Math.max(0, pool.age[k]) / pool.life[k];
        const fadeIn = (pool.alphaCurve[k] ? Math.min(1, u * 6) : 1) * born;
        pool.aPos.array.set([pool.p[k * 3], pool.p[k * 3 + 1], pool.p[k * 3 + 2]], k * 3);
        pool.aVel.array.set([pool.v[k * 3], pool.v[k * 3 + 1], pool.v[k * 3 + 2]], k * 3);
        const c0 = k * 4;
        const e = u * u * (3 - 2 * u);
        pool.aCol.array[c0] = pool.c0[c0] + (pool.c1[c0] - pool.c0[c0]) * e;
        pool.aCol.array[c0 + 1] = pool.c0[c0 + 1] + (pool.c1[c0 + 1] - pool.c0[c0 + 1]) * e;
        pool.aCol.array[c0 + 2] = pool.c0[c0 + 2] + (pool.c1[c0 + 2] - pool.c0[c0 + 2]) * e;
        pool.aCol.array[c0 + 3] = (pool.c0[c0 + 3] + (pool.c1[c0 + 3] - pool.c0[c0 + 3]) * u) * fadeIn;
        const s = pool.size[k * 2] + (pool.size[k * 2 + 1] - pool.size[k * 2]) * Math.sqrt(u);
        pool.aSize.array[k * 4] = s; pool.aSize.array[k * 4 + 1] = pool.stretch[k];
        pool.aMisc.array.set([pool.rot[k], pool.type[k], u, pool.seed[k]], k * 4);
      }
      for (const a of [pool.aPos, pool.aVel, pool.aCol, pool.aSize, pool.aMisc]) { a.needsUpdate = true; a.clearUpdateRanges(); a.addUpdateRange(0, pool.n * a.itemSize); }
      pool.geo.instanceCount = pool.n;
    }
  }

  get live() { return this.add.n + this.alpha.n; }

  clear() { this.add.n = 0; this.alpha.n = 0; }
}
