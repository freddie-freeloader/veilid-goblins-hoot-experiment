import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 150_000,
  expect: { timeout: 90_000 },
  use: {
    baseURL: "http://127.0.0.1:4173",
    screenshot: "only-on-failure",
    // Playwright 1.49's Chromium 131 has no WebCrypto Ed25519.
    // Goblins signs CapTP with that algorithm. System Chrome does.
    channel: "chrome",
  },
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
