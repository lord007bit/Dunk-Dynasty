import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('http://127.0.0.1:4173/');
await page.waitForSelector('body[data-boot="ok-webgpu"]', { timeout: 20000 });
await page.waitForTimeout(3000); // auto-orbit to a good angle
await page.screenshot({ path: 'logs/phase1-final-render.png' });
const stats = await page.evaluate(() => ({
  draws: window.__dd.stats.draws, triangles: window.__dd.stats.triangles,
  frameMs: window.__dd.stats.frameMsAvg, pipelines: window.__dd.stats.pipelines,
  scene: window.__dd.sceneInfo(),
  gpu: window.__dd.capability.webgpu.adapterInfo,
  readback: window.__dd.readback ? 'available' : 'none',
}));
console.log(JSON.stringify(stats, null, 2));
await browser.close();
