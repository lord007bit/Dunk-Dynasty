import { defineConfig } from '@playwright/test';
import path from 'node:path';
const outputRoot = path.resolve(process.env.DD_TEST_OUTPUT ?? '.r1-output');
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: path.join(outputRoot, 'playwright'),
  timeout: 60000,
  // sandbox RAF-timing assertions flake under full-suite parallel load (SwiftShader CPU
  // contention — every failure passes in isolation ×3); one retry absorbs scheduler noise
  workers: 1, // P7: timing-measurement tests (D-12 input→photon, meter RAF windows) are
  // invalid under self-induced CPU contention — parallel SwiftShader instances on the 2-core
  // baseline device distort the very timings being asserted; serialize the suite
  retries: 1,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    screenshot: 'off',
    channel: 'chromium',
    launchOptions: {
      ...(process.env.DD_CHROMIUM_PATH ? { executablePath: process.env.DD_CHROMIUM_PATH } : {}),
      // G1-verified flags: enable WebGPU over SwiftShader Vulkan in headless Linux
      args: [
        '--enable-unsafe-webgpu',
        '--enable-features=Vulkan',
        '--use-vulkan=swiftshader',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    },
  },
  webServer: {
    command: 'node dist/server/index.js',
    url: 'http://127.0.0.1:4173/health',
    reuseExistingServer: false,
    timeout: 30000,
    env: { PORT: '4173', DD_LOG_DIR: path.join(outputRoot, 'server-logs') },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  reporter: [['list'], ['json', { outputFile: path.join(outputRoot, 'e2e-results.json') }]],
});
