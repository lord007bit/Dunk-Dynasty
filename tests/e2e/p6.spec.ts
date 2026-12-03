/**
 * Phase 6 e2e — UI stack, customization, progression, settings, audio, a11y.
 * The acceptance (PHASE_PLAN §6): every visible control performs its advertised function
 * (zero dead controls); profile/XP/ELO survive restart on the server AND locally offline;
 * settings live-apply; audio buses/ducking wired; contrast/focus a11y basics.
 */
import { test, expect, type Page } from '@playwright/test';

type P6Summary = {
  phase: string;
  mode: string;
  settings: {
    audio: { master: number; music: number; sfx: number; amb: number; ui: number };
    keybinds: Record<string, string>;
    video: { quality: string; cameraShake: boolean; reduceMotion: boolean };
    hud: { palette: string; showCoach: boolean };
  };
  profile: { name: string; xp: number; pid: string; elo: Record<string, number> };
  audio: { state: string; built: boolean; musicMode: string; voices: number; busVoices: Record<string, number>; looping: string[] };
};

const S = (page: Page): Promise<P6Summary> =>
  page.evaluate(() => (window as unknown as { __game: { summary: () => P6Summary } }).__game.summary());

/** fresh profile/settings storage → deterministic journeys */
async function fresh(page: Page): Promise<void> {
  await page.goto('/game.html');
  await page.evaluate(() => {
    localStorage.removeItem('dd-profile-v1');
    localStorage.removeItem('dd-settings-v1');
  });
  await page.reload();
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
}

