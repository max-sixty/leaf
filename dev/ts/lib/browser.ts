/**
 * Canonical Playwright browser launcher, scoped tab setup, settlement, caret-held
 * screenshots, and `/__lf_in_page/` RPC shared across `leaf-dev` commands.
 *
 * All browsers launch with Playwright's own signal handlers disabled (`NO_SIGNALS`)
 * so SIGINT/SIGTERM unwind Effect `Scope` finalizers (closing browsers, servers,
 * and scratch directories cleanly).
 */
import fs from "node:fs";
import path from "node:path";
import { Effect, type FileSystem, type Path, type Scope } from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright-core";
import {
  oneFrame,
  scopedRenderContext,
  scopedRenderPage,
  waitForProbe,
  waitUntilReady,
} from "../../../server/render/probes.ts";
import { asUserError, tryAsync, userError } from "./cli.ts";
import { REPO_ROOT } from "./repo.ts";

export interface ViewportWindow {
  readonly size: readonly [width: number, height: number];
  readonly touch?: boolean;
}

export const WINDOWS = {
  macbook: { size: [1440, 900] },
  desktop: { size: [1280, 800] },
  large: { size: [1600, 1000] },
  short: { size: [900, 600] },
  middle: { size: [900, 700] },
  phone: { size: [390, 844], touch: true },
} as const satisfies Record<string, ViewportWindow>;

export const ENGINES = ["chromium", "firefox", "webkit"] as const;
export type Engine = (typeof ENGINES)[number];

/** Disable Playwright's own signal handlers so Effect `Scope` owns teardown on Ctrl-C. */
const NO_SIGNALS = {
  handleSIGINT: false,
  handleSIGTERM: false,
  handleSIGHUP: false,
} as const;

const HELD_CARET_STYLE = `* { caret-animation: manual !important; }
@supports not (caret-animation: manual) {
  * { caret-color: transparent !important; }
}`;

const FIREFOX_PREFS = {
  "ui.prefersReducedMotion": 0,
  "privacy.bounceTrackingProtection.mode": 0,
  "dom.events.testing.asyncClipboard": true,
  "mousewheel.transaction.timeout": 0,
} as const;

const POINTER_INIT = `for (const t of ["pointermove","pointerdown","pointerup","dragend"]) addEventListener(t, (e) => { if ((e.pointerType ?? "mouse") === "mouse") globalThis.__lfPointer = { x: e.clientX, y: e.clientY, buttons: e.buttons }; }, { capture: true, passive: true });`;
const PERSON_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "person.js");
const IN_PAGE_PATH = "/__lf_in_page/";
const MODULE_RE = /^(?:[\w-]+\/)*in_page\/[\w-]+\.js$/;
export const BROWSER_PROBES = "dev/leaf_dev/in_page/browser_probes.js";

const routedPages = new WeakSet<Playwright.Page>();

const importPlaywright = tryAsync(() => import("playwright-core"));

const scopedBrowser = (launch: () => Promise<Playwright.Browser>) =>
  Effect.acquireRelease(
    tryAsync(launch).pipe(
      Effect.mapError((err) => userError(`launching browser: ${err.message}`, err)),
    ),
    (browser) => Effect.promise(() => browser.close().catch(() => undefined)),
  );

/** Fontconfig environment for Linux DejaVu consistency; empty off Linux. */
export const linuxFontEnv: Effect.Effect<Record<string, string>, CliError.UserError> =
  Effect.gen(function* () {
    if (process.platform !== "linux") return {};
    for (const [fam, ital] of [
      ["DejaVuSans", "Oblique"],
      ["DejaVuSerif", "Italic"],
      ["DejaVuSansMono", "Oblique"],
    ] as const) {
      for (const s of ["", "-Bold", `-${ital}`, `-Bold${ital}`]) {
        if (!fs.existsSync(`/usr/share/fonts/truetype/dejavu/${fam}${s}.ttf`)) {
          return yield* userError(
            "Install fonts-dejavu before running Linux browser tests (core alone omits UI and serif italic faces)",
          );
        }
      }
    }
    return { FONTCONFIG_FILE: path.join(REPO_ROOT, "tests", "fonts.conf") };
  });

/** Launch Playwright's pinned Chromium headless shell inside `Scope`. */
export const launchHeadlessShell = (
  env?: Readonly<Record<string, string>>,
): Effect.Effect<Playwright.Browser, CliError.UserError, Scope.Scope> =>
  importPlaywright.pipe(
    Effect.flatMap((pw) =>
      scopedBrowser(() =>
        pw.chromium.launch({
          ...NO_SIGNALS,
          ...(env !== undefined && Object.keys(env).length > 0
            ? { env: { ...Bun.env, ...env } }
            : {}),
        }),
      ),
    ),
  );

