import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('console', (m) => { if (!m.text().includes('404')) console.log('[console]', m.text().slice(0, 200)); });
await page.goto('http://127.0.0.1:4173/bench.html');
try { await page.waitForSelector('body[data-bench="ok"], body[data-bench="error"]', { timeout: 40000 }); } catch {}
await page.waitForTimeout(1500);
await page.screenshot({ path: 'logs/bench-dusk.png' });
await browser.close();
