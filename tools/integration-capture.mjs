// Headless integration captures (SwiftShader, fixed 30 Hz). Serve a build on 5190 first: npx vite preview --port 5190
import { createRequire } from 'node:module';
const require = createRequire('/usr/local/lib/node_modules_global/');
const { chromium } = require('playwright');
const out = '/home/claude/charcater-forge/docs/integration-evidence/';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
async function open(url) {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  page.setDefaultTimeout(600000);
  page.on('pageerror', (e) => errors.push(`${url}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(`${url}: ${m.text()}`); });
  await page.addInitScript(() => {
    let t = 0; const raf = window.requestAnimationFrame.bind(window);
    window.__limit = Infinity; performance.now = () => t; window.__simT = () => t / 1000;
    window.requestAnimationFrame = (cb) => raf(() => { if (t / 1000 < window.__limit - 1e-6) t += 1000 / 30; cb(t); });
    try { localStorage.clear(); } catch {}
  });
  await page.goto(url);
  return page;
}
const until = (page, s) => page.evaluate(() => window.__simT()).then((now) => page.waitForFunction((x) => window.__simT() >= x, now + s));
const shot = (page, name) => page.screenshot({ path: out + name, type: 'jpeg', quality: 82 });

// 1) Duel with an Arsenal polearm, then an Ability Matrix cast from the forge fighter.
{
  const page = await open('http://127.0.0.1:5190/?quality=fixed&player=oath-01-ninja&rival=oath-02-ninja&pw=spear');
  await page.waitForFunction(() => !document.getElementById('start').disabled && document.getElementById('start').textContent.includes('Enter'));
  await page.selectOption('#opponent', 'dummy');
  await page.click('#start');
  await page.waitForFunction(() => window.__abilityMatrix);
  await until(page, 1.5);
  await shot(page, '1-duel-spear-idle.jpg');
  const cast = await page.evaluate(async () => { const r = await window.__abilityMatrix.cast(0); return { ok: r?.ok, reason: r?.reason ?? null, uid: r?.uid }; });
  console.log('cast', cast);
  for (const t of [0.25, 0.6, 1.2]) { await until(page, t === 0.25 ? 0.25 : t === 0.6 ? 0.35 : 0.6); await shot(page, `2-cast-${t}s.jpg`); }
  await page.close();
}
// 2) Duel with a firearm: aim from the weapon's own muzzle.
{
  const page = await open('http://127.0.0.1:5190/?quality=fixed&player=oath-02-sorcerer&rival=oath-01-ninja&pw=sidearm');
  await page.waitForFunction(() => !document.getElementById('start').disabled && document.getElementById('start').textContent.includes('Enter'));
  await page.selectOption('#opponent', 'dummy');
  await page.click('#start');
  await until(page, 1.2);
  await page.keyboard.down('f'); await until(page, 0.6); await shot(page, '3-firearm-aim.jpg'); await page.keyboard.up('f');
  await page.close();
}
// 3) Gauntlet: a light string driven through the polished playMove.
{
  const page = await open('http://127.0.0.1:5190/?quality=fixed&mode=gauntlet&wave=1&player=oath-01-ninja');
  await page.waitForFunction(() => window.cinderGauntlet?.game, null, { timeout: 600000 });
  await page.evaluate(() => window.cinderGauntlet.unpause());
  await until(page, 2);
  await shot(page, '4-gauntlet-wave1.jpg');
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => window.cinderGauntlet.hold(null, { light: true }));
    await until(page, 0.2); await shot(page, `5-gauntlet-string-${i + 1}.jpg`); await until(page, 0.15);
  }
  const hud = await page.evaluate(() => window.cinderGauntlet.hud());
  console.log('gauntlet hud', JSON.stringify(hud).slice(0, 300));
  await page.close();
}
console.log('errors', errors.length, errors.slice(0, 8));
await browser.close();
