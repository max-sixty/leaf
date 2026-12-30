/**
 * Live preview server lifecycle, slot management, live refresh loop, offline export,
 * and `--base` paired-arm runner for `leaf-dev preview`.
 *
 * Calls `server/` hosting, claims, leases, page-server, stamping, and serving-runtime
 * modules directly in-process on Bun/Effect v4, running child processes non-blockingly
 * through `dev/ts/lib/process.ts` and cleaning scratch directories via
 * `fs.makeTempDirectoryScoped`.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import {
  Cause,
  DateTime,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Scope,
  Stream,
} from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Claims } from "../../../../server/agents/claims.ts";
import {
  Harnesses,
  SCRUBBED_IDENTITY_OVERLAY,
} from "../../../../server/agents/harnesses/index.ts";
import type { PageClaim } from "../../../../server/agents/schemas.ts";
import { PageInitResultSchema } from "../../../../server/commands/page-export.ts";
import { LiveLayer } from "../../../../server/live-layer.ts";
import {
  cmdStop,
  endServer,
  revivePage,
  serverReading,
  startPage,
  startTemporaryPageServer,
  withRestartingServer,
} from "../../../../server/pages/hosting.ts";
import { collectFindings } from "../../../../server/platform/command-result.ts";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { Leases } from "../../../../server/platform/leases.ts";
import {
  errorMessage,
  ExitStatusError,
  findingToJson,
  type StructuredFinding,
} from "../../../../server/platform/refusals.ts";
import { readEnv } from "../../../../server/platform/util.ts";
import {
  authoredDigest,
  authoredFiles,
} from "../../../../server/records/activation.ts";
import { writeAuthoredFiles } from "../../../../server/records/stamping.ts";
import { withPageTransaction } from "../../../../server/records/transaction.ts";
import {
  readServingIdentity,
  ServingRuntime,
} from "../../../../server/serving/runtime.ts";
import {
  PageServices,
  PREVIEW,
  PREVIEW_FILE,
} from "../../../../server/serving/service-record.ts";
import { WakeNotifier } from "../../../../server/serving/services.ts";
import {
  fileTracerLayer,
  OptInTracerLayer,
  TRACE_FILE_ENV,
} from "../../../../server/serving/tracer.ts";
import { LAYER_FILE, layerRoots } from "../../../../server/source/layer.ts";
import { isWithinDir, PACKAGES_DIR } from "../../../../server/storage/files.ts";
import { sha256Hex } from "../../../../server/storage/state-home.ts";
import { armCommit, extractCommittedArm } from "../../lib/arms.ts";
import {
  asUserError,
  decodeJson,
  evidenceDirectory,
  tryUser,
  userError,
} from "../../lib/cli.ts";
import {
  copyMedia,
  type DataOperation,
  incomingFiles,
  isDir,
  type LeafRunner,
  literalSeeds,
  packageSelectionArgs,
  preparePage,
  readFixture,
  recordRunContext,
  refreshComposition,
  refreshData,
  refreshMedia,
  sourcePackages,
} from "../../lib/page-fixtures.ts";
import { fileStem, resolvePath } from "../../lib/paths.ts";
import { mergeBase, runProcess } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { type DevToolsOverlay, startDevTools } from "./devtools.ts";
import {
  compileTypescript,
  diffSnapshots,
  reconcileSnapshot,
  snapshotWatched,
  type Watched,
  watchPaths,
  workerIdentity,
} from "./watch.ts";

const WATCH_INTERVAL = Duration.seconds(1);

const WATCHER_NOTE = "server   preview (no task claim; stops with this process)";

export const PreviewLiveLayer = LiveLayer.pipe(Layer.provideMerge(BunServices.layer));

export type PreviewServices = Layer.Success<typeof PreviewLiveLayer>;

/** Run `launcher` (`bin/leaf`) non-blockingly in `runtime`, replaying stdout only on failure. */
export const runLeaf = (
  launcher: string,
  runtime: string,
  args: ReadonlyArray<string>,
  inputText?: string,
): Effect.Effect<
  string,
  CliError.UserError | ExitStatusError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const stateHome = yield* readEnv("XDG_STATE_HOME");
    const configHome = yield* readEnv("XDG_CONFIG_HOME");
    const env: Record<string, string | undefined> = {};
    if (stateHome !== undefined) env["XDG_STATE_HOME"] = stateHome;
    if (configHome !== undefined) env["XDG_CONFIG_HOME"] = configHome;
    const { stdout, exitCode } = yield* runProcess(launcher, args, {
      cwd: runtime,
      ...(inputText !== undefined ? { stdin: inputText } : {}),
      env,
      extendEnv: true,
      inheritStderr: true,
    });
    if (exitCode !== 0) {
      if (stdout) process.stdout.write(stdout);
      return yield* new ExitStatusError({ exitCode });
    }
    return stdout;
  });

