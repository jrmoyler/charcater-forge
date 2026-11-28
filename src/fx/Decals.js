import * as THREE from 'three';

/**
 * Floor decals, all procedural: scorch with cooling embers, radial impact
 * cracks, boot prints (pressed into snow, mud, ash or ice differently), wet
 * splash rings, frost blooms, formation sigils and blade gouges.
 * Premultiplied output so a scorch can darken the floor and glow at once.
 */
export const D = Object.freeze({ SCORCH: 0, CRACK: 1, BOOT: 2, WET: 3, FROST: 4, ASH: 5, MUD: 6, ICEPRINT: 7, SIGIL: 8, GOUGE: 9, SNOWPRINT: 10 });

const FRAG = /* glsl */`
uniform float uType, uAge, uLife, uSeed, uTime; uniform vec3 uColor; uniform vec2 uParams;
varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1)) + uSeed * 13.0) * 43758.5); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),u.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*n2(p); p*=2.07; a*=0.5; } return s; }
float sdBox(vec2 p, vec2 b){ vec2 d=abs(p)-b; return length(max(d,0.0))+min(max(d.x,d.y),0.0); }
float boot(vec2 p){ // sole: heel + ball, slightly turned in
  float heel = length((p - vec2(0.0, -0.55)) * vec2(1.25, 1.0)) - 0.28;
  float ball = length((p - vec2(0.02, 0.32)) * vec2(1.05, 0.8)) - 0.36;
  float arch = sdBox(p - vec2(0.0, -0.1), vec2(0.17, 0.35));
  return min(min(heel, ball), arch);
}
void main(){
  vec2 p = vUv * 2.0 - 1.0; float r = length(p);
  float life = clamp(uAge / uLife, 0.0, 1.0);
  float fade = 1.0 - smoothstep(0.7, 1.0, life);
  float fadeIn = smoothstep(0.0, 0.04, uAge);
  vec3 dark = vec3(0.0); float a = 0.0; vec3 emit = vec3(0.0);
  if (uType == 0.0) { // scorch with cooling embers
    float n = fbm(p * 3.0);
    float m = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.7);
    a = m * 0.92; dark = vec3(0.02, 0.018, 0.016);
    float heat = exp(-uAge * uParams.x) * smoothstep(0.6, 0.0, r + (n - 0.5) * 0.5);
    float cracks = smoothstep(0.08, 0.0, abs(fbm(p * 7.0 + 3.0) - 0.5));
    emit = vec3(2.6, 0.7, 0.12) * heat * (0.35 + cracks * 1.4) * (0.8 + 0.2 * sin(uTime * 9.0 + n * 20.0));
  } else if (uType == 1.0) { // radial impact cracks
    float ang = atan(p.y, p.x);
    float spokes = 0.0;
    for (int i = 0; i < 9; i++) { float t = float(i) / 9.0 * 6.2831 + h(vec2(float(i), 2.0)) * 0.6; float d = abs(sin(ang - t)) * r; spokes = max(spokes, smoothstep(0.03 * (1.1 - r), 0.0, d + (fbm(p * 6.0 + float(i)) - 0.5) * 0.05) * step(r, 0.35 + h(vec2(float(i), 7.0)) * 0.6)); }
    float rings = smoothstep(0.015, 0.0, abs(r - 0.3 - (fbm(p * 4.0) - 0.5) * 0.08)) * 0.8;
    float crater = smoothstep(0.32, 0.05, r);
    a = max(max(spokes, rings), crater * 0.65); dark = vec3(0.04, 0.038, 0.035);
  } else if (uType == 2.0 || uType == 6.0 || uType == 7.0 || uType == 10.0) { // prints
    float d = boot(p * vec2(1.0, 1.0));
    float tread = step(0.5, fract(p.y * 9.0 + n2(p * 4.0) * 0.3));
    if (uType == 10.0) { // snow: compressed, blue-shadowed, raised rim
      float inside = smoothstep(0.03, -0.03, d); float rim = smoothstep(0.1, 0.0, abs(d - 0.05));
      a = inside * 0.55 + rim * 0.3; dark = mix(vec3(0.45, 0.55, 0.72), vec3(0.95), rim) * (0.85 + 0.15 * tread);
    } else if (uType == 6.0) { // mud: glossy wet pool in the print
      float inside = smoothstep(0.03, -0.03, d); float rim = smoothstep(0.08, 0.0, abs(d - 0.04));
      a = inside * 0.85 + rim * 0.5; dark = mix(vec3(0.05, 0.035, 0.022), vec3(0.18, 0.12, 0.08), rim) * (0.85 + 0.25 * tread);
      emit = vec3(0.06, 0.07, 0.08) * smoothstep(0.0, -0.12, d) * (1.0 - tread);
    } else if (uType == 7.0) { // ice: white scuffed frost, no depth
      float inside = smoothstep(0.03, -0.03, d) * (0.5 + 0.5 * n2(p * 30.0));
      a = inside * 0.55; dark = vec3(0.8, 0.9, 1.0);
    } else { // ash / dust: lighter disturbed powder
      float inside = smoothstep(0.03, -0.03, d) * (0.7 + 0.3 * tread);
      a = inside * 0.6; dark = uColor;
    }
  } else if (uType == 3.0) { // wet splash: dark ring of thrown water, droplet spatter
    float n = fbm(p * 4.0);
    float ring = smoothstep(0.25, 0.0, abs(r - 0.55 - (n - 0.5) * 0.25));
    float spat = step(0.82, n2(p * 14.0)) * smoothstep(1.0, 0.5, r);
    a = max(ring * 0.5, spat * 0.6) * smoothstep(1.0, 0.8, r); dark = vec3(0.0, 0.0, 0.0);
    emit = vec3(0.04, 0.05, 0.06) * a;
  } else if (uType == 4.0) { // frost bloom: dendritic feathers
    float ang = atan(p.y, p.x); float n = fbm(p * 5.0);
    float rime = fbm(p * 9.0 + n * 2.0);
    float feathers = pow(abs(sin(ang * 5.0 + n * 7.0 + rime * 2.0)), 14.0) * smoothstep(1.0, 0.3, r) * rime;
    float core = smoothstep(0.75 * min(1.0, uAge * 3.0), 0.0, r + (n - 0.5) * 0.4) * (0.5 + 0.5 * rime);
    a = max(feathers * 0.45, core * 0.55) * smoothstep(1.0, 0.8, r); dark = vec3(0.7, 0.82, 0.92);
    emit = vec3(0.15, 0.3, 0.45) * core;
  } else if (uType == 5.0) { // ash scatter
    float n = fbm(p * 3.5); a = smoothstep(1.0, 0.2, r + (n - 0.5) * 0.8) * 0.5; dark = vec3(0.55, 0.53, 0.5);
  } else if (uType == 8.0) { // sigil: concentric glyph band, rotating slowly
    float ang = atan(p.y, p.x) + uTime * 0.25 * uParams.y;
    float band = smoothstep(0.02, 0.0, abs(r - 0.85)) + smoothstep(0.015, 0.0, abs(r - 0.62));
    float glyph = step(0.6, fract(ang * 6.0 / 3.14159)) * step(0.66, r) * step(r, 0.8) * step(0.35, n2(vec2(floor(ang * 12.0), 1.0)));
    float spokes = smoothstep(0.02, 0.0, abs(sin(ang * 3.0)) * r) * step(r, 0.62);
    a = 0.0; emit = uColor * (band + glyph * 0.8 + spokes * 0.4) * uParams.x;
  } else if (uType == 9.0) { // gouge: a cut line with chipped edges
    float d = abs(p.y) - 0.08 * (1.0 - p.x * p.x);
    float chip = step(0.7, n2(vec2(p.x * 20.0, 0.0))) * 0.05;
    a = smoothstep(0.03, -0.02, d - chip) * smoothstep(1.0, 0.8, abs(p.x)); dark = vec3(0.02);
  }
  a *= fade * fadeIn; emit *= fade;
  gl_FragColor = vec4(dark * a + emit, a);
}`;

