import { Matrix4 } from 'three';
import { mountFighter } from '../src/lab/fighter.js';

export const MOTIONS = {
  run: ['run'],
  dodge: ['dodgeLeft', 'dodgeRight'],
  crouch: ['crouch'],
  melee: ['light', 'heavy', 'riposte'],
  spellcast: ['cast', 'channel'],
  shieldGuard: ['guard'],
};

const DT = 1 / 60;
export const WEAPONS = { blade: 'katana', 'heavy-blade': 'greatsword', focus: 'oak-staff', shield: 'round-shield' };

export const SCENARIOS = {
  run: { mode: 'move', steps: 72, velocity: [0, 5] },
  dodgeLeft: { mode: 'dodge', steps: 30, velocity: [-3, 0], dash: [-1, 0] },
  dodgeRight: { mode: 'dodge', steps: 30, velocity: [3, 0], dash: [1, 0] },
  crouch: { mode: 'idle', steps: 48 },
  light: { mode: 'light', steps: 30, weaponClass: 'blade' },
  heavy: { mode: 'heavy', steps: 48, weaponClass: 'heavy-blade' },
  riposte: { mode: 'riposte', steps: 30, weaponClass: 'blade' },
  cast: { mode: 'cast', steps: 42, weaponClass: 'focus' },
  channel: { mode: 'idle', steps: 48, weaponClass: 'focus' },
  guard: { mode: 'guard', steps: 30, weaponClass: 'shield' },
};

/** Play exactly the same 60 Hz animation path in Node and in the capture page. */
export function playFitScenario(body, weapon, definition, scenarioName, onFrame) {
  const scenario = SCENARIOS[scenarioName];
  const view = mountFighter(body, weapon, {
    ...definition, twoHanded: scenario.weaponClass === 'heavy-blade',
    weaponClass: scenario.weaponClass ?? 'blade',
  });
  const state = { x: 0, z: 0, yaw: 0, mode: 'idle', action: 0, age: 0, progress: 0 };
  for (let i = 0; i < 24; i++) view.animate(state, DT);
  state.mode = scenario.mode;
  state.dash = scenario.dash;
  state.action = 1;
  for (let step = 1; step <= scenario.steps; step++) {
    const phase = step / scenario.steps;
    state.progress = phase;
    state.age = step / 2;
    state.x = (scenario.velocity?.[0] ?? 0) * step * DT;
    state.z = (scenario.velocity?.[1] ?? 0) * step * DT;
    if (scenarioName === 'crouch') {
      // The Gauntlet crouch input changes gameplay height. Stress the visual rig
      // through its crouch and lean rig API at 24 cm, scaled by fighter height.
      view.animation.request({
        phase01: phase, ttl: 0.1,
        procedural(rig, p, weight) {
          const bend = Math.sin(Math.PI * p) ** 2 * weight;
          rig.crouch(0.24 * bend);
          rig.lean(0.35 * bend);
        },
      });
    }
    if (scenarioName === 'channel') view.animation.request({ clip: 'cast_channel', time01: phase, ttl: 0.1 });
    view.animate(state, DT);
    if (step % 6 === 0) onFrame?.(step, body.scene, view);
  }
  return view;
}

export function sceneBoneDeltas(scene, body, inverseRest) {
  const inv = scene.matrixWorld.clone().invert();
  return body.boneNames.map((name, i) => new Matrix4()
    .multiplyMatrices(inv, scene.getObjectByName(name.replaceAll('.', '')).matrixWorld)
    .multiply(inverseRest[i]));
}
