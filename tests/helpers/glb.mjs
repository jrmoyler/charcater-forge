import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export async function readRig(name) {
  const source = await readFile(new URL(`../../public/models/${name}.glb`, import.meta.url));
  return parseUntexturedGLB(source);
}

export function parseUntexturedGLB(source) {
  const end = 20 + source.readUInt32LE(12);
  const manifest = JSON.parse(source.toString('utf8', 20, end));
  // Preserve real bones, animation data and attachments. Headless Node has no image decoder.
  for (const property of ['images', 'textures', 'samplers', 'materials']) delete manifest[property];
  for (const mesh of manifest.meshes ?? []) for (const primitive of mesh.primitives) delete primitive.material;
  const json = Buffer.from(JSON.stringify(manifest));
  const padding = Buffer.alloc((4 - json.length % 4) % 4, 32);
  const glb = Buffer.concat([source.subarray(0, 20), json, padding, source.subarray(end)]);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(json.length + padding.length, 12);
  const data = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  return new GLTFLoader().parseAsync(data, '');
}
