/**
 * Bring a fresh tab on each arm to a state: the loop shared by `leaf-dev stills`,
 * `leaf-dev probe`, and `leaf-dev words`.
 *
 * Builds and serves each arm's page in-process over `server/` and `dev/ts/lib/arms.ts`,
 * records startup / layout-shift / long-frame / console diagnostics (and optional
 * Playwright traces + videos), runs state drivers and command steps, and keeps every
 * arm's server and tab open until the caller's `Scope` closes.
 */
import fs from "node:fs";
import path from "node:path";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  type FileSystem,
  Layer,
  Option,
  type Path,
  Scope,
  Stream,
} from "effect";
import { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import kernelRegistry from "../../../browser/runtime/kernel-registry.json";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { Leases, WAITER_LOCK } from "../../../server/platform/leases.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { readEvents } from "../../../server/records/events.ts";
import { appendObservations } from "../../../server/records/observations.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { collectPageErrors } from "../../../server/render/console.ts";
import type { RenderFinding } from "../../../server/render/findings.ts";
import {
  type HeldServerState,
  rendered,
  SERVED_TIMEOUT_MS,
  waitUntilReady,
} from "../../../server/render/probes.ts";
import { listRevisions, RevisionCache } from "../../../server/source/revisions.ts";
import {
  armEntries,
  armEnvironment,
  type ArmName,
  type Arms,
  armSource,
  runArmLeaf,
} from "./arms.ts";
import {
  asBrowserFn,
  goToThreads,
  inPage,
  launchEngine,
  loadPage,
  openMenu,
  openTab,
  panelTab,
  type Scheme,
  scrollSettled,
  settle,
  slowCpu,
  takeScreenshot,
  textField,
  ticked,
  unfoldRow,
  type ViewportWindow,
  type VisitEngine,
} from "./browser.ts";
import { asUserError, tryAsync, tryUser, userError } from "./cli.ts";
import type {
  RaisedErrorsModule,
  StateDrivesModule,
  ThreadsInPanelModule,
} from "./in-page-contracts.ts";
import { type IosSafariSession, type IosTab, launchIosSafari } from "./ios-safari.ts";
import {
  type LeafRunner,
  preparePage,
  readFixture,
  refreshComposition,
  safeRealPath,
} from "./page-fixtures.ts";
import { REPO_ROOT } from "./repo.ts";

const STARTUP_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "startup.js");
const MAIN_THREAD_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "main_thread.js");

const stateDrivesInPage = inPage<StateDrivesModule>(
  "dev/leaf_dev/in_page/state_drives.js",
);
const raisedErrorsInPage = inPage<RaisedErrorsModule>(
  "dev/leaf_dev/in_page/raised_errors.js",
);
const threadsInPanelInPage = inPage<ThreadsInPanelModule>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

export const VisitsLayer = Layer.mergeAll(
  FileLock.layer,
  Leases.layer,
  RevisionCache.layer,
);

export type VisitsServices =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | FileLock
  | Leases
  | RevisionCache;

export type VisitBrowser = Playwright.Browser | IosSafariSession;
export type VisitTab = Playwright.Page | IosTab;

const isIosBrowser = (
  browser: VisitBrowser,
): browser is IosSafariSession => "isIosBrowser" in browser;

export const isIosTab = (tab: VisitTab): tab is IosTab => "isIosTab" in tab;

/** Concise one-line error summary matching Python's `visits.said`. */
export const said = (error: unknown): string => {
  if (error instanceof CliError.UserError) {
    if (error.cause instanceof Error) return said(error.cause);
    const first = (error.userMessage ?? "").trim().split("\n", 1)[0]?.trim();
    return (first ?? "").split("; ")[0] || "Error";
  }
  if (error instanceof Error) {
    const first = error.message.split("\n", 1)[0]?.trim();
    return first || error.name || "Error";
  }
  return String(error).split("\n", 1)[0]?.trim() || "Error";
};

/** Full stack/traceback text saved to `*-error.txt`. */
export const formatTraceback = (error: unknown): string => {
  if (error instanceof Error && error.cause instanceof Error) {
    return `${error.cause.stack ?? `${error.cause.name}: ${error.cause.message}`}\n`;
  }
  return error instanceof Error
    ? `${error.stack ?? `${error.name}: ${error.message}`}\n`
    : `${String(error)}\n`;
};

