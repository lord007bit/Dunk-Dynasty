/** Input mapping + buffer window (pure helpers). */
import { describe, it, expect } from 'vitest';
import { DEFAULT_ACTION_MAP, resolveKeyActions, splitBuffer, INPUT_BUFFER_MS, ActionMapDef, InputBufferedAction } from '../../packages/engine/src/input/input';

describe('input', () => {
  it('maps keys to actions', () => {
    expect(resolveKeyActions(DEFAULT_ACTION_MAP, 'KeyW')).toContain('camFwd');
    expect(resolveKeyActions(DEFAULT_ACTION_MAP, 'ArrowLeft')).toContain('camLeft');
    expect(resolveKeyActions(DEFAULT_ACTION_MAP, 'KeyG')).toContain('toggleDebug');
    expect(resolveKeyActions(DEFAULT_ACTION_MAP, 'KeyZ')).toEqual([]);
  });

  it('multiple actions per key are allowed', () => {
    const map: ActionMapDef = { a: { keys: ['Space'] }, b: { keys: ['Space'] } };
    expect(resolveKeyActions(map, 'Space')).toEqual(['a', 'b']);
  });

  it('buffer: fresh within 120 ms, expired after', () => {
    const buffer: InputBufferedAction[] = [
      { action: 'shoot', t: 1000 },
      { action: 'steal', t: 1121 },
      { action: 'old', t: 800 },
    ];
    const { fresh, expired } = splitBuffer(buffer, 1200, INPUT_BUFFER_MS);
    expect(fresh.map((a) => a.action)).toEqual(['steal']);          // 79 ms old
    expect(expired.map((a) => a.action)).toEqual(['shoot', 'old']); // 200 ms / 400 ms old
  });

  it('buffer window is exactly 120 ms inclusive', () => {
    const { fresh } = splitBuffer([{ action: 'edge', t: 80 }], 200, INPUT_BUFFER_MS);
    expect(fresh.length).toBe(1); // 200-80 = 120 ≤ 120
    const { fresh: f2 } = splitBuffer([{ action: 'edge', t: 79 }], 200, INPUT_BUFFER_MS);
    expect(f2.length).toBe(0);   // 121 > 120
  });
});
