import * as THREE from 'three';

/**
 * Procedural effect meshes. Every one is a small shader, premultiplied and
 * additive unless noted, driven by a 0..1 `u` and the effect clock.
 */
const ADD = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor };
const NOISE = /* glsl */`
float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),u.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*n2(p); p*=2.1; a*=0.5; } return s; }`;
const BASIC_VERT = 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }';
const BILLBOARD_VERT = 'uniform float uScale; uniform float uRot; varying vec2 vUv; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(0.0,0.0,0.0,1.0); float c=cos(uRot), s=sin(uRot); mv.xy += mat2(c,-s,s,c) * position.xy * uScale; gl_Position = projectionMatrix * mv; }';

function shader(frag, uniforms, opts = {}, vert = BASIC_VERT) {
  return new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: { uU: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(1, 1, 1) }, uColor2: { value: new THREE.Color(1, 1, 1) }, uAlpha: { value: 1 }, ...uniforms }, ...ADD, ...opts });
}

/** Expanding ring (floor or oriented by the caller). */
export function ring({ color = [1, 1, 1], color2 = null, width = 0.12, noise = 0.4 } = {}) {
  const mat = shader(NOISE + /* glsl */`
    uniform float uU, uTime, uAlpha, uWidth, uNoise; uniform vec3 uColor, uColor2; varying vec2 vUv;
    void main(){ vec2 p = vUv*2.0-1.0; float r = length(p); float a = atan(p.y,p.x);
      float rr = uU; float w = uWidth * (1.0 - uU*0.6);
      float band = smoothstep(w, 0.0, abs(r - rr)) * smoothstep(1.0, 0.92, r);
      float br = mix(1.0, fbm(vec2(a*4.0, r*6.0 - uTime*2.0)) * 1.6, uNoise);
      float inner = smoothstep(rr, rr - 0.5, r) * 0.15 * (1.0 - uU);
      vec3 c = mix(uColor, uColor2, smoothstep(0.0, w, abs(r-rr)));
      float al = (band * br + inner) * (1.0 - uU) * uAlpha;
      gl_FragColor = vec4(c * al, al); }`, { uWidth: { value: width }, uNoise: { value: noise }, uColor2: { value: new THREE.Color(...(color2 ?? color)) } });
  mat.uniforms.uColor.value.setRGB(...color);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  m.renderOrder = 25;
  return m;
}

/** Camera-facing star flare: core glow + 4..8 anamorphic spikes. */
export function flare({ color = [1, 1, 1], spikes = 4, sharp = 30, stretch = 3 } = {}) {
  const mat = shader(/* glsl */`
    uniform float uU, uAlpha, uSpikes, uSharp, uStretch; uniform vec3 uColor; varying vec2 vUv;
    void main(){ vec2 p = vUv*2.0-1.0; float r = length(p); float a = atan(p.y,p.x);
      float core = exp(-r*r*40.0) * 1.2 + exp(-r*r*8.0) * 0.12;
      float sp = pow(abs(cos(a * uSpikes * 0.5)), uSharp) * exp(-r * 4.0) * 0.6;
      float ana = exp(-abs(p.y) * 90.0) * exp(-abs(p.x) * (4.0 / uStretch)) * 0.35;
      float al = (core + sp + ana) * uAlpha * 0.55 * smoothstep(1.0, 0.7, r);
      gl_FragColor = vec4(uColor * al, min(al, 1.0)); }`, { uScale: { value: 1 }, uRot: { value: 0 }, uSpikes: { value: spikes }, uSharp: { value: sharp }, uStretch: { value: stretch } }, {}, BILLBOARD_VERT);
  mat.uniforms.uColor.value.setRGB(...color);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  m.frustumCulled = false; m.renderOrder = 40;
  return m;
}

/** Beam/conduit along +Z (length 1), radius 1: scroll, fresnel core, flicker. */
export function beam({ color = [1, 1, 1], core = [1, 1, 1], scroll = 6, pulse = 0 } = {}) {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 24, 32, true); geo.rotateX(Math.PI / 2); geo.translate(0, 0, 0.5);
  const mat = shader(NOISE + /* glsl */`
    uniform float uU, uTime, uAlpha, uScroll, uPulse; uniform vec3 uColor, uColor2; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
    void main(){ float f = abs(dot(vN, vV)); float rim = pow(1.0 - f, 1.6); float coreL = pow(f, 4.0);
      float n = fbm(vec2(vUv.x * 6.0, vUv.y * 22.0 - uTime * uScroll));
      float pulse = 0.75 + 0.25 * sin(vUv.y * 40.0 - uTime * 30.0) * uPulse;
      vec3 c = uColor * (0.4 + n) * (rim * 0.8 + 0.2) + uColor2 * coreL * 1.2;
      float ends = smoothstep(0.0, 0.02, vUv.y) * smoothstep(1.0, 0.97, vUv.y);
      float al = (rim * 0.6 + coreL) * (0.6 + n * 0.6) * pulse * ends * uAlpha;
      gl_FragColor = vec4(c * al, al); }`, { uScroll: { value: scroll }, uPulse: { value: pulse } }, { side: THREE.DoubleSide });
  mat.uniforms.uColor.value.setRGB(...color); mat.uniforms.uColor2.value.setRGB(...core);
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 28;
  return m;
}

