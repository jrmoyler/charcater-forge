import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { fighters, mountFighter } from '../src/lab/fighter.js';
import {
  CAST_IDS, MOVE_IDS, PoweredJoints, RagdollState, WEAPON_CLASS_IDS, castPose, playMove, setWeaponClass, swingPose, weaponSet,
} from '../src/lab/animation/index.js';
import { angularRoughness, resampleClip } from '../src/lab/animation/clip-smoothing.js';
import { solveTwoBone } from '../src/lab/animation/ik.js';
import { gaitFromSamples, gaitTime, planLocomotion, timeOfProgress, progressOfTime, warpStride } from '../src/lab/animation/locomotion.js';
import { readRig } from './helpers/glb.mjs';

async function viewOf(fighter = fighters[0]) {
  const [body, weapon] = await Promise.all([readRig(fighter.model), readRig(fighter.weapon)]);
  return mountFighter(body, weapon, fighter);
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ---------------------------------------------------------------------------- IK
test('analytic two-bone IK reaches in-range targets with exact segment lengths and bends to the pole', () => {
  const root = new Vector3(0, 1, 0);
  for (const target of [new Vector3(0.3, 0.3, 0.2), new Vector3(-0.2, 0.4, 0.4), new Vector3(0.05, 0.25, -0.1)]) {
    const pole = new Vector3(0, 0.6, 1);
    const { joint, end } = solveTwoBone(root, 0.45, 0.42, target, pole, { softness: 0 });
    assert.ok(end.distanceTo(target) < 1e-6);
    assert.ok(near(root.distanceTo(joint), 0.45, 1e-6));
    assert.ok(near(joint.distanceTo(end), 0.42, 1e-6));
    // Knee lies on the pole side of the root-target line.
    const axis = target.clone().sub(root).normalize();
    const bend = joint.clone().sub(root);
    bend.addScaledVector(axis, -bend.dot(axis));
    const toPole = pole.clone().sub(root);
    toPole.addScaledVector(axis, -toPole.dot(axis));
    assert.ok(bend.dot(toPole) > 0);
  }
});

test('soft IK eases into full extension without a pop and never overextends', () => {
  const root = new Vector3();
  const pole = new Vector3(0, 0, 1);
  let previous = null;
  for (let reach = 0.7; reach <= 1.1; reach += 0.005) {
    const { end } = solveTwoBone(root, 0.45, 0.42, new Vector3(0, -reach, 0), pole);
    const length = end.length();
    assert.ok(length <= 0.87 + 1e-6);
    if (previous !== null) assert.ok(length - previous >= -1e-9 && length - previous < 0.0055, `jump at ${reach}`);
    previous = length;
  }
});

test('leg IK on the real rig plants the ankle on a target and keeps the foot orientation', async () => {
  const view = await viewOf();
  view.pose({ mode: 'idle', stance: 'edge', x: 0, z: 0, yaw: 0, progress: 0, clock: 0, action: 0 });
  const { createTwoBoneIK } = await import('../src/lab/animation/ik.js');
  const thigh = view.root.getObjectByName('thighL'), shin = view.root.getObjectByName('shinL'), foot = view.root.getObjectByName('footL');
  const ik = createTwoBoneIK(thigh, shin, foot);
  const before = foot.getWorldQuaternion(new (await import('three')).Quaternion());
  const target = foot.getWorldPosition(new Vector3()).add(new Vector3(0.06, 0.08, 0.1));
  ik.solve(target, new Vector3(0.1, 0.6, 1), 1, { softness: 0 });
  view.root.updateMatrixWorld(true);
  const reached = foot.getWorldPosition(new Vector3()).distanceTo(target);
  assert.ok(reached < 2e-3, `ankle error ${reached}`);
  const turned = foot.getWorldQuaternion(before.clone()).angleTo(before);
  assert.ok(turned < 1e-3, `foot turned ${turned}`);
});

// ---------------------------------------------------------------- clip smoothing
test('spline resampling passes through every authored key and removes linear ticking', async () => {
  const { animations } = await readRig(fighters[0].model);
  const run = animations.find((clip) => clip.name === 'run');
  const smooth = resampleClip(run, { loop: true });
  let before = 0, after = 0;
  for (const track of run.tracks.filter((t) => t.name.endsWith('.quaternion'))) {
    const resampled = smooth.tracks.find((t) => t.name === track.name);
    const interpolant = resampled.createInterpolant();
    for (let k = 0; k < track.times.length; k++) {
      const value = interpolant.evaluate(track.times[k]);
      let dot = 0;
      for (let c = 0; c < 4; c++) dot += value[c] * track.values[k * 4 + c];
      const length = Math.hypot(...track.values.slice(k * 4, k * 4 + 4));
      assert.ok(Math.abs(dot) / length > 0.9999, `${track.name} key ${k}`);
    }
    before += angularRoughness(track);
    after += angularRoughness(resampled);
  }
  assert.ok(after < before * 0.6, `roughness ${after} vs ${before}`);
});

// ------------------------------------------------------------------- locomotion
function syntheticGait(speed = 2) {
  // A foot planted for half the cycle moving back at `speed`, swinging forward high.
  const n = 48, duration = 1;
  const track = (offset) => Array.from({ length: n }, (_, i) => {
    const u = ((i / n) + offset) % 1;
    const stance = u < 0.5;
    const z = stance ? 0.5 * speed * (0.5 - 2 * u) : 0.5 * speed * (-0.5 + 2 * (u - 0.5));
    return new Vector3(0, stance ? 0.05 : 0.05 + 0.2 * Math.sin((u - 0.5) * 2 * Math.PI), z);
  });
  return gaitFromSamples('synthetic', duration, { L: track(0), R: track(0.5) });
}

test('gait analysis measures stance speed, direction and plant phases from foot paths', () => {
  const gait = syntheticGait(2);
  assert.ok(near(gait.speed, 2, 0.15), `speed ${gait.speed}`);
  assert.ok(gait.direction.z > 0.99);
  assert.ok(Math.abs(((gait.plant.L - gait.plant.R + 1) % 1) - 0.5) < 0.05);
  // Uniform-progress table is monotonic and invertible.
  for (let p = 0; p < 1; p += 0.05) assert.ok(near(progressOfTime(gait, timeOfProgress(gait, p)), p, 1e-6));
});

test('velocity-driven blend: weights normalise, gait follows speed and heading', () => {
  const gaits = { walk: syntheticGait(1.2), back: syntheticGait(0.9), left: syntheticGait(0.5), right: syntheticGait(0.6), run: syntheticGait(2.7), sprint: syntheticGait(4) };
  const sum = (w) => Object.values(w).reduce((a, b) => a + b, 0);
  const walk = planLocomotion({ forward: 1.2, lateral: 0 }, gaits);
  assert.ok(near(sum(walk.weights), 1, 1e-9) && walk.weights.walk > 0.99);
  const run = planLocomotion({ forward: 3.45, lateral: 0 }, gaits);
  assert.ok(run.weights.run > 0.99 && !run.reversed && run.warp === 0);
  const strafe = planLocomotion({ forward: 0, lateral: 3.45 }, gaits);
  assert.ok(strafe.weights.run > 0.99 && strafe.warp > 0.9, 'fast strafes warp the lower body toward travel');
  const back = planLocomotion({ forward: -3.45, lateral: 0 }, gaits);
  assert.ok(back.reversed && near(back.warp, 0, 1e-9));
  const sprint = planLocomotion({ forward: 4, lateral: 0 }, gaits, { sprint: 1 });
  assert.ok(sprint.weights.sprint > 0.99);
  for (const v of [[0.4, 0.3], [-1, 0.2], [2.2, -1.4], [-3, 1]]) {
    const plan = planLocomotion({ forward: v[0], lateral: v[1] }, gaits);
    assert.ok(near(sum(plan.weights), 1, 1e-9), `weights for ${v}`);
  }
});

test('stride matching: cadence x stride x warp equals ground speed within clamps', () => {
  const gaits = { walk: syntheticGait(1.2), back: syntheticGait(0.9), left: syntheticGait(0.5), right: syntheticGait(0.6), run: syntheticGait(2.7), sprint: syntheticGait(4) };
  for (const speed of [1.4, 2.2, 3.45, 4.5]) {
    const plan = planLocomotion({ forward: speed, lateral: 0 }, gaits);
    let stride = 0;
    for (const [key, weight] of Object.entries(plan.weights)) stride += weight * (gaits[key]?.stride ?? 0);
    assert.ok(near(plan.cadence * stride * plan.strideScale, speed, 1e-6), `speed ${speed}`);
  }
  // Stride warp turns stance motion along the clip axis into motion along the travel axis.
  const moved = warpStride({ x: 0, z: -0.3 }, { x: 0, z: 0 }, { x: 0, z: -1 }, { x: -1, z: 0 }, 1.5);
  assert.ok(near(moved.x, -0.45, 1e-9) && near(moved.z, 0, 1e-9));
  // Shared phase: phase 0 lands on the left plant for every gait.
  const gait = gaits.run;
  assert.ok(near(gaitTime(gait, 0), gait.plant.L, 0.03));
});

test('planted feet stay put on the real rig at run, strafe, backward and guard speeds', async () => {
  const view = await viewOf();
  const toes = [view.root.getObjectByName('toeL'), view.root.getObjectByName('toeR')];
  for (const [angle, speed, mode] of [[0, 3.45, 'move'], [Math.PI / 2, 3.45, 'move'], [Math.PI, 3.45, 'move'], [0.8, 2.2, 'move'], [0.3, 1.4, 'guard']]) {
    const dt = 1 / 60;
    let x = 0, z = 0, slide = 0, samples = 0;
    const previous = [null, null];
    for (let i = 0; i < 220; i++) {
      x += Math.sin(angle) * speed * dt; z += Math.cos(angle) * speed * dt;
      view.animate({ mode, stance: 'edge', x, z, yaw: 0, progress: 0, clock: i / 2, action: 0 }, dt);
      toes.forEach((toe, k) => {
        const p = toe.getWorldPosition(new Vector3());
        const planted = p.y < 0.075;
        if (i > 90 && planted && previous[k]?.planted) { slide += Math.hypot(p.x - previous[k].p.x, p.z - previous[k].p.z) / dt; samples++; }
        previous[k] = { p, planted };
      });
    }
    assert.ok(samples > 20, `feet planted at ${angle}`);
    // Before this system the planted toe skated at ~1.2-3.1 m/s.
    assert.ok(slide / samples < 0.3, `slide ${slide / samples} m/s at heading ${angle} speed ${speed}`);
    view.animate({ mode: 'idle', stance: 'edge', x: 100, z: 100, yaw: 0, progress: 0, clock: 0, action: 0 }, 0);
  }
});

// ---------------------------------------------------------------------- ragdoll
test('ragdoll state machine: knockdown falls, holds, gets up only when allowed', () => {
  const rag = new RagdollState({ fallDuration: 1, hold: 0.5, riseDuration: 0.8 });
  assert.equal(rag.state, 'animated');
  assert.equal(rag.blend, 0);
  assert.ok(rag.knockdown({ x: 0, z: -1 }, 1, { recover: false }));
  assert.equal(rag.state, 'falling');
  let minMotor = 1;
  for (let t = 0; t < 1.1; t += 1 / 60) { rag.update(1 / 60); minMotor = Math.min(minMotor, rag.motor); }
  assert.equal(rag.state, 'grounded');
  assert.ok(minMotor >= 0.25, 'joints are always powered');
  for (let t = 0; t < 3; t += 1 / 60) rag.update(1 / 60);
  assert.equal(rag.state, 'grounded', 'a knockout without recovery stays down');
  rag.getUp();
  rag.update(1 / 60);
  assert.equal(rag.state, 'rising');
  let clip = rag.clip;
  for (let t = 0; t < 0.79; t += 1 / 60) {
    rag.update(1 / 60);
    assert.ok(rag.clip <= clip + 1e-9, 'get-up runs the fall backwards');
    clip = rag.clip;
  }
  for (let t = 0; t < 0.2; t += 1 / 60) rag.update(1 / 60);
  assert.equal(rag.state, 'animated');
  assert.equal(rag.blend, 0);

  const recovering = new RagdollState({ fallDuration: 0.5, hold: 0.3, riseDuration: 0.5 });
  recovering.knockdown({ x: 1, z: 0 }, 1, { recover: true });
  const states = new Set();
  for (let t = 0; t < 2; t += 1 / 60) states.add(recovering.update(1 / 60));
  assert.deepEqual([...states], ['falling', 'grounded', 'rising', 'animated']);
});

test('powered joints chase the animated target and absorb impulses without diverging', async () => {
  const { Bone } = await import('three');
  const bone = new Bone();
  const parent = new Bone();
  parent.add(bone);
  const joints = new PoweredJoints([bone]);
  joints.drive(1 / 60, 1);
  joints.impulse(0, 6, 0, 0);
  let peak = 0;
  for (let i = 0; i < 120; i++) {
    bone.quaternion.identity();
    joints.drive(1 / 60, 1);
    peak = Math.max(peak, bone.quaternion.angleTo(bone.quaternion.clone().identity()));
  }
  assert.ok(peak > 0.05, 'the impulse visibly displaces the joint');
  assert.ok(bone.quaternion.angleTo(bone.quaternion.clone().identity()) < 0.02, 'and the motor brings it home');
});

test('a downed fighter ragdolls, and gets up when the sim leaves down', async () => {
  const view = await viewOf();
  const base = { stance: 'edge', x: 0, z: 0, yaw: 0, clock: 0, action: 0 };
  view.animate({ ...base, mode: 'idle', progress: 0 }, 1 / 60);
  view.impact(1.2, 0, 1);
  for (let i = 0; i < 90; i++) view.animate({ ...base, mode: 'down', progress: Math.min(1, i / 34), action: 1 }, 1 / 60);
  assert.ok(view.animation.ragdoll.active);
  const head = view.anchor('head');
  assert.ok(head.y < 0.9, `head down at ${head.y}`);
  for (let i = 0; i < 150; i++) view.animate({ ...base, mode: 'idle', progress: 0, action: 2 }, 1 / 60);
  assert.equal(view.animation.ragdoll.state, 'animated');
  assert.ok(view.anchor('head').y > 1.3, 'standing again');
});

// ------------------------------------------------------------------------ hooks
test('playMove, castPose and weapon sets drive the rig and fade out when no longer called', async () => {
  const view = await viewOf();
  const idle = { mode: 'idle', stance: 'edge', x: 0, z: 0, yaw: 0, progress: 0, clock: 0, action: 0 };
  for (let i = 0; i < 30; i++) view.animate(idle, 1 / 60);
  const rest = view.anchor('handR').clone();
  for (const id of [...MOVE_IDS, 'combo-3', 'parry-high', 'evade-left', 'executioner']) {
    const result = playMove(view, id, 0.5, { intensity: 1 });
    assert.ok(result.clip && Number.isFinite(result.time01));
  }
  let travel = 0;
  for (let i = 0; i <= 30; i++) {
    playMove(view, 'finisher', i / 30);
    view.animate(idle, 1 / 60);
    travel = Math.max(travel, view.anchor('handR').distanceTo(rest));
  }
  assert.ok(travel > 0.08, `move changes the pose (${travel})`);
  for (const archetype of CAST_IDS) {
    for (let i = 0; i <= 12; i++) {
      castPose(view, archetype, i / 12, { hand: 'L' });
      view.animate(idle, 1 / 60);
      for (const name of ['handL', 'handR', 'head', 'footL']) {
        const p = view.anchor(name);
        assert.ok(Number.isFinite(p.x + p.y + p.z), `${archetype} ${name}`);
      }
    }
  }
  for (let i = 0; i < 90; i++) view.animate(idle, 1 / 60);
  assert.ok(view.anchor('handR').distanceTo(rest) < 0.06, 'override fades after the caller stops');
  for (const id of WEAPON_CLASS_IDS) {
    const profile = setWeaponClass(view, id);
    assert.equal(profile.id, id);
    assert.ok(weaponSet(id).swings.light.clip);
    swingPose(view, id, 'heavy', 0.4);
    view.animate({ ...idle, aiming: true }, 1 / 60);
    assert.ok(Number.isFinite(view.anchor('handL').y));
  }
  assert.equal(setWeaponClass(view, 'not-a-class').id, 'blade');
});
