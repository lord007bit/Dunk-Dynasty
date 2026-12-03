import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.goto('http://127.0.0.1:4173/probe-char.html?model=/assets/models/ual-mannequin.glb&clip=A_TPose&pose=identity&prim=0');
try { await page.waitForSelector('body[data-probe="ok"], body[data-probe="error"]', { timeout: 30000 }); } catch {}
await page.waitForTimeout(800);
const dump = await page.evaluate(() => window.__probe.dumpSkin());
console.log(JSON.stringify(dump));
await browser.close();
