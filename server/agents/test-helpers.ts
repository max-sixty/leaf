/**
 * Canonical Effect test layer factory and shared agent/serving fixtures under `server/`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Redacted,
  Schedule,
  Scope,
  Sink,
  Stream,
} from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { LiveLayer } from "../live-layer";
import { FileLock } from "../platform/file-lock";
import { writeJsonFile } from "../platform/fs-test-helpers";
import { writeLeaseFd } from "../platform/fs-ops";
import {
  Leases,
  type LeaseContent,
  type LeasesService,
  SERVER_LOCK,
} from "../platform/leases";
import { ProcessInfo, type ProcessAncestor } from "../platform/process-info";
import { readEnv } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { appendEvent } from "../records/test-helpers";
import { ConnectionHttpClient } from "../serving/connections";
import { PageServices, type ServiceRecord } from "../serving/service-record";
import { WakeNotifier } from "../serving/services";
import { type PayloadProvenance, installProvenance } from "../source/layer";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims, type ClaimsService } from "./claims";
import { Completions } from "./completions";
import { Delivery, type DeliveryService } from "./delivery";
import { Harnesses, type HarnessesService } from "./harnesses/index";
import type { HarnessName, HookHarnessName, NudgeOptions } from "./harnesses/types";
import { HookTransport, type HookTransportService } from "./hook-transport";
import { Hooks } from "./hooks";
import { Inference } from "./inference/index";
import { Presence, type PresenceService } from "./presence";
import { Reconnect } from "./reconnect";
import {
  LIFECYCLE_SUFFIX,
  type LiveTurn,
  type PageClaim,
  SESSION_LIFECYCLE,
  type SessionOwner,
} from "./schemas";
import { ServerControl } from "./server-control";
import { SessionContextLayer } from "./session-context";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { ThreadTitles } from "./thread-titles";
import { Wake, type WakeService } from "./wake";
import { IDLE_LOOK_INTERVAL } from "../serving/page-inputs";
import { REVIVAL_CHECK_INTERVAL } from "./watch";

export type Obj = Record<string, unknown>;
export type TestEnv = Readonly<Record<string, string | undefined>>;
/** PID above macOS `PID_MAX` (99999) and Linux `PID_MAX_LIMIT` (4194304). */
export const DEAD_PID = 999_999_999;
export type HarnessKind =
  | "claude-code"
  | "pi"
  | "codex"
  | "antigravity"
  | "t3-code"
  | "none";

const wrapLayer = <I, S, E, R>(
  service: Context.Key<I, S>,
  base: Layer.Layer<I, E, R>,
  wrap?: (real: S) => S,
): Layer.Layer<I, E, R> =>
  wrap
    ? Layer.effect(service, Effect.map(service, wrap)).pipe(Layer.provide(base))
    : base;

const deadHttpClient = HttpClient.make((request) =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({
        request,
        cause: new Error("unreachable"),
      }),
    }),
  ),
);

/** Default test `HttpClient` that fails every request immediately without network I/O. */
export const DeadHttpLayer: Layer.Layer<HttpClient.HttpClient> = Layer.succeed(
  HttpClient.HttpClient,
  deadHttpClient,
);

const DeadConnectionHttpLayer: Layer.Layer<ConnectionHttpClient> = Layer.succeed(
  ConnectionHttpClient,
  deadHttpClient,
);

/** Default test `ServerControl` that never spawns detached page servers. */
export const NoopServerControlLayer: Layer.Layer<ServerControl> = Layer.succeed(
  ServerControl,
  ServerControl.of({
    revive: () => Effect.undefined,
    moveServer: () => Effect.void,
  }),
);

export type ServerControlLayer = Layer.Layer<
  ServerControl,
  never,
  | FileSystem.FileSystem
  | Path.Path
  | PageServices
  | Claims
  | ChildProcessSpawner.ChildProcessSpawner
>;

