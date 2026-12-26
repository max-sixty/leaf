/**
 * Canonical Playwright browser launcher, scoped tab setup, settlement, caret-held
 * screenshots, typed `/__lf_in_page/` RPC, and floating-panel helpers shared across
 * `leaf-dev` commands.
 *
 * All browsers launch with Playwright's own signal handlers disabled (`NO_SIGNALS`)
 * so SIGINT/SIGTERM unwind Effect `Scope` finalizers (closing browsers, servers,
 * and scratch directories cleanly).
 */
import fs from "node:fs";
import path from "node:path";
import { Effect, type FileSystem, type Path, type Scope } from "effect";
import { type CliError, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import {
  oneFrame,
  rendered,
  scopedRenderContext,
  scopedRenderPage,
  waitForProbe,
  waitUntilReady,
} from "../../../server/render/probes.ts";
import { asUserError, tryAsync, userError } from "./cli.ts";
import type { BrowserProbesModule, ClockModule, DomNode } from "./in-page-contracts.ts";
import { REPO_ROOT } from "./repo.ts";

export interface ViewportWindow {
  readonly size: readonly [width: number, height: number];
  readonly touch?: boolean;
  readonly description?: string;
}

export const WINDOWS = {
  macbook: {
    size: [1440, 900],
    touch: false,
    description: "a 1440px by 900px MacBook content viewport",
  },
  desktop: {
    size: [1280, 800],
    touch: false,
    description: "a 1280px by 800px desktop content viewport",
  },
  large: {
    size: [1600, 1000],
    touch: false,
    description: "a large 1600px by 1000px desktop content viewport",
  },
  short: {
    size: [900, 600],
    touch: false,
    description: "a short 900px by 600px desktop window",
  },
  middle: {
    size: [900, 700],
    touch: false,
    description: "a 900px by 700px laptop window beside other work",
  },
  phone: {
    size: [390, 844],
    touch: true,
    description: "a 390px by 844px phone window",
  },
} as const satisfies Record<string, ViewportWindow>;

export const ENGINES = ["chromium", "firefox", "webkit"] as const;
export type Engine = (typeof ENGINES)[number];

const VISIT_ENGINES = ["chromium", "firefox", "webkit", "ios"] as const;
export type VisitEngine = (typeof VISIT_ENGINES)[number];
export type Scheme = "light" | "dark";

export const viewportFlag = Flag.String("viewport").pipe(
  Flag.optional,
  Flag.withMetavar("WIDTHxHEIGHT|NAME"),
  Flag.withDescription(
    "Window size (WIDTHxHEIGHT) or named viewport (macbook, desktop, large, short, middle, phone). WIDTHxHEIGHT uses a mouse.",
  ),
);

export const schemeFlag = Flag.Literals("scheme", ["light", "dark"]).pipe(
  Flag.withDefault("light" as Scheme),
  Flag.withDescription("The colour scheme the page is shown in."),
);

export const touchFlag = Flag.Boolean("touch").pipe(
  Flag.optional,
  Flag.withDescription("Show the page under a finger (--touch) or mouse (--no-touch)."),
);

export const visitEngineFlag = Flag.Literals("browser", VISIT_ENGINES).pipe(
  Flag.withDefault("chromium" as VisitEngine),
  Flag.withDescription("Engine to run in: chromium, firefox, webkit, or ios."),
);

/** Parse a `--viewport` value (named window or `WIDTHxHEIGHT` under a mouse). */
export const parseWindow = (
  value: string,
): Effect.Effect<ViewportWindow, CliError.UserError> => {
  if (Object.hasOwn(WINDOWS, value)) {
    return Effect.succeed(WINDOWS[value as keyof typeof WINDOWS]);
  }
  const match = /^(\d+)x(\d+)$/.exec(value);
  if (match === null) {
    return userError(
      `${JSON.stringify(value)} is neither WIDTHxHEIGHT nor a window: ${Object.keys(WINDOWS).join(", ")}`,
    );
  }
  return Effect.succeed({
    size: [Number.parseInt(match[1]!, 10), Number.parseInt(match[2]!, 10)],
    touch: false,
  });
};

/** Resolve the effective window from a state's own window, `--viewport`, and `--touch`. */
export const chosenWindow = (
  own: ViewportWindow,
  viewport: ViewportWindow | null | undefined,
  touch: boolean | null | undefined,
): ViewportWindow => {
  const base = viewport ?? own;
  return touch === null || touch === undefined ? base : { ...base, touch };
};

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
const BROWSER_PROBES = "dev/leaf_dev/in_page/browser_probes.js";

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
export const linuxFontEnv: Effect.Effect<
  Record<string, string>,
  CliError.UserError
> = Effect.gen(function* () {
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
          ...(env !== undefined ? { env: { ...Bun.env, ...env } } : {}),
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

/** Open a scoped Playwright tab configured like `leaf_dev.browser.tab`. */
export const openTab = Effect.fn("browser.openTab")(function* (
  browser: Playwright.Browser,
  window: ViewportWindow,
  opts?: {
    readonly scheme?: Scheme;
    readonly motion?: "reduce" | "no-preference";
    readonly scale?: number;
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
    if (opts?.person !== false) {
      await ctx.addInitScript({ path: PERSON_SCRIPT });
    }
  });
  return yield* scopedRenderPage(ctx).pipe(Effect.mapError(asUserError));
});

/** Throttle Chromium's CPU `rate` times slower for `page` via CDP. */
export const slowCpu = (
  page: Playwright.Page,
  rate: number,
): Effect.Effect<void, CliError.UserError> =>
  tryAsync(async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  });

// --- Typed `/__lf_in_page/` RPC (mirrors `tests/e2e/harness/in-page.ts`) ---

const routeInPage = (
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
        await route.fulfill({ path: file, contentType: "text/javascript" });
      }
    });
    routedPages.add(page);
  });
};

