import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/instrument-serif/latin-400.css';
import './style.css';
import * as T from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createArena } from './lab/arena.js';
import { Duel, poseState } from './lab/duel.mjs';
import { fighters, loadFighter } from './lab/fighter.js';
import { createFX } from './lab/fx.js';
import { createSound } from './lab/sound.js';
import { RATE, STEP } from './lab/rules.mjs';
import { commit as sourceCommit, fighterRoster } from './roster-data.js';
import { installBenchmark } from './lab/benchmark.js';

const byId = (id) => document.getElementById(id);
const stage = byId('stage');
const query = new URLSearchParams(location.search);
const selected = fighters.map((fighter, index) => {
  const id = query.get(index === 0 ? 'player' : 'rival') ?? fighter.model;
  const rosterFighter = fighterRoster.find((entry) => entry.id === id) ?? fighterRoster.find((entry) => entry.id === fighter.model);
  return { ...fighter, model: rosterFighter.id, title: rosterFighter.name, height: rosterFighter.height };
});
const benchmarkRequested = query.get('benchmark') === '1';
const performanceLink = byId('benchmark-link');
const benchmarkQuery = new URLSearchParams({ benchmark: '1', player: selected[0].model, rival: selected[1].model });
performanceLink.href = `./?${benchmarkQuery}`;
if (benchmarkRequested) {
  performanceLink.setAttribute('aria-current', 'page');
  document.querySelector('.lab-nav a[aria-current="page"]:not(#benchmark-link)').removeAttribute('aria-current');
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'benchmark';
  field.value = '1';
  byId('matchup').append(field);
}
for (const [index, id] of ['player-model', 'rival-model'].entries()) {
  const select = byId(id);
  for (const entry of fighterRoster) select.add(new Option(`${entry.name} · ${entry.oath}`, entry.id));
  select.value = selected[index].model;
}
for (const fighter of selected) byId(`${fighter.id}-name`).textContent = fighter.title;
const touch = document.querySelector('.touch');
const gate = byId('gate');
const start = byId('start');
const reset = byId('reset');
const element = byId('element');
const climate = byId('climate');
const opponent = byId('opponent');
const callout = byId('callout');
const damage = byId('damage');
const sound = createSound();
const actions = { KeyJ: 'light', KeyK: 'heavy', KeyL: 'cast', Space: 'dodge' };
const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyQ']);
const keys = new Set();
let queued;
let active = false;
let failed = false;
let activate = () => {};
let cameraYaw = 0;
const clearInput = () => { keys.clear(); queued = null; };
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const low = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency ?? 8) <= 4;
touch.hidden = true;

function readInput() {
  const x = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  const z = Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp'));
  const length = Math.max(1, Math.hypot(x, z));
  // Screen-relative movement: the camera orbits to stay side-on to the fight.
  const sx = x / length, sz = z / length;
  const cos = Math.cos(cameraYaw), sin = Math.sin(cameraYaw);
  const input = { x: sx * cos + sz * sin, z: -sx * sin + sz * cos, guard: keys.has('KeyQ'), action: queued, element: element.value };
  queued = null;
  return input;
}

window.addEventListener('keydown', (event) => {
  if (!active || event.altKey || event.metaKey || event.ctrlKey || event.target.closest?.('button,select,summary,input')) return;
  if (movement.has(event.code) || actions[event.code]) event.preventDefault();
  if (movement.has(event.code)) keys.add(event.code);
  if (!event.repeat && actions[event.code]) queued = actions[event.code];
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', clearInput);

for (const button of touch.querySelectorAll('button')) {
  const { hold, action } = button.dataset;
  if (action) button.addEventListener('click', () => { if (active) queued = action; });
  if (!hold) continue;
  button.addEventListener('pointerdown', (event) => {
    if (!active) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    keys.add(hold);
  });
  for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(eventName, () => keys.delete(hold));
  }
}
byId('audio').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const enabled = await sound.toggle();
  button.setAttribute('aria-pressed', enabled);
  button.textContent = enabled ? 'Sound on' : 'Sound off';
  if (active) button.blur();
});

