import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL: 'http://127.0.0.1:4173' },
  webServer: { command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173/toco/' },
  projects: [
    { name: 'iPhone', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
    { name: 'Chromium', use: { browserName: 'chromium' } }
  ]
})