export interface AgentTestLayerOptions {
  readonly fs?: Layer.Layer<FileSystem.FileSystem> | undefined;
  readonly wrapFs?:
    | ((real: FileSystem.FileSystem) => FileSystem.FileSystem)
    | undefined;
  readonly spawner?: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner> | undefined;
  readonly http?: Layer.Layer<HttpClient.HttpClient> | undefined;
  readonly proc?: Layer.Layer<ProcessInfo> | undefined;
  readonly wrapProc?:
    | ((real: ProcessInfo["Service"]) => ProcessInfo["Service"])
    | undefined;
  readonly wrapFileLock?:
    | ((real: FileLock["Service"]) => FileLock["Service"])
    | undefined;
  readonly wrapLeases?: ((real: LeasesService) => LeasesService) | undefined;
  readonly wrapHarnesses?: ((real: HarnessesService) => HarnessesService) | undefined;
  readonly wrapClaims?:
    | ((real: ClaimsService, sessions: Sessions["Service"]) => ClaimsService)
    | undefined;
  readonly serverControl?: ServerControlLayer | undefined;
  readonly wrapPresence?: ((real: PresenceService) => PresenceService) | undefined;
  readonly wrapDelivery?: ((real: DeliveryService) => DeliveryService) | undefined;
  readonly wrapWake?: ((real: WakeService) => WakeService) | undefined;
  readonly wrapHookTransport?:
    | ((real: HookTransportService) => HookTransportService)
    | undefined;
}

export interface HarnessOverrides {
  readonly nudge?:
    | ((line: () => string, options: NudgeOptions) => Effect.Effect<boolean>)
    | undefined;
  readonly liveTurn?: (() => Effect.Effect<LiveTurn | null>) | undefined;
  readonly inputReaches?: (() => Effect.Effect<boolean>) | undefined;
  readonly processRuns?: (() => Effect.Effect<boolean>) | undefined;
}

/** Build a `wrapHarnesses` override from the common harness test stubs. */
export const harnessOverrides =
  (overrides: HarnessOverrides) =>
  (real: HarnessesService): HarnessesService =>
    Harnesses.of({
      ...real,
      ...(overrides.nudge
        ? { nudge: (_h, line, opts) => overrides.nudge!(line, opts) }
        : {}),
      ...(overrides.liveTurn ? { liveTurn: () => overrides.liveTurn!() } : {}),
      ...(overrides.inputReaches
        ? { inputReaches: () => overrides.inputReaches!() }
        : {}),
      ...(overrides.processRuns ? { processRuns: () => overrides.processRuns!() } : {}),
    });

/**
 * Composable full-agent test `Layer` defaulting `HttpClient` to `DeadHttpLayer`
 * and `ServerControl` to `NoopServerControlLayer`, with per-service overrides
 * and without `ServingRuntime` so tests never hash browser assets unless added.
 */
