/** Browser health watches, error collector, and WatchedBrowser wrapper. */
import fs from "node:fs";
import path from "node:path";
import { clearTimeout, setTimeout } from "node:timers";
import { isDeepStrictEqual } from "node:util";
import { buildSync } from "esbuild";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type ConsoleMessage,
  type ElementHandle,
  expect,
  type Frame,
  type Page,
  type Request,
  type Response,
  test,
} from "playwright/test";
import { readRenderProbe } from "../../../server/platform/render-host.ts";
import { rendered } from "../../../server/render/readiness.ts";
import { armInterception, clearInPageRoutes, registerRawPageRoute } from "./in-page.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "./session.ts";

const WATCH_PLATFORM_PATH = path.join(REPO_ROOT, "tests", "watch_platform.js");
const WRITE_WATCH_PATH = path.join(REPO_ROOT, "tests", "write_watch.js");
const INPUT_WORK_WATCH_PATH = path.join(REPO_ROOT, "tests", "input_work_watch.js");
const WATCH_RUNTIME_PATH = path.join(REPO_ROOT, "tests", "in_page", "watch_runtime.ts");
const TSCONFIG_PATHS = path.join(REPO_ROOT, "browser", "types", "tsconfig.paths.json");

const LOAD_FAILED =
  /^\[JavaScript Warning: "Loading failed for the (?:module|<script>) with source “([^”]+)”/;
const MODULE_TYPE_REFUSED =
  /^\[JavaScript Error: "Loading module from “([^”]+)” was blocked because of a disallowed MIME type/;
const FORCED_LAYOUT =
  '[JavaScript Warning: "Layout was forced before the page was fully loaded';
// A script's lines count from 1, so Firefox forced this layout itself, as when a page it
// has yet to draw is reloaded.
const BY_NO_SCRIPT = / line: 0\}\]$/;
const REORDERED_MICROTASKS =
  '[JavaScript Warning: "The execution of microtasks on this page was reordered';
const SAMPLE_PATH = /\/api\/samples\/[0-9a-f]{32}/;
const NOT_NETWORK_FAILURES = new Set(["NS_BINDING_ABORTED", "NS_ERROR_ABORT"]);

interface BrowserProblem {
  readonly code: string;
  readonly at: string;
  readonly values: Readonly<Record<string, unknown>>;
}

type ProblemMatcher =
  | string
  | ((problem: BrowserProblem) => boolean)
  | ({ readonly code: string; readonly at?: string } & Readonly<
      Record<string, unknown>
    >);

interface ChromiumOnlyText {
  readonly chromiumOnly: true;
  readonly text: string;
}

type ExpectedProblem = ProblemMatcher | ChromiumOnlyText;

/** Chromium's console diagnostic prefix for an arranged HTTP error. Firefox writes no
 *  console error for failed HTTP statuses, so `consumeBrowserErrors` skips this matcher
 *  on Firefox. */
export function httpErrorConsole(status: number): ExpectedProblem {
  return {
    chromiumOnly: true,
    text: `Failed to load resource: the server responded with a status of ${status}`,
  };
}

interface WatchState {
  readonly errors: BrowserProblem[];
  readonly waiters: Set<() => void>;
  readonly javaScriptEnabled: boolean;
  resizeNotices: BrowserProblem[] | null;
}

const pageWatchStates = new WeakMap<Page, WatchState>();
const attachedPages = new WeakSet<Page>();
const watchScriptCache = new Map<string, string>();

/** Build and cache the combined health-sensor init script by its variants. The sensors
 *  hold what Leaf and a page draw to Leaf's rules, so they stay out of the inspector's
 *  frame, which is Effect UI's own, and of one sandboxed from scripts, where a library
 *  draws a copy, as a playback does. Each shares its page's origin, and a frame
 *  checks `location.ancestorOrigins` before reading `frameElement`, since WebKit logs a
 *  console error for reading it under a cross-origin parent. */
