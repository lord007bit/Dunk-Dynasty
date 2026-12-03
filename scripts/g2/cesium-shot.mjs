import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) console.log('[err]', m.text().slice(0, 160)); });
await page.goto('http://127.0.0.1:4173/probe-char.html?model=/assets/models/cesium-man.glb&clip=Walk');
try { await page.waitForSelector('body[data-probe="ok"], body[data-probe="error"]', { timeout: 30000 }); } catch {}
await page.waitForTimeout(1200);
console.log('skin:', JSON.stringify(await page.evaluate(() => window.__probe.skinInfo)));
await page.screenshot({ path: 'logs/g2-cesium-walk.png' });
await page.evaluate(() => window.__probe.play('Walk'));
await page.waitForTimeout(900);
await page.screenshot({ path: 'logs/g2-cesium-walk2.png' });
console.log('done');
await browser.close();