type ExportedFn = (...args: never[]) => unknown;
type Fn<Mod, K extends keyof Mod> = Mod[K] extends ExportedFn ? Mod[K] : never;

type ContainsFunction<T> = [T] extends [never]
  ? false
  : T extends (...args: never[]) => unknown
    ? true
    : T extends Date | RegExp
      ? false
      : T extends readonly (infer U)[]
        ? true extends ContainsFunction<U>
          ? true
          : false
        : T extends object
          ? true extends { [K in keyof T]: ContainsFunction<T[K]> }[keyof T]
            ? true
            : false
          : false;

type FnKeys<Mod> = {
  [K in keyof Mod & string]: Mod[K] extends ExportedFn ? K : never;
}[keyof Mod & string];

type CallTarget<F extends ExportedFn> =
  Parameters<F> extends [DomNode, ...unknown[]]
    ? Playwright.Locator
    : Playwright.Page | Playwright.Frame;

type CallArgs<F extends ExportedFn> =
  Parameters<F> extends [DomNode, ...infer Rest] ? Rest : Parameters<F>;

type AllArgs<F extends ExportedFn> =
  Parameters<F> extends [readonly DomNode[], ...infer Rest] ? Rest : never;

type CallableFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Parameters<Fn<Mod, K>> extends [readonly DomNode[], ...unknown[]]
    ? never
    : true extends ContainsFunction<CallArgs<Fn<Mod, K>>>
      ? never
      : K;
}[FnKeys<Mod>];

type AllFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Parameters<Fn<Mod, K>> extends [readonly DomNode[], ...unknown[]]
    ? true extends ContainsFunction<AllArgs<Fn<Mod, K>>>
      ? never
      : K
    : never;
}[FnKeys<Mod>];

type SyncDocumentFnKeys<Mod> = {
  [K in FnKeys<Mod>]: Mod[K] extends (...args: infer Args) => infer R
    ? R extends Promise<unknown>
      ? never
      : Args extends [DomNode, ...unknown[]] | [readonly DomNode[], ...unknown[]]
        ? never
        : true extends ContainsFunction<Args>
          ? never
          : K
    : never;
}[FnKeys<Mod>];

interface WaitForOptions {
  readonly polling?: number | "raf";
  readonly timeout?: number;
}

export interface InPageModule<Mod> {
  call<K extends CallableFnKeys<Mod>>(
    name: K,
    target: CallTarget<Fn<Mod, K>>,
    ...args: CallArgs<Fn<Mod, K>>
  ): Effect.Effect<Awaited<ReturnType<Fn<Mod, K>>>, CliError.UserError>;