const preparationNote = (
  source: string,
  dataSources: number,
  versions: number,
): string => {
  const details: Array<string> = [];
  if (dataSources > 0) {
    details.push(
      `${dataSources} ${dataSources === 1 ? "data source" : "data sources"}`,
    );
  }
  details.push(`${versions} ${versions === 1 ? "version" : "versions"}`);
  return `prepared ${fileStem(source)} (${details.join(", ")})`;
};

const fixtureIdentity = (source: string): string => sha256Hex(source);

const markPreview = (
  source: string,
  pageDir: string,
  runtime: string,
  user: boolean,
  authored: string,
): Effect.Effect<void, CliError.UserError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    yield* PREVIEW.write(path.join(pageDir, PREVIEW_FILE), {
      example: fileStem(source),
      checkout: path.basename(runtime),
      interaction: user ? "user" : "author",
      started: DateTime.formatIso(now),
      input: { source: fixtureIdentity(source), authored },
    });
  }).pipe(Effect.mapError(asUserError));

const previewsRoot: Effect.Effect<string> = Effect.map(
  readEnv("LEAF_PREVIEWS_ROOT"),
  (raw) =>
    path.resolve(
      raw && raw.length > 0 ? raw : path.join(REPO_ROOT, ".tmp", "previews"),
    ),
);

export const previewDirectory = (
  source: string,
  slot: string | undefined,
  user: boolean,
): Effect.Effect<string> =>
  Effect.map(previewsRoot, (root) => {
    if (slot) return path.join(root, slot);
    const stem =
      fileStem(source)
        .replace(/[^A-Za-z0-9._-]/g, "-")
        .replace(/^[._-]+|[._-]+$/g, "") || "preview";
    return path.join(root, `${stem}${user ? "-user" : ""}`);
  });

export const previewLease = (pageDir: string): string => {
  mkdirSync(path.dirname(pageDir), { recursive: true });
  return path.join(path.dirname(pageDir), `${path.basename(pageDir)}.lock`);
};

const sameClaim = (
  left: PageClaim | null | undefined,
  right: PageClaim | null | undefined,
): boolean => {
  if (left == null || right == null) return left == null && right == null;
  return left.acquisition === right.acquisition;
};

const printRefused = (reason: unknown): false => {
  const detail = reason instanceof ExitStatusError ? "" : `: ${errorMessage(reason)}`;
  process.stderr.write(
    `Preview update refused${detail}. Feedback is preserved; edit the inputs to retry.\n`,
  );
  return false;
};

/**
 * The preview's server: either a process-owned temporary `PageServer` on a retained
 * `(port, token)`, or for `--user` the page's claimed durable service.
 */