function buildWatchScript(shifts: boolean, nativeFrames: boolean): string {
  const key = `${shifts}:${nativeFrames}`;
  const cached = watchScriptCache.get(key);
  if (cached !== undefined) return cached;
  const bundle = buildSync({
    entryPoints: [WATCH_RUNTIME_PATH],
    bundle: true,
    write: false,
    tsconfig: TSCONFIG_PATHS,
    define: { SURVEY_SHIFTS: JSON.stringify(shifts) },
  });
  const runtimeWatch = bundle.outputFiles[0]?.text;
  if (runtimeWatch === undefined) {
    throw new Error(`esbuild produced no output for ${WATCH_RUNTIME_PATH}`);
  }
  const sensors = [
    fs.readFileSync(WATCH_PLATFORM_PATH, "utf8"),
    fs.readFileSync(WRITE_WATCH_PATH, "utf8"),
    ...(nativeFrames ? ["window.lfWatchPlatform.nativeFrames();"] : []),
    fs.readFileSync(INPUT_WORK_WATCH_PATH, "utf8"),
    runtimeWatch,
  ];
  const script =
    "if (!/^(image\\/(?!svg)|video\\/|audio\\/)/.test(document.contentType) &&\n" +
    "  !((location.ancestorOrigins?.[0] ?? origin) === origin &&\n" +
    '    window.frameElement?.matches("[data-effect-ui-devtools], [sandbox]:not([sandbox~=allow-scripts])"))) {\n' +
    sensors
      .map(
        (sensor) =>
          `try {\n${sensor}\n} catch (error) { queueMicrotask(() => { throw error; }); }`,
      )
      .join("\n") +
    "\n}";
  watchScriptCache.set(key, script);
  return script;
}

function inSampleOrSrcdoc(location: string): boolean {
  if (location === "about:srcdoc") return true;
  try {
    return SAMPLE_PATH.test(new URL(location).pathname);
  } catch {
    return false;
  }
}

function consoleFinding(message: ConsoleMessage): BrowserProblem | null {
  const url = message.location().url;
  const text = message.text();
  // The browser's own scripts, and Playwright's in WebKit, which sandboxed frames refuse.
  if (/^(chrome|web-inspector):/.test(url)) return null;
  const kind = message.type();
  if (kind === "warning" && text.startsWith(REORDERED_MICROTASKS)) return null;
  // A frame still loading, which the page's recorder reads too (host/recorder.ts).
  if (
    kind === "warning" &&
    text.startsWith(FORCED_LAYOUT) &&
    (inSampleOrSrcdoc(url) ||
      text.includes("/vendor/rrweb-record.esm.js") ||
      BY_NO_SCRIPT.test(text))
  )
    return null;
  if (kind === "warning") {
    return { code: "console-warning", at: "", values: { text, url } };
  }
  if (kind !== "error") return null;
  return { code: "console-error", at: "", values: { text, url } };
}

function exceptionFinding(error: Error): BrowserProblem {
  const message = error.message || String(error);
  const stack = error.stack;
  const text = stack
    ? stack.includes(message)
      ? stack
      : `${message}\n${stack}`
    : message;
  return { code: "page-exception", at: "", values: { text } };
}

function windowFinding(error: { text: string; resizeLoop: boolean }): BrowserProblem {
  return {
    code: error.resizeLoop ? "resize-loop" : "page-exception",
    at: "",
    values: { text: error.text },
  };
}

function readWatchFinding(raw: Record<string, unknown>): BrowserProblem {
  const { code, at, ...rest } = raw;
  return {
    code: typeof code === "string" ? code : "unknown-watch-finding",
    at: typeof at === "string" ? at : "",
    values: rest,
  };
}

function formatProblem(problem: BrowserProblem): string {
  const at = problem.at ? ` at ${problem.at}` : "";
  const text = problem.values["text"];
  if (typeof text === "string") {
    const url = problem.values["url"];
    const suffix =
      problem.code === "console-error" && typeof url === "string" && url
        ? ` — ${url}`
        : "";
    return `[${problem.code}${at}] ${text}${suffix}`;
  }
  return `[${problem.code}${at}] ${JSON.stringify(problem.values)}`;
}

function said(problem: BrowserProblem): string | null {
  const text = problem.values["text"];
  if (typeof text !== "string") return null;
  return text.split("\n")[0] ?? "";
}

function placeStepMatches(actual: string, expected: string): boolean {
  const [actualName, ...actualClasses] = actual.split(".");
  const [expectedName, ...expectedClasses] = expected.split(".");
  if (actualName !== expectedName) return false;
  const actualSet = new Set(actualClasses);
  return expectedClasses.every((cls) => actualSet.has(cls));
}

