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
  type Context,
  Effect,
  Exit,
  type FileSystem,
  Layer,
  Option,
  type Path,
  Scope,
} from "effect";
import { CliError } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { Leases, WAITER_LOCK } from "../../../server/platform/leases.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { readEvents } from "../../../server/records/events.ts";
import { appendObservations } from "../../../server/records/observations.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { collectPageErrors } from "../../../server/render/console.ts";
import {
  formatConsoleFinding,
  type RenderFinding,
} from "../../../server/render/findings.ts";
import {
  type HeldServerState,
  rendered,
  SERVED_TIMEOUT_MS,
  waitUntilReady,
} from "../../../server/render/probes.ts";
import { latestRevision, RevisionCache } from "../../../server/source/revisions.ts";
import {
  armEntries,
  armEnvironment,
  type ArmName,
  type Arms,
  armSource,
  runArmLeaf,
  spawnTempServer,
} from "./arms.ts";
import {
  asBrowserFn,
  goToThreads,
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
  ticked,
  unfoldRow,
  type ViewportWindow,
  type VisitEngine,
} from "./browser.ts";
import { asUserError, tryAsync, tryUser, userError } from "./cli.ts";
import { type IosSafariSession, type IosTab, launchIosSafari } from "./ios-safari.ts";
import { PageClient, type PageStateSnapshot } from "./page-client.ts";
import {
  type LeafRunner,
  preparePage,
  readFixture,
  refreshComposition,
  safeRealPath,
} from "./page-fixtures.ts";
import { runProcess } from "./process.ts";
import { REPO_ROOT } from "./repo.ts";

const STARTUP_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "startup.js");
const MAIN_THREAD_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "main_thread.js");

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

const isIosBrowser = (browser: VisitBrowser): browser is IosSafariSession =>
  "isIosBrowser" in browser;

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

/** Full diagnostic message and stack saved to `*-error.txt`. */
export const formatTraceback = (error: unknown): string => {
  if (error instanceof CliError.UserError) {
    const msg = error.userMessage?.trim();
    const inner =
      error.cause instanceof Error
        ? (error.cause.stack ?? `${error.cause.name}: ${error.cause.message}`)
        : (error.stack ?? msg ?? "Error");
    return msg && !inner.includes(msg) ? `${msg}\n${inner}\n` : `${inner}\n`;
  }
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

// --- ServedPage ---

export interface AsyncPageClient {
  readonly state: () => Promise<PageStateSnapshot>;
  readonly post: (
    event: Readonly<Record<string, unknown>>,
  ) => Promise<Record<string, unknown>>;
}

export interface ServedPage {
  readonly directory: string;
  readonly address: string;
  readonly arm: string;
  readonly state: string;
  readonly client: AsyncPageClient;
  readonly leaf: (
    args: ReadonlyArray<string>,
    options?: { readonly session?: string },
  ) => Effect.Effect<
    string,
    CliError.UserError,
    ChildProcessSpawner.ChildProcessSpawner
  >;
}

const readLogLines = (logPath: string) =>
  tryUser(() =>
    fs
      .readFileSync(logPath, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>),
  );

const ARM_RECORDS_SCRIPT = `
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer, Result } from "effect";

try {
  const { armDir, pageDir, observations, events, logPath } = JSON.parse(
    await Bun.stdin.text(),
  );
  const load = (rel) => import(path.join(armDir, "server", rel));

  const [fileLockMod, revisionsMod, obsMod, txMod] = await Promise.all([
    load("platform/file-lock.ts"),
    load("source/revisions.ts"),
    observations.length > 0 ? load("records/observations.ts") : Promise.resolve(null),
    events.length > 0 ? load("records/transaction.ts") : Promise.resolve(null),
  ]);

  const layer = Layer.mergeAll(
    fileLockMod.FileLock.layer,
    revisionsMod.RevisionCache.layer,
  ).pipe(Layer.provideMerge(BunServices.layer));

  await Effect.runPromise(
    Effect.gen(function* () {
      if (obsMod && observations.length > 0) {
        yield* obsMod.appendObservations(pageDir, observations);
      }
      if (txMod && events.length > 0) {
        yield* txMod.withPageTransaction(pageDir, {}, (tx) =>
          Effect.gen(function* () {
            const newest = revisionsMod.latestRevision(tx.events);
            if (newest === null) {
              throw new Error(\`no revisions stamped in \${pageDir}\`);
            }
            for (const event of events) {
              const outcome = yield* tx.appendAdmitted(event).pipe(Effect.result);
              if (Result.isFailure(outcome)) {
                const id = JSON.stringify(event["id"] ?? null);
                throw new Error(
                  \`admitting \${logPath ?? "log"}: event \${id} refused: \${outcome.failure.message ?? String(outcome.failure)}\`,
                );
              }
            }
          }),
        );
      }
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
} catch (error) {
  process.stderr.write(\`\${error instanceof Error ? error.message : String(error)}\\n\`);
  process.exit(1);
}
`;

/** Run observation writes and/or log event admission against `armDir`'s own `server/` modules. */
const runArmRecords = (
  armDir: string,
  pageDir: string,
  observations: ReadonlyArray<Record<string, unknown>>,
  events: ReadonlyArray<Record<string, unknown>>,
  logPath?: string | null,
): Effect.Effect<void, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const tsconfig = path.join(armDir, "server", "vendor", "tsconfig.json");
    const result = yield* runProcess(
      process.execPath,
      [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        ...(fs.existsSync(tsconfig) ? [`--tsconfig-override=${tsconfig}`] : []),
        "-e",
        ARM_RECORDS_SCRIPT,
      ],
      {
        cwd: armDir,
        env: armEnvironment(),
        extendEnv: false,
        stdin: JSON.stringify({
          armDir,
          pageDir,
          observations,
          events,
          logPath: logPath ?? null,
        }),
      },
    );
    if (result.exitCode !== 0) {
      const detail = `${result.stderr}\n${result.stdout}`.trim();
      return yield* userError(
        detail || `arm server records script exited ${result.exitCode}`,
      );
    }
  });

