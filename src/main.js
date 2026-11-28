import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/instrument-serif/latin-400.css';
import './style.css';
import * as T from 'three';
import { createArena, createStageRendering } from './lab/arena.js';
import { ResolutionGovernor } from './lab/quality.mjs';
import { Duel, MAX_AMMO, MAX_POISE, MAX_PRESSURE, combatMoves, handlingFromWeapon, poseState, sightHeight } from './lab/duel.mjs';
import { fighters, loadFighter } from './lab/fighter.js';
import { createFX } from './lab/fx.js';
import { createSound } from './lab/sound.js';
import { RATE, STEP } from './lab/rules.mjs';
import { groundHeightAt, traceCover } from './lab/traversal.mjs';
import { commit as sourceCommit, fighterRoster } from './roster-data.js';
import { installBenchmark } from './lab/benchmark.js';
// [combat-dynamics] committed duel outcomes on the shared 72-recipe layer
import { createDuelRecipes } from './combat/duel-recipes.mjs';
import './lab/animation/wire.js'; // connects polished animation to gauntlet moves and ability casts

const byId = (id) => document.getElementById(id);
const stage = byId('stage');
const reticle = byId('reticle');
const loadout = byId('loadout');
const threat = byId('rival-threat');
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
// [arsenal] Keep Arsenal loadouts across matchup reloads and open the Armory on demand.
const loadoutKeys = ['pw', 'pa', 'pat', 'pm', 'rw', 'ra', 'rat', 'rm'];
for (const name of loadoutKeys.filter((key) => query.get(key))) {
  const field = Object.assign(document.createElement('input'), { type: 'hidden', name, value: query.get(name) });
  byId('matchup').append(field);
}
let armory;
byId('armory-open').addEventListener('click', async () => {
  armory ??= (await import('./arsenal/armory.js')).openArmory({
    form: byId('matchup'), selects: { p: byId('player-model'), r: byId('rival-model') },
    sideNames: { p: selected[0].title, r: selected[1].title },
  });
  armory.show('p');
});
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
const actions = {
  KeyJ: 'light', KeyK: 'heavy', KeyL: 'cast', KeyX: 'dodge',
  Space: 'vault', ShiftLeft: 'surge', ShiftRight: 'surge', KeyC: 'skid',
  KeyI: 'fire', KeyR: 'reload', KeyE: 'riposte', KeyV: 'stance',
};
const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyQ', 'KeyF']);
const keys = new Set();
const queued = [];
function queueAction(action) {
  if (queued.length < 4) queued.push(action);
}
let active = false;
let failed = false;
let activate = () => {};
let cameraYaw = Math.PI / 14;
let aimPointer = null;
let pointerAim = false;
const clearInput = () => {
  keys.clear();
  queued.length = 0;
  aimPointer = null;
  pointerAim = false;
};
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const low = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency ?? 8) <= 4;
touch.hidden = true;

function readInput(projectAim) {
  const x = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  const z = Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp'));
  const length = Math.max(1, Math.hypot(x, z));
  // Preserve screen-relative movement through shoulder camera transitions.
  const sx = x / length, sz = z / length;
  const cos = Math.cos(cameraYaw), sin = Math.sin(cameraYaw);
  const action = queued.shift();
  const input = {
    x: sx * cos + sz * sin, z: -sx * sin + sz * cos,
    guard: keys.has('KeyQ'), aim: pointerAim || keys.has('KeyF') || action === 'aimed-fire',
    aimPoint: pointerAim && aimPointer ? projectAim(aimPointer) : undefined,
    action: action === 'aimed-fire' ? 'fire' : action, element: element.value,
  };
  return input;
}