export interface PreviewService {
  readonly user: boolean;
  readonly start: Effect.Effect<string, CliError.UserError, PreviewServices>;
  readonly reading: (
    url: string,
  ) => Effect.Effect<string, CliError.UserError, PreviewServices>;
  readonly serveAgain: Effect.Effect<void, never, PreviewServices>;
  readonly clearRefused: Effect.Effect<void>;
  readonly replacing: <A, E, R>(
    initializing: boolean,
    body: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | CliError.UserError, R | PreviewServices>;
  readonly running: Effect.Effect<boolean, never, PreviewServices>;
  readonly ended: Effect.Effect<boolean, never, PreviewServices>;
}

interface TemporaryPreviewState {
  readonly scope: Scope.Closeable | undefined;
  readonly running: boolean;
  readonly address: { readonly port?: number; readonly token?: string };
}

/**
 * Scope-managed temporary preview server retaining its `(port, token)` across
 * restarts and shutting down cleanly when the owning `Scope` closes.
 */
export const makeTemporaryPreview = Effect.fn("preview.makeTemporaryPreview")(
  function* (
    page: string,
    devtools?: DevToolsOverlay | undefined,
    traceFile?: string | undefined,
  ): Effect.fn.Return<
    PreviewService,
    never,
    Scope.Scope | FileSystem.FileSystem | Path.Path
  > {
    const stateRef = yield* Ref.make<TemporaryPreviewState>({
      scope: undefined,
      running: false,
      address: {},
    });

    const closeTemporary: Effect.Effect<void> = Effect.gen(function* () {
      const prev = yield* Ref.getAndUpdate(stateRef, (s) => ({
        ...s,
        scope: undefined,
        running: false,
      }));
      if (prev.scope !== undefined) {
        yield* Scope.close(prev.scope, Exit.void);
      }
    });

    // Build the opt-in tracer BEFORE registering `closeTemporary` so LIFO teardown
    // stops the temporary server first and flushes all completed spans afterward.
    const tracerContext = yield* Layer.build(
      traceFile !== undefined ? fileTracerLayer(traceFile) : OptInTracerLayer,
    );
    yield* Effect.addFinalizer(() => closeTemporary);

    const startTemporary: Effect.Effect<string, CliError.UserError> = Effect.gen(
      function* () {
        const { address } = yield* Ref.get(stateRef);
        const childScope = yield* Scope.make();
        const servingLayer = Layer.mergeAll(
          ServingRuntime.layer,
          WakeNotifier.liveLayer,
        ).pipe(
          Layer.provideMerge(PreviewLiveLayer),
          Layer.provideMerge(Layer.succeedContext(tracerContext)),
        );

        const started = yield* startTemporaryPageServer(page, {
          ...(address.port !== undefined ? { port: address.port } : {}),
          ...(address.token !== undefined ? { token: address.token } : {}),
          ...(devtools !== undefined
            ? {
                extraHead: devtools.extraHead,
                extraResources: devtools.extraResources,
              }
            : {}),
        }).pipe(
          Effect.provide(servingLayer),
          Scope.provide(childScope),
          Effect.onError(() => Scope.close(childScope, Exit.void)),
          Effect.mapError(asUserError),
        );

        yield* Ref.set(stateRef, {
          scope: childScope,
          running: true,
          address: { port: started.port, token: started.token },
        });
        yield* Effect.forkIn(
          started.awaitShutdown.pipe(
            Effect.tap(() => Ref.update(stateRef, (s) => ({ ...s, running: false }))),
          ),
          childScope,
        );
        return started.url;
      },
    );

    const running: Effect.Effect<boolean> = Ref.get(stateRef).pipe(
      Effect.map((s) => s.running),
    );

    return {
      user: false,
      start: startTemporary,
      reading: () => Effect.succeed(WATCHER_NOTE),
      serveAgain: Effect.void,
      clearRefused: Effect.void,
      replacing: (_initializing, body) =>
        closeTemporary.pipe(
          Effect.andThen(
            body.pipe(
              Effect.onExit((exit) => {
                if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
                  return Effect.void;
                }
                const restart = startTemporary.pipe(Effect.asVoid);
                return Exit.isFailure(exit)
                  ? restart.pipe(
                      Effect.catch((err) =>
                        Effect.sync(() => {
                          printRefused(err);
                        }),
                      ),
                    )
                  : restart;
              }),
            ),
          ),
        ),
      running,
      ended: running.pipe(Effect.map((isRunning) => !isRunning)),
    };
  },
);

interface UserPreviewState {
  readonly claim: PageClaim | null;
  readonly startFindings: ReadonlyArray<StructuredFinding>;
  readonly refused: boolean;
}

/**
 * Scope-managed `--user` preview server backed by the page's claimed durable
 * service, stopping and withdrawing only its own claim when the `Scope` closes.
 */