function failure(message) {
  failed = true;
  active = false;
  gate.hidden = false;
  touch.hidden = true;
  reset.disabled = true;
  start.disabled = false;
  start.textContent = 'Reload arena';
  activate = () => location.reload();
  byId('gate-heading').textContent = 'Arena unavailable';
  byId('gate-copy').textContent = message;
  byId('telemetry').textContent = 'Simulation paused';
}

start.addEventListener('click', () => activate());

async function boot() {
  let renderer;
  try {
    renderer = new T.WebGLRenderer({ antialias: !low, powerPreference: 'high-performance' });
  } catch {
    failure('This arena requires WebGL 2. Enable hardware acceleration or try another browser.');
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, low ? 1.3 : 1.65));
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  stage.append(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    failure('The graphics context was lost. Reload to restage the duel.');
  });

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(31, 1, 0.1, 120);
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.42;
  pmrem.dispose();
  const arena = createArena(scene, low);
  const composer = new EffectComposer(renderer, new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: low ? 0 : 4 }));
  composer.addPass(new RenderPass(scene, camera));
  const bloom = low ? null : new UnrealBloomPass(new T.Vector2(1, 1), 0.62, 0.55, 0.82);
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
        c=mix(vec3(luma),c,1.08);
        c=mix(c*vec3(.93,.97,1.06),c*vec3(1.05,1.,.93),smoothstep(.15,.7,luma));
        c*=1.-smoothstep(.45,1.15,r)*.55;
        c+=(hash(vUv*vec2(1920.,1080.)+fract(time))-.5)*.022;
        gl_FragColor=vec4(c,1.);
      }`,
  });
  composer.addPass(grade);
  const contactTexture = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(0,0,0,.72)');
    g.addColorStop(0.55, 'rgba(0,0,0,.32)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return new T.CanvasTexture(canvas);
  })();
  const contacts = new Map();
  const fx = createFX(scene, low);
  const views = new Map();
  await Promise.all(selected.map(async (fighter) => {
    const view = await loadFighter(fighter);
    scene.add(view.root);
    views.set(fighter.id, view);
    const blob = new T.Mesh(new T.PlaneGeometry(1.25, 1.25), new T.MeshBasicMaterial({ map: contactTexture, transparent: true, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    blob.renderOrder = 1;
    scene.add(blob);
    contacts.set(fighter.id, blob);
  }));
  if (failed) return;

  const hud = new Map(selected.map(({ id }) => [id, {
    health: byId(`${id}-health`), stamina: byId(`${id}-stamina`), hp: byId(`${id}-hp`), state: byId(`${id}-state`),
  }]));
  const cameraAnchor = new T.Vector3();
  const cameraGoal = new T.Vector3();
  const marker = new T.Vector3();
  const labels = { light: 'QUICK CUT', heavy: 'BREAKER', cast: 'SEAL', guard: 'GUARD', dodge: 'EVADE', stagger: 'STAGGER', down: 'DOWN' };
  let duel;
  let accumulation = 0, idleClock = 0, hitStop = 0, messageTime = 0, slowMotion = 0, punch = 0, finale = 0;
  const previous = new Map();
  const cameraLook = new T.Vector3();
  const rendered = new Map();
  let last = performance.now();
  let displayTick = -1;
  const benchmark = benchmarkRequested ? installBenchmark({
    renderer, sourceCommit, ids: selected.map(({ model }) => model), low, reduced,
    startRound() { begin({ opponent: 'duel', climate: 'rain' }); },
    finishRound() { begin(); },
  }) : null;

  function makeRound(options = {}) {
    duel = new Duel({
      opponent: options.opponent ?? opponent.value,
      climate: options.climate ?? climate.value,
      heights: selected.map(({ height }) => height),
      sampleBlade(id, state) {
        const view = views.get(id);
        view.pose(state);
        return view.edges();
      },
    });
    displayTick = -1;
    accumulation = hitStop = messageTime = slowMotion = punch = finale = 0;
    previous.clear();
    callout.textContent = '';
    damage.replaceChildren();
    fx.clear();
    clearInput();
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(width, height);
    grade.uniforms.aspect.value = camera.aspect;
  }
  new ResizeObserver(resize).observe(stage);
  resize();
  makeRound();

  function message(text) {
    callout.textContent = text;
    messageTime = 1.15;
  }

  function handleCue(event) {
    benchmark?.cue(event);
    fx.cue(event);
    sound.cue(event);
    if (event.kind === 'reaction') message(event.name.toUpperCase());
    if (event.kind === 'hit') {
      if (!reduced) hitStop = Math.max(hitStop, event.guard ? 0.03 : event.heavy ? 0.11 : 0.06);
      if (!reduced) punch = Math.max(punch, event.guard ? 0.25 : event.heavy ? 1 : 0.55);
      const attacker = duel.actors.find((a) => a.id !== event.targetId);
      views.get(event.targetId)?.impact(event.guard ? 0.25 : event.heavy ? 1.15 : 0.7, attacker.x, attacker.z);
      if (event.broken) message('GUARD BROKEN');
      else if (event.guard) message('BLOCKED');
      if (reduced || damage.childElementCount >= 12) return;
      marker.set(event.x, 1.98, event.z).project(camera);
      const label = document.createElement('span');
      label.className = 'damage-number';
      label.textContent = String(event.damage);
      label.style.left = `${(0.5 + marker.x / 2) * 100}%`;
      label.style.top = `${(0.5 - marker.y / 2) * 100}%`;
      label.addEventListener('animationend', () => label.remove(), { once: true });
      damage.append(label);
    }
  }

  function updateUI() {
    if (duel.tick === displayTick) return;
    displayTick = duel.tick;
    for (const actor of duel.actors) {
      const hp = duel.combat.entities.get(actor.id);
      const view = hud.get(actor.id);
      view.hp.textContent = hp.health;
      view.health.value = hp.health;
      view.stamina.value = actor.stamina;
      view.state.textContent = labels[actor.mode] ?? hp.statuses.at(-1)?.kind?.toUpperCase() ?? 'READY';
    }
    const seconds = Math.floor(duel.tick / RATE);
    byId('clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    const [player] = duel.actors;
    const ground = duel.surface.sample(player.x, player.z);
    byId('surface').textContent = `${ground.material.toUpperCase()} · ${Math.round(ground.wetness * 100)}% WET · ${Math.round(ground.friction * 100)}% GRIP`;
    byId('telemetry').textContent = `30 HZ SIM · ${duel.combat.stats.reactions} REACTIONS`;
  }

  function begin(options) {
    makeRound(options);
    active = true;
    gate.hidden = true;
    touch.hidden = false;
    reset.disabled = false;
    document.activeElement?.blur();
  }
  activate = begin;
  start.disabled = false;
  start.textContent = 'Enter the ring';
  reset.addEventListener('click', () => { if (!benchmark?.running) begin(); });
  for (const control of [opponent, climate]) {
    control.addEventListener('change', () => {
      if (benchmark?.running) return;
      if (active) begin();
      else makeRound();
    });
  }
  element.addEventListener('change', () => { if (active) element.blur(); });

  renderer.setAnimationLoop((now) => {
    if (failed || document.hidden) { last = now; return; }
    const frameDt = Math.max(0, Math.min((now - last) / 1000, 0.10));
    last = now;
    if (slowMotion > 0) slowMotion -= frameDt;
    const dt = frameDt * (slowMotion > 0 ? 0.28 : 1);
    idleClock += dt * RATE;
    if (hitStop > 0) {
      hitStop -= dt;
    } else if (active) {
      accumulation += dt;
      while (accumulation >= STEP && hitStop <= 0) {
        accumulation -= STEP;
        if (benchmark?.running && duel.winner) makeRound({ opponent: 'duel', climate: 'rain' });
        for (const a of duel.actors) previous.set(a.id, { x: a.x, z: a.z });
        duel.step(benchmark?.running ? benchmark.input(duel) : readInput());
        for (const event of duel.cues) handleCue(event);
      }
    } else if (duel.winner) {
      accumulation += dt;
      while (accumulation >= STEP) {
        accumulation -= STEP;
        for (const a of duel.actors) previous.set(a.id, { x: a.x, z: a.z });
        duel.step();
      }
    }
    if (active && duel.winner && !benchmark?.running) {
      if (!reduced) slowMotion = 1.5;
      finale = 1;
      message(duel.winner === 'draw' ? 'DOUBLE K.O.' : 'K.O.');
      active = false;
      clearInput();
      touch.hidden = true;
      gate.hidden = false;
      byId('gate-kicker').textContent = 'DUEL COMPLETE';
      byId('gate-heading').textContent = duel.winner === 'draw' ? 'Double knockout' : `${selected.find((c) => c.id === duel.winner).title} wins`;
      byId('gate-copy').textContent = `${duel.combat.stats.reactions} elemental reactions at the final bell.`;
      start.textContent = 'Run it back';
    }
    if (messageTime > 0 && (messageTime -= dt) <= 0) callout.textContent = '';

    const [a, b] = duel.actors;
    const blend = Math.min(1, accumulation / STEP);
    for (const actor of duel.actors) {
      const from = previous.get(actor.id) ?? actor;
      const state = poseState(actor, duel.winner || active ? duel.tick : idleClock, blend);
      state.x = from.x + (actor.x - from.x) * blend;
      state.z = from.z + (actor.z - from.z) * blend;
      rendered.set(actor.id, state);
      views.get(actor.id).animate(state, dt);
      const blob = contacts.get(actor.id);
      blob.position.set(state.x, 0.02, state.z);
      blob.material.opacity = actor.mode === 'down' ? 0.6 : 1;
    }
    const ra = rendered.get(a.id), rb = rendered.get(b.id);
    const separation = Math.hypot(ra.x - rb.x, ra.z - rb.z);
    // Keep the camera side-on to the fighters' axis, choosing the side nearest the current view.
    if (separation > 0.4) {
      let side = Math.atan2(-(rb.z - ra.z), rb.x - ra.x);
      const flipped = side + Math.PI;
      const diff = (angle) => Math.abs(Math.atan2(Math.sin(angle - cameraYaw), Math.cos(angle - cameraYaw)));
      if (diff(flipped) < diff(side)) side = flipped;
      const delta = Math.atan2(Math.sin(side - cameraYaw), Math.cos(side - cameraYaw));
      cameraYaw += delta * (1 - Math.exp(-frameDt * 1.6));
    }
    punch *= Math.exp(-frameDt * 7);
    finale = Math.max(0, finale - frameDt * 0.35);
    const zoom = Math.max(0, separation - 2.2);
    const tall = Math.max(1, 0.92 / camera.aspect);
    cameraGoal.set((ra.x + rb.x) * 0.5, 1.02, (ra.z + rb.z) * 0.5);
    cameraAnchor.lerp(cameraGoal, 1 - Math.exp(-Math.max(frameDt, 0.012) * 5));
    const shake = fx.update(dt) * (reduced ? 0 : 1);
    const push = 1 - punch * 0.06 - finale * 0.22;
    const back = (5.9 + zoom * 0.82) * tall * push;
    const height = (1.85 + zoom * 0.26) * Math.sqrt(tall) * push + 0.25;
    const sway = reduced ? 0 : 1;
    const t = now / 1000;
    const orbit = cameraYaw + Math.sin(t * 0.21) * 0.05 * sway;
    camera.position.set(
      cameraAnchor.x + Math.sin(orbit) * back + Math.sin(now * 0.079) * shake + Math.sin(t * 0.63) * 0.02 * sway,
      height + Math.cos(now * 0.051) * shake + Math.sin(t * 0.47) * 0.015 * sway,
      cameraAnchor.z + Math.cos(orbit) * back,
    );
    cameraLook.copy(cameraAnchor);
    cameraLook.y = 1.02 - finale * 0.25;
    camera.lookAt(cameraLook);
    const fov = 31 - punch * 1.6 - finale * 3;
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    grade.uniforms.time.value = t;
    grade.uniforms.impact.value = reduced ? 0 : punch;
    arena.followShadows(cameraAnchor, cameraYaw);
    arena.updateSurface(duel.surface, Math.floor(duel.tick / 4));
    arena.updateWeather(duel.climate === 'rain', now / 1000, cameraAnchor);
    updateUI();
    composer.render(frameDt);
    benchmark?.frame(now, duel);
  });
}

boot().catch((error) => {
  console.error(error);
  failure(error.message || 'Unable to load the arena assets.');
});
