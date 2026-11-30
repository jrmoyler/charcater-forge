import {
  AnimationMixer, AnimationUtils, CanvasTexture, Euler, Group, MathUtils, Matrix4, Mesh, MeshBasicMaterial,
  PlaneGeometry, Quaternion, Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelURL } from '../roster-data.js';
import { combatMoves } from './combat-kit.mjs';
import { duration, RATE } from './rules.mjs';
import { groundHeightAt } from './traversal.mjs';
import { buildProjector, limbTarget, pulse, smoothstep } from './rig-motion.js';
import { resampleClip } from './animation/clip-smoothing.js';
import { createTwoBoneIK, rotateWorld } from './animation/ik.js';
import { analyzeGait, contactAt, gaitTime, planLocomotion, warpStride } from './animation/locomotion.js';
import { PoweredJoints, RagdollState } from './animation/ragdoll.js';
import { Spring, SpringChain } from './animation/springs.js';
import { weaponIdle, weaponSet } from './animation/library.js';

export const fighters = [
  { id: 'kiln', title: 'Kiln Ninja', model: 'oath-01-ninja', weapon: 'katana', color: 0xff8153 },
  { id: 'rime', title: 'Rime Ninja', model: 'oath-02-ninja', weapon: 'greatsword', color: 0x84cfff },
];

export const clips = {
  idle: 'idle_combat', move: 'run', light: 'attack_1', heavy: 'attack_2', riposte: 'attack_3',
  cast: 'cast_release', dodge: 'dodge', guard: 'idle_combat', stagger: 'hit', down: 'death',
  fire: 'idle_combat', reload: 'idle_combat', skid: 'dodge', vault: 'jump_loop', surgeAir: 'jump_loop', launch: 'jump_start', land: 'land',
};

// Gait set measured at mount: phase 0 is the left-foot plant in every clip.
const locomotion = {
  walk: 'walk', back: 'backpedal', left: 'strafe_l', right: 'strafe_r', run: 'run', sprint: 'sprint',
};
const looping = new Set(['idle_combat', 'idle', 'run', 'sprint', 'backpedal', 'strafe_l', 'strafe_r', 'walk', 'jump_loop', 'cast_channel']);
const extraClips = ['cast_channel', 'cast_aoe', 'attack_1', 'attack_2', 'attack_3', 'hit', 'death', 'dodge'];
const bladeModes = new Set(['light', 'heavy', 'riposte']);
const upperBodyModes = new Set(['fire', 'reload']);
// Modes whose upper-body action can ride on top of the running legs as an additive layer.
const layeredModes = new Set(['light', 'heavy', 'riposte', 'cast']);
const actionModes = Object.keys(clips).filter((mode) => !['idle', 'move', 'guard', 'fire', 'reload'].includes(mode));
const upperBones = /^(spine2|neck|head|shoulder|upperarm|forearm|hand)/;

const loader = new GLTFLoader();
export async function loadFighter(definition) {
  const [body, weapon, { applyCharacterArt, refineCharacterSurface }] = await Promise.all([
    loader.loadAsync(modelURL(definition.model)),
    loader.loadAsync(modelURL(definition.weapon)),
    import('../character-art.js'),
  ]);
  applyCharacterArt(body.scene, definition.model);
  refineCharacterSurface?.(body.scene, { weapon: weapon.scene });
  return mountFighter(body, weapon, definition);
}