export const makeUserPreview = Effect.fn("preview.makeUserPreview")(function* (
  page: string,
  launcher: string,
  checkout: string,
): Effect.fn.Return<PreviewService, never, Scope.Scope | PreviewServices> {
  const stateRef = yield* Ref.make<UserPreviewState>({
    claim: null,
    startFindings: [],
    refused: false,
  });

  yield* Effect.addFinalizer(() =>
    Effect.scoped(
      Effect.gen(function* () {
        const leases = yield* Leases;
        const claims = yield* Claims;
        const { claim } = yield* Ref.get(stateRef);
        yield* leases.acquireServing(page);
        const resolved = yield* claims.read(page);
        const held = resolved?.claim ?? null;
        if (held === null || sameClaim(held, claim)) {
          yield* endServer(page, { stopping: true });
          yield* withPageTransaction(page, {}, () => claims.remove(page)).pipe(
            Effect.ignore,
          );
        }
      }),
    ).pipe(Effect.ignore),
  );

  const running: Effect.Effect<boolean, never, PreviewServices> = PageServices.use(
    (svc) => svc.runningServer(page),
  ).pipe(
    Effect.map((rec) => rec !== undefined),
    Effect.orElseSucceed(() => false),
  );

  return {
    user: true,
    start: Effect.gen(function* () {
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const harness = yield* harnesses.fromEnv;
      const claim =
        harness !== null
          ? yield* claims
              .prepare(harness, page, process.cwd())
              .pipe(Effect.mapError(asUserError))
          : null;
      yield* Ref.update(stateRef, (s) => ({ ...s, claim }));
      const { value: started, findings } = yield* collectFindings(
        startPage(page, {
          alongside: true,
          claim,
          harness,
        }),
      ).pipe(Effect.mapError(asUserError));
      yield* Ref.update(stateRef, (s) => ({
        ...s,
        startFindings: findings,
      }));
      return started.url;
    }),
    reading: (url) =>
      Effect.gen(function* () {
        const { startFindings } = yield* Ref.get(stateRef);
        const reading = yield* serverReading(page).pipe(Effect.mapError(asUserError));
        const record: Record<string, unknown> = { url, ...reading };
        if (startFindings.length > 0) {
          record["findings"] = startFindings.map((f) =>
            findingToJson(f, { text: true }),
          );
        }
        return JSON.stringify(record);
      }),
    serveAgain: Effect.gen(function* () {
      const { refused, claim } = yield* Ref.get(stateRef);
      if (refused) return;
      const harnesses = yield* Harnesses;
      const claimHarness = harnesses.fromClaim(claim);
      yield* Effect.gen(function* () {
        yield* runLeaf(launcher, checkout, ["page", "init", page]);
        if (!(yield* running)) {
          yield* revivePage(page, claimHarness).pipe(Effect.mapError(asUserError));
        }
      }).pipe(
        Effect.catch((error) =>
          Ref.update(stateRef, (s) => ({ ...s, refused: true })).pipe(
            Effect.andThen(
              Effect.sync(() => {
                const detail =
                  error instanceof ExitStatusError ? "" : `: ${errorMessage(error)}`;
                process.stderr.write(
                  `The preview's server is down${detail}. It is tried again after the next edit; restart this preview to try sooner.\n`,
                );
              }),
            ),
          ),
        ),
      );
    }),
    clearRefused: Ref.update(stateRef, (s) => ({ ...s, refused: false })),
    replacing: (initializing, body) =>
      Effect.gen(function* () {
        if (initializing) return yield* body;
        const leases = yield* Leases;
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const lock = yield* leases.acquireServing(page);
            return yield* withRestartingServer(page, lock, body);
          }),
        ).pipe(Effect.mapError(asUserError));
      }),
    running,
    ended: Effect.gen(function* () {
      const { claim } = yield* Ref.get(stateRef);
      const pageServices = yield* PageServices;
      const claims = yield* Claims;
      const service = yield* pageServices
        .readService(page)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (!service || !service.enabled) return true;
      const resolved = yield* claims.read(page).pipe(Effect.orElseSucceed(() => null));
      if (!sameClaim(resolved?.claim ?? null, claim)) return true;
      if (resolved !== null && !(yield* claims.isActive(resolved))) return true;
      return false;
    }),
  };
});

