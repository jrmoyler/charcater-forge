import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const { assets } = JSON.parse(await readFile(new URL('../data/lab-assets.json', import.meta.url), 'utf8'));
const directory = new URL('../public/models/', import.meta.url);
await mkdir(directory, { recursive: true });

function verify(asset, bytes) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== asset.sha256 || bytes.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error(`Invalid model bytes: ${asset.id} (SHA-256 ${hash})`);
  }
}

await Promise.all(assets.map(async (asset) => {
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
  const response = await fetch(origin, { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error(`Could not stage ${asset.id}: GitHub status ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  verify(asset, bytes);
  await writeFile(destination, bytes);
}));
console.log(`Staged ${assets.length} verified GLB assets.`);
