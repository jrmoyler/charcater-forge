// Stage the Ability Matrix runtime assets (creature rigs, stone scans, HDRI)
// from the pinned revision in src/abilities/vendor/assets.json into public/,
// at the relative paths the vendored engines request ('./models/drone.glb' …).
// Every file is checked against its SHA-256. A local checkout can be used
// instead of the network with ABILITY_MATRIX_DIR=/path/to/Ability-Matrix.
// Nothing here is loaded up front: the engines fetch these on first use.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import manifest from '../src/abilities/vendor/assets.json' with { type: 'json' };

const publicDir = new URL('../public/', import.meta.url);
const local = process.env.ABILITY_MATRIX_DIR;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function fetchBytes(asset) {
  if (local) {
    const bytes = await readFile(`${local}/${asset.path}`).catch(() => null);
    if (bytes && digest(bytes) === asset.sha256) return bytes;
  }
  const origin = `https://raw.githubusercontent.com/${manifest.repo}/${manifest.commit}/${asset.path}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(90000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw new Error(`Could not stage ${asset.file}: ${error.message}`, { cause: error });
      await setTimeout(attempt * 800);
    }
  }
}

async function stage(asset) {
  const destination = new URL(asset.file, publicDir);
  const existing = await readFile(destination).catch(() => null);
  if (existing && digest(existing) === asset.sha256) return;
  const bytes = await fetchBytes(asset);
  if (digest(bytes) !== asset.sha256 || bytes.length !== asset.bytes) throw new Error(`Checksum mismatch: ${asset.file}`);
  await mkdir(dirname(fileURLToPath(destination)), { recursive: true });
  const partial = new URL(`${asset.file}.${process.pid}.part`, publicDir);
  try {
    await writeFile(partial, bytes);
    await rename(partial, destination);
  } finally {
    await rm(partial, { force: true });
  }
}

const queue = [...manifest.assets];
let next = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < queue.length) await stage(queue[next++]);
}));
console.log(`Staged ${manifest.assets.length} Ability Matrix assets from ${manifest.repo}@${manifest.commit.slice(0, 7)}`);
