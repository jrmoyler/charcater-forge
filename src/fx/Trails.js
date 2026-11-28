import * as THREE from 'three';
import { poseAt } from '../combat/core/rig.js';
import { MOVES } from '../combat/core/moves.js';

/**
 * Weapon trails sampled from the authoritative pose, not from particles: the
 * ribbon is the exact edge the host swept, sampled at quarter-tick spacing so
 * a 5-tick slash still reads as a smooth arc.
 */
const VERT = /* glsl */`attribute float aAge; attribute float aSide; varying float vAge; varying float vSide; varying vec3 vW;
void main(){ vAge = aAge; vSide = aSide; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = /* glsl */`
uniform vec3 uCore, uEdge; uniform float uFade, uOpacity, uTime, uStreak, uBaseCut;
varying float vAge; varying float vSide; varying vec3 vW;
float h(float x){ return fract(sin(x * 91.7) * 43758.5); }
float n1(float x){ float i=floor(x), f=fract(x); return mix(h(i), h(i+1.0), f*f*(3.0-2.0*f)); }
void main(){
  float age = clamp(vAge, 0.0, 1.0);
  float life = pow(1.0 - age, uFade);
  float tipGlow = exp(-(1.0 - vSide) * 9.0);           // the leading edge burns brightest
  float base = smoothstep(uBaseCut, 1.0, vSide);
  base *= base;
  float streak = mix(1.0, 0.45 + 0.9 * n1(vSide * 26.0 + age * 3.0 - uTime * 2.0), uStreak);
  float head = smoothstep(0.0, 0.08, age) * 0.65 + 0.35;  // fresh sample is a hard line, then it smears
  vec3 col = mix(uEdge, uCore, tipGlow) * (0.25 + tipGlow * 1.4);
  float a = life * base * streak * head * uOpacity;
  gl_FragColor = vec4(col * a, a);
}`;

export class Trails {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
    this.time = 0;
  }

  /**
   * Begin a trail for a fighter's current swing.
   * style: { core, edge, fade, window (ticks), baseFrac, streak, opacity, widthScale }
   */
  swing(f, swingId, style, getTick, extra = {}) {
    const N = 120;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 2 * 3), age = new Float32Array(N * 2), side = new Float32Array(N * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAge', new THREE.BufferAttribute(age, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    const idx = [];
    for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    for (let i = 0; i < N; i++) { side[i * 2] = 0; side[i * 2 + 1] = 1; }
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uCore: { value: new THREE.Color(...style.core) }, uEdge: { value: new THREE.Color(...style.edge) }, uFade: { value: style.fade ?? 1.6 }, uOpacity: { value: style.opacity ?? 1 }, uTime: { value: 0 }, uStreak: { value: style.streak ?? 0.6 }, uBaseCut: { value: style.baseCut ?? 0.05 } }
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; mesh.renderOrder = 30;
    this.scene.add(mesh);
    const m = MOVES[f.action?.move];
    const item = { f, swingId, style, getTick, mesh, geo, N, samples: [], last: null, move: m, startTick: f.action?.startTick, extra, done: false };
    this.items.push(item);
    return item;
  }

  update(dt) {
    this.time += dt;
    const keep = [];
    for (const it of this.items) {
      const now = it.getTick();
      const f = it.f;
      const live = f.action && f.action.swingId === it.swingId;
      if (live && it.move) {
        const a = f.action, m = it.move;
        const from = a.startTick + m.windup - 0.25, to = a.startTick + m.windup + m.active + (it.style.tailTicks ?? 1.5);
        let t = it.last === null ? Math.max(from, now - 6) : it.last + 0.25;
        for (; t <= Math.min(now, to); t += 0.25) {
          const p = poseAt(f, t);
          const bf = it.style.baseFrac ?? 0.35;
          const tip = it.extra.chain ? it.extra.chain() : p.tip;
          const base = [p.hand[0] + (tip[0] - p.hand[0]) * bf, p.hand[1] + (tip[1] - p.hand[1]) * bf, p.hand[2] + (tip[2] - p.hand[2]) * bf];
          it.samples.push({ t, base, tip });
          it.last = t;
        }
      }
      const win = it.style.window ?? 6;
      it.samples = it.samples.filter((s) => now - s.t < win).slice(-it.N);
      const pos = it.geo.attributes.position.array, age = it.geo.attributes.aAge.array;
      const n = it.samples.length;
      for (let i = 0; i < it.N; i++) {
        const s = it.samples[Math.min(n - 1, Math.max(0, n - 1 - i))];
        if (!s) { age[i * 2] = age[i * 2 + 1] = 2; continue; }
        pos.set(s.base, i * 6); pos.set(s.tip, i * 6 + 3);
        const ag = i >= n ? 2 : (now - s.t) / win;
        age[i * 2] = age[i * 2 + 1] = ag;
      }
      it.geo.attributes.position.needsUpdate = true; it.geo.attributes.aAge.needsUpdate = true;
      it.mesh.material.uniforms.uTime.value = this.time;
      if (!live && n === 0) { this.scene.remove(it.mesh); it.geo.dispose(); it.mesh.material.dispose(); continue; }
      keep.push(it);
    }
    this.items = keep;
  }

  get live() { return this.items.length; }
  clear() { for (const it of this.items) { this.scene.remove(it.mesh); it.geo.dispose(); it.mesh.material.dispose(); } this.items = []; }
}
