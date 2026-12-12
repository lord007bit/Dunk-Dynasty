import { defineConfig } from '@playwright/test';
import path from 'node:path';

const outputRoot = path.resolve(process.env.DD_TEST_OUTPUT ?? '.r1-output/desktop-e2e');
const port = Number(process.env.DD_DESKTOP_TEST_PORT ?? 4174);

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: ['desktop-offline.spec.ts'],
  outputDir: path.join(outputRoot, 'playwright'),
  timeout: 60000,
  workers: 1,
  retries: 0,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: 'chromium',
    screenshot: 'off',
    launchOptions: {
      ...(process.env.DD_CHROMIUM_PATH ? { executablePath: process.env.DD_CHROMIUM_PATH } : {}),
      args: [
        '--no-sandbox', '--disable-dev-shm-usage',
        ...(process.platform === 'linux' ? [
          '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader',
          '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        ] : []),
      ],
    },
  },
  webServer: {
    command: 'node scripts/desktop-test-server.cjs',
    url: `http://127.0.0.1:${port}/health`,
    reuseExistingServer: false,
    timeout: 30000,
    env: {
      PORT: String(port),
      DD_DESKTOP_RENDERER_ROOT: path.resolve('dist/desktop/app'),
    },
  },
  projects: [{ name: 'desktop-offline-browser-diagnostic', use: { browserName: 'chromium' } }],
  reporter: [['list'], ['json', { outputFile: path.join(outputRoot, 'e2e-results.json') }]],
});