function isProblem(problem: BrowserProblem, expected: ProblemMatcher): boolean {
  if (typeof expected === "function") return expected(problem);
  if (typeof expected === "string") {
    const line = said(problem);
    return line !== null && line.includes(expected);
  }
  if (problem.code !== expected.code) return false;
  for (const [name, value] of Object.entries(expected)) {
    if (name === "code") continue;
    const actual = name === "at" ? problem.at : problem.values[name];
    if (
      (name === "node" || name === "field" || name === "place") &&
      Array.isArray(value)
    ) {
      if (!Array.isArray(actual) || actual.length !== value.length) return false;
      for (let i = 0; i < value.length; i += 1) {
        const a = actual[i];
        const e = value[i];
        if (typeof a !== "string" || typeof e !== "string") return false;
        if (!placeStepMatches(a, e)) return false;
      }
    } else if (!isDeepStrictEqual(actual, value)) {
      return false;
    }
  }
  return true;
}

function isChromiumOnly(item: ExpectedProblem): item is ChromiumOnlyText {
  return typeof item === "object" && "chromiumOnly" in item;
}

// Chromium names why a request got no answer. WebKit words that its own way, and logs
// nothing where the test aborts the request.
const isUnanswered = (item: ExpectedProblem) =>
  isChromiumOnly(item) && item.text.includes("net::");
const unansweredInWebKit = ({ code, values }: BrowserProblem) =>
  code === "console-error" &&
  /^Failed to load resource: (?!the server responded)/.test(String(values["text"]));

function matchersForEngine(
  page: Page,
  expected: readonly ExpectedProblem[],
): ProblemMatcher[] {
  const engine = page.context().browser()?.browserType().name();
  const result: ProblemMatcher[] = [];
  for (const item of expected) {
    if (isChromiumOnly(item)) {
      if (engine === "webkit" && isUnanswered(item)) result.push(unansweredInWebKit);
      else if (engine !== "firefox") result.push(item.text);
    } else {
      result.push(item);
    }
  }
  return result;
}

function stateOf(page: Page): WatchState {
  const state = pageWatchStates.get(page);
  if (!state) {
    throw new Error("page was not opened through watchedBrowser");
  }
  return state;
}

function recordError(state: WatchState, problem: BrowserProblem): void {
  state.errors.push(problem);
  for (const wake of state.waiters) wake();
  state.waiters.clear();
}

function waitForFirstError(page: Page, state: WatchState): Promise<void> {
  if (state.errors.length > 0 || page.isClosed()) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      state.waiters.delete(done);
      page.off("close", done);
      resolve();
    };
    const timer = setTimeout(done, SERVED_TIMEOUT_MS);
    state.waiters.add(done);
    page.once("close", done);
  });
}

export async function consumeBrowserErrors(
  page: Page,
  ...expected: readonly ExpectedProblem[]
): Promise<BrowserProblem[]> {
  if (!expected.length) {
    throw new Error("expected browser problems cannot be empty");
  }
  if (!matchersForEngine(page, expected).length) return [];
  const engine = page.context().browser()?.browserType().name();
  if (
    engine === "webkit" &&
    expected.every(isChromiumOnly) &&
    expected.some(isUnanswered)
  )
    return drainBrowserErrors(page, ...expected);

  await waitForFirstError(page, stateOf(page));
  const errors = drainBrowserErrors(page, ...expected);
  if (errors.length === 0) {
    throw new Error("unexpected browser errors:\n<no browser problems recorded>");
  }
  return errors;
}

/** Consume zero or more already-recorded problems on `page` matching `expected` without
 *  waiting. Rejects any unexpected problem just like `consumeBrowserErrors`. */
export function drainBrowserErrors(
  page: Page,
  ...expected: readonly ExpectedProblem[]
): BrowserProblem[] {
  if (!expected.length) {
    throw new Error("expected browser problems cannot be empty");
  }
  const matchers = matchersForEngine(page, expected);
  const state = stateOf(page);
  const errors = state.errors.splice(0);
  const ok = errors.every((error) =>
    matchers.some((matcher) => isProblem(error, matcher)),
  );
  if (!ok) {
    throw new Error(
      `unexpected browser errors:\n${errors.map(formatProblem).join("\n")}`,
    );
  }
  return errors;
}

/** Return and clear any browser problems recorded on `page` so far without waiting. */
export function takeBrowserErrors(page: Page): BrowserProblem[] {
  return stateOf(page).errors.splice(0);
}

/** Run `body` while setting aside `ResizeObserver loop` notices on `page`; every other
 *  browser problem still reaches the collector. */