export const makeAgentTestLayer = (env: TestEnv, opts: AgentTestLayerOptions = {}) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const fsLayer = opts.fs
    ? opts.fs
    : opts.wrapFs
      ? Layer.effect(
          FileSystem.FileSystem,
          Effect.map(FileSystem.FileSystem, opts.wrapFs),
        ).pipe(Layer.provide(BunServices.layer))
      : undefined;
  const withFs = fsLayer ? Layer.merge(BunServices.layer, fsLayer) : BunServices.layer;
  const plat = opts.spawner ? Layer.merge(withFs, opts.spawner) : withFs;

  const baseProc =
    opts.proc ?? Layer.orDie(ProcessInfo.layer.pipe(Layer.provide(plat)));
  const proc = wrapLayer(ProcessInfo, baseProc, opts.wrapProc);
  const fileLock = wrapLayer(FileLock, Layer.orDie(FileLock.layer), opts.wrapFileLock);

  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    fileLock,
    proc,
    RevisionCache.layer,
    opts.http ?? DeadHttpLayer,
    DeadConnectionHttpLayer,
    envLayer,
  ).pipe(Layer.provideMerge(plat));

  const base = Layer.mergeAll(
    wrapLayer(Leases, Leases.layerNoDeps, opts.wrapLeases),
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));

  const harnesses = wrapLayer(Harnesses, Harnesses.layer, opts.wrapHarnesses).pipe(
    Layer.provideMerge(base),
  );

  const claims = opts.wrapClaims
    ? Layer.effect(
        Claims,
        Effect.gen(function* () {
          return opts.wrapClaims!(yield* Claims, yield* Sessions);
        }),
      ).pipe(Layer.provide(Claims.layer))
    : Claims.layer;

  const claimsEtc = Layer.mergeAll(claims, SandboxBridge.layer, Completions.layer).pipe(
    Layer.provideMerge(harnesses),
  );

  const withControl = (opts.serverControl ?? NoopServerControlLayer).pipe(
    Layer.provideMerge(claimsEtc),
  );

  const presenceAndInference = Layer.mergeAll(
    wrapLayer(Presence, Presence.layer, opts.wrapPresence),
    Inference.layer,
    SessionContextLayer,
  ).pipe(Layer.provideMerge(withControl));

  const delivery = wrapLayer(Delivery, Delivery.layer, opts.wrapDelivery).pipe(
    Layer.provideMerge(presenceAndInference),
  );

  const hooksLayer = Hooks.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        wrapLayer(Wake, Wake.layer.pipe(Layer.provide(Thread.layer)), opts.wrapWake),
        Thread.layer,
        ThreadTitles.layer,
        Reconnect.layer,
        wrapLayer(HookTransport, HookTransport.layer, opts.wrapHookTransport),
      ).pipe(Layer.provideMerge(delivery)),
    ),
  );

  // `WakeNotifier.liveLayer` delegates wakes to `Wake` without spawning title
  // generators when tests exercise `acceptEvent`; `ThreadTitles` itself stays live.
  const wakeNotifierLayer = WakeNotifier.liveLayer.pipe(
    Layer.provide(
      Layer.mock(ThreadTitles)({
        namePageMessage: () => Effect.void,
        titleUntitledThreads: () => Effect.succeed(false),
        generatorForHarness: () => () => Effect.die("no thread titles here"),
      }),
    ),
  );

  return wakeNotifierLayer.pipe(Layer.provideMerge(hooksLayer));
};

export type AgentTestServices = Layer.Success<ReturnType<typeof makeAgentTestLayer>>;

/** Fast `LiveLayer` bound to an isolated environment map (real HTTP and ServerControl). */
export const makeFastLayer = (env: TestEnv) =>
  LiveLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

export const envFor = (
  kind: HarnessKind,
  stateHome: string,
  sid?: string,
  extra: TestEnv = {},
): Record<string, string | undefined> => ({
  XDG_STATE_HOME: stateHome,
  CLAUDE_CODE_SESSION_ID: kind === "claude-code" ? sid : undefined,
  CLAUDE_PID: kind === "claude-code" && sid ? String(process.pid) : undefined,
  PI_SESSION_ID: kind === "pi" ? sid : undefined,
  LEAF_PI_PID: kind === "pi" && sid ? String(process.pid) : undefined,
  LEAF_SESSION_ID: kind === "codex" ? sid : undefined,
  CODEX_THREAD_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: kind === "antigravity" ? sid : undefined,
  T3CODE_THREAD_ID: kind === "t3-code" ? sid : undefined,
  ...extra,
});

export interface TestWorkspace {
  readonly dir: string;
  readonly stateHome: string;
  readonly env: Record<string, string | undefined>;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly at: (rel: string) => string;
}

/**
 * Canonical per-test workspace service provided by `testWorkspaceLayer` /
 * `agentWorkspaceLayer` under `@effect/vitest`'s `it.layer(..., { buildPerTest: true })`.
 */
export class Workspace extends Context.Service<Workspace, TestWorkspace>()(
  "leaf/test/Workspace",
) {}

export interface TestWorkspaceOptions {
  readonly prefix?: string | undefined;
  readonly harness?: HarnessKind | undefined;
  readonly sid?: string | undefined;
  readonly extraEnv?:
    | ((dir: string, path: Path.Path) => Record<string, string | undefined>)
    | undefined;
}

