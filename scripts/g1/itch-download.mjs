// Two-step itch.io free download: game page → Download Now → downloads page → upload button.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, '.r1-output', 'downloads');
const URL = 'https://quaternius.itch.io/universal-animation-library';
const browser = await chromium.launch({ channel: 'chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
try {
  await page.goto(URL, { timeout: 30000 });
  // find the primary download button on the game page
  const candidates = ['.header_nav .community_btn_and_users', 'a.button.btn-download', '.game_grid_widget .download_btn', 'a[class*="btn-download"]', '.header_btn', 'text=Download Now', 'text=Download'];
  let clicked = false;
  for (const sel of candidates) {
    const loc = page.locator(sel).first();
    if (await loc.count() > 0 && await loc.isVisible().catch(() => false)) {
      console.log('clicking:', sel);
      await loc.click({ timeout: 10000 });
      clicked = true;
      break;
    }
  }
  if (!clicked) throw new Error('no download entry button found on game page');
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  console.log('now at:', page.url());
  // itch free flow: modal may appear — take the "skip payment" link if present
  const skip = page.locator('text=No thanks, just take me to the downloads').first();
  if (await skip.count() > 0) {
    console.log('clicking skip-payment link');
    await skip.click({ timeout: 10000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  }
  // on the downloads page, click the first upload's download button
  const dlBtn = page.locator('a.button.download_btn, .download_btn').first();
  await dlBtn.waitFor({ timeout: 20000 });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 300000 }),
    dlBtn.click(),
  ]);
  console.log('suggested:', download.suggestedFilename());
  const p = await download.path();
  fs.mkdirSync(OUT, { recursive: true });
  fs.copyFileSync(p, path.join(OUT, download.suggestedFilename()));
  console.log('SAVED');
} catch (e) {
  console.error('ITCH-DOWNLOAD-FAILED:', String(e).slice(0, 300));
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, 'itch-debug.png') }).catch(() => {});
}
await browser.close();
