/** Capability detection + honest fallback decision. Retries adapter (GPU process races). */

export interface WebGPUCapability {
  supported: boolean;          // navigator.gpu exists AND adapter acquired
  deviceCreated: boolean;
  adapterInfo: { vendor: string; architecture: string; description: string } | null;
  error: string | null;
}

export interface CapabilityReport {
  webgpu: WebGPUCapability;
  webAudio: boolean;
  gamepad: boolean;
  userAgent: string;
  screen: { w: number; h: number; dpr: number };
  rendererMode: 'webgpu' | 'no-webgpu';
  timestamp: string;
}

async function requestAdapterWithRetry(attempts = 3, delayMs = 400): Promise<GPUAdapter | null> {
  if (!('gpu' in navigator)) return null;
  let adapter: GPUAdapter | null = null;
  for (let i = 0; i < attempts && !adapter; i++) {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter && i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return adapter;
}

export async function detectCapabilities(): Promise<CapabilityReport> {
  const report: CapabilityReport = {
    webgpu: { supported: false, deviceCreated: false, adapterInfo: null, error: null },
    webAudio: typeof AudioContext !== 'undefined' || typeof (window as { webkitAudioContext?: unknown })?.webkitAudioContext !== 'undefined',
    gamepad: typeof navigator !== 'undefined' && 'getGamepads' in navigator,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
    screen: { w: 0, h: 0, dpr: 1 },
    rendererMode: 'no-webgpu',
    timestamp: new Date().toISOString(),
  };
  if (typeof screen !== 'undefined') {
    report.screen = { w: screen.width, h: screen.height, dpr: typeof devicePixelRatio === 'number' ? devicePixelRatio : 1 };
  }
  try {
    const adapter = await requestAdapterWithRetry();
    if (adapter) {
      report.webgpu.supported = true;
      const info = adapter.info ?? {};
      report.webgpu.adapterInfo = { vendor: info.vendor ?? '?', architecture: info.architecture ?? '?', description: info.description ?? '' };
    } else {
      report.webgpu.error = 'requestAdapter returned null';
    }
  } catch (e) {
    report.webgpu.error = String((e as Error).message ?? e);
  }
  report.rendererMode = report.webgpu.supported ? 'webgpu' : 'no-webgpu';
  return report;
}

/** Provisional quality preset from capability + screen (documented; adjusted in P7 with measurements). */
export function suggestQualityPreset(report: CapabilityReport): 'high' | 'medium' | 'low' {
  if (!report.webgpu.supported) return 'low';
  const px = report.screen.w * report.screen.h * report.screen.dpr;
  if (px >= 1920 * 1080 * 1.5) return 'medium';
  return 'high';
}
