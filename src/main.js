import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/instrument-serif/latin-400.css';
import './style.css';
import * as T from 'three';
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
const clearInput = () => { keys.clear(); queued = null; };
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const low = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency ?? 8) <= 4;
touch.hidden = true;

function readInput() {
  const x = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  const z = Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp'));
  const length = Math.max(1, Math.hypot(x, z));
  const input = { x: x / length, z: z / length, guard: keys.has('KeyQ'), action: queued, element: element.value };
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
  renderer.toneMappingExposure = 1.08;
  stage.append(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    failure('The graphics context was lost. Reload to restage the duel.');
  });

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(34, 1, 0.1, 110);
  const arena = createArena(scene, low);
  const fx = createFX(scene, low);
  const views = new Map();
  await Promise.all(selected.map(async (fighter) => {
    const view = await loadFighter(fighter);
    scene.add(view.root);
    views.set(fighter.id, view);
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
  let accumulation = 0, idleClock = 0, hitStop = 0, messageTime = 0;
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
    accumulation = hitStop = messageTime = 0;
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
      if (!reduced) hitStop = Math.max(hitStop, event.guard ? 0.018 : event.heavy ? 0.072 : 0.038);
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
    const dt = Math.max(0, Math.min((now - last) / 1000, 0.10));
    last = now;
    idleClock += dt * RATE;
    if (hitStop > 0) {
      hitStop -= dt;
    } else if (active) {
      accumulation += dt;
      while (accumulation >= STEP && hitStop <= 0) {
        accumulation -= STEP;
        if (benchmark?.running && duel.winner) makeRound({ opponent: 'duel', climate: 'rain' });
        duel.step(benchmark?.running ? benchmark.input(duel) : readInput());
        for (const event of duel.cues) handleCue(event);
      }
    } else if (duel.winner) {
      accumulation += dt;
      while (accumulation >= STEP) {
        accumulation -= STEP;
        duel.step();
      }
    }
    if (active && duel.winner && !benchmark?.running) {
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
    for (const actor of duel.actors) views.get(actor.id).pose(poseState(actor, duel.winner || active ? duel.tick : idleClock, blend));
    const zoom = Math.max(0, Math.hypot(a.x - b.x, a.z - b.z) - 2.7);
    const tall = Math.max(1, 0.92 / camera.aspect);
    cameraGoal.set((a.x + b.x) * 0.5, 0.85, (a.z + b.z) * 0.5);
    cameraAnchor.lerp(cameraGoal, 1 - Math.exp(-Math.max(dt, 0.012) * 6));
    const shake = fx.update(dt) * (reduced ? 0 : 1);
    const height = (3.55 + zoom * 0.38) * Math.sqrt(tall);
    const back = (7.5 + zoom * 0.9) * tall;
    camera.position.set(cameraAnchor.x + Math.sin(now * 0.079) * shake, height + Math.cos(now * 0.051) * shake, cameraAnchor.z + back);
    camera.lookAt(cameraAnchor);
    arena.updateSurface(duel.surface, Math.floor(duel.tick / 4));
    arena.updateWeather(duel.climate === 'rain', now / 1000, cameraAnchor);
    updateUI();
    renderer.render(scene, camera);
    benchmark?.frame(now, duel);
  });
}

boot().catch((error) => {
  console.error(error);
  failure(error.message || 'Unable to load the arena assets.');
});