/** Launch Chromium, Firefox, WebKit, or iOS simulator Safari inside `Scope`. */
export const launchVisitBrowser = (
  engine: VisitEngine,
  scheme: Scheme = "light",
): Effect.Effect<
  VisitBrowser,
  CliError.UserError,
  Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
> => (engine === "ios" ? launchIosSafari(scheme) : launchEngine(engine));

/** Screenshot either a Playwright `Page` (caret held) or an iOS Safari tab. */
export const screenshotTab = (
  tab: VisitTab,
): Effect.Effect<Uint8Array, CliError.UserError> =>
  isIosTab(tab) ? tab.screenshot : takeScreenshot(tab);

// --- PageClient & ServedPage ---

const KERNEL_KINDS = kernelRegistry.$events.kinds as Readonly<
  Record<
    string,
    { readonly record?: { readonly properties?: Readonly<Record<string, unknown>> } }
  >
>;

/** A served page's HTTP API reached the way a tab reaches it (token + cookies). */
export class PageClient {
  readonly origin: string;
  readonly token: string;
  private readonly cookies = new Map<string, string>();

  constructor(url: string) {
    const parsed = new URL(url);
    this.origin = parsed.origin;
    this.token = parsed.searchParams.get("t") ?? "";
  }

  get stateUrl(): string {
    return `${this.origin}/api/state?t=${encodeURIComponent(this.token)}`;
  }

  private cookieHeader(): Record<string, string> {
    if (this.cookies.size === 0) return {};
    const value = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    return { Cookie: value };
  }

