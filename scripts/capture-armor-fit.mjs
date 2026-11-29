// Requires Playwright and Chromium. Serve this checkout and the PR #6 checkout
// with Vite, copying armor-fit-preview.html and armor-fit-poses.mjs to PR #6.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [before, after, output = 'docs/armor-fit-evidence'] = process.argv.slice(2);
if (!before || !after) throw new Error('Usage: node scripts/capture-armor-fit.mjs BEFORE_ORIGIN AFTER_ORIGIN [OUTPUT]');
const cases = [
  { name: 'belt-sorcerer-bind', fighter: 'oath-01-sorcerer', armor: 'armor/belt/02', angle: 0.34, force: true },
  { name: 'belt-sorcerer-dodge', fighter: 'oath-01-sorcerer', armor: 'armor/belt/02', motion: 'dodgeRight', step: 18, angle: 0.34, force: true },
  { name: 'cloak-sorcerer-cast', fighter: 'oath-02-sorcerer', armor: 'armor/cloak/01', motion: 'cast', step: 24, angle: 2.45 },
  { name: 'bracer-sorcerer-guard', fighter: 'oath-11-sorcerer', armor: 'armor/arm/01', motion: 'guard', step: 24, angle: -0.55, force: true },
];
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const captures = {};
try {
  for (const spec of cases) {
    for (const [version, origin] of [['before', before], ['after', after]]) {
      const page = await browser.newPage({ viewport: { width: 600, height: 650 } });
      await page.goto(new URL('/tools/armor-fit-preview.html', origin).href);
      await page.waitForFunction(() => typeof window.captureArmor === 'function');
      const options = { ...spec, force: Boolean(spec.force && version === 'before') };
      const { jpeg, ...result } = await page.evaluate((params) => window.captureArmor(params), options);
      if (!result.mounted || !jpeg) throw new Error(`${version} ${spec.name}: armor did not render`);
      const name = `${spec.name}-${version}`;
      await writeFile(`${output}/${name}.jpg`, Buffer.from(jpeg, 'base64'));
      captures[name] = { ...options, ...result };
      await page.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(`${output}/captures.json`, `${JSON.stringify(captures, null, 2)}\n`);
