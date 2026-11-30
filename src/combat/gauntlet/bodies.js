import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { modelURL } from '../../roster-data.js';
import { mountFighter } from '../../lab/fighter.js';
import { combatMoves } from '../../lab/combat-kit.mjs';

/**
 * Gauntlet bodies: Aetherion roster GLBs mounted for the gauntlet view.
 *
 * Humanoids go through Character Forge's own fighter mount (src/lab/fighter.js
 * `mountFighter`: clip bank, sockets, Arsenal Forge blade, rig-motion layers,
 * Forge finish from character-art.js). Creature guardians get a small mixer
 * driver over their own clip bank (idle_watch, locomotion, ability_ready →
 * ability_execute → ability_recover, impact_recover, rest).
 *
 * Both expose the same surface: `animate(state, dt)` (what the animation hooks
 * call) and the FX-director body view (`group`, `model`, `bones.spine2`,
 * `weapon`, `shield`, `hitFlash`, `setChar`). GLBs load once and clone per spawn.
 */
const loader = new GLTFLoader();
const cache = new Map();
export function loadGLB(id) {
  if (!cache.has(id)) cache.set(id, loader.loadAsync(modelURL(id)));
  return cache.get(id);
}
export const preloadBodies = (ids, onEach) => Promise.all(ids.map((id) => loadGLB(id).then((g) => { onEach?.(id); return g; })));

/** A shim with `getWorldPosition` so FX code written against bones reads a socket anchor. */
const anchorBone = (view, name) => ({ getWorldPosition: (out = new THREE.Vector3()) => view.anchor(name, out) });

function flashable(root) {
  const mats = [];
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m.emissive || mats.includes(m)) continue;
      m.userData.cdBase = m.emissive.clone();
      m.userData.cdBaseI = m.emissiveIntensity ?? 1;
      m.userData.baseEmissiveIntensity ??= m.userData.cdBaseI;
      mats.push(m);
    }
  });
  return mats;
}

function ownMaterials(root) {
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
  });
}

function disposeClone(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) m?.dispose?.();
  });
}

function bodyCommon(kind, group, model, extra) {
  const mats = flashable(model);
  let flash = 0, char = 0;
  const warm = new THREE.Color(1, 0.86, 0.72), soot = new THREE.Color(0.08, 0.05, 0.04);
  const api = {
    kind, group, model, weapon: null, shield: null, materials: mats, ...extra,
    hitFlash(amount = 1) { flash = Math.max(flash, amount); },
    setChar(amount) { char = Math.max(char, amount); },
    tickFlash(dt) {
      flash = Math.max(0, flash - dt * 5);
      for (const m of mats) {
        m.emissive.copy(m.userData.cdBase).lerp(warm, Math.min(1, flash) * 0.45).lerp(soot, char * 0.4);
        m.emissiveIntensity = m.userData.cdBaseI + flash * 0.6;
      }
    },
  };
  return api;
}

const arsenal = () => Promise.all([import('../../arsenal/mount.mjs'), import('../../arsenal/registry.mjs')]);
/** Preload Arsenal items (registry short ids) so spawns resolve within a frame. */
export async function preloadArsenal(ids, onEach) {
  const [{ loadPackGLB }, { resolve }] = await arsenal();
  return Promise.all(ids.map((id) => loadPackGLB(resolve(id)).then(() => onEach?.(id))));
}

async function preparedItem(id) {
  const [{ loadPackGLB, prepareWeapon }, { resolve }] = await arsenal();
  const entry = resolve(id);
  if (entry?.kind !== 'weapon') throw new Error(`Unknown Arsenal weapon ${id}`);
  const gltf = await loadPackGLB(entry);
  gltf.scene.traverse((node) => { if (node.isMesh) { node.material = node.material.clone(); node.castShadow = true; } });
  return { entry, prepared: prepareWeapon(entry, gltf) };
}

/**
 * A playable Aetherion rig with its Forge finish and an Arsenal Forge loadout:
 * `loadout.weapon` in the right hand (class, two-hand grip and muzzle from the registry),
 * `loadout.offhand` (a shield) on the left forearm, and `guns` ({ hostKey: registry id }) mounted
 * on the same grip pivot and shown by `setWeapon(hostKey)` while gun mode is up.
 */