  private captureCookies(res: Response): void {
    const getSetCookie = (
      res.headers as Headers & { getSetCookie?: () => Array<string> }
    ).getSetCookie;
    const list =
      typeof getSetCookie === "function" ? getSetCookie.call(res.headers) : [];
    for (const raw of list) {
      const pair = raw.split(";", 1)[0]?.trim();
      if (!pair) continue;
      const eq = pair.indexOf("=");
      if (eq > 0) this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  }

  async state(): Promise<
    HeldServerState & {
      readonly active: { readonly revision: number };
      readonly [key: string]: unknown;
    }
  > {
    const res = await fetch(this.stateUrl, {
      headers: this.cookieHeader(),
      signal: AbortSignal.timeout(20_000),
    });
    this.captureCookies(res);
    if (!res.ok) {
      throw new Error(`GET /api/state: HTTP ${res.status} ${await res.text()}`);
    }
    return (await res.json()) as HeldServerState & {
      readonly active: { readonly revision: number };
      readonly [key: string]: unknown;
    };
  }

  async post(event: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>> {
    const payload: Record<string, unknown> = { ...event };
    const kind = typeof payload["kind"] === "string" ? payload["kind"] : "";
    const contract = KERNEL_KINDS[kind];
    if (contract !== undefined) {
      const madeOn = payload["revision"];
      delete payload["revision"];
      if (contract.record?.properties && "revision" in contract.record.properties) {
        payload["revision"] = madeOn ?? (await this.state()).active.revision;
      }
    }
    const res = await fetch(
      `${this.origin}/api/event?t=${encodeURIComponent(this.token)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...this.cookieHeader() },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20_000),
      },
    );
    this.captureCookies(res);
    if (!res.ok) {
      throw new Error(
        `posting ${JSON.stringify(payload)}: HTTP ${res.status} ${await res.text()}`,
      );
    }
    const body = (await res.json()) as { readonly event: Record<string, unknown> };
    return body.event;
  }
}

export interface ServedPage {
  readonly directory: string;
  readonly address: string;
  readonly arm: string;
  readonly state: string;
  readonly client: PageClient;
  readonly leaf: (
    args: ReadonlyArray<string>,
    options?: { readonly session?: string },
  ) => Effect.Effect<string, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner>;
}

/** Admit unacknowledged JSONL events directly in-process via `withPageTransaction`. */
const admitLogEvents = (
  pageDir: string,
  logPath: string,
): Effect.Effect<
  void,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> =>
  Effect.gen(function* () {
    const lines = yield* tryUser(() =>
      fs
        .readFileSync(logPath, "utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    );
    if (lines.length === 0) return;
    yield* withPageTransaction(pageDir, {}, (tx) =>
      Effect.gen(function* () {
        const newest = listRevisions(tx.events).at(-1) ?? 0;
        for (const event of lines) {
          const withRev =
            typeof event["revision"] === "number"
              ? event
              : { ...event, revision: newest };
          yield* tx
            .appendAdmitted(withRev)
            .pipe(
              Effect.mapError((err) =>
                userError(
                  `admitting ${logPath}: event ${JSON.stringify(event["id"])} refused: ${errorMessage(err)}`,
                  err,
                ),
              ),
            );
        }
      }),
    ).pipe(
      Effect.mapError((err) =>
        err._tag === "UserError"
          ? err
          : userError(`admitting ${logPath}: ${errorMessage(err)}`, err),
      ),
    );
  });

/** Build `source` into `scratch/page`, admit optional `logPath`, and serve it from `arm`. */
const serveArmSource = Effect.fn("visits.serveArmSource")(function* (
  arm: string,
  source: string,
  scratch: string,
  logPath?: string | null,
): Effect.fn.Return<ServedPage, CliError.UserError, Scope.Scope | VisitsServices> {
  const stateDir = path.join(scratch, "state");
  const pageDir = path.join(scratch, "page");
  const runLeaf: LeafRunner = (args, inputText) =>
    runArmLeaf(arm, stateDir, args, inputText !== undefined ? { stdin: inputText } : {});

  yield* refreshComposition(source);
  const fixture = yield* readFixture(source, { runtime: arm, runLeaf }).pipe(
    Effect.mapError(asUserError),
  );
  yield* preparePage(pageDir, fixture, runLeaf).pipe(Effect.mapError(asUserError));
  yield* appendObservations(pageDir, [
    {
      source: "developer",
      type: "run_context",
      purpose: "automated",
      run: safeRealPath(stateDir),
      authored_source: safeRealPath(source),
    },
  ]).pipe(Effect.asVoid, Effect.mapError(asUserError));

  if (logPath) {
    yield* admitLogEvents(pageDir, logPath);
  }

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const server = yield* spawner
    .spawn(
      ChildProcess.make(
        path.join(arm, "bin", "leaf"),
        ["server", "run", "--lifetime", "temporary", pageDir],
        {
          cwd: REPO_ROOT,
          env: armEnvironment({ XDG_STATE_HOME: stateDir }),
          extendEnv: false,
          stdin: "ignore",
          stderr: "ignore",
          forceKillAfter: Duration.seconds(5),
        },
      ),
    )
    .pipe(Effect.mapError((err) => userError(`server start: ${errorMessage(err)}`, err)));

  const first = yield* server.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runHead,
    Effect.timeoutOrElse({
      duration: Duration.millis(SERVED_TIMEOUT_MS),
      orElse: () => Effect.fail(userError("leaf server run did not print its URL")),
    }),
    Effect.mapError((err) =>
      err._tag === "UserError"
        ? err
        : userError(`reading server URL: ${errorMessage(err)}`, err),
    ),
  );
  const raw = Option.isSome(first) ? first.value.trim() : "";
  const address = raw
    ? (JSON.parse(raw) as { readonly url?: unknown }).url
    : undefined;
  if (typeof address !== "string" || !address) {
    return yield* userError(`missing url in server record: ${raw}`);
  }

  return {
    directory: pageDir,
    address,
    arm,
    state: stateDir,
    client: new PageClient(address),
    leaf: (args, options) =>
      runArmLeaf(
        arm,
        stateDir,
        args,
        options?.session !== undefined
          ? { env: { LEAF_SESSION_ID: options.session } }
          : undefined,
      ),
  };
});

// --- Startup, layout shifts, and main-thread long animation frames ---

interface RawLongFrame {
  readonly start: number;
  readonly end: number;
  readonly render: number;
  readonly blocking: number;
  readonly scripts: ReadonlyArray<{
    readonly owner: string;
    readonly start: number;
    readonly ms: number;
    readonly forced: number;
  }>;
}

const summarizeMainThread = (
  frames: ReadonlyArray<RawLongFrame>,
): Record<string, unknown> => {
  const owners = new Map<string, [number, number]>();
  let render = 0;
  let longest = 0;
  let blocking = 0;
  for (const frame of frames) {
    render += Math.max(0, frame.render);
    longest = Math.max(longest, frame.end - frame.start);
    blocking += frame.blocking;
    for (const script of frame.scripts) {
      if (script.ms <= 0) continue;
      let spent = owners.get(script.owner);
      if (!spent) {
        spent = [0, 0];
        owners.set(script.owner, spent);
      }
      spent[0] += script.ms;
      spent[1] += script.forced;
    }
  }
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    long_frames: frames.length,
    longest_frame_ms: round1(longest),
    blocking_ms: round1(blocking),
    render_ms: round1(render),
    scripts: [...owners.entries()]
      .sort((a, b) => b[1][0] - a[1][0])
      .map(([owner, [ms, forced]]) => ({
        owner,
        ms: round1(ms),
        forced_layout_ms: round1(forced),
      })),
  };
};

const readMainThread = (page: Playwright.Page) =>
  tryAsync(async () => {
    const measured = (await page.evaluate(
      asBrowserFn(`async () => {
        await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        const result = window.__leafMainThread.reading();
        window.__leafMainThread.reset();
        return result;
      }`),
    )) as { readonly supported: boolean; readonly frames?: ReadonlyArray<RawLongFrame> };
    return measured.supported
      ? summarizeMainThread(measured.frames ?? [])
      : { supported: false };
  });

const readStartup = (page: Playwright.Page) =>
  tryAsync(() => page.evaluate("window.__leafStartup.reading()"));

const readLayoutShifts = (page: Playwright.Page) =>
  tryAsync(() =>
    page.evaluate(
      asBrowserFn(`async () => {
        await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        return window.__leafStartup.layoutShifts();
      }`),
    ),
  );

// --- Recording (Playwright trace + video) ---

/** Run `body` while recording `trace.zip` (with aria snapshots) and `video.webm`. */
const withRecording = <A, E, R>(
  page: Playwright.Page,
  directory: string,
  body: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | CliError.UserError, R> =>
  Effect.gen(function* () {
    yield* tryUser(() => {
      fs.mkdirSync(directory, { recursive: true });
      for (const name of ["trace.zip", "video.webm"]) {
        fs.rmSync(path.join(directory, name), { force: true });
      }
    });
    const viewport = page.viewportSize();
    yield* tryAsync(async () => {
      await page.screencast.start({
        path: path.join(directory, "video.webm"),
        ...(viewport !== null ? { size: viewport } : {}),
      });
      await page.context().tracing.start({
        screenshots: true,
        snapshots: { dom: true, aria: true },
        sources: true,
      });
    });

    const exit = yield* Effect.exit(body);
    yield* tryAsync(() =>
      page.context().tracing.stop({ path: path.join(directory, "trace.zip") }),
    ).pipe(Effect.ignore);

    if (!page.isClosed()) {
      yield* tryAsync(() => page.screencast.stop()).pipe(Effect.ignore);
    } else {
      yield* tryUser(() =>
        fs.rmSync(path.join(directory, "video.webm"), { force: true }),
      ).pipe(Effect.ignore);
      if (Exit.isSuccess(exit)) {
        return yield* userError(
          "the journey closed its page; video could not be saved",
        );
      }
    }

    if (Exit.isFailure(exit)) {
      return yield* Effect.failCause(exit.cause);
    }
    return exit.value;
  });

// --- DriveContext for state drivers and journeys ---

let cachedExpect: typeof import("playwright/test").expect | undefined;

export const loadPlaywrightExpect = Effect.fn("visits.loadPlaywrightExpect")(
  function* () {
    if (cachedExpect !== undefined) return cachedExpect;
    const mod = yield* tryAsync(() => import("playwright/test"));
    cachedExpect = mod.expect;
    return cachedExpect;
  },
);

export interface DriveContext {
  readonly expect: typeof import("playwright/test").expect;
  readonly served: ServedPage | null;
  readonly requireServed: () => ServedPage;
  readonly settle: () => Promise<void>;
  readonly load: (url: string) => Promise<void>;
  readonly scrollSettled: (scroller?: string | null, axis?: "x" | "y") => Promise<void>;
  readonly rendered: (options?: {
    readonly facts?: ReadonlyArray<string>;
  }) => Promise<void>;
  readonly waitUntilReady: (
    state?: HeldServerState | null,
    options?: { readonly through?: string },
  ) => Promise<void>;
  readonly ticked: () => Promise<void>;
  readonly unfoldRow: (
    target?: Playwright.Page | Playwright.FrameLocator,
  ) => Promise<void>;
  readonly openMenu: (
    target?: Playwright.Page | Playwright.FrameLocator,
  ) => Promise<Playwright.Locator>;
  readonly goToThreads: (frame?: Playwright.FrameLocator) => Promise<void>;
  readonly panelTab: (
    name: string,
    target?: Playwright.Page | Playwright.FrameLocator,
  ) => Playwright.Locator;
  readonly textField: typeof textField;
  readonly holdWaitLease: () => Promise<void>;
  readonly leaf: (
    args: ReadonlyArray<string>,
    options?: { readonly session?: string },
  ) => Promise<string>;
  readonly stateDrives: {
    readonly failExhibit: () => Promise<void>;
    readonly saveOpeningEdit: () => Promise<void>;
    readonly wordLines: (
      words: string,
    ) => Promise<
      Array<{
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
        readonly top: number;
        readonly right: number;
        readonly bottom: number;
        readonly left: number;
      }>
    >;
    readonly charMiddle: (
      el: Playwright.Locator,
      words: string,
      at: number,
    ) => Promise<[number, number]>;
    readonly moveOutlets: (widget: Playwright.Locator) => Promise<void>;
  };
  readonly raisedErrors: {
    readonly raiseAll: (messages: ReadonlyArray<string>) => Promise<void>;
    readonly raisePassed: (message: string) => Promise<void>;
    readonly raiseAbout: (field: Playwright.Locator, message: string) => Promise<void>;
  };
  readonly threadsInPanel: {
    readonly choose: (on?: boolean) => Promise<void>;
  };
}

export type StateDriver = (page: Playwright.Page, ctx: DriveContext) => Promise<void>;

export interface State {
  readonly name: string;
  readonly source: string;
  readonly drive?: StateDriver;
  readonly window: ViewportWindow;
  readonly region?: string;
  readonly upgraded: boolean;
}

export interface VisitStep {
  readonly label: string;
  readonly run: (page: Playwright.Page, ctx: DriveContext) => Promise<unknown>;
}

export interface Visit {
  readonly arm: ArmName;
  readonly commit: string;
  page: VisitTab | null;
  doing: string;
  error: unknown;
  readonly reading: Record<string, unknown>;
}

const makeDriveContext = (
  services: Context.Context<VisitsServices>,
  visitScope: Scope.Scope,
  page: Playwright.Page,
  served: ServedPage | null,
  expect: typeof import("playwright/test").expect,
): DriveContext => {
  const run = Effect.runPromiseWith(services);
  const requireServed = (): ServedPage => {
    if (served === null) {
      throw new Error("state driver requires a served Leaf page");
    }
    return served;
  };
  return {
    expect,
    served,
    requireServed,
    settle: () => run(settle(page)),
    load: (url) => run(loadPage(page, url)),
    scrollSettled: (scroller = null, axis = "y") =>
      run(scrollSettled(page, scroller, axis)),
    rendered: (options) =>
      run(rendered(page, options).pipe(Effect.mapError(asUserError))),
    waitUntilReady: (state, options) =>
      run(waitUntilReady(page, state, options).pipe(Effect.mapError(asUserError))),
    ticked: () => run(ticked(page)),
    unfoldRow: (target = page) => run(unfoldRow(target)),
    openMenu: (target = page) => run(openMenu(target)),
    goToThreads: (frame) => run(goToThreads(page, frame)),
    panelTab: (name, target = page) => panelTab(target, name),
    textField,
    holdWaitLease: () =>
      run(
        Effect.gen(function* () {
          const leases = yield* Leases;
          const lockPath = path.join(requireServed().directory, WAITER_LOCK);
          const held = yield* leases
            .takeLease(lockPath)
            .pipe(Scope.provide(visitScope), Effect.mapError(asUserError));
          if (Option.isNone(held)) {
            return yield* userError(`wait lease already held at ${lockPath}`);
          }
        }),
      ),
    leaf: (args, options) => run(requireServed().leaf(args, options)),
    stateDrives: {
      failExhibit: () => run(stateDrivesInPage.call("failExhibit", page)),
      saveOpeningEdit: () => run(stateDrivesInPage.call("saveOpeningEdit", page)),
      wordLines: (words) => run(stateDrivesInPage.call("wordLines", page, words)),
      charMiddle: (el, words, at) =>
        run(stateDrivesInPage.call("charMiddle", el, words, at)),
      moveOutlets: (widget) => run(stateDrivesInPage.call("moveOutlets", widget)),
    },
    raisedErrors: {
      raiseAll: (messages) =>
        run(raisedErrorsInPage.call("raiseAll", page, messages)),
      raisePassed: (message) =>
        run(raisedErrorsInPage.call("raisePassed", page, message)),
      raiseAbout: (field, message) =>
        run(raisedErrorsInPage.call("raiseAbout", field, message)),
    },
    threadsInPanel: {
      choose: (on = true) => run(threadsInPanelInPage.call("choose", page, on)),
    },
  };
};

const holdWidgets = (
  page: Playwright.Page,
  address: string,
): Effect.Effect<void, CliError.UserError, Scope.Scope> =>
  Effect.gen(function* () {
    const held: Array<Playwright.Route> = [];
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        for (const route of held) {
          await route.abort().catch(() => undefined);
        }
      }),
    );
    yield* tryAsync(async () => {
      await page.route("**/widgets/*.js*", (route) => {
        held.push(route);
      });
      await page.goto(address, { waitUntil: "commit" });
      const handle = await page.waitForFunction(
        asBrowserFn(
          "() => performance.getEntriesByType('paint').some(entry => entry.name === 'first-contentful-paint')",
        ),
      );
      await handle.dispose();
      await page.evaluate(asBrowserFn("() => document.fonts.ready"));
    });
  });

const loggedErrors = (pageDir: string) =>
  readEvents(pageDir).pipe(
    Effect.map((events) =>
      events
        .filter((ev) => ev.kind === "error")
        .map((ev) => String((ev as Record<string, unknown>)["text"] ?? "")),
    ),
    Effect.orElseSucceed(() => [] as Array<string>),
  );

export interface VisitOptions {
  readonly window: ViewportWindow;
  readonly scheme: Scheme;
  readonly read: (
    arm: ArmName,
    visit: Visit,
  ) => Effect.Effect<void, CliError.UserError, VisitsServices>;
  readonly motion?: "reduce" | "no-preference";
  readonly scale?: number;
  readonly log?: string | null;
  readonly authored?: boolean;
  readonly steps?: ReadonlyArray<VisitStep>;
  readonly run?: (
    page: Playwright.Page,
    ctx: DriveContext,
  ) => Promise<unknown>;
  readonly recordDir?: string | null;
  readonly throttle?: number | null;
  readonly isUrl?: boolean;
}

/** Visit every arm in `arms` (base before head), keeping all tabs and servers open in `Scope`. */
export const visitArms = Effect.fn("visits.visitArms")(function* (
  browser: VisitBrowser,
  arms: Arms,
  state: State,
  source: string,
  scratch: string,
  options: VisitOptions,
): Effect.fn.Return<
  Array<Visit>,
  never,
  Scope.Scope | VisitsServices
> {
  const services = yield* Effect.context<VisitsServices>();
  const visitScope = yield* Scope.Scope;
  const ios = isIosBrowser(browser);
  const leaf = !(options.isUrl ?? false);
  const inputs: Array<VisitStep> = [
    ...(state.drive ? [{ label: state.name, run: state.drive }] : []),
    ...(options.steps ?? []),
  ];
  const hasInputsOrRun = inputs.length > 0 || options.run !== undefined;

  let refusal: string | null = null;
  if (ios && hasInputsOrRun) {
    refusal =
      "Safari on the iOS simulator takes no input: its taps never reach pointerup or click";
  } else if (ios && !state.upgraded) {
    refusal =
      "Safari on the iOS simulator can't show a page before its widgets upgrade: WebDriver can't hold their modules' requests";
  }

  const expect = !ios && hasInputsOrRun ? yield* loadPlaywrightExpect().pipe(Effect.orDie) : undefined;
  const results: Array<Visit> = [];

  for (const [arm, version] of armEntries(arms)) {
    const visit: Visit = {
      arm,
      commit: version.commit,
      page: null,
      doing: "build",
      error: null,
      reading: {},
    };
    if (refusal !== null) {
      visit.doing = "open";
      visit.error = userError(refusal);
      results.push(visit);
      continue;
    }

    let served: ServedPage | null = null;
    const armExit = yield* Effect.exit(
      Effect.gen(function* () {
        let address: string;
        if (!leaf) {
          address = source;
        } else {
          const pageSource = yield* armSource(
            arms,
            arm,
            source,
            options.authored ?? false,
          );
          served = yield* serveArmSource(
            version.directory,
            pageSource,
            path.join(scratch, arm),
            options.log,
          );
          address = served.address;
        }

        visit.doing = "open";
        if (ios) {
          visit.page = browser.tab;
          visit.doing = "load";
          yield* browser.tab.load(address, leaf);
          yield* options.read(arm, visit);
          return;
        }

        const page = yield* openTab(browser, options.window, {
          scheme: options.scheme,
          motion: options.motion ?? "reduce",
          scale: options.scale ?? 1,
          person: leaf,
        });
        visit.page = page;

        const recordArmDir = options.recordDir
          ? path.join(options.recordDir, arm)
          : null;
        const recordInteraction = recordArmDir !== null && hasInputsOrRun;
        const maybeRecord = <A, E, R>(
          active: boolean,
          eff: Effect.Effect<A, E, R>,
        ): Effect.Effect<A, E | CliError.UserError, R> => {
          if (!active || recordArmDir === null) return eff;
          visit.reading["recording"] = recordArmDir;
          return withRecording(page, recordArmDir, eff);
        };

        yield* maybeRecord(
          recordArmDir !== null && !recordInteraction,
          Effect.gen(function* () {
            const consoleFindings: Array<RenderFinding> = [];
            collectPageErrors(page, consoleFindings, true);
            visit.reading["console"] = consoleFindings;

            yield* tryAsync(async () => {
              await page.addInitScript({ path: MAIN_THREAD_SCRIPT });
              await page.addInitScript({ path: STARTUP_SCRIPT });
            });
            if (options.throttle) {
              yield* slowCpu(page, options.throttle);
            }

            visit.doing = "load";
            if (!leaf) {
              yield* tryAsync(() => page.goto(address));
            } else if (state.upgraded) {
              yield* loadPage(page, address);
              visit.reading["startup"] = yield* readStartup(page);
            } else {
              yield* holdWidgets(page, address);
            }
            const mainThread: Record<string, unknown> = {
              startup: yield* readMainThread(page),
            };
            visit.reading["main_thread"] = mainThread;

            const ctx = makeDriveContext(
              services,
              visitScope,
              page,
              served,
              expect!,
            );

            const interactionExit = yield* Effect.exit(
              maybeRecord(
                recordInteraction,
                Effect.gen(function* () {
                  for (const step of inputs) {
                    visit.doing = step.label;
                    yield* tryAsync(() => step.run(page, ctx));
                  }
                  let returned: unknown;
                  if (options.run) {
                    visit.doing = "journey";
                    returned = yield* tryAsync(() => options.run!(page, ctx));
                  }
                  visit.doing = "settle";
                  if (leaf && state.upgraded) {
                    yield* settle(page);
                  }
                  if (options.run) {
                    visit.reading["result"] = returned;
                  }
                }),
              ),
            );

            if (!page.isClosed()) {
              if (hasInputsOrRun) {
                mainThread["interaction"] = yield* readMainThread(page).pipe(
                  Effect.orElseSucceed(() => ({ supported: false })),
                );
              }
              visit.reading["layout_shifts"] = yield* readLayoutShifts(page).pipe(
                Effect.orElseSucceed(() => []),
              );
            }
            if (Exit.isFailure(interactionExit)) {
              return yield* Effect.failCause(interactionExit.cause);
            }
          }),
        );

        yield* options.read(arm, visit);
      }),
    );

    if (Exit.isFailure(armExit)) {
      if (Cause.hasInterruptsOnly(armExit.cause)) {
        return yield* Effect.interrupt;
      }
      visit.error = Cause.squash(armExit.cause);
    }
    const recordedFindings = visit.reading["console"] as
      | Array<RenderFinding>
      | undefined;
    if (recordedFindings !== undefined) {
      visit.reading["console"] = recordedFindings.map((f) =>
        typeof f.values?.["text"] === "string"
          ? `${f.code}: ${f.values["text"]}`
          : f.code,
      );
    }
    if (ios && served !== null) {
      visit.reading["errors"] = yield* loggedErrors(
        (served as ServedPage).directory,
      );
    }
    results.push(visit);
  }

  return results;
});
