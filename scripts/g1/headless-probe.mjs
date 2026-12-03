// G1 spike: verify WebGPU renders under headless Chromium with software backends.
// Records which launch-flag combination (if any) produces a real rendered frame.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const url = 'file://' + path.resolve('scripts/g1/probe2.html');
const FLAGS = ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage','--disable-gpu-sandbox'];
const attempts = [
  ['run1', FLAGS],
  ['run2', FLAGS],
  ['run3', FLAGS],
];

const results = [];
for (const [name, args] of attempts) {
  let browser = null;
  try {
    browser = await chromium.launch({ channel: 'chromium', args });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url + '#' + name);
    await page.waitForFunction(() => document.title !== 'G1 probe', null, { timeout: 15000 });
    const r = await page.evaluate(() => window.__probe);
    results.push({ attempt: name, ...r, pageErrors: errors.slice(0, 3) });
    if (r.rendered) await page.screenshot({ path: 'logs/g1-headless-render.png' });
  } catch (e) {
    results.push({ attempt: name, error: String(e).slice(0, 300) });
  }
  if (browser) await browser.close();
}
fs.writeFileSync('logs/g1-headless-probe2.json', JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
