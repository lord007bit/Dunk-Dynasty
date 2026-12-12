import {
  detectCapabilities,
  Renderer,
  WebGL2Renderer,
  type CapabilityReport,
  type RenderBackend,
  type RendererOptions,
} from '@dd/engine';

type RendererPreference = 'webgpu' | 'webgl2' | undefined;

export interface RendererSelection {
  renderer: RenderBackend;
  canvas: HTMLCanvasElement;
  report: CapabilityReport;
}

/** Select WebGPU first, then WebGL2; a canvas used for WebGPU must be replaced before GL fallback. */
export async function createRendererWithFallback(
  initialCanvas: HTMLCanvasElement,
  options: RendererOptions,
  replaceCanvas: () => HTMLCanvasElement,
  preference?: RendererPreference,
): Promise<RendererSelection> {
  const report = await detectCapabilities();
  let canvas = initialCanvas;
  let renderer: RenderBackend | null = null;
  let attemptedWebGpu = false;

  if (report.webgpu.supported && preference !== 'webgl2') {
    attemptedWebGpu = true;
    try {
      renderer = await Renderer.create(canvas, options);
      report.webgpu.deviceCreated = true;
      report.rendererMode = 'webgpu';
    } catch (error) {
      report.webgpu.error = String((error as Error).message ?? error);
      report.webgpu.supported = false;
      options.logger?.error('WebGPU renderer init failed; trying WebGL2 fallback', report.webgpu.error);
    }
  }

  if (!renderer && report.webgl2.supported && preference !== 'webgpu') {
    if (attemptedWebGpu) canvas = replaceCanvas();
    try {
      renderer = WebGL2Renderer.create(canvas, options);
      report.rendererMode = 'webgl2';
      options.logger?.info('using WebGL2/OpenGL ES fallback', renderer.deviceLabel);
    } catch (error) {
      report.webgl2.error = String((error as Error).message ?? error);
      report.webgl2.supported = false;
      options.logger?.error('WebGL2 fallback init failed', report.webgl2.error);
    }
  }

  if (!renderer) {
    report.rendererMode = 'no-renderer';
    const details = [report.webgpu.error, report.webgl2.error].filter(Boolean).join('; ') || 'no supported graphics backend';
    throw new Error(details);
  }
  return { renderer, canvas, report };
}

export function requestedRendererPreference(): RendererPreference {
  const value = new URLSearchParams(location.search).get('renderer');
  return value === 'webgpu' || value === 'webgl2' ? value : undefined;
}
