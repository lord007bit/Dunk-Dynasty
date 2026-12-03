import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) console.log('[err]', m.text().slice(0, 200)); });
await page.goto('http://127.0.0.1:4173/bench.html');
try { await page.waitForSelector('body[data-bench="ok"], body[data-bench="error"]', { timeout: 40000 }); } catch {}
await page.waitForTimeout(1200);
// straight-down view of the char0 area
await page.evaluate(() => window.__bench.cam(0, 1.45, 6, -1.7, 0, -0.4));
await page.waitForTimeout(500);
await page.screenshot({ path: 'logs/char-overhead.png' });
// ground-level frontal, exact probe-like params
await page.evaluate(() => window.__bench.cam(0, 0.1, 4.0, -1.7, 0.9, -0.4));
await page.waitForTimeout(400);
await page.screenshot({ path: 'logs/char-frontal.png' });
console.log('done');
await browser.close();
