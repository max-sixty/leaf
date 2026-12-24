/** Browser health watches, error collector, and WatchedBrowser wrapper.
 *
 * Ports `WatchedBrowser`, `watched`, `watch_sources`, `judge_watches`,
 * `confirming_resize_notices`, and `consume_browser_errors` from
 * `tests/render_harness.py` and `src/leaf/pages/render_check/scheme.py`. */
import fs from "node:fs";
import path from "node:path";
import { buildSync } from "esbuild";
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  ConsoleMessage,
  Frame,
  Page,
  Request,
  Response,
} from "playwright/test";
import { clearInPageRoutes } from "./in-page.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "./session.ts";

const WATCH_PLATFORM_PATH = path.join(REPO_ROOT, "tests", "watch_platform.js");
const WRITE_WATCH_PATH = path.join(REPO_ROOT, "tests", "write_watch.js");
const INPUT_WORK_WATCH_PATH = path.join(REPO_ROOT, "tests", "input_work_watch.js");
const WATCH_RUNTIME_PATH = path.join(REPO_ROOT, "tests", "in_page", "watch_runtime.js");
const TSCONFIG_PATHS = path.join(REPO_ROOT, "browser", "types", "tsconfig.paths.json");
const PROBE_ROOT = path.join(REPO_ROOT, "src", "leaf", "source", "render-probes");
export const DRIVER_SOURCE_PATH = path.join(PROBE_ROOT, "driver.js");
const WINDOW_ERRORS_SOURCE_PATH = path.join(PROBE_ROOT, "init.js");

