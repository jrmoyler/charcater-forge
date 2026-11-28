import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import core from '../data/lab-assets.json' with { type: 'json' };
import { commit, modelSource, repo, roster } from '../src/roster-data.js';

const directory = new URL('../public/models/', import.meta.url);
await mkdir(directory, { recursive: true });
const entries = new Map(core.assets.map((asset) => [asset.file, asset]));
for (const entry of roster) {
  const file = `${entry.id}.glb`;
  const existing = entries.get(file);
  if (existing && existing.sha256 !== entry.sha256) throw new Error(`Conflicting source checksums for ${file}`);
  entries.set(file, { ...entry, file, repo, commit, path: modelSource(entry) });
}

function verify(asset, bytes) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== asset.sha256 || bytes.toString('ascii', 0, 4) !== 'glTF' || (asset.bytes && bytes.length !== asset.bytes)) {
    throw new Error(`Invalid model bytes: ${asset.id} (SHA-256 ${hash})`);
  }
}

async function stage(asset) {
  const destination = new URL(asset.file, directory);
  const existing = await readFile(destination).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing) {
    verify(asset, existing);
    return;
  }

  const origin = `https://raw.githubusercontent.com/${asset.repo}/${asset.commit}/${asset.path}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(45000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      verify(asset, bytes);
      const partial = new URL(`${asset.file}.${process.pid}.part`, directory);
      try {
        await writeFile(partial, bytes);
        await rename(partial, destination);
      } finally {
        await rm(partial, { force: true });
      }
      return;
    } catch (error) {
      if (attempt === 3) throw new Error(`Could not stage ${asset.id}: ${error.message}`, { cause: error });
      await setTimeout(attempt * 650);
    }
  }
}

const queue = [...entries.values()];
let next = 0;
await Promise.all(Array.from({ length: 10 }, async () => {
  while (next < queue.length) await stage(queue[next++]);
}));
console.log(`Staged ${entries.size} verified GLBs.`);
