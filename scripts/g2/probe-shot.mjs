import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 200, height: 200 } });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
page.on('console', (m) => { if (!m.text().includes('404')) console.log('[console]', m.text().slice(0, 250)); });
await page.goto('http://127.0.0.1:4173/texture-probe.html');
try { await page.waitForSelector('body[data-probe="done"]', { timeout: 30000 }); } catch {}
await page.waitForTimeout(500);
for (const [name, expect] of [['canvas', 'red'], ['imagedata', 'green'], ['file', 'gray']]) {
  const el = await page.$('#c');
  await el.screenshot({ path: `logs/texprobe-${name}.png` });
  break; // canvas shows last probe only; element shots per-stage need hooks — keep one
}
console.log('probe data:', JSON.stringify(await page.evaluate(() => window.__texprobe)));
await browser.close();
