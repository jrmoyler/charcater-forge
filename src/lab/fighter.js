import { AnimationMixer, Euler, Group, MathUtils, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelURL } from '../roster-data.js';
import { duration, moves } from './rules.mjs';

export const fighters = [
  { id: 'kiln', title: 'Kiln Ninja', model: 'oath-01-ninja', weapon: 'katana', color: 0xff8153 },
  { id: 'rime', title: 'Rime Ninja', model: 'oath-02-ninja', weapon: 'greatsword', color: 0x84cfff },
];

export const clips = {
  idle: 'idle_combat', move: 'run', light: 'attack_1', heavy: 'attack_2',
  cast: 'cast_release', dodge: 'dodge', guard: 'idle_combat', stagger: 'hit', down: 'death',
};

// Directional locomotion set. Fighters always face their opponent, so sideways and backward
// movement must use the authored strafe and backpedal cycles instead of the forward run.
const locomotion = { forward: 'run', back: 'backpedal', left: 'strafe_l', right: 'strafe_r' };
const actionModes = new Set(['light', 'heavy', 'cast', 'dodge', 'stagger', 'down']);
const RUN_SPEED = 3.45;

const loader = new GLTFLoader();
export async function loadFighter(definition) {
  const [body, weapon] = await Promise.all([
    loader.loadAsync(modelURL(definition.model)), loader.loadAsync(modelURL(definition.weapon)),
  ]);
  return mountFighter(body, weapon);
}

const smoothstep = (edge0, edge1, x) => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};
const easeOut = (u) => 1 - (1 - u) ** 3;
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));
function dampAngle(current, target, rate, dt) {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + delta * (1 - Math.exp(-rate * dt));
}

/**
 * Blade arc for strikes. Anticipation pulls the blade back during startup, the cut covers
 * the whole arc inside the active window with an explosive ease-out, and recovery follows through
 * before the envelope hands the grip back to the authored clip. Simulation and rendering
 * share this curve, so the visible blade is the blade that is tested for contact.
 */
export function strikeArc(mode, progress) {
  const move = moves[mode];
  const total = duration(move);
  const t = progress * total;
  const { startup: S, active: A } = move;
  const sign = mode === 'light' ? 1 : -1;
  const from = 1.85, wind = 0.45, to = -1.5, over = 0.3;
  let angle;
  if (t < S) angle = from + wind * Math.sin((t / S) * Math.PI / 2);
  else if (t < S + A) angle = from + wind + (to - over - from - wind) * easeOut((t - S) / A);
  else angle = to - over + over * smoothstep(0, 1, (t - S - A) / (total - S - A));
  const envelope = smoothstep(0, S * 0.6, t) * (1 - smoothstep(S + A + (total - S - A) * 0.45, total, t));
  return { sweep: sign * angle, envelope };
}