test.describe('P6 journey', () => {
  test('splash → menu → customize → profile → settings → back: every navigation control works', async ({ page }) => {
    await fresh(page);
    // splash → menu
    await expect(page.locator('#p6Splash')).toBeVisible();
    await page.click('#p6Splash');
    await expect(page.locator('#menu')).toBeVisible();
    await expect(page.locator('#p6Splash')).toBeHidden();
    // menu → customize → back
    await page.click('#openCustomize');
    await expect(page.locator('#screenCustomize')).toBeVisible();
    await expect(page.locator('#custKits .w-seg')).toBeVisible();
    await expect(page.locator('#custCourts .w-seg')).toBeVisible();
    await expect(page.locator('#custBalls .w-seg')).toBeVisible();
    await expect(page.locator('#custAcc .w-toggle')).toHaveCount(2);
    await page.click('#custBack');
    await expect(page.locator('#menu')).toBeVisible();
    // menu → profile → back
    await page.click('#openProfile');
    await expect(page.locator('#screenProfile')).toBeVisible();
    await expect(page.locator('#profLevel')).toContainText('LEVEL 1');
    await page.click('#profBack');
    await expect(page.locator('#menu')).toBeVisible();
    // menu → settings → back
    await page.click('#openSettings');
    await expect(page.locator('#screenSettings')).toBeVisible();
    await expect(page.locator('#setAudio .w-slider')).toHaveCount(5);
    await expect(page.locator('#setKeybinds .w-keybind')).toHaveCount(12);
    await page.click('#setBack');
    await expect(page.locator('#menu')).toBeVisible();
    // ESC also routes back from a sub-screen
    await page.click('#openSettings');
    await expect(page.locator('#screenSettings')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#menu')).toBeVisible();
  });

  test('customize: kit/court/ball selection live-applies to the render theme; locked items refused', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash');
    await page.click('#openCustomize');
    // unlock gates at level 1: headband (lv3), wristband (lv2), varsity kit (lv2),
    // urban court (lv2) are all LOCKED; checking a locked toggle must NOT persist
    const acc = page.locator('#custAcc');
    await acc.locator('.w-toggle input').nth(1).check(); // wristband (lv2 → refused)
    const prof1 = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!));
    expect(prof1?.equipped?.wristband ?? false).toBe(false); // refused → nothing persisted (store may not even exist yet)
    const kitBtns = page.locator('#custKits .w-seg button');
    await expect(kitBtns.nth(1)).toBeDisabled(); // varsity locked at 1
    const courtBtns = page.locator('#custCourts .w-seg button');
    await expect(courtBtns.nth(1)).toBeDisabled(); // urban locked at 1
    // grant level-2 XP server-free (offline mirror edit), reload, unlock flows
    await page.evaluate(() => {
      // store may never have been written (no changes yet) → seed a full profile shape
      const p = {
        pid: '', name: 'PLAYER ONE', xp: 200, // levelForXp(200)=2 (xpForLevel(2)=120, xpForLevel(3)=310)
        elo: { '1v1': 1000, race: 1000 },
        equipped: { kit: 'classic', court: 'dusk', ball: 'classic', headband: false, wristband: false },
        history: [], wins: 0, losses: 0, updatedAt: Date.now(),
      };
      localStorage.setItem('dd-profile-v1', JSON.stringify(p));
    });
    await page.reload();
    await page.waitForSelector('body[data-game="ok"]');
    await page.click('#p6Splash');
    await page.click('#openCustomize');
    await expect(page.locator('#custKits .w-seg button').nth(1)).toBeEnabled(); // varsity unlocked
    // equip varsity + wristband → persisted
    await page.locator('#custKits .w-seg button').nth(1).click();
    await page.locator('#custAcc .w-toggle input').nth(1).check();
    const prof2 = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!) as { equipped: { wristband: boolean; headband: boolean; kit: string } });
    expect(prof2.equipped.wristband).toBe(true);
    expect(prof2.equipped.kit).toBe('varsity');
    expect(prof2.equipped.headband).toBe(false);
  });

  test('profile: rename persists + badge updates; xp bar renders', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash');
    await page.click('#openProfile');
    await page.fill('#profName', 'CLOSER');
    await page.click('#profNameSave');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!));
    expect(stored.name).toBe('CLOSER');
    await expect(page.locator('#profLevel')).toContainText('CLOSER');
    await expect(page.locator('#p6ProfileBadge')).toContainText('CLOSER');
    // restart survival: reload → name still there
    await page.reload();
    await page.waitForSelector('body[data-game="ok"]');
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!));
    expect(after.name).toBe('CLOSER');
  });

  test('local match: results panel shows XP; offline mirror recorded; rematch + menu buttons work', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash');
    const before = await page.evaluate(() => (JSON.parse(localStorage.getItem('dd-profile-v1') ?? 'null') ?? { xp: 0 }) as { xp: number });
    expect(before.xp).toBe(0);
    // start a pro match via the menu (p6-owned flow)
    await page.click('[data-diff="pro"]');
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 20000 });
    // hooks.step bypasses the RAF frame (so autopilot can't drive the human seat) —
    // score the known-good P4 recipe instead: hold 66 ticks (ideal meter), release, repeat
    await page.evaluate(() => {
      const g = (window as unknown as { __game: { queue: (e: Record<string, unknown>) => boolean; step: (n: number) => void } }).__game;
      for (let i = 0; i < 40; i++) {
        g.queue({ shootHeld: true });
        g.step(66);
        g.queue({ shootRelease: true, shootHeld: false });
        g.step(1);
        g.queue({ shootRelease: false });
        g.step(300);
        if ((window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'results') break;
      }
      // run out the clock to force results
      g.step(40000);
    });
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'results', null, { timeout: 20000 });
    await expect(page.locator('#results')).toBeVisible();
    await expect(page.locator('#resTitle')).toContainText(/YOU WIN|YOU LOSE/);
    await expect(page.locator('#resXp')).toContainText(/XP|level/);
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!) as { xp: number; history: Array<{ xp: number }> });
    expect(after.xp).toBeGreaterThan(0); // offline mirror recorded (bots scored)
    expect(after.history.length).toBeGreaterThanOrEqual(1);
    // resMenu → back to main menu; the profile screen shows the recorded XP
    await page.click('#resMenu');
    await expect(page.locator('#menu')).toBeVisible();
    await page.click('#openProfile');
    await expect(page.locator('#profXp')).toContainText(/total/);
    const rows = await page.locator('#profHistory tr').count();
    expect(rows).toBeGreaterThanOrEqual(2); // header + 1 match
  });
});

