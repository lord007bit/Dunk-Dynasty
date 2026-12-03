import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
page.on('console', (m) => console.log('[' + m.type() + ']', m.text().slice(0, 300)));
await page.goto('http://127.0.0.1:4173/decode-probe.html');
try {
  await page.waitForSelector('body[data-decode-err], body[data-decode]', { timeout: 90000 });
  const err = await page.getAttribute('body', 'data-decode-err');
  if (err) console.log('DECODE ERROR:', err);
  else console.log(JSON.stringify(JSON.parse(await page.getAttribute('body', 'data-decode')), null, 1));
} catch {
  console.log('TIMEOUT — dumping state');
  console.log('attrs:', await page.evaluate(() => JSON.stringify({ decode: document.body.getAttribute('data-decode'), err: document.body.getAttribute('data-decode-err') })));
}
await browser.close();
