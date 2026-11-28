import { AnimationMixer, Euler, Group, MathUtils, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelURL } from '../roster-data.js';
import { combatMoves } from './combat-kit.mjs';
import { duration, RATE } from './rules.mjs';
import { buildProjector, limbTarget, pulse, smoothstep } from './rig-motion.js';

export const fighters = [
  { id: 'kiln', title: 'Kiln Ninja', model: 'oath-01-ninja', weapon: 'katana', color: 0xff8153 },
  { id: 'rime', title: 'Rime Ninja', model: 'oath-02-ninja', weapon: 'greatsword', color: 0x84cfff },
];

export const clips = {
  idle: 'idle_combat', move: 'run', light: 'attack_1', heavy: 'attack_2', riposte: 'attack_3',
  cast: 'cast_release', dodge: 'dodge', guard: 'idle_combat', stagger: 'hit', down: 'death',
  fire: 'idle_combat', reload: 'idle_combat', skid: 'dodge', vault: 'jump_loop', surgeAir: 'jump_loop', launch: 'jump_start', land: 'land',
};

const locomotion = {
  forward: 'run', back: 'backpedal', left: 'strafe_l', right: 'strafe_r', sprint: 'sprint',
};
// Align the loaded support leg across the authored gait cycles.
const phaseOffset = { back: 0.75, right: 0.04 };
const bladeModes = new Set(['light', 'heavy', 'riposte']);
const upperBodyModes = new Set(['fire', 'reload']);
const actionModes = Object.keys(clips).filter((mode) => !['idle', 'move', 'guard', 'fire', 'reload'].includes(mode));
const RUN_SPEED = 3.45;

const loader = new GLTFLoader();
export async function loadFighter(definition) {
  const [body, weapon, { applyCharacterArt }] = await Promise.all([
    loader.loadAsync(modelURL(definition.model)),
    loader.loadAsync(modelURL(definition.weapon)),
    import('../character-art.js'),
  ]);
  applyCharacterArt(body.scene, definition.model);
  return mountFighter(body, weapon, definition);
}

const easeOut = (u) => 1 - (1 - u) ** 3;
const damp = (current, target, rate, dt) => MathUtils.lerp(current, target, 1 - Math.exp(-rate * dt));
const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const progressOf = (state) => MathUtils.clamp(state.progress ?? 0, 0, 1);
const elevation = (state) => state.y ?? state.traversal?.y ?? 0;
const wantsAim = (state) => upperBodyModes.has(state.mode) || (Boolean(state.aiming) && ['idle', 'move', 'guard'].includes(state.mode));

function traversalOf(state) {
  const traversal = state.traversal;
  if (traversal && traversal.phase !== 'ground') return traversal;
  if (['vault', 'skid', 'surge', 'land'].includes(state.mode)) return { phase: state.mode, progress: progressOf(state) };
  return null;
}

function motionOf(state, traversal) {
  if (actionModes.includes(state.mode)) return state.mode;
  const phase = traversal?.phase;
  if (phase === 'vault') return traversal.progress < 0.17 ? 'launch' : 'vault';
  if (phase === 'skid' || phase === 'land') return phase;
  if (phase === 'surge' && traversal.grounded === false) return 'surgeAir';
  return null;
}

/** Visible and contact-sampled blade swing, driven by the move's gameplay windows. */
export function strikeArc(mode, progress) {
  const move = combatMoves[mode];
  const total = duration(move);
  const t = progress * total;
  const { startup, active, recovery } = move;
  const sign = mode === 'heavy' ? -1 : 1;
  const from = mode === 'riposte' ? 1.2 : 1.85;
  const wind = mode === 'riposte' ? 0.24 : 0.45;
  const to = -1.5, over = 0.3;
  let angle;
  if (t < startup) angle = from + wind * Math.sin((t / startup) * Math.PI / 2);
  else if (t < startup + active) angle = from + wind + (to - over - from - wind) * easeOut((t - startup) / active);
  else angle = to - over + over * smoothstep(0, 1, (t - startup - active) / recovery);
  const envelope = pulse(0, startup * 0.6, startup + active + recovery * 0.45, total, t);
  return { sweep: sign * angle, envelope };
}