/** Shield shell: hex lattice, fresnel, impact ripple and crack lines from uHit. */
export function bubble({ color = [0.4, 0.8, 1], radius = 1, segments = 48 } = {}) {
  const geo = new THREE.SphereGeometry(radius, segments, segments / 2);
  const mat = shader(NOISE + /* glsl */`
    uniform float uU, uTime, uAlpha, uRipple, uCrack; uniform vec3 uColor, uHit; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
    float hex(vec2 p){ p.x *= 1.1547; p.y += mod(floor(p.x), 2.0) * 0.5; p = abs(fract(p) - 0.5); return abs(max(p.x * 1.5 + p.y, p.y * 2.0) - 1.0); }
    void main(){ float f = 1.0 - abs(dot(vN, vV)); float fres = pow(f, 2.5);
      float d = acos(clamp(dot(normalize(vN), normalize(uHit)), -1.0, 1.0));
      float wave = smoothstep(0.18, 0.0, abs(d - uRipple * 2.2)) * (1.0 - uRipple);
      float grid = smoothstep(0.08, 0.0, hex(vUv * vec2(28.0, 14.0)));
      float spot = exp(-d * d * 18.0) * (1.0 - uRipple);
      float crack = smoothstep(0.04, 0.0, abs(fbm(vUv * vec2(30.0, 15.0)) - 0.5)) * uCrack * smoothstep(1.2, 0.0, d);
      float al = (fres * 0.5 + grid * (0.12 + wave * 1.5 + spot) + wave * 0.6 + spot * 1.2 + crack * 1.5) * uAlpha;
      gl_FragColor = vec4(uColor * al * (1.0 + spot * 2.0), al); }`, { uHit: { value: new THREE.Vector3(0, 0, 1) }, uRipple: { value: 0 }, uCrack: { value: 0 } }, { side: THREE.DoubleSide });
  mat.uniforms.uColor.value.setRGB(...color);
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 26;
  return m;
}

/** Floor or vertical disk: swirling accretion / vortex (orbital well, overload). */
export function vortex({ color = [0.6, 0.4, 1], color2 = [1, 0.9, 1], arms = 3 } = {}) {
  const mat = shader(NOISE + /* glsl */`
    uniform float uU, uTime, uAlpha, uArms; uniform vec3 uColor, uColor2; varying vec2 vUv;
    void main(){ vec2 p = vUv*2.0-1.0; float r = length(p); float a = atan(p.y,p.x);
      float sw = a + 3.0 / (r + 0.15) - uTime * 2.5;
      float armsV = pow(0.5 + 0.5 * sin(sw * uArms), 3.0);
      float n = fbm(vec2(sw * 1.3, r * 5.0));
      float disk = smoothstep(1.0, 0.55, r) * smoothstep(0.08, 0.28, r);
      float horizon = smoothstep(0.2, 0.12, r);
      float lens = smoothstep(0.03, 0.0, abs(r - 0.25)) * 1.5;
      vec3 c = mix(uColor, uColor2, armsV * n) ;
      float al = (disk * (0.25 + armsV * n * 1.4) + lens) * uAlpha;
      gl_FragColor = vec4(c * al * (1.0 - horizon), al); }`, { uArms: { value: arms } }, { side: THREE.DoubleSide });
  mat.uniforms.uColor.value.setRGB(...color); mat.uniforms.uColor2.value.setRGB(...color2);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  m.renderOrder = 24;
  return m;
}

