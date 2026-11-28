// Deterministic QA harness: drives the real Duel with scripted input and renders the
// fighters through the shipping fighter/arena code at a fixed 60 Hz frame clock.
import * as T from 'three';
import { createArena, createStageRendering } from '../src/lab/arena.js';
import { Duel, poseState } from '../src/lab/duel.mjs';
import { fighters, loadFighter } from '../src/lab/fighter.js';
import { STEP } from '../src/lab/rules.mjs';
import { groundHeightAt } from '../src/lab/traversal.mjs';
import { fighterRoster } from '../src/roster-data.js';

const stage = document.getElementById('stage');
const query = new URLSearchParams(location.search);
const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
stage.append(renderer.domElement);
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(30, 1, 0.1, 120);
const arena = createArena(scene, false);
const rendering = createStageRendering(renderer, scene, camera, { low: false });
const selected = fighters.map((f) => ({ ...f, height: fighterRoster.find((e) => e.id === f.model).height }));
const views = new Map();
for (const fighter of selected) {
  const view = await loadFighter(fighter);
  scene.add(view.root);
  views.set(fighter.id, view);
}
const blobTexture = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,.72)'); g.addColorStop(0.55, 'rgba(0,0,0,.32)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(canvas);
})();
const blobs = new Map(selected.map(({ id }) => {
  const blob = new T.Mesh(new T.PlaneGeometry(1.25, 1.25), new T.MeshBasicMaterial({ map: blobTexture, transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2; blob.renderOrder = 1; scene.add(blob);
  return [id, blob];
}));
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  rendering.setSize(w, h);
}
resize();

const toward = (a, b, speed = 1) => {
  const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
  return { x: dx / l * speed, z: dz / l * speed };
};
// Scripts return the player's input for one 30 Hz tick.
const scripts = {
  idle: () => ({ x: 0, z: 0 }),
  portrait: () => ({ x: 0, z: 0 }),
  back: () => ({ x: 0, z: 0 }),
  'portrait-rival': () => ({ x: 0, z: 0 }),
  run: (t) => ({ x: t < 70 ? 1 : 0, z: 0 }),
  strafe: (t) => ({ x: 0, z: t < 70 ? 1 : 0 }),
  turn: (t) => ({ x: t < 28 ? 1 : t < 56 ? -1 : 0, z: 0 }),
  slide: (t) => ({ x: 1, z: 0, action: t === 24 ? 'skid' : undefined }),
  vault: (t) => ({ x: 1, z: 0, action: t === 22 ? 'vault' : undefined }),
  combo: (t, [p, r]) => {
    const close = Math.hypot(p.x - r.x, p.z - r.z) > 1.25;
    if (t < 40 && close) return toward(p, r);
    const beat = t - 40;
    return { x: 0, z: 0, action: beat >= 0 && beat % 9 === 0 ? (beat / 9) % 2 ? 'heavy' : 'light' : undefined };
  },
};
scripts.hit = scripts.combo;
scripts.knockdown = scripts.combo;

let duel, tick = 0, frame = 0, accumulation = 0, name = 'idle';
const previous = new Map();
function reset(scenario) {
  name = scenario;
  duel = new Duel({
    opponent: 'dummy', climate: 'dry', heights: selected.map((s) => s.height),
    sampleBlade(id, state) { const v = views.get(id); v.pose(state); return v.edges(); },
  });
  if (scenario === 'knockdown') duel.combat.entities.get('rime').health = 9;
  if (['run', 'slide', 'vault', 'turn'].includes(scenario)) { duel.actors[0].x = -5.4; duel.actors[0].z = 0.6; duel.actors[1].x = 6.5; duel.actors[1].z = 0.6; }
  if (scenario === 'strafe') { duel.actors[0].x = -1.5; duel.actors[0].z = -3.2; duel.actors[1].x = 2.6; duel.actors[1].z = 0; }
  tick = frame = accumulation = 0;
  previous.clear();
}
function step60() {
  const dt = 1 / 60;
  accumulation += dt;
  while (accumulation >= STEP) {
    accumulation -= STEP;
    for (const a of duel.actors) previous.set(a.id, { x: a.x, z: a.z, y: a.traversal?.y ?? 0 });
    duel.step(duel.winner ? undefined : scripts[name](tick, duel.actors));
    for (const cue of duel.cues) {
      if (cue.kind === 'hit') {
        const attacker = duel.actors.find((a) => a.id !== cue.targetId);
        views.get(cue.targetId)?.impact(cue.guard ? 0.25 : cue.heavy ? 1.15 : 0.7, attacker.x, attacker.z);
      }
    }
    tick++;
  }
  const blend = accumulation / STEP;
  for (const actor of duel.actors) {
    const from = previous.get(actor.id) ?? actor;
    const state = poseState(actor, duel.tick, blend);
    state.x = from.x + (actor.x - from.x) * blend;
    state.z = from.z + (actor.z - from.z) * blend;
    const alt = actor.traversal?.y ?? 0;
    state.y = (from.y ?? alt) + (alt - (from.y ?? alt)) * blend;
    const other = duel.actors.find(({ id }) => id !== actor.id);
    views.get(actor.id).setLookTarget?.(new T.Vector3(other.x, (other.traversal?.y ?? 0) + 1.45, other.z));
    views.get(actor.id).animate(state, dt);
    const blob = blobs.get(actor.id), groundY = groundHeightAt(state.x, state.z);
    blob.position.set(state.x, groundY + 0.02, state.z);
    blob.material.opacity = actor.mode === 'down' ? 0.6 : 1 / (1 + Math.max(0, state.y - groundY) * 1.6);
  }
  frame++;
}
// Camera rigs are fixed per scenario so before/after frames line up.
function place() {
  const [p, r] = duel.actors;
  let focus, eye;
  if (name === 'combo' || name === 'hit' || name === 'knockdown') {
    const mid = { x: (p.x + r.x) / 2, z: (p.z + r.z) / 2 };
    focus = new T.Vector3(mid.x, 0.95, mid.z);
    eye = new T.Vector3(mid.x + 1.2, 1.55, mid.z + 4.6);
    if (name === 'hit') { focus.set(r.x, 1.05, r.z); eye.set(r.x - 1.3, 1.45, r.z + 2.9); }
  } else if (name === 'portrait' || name === 'back' || name === 'portrait-rival') {
    const who = name === 'portrait-rival' ? r : p;
    const side = name === 'portrait-rival' ? -1 : 1;
    focus = new T.Vector3(who.x, 1.28, who.z);
    eye = name === 'back' ? new T.Vector3(who.x - 1.05, 1.55, who.z - 0.95) : new T.Vector3(who.x + side * 1.15, 1.5, who.z + 0.95);
  } else if (name === 'idle') {
    focus = new T.Vector3(p.x, 0.95, p.z);
    eye = new T.Vector3(p.x + 1.9, 1.45, p.z + 2.6);
  } else if (name === 'strafe') {
    focus = new T.Vector3(p.x, 0.9, p.z);
    eye = new T.Vector3(p.x + 3.6, 1.4, p.z + 2.0);
  } else {
    focus = new T.Vector3(p.x, 0.9 + (p.traversal?.y ?? 0) * 0.5, p.z);
    eye = new T.Vector3(p.x + 0.9, 1.4, p.z - 4.4);
  }
  camera.position.copy(eye);
  camera.lookAt(focus);
  camera.updateMatrixWorld();
  arena.followShadows(focus, Math.atan2(eye.x - focus.x, eye.z - focus.z));
}
window.__lab = {
  scene, views,
  reset,
  advance(n) { for (let i = 0; i < n; i++) step60(); place(); arena.updateWeather(false, frame / 60, camera.position); rendering.render(1 / 60); return { frame, tick, mode: duel.actors.map((a) => a.mode + '/' + (a.traversal?.phase ?? '')) }; },
  state: () => duel.actors.map((a) => ({ id: a.id, mode: a.mode, x: a.x, z: a.z, hp: duel.combat.entities.get(a.id).health })),
};
window.__labReady = true;
reset(query.get('scenario') ?? 'idle');
