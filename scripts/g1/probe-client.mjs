import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage();
page.on('console', (m) => console.log(`[${m.type()}]`, m.text().slice(0, 300)));
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
await page.goto('http://127.0.0.1:4173/dev-engine.html');
try { await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-webgl2"], body[data-boot="ok-no-renderer"]', { timeout: 20000 }); } catch {}
console.log('boot:', await page.getAttribute('body', 'data-boot'));
await page.waitForTimeout(1500);
const logs = await page.evaluate(() => (window.__dd?.logs?.() ?? []).map(l => `${l.level}: ${l.msg}`).slice(-15));
console.log('--- engine logs:'); for (const l of logs) console.log(' ', l);
const rb = await page.evaluate(() => window.__dd?.readback?.());
console.log('readback:', JSON.stringify(rb));
await browser.close();
