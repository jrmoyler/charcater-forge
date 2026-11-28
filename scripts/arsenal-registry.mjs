// Measures the staged, SHA-verified Arsenal pack and writes src/arsenal/registry.data.json.
// Only facts read from the pinned files are recorded here (paths, hashes, bounds, marker positions,
// blade cross-sections); combat classes and derived values are computed in src/arsenal/registry.mjs.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Vector3 } from 'three';
import lab from '../data/lab-assets.json' with { type: 'json' };
import { readGLB, worldPositions } from '../src/arsenal/glb-reader.mjs';

const pack = lab.packs.find((p) => p.id === 'pack:arsenal-forge');
const root = new URL(`../public/${pack.destination}`, import.meta.url);
const manifestBytes = await readFile(new URL(pack.manifest.path, root));
if (createHash('sha256').update(manifestBytes).digest('hex') !== pack.manifest.sha256) throw new Error('Run npm run assets first: manifest checksum mismatch');
const manifest = JSON.parse(manifestBytes);
const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
const vec = (m) => [round(m.elements[12]), round(m.elements[13]), round(m.elements[14])];
const MARKERS = ['grip.primary', 'grip.secondary', 'edge.base', 'edge.tip', 'vfx.muzzle', 'holster'];
const preview = (id) => `assets/previews/${id.replace('arsenal:', 'arsenal-').replaceAll('/', '-')}.webp`;

async function glb(path, sha256) {
  const bytes = await readFile(new URL(path, root));
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== sha256) throw new Error(`${path}: staged bytes do not match the manifest`);
  return readGLB(bytes);
}

function crossSection(model, base, tip) {
  const a = new Vector3(...base), axis = new Vector3(...tip).sub(a);
  const length = axis.length();
  if (length < 1e-3) return null;
  axis.divideScalar(length);
  const radii = [];
  const p = new Vector3();
  for (const chunk of worldPositions(model)) {
    for (let i = 0; i < chunk.positions.length; i += 3) {
      p.set(chunk.positions[i], chunk.positions[i + 1], chunk.positions[i + 2]).sub(a);
      const t = p.dot(axis);
      if (t < 0 || t > length) continue;
      radii.push(p.addScaledVector(axis, -t).length());
    }
  }
  if (!radii.length) return null;
  radii.sort((x, y) => x - y);
  return { p50: round(radii[Math.floor(radii.length * 0.5)]), p90: round(radii[Math.floor(radii.length * 0.9)]), max: round(radii.at(-1)), samples: radii.length };
}

const out = { schemaVersion: 'character-forge/arsenal-registry-data/1', pack: { id: pack.id, repo: pack.repo, commit: pack.commit, artworkRevision: pack.artworkRevision, base: pack.destination }, weapons: [], armor: [], attachments: [], materials: [], props: [] };
const briefs = JSON.parse(await readFile(new URL('../src/arsenal/briefs.json', import.meta.url)).catch(() => '{}'));

for (const asset of manifest.assets) {
  const common = {
    id: asset.id, name: asset.name, family: asset.family, path: asset.path, sha256: asset.sha256, bytes: asset.bytes,
    triangles: asset.triangles, bounds: { min: asset.bounds.min.map((v) => round(v)), max: asset.bounds.max.map((v) => round(v)) },
    preview: preview(asset.id), stage: asset.stage, visualApproval: Boolean(asset.evidence?.visualApproval), rigFit: Boolean(asset.evidence?.rigFit),
  };
  const model = await glb(asset.path, asset.sha256);
  if (asset.kind === 'weapons') {
    const markers = {};
    for (const name of MARKERS) {
      const node = model.byName(name);
      if (node) markers[name] = vec(node.world);
    }
    out.weapons.push({
      ...common,
      lods: asset.lods.map(({ level, path, sha256, bytes, triangles }) => ({ level, path, sha256, bytes, triangles })),
      hitProfile: briefs[asset.id]?.hitProfile ?? null,
      markers,
      section: markers['edge.base'] && markers['edge.tip'] ? crossSection(model, markers['edge.base'], markers['edge.tip']) : null,
    });
  } else if (asset.kind === 'armor') {
    const attach = model.all.find((n) => n.name.startsWith('attach.'));
    out.armor.push({ ...common, slot: asset.family, attach: attach ? { name: attach.name, position: vec(attach.world) } : null, materialNames: model.json.materials?.map((m) => m.name) ?? [] });
  } else if (asset.family === 'attachments') {
    const attach = model.byName('attach.origin');
    out.attachments.push({ ...common, attachKind: asset.name.split(' ').slice(1).join(' ').toLowerCase(), attach: attach ? vec(attach.world) : null });
  } else if (asset.family === 'materials') {
    out.materials.push({ ...common, specimen: asset.name.split(' / ')[0], textures: asset.textures.map(({ path, sha256 }) => ({ path, sha256, map: path.split('/').pop().replace('.png', '') })) });
  } else {
    out.props.push({ ...common, animations: (model.json.animations ?? []).map((a) => a.name ?? 'clip') });
  }
}
await writeFile(new URL('../src/arsenal/registry.data.json', import.meta.url), `${JSON.stringify(out)}\n`);
console.log(`registry data: ${out.weapons.length} weapons, ${out.armor.length} armor, ${out.attachments.length} attachments, ${out.materials.length} materials, ${out.props.length} props`);
