import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { COVER } from './traversal.mjs';

function random(seed = 73) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function stoneTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const rng = random();
  ctx.fillStyle = '#424141';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 26000; i++) {
    const tone = Math.floor(70 + rng() * 55);
    ctx.fillStyle = `rgba(${tone},${tone - 4},${tone - 8},${0.12 + rng() * 0.31})`;
    ctx.fillRect(rng() * 512, rng() * 512, 1 + rng() * 9, 1 + rng() * 4);
  }
  for (let i = 0; i < 90; i++) {
    ctx.beginPath();
    const x = rng() * 512, y = rng() * 512;
    ctx.moveTo(x, y);
    ctx.lineTo(x + 4 + rng() * 25, y + rng() * 14);
    ctx.lineTo(x + 22 + rng() * 42, y + rng() * 20);
    ctx.strokeStyle = i % 2 ? '#24222255' : '#b6adaa22';
    ctx.stroke();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function addCover(scene, texture, low) {
  const ceramic = new T.MeshStandardMaterial({
    color: 0x575653, map: texture, bumpMap: texture, bumpScale: 0.035, roughness: 0.78,
  });
  const housing = new T.MeshStandardMaterial({ color: 0x343d43, metalness: 0.76, roughness: 0.43 });
  const inlay = new T.MeshStandardMaterial({ color: 0x809298, metalness: 0.6, roughness: 0.45 });
  const { width, depth, height } = COVER[0];
  const foot = new RoundedBoxGeometry(width - 0.1, 0.12, depth - 0.08, 2, 0.04);
  const body = new RoundedBoxGeometry(width - 0.09, height - 0.26, depth - 0.08, 2, 0.105);
  const deck = new RoundedBoxGeometry(width, 0.16, depth, 3, 0.055);
  const fastener = new T.CylinderGeometry(0.055, 0.055, 0.012, 6);
  const seam = new T.BoxGeometry(0.56, 0.024, 0.018);
  const legs = new T.InstancedMesh(foot, housing, COVER.length);
  const shells = new T.InstancedMesh(body, ceramic, COVER.length);
  const decks = new T.InstancedMesh(deck, housing, COVER.length);
  const bolts = new T.InstancedMesh(fastener, inlay, COVER.length * 4);
  const transform = new T.Object3D();

  for (const [index, box] of COVER.entries()) {
    transform.position.set(box.x, 0.06, box.z);
    transform.updateMatrix();
    legs.setMatrixAt(index, transform.matrix);
    transform.position.y = (height - 0.26) / 2 + 0.1;
    transform.updateMatrix();
    shells.setMatrixAt(index, transform.matrix);
    transform.position.y = height - 0.08;
    transform.updateMatrix();
    decks.setMatrixAt(index, transform.matrix);
    let bolt = index * 4;
    for (const side of [-1, 1]) {
      for (const edge of [-1, 1]) {
        transform.position.set(box.x + edge * (width / 2 - 0.14), height - 0.003, box.z + side * (depth / 2 - 0.14));
        transform.updateMatrix();
        bolts.setMatrixAt(bolt++, transform.matrix);
      }
    }

    const color = index === 0 ? 0xe7ab62 : 0x77c1d5;
    const signal = new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.72, roughness: 0.5 });
    const seams = new T.InstancedMesh(seam, signal, 4);
    let slot = 0;
    for (const side of [-1, 1]) {
      for (const edge of [-1, 1]) {
        transform.position.set(box.x + edge * 0.37, height - 0.138, box.z + side * (depth / 2 - 0.006));
        transform.updateMatrix();
        seams.setMatrixAt(slot++, transform.matrix);
      }
    }
    scene.add(seams);
  }
  legs.receiveShadow = shells.receiveShadow = decks.receiveShadow = true;
  shells.castShadow = decks.castShadow = !low;
  scene.add(legs, shells, decks, bolts);
}

