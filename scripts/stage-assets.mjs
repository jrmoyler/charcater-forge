import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import core from '../data/lab-assets.json' with { type: 'json' };
import { commit, modelSource, repo, roster } from '../src/roster-data.js';

const publicDir = new URL('../public/', import.meta.url);
const directory = new URL('models/', publicDir);
await mkdir(directory, { recursive: true });
const entries = new Map(core.assets.map((asset) => [asset.file, asset]));
for (const entry of roster) {
  const file = `${entry.id}.glb`;
  const existing = entries.get(file);
  if (existing && existing.sha256 !== entry.sha256) throw new Error(`Conflicting source checksums for ${file}`);
  entries.set(file, { ...entry, file, repo, commit, path: modelSource(entry) });
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function verify(asset, bytes) {
  const hash = sha256(bytes);
  const glb = asset.file.endsWith('.glb');
  if (hash !== asset.sha256 || (glb && bytes.toString('ascii', 0, 4) !== 'glTF') || (asset.bytes && bytes.length !== asset.bytes)) {
    throw new Error(`Invalid ${glb ? 'model' : 'asset'} bytes: ${asset.id} (SHA-256 ${hash})`);
  }
}

// [arsenal] Optional read-only local checkout of a pinned pack (ARSENAL_MIRROR=/path/to/Aresenal-Forge).
// Bytes from a mirror pass the same SHA-256 verification as downloads; a mismatch falls back to GitHub.
const mirrors = { 'jrmoyler/Aresenal-Forge': process.env.ARSENAL_MIRROR };

async function fetchVerified(asset) {
  const mirror = mirrors[asset.repo];
  if (mirror) {
    const bytes = await readFile(`${mirror.replace(/\/$/, '')}/${asset.path}`).catch(() => null);
    if (bytes) {
      try { verify(asset, bytes); return bytes; } catch { /* fall through to the pinned origin */ }
    }
  }
  const origin = `https://raw.githubusercontent.com/${asset.repo}/${asset.commit}/${asset.path}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      verify(asset, bytes);
      return bytes;
    } catch (error) {
      if (attempt === 3) throw new Error(`Could not stage ${asset.id}: ${error.message}`, { cause: error });
      await setTimeout(attempt * 650);
    }
  }
}

async function stage(asset, base = directory) {
  const destination = new URL(asset.file, base);
  const existing = await readFile(destination).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing) {
    try {
      verify(asset, existing);
      return;
    } catch (error) {
      // A stale pack file from another revision is replaced; a stale core model is still fatal.
      if (base === directory) throw error;
    }
  }
  const bytes = await fetchVerified(asset);
  await mkdir(dirname(fileURLToPath(destination)), { recursive: true });
  const partial = new URL(`${asset.file}.${process.pid}.part`, base);
  try {
    await writeFile(partial, bytes);
    await rename(partial, destination);
  } finally {
    await rm(partial, { force: true });
  }
}

async function run(queue, task, width = 12) {
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < queue.length) await task(queue[next++]);
  }));
}

await run([...entries.values()], (asset) => stage(asset));
console.log(`Staged ${entries.size} verified GLBs.`);

// [arsenal] Full pinned packs: the checksum list is itself pinned by SHA-256, and every file it
// names is verified on download and on reuse. The pack manifest is one of the verified files.
for (const pack of core.packs ?? []) {
  const base = new URL(pack.destination, publicDir);
  const sums = await fetchVerified({ id: `${pack.id}#checksums`, file: 'SHA256SUMS.txt', repo: pack.repo, commit: pack.commit, path: pack.checksums.path, sha256: pack.checksums.sha256 });
  const listed = sums.toString('utf8').trim().split('\n').map((line) => {
    const match = /^([0-9a-f]{64})\s+\*?(\S.*)$/.exec(line.trim());
    if (!match || match[2].includes('..') || match[2].startsWith('/')) throw new Error(`${pack.id}: malformed checksum line "${line}"`);
    return { id: `${pack.id}/${match[2]}`, file: match[2], repo: pack.repo, commit: pack.commit, path: `${pack.root}${match[2]}`, sha256: match[1] };
  });
  const counts = {};
  for (const item of listed) counts[item.file.split('.').pop()] = (counts[item.file.split('.').pop()] ?? 0) + 1;
  for (const [extension, expected] of Object.entries(pack.expect ?? {})) {
    if (counts[extension] !== expected) throw new Error(`${pack.id}: expected ${expected} .${extension} files, checksum list has ${counts[extension] ?? 0}`);
  }
  const manifest = listed.find((item) => item.file === pack.manifest.path);
  if (!manifest || manifest.sha256 !== pack.manifest.sha256) throw new Error(`${pack.id}: manifest checksum does not match the pin`);
  manifest.bytes = pack.manifest.bytes;
  // Remote mode (default on Vercel, opt in locally with ARSENAL_PACK_SOURCE=remote): the ~873 MB pack is
  // not copied into dist. vercel.json rewrites /arsenal/* to the Arsenal Forge deployment, which serves
  // the same pinned files. The build still checks that deployment's manifest against the pin, so a
  // changed or redeployed pack fails the build instead of silently drifting.
  const source = process.env.ARSENAL_PACK_SOURCE ?? (process.env.VERCEL ? 'remote' : 'bundle');
  if (source === 'remote') {
    const origin = process.env.ARSENAL_REMOTE ?? pack.remote;
    const response = await fetch(new URL(manifest.file, origin));
    if (!response.ok) throw new Error(`${pack.id}: remote manifest ${response.status} at ${origin}`);
    const remoteSha = sha256(Buffer.from(await response.arrayBuffer()));
    if (remoteSha !== pack.manifest.sha256) throw new Error(`${pack.id}: remote manifest at ${origin} is ${remoteSha}, pin is ${pack.manifest.sha256}`);
    await mkdir(base, { recursive: true });
    await writeFile(new URL('pack.json', base), `${JSON.stringify({ id: pack.id, repo: pack.repo, commit: pack.commit, checksums: pack.checksums.sha256, files: listed.length, source: 'remote', origin }, null, 2)}\n`);
    console.log(`Arsenal pack served from ${origin} (manifest verified against pin); ${listed.length} files not bundled.`);
    continue;
  }
  // ARSENAL_PACK_EXCLUDE=environment_props,interactive_props,... skips whole asset folders for hosts
  // with an output-size limit. The default stages everything; excluded files are listed in pack.json.
  const excluded = (process.env.ARSENAL_PACK_EXCLUDE ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const skip = (item) => excluded.some((folder) => item.file.startsWith(`assets/${folder}/`));
  await run(listed.filter((item) => !skip(item)), (asset) => stage(asset, base), 16);
  await writeFile(new URL('pack.json', base), `${JSON.stringify({ id: pack.id, repo: pack.repo, commit: pack.commit, checksums: pack.checksums.sha256, files: listed.length, excluded, skipped: listed.filter(skip).length }, null, 2)}\n`);
  console.log(`Staged ${listed.length - listed.filter(skip).length} verified ${pack.id} files (${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}).`);
}
