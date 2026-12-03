import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto('http://127.0.0.1:4173/bench.html');
try { await page.waitForSelector('body[data-bench="ok"]', { timeout: 40000 }); } catch {}
await page.waitForTimeout(1500);
console.log('building-0:', JSON.stringify(await page.evaluate(() => window.__bench.mats('building-0'))));
console.log('fence-l:   ', JSON.stringify(await page.evaluate(() => window.__bench.mats('fence-l'))));
await browser.close();