window.addEventListener('keydown', (event) => {
  if (!active || event.altKey || event.metaKey || event.ctrlKey || event.target.closest?.('button,select,summary,input')) return;
  if (movement.has(event.code) || actions[event.code]) event.preventDefault();
  if (movement.has(event.code)) keys.add(event.code);
  if (!event.repeat && actions[event.code]) queueAction(actions[event.code]);
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', clearInput);
function trackAim(event) {
  const bounds = stage.getBoundingClientRect();
  aimPointer = {
    x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
    y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
  };
}
stage.addEventListener('contextmenu', (event) => { if (active) event.preventDefault(); });
stage.addEventListener('mousedown', (event) => {
  if (!active || event.sourceCapabilities?.firesTouchEvents) return;
  if (event.button === 2) {
    event.preventDefault();
    pointerAim = true;
    trackAim(event);
  } else if (event.button === 0) {
    if (pointerAim) trackAim(event);
    queueAction('fire');
  }
});
window.addEventListener('mousemove', (event) => { if (pointerAim) trackAim(event); });
window.addEventListener('mouseup', (event) => { if (event.button === 2) pointerAim = false; });
document.addEventListener('visibilitychange', clearInput);

for (const button of touch.querySelectorAll('button')) {
  const { hold, action } = button.dataset;
  if (action) button.addEventListener('click', () => {
    if (active) queueAction(action === 'fire' ? 'aimed-fire' : action);
  });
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
  loadout.hidden = reticle.hidden = threat.hidden = true;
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
  stage.append(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    failure('The graphics context was lost. Reload to restage the duel.');
  });

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(31, 1, 0.1, 120);
  const arena = createArena(scene, low);
  // Renderer, IBL, HDR guard, bloom, tone mapping and grade live with the arena so the
  // QA pose lab renders through exactly the same pipeline.
  const rendering = createStageRendering(renderer, scene, camera, { low });
  const { grade } = rendering;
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
  // [combat-dynamics] the shared FxDirector rides inside createFX; Foley comes from the shared sound system
  const duelRecipes = createDuelRecipes();
  const recipeView = {
    timeScale: 1, slowMo() {}, fighterView: () => null, renderTick: () => duel?.tick ?? 0,
    get host() { return { fighters: new Map(), projectiles: [], props: new Map(), alpha: 0, surface: duel.surface.surface }; },
  };
  const fx = createFX(scene, low, { recipes: true, camera, audio: sound.foley, view: recipeView });
  const views = new Map();
  // [arsenal] Arsenal loadouts load after first paint; any failure keeps the lab weapon and says so.
  const arsenal = await Promise.all([import('./arsenal/mount.mjs'), import('./arsenal/registry.mjs')]).catch((error) => {
    console.warn('[arsenal] registry unavailable', error);
    return null;
  });
  async function loadArmed(fighter, index) {
    const loadout = arsenal?.[1].loadoutFromQuery(query, index === 0 ? 'p' : 'r');
    if (!arsenal) return loadFighter(fighter);
    try {
      return await arsenal[0].loadArmedFighter(fighter, loadout);
    } catch (error) {
      console.warn('[arsenal] loadout failed; using the lab weapon', error);
      byId('gate-copy').textContent += ` Arsenal loadout for ${fighter.title} could not load; using the lab weapon.`;
      return loadFighter(fighter);
    }
  }
  await Promise.all(selected.map(async (fighter, index) => {
    const view = await loadArmed(fighter, index);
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
    health: byId(`${id}-health`), stamina: byId(`${id}-stamina`), hp: byId(`${id}-hp`),
    state: byId(`${id}-state`), poise: byId(`${id}-poise`), stance: byId(`${id}-stance`),
  }]));
  const cameraAnchor = new T.Vector3();
  const cameraGoal = new T.Vector3();
  const marker = new T.Vector3();
  const ammo = byId('ammo');
  const charge = byId('charge');
  const advantage = byId('advantage');
  const labels = {
    light: 'QUICK CUT', heavy: 'BREAKER', cast: 'SEAL', guard: 'GUARD', dodge: 'EVADE', stagger: 'STAGGER',
    down: 'DOWN', fire: 'FIRING', reload: 'RELOADING', riposte: 'RIPOSTE', vault: 'VAULT', skid: 'SLIDE', surge: 'SURGE',
  };
  const ray = new T.Raycaster();
  const aimNdc = new T.Vector2();
  const aimPlane = new T.Plane(new T.Vector3(0, 1, 0));
  const aimIntersection = new T.Vector3();
  const shoulder = new T.Vector3();
  const shoulderLook = new T.Vector3();
  const cameraTraceStart = new T.Vector3();
  let sideYaw = 0;
  let duel;
  let accumulation = 0, idleClock = 0, hitStop = 0, messageTime = 0, slowMotion = 0, punch = 0, finale = 0, aimBlend = 0;
  const previous = new Map();
  const cameraLook = new T.Vector3();
  const rendered = new Map();
  const lookPoints = new Map(selected.map(({ id }) => [id, new T.Vector3()]));
  let last = performance.now();
  let displayTick = -1;
  const benchmark = benchmarkRequested ? installBenchmark({
    renderer, sourceCommit, ids: selected.map(({ model }) => model), low, reduced,
    startRound() { begin({ opponent: 'duel', climate: 'rain' }); },
    finishRound() { begin(); },
  }) : null;
  if (benchmark) renderer.info.autoReset = false;
  // [ability-matrix] Ability Matrix castables (lazy: engines load on first cast or Codex open).
  let abilityMatrix = null;
  if (!benchmark) {
    import('./abilities/index.js').then(({ installAbilityMatrix }) => {
      abilityMatrix = installAbilityMatrix({
        renderer, scene, camera, container: byId('viewport'), reduced,
        getDuel: () => duel, getView: (id) => views.get(id), isActive: () => active,
      });
    }).catch((error) => console.error('[ability-matrix]', error));
  }

  function makeRound(options = {}) {
    duel = new Duel({
      opponent: options.opponent ?? opponent.value,
      climate: options.climate ?? climate.value,
      heights: selected.map(({ height }) => height),
      handling: selected.map(({ id }) => views.get(id)?.arsenal ? handlingFromWeapon(views.get(id).arsenal.weapon) : null),
      sampleBlade(id, state) {
        const view = views.get(id);
        view.pose(state);
        return view.edges();
      },
    });
    displayTick = -1;
    accumulation = hitStop = messageTime = slowMotion = punch = finale = 0;
    previous.clear();
    aimBlend = 0;
    reticle.hidden = threat.hidden = true;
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
    rendering.setSize(width, height);
  }
  new ResizeObserver(resize).observe(stage);
  resize();
  // ?quality=fixed keeps the starting pixel ratio for captures and comparisons.
  const governor = query.get('quality') === 'fixed' ? null : new ResolutionGovernor({ base: renderer.getPixelRatio() });
  makeRound();

  function message(text) {
    callout.textContent = text;
    messageTime = 1.15;
  }

  function handleCue(event) {
    benchmark?.cue(event);
    if (event.kind === 'shot') {
      const view = views.get(event.owner);
      const shooter = duel.actors.find(({ id }) => id === event.owner);
      if (view?.anchor && shooter) {
        const shotPose = poseState(shooter, duel.tick);
        const fire = combatMoves.fire;
        view.pose({ ...shotPose, mode: 'fire', progress: fire.startup / (fire.startup + fire.active + fire.recovery) });
        const muzzle = view.anchor('muzzle', marker);
        fx.cue(muzzle ? { ...event, from: muzzle.toArray() } : event);
      } else fx.cue(event);
    } else fx.cue(event);
    sound.cue(event);
    // [combat-dynamics] UCSM-committed hits and reactions also play their combat-dynamics recipes (exactly once)
    if (event.kind === 'hit' || event.kind === 'reaction') {
      for (const routed of duelRecipes.route(event, duel.tick, duel.surface.sample(event.x ?? event.position?.[0] ?? 0, event.z ?? event.position?.[2] ?? 0))) fx.recipe(routed);
    }
    if (event.kind === 'reaction') message(event.name.toUpperCase());
    if (event.kind === 'parry') {
      message('PARRY');
      if (!reduced) punch = Math.max(punch, 0.5);
    }
    if (event.kind === 'empty' && event.owner === selected[0].id) message('RELOAD');
    if (event.kind === 'shot' && event.cover) message('COVER BLOCKED');
    if (event.kind === 'hit') {
      // Heavier weapons hold the impact longer (weapon hitStopScale through the duel's frame data).
      if (!reduced) hitStop = Math.max(hitStop, (event.guard ? 0.03 : event.heavy ? 0.11 : 0.06) * (event.hitStop ?? 1));
      if (!reduced) punch = Math.max(punch, event.guard ? 0.25 : event.heavy ? 1 : 0.55);
      const attacker = duel.actors.find((a) => a.id !== event.targetId);
      views.get(event.targetId)?.impact(event.guard ? 0.25 : event.heavy ? 1.15 : 0.7, attacker.x, attacker.z);
      if (event.poiseBroken) message('POISE BROKEN');
      else if (event.broken) message('GUARD BROKEN');
      else if (event.guard) message('BLOCKED');
      if (reduced || damage.childElementCount >= 12) return;
      marker.set(event.x, (event.y ?? 0) + 1.98, event.z).project(camera);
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
      view.poise.max = MAX_POISE;
      view.poise.value = actor.poise;
      const motion = actor.traversal?.phase;
      view.state.textContent = labels[actor.mode] ?? labels[motion] ?? hp.statuses.at(-1)?.kind?.toUpperCase() ?? 'READY';
      view.stance.textContent = actor.stance;
    }
    const seconds = Math.floor(duel.tick / RATE);
    byId('clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    const [player, rival] = duel.actors;
    ammo.textContent = `${player.ammo} / ${MAX_AMMO}`;
    charge.max = MAX_PRESSURE;
    charge.value = player.pressure;
    advantage.textContent = player.riposteUntil > duel.tick ? 'RIPOSTE AVAILABLE'
      : rival.openUntil > duel.tick ? 'RIVAL EXPOSED'
      : player.chain > 1 ? `${player.chain} CONNECTED` : player.ammo === 0 ? 'RELOAD' : '';
    const ground = duel.surface.sample(player.x, player.z);
    byId('surface').textContent = `${ground.material.toUpperCase()} · ${Math.round(ground.wetness * 100)}% WET · ${Math.round(ground.friction * 100)}% GRIP`;
    byId('telemetry').textContent = `30 HZ SIM · ${duel.combat.stats.reactions} REACTIONS`;
  }

  function begin(options) {
    makeRound(options);
    active = true;
    gate.hidden = true;
    touch.hidden = loadout.hidden = false;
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

  function projectAim(point) {
    const [, rival] = duel.actors;
    const targetY = sightHeight(rival);
    aimNdc.set(point.x * 2 - 1, 1 - point.y * 2);
    aimPlane.constant = -targetY;
    ray.setFromCamera(aimNdc, camera);
    if (ray.ray.intersectPlane(aimPlane, aimIntersection)) return { x: aimIntersection.x, y: targetY, z: aimIntersection.z };
    // A pointer above the target plane is a high miss and never a lock-on shot.
    return {
      x: ray.ray.origin.x + ray.ray.direction.x * 20,
      y: ray.ray.origin.y + ray.ray.direction.y * 20,
      z: ray.ray.origin.z + ray.ray.direction.z * 20,
    };
  }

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
        for (const a of duel.actors) previous.set(a.id, { x: a.x, z: a.z, y: a.traversal?.y ?? 0 });
        duel.step(benchmark?.running ? benchmark.input(duel) : readInput(projectAim));
        for (const event of duel.cues) handleCue(event);
      }
    } else if (duel.winner) {
      accumulation += dt;
      while (accumulation >= STEP) {
        accumulation -= STEP;
        for (const a of duel.actors) previous.set(a.id, { x: a.x, z: a.z, y: a.traversal?.y ?? 0 });
        duel.step();
      }
    }
    if (active && duel.winner && !benchmark?.running) {
      if (!reduced) slowMotion = 1.5;
      finale = 1;
      message(duel.winner === 'draw' ? 'DOUBLE K.O.' : 'K.O.');
      active = false;
      clearInput();
      touch.hidden = loadout.hidden = reticle.hidden = threat.hidden = true;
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
      const altitude = actor.traversal?.y ?? 0;
      state.y = (from.y ?? altitude) + (altitude - (from.y ?? altitude)) * blend;
      rendered.set(actor.id, state);
      const view = views.get(actor.id);
      const other = duel.actors.find(({ id }) => id !== actor.id);
      if (other && view.setLookTarget) view.setLookTarget(lookPoints.get(actor.id).set(other.x, (other.traversal?.y ?? 0) + 1.45, other.z));
      view.animate(state, dt);
      abilityMatrix?.afterAnimate(actor.id, view, dt); // [ability-matrix]
      const blob = contacts.get(actor.id);
      const groundY = groundHeightAt(state.x, state.z);
      blob.position.set(state.x, groundY + 0.02, state.z);
      blob.material.opacity = actor.mode === 'down' ? 0.6 : 1 / (1 + Math.max(0, state.y - groundY) * 1.6);
    }
    const ra = rendered.get(a.id), rb = rendered.get(b.id);
    const separation = Math.hypot(ra.x - rb.x, ra.z - rb.z);
    const aiming = active && (pointerAim || keys.has('KeyF') || ra.aiming);
    const portrait = camera.aspect < 0.85;
    const aimTarget = aiming && !portrait ? 1 : 0;
    aimBlend += (aimTarget - aimBlend) * (1 - Math.exp(-frameDt * (reduced ? 24 : 8)));
    // Close the orbit toward the player's shoulder while retaining a wide melee view.
    if (separation > 0.4) {
      const bearing = Math.atan2(rb.x - ra.x, rb.z - ra.z);
      let side = bearing - Math.PI / 2;
      const flipped = side + Math.PI;
      const diff = (angle) => Math.abs(Math.atan2(Math.sin(angle - sideYaw), Math.cos(angle - sideYaw)));
      if (diff(flipped) < diff(side)) side = flipped;
      sideYaw = side;
      const rear = bearing + Math.PI;
      const aimDelta = Math.atan2(Math.sin(rear - side), Math.cos(rear - side));
      const wideOffset = portrait ? -0.24 : -0.12;
      const goal = side + aimDelta * (wideOffset + aimBlend * (1 - wideOffset));
      const delta = Math.atan2(Math.sin(goal - cameraYaw), Math.cos(goal - cameraYaw));
      cameraYaw += delta * (1 - Math.exp(-frameDt * (1.6 + aimBlend * 4)));
    }
    punch *= Math.exp(-frameDt * 7);
    finale = Math.max(0, finale - frameDt * 0.35);
    const zoom = Math.max(0, separation - 2.2);
    const tall = Math.max(1, 0.92 / camera.aspect);
    cameraGoal.set((ra.x + rb.x) * 0.5, 1.02 + (ra.y + rb.y) * 0.38, (ra.z + rb.z) * 0.5);
    cameraAnchor.lerp(cameraGoal, 1 - Math.exp(-Math.max(frameDt, 0.012) * 5));
    const shake = fx.update(dt) * (reduced ? 0 : 1);
    const push = 1 - punch * 0.06 - finale * 0.22;
    const back = (5.9 + zoom * 0.82) * tall * push;
    const height = (1.85 + zoom * 0.26) * Math.sqrt(tall) * push + 0.25;
    const sway = reduced ? 0 : 1 - aimBlend;
    const t = now / 1000;
    const orbit = cameraYaw + Math.sin(t * 0.21) * 0.05 * sway;
    camera.position.set(
      cameraAnchor.x + Math.sin(orbit) * back + Math.sin(now * 0.079) * shake + Math.sin(t * 0.63) * 0.02 * sway,
      height + Math.cos(now * 0.051) * shake + Math.sin(t * 0.47) * 0.015 * sway,
      cameraAnchor.z + Math.cos(orbit) * back,
    );
    cameraLook.copy(cameraAnchor);
    cameraLook.y -= finale * 0.25;
    const shoulderDistance = 3.55 + Math.min(1.2, separation * 0.09);
    shoulder.set(
      ra.x + Math.sin(cameraYaw) * shoulderDistance + Math.cos(cameraYaw) * 0.66,
      1.86 + ra.y,
      ra.z + Math.cos(cameraYaw) * shoulderDistance - Math.sin(cameraYaw) * 0.66,
    );
    shoulderLook.set(
      ra.x + (rb.x - ra.x) * 0.8,
      0.92 + rb.y + b.height * 0.15,
      ra.z + (rb.z - ra.z) * 0.8,
    );
    if (aimBlend > 0.01) {
      cameraTraceStart.set(ra.x, ra.y + 1.28, ra.z);
      const block = traceCover(cameraTraceStart.toArray(), shoulder.toArray());
      if (block) shoulder.lerpVectors(cameraTraceStart, shoulder, Math.max(0, block.t - 0.06));
    }
    camera.position.lerp(shoulder, aimBlend);
    cameraLook.lerp(shoulderLook, aimBlend);
    camera.lookAt(cameraLook);
    const fov = (portrait ? 44 : 31) + 10 * aimBlend - punch * 1.6 - finale * 3;
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
    reticle.hidden = !aiming;
    if (aiming) {
      marker.set(rb.x, sightHeight(b) + rb.y - (b.traversal?.y ?? 0), rb.z).project(camera);
      const x = pointerAim && aimPointer ? aimPointer.x : 0.5 + marker.x / 2;
      const y = pointerAim && aimPointer ? aimPointer.y : 0.5 - marker.y / 2;
      reticle.hidden = x < 0 || x > 1 || y < 0 || y > 1;
      reticle.style.setProperty('--focus', ra.aimCharge.toFixed(2));
      reticle.style.left = `${x * 100}%`;
      reticle.style.top = `${y * 100}%`;
    }
    const windup = active && ['fire', 'heavy', 'cast'].includes(rb.mode)
      && rb.age < (rb.frames ?? combatMoves)[rb.mode].startup;
    const settlingShot = active && rb.aiming && rb.aimCharge > 0.35 && rb.mode !== 'fire';
    threat.hidden = !windup && !settlingShot;
    if (!threat.hidden) {
      marker.set(rb.x, rb.y + b.height + 0.27, rb.z).project(camera);
      threat.textContent = settlingShot ? 'AIM' : rb.mode === 'fire' ? 'SHOT' : labels[rb.mode];
      threat.style.left = `${(0.5 + marker.x / 2) * 100}%`;
      threat.style.top = `${(0.5 - marker.y / 2) * 100}%`;
    }
    grade.uniforms.time.value = t;
    grade.uniforms.impact.value = reduced ? 0 : punch;
    arena.followShadows(cameraAnchor, cameraYaw);
    arena.updateSurface(duel.surface, Math.floor(duel.tick / 4));
    arena.updateWeather(duel.climate === 'rain', now / 1000, cameraAnchor);
    sound.foley.setListener(camera); // [combat-dynamics] spatial Foley follows the duel camera
    updateUI();
    if (benchmark) renderer.info.reset();
    for (const view of views.values()) view.arsenal?.updateLOD(camera.position); // [arsenal]
    abilityMatrix?.frame(dt, frameDt); // [ability-matrix]
    rendering.render(frameDt);
    benchmark?.frame(now, duel);
    // Adaptive resolution (src/lab/quality.mjs). Off during the benchmark, which measures a fixed setup.
    const ratio = !benchmark && governor ? governor.sample(frameDt * 1000) : null;
    if (ratio) { renderer.setPixelRatio(ratio); resize(); }
  });
}

// [combat-dynamics] Gauntlet mode: waves of Aetherion foes on the same ring (?mode=gauntlet).
const gauntletRequested = query.get('mode') === 'gauntlet';
opponent.add(new Option('Gauntlet (waves)', 'gauntlet'));
opponent.addEventListener('change', () => {
  if (opponent.value !== 'gauntlet') return;
  location.href = `./?${new URLSearchParams({ mode: 'gauntlet', player: selected[0].model })}`;
}, { capture: true });
if (gauntletRequested) {
  document.querySelector('.lab-nav a[aria-current="page"]')?.removeAttribute('aria-current');
  byId('gauntlet-link')?.setAttribute('aria-current', 'page');
  import('./combat/gauntlet/boot.js')
    .then(({ bootGauntlet }) => bootGauntlet({ stage, viewport: byId('viewport'), sound, playerModel: selected[0].model, low, reduced, query }))
    .catch((error) => { console.error(error); document.body.classList.remove('cd-gauntlet'); failure(error.message || 'Unable to load the gauntlet.'); });
} else boot().catch((error) => {
  console.error(error);
  failure(error.message || 'Unable to load the arena assets.');
});
