import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

const testDatabase = join(tmpdir(), `saigon-e2e-${process.pid}-${Date.now()}.sqlite3`);
const backend = resolve('../backend');

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    channel: process.env.PLAYWRIGHT_CHANNEL || (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined),
    viewport: { width: 1440, height: 1000 },
    locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh',
    screenshot: 'only-on-failure',
  },
  webServer: [
    { command: '".venv/Scripts/python.exe" -m uvicorn fake_osrm:app --app-dir tests --host 127.0.0.1 --port 8003', cwd: backend, url: 'http://127.0.0.1:8003/health', reuseExistingServer: false, timeout: 30000 },
    { command: '".venv/Scripts/python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8001', cwd: backend, url: 'http://127.0.0.1:8001/api/v1/places', reuseExistingServer: false, timeout: 30000,
      env: { APP_ACCOUNT_DB_PATH: testDatabase, APP_CORS_ORIGINS: 'http://127.0.0.1:5174', APP_COOKIE_SECURE: 'false', APP_TRAVEL_CAR_URL: 'http://127.0.0.1:8003/routed-car', APP_TRAVEL_FOOT_URL: 'http://127.0.0.1:8003/routed-foot', FITAI_API_KEY: 'e2e-only-not-a-secret', FITAI_BASE_URL: 'http://127.0.0.1:8003/v1', FITAI_MODEL:'Qwen-27B' } },
    { command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5174 --strictPort', url: 'http://127.0.0.1:5174', reuseExistingServer: false, timeout: 30000,
      env: { VITE_API_PROXY_TARGET: 'http://127.0.0.1:8001' } },
  ],
});
