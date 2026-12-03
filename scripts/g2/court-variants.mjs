import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
await page.goto('http://127.0.0.1:4173/bench.html');
try { await page.waitForSelector('body[data-bench="ok"]', { timeout: 40000 }); } catch { console.log('BOOT FAIL'); }
await page.waitForTimeout(5200); // let intro finish
// settled dusk orbit shot
await page.screenshot({ path: 'logs/bench-dusk-settled.png' });
// switch to urban, beauty angle
console.log('court(urban):', await page.evaluate(() => window.__bench.court('urban')));
await page.evaluate(() => window.__bench.cam(0.55, 0.18, 7.6, -1.0, 1.1, -1.6));
await page.waitForTimeout(600);
await page.screenshot({ path: 'logs/bench-urban.png' });
// follow cam on char1
console.log('follow(1):', await page.evaluate(() => window.__bench.follow(1)));
await page.waitForTimeout(2500);
await page.screenshot({ path: 'logs/bench-follow.png' });
// back to dusk
console.log('court(dusk):', await page.evaluate(() => window.__bench.court('dusk')));
const stats = await page.evaluate(() => window.__bench.stats());
console.log('stats:', JSON.stringify(stats));
await browser.close();
console.log('done');