  all<K extends AllFnKeys<Mod>>(
    name: K,
    target: Playwright.Locator,
    ...args: AllArgs<Fn<Mod, K>>
  ): Effect.Effect<Awaited<ReturnType<Fn<Mod, K>>>, CliError.UserError>;

  waitFor<K extends SyncDocumentFnKeys<Mod>>(
    name: K,
    target: Playwright.Page | Playwright.Frame,
    ...rest: Parameters<Fn<Mod, K>> extends []
      ? [options?: WaitForOptions]
      : [args: Parameters<Fn<Mod, K>>, options?: WaitForOptions]
  ): Effect.Effect<void, CliError.UserError>;
}

interface ModuleRequest {
  readonly module: string;
  readonly name: string;
  readonly args?: readonly unknown[];
}

const isPageOrFrame = (
  target: Playwright.Page | Playwright.Frame | Playwright.Locator,
): target is Playwright.Page | Playwright.Frame =>
  "mainFrame" in target || "parentFrame" in target;

const pageOf = (
  target: Playwright.Page | Playwright.Frame | Playwright.Locator,
): Playwright.Page => ("mainFrame" in target ? target : target.page());

async function resolveInPage(...inputs: Array<unknown>): Promise<unknown> {
  const request = inputs.pop() as ModuleRequest;
  const baseURI = (
    globalThis as unknown as { readonly document: { readonly baseURI: string } }
  ).document.baseURI;
  const base = /^https?:/.test(baseURI) ? baseURI : "http://in-page.invalid";
  const href = new URL(`/__lf_in_page/${request.module}`, base).href;
  const mod = (await import(href)) as Record<string, (...params: unknown[]) => unknown>;
  const fn = mod[request.name];
  if (typeof fn !== "function") {
    throw new Error(
      `in-page module ${request.module} exports no function ${request.name}`,
    );
  }
  return request.args === undefined ? fn : fn(...inputs, ...request.args);
}

const invokeInPage = (
  target: Playwright.Page | Playwright.Frame | Playwright.Locator,
  request: ModuleRequest,
): Effect.Effect<unknown, CliError.UserError> =>
  routeInPage(pageOf(target)).pipe(
    Effect.andThen(
      tryAsync(() =>
        isPageOrFrame(target)
          ? target.evaluate(resolveInPage, request)
          : target.evaluate(resolveInPage, request),
      ),
    ),
  );

/** Bind a compiled `in_page/*.js` module to its TypeScript namespace type over Effect. */
export function inPage<Mod>(jsRelativePath: string): InPageModule<Mod> {
  if (!MODULE_RE.test(jsRelativePath)) {
    throw new Error(`invalid in-page module path: ${jsRelativePath}`);
  }
  return {
    call(name, target, ...args) {
      return invokeInPage(target, {
        module: jsRelativePath,
        name,
        args: args as readonly unknown[],
      }) as never;
    },

    all(name, target, ...args) {
      return routeInPage(pageOf(target)).pipe(
        Effect.andThen(
          tryAsync(() =>
            target.evaluateAll(resolveInPage, {
              module: jsRelativePath,
              name,
              args: args as readonly unknown[],
            }),
          ),
        ),
      ) as never;
    },

    waitFor(name, target, ...rest) {
      const hasArgs = Array.isArray(rest[0]);
      const fnArgs: readonly unknown[] = hasArgs ? (rest[0] as readonly unknown[]) : [];
      const options = (hasArgs ? rest[1] : rest[0]) as WaitForOptions | undefined;
      return routeInPage(pageOf(target)).pipe(
        Effect.andThen(
          tryAsync(async () => {
            const reader = (await target.evaluateHandle(resolveInPage, {
              module: jsRelativePath,
              name,
            })) as Playwright.JSHandle<(...params: unknown[]) => unknown>;
            try {
              const waitOptions: { polling?: number | "raf"; timeout?: number } = {};
              if (options?.polling !== undefined) waitOptions.polling = options.polling;
              if (options?.timeout !== undefined) waitOptions.timeout = options.timeout;
              const handle = await target.waitForFunction(
                ({ read, args }) => {
                  const value = read(...args);
                  if (value instanceof Promise) {
                    throw new Error(
                      `${read.name} is async; wait on a synchronous reading`,
                    );
                  }
                  return value;
                },
                { read: reader, args: fnArgs },
                waitOptions,
              );
              await handle.dispose();
            } finally {
              await reader.dispose();
            }
          }),
        ),
      );
    },
  };
}

