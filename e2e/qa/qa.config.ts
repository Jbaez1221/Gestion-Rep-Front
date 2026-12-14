import { defineConfig, devices } from '@playwright/test';

/**
 * QA manual-asistido contra el entorno de demo (ng serve + backend dev con datos de demo):
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/<area>.spec.ts
 * Usa el Chromium de Playwright (no requiere Chrome instalado).
 */
export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  workers: 1,
  reporter: 'list',
  outputDir: '/tmp/repuestos-qa-resultados',
  use: {
    baseURL: process.env['E2E_BASE_URL'] ?? 'http://127.0.0.1:4200',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'es-PE',
    timezoneId: 'America/Lima',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // El Chromium ya instalado en la máquina (la versión de @playwright/test pide otro que no está descargado).
        launchOptions: {
          executablePath:
            process.env['QA_CHROMIUM'] ??
            `${process.env['HOME']}/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell`,
        },
      },
    },
  ],
});