export class Decals {
  constructor(scene, cap = 96) {
    this.scene = scene;
    this.items = [];
    this.free = [];
    const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
    this.base = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: FRAG,
      uniforms: { uType: { value: 0 }, uAge: { value: 0 }, uLife: { value: 1 }, uSeed: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(1, 1, 1) }, uParams: { value: new THREE.Vector2(1, 1) } },
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4
    });
    for (let i = 0; i < cap; i++) {
      const m = new THREE.Mesh(geo, this.base.clone());
      m.visible = false; m.renderOrder = 5;
      scene.add(m);
      this.free.push(m);
    }
    this.time = 0;
  }

  add({ type, pos, size = 1, sizeZ = null, rot = 0, life = 6, color = [1, 1, 1], params = [1, 1], grow = 0 }) {
    const m = this.free.pop() ?? this.items.shift()?.mesh;
    if (!m) return null;
    const u = m.material.uniforms;
    u.uType.value = type; u.uAge.value = 0; u.uLife.value = life; u.uSeed.value = Math.random();
    u.uColor.value.setRGB(...color); u.uParams.value.set(...params);
    m.position.set(pos[0], 0.008 + this.items.length * 0.0001, pos[2]);
    m.rotation.y = rot;
    m.scale.set(size, 1, sizeZ ?? size);
    m.visible = true;
    const item = { mesh: m, age: 0, life, size, sizeZ: sizeZ ?? size, grow };
    this.items.push(item);
    return item;
  }

  update(dt) {
    this.time += dt;
    const keep = [];
    for (const it of this.items) {
      it.age += dt;
      const u = it.mesh.material.uniforms;
      u.uAge.value = it.age; u.uTime.value = this.time;
      if (it.grow) { const g = 1 + it.grow * Math.min(1, it.age * 4); it.mesh.scale.set(it.size * g, 1, it.sizeZ * g); }
      if (it.age >= it.life) { it.mesh.visible = false; this.free.push(it.mesh); } else keep.push(it);
    }
    this.items = keep;
  }

  get live() { return this.items.length; }
  clear() { for (const it of this.items) { it.mesh.visible = false; this.free.push(it.mesh); } this.items = []; }
}
