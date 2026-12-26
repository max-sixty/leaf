/** Playwright `test.extend` fixtures wiring isolated session env, worker-scoped
 *  template caching, temporary Leaf servers, and watched `context` / `page`
 *  defaults with strict teardown ordering (watches drain before servers stop). */
import path from "node:path";
import { test as base, expect } from "playwright/test";
import { type LeafHost, startLeafHost } from "./leaf-host.ts";
import {
  createPageTemplateCache,
  createServeFixture,
  type PageTemplateCache,
  type ServeFixture,
} from "./serve.ts";
import { createIsolatedSession, type IsolatedSession } from "./session.ts";
import {
  bindWatchedBrowser,
  type WatchedBrowser,
  wrapWorkerBrowser,
} from "./watches.ts";

export interface LeafTestOptions {
  /** Whether the layout-shift health watch runs on pages opened in this test. */
  watchShifts: boolean;
  /** Optional Chromium CPU slowdown factor (from `LEAF_CPU_THROTTLE`). */
  cpuThrottle: number | null;
}

interface LeafTestFixtures {
  isolatedSession: IsolatedSession;
  serve: ServeFixture;
  watchedBrowser: WatchedBrowser;
}

interface LeafWorkerFixtures {
  workerSession: IsolatedSession;
  leafHost: LeafHost;
  pageTemplates: PageTemplateCache;
}

export const test = base.extend<LeafTestOptions & LeafTestFixtures, LeafWorkerFixtures>(
  {
    watchShifts: [true, { option: true }],
    cpuThrottle: [null, { option: true }],

    // Route `browser.newContext()` and `browser.newPage()` through the active test's
    // `watchedBrowser` so no browser-creation path bypasses health watches or teardown.
    browser: [
      async ({ browser }, use) => {
        await use(wrapWorkerBrowser(browser));
      },
      { scope: "worker" },
    ],

    workerSession: [
      async ({}, use) => {
        const session = createIsolatedSession();
        try {
          await use(session);
        } finally {
          session.cleanup();
        }
      },
      { scope: "worker" },
    ],

    leafHost: [
      async ({ workerSession }, use) => {
        const host = startLeafHost(workerSession.env);
        try {
          await use(host);
        } finally {
          host.dispose();
        }
      },
      { scope: "worker" },
    ],

    pageTemplates: [
      async ({ leafHost, workerSession }, use) => {
        await use(createPageTemplateCache(leafHost, workerSession));
      },
      { scope: "worker" },
    ],

    isolatedSession: async ({}, use) => {
      const session = createIsolatedSession();
      try {
        await use(session);
      } finally {
        session.cleanup();
      }
    },

    serve: async ({ isolatedSession, pageTemplates, leafHost }, use, testInfo) => {
      const fixture = createServeFixture(
        isolatedSession.dir,
        isolatedSession.env,
        pageTemplates,
        leafHost,
      );
      try {
        await use(fixture);
      } finally {
        const pages = fixture.servers.map(({ pageDir }) => pageDir);
        await fixture.stopAll();
        if (testInfo.status !== testInfo.expectedStatus) {
          for (const page of pages) {
            await testInfo.attach(`${path.basename(page)}-events.jsonl`, {
              path: path.join(page, "events.jsonl"),
            });
          }
        }
      }
    },

    // Auto-bound to `browser` and dependent on `serve` (lazy, zero cost when unused)
    // so every page/context opened via `page`, `context`, `browser.newContext()`, or
    // `browser.newPage()` drains watches and closes BEFORE `serve` stops its servers.
    watchedBrowser: [
      async ({ browser, serve: _serve, watchShifts, cpuThrottle }, use, testInfo) => {
        const { watched, unbind } = bindWatchedBrowser(browser, {
          watchShifts,
          cpuThrottle,
        });
        try {
          await use(watched);
        } finally {
          unbind();
          const bodyPassed = testInfo.status === testInfo.expectedStatus;
          await watched.finish({ drainWatches: bodyPassed });
        }
      },
      { auto: true },
    ],

    // Override Playwright's default `context` and `page` fixtures so tests using
    // `async ({ page })` or `async ({ context })` cannot bypass health watches.
    // Playwright merges all other context options automatically via instrumentation;
    // pass `javaScriptEnabled` explicitly because `createWatchedContext` reads it
    // before calling `browser.newContext`.
    context: async ({ watchedBrowser, javaScriptEnabled }, use) => {
      const context = await watchedBrowser.newContext(
        javaScriptEnabled !== undefined ? { javaScriptEnabled } : undefined,
      );
      await use(context);
    },

    page: async ({ context }, use) => {
      await use(await context.newPage());
    },
  },
);

export { expect };
