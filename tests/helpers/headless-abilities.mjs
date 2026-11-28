// Headless (Node, no GPU, no DOM) harness for the Ability Matrix host.
//
// Loads the real vendored engines and the real Duel/UCSM, with:
//  - fetch for the staged public/ files (the engines request './models/…'),
//  - createImageBitmap returning a 1×1 stub (GLB textures are not decoded),
//  - synthetic fighter views carrying the forge skeleton's bone names.
// Nothing is rendered; every cast is stepped on a fixed 30 Hz clock.
import { readFile } from 'node:fs/promises';
import { resolveObjectURL } from 'node:buffer';
import { Bone, Group, PerspectiveCamera, Scene, Vector3 } from 'three';

const PUBLIC = new URL('../../public/', import.meta.url);
let installed = false;

export function installHeadlessDom() {
  if (installed) return;
  installed = true;
  const NativeRequest = globalThis.Request;
  globalThis.Request = class extends NativeRequest {
    constructor(input, init) {
      const url = typeof input === 'string' && !/^[a-z]+:/i.test(input) ? new URL(input.replace(/^\.\//, ''), PUBLIC).href : input;
      super(url, init);
    }
  };
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('file:')) {
      const bytes = await readFile(new URL(url));
      return new Response(bytes, { status: 200 });
    }
    if (url.startsWith('blob:')) {
      const blob = resolveObjectURL(url);
      return new Response(blob ?? new Blob(), { status: blob ? 200 : 404 });
    }
    if (!/^[a-z]+:/i.test(url)) return globalThis.fetch(new URL(url.replace(/^\.\//, ''), PUBLIC).href, init);
    return nativeFetch(input, init);
  };
  globalThis.ProgressEvent ??= class ProgressEvent extends Event {
    constructor(type, init = {}) { super(type); Object.assign(this, { lengthComputable: false, loaded: 0, total: 0, ...init }); }
  };
  globalThis.self ??= globalThis;
  // Images are never decoded: an <img> 'loads' as 1×1 on the next tick, a canvas draws nothing.
  const context = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (k === 'canvas' ? null : () => ({ addColorStop() {}, data: new Uint8ClampedArray(4) }))), set: (t, k, v) => { t[k] = v; return true; } });
  const element = (tag) => {
    const listeners = {};
    const el = {
      tagName: tag.toUpperCase(), style: {}, width: 1, height: 1, naturalWidth: 1, naturalHeight: 1, complete: true,
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); }, removeEventListener() {},
      getContext: () => context, setAttribute() {}, toDataURL: () => 'data:,',
    };
    Object.defineProperty(el, 'src', { set(v) { this._src = v; setTimeout(() => (listeners.load ?? []).forEach((fn) => fn.call(el, { target: el })), 0); }, get() { return this._src; } });
    return el;
  };
  globalThis.document ??= { createElementNS: (ns, tag) => element(tag), createElement: element, body: { appendChild() {} } };
  globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(() => cb(performance.now()), 0);
}

/** A forge-named skeleton under root > lean > body, with rest poses restored per frame. */
export function makeFighterView(id) {
  const root = new Group();
  root.name = `fighter:${id}`;
  const lean = new Group();
  const body = new Group();
  root.add(lean);
  lean.add(body);
  const bones = new Map();
  const add = (name, parent, x, y, z) => {
    const b = new Bone();
    b.name = name;
    b.position.set(x, y, z);
    (parent ? bones.get(parent) : body).add(b);
    bones.set(name, b);
    return b;
  };
  add('hips', null, 0, 1.0, 0);
  add('spine1', 'hips', 0, 0.15, 0);
  add('spine2', 'spine1', 0, 0.2, 0);
  add('head', 'spine2', 0, 0.35, 0);
  for (const [s, x] of [['L', 1], ['R', -1]]) {
    add(`upperarm${s}`, 'spine2', 0.18 * x, 0.15, 0);
    add(`forearm${s}`, `upperarm${s}`, 0.28 * x, 0, 0);
    add(`hand${s}`, `forearm${s}`, 0.26 * x, 0, 0);
    add(`thigh${s}`, 'hips', 0.1 * x, -0.05, 0);
    add(`shin${s}`, `thigh${s}`, 0, -0.45, 0);
    add(`foot${s}`, `shin${s}`, 0, -0.45, 0.02);
  }
  const rest = [...bones.values()].map((b) => [b, b.quaternion.clone()]);
  const anchors = { hand: 'handL', handL: 'handL', handR: 'handR', chest: 'spine2', head: 'head', muzzle: 'handL', footL: 'footL', footR: 'footR' };
  return {
    id, root, bones,
    animate(state) {
      for (const [b, q] of rest) b.quaternion.copy(q);
      root.position.set(state.x, state.y ?? 0, state.z);
      root.rotation.set(0, state.yaw, 0);
      root.updateMatrixWorld(true);
    },
    pose(state) { this.animate(state); },
    impact() { this.impacts = (this.impacts ?? 0) + 1; },
    anchor(name, out = new Vector3()) { return (bones.get(anchors[name]) ?? root).getWorldPosition(out); },
    edges() { return { base: [0, 1, 0], tip: [0, 1, 1] }; },
  };
}

