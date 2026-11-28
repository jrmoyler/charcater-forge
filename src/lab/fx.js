import * as T from 'three';
// [combat-dynamics] the 72-recipe director shares this scene with the duel's own effects
import { FxDirector } from '../fx/FxDirector.js';

export const palette = { fire: 0xff6c32, frost: 0x7bdfff, storm: 0xb4a0ff, force: 0xffc57b };
const colorOf = (element) => palette[element] ?? palette.force;

/**
 * `options.recipes` attaches the combat-dynamics FxDirector (72 hit-to-effect
 * recipes, pooled particles, trails, decals, debris, Foley) so committed duel
 * outcomes render through the same recipes as the gauntlet.
 */
export function createFX(scene, low, options = {}) {
  let director = null;
  const directorFor = () => (director ??= new FxDirector({
    scene, camera: options.camera ?? null, cameraRig: null, grade: null, audio: options.audio ?? null,
    view: options.view ?? null, lights: 0,
  }));
  // Built up front so no shader compiles land mid-fight. No extra point lights: the
  // duel keeps its own impact light and lighting budget.
  if (options.recipes) directorFor();
  const capacity = low ? 192 : 480;
  const positions = new Float32Array(capacity * 3);
  const colors = new Float32Array(capacity * 3);
  const sizes = new Float32Array(capacity);
  const geometry = new T.BufferGeometry();
  geometry.setDrawRange(0, 0);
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
  const rings = new T.RingGeometry(0.94, 1, 64, 1);
  const glyphs = new T.RingGeometry(0.78, 0.79, 6);
  const sweep = new T.RingGeometry(0.86, 1, 32, 1, -1.2, 2.4);
  const tube = new T.CylinderGeometry(1, 1, 1, 6, 1, true);
  const up = new T.Vector3(0, 1, 0);
  const white = new T.Color(0xffffff);
  const signal = {
    ray: new T.Color(0x72dfff),
    kinetic: new T.Color(0xffbc61),
    parry: new T.Color(0xa8f7ff),
    counter: new T.Color(0xffe6a1),
    traversal: new T.Color(0x80bec6),
  };
  const material = (color, opacity) => new T.MeshBasicMaterial({ color, opacity, transparent: true, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending });
  let shake = 0;
  let clock = 0;

  function burst(x, y, z, element, count, power) {
    const color = new T.Color(colorOf(element));
    for (let i = 0; i < count && particles.length < capacity; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (0.25 + Math.random()) * power;
      const life = 0.22 + Math.random() * 0.62;
      particles.push({ x, y, z, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed, vy: 0.6 + Math.random() * power, color, life, max: life, size: 0.2 + Math.random() * 0.67 });
    }
  }

  function sparks(point, direction, color, { count, speed, spread, gravity = 10, life = 0.3 }) {
    const limit = low ? Math.ceil(count * 0.55) : count;
    for (let i = 0; i < limit && particles.length < capacity; i++) {
      const velocity = 0.35 + Math.random() * 0.95;
      const duration = life * (0.48 + Math.random() * 0.85);
      particles.push({
        x: point.x, y: point.y, z: point.z,
        vx: (direction.x + (Math.random() - 0.5) * spread) * speed * velocity,
        vy: (direction.y + (Math.random() - 0.15) * spread) * speed * velocity,
        vz: (direction.z + (Math.random() - 0.5) * spread) * speed * velocity,
        color, life: duration, max: duration, gravity, size: 0.22 + Math.random() * 0.44,
      });
    }
  }

  function transient(shape, color, life, animate) {
    const mesh = new T.Mesh(shape, material(color, 0));
    mesh.material.toneMapped = false;
    mesh.renderOrder = 2;
    animate(mesh, 0, 0);
    scene.add(mesh);
    effects.push({ mesh, life, max: life, animate });
    return mesh;
  }

  function ring(cue, radius, life, glyph = false) {
    const fixed = cue.kind === 'telegraph';
    const mesh = transient(glyph ? glyphs : rings, colorOf(cue.element), life, (mesh, progress, dt) => {
      mesh.material.opacity = (1 - progress) ** 1.2 * 0.95;
      mesh.scale.setScalar(radius * (fixed ? 1 : 0.54 + progress * 0.69));
      if (glyph) mesh.rotation.z += dt * 1.8;
    });
    mesh.position.set(cue.x, 0.035, cue.z);
    mesh.rotation.x = -Math.PI / 2;
  }

  // Blade ribbons: each owner keeps a short history of edge samples. The strip is rebuilt
  // every frame with Catmull-Rom subdivision so 30 Hz samples read as one smooth arc.
  const SUB = 5;
  const MAX_SAMPLES = 14;
  const ribbonMaterial = new T.ShaderMaterial({
    transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
    vertexShader: `attribute float fade; attribute float span; varying float vFade; varying float vSpan;
      void main(){vFade=fade;vSpan=span;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec3 core; uniform vec3 glow; varying float vFade; varying float vSpan;
      void main(){float edge=smoothstep(0.,.85,vSpan);float hot=pow(vSpan,6.);
      vec3 c=mix(glow,core,hot)*(1.2+2.6*hot);gl_FragColor=vec4(c,vFade*edge*.95);}`,
    uniforms: { core: { value: new T.Color(0xfff3dc) }, glow: { value: new T.Color(0xff9a4d) } },
  });
  const ribbons = new Map();
  function ribbonFor(owner) {
    let ribbon = ribbons.get(owner);
    if (ribbon) return ribbon;
    const rows = (MAX_SAMPLES - 1) * SUB + 1;
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(rows * 6), 3).setUsage(T.DynamicDrawUsage));
    geometry.setAttribute('fade', new T.BufferAttribute(new Float32Array(rows * 2), 1).setUsage(T.DynamicDrawUsage));
    const span = new Float32Array(rows * 2);
    for (let i = 0; i < rows; i++) { span[i * 2] = 0; span[i * 2 + 1] = 1; }
    geometry.setAttribute('span', new T.BufferAttribute(span, 1));
    const index = [];
    for (let i = 0; i < rows - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    geometry.setIndex(index);
    const material = ribbonMaterial.clone();
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
    ribbon = { mesh, geometry, material, samples: [], life: 0.2, lastAction: null };
    ribbons.set(owner, ribbon);
    return ribbon;
  }
  const catmull = (p0, p1, p2, p3, t) => {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  };
  function trail(cue) {
    const ribbon = ribbonFor(cue.owner);
    if (ribbon.samples.length && clock - ribbon.samples.at(-1).time > 0.09) ribbon.samples.length = 0;
    ribbon.samples.push({ base: cue.edge.base, tip: cue.edge.tip, time: clock });
    if (ribbon.samples.length > MAX_SAMPLES) ribbon.samples.shift();
    ribbon.life = cue.heavy ? 0.3 : 0.2;
    ribbon.material.uniforms.glow.value.set(cue.heavy ? 0xff6a2a : 0xffa860);
  }
  function updateRibbons() {
    for (const ribbon of ribbons.values()) {
      const { samples, geometry } = ribbon;
      while (samples.length && clock - samples[0].time > ribbon.life) samples.shift();
      if (samples.length < 2) { geometry.setDrawRange(0, 0); continue; }
      const position = geometry.attributes.position.array;
      const fade = geometry.attributes.fade.array;
      let row = 0;
      for (let s = 0; s < samples.length - 1; s++) {
        const p0 = samples[Math.max(0, s - 1)], p1 = samples[s], p2 = samples[s + 1], p3 = samples[Math.min(samples.length - 1, s + 2)];
        const last = s === samples.length - 2;
        for (let k = 0; k < (last ? SUB + 1 : SUB); k++) {
          const t = k / SUB;
          const time = p1.time + (p2.time - p1.time) * t;
          const age = Math.max(0, Math.min(1, (clock - time) / ribbon.life));
          const o = row * 6;
          for (let axis = 0; axis < 3; axis++) {
            const b = catmull(p0.base[axis], p1.base[axis], p2.base[axis], p3.base[axis], t);
            const tp = catmull(p0.tip[axis], p1.tip[axis], p2.tip[axis], p3.tip[axis], t);
            // Keep the inner edge narrow: the glow lives on the outer third of the blade.
            position[o + axis] = b + (tp - b) * 0.35;
            position[o + 3 + axis] = tp;
          }
          const a = (1 - age) ** 1.6;
          fade[row * 2] = a;
          fade[row * 2 + 1] = a;
          row++;
        }
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.fade.needsUpdate = true;
      geometry.setDrawRange(0, (row - 1) * 6);
    }
  }

  // Impact flashes: additive billboards plus one pooled light for local bounce.
  const flashTexture = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.18, 'rgba(255,240,220,.85)');
    gradient.addColorStop(0.45, 'rgba(255,170,90,.25)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    return texture;
  })();
  const flashes = [];
  function flash(x, y, z, element, size, life) {
    const sprite = new T.Sprite(new T.SpriteMaterial({
      map: flashTexture, color: new T.Color(colorOf(element)).lerp(new T.Color(0xffffff), 0.35).multiplyScalar(2.4),
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    }));
    sprite.position.set(x, y, z);
    sprite.renderOrder = 3;
    scene.add(sprite);
    flashes.push({ sprite, life, max: life, size });
  }
  const impactLight = new T.PointLight(0xffb070, 0, 6, 2);
  impactLight.position.set(0, 1.2, 0);
  scene.add(impactLight);
  let lightEnergy = 0;
  function bounce(x, y, z, element, energy) {
    impactLight.position.set(x, y, z);
    impactLight.color.set(colorOf(element));
    lightEnergy = Math.max(lightEnergy, energy);
  }

  function streak(origin, direction, length, width, color, life, opacity, travel = 0) {
    const mesh = transient(tube, color, life, (mesh, progress) => {
      const remaining = 1 - progress;
      const span = length * (1 - progress * (travel ? 0.62 : 0.14));
      mesh.position.copy(origin).addScaledVector(direction, span / 2 + travel * progress);
      mesh.scale.set(width * remaining + 0.002, span, width * remaining + 0.002);
      mesh.material.opacity = opacity * remaining ** 1.5;
    });
    mesh.quaternion.setFromUnitVectors(up, direction);
  }

  function shot(cue) {
    if (!cue.from || !cue.to) return;
    const origin = new T.Vector3().fromArray(cue.from);
    const endpoint = new T.Vector3().fromArray(cue.to);
    const direction = endpoint.clone().sub(origin);
    const distance = direction.length();
    if (distance < 0.02) return;
    direction.divideScalar(distance);
    const kinetic = cue.weapon === 'kinetic';
    const color = kinetic ? signal.kinetic : signal.ray;
    const element = kinetic ? 'force' : 'frost';
    if (kinetic) {
      const span = Math.min(distance, Math.max(0.6, distance * 0.48));
      streak(origin, direction, span, 0.026, color, 0.09, 0.95, distance - span);
      streak(origin, direction, Math.min(distance, 0.42), 0.07, white, 0.06, 0.86);
      sparks(origin, direction, color, { count: 10, speed: 6, spread: 0.5, life: 0.24 });
    } else {
      streak(origin, direction, distance, 0.018, white, 0.115, 0.96);
      streak(origin, direction, distance, 0.059, color, 0.185, 0.78);
      if (!low) streak(origin, direction, distance, 0.115, color, 0.22, 0.2);
      sparks(origin, direction, color, { count: 12, speed: 4, spread: 0.65, gravity: 2, life: 0.24 });
    }
    flash(origin.x, origin.y, origin.z, element, kinetic ? 1.08 : 0.76, kinetic ? 0.115 : 0.145);
    bounce(origin.x, origin.y, origin.z, element, 9);
    if (cue.cover) {
      flash(endpoint.x, endpoint.y, endpoint.z, 'force', kinetic ? 1.28 : 1.03, 0.16);
      sparks(endpoint, direction.clone().negate(), signal.kinetic, { count: 19, speed: 4.3, spread: 1.65, life: 0.26 });
    }
    shake = Math.max(shake, kinetic ? 0.041 : 0.027);
  }

  function defense(cue, counter) {
    const point = new T.Vector3(cue.x, cue.y ?? 1.02, cue.z);
    const color = counter ? signal.counter : signal.parry;
    const element = counter ? 'force' : 'frost';
    const shape = counter ? glyphs : rings;
    const pulse = transient(shape, color, counter ? 0.31 : 0.38, (mesh, progress) => {
      mesh.scale.setScalar((counter ? 0.7 : 0.49) + progress * (counter ? 0.77 : 1.54));
      mesh.material.opacity = (1 - progress) ** 1.55;
    });
    pulse.position.copy(point);
    pulse.rotation.set(-0.34, 0, counter ? Math.PI / 6 : 0);
    const normal = new T.Vector3(cue.dx ?? 0, 0, cue.dz ?? 0);
    if (cue.from?.length === 3) normal.set(cue.from[0] - point.x, 0, cue.from[2] - point.z);
    if (normal.lengthSq() > 0.01) pulse.rotation.y = Math.atan2(normal.x, normal.z);
    ring({ x: point.x, z: point.z, element }, counter ? 1.05 : 1.46, 0.31, counter);
    flash(point.x, point.y, point.z, element, counter ? 1.5 : 2.1, 0.18);
    bounce(point.x, point.y, point.z, element, counter ? 16 : 23);
    sparks(point, normal.normalize(), color, { count: counter ? 18 : 27, speed: counter ? 4.5 : 6.8, spread: 1.65, gravity: 5, life: 0.33 });
    shake = Math.max(shake, counter ? 0.058 : 0.09);
  }

  function traversal(cue, action) {
    const point = new T.Vector3(cue.x, Math.max(0.055, cue.y ?? 0.055), cue.z);
    const reverse = new T.Vector3(-(cue.dx ?? 0), 0, -(cue.dz ?? 0));
    const land = action === 'land';
    const skid = action === 'skid' || action === 'slide';
    const surge = action === 'surge' || action === 'dash';
    const intensity = T.MathUtils.clamp(cue.strength ?? ((cue.speed ?? 4) / 9), 0, 1);
    const duration = skid ? 0.41 : surge ? 0.30 : 0.32;
    const movementColor = skid ? signal.kinetic : signal.traversal;
    const wave = transient(land ? rings : sweep, movementColor, duration, (mesh, progress) => {
      const span = 0.29 + progress * (land ? 0.95 + intensity * 0.55 : 0.83);
      mesh.scale.set(span * (surge ? 1.64 : 1), span, 1);
      mesh.position.copy(point).addScaledVector(reverse, progress * (surge ? 0.8 : 0.18));
      mesh.material.opacity = (1 - progress) ** 1.45 * (0.38 + intensity * 0.38);
    });
    wave.rotation.set(-Math.PI / 2, 0, Math.atan2(-reverse.z, reverse.x));
    sparks(point, reverse, movementColor, {
      count: skid ? 18 : land ? 10 + Math.ceil(intensity * 12) : 12,
      speed: land ? 2.1 + intensity * 1.7 : surge ? 4 : 2.8,
      spread: land ? 2.4 : 1.1, gravity: 7, life: skid ? 0.43 : 0.29,
    });
    if (land) shake = Math.max(shake, intensity * 0.026);
  }

  function cue(cue) {
    if (cue.kind === 'trail') trail(cue);
    if (cue.kind === 'shot') shot(cue);
    if (cue.kind === 'parry' || cue.kind === 'counter') defense(cue, cue.kind === 'counter');
    if (cue.kind === 'traversal') traversal(cue, cue.action);
    if (['vault', 'skid', 'surge', 'land'].includes(cue.kind)) traversal(cue, cue.kind);
    if (cue.kind === 'telegraph') {
      ring(cue, 1.38, 0.48);
      ring(cue, 1.38, 0.48, true);
    }
    if (cue.kind === 'burst') {
      ring(cue, 1.9, 0.46);
      burst(cue.x, 0.11, cue.z, cue.element, 65, 4.7);
      flash(cue.x, 0.4, cue.z, cue.element, 3.4, 0.32);
      bounce(cue.x, 0.8, cue.z, cue.element, 34);
      shake = Math.max(shake, 0.08);
    }
    if (cue.kind === 'hit') {
      const ranged = cue.weapon === 'ray' || cue.weapon === 'kinetic';
      const y = cue.y ?? 1.05;
      const element = cue.guard ? 'frost' : cue.element;
      burst(cue.x, y, cue.z, element, ranged ? 15 : cue.heavy ? 51 : 29, ranged ? 2.3 : cue.heavy ? 5.4 : 3);
      flash(cue.x, y + 0.1, cue.z, element, ranged ? 1.14 : cue.heavy ? 2.6 : 1.7, cue.heavy ? 0.2 : 0.14);
      bounce(cue.x, y + 0.15, cue.z, element, ranged ? 10 : cue.heavy ? 26 : 14);
      shake = Math.max(shake, cue.guard ? 0.035 : ranged ? 0.043 : cue.heavy ? 0.135 : 0.072);
    }
    if (cue.kind === 'reaction') {
      const [x, , z] = cue.position;
      const element = cue.elements[1];
      burst(x, 0.6, z, element, 78, 5.9);
      flash(x, 0.7, z, element, 4.6, 0.42);
      bounce(x, 1, z, element, 48);
      ring({ x, z, element }, Math.min(3, cue.radius), 0.56, true);
      ring({ x, z, element }, Math.min(3, cue.radius), 0.57);
      shake = Math.max(shake, 0.11);
    }
    if (cue.kind === 'evade') burst(cue.x, 0.06, cue.z, 'force', 12, 1.4);
  }

  function update(dt) {
    clock += dt;
    shake *= Math.exp(-dt * 13);
    updateRibbons();
    lightEnergy *= Math.exp(-dt * 16);
    impactLight.intensity = lightEnergy;
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      f.life -= dt;
      if (f.life <= 0) {
        scene.remove(f.sprite);
        f.sprite.material.dispose();
        flashes.splice(i, 1);
        continue;
      }
      const p = 1 - f.life / f.max;
      f.sprite.scale.setScalar(f.size * (0.45 + 0.75 * (1 - (1 - p) ** 3)));
      f.sprite.material.opacity = (1 - p) ** 2;
    }
    for (let i = effects.length - 1; i >= 0; i--) {
      const fx = effects[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        scene.remove(fx.mesh);
        fx.mesh.material.dispose();
        effects.splice(i, 1);
        continue;
      }
      const progress = 1 - fx.life / fx.max;
      fx.animate(fx.mesh, progress, dt);
    }
    let write = 0;
    for (const p of particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;
      p.vy -= dt * (p.gravity ?? 10);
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
    director?.update(dt);
    return shake;
  }

  /** Play one routed recipe cue (from src/combat/duel-recipes.mjs or a host's presentation queue). */
  function recipe(routed) {
    if (!options.recipes) return;
    directorFor().play(routed);
  }

  function clear() {
    particles.length = 0;
    for (const ribbon of ribbons.values()) { ribbon.samples.length = 0; ribbon.geometry.setDrawRange(0, 0); }
    for (const f of flashes) { scene.remove(f.sprite); f.sprite.material.dispose(); }
    flashes.length = 0;
    lightEnergy = 0;
    impactLight.intensity = 0;
    shake = 0;
    for (const fx of effects) {
      scene.remove(fx.mesh);
      fx.mesh.material.dispose();
    }
    effects.length = 0;
    geometry.setDrawRange(0, 0);
    director?.clear();
  }

  return { cue, update, clear, recipe, get director() { return director; } };
}
