/** Playwright `test.extend` fixtures wiring isolated session env, worker-scoped
 *  template caching, temporary Leaf servers, and watched `context` / `page`
 *  defaults with strict teardown ordering (watches drain before servers stop). */
import {
  test as base,
  type BrowserContextOptions,
  expect,
  type Page,
} from "playwright/test";
import {
  createPageTemplateCache,
  createServeFixture,
  type PageTemplateCache,
  type ServeFixture,
} from "./serve.ts";
import { createIsolatedSession, type IsolatedSession } from "./session.ts";
import { openPage } from "./waits.ts";
import { createWatchedBrowser, type WatchedBrowser } from "./watches.ts";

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
  openLeafPage: (url: string) => Promise<Page>;
}

interface LeafWorkerFixtures {
  pageTemplates: PageTemplateCache;
}

export const test = base.extend<LeafTestOptions & LeafTestFixtures, LeafWorkerFixtures>(
  {
    watchShifts: [true, { option: true }],
    cpuThrottle: [null, { option: true }],

    pageTemplates: [
      async ({}, use) => {
        const cache = createPageTemplateCache();
        try {
          await use(cache);
        } finally {
          cache.dispose();
        }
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

    serve: async ({ isolatedSession, pageTemplates }, use) => {
      const fixture = createServeFixture(
        isolatedSession.dir,
        isolatedSession.env,
        pageTemplates,
      );
      try {
        await use(fixture);
      } finally {
        await fixture.stopAll();
      }
    },

    // Depends on `serve` (lazy, zero cost when unused) so Playwright guarantees
    // `watchedBrowser` drains health watches and closes contexts BEFORE `serve`
    // stops its HTTP servers, regardless of test parameter order.
    watchedBrowser: async (
      { browser, serve: _serve, watchShifts, cpuThrottle },
      use,
      testInfo,
    ) => {
      const watched = createWatchedBrowser(browser, { watchShifts, cpuThrottle });
      try {
        await use(watched);
      } finally {
        const bodyPassed = testInfo.status === testInfo.expectedStatus;
        await watched.finish({ drainWatches: bodyPassed });
      }
    },

    // Override Playwright's default `context` and `page` fixtures so tests using
    // `async ({ page })` or `async ({ context })` cannot bypass health watches.
    context: async (
      {
        watchedBrowser,
        contextOptions,
        viewport,
        colorScheme,
        reducedMotion,
        forcedColors,
        javaScriptEnabled,
        hasTouch,
        isMobile,
      },
      use,
    ) => {
      const options: BrowserContextOptions = {
        ...contextOptions,
        ...(viewport !== undefined ? { viewport } : {}),
        ...(colorScheme !== undefined ? { colorScheme } : {}),
        ...(reducedMotion !== undefined ? { reducedMotion } : {}),
        ...(forcedColors !== undefined ? { forcedColors } : {}),
        ...(javaScriptEnabled !== undefined ? { javaScriptEnabled } : {}),
        ...(hasTouch !== undefined ? { hasTouch } : {}),
        ...(isMobile !== undefined ? { isMobile } : {}),
      };
      const context = await watchedBrowser.newContext(options);
      await use(context);
    },

    page: async ({ context }, use) => {
      await use(await context.newPage());
    },

    openLeafPage: async ({ watchedBrowser }, use) => {
      await use((url) => openPage(watchedBrowser, url));
    },
  },
);

export { expect };