/** Lightning: a camera-facing jagged ribbon between two points, regenerated as it flickers. */
export class Bolt {
  constructor({ color = [0.7, 0.85, 1], width = 0.05, segments = 22, branches = 2 } = {}) {
    this.segments = segments; this.width = width; this.branches = branches;
    const n = (segments + 1) * (1 + branches);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(n * 2), 1));
    geo.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(n * 2), 1));
    const idx = [];
    for (let b = 0; b <= branches; b++) for (let i = 0; i < segments; i++) { const a = (b * (segments + 1) + i) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: 'attribute float aSide; attribute float aT; varying float vS; varying float vT; void main(){ vS = aSide; vT = aT; gl_Position = projectionMatrix * viewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uAlpha; varying float vS; varying float vT; void main(){ float c = exp(-vS*vS*6.0); float core = exp(-vS*vS*40.0); float al = (c*0.6 + core) * uAlpha * smoothstep(0.0,0.05,vT) * smoothstep(1.0,0.9,vT); gl_FragColor = vec4((uColor * c + vec3(1.0) * core * 1.5) * al * 2.0, al); }',
      uniforms: { uColor: { value: new THREE.Color(...color) }, uAlpha: { value: 1 } }, ...ADD
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 35;
    this._seed = 1;
  }
  rnd() { this._seed = (this._seed * 16807) % 2147483647; return this._seed / 2147483647 - 0.5; }
  set(a, b, camera, { jag = 0.18, width = this.width, arch = 0 } = {}) {
    const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b);
    const pos = this.geo.attributes.position.array, side = this.geo.attributes.aSide.array, tt = this.geo.attributes.aT.array;
    const len = A.distanceTo(Bv);
    const build = (start, end, offset, scaleJag, w) => {
      const pts = [];
      const dir = end.clone().sub(start);
      for (let i = 0; i <= this.segments; i++) {
        const t = i / this.segments;
        const p = start.clone().addScaledVector(dir, t);
        const env = Math.sin(Math.PI * t);
        p.add(new THREE.Vector3(this.rnd(), this.rnd(), this.rnd()).multiplyScalar(jag * scaleJag * env * len * 0.35));
        p.y += arch * env * len * 0.3;
        pts.push(p);
      }
      for (let i = 0; i <= this.segments; i++) {
        const p = pts[i], q = pts[Math.min(this.segments, i + 1)], r = pts[Math.max(0, i - 1)];
        const tang = q.clone().sub(r).normalize();
        const view = camera.position.clone().sub(p).normalize();
        const n = tang.clone().cross(view).normalize().multiplyScalar(w * (1 - 0.6 * (i / this.segments)));
        const k = (offset + i) * 2;
        pos.set([p.x + n.x, p.y + n.y, p.z + n.z], k * 3); pos.set([p.x - n.x, p.y - n.y, p.z - n.z], k * 3 + 3);
        side[k] = 1; side[k + 1] = -1; tt[k] = tt[k + 1] = i / this.segments;
      }
      return pts;
    };
    const main = build(A, Bv, 0, 1, width);
    for (let b = 1; b <= this.branches; b++) {
      const from = main[Math.floor(this.segments * (0.25 + 0.5 * (this.rnd() + 0.5)))];
      const to = from.clone().add(new THREE.Vector3(this.rnd(), this.rnd() * 0.6, this.rnd()).multiplyScalar(len * 0.5));
      build(from, to, b * (this.segments + 1), 0.8, width * 0.45);
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.aSide.needsUpdate = true; this.geo.attributes.aT.needsUpdate = true;
  }
}