/** Per-test isolated temp workspace (`Workspace` + `BunServices`), canonicalized via `realPath`. */
export const testWorkspaceLayer = (
  options?: TestWorkspaceOptions,
): Layer.Layer<Workspace | BunServices.BunServices> =>
  Layer.effect(
    Workspace,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: options?.prefix ?? "leaf-test-" }),
      );
      const stateHome = path.join(dir, "state");
      yield* fs.makeDirectory(stateHome, { recursive: true });
      const hostPath = yield* readEnv("PATH");
      const env = envFor(options?.harness ?? "none", stateHome, options?.sid, {
        ...(hostPath !== undefined ? { PATH: hostPath } : {}),
        ...options?.extraEnv?.(dir, path),
      });
      return { dir, stateHome, env, fs, path, at: (rel) => path.join(dir, rel) };
    }),
  ).pipe(Layer.provideMerge(BunServices.layer), Layer.orDie);

/** Compose a `Workspace`-parameterized `Layer` over `testWorkspaceLayer`. */
export const workspaceLayer = <A, E>(
  build: (ws: TestWorkspace) => Layer.Layer<A, E>,
  options?: TestWorkspaceOptions,
): Layer.Layer<Workspace | A> =>
  Layer.unwrap(Effect.map(Workspace, build)).pipe(
    Layer.provideMerge(testWorkspaceLayer(options)),
    Layer.orDie,
  );

/** Per-test `Workspace` + full `AgentTestServices` bound to `ws.env`. */
export const agentWorkspaceLayer = (
  options?: TestWorkspaceOptions & {
    readonly agentOpts?: AgentTestLayerOptions;
  },
): Layer.Layer<Workspace | AgentTestServices> =>
  workspaceLayer((ws) => makeAgentTestLayer(ws.env, options?.agentOpts), options);

/** Wait until `TestClock` has a sleep scheduled at `targetMillis`. */
export const waitForTestClockSleep = (targetMillis: number) =>
  TestClock.testClockWith((clock) =>
    TestClock.withLive(
      Effect.sync(() =>
        clock.stateUnsafe().sleeps.some(([wakeAt]) => wakeAt === targetMillis),
      ).pipe(
        Effect.filterOrFail(
          (scheduled) => scheduled,
          () => "not-scheduled" as const,
        ),
        Effect.retry(Schedule.spaced("5 millis")),
      ),
    ),
  );

/** Override the ambient `ConfigProvider` for one effect without rebuilding service layers. */
export const withEnv = (env: TestEnv) =>
  Effect.provideService(
    ConfigProvider.ConfigProvider,
    ConfigProvider.fromEnvRecord(env),
  );

export interface MockCommandResult {
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
}

const mockTextEncoder = new TextEncoder();

