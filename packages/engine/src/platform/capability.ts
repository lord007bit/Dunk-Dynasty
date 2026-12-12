/** Capability detection + honest fallback decision. Retries adapter (GPU process races). */

export interface WebGPUCapability {
  supported: boolean;          // navigator.gpu exists AND adapter acquired
  deviceCreated: boolean;
  adapterInfo: { vendor: string; architecture: string; description: string } | null;
  error: string | null;
}

export interface WebGL2Capability {
  supported: boolean;          // WebGL2 context can be created (OpenGL ES 3.0 path)
  version: string | null;
  renderer: string | null;
  error: string | null;
}

export interface CapabilityReport {
  webgpu: WebGPUCapability;
  webgl2: WebGL2Capability;
  webAudio: boolean;
  gamepad: boolean;
  userAgent: string;
  screen: { w: number; h: number; dpr: number };
  rendererMode: 'webgpu' | 'webgl2' | 'no-renderer';
  timestamp: string;
}

async function requestAdapterWithRetry(attempts = 3, delayMs = 400): Promise<GPUAdapter | null> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) return null;
  let adapter: GPUAdapter | null = null;
  for (let i = 0; i < attempts && !adapter; i++) {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter && i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return adapter;
}

function probeWebGL2(): WebGL2Capability {
  if (typeof document === 'undefined') return { supported: false, version: null, renderer: null, error: 'document unavailable' };
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!gl) return { supported: false, version: null, renderer: null, error: 'webgl2 context unavailable' };
    const result: WebGL2Capability = {
      supported: true,
      version: String(gl.getParameter(gl.VERSION) ?? 'WebGL 2'),
      renderer: String(gl.getParameter(gl.RENDERER) ?? 'OpenGL ES 3'),
      error: null,
    };
    // Return this temporary probe context to the browser before the actual renderer is created.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return result;
  } catch (error) {
    return { supported: false, version: null, renderer: null, error: String((error as Error).message ?? error) };
  }
}

export async function detectCapabilities(): Promise<CapabilityReport> {
  const audioWindow = typeof window !== 'undefined' ? window as Window & { webkitAudioContext?: unknown } : null;
  const report: CapabilityReport = {
    webgpu: { supported: false, deviceCreated: false, adapterInfo: null, error: null },
    webgl2: probeWebGL2(),
    webAudio: typeof AudioContext !== 'undefined' || typeof audioWindow?.webkitAudioContext !== 'undefined',
    gamepad: typeof navigator !== 'undefined' && 'getGamepads' in navigator,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
    screen: { w: 0, h: 0, dpr: 1 },
    rendererMode: 'no-renderer',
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
  report.rendererMode = report.webgpu.supported ? 'webgpu' : report.webgl2.supported ? 'webgl2' : 'no-renderer';
  return report;
}

/** Provisional quality preset from capability + screen (documented; adjusted in P7 with measurements). */
export function suggestQualityPreset(report: CapabilityReport): 'high' | 'medium' | 'low' {
  if (report.rendererMode !== 'webgpu' || !report.webgpu.supported) return 'low';
  const px = report.screen.w * report.screen.h * report.screen.dpr;
  if (px >= 1920 * 1080 * 1.5) return 'medium';
  return 'high';
}
