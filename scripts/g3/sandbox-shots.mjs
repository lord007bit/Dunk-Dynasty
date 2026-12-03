/** Phase-3 evidence screenshots: boot, dribble, meter charge, ball flight → docs/phase-reports/evidence. */
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const OUT = 'docs/phase-reports/evidence';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  channel: 'chromium',
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
await page.goto('http://127.0.0.1:4173/sandbox.html');
await page.waitForSelector('body[data-sandbox="ok"]', { timeout: 45000 });
await page.waitForFunction(() => window.__sandbox.summary().tick > 150, null, { timeout: 30000 });
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/p3-sandbox-boot.png` });
console.log('[shot] boot');

// dribble: hold W (into the court), mid-dribble frame with ball at socket
await page.keyboard.down('KeyW');
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/p3-sandbox-dribble.png` });
await page.keyboard.up('KeyW');
console.log('[shot] dribble');

// meter charge: teleport to shooting range, hold LMB, capture at ~0.4 s charge
await page.evaluate(() => window.__sandbox.teleport(3.0, 0.0));
await page.waitForTimeout(300);
await page.mouse.move(640, 380);
await page.mouse.down();
await page.waitForTimeout(420);
await page.screenshot({ path: `${OUT}/p3-sandbox-meter.png` });
console.log('[shot] meter (charge', await page.evaluate(() => window.__sandbox.summary().players[0].charge.toFixed(2)), 's)');

// flight: release + catch the ball mid-air
await page.mouse.up();
await page.waitForTimeout(320);
await page.screenshot({ path: `${OUT}/p3-sandbox-flight.png` });
console.log('[shot] flight, possession', (await page.evaluate(() => window.__sandbox.summary().possession.kind)));
await page.waitForTimeout(2000);
const final = await page.evaluate(() => window.__sandbox.summary());
console.log('[final]', JSON.stringify({ event: final.event, score: final.score, ball: final.ball.map((v) => +v.toFixed(2)) }));
await browser.close();