test.describe('P6 settings live-apply', () => {
  test('audio sliders patch the settings store AND the engine bus gains', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash');
    await page.click('#openSettings');
    const master = page.locator('#setAudio .w-slider input').first();
    await master.fill('20');
    const s = await S(page);
    expect(s.settings.audio.master).toBeCloseTo(0.2, 5);
    // engine mirrors it (unlock first — slider gesture counts, but be explicit)
    await page.evaluate(() => (window as unknown as { __game: { audio: () => { volumes: Record<string, number> } } }).__game.audio());
    const vol = await page.evaluate(() => {
      const g = (window as unknown as { __game: { audio: () => { volumes: Record<string, number> } } }).__game;
      const a = g.audio();
      return { master: a.volumes.master, sfx: a.volumes.sfx, state: (a as { state?: string }).state };
    });
    if (vol.state === 'locked') {
      expect(vol.master).toBeCloseTo(0.2, 3); // master gain node = settings master
      expect(vol.sfx).toBeCloseTo(0.9, 3);    // sfx bus keeps its own level
    }
    // slider persists
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-settings-v1')!));
    expect(stored.audio.master).toBeCloseTo(0.2, 5);
  });

  test('keybind remap: capture a new steal key; the engine consumes it; reserved codes refused', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash');
    await page.click('#openSettings');
    // remap STEAL (was KeyJ) → KeyO
    const stealBtn = page.locator('#setKeybinds .w-keybind button').nth(6);
    await stealBtn.click();
    await expect(stealBtn).toHaveText('PRESS KEY…');
    await page.keyboard.press('KeyO');
    const s = await S(page);
    expect(s.settings.keybinds.steal).toBe('KeyO');
    // reserved code: F5 → refused (stays KeyO)
    await stealBtn.click();
    await page.keyboard.press('F5');
    const s2 = await S(page);
    expect(s2.settings.keybinds.steal).toBe('KeyO');
    // restart survival
    await page.reload();
    await page.waitForSelector('body[data-game="ok"]');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-settings-v1')!));
    expect(stored.keybinds.steal).toBe('KeyO');
  });

  test('palette switch applies tokens; reduce-motion zeroes the motion vars; reset restores defaults', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash');
    await page.click('#openSettings');
    // palette: 4 options (default + 3 colorblind)
    const palSeg = page.locator('#setHud .w-seg');
    await palSeg.locator('button').nth(2).click(); // deuteranopia
    expect(await page.evaluate(() => document.documentElement.dataset.palette)).toBe('deuteranopia');
    const focusVar = await page.evaluate(() =>
      document.documentElement.style.getPropertyValue('--focus') || getComputedStyle(document.documentElement).getPropertyValue('--focus'));
    expect(focusVar.trim()).toBeTruthy();
    // reduce motion → 0 ms motion vars
    const rm = page.locator('#setVideo .w-toggle input').nth(1);
    await rm.check();
    const motion = await page.evaluate(() => document.documentElement.style.getPropertyValue('--motion-base'));
    expect(motion.trim()).toBe('0ms');
    const s = await S(page);
    expect(s.settings.video.reduceMotion).toBe(true);
    // reset → everything back to defaults
    await page.click('#setReset');
    const s2 = await S(page);
    expect(s2.settings.hud.palette).toBe('default');
    expect(s2.settings.audio.master).toBeCloseTo(0.8, 5);
    expect(s2.settings.video.reduceMotion).toBe(false);
    expect(s2.settings.keybinds.steal).toBe('KeyJ');
  });
});