const MODULE_LOAD_FAILED =
  /^\[JavaScript Warning: "Loading failed for the module with source “([^”]+)”/;
const MODULE_TYPE_REFUSED =
  /^\[JavaScript Error: "Loading module from “([^”]+)” was blocked because of a disallowed MIME type/;
const FORCED_LAYOUT =
  '[JavaScript Warning: "Layout was forced before the page was fully loaded';
const REORDERED_MICROTASKS =
  '[JavaScript Warning: "The execution of microtasks on this page was reordered';
const UNRECOGNIZED_INTERACTIVE_WIDGET =
  'Viewport argument key "interactive-widget" not recognized and ignored.';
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

/** Marks console text only Chromium writes (e.g. failed resource loads), which
 *  Firefox skips when matching expected problems. */
interface ChromiumOnlyText {
  readonly chromiumOnly: true;
  readonly text: string;
}

type ExpectedProblem = ProblemMatcher | ChromiumOnlyText;

interface WatchState {
  readonly errors: BrowserProblem[];
  readonly javaScriptEnabled: boolean;
  resizeNotices: BrowserProblem[] | null;
}

const pageWatchStates = new WeakMap<Page, WatchState>();
const driverInstalled = new WeakSet<Page>();
const watchBundleCache = new Map<boolean, string>();
const watchScriptCache = new Map<string, string>();
let staticWatchSources: {
  platform: string;
  write: string;
  inputWork: string;
} | null = null;

function readStaticWatches() {
  if (!staticWatchSources) {
    staticWatchSources = {
      platform: fs.readFileSync(WATCH_PLATFORM_PATH, "utf8"),
      write: fs.readFileSync(WRITE_WATCH_PATH, "utf8"),
      inputWork: fs.readFileSync(INPUT_WORK_WATCH_PATH, "utf8"),
    };
  }
  return staticWatchSources;
}

function bundleWatchRuntime(shifts: boolean): string {
  const cached = watchBundleCache.get(shifts);
  if (cached !== undefined) return cached;
  const result = buildSync({
    entryPoints: [WATCH_RUNTIME_PATH],
    bundle: true,
    write: false,
    tsconfig: TSCONFIG_PATHS,
    define: { SURVEY_SHIFTS: JSON.stringify(shifts) },
  });
  const text = result.outputFiles[0]?.text;
  if (text === undefined) {
    throw new Error(`esbuild produced no output for ${WATCH_RUNTIME_PATH}`);
  }
  watchBundleCache.set(shifts, text);
  return text;
}

/** Combine every browser health sensor into one init script so ordering is fixed. */
function buildWatchScript(shifts: boolean, nativeFrames: boolean): string {
  const key = `${shifts}:${nativeFrames}`;
  const cached = watchScriptCache.get(key);
  if (cached !== undefined) return cached;
  const { platform, write, inputWork } = readStaticWatches();
  const sensors = [
    platform,
    write,
    ...(nativeFrames ? ["window.lfWatchPlatform.nativeFrames();"] : []),
    inputWork,
    bundleWatchRuntime(shifts),
  ];
  const script =
    "if (!/^(image\\/(?!svg)|video\\/|audio\\/)/.test(document.contentType)) {\n" +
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

export async function installRenderDriver(page: Page): Promise<void> {
  if (driverInstalled.has(page)) return;
  await page.addInitScript({ path: DRIVER_SOURCE_PATH });
  driverInstalled.add(page);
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
  if (url.startsWith("chrome:")) return null;
  const kind = message.type();
  if (kind === "warning" && text.startsWith(REORDERED_MICROTASKS)) return null;
  if (kind === "warning" && text.startsWith(FORCED_LAYOUT) && inSampleOrSrcdoc(url)) {
    return null;
  }
  if (kind === "error" && text === UNRECOGNIZED_INTERACTIVE_WIDGET) return null;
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

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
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
    } else if (!deepEqual(actual, value)) {
      return false;
    }
  }
  return true;
}

function isChromiumOnly(item: ExpectedProblem): item is ChromiumOnlyText {
  return typeof item === "object" && "chromiumOnly" in item;
}

function matchersForEngine(
  page: Page,
  expected: readonly ExpectedProblem[],
): ProblemMatcher[] {
  const isFirefox = page.context().browser()?.browserType().name() === "firefox";
  const result: ProblemMatcher[] = [];
  for (const item of expected) {
    if (isChromiumOnly(item)) {
      if (!isFirefox) result.push(item.text);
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

function takeBrowserErrors(page: Page): BrowserProblem[] {
  const state = stateOf(page);
  const taken = state.errors.slice();
  state.errors.length = 0;
  return taken;
}

export async function consumeBrowserErrors(
  page: Page,
  ...expected: readonly ExpectedProblem[]
): Promise<BrowserProblem[]> {
  if (!expected.length) {
    throw new Error("expected browser problems cannot be empty");
  }
  const matchers = matchersForEngine(page, expected);
  if (!matchers.length) return [];

  const state = stateOf(page);
  const deadline = Date.now() + SERVED_TIMEOUT_MS;
  while (state.errors.length === 0 && !page.isClosed() && Date.now() < deadline) {
    await page.waitForTimeout(25);
  }
  const errors = takeBrowserErrors(page);
  const ok =
    errors.length > 0 &&
    errors.every((error) => matchers.some((matcher) => isProblem(error, matcher)));
  if (!ok) {
    const shown = errors.length
      ? errors.map(formatProblem).join("\n")
      : "<no browser problems recorded>";
    throw new Error(`unexpected browser errors:\n${shown}`);
  }
  return errors;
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
      errors.push(...notices);
      throw err;
    } finally {
      state.resizeNotices = outside;
    }
    return notices;
  };

  const notices = await runNoticed(attempt);
  if (notices.length === 0) return;

  const first = errors.splice(start);
  let confirmingNotices: BrowserProblem[] = [];
  try {
    confirmingNotices = await runNoticed(again ?? attempt);
  } catch (err) {
    for (const notice of notices) {
      if (!errors.some((e) => deepEqual(e, notice))) errors.push(notice);
    }
    throw err;
  } finally {
    const repeated = errors.slice(start);
    for (const problem of first) {
      const idx = repeated.findIndex((candidate) => deepEqual(candidate, problem));
      if (idx !== -1) {
        repeated.splice(idx, 1);
      } else {
        errors.push(problem);
      }
    }
  }
  if (confirmingNotices.length > 0) {
    const firstNotice = confirmingNotices[0]!;
    errors.push({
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

interface WatchPageOptions {
  readonly javaScriptEnabled?: boolean;
  readonly nativeFrames?: boolean;
  readonly watchShifts?: boolean;
  readonly cpuThrottle?: number | null;
}

export interface WatchedContext {
  readonly raw: BrowserContext;
  newPage(options?: { readonly nativeFrames?: boolean }): Promise<Page>;
  close(): Promise<void>;
}

export interface WatchedBrowser {
  readonly unwatched: Browser;
  newContext(options?: BrowserContextOptions): Promise<WatchedContext>;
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

export function createWatchedBrowser(
  browser: Browser,
  defaults: WatchedBrowserOptions,
): WatchedBrowser {
  const ownedContexts: BrowserContext[] = [];
  const watchedPages: Page[] = [];

  async function instrumentPage(page: Page, options: WatchPageOptions): Promise<Page> {
    if (pageWatchStates.has(page)) return page;

    const javaScriptEnabled = options.javaScriptEnabled ?? true;
    const state: WatchState = {
      errors: [],
      javaScriptEnabled,
      resizeNotices: null,
    };
    pageWatchStates.set(page, state);
    watchedPages.push(page);

    page.context().setDefaultTimeout(SERVED_TIMEOUT_MS);

    const engineName = browser.browserType().name();
    if (options.cpuThrottle && engineName === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", {
        rate: options.cpuThrottle,
      });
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
      const problem = consoleFinding(message);
      const refusedMatch = MODULE_TYPE_REFUSED.exec(message.text());
      if (refusedMatch?.[1]) typeRefused.add(refusedMatch[1]);
      const cutMatch = MODULE_LOAD_FAILED.exec(message.text());
      if (
        problem !== null &&
        (!cutMatch ||
          (cutMatch[1] !== undefined &&
            (failedLoads.has(cutMatch[1]) ||
              (wrongType.has(cutMatch[1]) && !typeRefused.has(cutMatch[1])) ||
              cutMatch[1].startsWith("file:"))))
      ) {
        state.errors.push(problem);
      }
    });

    page.on("pageerror", (error: Error) => {
      state.errors.push(exceptionFinding(error));
    });

    if (!javaScriptEnabled) return page;

    // Stand in for a user's browser so Leaf counts reads as a person's.
    await page.addInitScript(
      "Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });",
    );

    await installRenderDriver(page);
    await page.exposeBinding(
      "__leafWindowError",
      (_source, error: { text: string; resizeLoop: boolean }) => {
        const problem = windowFinding(error);
        if (problem.code === "resize-loop" && state.resizeNotices !== null) {
          state.resizeNotices.push(problem);
        } else {
          state.errors.push(problem);
        }
      },
    );
    await page.addInitScript({ path: WINDOW_ERRORS_SOURCE_PATH });

    await page.exposeBinding(
      "__leafWatchFinding",
      (_source, found: Record<string, unknown>) => {
        state.errors.push(readWatchFinding(found));
      },
    );
    const shifts = options.watchShifts ?? defaults.watchShifts;
    const nativeFrames = options.nativeFrames ?? false;
    await page.addInitScript(buildWatchScript(shifts, nativeFrames));
    return page;
  }

  return {
    unwatched: browser,

    async newContext(options?: BrowserContextOptions): Promise<WatchedContext> {
      const context = await browser.newContext(options);
      ownedContexts.push(context);
      const javaScriptEnabled = options?.javaScriptEnabled ?? true;
      return {
        raw: context,
        async newPage(pageOptions?: { readonly nativeFrames?: boolean }) {
          const page = await context.newPage();
          return instrumentPage(page, {
            javaScriptEnabled,
            watchShifts: defaults.watchShifts,
            cpuThrottle: defaults.cpuThrottle,
            ...(pageOptions?.nativeFrames !== undefined
              ? { nativeFrames: pageOptions.nativeFrames }
              : {}),
          });
        },
        async close() {
          for (const page of context.pages()) {
            await page.unrouteAll({ behavior: "ignoreErrors" });
            clearInPageRoutes(page);
          }
          await context.unrouteAll({ behavior: "ignoreErrors" });
          await context.close();
        },
      };
    },

    async newPage(
      options?: BrowserContextOptions & { readonly nativeFrames?: boolean },
    ): Promise<Page> {
      const { nativeFrames, ...contextOptions } = options ?? {};
      const context = await this.newContext(contextOptions);
      return context.newPage(nativeFrames !== undefined ? { nativeFrames } : undefined);
    },

    async finish({ drainWatches }): Promise<void> {
      let drainError: unknown = null;
      if (drainWatches) {
        try {
          for (const page of watchedPages) {
            const state = pageWatchStates.get(page);
            if (!state || !state.javaScriptEnabled || page.isClosed()) continue;
            for (const frame of page.frames()) {
              try {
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

      for (const context of ownedContexts.slice().reverse()) {
        for (const page of context.pages()) {
          await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
          clearInPageRoutes(page);
        }
        await context.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
        await context.close().catch(() => undefined);
      }

      if (drainError) throw drainError;
      if (drainWatches && problems.length > 0) {
        throw new Error(`Browser problems detected:\n${problems.join("\n")}`);
      }
    },
  };
}