/** Untyped `/__lf_in_page/` caller kept for `_site/demo.ts` until Wave 3B cuts it over to `inPage<Mod>`. */
export const callInPage = <A>(
  target: Playwright.Page | Playwright.Frame | Playwright.Locator,
  modulePath: string,
  exportName: string,
  ...args: ReadonlyArray<unknown>
): Effect.Effect<A, CliError.UserError> =>
  invokeInPage(target, { module: modulePath, name: exportName, args }) as Effect.Effect<
    A,
    CliError.UserError
  >;

export const browserProbes = inPage<BrowserProbesModule>(BROWSER_PROBES);
const clockInPage = inPage<ClockModule>("dev/leaf_dev/in_page/clock.js");

// --- Settlement, scrolling, and screenshots ---

/** Wait until the page is ready, fonts have loaded, `pageSettled` holds, and hover has caught up. */
export const settle = (
  page: Playwright.Page,
): Effect.Effect<void, CliError.UserError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    yield* oneFrame(page).pipe(Effect.mapError(asUserError));
    yield* waitUntilReady(page).pipe(Effect.mapError(asUserError));
    yield* tryAsync(() => page.evaluate("document.fonts.ready.then(() => {})"));
    yield* waitForProbe(page, "pageSettled").pipe(Effect.mapError(asUserError));
    yield* oneFrame(page).pipe(Effect.mapError(asUserError));
    yield* waitUntilReady(page).pipe(Effect.mapError(asUserError));
    if (!(yield* browserProbes.call("hoverCaughtUp", page))) {
      yield* browserProbes.waitFor("hoverCaughtUp", page);
      yield* settle(page);
    }
  });

/** Navigate `page` to `url` and wait until settled. */
export const loadPage = (
  page: Playwright.Page,
  url: string,
): Effect.Effect<void, CliError.UserError, FileSystem.FileSystem | Path.Path> =>
  tryAsync(() => page.goto(url)).pipe(Effect.andThen(settle(page)));

/** Wait until `scroller` (default: document) holds one offset on `axis` for 3 animation frames. */
export const scrollSettled = (
  page: Playwright.Page,
  scroller: string | null = null,
  axis: "x" | "y" = "y",
): Effect.Effect<void, CliError.UserError> =>
  browserProbes.call("resetScrollStill", page).pipe(
    Effect.andThen(browserProbes.waitFor("scrollStill", page, [scroller, axis])),
    Effect.catch((err) =>
      browserProbes.call("scrollStillState", page).pipe(
        Effect.orElseSucceed(() => null),
        Effect.flatMap((held) =>
          userError(
            `${scroller ?? "the document"} never held one position for 3 frames: gave up on ${JSON.stringify(held)}`,
            err,
          ),
        ),
      ),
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

// --- Floating panel and page helpers shared with state drivers ---

const ICON = ".lf-fp-icon";
export const PANEL = ".lf-floating-panel";

export const panelView = (name: string): string =>
  `.lf-fp-view[data-lf-route="${name}"]`;

export const textField = (
  scope: Playwright.Page | Playwright.Locator | Playwright.FrameLocator,
  name?: string | RegExp,
  options?: { readonly exact?: boolean },
): Playwright.Locator =>
  scope
    .getByRole("group", {
      ...(name !== undefined ? { name } : {}),
      ...(options?.exact !== undefined ? { exact: options.exact } : {}),
    })
    .and(scope.locator("leaf-text"));

export const panelTab = (
  page: Playwright.Page | Playwright.FrameLocator,
  name: string,
): Playwright.Locator =>
  page.locator(".lf-fp-controls .lf-fp-filters button", { hasText: name });

/** Wait for the page's shared clock to tick and any deferred projection to finish. */
export const ticked = (
  page: Playwright.Page,
): Effect.Effect<void, CliError.UserError> =>
  clockInPage
    .call("awaitTick", page)
    .pipe(Effect.andThen(clockInPage.waitFor("hasTicked", page)));

/** Stand the floating panel at its resting row with no view open above it. */
export const unfoldRow = (
  page: Playwright.Page | Playwright.FrameLocator,
): Effect.Effect<void, CliError.UserError> =>
  tryAsync(async () => {
    const host = page.locator(PANEL);
    if ((await host.getAttribute("data-lf-open")) !== null) {
      await page.locator(".lf-fp-close").click();
      await page.locator(`${PANEL}:not([data-lf-open])`).waitFor({ state: "attached" });
    }
    if ((await host.getAttribute("data-lf-rest")) === "mark") {
      await page.locator("body").press(".");
      await page.locator(`${PANEL}[data-lf-rest="row"]`).waitFor({ state: "attached" });
    }
  });

/** Stand the tabbed view open and return its tab `name`. */
const onTab = (
  page: Playwright.Page | Playwright.FrameLocator,
  name: string,
): Effect.Effect<
  Playwright.Locator,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const owner = yield* tryAsync(async () => {
      const handle = await page.locator("html").elementHandle();
      const frame = await handle?.ownerFrame();
      await handle?.dispose();
      return frame;
    });
    if (owner) {
      yield* rendered(owner, { facts: ["updatesSettled"] }).pipe(
        Effect.mapError(asUserError),
      );
    }
    return yield* tryAsync(async () => {
      const host = page.locator(PANEL);
      const open = await host.getAttribute("data-lf-open");
      if (open !== "menu" && open !== "work-list" && open !== "threads") {
        const icon = page.locator(ICON);
        await icon.click();
        if ((await host.getAttribute("data-lf-open")) === null) {
          await icon.click();
        }
      }
      return panelTab(page, name);
    });
  });