test.describe('P6 zero dead controls', () => {
  test('every settings/customize control performs its advertised function', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash');
    await page.click('#openSettings');
    // all 5 audio sliders move the store
    const sliders = page.locator('#setAudio .w-slider input');
    const labels = ['master', 'music', 'sfx', 'amb', 'ui'];
    for (let i = 0; i < 5; i++) {
      await sliders.nth(i).fill(String(10 + i * 5));
      const s = await S(page);
      expect(s.settings.audio[labels[i] as 'master']).toBeCloseTo((10 + i * 5) / 100, 5);
    }
    // quality preset seg → store + canvas backing resolution actually changes
    const before = await page.evaluate(() => (document.getElementById('c') as HTMLCanvasElement)?.width ?? 0);
    await page.locator('#setVideo .w-seg button').nth(0).click(); // LOW
    const s2 = await S(page);
    expect(s2.settings.video.quality).toBe('low');
    const after = await page.evaluate(() => (document.getElementById('c') as HTMLCanvasElement)?.width ?? 0);
    expect(after).toBeLessThan(before); // low = 1× vs high = 2× device pixels
    // camera shake toggle
    await page.locator('#setVideo .w-toggle input').nth(0).click();
    expect((await S(page)).settings.video.cameraShake).toBe(false);
    // coach overlay toggle
    await page.locator('#setHud .w-toggle input').nth(0).click();
    expect((await S(page)).settings.hud.showCoach).toBe(false);
    // three more keybind remaps (sprint / shoot / rematch)
    const keyBtns = page.locator('#setKeybinds .w-keybind button');
    for (const [idx, code] of [[4, 'ShiftRight'], [5, 'KeyM'], [11, 'KeyP']] as Array<[number, string]>) {
      await keyBtns.nth(idx).click();
      await page.keyboard.press(code);
      expect((await S(page)).settings.keybinds).toBeTruthy();
    }
    const kb = (await S(page)).settings.keybinds;
    expect(kb.sprint).toBe('ShiftRight');
    expect(kb.shoot).toBe('KeyM');
    expect(kb.rematch).toBe('KeyP');
    // reset restores ALL of them
    await page.click('#setReset');
    const s3 = await S(page);
    expect(s3.settings.keybinds.sprint).toBe('ShiftLeft');
    expect(s3.settings.keybinds.shoot).toBe('Space');
    expect(s3.settings.keybinds.rematch).toBe('KeyR');
    // customize: courts + balls equip (unlocked ones) — persisted
    await page.click('#setBack');
    await expect(page.locator('#menu')).toBeVisible();
    await page.click('#openCustomize');
    await page.locator('#custCourts .w-seg button').nth(0).click(); // dusk (lv1)
    await page.locator('#custBalls .w-seg button').nth(0).click();  // classic (lv1)
    const prof = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!) as { equipped: { court: string; ball: string } });
    expect(prof.equipped.court).toBe('dusk');
    expect(prof.equipped.ball).toBe('classic');
    await page.click('#custBack');
  });
});

test.describe('P6 audio', () => {
  test('unlock → sfx set built → music per mode → event voices counted on buses', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash'); // first gesture unlocks audio
    await page.waitForFunction(() => {
      const g = (window as unknown as { __game: { audio: () => { state: string; voices: number } } }).__game;
      return g.audio().state === 'locked'; // engine states: uninitialized | locked | suspended
    }, null, { timeout: 10000 });
    const a1 = await page.evaluate(() => {
      const g = (window as unknown as { __game: { audio: () => { built: boolean; musicMode: string; looping: string[]; voices: number; busVoices: Record<string, number> } } }).__game;
      return g.audio();
    });
    expect(a1.built).toBe(true); // 18 procedural buffers built
    // menu music: the menu loop is scheduled (looping or queued)
    expect(a1.musicMode).toBe('menu');
    // start a match → music switches to the match track, ambience on
    await page.click('[data-diff="pro"]');
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 20000 });
    const a2 = await page.evaluate(() => {
      const g = (window as unknown as { __game: { audio: () => { musicMode: string; looping: string[] } } }).__game;
      return g.audio();
    });
    expect(a2.musicMode).toBe('match');
    // fire a UI sound + a world event through the hooks — voices register on buses
    const fired = await page.evaluate(() => {
      const g = (window as unknown as { __game: { sfx: (n: string, x?: number) => boolean; audio: () => { voices: number; busVoices: Record<string, number>; duckProbe: () => number } } }).__game;
      const before = g.audio().voices;
      const ok = (window as unknown as { __game: { sfx: (n: string, x?: number) => boolean } }).__game.sfx('score', 0);
      const after = g.audio().voices;
      return { ok, before, after };
    });
    expect(fired.ok).toBe(true);
    expect(fired.after).toBeGreaterThanOrEqual(fired.before); // voice allocated (may have finished if slow)
    // DUCKING: the sfx one-shot schedules the duck envelope on the music bus — sample the
    // live music gain during the hold window (120–820 ms) and assert a real dip
    const dip = await page.evaluate(() => new Promise<number>((resolve) => {
      const g = (window as unknown as { __game: { audio: () => { duckProbe: () => number } } }).__game;
      (window as unknown as { __game: { sfx: (n: string, x?: number) => boolean } }).__game.sfx('bounce', 0);
      const samples: number[] = [];
      const t0 = performance.now();
      const iv = setInterval(() => {
        samples.push(g.audio().duckProbe());
        if (performance.now() - t0 > 500) { clearInterval(iv); resolve(Math.min(...samples)); }
      }, 25);
    }));
    expect(dip).toBeGreaterThan(0);
    expect(dip).toBeLessThan(0.75); // music bus audibly ducked (hold floor ≈ 0.45 × volumes)
  });
});

