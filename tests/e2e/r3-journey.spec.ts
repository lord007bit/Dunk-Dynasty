import { test, expect, type Page } from '@playwright/test';

async function enterPlay(page: Page, selector = '[data-diff="rookie"]'): Promise<void> {
  await page.goto('/');
  await expect(page.locator('#menu')).toBeVisible();
  await page.locator(selector).click();
  await expect(page.locator('#menu')).toBeHidden();
  await expect(page.locator('#banner')).toBeHidden({ timeout: 12000 });
}

test('root journey uses keyboard, reaches results, rematches and enters practice', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  await enterPlay(page);
  await expect(page.locator('#score')).toContainText('YOU 0 — 0 AI');
  const before = await page.locator('#c').screenshot();
  await page.keyboard.down('d'); await page.keyboard.down('Shift');
  await page.waitForTimeout(500);
  await page.keyboard.up('d'); await page.keyboard.up('Shift');
  expect((await page.locator('#c').screenshot()).equals(before)).toBe(false);
  for (const key of ['w', 'a', 's', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'j', 'k', 'l', 'u', 'i']) await page.keyboard.press(key);
  await page.keyboard.down('Space');
  await expect(page.locator('#meter')).toBeVisible();
  await page.waitForTimeout(450);
  await page.keyboard.up('Space');
  await expect(page.locator('#meter')).toBeHidden();
  await expect(page.locator('#stats')).toContainText(/fga [1-9]/, { timeout: 5000 });
  await page.locator('#forfeit').click();
  await expect(page.locator('#results')).toBeVisible();
  await expect(page.locator('#resTitle')).toHaveText('AI WINS');
  await page.locator('#resRematch').click();
  await expect(page.locator('#results')).toBeHidden();
  await expect(page.locator('#score')).toHaveText('YOU 0 — 0 AI');
  await page.locator('#returnMenu').click();
  await page.locator('#practice').click();
  await expect(page.locator('#drillProgress')).toContainText('Pickpocket');
  await page.locator('#returnMenu').click();
  await page.locator('#resetPractice').click();
  await expect(page.locator('#netStatus')).toContainText('reset');
  expect(errors).toEqual([]);
});

test('watch mode reaches a natural result with no injected state', async ({ page }) => {
  test.setTimeout(240000);
  await enterPlay(page, '#watch');
  await expect(page.locator('#score')).toContainText('AI 1');
  await expect(page.locator('#results')).toBeVisible({ timeout: 220000 });
  await expect(page.locator('#resTitle')).toContainText(/AI [12] WINS|DRAW/);
  await page.locator('#resRematch').click();
  await expect(page.locator('#score')).toContainText('AI 1 0 — 0 AI');
});

test('visible menu actions, queue cancellation and private seat perspectives', async ({ browser, page }) => {
  await page.goto('/');
  for (const difficulty of ['rookie', 'pro', 'allstar', 'legend']) {
    await page.locator(`[data-diff="${difficulty}"]`).click();
    await expect(page.locator('#menu')).toBeHidden();
    await page.locator('#returnMenu').click();
  }
  await page.locator('#joinRoom').click();
  await expect(page.locator('#netStatus')).toContainText('valid room code');
  await page.locator('#online').click();
  await expect(page.locator('#cancelQueue')).toBeVisible();
  await page.locator('#cancelQueue').click();
  await page.locator('#race').click();
  await expect(page.locator('#menu')).toBeHidden({ timeout: 12000 });
  await page.locator('#returnMenu').click();
  await page.locator('#createRoom').click();
  await expect(page.locator('#netStatus')).toContainText('room', { timeout: 12000 });
  await expect.poll(async () => (await page.locator('#netStatus').textContent())?.match(/room ([A-Z0-9]{4,6})/)?.[1] ?? '').not.toBe('');
  const code = (await page.locator('#netStatus').textContent())!.match(/room ([A-Z0-9]{4,6})/)![1];
  const context = await browser.newContext();
  try {
    const other = await context.newPage(); await other.goto('/');
    await other.locator('#codeInput').fill(code); await other.locator('#joinRoom').click();
    await expect(page.locator('#menu')).toBeHidden({ timeout: 12000 });
    await expect(other.locator('#menu')).toBeHidden({ timeout: 12000 });
    await expect(page.locator('#score')).toContainText('YOU 0 — 0 OPP');
    await expect(other.locator('#score')).toContainText('YOU 0 — 0 OPP');
    await page.locator('#forfeit').click();
    await expect(page.locator('#resTitle')).toHaveText('OPPONENT WINS', { timeout: 12000 });
    await expect(other.locator('#resTitle')).toHaveText('YOU WIN', { timeout: 12000 });
    await expect(other.locator('#resRematch')).toBeHidden();
  } finally { await context.close(); }
});
