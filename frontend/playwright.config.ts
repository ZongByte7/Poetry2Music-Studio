import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
const chrome =
  process.env.STUDIO_CHROME ||
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(existsSync)
const python = resolve(process.platform === 'win32' ? '../.venv/Scripts/python.exe' : '../.venv/bin/python')
if (!process.env.STUDIO_E2E_DIR)
  throw new Error('Run node tests/run.mjs to create an isolated test database.')
export default defineConfig({
  testDir: './tests',
  workers: 1,
  retries: 0,
  timeout: 45000,
  reporter: 'list',
  outputDir: resolve(process.env.STUDIO_E2E_DIR, 'browser-results'),
  use: {
    baseURL: 'http://127.0.0.1:18755',
    viewport: { width: 1440, height: 900 },
    screenshot: 'off',
    trace: 'off',
    video: 'off',
    launchOptions: { executablePath: chrome, args: ['--disable-gpu'] },
  },
  webServer: [
    {
      command:
        '"' +
        python +
        '" -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 18754 --no-access-log',
      cwd: '../backend',
      url: 'http://127.0.0.1:18754/api/health',
      reuseExistingServer: false,
      env: {
        STUDIO_DATA_DIR: process.env.STUDIO_E2E_DIR,
        LLM_PROVIDER: 'mock',
        ACE_STEP_MODE: 'mock',
        ACE_STEP_ENABLED: 'true',
      },
    },
    {
      command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 18755 --strictPort',
      url: 'http://127.0.0.1:18755',
      reuseExistingServer: false,
      env: { STUDIO_API_PORT: '18754' },
    },
  ],
})
