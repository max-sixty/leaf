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
import { readEvents } from "../../../server/records/events.ts";
import { collectPageErrors } from "../../../server/render/console.ts";
import {
  formatConsoleFinding,
  type RenderFinding,
} from "../../../server/render/findings.ts";
import { SERVED_TIMEOUT_MS } from "../../../server/render/readiness.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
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
  launchEngine,
  loadPage,
  openTab,
  type Scheme,
  settle,
  slowCpu,
  takeScreenshot,
  type ViewportWindow,
  type VisitEngine,
} from "./browser.ts";
import { asUserError, tryAsync, tryUser, userError } from "./cli.ts";
import { type IosSafariSession, type IosTab, launchIosSafari } from "./ios-safari.ts";
import { makePageClient, type PageStateSnapshot } from "./page-client.ts";
import {
  type LeafRunner,
  preparePage,
  readEventLines,
  readFixture,
  refreshComposition,
  safeRealPath,
} from "./page-fixtures.ts";
import { runProcess } from "./process.ts";
import { REPO_ROOT } from "./repo.ts";

const STARTUP_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "startup.js");
export const MAIN_THREAD_SCRIPT = path.join(
  REPO_ROOT,
  "dev",
  "leaf_dev",
  "main_thread.js",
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
  isIosTab(tab) ? tab.screenshot : tryAsync(() => takeScreenshot(tab));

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

const ARM_RECORDS_HELPER = path.join(import.meta.dirname, "arm-records.ts");

const runArmHelper = <T>(
  armDir: string,
  payload: Readonly<Record<string, unknown>>,
): Effect.Effect<T, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const tsconfig = path.join(armDir, "server", "vendor", "tsconfig.json");
    const result = yield* runProcess(
      process.execPath,
      [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        ...(fs.existsSync(tsconfig) ? [`--tsconfig-override=${tsconfig}`] : []),
        ARM_RECORDS_HELPER,
      ],
      {
        cwd: armDir,
        env: armEnvironment(),
        extendEnv: false,
        stdin: JSON.stringify(payload),
      },
    );
    if (result.exitCode !== 0) {
      const detail = `${result.stderr}\n${result.stdout}`.trim();
      return yield* userError(detail || `arm records helper exited ${result.exitCode}`);
    }
    return yield* tryUser(() => JSON.parse(result.stdout) as T);
  });

/** Run observation writes and/or log event admission against `armDir`'s own `server/` modules. */
export const runArmRecords = (
  armDir: string,
  pageDir: string,
  options: {
    readonly observations?: ReadonlyArray<Record<string, unknown>> | undefined;
    readonly events?: ReadonlyArray<Record<string, unknown>> | undefined;
    readonly logPath?: string | null | undefined;
    readonly stamped?: boolean | undefined;
    readonly acknowledge?: boolean | undefined;
  },
): Effect.Effect<number, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  runArmHelper<{ readonly admitted: number }>(armDir, {
    action: "records",
    armDir,
    pageDir,
    ...options,
  }).pipe(Effect.map((out) => out.admitted));

/** Discover missing `/media/` references using `armDir`'s own `server/` candidate capture. */
export const armMissingMedia = (
  armDir: string,
  pageDir: string,
  documents: ReadonlyArray<string>,
): Effect.Effect<
  ReadonlyArray<string>,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  runArmHelper<{ readonly missing: ReadonlyArray<string> }>(armDir, {
    action: "missing-media",
    armDir,
    pageDir,
    documents,
  }).pipe(Effect.map((out) => out.missing));

/** Admit unacknowledged JSONL events using `armDir`'s own `server/` admission rules. */
export const admitLogEvents = (
  armDir: string,
  pageDir: string,
  logPath: string,
): Effect.Effect<void, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const lines = yield* tryUser(() => readEventLines(logPath));
    if (lines.length === 0) return;
    yield* runArmRecords(armDir, pageDir, { events: lines, logPath });
  });

/** Build `source` into `pageDir` with `armDir`'s own launcher and records, under the state
 *  home `stateDir`. The page selects `extraPackages` after the source's own. */
export const prepareArmSource = Effect.fn("visits.prepareArmSource")(function* (
  armDir: string,
  stateDir: string,
  source: string,
  pageDir: string,
  extraPackages: ReadonlyArray<string> = [],
) {
  const runLeaf: LeafRunner = (args, inputText) =>
    runArmLeaf(
      armDir,
      stateDir,
      args,
      inputText !== undefined ? { stdin: inputText } : {},
    );
  yield* refreshComposition(source);
  const fixture = yield* readFixture(source, {
    runtime: armDir,
    runLeaf,
    extraPackages,
  });
  yield* preparePage(pageDir, fixture, runLeaf, {
    missingMedia: (dir, docs) => armMissingMedia(armDir, dir, docs),
    admitEvents: (dir, events, opts) =>
      runArmRecords(armDir, dir, {
        events,
        logPath: opts.log,
        stamped: opts.stamped,
        acknowledge: opts.acknowledge,
      }),
  });
}, Effect.mapError(asUserError));

/** Build the release-review page that harness journeys and the delivery eval start from,
 *  with `armDir`'s own launcher under the state home `stateDir`. */