/** In-memory `ChildProcessSpawner` stub; when `real` is given, passes `git` through to it. */
export const makeMockSpawner = (
  handler: (
    command: string,
    args: ReadonlyArray<string>,
    cwd: string | undefined,
  ) => MockCommandResult | Effect.Effect<MockCommandResult>,
  real?: ChildProcessSpawner.ChildProcessSpawner["Service"],
): ChildProcessSpawner.ChildProcessSpawner["Service"] =>
  ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command)) {
      return Effect.die("unexpected non-standard command in mock spawner");
    }
    if (real !== undefined && command.command === "git") {
      return real.spawn(command);
    }
    const strArgs = command.args.map((a) =>
      typeof a === "string" ? a : Redacted.value(a),
    );
    const res = handler(command.command, strArgs, command.options.cwd);
    return (Effect.isEffect(res) ? res : Effect.succeed(res)).pipe(
      Effect.map(({ exitCode = 0, stdout = "", stderr = "" }) => {
        const code = ChildProcessSpawner.ExitCode(exitCode);
        const outStream =
          stdout.length > 0
            ? Stream.make(mockTextEncoder.encode(stdout))
            : Stream.empty;
        const errStream =
          stderr.length > 0
            ? Stream.make(mockTextEncoder.encode(stderr))
            : Stream.empty;
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(process.pid),
          exitCode: Effect.succeed(code),
          exitStatus: Effect.succeed({ _tag: "Exited", code }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: outStream,
          stderr: errStream,
          all: Stream.merge(outStream, errStream),
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
  });

/** `Layer` providing `makeMockSpawner(handler)` as `ChildProcessSpawner`. */
export const mockSpawnerLayer = (
  handler: Parameters<typeof makeMockSpawner>[0],
): Layer.Layer<ChildProcessSpawner.ChildProcessSpawner> =>
  Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, makeMockSpawner(handler));

/**
 * Fork `watch` (`cmdWait` / `watchBetweenTurns`) and wait until its first pass
 * parks in `feed.awaitChange`, telling `onPark` how long it rests there.
 */
export const forkWatchUntilParked = <A, E, R>(
  watch: Effect.Effect<A, E, R>,
  onPark: (rest: Duration.Duration) => void = () => {},
) =>
  Effect.gen(function* () {
    const parked = yield* Deferred.make<Duration.Duration>();
    const fiber = yield* watch.pipe(
      Effect.updateService(Clock.Clock, (clock) =>
        Object.assign(Object.create(clock) as Clock.Clock, {
          sleep: (duration: Duration.Duration) =>
            (Duration.equals(duration, REVIVAL_CHECK_INTERVAL) ||
            Duration.equals(duration, IDLE_LOOK_INTERVAL)
              ? Deferred.succeed(parked, duration)
              : Effect.void
            ).pipe(Effect.andThen(clock.sleep(duration))),
        }),
      ),
      Effect.forkChild,
    );
    onPark(
      yield* Effect.raceFirst(
        Deferred.await(parked),
        Fiber.join(fiber).pipe(
          Effect.andThen(Effect.die("watch exited before parking")),
        ),
      ),
    );
    return fiber;
  });

export const withDir = <A, E, R>(
  prefix: string,
  fn: (dir: string, fs: FileSystem.FileSystem, p: Path.Path) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const [fs, p] = [yield* FileSystem.FileSystem, yield* Path.Path];
    return yield* fn(yield* fs.makeTempDirectoryScoped({ prefix }), fs, p);
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

/** Run an Effect test inside a fresh temp dir with a full agent test layer. */
export const withAgentEnv = <A, E>(
  options: {
    readonly prefix: string;
    readonly harness?: HarnessKind;
    readonly sid?: string;
    readonly extraEnv?: (
      dir: string,
      path: Path.Path,
    ) => Record<string, string | undefined>;
    readonly clock?: string | number;
    readonly harnessOverrides?: HarnessOverrides;
    readonly wrapFileLock?: AgentTestLayerOptions["wrapFileLock"];
  },
  body: (ws: TestWorkspace) => Effect.Effect<A, E, AgentTestServices | Scope.Scope>,
) =>
  Effect.gen(function* () {
    if (options.clock !== undefined) {
      yield* TestClock.setTime(
        typeof options.clock === "number"
          ? options.clock
          : DateTime.toEpochMillis(DateTime.makeUnsafe(options.clock)),
      );
    }
    return yield* body(yield* Workspace);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      agentWorkspaceLayer({
        prefix: options.prefix,
        harness: options.harness ?? "claude-code",
        sid: options.sid,
        extraEnv: options.extraEnv,
        agentOpts: {
          wrapFileLock: options.wrapFileLock,
          wrapHarnesses:
            options.harnessOverrides && harnessOverrides(options.harnessOverrides),
        },
      }),
    ),
  );

/** Assert every key in `expected` deep-equals the matching property on `actual`. */
export const expectFields = <T extends object>(
  actual: T,
  expected: Partial<Record<keyof T, unknown>>,
): void => {
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(expected)) {
    picked[key] = (actual as Record<string, unknown>)[key];
  }
  assert.deepStrictEqual(picked, expected);
};

/** Write a page's `layer.json` at `protocol` (default `KERNEL_PROTOCOL`). */
export const writeLayer = (pageDir: string, protocol = KERNEL_PROTOCOL) =>
  Path.Path.use((p) =>
    writeJsonFile(p.join(pageDir, "layer.json"), {
      format: `leaf-layer/${protocol}`,
      packages: ["default"],
    }),
  );

/** Extract `hookSpecificOutput.additionalContext` from hook JSON output. */
export const hookContext = (stdout: string): string =>
  (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;

/** Create an unactivated page directory with `events.jsonl`, `layer.json`, and `index.html`. */
export const createPage = Effect.fnUntraced(function* (
  parentDir: string,
  html = "<!doctype html><html><head><title>Hooks</title></head><body><p>Hello</p></body></html>",
  name = "page",
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = yield* canonicalPath(pathService.join(parentDir, name));
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, "layer.json"),
    JSON.stringify({
      format: `leaf-layer/${KERNEL_PROTOCOL}`,
      packages: ["default"],
    }),
  );
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
  return pageDir;
});