export function createArena(scene, low) {
  scene.fog = new T.FogExp2(0x211c22, 0.039);
  const sky = new T.Mesh(new T.SphereGeometry(95, 24, 16), new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false,
    uniforms: { sun: { value: new T.Vector3(-0.57, 0.13, -0.81).normalize() } },
    vertexShader: 'varying vec3 point; void main(){point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      varying vec3 point;
      uniform vec3 sun;
      void main(){
        vec3 p=normalize(point);
        float h=smoothstep(-.08,.7,p.y);
        float heat=pow(max(0.,dot(p,sun)),7.);
        float sunDisc=smoothstep(.9986,.9991,dot(p,sun));
        vec3 sky=mix(vec3(.22,.115,.11),vec3(.027,.033,.052),h);
        gl_FragColor=vec4(sky+vec3(.40,.17,.09)*heat+vec3(1.,.65,.36)*sunDisc,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  scene.add(sky);
  // A lower hemisphere fill lets the key, rims and IBL model the figures instead of flattening them.
  scene.add(new T.HemisphereLight(0xc3d2ed, 0x6e4a3e, 1.05));
  const key = new T.DirectionalLight(0xffd9ad, 3.05);
  key.position.set(-7, 10, -6);
  key.castShadow = !low;
  // A tight shadow frustum that follows the fighters keeps contact shadows crisp.
  key.shadow.camera.left = key.shadow.camera.bottom = -6.5;
  key.shadow.camera.right = key.shadow.camera.top = 6.5;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 32;
  key.shadow.mapSize.set(2048, 2048);
  // Skinned self-shadowing needs a little normal offset; a small constant bias keeps
  // contact under the feet without peter-panning.
  key.shadow.normalBias = 0.022;
  key.shadow.bias = -0.00025;
  key.shadow.radius = 2.5;
  scene.add(key);
  scene.add(key.target);
  // Rim lights sit behind the fighters relative to the camera to separate silhouettes.
  const rimWarm = new T.DirectionalLight(0xff9a5c, 3.4);
  const rimCool = new T.DirectionalLight(0x7fb8ff, 2.6);
  for (const rim of [rimWarm, rimCool]) { scene.add(rim); scene.add(rim.target); }
  const fill = new T.DirectionalLight(0xc3dcff, 1.35);
  fill.position.set(4, 6, 10);
  scene.add(fill);

  const texture = stoneTexture();
  const grit = texture.clone();
  grit.repeat.set(8, 8);
  const bed = new T.Mesh(new T.CylinderGeometry(8.55, 8.75, 0.72, 64), new T.MeshStandardMaterial({
    map: grit, bumpMap: grit, bumpScale: 0.06, color: 0x91837b, roughness: 0.9,
  }));
  bed.position.y = -0.39;
  bed.receiveShadow = true;
  scene.add(bed);

  const rng = random(443);
  const dummy = new T.Object3D();
  const plates = new T.InstancedMesh(new T.BoxGeometry(1.25, 0.09, 1.25), new T.MeshStandardMaterial({
    map: texture, bumpMap: texture, bumpScale: 0.065, color: 0xb0a097, roughness: 0.8,
  }), 160);
  let tile = 0;
  for (let z = -6; z <= 6; z++) {
    for (let x = -6; x <= 6; x++) {
      if (Math.hypot(x, z) > 6.2) continue;
      dummy.position.set(x * 1.28 + (z % 2) * 0.17, -0.052 + rng() * 0.025, z * 1.28);
      dummy.rotation.set(0, (rng() - 0.5) * 0.028, 0);
      dummy.updateMatrix();
      plates.setMatrixAt(tile, dummy.matrix);
      plates.setColorAt(tile++, new T.Color().setScalar(0.43 + rng() * 0.52));
    }
  }
  plates.count = tile;
  plates.receiveShadow = true;
  scene.add(plates);
  addCover(scene, texture, low);

  const brass = new T.MeshStandardMaterial({ color: 0xb08053, metalness: 0.65, roughness: 0.68 });
  for (const [inner, outer] of [[6.09, 6.145], [7.98, 8.02], [0.77, 0.8], [1.25, 1.27]]) {
    const trim = new T.Mesh(new T.RingGeometry(inner, outer, 80), brass);
    trim.rotation.x = -Math.PI / 2;
    trim.position.y = 0.012;
    scene.add(trim);
  }

  const marks = new T.InstancedMesh(new T.BoxGeometry(0.021, 0.007, 0.2), brass, 104);
  let mark = 0;
  for (const radius of [1.24, 6.095]) {
    for (let i = 0; i < 52; i++) {
      const angle = i * Math.PI / 26;
      dummy.position.set(Math.sin(angle) * radius, 0.016, Math.cos(angle) * radius);
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(1, 1, i % 4 === 0 ? 1.45 : 0.59);
      dummy.updateMatrix();
      marks.setMatrixAt(mark++, dummy.matrix);
    }
  }
  scene.add(marks);

  const cliff = new T.IcosahedronGeometry(1, 1);
  const stone = new T.MeshStandardMaterial({ color: 0x524550, map: texture, roughness: 1, flatShading: true });
  const rocks = new T.InstancedMesh(cliff, stone, 145);
  for (let i = 0; i < rocks.count; i++) {
    const close = i < 57;
    const angle = i * 2.399963 + rng() * 0.24;
    const broadside = Math.sin(angle);
    const radius = close ? 11.1 + rng() * 5 : 22 + rng() * 34;
    dummy.position.set(Math.cos(angle) * radius, close ? -2.3 : -5 + rng() * 3, broadside * radius);
    dummy.rotation.set(rng() * 0.8, rng() * 5, rng() * 0.6);
    const scale = close ? 1 + rng() * 1.65 : 3 + rng() * 5;
    dummy.scale.set(scale, scale * (1.6 + rng() * 1.4), scale);
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
    rocks.setColorAt(i, new T.Color().setScalar(0.45 + rng() * 0.48));
  }
  scene.add(rocks);

  const columnMaterial = new T.MeshStandardMaterial({ color: 0x7d685f, map: texture, bumpMap: texture, bumpScale: 0.12, roughness: 0.86 });
  const pillar = new T.CylinderGeometry(0.27, 0.46, 2.9, 8);
  const collar = new T.CylinderGeometry(0.41, 0.44, 0.12, 8);
  const fireMaterial = new T.MeshStandardMaterial({ color: 0xe98a42, emissive: 0xf66826, emissiveIntensity: 1.6 });
  const flames = [];
  const flame = new T.PlaneGeometry(0.65, 0.94);
  const emberMaterial = new T.ShaderMaterial({
    transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
    uniforms: { time: { value: 0 } },
    vertexShader: 'varying vec2 st; void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      varying vec2 st;
      uniform float time;
      void main(){
        float bend=sin(st.y*11.-time*7.)*.10*st.y;
        float width=max(.01,.31*(1.-st.y));
        float edge=abs(st.x-.5+bend)/width;
        float flicker=.75+.18*sin(time*13.+st.y*22.);
        float a=(1.-smoothstep(.19,1.07,edge))*smoothstep(.02,.16,st.y)*(1.-smoothstep(.52,.98,st.y));
        vec3 c=mix(vec3(1.,.82,.39),vec3(1.,.31,.10),st.y);
        gl_FragColor=vec4(c,a*flicker);
      }`,
  });
  for (let i = 0; i < 9; i++) {
    const angle = Math.PI + i * Math.PI / 8;
    const x = Math.cos(angle) * 8.45, z = Math.sin(angle) * 8.45;
    const column = new T.Mesh(pillar, columnMaterial);
    column.position.set(x, 1.12, z);
    column.castShadow = !low;
    scene.add(column);
    for (const y of [0.15, 2.12, 2.53]) {
      const ring = new T.Mesh(collar, brass);
      ring.position.set(x, y, z);
      scene.add(ring);
    }
    const lamp = new T.Mesh(new T.CylinderGeometry(0.19, 0.18, 0.085, 8), fireMaterial);
    lamp.position.set(x, 2.61, z);
    scene.add(lamp);
    const torch = new T.Mesh(flame, emberMaterial);
    torch.position.set(x, 3.03, z);
    torch.rotation.y = angle;
    scene.add(torch);
    flames.push(torch);
    if (!low && i % 2 === 1) {
      const local = new T.PointLight(0xffa764, 16, 5.9, 2);
      local.position.set(x, 2.95, z);
      scene.add(local);
    }
  }

  const groundCells = new T.InstancedMesh(new T.PlaneGeometry(0.79, 0.79), new T.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false,
  }), 400);
  groundCells.count = 0;
  scene.add(groundCells);
  const rainGeometry = new T.BufferGeometry();
  const rainPositions = new Float32Array((low ? 75 : 170) * 6);
  const seeds = Array.from({ length: rainPositions.length / 6 }, () => [rng(), rng(), rng(), rng()]);
  rainGeometry.setAttribute('position', new T.BufferAttribute(rainPositions, 3).setUsage(T.DynamicDrawUsage));
  const rain = new T.LineSegments(rainGeometry, new T.LineBasicMaterial({ color: 0xb5c9df, transparent: true, opacity: 0.25, depthWrite: false }));
  rain.frustumCulled = false;
  scene.add(rain);
  let lastTick = -1;
  let lastLayer;
  const tint = new T.Color();
  const winter = new T.Color(0x80b6da);
  const wet = new T.Color(0x10212f);
  const char = new T.Color(0x0c0909);
  const keyOffset = new T.Vector3(-7, 10, -6);
  return {
    followShadows(center, cameraYaw = 0) {
      key.target.position.set(center.x, 0, center.z);
      key.position.copy(key.target.position).add(keyOffset);
      const back = cameraYaw + Math.PI;
      for (const [rim, side] of [[rimWarm, -0.9], [rimCool, 0.9]]) {
        rim.target.position.set(center.x, 1, center.z);
        rim.position.set(center.x + Math.sin(back + side) * 6, 4.2, center.z + Math.cos(back + side) * 6);
      }
    },
    updateWeather(isRaining, seconds, center) {
      rain.visible = isRaining;
      emberMaterial.uniforms.time.value = seconds;
      flames.forEach((torch, i) => { torch.scale.y = 0.9 + 0.09 * Math.sin(seconds * 8 + i); });
      key.intensity = isRaining ? 2.25 : 3.05;
      scene.fog.density = isRaining ? 0.057 : 0.039;
      if (!isRaining) return;
      for (let i = 0; i < seeds.length; i++) {
        const [u, v, w, speed] = seeds[i];
        const phase = (w + seconds * (0.78 + speed * 0.48)) % 1;
        const x = center.x + (u - 0.5) * 20 - phase * 0.95;
        const z = center.z + (v - 0.5) * 16;
        const y = 5.8 * (1 - phase);
        rainPositions.set([x, y, z, x + 0.07, y + 0.22 + speed * 0.29, z], i * 6);
      }
      rainGeometry.attributes.position.needsUpdate = true;
    },
    updateSurface(layer, tick) {
      if (layer === lastLayer && lastTick === tick) return;
      lastLayer = layer;
      lastTick = tick;
      let i = 0;
      for (let z = -10; z < 10; z++) {
        for (let x = -10; x < 10; x++) {
          const sx = x * 0.8 + 0.4, sz = z * 0.8 + 0.4;
          if (Math.hypot(sx, sz) > 7.9) continue;
          const sample = layer.sample(sx, sz);
          if (sample.ice + sample.scorch + sample.wetness + sample.charge < 0.17) continue;
          tint.copy(wet).lerp(char, sample.scorch).lerp(winter, Math.max(sample.ice, sample.charge * 0.6));
          dummy.position.set(sx, 0.017, sz);
          dummy.rotation.set(-Math.PI / 2, 0, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          groundCells.setMatrixAt(i, dummy.matrix);
          groundCells.setColorAt(i++, tint);
        }
      }
      groundCells.count = i;
      groundCells.instanceMatrix.needsUpdate = true;
      if (groundCells.instanceColor) groundCells.instanceColor.needsUpdate = true;
    },
  };
}

/** Renderer, environment and post chain shared by the ring and the QA pose lab. */
export function createStageRendering(renderer, scene, camera, { low = false } = {}) {
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const environment = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(environment, 0.032).texture;
  // Image-based light carries more of the fill so the hemisphere can drop and forms model.
  scene.environmentIntensity = 0.62;
  environment.dispose();
  pmrem.dispose();
  const composer = new EffectComposer(renderer, new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: low ? 0 : 4 }));
  composer.addPass(new RenderPass(scene, camera));
  // Guard the HDR buffer before bloom: one non-finite or extreme texel (a grazing
  // highlight on a polished edge) otherwise blooms into a hard white square.
  const sanitize = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, ceiling: { value: 12 } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float ceiling; varying vec2 vUv;
      void main(){
        vec4 c=texture2D(tDiffuse,vUv);
        bool bad=any(isnan(c.rgb))||any(isinf(c.rgb));
        c.rgb=bad?vec3(0.):c.rgb;
        float peak=max(c.r,max(c.g,c.b));
        c.rgb*=peak>ceiling?ceiling/peak:1.;
        gl_FragColor=vec4(max(c.rgb,vec3(0.)),1.);
      }`,
  });
  // Low-power devices run without bloom, so a stray texel cannot spread: skip the pass.
  if (!low) composer.addPass(sanitize);
  const bloom = low ? null : new UnrealBloomPass(new T.Vector2(1, 1), 0.5, 0.5, 0.86);
  if (bloom) composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, time: { value: 0 }, impact: { value: 0 }, aspect: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float time; uniform float impact; uniform float aspect; varying vec2 vUv;
      float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
      void main(){
        vec2 d=vUv-.5; d.x*=aspect;
        float r=length(d);
        vec2 shift=d*impact*.012;
        vec3 c=vec3(texture2D(tDiffuse,vUv+shift).r,texture2D(tDiffuse,vUv).g,texture2D(tDiffuse,vUv-shift).b);
        float luma=dot(c,vec3(.299,.587,.114));
        // Gentle S-curve around mid grey: deeper blacks without crushing the painted midtones.
        c=mix(c,c*c*(3.-2.*c),.22);
        c=mix(vec3(luma),c,1.06);
        // Split tone: cool shadows, warm highlights (the cinder ring's fire key).
        c=mix(c*vec3(.94,.98,1.05),c*vec3(1.04,1.,.94),smoothstep(.12,.72,luma));
        c*=1.-smoothstep(.5,1.2,r)*.5;
        c+=(hash(vUv*vec2(1920.,1080.)+fract(time))-.5)*.018;
        gl_FragColor=vec4(c,1.);
      }`,
  });
  composer.addPass(grade);
  return {
    composer, grade, bloom, sanitize,
    setSize(width, height) {
      renderer.setSize(width, height, false);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(width, height);
      grade.uniforms.aspect.value = width / height;
    },
    render(dt) { composer.render(dt); },
  };
}
