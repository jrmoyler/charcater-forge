// Run against Vite with staged assets. Requires Playwright and Chromium.
// CHROMIUM_PATH is optional when Playwright's Chromium is installed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const origin = process.argv[2] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 690 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(new URL('/?mode=gauntlet&capture=1', origin).href);
  await page.waitForFunction(() => window.cinderGauntlet?.view.bodies.has('player'), null, { timeout: 60_000 });
  const results = [];
  for (const scenario of [
    { weapon: 'katana', arch: 'husk', from: 'player', input: { light: true }, distance: 1.3 },
    { weapon: 'longsword', arch: 'husk', from: 'foe', move: 'foe-stab', distance: 1.45 },
    { weapon: 'spear', arch: 'lancer', from: 'foe', move: 'foe-lance', distance: 1.6 },
  ]) {
    await page.evaluate(({ arch, distance }) => {
      const bridge = window.cinderGauntlet;
      bridge.start();
      bridge.game.wavesOn = false;
      const target = bridge.game.spawnFoe(arch, [0, 0, -2.5 + distance]);
      bridge.game.foes.get(target).passive = true;
    }, scenario);
    await page.waitForFunction(() => {
      const { game, view } = window.cinderGauntlet;
      view._sync();
      return view.bodies.size === 2;
    });
    const result = await page.evaluate(async (spec) => {
      const { actionElapsed, actionMove, poseAt } = await import('/src/combat/core/rig.js');
      const bridge = window.cinderGauntlet;
      const { game, view } = bridge;
      const foe = [...game.foes.keys()][0];
      const [attacker, defender] = spec.from === 'player' ? ['player', foe] : [foe, 'player'];
      const fighter = game.host.fighters.get(attacker);
      const body = view.bodies.get(attacker);
      if (spec.input) bridge.drive(spec.input);
      else game.host.attack(attacker, spec.move);
      const swing = fighter.action;
      const move = actionMove(swing);
      const start = swing.startTick;
      const entity = game.host.ucsm.entities.get(defender);
      const hp = () => entity.health + (entity.shields ?? 0);
      let maxEdgeError = 0, maxGripError = 0;
      const hits = [];
      const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
      for (let i = 0; i < move.total + 10 && fighter.action; i++) {
        const before = hp();
        bridge.drive({});
        view._pose(1 / 30);
        const tick = view.renderTick();
        if (hp() < before) hits.push({ tick, age: actionElapsed(swing, tick), damage: before - hp() });
        if (fighter.action?.swingId !== swing.swingId || tick < start) continue;
        const rendered = body.edges();
        const expected = poseAt(fighter, tick);
        maxEdgeError = Math.max(maxEdgeError, distance(rendered.base, expected.edgeA), distance(rendered.tip, expected.edgeB));
        maxGripError = Math.max(maxGripError, distance(body.anchor('handR').toArray(), expected.hand));
      }
      bridge.render();
      return { weapon: spec.weapon, windup: move.windup, active: move.active, start, hits, maxEdgeError, maxGripError };
    }, scenario);
    assert.equal(result.hits.length, 1, `${scenario.weapon} committed exactly one hit`);
    const [hit] = result.hits;
    assert.ok(hit.tick > result.start + result.windup && hit.tick <= result.start + result.windup + result.active, `${scenario.weapon} committed within contact`);
    assert.equal(hit.age, hit.tick - result.start, `${scenario.weapon} displayed its impact pose through hit-stop`);
    assert.ok(result.maxEdgeError < 0.002, `${scenario.weapon} visible edge error: ${result.maxEdgeError} m`);
    assert.ok(result.maxGripError < 0.10, `${scenario.weapon} grip error: ${result.maxGripError} m`);
    results.push(result);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