/** Create and activate a page directory at `pageDirRaw`. */
export const initPage = Effect.fnUntraced(function* (
  pageDirRaw: string,
  html = "<!doctype html><html><head><title>Page</title></head><body><main><p>Hello</p></main></body></html>",
) {
  const path = yield* Path.Path;
  const pageDir = yield* createPage(
    path.dirname(pageDirRaw),
    html,
    path.basename(pageDirRaw),
  );
  yield* withActivatedPage(pageDir, () => Effect.void);
  return pageDir;
});

/** Build a `PageClaim` record for tests that construct or publish claims directly. */
export const claimOf = (
  page: string,
  id: string,
  generation: string,
  cwd: string,
  ts: DateTime.Utc,
  acquisition = `acq-${id}`,
): PageClaim => ({
  page,
  ts,
  id,
  generation,
  acquisition,
  harness: "claude-code",
  agent: "Claude",
  cwd,
});

/** The owner of a session of `harness` that `pid` runs in a terminal. */
const terminalOwner = (harness: HarnessName, pid: number): SessionOwner => ({
  kind: harness === "claude-code" ? "conversation" : "pid",
  pid,
});

/** Claim `dir` for the session `id`, and give the page's canonical path. */
export const claimPage = Effect.fnUntraced(function* (
  dir: string,
  id: string,
  harness: HarnessName = "claude-code",
  agent = "Claude",
  owner: SessionOwner = terminalOwner(harness, process.pid),
) {
  const page = yield* canonicalPath(dir);
  yield* claimSession(page, { id, harness, agent, owner });
  return page;
});

/** Claim `pageDir` for the session named by the current environment. */
export const claimFromEnv = Effect.fnUntraced(function* (pageDir: string) {
  const claims = yield* Claims;
  const harness = (yield* (yield* Harnesses).fromEnv)!;
  yield* withActivatedPage(pageDir, () => Effect.void);
  yield* claims.publish(pageDir, yield* claims.prepare(harness, pageDir, pageDir));
});