function strikeAuthority(state) {
  if (!bladeModes.has(state.mode)) return 0;
  const move = combatMoves[state.mode];
  return pulse(0, move.startup - 1, move.startup + move.active, move.startup + move.active + 4,
    progressOf(state) * duration(move));
}

function sampleTime(mode, state, traversal) {
  const progress = progressOf(state);
  const travel = traversal?.progress ?? progress;
  if (mode === 'launch') return 0.47 + 0.5 * Math.min(1, travel / 0.17);
  if (mode === 'vault') return MathUtils.clamp((travel - 0.17) / 0.83, 0, 1);
  if (mode === 'surgeAir') return 0.18 + 0.45 * travel;
  if (mode === 'dodge') {
    if (progress <= 0.16) return progress * 2.13;
    if (progress <= 0.62) return 0.34 + (progress - 0.16) * 0.75;
    return 0.685 + (progress - 0.62) * 0.83;
  }
  if (mode === 'skid') return 0.28 + 0.72 * travel ** 1.35;
  if (mode === 'land') return 0.18 + 0.82 * travel;
  if (mode === 'stagger') return progress <= 0.18 ? progress * 1.95 : 0.351 + (progress - 0.18) * 0.79;
  return progress;
}

export function mountFighter(body, weapon, definition = {}) {
  const root = new Group();
  const lean = new Group();
  root.add(lean);
  lean.add(body.scene);
  body.scene.traverse((node) => {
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
  const bone = (name) => find(body.scene, name);
  const socket = bone('socket.hand.R');
  const leftSocket = bone('socket.hand.L');
  const upperR = bone('upperarm.R'), armR = bone('forearm.R'), handR = bone('hand.R');
  const upperL = bone('upperarm.L'), armL = bone('forearm.L'), handL = bone('hand.L');
  const hips = bone('hips'), spine = bone('spine1'), chest = bone('spine2'), head = bone('head');
  const footL = bone('foot.L'), footR = bone('foot.R');
  const toeL = bone('toe.L'), toeR = bone('toe.R');
  const aimLeft = limbTarget(upperL, armL, handL);
  const aimRight = limbTarget(upperR, armR, handR);
  const plants = [
    { foot: footL, toe: toeL, side: 1, solve: limbTarget(bone('thigh.L'), bone('shin.L'), footL) },
    { foot: footR, toe: toeR, side: -1, solve: limbTarget(bone('thigh.R'), bone('shin.R'), footR) },
  ];
  for (const plant of plants) {
    plant.target = new Vector3();
    plant.locked = false;
  }
  const rigScale = (armL.position.length() + handL.position.length()) / 0.544;
  const heavyGrip = definition.weapon === 'greatsword' || weapon.scene.getObjectByName('arsenalswordsgreatsword');
  const grip = find(weapon.scene, 'grip.primary');
  const secondaryGrip = heavyGrip ? find(weapon.scene, 'grip.secondary') : null;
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
  const projector = buildProjector(definition.color ?? 0x91ddd3);
  leftSocket.add(projector.handle);
  projector.handle.visible = false;

  const byName = new Map(body.animations.map((clip) => [clip.name, clip]));
  for (const name of new Set([...Object.values(clips), ...Object.values(locomotion)])) {
    if (!byName.has(name)) throw new Error(`Required motion clip missing: ${name}`);
  }

  const mixer = new AnimationMixer(body.scene);
  const layers = [];
  const layer = (name, clone = false) => {
    const clip = byName.get(name);
    const action = mixer.clipAction(clone ? clip.clone() : clip).play();
    action.setEffectiveWeight(0);
    const entry = { action, weight: 0, target: 0, duration: clip.duration };
    layers.push(entry);
    return entry;
  };
  const loco = { idle: layer(clips.idle) };
  for (const [key, name] of Object.entries(locomotion)) loco[key] = layer(name);
  loco.idle.weight = 1;
  const slots = new Map(actionModes.map((mode) => [mode, [layer(clips[mode], true), layer(clips[mode], true)]]));

  const orientation = new Quaternion(), localAim = new Quaternion(), blended = new Quaternion();
  const restGrip = new Quaternion().setFromEuler(new Euler(0.38, 0, -0.24, 'YXZ'));
  const twist = new Euler();
  const sampleBase = new Vector3(), sampleTip = new Vector3();
  const target = new Vector3(), pole = new Vector3(), currentFoot = new Vector3(), currentToe = new Vector3();
  const handPosition = new Vector3(), socketPosition = new Vector3();
  const anchors = { muzzle: projector.muzzle, hand: leftSocket, handL: leftSocket, handR: socket, chest, head, footL: toeL, footR: toeR };

  // Procedural offsets are restored before the mixer samples again, including clip tracks
  // shared by fixed-step contact and frame rendering.
  const adjusted = [hips, spine, chest, head, upperR, armR, handR, upperL, armL, handL];
  for (const side of ['L', 'R']) adjusted.push(bone(`thigh.${side}`), bone(`shin.${side}`));
  const baseRotations = adjusted.map(() => new Quaternion());
  let hasOffsets = false;
  function restoreOffsets() {
    if (hasOffsets) adjusted.forEach((node, index) => node.quaternion.copy(baseRotations[index]));
    hasOffsets = false;
  }
  function saveOffsets() {
    adjusted.forEach((node, index) => baseRotations[index].copy(node.quaternion));
    hasOffsets = true;
  }

  function toWorld(out, x, y, z) {
    return out.set(x * rigScale, y * rigScale, z * rigScale).applyMatrix4(root.matrixWorld);
  }

  function pointInWorld(object, yaw, pitch, roll) {
    localAim.setFromEuler(twist.set(pitch, yaw, roll, 'YXZ'));
    object.parent.getWorldQuaternion(orientation).invert();
    object.quaternion.copy(localAim.premultiply(orientation));
  }

  function aimWeapon(state, yaw, stance, guard, aim) {
    blended.copy(restGrip);
    if (bladeModes.has(state.mode)) {
      const { sweep, envelope } = strikeArc(state.mode, progressOf(state));
      const pitch = state.mode === 'riposte' ? 1.43 : 1.25;
      localAim.setFromEuler(twist.set(pitch, yaw + sweep, state.mode === 'heavy' ? -0.10 : 0.12, 'YXZ'));
      socket.getWorldQuaternion(orientation).invert();
      blended.slerp(localAim.premultiply(orientation), envelope);
    } else if (guard > 0.001 || stance.ward > 0.001 || aim > 0.001) {
      localAim.setFromEuler(twist.set(0.15 + 1.6 * aim, yaw - 0.23, -0.98 + 0.45 * aim, 'YXZ'));
      socket.getWorldQuaternion(orientation).invert();
      blended.slerp(localAim.premultiply(orientation), Math.max(guard, stance.ward * 0.74, aim));
    } else if (stance.stride > 0.001) {
      localAim.setFromEuler(twist.set(-1.53, yaw + 0.44, 0.18, 'YXZ'));
      socket.getWorldQuaternion(orientation).invert();
      blended.slerp(localAim.premultiply(orientation), stance.stride * 0.92);
    }
    pivot.quaternion.copy(blended);
  }

  function upperBody(state, yaw, stance, guard, aim, flinch, localTravel) {
    const progress = progressOf(state);
    const shot = combatMoves.fire;
    const fireTime = state.mode === 'fire' && shot ? progress * duration(shot) - shot.startup : -1;
    const recoil = fireTime >= -0.5 ? smoothstep(-0.5, 0.65, fireTime) * Math.exp(-Math.max(0, fireTime - 0.65) * 0.36) : 0;
    const reload = state.mode === 'reload' ? pulse(0, 0.23, 0.73, 1, progress) : 0;
    const parry = guard * smoothstep(16, 22, (state.riposteUntil ?? -1) - (state.clock ?? 0));
    const stanceWeight = bladeModes.has(state.mode) || ['down', 'stagger', 'cast', 'dodge'].includes(state.mode)
      ? 0 : 1 - Math.max(aim, guard);
    const ward = stance.ward * stanceWeight, stride = stance.stride * stanceWeight;
    hips.rotateY(0.17 * stride - 0.11 * ward);
    spine.rotateX(-0.10 * ward + 0.10 * stride - flinch * 0.55);
    spine.rotateY(-0.12 * ward + 0.19 * stride - aim * 0.13 + recoil * 0.10);
    chest.rotateY(0.13 * ward - 0.15 * stride - aim * 0.15 + recoil * 0.14);
    chest.rotateX(recoil * -0.15 - flinch * 0.48 + reload * 0.12 - parry * 0.10);
    head.rotateY(0.11 * aim - 0.08 * stride);
    head.rotateX(flinch * 0.28 - 0.08 * aim + 0.30 * reload);

    if (state.mode === 'cast') {
      const release = pulse(0.21, 0.43, 0.57, 0.9, progress);
      toWorld(target, 0.24, 1.47 - release * 0.35, 0.34 + release * 0.33);
      toWorld(pole, 0.73, 1.39 + release * 0.14, 0.17);
      aimLeft(target, pole, release * 0.76);
    }

    if (guard > 0.001 || ward > 0.001 || stride > 0.001 || aim > 0.001) {
      const braced = Math.max(guard, ward);
      const carry = 0.58 * Math.max(stride, aim);
      const high = 1.36 + (heavyGrip ? 0.05 : 0);
      toWorld(target, -0.20 - carry * 0.16, MathUtils.lerp(1.10, high, braced) - aim * 0.20 + parry * 0.09,
        0.30 - carry * 0.34 + parry * 0.07);
      toWorld(pole, -0.61, 0.91, 0.09);
      aimRight(target, pole, Math.max(braced, carry));
    }

    if (aim > 0.001) {
      const x = MathUtils.lerp(0.30, 0.12, aim) + 0.17 * reload;
      const y = MathUtils.lerp(0.94, 1.36, aim) + 0.10 * recoil - 0.30 * reload;
      const z = MathUtils.lerp(0.08, 0.51, aim) - 0.10 * recoil - 0.15 * reload;
      toWorld(target, x, y, z);
      toWorld(pole, 0.63, 0.92 + 0.12 * reload, 0.14);
      aimLeft(target, pole, aim);
      handL.rotateZ(-0.18 * aim + 0.25 * reload);
    }

    projector.handle.visible = aim > 0.12;
    if (projector.handle.visible) {
      const aimPoint = state.mode === 'fire' ? state.aim : state.aimPoint;
      const shotYaw = state.mode === 'fire' ? state.yaw : yaw;
      leftSocket.getWorldPosition(socketPosition);
      const pitchToTarget = Number.isFinite(aimPoint?.y)
        ? Math.atan2(socketPosition.y - aimPoint.y, Math.max(0.35, Math.hypot(aimPoint.x - socketPosition.x, aimPoint.z - socketPosition.z)))
        : 0;
      const pitch = 0.55 * (1 - aim) + pitchToTarget * aim - recoil * 0.21 - reload * 0.87;
      pointInWorld(projector.handle, shotYaw - reload * 0.54, pitch, 0.20 * (1 - aim) + reload * 0.64);
      projector.shell.position.z = -0.051 * recoil;
      projector.core.position.y = 0.113 + 0.082 * reload;
      projector.core.rotation.set(reload * 0.8, reload * 1.9, 0);
      const charge = (state.mode === 'fire' ? state.shotCharge : state.aimCharge) ?? 0;
      projector.crystalMaterial.emissiveIntensity = 1.25 + 2.4 * recoil + 0.65 * reload + 0.6 * charge;
    }

    // Twist into grounded traversal and let the knees pull under the body in the vault.
    const traversal = traversalOf(state);
    if (traversal?.phase === 'vault') {
      const tuck = Math.sin(traversal.progress * Math.PI);
      hips.rotateY(localTravel * tuck * 0.28);
      spine.rotateX(tuck * 0.15);
    } else if (traversal?.phase === 'skid') {
      hips.rotateY(localTravel * 0.31);
      chest.rotateY(-localTravel * 0.24);
    } else if (traversal?.phase === 'surge' && traversal.grounded === false) {
      const thrust = Math.sin(Math.PI * traversal.progress);
      spine.rotateX(thrust * 0.35);
      hips.rotateY(localTravel * 0.32);
    }
    aimWeapon(state, yaw, stance, guard, aim);
    if (secondaryGrip && aim < 0.05) {
      const stanceGrip = Math.max(guard * 0.9, ward * 0.72);
      const attackGrip = state.mode === 'heavy' ? pulse(0.1, 0.28, 0.58, 0.84, progress) * 0.9 : 0;
      const support = Math.max(stanceGrip, attackGrip);
      if (support > 0.001) {
        secondaryGrip.getWorldPosition(target);
        handL.getWorldPosition(handPosition);
        leftSocket.getWorldPosition(socketPosition);
        target.add(handPosition.sub(socketPosition));
        toWorld(pole, 0.58, 1.07, 0.13);
        aimLeft(target, pole, support);
      }
    }
  }

  function pose(state) {
    restoreOffsets();
    root.position.set(state.x, elevation(state), state.z);
    root.rotation.set(0, state.yaw, 0);
    lean.rotation.set(0, 0, 0);
    lean.position.set(0, 0, 0);
    const traversal = traversalOf(state);
    const motion = motionOf(state, traversal);
    for (const entry of layers) entry.action.setEffectiveWeight(0);
    const entry = motion ? slots.get(motion)[0] : state.mode === 'move' ? loco.forward : loco.idle;
    entry.action.time = motion
      ? Math.min(entry.duration - 1e-4, sampleTime(motion, state, traversal) * entry.duration)
      : ((state.clock ?? 0) / RATE) % entry.duration;
    entry.action.setEffectiveWeight(1);
    mixer.update(0);
    saveOffsets();
    root.updateMatrixWorld(true);
    upperBody(state, state.yaw, { ward: Number(state.stance === 'ward'), stride: Number(state.stance === 'stride') },
      Number(state.mode === 'guard'), Number(wantsAim(state)), 0, 0);
    root.updateMatrixWorld(true);
  }

  const view = {
    ready: false, yaw: 0, x: 0, z: 0, vx: 0, vz: 0, ax: 0, az: 0,
    phase: 0, idleTime: 0, guard: 0, aim: 0, ward: 0, stride: 0,
    mode: null, action: 0, age: 0, slot: 0, travel: 0,
    flinch: 0, flinchVelocity: 0, flinchSide: 0,
  };

  /** Hit reaction impulse. Source coordinates place the shoulder and head reaction. */
  function impact(strength, fromX, fromZ) {
    const dx = view.x - fromX, dz = view.z - fromZ;
    const length = Math.hypot(dx, dz) || 1;
    const right = -Math.cos(view.yaw) * dx / length + Math.sin(view.yaw) * dz / length;
    view.flinchVelocity = Math.min(9, view.flinchVelocity + 7.5 * strength);
    view.flinchSide = MathUtils.clamp(right, -1, 1);
  }

  function updateLayers(state, motion, traversal, forward, lateral, authority, dt) {
    const speed = Math.hypot(forward, lateral);
    const moving = motion ? 0 : smoothstep(0.12, state.mode === 'guard' ? 0.76 : 1.05, speed);
    const sprint = traversal?.phase === 'surge' ? smoothstep(0.10, 0.43, forward / Math.max(speed, 0.01)) : 0;
    const cycle = MathUtils.lerp(loco.forward.duration, loco.sprint.duration, sprint);
    const cadence = MathUtils.clamp(speed / RUN_SPEED, 0.34, 1.95) / cycle;
    if (moving > 0.01) view.phase = (view.phase + cadence * dt) % 1;
    view.idleTime += dt;
    const fw = speed > 1e-3 ? (forward / speed) ** 2 : 0;
    const sw = speed > 1e-3 ? (lateral / speed) ** 2 : 0;
    loco.idle.target = 1 - moving;
    loco.forward.target = moving * (forward > 0 ? fw * (1 - sprint) : 0);
    loco.sprint.target = moving * fw * sprint;
    loco.back.target = moving * (forward < 0 ? fw : 0);
    loco.right.target = moving * (lateral > 0 ? sw : 0);
    loco.left.target = moving * (lateral < 0 ? sw : 0);

    const reentered = state.action !== view.action || (state.age ?? 0) < view.age;
    if (motion && motion === view.mode && reentered) view.slot ^= 1;
    view.mode = motion;
    view.action = state.action;
    view.age = state.age ?? 0;
    for (const [mode, pair] of slots) {
      pair.forEach((entry, index) => {
        const live = mode === motion && index === view.slot;
        entry.target = live ? 1 : 0;
        if (live) entry.action.time = Math.min(entry.duration - 1e-4, sampleTime(mode, state, traversal) * entry.duration);
      });
    }

    for (const entry of layers) {
      const rise = motion === 'stagger' ? 44 : motion === 'down' ? 32 : 24;
      entry.weight = damp(entry.weight, entry.target, entry.target > entry.weight ? rise : 13, dt);
    }
    let locoTotal = 0, actionTotal = 0;
    for (const entry of Object.values(loco)) locoTotal += entry.weight;
    for (const pair of slots.values()) for (const entry of pair) actionTotal += entry.weight;
    const actionWeight = locoTotal > 1e-4 ? Math.min(1, actionTotal) : 1;
    const locoScale = locoTotal > 1e-4 ? (1 - actionWeight) / locoTotal : 0;
    const actionScale = actionTotal > 1e-4 ? actionWeight / actionTotal : 0;
    for (const [key, entry] of Object.entries(loco)) {
      entry.action.time = key === 'idle'
        ? view.idleTime % entry.duration
        : ((view.phase + (phaseOffset[key] ?? 0)) % 1) * entry.duration;
      entry.action.setEffectiveWeight(entry.weight * locoScale * (1 - authority));
    }
    for (const pair of slots.values()) {
      for (const entry of pair) {
        const gameplayWeight = entry.target * authority;
        entry.action.setEffectiveWeight(gameplayWeight + entry.weight * actionScale * (1 - authority));
      }
    }
    mixer.update(0);
  }

  // Hold a nearby support foot across slow changes of stance and heading. A swinging
  // foot releases as soon as it lifts or moves past the short correction window.
  function holdSupportFeet(state, traversal, motion, speed) {
    const stabilize = !traversal && !motion && speed < 1.45;
    for (const plant of plants) {
      plant.toe.getWorldPosition(currentToe);
      plant.foot.getWorldPosition(currentFoot);
      const weight = stabilize ? (1 - smoothstep(0.07, 0.19, currentToe.y - elevation(state))) * (1 - smoothstep(0.45, 1.45, speed)) : 0;
      if (weight < 0.05 || (plant.locked && plant.target.distanceTo(currentFoot) > 0.12 * rigScale)) plant.locked = false;
      if (weight < 0.05) continue;
      if (!plant.locked) {
        plant.target.copy(currentFoot);
        plant.locked = true;
      }
      toWorld(pole, 0.30 * plant.side, 0.57, 0.50);
      plant.solve(plant.target, pole, 0.76 * weight);
    }
  }

  function animate(state, dt) {
    restoreOffsets();
    if (!view.ready || dt <= 0 || Math.hypot(view.x - state.x, view.z - state.z) > 2) {
      Object.assign(view, { ready: true, x: state.x, z: state.z, yaw: state.yaw, vx: 0, vz: 0, ax: 0, az: 0 });
      for (const plant of plants) plant.locked = false;
    }
    const previousVx = view.vx, previousVz = view.vz;
    const step = Math.max(dt, 1e-4);
    view.vx = damp(view.vx, (state.x - view.x) / step, 14, dt);
    view.vz = damp(view.vz, (state.z - view.z) / step, 14, dt);
    view.ax = damp(view.ax, (view.vx - previousVx) / step, 8, dt);
    view.az = damp(view.az, (view.vz - previousVz) / step, 8, dt);
    view.x = state.x;
    view.z = state.z;
    const traversal = traversalOf(state);
    const motion = motionOf(state, traversal);
    const turnRate = bladeModes.has(state.mode) || state.aiming ? 34 : motion ? 22 : 13;
    view.yaw += angleDelta(view.yaw, state.yaw) * (1 - Math.exp(-turnRate * dt));
    const sin = Math.sin(view.yaw), cos = Math.cos(view.yaw);
    const forward = view.vx * sin + view.vz * cos;
    const lateral = -view.vx * cos + view.vz * sin;
    // Bring the visible strike onto the same pose as the blade-contact sampler as the hit window approaches.
    const authority = strikeAuthority(state);
    const poseYaw = view.yaw + angleDelta(view.yaw, state.yaw) * authority;
    updateLayers(state, motion, traversal, forward, lateral, authority, dt);
    saveOffsets();

    root.position.set(state.x, elevation(state), state.z);
    root.rotation.set(0, poseYaw, 0);
    const accelForward = view.ax * sin + view.az * cos;
    const accelSide = -view.ax * cos + view.az * sin;
    const leanForward = MathUtils.clamp(accelForward * 0.009 + forward * 0.018, -0.08, 0.11);
    const leanSide = MathUtils.clamp(accelSide * 0.009 + lateral * 0.012, -0.10, 0.10);
    const direction = traversal?.dx !== undefined ? [traversal.dx, traversal.dz] : state.mode === 'dodge' ? state.dash : null;
    const travelSide = direction ? direction[0] * cos - direction[1] * sin : 0;
    const travelForward = direction ? direction[0] * sin + direction[1] * cos : 0;
    const travelAmount = motion === 'dodge' ? pulse(0, 0.14, 0.64, 1, progressOf(state))
      : traversal ? Math.sin(Math.PI * traversal.progress) : 0;
    view.travel = damp(view.travel, travelSide * travelAmount, 19, dt);

    const stiffness = 170, damping = 2 * Math.sqrt(stiffness) * 0.72;
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240);
      view.flinchVelocity += (-stiffness * view.flinch - damping * view.flinchVelocity) * h;
      view.flinch += view.flinchVelocity * h;
    }
    const presentation = 1 - authority;
    const flinch = view.flinch * presentation;
    lean.rotation.set((leanForward + 0.14 * travelForward * travelAmount) * presentation - flinch * 0.62,
      -view.travel * 0.10 * presentation, (-leanSide - view.travel * 0.25) * presentation + flinch * view.flinchSide * 0.42);
    lean.position.set(flinch * view.flinchSide * -0.065, 0, -flinch * 0.23);

    view.guard = damp(view.guard, Number(state.mode === 'guard'), 18, dt);
    const aimTarget = wantsAim(state);
    view.aim = damp(view.aim, Number(aimTarget), aimTarget ? 25 : 17, dt);
    view.ward = damp(view.ward, Number(state.stance === 'ward'), 12, dt);
    view.stride = damp(view.stride, Number(state.stance === 'stride'), 12, dt);
    root.updateMatrixWorld(true);
    upperBody(state, poseYaw, view, view.guard * presentation, view.aim * presentation, flinch, view.travel * presentation);
    holdSupportFeet(state, traversal, motion, Math.hypot(forward, lateral));
    root.updateMatrixWorld(true);
  }

  function anchor(name, out = new Vector3()) {
    return (anchors[name] ?? root).getWorldPosition(out);
  }

  function edges() {
    return {
      base: base.getWorldPosition(sampleBase).toArray(),
      tip: tip.getWorldPosition(sampleTip).toArray(),
    };
  }
  return { root, pose, animate, impact, edges, anchor };
}
