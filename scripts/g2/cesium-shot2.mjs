import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
await page.goto('http://127.0.0.1:4173/probe-char.html?model=/assets/models/cesium-man.glb&clip=clip-0&r=5&ty=0.9&el=0.2');
try { await page.waitForSelector('body[data-probe="ok"], body[data-probe="error"]', { timeout: 30000 }); } catch {}
await page.waitForTimeout(1000);
await page.screenshot({ path: 'logs/g2-cesium-walk.png' });
console.log('done');
await browser.close();