export const claimSession = Effect.fnUntraced(function* (
  pageDir: string,
  options: {
    readonly id?: string;
    readonly harness?: HarnessName;
    readonly agent?: string;
    readonly pid?: number;
    readonly owner?: SessionOwner;
    readonly cwd?: string;
    readonly job?: string;
    readonly appServerPid?: number;
    readonly acquisition?: string;
    readonly hookSeen?: boolean;
    readonly turnOpened?: DateTime.Utc;
    readonly turnClosed?: DateTime.Utc;
  } = {},
) {
  const claims = yield* Claims;
  const sessions = yield* Sessions;
  const home = yield* StateHome;
  const sid = options.id ?? "s1";
  const harness = options.harness ?? "claude-code";
  const deadPid =
    options.owner === undefined &&
    options.pid !== undefined &&
    options.pid !== process.pid;
  const owner: SessionOwner =
    options.owner ??
    (options.job !== undefined
      ? ({ kind: "job", dir: options.job } as const)
      : options.appServerPid !== undefined
        ? ({ kind: "app-server", pid: options.appServerPid } as const)
        : terminalOwner(harness, process.pid));
  yield* sessions.ensure(sid, owner);
  if (options.hookSeen) {
    yield* sessions.recordHookSeen(sid);
  }
  if (options.turnOpened !== undefined) {
    yield* sessions.advanceTurn(sid, {
      running: false,
      observedAt: options.turnOpened,
    });
    yield* sessions.advanceTurn(sid, { running: true, observedAt: options.turnOpened });
  }
  if (options.turnClosed !== undefined) {
    yield* sessions.advanceTurn(sid, {
      running: false,
      observedAt: options.turnClosed,
    });
  }
  const latest = (yield* sessions.readLifecycle(sid))!;
  const acquisition = options.acquisition ?? `acq-${sid}-${latest.generation}`;
  const agent =
    options.agent ?? (yield* Harnesses).specFor(harness).defaultAgent ?? "Agent";
  const cwd = options.cwd ?? (yield* Path.Path).dirname(pageDir);
  const published = yield* claims.publish(pageDir, {
    ...claimOf(pageDir, sid, latest.generation, cwd, yield* DateTime.now, acquisition),
    harness,
    agent,
  });
  if (deadPid) {
    yield* SESSION_LIFECYCLE.write(home.sessionFile(sid, LIFECYCLE_SUFFIX), {
      ...latest,
      owner: terminalOwner(harness, options.pid!),
    });
  }
  return published;
});

export const writeServiceRecord = (
  pageDir: string,
  port: number,
  overrides?: Partial<ServiceRecord>,
) =>
  PageServices.use((s) =>
    s.writeService(pageDir, {
      host: "127.0.0.1",
      bind: "127.0.0.1",
      port,
      enabled: true,
      lifetime: "session",
      runtime: {},
      serverId: "",
      ...overrides,
    }),
  );

export const fakeServing = Effect.fnUntraced(function* (
  pageDir: string,
  opts?: {
    readonly serverId?: string | undefined;
    readonly port?: number | undefined;
    readonly lifetime?: "session" | "persistent" | undefined;
    readonly runtime?: Readonly<Record<string, unknown>> | undefined;
  },
) {
  const path = yield* Path.Path;
  const fileLock = yield* FileLock;
  const serverId = opts?.serverId ?? "srv";
  const lock = yield* fileLock.acquire(path.join(pageDir, SERVER_LOCK));
  yield* writeLeaseFd(lock.fd, serverId);
  yield* writeServiceRecord(pageDir, opts?.port ?? 8111, {
    lifetime: opts?.lifetime ?? "session",
    runtime: opts?.runtime ?? {},
    serverId,
  });
  return lock;
});

const acquireEarly = <A, E, R>(eff: Effect.Effect<A, E, R | Scope.Scope>) =>
  Effect.gen(function* () {
    const child = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(child, Exit.void));
    const value = yield* eff.pipe(Effect.provideService(Scope.Scope, child));
    return { value, release: Scope.close(child, Exit.void) };
  });

export const holdLease = (leasePath: string, content?: LeaseContent) =>
  acquireEarly(Leases.use((l) => l.takeLease(leasePath, content))).pipe(
    Effect.map(({ value, release }) => {
      if (!Option.isSome(value)) assert.fail(`expected lease ${leasePath}`);
      return { lock: value.value, release };
    }),
  );

export const holdLock = (lockPath: string) =>
  acquireEarly(FileLock.use((l) => l.acquire(lockPath)));

/** Tells when a fiber asks for the lock at the path given to `arm`. */
export const makeSpyFileLock = Effect.gen(function* () {
  const entered = yield* Deferred.make<void>();
  let watched: string | null = null;
  const wrapFileLock = (real: FileLock["Service"]) =>
    FileLock.of({
      ...real,
      withLock: (lockPath, use, opts) =>
        (lockPath === watched
          ? Deferred.succeed(entered, undefined).pipe(Effect.asVoid)
          : Effect.void
        ).pipe(Effect.andThen(real.withLock(lockPath, use, opts))),
    });
  return {
    wrapFileLock,
    entered,
    arm: (lockPath: string | null) => void (watched = lockPath),
  };
});