export const sourceRoots = (
  source: string,
  runtime: string,
): Effect.Effect<
  ReadonlyArray<string>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const packages = yield* sourcePackages(source, runtime);
    return yield* layerRoots(packages, runtime).pipe(Effect.mapError(asUserError));
  });

export interface PreviewState {
  authored: string;
  serving?: string;
  seeds?: Array<DataOperation>;
}

/** Carry an edit into the live page, keeping its log; returns `false` if refused. */
export const refreshPreview = (
  source: string,
  pageDir: string,
  launcher: string,
  runtime: string,
  state: PreviewState,
  service: PreviewService,
): Effect.Effect<boolean, never, PreviewServices> =>
  Effect.gen(function* () {
    const leafRunner: LeafRunner = (args, inputText) =>
      runLeaf(launcher, runtime, args, inputText);
    yield* compileTypescript(runtime);
    yield* refreshComposition(source);
    const fixture = yield* readFixture(source, { runtime, runLeaf: leafRunner });
    const seeds = literalSeeds(fixture);
    const seeded = (state.seeds ??= seeds);
    const incoming = yield* incomingFiles(source);
    const incomingDigest = authoredDigest(incoming);
    const sourceChanged = incomingDigest !== state.authored;
    const previous = yield* authoredFiles(
      path.join(pageDir, "index.html"),
      path.join(pageDir, "page"),
    ).pipe(Effect.mapError(asUserError));
    const previousDigest = authoredDigest(previous);

    if (
      sourceChanged &&
      previousDigest !== state.authored &&
      previousDigest !== incomingDigest
    ) {
      return printRefused(
        "both the fixture and the preview's authored files changed; reconcile them before retrying",
      );
    }

    const selectionArgs = packageSelectionArgs(fixture.packages);
    const plannedRaw = yield* leafRunner([
      "page",
      "init",
      "--dry-run",
      ...selectionArgs,
      pageDir,
    ]);
    const planned = yield* decodeJson(
      PageInitResultSchema,
      plannedRaw,
      "page init --dry-run",
    );
    const layerChanged = planned.changed === true;

    const serving = yield* readServingIdentity.pipe(Effect.mapError(asUserError));
    if (layerChanged || serving !== state.serving) {
      yield* service.replacing(
        layerChanged,
        layerChanged
          ? leafRunner(["page", "init", ...selectionArgs, pageDir]).pipe(Effect.asVoid)
          : Effect.void,
      );
      state.serving = serving;
    }

    if (sourceChanged && previousDigest !== incomingDigest) {
      const fs = yield* FileSystem.FileSystem;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const raw = yield* fs
            .makeTempDirectoryScoped({ prefix: "leaf-preview-candidate-" })
            .pipe(Effect.mapError(asUserError));
          const candidate = path.join(raw, "page");
          mkdirSync(candidate);
          cpSync(path.join(pageDir, LAYER_FILE), path.join(candidate, LAYER_FILE));
          if (isDir(path.join(pageDir, PACKAGES_DIR))) {
            cpSync(
              path.join(pageDir, PACKAGES_DIR),
              path.join(candidate, PACKAGES_DIR),
              { recursive: true },
            );
          }
          if (isDir(path.join(pageDir, "media"))) {
            cpSync(path.join(pageDir, "media"), path.join(candidate, "media"), {
              recursive: true,
            });
          }
          writeFileSync(path.join(candidate, "events.jsonl"), "", "utf8");
          mkdirSync(path.join(candidate, "data"));
          yield* writeAuthoredFiles(candidate, incoming, new Map()).pipe(
            Effect.mapError(asUserError),
          );
          yield* refreshData(fixture, candidate, leafRunner);
          yield* refreshMedia(source, candidate, leafRunner);
          copyMedia(path.join(candidate, "media"), pageDir);
          yield* leafRunner([
            "page",
            "stamp",
            pageDir,
            "--text",
            "Updated in the checkout",
            "--replace",
            candidate,
            previousDigest,
          ]);
        }),
      );
    } else {
      yield* refreshMedia(source, pageDir, leafRunner);
    }

    const seedsChanged = !Equal.equals(seeds, seeded);
    yield* refreshData(fixture, pageDir, leafRunner, { literals: seedsChanged });
    state.seeds = seeds;
    state.authored = incomingDigest;
    yield* markPreview(source, pageDir, runtime, service.user, state.authored);
    return true;
  }).pipe(Effect.catch((error) => Effect.sync(() => printRefused(error))));