export function mountFighter(body, weapon) {
  const root = new Group();
  const lean = new Group();
  root.add(lean);
  lean.add(body.scene);
  root.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.frustumCulled = false;
    if (node.material && 'envMapIntensity' in node.material) node.material.envMapIntensity = 1.15;
  });

  const find = (scene, name) => {
    const node = scene.getObjectByName(name.replaceAll('.', ''));
    if (!node) throw new Error(`Required rig or equipment socket missing: ${name}`);
    return node;
  };
  const socket = find(body.scene, 'socket.hand.R');
  const arm = find(body.scene, 'forearm.R');
  const spine = find(body.scene, 'spine1');
  const chest = find(body.scene, 'spine2');
  const head = find(body.scene, 'head');
  const grip = find(weapon.scene, 'grip.primary');
  const base = find(weapon.scene, 'edge.base');
  const tip = find(weapon.scene, 'edge.tip');
  const pivot = new Group();
  socket.add(pivot);
  pivot.add(weapon.scene);
  weapon.scene.updateMatrixWorld(true);
  weapon.scene.position.copy(weapon.scene.worldToLocal(grip.getWorldPosition(new Vector3()))).negate();
  weapon.scene.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    if (node.material && 'envMapIntensity' in node.material) node.material.envMapIntensity = 1.6;
  });

  const byName = new Map(body.animations.map((clip) => [clip.name, clip]));
  for (const name of [...Object.values(clips), ...Object.values(locomotion)]) {
    if (!byName.has(name)) throw new Error(`Required motion clip missing: ${name}`);
  }

  // Simulation mixer: deterministic, sampled from fixed-step state for blade contact.
  const simMixer = new AnimationMixer(body.scene);
  const simActions = new Map([...byName].map(([name, clip]) => [name, simMixer.clipAction(clip)]));

  // Presentation mixer: every clip plays with its own weight so states cross-fade.
  // Strike clips get two slots so a repeated cut blends from the previous swing instead of popping.
  const viewMixer = new AnimationMixer(body.scene);
  const layers = [];
  const layer = (clip) => {
    const action = viewMixer.clipAction(clip);
    action.play();
    action.setEffectiveWeight(0);
    const entry = { action, weight: 0, target: 0, duration: clip.duration };
    layers.push(entry);
    return entry;
  };
  const loco = {
    idle: layer(byName.get(clips.idle)),
    forward: layer(byName.get(locomotion.forward)),
    back: layer(byName.get(locomotion.back)),
    left: layer(byName.get(locomotion.left)),
    right: layer(byName.get(locomotion.right)),
  };
  const slots = new Map();
  for (const mode of actionModes) {
    const clip = byName.get(clips[mode]);
    slots.set(mode, [layer(clip), layer(clip.clone())]);
  }

  let simCurrent;
  const orientation = new Quaternion();
  const localAim = new Quaternion();
  const restGrip = new Quaternion().setFromEuler(new Euler(0.38, 0, -0.24, 'YXZ'));
  const guardGrip = new Quaternion().setFromEuler(new Euler(0.1, 0, -0.85, 'YXZ'));
  const blended = new Quaternion();
  const guardBase = new Quaternion();
  let guardApplied = false;
  const twist = new Euler();
  const sampleBase = new Vector3();
  const sampleTip = new Vector3();

  function aimWeapon(mode, progress, yaw, guard, strength = 1) {
    if (mode === 'light' || mode === 'heavy') {
      const { sweep, envelope } = strikeArc(mode, progress);
      twist.set(1.25, yaw + sweep, 0.12, 'YXZ');
      localAim.setFromEuler(twist);
      socket.getWorldQuaternion(orientation);
      localAim.premultiply(orientation.invert());
      blended.copy(restGrip).slerp(localAim, envelope * strength);
    } else {
      blended.copy(restGrip);
    }
    if (guard > 0) blended.slerp(guardGrip, guard);
    pivot.quaternion.copy(blended);
  }

  /** Deterministic pose used by the fixed-step simulation and tests. */
  function pose(state) {
    if (guardApplied) arm.quaternion.copy(guardBase);
    guardApplied = false;
    root.position.set(state.x, 0, state.z);
    // Aetherion rigs are authored facing +Z. Lab headings are [sin(yaw), cos(yaw)].
    root.rotation.set(0, state.yaw, 0);
    lean.rotation.set(0, 0, 0);
    lean.position.set(0, 0, 0);
    const action = simActions.get(clips[state.mode]);
    const span = action.getClip().duration;
    if (simCurrent !== action) {
      simCurrent?.stop();
      action.play();
      simCurrent = action;
    }
    action.time = ['idle', 'move', 'guard'].includes(state.mode)
      ? (state.clock / 30) % span
      : Math.min(span - 0.001, state.progress * span);
    simMixer.update(0);
    if (state.mode === 'guard') {
      guardBase.copy(arm.quaternion);
      arm.rotateX(-0.53);
      guardApplied = true;
    }
    root.updateMatrixWorld(true);
    aimWeapon(state.mode, state.progress, state.yaw, state.mode === 'guard' ? 1 : 0);
    root.updateMatrixWorld(true);
  }

  // Presentation state.
  const view = {
    ready: false, yaw: 0, x: 0, z: 0, vx: 0, vz: 0, ax: 0, az: 0,
    phase: 0, idleTime: 0, guard: 0, mode: 'idle', age: 0, slot: 0,
    flinch: 0, flinchVelocity: 0, flinchSide: 0, strike: 0,
  };

  /** Hit reaction impulse. `fromX/fromZ` is the attacker position. */
  function impact(strength, fromX, fromZ) {
    const dx = view.x - fromX, dz = view.z - fromZ;
    const length = Math.hypot(dx, dz) || 1;
    const right = -Math.cos(view.yaw) * dx / length + Math.sin(view.yaw) * dz / length;
    view.flinchVelocity += 7.5 * strength;
    view.flinchSide = MathUtils.clamp(right, -1, 1);
  }

  /** Smooth, blended presentation pose. Call once per rendered frame after the simulation. */
  function animate(state, dt) {
    if (guardApplied) arm.quaternion.copy(guardBase);
    guardApplied = false;
    simCurrent?.stop();
    simCurrent = null;
    if (!view.ready || dt <= 0) {
      Object.assign(view, { ready: true, x: state.x, z: state.z, yaw: state.yaw, vx: 0, vz: 0 });
    }
    const step = Math.max(dt, 1e-4);

    // Velocity from interpolated sim positions, smoothed to remove tick jitter.
    const rawVx = (state.x - view.x) / step;
    const rawVz = (state.z - view.z) / step;
    const prevVx = view.vx, prevVz = view.vz;
    view.vx = damp(view.vx, rawVx, 14, dt);
    view.vz = damp(view.vz, rawVz, 14, dt);
    view.ax = damp(view.ax, (view.vx - prevVx) / step, 8, dt);
    view.az = damp(view.az, (view.vz - prevVz) / step, 8, dt);
    view.x = state.x;
    view.z = state.z;
    const turnRate = state.mode === 'dodge' ? 26 : actionModes.has(state.mode) ? 20 : 13;
    view.yaw = dampAngle(view.yaw, state.yaw, turnRate, dt);

    // Local-space velocity: forward is [sin yaw, cos yaw]; the rig's right is [-cos yaw, sin yaw].
    const sin = Math.sin(view.yaw), cos = Math.cos(view.yaw);
    const forward = view.vx * sin + view.vz * cos;
    const lateral = -view.vx * cos + view.vz * sin;
    const speed = Math.hypot(forward, lateral);
    const moving = actionModes.has(state.mode) ? 0 : smoothstep(0.15, 1.1, speed);

    // Phase-locked locomotion so blended cycles plant feet together.
    const cadence = MathUtils.clamp(speed / RUN_SPEED, 0.45, 1.25) / loco.forward.duration;
    view.phase = (view.phase + cadence * dt * (moving > 0.01 ? 1 : 0)) % 1;
    view.idleTime += dt;
    const fw = speed > 1e-3 ? (forward / speed) ** 2 : 0;
    const sw = speed > 1e-3 ? (lateral / speed) ** 2 : 0;
    loco.idle.target = 1 - moving;
    loco.forward.target = moving * (forward > 0 ? fw : 0);
    loco.back.target = moving * (forward < 0 ? fw : 0);
    loco.right.target = moving * (lateral > 0 ? sw : 0);
    loco.left.target = moving * (lateral < 0 ? sw : 0);

    // Action slots: a new instance (new mode, or same mode restarted) swaps to the spare slot.
    const restarted = state.mode === view.mode && state.age < view.age;
    if (state.mode !== view.mode || restarted) {
      const previousClip = clips[view.mode];
      if (actionModes.has(state.mode) && (restarted || previousClip === clips[state.mode])) view.slot ^= 1;
    }
    view.mode = state.mode;
    view.age = state.age ?? 0;
    for (const [mode, pair] of slots) {
      pair.forEach((entry, index) => {
        const live = mode === state.mode && index === view.slot;
        entry.target = live ? 1 : 0;
        if (live) entry.action.time = Math.min(entry.duration - 0.001, state.progress * entry.duration);
      });
    }

    let actionWeight = 0;
    for (const entry of layers) {
      const rising = entry.target > entry.weight;
      entry.weight = damp(entry.weight, entry.target, rising ? 22 : 11, dt);
    }
    for (const pair of slots.values()) for (const entry of pair) actionWeight += entry.weight;
    actionWeight = Math.min(1, actionWeight);
    // Normalise so the blend never leaks toward the bind pose while weights are settling.
    let locoTotal = 0;
    for (const entry of Object.values(loco)) locoTotal += entry.weight;
    let actionTotal = 0;
    for (const pair of slots.values()) for (const entry of pair) actionTotal += entry.weight;
    const locoScale = locoTotal > 1e-4 ? (1 - actionWeight) / locoTotal : 0;
    const actionScale = actionTotal > 1e-4 ? (locoTotal > 1e-4 ? actionWeight : 1) / actionTotal : 0;
    for (const [key, entry] of Object.entries(loco)) {
      entry.action.time = key === 'idle'
        ? view.idleTime % entry.duration
        : view.phase * entry.duration;
      entry.action.setEffectiveWeight(entry.weight * locoScale);
    }
    for (const pair of slots.values()) for (const entry of pair) entry.action.setEffectiveWeight(entry.weight * actionScale);
    viewMixer.update(0);

    // Root: interpolated position, smoothed heading, and lean into acceleration.
    root.position.set(state.x, 0, state.z);
    root.rotation.set(0, view.yaw, 0);
    const accelForward = view.ax * sin + view.az * cos;
    const accelSide = -view.ax * cos + view.az * sin;
    const leanForward = MathUtils.clamp(accelForward * 0.012 + forward * 0.018, -0.09, 0.11);
    const leanSide = MathUtils.clamp(accelSide * 0.01 + lateral * 0.012, -0.08, 0.08);

    // Hit flinch: critically damped spring that rocks the torso away from the blow.
    const k = 170, c = 2 * Math.sqrt(k) * 0.72;
    // Fixed substeps keep the spring stable on slow frames.
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240);
      view.flinchVelocity += (-k * view.flinch - c * view.flinchVelocity) * h;
      view.flinch += view.flinchVelocity * h;
    }
    const flinch = view.flinch;
    lean.rotation.set(leanForward - flinch * 0.55, 0, -leanSide + flinch * view.flinchSide * 0.35);
    lean.position.set(0, 0, -flinch * 0.22);
    spine.rotateX(-flinch * 0.35);
    chest.rotateX(-flinch * 0.3);
    head.rotateX(flinch * 0.25);

    // Guard: blend the arm raise and grip instead of snapping.
    view.guard = damp(view.guard, state.mode === 'guard' ? 1 : 0, 16, dt);
    if (view.guard > 0.001) {
      guardBase.copy(arm.quaternion);
      arm.rotateX(-0.53 * view.guard);
      guardApplied = true;
    }
    root.updateMatrixWorld(true);
    const striking = state.mode === 'light' || state.mode === 'heavy';
    view.strike = damp(view.strike, striking ? 1 : 0, striking ? 30 : 9, dt);
    aimWeapon(striking ? state.mode : 'idle', state.progress, view.yaw, view.guard, view.strike);
    root.updateMatrixWorld(true);
  }

  function edges() {
    return {
      base: base.getWorldPosition(sampleBase).toArray(),
      tip: tip.getWorldPosition(sampleTip).toArray(),
    };
  }
  return { root, pose, animate, impact, edges };
}
