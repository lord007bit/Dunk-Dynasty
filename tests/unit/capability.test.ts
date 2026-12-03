/** Quality preset suggestion logic (pure). */
import { describe, it, expect } from 'vitest';
import { suggestQualityPreset, CapabilityReport } from '../../packages/engine/src/platform/capability';

const base: CapabilityReport = {
  webgpu: { supported: true, deviceCreated: false, adapterInfo: null, error: null },
  webAudio: true, gamepad: false, userAgent: 'test',
  screen: { w: 1920, h: 1080, dpr: 1 }, rendererMode: 'webgpu', timestamp: 't',
};

describe('quality preset', () => {
  it('webgpu + modest screen → high', () => {
    expect(suggestQualityPreset(base)).toBe('high');
  });
  it('very large pixel count → medium (provisional)', () => {
    expect(suggestQualityPreset({ ...base, screen: { w: 3840, h: 2160, dpr: 2 } })).toBe('medium');
  });
  it('no webgpu → low + honest mode', () => {
    const r: CapabilityReport = { ...base, webgpu: { ...base.webgpu, supported: false }, rendererMode: 'no-webgpu' };
    expect(suggestQualityPreset(r)).toBe('low');
  });
});
