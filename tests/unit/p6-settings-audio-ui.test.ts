/**
 * Phase 6 tests, part 2 — settings validation, motion spec, audio DSP helpers,
 * palette contrast (a11y), render theme clash-avoidance, screen shake decay.
 * DOM-dependent pieces (ScreenManager, widgets, applyTokens) are covered by e2e.
 */
import { describe, it, expect } from 'vitest';

import {
  DEFAULT_SETTINGS, RESERVED_CODES, SettingsStore, motionMs,
} from '../../packages/client/src/ui/settings-store';
import { duckEnvelope, panFor, distanceGain } from '../../packages/engine/src/audio/audio';
import { contrastRatio, relativeLuminance, PALETTES } from '../../packages/client/src/ui/ui';
import { buildTheme, ScreenShake } from '../../packages/client/src/ui/theme';
import { EVENT_SOUNDS } from '../../packages/client/src/game/sfx';

function stubStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => { map.delete(k); },
    setItem: (k: string, v: string) => { map.set(k, v); },
  } as Storage;
}

describe('P6 settings store', () => {
  it('defaults match the spec (buses, keybinds, quality, palette)', () => {
    const s = new SettingsStore(null).get();
    expect(s.audio).toEqual({ master: 0.8, music: 0.7, sfx: 0.9, amb: 0.55, ui: 0.8 });
    expect(s.keybinds.shoot).toBe('Space');
    expect(s.keybinds.steal).toBe('KeyJ');
    expect(s.video.quality).toBe('high');
    expect(s.video.cameraShake).toBe(true);
    expect(s.video.reduceMotion).toBe(false);
    expect(s.hud.palette).toBe('default');
    expect(s.hud.showCoach).toBe(true);
  });

  it('clamps volumes to [0,1] and rejects invalid keybind codes', () => {
    const st = new SettingsStore(null);
    const s = st.set({ audio: { master: 5, music: -2 }, keybinds: { steal: 'F5!!' } });
    expect(s.audio.master).toBe(1);
    expect(s.audio.music).toBe(0);
    expect(s.keybinds.steal).toBe(DEFAULT_SETTINGS.keybinds.steal); // fallback
  });

  it('rejects reserved browser codes on remap (F5/F11/F12/Tab/Escape)', () => {
    expect(RESERVED_CODES.has('F5')).toBe(true);
    expect(RESERVED_CODES.has('Tab')).toBe(true);
    const st = new SettingsStore(null);
    const s = st.set({ keybinds: { block: 'F11', crossover: 'KeyZ' } });
    expect(s.keybinds.block).toBe('KeyK'); // reserved → keeps default
    expect(s.keybinds.crossover).toBe('KeyZ'); // normal code accepted
  });

  it('persists across store instances (restart survival, localStorage contract)', () => {
    const storage = stubStorage();
    const st = new SettingsStore(storage);
    st.set({ video: { quality: 'low', reduceMotion: true }, hud: { palette: 'deuteranopia' } });
    const st2 = new SettingsStore(storage);
    expect(st2.get().video.quality).toBe('low');
    expect(st2.get().video.reduceMotion).toBe(true);
    expect(st2.get().hud.palette).toBe('deuteranopia');
  });

  it('reset(section) restores exactly that section', () => {
    const st = new SettingsStore(null);
    st.set({ audio: { master: 0.1 }, video: { quality: 'low' } });
    const s = st.reset('audio');
    expect(s.audio.master).toBe(DEFAULT_SETTINGS.audio.master);
    expect(s.video.quality).toBe('low'); // untouched
  });

  it('notifies subscribers on set and on reset', () => {
    const st = new SettingsStore(null);
    let calls = 0;
    const unsub = st.subscribe(() => calls++);
    st.set({ audio: { sfx: 0.5 } });
    st.reset('hud');
    unsub();
    st.set({ audio: { sfx: 0.6 } });
    expect(calls).toBe(2);
  });

  it('get() returns a deep copy (mutation cannot corrupt the store)', () => {
    const st = new SettingsStore(null);
    const s = st.get();
    s.audio.master = 0;
    s.keybinds.shoot = 'Hacked';
    expect(st.get().audio.master).toBe(DEFAULT_SETTINGS.audio.master);
    expect(st.get().keybinds.shoot).toBe('Space');
  });

  it('motionMs honors reduceMotion (0 ms = instant)', () => {
    expect(motionMs(180, { video: { reduceMotion: false, quality: 'high', cameraShake: true } })).toBe(180);
    expect(motionMs(180, { video: { reduceMotion: true, quality: 'high', cameraShake: true } })).toBe(0);
  });
});