/** Launch Chromium (with visible steady scrollbars), Firefox, or WebKit inside `Scope`. */
export const launchEngine = (
  engine: Engine,
): Effect.Effect<Playwright.Browser, CliError.UserError, Scope.Scope> =>
  Effect.gen(function* () {
    const pw = yield* importPlaywright;
    if (engine === "firefox") {
      return yield* scopedBrowser(() =>
        pw.firefox.launch({ ...NO_SIGNALS, firefoxUserPrefs: { ...FIREFOX_PREFS } }),
      );
    }
    if (engine === "webkit") {
      return yield* scopedBrowser(() => pw.webkit.launch(NO_SIGNALS));
    }
    const features = yield* Effect.scoped(
      Effect.gen(function* () {
        const plain = yield* scopedBrowser(() =>
          pw.chromium.launch({ ...NO_SIGNALS, args: ["--enable-automation"] }),
        );
        return yield* tryAsync(async () => {
          const cdp = await plain.newBrowserCDPSession();
          try {
            const { arguments: args } = (await cdp.send(
              "Browser.getBrowserCommandLine",
            )) as {
              readonly arguments: ReadonlyArray<string>;
            };
            const flag = args.find((a) => a.startsWith("--disable-features="));
            if (!flag) throw new Error("missing --disable-features in Chromium args");
            return flag;
          } finally {
            await cdp.detach().catch(() => undefined);
          }
        });
      }),
    );
    return yield* scopedBrowser(() =>
      pw.chromium.launch({
        ...NO_SIGNALS,
        ignoreDefaultArgs: ["--hide-scrollbars", features],
        args: [`${features},ScrollbarAnimations`],
      }),
    );
  });

/** Answer `/__lf_in_page/` imports on `page` from this checkout (idempotent per page). */
export const routeInPage = (
  page: Playwright.Page,
): Effect.Effect<void, CliError.UserError> => {
  if (routedPages.has(page)) return Effect.void;
  return tryAsync(async () => {
    await page.route(`**${IN_PAGE_PATH}**`, async (route) => {
      const rel = new URL(route.request().url()).pathname.slice(IN_PAGE_PATH.length);
      const file = path.join(REPO_ROOT, rel);
      if (!MODULE_RE.test(rel) || !fs.existsSync(file)) {
        await route.fulfill({ status: 404, body: `no in-page module ${rel}` });
      } else {
        await route.fulfill({
          path: file,
          contentType: "text/javascript",
          headers: { "access-control-allow-origin": "*" },
        });
      }
    });
    routedPages.add(page);
  });
};

/** Open a scoped Playwright tab configured like `leaf_dev.browser.tab`. */
export const openTab = Effect.fn("browser.openTab")(function* (
  browser: Playwright.Browser,
  window: ViewportWindow,
  opts?: {
    readonly motion?: "reduce" | "no-preference";
    readonly scale?: number;
    readonly scheme?: "light" | "dark";
    readonly person?: boolean;
  },
) {
  const [width, height] = window.size;
  const touch = window.touch ?? false;
  const ctx = yield* scopedRenderContext(browser, {
    viewport: { width, height },
    deviceScaleFactor: opts?.scale ?? 1,
    colorScheme: opts?.scheme ?? "light",
    reducedMotion: opts?.motion ?? "reduce",
    hasTouch: touch,
    isMobile: touch,
  }).pipe(Effect.mapError(asUserError));
  yield* tryAsync(async () => {
    await ctx.addInitScript(POINTER_INIT);
    if (opts?.person ?? true) {
      await ctx.addInitScript({ path: PERSON_SCRIPT });
    }
  });
  const page = yield* scopedRenderPage(ctx).pipe(Effect.mapError(asUserError));
  yield* routeInPage(page);
  return page;
});

const isLocator = (
  target: Playwright.Page | Playwright.Locator,
): target is Playwright.Locator => !("mainFrame" in target);