/** A real Duel (UCSM, biome surface) with an idle rival, and a host bound to it. */
export async function makeHarness() {
  installHeadlessDom();
  const [{ Duel }, { ForgeAbilityHost }] = await Promise.all([
    import('../../src/lab/duel.mjs'),
    import('../../src/abilities/forge-host.mjs'),
  ]);
  const scene = new Scene();
  const camera = new PerspectiveCamera(31, 16 / 9, 0.1, 120);
  camera.position.set(0, 3, 8);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld(true);
  const views = new Map([['kiln', makeFighterView('kiln')], ['rime', makeFighterView('rime')]]);
  let duel = null;
  const newDuel = () => {
    duel = new Duel({ opponent: 'idle', sampleBlade: (id) => views.get(id).edges() });
    return duel;
  };
  newDuel();
  const host = new ForgeAbilityHost({ scene, camera, getDuel: () => duel, getView: (id) => views.get(id) });
  await host.load();
  const step = (dt = 1 / 30) => {
    duel.step();
    for (const a of duel.actors) views.get(a.id).animate(a);
    host.afterAnimate('kiln', views.get('kiln'), dt);
    host.update(dt);
  };
  return { host, scene, camera, views, get duel() { return duel; }, newDuel, step };
}

/**
 * Cast one uid from the player at the idle rival and step `seconds`.
 * Returns what UCSM committed for that cast.
 */
export async function runCast(harness, uid, { seconds = 9, offset = null } = {}) {
  // Casts scatter with Math.random; seed it per uid and aim so every run is reproducible.
  let seed = [...`${uid}:${offset}`].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 2166136261);
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const duel = harness.newDuel();
  harness.host.clear();
  harness.host.cooldowns.clear();
  for (let i = 0; i < 2; i++) harness.step();
  const [caster, rival] = duel.actors;
  let target = null;
  if (offset) {
    // Aim short of / beside the rival: casts whose front sweeps inward, or a pendulum's edge.
    const dx = rival.x - caster.x, dz = rival.z - caster.z, d = Math.hypot(dx, dz) || 1;
    target = { x: rival.x - (dx / d) * offset[0] + (-dz / d) * offset[1], z: rival.z - (dz / d) * offset[0] + (dx / d) * offset[1] };
  }
  const started = await harness.host.cast(uid, { target });
  if (!started.ok) return { uid, ok: false, reason: started.reason };
  const performance = started.performance;
  const frames = Math.ceil(seconds * 30);
  let error = null;
  try {
    for (let i = 0; i < frames; i++) {
      harness.step();
      // Done once released and nothing of this cast is still in flight (summons and buffs run the full time).
      if (performance.result && i > 60 && !['summon', 'buff'].includes(performance.entry.kind) && ![...harness.host.tracked].some((a) => a.isActive)) break;
    }
  } catch (e) {
    error = e;
  }
  const result = performance.result;
  const report = result ? harness.host.report(result.castId) : null;
  const rivalState = duel.combat.entities.get('rime');
  const hits = report?.hits ?? [];
  const ids = hits.map((h) => h.eventId);
  return {
    uid, ok: !!result?.ok && !error, released: performance.released, error: error?.message ?? null,
    castId: result?.castId, hits: hits.length, statuses: report?.statuses.length ?? 0,
    duplicateEventIds: ids.length - new Set(ids).size,
    targetsHit: [...new Set(hits.flatMap((h) => h.targetIds))],
    rivalHealth: rivalState.health, rivalStatuses: rivalState.statuses.map((s) => s.tag), offset,
    commits: report?.all.map((c) => c.type) ?? [],
    archetype: performance.archetype, line: result?.line ?? null,
  };
}