export async function ignoringResizeNotices<T>(
  page: Page,
  body: () => Promise<T>,
): Promise<T> {
  const state = stateOf(page);
  const outside = state.resizeNotices;
  state.resizeNotices = [];
  try {
    return await body();
  } finally {
    state.resizeNotices = outside;
  }
}

/** Discard any `ResizeObserver loop` notices buffered inside an enclosing
 *  `confirmingResizeNotices` / `ignoringResizeNotices` block. */
export function clearResizeNotices(page: Page): void {
  stateOf(page).resizeNotices?.splice(0);
}

/** Run `attempt`, classifying single-load vs recurring ResizeObserver loop notices. */
export async function confirmingResizeNotices(
  page: Page,
  attempt: () => Promise<void>,
  again?: () => Promise<void>,
): Promise<void> {
  const state = stateOf(page);
  const errors = state.errors;
  const start = errors.length;

  const runNoticed = async (act: () => Promise<void>): Promise<BrowserProblem[]> => {
    const outside = state.resizeNotices;
    const notices: BrowserProblem[] = [];
    state.resizeNotices = notices;
    try {
      await act();
    } catch (err) {
      for (const notice of notices) recordError(state, notice);
      throw err;
    } finally {
      state.resizeNotices = outside;
    }
    return notices;
  };

  const notices = await runNoticed(attempt);
  if (notices.length === 0) return;

  const first = errors.splice(start);
  let confirmingNotices: BrowserProblem[];
  try {
    confirmingNotices = await runNoticed(again ?? attempt);
  } catch (err) {
    for (const notice of notices) {
      if (!errors.some((e) => isDeepStrictEqual(e, notice))) {
        recordError(state, notice);
      }
    }
    throw err;
  } finally {
    const repeated = errors.slice(start);
    for (const problem of first) {
      const idx = repeated.findIndex((candidate) =>
        isDeepStrictEqual(candidate, problem),
      );
      if (idx !== -1) {
        repeated.splice(idx, 1);
      } else {
        recordError(state, problem);
      }
    }
  }
  if (confirmingNotices.length > 0) {
    const firstNotice = confirmingNotices[0]!;
    recordError(state, {
      ...firstNotice,
      values: { ...firstNotice.values, confirmation: "recurred" },
    });
  }
}

interface WatchJudgement {
  complete: boolean;
  error: unknown;
}

interface WatchWindow extends Window {
  lfWatchJudgement?: WatchJudgement;
  lfShiftsJudged?: () => Promise<void>;
  lfWordsJudged?: () => Promise<void>;
  lfSwapsJudged?: () => Promise<void>;
}

async function judgeFrameWatches(frame: Frame): Promise<void> {
  await frame.waitForFunction(
    () => {
      const win = window as WatchWindow;
      let judgement = win.lfWatchJudgement;
      if (!judgement) {
        judgement = win.lfWatchJudgement = { complete: false, error: null };
        Promise.resolve()
          .then(async () => {
            await win.lfShiftsJudged?.();
            await win.lfWordsJudged?.();
            await win.lfSwapsJudged?.();
          })
          .then(
            () => {
              judgement!.complete = true;
            },
            (error: unknown) => {
              judgement!.error = error;
            },
          );
      }
      if (judgement.error) {
        delete win.lfWatchJudgement;
        throw judgement.error;
      }
      if (!judgement.complete) return false;
      delete win.lfWatchJudgement;
      return true;
    },
    undefined,
    { polling: 10, timeout: SERVED_TIMEOUT_MS },
  );
}

/** Run every frame's shift, word and swap judgements to completion, throwing the
 *  first problem a watch reports. A frame that detaches meanwhile is skipped. */
