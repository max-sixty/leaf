/**
 * Live preview server lifecycle, slot management, live refresh loop, offline export,
 * and `--base` paired-arm runner for `leaf-dev preview`.
 *
 * Calls `server/` hosting, claims, leases, page-server, stamping, and serving-runtime
 * modules directly in-process on Bun/Effect v4.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import {
  Cause,
  DateTime,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Scope,
} from "effect";
import { Claims } from "../../../../server/agents/claims.ts";
import { Harnesses } from "../../../../server/agents/harnesses/index.ts";
import type { PageClaim } from "../../../../server/agents/schemas.ts";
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
import { HARNESS_IDENTITY_ENV_VARS } from "../../../../server/platform/env.ts";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { Leases } from "../../../../server/platform/leases.ts";
import {
  findingToJson,
  type StructuredFinding,
} from "../../../../server/platform/refusals.ts";
import { readEnv, STDIN_PIPED_ENV } from "../../../../server/platform/util.ts";
import {
  authoredDigest,
  authoredFiles,
} from "../../../../server/records/activation.ts";
import { writeAuthoredFiles } from "../../../../server/records/stamping.ts";
import { withPageTransaction } from "../../../../server/records/transaction.ts";
import type { PageServerHandle } from "../../../../server/serving/page-server.ts";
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
import { LiveServingLayer } from "../../../../server/serving-layer.ts";
import { LAYER_FILE, layerRoots } from "../../../../server/source/layer.ts";
import { PACKAGES_DIR } from "../../../../server/storage/files.ts";
import { sha256Hex } from "../../../../server/storage/state-home.ts";
import { mergeBase, REPO_ROOT } from "../../lib/repo.ts";
import { type DevToolsOverlay, startDevTools } from "./devtools.ts";
import {
  compileTypescript,
  copyMedia,
  type DataOperation,
  fileStem,
  formatError,
  incomingFiles,
  isDir,
  LeafFailed,
  type LeafRunner,
  literalSeeds,
  packageSelectionArgs,
  preparePage,
  PreviewError,
  type PreviewFailure,
  readFixture,
  recordRunContext,
  refreshComposition,
  refreshData,
  refreshMedia,
  safeRealPath,
  sourcePackages,
  toPreviewError,
  toPreviewFailure,
} from "./fixtures.ts";
import {
  openPreviewChanges,
  type PreviewChanges,
  type Watched,
  watchPaths,
  watchRoots,
  workerIdentity,
} from "./watch.ts";

const WATCHER_NOTE = "server   preview (no task claim; stops with this process)";

export const PreviewLiveLayer = LiveLayer.pipe(
  Layer.provideMerge(BunServices.layer),
);

export type PreviewServices = Layer.Success<typeof PreviewLiveLayer>;

/** Run `launcher` (`bin/leaf`) in `runtime`, replaying stdout only on failure. */
export const runLeaf = (
  launcher: string,
  runtime: string,
  args: ReadonlyArray<string>,
  inputText?: string,
): Effect.Effect<string, PreviewFailure> =>
  Effect.gen(function* () {
    const stateHome = yield* readEnv("XDG_STATE_HOME");
    const configHome = yield* readEnv("XDG_CONFIG_HOME");
    const childEnv: Record<string, string | undefined> = { ...process.env };
    if (stateHome !== undefined) childEnv["XDG_STATE_HOME"] = stateHome;
    if (configHome !== undefined) childEnv["XDG_CONFIG_HOME"] = configHome;
    if (inputText !== undefined) {
      childEnv[STDIN_PIPED_ENV] = "1";
    } else {
      delete childEnv[STDIN_PIPED_ENV];
    }
    return yield* Effect.try({
      try: () => {
        const res = spawnSync(launcher, args, {
          cwd: runtime,
          input: inputText,
          env: childEnv as NodeJS.ProcessEnv,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "inherit"],
          maxBuffer: 64 * 1024 * 1024,
        });
        if (res.error) throw res.error;
        const stdout = res.stdout ?? "";
        if (res.status !== 0) {
          if (stdout) process.stdout.write(stdout);
          throw new LeafFailed({
            message: `leaf ${args.slice(0, 2).join(" ")} exited ${res.status ?? 1}`,
            returncode: res.status ?? 1,
          });
        }
        return stdout;
      },
      catch: toPreviewFailure,
    });
  });

