/** Quality preset suggestion logic (pure). */
import { describe, it, expect } from 'vitest';
import { suggestQualityPreset, CapabilityReport } from '../../packages/engine/src/platform/capability';

const base: CapabilityReport = {
  webgpu: { supported: true, deviceCreated: false, adapterInfo: null, error: null },
  webgl2: { supported: true, version: 'WebGL 2.0', renderer: 'test', error: null },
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
  it('WebGL2 fallback reports its mode and keeps the low preset', () => {
    const r: CapabilityReport = { ...base, webgpu: { ...base.webgpu, supported: false }, rendererMode: 'webgl2' };
    expect(suggestQualityPreset(r)).toBe('low');
  });

  it('no renderer reports low quality honestly', () => {
    const r: CapabilityReport = { ...base, webgpu: { ...base.webgpu, supported: false }, webgl2: { ...base.webgl2, supported: false }, rendererMode: 'no-renderer' };
    expect(suggestQualityPreset(r)).toBe('low');
  });
});
