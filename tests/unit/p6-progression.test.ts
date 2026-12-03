/**
 * Phase 6 tests, part 1 — progression & persistence (PHASE_PLAN §6 / MASTER_PLAN D.1.5):
 * XP curve (xpForLevel = round5(120·(n−1)^1.35), MAX 30), matchXp part breakdown,
 * ELO K=32 floor 100, unlock gating, client↔server XP parity, ProfileStore
 * SQLite persistence incl. restart survival (new instance, same file).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import {
  xpForLevel, levelForXp, xpProgress, matchXp, eloUpdate, UNLOCK_TABLE, isUnlocked,
  ProfileStore as ClientProfileStore,
  KITS, COURTS, BALLS,
} from '../../packages/client/src/ui/progression';
import {
  ProfileStore as ServerProfileStore, matchXpServer, eloUpdateServer, ELO,
  type MatchEndInfo,
} from '../../packages/server/src/profiles';

describe('P6 XP curve', () => {
  it('level 1 costs 0 XP (curve passes through origin)', () => {
    expect(xpForLevel(1)).toBe(0);
  });

  it('is 5-rounded and monotonically increasing', () => {
    let prev = 0;
    for (let n = 2; n <= 30; n++) {
      const x = xpForLevel(n);
      expect(x).toBeGreaterThan(prev);
      expect(x % 5).toBe(0);
      prev = x;
    }
  });

  it('matches the documented formula round5(120·(n−1)^1.35)', () => {
    const round5 = (v: number) => Math.round(v / 5) * 5;
    for (const n of [2, 3, 10, 20, 30]) {
      expect(xpForLevel(n)).toBe(round5(120 * Math.pow(n - 1, 1.35)));
    }
  });

  it('levelForXp inverts xpForLevel; xpProgress fills the bar', () => {
    expect(levelForXp(0)).toBe(1);
    const l10 = xpForLevel(10);
    expect(levelForXp(l10)).toBe(10);
    expect(levelForXp(l10 - 1)).toBe(9);
    const prog = xpProgress(l10 + 1);
    expect(prog.level).toBe(10);
    expect(prog.into).toBe(1);
    expect(prog.need).toBe(xpForLevel(11) - l10);
    // past MAX_LEVEL: all XP belongs to level 30, bar full
    const max = xpForLevel(30);
    const over = xpProgress(max + 9999);
    expect(over.level).toBe(30);
    expect(over.need).toBe(0);
  });
});

describe('P6 matchXp (client formula)', () => {
  it('1v1/local: points×10 + steals×15 + blocks×15 + win 50', () => {
    const res = matchXp({ points: 12, steals: 2, blocks: 1, win: true, mode: 'local' });
    expect(res.total).toBe(120 + 30 + 15 + 50);
    const points = res.parts.find((p) => p.label.startsWith('points'));
    expect(points?.xp).toBe(120);
  });

  it('race counts racePoints×3 only; practice counts drills×25 only', () => {
    const race = matchXp({ points: 99, steals: 5, blocks: 5, win: false, mode: 'race', racePoints: 7 });
    expect(race.total).toBe(21);
    const prac = matchXp({ points: 10, steals: 1, blocks: 1, win: false, mode: 'practice', drills: 4 });
    expect(prac.total).toBe(100);
  });

  it('parity: server matchXpServer matches client matchXp for identical inputs', () => {
    const cases: Array<{ mode: '1v1' | 'race'; pts: number; stl: number; blk: number; win: boolean; racePts: number | null }> = [
      { mode: '1v1', pts: 10, stl: 1, blk: 2, win: true, racePts: null },
      { mode: 'race', pts: 24, stl: 3, blk: 1, win: false, racePts: 11 },
      { mode: 'race', pts: 0, stl: 0, blk: 0, win: true, racePts: 5 },
      { mode: '1v1', pts: 24, stl: 3, blk: 0, win: false, racePts: null },
    ];
    for (const c of cases) {
      const client = matchXp({
        points: c.pts, steals: c.stl, blocks: c.blk, win: c.win, mode: c.mode,
        racePoints: c.racePts ?? undefined,
      });
      expect(matchXpServer(c.mode, c.pts, c.stl, c.blk, c.win, c.racePts)).toBe(client.total);
    }
  });
});

describe('P6 ELO', () => {
  it('K=32 symmetric: 1000 vs 1000 win → +16 / −16', () => {
    expect(eloUpdate(1000, 1000, true).delta).toBe(16);
    expect(eloUpdate(1000, 1000, false).delta).toBe(-16);
    expect(eloUpdateServer(1000, 1000, true)).toBe(16);
  });

  it('upsets reward more than expected wins', () => {
    const upset = eloUpdate(800, 1200, true).delta;
    const expected = eloUpdate(1200, 800, true).delta;
    expect(upset).toBeGreaterThan(expected);
  });

  it('floor clamps at 100 (client next; server delta 0 at floor)', () => {
    expect(eloUpdate(100, 2000, false).next).toBe(100);
    expect(eloUpdateServer(100, 2000, false)).toBe(0);
  });

  it('draw moves nothing', () => {
    expect(eloUpdateServer(1000, 1400, null)).toBe(0);
  });
});

describe('P6 unlocks & catalogs', () => {
  it('kit/court/ball/accessory tables have the documented level gates', () => {
    const gate = (kind: string, id: string) => UNLOCK_TABLE.find((u) => u.kind === kind && u.id === id)?.level;
    expect(gate('kit', 'classic')).toBe(1);
    expect(gate('kit', 'varsity')).toBe(2);
    expect(gate('kit', 'volt')).toBe(4);
    expect(gate('kit', 'midnight')).toBe(6);
    expect(gate('court', 'dusk')).toBe(1);
    expect(gate('court', 'urban')).toBe(2);
    expect(gate('court', 'night')).toBe(5);
    expect(gate('ball', 'classic')).toBe(1);
    expect(gate('ball', 'neo')).toBe(3);
    expect(gate('ball', 'neon')).toBe(7);
    expect(gate('accessory', 'headband')).toBe(3);
    expect(gate('accessory', 'wristband')).toBe(2);
  });

  it('isUnlocked gates by level; catalogs reference unlockable ids', () => {
    expect(isUnlocked('volt', 'kit', 3)).toBe(false);
    expect(isUnlocked('volt', 'kit', 4)).toBe(true);
    for (const k of KITS) expect(isUnlocked(k.id, 'kit', 10)).toBe(true);
    for (const c of COURTS) expect(isUnlocked(c.id, 'court', 10)).toBe(true);
    for (const b of BALLS) expect(isUnlocked(b.id, 'ball', 10)).toBe(true);
  });
});

describe('P6 server ProfileStore (SQLite persistence)', () => {
  let file: string;
  beforeEach(() => { file = path.join(os.tmpdir(), `dd-p6-test-${Date.now()}-${Math.floor(Math.random() * 1e6)}.sqlite`); });
  afterEach(() => { for (const suf of ['', '-wal', '-shm']) { try { fs.rmSync(file + suf, { force: true }); } catch { /* tmp */ } } });

  const end = (over: Partial<MatchEndInfo> = {}): MatchEndInfo => ({
    mode: '1v1', winner: 0, names: ['alice', 'bob'], aiSeat: null,
    scores: [10, 6], racePts: null,
    stats: [{ pts: 10, stl: 2, blk: 1 }, { pts: 6, stl: 0, blk: 0 }],
    ...over,
  });

  it('records ranked XP and symmetric ELO for both human seats', () => {
    const st = new ServerProfileStore(file);
    const { perSeat } = st.recordMatch(end());
    expect(perSeat[0].xp).toBe(10 * 10 + 2 * 15 + 1 * 15 + 50); // 195
    expect(perSeat[1].xp).toBe(60);
    expect(perSeat[0].eloDelta).toBe(16);
    expect(perSeat[1].eloDelta).toBe(-16);
    const a = st.getProfile('alice')!;
    expect(a.xp).toBe(195);
    expect(a.elo['1v1']).toBe(1016);
    expect(a.wins).toBe(1);
    expect(a.pid).toBe('name:alice');
    st.close();
  });

  it('vs-AI gives XP but never moves ELO', () => {
    const st = new ServerProfileStore(file);
    st.recordMatch(end({ aiSeat: 1, names: ['solo', 'AI'] }));
    const p = st.getProfile('solo')!;
    expect(p.elo['1v1']).toBe(ELO.start);
    expect(p.matches).toBe(1);
    st.close();
  });

  it('race mode XP includes racePoints×3 and updates elo_race only', () => {
    const st = new ServerProfileStore(file);
    st.recordMatch(end({
      mode: 'race', winner: 0, racePts: [8, 3],
      scores: [12, 4],
      stats: [{ pts: 12, stl: 1, blk: 0 }, { pts: 4, stl: 0, blk: 0 }],
    }));
    const p = st.getProfile('alice')!;
    expect(p.xp).toBe(50 + 8 * 3); // race: rp×3 + win bonus only
    expect(p.elo['race']).toBe(ELO.start + 16);
    expect(p.elo['1v1']).toBe(ELO.start);
    st.close();
  });

  it('RESTART SURVIVAL: a new instance over the same file sees profile + match history', () => {
    const st = new ServerProfileStore(file);
    st.recordMatch(end()); // win: 200 xp
    st.recordMatch(end({ winner: 1, stats: [{ pts: 4, stl: 0, blk: 0 }, { pts: 8, stl: 1, blk: 1 }] })); // loss: 40+15+50? no win → 40+15
    st.close();
    const st2 = new ServerProfileStore(file); // "server restart"
    const a = st2.getProfile('alice')!;
    expect(a.matches).toBe(2);
    expect(a.wins).toBe(1);
    expect(a.losses).toBe(1);
    expect(a.xp).toBe(195 + 40); // loss match: pts4×10 only (no stl/blk/win)
    expect(a.history.length).toBe(2);
    expect(a.history[0].win).toBe(false); // latest first
    st2.close();
  });

  it('ELO accumulates across matches (1016 losing to 984 drops below 1000)', () => {
    const st = new ServerProfileStore(file);
    st.recordMatch(end()); // alice 1000→1016, bob 1000→984
    st.recordMatch(end({ winner: 1, stats: [{ pts: 2, stl: 0, blk: 0 }, { pts: 2, stl: 0, blk: 0 }] }));
    const a = st.getProfile('alice')!;
    // alice (1016) now LOSES to bob (984): expected > 0.5 → delta more negative than −16
    expect(a.elo['1v1']).toBeLessThan(1000);
    st.close();
  });

  it('history is capped at 10 server-side rows per fetch', () => {
    const st = new ServerProfileStore(file);
    for (let i = 0; i < 13; i++) st.recordMatch(end({ winner: i % 2 === 0 ? 0 : 1 }));
    const a = st.getProfile('alice')!;
    expect(a.history.length).toBe(10);
    expect(a.matches).toBe(13);
    st.close();
  });

  it('unknown player → null profile (no phantom rows)', () => {
    const st = new ServerProfileStore(file);
    expect(st.getProfile('nobody')).toBeNull();
    st.close();
  });

  it('client offline mirror + server merge stay consistent (pid flows through)', () => {
    const st = new ServerProfileStore(file);
    st.recordMatch(end());
    const serverProf = st.getProfile('alice')!;
    const local = new ClientProfileStore(null);
    local.recordLocalResult({ points: 6, steals: 1, blocks: 0, win: false, mode: 'local', opponent: 'AI', score: [6, 10] });
    local.mergeServer(serverProf);
    expect(local.data.pid).toBe('name:alice');
    expect(local.data.xp).toBe(serverProf.xp); // server wins on xp (server 200 > local 75)
    expect(local.data.elo['1v1']).toBe(serverProf.elo['1v1']);
    st.close();
  });
});
