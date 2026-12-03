import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
page.on('console', (m) => console.log('[console]', m.text().slice(0, 200)));
await page.goto('http://127.0.0.1:4173/texture-probe.html');
try { await page.waitForSelector('body[data-probe="done"]', { timeout: 30000 }); } catch {}
console.log(JSON.stringify(await page.evaluate(() => window.__texprobe), null, 1));
await browser.close();
