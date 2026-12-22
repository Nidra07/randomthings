import path from "node:path";
import { defineConfig } from "@playwright/test";

const port = Number(process.env.E2E_PORT || 3100);
const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${port}`;
const e2eDist = ".next-e2e";

const webServer = process.env.E2E_BASE_URL
  ? undefined
  : {
      command: `npm run build && npx tsx src/scripts/seed.ts && npm run start -- -p ${port}`,
      url: baseURL,
      timeout: 300_000,
      reuseExistingServer: !process.env.CI,
      env: {
        DATABASE_PATH: path.join(e2eDist, "e2e.db"),
        APP_SECRET: process.env.APP_SECRET || "e2e-only-local-app-secret-0123456789",
        NEXT_DIST_DIR: e2eDist,
        NEXT_TELEMETRY_DISABLED: "1",
      },
    };

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer,
});