export const fakeProcLayer = (opts: {
  readonly ancestry: ReadonlyArray<ProcessAncestor>;
  readonly alivePids?: ReadonlySet<number> | undefined;
  readonly argvByPid?: Readonly<Record<number, ReadonlyArray<string>>> | undefined;
}) =>
  Layer.mock(ProcessInfo)({
    pidAlive: (pid) =>
      Effect.succeed(
        opts.alivePids
          ? opts.alivePids.has(pid)
          : pid === process.pid || opts.ancestry.some((e) => e.pid === pid),
      ),
    processInfo: (pid) => {
      const idx = opts.ancestry.findIndex((e) => e.pid === pid);
      return idx === -1
        ? Effect.undefined
        : Effect.succeed({
            ppid: opts.ancestry[idx + 1]?.pid ?? 1,
            name: opts.ancestry[idx]!.name,
          });
    },
    ancestry: () => Effect.succeed(opts.ancestry),
    processArgv: (pid) => Effect.succeed(opts.argvByPid?.[pid]),
  });

export const startItem = Effect.fnUntraced(function* (
  pageDir: string,
  item: string,
  text: string,
  sessionId = "s1",
  agent = "Pi",
) {
  const turn = yield* Sessions.use((s) => s.actingTurn(sessionId));
  return yield* appendEvent(pageDir, {
    kind: "task_status",
    author: "agent",
    agent,
    session: sessionId,
    ...(turn !== null ? { turn } : {}),
    item,
    state: "running",
    detail: text,
  });
});

export const hookLines = (
  harness: HookHarnessName,
  event: string,
  sid: string,
  extra?: Readonly<Record<string, unknown>>,
) =>
  Effect.gen(function* () {
    const out: Array<string> = [];
    yield* Hooks.use((h) =>
      h.cmdHook(
        harness,
        { hook_event_name: event, session_id: sid, ...extra },
        { emit: (line) => Effect.sync(() => void out.push(line)) },
      ),
    );
    return out;
  });

export const hook = (
  harness: HookHarnessName,
  event: string,
  sid: string,
  extra?: Readonly<Record<string, unknown>>,
) =>
  hookLines(harness, event, sid, extra).pipe(Effect.map((lines) => lines.join("\n")));

/** Wait for `read` to answer something, however long that takes. */
export const eventually = <A, E, R>(read: Effect.Effect<A | undefined, E, R>) =>
  read.pipe(
    Effect.repeat({
      until: (value) => value !== undefined,
      schedule: Schedule.spaced("25 millis"),
    }),
    Effect.map((value) => value as A),
  );

/** The pid a process writes to `pidPath`, once it is there: the file exists before its
 *  content does. */
export const waitForPidFile = Effect.fn("test.waitForPidFile")(function* (
  pidPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  return yield* eventually(
    fs.readFileString(pidPath).pipe(
      Effect.map((text) => Number.parseInt(text.trim(), 10) || undefined),
      Effect.orElseSucceed(() => undefined),
    ),
  );
});

/** Wait for the process to end. */
export const waitUntilDead = Effect.fn("test.waitUntilDead")(function* (pid: number) {
  const proc = yield* ProcessInfo;
  yield* eventually(
    proc.pidAlive(pid).pipe(Effect.map((alive) => (alive ? undefined : true))),
  );
});

let checkoutProvenancePromise: Promise<PayloadProvenance> | undefined;

/** Checkout provenance read once per test worker process so fixtures avoid repeated `git` spawns. */
export const checkoutProvenance: Effect.Effect<PayloadProvenance> = Effect.promise(
  () =>
    (checkoutProvenancePromise ??= Effect.runPromise(
      installProvenance({ includePath: true }).pipe(Effect.provide(BunServices.layer)),
    )),
);

/** Reserve and immediately release an ephemeral loopback TCP port. */
export const freeLoopbackPort = (): number => {
  const probe = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const port = probe.port!;
  void probe.stop(true);
  return port;
};
