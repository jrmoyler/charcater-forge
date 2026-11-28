// Headless evidence: cast uids from the forge fighter in the Cinder Ring under a fixed 30 Hz clock
// (SwiftShader) and save viewport frames. Serve the build first: `npx vite preview --port 5183`.
//   node scripts/capture-abilities.mjs <out-dir> <uid> [uid ...]   (TIMES=0.2,0.5,0.9,1.6,2.6)
// Playwright is not a dependency; point PLAYWRIGHT_MODULES at a global install.
// Headless time-lapse capture of Ability Matrix casts in the Cinder Ring (fixed 30 Hz clock, SwiftShader).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(process.env.PLAYWRIGHT_MODULES ?? '/usr/local/lib/node_modules_global/');
const { chromium } = require('playwright');
const [outDir, ...uids] = process.argv.slice(2);
const TIMES = (process.env.TIMES ?? '0.25,0.6,1.1,1.9,3.0').split(',').map(Number);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 760, height: 560 } });
page.setDefaultTimeout(900000);
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript(() => {
  // Fixed 30 Hz clock that stops at __limit, so each frame is captured at an exact sim time.
  let t = 0; const raf = window.requestAnimationFrame.bind(window);
  window.__limit = Infinity;
  performance.now = () => t; window.__simT = () => t / 1000;
  window.requestAnimationFrame = (cb) => raf(() => { if (t / 1000 < window.__limit - 1e-6) t += 1000 / 30; cb(t); });
  try { localStorage.clear(); } catch {}
});
await page.goto(`http://127.0.0.1:5183/?quality=fixed&player=${process.env.PLAYER ?? 'oath-01-ninja'}&rival=${process.env.RIVAL ?? 'oath-02-ninja'}`);
await page.waitForFunction(() => !document.getElementById('start').disabled && document.getElementById('start').textContent.includes('Enter'));
await page.selectOption('#opponent', 'dummy');
await page.click('#start');
await page.waitForFunction(() => window.__abilityMatrix);
const report = [];
for (const uid of uids) {
  const t = Date.now();
  // A fresh round per cast: full health, no leftover statuses or regions (reactions can KO the rival).
  await page.evaluate(() => { document.getElementById('reset').click(); window.__abilityMatrix.host?.cooldowns.clear(); });
  { const now = await page.evaluate(() => window.__simT()); await page.waitForFunction((x) => window.__simT() >= x, now + 0.3); }
  await page.evaluate(() => { window.__limit = window.__simT(); });
  const result = await page.evaluate(async (uid) => { const r = await window.__abilityMatrix.cast(uid); return { ok: r.ok, reason: r.reason ?? null }; }, uid);
  const t0 = await page.evaluate(() => window.__simT());
  const shots = [];
  if (result.ok) {
    for (const T of TIMES) {
      await page.evaluate((x) => { window.__limit = x; }, t0 + T);
      await page.waitForFunction((x) => window.__simT() >= x - 1e-6, t0 + T);
      await page.waitForTimeout(400);
      const file = `${outDir}/${uid.replace('/', '__')}-t${T.toFixed(2)}.png`;
      await page.locator('#viewport').screenshot({ path: file });
      shots.push(file);
    }
  }
  const committed = await page.evaluate((uid) => {
    const h = window.__abilityMatrix.host;
    const perf = h.commits.filter((c) => c.uid === uid);
    return { hits: perf.filter((c) => c.type === 'hit').length, types: [...new Set(perf.map((c) => c.type))], diagnostics: h.diagnostics.slice(-3) };
  }, uid);
  report.push({ uid, ...result, ...committed, shots, seconds: Math.round((Date.now() - t) / 1000) });
  console.log(JSON.stringify(report.at(-1)));
  // Let the field settle before the next one.
  await page.evaluate(() => { window.__limit = Infinity; });
  const tEnd = await page.evaluate(() => window.__simT());
  await page.waitForFunction((x) => window.__simT() >= x, tEnd + 0.8);
}
writeFileSync(`${outDir}/report.json`, JSON.stringify({ times: TIMES, report, errors: [...new Set(errors)].slice(0, 50) }, null, 2));
console.log('errors', [...new Set(errors)].slice(0, 10));
await browser.close();
