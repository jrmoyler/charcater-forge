import * as THREE from 'three';

/**
 * UCSM element regions made visible. A region is gameplay state (UCSM owns
 * it); this draws its footprint for as long as UCSM keeps it: a soft
 * element-tinted fill with a crisp rim, plus the element's signature where
 * the cast landed. It reads the regions map, it never writes to it.
 */
export class RegionOverlay {
  constructor(scene, fx) {
    this.scene = scene; this.fx = fx;
    this.items = new Map();
    this.geo = new THREE.CircleGeometry(1, 64); this.geo.rotateX(-Math.PI / 2);
  }

  _make(r) {
    const st = this.fx.style(r.element);
    const mat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uColor; uniform float uA, uT; varying vec2 vP;
        float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),u.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x), u.y); }
        void main(){ float r = length(vP); float n = n2(vP * 5.0 + uT * 0.6);
          float rim = smoothstep(0.035, 0.0, abs(r - 0.97 + (n - 0.5) * 0.03));
          float fill = smoothstep(1.0, 0.2, r) * (0.06 + 0.08 * n);
          float a = (rim * 0.9 + fill) * uA; gl_FragColor = vec4(uColor * a, a); }`,
      uniforms: { uColor: { value: new THREE.Color(...st.glow) }, uA: { value: 0 }, uT: { value: 0 } },
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor
    });
    const m = new THREE.Mesh(this.geo, mat);
    m.position.set(r.shape.x, 0.015, r.shape.z);
    m.scale.setScalar(r.shape.r);
    m.renderOrder = 4;
    this.scene.add(m);
    if (r.depth === 0 && !(r.sourceUid ?? '').startsWith('lab/formation')) this.fx.signature(r.element === 'force' ? null : r.element, [r.shape.x, 0.3, r.shape.z], [0, 1, 0], 1.4);
    return { m, t: 0 };
  }

  update(host, dt) {
    const live = host.ucsm.regions;
    for (const [id, r] of live) if (!this.items.has(id) && r.shape) this.items.set(id, this._make(r));
    for (const [id, it] of this.items) {
      it.t += dt;
      const alive = live.has(id);
      const u = it.m.material.uniforms;
      u.uT.value = it.t;
      u.uA.value = alive ? Math.min(1, it.t * 4) : Math.max(0, u.uA.value - dt * 3);
      if (!alive && u.uA.value <= 0) { this.scene.remove(it.m); it.m.material.dispose(); this.items.delete(id); }
    }
  }

  clear() { for (const it of this.items.values()) { this.scene.remove(it.m); it.m.material.dispose(); } this.items.clear(); }
}
