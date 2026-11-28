import { AnimationMixer, Euler, Group, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const fighters = [
  { id: 'kiln', title: 'Kiln Ninja', model: 'oath-01-ninja', weapon: 'katana', color: 0xff8153 },
  { id: 'rime', title: 'Rime Ninja', model: 'oath-02-ninja', weapon: 'greatsword', color: 0x84cfff },
];

export const clips = {
  idle: 'idle_combat', move: 'run', light: 'attack_1', heavy: 'attack_2',
  cast: 'cast_release', dodge: 'dodge', guard: 'idle_combat', stagger: 'hit', down: 'death',
};

const loader = new GLTFLoader();
export async function loadFighter(definition) {
  const url = (name) => `${import.meta.env.BASE_URL}models/${name}.glb`;
  const [body, weapon] = await Promise.all([
    loader.loadAsync(url(definition.model)), loader.loadAsync(url(definition.weapon)),
  ]);
  return mountFighter(body, weapon);
}

export function mountFighter(body, weapon) {
  const root = new Group();
  root.add(body.scene);
  root.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.frustumCulled = false;
  });

  const find = (scene, name) => {
    const node = scene.getObjectByName(name.replaceAll('.', ''));
    if (!node) throw new Error(`Required rig or equipment socket missing: ${name}`);
    return node;
  };
  const socket = find(body.scene, 'socket.hand.R');
  const arm = find(body.scene, 'forearm.R');
  const grip = find(weapon.scene, 'grip.primary');
  const base = find(weapon.scene, 'edge.base');
  const tip = find(weapon.scene, 'edge.tip');
  const pivot = new Group();
  socket.add(pivot);
  pivot.add(weapon.scene);
  weapon.scene.updateMatrixWorld(true);
  weapon.scene.position.copy(weapon.scene.worldToLocal(grip.getWorldPosition(new Vector3()))).negate();
  weapon.scene.traverse((node) => { if (node.isMesh) node.castShadow = true; });

  const mixer = new AnimationMixer(body.scene);
  const actions = new Map(body.animations.map((clip) => [clip.name, mixer.clipAction(clip)]));
  for (const name of Object.values(clips)) {
    if (!actions.has(name)) throw new Error(`Required motion clip missing: ${name}`);
  }
  let current;
  const orientation = new Quaternion();
  const localAim = new Quaternion();
  const guardBase = new Quaternion();
  let guardApplied = false;
  const twist = new Euler(-Math.PI / 2, 0, 0);
  const sampleBase = new Vector3();
  const sampleTip = new Vector3();

  function pose(state) {
    if (guardApplied) arm.quaternion.copy(guardBase);
    guardApplied = false;
    root.position.set(state.x, 0, state.z);
    // Aetherion rigs are authored facing +Z. Lab headings are [sin(yaw), cos(yaw)].
    root.rotation.y = state.yaw;
    const action = actions.get(clips[state.mode]);
    const duration = action.getClip().duration;
    if (current !== action) {
      current?.stop();
      action.play();
      current = action;
    }
    const progress = state.progress;
    action.time = ['idle', 'move'].includes(state.mode)
      ? (state.clock / 30) % duration
      : Math.min(duration - 0.001, progress * duration);
    mixer.update(0);

    if (state.mode === 'light' || state.mode === 'heavy') {
      // The original clips drive the body and grip. Align the weapon arc with the strike window.
      const sweep = (state.mode === 'light' ? 1 : -1) * (1.85 - 3.35 * progress);
      twist.set(1.25, state.yaw + sweep, 0.12, 'YXZ');
      localAim.setFromEuler(twist);
      socket.getWorldQuaternion(orientation);
      pivot.quaternion.copy(orientation.invert().multiply(localAim));
    } else if (state.mode === 'guard') {
      guardBase.copy(arm.quaternion);
      arm.rotateX(-0.53);
      guardApplied = true;
      twist.set(0.1, 0, -0.85, 'YXZ');
      pivot.quaternion.setFromEuler(twist);
    } else {
      twist.set(0.38, 0, -0.24, 'YXZ');
      pivot.quaternion.setFromEuler(twist);
    }
    root.updateMatrixWorld(true);
  }

  function edges() {
    return {
      base: base.getWorldPosition(sampleBase).toArray(),
      tip: tip.getWorldPosition(sampleTip).toArray(),
    };
  }
  return { root, pose, edges };
}