const preparationNote = (
  source: string,
  dataSources: number,
  versions: number,
): string => {
  const details: Array<string> = [];
  if (dataSources > 0) {
    details.push(`${dataSources} ${dataSources === 1 ? "data source" : "data sources"}`);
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
): Effect.Effect<void, PreviewError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    yield* PREVIEW.write(path.join(pageDir, PREVIEW_FILE), {
      example: fileStem(source),
      checkout: path.basename(runtime),
      interaction: user ? "user" : "author",
      started: DateTime.formatIso(now),
      input: { source: fixtureIdentity(source), authored },
    });
  }).pipe(Effect.mapError(toPreviewError));

const previewsRoot = (tmpRoot: string = path.join(REPO_ROOT, ".tmp")): Effect.Effect<string> =>
  Effect.map(readEnv("LEAF_PREVIEWS_ROOT"), (raw) =>
    path.resolve(raw && raw.length > 0 ? raw : path.join(tmpRoot, "previews")),
  );

export const previewDirectory = (
  source: string,
  slot: string | undefined,
  user: boolean,
  tmpRoot?: string,
): Effect.Effect<string> =>
  Effect.map(previewsRoot(tmpRoot), (root) => {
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
  process.stderr.write(
    `Preview update refused: ${formatError(reason)}. Feedback is preserved; edit the inputs to retry.\n`,
  );
  return false;
};

export interface PreviewServiceDeps {
  readonly devtools?: DevToolsOverlay | undefined;
}

/**
 * The preview's server: a process-owned temporary `PageServer` on a retained
 * `(port, token)`, or for `--user` the page's claimed durable service.
 */
export class PreviewService {
  readonly page: string;
  readonly user: boolean;
  readonly launcher: string;
  readonly checkout: string;
  readonly devtools: DevToolsOverlay | undefined;

  private tempScope: Scope.Closeable | undefined;
  private tempHandle: PageServerHandle | undefined;
  private tempRunning = false;
  private address: { port?: number; token?: string } = {};
  private startFindings: ReadonlyArray<StructuredFinding> = [];

  refused = false;
  claim: PageClaim | null = null;

  constructor(
    page: string,
    user: boolean,
    launcher: string,
    runtime: string,
    deps: PreviewServiceDeps = {},
  ) {
    this.page = page;
    this.user = user;
    this.launcher = launcher;
    this.checkout = runtime;
    this.devtools = deps.devtools;
  }

  private startTemporary(): Effect.Effect<string, PreviewError> {
    const self = this;
    return Effect.gen(function* () {
      const childScope = yield* Scope.make();
      const servingLayer = Layer.mergeAll(
        ServingRuntime.layer,
        WakeNotifier.liveLayer,
      ).pipe(Layer.provideMerge(PreviewLiveLayer));

      const started = yield* startTemporaryPageServer(self.page, {
        ...(self.address.port !== undefined ? { port: self.address.port } : {}),
        ...(self.address.token !== undefined ? { token: self.address.token } : {}),
        ...(self.devtools !== undefined
          ? {
              extraHead: self.devtools.extraHead,
              extraResources: self.devtools.extraResources,
            }
          : {}),
      }).pipe(
        Effect.provide(servingLayer),
        Scope.provide(childScope),
        Effect.onError(() => Scope.close(childScope, Exit.void)),
        Effect.mapError(toPreviewError),
      );

      self.tempScope = childScope;
      self.tempHandle = started;
      self.tempRunning = true;
      self.address = { port: started.port, token: started.token };
      // Track unexpected shutdown on the handle.
      yield* Effect.forkIn(
        started.awaitShutdown.pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              self.tempRunning = false;
            }),
          ),
        ),
        childScope,
      );
      return started.url;
    });
  }

  private closeTemporary(): Effect.Effect<void> {
    const self = this;
    return Effect.gen(function* () {
      const scope = self.tempScope;
      self.tempScope = undefined;
      self.tempHandle = undefined;
      self.tempRunning = false;
      if (scope !== undefined) {
        yield* Scope.close(scope, Exit.void);
      }
    });
  }

  /** Serve the page, claiming it for a `--user` preview. */
  start(): Effect.Effect<string, PreviewError, PreviewServices> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.user) {
        return yield* self.startTemporary();
      }
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const harness = yield* harnesses.fromEnv;
      if (harness !== null) {
        self.claim = yield* claims
          .prepare(harness, self.page, process.cwd())
          .pipe(Effect.mapError(toPreviewError));
      }
      const { value: started, findings } = yield* collectFindings(
        startPage(self.page, {
          alongside: true,
          claim: self.claim,
          harness,
        }),
      ).pipe(Effect.mapError(toPreviewError));
      self.startFindings = findings;
      return started.url;
    });
  }

  /** Describe the committed service at `url` (JSON line for `--user`, note otherwise). */
  reading(url: string): Effect.Effect<string, PreviewError, PreviewServices> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.user) return WATCHER_NOTE;
      const reading = yield* serverReading(self.page).pipe(
        Effect.mapError(toPreviewError),
      );
      const record: Record<string, unknown> = { url, ...reading };
      if (self.startFindings.length > 0) {
        record["findings"] = self.startFindings.map((f) =>
          findingToJson(f, { text: true }),
        );
      }
      return JSON.stringify(record);
    });
  }

  /** Put an enabled-but-down `--user` service back up once per edit cycle. */
  serveAgain(): Effect.Effect<void, never, PreviewServices> {
    const self = this;
    return Effect.gen(function* () {
      if (self.refused) return;
      const harnesses = yield* Harnesses;
      const claimHarness = harnesses.fromClaim(self.claim);
      yield* Effect.gen(function* () {
        yield* runLeaf(self.launcher, self.checkout, ["page", "init", self.page]);
        if (!(yield* self.running())) {
          yield* revivePage(self.page, claimHarness).pipe(
            Effect.mapError(toPreviewError),
          );
        }
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            self.refused = true;
            process.stderr.write(
              `The preview's server is down: ${formatError(error)}. It is tried again after the next edit; restart this preview to try sooner.\n`,
            );
          }),
        ),
      );
    });
  }

  /** Hold the server down across a layer/runtime change and bring it back. */
  replacing<A, E, R>(
    initializing: boolean,
    body: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | PreviewFailure, R | PreviewServices> {
    const self = this;
    return Effect.gen(function* () {
      if (self.user) {
        if (initializing) return yield* body;
        const leases = yield* Leases;
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const lock = yield* leases
              .acquireServing(self.page)
              .pipe(Effect.mapError(toPreviewError));
            return yield* withRestartingServer(self.page, lock, body).pipe(
              Effect.mapError(toPreviewFailure),
            );
          }),
        );
      }
      yield* self.closeTemporary();
      return yield* body.pipe(
        Effect.onExit((exit) =>
          Cause.hasInterruptsOnly(exit._tag === "Failure" ? exit.cause : Cause.empty)
            ? Effect.void
            : self.startTemporary().pipe(Effect.ignore),
        ),
      );
    });
  }

  /** Stop serving and withdraw this preview's claim, keeping any successor's. */
  stop(): Effect.Effect<void, never, PreviewServices> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.user) {
        yield* self.closeTemporary();
        return;
      }
      const leases = yield* Leases;
      const claims = yield* Claims;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* leases.acquireServing(self.page);
          const resolved = yield* claims.read(self.page);
          const held = resolved?.claim ?? null;
          if (held === null || sameClaim(held, self.claim)) {
            yield* endServer(self.page, { stopping: true });
            yield* withPageTransaction(self.page, {}, () =>
              claims.remove(self.page),
            ).pipe(Effect.ignore);
          }
        }),
      ).pipe(Effect.ignore);
    });
  }

  running(): Effect.Effect<boolean, never, PreviewServices> {
    if (!this.user) {
      return Effect.sync(() => this.tempHandle !== undefined && this.tempRunning);
    }
    return PageServices.use((svc) => svc.runningServer(this.page)).pipe(
      Effect.map((rec) => rec !== undefined),
      Effect.orElseSucceed(() => false),
    );
  }

  ended(): Effect.Effect<boolean, never, PreviewServices> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.user) return !(yield* self.running());
      const pageServices = yield* PageServices;
      const claims = yield* Claims;
      const service = yield* pageServices
        .readService(self.page)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (!service || !service.enabled) return true;
      const resolved = yield* claims
        .read(self.page)
        .pipe(Effect.orElseSucceed(() => null));
      if (!sameClaim(resolved?.claim ?? null, self.claim)) return true;
      if (resolved !== null && !(yield* claims.isActive(resolved))) return true;
      return false;
    });
  }
}

