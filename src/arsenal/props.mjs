// [arsenal] Optional Cinder Ring dressing with Arsenal environment / interactive / mechanism props.
// Not wired into src/lab/arena.js. Coordinator call, after createArena(scene, low):
//
//   const { dressArena } = await import('./arsenal/props.mjs');
//   const dressing = await dressArena(scene, { low });
//   // per frame: dressing.update(dt)   (plays mechanism clips)   · on teardown: dressing.dispose()
//
// Props sit outside the fighting floor (ARENA_RADIUS 7.9 m) and outside the brass trim at 8.02 m,
// so they never enter traversal, cover traces or the contact sweep.
import { AnimationMixer, Group } from 'three';
import { props } from './registry.mjs';
import { loadPackGLB } from './mount.mjs';

const DEFAULT_TYPES = [
  'Broken column', 'Weapon rack', 'Training target', 'Field brazier', 'Forge anvil', 'Supply crate',
  'Storage barrel', 'Stone bench', 'Rubble pile', 'Ruin arch fragment', 'Gear drive', 'Signal bell',
];

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 >>> 0) / 4294967296);
}

/**
 * Choose props deterministically. `set` is one of Frontier, Citadel, Foundry, Sanctum, Expedition.
 * Returns registry entries; nothing is loaded.
 */
export function pickArenaProps({ set = 'Foundry', types = DEFAULT_TYPES, count = 10, seed = 7 } = {}) {
  const pool = props.filter((p) => p.set === set && types.includes(p.type));
  const random = rng(seed);
  return [...pool].sort(() => random() - 0.5).slice(0, count);
}

/** Load and place props around the ring. Resolves to { group, entries, update(dt), dispose() }. */
export async function dressArena(scene, { set, types, count = 10, seed = 7, inner = 8.7, outer = 10.4, low = false } = {}) {
  const entries = pickArenaProps({ set, types, count: low ? Math.min(count, 6) : count, seed });
  const random = rng(seed * 31 + 1);
  const group = new Group();
  group.name = 'arsenal arena dressing';
  const mixers = [];
  const loaded = await Promise.all(entries.map((entry) => loadPackGLB(entry).catch((error) => ({ error, entry }))));
  loaded.forEach((gltf, i) => {
    if (gltf.error) return;
    const entry = entries[i];
    const angle = (i / entries.length) * Math.PI * 2 + random() * 0.35;
    const radius = inner + random() * (outer - inner);
    const holder = new Group();
    holder.name = entry.id;
    holder.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
    holder.rotation.y = angle + Math.PI + (random() - 0.5) * 0.6; // face the ring
    holder.add(gltf.scene);
    gltf.scene.traverse((node) => {
      if (!node.isMesh) return;
      node.castShadow = !low;
      node.receiveShadow = true;
    });
    if (gltf.animations?.length) {
      const mixer = new AnimationMixer(gltf.scene);
      mixer.clipAction(gltf.animations[0]).play();
      mixers.push(mixer);
    }
    group.add(holder);
  });
  scene.add(group);
  return {
    group, entries,
    update(dt) { for (const mixer of mixers) mixer.update(dt); },
    dispose() {
      group.removeFromParent();
      group.traverse((node) => {
        if (!node.isMesh) return;
        node.geometry.dispose();
        for (const material of [node.material].flat()) material.dispose();
      });
    },
  };
}