export const prepareReviewPage = Effect.fn("visits.prepareReviewPage")(function* (
  armDir: string,
  stateDir: string,
  pageDir: string,
) {
  const leaf = (...args: ReadonlyArray<string>) => runArmLeaf(armDir, stateDir, args);
  yield* leaf("page", "init", "--package", "reading", pageDir);
  yield* tryUser(() =>
    fs.copyFileSync(
      path.join(REPO_ROOT, "examples", "triage-board.html"),
      path.join(pageDir, "index.html"),
    ),
  );
  yield* leaf("page", "stamp", pageDir, "--text", "Release triage for review.");
});

/** Build `source` into `scratch/page`, record run context, admit optional `logPath`, and serve it from `armDir`. */
export const serveArmSource = Effect.fn("visits.serveArmSource")(function* (
  armDir: string,
  source: string,
  scratch: string,
  logPath?: string | null,
): Effect.fn.Return<ServedPage, CliError.UserError, Scope.Scope | VisitsServices> {
  const services = yield* Effect.context<VisitsServices>();
  const run = Effect.runPromiseWith(services);
  const stateDir = path.join(scratch, "state");
  const pageDir = path.join(scratch, "page");
  yield* prepareArmSource(armDir, stateDir, source, pageDir);

  const runContext = {
    source: "developer",
    type: "run_context",
    purpose: "automated",
    run: safeRealPath(stateDir),
    authored_source: safeRealPath(source),
  };
  const logLines = logPath ? yield* tryUser(() => readEventLines(logPath)) : [];
  yield* runArmRecords(armDir, pageDir, {
    observations: [runContext],
    events: logLines,
    logPath,
  });

  const address = yield* spawnTempServer(armDir, stateDir, pageDir);
  const rawClient = makePageClient(address);

  return {
    directory: pageDir,
    address,
    arm: armDir,
    state: stateDir,
    client: {
      state: () => run(rawClient.state),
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

export interface LongFrame {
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

/** Attribute long-frame work inside `[start, end]`, apportioning forced layout with its script. */
export const mainThread = (
  frames: ReadonlyArray<LongFrame>,
  start: number,
  end: number,
): { readonly owners: Record<string, [number, number]>; readonly render: number } => {
  const inside = (begin: number, ms: number): number =>
    Math.max(0, Math.min(end, begin + ms) - Math.max(start, begin));
  const owners: Record<string, [number, number]> = {};
  let render = 0;
  for (const frame of frames) {
    render += inside(frame.end - frame.render, frame.render);
    for (const script of frame.scripts) {
      const ms = inside(script.start, script.ms);
      if (ms === 0) continue;
      const spent = (owners[script.owner] ??= [0, 0]);
      spent[0] += ms;
      spent[1] += (script.forced * ms) / script.ms;
    }
  }
  return { owners, render };
};

const summarizeMainThread = (
  frames: ReadonlyArray<LongFrame>,
): Record<string, unknown> => {
  const attributed = mainThread(frames, -Infinity, Infinity);
  const longest = frames.reduce((max, f) => Math.max(max, f.end - f.start), 0);
  const blocking = frames.reduce((sum, f) => sum + f.blocking, 0);
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    long_frames: frames.length,
    longest_frame_ms: round1(longest),
    blocking_ms: round1(blocking),
    render_ms: round1(attributed.render),
    scripts: Object.entries(attributed.owners)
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
    const measured = await page.evaluate(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => window.setTimeout(resolve, 0)),
      );
      const mt = (
        window as unknown as {
          readonly __leafMainThread: {
            reading(): {
              readonly supported: boolean;
              readonly frames?: ReadonlyArray<LongFrame>;
            };
            reset(): void;
          };
        }
      ).__leafMainThread;
      const result = mt.reading();
      mt.reset();
      return result;
    });
    return measured.supported
      ? summarizeMainThread(measured.frames ?? [])
      : { supported: false };
  });

const readStartup = (page: Playwright.Page) =>
  tryAsync(() =>
    page.evaluate(() =>
      (
        window as unknown as { readonly __leafStartup: { reading(): unknown } }
      ).__leafStartup.reading(),
    ),
  );

const readLayoutShifts = (page: Playwright.Page) =>
  tryAsync(() =>
    page.evaluate(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => window.setTimeout(resolve, 0)),
      );
      return (
        window as unknown as { readonly __leafStartup: { layoutShifts(): unknown } }
      ).__leafStartup.layoutShifts();
    }),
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
  readonly requireServed: () => ServedPage;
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
    requireServed,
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
      const handle = await page.waitForFunction(() =>
        performance
          .getEntriesByType("paint")
          .some((entry) => entry.name === "first-contentful-paint"),
      );
      await handle.dispose();
      await page.evaluate(() => document.fonts.ready);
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
              yield* tryAsync(() => slowCpu(page, options.throttle!));
            }

            visit.doing = "load";
            if (!leaf) {
              yield* tryAsync(() => page.goto(address));
            } else if (state.upgraded) {
              yield* tryAsync(() => loadPage(page, address));
              visit.reading["startup"] = yield* readStartup(page);
            } else {
              yield* holdWidgets(page, address);
            }
            const mainThread: Record<string, unknown> = {
              startup: yield* readMainThread(page),
            };
            visit.reading["main_thread"] = mainThread;

            const ctx = makeDriveContext(services, visitScope, served, expect!);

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
                    yield* tryAsync(() => settle(page));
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