export const sourceRoots = (
  source: string,
  runtime: string,
): Effect.Effect<ReadonlyArray<string>, PreviewError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const packages = yield* sourcePackages(source, runtime);
    return yield* layerRoots(packages, runtime).pipe(
      Effect.mapError(toPreviewError),
    );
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
    const fixture = yield* readFixture(source, { runtime, base: runtime });
    const seeds = literalSeeds(fixture);
    const seeded = (state.seeds ??= seeds);
    const incoming = yield* incomingFiles(source);
    const incomingDigest = authoredDigest(incoming);
    const sourceChanged = incomingDigest !== state.authored;
    const previous = yield* authoredFiles(
      path.join(pageDir, "index.html"),
      path.join(pageDir, "page"),
    ).pipe(Effect.mapError(toPreviewError));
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
    const planned = JSON.parse(plannedRaw) as { readonly changed: boolean };

    const serving = yield* readServingIdentity.pipe(
      Effect.mapError(toPreviewError),
    );
    if (planned.changed || serving !== state.serving) {
      yield* service.replacing(
        planned.changed,
        planned.changed
          ? leafRunner(["page", "init", ...selectionArgs, pageDir]).pipe(Effect.asVoid)
          : Effect.void,
      );
      state.serving = serving;
    }

    if (sourceChanged && previousDigest !== incomingDigest) {
      const raw = mkdtempSync(path.join(os.tmpdir(), "leaf-preview-candidate-"));
      try {
        const candidate = path.join(raw, "page");
        mkdirSync(candidate);
        cpSync(path.join(pageDir, LAYER_FILE), path.join(candidate, LAYER_FILE));
        if (isDir(path.join(pageDir, PACKAGES_DIR))) {
          cpSync(path.join(pageDir, PACKAGES_DIR), path.join(candidate, PACKAGES_DIR), {
            recursive: true,
          });
        }
        if (isDir(path.join(pageDir, "media"))) {
          cpSync(path.join(pageDir, "media"), path.join(candidate, "media"), {
            recursive: true,
          });
        }
        writeFileSync(path.join(candidate, "events.jsonl"), "", "utf8");
        mkdirSync(path.join(candidate, "data"));
        yield* writeAuthoredFiles(candidate, incoming, new Map()).pipe(
          Effect.mapError(toPreviewError),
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
      } finally {
        rmSync(raw, { recursive: true, force: true });
      }
    } else {
      yield* refreshMedia(source, pageDir, leafRunner);
    }

    const seedsChanged = JSON.stringify(seeds) !== JSON.stringify(seeded);
    yield* refreshData(fixture, pageDir, leafRunner, { literals: seedsChanged });
    state.seeds = seeds;
    state.authored = incomingDigest;
    yield* markPreview(source, pageDir, runtime, service.user, state.authored);
    return true;
  }).pipe(
    Effect.catch((error) => Effect.sync(() => printRefused(error))),
  );

