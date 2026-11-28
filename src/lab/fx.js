import * as T from 'three';

export const palette = { fire: 0xff6c32, frost: 0x7bdfff, storm: 0xb4a0ff, force: 0xffc57b };
const colorOf = (element) => palette[element] ?? palette.force;

export function createFX(scene, low) {
  const capacity = low ? 192 : 480;
  const positions = new Float32Array(capacity * 3);
  const colors = new Float32Array(capacity * 3);
  const sizes = new Float32Array(capacity);
  const geometry = new T.BufferGeometry();
  for (const [name, data, stride] of [['position', positions, 3], ['tint', colors, 3], ['size', sizes, 1]]) {
    geometry.setAttribute(name, new T.BufferAttribute(data, stride).setUsage(T.DynamicDrawUsage));
  }
  const motes = new T.Points(geometry, new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    vertexShader: `attribute vec3 tint; attribute float size; varying vec3 ink;
      void main(){ink=tint;vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;gl_PointSize=clamp(size*110./-mv.z,1.,24.);}`,
    fragmentShader: `varying vec3 ink; void main(){float r=length(gl_PointCoord-.5)*2.;
      gl_FragColor=vec4(ink*(1.1+2.*exp(-12.*r*r)),pow(max(0.,1.-r),1.7));}`,
  }));
  motes.frustumCulled = false;
  scene.add(motes);
  const particles = [];
  const effects = [];
  const previous = new Map();
  const rings = new T.RingGeometry(0.94, 1, 64, 1);
  const glyphs = new T.RingGeometry(0.78, 0.79, 6);
  const material = (color, opacity) => new T.MeshBasicMaterial({ color, opacity, transparent: true, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending });
  let shake = 0;

  function burst(x, y, z, element, count, power) {
    const color = new T.Color(colorOf(element));
    for (let i = 0; i < count && particles.length < capacity; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (0.25 + Math.random()) * power;
      const life = 0.22 + Math.random() * 0.62;
      particles.push({ x, y, z, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed, vy: 0.6 + Math.random() * power, color, life, max: life, size: 0.2 + Math.random() * 0.67 });
    }
  }

  function ring(cue, radius, life, glyph = false) {
    const mesh = new T.Mesh(glyph ? glyphs : rings, material(colorOf(cue.element), 0.93));
    mesh.position.set(cue.x, 0.035, cue.z);
    mesh.rotation.x = -Math.PI / 2;
    scene.add(mesh);
    effects.push({ mesh, life, max: life, radius, glyph });
  }

  function trail(cue) {
    const old = previous.get(cue.owner);
    previous.set(cue.owner, { ...cue.edge, age: 0 });
    if (!old || old.age > 0.12) return;
    const { base, tip } = cue.edge;
    const strip = new T.BufferGeometry();
    strip.setAttribute('position', new T.Float32BufferAttribute([...old.base, ...old.tip, ...tip, ...base], 3));
    strip.setIndex([0, 1, 2, 0, 2, 3]);
    const mesh = new T.Mesh(strip, material(cue.heavy ? 0xff8e43 : 0xffc07a, 0.6));
    scene.add(mesh);
    const lifespan = cue.heavy ? 0.25 : 0.17;
    effects.push({ mesh, life: lifespan, max: lifespan, disposable: true });
  }

  function cue(cue) {
    if (cue.kind === 'trail') trail(cue);
    if (cue.kind === 'telegraph') {
      ring(cue, 1.38, 0.48);
      ring(cue, 1.38, 0.48, true);
    }
    if (cue.kind === 'burst') {
      ring(cue, 1.9, 0.46);
      burst(cue.x, 0.11, cue.z, cue.element, 65, 4.7);
      shake = Math.max(shake, 0.08);
    }
    if (cue.kind === 'hit') {
      burst(cue.x, 1.05, cue.z, cue.guard ? 'frost' : cue.element, cue.heavy ? 51 : 29, cue.heavy ? 5.4 : 3);
      shake = Math.max(shake, cue.guard ? 0.035 : cue.heavy ? 0.135 : 0.072);
    }
    if (cue.kind === 'reaction') {
      const [x, , z] = cue.position;
      const element = cue.elements[1];
      burst(x, 0.6, z, element, 78, 5.9);
      ring({ x, z, element }, Math.min(3, cue.radius), 0.56, true);
      ring({ x, z, element }, Math.min(3, cue.radius), 0.57);
      shake = Math.max(shake, 0.11);
    }
    if (cue.kind === 'evade') burst(cue.x, 0.06, cue.z, 'force', 12, 1.4);
  }

  function update(dt) {
    shake *= Math.exp(-dt * 13);
    for (const edge of previous.values()) edge.age += dt;
    for (let i = effects.length - 1; i >= 0; i--) {
      const fx = effects[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        scene.remove(fx.mesh);
        fx.mesh.material.dispose();
        if (fx.disposable) fx.mesh.geometry.dispose();
        effects.splice(i, 1);
        continue;
      }
      const progress = 1 - fx.life / fx.max;
      fx.mesh.material.opacity = (1 - progress) ** 1.2 * (fx.disposable ? 0.65 : 0.95);
      if (fx.radius) {
        fx.mesh.scale.setScalar(fx.radius * (fx.max < 0.49 && fx.max > 0.46 ? 1 : 0.54 + progress * 0.69));
        if (fx.glyph) fx.mesh.rotation.z += dt * 1.8;
      }
    }
    let write = 0;
    for (const p of particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;
      p.vy -= dt * 10;
      if (p.y < 0.03) {
        p.y = 0.03;
        p.vy *= -0.25;
        p.vx *= 0.77;
        p.vz *= 0.77;
      }
      const offset = write * 3;
      positions.set([p.x, p.y, p.z], offset);
      colors.set([p.color.r, p.color.g, p.color.b], offset);
      sizes[write] = p.size * p.life / p.max;
      particles[write++] = p;
    }
    particles.length = write;
    geometry.setDrawRange(0, write);
    for (const name of ['position', 'tint', 'size']) geometry.attributes[name].needsUpdate = true;
    return shake;
  }

  function clear() {
    particles.length = 0;
    previous.clear();
    shake = 0;
    for (const fx of effects) {
      scene.remove(fx.mesh);
      fx.mesh.material.dispose();
      if (fx.disposable) fx.mesh.geometry.dispose();
    }
    effects.length = 0;
    geometry.setDrawRange(0, 0);
  }

  return { cue, update, clear };
}
