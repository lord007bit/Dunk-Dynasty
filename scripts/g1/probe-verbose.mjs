import { chromium } from '@playwright/test';
import path from 'node:path';
const url = 'file://' + path.resolve('scripts/g1/probe2.html');
const browser = await chromium.launch({ channel: 'chromium', args: [
  '--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage',
]});
const page = await browser.newPage();
page.on('console', m => { if (/gpu|vulkan|swift|dawn/i.test(m.text())) console.log('[console]', m.text().slice(0,200)); });
await page.goto(url);
try { await page.waitForFunction(() => document.title !== 'G1 probe2', null, { timeout: 30000 }); } catch { console.log('TIMEOUT waiting'); }
console.log(JSON.stringify(await page.evaluate(() => window.__probe ?? null)));
await browser.close();