/** Remove what an earlier preview left in `pageDir`, retiring any stale claim. */
export const discardPreview = (
  pageDir: string,
): Effect.Effect<void, PreviewError, PreviewServices> =>
  Effect.gen(function* () {
    if (existsSync(pageDir)) {
      yield* cmdStop(pageDir).pipe(Effect.mapError(toPreviewError));
      rmSync(pageDir, { recursive: true, force: true });
    }
    const claims = yield* Claims;
    const existing = yield* claims
      .read(pageDir)
      .pipe(Effect.orElseSucceed(() => null));
    if (existing !== null && !existsSync(pageDir)) {
      yield* claims.remove(pageDir).pipe(Effect.ignore);
    }
  });

export interface ServePreviewOptions {
  readonly devtoolsPort?: number | undefined;
  readonly openChanges?: (watched: Watched) => Effect.Effect<PreviewChanges>;
  readonly readWorkerIdentity?: (runtime: string) => string;
  readonly onWatchPaths?: (watched: Watched) => void;
  readonly prepare?: typeof preparePage;
}

const hasOverlap = (left: ReadonlySet<string>, right: ReadonlySet<string>): boolean => {
  for (const item of left) {
    if (right.has(item)) return true;
  }
  return false;
};

/** Build or resume `pageDir`, serve it, and follow its inputs until stopped. */
export const servePreview = (
  source: string,
  pageDir: string,
  launcher: string,
  runtime: string,
  user: boolean,
  options: ServePreviewOptions = {},
): Effect.Effect<void, PreviewFailure, PreviewServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const readWorker = options.readWorkerIdentity ?? workerIdentity;
      const openChanges = options.openChanges ?? openPreviewChanges;
      const runPrepare = options.prepare ?? preparePage;
      const leafRunner: LeafRunner = (args, inputText) =>
        runLeaf(launcher, runtime, args, inputText);

      const loaded = yield* Effect.try({
        try: () => readWorker(runtime),
        catch: toPreviewError,
      });
      yield* refreshComposition(source);
      const state: PreviewState = {
        authored: authoredDigest(yield* incomingFiles(source)),
      };

      const resumed = user && existsSync(pageDir);
      if (resumed) {
        const record = yield* PREVIEW.read(path.join(pageDir, PREVIEW_FILE)).pipe(
          Effect.mapError(toPreviewError),
        );
        if (
          record === undefined ||
          record.input.source !== fixtureIdentity(source) ||
          record.interaction !== "user"
        ) {
          return yield* new PreviewError({
            message: `${pageDir} belongs to another preview; choose another --slot`,
          });
        }
        state.authored = record.input.authored;
      }

      let service: PreviewService | undefined;
      let changes: PreviewChanges | undefined;

      yield* Effect.gen(function* () {
        yield* compileTypescript(runtime);
        state.serving = yield* readServingIdentity.pipe(
          Effect.mapError(toPreviewError),
        );

        let devtools: DevToolsOverlay | undefined;
        if (options.devtoolsPort !== undefined) {
          devtools = yield* startDevTools(REPO_ROOT, options.devtoolsPort);
        }

        let prepared: { readonly dataSources: number; readonly versions: number } | undefined;
        if (resumed) {
          service = new PreviewService(pageDir, user, launcher, runtime, { devtools });
          yield* refreshPreview(source, pageDir, launcher, runtime, state, service);
        } else {
          mkdirSync(path.dirname(pageDir), { recursive: true });
          const raw = mkdtempSync(path.join(path.dirname(pageDir), ".leaf-preview-"));
          try {
            const staged = path.join(raw, "page");
            const fixture = yield* readFixture(source, { runtime, base: runtime });
            prepared = yield* runPrepare(staged, fixture, leafRunner);
            state.seeds = literalSeeds(fixture);
            yield* markPreview(source, staged, runtime, user, state.authored);
            renameSync(staged, pageDir);
          } finally {
            rmSync(raw, { recursive: true, force: true });
          }
          service = new PreviewService(pageDir, user, launcher, runtime, { devtools });
        }

        yield* recordRunContext(pageDir, {
          purpose: user ? "user-review" : "author-preview",
          run: pageDir,
          authoredSource: source,
        });

        const url = yield* service.start();
        let roots = yield* sourceRoots(source, runtime);
        let watched = yield* watchPaths(source, runtime, roots);
        options.onWatchPaths?.(watched);
        changes = yield* openChanges(watched);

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
        process.stdout.write(
          `Watching ${source} and ${runtime}; feedback stays in ${pageDir}\n`,
        );

        while (true) {
          const reported = yield* changes.nextBatch();
          if (yield* service.ended()) return;
          if (service.user && !(yield* service.running())) {
            yield* service.serveAgain();
          }
          const replaced = !changes.matches(watchRoots(watched));
          if (replaced) {
            changes.close();
            changes = yield* openChanges(watched);
          }
          if (!replaced) {
            if (reported.size === 0) continue;
            let anyRelevant = false;
            for (const changedPath of reported) {
              if (watched.relevant(changedPath)) {
                anyRelevant = true;
                break;
              }
            }
            if (!anyRelevant) continue;
            if (!hasOverlap(reported, watched.paths)) {
              const current = yield* watchPaths(source, runtime, roots).pipe(
                Effect.tap((w) => Effect.sync(() => options.onWatchPaths?.(w))),
                Effect.catch((error) => {
                  printRefused(error);
                  return Effect.succeed<Watched | undefined>(undefined);
                }),
              );
              if (current === undefined || !hasOverlap(reported, current.paths)) {
                continue;
              }
            }
          }

          service.refused = false;
          const workerChanged = yield* Effect.try({
            try: () => readWorker(runtime) !== loaded,
            catch: toPreviewError,
          }).pipe(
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
          if (rebuilt === undefined) continue;
          if (!changes.matches(watchRoots(rebuilt))) {
            changes.close();
            changes = yield* openChanges(rebuilt);
          }
          watched = rebuilt;
          if (service.user && !(yield* service.running())) {
            yield* service.serveAgain();
          }
          if (refreshed && (yield* service.running())) {
            process.stdout.write(`Updated ${fileStem(source)}\n`);
          }
        }
      }).pipe(
        Effect.ensuring(
          Effect.gen(function* () {
            changes?.close();
            if (service !== undefined) {
              yield* service.stop();
            }
          }),
        ),
      );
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
): Effect.Effect<void, PreviewFailure, PreviewServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileLock = yield* FileLock;
      const lease = yield* fileLock
        .takeLease(previewLease(pageDir))
        .pipe(Effect.mapError(toPreviewError));
      if (Option.isNone(lease)) {
        return yield* new PreviewError({
          message: `another preview is serving ${pageDir}; stop that process, or choose another --slot`,
        });
      }
      if (!user) {
        yield* discardPreview(pageDir);
      }
      yield* servePreview(source, pageDir, launcher, runtime, user, options);
    }),
  );

