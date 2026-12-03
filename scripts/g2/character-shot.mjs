import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-vulkan=swiftshader','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });

const model = process.argv[2] ?? '/assets/models/ual-mannequin.glb';
const shots = process.argv[3] ?? 'g2-ual';
await page.goto(`http://127.0.0.1:4173/probe-char.html?model=${model}&clip=Idle_Loop`);
try { await page.waitForSelector('body[data-probe="ok"], body[data-probe="error"]', { timeout: 30000 }); } catch {}
console.log('probe state:', await page.getAttribute('body', 'data-probe'));
await page.waitForTimeout(1200);

const info = await page.evaluate(() => ({
  skin: window.__probe.skinInfo,
  error: window.__probe.error,
  evalError: window.__probe.evalError,
  clips: window.__probe.clips.length,
  stats: window.__probe.stats(),
  readbackIdle: null,
}));
console.log('skin info:', JSON.stringify(info.skin));
console.log('stats:', JSON.stringify(info.stats));
console.log('errors:', errors.length ? errors.slice(0, 6) : 'none');

await page.screenshot({ path: `logs/${shots}-idle.png` });
const rbIdle = await page.evaluate(() => window.__probe.readback(320, 240));

// pose 2: a clearly different pose
await page.evaluate(() => window.__probe.setPoseTime(0));
const rbBind = await page.evaluate(() => window.__probe.readback(320, 240));
await page.evaluate(() => window.__probe.play('Jog_Fwd_Loop'));
await page.waitForTimeout(700);
await page.screenshot({ path: `logs/${shots}-jog.png` });
const rbJog = await page.evaluate(() => window.__probe.readback(320, 240));
console.log('readback bind :', JSON.stringify(rbBind));
console.log('readback idle :', JSON.stringify(rbIdle));
console.log('readback jog  :', JSON.stringify(rbJog));
await browser.close();
