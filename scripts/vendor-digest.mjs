// Digest of a vendored tree: sha256 over "<relative path>\0<sha256 of bytes>\n" for every file, sorted.
// Used to pin src/abilities/vendor/sandbox/src against Ability Matrix 6c0f22f (see SOURCE.json).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export function treeDigest(dir) {
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
  walk(dir);
  const lines = files.map((f) => `${relative(dir, f).split('\\').join('/')}\0${createHash('sha256').update(readFileSync(f)).digest('hex')}\n`).sort();
  return { files: lines.length, sha256: createHash('sha256').update(lines.join('')).digest('hex') };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  for (const dir of process.argv.slice(2)) console.log(dir, JSON.stringify(treeDigest(dir)));
}