/** Call an exported function from a compiled `in_page/*.js` module on a page or locator. */
export const callInPage = <A>(
  target: Playwright.Page | Playwright.Locator,
  modulePath: string,
  exportName: string,
  ...args: ReadonlyArray<unknown>
): Effect.Effect<A, CliError.UserError> =>
  Effect.gen(function* () {
    const page = isLocator(target) ? target.page() : target;
    yield* routeInPage(page);
    return yield* tryAsync(async () => {
      const payload = { mod: modulePath, name: exportName, params: args };
      const result = isLocator(target)
        ? await target.evaluate(async (el, { mod, name, params }) => {
            const baseURI = (
              globalThis as unknown as {
                readonly document: { readonly baseURI: string };
              }
            ).document.baseURI;
            const base = /^https?:/.test(baseURI)
              ? baseURI
              : "http://in-page.invalid";
            const loaded = (await import(
              new URL(`/__lf_in_page/${mod}`, base).href
            )) as Record<string, (...fnArgs: ReadonlyArray<unknown>) => unknown>;
            const fn = loaded[name];
            if (typeof fn !== "function") {
              throw new Error(`in-page module ${mod} exports no function ${name}`);
            }
            return fn(el, ...params);
          }, payload)
        : await target.evaluate(async ({ mod, name, params }) => {
            const baseURI = (
              globalThis as unknown as {
                readonly document: { readonly baseURI: string };
              }
            ).document.baseURI;
            const base = /^https?:/.test(baseURI)
              ? baseURI
              : "http://in-page.invalid";
            const loaded = (await import(
              new URL(`/__lf_in_page/${mod}`, base).href
            )) as Record<string, (...fnArgs: ReadonlyArray<unknown>) => unknown>;
            const fn = loaded[name];
            if (typeof fn !== "function") {
              throw new Error(`in-page module ${mod} exports no function ${name}`);
            }
            return fn(...params);
          }, payload);
      return result as A;
    });
  });

/** Wait until a synchronous exported function from a compiled `in_page/*.js` module returns truthy. */
export const waitForInPage = (
  page: Playwright.Page,
  modulePath: string,
  exportName: string,
  ...args: ReadonlyArray<unknown>
): Effect.Effect<void, CliError.UserError> =>
  Effect.gen(function* () {
    yield* routeInPage(page);
    yield* tryAsync(async () => {
      const reader = await page.evaluateHandle(
        async ({ mod, name }) => {
          const baseURI = (
            globalThis as unknown as {
              readonly document: { readonly baseURI: string };
            }
          ).document.baseURI;
          const base = /^https?:/.test(baseURI) ? baseURI : "http://in-page.invalid";
          const loaded = (await import(
            new URL(`/__lf_in_page/${mod}`, base).href
          )) as Record<string, (...fnArgs: ReadonlyArray<unknown>) => unknown>;
          const fn = loaded[name];
          if (typeof fn !== "function") {
            throw new Error(`in-page module ${mod} exports no function ${name}`);
          }
          return fn;
        },
        { mod: modulePath, name: exportName },
      );
      try {
        const handle = await page.waitForFunction(
          ({ read, params }) => {
            const value = read(...params);
            if (value instanceof Promise) {
              throw new Error(`${read.name} is async; wait on a synchronous reading`);
            }
            return value;
          },
          { read: reader, params: args },
        );
        await handle.dispose();
      } finally {
        await reader.dispose();
      }
    });
  });

/** Wait until the page is ready, fonts have loaded, `pageSettled` holds, and hover has caught up. */
export const settle = (
  page: Playwright.Page,
): Effect.Effect<
  void,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    yield* oneFrame(page).pipe(Effect.mapError(asUserError));
    yield* waitUntilReady(page).pipe(Effect.mapError(asUserError));
    yield* callInPage<void>(page, BROWSER_PROBES, "fontsReady");
    yield* waitForProbe(page, "pageSettled").pipe(Effect.mapError(asUserError));
    yield* oneFrame(page).pipe(Effect.mapError(asUserError));
    yield* waitUntilReady(page).pipe(Effect.mapError(asUserError));
    if (!(yield* callInPage<boolean>(page, BROWSER_PROBES, "hoverCaughtUp"))) {
      yield* waitForInPage(page, BROWSER_PROBES, "hoverCaughtUp");
      yield* settle(page);
    }
  });

/** Navigate `page` to `url` and wait until settled. */
export const loadPage = (
  page: Playwright.Page,
  url: string,
): Effect.Effect<
  void,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> => tryAsync(() => page.goto(url)).pipe(Effect.andThen(settle(page)));

/** Wait until `scroller` (default: document) holds one offset for 3 animation frames. */
export const scrollSettled = (
  page: Playwright.Page,
  scroller?: string,
  axis: "x" | "y" = "y",
): Effect.Effect<void, CliError.UserError> =>
  callInPage<void>(page, BROWSER_PROBES, "resetScrollStill").pipe(
    Effect.andThen(
      waitForInPage(page, BROWSER_PROBES, "scrollStill", scroller ?? null, axis, 3),
    ),
  );

/** Capture a viewport PNG screenshot holding caret blink still. */
export const takeScreenshot = (
  page: Playwright.Page,
): Effect.Effect<Uint8Array, CliError.UserError> =>
  tryAsync(
    async () =>
      new Uint8Array(
        await page.screenshot({ caret: "initial", style: HELD_CARET_STYLE }),
      ),
  );