/** Remove what an earlier preview left in `pageDir`, retiring any stale claim. */
export const discardPreview = (
  pageDir: string,
): Effect.Effect<void, CliError.UserError, PreviewServices> =>
  Effect.gen(function* () {
    if (existsSync(pageDir)) {
      yield* cmdStop(pageDir).pipe(Effect.mapError(asUserError));
      rmSync(pageDir, { recursive: true, force: true });
    }
    const claims = yield* Claims;
    const existing = yield* claims.read(pageDir).pipe(Effect.orElseSucceed(() => null));
    if (existing !== null && !existsSync(pageDir)) {
      yield* claims.remove(pageDir).pipe(Effect.ignore);
    }
  });

export interface ServePreviewOptions {
  readonly devtoolsPort?: number | undefined;
  readonly traceFile?: string | undefined;
  readonly nextTick?: () => Effect.Effect<void>;
  readonly readWorkerIdentity?: (runtime: string) => string;
  readonly onWatchPaths?: (watched: Watched) => void;
}

/** Build or resume `pageDir`, serve it, and follow its inputs until stopped. */
export const servePreview = (
  source: string,
  pageDir: string,
  launcher: string,
  runtime: string,
  user: boolean,
  options: ServePreviewOptions = {},
): Effect.Effect<void, CliError.UserError | ExitStatusError, PreviewServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const readWorker = options.readWorkerIdentity ?? workerIdentity;
      const nextTick = options.nextTick ?? (() => Effect.sleep(WATCH_INTERVAL));
      const leafRunner: LeafRunner = (args, inputText) =>
        runLeaf(launcher, runtime, args, inputText);
      const fs = yield* FileSystem.FileSystem;

      const loaded = yield* tryUser(() => readWorker(runtime));
      yield* refreshComposition(source);
      const state: PreviewState = {
        authored: authoredDigest(yield* incomingFiles(source)),
      };

      const resumed = user && existsSync(pageDir);
      if (resumed) {
        const record = yield* PREVIEW.read(path.join(pageDir, PREVIEW_FILE)).pipe(
          Effect.mapError(asUserError),
        );
        if (
          record === undefined ||
          record.input.source !== fixtureIdentity(source) ||
          record.interaction !== "user"
        ) {
          return yield* userError(
            `${pageDir} belongs to another preview; choose another --slot`,
          );
        }
        state.authored = record.input.authored;
      }

      yield* compileTypescript(runtime);
      state.serving = yield* readServingIdentity.pipe(Effect.mapError(asUserError));

      const devtools =
        options.devtoolsPort !== undefined
          ? yield* startDevTools(REPO_ROOT, options.devtoolsPort)
          : undefined;
      const traceFile = options.traceFile ?? (yield* readEnv(TRACE_FILE_ENV));

      let prepared:
        | { readonly dataSources: number; readonly versions: number }
        | undefined;
      let service: PreviewService;
      if (resumed) {
        service = yield* makeUserPreview(pageDir, launcher, runtime);
        yield* refreshPreview(source, pageDir, launcher, runtime, state, service);
      } else {
        mkdirSync(path.dirname(pageDir), { recursive: true });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const raw = yield* fs
              .makeTempDirectoryScoped({
                directory: path.dirname(pageDir),
                prefix: ".leaf-preview-",
              })
              .pipe(Effect.mapError(asUserError));
            const staged = path.join(raw, "page");
            const fixture = yield* readFixture(source, {
              runtime,
              runLeaf: leafRunner,
            });
            prepared = yield* preparePage(staged, fixture, leafRunner);
            state.seeds = literalSeeds(fixture);
            yield* markPreview(source, staged, runtime, user, state.authored);
            renameSync(staged, pageDir);
          }),
        );
        service = user
          ? yield* makeUserPreview(pageDir, launcher, runtime)
          : yield* makeTemporaryPreview(pageDir, devtools, traceFile);
      }

      yield* recordRunContext(pageDir, {
        purpose: user ? "user-review" : "author-preview",
        run: pageDir,
        authoredSource: source,
      });

      const url = yield* service.start;
      let roots = yield* sourceRoots(source, runtime);
      let watched = yield* watchPaths(source, runtime, roots);
      options.onWatchPaths?.(watched);
      let snapshot = snapshotWatched(watched);

      const header =
        prepared !== undefined
          ? preparationNote(source, prepared.dataSources, prepared.versions)
          : `resumed ${fileStem(source)}`;
      process.stdout.write(`${header}\n\n`);
      const readingLine = yield* service.reading(url);
      process.stdout.write(`${url}\n${readingLine}\n`);
      if (devtools !== undefined) {
        process.stdout.write(`devtools ${devtools.url}\nmcp      ${devtools.mcpUrl}\n`);
      }
      if (!user && traceFile !== undefined) {
        process.stdout.write(`trace    ${traceFile}\n`);
      }
      process.stdout.write(
        `Watching ${source} and ${runtime}; feedback stays in ${pageDir}\n`,
      );

      while (true) {
        yield* nextTick();
        if (yield* service.ended) return;
        if (!(yield* service.running)) {
          yield* service.serveAgain;
        }
        const next = snapshotWatched(watched);
        const reported = diffSnapshots(snapshot, next);
        snapshot = next;
        if (reported.size === 0) continue;
        if (reported.isDisjointFrom(watched.paths)) {
          const current = yield* watchPaths(source, runtime, roots).pipe(
            Effect.tap((w) => Effect.sync(() => options.onWatchPaths?.(w))),
            Effect.catch((error) => {
              printRefused(error);
              return Effect.succeed<Watched | undefined>(undefined);
            }),
          );
          if (current === undefined || reported.isDisjointFrom(current.paths)) {
            continue;
          }
        }

        yield* service.clearRefused;
        const workerChanged = yield* tryUser(() => readWorker(runtime) !== loaded).pipe(
          Effect.catch((error) => {
            printRefused(error);
            return Effect.succeed<boolean | undefined>(undefined);
          }),
        );
        if (workerChanged === undefined) continue;
        if (workerChanged) {
          process.stderr.write(
            "Leaf TypeScript, schemas or dependencies changed; restart this preview. The current page remains served.\n",
          );
          continue;
        }

        const refreshed = yield* refreshPreview(
          source,
          pageDir,
          launcher,
          runtime,
          state,
          service,
        );
        roots = yield* sourceRoots(source, runtime).pipe(
          Effect.catch((error) => {
            printRefused(error);
            return Effect.succeed(roots);
          }),
        );
        const rebuilt = yield* watchPaths(source, runtime, roots).pipe(
          Effect.tap((w) => Effect.sync(() => options.onWatchPaths?.(w))),
          Effect.catch((error) => {
            printRefused(error);
            return Effect.succeed<Watched | undefined>(undefined);
          }),
        );
        if (rebuilt !== undefined) {
          reconcileSnapshot(snapshot, watched, rebuilt);
          watched = rebuilt;
        }
        if (!(yield* service.running)) {
          yield* service.serveAgain;
        }
        if (refreshed && (yield* service.running)) {
          process.stdout.write(`Updated ${fileStem(source)}\n`);
        }
      }
    }),
  );