export async function createFighterBody({ id = null, model, loadout = { weapon: 'swords/katana' }, guns = null, color = 0x91ddd3 }) {
  const [gltf, { applyCharacterArt }, [{ animationClassOf, bodyFromScene, maskHeldProp }]] = await Promise.all([
    loadGLB(model), import('../../character-art.js'), arsenal(),
  ]);
  const scene = SkeletonUtils.clone(gltf.scene);
  ownMaterials(scene);
  applyCharacterArt(scene, model);
  // The rig's own sculpted hand prop would double the Arsenal weapon.
  maskHeldProp(scene, bodyFromScene(scene));
  const [main, shield, gunItems] = await Promise.all([
    preparedItem(loadout.weapon ?? 'swords/katana'),
    loadout.offhand ? preparedItem(loadout.offhand) : null,
    guns ? Promise.all(Object.entries(guns).map(async ([key, gunId]) => [key, await preparedItem(gunId)])) : [],
  ]);
  const weaponClass = animationClassOf(main.entry.weaponClass);
  const view = mountFighter({ scene, animations: gltf.animations }, main.prepared, {
    model, weapon: main.entry.key, weaponId: main.entry.id, color,
    twoHanded: main.entry.handling.twoHanded, weaponClass, ranged: Boolean(main.entry.ranged),
    offhand: shield ? { scene: shield.prepared.scene } : null,
  });
  // Guns share the primary's grip pivot: grip.primary at the pivot origin, registry frame applied.
  const pivot = main.prepared.scene.parent;
  const shown = new Map([['katana', main.prepared.scene], [main.entry.key, main.prepared.scene]]);
  for (const [key, { prepared }] of gunItems) {
    pivot.add(prepared.scene);
    prepared.scene.updateMatrixWorld(true);
    const grip = prepared.scene.getObjectByName('gripprimary');
    if (grip) prepared.scene.position.copy(prepared.scene.worldToLocal(grip.getWorldPosition(new THREE.Vector3()))).negate();
    prepared.scene.visible = false;
    shown.set(key, prepared.scene);
  }
  const support = new Map([
    ['katana', main.entry.handling.twoHanded ? main.prepared.scene.getObjectByName('gripsecondary') : null],
    ...gunItems.map(([key, item]) => [key, item.entry.handling.twoHanded ? item.prepared.scene.getObjectByName('gripsecondary') : null]),
  ]);
  let current = 'katana';
  const body = bodyCommon('fighter', view.root, scene, {
    id, weapon: main.prepared.scene, shield: shield?.prepared.scene ?? null,
    bones: { spine2: anchorBone(view, 'chest'), hips: anchorBone(view, 'chest'), rHand: anchorBone(view, 'handR') },
  });
  // A getter must be defined, not copied: Object.assign would snapshot it.
  Object.defineProperty(body, 'shownWeapon', { get: () => current, enumerable: true });
  return Object.assign(body, {
    view, animation: view.animation, loadout: { weapon: main.entry.id, offhand: shield?.entry.id ?? null, guns: Object.fromEntries(gunItems.map(([k, g]) => [k, g.entry.id])) },
    /** Show the host weapon `key` (a gun key in gun mode, anything else shows the melee weapon). */
    setWeapon(key) {
      const next = shown.has(key) ? key : 'katana';
      if (next === current) return;
      for (const object of new Set(shown.values())) object.visible = object === shown.get(next);
      view.setWeaponClass(next === 'katana' || next === main.entry.key ? weaponClass : 'firearm');
      current = next;
    },
    animate(state, dt) {
      view.animate(state, dt);
      if (state.combatGrip) view.applyCombatGrip(state.combatGrip, support.get(current));
      body.tickFlash(dt);
    },
    pose: view.pose, impact: view.impact, anchor: view.anchor, edges: view.edges,
    dispose() { view.root.removeFromParent(); disposeClone(scene); },
  });
}

/* ---------------- creatures ---------------- */

const CREATURE_CLIPS = {
  idle: ['idle_watch', 'idle_breath', 'hold_position'],
  move: ['locomotion', 'walk_cycle'],
  run: ['locomotion_fast', 'locomotion', 'walk_cycle'],
  tell: ['ability_ready', 'tell_phase_1', 'ability_telegraph', 'attack_swing'],
  strike: ['ability_execute', 'execute_phase_1', 'attack_swing'],
  recover: ['ability_recover', 'recover_phase_1', 'idle_watch'],
  hurt: ['impact_recover', 'recover', 'alert'],
  down: ['rest', 'withdraw_safely', 'idle_watch'],
  rise: ['rise', 'recover', 'idle_watch'],
};
const strikeModes = new Set(['light', 'heavy', 'riposte']);

