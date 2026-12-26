/**
 * Browser engines, windows, settling, in-page module calls, and `visitArms` for `words`.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { Cause, Effect, Option, type Scope } from "effect";
import { CliError, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import {
  oneFrame,
  scopedRenderContext,
  scopedRenderPage,
  tryPlaywright,
  waitForProbe,
  waitUntilReady,
} from "../../../server/render/probes.ts";
import { type Arm, DevToolError, servingSource, toDevToolError } from "./arms.ts";
import { userError } from "./cli.ts";
import { REPO_ROOT } from "./repo.ts";

export interface Window {
  readonly width: number;
  readonly height: number;
  readonly touch: boolean;
}

export const WINDOWS: Readonly<Record<string, Window>> = {
  macbook: { width: 1440, height: 900, touch: false },
  desktop: { width: 1280, height: 800, touch: false },
  large: { width: 1600, height: 1000, touch: false },
  short: { width: 900, height: 600, touch: false },
  middle: { width: 900, height: 700, touch: false },
  phone: { width: 390, height: 844, touch: true },
};

const ENGINES = ["chromium", "firefox", "webkit", "ios"] as const;
export type Engine = (typeof ENGINES)[number];
export type Scheme = "light" | "dark";

const FIREFOX_PREFS = {
  "ui.prefersReducedMotion": 0,
  "privacy.bounceTrackingProtection.mode": 0,
  "dom.events.testing.asyncClipboard": true,
  "mousewheel.transaction.timeout": 0,
};
const POINTER_SCRIPT = `for (const t of ["pointermove","pointerdown","pointerup","dragend"]) addEventListener(t, e => { if ((e.pointerType ?? "mouse") === "mouse") globalThis.__lfPointer = { x: e.clientX, y: e.clientY, buttons: e.buttons }; }, { capture: true, passive: true });`;
const HOVER_CAUGHT_UP = `() => { const at = globalThis.__lfPointer; if (!at || at.buttons) return true; const h = [...document.querySelectorAll(":hover")]; const ends = h.filter((n, i) => !h[i + 1] || !n.contains(h[i + 1])); if (ends.some(n => n instanceof HTMLIFrameElement && n.checkVisibility())) return true; const under = document.elementFromPoint(at.x, at.y); return under === document.documentElement ? ends.every(n => n === under || !n.checkVisibility()) : !under || ends.some(n => under === n || under.control === n); }`;
const PERSON_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "person.js");
const IN_PAGE_PATH = "/__lf_in_page/";
const IN_PAGE_MODULE_RE = /^(?:[\w-]+\/)*in_page\/[\w-]+\.js$/;
const routedInPage = new WeakSet<Playwright.Page>();

export const parseWindow = (value: string): Window | null => {
  if (value in WINDOWS) return WINDOWS[value]!;
  const [w, h, rest] = value.split("x");
  return rest === undefined && w && h && /^\d+$/.test(w) && /^\d+$/.test(h)
    ? { width: Number(w), height: Number(h), touch: false }
    : null;
};

export const chosenWindow = (
  own: Window,
  viewport: Window | undefined,
  touch: boolean | undefined,
): Window => {
  const base = viewport ?? own;
  return touch === undefined ? base : { ...base, touch };
};

export const viewportFlag = Flag.String("viewport").pipe(
  Flag.optional,
  Flag.withMetavar("WIDTHxHEIGHT|NAME"),
  Flag.withDescription(
    `Window size or named viewport (${Object.entries(WINDOWS)
      .map(([k, w]) => `${k} (${w.width}x${w.height}${w.touch ? ", touch" : ""})`)
      .join(", ")}). WIDTHxHEIGHT uses a mouse.`,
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
export const engineFlag = Flag.Literals("browser", ENGINES).pipe(
  Flag.withDefault("chromium" as Engine),
  Flag.withDescription("Engine to run in: chromium, firefox, webkit, or ios."),
);

export const resolveViewport = (raw: Option.Option<string>) =>
  Effect.gen(function* () {
    if (Option.isNone(raw)) return undefined;
    const parsed = parseWindow(raw.value);
    if (parsed === null) {
      return yield* userError(
        `${JSON.stringify(raw.value)} is neither WIDTHxHEIGHT nor a window: ${Object.keys(WINDOWS).join(", ")}`,
      );
    }
    return parsed;
  });

const NO_SIGNALS = {
  handleSIGINT: false,
  handleSIGTERM: false,
  handleSIGHUP: false,
} as const;

export const scopedHeadlessShell: Effect.Effect<
  Playwright.Browser,
  CliError.UserError,
  Scope.Scope
> = Effect.acquireRelease(
  Effect.tryPromise({
    try: async () => (await import("playwright-core")).chromium.launch(NO_SIGNALS),
    catch: (cause) => userError(String(cause), cause),
  }),
  (b) => Effect.promise(() => b.close().catch(() => undefined)),
);

export const scopedBrowser = (engine: Exclude<Engine, "ios">) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        const pw = await import("playwright-core");
        if (engine !== "chromium")
          return engine === "firefox"
            ? pw.firefox.launch({ ...NO_SIGNALS, firefoxUserPrefs: FIREFOX_PREFS })
            : pw.webkit.launch(NO_SIGNALS);
        const probe = await pw.chromium.launch({
          ...NO_SIGNALS,
          args: ["--enable-automation"],
        });
        let features = "";
        try {
          const cdp = await probe.newBrowserCDPSession();
          features =
            (await cdp.send("Browser.getBrowserCommandLine")).arguments.find((a) =>
              a.startsWith("--disable-features="),
            ) ?? "";
        } finally {
          await probe.close();
        }
        return pw.chromium.launch({
          ...NO_SIGNALS,
          ignoreDefaultArgs: features
            ? ["--hide-scrollbars", features]
            : ["--hide-scrollbars"],
          args: [
            features
              ? `${features},ScrollbarAnimations`
              : "--disable-features=ScrollbarAnimations",
          ],
        });
      },
      catch: (cause) => userError(String(cause), cause),
    }),
    (b) => Effect.promise(() => b.close().catch(() => undefined)),
  );

export const settle = (page: Playwright.Page) =>
  Effect.gen(function* () {
    while (true) {
      yield* oneFrame(page);
      yield* waitUntilReady(page);
      yield* tryPlaywright(() => page.evaluate("document.fonts.ready"));
      yield* waitForProbe(page, "pageSettled");
      yield* oneFrame(page);
      yield* waitUntilReady(page);
      if (yield* tryPlaywright(() => page.evaluate(`(${HOVER_CAUGHT_UP})()`))) return;
      yield* tryPlaywright(() => page.waitForFunction(HOVER_CAUGHT_UP));
    }
  });

const CALL_IN_PAGE = `async ({ module, name, params }) => { const base = /^https?:/.test(document.baseURI) ? document.baseURI : "http://in-page.invalid"; const mod = await import(new URL("/__lf_in_page/" + module, base).href); if (typeof mod[name] !== "function") throw new Error(module + " exports no " + name); return mod[name](...params); }`;

export const callInPage = <A = unknown>(
  page: Playwright.Page,
  moduleRelPath: string,
  exportName: string,
  ...args: ReadonlyArray<unknown>
): Effect.Effect<A, DevToolError> =>
  Effect.tryPromise({
    try: async () => {
      if (!routedInPage.has(page)) {
        await page.route(`**${IN_PAGE_PATH}**`, async (route) => {
          const pathname = new URL(route.request().url()).pathname;
          const rel = pathname.startsWith(IN_PAGE_PATH)
            ? pathname.slice(IN_PAGE_PATH.length)
            : "";
          const full = path.join(REPO_ROOT, rel);
          await route.fulfill(
            IN_PAGE_MODULE_RE.test(rel) && existsSync(full)
              ? { path: full, contentType: "text/javascript" }
              : { status: 404, body: `no in-page module ${rel}` },
          );
        });
        routedInPage.add(page);
      }
      return (await page.evaluate(
        `(${CALL_IN_PAGE})(${JSON.stringify({ module: moduleRelPath, name: exportName, params: args })})`,
      )) as A;
    },
    catch: toDevToolError,
  });

export const said = (error: unknown): string => {
  if (error instanceof CliError.UserError)
    return (
      ((error.userMessage ?? "").trim().split("\n").at(-1) ?? "").split("; ")[0] ||
      "Error"
    );
  if (error instanceof DevToolError)
    return error.message.split("\n", 1)[0]?.trim() || error.nameOverride || "Error";
  if (error instanceof Error)
    return error.message.split("\n", 1)[0]?.trim() || error.name || "Error";
  return String(error).split("\n", 1)[0]?.trim() || "Error";
};

export const formatTraceback = (error: unknown): string => {
  if (error instanceof DevToolError) {
    if (error.cause instanceof Error)
      return `${error.cause.stack ?? `${error.cause.name}: ${error.cause.message}`}\n`;
    const head = `${error.nameOverride ?? "Error"}: ${error.message}`;
    const rest = error.stack?.split("\n").slice(1).join("\n") ?? "";
    return `${rest ? `${head}\n${rest}` : head}\n`;
  }
  return error instanceof Error
    ? `${error.stack ?? `${error.name}: ${error.message}`}\n`
    : `${String(error)}\n`;
};

export interface Visit<A> {
  readonly commit: string;
  readonly result?: A;
  readonly failed?: string;
  readonly error?: unknown;
}

/** Serve `source` from each arm in a fresh macbook window, settle it, and run `run`. */
export const visitArms = <A, R>(opts: {
  readonly browser: Playwright.Browser;
  readonly arms: Readonly<Record<string, Arm>>;
  readonly source: string;
  readonly scratch: string;
  readonly run: (page: Playwright.Page, arm: string) => Effect.Effect<A, unknown, R>;
}) =>
  Effect.forEach(Object.entries(opts.arms), ([arm, { directory, commit }]) => {
    let doing = "build";
    return Effect.gen(function* () {
      const { address } = yield* servingSource(
        directory,
        opts.source,
        path.join(opts.scratch, arm),
      );
      doing = "open";
      const { width, height } = WINDOWS["macbook"]!;
      const context = yield* scopedRenderContext(opts.browser, {
        viewport: { width, height },
        reducedMotion: "reduce",
        colorScheme: "light",
      });
      yield* tryPlaywright(async () => {
        await context.addInitScript(POINTER_SCRIPT);
        await context.addInitScript({ path: PERSON_SCRIPT });
      });
      const page = yield* scopedRenderPage(context);
      doing = "load";
      yield* tryPlaywright(() => page.goto(address));
      yield* settle(page);
      doing = "journey";
      const result = yield* opts.run(page, arm);
      doing = "settle";
      yield* settle(page);
      return { commit, result } as Visit<A>;
    }).pipe(
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);
        const error = Cause.squash(cause);
        return Effect.succeed<Visit<A>>({
          commit,
          failed: `${doing}: ${said(error)}`,
          error,
        });
      }),
      Effect.map((visit) => [arm, visit] as const),
    );
  });