export async function judgeWatches(page: Page): Promise<void> {
  for (const frame of page.frames()) {
    try {
      // A frame that runs no script has no watches, and WebKit never answers a poll there.
      const host = frame.parentFrame() && (await frame.frameElement());
      const sandbox = (await host?.getAttribute("sandbox")) ?? "allow-scripts";
      if (!sandbox.includes("allow-scripts")) continue;
      await judgeFrameWatches(frame);
    } catch (err) {
      if (!frame.isDetached() && !page.isClosed()) {
        throw new Error(
          `judging the watches in ${frame.url()}: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        );
      }
    }
  }
}

export interface WatchedBrowser {
  readonly unwatched: Browser;
  newContext(options?: BrowserContextOptions): Promise<BrowserContext>;
  newPage(
    options?: BrowserContextOptions & { readonly nativeFrames?: boolean },
  ): Promise<Page>;
  /** Drain watches while servers still answer, verify zero unconsumed problems,
   *  then unroute and close every context opened through this browser. */
  finish(options: { readonly drainWatches: boolean }): Promise<void>;
}

interface WatchedBrowserOptions {
  readonly watchShifts: boolean;
  readonly cpuThrottle: number | null;
}

interface BrowserController {
  readonly raw: Browser;
  activeWatcher: WatchedBrowser | null;
}

const browserControllers = new WeakMap<Browser, BrowserController>();

/** Wrap a worker-scoped Playwright `Browser` so `browser.newContext()` and
 *  `browser.newPage()` inside any test route through that test's active
 *  `WatchedBrowser`. */
export function wrapWorkerBrowser(raw: Browser): Browser {
  const controller: BrowserController = { raw, activeWatcher: null };
  const proxied = new Proxy(raw, {
    get(target, prop) {
      if (prop === "newContext") {
        return (options?: BrowserContextOptions) =>
          controller.activeWatcher
            ? controller.activeWatcher.newContext(options)
            : target.newContext(options);
      }
      if (prop === "newPage") {
        return (options?: BrowserContextOptions) =>
          controller.activeWatcher
            ? controller.activeWatcher.newPage(options)
            : target.newPage(options);
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  browserControllers.set(proxied, controller);
  return proxied;
}

/** Create a per-test `WatchedBrowser` and bind it to the worker's wrapped `browser`
 *  for the duration of the test. */
export function bindWatchedBrowser(
  browser: Browser,
  defaults: WatchedBrowserOptions,
): { readonly watched: WatchedBrowser; unbind(): void } {
  const controller = browserControllers.get(browser);
  const raw = controller ? controller.raw : browser;
  const watched = createWatchedBrowser(raw, defaults);
  if (controller) controller.activeWatcher = watched;
  return {
    watched,
    unbind() {
      if (controller && controller.activeWatcher === watched) {
        controller.activeWatcher = null;
      }
    },
  };
}

export function createWatchedBrowser(
  browser: Browser,
  defaults: WatchedBrowserOptions,
): WatchedBrowser {
  const ownedContexts = new Set<BrowserContext>();
  const watchedPages: Page[] = [];
  const engineName = browser.browserType().name();

  function ensurePageState(page: Page, javaScriptEnabled: boolean): WatchState {
    const existing = pageWatchStates.get(page);
    if (existing) return existing;
    const state: WatchState = {
      errors: [],
      waiters: new Set(),
      javaScriptEnabled,
      resizeNotices: null,
    };
    pageWatchStates.set(page, state);
    watchedPages.push(page);
    return state;
  }

  async function createWatchedContext(
    options: BrowserContextOptions | undefined,
    nativeFrames: boolean,
  ): Promise<BrowserContext> {
    if (options?.isMobile) {
      test.skip(engineName === "firefox", "Playwright's Firefox emulates no phone");
    }
    const context = await browser.newContext(options);
    ownedContexts.add(context);
    const javaScriptEnabled = options?.javaScriptEnabled ?? true;
    const cpuThrottle = defaults.cpuThrottle;
    const throttlePromises = new WeakMap<Page, Promise<void>>();

    const originalClose = context.close.bind(context);
    const unrouteAndClose: BrowserContext["close"] = async (closeOptions) => {
      if (!ownedContexts.delete(context)) return;
      for (const page of context.pages()) {
        // The handlers have stopped by the time Playwright's Firefox fails here, as it
        // does once a page has navigated away from a request it held.
        await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
        clearInPageRoutes(page);
      }
      await context.unrouteAll({ behavior: "ignoreErrors" });
      await originalClose(closeOptions);
    };
    context.close = unrouteAndClose;
    context.on("close", () => {
      ownedContexts.delete(context);
    });
    context.setDefaultTimeout(SERVED_TIMEOUT_MS);

    const originalContextRoute = context.route.bind(context);
    context.route = async (url, handler, routeOptions) => {
      for (const existing of context.pages()) {
        await armInterception(existing);
      }
      return originalContextRoute(url, handler, routeOptions);
    };

    function attachPageListeners(page: Page): void {
      if (attachedPages.has(page)) return;
      attachedPages.add(page);
      const state = ensurePageState(page, javaScriptEnabled);

      const originalRoute = page.route.bind(page);
      registerRawPageRoute(page, originalRoute);
      page.route = async (url, handler, routeOptions) => {
        await armInterception(page);
        return originalRoute(url, handler, routeOptions);
      };

      const originalUnrouteAll = page.unrouteAll.bind(page);
      page.unrouteAll = async (unrouteOptions) => {
        clearInPageRoutes(page);
        return originalUnrouteAll(unrouteOptions);
      };

      if (cpuThrottle && engineName === "chromium") {
        const throttle = (async () => {
          const cdp = await context.newCDPSession(page);
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
        })().catch((err: unknown) => {
          if (!page.isClosed()) throw err;
        });
        throttlePromises.set(page, throttle);
      }

      const failedLoads = new Set<string>();
      const wrongType = new Set<string>();
      const typeRefused = new Set<string>();

      if (engineName === "firefox") {
        page.on("requestfailed", (request: Request) => {
          const failure = request.failure()?.errorText;
          if (failure === "NS_ERROR_CORRUPTED_CONTENT") {
            wrongType.add(request.url());
          } else if (failure && !NOT_NETWORK_FAILURES.has(failure)) {
            failedLoads.add(request.url());
          }
        });
        page.on("response", (response: Response) => {
          if (response.status() >= 400) {
            failedLoads.add(response.url());
          }
        });
      }

      page.on("console", (message: ConsoleMessage) => {
        // A frame that runs no script refuses the harness's own, which nobody else adds.
        if (/^Blocked script execution in 'about:(blank|srcdoc)'/.test(message.text()))
          return;
        const problem = consoleFinding(message);
        const refusedMatch = MODULE_TYPE_REFUSED.exec(message.text());
        if (refusedMatch?.[1]) typeRefused.add(refusedMatch[1]);
        const cutMatch = LOAD_FAILED.exec(message.text());
        if (
          problem !== null &&
          (!cutMatch ||
            (cutMatch[1] !== undefined &&
              (failedLoads.has(cutMatch[1]) ||
                (wrongType.has(cutMatch[1]) && !typeRefused.has(cutMatch[1])) ||
                cutMatch[1].startsWith("file:"))))
        ) {
          recordError(state, problem);
        }
      });

      page.on("pageerror", (error: Error) => {
        recordError(state, exceptionFinding(error));
      });
    }

    // Install listeners and init scripts at context level so every page opened
    // via `context.newPage()`, `page.context().newPage()`, or `window.open()`
    // goes through the exact same health watches.
    context.on("page", attachPageListeners);

    const originalNewPage = context.newPage.bind(context);
    context.newPage = async () => {
      const page = await originalNewPage();
      attachPageListeners(page);
      await throttlePromises.get(page);
      return page;
    };

    if (javaScriptEnabled) {
      if (nativeFrames) await context.clock.install();
      // Stand in for a user's browser so Leaf counts reads as a person's.
      await context.addInitScript(
        "Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });",
      );
      await context.addInitScript(readRenderProbe("driver.ts"));
      await context.exposeBinding(
        "__leafWindowError",
        (source, error: { text: string; resizeLoop: boolean }) => {
          const state = ensurePageState(source.page, javaScriptEnabled);
          const problem = windowFinding(error);
          if (problem.code === "resize-loop" && state.resizeNotices !== null) {
            state.resizeNotices.push(problem);
          } else {
            recordError(state, problem);
          }
        },
      );
      await context.addInitScript(readRenderProbe("init.ts"));
      await context.exposeBinding(
        "__leafWatchFinding",
        (source, found: Record<string, unknown>) => {
          recordError(
            ensurePageState(source.page, javaScriptEnabled),
            readWatchFinding(found),
          );
        },
      );
      await context.addInitScript(buildWatchScript(defaults.watchShifts, nativeFrames));
    }

    return context;
  }

  return {
    unwatched: browser,

    newContext(options?: BrowserContextOptions): Promise<BrowserContext> {
      return createWatchedContext(options, false);
    },

    async newPage(
      options?: BrowserContextOptions & { readonly nativeFrames?: boolean },
    ): Promise<Page> {
      const { nativeFrames, ...contextOptions } = options ?? {};
      const context = await createWatchedContext(contextOptions, nativeFrames ?? false);
      return context.newPage();
    },

    async finish({ drainWatches }): Promise<void> {
      let drainError: unknown = null;
      if (drainWatches) {
        try {
          for (const page of watchedPages) {
            const state = pageWatchStates.get(page);
            if (!state || !state.javaScriptEnabled || page.isClosed()) continue;
            await judgeWatches(page);
          }
        } catch (err) {
          drainError = err;
        }
      }

      const problems: string[] = [];
      for (const page of watchedPages) {
        const state = pageWatchStates.get(page);
        if (!state) continue;
        const pageUrl = page.isClosed() ? "<closed page>" : page.url();
        for (const problem of state.errors) {
          problems.push(`${pageUrl}: ${formatProblem(problem)}`);
        }
      }

      const closeErrors: unknown[] = [];
      for (const context of [...ownedContexts].reverse()) {
        try {
          await context.close();
        } catch (err) {
          closeErrors.push(err);
        }
      }

      if (drainError) throw drainError;
      if (drainWatches && problems.length > 0) {
        throw new Error(`Browser problems detected:\n${problems.join("\n")}`);
      }
      if (closeErrors.length > 0) {
        throw closeErrors[0];
      }
    },
  };
}

/** Launch a standalone browser under `createWatchedBrowser`, draining watches on success
 *  and closing the browser unconditionally. */
export async function withLaunchedWatchedBrowser<T>(
  launch: () => Promise<Browser>,
  options: WatchedBrowserOptions,
  run: (watched: WatchedBrowser) => Promise<T>,
): Promise<T> {
  const raw = await launch();
  const watched = createWatchedBrowser(raw, options);
  let failed = false;
  try {
    return await run(watched);
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    try {
      await watched.finish({ drainWatches: !failed });
    } finally {
      await raw.close();
    }
  }
}

/** One DOM write `tests/write_watch.js` heard, by the step of the scroll it came in. */
export interface ScrollWrite {
  readonly step: number | null;
  readonly key: string;
  readonly type: string;
  readonly attribute?: string | null;
  readonly target: readonly string[];
  /** The numbers of the nodes a child-list write added or removed. */
  readonly nodes?: readonly number[];
}

interface WriteWatchWindow extends Window {
  lfWrites?: ScrollWrite[] | null;
  lfWriteStep?: number | null;
}

/** Return the DOM writes recorded since `window.lfWrites` was started, and end recording. */
export const takeWrites = (page: Page): Promise<ScrollWrite[]> =>
  page.evaluate(() => {
    const win = window as WriteWatchWindow;
    const writes = win.lfWrites ?? [];
    win.lfWrites = null;
    return writes;
  });

/** What Leaf wrote while `scroller` (an element id, ElementHandle, or the document when
 *  omitted) scrolled by each of `steps`. */
export async function scrollWrites(
  page: Page,
  steps: readonly number[],
  scroller?: string | ElementHandle<Element>,
): Promise<ScrollWrite[]> {
  await page.mouse.move(2, 300);
  await rendered(page);
  await page.evaluate(() => {
    const win = window as WriteWatchWindow;
    win.lfWrites = [];
    win.lfWriteStep = null;
  });
  const target =
    typeof scroller === "object"
      ? scroller
      : await page.evaluateHandle(
          (id) => (id ? document.getElementById(id)! : document.scrollingElement!),
          scroller,
        );
  const start = await target.evaluate((el) => el.scrollTop);
  for (const [index, step] of steps.entries()) {
    await target.evaluate(
      (el, [i, dy]: readonly [number, number]) => {
        (window as WriteWatchWindow).lfWriteStep = i;
        el.scrollBy(0, dy);
      },
      [index, step] as const,
    );
    await rendered(page);
  }
  // Firefox keeps a scroll offset in 1/60 px, so a fractional start comes back off
  // in the fifth decimal.
  expect(
    await target.evaluate((el) => el.scrollTop),
    "the scroll did not go where its steps lead",
  ).toBeCloseTo(start + steps.reduce((a, b) => a + b, 0), 2);
  return await takeWrites(page);
}

/** Report any target whose writes recur on more than a third of `frames` scroll steps. */
export function scrollFollowers(
  writes: readonly ScrollWrite[],
  frames: number,
): string[] {
  return [...Map.groupBy(writes, (write) => write.key).values()].flatMap((list) => {
    const first = list[0]!;
    const steps = new Set(list.map((w) => w.step)).size;
    return steps > Math.max(2, frames / 3)
      ? [
          `${first.type} ${first.attribute ?? ""} on ${first.target.join(" > ")} follows the scroll, written on ${steps} steps`,
        ]
      : [];
  });
}