/** Triangle field on the floor between three points: edge glow and inner interference. */
export function fieldTriangle(points, { color = [0.6, 0.5, 1] } = {}) {
  const geo = new THREE.BufferGeometry();
  const p = points.flatMap((q) => [q[0], 0.02, q[2]]);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('aBary', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1], 3));
  geo.setAttribute('aWorld', new THREE.Float32BufferAttribute(p, 3));
  const mat = new THREE.ShaderMaterial({
    vertexShader: 'attribute vec3 aBary; attribute vec3 aWorld; varying vec3 vB; varying vec3 vW; void main(){ vB = aBary; vW = aWorld; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: NOISE + `uniform float uU, uTime, uAlpha; uniform vec3 uColor; varying vec3 vB; varying vec3 vW;
      void main(){ float e = min(min(vB.x, vB.y), vB.z); float edge = exp(-e * 60.0) * 1.6 + exp(-e * 12.0) * 0.4;
        float inter = 0.5 + 0.5 * sin((vB.x - vB.y) * 60.0 + uTime * 3.0) * sin((vB.y - vB.z) * 60.0 - uTime * 2.0);
        float n = fbm(vW.xz * 3.0 + uTime * 0.4);
        float grow = smoothstep(uU * 1.2, uU * 1.2 - 0.2, 1.0 - max(max(vB.x, vB.y), vB.z));
        float al = (edge + inter * 0.08 * n + n * 0.06) * uAlpha * grow;
        gl_FragColor = vec4(uColor * al, al); }`,
    uniforms: { uU: { value: 0 }, uTime: { value: 0 }, uAlpha: { value: 1 }, uColor: { value: new THREE.Color(...color) } }, ...ADD, side: THREE.DoubleSide
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 6;
  return m;
}

/** Vertical light column (summons, armor call, anchor spawn). */
export function column({ color = [1, 0.8, 0.4], height = 3, radius = 0.5 } = {}) {
  const geo = new THREE.CylinderGeometry(radius, radius * 1.15, height, 32, 1, true); geo.translate(0, height / 2, 0);
  const mat = shader(NOISE + /* glsl */`
    uniform float uU, uTime, uAlpha; uniform vec3 uColor; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
    void main(){ float f = 1.0 - abs(dot(vN, vV)); float n = fbm(vec2(vUv.x * 10.0, vUv.y * 3.0 - uTime * 1.5));
      float fall = pow(1.0 - vUv.y, 1.6); float al = (pow(f, 1.5) * 0.7 + n * 0.3) * fall * uAlpha;
      gl_FragColor = vec4(uColor * al, al); }`, {}, { side: THREE.DoubleSide });
  mat.uniforms.uColor.value.setRGB(...color);
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 22;
  return m;
}

/** A skinned shell that rides the fighter's skeleton (armor call, stance aura, instability). */
export function skinnedShell(fighter, { color = [1, 0.8, 0.4], mode = 'armor', inflate = 0.012 } = {}) {
  const shells = [];
  fighter.model.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const mat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */`
        #include <common>
        #include <skinning_pars_vertex>
        uniform float uInflate; varying vec3 vN; varying vec3 vV; varying vec3 vP; varying float vH;
        void main(){
          #include <skinbase_vertex>
          #include <begin_vertex>
          #include <beginnormal_vertex>
          #include <skinnormal_vertex>
          #include <skinning_vertex>
          vec3 n = normalize(objectNormal);
          transformed += n * uInflate * 100.0;
          vec4 w = modelMatrix * vec4(transformed, 1.0);
          vN = normalize(mat3(modelMatrix) * n); vV = normalize(cameraPosition - w.xyz); vP = w.xyz; vH = w.y;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: NOISE + /* glsl */`
        uniform float uU, uTime, uAlpha, uMode, uBase; uniform vec3 uColor; varying vec3 vN; varying vec3 vV; varying vec3 vP; varying float vH;
        void main(){
          float f = 1.0 - abs(dot(normalize(vN), vV)); float fres = pow(f, 2.2);
          float scan = uBase + uU * 2.2;                                   // the materialise front sweeps up the body
          float front = smoothstep(0.12, 0.0, abs(vH - scan));
          float below = step(vH, scan);
          vec2 q = vec2(atan(vN.x, vN.z) * 4.0, vH * 9.0);
          vec2 g = abs(fract(q) - 0.5); float hexl = smoothstep(0.06, 0.0, min(g.x, g.y));
          float n = fbm(vP.xz * 6.0 + vec2(0.0, vH * 4.0) - uTime * (uMode > 1.5 ? 4.0 : 0.6));
          float al;
          if (uMode < 0.5) al = (front * 2.0 + below * (fres * 0.7 + hexl * 0.35)) ;                 // armor
          else if (uMode < 1.5) al = fres * (0.6 + 0.6 * n);                                         // stance aura
          else al = fres * step(0.55, n) * 1.6 + smoothstep(0.02, 0.0, abs(n - 0.55)) * 2.0;       // instability: tearing
          al *= uAlpha;
          gl_FragColor = vec4(uColor * al, al);
        }`,
      uniforms: { uU: { value: 0 }, uTime: { value: 0 }, uAlpha: { value: 1 }, uMode: { value: mode === 'armor' ? 0 : mode === 'aura' ? 1 : 2 }, uBase: { value: 0 }, uInflate: { value: inflate }, uColor: { value: new THREE.Color(...color) } },
      ...ADD
    });
    const shell = new THREE.SkinnedMesh(o.geometry, mat);
    shell.bind(o.skeleton, o.bindMatrix);
    shell.frustumCulled = false; shell.renderOrder = 27;
    o.parent.add(shell);
    shells.push(shell);
  });
  return {
    shells,
    set(u, t, alpha = 1, base = 0) { for (const s of shells) { const un = s.material.uniforms; un.uU.value = u; un.uTime.value = t; un.uAlpha.value = alpha; un.uBase.value = base; } },
    dispose() { for (const s of shells) { s.parent?.remove(s); s.material.dispose(); } }
  };
}