/** Acquire the slot lease, discard plain slots, and run `servePreview`. */
export const runPreview = (
  source: string,
  pageDir: string,
  launcher: string,
  runtime: string,
  user: boolean,
  options: ServePreviewOptions = {},
): Effect.Effect<void, CliError.UserError | ExitStatusError, PreviewServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileLock = yield* FileLock;
      const lease = yield* fileLock
        .takeLease(previewLease(pageDir))
        .pipe(Effect.mapError(asUserError));
      if (Option.isNone(lease)) {
        return yield* userError(
          `another preview is serving ${pageDir}; stop that process, or choose another --slot`,
        );
      }
      if (!user) {
        yield* discardPreview(pageDir);
      }
      yield* servePreview(source, pageDir, launcher, runtime, user, options);
    }),
  );

// --- Export and `--base` paired-arm serving ---

/** Export `source` as one offline HTML file under `<tmpRoot>/exports/` and print its path. */
export const exportPreview = (
  runtime: string,
  launcher: string,
  source: string,
  slot: string | undefined,
  tmpRoot: string = path.join(REPO_ROOT, ".tmp"),
): Effect.Effect<string, CliError.UserError | ExitStatusError, PreviewServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const leafRunner: LeafRunner = (args, inputText) =>
        runLeaf(launcher, runtime, args, inputText);
      const fs = yield* FileSystem.FileSystem;
      yield* compileTypescript(runtime);
      const outDir = yield* evidenceDirectory(path.join(tmpRoot, "exports"));
      const staging = yield* fs
        .makeTempDirectoryScoped({ directory: tmpRoot, prefix: "preview-export-" })
        .pipe(Effect.mapError(asUserError));
      const pageDir = path.join(staging, "page");
      const fixture = yield* readFixture(source, { runtime, runLeaf: leafRunner });
      const prepared = yield* preparePage(pageDir, fixture, leafRunner);
      const suffix = slot ? `-${slot}` : "";
      const out = path.join(outDir, `example-${fileStem(source)}${suffix}.html`);
      yield* leafRunner(["page", "export", pageDir, "-o", out]);
      const resolved = resolvePath(out);
      process.stdout.write(
        `${preparationNote(source, prepared.dataSources, prepared.versions)}\n\n${resolved}\n`,
      );
      return resolved;
    }),
  );

