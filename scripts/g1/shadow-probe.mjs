import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('http://127.0.0.1:4173/');
await page.waitForSelector('body[data-boot="ok-webgpu"]', { timeout: 20000 });
await page.waitForTimeout(1200);
// override light direction to straight down via console injection (engine handle not exposed; do it by page reload with query? simpler: evaluate is impossible without handle)
// Instead: freeze camera and capture; then analyze ground pixels under objects via readback grid
const rb = await page.evaluate(() => window.__dd.readback(320, 200));
console.log('readback:', JSON.stringify(rb));
await page.screenshot({ path: 'logs/shadow-probe.png' });
await browser.close();
