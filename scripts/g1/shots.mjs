import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('http://127.0.0.1:4173/');
await page.waitForSelector('body[data-boot="ok-webgpu"]', { timeout: 20000 });
await page.waitForTimeout(2500);
await page.keyboard.press('KeyA'); // nudge camera for shadow angle variety

await page.screenshot({ path: 'logs/main-canvas.png' });
const rb = await page.evaluate(() => window.__dd.readback());
console.log('offscreen readback:', JSON.stringify(rb));
// per-region analysis: sample 5 rows of the offscreen via a bigger readback
const rb2 = await page.evaluate(() => window.__dd.readback(160, 100));
console.log('small readback:', JSON.stringify(rb2));
const stats = await page.evaluate(() => ({ draws: window.__dd.stats.draws, tris: window.__dd.stats.triangles, objects: window.__dd.stats.counter ? null : null }));
console.log('stats:', JSON.stringify(await page.evaluate(() => ({ draws: window.__dd.stats.draws, triangles: window.__dd.stats.triangles }))));
console.log('scene:', JSON.stringify(await page.evaluate(() => window.__dd.sceneInfo())));
await browser.close();
