// Generate the review matrix and an aggregate from two identical motion-audit runs.
import { readFile, writeFile } from 'node:fs/promises';
import { armor, ARMOR_SLOTS } from '../src/arsenal/registry.mjs';

const [beforePath, afterPath, output = 'docs/armor-fit-evidence'] = process.argv.slice(2);
if (!beforePath || !afterPath) throw new Error('Usage: node scripts/compare-armor-fit.mjs BEFORE AFTER [OUTPUT]');
const [before, after] = await Promise.all([beforePath, afterPath].map(async (file) => JSON.parse(await readFile(file))));
for (const key of ['arsenal', 'roster', 'limits', 'sampleRate', 'motions', 'scenarios', 'weapons']) {
  if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) throw new Error(`Audit inputs differ: ${key}`);
}
const fighters = Object.keys(after.fighters);
if (fighters.length !== 30 || Object.keys(before.fighters).length !== fighters.length) throw new Error('Expected both 30-fighter audits');
const modes = Object.keys(after.motions);
const state = (sides, mode) => {
  if (sides.some((side) => !side.motion)) return 'unmeasured';
  if (sides.some((side) => side.motion[mode].failed)) return 'clipping';
  if (sides.some((side) => side.motion[mode].uncovered)) return 'low-coverage';
  return 'pass';
};
const clean = (sides) => sides.every(({ ok }) => ok);
const bind = { before: 0, after: 0, recovered: 0, regressed: 0 };
const allMotion = { before: 0, after: 0, recovered: 0, regressed: 0 };
const sharedBind = { pairs: 0, measuredPairs: 0, samples: 0, clippedBefore: 0, clippedAfter: 0 };
const bySlot = {};
const byMotion = Object.fromEntries(modes.map((mode) => [mode, {
  before: { pass: 0, clipping: 0, 'low-coverage': 0, unmeasured: 0, sides: 0, samples: 0, clippedSamples: 0, lowCoverageSamples: 0 },
  after: { pass: 0, clipping: 0, 'low-coverage': 0, unmeasured: 0, sides: 0, samples: 0, clippedSamples: 0, lowCoverageSamples: 0 },
}]));
const columns = ['fighter', 'equipment', 'slot', 'bind_before', 'bind_after', 'bind_issues_before', 'bind_issues_after'];
for (const mode of modes) columns.push(`${mode}_before`, `${mode}_after`);
const lines = [columns.join(',')];
for (const fighter of fighters) {
  if (before.fighters[fighter]?.sha256 !== after.fighters[fighter].sha256) throw new Error(`Rig hash mismatch: ${fighter}`);
  for (const piece of armor) {
    const old = before.fighters[fighter].fits[piece.id], now = after.fighters[fighter].fits[piece.id];
    const sides = ARMOR_SLOTS[piece.slot].paired ? 2 : 1;
    if (old?.length !== sides || now?.length !== sides) throw new Error(`Invalid sides: ${fighter} ${piece.id}`);
    const oldOk = clean(old), newOk = clean(now);
    bySlot[piece.slot] ??= { before: 0, after: 0, recovered: 0, regressed: 0 };
    for (const bucket of [bind, bySlot[piece.slot]]) {
      bucket.before += Number(oldOk);
      bucket.after += Number(newOk);
      bucket.recovered += Number(!oldOk && newOk);
      bucket.regressed += Number(oldOk && !newOk);
    }
    if (oldOk && newOk) {
      sharedBind.pairs++;
      if (old.every(({ motion }) => motion) && now.every(({ motion }) => motion)) {
        sharedBind.measuredPairs++;
        for (const mode of modes) {
          sharedBind.samples += old.reduce((total, side) => total + side.motion[mode].frames, 0);
          sharedBind.clippedBefore += old.reduce((total, side) => total + side.motion[mode].failed, 0);
          sharedBind.clippedAfter += now.reduce((total, side) => total + side.motion[mode].failed, 0);
        }
      }
    }
    const issues = (fit) => fit.flatMap(({ side, issues }) => issues.map((issue) => side ? `${side}:${issue}` : issue)).join('|');
    const row = [fighter, piece.id, piece.slot, oldOk ? 'pass' : 'flagged', newOk ? 'pass' : 'flagged', issues(old), issues(now)];
    const oldAll = oldOk && modes.every((mode) => state(old, mode) === 'pass');
    const newAll = newOk && modes.every((mode) => state(now, mode) === 'pass');
    allMotion.before += Number(oldAll);
    allMotion.after += Number(newAll);
    allMotion.recovered += Number(!oldAll && newAll);
    allMotion.regressed += Number(oldAll && !newAll);
    for (const mode of modes) {
      row.push(state(old, mode), state(now, mode));
      for (const [name, fits] of [['before', old], ['after', now]]) {
        const totals = byMotion[mode][name];
        totals[state(fits, mode)]++;
        for (const { motion } of fits) {
          if (!motion) continue;
          totals.sides++;
          totals.samples += motion[mode].frames;
          totals.clippedSamples += motion[mode].failed;
          totals.lowCoverageSamples += motion[mode].uncovered;
        }
      }
    }
    lines.push(row.join(','));
  }
}
await Promise.all([
  writeFile(`${output}/compatibility-matrix.csv`, `${lines.join('\n')}\n`),
  writeFile(`${output}/summary.json`, `${JSON.stringify({ combinations: lines.length - 1, arsenal: after.arsenal, roster: after.roster, limits: after.limits, sampleRate: after.sampleRate, bind, bySlot, allMotion, sharedBind, byMotion }, null, 2)}\n`),
]);