const admitLocalEvents = (
  pageDir: string,
  events: ReadonlyArray<Record<string, unknown>>,
  logPath: string,
): Effect.Effect<
  void,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> =>
  withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      const newest = latestRevision(tx.events);
      if (newest === null) {
        return yield* userError(`no revisions stamped in ${pageDir}`);
      }
      for (const event of events) {
        yield* tx
          .appendAdmitted(event)
          .pipe(
            Effect.mapError((err) =>
              userError(
                `admitting ${logPath}: event ${JSON.stringify(event["id"] ?? null)} refused: ${errorMessage(err)}`,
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

/** Admit unacknowledged JSONL events using `armDir`'s own `server/` admission rules. */
export const admitLogEvents = (
  armDir: string,
  pageDir: string,
  logPath: string,
  options?: { readonly useLocalServer?: boolean },
): Effect.Effect<void, CliError.UserError, VisitsServices> =>
  Effect.gen(function* () {
    const lines = yield* readLogLines(logPath);
    if (lines.length === 0) return;
    const useLocal =
      options?.useLocalServer ?? safeRealPath(armDir) === safeRealPath(REPO_ROOT);
    if (useLocal) {
      yield* admitLocalEvents(pageDir, lines, logPath);
    } else {
      yield* runArmRecords(armDir, pageDir, [], lines, logPath);
    }
  });

/** Build `source` into `scratch/page`, record run context, admit optional `logPath`, and serve it from `armDir`. */
const serveArmSource = Effect.fn("visits.serveArmSource")(function* (
  armName: ArmName,
  armDir: string,
  source: string,
  scratch: string,
  logPath?: string | null,
): Effect.fn.Return<ServedPage, CliError.UserError, Scope.Scope | VisitsServices> {
  const services = yield* Effect.context<VisitsServices>();
  const run = Effect.runPromiseWith(services);
  const stateDir = path.join(scratch, "state");
  const pageDir = path.join(scratch, "page");
  const runLeaf: LeafRunner = (args, inputText) =>
    runArmLeaf(
      armDir,
      stateDir,
      args,
      inputText !== undefined ? { stdin: inputText } : {},
    );

  yield* refreshComposition(source);
  const fixture = yield* readFixture(source, { runtime: armDir, runLeaf }).pipe(
    Effect.mapError(asUserError),
  );
  yield* preparePage(pageDir, fixture, runLeaf).pipe(Effect.mapError(asUserError));

  const runContext = {
    source: "developer",
    type: "run_context",
    purpose: "automated",
    run: safeRealPath(stateDir),
    authored_source: safeRealPath(source),
  };
  if (armName === "head") {
    yield* appendObservations(pageDir, [runContext]).pipe(
      Effect.asVoid,
      Effect.mapError(asUserError),
    );
    if (logPath) {
      yield* admitLogEvents(armDir, pageDir, logPath, { useLocalServer: true });
    }
  } else {
    const logLines = logPath ? yield* readLogLines(logPath) : [];
    yield* runArmRecords(armDir, pageDir, [runContext], logLines, logPath);
  }

  const address = yield* spawnTempServer(armDir, stateDir, pageDir);
  const rawClient = new PageClient(address);

  return {
    directory: pageDir,
    address,
    arm: armDir,
    state: stateDir,
    client: {
      state: () => run(rawClient.state()),
      post: (event) => run(rawClient.post(event)),
    },
    leaf: (args, options) =>
      runArmLeaf(
        armDir,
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
    )) as {
      readonly supported: boolean;
      readonly frames?: ReadonlyArray<RawLongFrame>;
    };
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
    const stopTrace = tryAsync(() =>
      page.context().tracing.stop({ path: path.join(directory, "trace.zip") }),
    );
    if (Exit.isFailure(exit)) {
      yield* stopTrace.pipe(Effect.ignore);
      if (!page.isClosed()) {
        yield* tryAsync(() => page.screencast.stop()).pipe(Effect.ignore);
      } else {
        yield* tryUser(() =>
          fs.rmSync(path.join(directory, "video.webm"), { force: true }),
        ).pipe(Effect.ignore);
      }
      return yield* Effect.failCause(exit.cause);
    }

    yield* stopTrace;
    if (page.isClosed()) {
      yield* tryUser(() =>
        fs.rmSync(path.join(directory, "video.webm"), { force: true }),
      ).pipe(Effect.ignore);
      return yield* userError("the journey closed its page; video could not be saved");
    }
    yield* tryAsync(() => page.screencast.stop());
    return exit.value;
  });

// --- DriveContext for state drivers and journeys ---

export const loadPlaywrightExpect = Effect.fn("visits.loadPlaywrightExpect")(
  function* () {
    const mod = yield* tryAsync(() => import("playwright/test"));
    return mod.expect.configure({ timeout: SERVED_TIMEOUT_MS });
  },
);

export interface DriveContext {
  readonly expect: typeof import("playwright/test").expect;
  readonly run: <A>(
    effect: Effect.Effect<A, CliError.UserError, VisitsServices>,
  ) => Promise<A>;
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
  readonly unfoldRow: () => Promise<void>;
  readonly openMenu: () => Promise<Playwright.Locator>;
  readonly goToThreads: (frame?: Playwright.FrameLocator) => Promise<void>;
  readonly panelTab: (name: string) => Playwright.Locator;
  readonly holdWaitLease: () => Promise<void>;
  readonly leaf: (
    args: ReadonlyArray<string>,
    options?: { readonly session?: string },
  ) => Promise<string>;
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
    run,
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
    unfoldRow: () => run(unfoldRow(page)),
    openMenu: () => run(openMenu(page)),
    goToThreads: (frame) => run(goToThreads(page, frame)),
    panelTab: (name) => panelTab(page, name),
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
  readonly run?: (page: Playwright.Page, ctx: DriveContext) => Promise<unknown>;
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
): Effect.fn.Return<Array<Visit>, never, Scope.Scope | VisitsServices> {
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

  const expect =
    !ios && hasInputsOrRun
      ? yield* loadPlaywrightExpect().pipe(Effect.orDie)
      : undefined;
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
            arm,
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

            const ctx = makeDriveContext(services, visitScope, page, served, expect!);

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
      visit.reading["console"] = recordedFindings.map(formatConsoleFinding);
    }
    if (ios && served !== null) {
      visit.reading["errors"] = yield* loggedErrors((served as ServedPage).directory);
    }
    results.push(visit);
  }

  return results;
});