/** Open the Leaf menu by pointer from whatever the panel shows and return the menu view. */
export const openMenu = (
  page: Playwright.Page | Playwright.FrameLocator,
): Effect.Effect<
  Playwright.Locator,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const menu = page.locator(panelView("menu"));
    const open = yield* tryAsync(() =>
      page.locator(PANEL).getAttribute("data-lf-open"),
    );
    if (open !== "menu") {
      const back = page
        .locator(".lf-fp-head")
        .getByRole("button", { name: "Back to Menu", exact: true });
      if ((yield* tryAsync(() => back.count())) > 0) {
        yield* tryAsync(() => back.click());
      } else {
        const tab = yield* onTab(page, "Menu");
        yield* tryAsync(() => tab.click());
      }
    }
    yield* tryAsync(() => menu.waitFor());
    return menu;
  });

/** Wrap a browser-side JS function expression string as a `Function` so Playwright JS
 *  sends `isFunction: true` (matching `page.evaluate(fn, arg)`, `locator.evaluate(fn, arg)`,
 *  and `page.waitForFunction(fn, arg)` without requiring DOM types in `dev/tsconfig.json`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const asBrowserFn = <R = any>(
  source: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): ((...args: Array<any>) => R) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  new Function(`return (${source})`)() as (...args: Array<any>) => R;

/** Evaluate an arbitrary JS expression or function string (like `--js`) in a Playwright page. */
export const evalExpression = <A = unknown>(
  page: Playwright.Page,
  expression: string,
): Effect.Effect<A, CliError.UserError> =>
  tryAsync(
    () =>
      page.evaluate(
        (expr: string) => {
          try {
            const v = (0, eval)(`(${expr}\n)`);
            return typeof v === "function" ? v() : v;
          } catch (error) {
            if (error instanceof SyntaxError) return (0, eval)(expr);
            throw error;
          }
        },
        expression.trim().replace(/;$/, ""),
      ) as Promise<A>,
  );

/** Open the floating panel's Threads view by Go to Threads (`g` then `T`). */
export const goToThreads = (
  page: Playwright.Page,
  frame?: Playwright.FrameLocator,
): Effect.Effect<void, CliError.UserError> =>
  tryAsync(async () => {
    const within = frame ?? page;
    if ((await within.locator(PANEL).getAttribute("data-lf-open")) === "threads") {
      return;
    }
    if (frame) {
      await frame.locator("body").click({ position: { x: 2, y: 2 } });
    } else {
      await page.evaluate(asBrowserFn("() => document.activeElement?.blur()"));
    }
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+t");
    await within.locator(panelView("threads")).waitFor();
  });
