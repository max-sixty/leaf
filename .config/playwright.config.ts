import { defineConfig } from "playwright/test";
import type { LeafTestOptions } from "../tests/e2e/harness/fixtures.ts";
import {
  HANDOVER_DEADLINE_MS,
  LINUX_FONTCONFIG,
  SERVED_TIMEOUT_MS,
} from "../tests/e2e/harness/session.ts";

// Firefox's own smooth scroll reads the host's reduced-motion setting, which a
// context's `reduced_motion` emulates only for the page's media queries. On a host
// that asks for reduced motion, every smooth scroll lands in one step while the page
// reads no preference, and a test that needs a scroll under way never has one. So
// Firefox answers no preference, as the page's context does.
//
// Bounce-tracking protection classifies a host the tab passed through without user
// activation, after the host stored state, as a tracker, and logs a console warning on
// the page then showing. Tests serve every page from 127.0.0.1 and navigate by script,
// so any test can trip it, and the browser fixtures fail a test on that warning as on
// one the page raised. Mode 0 (`nsIBounceTrackingProtection.MODE_DISABLED`) leaves the
// feature off.
//
// A page reading the clipboard that another page or program wrote makes Firefox ask
// the user to press a Paste menu first, which no headless run can press, so the read
// never settles and a test waits out its worker. Firefox's own testing switch reads it
// unasked, as Chromium does once its context holds the permission.
//
// Firefox sends a wheel to the box the last wheel scrolled until 1.5 s have passed
// without one (`mousewheel.transaction.timeout`), wherever the pointer has gone since
// within that box, so a wheel over a scrolling box inside a page the last wheel
// scrolled scrolls the page, or the box, by how soon it came. At 0 each wheel scrolls
// what stands under the pointer, as each of Chromium's wheel gestures does.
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

function browserLaunchEnv(): Record<string, string> | undefined {
  if (process.platform !== "linux") return undefined;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  env["FONTCONFIG_FILE"] = LINUX_FONTCONFIG;
  return env;
}

const cpuThrottle = parseCpuThrottle(process.env["LEAF_CPU_THROTTLE"]);
const launchEnv = browserLaunchEnv();
const chromiumLaunchOptions = launchEnv ? { env: launchEnv } : undefined;
const firefoxUse = {
  browserName: "firefox" as const,
  launchOptions: {
    firefoxUserPrefs: { ...FIREFOX_PREFS },
    ...(launchEnv ? { env: launchEnv } : {}),
  },
};

export default defineConfig<LeafTestOptions>({
  testDir: "../tests/e2e",
  outputDir: "../.tmp/test-results/playwright",
  // Playwright's own default, and the results `leaf-dev suite profile` reads.
  reporter: [
    [process.env["CI"] ? "dot" : "list"],
    ["json", { outputFile: "../.tmp/test-results/playwright-results.json" }],
  ],
  globalSetup: "../tests/e2e/harness/global-setup.ts",
  // Leave setup headroom above the handover progress budget so fixture startup
  // does not preempt a stalled handover's stage-specific diagnostic.
  timeout: HANDOVER_DEADLINE_MS + 60_000,
  expect: {
    timeout: SERVED_TIMEOUT_MS,
  },
  use: {
    actionTimeout: SERVED_TIMEOUT_MS,
    navigationTimeout: HANDOVER_DEADLINE_MS,
    viewport: { width: 1200, height: 900 },
    colorScheme: "light",
    // Recorded for every test and dropped where it passes, so it leaves out what costs
    // CPU as a test runs: the screencast, and DOM snapshots, without which Playwright
    // records no network either. A failure keeps the steps, console and source, beside
    // its screenshot, page snapshot and each served page's log. For the network and a
    // picture of each step, run the test again with `--trace on`, though in Firefox its
    // snapshots force layout as a page loads, which the watches report.
    trace: { mode: "retain-on-failure", snapshots: false, screenshots: false },
    screenshot: "only-on-failure",
    cpuThrottle,
  },
  projects: [
    {
      name: "smoke",
      testMatch: /smoke\/.*\.spec\.ts/,
      use: {
        browserName: "chromium",
        ...(chromiumLaunchOptions ? { launchOptions: chromiumLaunchOptions } : {}),
      },
    },
    {
      name: "browser",
      testMatch: /browser\/.*\.spec\.ts/,
      use: {
        browserName: "chromium",
        ...(chromiumLaunchOptions ? { launchOptions: chromiumLaunchOptions } : {}),
      },
    },
    {
      name: "journeys",
      testMatch: /journeys\/.*\.spec\.ts/,
      use: {
        browserName: "chromium",
        ...(chromiumLaunchOptions ? { launchOptions: chromiumLaunchOptions } : {}),
      },
    },
    {
      // On the phone this machine runs, which only `.github/workflows/phone-suite.yaml` starts.
      name: "phones",
      testMatch: /phones\/.*\.spec\.ts/,
      retries: 1,
      workers: 1,
      use: { trace: "off", screenshot: "off" },
    },
    {
      name: "firefox-main",
      testMatch: /browser\/.*\.spec\.ts/,
      grep: /@firefox/,
      use: firefoxUse,
    },
    {
      name: "webkit-main",
      testMatch: /browser\/.*\.spec\.ts/,
      grep: /@webkit/,
      use: { browserName: "webkit" },
    },
    {
      name: "smoke-firefox",
      testMatch: /smoke\/.*\.spec\.ts/,
      use: firefoxUse,
    },
    {
      name: "browser-firefox",
      testMatch: /browser\/.*\.spec\.ts/,
      use: firefoxUse,
    },
    {
      name: "journeys-firefox",
      testMatch: /journeys\/.*\.spec\.ts/,
      use: firefoxUse,
    },
  ],
});
