import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) console.log('[err]', m.text().slice(0, 200)); });
await page.goto('http://127.0.0.1:4173/bench.html');
try { await page.waitForSelector('body[data-bench="ok"], body[data-bench="error"]', { timeout: 40000 }); } catch {}
console.log('bench:', await page.getAttribute('body', 'data-bench'));
console.log('boot error:', await page.evaluate(() => window.__bench?.error));
await page.waitForTimeout(6500); // intro fly-in completes (4.5 s) + auto-orbit settle
await page.screenshot({ path: 'logs/bench-dusk.png' });
console.log('stats:', JSON.stringify(await page.evaluate(() => window.__bench.stats())));
console.log('animators:', JSON.stringify(await page.evaluate(() => window.__bench.animators)));
const rb = await page.evaluate(() => window.__bench.readback(320, 240));
console.log('readback:', JSON.stringify(rb));
await browser.close();
