import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { AnimationMixer, Group, Vector3 } from 'three';
import { applyCharacterArt, characterArtTitle } from '../src/character-art.js';
import { candidates, fighterRoster } from '../src/roster-data.js';
import { readRig } from './helpers/glb.mjs';

test('each playable identity adds its own finish on the existing skeleton', async () => {
  const titles = new Set(fighterRoster.map(({ id }) => characterArtTitle(id)));
  assert.equal(titles.size, fighterRoster.length);
  assert.equal(titles.has(undefined), false);

  for (const { id } of fighterRoster) {
    const { scene } = await readRig(id);
    const title = characterArtTitle(id);
    const bases = [];
    const meshes = [];
    scene.updateMatrixWorld(true);
    scene.traverse((node) => {
      if (node.isSkinnedMesh) bases.push({ node, geometry: node.geometry, skeleton: node.skeleton });
    });
    const grip = scene.getObjectByName('sockethandR');
    const before = grip.getWorldPosition(new Vector3());
    assert.equal(applyCharacterArt(scene, id), true, id);
    assert.equal(applyCharacterArt(scene, id), false, id);
    assert.equal(scene.userData.forgeCharacterArt, title, id);
    assert.deepEqual(grip.getWorldPosition(new Vector3()), before, id);

    scene.traverse((node) => {
      if (node.isMesh && node.name.startsWith(title)) meshes.push(node);
    });
    assert(meshes.length > 0, id);
    for (const node of meshes) {
      assert(node.parent.isBone && node.material.isMeshStandardMaterial, node.name);
      assert(node.geometry.hasAttribute('position') && node.geometry.hasAttribute('color'), node.name);
      assert(bases.some(({ skeleton }) => skeleton.bones.includes(node.parent)), node.name);
    }
    for (const { node, geometry, skeleton } of bases) {
      assert.equal(node.geometry, geometry, id);
      assert.equal(node.skeleton, skeleton, id);
    }
  }
});

test('hero face protection follows the animated head and candidates preserve the source presentation', async () => {
  const source = new Group();
  for (const { id } of candidates) {
    assert.equal(characterArtTitle(id), undefined, id);
    assert.equal(applyCharacterArt(source, id), false, id);
  }
  assert.equal(source.children.length, 0);

  for (const id of ['oath-01-ninja', 'oath-02-ninja']) {
    const { scene, animations } = await readRig(id);
    applyCharacterArt(scene, id);
    const head = scene.getObjectByName('head');
    const protection = head.children.find((node) => node.isMesh && node.name.startsWith(characterArtTitle(id)));
    assert(protection, id);
    const before = protection.localToWorld(new Vector3());
    const mixer = new AnimationMixer(scene);
    const attack = animations.find(({ name }) => name === 'attack_1');
    mixer.clipAction(attack).play();
    mixer.update(0.35);
    assert(protection.localToWorld(new Vector3()).distanceTo(before) > 0.01, id);
  }
});