// --- Run directories, export, and `--base` paired-arm serving ---

const runDirectory = (parent: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    mkdirSync(parent, { recursive: true });
    const now = yield* DateTime.now;
    const parts = DateTime.toParts(now);
    const pad = (n: number): string => String(n).padStart(2, "0");
    const stamp = `${parts.year}${pad(parts.month)}${pad(parts.day)}-${pad(parts.hour)}${pad(parts.minute)}${pad(parts.second)}`;
    return mkdtempSync(path.join(parent, `run-${stamp}-`));
  });

/** Export `source` as one offline HTML file under `<tmpRoot>/exports/` and print its path. */
export const exportPreview = (
  runtime: string,
  launcher: string,
  source: string,
  slot: string | undefined,
  tmpRoot: string = path.join(REPO_ROOT, ".tmp"),
): Effect.Effect<string, PreviewFailure, PreviewServices> =>
  Effect.gen(function* () {
    const leafRunner: LeafRunner = (args, inputText) =>
      runLeaf(launcher, runtime, args, inputText);
    yield* compileTypescript(runtime);
    const outDir = yield* runDirectory(path.join(tmpRoot, "exports"));
    const staging = mkdtempSync(path.join(tmpRoot, "preview-export-"));
    try {
      const pageDir = path.join(staging, "page");
      const fixture = yield* readFixture(source, { runtime, base: runtime });
      const prepared = yield* preparePage(pageDir, fixture, leafRunner);
      const suffix = slot ? `-${slot}` : "";
      const out = path.join(outDir, `example-${fileStem(source)}${suffix}.html`);
      yield* leafRunner(["page", "export", pageDir, "-o", out]);
      const resolved = safeRealPath(out);
      process.stdout.write(
        `${preparationNote(source, prepared.dataSources, prepared.versions)}\n\n${resolved}\n`,
      );
      return resolved;
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  });

const scrubbedChildEnv = (): NodeJS.ProcessEnv => {
  const identityVars = new Set<string>(HARNESS_IDENTITY_ENV_VARS);
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || identityVars.has(key)) continue;
    env[key] = value;
  }
  return env;
};

