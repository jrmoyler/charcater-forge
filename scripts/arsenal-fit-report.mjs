// Fits all 60 Arsenal armor pieces on all 30 Aetherion fighter rigs (rest pose) with the same
// src/arsenal/fit.mjs code the browser uses, and writes src/arsenal/fit-report.json.
// Usage: node scripts/arsenal-fit-report.mjs   (after npm run assets)
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { armor, PACK } from '../src/arsenal/registry.mjs';
import { LIMITS, fitArmor, sidesFor } from '../src/arsenal/fit.mjs';
import { bodyFromGLB, pieceFromGLB } from '../src/arsenal/fit-node.mjs';
import { fighterRoster, commit as rosterCommit } from '../src/roster-data.js';

const only = process.argv[2]?.split(',');
const pieces = [];
for (const piece of armor) {
  const bytes = await readFile(new URL(`../public/arsenal/${piece.path}`, import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== piece.sha256) throw new Error(`${piece.id}: staged bytes differ`);
  pieces.push({ piece, input: pieceFromGLB(bytes, piece.bounds) });
}
const fighters = {};
for (const fighter of fighterRoster) {
  if (only && !only.includes(fighter.id)) continue;
  const bytes = await readFile(new URL(`../public/models/${fighter.id}.glb`, import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== fighter.sha256) throw new Error(`${fighter.id}: staged bytes differ`);
  const body = bodyFromGLB(bytes);
  const fits = {};
  for (const { piece, input } of pieces) {
    fits[piece.id] = sidesFor(piece.slot).map((side) => {
      const fit = fitArmor(piece.slot, body, input, side === 'C' ? 'L' : side);
      return { side: fit.side, ok: fit.ok, issues: fit.issues, scale: fit.scale, metrics: fit.metrics };
    });
  }
  fighters[fighter.id] = { sha256: fighter.sha256, fits };
  const ok = Object.values(fits).filter((sides) => sides.every((s) => s.ok)).length;
  console.log(`${fighter.id}: ${ok}/${pieces.length} pieces fit cleanly`);
}
const summary = { pieces: pieces.length, fighters: Object.keys(fighters).length, combinations: 0, clean: 0, flagged: 0, bySlot: {}, byIssue: {} };
for (const { fits } of Object.values(fighters)) {
  for (const [id, sides] of Object.entries(fits)) {
    const slot = armor.find((p) => p.id === id).slot;
    const clean = sides.every((s) => s.ok);
    summary.combinations++;
    summary[clean ? 'clean' : 'flagged']++;
    summary.bySlot[slot] ??= { clean: 0, flagged: 0 };
    summary.bySlot[slot][clean ? 'clean' : 'flagged']++;
    for (const issue of new Set(sides.flatMap((s) => s.issues))) summary.byIssue[issue] = (summary.byIssue[issue] ?? 0) + 1;
  }
}
const report = {
  schemaVersion: 'character-forge/arsenal-fit-report/1', generatedBy: 'scripts/arsenal-fit-report.mjs', pose: 'rest (bind)',
  arsenal: { repo: PACK.repo, commit: PACK.commit }, roster: { commit: rosterCommit }, limits: LIMITS, summary, fighters,
};
await writeFile(new URL('../src/arsenal/fit-report.json', import.meta.url), `${JSON.stringify(report)}\n`);
console.log(JSON.stringify(summary));