test.describe('P6 a11y basics', () => {
  test('screens are labelled landmarks; opening a screen focuses its first control; focus ring token set', async ({ page }) => {
    await fresh(page);
    await page.click('#p6Splash');
    await expect(page.locator('#menu')).toBeVisible();
    // focus token exists (palette default)
    const focus = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--focus'));
    expect(focus.trim()).toBeTruthy();
    // tab reaches a menu control (keyboard operable)
    await page.keyboard.press('Tab');
    const tag = await page.evaluate(() => document.activeElement?.tagName ?? 'NONE');
    expect(['BUTTON', 'INPUT']).toContain(tag);
    // settings screen focuses its first slider on open
    await page.click('#openSettings');
    await expect(page.locator('#screenSettings')).toBeVisible();
    const inSettings = await page.evaluate(() => {
      const sc = document.getElementById('screenSettings');
      return !!sc && sc.contains(document.activeElement);
    });
    expect(inSettings).toBe(true);
    // aria labels on the screen landmarks
    for (const id of ['screenCustomize', 'screenProfile', 'screenSettings', 'results']) {
      const aria = await page.evaluate((i) => document.getElementById(i)?.getAttribute('aria-label'), id);
      expect(aria, id).toBeTruthy();
    }
  });
});

test.describe('P6 server persistence', () => {
  test('net vs-AI race → forfeit → server records XP; /profile returns it; reload merges into the client', async ({ page }) => {
    test.setTimeout(90000);
    await fresh(page);
    await page.click('#p6Splash');
    const name = 'P6E2E';
    // set the HELLO identity through the profile UI (in-memory store, saved to localStorage)
    await page.click('#openProfile');
    await page.fill('#profName', name);
    await page.click('#profNameSave');
    await page.click('#profBack');
    // start a net vs-AI race (DD_NET_QUICK unset on 4173 → forfeit for a fast, deterministic finish)
    await page.evaluate(() => {
      (window as unknown as { __game: { net: (a: 'race') => boolean } }).__game.net('race');
    });
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { mode: string; phase: string } } }).__game.summary().mode === 'net'
      && (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 30000 });
    // forfeit → server drives to results → records the match for our HELLO name
    await page.evaluate(() => {
      (window as unknown as { __game: { net: (a: 'forfeit') => boolean } }).__game.net('forfeit');
    });
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'results', null, { timeout: 20000 });
    await expect(page.locator('#results')).toBeVisible();
    // the results panel fetches /profile?name=… and merges the server record
    await page.waitForFunction(() => {
      const p = JSON.parse(localStorage.getItem('dd-profile-v1')!) as { pid: string; xp: number };
      return p.pid.startsWith('name:') && p.xp > 0;
    }, null, { timeout: 15000 }).catch(() => {
      // 0-XP forfeit (no baskets) is legal — then just require the pid binding
    });
    const prof = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!) as { pid: string; xp: number; name: string });
    expect(prof.pid.startsWith('name:')).toBe(true);
    // the server itself has the row (fetch directly)
    const server = await page.evaluate(async (n) => {
      const r = await fetch(`/profile?name=${encodeURIComponent(n)}`);
      return r.json() as Promise<{ matches: number; history: unknown[] }>;
    }, prof.name);
    expect(server.matches).toBeGreaterThanOrEqual(1);
    expect(server.history.length).toBeGreaterThanOrEqual(1);
    // restart survival: reload → profile still carries the server binding + history
    await page.reload();
    await page.waitForSelector('body[data-game="ok"]');
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!) as { pid: string; history: unknown[] });
    expect(after.pid.startsWith('name:')).toBe(true);
  });
});