describe('P6 audio DSP helpers', () => {
  it('duckEnvelope: rest=1, dips to 1−amount during hold, recovers after release', () => {
    const env = (t: number) => duckEnvelope(t, 0.55, 120, 700, 900);
    expect(env(-1)).toBe(1);
    expect(env(0)).toBe(1);
    expect(env(60)).toBeCloseTo(1 - 0.55 * 0.5, 5); // mid-attack
    expect(env(120)).toBeCloseTo(0.45, 5);          // attack end
    expect(env(500)).toBeCloseTo(0.45, 5);          // hold floor
    expect(env(820)).toBeCloseTo(0.45, 5);          // hold end
    expect(env(1100)).toBeGreaterThan(0.45);        // releasing
    expect(env(1720)).toBeCloseTo(1, 5);            // release done
    expect(env(5000)).toBe(1);
  });

  it('duckEnvelope clamps amount to [0,1]', () => {
    expect(duckEnvelope(500, 5, 120, 700, 900)).toBeCloseTo(0, 5); // full duck
    expect(duckEnvelope(500, -1, 120, 700, 900)).toBeCloseTo(1, 5); // no duck
  });

  it('panFor spans −1…+1 across the court half-width', () => {
    expect(panFor(0, 0, 7.5)).toBe(0);
    expect(panFor(7.5, 0, 7.5)).toBe(1);
    expect(panFor(-7.5, 0, 7.5)).toBe(-1);
    expect(panFor(20, 0, 7.5)).toBe(1); // clamped
  });

  it('distanceGain: unity at ≤ reference, 1/d falloff, floor', () => {
    expect(distanceGain(3)).toBe(1);
    expect(distanceGain(12, 6)).toBeCloseTo(0.5, 5);
    expect(distanceGain(600, 6)).toBeCloseTo(0.12, 5); // floor
    expect(distanceGain(600, 6, 0.5)).toBeCloseTo(0.5, 5);
  });
});

describe('P6 a11y palette contrast (WCAG)', () => {
  it('relativeLuminance anchors: black 0, white 1', () => {
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
  });

  it('contrastRatio: black/white = 21:1; known pair sanity', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 1); // symmetric
    expect(contrastRatio('#777777', '#888888')).toBeLessThan(2);
  });

  it('every palette passes AA for body text (text ≥4.5:1 on bg and panel)', () => {
    for (const [id, p] of Object.entries(PALETTES)) {
      expect(contrastRatio(p.text, p.bg), `${id} text/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.text, p.panel), `${id} text/panel`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.primaryText, p.primary), `${id} primaryText/primary`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('every palette has a visible focus ring distinct from the bg (≥3:1, WCAG non-text)', () => {
    for (const [id, p] of Object.entries(PALETTES)) {
      expect(contrastRatio(p.focus, p.bg), `${id} focus/bg`).toBeGreaterThanOrEqual(3);
    }
  });

  it('danger/success/warn are distinguishable from text for state signaling (≥3:1 on panel)', () => {
    for (const [id, p] of Object.entries(PALETTES)) {
      expect(contrastRatio(p.danger, p.panel), `${id} danger/panel`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(p.success, p.panel), `${id} success/panel`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('P6 render theme + shake', () => {
  it('opponent kit never equals the player kit (clash avoidance)', () => {
    for (const kit of ['classic', 'varsity', 'volt', 'midnight']) {
      const th = buildTheme({ kit, court: 'dusk', ball: 'classic', headband: false, wristband: false });
      expect(th.kit0.primary).not.toBe(th.kit1.primary);
    }
  });

  it('theme carries equipped accessories only for the player side', () => {
    const th = buildTheme({ kit: 'classic', court: 'dusk', ball: 'classic', headband: true, wristband: true });
    expect(th.headband0).toBe(true);
    expect(th.wristband0).toBe(true);
    expect(th.headband1).toBe(false);
    expect(th.wristband1).toBe(false);
  });

  it('ScreenShake: kick raises amp, step decays to rest, disabled shakes nothing', () => {
    const sh = new ScreenShake();
    sh.kick(6);
    const a = sh.step(1 / 120);
    expect(a.x !== 0 || a.y !== 0).toBe(true);
    for (let i = 0; i < 600; i++) sh.step(1 / 120);
    const rest = sh.step(1 / 120);
    expect(Math.abs(rest.x)).toBeLessThan(0.01);
    expect(Math.abs(rest.y)).toBeLessThan(0.01);
    const off = new ScreenShake();
    off.enabled = false;
    off.kick(10);
    expect(off.step(1 / 120)).toEqual({ x: 0, y: 0 });
  });
});

describe('P6 sfx registry', () => {
  it('every gameplay event maps to a synthesized buffer name', () => {
    for (const [ev, def] of Object.entries(EVENT_SOUNDS)) {
      expect(def.name.startsWith('sfx-'), `${ev} → ${def.name}`).toBe(true);
    }
    expect(EVENT_SOUNDS.score).toBeTruthy();
    expect(EVENT_SOUNDS.steal).toBeTruthy();
    expect(EVENT_SOUNDS.block).toBeTruthy();
    expect(EVENT_SOUNDS.bounce).toBeTruthy();
    expect(EVENT_SOUNDS.shotRelease).toBeTruthy();
  });
});
