/**
 * Canonical Playwright browser launcher, scoped tab setup, and plain-promise page
 * interaction helpers shared across `leaf-dev` commands.
 *
 * Effect owns process and resource lifecycles (`launchHeadlessShell`, `launchEngine`,
 * `openTab`), launching browsers with Playwright's own signal handlers disabled
 * (`NO_SIGNALS`) so SIGINT/SIGTERM unwind Effect `Scope` finalizers cleanly.
 * Page interactions (`settle`, `loadPage`, `inPage`, `takeScreenshot`, panel helpers)
 * are plain promises.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, type FileSystem, type Path, type Scope } from "effect";
import { type CliError, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import * as probes from "../../../server/render/probes.ts";
import { blurActive, hoverCaughtUp } from "../../leaf_dev/in_page/browser_probes.ts";
import type * as BrowserProbesMod from "../../leaf_dev/in_page/browser_probes.ts";
import type * as ClockMod from "../../leaf_dev/in_page/clock.ts";
import { asUserError, tryAsync, userError } from "./cli.ts";
import { inPage } from "../../../tests/e2e/harness/in-page.ts";
import { REPO_ROOT } from "./repo.ts";

export { inPage };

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
const BROWSER_PROBES = "dev/leaf_dev/in_page/browser_probes.js";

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
  const ctx = yield* probes
    .scopedRenderContext(browser, {
      viewport: { width, height },
      deviceScaleFactor: opts?.scale ?? 1,
      colorScheme: opts?.scheme ?? "light",
      reducedMotion: opts?.motion ?? "reduce",
      hasTouch: touch,
      isMobile: touch,
    })
    .pipe(Effect.mapError(asUserError));
  yield* tryAsync(async () => {
    await ctx.addInitScript(POINTER_INIT);
    if (opts?.person !== false) {
      await ctx.addInitScript({ path: PERSON_SCRIPT });
    }
  });
  return yield* probes.scopedRenderPage(ctx).pipe(Effect.mapError(asUserError));
});

// --- Plain-promise Playwright drivers ---

/** Throttle Chromium's CPU `rate` times slower for `page` via CDP. */
export async function slowCpu(page: Playwright.Page, rate: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
}

export const browserProbes = inPage<typeof BrowserProbesMod>(BROWSER_PROBES);
const clockInPage = inPage<typeof ClockMod>("dev/leaf_dev/in_page/clock.js");

// --- Readiness, settlement, scrolling, and screenshots ---

/** One of the server's Effect probes as a plain promise. */
const plain =
  <Args extends ReadonlyArray<unknown>, A, E>(
    probe: (...args: Args) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
  ) =>
  (...args: Args): Promise<A> =>
    Effect.runPromise(probe(...args).pipe(Effect.provide(BunServices.layer)));

export const oneFrame = plain(probes.oneFrame);
export const rendered = plain(probes.rendered);
export const waitForProbe = plain(probes.waitForProbe);
export const waitUntilReady = plain(probes.waitUntilReady);

/** Wait until the page is ready, fonts have loaded, `pageSettled` holds, and hover has caught up. */
export async function settle(page: Playwright.Page): Promise<void> {
  await oneFrame(page);
  await waitUntilReady(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await waitForProbe(page, "pageSettled");
  await oneFrame(page);
  await waitUntilReady(page);
  if (!(await page.evaluate(hoverCaughtUp))) {
    await page.waitForFunction(hoverCaughtUp);
    await settle(page);
  }
}

/** Navigate `page` to `url` and wait until settled. */
export async function loadPage(page: Playwright.Page, url: string): Promise<void> {
  await page.goto(url);
  await settle(page);
}

/** Wait until `scroller` (default: document) holds one offset on `axis` for 3 animation frames. */
export async function scrollSettled(
  page: Playwright.Page,
  scroller: string | null = null,
  axis: "x" | "y" = "y",
): Promise<void> {
  await browserProbes.call("resetScrollStill", page);
  try {
    await browserProbes.waitFor("scrollStill", page, [scroller, axis]);
  } catch (err) {
    const held = await browserProbes.call("scrollStillState", page).catch(() => null);
    throw new Error(
      `${scroller ?? "the document"} never held one position for 3 frames: gave up on ${JSON.stringify(held)}`,
      { cause: err },
    );
  }
}

/** Capture a viewport PNG screenshot holding caret blink still, optionally clipped to CSS pixels. */
export async function takeScreenshot(
  page: Playwright.Page,
  clip?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
): Promise<Uint8Array> {
  return new Uint8Array(
    await page.screenshot({
      caret: "initial",
      style: HELD_CARET_STYLE,
      ...(clip !== undefined ? { clip } : {}),
    }),
  );
}

/** Evaluate an arbitrary JS expression or function string (like `--js`) in a Playwright page. */
export const evalExpression = <A = unknown>(
  page: Playwright.Page,
  expression: string,
): Promise<A> =>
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
  ) as Promise<A>;

// --- Floating panel and page helpers shared across drivers ---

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

export const panelTab = (page: Playwright.Page, name: string): Playwright.Locator =>
  page.locator(".lf-fp-controls .lf-fp-filters button", { hasText: name });

/** Wait for the page's shared clock to tick and any deferred projection to finish. */
export async function ticked(page: Playwright.Page): Promise<void> {
  await clockInPage.call("awaitTick", page);
  await clockInPage.waitFor("hasTicked", page);
}

/** Stand the floating panel at its resting row with no view open above it. */
export async function unfoldRow(page: Playwright.Page): Promise<void> {
  const host = page.locator(PANEL);
  if ((await host.getAttribute("data-lf-open")) !== null) {
    await page.locator(".lf-fp-close").click();
    await page.locator(`${PANEL}:not([data-lf-open])`).waitFor({ state: "attached" });
  }
  if ((await host.getAttribute("data-lf-rest")) === "mark") {
    await page.locator("body").press(".");
    await page.locator(`${PANEL}[data-lf-rest="row"]`).waitFor({ state: "attached" });
  }
}

/** Open the Leaf menu by pointer from whatever the panel shows and return the menu view. */
export async function openMenu(page: Playwright.Page): Promise<Playwright.Locator> {
  const menu = page.locator(panelView("menu"));
  const host = page.locator(PANEL);
  if ((await host.getAttribute("data-lf-open")) !== "menu") {
    const back = page
      .locator(".lf-fp-head")
      .getByRole("button", { name: "Back to Menu", exact: true });
    if ((await back.count()) > 0) {
      await back.click();
    } else {
      await rendered(page, { facts: ["updatesSettled"] });
      const open = await host.getAttribute("data-lf-open");
      if (open !== "menu" && open !== "work-list" && open !== "threads") {
        const icon = page.locator(ICON);
        await icon.click();
        if ((await host.getAttribute("data-lf-open")) === null) {
          await icon.click();
        }
      }
      await panelTab(page, "Menu").click();
    }
  }
  await menu.waitFor();
  return menu;
}

/** Open the floating panel's Threads view by Go to Threads (`g` then `T`). */
export async function goToThreads(
  page: Playwright.Page,
  frame?: Playwright.FrameLocator,
): Promise<void> {
  const within = frame ?? page;
  if ((await within.locator(PANEL).getAttribute("data-lf-open")) === "threads") {
    return;
  }
  if (frame) {
    await frame.locator("body").click({ position: { x: 2, y: 2 } });
  } else {
    await page.evaluate(blurActive);
  }
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  await within.locator(panelView("threads")).waitFor();
}