const extractCommittedArm = (ref: string, scratch: string): string => {
  const armsDir = path.join(scratch, "arms");
  mkdirSync(armsDir, { recursive: true });
  const dest = mkdtempSync(path.join(armsDir, "arm-"));
  // Run `--worktree-attributes` with the empty `dest` as cwd so `.gitattributes`'s
  // `export-ignore` on `/dev/**` does not strip the arm's developer tooling.
  const gitDirRes = spawnSync(
    "git",
    ["-C", REPO_ROOT, "rev-parse", "--absolute-git-dir"],
    { encoding: "utf8" },
  );
  if (gitDirRes.status !== 0) {
    throw new Error(
      `git rev-parse --absolute-git-dir failed: ${gitDirRes.stderr ?? ""}`.trim(),
    );
  }
  const gitDir = (gitDirRes.stdout ?? "").trim();
  const archive = spawnSync(
    "git",
    [`--git-dir=${gitDir}`, "archive", "--worktree-attributes", ref],
    { cwd: dest, maxBuffer: 512 * 1024 * 1024 },
  );
  if (archive.status !== 0) {
    throw new Error(
      `git archive ${ref} failed: ${archive.stderr?.toString("utf8") ?? ""}`.trim(),
    );
  }
  const untar = spawnSync("tar", ["-x", "-C", dest], {
    input: archive.stdout,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (untar.status !== 0) {
    throw new Error(
      `tar extract failed: ${untar.stderr?.toString("utf8") ?? ""}`.trim(),
    );
  }
  // Pre-TS commits run their worker via uv; sync their isolated venv once.
  if (
    !existsSync(path.join(dest, "dev", "ts", "commands", "preview.ts")) &&
    existsSync(path.join(dest, "pyproject.toml")) &&
    existsSync(path.join(dest, "uv.lock"))
  ) {
    const syncEnv: NodeJS.ProcessEnv = { ...process.env };
    delete syncEnv["VIRTUAL_ENV"];
    const sync = spawnSync(
      "uv",
      ["sync", "--project", dest, "--frozen", "--no-dev", "--quiet"],
      { env: syncEnv, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
    );
    if (sync.status !== 0) {
      throw new Error(
        `uv sync for base arm ${ref} exited ${sync.status}: ${sync.stderr ?? ""}`.trim(),
      );
    }
  }
  return dest;
};

export const resolveCommit = (ref: string): string => {
  const res = spawnSync(
    "git",
    ["-C", REPO_ROOT, "rev-parse", "--verify", "-q", `${ref}^{commit}`],
    { encoding: "utf8" },
  );
  if (res.status !== 0) {
    throw new Error(
      `no commit '${ref}'; without REF, put --base after any arguments`,
    );
  }
  return (res.stdout ?? "").trim();
};

/** Serve the base checkout's preview beside this working tree's (`--base`). */
export const serveVersions = (
  source: string,
  base: string,
  authored: boolean,
  user: boolean,
): Effect.Effect<void, PreviewError> =>
  Effect.gen(function* () {
    const resolvedSource = safeRealPath(source);
    const resolvedRoot = safeRealPath(REPO_ROOT);
    const relToRoot = path.relative(resolvedRoot, resolvedSource);
    if (authored && (relToRoot.startsWith("..") || path.isAbsolute(relToRoot))) {
      return yield* new PreviewError({
        message: "--authored needs a source inside this checkout",
      });
    }
    const baseCommit = yield* Effect.try({
      try: () => resolveCommit(base || mergeBase()),
      catch: toPreviewError,
    });
    yield* compileTypescript(REPO_ROOT);
    const dir = yield* runDirectory(path.join(REPO_ROOT, ".tmp", "preview-base"));
    const baseDir = yield* Effect.try({
      try: () => extractCommittedArm(baseCommit, dir),
      catch: toPreviewError,
    });

    const armSourceFor = (
      name: "base" | "head",
    ): Effect.Effect<string, PreviewError> =>
      Effect.gen(function* () {
        if (!(authored && name === "base")) return resolvedSource;
        const own = path.join(baseDir, relToRoot);
        if (!existsSync(own)) yield* refreshComposition(own);
        return own;
      });

    const baseSource = yield* armSourceFor("base");
    const headSource = yield* armSourceFor("head");
    const prefix = `${fileStem(resolvedSource)}-${path.basename(dir)}`;
    const launcher = path.join(REPO_ROOT, "dev", "leaf-dev");

    const specs: ReadonlyArray<{
      readonly name: "base" | "head";
      readonly source: string;
      readonly runtime: string;
    }> = [
      { name: "base", source: baseSource, runtime: baseDir },
      { name: "head", source: headSource, runtime: REPO_ROOT },
    ];

    yield* Effect.callback<void, PreviewError>((resume) => {
      const children: Array<ReturnType<typeof spawn>> = [];
      let finished = false;
      let firstExitCode: number | null = null;
      let remaining = specs.length;

      const terminateAll = (): void => {
        for (const child of children) {
          if (child.exitCode === null && child.signalCode === null) {
            try {
              child.kill("SIGTERM");
            } catch {
              // Already exited.
            }
          }
        }
      };

      const finish = (code: number): void => {
        if (finished) return;
        finished = true;
        if (code !== 0) {
          resume(
            Effect.fail(new PreviewError({ message: `preview exited ${code}` })),
          );
        } else {
          resume(Effect.void);
        }
      };

      const attachPrefixed = (
        name: string,
        stream: NodeJS.ReadableStream | null,
      ): void => {
        if (!stream) return;
        let buf = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => {
          buf += chunk;
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            process.stdout.write(`${name}: ${line.replace(/\r$/, "")}\n`);
          }
        });
        stream.on("end", () => {
          if (buf.length > 0) {
            process.stdout.write(`${name}: ${buf.replace(/\r$/, "")}\n`);
          }
        });
      };

      for (const spec of specs) {
        const args = [
          "preview",
          "--source",
          spec.source,
          "--runtime",
          spec.runtime,
          "--slot",
          `${prefix}-${spec.name}`,
          ...(user ? ["--user"] : []),
        ];
        const child = spawn(launcher, args, {
          stdio: ["ignore", "pipe", "pipe"],
          env: user && spec.name === "base" ? scrubbedChildEnv() : process.env,
        });
        children.push(child);
        attachPrefixed(spec.name, child.stdout);
        attachPrefixed(spec.name, child.stderr);
        child.on("exit", (code, sig) => {
          const exitCode = code ?? (sig ? 128 : 0);
          if (firstExitCode === null) {
            firstExitCode = exitCode;
            // Either arm ending ends the pair.
            terminateAll();
          }
          remaining -= 1;
          if (remaining === 0) {
            finish(firstExitCode);
          }
        });
      }

      return Effect.callback<void>((cleanupDone) => {
        terminateAll();
        if (remaining === 0) {
          cleanupDone(Effect.void);
          return;
        }
        let left = remaining;
        for (const child of children) {
          if (child.exitCode !== null || child.signalCode !== null) continue;
          child.once("exit", () => {
            left -= 1;
            if (left <= 0) cleanupDone(Effect.void);
          });
        }
      });
    });
  });

/** Export `LiveServingLayer` re-use check helper for tests that need serving services. */
export const PreviewServingLayer = LiveServingLayer.pipe(
  Layer.provideMerge(BunServices.layer),
);
