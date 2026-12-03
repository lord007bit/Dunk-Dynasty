import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
await page.goto('http://127.0.0.1:4173/bench.html');
try { await page.waitForSelector('body[data-bench="ok"], body[data-bench="error"]', { timeout: 40000 }); } catch {}
await page.waitForTimeout(4000);
await page.evaluate(() => window.__bench.cam(0.8, 0.05, 5.0, -1.7, 0.9, -0.4));
await page.waitForTimeout(400);
await page.screenshot({ path: 'logs/char-frontal-fixed.png' });
await page.evaluate(() => window.__bench.cam(0, 1.45, 6, -1.7, 0, -0.4));
await page.waitForTimeout(400);
await page.screenshot({ path: 'logs/char-overhead-fixed.png' });
await browser.close();
console.log('shots saved');