/**
 * A creature guardian body. It plays its own tell / execute / recover clips in
 * the anticipation / contact / recovery windows the hooks hand it (the duel
 * timing of the clip slot, which the hooks already remapped from the move).
 */
export async function createCreatureBody({ id = null, model, height = 2.25 }) {
  const gltf = await loadGLB(model);
  const scene = SkeletonUtils.clone(gltf.scene);
  ownMaterials(scene);
  scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const k = height / Math.max(0.2, size.y);
  scene.scale.setScalar(k);
  scene.position.y = -box.min.y * k;
  const root = new THREE.Group();
  root.add(scene);
  const mixer = new THREE.AnimationMixer(scene);
  const byName = new Map(gltf.animations.map((c) => [c.name, c]));
  const slots = {};
  for (const [slot, names] of Object.entries(CREATURE_CLIPS)) {
    const clip = names.map((n) => byName.get(n)).find(Boolean);
    if (!clip) continue;
    const action = mixer.clipAction(clip);
    action.play(); action.setEffectiveWeight(0);
    slots[slot] = { action, clip, w: 0 };
  }
  if (slots.idle) slots.idle.w = 1;
  const chest = new THREE.Object3D();
  chest.position.set(0, height * 0.62 / k, 0);
  scene.add(chest);
  const view = { x: 0, z: 0, yaw: 0, ready: false, phase: 0 };
  const body = bodyCommon('creature', root, scene, { id, bones: { spine2: chest, hips: chest, rHand: chest } });

  function pick(state) {
    const mode = state.mode;
    const speed = view.speed ?? 0;
    if (mode === 'down') return ['down', Math.min(1, state.progress ?? 0)];
    if (mode === 'stagger') return ['hurt', state.progress ?? 0];
    if (strikeModes.has(mode)) {
      const m = combatMoves[mode];
      const tick = (state.progress ?? 0) * (m.startup + m.active + m.recovery);
      if (tick < m.startup) return ['tell', tick / m.startup];
      if (tick < m.startup + m.active) return ['strike', (tick - m.startup) / m.active];
      return ['recover', (tick - m.startup - m.active) / m.recovery];
    }
    if (mode === 'move' || speed > 0.4) return [speed > 3.2 ? 'run' : 'move', null];
    return ['idle', null];
  }

  function animate(state, dt) {
    if (!view.ready || Math.hypot(view.x - state.x, view.z - state.z) > 2) Object.assign(view, { ready: true, x: state.x, z: state.z, yaw: state.yaw, speed: 0 });
    const step = Math.max(dt, 1e-4);
    view.speed = THREE.MathUtils.lerp(view.speed, Math.hypot(state.x - view.x, state.z - view.z) / step, 1 - Math.exp(-10 * dt));
    view.x = state.x; view.z = state.z;
    view.yaw += Math.atan2(Math.sin(state.yaw - view.yaw), Math.cos(state.yaw - view.yaw)) * (1 - Math.exp(-12 * dt));
    root.position.set(state.x, state.y ?? 0, state.z);
    root.rotation.set(0, view.yaw, 0);
    const [slot, t] = pick(state);
    const live = slots[slot] ? slot : 'idle';
    for (const [name, s] of Object.entries(slots)) {
      const goal = name === live ? 1 : 0;
      s.w += (goal - s.w) * (1 - Math.exp(-(goal > s.w ? 20 : 12) * dt));
      s.action.setEffectiveWeight(s.w);
      if (name === live && t !== null && t !== undefined) s.action.time = Math.min(s.clip.duration - 1e-4, Math.max(0, t) * s.clip.duration);
      else if (name === live || s.w > 0.01) s.action.time = (s.action.time + dt * (name === 'run' || name === 'move' ? Math.max(0.6, view.speed / 2.6) : 1)) % s.clip.duration;
    }
    mixer.update(0);
    root.updateMatrixWorld(true);
    body.tickFlash(dt);
  }

  return Object.assign(body, {
    animate,
    impact() {},
    anchor: (name, out = new THREE.Vector3()) => (name === 'chest' || name === 'muzzle' ? chest.getWorldPosition(out) : root.getWorldPosition(out)),
    dispose() { root.removeFromParent(); mixer.stopAllAction(); disposeClone(scene); },
  });
}