const easeOut = (u) => 1 - (1 - u) ** 3;
const damp = (current, target, rate, dt) => MathUtils.lerp(current, target, 1 - Math.exp(-rate * dt));
const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const progressOf = (state) => MathUtils.clamp(state.progress ?? 0, 0, 1);
const elevation = (state) => state.y ?? state.traversal?.y ?? 0;
const wantsAim = (state) => upperBodyModes.has(state.mode) || (Boolean(state.aiming) && ['idle', 'move', 'guard'].includes(state.mode));
const UP = new Vector3(0, 1, 0);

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
export function strikeArc(mode, progress, frames = null) {
  const move = frames ?? combatMoves[mode];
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
  const move = state.moveFrames ?? combatMoves[state.mode];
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

let contactTexture;
function footShadowTexture() {
  if (contactTexture || typeof document === 'undefined') return contactTexture;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,.85)');
  g.addColorStop(0.45, 'rgba(0,0,0,.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  contactTexture = new CanvasTexture(canvas);
  return contactTexture;
}

export function mountFighter(body, weapon, definition = {}) {
  const root = new Group();
  const lean = new Group();
  root.add(lean);
  lean.add(body.scene);
  body.scene.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    // Self-shadowing: arms and armour shade the torso instead of reading as cut-outs.
    node.receiveShadow = true;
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
  const hips = bone('hips'), spineLow = bone('spine'), spine = bone('spine1'), chest = bone('spine2'), neck = bone('neck'), head = bone('head');
  const footL = bone('foot.L'), footR = bone('foot.R');
  const toeL = bone('toe.L'), toeR = bone('toe.R');
  const thighL = bone('thigh.L'), thighR = bone('thigh.R'), shinL = bone('shin.L'), shinR = bone('shin.R');
  const aimLeft = limbTarget(upperL, armL, handL);
  const aimRight = limbTarget(upperR, armR, handR);
  const rigScale = (armL.position.length() + handL.position.length()) / 0.544;
  const weaponClassDefault = definition.weaponClass
    ?? (definition.weapon === 'greatsword' || weapon.scene.getObjectByName('arsenalswordsgreatsword') ? 'heavy-blade' : 'blade');
  const heavyGrip = definition.twoHanded ?? weaponClassDefault === 'heavy-blade';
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

  // Authored clips are 10-14 keys/s, linear. Resample through a spline at 60 Hz so joints
  // ease through every key instead of ticking between them.
  const byName = new Map();
  const sourceByName = new Map(body.animations.map((clip) => [clip.name, clip]));
  for (const name of new Set([...Object.values(clips), ...Object.values(locomotion), ...extraClips])) {
    const clip = sourceByName.get(name);
    if (!clip) {
      if (Object.values(clips).includes(name) || Object.values(locomotion).includes(name)) throw new Error(`Required motion clip missing: ${name}`);
      continue;
    }
    byName.set(name, resampleClip(clip, { loop: looping.has(name) }));
  }

  // Measure every gait on the bind skeleton before the mixer takes over.
  const gaits = {};
  for (const [key, name] of Object.entries(locomotion)) gaits[key] = analyzeGait(body.scene, byName.get(name), { L: toeL, R: toeR });
  body.scene.traverse((node) => { if (node.isBone) node.updateMatrix(); });

  const mixer = new AnimationMixer(body.scene);
  const layers = [];
  const layer = (name, { clone = false, additive = false } = {}) => {
    let clip = byName.get(name);
    if (clone || additive) clip = clip.clone();
    if (additive) {
      clip.tracks = clip.tracks.filter((track) => upperBones.test(track.name.split('.')[0]));
      AnimationUtils.makeClipAdditive(clip, 0, byName.get(clips.idle));
    }
    const action = mixer.clipAction(clip).play();
    action.setEffectiveWeight(0);
    const entry = { action, weight: 0, target: 0, velocity: 0, duration: clip.duration, additive };
    layers.push(entry);
    return entry;
  };
  const loco = { idle: layer(clips.idle) };
  for (const [key, name] of Object.entries(locomotion)) loco[key] = layer(name);
  loco.idle.weight = 1;
  const slots = new Map(actionModes.map((mode) => [mode, [layer(clips[mode], { clone: true }), layer(clips[mode], { clone: true })]]));
  const additiveSlots = new Map([...layeredModes].map((mode) => [mode, layer(clips[mode], { additive: true })]));
  const overrideLayers = new Map();
  const overrideLayer = (name) => {
    if (!byName.has(name)) name = clips.idle;
    if (!overrideLayers.has(name)) overrideLayers.set(name, layer(name, { clone: true }));
    return overrideLayers.get(name);
  };

  const orientation = new Quaternion(), localAim = new Quaternion(), blended = new Quaternion();
  let restGrip = new Quaternion().setFromEuler(new Euler(0.38, 0, -0.24, 'YXZ'));
  const twist = new Euler();
  const sampleBase = new Vector3(), sampleTip = new Vector3();
  const target = new Vector3(), pole = new Vector3();
  const handPosition = new Vector3(), socketPosition = new Vector3();
  const scratch = [new Vector3(), new Vector3(), new Vector3()];
  // Ranged Arsenal weapons fire from their own muzzle; the left-hand projector stays for everything else.
  const weaponMuzzle = definition.ranged ? weapon.scene.getObjectByName('vfxmuzzle') ?? null : null;
  const anchors = { muzzle: weaponMuzzle ?? projector.muzzle, hand: leftSocket, handL: leftSocket, handR: socket, chest, head, footL: toeL, footR: toeR };

  // Procedural offsets are restored before the mixer samples again, including clip tracks
  // shared by fixed-step contact and frame rendering.
  const adjusted = [hips, spineLow, spine, chest, neck, head, upperR, armR, handR, upperL, armL, handL,
    thighL, shinL, footL, thighR, shinR, footR, bone('shoulder.L'), bone('shoulder.R')];
  const baseRotations = adjusted.map(() => new Quaternion());
  const hipsBase = new Vector3();
  let hasOffsets = false;
  function restoreOffsets() {
    if (hasOffsets) {
      adjusted.forEach((node, index) => node.quaternion.copy(baseRotations[index]));
      hips.position.copy(hipsBase);
    }
    hasOffsets = false;
  }
  function saveOffsets() {
    adjusted.forEach((node, index) => baseRotations[index].copy(node.quaternion));
    hipsBase.copy(hips.position);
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

  // Shield guard. A prepared shield (registry frame 'barrel') faces pivot-local -Z with its top on +Y.
  // The blade guard turns that face inward, so a shield gets its own block: face square to `yaw`,
  // tipped back by `tilt`, top up. Returns a world orientation.
  const shieldFace = new Vector3(), shieldUp = new Vector3(), shieldSide = new Vector3(), shieldBasis = new Matrix4();
  function shieldFacing(out, yaw, tilt = 0.12) {
    shieldFace.set(Math.sin(yaw), tilt, Math.cos(yaw)).normalize();
    shieldUp.set(0, 1, 0).addScaledVector(shieldFace, -shieldFace.y).normalize();
    shieldFace.negate(); // pivot +Z points away from the face
    shieldSide.crossVectors(shieldUp, shieldFace);
    return out.setFromRotationMatrix(shieldBasis.makeBasis(shieldSide, shieldUp, shieldFace));
  }
  // Optional off-hand shield (definition.offhand: a prepared shield wrapper with a grip.primary node).
  let offhand = null;
  if (definition.offhand?.scene) {
    const holder = new Group();
    holder.name = 'offhand shield pivot';
    leftSocket.add(holder);
    const shield = definition.offhand.scene;
    holder.add(shield);
    shield.updateMatrixWorld(true);
    const handle = shield.getObjectByName('gripprimary');
    if (handle) shield.position.copy(shield.worldToLocal(handle.getWorldPosition(new Vector3()))).negate();
    shield.traverse((node) => { if (node.isMesh) node.castShadow = true; });
    offhand = { holder, scene: shield, block: 0 };
  }

  let profile = weaponSet(weaponClassDefault);
  function setWeaponClass(id) {
    profile = weaponSet(id);
    restGrip = new Quaternion().setFromEuler(new Euler(...profile.rest, 'YXZ'));
    weaponSway.x.frequency = weaponSway.y.frequency = profile.sway.frequency;
    weaponSway.x.damping = weaponSway.y.damping = profile.sway.damping;
    return profile;
  }

  function aimWeapon(state, yaw, stance, guard, aim) {
    blended.copy(restGrip);
    if (bladeModes.has(state.mode)) {
      const { sweep, envelope } = strikeArc(state.mode, progressOf(state), state.moveFrames);
      const pitch = state.mode === 'riposte' ? 1.43 : 1.25;
      localAim.setFromEuler(twist.set(pitch, yaw + sweep, state.mode === 'heavy' ? -0.10 : 0.12, 'YXZ'));
      socket.getWorldQuaternion(orientation).invert();
      blended.slerp(localAim.premultiply(orientation), envelope);
    } else if (profile.id === 'shield' && aim < 0.5 && (guard > 0.001 || stance.ward > 0.001)) {
      shieldFacing(localAim, yaw - 0.08, 0.1 + 0.08 * guard);
      socket.getWorldQuaternion(orientation).invert();
      blended.slerp(localAim.premultiply(orientation), Math.max(guard, stance.ward * 0.74));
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

  function upperBody(state, yaw, stance, guard, aim, localTravel) {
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
    spine.rotateX(-0.10 * ward + 0.10 * stride);
    spine.rotateY(-0.12 * ward + 0.19 * stride - aim * 0.13 + recoil * 0.10);
    chest.rotateY(0.13 * ward - 0.15 * stride - aim * 0.15 + recoil * 0.14);
    chest.rotateX(recoil * -0.15 + reload * 0.12 - parry * 0.10);
    head.rotateY(0.11 * aim - 0.08 * stride);
    head.rotateX(-0.08 * aim + 0.30 * reload);

    if (state.mode === 'cast') {
      const release = pulse(0.21, 0.43, 0.57, 0.9, progress);
      toWorld(target, 0.24, 1.47 - release * 0.35, 0.34 + release * 0.33);
      toWorld(pole, 0.73, 1.39 + release * 0.14, 0.17);
      aimLeft(target, pole, release * 0.76);
    }

    if (guard > 0.001 || ward > 0.001 || stride > 0.001 || aim > 0.001) {
      const braced = Math.max(guard, ward);
      const carry = 0.58 * Math.max(stride, aim);
      if (profile.id === 'shield' && aim < 0.5) {
        // Shield block: fist in front of the sternum, elbow out, so the face covers the torso.
        toWorld(target, -0.07, MathUtils.lerp(1.04, 1.22, braced) + parry * 0.06, MathUtils.lerp(0.26, 0.40, braced) + parry * 0.05);
        toWorld(pole, -0.72, 1.02, -0.12);
        aimRight(target, pole, Math.max(braced, carry));
      } else {
        const high = 1.36 + (heavyGrip ? 0.05 : 0);
        toWorld(target, -0.20 - carry * 0.16, MathUtils.lerp(1.10, high, braced) - aim * 0.20 + parry * 0.09,
          0.30 - carry * 0.34 + parry * 0.07);
        toWorld(pole, -0.61, 0.91, 0.09);
        aimRight(target, pole, Math.max(braced, carry));
      }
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

    projector.handle.visible = !weaponMuzzle && aim > 0.12;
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
    if (offhand) {
      // Off-hand shield: carried on the outside of the left forearm, raised square to the front on guard.
      const block = Math.max(guard, stance.ward * stanceWeight * 0.6) * (1 - aim);
      if (block > 0.001) {
        toWorld(target, 0.08, MathUtils.lerp(1.02, 1.24, block), MathUtils.lerp(0.22, 0.40, block));
        toWorld(pole, 0.74, 1.0, -0.12);
        aimLeft(target, pole, block);
      }
      shieldFacing(localAim, yaw + 1.15 * (1 - block), 0.1 - 0.35 * (1 - block));
      offhand.holder.parent.getWorldQuaternion(orientation).invert();
      offhand.holder.quaternion.copy(localAim.premultiply(orientation));
      offhand.block = block;
    }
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

  /** Deterministic gameplay pose: the authored clip at the sim's time plus upper-body aim. */
  function pose(state) {
    restoreOffsets();
    root.position.set(state.x, elevation(state), state.z);
    root.rotation.set(0, state.yaw, 0);
    lean.rotation.set(0, 0, 0);
    lean.position.set(0, 0, 0);
    const traversal = traversalOf(state);
    const motion = motionOf(state, traversal);
    for (const entry of layers) entry.action.setEffectiveWeight(0);
    const entry = motion ? slots.get(motion)[0] : state.mode === 'move' ? loco.run : loco.idle;
    entry.action.time = motion
      ? Math.min(entry.duration - 1e-4, sampleTime(motion, state, traversal) * entry.duration)
      : ((state.clock ?? 0) / RATE) % entry.duration;
    entry.action.setEffectiveWeight(1);
    mixer.update(0);
    saveOffsets();
    root.updateMatrixWorld(true);
    upperBody(state, state.yaw, { ward: Number(state.stance === 'ward'), stride: Number(state.stance === 'stride') },
      Number(state.mode === 'guard'), Number(wantsAim(state)), 0);
    root.updateMatrixWorld(true);
  }

  // ------------------------------------------------------------------------------
  // Presentation state: everything below only shapes the rendered frame.
  // ------------------------------------------------------------------------------
  const view = {
    ready: false, yaw: 0, yawRate: 0, x: 0, z: 0, vx: 0, vz: 0, ax: 0, az: 0,
    phase: 0, idleTime: 0, guard: 0, aim: 0, ward: 0, stride: 0,
    mode: null, action: 0, age: 0, slot: 0, travel: 0, moving: 0, sprint: 0, locoShare: 1,
    push: { x: 0, z: -1, strength: 0 },
  };
  const gaitWeights = { walk: 0, back: 0, left: 0, right: 0, run: 0, sprint: 0 };
  let plan = planLocomotion({ forward: 0, lateral: 0 }, gaits);

  // Weight shift: underdamped so starts, stops and turns anticipate and overshoot.
  const leanPitch = new Spring(2.1, 0.5), leanRoll = new Spring(2.3, 0.52);
  const pelvisDip = new Spring(3.2, 0.45);
  const chestDrag = new Spring(2.8, 0.55);
  const warpSpring = new Spring(3.5, 0.9);
  // Directional hit reaction: a chain from pelvis to head so the hit travels up the body.
  const hitPitch = new SpringChain([[5.5, 0.42], [4.6, 0.4], [4.0, 0.38], [3.4, 0.36], [3.0, 0.35]]);
  const hitRoll = new SpringChain([[5.5, 0.42], [4.6, 0.4], [4.0, 0.38], [3.4, 0.36], [3.0, 0.35]]);
  const hitDip = new Spring(4.2, 0.4);
  const armFlail = new Spring(3.2, 0.35);
  const weaponSway = { x: new Spring(profile.sway.frequency, profile.sway.damping), y: new Spring(profile.sway.frequency, profile.sway.damping) };
  const lookYaw = new Spring(3.6, 0.85), lookPitch = new Spring(3.6, 0.9);
  const clothSwing = { pitch: new Spring(1.7, 0.32), roll: new Spring(1.9, 0.34) };
  let lookTarget = null;

  const ragdoll = new RagdollState();
  const powered = new PoweredJoints([hips, spineLow, spine, chest, neck, head, bone('shoulder.L'), upperL, armL, bone('shoulder.R'), upperR, armR, thighL, shinL, thighR, shinR]);
  const slide = { x: 0, z: 0, vx: 0, vz: 0 };

  // Foot IK with planting.
  const legs = [
    { side: 'L', foot: footL, toe: toeL, ik: createTwoBoneIK(thighL, shinL, footL), shin: shinL, lock: new Vector3(), locked: false, lockWeight: 0, free: new Vector3(), goal: new Vector3(), ankle: new Vector3(), contact: 0 },
    { side: 'R', foot: footR, toe: toeR, ik: createTwoBoneIK(thighR, shinR, footR), shin: shinR, lock: new Vector3(), locked: false, lockWeight: 0, free: new Vector3(), goal: new Vector3(), ankle: new Vector3(), contact: 0 },
  ];

  // Forge cloth panels authored as sway pivots in character-art.js.
  const cloth = [];
  body.scene.traverse((node) => { if (node.isMesh && node.userData.forgeSway) cloth.push(node); });

  // Contact shadows under each foot ground the stance far more than one body blob.
  const footShadows = [];
  const shadowMap = footShadowTexture();
  if (shadowMap) {
    for (let i = 0; i < 2; i++) {
      const blob = new Mesh(new PlaneGeometry(0.34, 0.5), new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false, opacity: 0.75 }));
      blob.rotation.x = -Math.PI / 2;
      blob.renderOrder = 2;
      blob.name = 'Foot contact shadow';
      root.add(blob);
      footShadows.push(blob);
    }
  }

  // Overrides requested through the animation hooks (playMove / castPose / swings).
  const request = { live: false, ttl: 0, entry: null, time: 0, procedural: null, phase: 0, params: null, weight: 0, mask: 'full', fade: new Spring(6, 1) };
  const accent = { lean: 0, roll: 0, twist: 0, crouch: 0, look: 0, flinch: 0, flinchDir: null };
  // Accents requested by a move are applied by the body layers on the following frame.
  const applied = { ...accent };
  const rigApi = {
    bones: { hips, spineLow, spine, chest, neck, head, upperL, armL, handL, upperR, armR, handR, thighL, shinL, footL, thighR, shinR, footR },
    scratch,
    scale: rigScale,
    toWorld,
    reach(side, goal, polePoint, weight = 1) { (side === 'R' ? aimRight : aimLeft)(goal, polePoint, MathUtils.clamp(weight, 0, 1)); },
    lean(pitch, roll = 0) { accent.lean += pitch; accent.roll += roll; },
    twist(yaw) { accent.twist += yaw; },
    crouch(metres) { accent.crouch += metres; },
    look(down) { accent.look += down; },
    flinch(amount, direction) { accent.flinch = Math.max(accent.flinch, amount); accent.flinchDir = direction ?? null; },
  };

  const characterRight = new Vector3(), characterForward = new Vector3();
  const tmp = new Vector3(), tmp2 = new Vector3(), tmpQ = new Quaternion();

  function updateAxes(yaw) {
    characterForward.set(Math.sin(yaw), 0, Math.cos(yaw));
    characterRight.set(-Math.cos(yaw), 0, Math.sin(yaw));
  }

  /** Hit reaction impulse. Source coordinates set the push direction through the chain. */
  function impact(strength, fromX, fromZ, options = {}) {
    const dx = view.x - fromX, dz = view.z - fromZ;
    const length = Math.hypot(dx, dz) || 1;
    const sin = Math.sin(view.yaw), cos = Math.cos(view.yaw);
    // Local push: forward component along facing, right component along character right.
    const pushForward = (dx * sin + dz * cos) / length;
    const pushRight = (-dx * cos + dz * sin) / length;
    view.push = { x: pushRight, z: pushForward, strength };
    // Bend away from the hit: a push backwards tips the torso back, a side push rolls it.
    hitPitch.impulse(0, 4.2 * strength * pushForward);
    hitRoll.impulse(0, 3.4 * strength * pushRight);
    hitDip.impulse(-0.55 * strength);
    armFlail.impulse(5 * strength);
    if (options.knockdown) knockdown(strength, fromX, fromZ, options);
  }

  function knockdown(strength = 1, fromX = view.x, fromZ = view.z - 1, { recover = true } = {}) {
    const dx = view.x - fromX, dz = view.z - fromZ;
    const length = Math.hypot(dx, dz) || 1;
    const sin = Math.sin(view.yaw), cos = Math.cos(view.yaw);
    const local = { x: (-dx * cos + dz * sin) / length, z: (dx * sin + dz * cos) / length };
    if (!ragdoll.knockdown(local, strength, { recover })) return false;
    powered.reset();
    // Throw the pelvis and spine along the push so the fall reads as caused by the hit.
    const push = new Vector3().addScaledVector(characterRight, local.x).addScaledVector(characterForward, local.z);
    const tipAxis = new Vector3().crossVectors(UP, push).normalize();
    for (const [index, gain] of [[0, 0.5], [1, 0.7], [2, 0.9], [3, 1.1], [5, 1.3]]) {
      powered.joints[index].bone.parent.getWorldQuaternion(tmpQ).invert();
      tmp.copy(tipAxis).applyQuaternion(tmpQ).multiplyScalar(2.4 * strength * gain);
      powered.impulse(index, tmp.x, tmp.y, tmp.z);
    }
    slide.vx = push.x * 1.4 * strength;
    slide.vz = push.z * 1.4 * strength;
    return true;
  }

  function updateLayers(state, motion, traversal, forward, lateral, authority, dt) {
    const speed = Math.hypot(forward, lateral);
    const grounded = !traversal || traversal.phase === 'surge' && traversal.grounded !== false;
    view.sprint = damp(view.sprint, traversal?.phase === 'surge' ? smoothstep(0.10, 0.43, forward / Math.max(speed, 0.01)) : 0, 10, dt);
    const nextPlan = planLocomotion({ forward, lateral }, gaits, { sprint: view.sprint });
    plan = nextPlan;
    const movingTarget = smoothstep(0.12, state.mode === 'guard' ? 0.7 : 0.95, speed) * (grounded ? 1 : 0);
    view.moving = damp(view.moving, movingTarget, movingTarget > view.moving ? 12 : 7, dt);
    if (plan.cadence > 0) view.phase = (view.phase + plan.cadence * dt) % 1;
    view.idleTime += dt;
    for (const key in gaitWeights) gaitWeights[key] = damp(gaitWeights[key], plan.weights[key] ?? 0, 9, dt);

    const reentered = state.action !== view.action || (state.age ?? 0) < view.age;
    if (motion && motion === view.mode && reentered) view.slot ^= 1;
    view.mode = motion;
    view.action = state.action;
    view.age = state.age ?? 0;

    // Requested overrides (move/cast hooks) take the action channel when no gameplay motion holds it.
    request.ttl -= dt;
    if (request.ttl <= 0) request.live = false;
    const overrideTarget = request.live && !motion ? 1 : 0;
    request.weight = MathUtils.clamp(request.fade.update(dt, overrideTarget), 0, 1);

    for (const [mode, pair] of slots) {
      pair.forEach((entry, index) => {
        const live = mode === motion && index === view.slot;
        entry.target = live ? 1 : 0;
        if (live) entry.action.time = Math.min(entry.duration - 1e-4, sampleTime(mode, state, traversal) * entry.duration);
      });
    }
    if (ragdoll.active) {
      const fall = slots.get('down')[view.slot];
      for (const pair of slots.values()) for (const entry of pair) entry.target = 0;
      fall.target = 1;
      fall.action.time = Math.min(fall.duration - 1e-4, ragdoll.clip * fall.duration);
    }
    for (const entry of overrideLayers.values()) entry.target = 0;
    if (request.entry && request.weight > 1e-3) {
      request.entry.target = request.live ? 1 : 0;
      request.entry.action.time = Math.min(request.entry.duration - 1e-4, request.time * request.entry.duration);
    }

    // Critically damped weights: crossfades ease in and out instead of snapping.
    for (const entry of layers) {
      const rising = entry.target > entry.weight;
      const frequency = rising ? (motion === 'stagger' ? 9 : motion === 'down' ? 7 : 6) : 4;
      const omega = 2 * Math.PI * frequency;
      for (let left = Math.min(dt, 0.1); left > 1e-7;) {
        const h = Math.min(left, 1 / 240);
        entry.velocity += (omega * omega * (entry.target - entry.weight) - 2 * omega * entry.velocity) * h;
        entry.weight += entry.velocity * h;
        left -= h;
      }
      entry.weight = MathUtils.clamp(entry.weight, 0, 1);
    }

    let actionTotal = 0;
    for (const pair of slots.values()) for (const entry of pair) actionTotal += entry.weight;
    for (const entry of overrideLayers.values()) actionTotal += entry.weight;
    const actionWeight = Math.min(1, actionTotal);
    const actionScale = actionTotal > 1e-4 ? actionWeight / actionTotal : 0;
    // Melee and casts layer their upper body over running legs instead of freezing them.
    const layering = motion && layeredModes.has(motion) && !ragdoll.active ? smoothstep(0.6, 1.6, speed) * view.moving : 0;
    const fullAction = actionWeight * (1 - layering);
    const locoShare = 1 - fullAction;
    view.locoShare = locoShare * (1 - authority);

    const idleWeight = 1 - view.moving;
    let gaitTotal = 0;
    for (const key in gaitWeights) gaitTotal += gaitWeights[key];
    const gaitScale = gaitTotal > 1e-4 ? view.moving / gaitTotal : 0;
    loco.idle.action.time = view.idleTime % loco.idle.duration;
    loco.idle.action.setEffectiveWeight(idleWeight * locoShare * (1 - authority) + (gaitTotal <= 1e-4 ? view.moving * locoShare * (1 - authority) : 0));
    for (const key in gaitWeights) {
      const entry = loco[key];
      const fast = key === 'run' || key === 'sprint';
      entry.action.time = gaitTime(gaits[key], view.phase, fast && plan.reversed) * entry.duration;
      entry.action.setEffectiveWeight(gaitWeights[key] * gaitScale * locoShare * (1 - authority));
    }
    for (const [mode, pair] of slots) {
      for (const entry of pair) {
        const gameplayWeight = entry.target * authority;
        entry.action.setEffectiveWeight(gameplayWeight + entry.weight * actionScale * (1 - layering) * (1 - authority));
      }
      const additive = additiveSlots.get(mode);
      if (additive) {
        const live = pair[view.slot];
        additive.action.time = live.action.time;
        additive.action.setEffectiveWeight(mode === motion ? live.weight * layering * (1 - authority) : 0);
      }
    }
    for (const entry of overrideLayers.values()) entry.action.setEffectiveWeight(entry.weight * actionScale * (1 - authority));
    mixer.update(0);
    return speed;
  }

  function worldDown(object, metres) {
    if (Math.abs(metres) < 1e-6) return;
    object.getWorldPosition(tmp);
    tmp.y -= metres;
    object.parent.worldToLocal(tmp);
    object.position.copy(tmp);
  }

  function applyWeightShift(state, dt, presentation, forward, lateral, speed) {
    const sin = Math.sin(view.yaw), cos = Math.cos(view.yaw);
    const accelForward = view.ax * sin + view.az * cos;
    const accelSide = -view.ax * cos + view.az * sin;
    const turnBank = MathUtils.clamp(view.yawRate * speed * 0.035, -0.16, 0.16);
    // Into the run the torso pitches forward with the acceleration, and on the stop it
    // overshoots back before settling: anticipation and follow-through from one spring.
    const pitch = leanPitch.update(dt, MathUtils.clamp(accelForward * 0.016 + forward * 0.028, -0.14, 0.2));
    const roll = leanRoll.update(dt, MathUtils.clamp(-accelSide * 0.012 - lateral * 0.014 + turnBank, -0.15, 0.15));
    const dip = pelvisDip.update(dt, MathUtils.clamp(Math.hypot(accelForward, accelSide) * 0.0028, 0, 0.045));
    const drag = chestDrag.update(dt, MathUtils.clamp(-view.yawRate * 0.05, -0.22, 0.22));
    const p = presentation;
    const totalPitch = (pitch + applied.lean) * p, totalRoll = (roll + applied.roll) * p;
    rotateWorld(hips, characterRight, -totalPitch * 0.35);
    rotateWorld(spine, characterRight, -totalPitch * 0.4);
    rotateWorld(chest, characterRight, -totalPitch * 0.25);
    rotateWorld(hips, characterForward, totalRoll * 0.4);
    rotateWorld(spine, characterForward, totalRoll * 0.6);
    rotateWorld(chest, UP, (drag + applied.twist * 0.55) * p);
    rotateWorld(spine, UP, applied.twist * 0.45 * p);
    return (dip + applied.crouch) * p;
  }

  function applyHitReaction(dt, presentation) {
    const pitch = hitPitch.update(dt, 0);
    const roll = hitRoll.update(dt, 0);
    const dip = hitDip.update(dt, 0);
    const flail = armFlail.update(dt, 0);
    const chain = [hips, spine, chest, neck, head];
    const gains = [0.22, 0.32, 0.38, 0.3, 0.42];
    const extra = applied.flinch;
    for (let i = 0; i < chain.length; i++) {
      // Pitch: positive push forward bends the top of the body forward (hit from behind).
      rotateWorld(chain[i], characterRight, (-pitch[i] - extra * 0.25 * (applied.flinchDir?.z ?? -1)) * gains[i] * presentation);
      rotateWorld(chain[i], characterForward, (roll[i] + extra * 0.25 * (applied.flinchDir?.x ?? 0)) * gains[i] * presentation);
    }
    if (Math.abs(flail) > 1e-4) {
      rotateWorld(upperL, characterForward, -flail * 0.05 * presentation);
      rotateWorld(upperR, characterForward, flail * 0.04 * presentation);
    }
    return Math.max(0, -dip) * 0.08 * presentation;
  }

  function applyLook(state, dt, weight) {
    // Head leads the turn: it looks toward the sim heading before the body arrives.
    const lead = angleDelta(view.yaw, state.yaw);
    let yaw = MathUtils.clamp(lead * 0.65, -0.9, 0.9);
    let pitch = 0;
    const point = lookTarget ?? (wantsAim(state) ? state.aimPoint ?? state.aim : null);
    if (point && Number.isFinite(point.x)) {
      head.getWorldPosition(tmp);
      const dx = point.x - tmp.x, dz = point.z - tmp.z, dy = (point.y ?? tmp.y) - tmp.y;
      const bearing = Math.atan2(dx, dz);
      chest.getWorldDirection(tmp2);
      yaw = MathUtils.clamp(angleDelta(view.yaw, bearing), -1.1, 1.1);
      pitch = MathUtils.clamp(-Math.atan2(dy, Math.hypot(dx, dz)), -0.5, 0.6);
    }
    pitch += applied.look;
    const y = lookYaw.update(dt, yaw * weight), x = lookPitch.update(dt, pitch * weight);
    rotateWorld(neck, UP, y * 0.4);
    rotateWorld(head, UP, y * 0.45);
    rotateWorld(neck, characterRight, -x * 0.35);
    rotateWorld(head, characterRight, -x * 0.5);
  }

  function applySecondary(dt, presentation, speed, forward) {
    // Weapon drags behind the hand and settles with a little overshoot.
    const sin = Math.sin(view.yaw), cos = Math.cos(view.yaw);
    const accelForward = view.ax * sin + view.az * cos;
    const accelSide = -view.ax * cos + view.az * sin;
    const amount = profile.sway.amount * presentation;
    const sx = weaponSway.x.update(dt, MathUtils.clamp(-accelForward * 0.006 + view.yawRate * 0.02, -0.25, 0.25));
    const sy = weaponSway.y.update(dt, MathUtils.clamp(accelSide * 0.006 - view.yawRate * 0.03, -0.25, 0.25));
    if (amount > 1e-3) {
      pivot.rotateX(sx * amount);
      pivot.rotateZ(sy * amount);
    }
    // Cloth panels trail the body: lift with speed, swing against acceleration.
    const pitch = clothSwing.pitch.update(dt, MathUtils.clamp(forward * 0.07 + accelForward * 0.025, -0.25, 0.55));
    const roll = clothSwing.roll.update(dt, MathUtils.clamp(-accelSide * 0.02 + view.yawRate * 0.08, -0.35, 0.35));
    for (const panel of cloth) {
      panel.parent.getWorldQuaternion(tmpQ).invert();
      tmp.copy(characterRight).applyQuaternion(tmpQ);
      tmp2.copy(characterForward).applyQuaternion(tmpQ);
      const front = panel.userData.forgeSway === 'front';
      panel.quaternion.setFromAxisAngle(tmp, front ? 0.25 * Math.abs(pitch) : -pitch);
      panel.quaternion.multiply(tmpQ.setFromAxisAngle(tmp2, roll));
    }
  }

  const footWorld = new Vector3(), rootWorld = new Vector3(), knee = new Vector3();
  const travelDir = { x: 0, z: 0 }, meanWorld = { x: 0, z: 0 }, stanceAxis = { x: 0, z: 0 }, warped = { x: 0, z: 0 };
  function solveFeet(state, dt, traversal, motion, presentation, speed) {
    const airborne = traversal && (traversal.phase === 'vault' || traversal.grounded === false);
    const ikWeight = ragdoll.active ? 0 : airborne ? 0 : motion === 'skid' ? 0.5 : 1;
    root.getWorldPosition(rootWorld);
    const rootY = rootWorld.y;
    // Stride warping geometry in world space.
    const planar = Math.hypot(view.vx, view.vz);
    travelDir.x = speed > 0.05 ? -view.vx / planar : 0;
    travelDir.z = speed > 0.05 ? -view.vz / planar : 0;
    const yaw = view.yaw;
    let gaitWeightSum = 0;
    for (const key in gaitWeights) gaitWeightSum += gaitWeights[key];
    gaitWeightSum ||= 1;
    for (const leg of legs) {
      // Plant and warp the toe (the ball of the foot carries the stance through heel-off);
      // the ankle goal follows the toe by the clip's own ankle-to-toe offset.
      leg.toe.getWorldPosition(footWorld);
      leg.foot.getWorldPosition(leg.ankle);
      leg.free.copy(footWorld);
      let mx = 0, mz = 0, axX = 0, axZ = 0, plant = 0;
      for (const key in gaitWeights) {
        const weight = gaitWeights[key];
        if (weight < 1e-3) continue;
        const gait = gaits[key];
        const share = weight / gaitWeightSum;
        const fast = key === 'run' || key === 'sprint';
        const reversed = fast && plan.reversed;
        mx += gait.mean[leg.side].x * share; mz += gait.mean[leg.side].z * share;
        axX += gait.direction.x * share * (reversed ? -1 : 1); axZ += gait.direction.z * share * (reversed ? -1 : 1);
        plant += share * contactAt(gait, leg.side, gaitTime(gait, view.phase, reversed));
      }
      const lowerYaw = yaw - warpSpring.value * presentation;
      const s = Math.sin(lowerYaw), c = Math.cos(lowerYaw);
      meanWorld.x = rootWorld.x + mx * c + mz * s;
      meanWorld.z = rootWorld.z - mx * s + mz * c;
      const axisLen = Math.hypot(axX, axZ) || 1;
      stanceAxis.x = -(axX * c + axZ * s) / axisLen;
      stanceAxis.z = -(-axX * s + axZ * c) / axisLen;
      const stepWeight = view.moving * view.locoShare * ikWeight;
      if (stepWeight > 1e-3 && speed > 0.05) {
        // Stance moves back at the clip's speed along the clip axis; redirect it along the
        // actual travel and scale it to ground speed.
        const offset = warpStride(footWorld, meanWorld, stanceAxis, travelDir, plan.strideScale, warped);
        leg.free.x = MathUtils.lerp(footWorld.x, offset.x, stepWeight);
        leg.free.z = MathUtils.lerp(footWorld.z, offset.z, stepWeight);
      }
      // Keep the clip's foot height above the actual ground under the foot.
      const ground = groundHeightAt(leg.free.x, leg.free.z);
      const groundUnderRoot = state.groundHeight ?? groundHeightAt(state.x, state.z);
      leg.free.y += (ground - Math.min(groundUnderRoot, rootY)) * ikWeight;
      // Plant weight from the gait contact curves, or from toe height when an action owns the legs.
      const heightContact = 1 - smoothstep(0.07, 0.13, footWorld.y - rootY);
      const gaitShare = view.moving * view.locoShare;
      const contact = ikWeight * (gaitShare > 0.05 ? MathUtils.lerp(heightContact, plant, gaitShare) : heightContact);
      leg.contact = contact;
      // Swing clearance: authored swings skim the toe along the floor, which reads as a
      // dragged foot. Keep the swinging toe at least ~9 cm up while the gait owns the leg.
      const clearance = 0.095 * (1 - Math.min(1, contact * 1.6)) * gaitShare;
      if (clearance > 1e-4) leg.free.y = Math.max(leg.free.y, ground + clearance);
      if (!leg.locked && contact > 0.35) { leg.lock.copy(leg.free); leg.locked = true; }
      if (leg.locked && (contact < 0.2 || leg.lock.distanceTo(leg.free) > 0.42)) leg.locked = false;
      // Heel strike stops the foot within a couple of frames; lift-off peels away more softly.
      leg.lockWeight = damp(leg.lockWeight, leg.locked ? 1 : 0, leg.locked ? 55 : 16, dt);
      leg.goal.copy(leg.free);
      if (leg.lockWeight > 1e-3) {
        leg.goal.x = MathUtils.lerp(leg.free.x, leg.lock.x, leg.lockWeight);
        leg.goal.z = MathUtils.lerp(leg.free.z, leg.lock.z, leg.lockWeight);
      }
      leg.goal.sub(footWorld).add(leg.ankle);
    }
    if (ikWeight <= 1e-3) return;
    // Pelvis drops when a planted or stretched stride is beyond the legs' reach.
    let overreach = 0;
    for (const leg of legs) overreach = Math.max(overreach, leg.ik.overreach(leg.goal));
    const drop = MathUtils.clamp(overreach, 0, 0.12 * rigScale) * presentation;
    if (drop > 1e-5) {
      worldDown(hips, drop);
      hips.updateMatrixWorld(true);
    }
    for (const leg of legs) {
      leg.shin.getWorldPosition(knee);
      pole.copy(knee).addScaledVector(characterForward, 0.5).addScaledVector(characterRight, leg.side === 'L' ? -0.08 : 0.08);
      leg.ik.solve(leg.goal, pole, ikWeight);
    }
  }

  function placeFootShadows(state) {
    if (!footShadows.length) return;
    root.updateMatrixWorld(true);
    legs.forEach((leg, index) => {
      const blob = footShadows[index];
      leg.toe.getWorldPosition(footWorld);
      leg.foot.getWorldPosition(tmp);
      footWorld.lerp(tmp, 0.5);
      const ground = groundHeightAt(footWorld.x, footWorld.z);
      const height = Math.max(0, tmp.y - ground);
      tmp2.set(footWorld.x, ground + 0.015, footWorld.z);
      root.worldToLocal(tmp2);
      blob.position.copy(tmp2);
      blob.rotation.z = 0;
      blob.material.opacity = 0.7 / (1 + height * 9);
      blob.visible = !ragdoll.active || ragdoll.state === 'rising';
    });
  }

  const gripBasis = new Matrix4();
  const gripAxes = [new Vector3(), new Vector3(), new Vector3()];
  const gripPosition = new Vector3();
  const aimGripRight = limbTarget(upperR, armR, socket);
  const aimGripLeft = limbTarget(upperL, armL, leftSocket);
  /** Apply the Gauntlet socket pose after the clip and procedural body layers. */
  function applyCombatGrip(gripPose, supportGrip) {
    gripPosition.fromArray(gripPose.hand);
    toWorld(pole, -0.7, 1.05, -0.12);
    aimGripRight(gripPosition, pole, 1);
    socket.updateWorldMatrix(true, false);
    pivot.position.copy(socket.worldToLocal(target.copy(gripPosition)));
    gripPose.basis.forEach((axis, i) => gripAxes[i].fromArray(axis));
    localAim.setFromRotationMatrix(gripBasis.makeBasis(...gripAxes));
    pivot.quaternion.copy(localAim.premultiply(socket.getWorldQuaternion(orientation).invert()));
    if (supportGrip) {
      supportGrip.getWorldPosition(target);
      toWorld(pole, 0.7, 1.05, -0.12);
      aimGripLeft(target, pole, 1);
    }
    root.updateMatrixWorld(true);
  }

  function animate(state, dt) {
    pivot.position.set(0, 0, 0);
    restoreOffsets();
    if (!view.ready || dt <= 0 || Math.hypot(view.x - state.x, view.z - state.z) > 2) {
      Object.assign(view, { ready: true, x: state.x, z: state.z, yaw: state.yaw, vx: 0, vz: 0, ax: 0, az: 0, yawRate: 0 });
      for (const leg of legs) { leg.locked = false; leg.lockWeight = 0; }
      if (ragdoll.active && state.mode !== 'down') { ragdoll.reset(); slide.x = slide.z = slide.vx = slide.vz = 0; }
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

    // Knockdown and get-up. 'down' is the only state that hands the body to the ragdoll.
    if (state.mode === 'down' && !ragdoll.active) {
      updateAxes(view.yaw);
      knockdown(Math.max(0.8, view.push.strength), view.x - view.push.x, view.z - view.push.z, { recover: state.recover ?? false });
    } else if (ragdoll.active && state.mode !== 'down' && ragdoll.state !== 'rising') ragdoll.getUp();
    if (ragdoll.active) ragdoll.update(dt);

    const turnRate = bladeModes.has(state.mode) || state.aiming ? 34 : motion ? 22 : 13;
    const yawStep = angleDelta(view.yaw, state.yaw) * (1 - Math.exp(-turnRate * dt));
    view.yaw += ragdoll.active ? 0 : yawStep;
    view.yawRate = damp(view.yawRate, yawStep / step, 10, dt);
    const sin = Math.sin(view.yaw), cos = Math.cos(view.yaw);
    const forward = view.vx * sin + view.vz * cos;
    const lateral = -view.vx * cos + view.vz * sin;
    // Bring the visible strike onto the same pose as the blade-contact sampler as the hit window approaches.
    const authority = strikeAuthority(state);
    const poseYaw = view.yaw + angleDelta(view.yaw, state.yaw) * authority;
    const speed = updateLayers(state, motion, traversal, forward, lateral, authority, dt);
    saveOffsets();

    root.position.set(state.x, elevation(state), state.z);
    root.rotation.set(0, poseYaw, 0);
    updateAxes(poseYaw);
    const direction = traversal?.dx !== undefined ? [traversal.dx, traversal.dz] : state.mode === 'dodge' ? state.dash : null;
    const travelSide = direction ? direction[0] * cos - direction[1] * sin : 0;
    const travelAmount = motion === 'dodge' ? pulse(0, 0.14, 0.64, 1, progressOf(state))
      : traversal ? Math.sin(Math.PI * traversal.progress) : 0;
    view.travel = damp(view.travel, travelSide * travelAmount, 19, dt);

    // Ragdoll slide: the hit carries the body along the floor; the sim position stays authoritative.
    slide.vx *= Math.exp(-3.2 * dt); slide.vz *= Math.exp(-3.2 * dt);
    slide.x += slide.vx * dt; slide.z += slide.vz * dt;
    if (!ragdoll.active || ragdoll.state === 'rising') { slide.x = damp(slide.x, 0, 3, dt); slide.z = damp(slide.z, 0, 3, dt); }
    lean.rotation.set(0, 0, 0);
    lean.position.set(0, 0, 0);
    if (Math.abs(slide.x) + Math.abs(slide.z) > 1e-5) {
      tmp.set(slide.x, 0, slide.z).applyAxisAngle(UP, -poseYaw);
      lean.position.copy(tmp);
    }

    const presentation = 1 - authority;
    view.guard = damp(view.guard, Number(state.mode === 'guard'), 18, dt);
    const aimTarget = wantsAim(state);
    view.aim = damp(view.aim, Number(aimTarget), aimTarget ? 25 : 17, dt);
    view.ward = damp(view.ward, Number(state.stance === 'ward'), 12, dt);
    view.stride = damp(view.stride, Number(state.stance === 'stride'), 12, dt);
    Object.assign(applied, accent);
    accent.lean = accent.roll = accent.twist = accent.crouch = accent.look = accent.flinch = 0;
    accent.flinchDir = null;
    root.updateMatrixWorld(true);

    if (ragdoll.active) {
      powered.drive(dt, ragdoll.motor, ragdoll.blend);
      upperBody(state, poseYaw, view, 0, 0, 0);
      root.updateMatrixWorld(true);
      placeFootShadows(state);
      return;
    }
    powered.reset();

    // Orientation warp: the legs turn toward the travel direction, the spine counter-turns
    // so chest and head keep facing the opponent.
    const warp = warpSpring.update(dt, plan.warp * view.moving * (motion ? 0 : 1));
    const w = warp * presentation;
    if (Math.abs(w) > 1e-4) {
      rotateWorld(hips, UP, -w);
      rotateWorld(spineLow, UP, w * 0.3);
      rotateWorld(spine, UP, w * 0.3);
      rotateWorld(chest, UP, w * 0.25);
      rotateWorld(neck, UP, w * 0.15);
    }

    const crouch = applyWeightShift(state, dt, presentation, forward, lateral, speed);
    const hitDrop = applyHitReaction(dt, presentation);
    if (crouch + hitDrop > 1e-5) worldDown(hips, (crouch + hitDrop) * rigScale);
    root.updateMatrixWorld(true);
    upperBody(state, poseYaw, view, view.guard * presentation, view.aim * presentation, view.travel * presentation);
    if (profile.id !== 'blade' && profile.id !== 'heavy-blade') {
      weaponIdle(rigApi, profile, { guard: view.guard * presentation, aim: view.aim * presentation, weight: presentation });
    }
    // Requested move / cast poses run on the rig API after the body layers they ride on.
    if (request.procedural && request.weight > 1e-3) {
      root.updateMatrixWorld(true);
      request.procedural(rigApi, request.phase, request.weight, request.params ?? {});
    }
    applyLook(state, dt, motion === 'stagger' ? 0.3 : 1);
    applySecondary(dt, presentation, speed, forward);
    root.updateMatrixWorld(true);
    solveFeet(state, dt, traversal, motion, presentation, speed);
    root.updateMatrixWorld(true);
    placeFootShadows(state);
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

  /** Low-level entry used by the hooks in ./animation/index.js. */
  function requestLayer({ clip = clips.idle, time01 = 0, phase01 = 0, procedural = null, params = {}, ttl = 0.25, fadeIn = 6 } = {}) {
    const entry = overrideLayer(clip);
    if (request.entry && request.entry !== entry) request.entry.target = 0;
    request.entry = entry;
    request.time = MathUtils.clamp(time01, 0, 1);
    request.phase = MathUtils.clamp(phase01, 0, 1);
    request.procedural = procedural;
    request.params = params;
    request.ttl = ttl;
    request.live = true;
    request.fade.frequency = fadeIn;
    return entry;
  }

  const animation = {
    gaits, rig: rigApi, ragdoll,
    get plan() { return plan; },
    get weaponClass() { return profile.id; },
    get profile() { return profile; },
    get legs() { return legs.map(({ side, contact, locked, lockWeight, goal, lock, free }) => ({ side, contact, locked, lockWeight, goal: goal.clone(), lock: lock.clone(), free: free.clone() })); },
    request: requestLayer,
    setWeaponClass,
    setLookTarget(point) { lookTarget = point ?? null; },
    clipNames: [...byName.keys()],
  };
  setWeaponClass(weaponClassDefault);
  return {
    root, pose, animate, impact, edges, anchor, animation, applyCombatGrip,
    knockdown, getUp: () => ragdoll.getUp(),
    setLookTarget: animation.setLookTarget,
    setWeaponClass,
  };
}
