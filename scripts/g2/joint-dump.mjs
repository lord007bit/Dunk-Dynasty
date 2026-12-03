import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
await page.goto('http://127.0.0.1:4173/bench.html');
try { await page.waitForSelector('body[data-bench="ok"], body[data-bench="error"]', { timeout: 40000 }); } catch {}
await page.waitForTimeout(1500);
console.log('char0 joints:', JSON.stringify(await page.evaluate(() => window.__bench.dumpJoints ? window.__bench.dumpJoints(0) : 'no hook')));
console.log('char1 joints:', JSON.stringify(await page.evaluate(() => window.__bench.dumpJoints(1))));
await browser.close();
