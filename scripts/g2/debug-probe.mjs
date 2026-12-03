import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 200, height: 200 } });
page.on('console', (m) => { if (!m.text().includes('404')) console.log('[console]', m.text().slice(0, 250)); });
await page.goto('http://127.0.0.1:4173/debug-probe.html');
try { await page.waitForSelector('body[data-probe="done"], body[data-probe="error"]', { timeout: 30000 }); } catch {}
console.log(JSON.stringify(await page.evaluate(() => window.__dbg), null, 1));
await page.screenshot({ path: 'logs/debug-probe.png' });
await browser.close();