/** Serve the base checkout's preview beside this working tree's (`--base`). */
export const serveVersions = (
  source: string,
  base: string,
  authored: boolean,
  user: boolean,
): Effect.Effect<
  void,
  CliError.UserError | ExitStatusError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const resolvedSource = resolvePath(source);
    const resolvedRoot = resolvePath(REPO_ROOT);
    if (authored && !isWithinDir(resolvedSource, resolvedRoot)) {
      return yield* userError("--authored needs a source inside this checkout");
    }
    const relToRoot = path.relative(resolvedRoot, resolvedSource);
    const baseRef = base || (yield* mergeBase());
    const baseCommit = yield* armCommit(baseRef);
    yield* compileTypescript(REPO_ROOT);
    const dir = yield* evidenceDirectory(path.join(REPO_ROOT, ".tmp", "preview-base"));
    const baseDir = yield* extractCommittedArm(baseCommit, dir);

    let baseSource = resolvedSource;
    if (authored) {
      baseSource = path.join(baseDir, relToRoot);
      if (!existsSync(baseSource)) yield* refreshComposition(baseSource);
    }

    const prefix = `${fileStem(resolvedSource)}-${path.basename(dir)}`;
    const launcher = path.join(REPO_ROOT, "dev", "leaf-dev");
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const runArm = (
      name: "base" | "head",
      armSource: string,
      armRuntime: string,
    ): Effect.Effect<number, CliError.UserError> =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(
              launcher,
              [
                "preview",
                "--source",
                armSource,
                "--runtime",
                armRuntime,
                "--slot",
                `${prefix}-${name}`,
                ...(user ? ["--user"] : []),
              ],
              {
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
                ...(user && name === "base"
                  ? { env: SCRUBBED_IDENTITY_OVERLAY, extendEnv: true }
                  : {}),
              },
            ),
          );
          const forward = (stream: typeof handle.stdout) =>
            stream.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.runForEach((line) =>
                Effect.sync(() => {
                  process.stdout.write(`${name}: ${line.replace(/\r$/, "")}\n`);
                }),
              ),
              Effect.ignore,
            );
          const outFiber = yield* Effect.forkScoped(forward(handle.stdout));
          const errFiber = yield* Effect.forkScoped(forward(handle.stderr));
          const code = Number(yield* handle.exitCode);
          yield* Fiber.await(outFiber);
          yield* Fiber.await(errFiber);
          return code;
        }),
      ).pipe(Effect.mapError(asUserError));

    // Either arm ending interrupts the other through its scoped ChildProcess finalizer.
    const firstCode = yield* Effect.race(
      runArm("base", baseSource, baseDir),
      runArm("head", resolvedSource, REPO_ROOT),
    );
    if (firstCode !== 0) {
      return yield* new ExitStatusError({ exitCode: firstCode });
    }
  });
