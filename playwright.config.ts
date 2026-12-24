import { defineConfig } from "playwright/test";
import type { LeafTestOptions } from "./tests/e2e/harness/fixtures.ts";
import {
  HANDOVER_DEADLINE_MS,
  SERVED_TIMEOUT_MS,
} from "./tests/e2e/harness/session.ts";

// Matches `FIREFOX_PREFS` in `dev/leaf_dev/browser.py`.
const FIREFOX_PREFS = {
  "ui.prefersReducedMotion": 0,
  "privacy.bounceTrackingProtection.mode": 0,
  "dom.events.testing.asyncClipboard": true,
  "mousewheel.transaction.timeout": 0,
} as const;

function parseCpuThrottle(raw: string | undefined): number | null {
  if (!raw) return null;
  const rate = Number(raw);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(
      `LEAF_CPU_THROTTLE must be a positive number, got ${JSON.stringify(raw)}`,
    );
  }
  return rate;
}

const cpuThrottle = parseCpuThrottle(process.env["LEAF_CPU_THROTTLE"]);

export default defineConfig<LeafTestOptions>({
  testDir: "tests/e2e",
  outputDir: ".tmp/playwright-results",
  timeout: SERVED_TIMEOUT_MS,
  expect: {
    timeout: SERVED_TIMEOUT_MS,
  },
  use: {
    actionTimeout: SERVED_TIMEOUT_MS,
    navigationTimeout: HANDOVER_DEADLINE_MS,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    cpuThrottle,
  },
  projects: [
    {
      name: "smoke",
      testMatch: /smoke\/.*\.spec\.ts/,
      use: { browserName: "chromium" },
    },
    {
      name: "browser",
      testMatch: /browser\/.*\.spec\.ts/,
      use: { browserName: "chromium" },
    },
    {
      name: "journeys",
      testMatch: /journeys\/.*\.spec\.ts/,
      use: { browserName: "chromium" },
    },
    {
      name: "browser-firefox",
      testMatch: /browser\/.*\.spec\.ts/,
      use: {
        browserName: "firefox",
        launchOptions: {
          firefoxUserPrefs: { ...FIREFOX_PREFS },
        },
      },
    },
  ],
});
