import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 60000,
  outputDir: "../../.specs/checkout-playwright",
  use: { browserName: "chromium", actionTimeout: 8000 },
  reporter: "line",
});
