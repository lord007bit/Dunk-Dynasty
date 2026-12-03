import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
await page.goto('http://127.0.0.1:4173/bench.html');
try { await page.waitForSelector('body[data-bench="ok"]', { timeout: 40000 }); } catch { console.log('boot fail'); }
await page.waitForTimeout(2000);
const nodes = await page.evaluate(() => window.__bench.nodes());
for (const n of nodes) console.log(n.name, n.pos.map((v) => +v.toFixed(2)).join(','), n.skinned ? 'SKINNED' : '');
await browser.close();
