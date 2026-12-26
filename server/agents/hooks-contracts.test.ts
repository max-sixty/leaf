import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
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
  Scope,
} from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { cmdClaim, cmdClose, cmdRelease, startPage } from "../pages/hosting";
import { cmdPackageInstall } from "../pages/packages";
import { renewLayer } from "../pages/renewal";
import { cmdInit } from "../pages/vendoring";
import { cmdTaskCreate, cmdTaskStatus } from "../commands/task";
import { runMainCli } from "../commands/cli-test-helpers";
import { FileLock, LockTimeoutError } from "../platform/file-lock";
import { Leases, SERVER_LOCK, type LeasesService } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import { writeRefusal } from "../records/admission";
import {
  acknowledged,
  readEvents,
  unacknowledged,
  type EventRecord,
} from "../records/events";
import { readObservations } from "../records/observations";
import { cmdStamp } from "../records/stamping";
import { answerRef } from "../records/tasks-workflows";
import { withPageTransaction } from "../records/transaction";
import { openWatchFeed } from "../serving/page-inputs";
import { makeLivePageSource } from "../serving/page-source";
import { ServingRuntime } from "../serving/runtime";
import { PageServices, PREVIEW, PREVIEW_FILE } from "../serving/service-record";
import { LAYER_FILE, readLayerRecord, writeLayerRecord } from "../source/layer";
import { latestRevision, RevisionCache } from "../source/revisions";
import {
  canonicalPath,
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  PACKAGES_DIR,
  pluginRoot,
  REVISIONS_DIR,
} from "../storage/files";
import { LoadedCopyLayer } from "../storage/loaded-copy";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";
import { queuedAgentLines } from "./agent-queue";
import { SandboxBridge } from "./bridge";
import { Claims, type ClaimsService } from "./claims";
import { waitingDelivery } from "./codex";
import { Completions } from "./completions";
import {
  Delivery,
  inlineContext,
  inlineDelivery,
  pointedDeliveryId,
  readJsonBlock,
  selectPickups,
  type DeliveryService,
} from "./delivery";
import { CLAUDE_CODE_SPEC } from "./harnesses/claude-code";
import {
  fitsHookContext,
  Harnesses,
  type HarnessInstance,
  type HarnessesService,
} from "./harnesses/index";
import type { EnvironmentHarnessName, HookPayload } from "./harnesses/types";
import { HookTransport, type HookTransportService } from "./hook-transport";
import { Hooks } from "./hooks";
import { Presence, type PresenceService } from "./presence";
import { Reconnect } from "./reconnect";
import { PAGE_CLAIM, type LiveTurn, type SessionLifecycle } from "./schemas";
import { ServerControl } from "./server-control";
import { cmdSessionSet } from "./session-changes";
import { isTurnClosed, Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake, type WakeService } from "./wake";
import { cmdWait } from "./watch";

const PAGE_HTML =
  '<!doctype html><html lang="en"><head><title>Hooks</title></head><body><main><section id="sec"><h1>Plan</h1><p>Content</p></section></main></body></html>';

const VERDICT_FIXTURE = "tests/fixtures/packages/verdict";

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

const NoopServerControlLayer = Layer.succeed(
  ServerControl,
  ServerControl.of({ revive: () => Effect.undefined, moveServer: () => Effect.void }),
);

interface ContextRecord {
  readonly dropped: Set<string>;
}

interface ContractLayerOptions {
  readonly interactive?: boolean;
  /** Default true: emulate Claude Code transcript confirming non-dropped pickups. */
  readonly contextRecord?: ContextRecord | false;
  readonly enteredContext?: (
    harness: HarnessInstance,
    payload: HookPayload,
    marker: string,
  ) => Effect.Effect<ReadonlyArray<string>>;
  readonly liveTurn?: () => LiveTurn | null;
  readonly nudge?: (line: string) => boolean;
  readonly processRuns?: () => boolean;
  readonly wrapFileLock?: (real: FileLock["Service"]) => FileLock["Service"];
  readonly wrapLeases?: (real: LeasesService) => LeasesService;
  readonly wrapClaims?: (real: ClaimsService) => ClaimsService;
  readonly wrapPresence?: (real: PresenceService) => PresenceService;
  readonly wrapDelivery?: (real: DeliveryService) => DeliveryService;
  readonly wrapWake?: (real: WakeService) => WakeService;
  readonly wrapHookTransport?: (real: HookTransportService) => HookTransportService;
}

type EnvMap = Record<string, string | undefined>;
type LayerOpts = ContractLayerOptions & {
  readonly session?: string;
  readonly extra?: EnvMap;
};

const EMPTY_ENV: EnvMap = {
  CLAUDE_CODE_SESSION_ID: undefined,
  CLAUDE_PID: undefined,
  LEAF_DELIVERS: undefined,
  PI_SESSION_ID: undefined,
  LEAF_PI_PID: undefined,
  LEAF_PI_WATCH: undefined,
  CODEX_THREAD_ID: undefined,
  LEAF_SESSION_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
};

const claudeEnv = (stateHome: string, session = "s1", extra: EnvMap = {}): EnvMap => ({
  ...EMPTY_ENV,
  XDG_STATE_HOME: stateHome,
  CLAUDE_CODE_SESSION_ID: session,
  CLAUDE_PID: String(process.pid),
  LEAF_DELIVERS: String(process.pid),
  ...extra,
});

const piEnv = (stateHome: string, session = "s1", extra: EnvMap = {}): EnvMap => ({
  ...EMPTY_ENV,
  XDG_STATE_HOME: stateHome,
  PI_SESSION_ID: session,
  LEAF_PI_PID: String(process.pid),
  ...extra,
});

const bareEnv = (stateHome: string, extra: EnvMap = {}): EnvMap => ({
  ...EMPTY_ENV,
  XDG_STATE_HOME: stateHome,
  ...extra,
});

const wrapService = <I, S, E, R>(
  service: Context.Key<I, S>,
  base: Layer.Layer<I, E, R>,
  wrap?: (real: S) => S,
): Layer.Layer<I, E, R> =>
  wrap
    ? Layer.effect(service, Effect.map(service, wrap)).pipe(Layer.provide(base))
    : base;

const makeContractLayer = (env: EnvMap, options: ContractLayerOptions = {}) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const fileLockLayer = wrapService(
    FileLock,
    Layer.orDie(FileLock.layer),
    options.wrapFileLock,
  );
  const processInfoLayer = options.interactive
    ? wrapService(ProcessInfo, ProcessInfo.layer, (real) =>
        ProcessInfo.of({
          ...real,
          processArgv: (pid) =>
            pid === process.pid ? Effect.succeed(["claude"]) : real.processArgv(pid),
        }),
      )
    : ProcessInfo.layer;
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    fileLockLayer,
    processInfoLayer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    wrapService(Leases, Leases.layerNoDeps, options.wrapLeases),
    NoopServerControlLayer,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const record =
    options.contextRecord === false
      ? undefined
      : (options.contextRecord ?? { dropped: new Set<string>() });

  const harnessesLayer = Layer.effect(
    Harnesses,
    Effect.gen(function* () {
      const real = yield* Harnesses;
      const fs = yield* FileSystem.FileSystem;
      const p = yield* Path.Path;
      const home = yield* StateHome;
      const withFsPath = Effect.provideContext(
        yield* Effect.context<FileSystem.FileSystem | Path.Path>(),
      );
      const defaultEntered = (
        harness: HarnessInstance,
      ): Effect.Effect<ReadonlyArray<string>> =>
        Effect.gen(function* () {
          if (record === undefined) return [];
          const links = yield* fs
            .readDirectory(home.sessionClaims(harness.session))
            .pipe(Effect.orElseSucceed(() => [] as Array<string>));
          const contexts: Array<string> = [];
          for (const name of links) {
            const target = yield* fs
              .readLink(p.join(home.sessionClaims(harness.session), name))
              .pipe(Effect.orElseSucceed(() => undefined));
            if (target === undefined) continue;
            const pageDir = yield* withFsPath(canonicalPath(target)).pipe(
              Effect.orElseSucceed(() => target),
            );
            const events = yield* withFsPath(readEvents(pageDir)).pipe(
              Effect.orElseSucceed((): ReadonlyArray<EventRecord> => []),
            );
            const ids: Array<string> = [];
            for (const pickup of selectPickups(events, { phase: "opened" })) {
              if (pickup["session"] !== harness.session) continue;
              const turn =
                typeof pickup["turn"] === "string" ? pickup["turn"] : undefined;
              if (turn !== undefined && record.dropped.has(turn)) continue;
              for (const id of Array.isArray(pickup["events"])
                ? pickup["events"]
                : []) {
                if (typeof id === "string" && !ids.includes(id)) ids.push(id);
              }
            }
            if (ids.length > 0) {
              contexts.push(
                inlineContext({
                  id: "0".repeat(16),
                  batches: [{ page: pageDir, events: ids.map((id) => ({ id })) }],
                }),
              );
            }
          }
          return contexts;
        });
      const wrapped: HarnessesService = Harnesses.of({
        ...real,
        ...(options.enteredContext
          ? { enteredContext: options.enteredContext }
          : record !== undefined
            ? {
                enteredContext: (harness, payload, marker) =>
                  harness.name === "claude-code"
                    ? defaultEntered(harness)
                    : real.enteredContext(harness, payload, marker),
              }
            : {}),
        ...(options.liveTurn
          ? { liveTurn: () => Effect.sync(() => options.liveTurn!()) }
          : {}),
        ...(options.nudge
          ? { nudge: (_h, line) => Effect.sync(() => options.nudge!(line())) }
          : {}),
        ...(options.processRuns
          ? { processRuns: () => Effect.sync(() => options.processRuns!()) }
          : {}),
      });
      return wrapped;
    }),
  ).pipe(Layer.provideMerge(Harnesses.layer.pipe(Layer.provideMerge(mid))));

  const claimsEtc = Layer.mergeAll(
    wrapService(Claims, Claims.layer, options.wrapClaims),
    SandboxBridge.layer,
    Completions.layer,
  ).pipe(Layer.provideMerge(harnessesLayer));
  const presenceLayer = wrapService(
    Presence,
    Presence.layer,
    options.wrapPresence,
  ).pipe(Layer.provideMerge(claimsEtc));
  const deliveryLayer = wrapService(
    Delivery,
    Delivery.layer,
    options.wrapDelivery,
  ).pipe(Layer.provideMerge(presenceLayer));
  const opsLayer = Layer.mergeAll(
    wrapService(Wake, Wake.layer, options.wrapWake),
    Thread.layer,
    Reconnect.layer,
    wrapService(HookTransport, HookTransport.layer, options.wrapHookTransport),
  ).pipe(Layer.provideMerge(deliveryLayer));
  return Hooks.layer.pipe(
    Layer.provideMerge(opsLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

interface TempEnv {
  readonly fs: FileSystem.FileSystem;
  readonly p: Path.Path;
  readonly dir: string;
  readonly stateHome: string;
  readonly at: (...parts: ReadonlyArray<string>) => string;
}

type BunLayerServices = Layer.Success<typeof BunServices.layer>;
type ContractServices = Layer.Success<ReturnType<typeof makeContractLayer>>;

const withTempEnv = <A, E>(
  prefix: string,
  run: (env: TempEnv) => Effect.Effect<A, E, BunLayerServices | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix });
    const at = (...parts: ReadonlyArray<string>) => p.join(dir, ...parts);
    return yield* run({ fs, p, dir, stateHome: p.join(dir, "state"), at });
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

const inClaude =
  (stateHome: string, session = "s1", options?: LayerOpts) =>
  <A, E, R>(body: Effect.Effect<A, E, R>) =>
    body.pipe(
      Effect.provide(
        makeContractLayer(claudeEnv(stateHome, session, options?.extra), options),
      ),
    );

const inPi =
  (stateHome: string, session = "s1", options?: LayerOpts) =>
  <A, E, R>(body: Effect.Effect<A, E, R>) =>
    body.pipe(
      Effect.provide(
        makeContractLayer(piEnv(stateHome, session, options?.extra), options),
      ),
    );

const inBare =
  (stateHome: string, extra?: EnvMap) =>
  <A, E, R>(body: Effect.Effect<A, E, R>) =>
    body.pipe(Effect.provide(makeContractLayer(bareEnv(stateHome, extra))));

const withClaude = <A, E>(
  prefix: string,
  run: (env: TempEnv) => Effect.Effect<A, E, ContractServices | Scope.Scope>,
  options?: LayerOpts,
) =>
  withTempEnv(prefix, (env) =>
    run(env).pipe(inClaude(env.stateHome, options?.session, options)),
  );

const withPi = <A, E>(
  prefix: string,
  run: (env: TempEnv) => Effect.Effect<A, E, ContractServices | Scope.Scope>,
  options?: LayerOpts,
) =>
  withTempEnv(prefix, (env) =>
    run(env).pipe(inPi(env.stateHome, options?.session, options)),
  );

const verdictSpec = Effect.fnUntraced(function* () {
  const pathService = yield* Path.Path;
  const abs = pathService.join(yield* pluginRoot(), VERDICT_FIXTURE);
  const relRaw = pathService.relative(process.cwd(), abs);
  return {
    abs,
    rel: relRaw.startsWith(".") ? relRaw : `./${relRaw}`,
    html: PAGE_HTML.replace(
      "<p>Content</p>",
      '<lf-group id="g" label="Ship?"><lf-verdict id="call"></lf-verdict></lf-group>',
    ),
  };
});

// ============================================================================
// Shared test actions
// ============================================================================

const initPage = Effect.fnUntraced(function* (
  pageDir: string,
  options?: {
    readonly html?: string;
    readonly selected?: ReadonlyArray<string>;
    readonly claim?: boolean;
    readonly stamp?: boolean;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* cmdInit(pageDir, { selected: options?.selected ?? [] });
  const canonical = yield* canonicalPath(pageDir);
  yield* fs.writeFileString(
    pathService.join(canonical, "index.html"),
    options?.html ?? PAGE_HTML,
  );
  if (options?.stamp) {
    yield* cmdStamp(canonical, "First");
  } else {
    yield* activateSource(canonical);
  }
  if (options?.claim !== false) {
    const harness = (yield* (yield* Harnesses).fromEnv)!;
    const claims = yield* Claims;
    const claim = yield* claims.prepare(
      harness,
      canonical,
      pathService.dirname(canonical),
    );
    yield* claims.publish(canonical, claim);
  }
  return canonical;
});

const claimAs = Effect.fnUntraced(function* (
  pageDir: string,
  harness: HarnessInstance,
  cwd = "/tmp",
) {
  const claims = yield* Claims;
  const prepared = yield* claims.prepare(harness, pageDir, cwd);
  return yield* claims.publish(pageDir, prepared);
});

const txnAppend = (pageDir: string, event: Readonly<Record<string, unknown>>) =>
  withPageTransaction(pageDir, {}, (txn) =>
    txn.appendAdmitted(event).pipe(Effect.map((r) => r.record)),
  );

const watchOnce = (
  harness: EnvironmentHarnessName,
  event: string,
  sessionId = "s1",
  extra: HookPayload = {},
) =>
  Hooks.use((h) =>
    h.cmdWatch(
      harness,
      { hook_event_name: event, session_id: sessionId, ...extra },
      { maxPasses: 1 },
    ),
  );

const waitSilent = (pageDir?: string) =>
  cmdWait(pageDir, { emit: () => Effect.void, maxPasses: 1 });

const say = (
  pageDir: string,
  text: string,
  extra: Readonly<Record<string, unknown>> = {},
) =>
  txnAppend(pageDir, { kind: "comment", author: "user", revision: 1, text, ...extra });

const appendRawEvent = Effect.fnUntraced(function* (
  pageDir: string,
  raw: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logPath = pathService.join(pageDir, EVENTS_FILE);
  const existing = yield* fs.readFileString(logPath);
  const count = existing.split("\n").filter((line) => line.trim().length > 0).length;
  const line = JSON.stringify({
    seq: count + 1,
    id: `raw-${count + 1}`,
    ts: "2026-12-24T12:00:00+00:00",
    ...raw,
  });
  yield* fs.writeFileString(logPath, `${existing}${line}\n`);
});

const fireHook = Effect.fnUntraced(function* (
  harness: EnvironmentHarnessName,
  payload: HookPayload,
) {
  const out: Array<string> = [];
  yield* (yield* Hooks).cmdHook(harness, payload, {
    emit: (line) => Effect.sync(() => void out.push(line)),
  });
  return out.join("\n");
});

const cc = (event: string, sessionId = "s1", extra: HookPayload = {}) =>
  fireHook("claude-code", { hook_event_name: event, session_id: sessionId, ...extra });

const pi = (event: string, sessionId = "s1", extra: HookPayload = {}) =>
  fireHook("pi", { hook_event_name: event, session_id: sessionId, ...extra });

const ccCtx = (event: string, sessionId = "s1", extra: HookPayload = {}) =>
  cc(event, sessionId, extra).pipe(Effect.map(hookContext));

const piCtx = (event: string, sessionId = "s1", extra: HookPayload = {}) =>
  pi(event, sessionId, extra).pipe(Effect.map(hookContext));

const hookContext = (rawOut: string): string =>
  (JSON.parse(rawOut) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;

const inlinedOf = (context: string): Readonly<Record<string, unknown>> => {
  const parsed = inlineDelivery(context);
  assert.isDefined(parsed, `expected inline delivery in: ${context}`);
  return parsed![0];
};

const inlinedIds = (rawOut: string): ReadonlyArray<string> =>
  batchesOf(inlinedOf(hookContext(rawOut)))[0]!.events.map((e) => String(e["id"]));

const hasPickup = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.map((evs) => evs.some((e) => e.kind === "pickup")));

const turnClosed = (pageDir: string) =>
  Presence.use((pr) => pr.presence(pageDir, [])).pipe(Effect.map((r) => r.turn_closed));

const workOf = (pageDir: string) =>
  Effect.gen(function* () {
    return (yield* (yield* Presence).readWork(pageDir, yield* readEvents(pageDir)))
      .work;
  });

const batchesOf = (
  envelope: Readonly<Record<string, unknown>>,
): ReadonlyArray<{
  readonly page: string;
  readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
}> =>
  envelope["batches"] as ReadonlyArray<{
    readonly page: string;
    readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
  }>;

const handed = Effect.fnUntraced(function* (pageDir: string, inputId: string) {
  const events = yield* readEvents(pageDir);
  return selectPickups(events, { phase: "opened", inputId }).length > 0;
});

const ackThrough = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.map(acknowledged));

const leftOwedIds = Effect.fnUntraced(function* (pageDir: string) {
  const wake = yield* Wake;
  const left = yield* withPageTransaction(pageDir, {}, (txn) => wake.leftOwed(txn));
  if (left === null) return [];
  return [...left.updates.map((u) => u.input), ...left.ownTasks.map((t) => t.id)];
});

const receiveThrough = Effect.fnUntraced(function* (
  pageDir: string,
  seq: number,
  sessionId = "s1",
) {
  const delivery = yield* Delivery;
  yield* withPageTransaction(pageDir, {}, (txn) =>
    Effect.gen(function* () {
      const pending = unacknowledged(txn.events, txn.cursor).filter(
        (e) => e.seq <= seq,
      );
      if (pending.length > 0) {
        yield* delivery.recordPickup(txn, pending, { session: sessionId });
      }
      yield* delivery.recordAck(txn, seq);
    }),
  );
});

const serveFixture = Effect.fnUntraced(function* (
  pageDir: string,
  port: number,
  lifetime: "session" | "persistent" = "persistent",
  serverId = `srv-${port}`,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const pageServices = yield* PageServices;
  yield* pageServices.writeService(pageDir, {
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port,
    enabled: true,
    lifetime,
    runtime: { path: yield* pluginRoot(), dirty: false },
    serverId,
  });
  const lockPath = pathService.join(pageDir, SERVER_LOCK);
  const lock = yield* fileLock.acquire(lockPath);
  yield* fs.writeFileString(lockPath, serverId);
  return lock;
});

const markPreview = Effect.fnUntraced(function* (pageDir: string) {
  const pathService = yield* Path.Path;
  yield* PREVIEW.write(pathService.join(pageDir, PREVIEW_FILE), {
    example: "triage-board",
    checkout: "base",
    interaction: "user",
    started: "2026-11-29T12:00:00Z",
    input: { source: "a".repeat(64), authored: "b".repeat(64) },
  });
});

const vendoredAtProtocol = Effect.fnUntraced(function* (
  pageDir: string,
  options?: { readonly newer?: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const current = yield* readLayerRecord(pageDir);
  assert.isNotNull(current);
  const foreign = KERNEL_PROTOCOL + (options?.newer ? 1 : -1);
  yield* fs.writeFileString(
    pathService.join(pageDir, LAYER_FILE),
    `${JSON.stringify({ format: `leaf-layer/${foreign}`, packages: current!.packages })}\n`,
  );
  return foreign;
});

const hooksRanAnotherLeaf = Effect.fnUntraced(function* (
  sessionId: string,
  root: string,
  options?: { readonly older?: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const regDir = pathService.join(root, "browser", "runtime");
  yield* fs.makeDirectory(regDir, { recursive: true });
  const protocol = KERNEL_PROTOCOL - (options?.older === false ? 0 : 1);
  yield* fs.writeFileString(
    pathService.join(regDir, "kernel-registry.json"),
    JSON.stringify({ $events: { protocol } }),
  );
  yield* (yield* Sessions).recordHookSeen(sessionId, root);
});

const saveLetter = Effect.fnUntraced(function* (pageDir: string, words: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const htmlPath = pathService.join(pageDir, "index.html");
  const current = yield* fs.readFileString(htmlPath);
  if (!current.includes("lf-draft")) {
    yield* fs.writeFileString(
      htmlPath,
      PAGE_HTML.replace(
        "</section>",
        '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft></section>',
      ),
    );
    yield* cmdStamp(pageDir, "With letter");
  }
  const rev = latestRevision(yield* readEvents(pageDir)) ?? 1;
  return yield* withPageTransaction(pageDir, {}, (txn) =>
    txn
      .appendAdmitted({
        kind: "action",
        author: "user",
        revision: rev,
        widget: "letter",
        verb: "edit",
        detail: { value: words },
        answered: true,
      })
      .pipe(Effect.map((r) => r.record)),
  );
});

const runningListed = (item: string) =>
  `1 item you marked running reads On it until you answer or settle it: ${item}`;

const workingStart = Effect.fnUntraced(function* (pageDir: string, text: string) {
  const task = yield* cmdTaskCreate(pageDir, "page", "Current work", {
    status: "running",
    text,
  });
  return task;
});

const writeClaudeRegistry = Effect.fnUntraced(function* (
  claudeConfigDir: string,
  entry: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const sessionsDir = pathService.join(claudeConfigDir, "sessions");
  yield* fs.makeDirectory(sessionsDir, { recursive: true });
  yield* fs.writeFileString(
    pathService.join(sessionsDir, `${process.pid}.json`),
    JSON.stringify({ pid: process.pid, ...entry }),
  );
});

const publishListing = Effect.fnUntraced(function* (
  pageDir: string,
  serverId: string,
  payload: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const outPath = home.pageListingPath(pageDir);
  yield* fs.makeDirectory(pathService.dirname(outPath), { recursive: true });
  yield* fs.writeFileString(
    outPath,
    JSON.stringify({
      page: pageDir,
      server_id: serverId,
      url: "http://127.0.0.1:1/?t=k",
      title: "Release",
      ...payload,
    }),
  );
});

// ============================================================================
// Group A: Pages follower, preview listings, session retitling, completions
// ============================================================================

describe("hooks contracts: pages follower, previews, retitling, completions", () => {
  it.live(
    "pages follower without held pages emits empty listing without taking fork-lane",
    () =>
      withClaude("leaf-hc-empty-", ({ at }) =>
        Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const hooks = yield* Hooks;
          const leases = yield* Leases;
          const home = yield* StateHome;
          yield* initPage(at("page"));
          yield* sessions.endSession("s1");
          assert.isAtLeast((yield* claims.list("s1")).length, 1);
          assert.deepStrictEqual(yield* claims.held("s1"), []);
          let laneTaken = false;
          const lines: Array<string> = [];
          yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
            emit: (line) =>
              Effect.gen(function* () {
                lines.push(line);
                laneTaken = yield* leases.leaseSpeaksHere(
                  home.sessionLeasePath("s1", "fork-lane"),
                );
              }),
          });
          assert.isFalse(laneTaken);
          assert.deepStrictEqual(
            lines.map((l) => JSON.parse(l)),
            [{ pages: [], do: [], waiting: false }],
          );
        }),
      ),
  );

  it.live(
    "pages follower tracks waiting on comment arrival and exits when session ends",
    () =>
      withClaude("leaf-hc-follow-", ({ at }) =>
        Effect.gen(function* () {
          const hooks = yield* Hooks;
          const sessions = yield* Sessions;
          const page = yield* initPage(at("page"));
          yield* serveFixture(page, 1, "session", "srv-follow");
          yield* publishListing(page, "srv-follow", {
            title: "Hooks",
            questions: [],
          });
          const frames: Array<Record<string, unknown>> = [];
          const ctx = yield* Effect.context<
            FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
          >();
          let step = 0;
          yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
            emit: (line) =>
              Effect.gen(function* () {
                const frame = JSON.parse(line) as Record<string, unknown>;
                frames.push(frame);
                if (step === 0) {
                  step = 1;
                  yield* say(page, "hi");
                } else if (step === 1 && frame["waiting"] === true) {
                  step = 2;
                  yield* sessions.endSession("s1");
                }
              }).pipe(Effect.provideContext(ctx), Effect.orDie),
          });
          const first = frames[0]!;
          const commented = frames.find((f) => f["waiting"] === true)!;
          const last = frames[frames.length - 1]!;
          assert.strictEqual(
            (first["pages"] as ReadonlyArray<Record<string, unknown>>).length,
            1,
          );
          assert.strictEqual(
            (first["pages"] as ReadonlyArray<Record<string, unknown>>)[0]!["page_key"],
            pageKeyOfCanonical(page),
          );
          assert.strictEqual(first["waiting"], false);
          assert.isDefined(commented);
          assert.deepStrictEqual(last, { pages: [], do: [], waiting: false });
        }),
      ),
  );

  it.live.each([false, true])(
    "page listing leaves out a developer preview's asks while view Questions keeps them (preview=%s)",
    (preview) =>
      withTempEnv("leaf-hc-preview-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const baseLayer = makeContractLayer(claudeEnv(stateHome));
          const fullLayer = ServingRuntime.layer.pipe(
            Layer.provideMerge(LoadedCopyLayer),
            Layer.provideMerge(baseLayer),
          );
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("page"), {
              stamp: true,
            });
            yield* txnAppend(page, {
              kind: "comment",
              author: "agent",
              agent: "Claude",
              session: "s1",
              revision: 1,
              title: "Runner image",
              text: "Should the runner image pin its Node version?",
              question: true,
            });
            if (preview) yield* markPreview(page);
            yield* serveFixture(page, 1, "session", "srv-prev");
            const source = yield* makeLivePageSource(page);
            const { listing } = yield* source.pageListing;
            yield* publishListing(page, "srv-prev", { ...listing });
            const live = yield* (yield* Presence).livePages(new Set([page]));
            assert.strictEqual(live.length, 1);
            assert.deepStrictEqual(
              live[0]![1].question_names,
              preview ? [] : ["Runner image"],
            );
            assert.strictEqual(live[0]![1].questions, preview ? 0 : 1);
            const state = yield* source.stateFor(undefined);
            assert.strictEqual(
              state.browser!.views["1"]!.work_lists.questions.length,
              1,
            );
          }).pipe(Effect.scoped, Effect.provide(fullLayer));
        }),
      ),
  );

  it.live.each([
    {
      label: "counted",
      name: "Fix the build",
      questions: 2,
      restarting: false,
      first: "🍃2 Fix the build",
      last: undefined,
    },
    {
      label: "cleared",
      name: "🍃1 Fix the build",
      questions: 0,
      restarting: false,
      first: "Fix the build",
      last: "Fix the build",
    },
    {
      label: "restarting",
      name: "🍃2 Fix the build",
      questions: 2,
      restarting: true,
      first: undefined,
      last: "Fix the build",
    },
  ] as const)(
    "pages follower emits retitling only when count changes and skips while restarting ($label)",
    ({ name, questions, restarting, first, last }) =>
      withTempEnv("leaf-hc-title-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const claudeCfg = at("claude-cfg");
          const nowMs = yield* Clock.currentTimeMillis;
          yield* writeClaudeRegistry(claudeCfg, {
            sessionId: "s1",
            status: "idle",
            statusUpdatedAt: nowMs,
            name,
          });
          yield* Effect.gen(function* () {
            const hooks = yield* Hooks;
            const sessions = yield* Sessions;
            const page = yield* initPage(at("page"));
            yield* serveFixture(page, 1, "session", "srv-title");
            if (!restarting) {
              yield* publishListing(page, "srv-title", {
                title: "Release",
                questions: Array.from({ length: questions }, (_, i) => ({
                  id: `widget:q${i}`,
                  kind: "widget",
                  title: null,
                  target: null,
                  thread: null,
                })),
              });
            }
            const frames: Array<Record<string, unknown>> = [];
            let ended = false;
            yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
              emit: (line) =>
                Effect.gen(function* () {
                  frames.push(JSON.parse(line) as Record<string, unknown>);
                  if (!ended) {
                    ended = true;
                    yield* sessions.endSession("s1");
                  }
                }).pipe(Effect.orDie),
            });
            assert.strictEqual(frames.length, 2);
            const [listed, released] = frames;
            assert.strictEqual(listed!["title"], first);
            if (restarting) {
              assert.deepStrictEqual(listed!["pages"], []);
            } else {
              const pages = listed!["pages"] as ReadonlyArray<Record<string, unknown>>;
              assert.strictEqual(pages.length, 1);
              assert.strictEqual(pages[0]!["questions"], questions);
              assert.deepStrictEqual(pages[0]!["question_names"], []);
              assert.strictEqual(pages[0]!["preview"], false);
            }
            assert.deepStrictEqual(released, {
              pages: [],
              do: [],
              waiting: false,
              ...(last !== undefined ? { title: last } : {}),
            });
          }).pipe(
            Effect.provide(
              makeContractLayer(
                claudeEnv(stateHome, "s1", { CLAUDE_CONFIG_DIR: claudeCfg }),
              ),
            ),
          );
        }),
      ),
  );

  it.live(
    "pages follower lists completions even with pages=[] under Claude Code and Pi (and Pi skips line forks)",
    () =>
      withTempEnv("leaf-hc-comp-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          // Claude Code: pages=[] still lists completion and relays reply.
          yield* Effect.gen(function* () {
            const hooks = yield* Hooks;
            const completions = yield* Completions;
            const sessions = yield* Sessions;
            yield* initPage(at("cc-page"));
            const askFiber = yield* Effect.forkChild(
              completions.ask("s1", { prompt: "Name it" }, Duration.seconds(30)),
            );
            while ((yield* completions.pending("s1")).length === 0) {
              yield* Effect.yieldNow;
            }
            const [req] = yield* completions.pending("s1");
            const frames: Array<Record<string, unknown>> = [];
            yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
              maxPasses: 1,
              emit: (line) =>
                Effect.sync(
                  () => void frames.push(JSON.parse(line) as Record<string, unknown>),
                ),
            });
            yield* sessions.endSession("s1");
            const [instruction] = frames[0]!["do"] as ReadonlyArray<
              Record<string, unknown>
            >;
            assert.deepStrictEqual(frames[0]!["pages"], []);
            assert.strictEqual(instruction!["do"], "complete");
            assert.deepStrictEqual(instruction!["request"], { prompt: "Name it" });
            assert.deepStrictEqual(instruction!["basis"], {
              kind: "completion",
              completion: req!.id,
            });
            yield* completions.replied("s1", { ...instruction, text: "Named" });
            assert.deepStrictEqual(yield* Fiber.join(askFiber), { text: "Named" });
          }).pipe(inClaude(stateHome));

          // Pi: inherits CLAUDE_PID + comment on page, emits completion only, no line forks or waiting.
          yield* Effect.gen(function* () {
            const hooks = yield* Hooks;
            const completions = yield* Completions;
            const page = yield* initPage(at("pi-page"));
            yield* say(page, "hello");
            const askFiber = yield* Effect.forkChild(
              completions.ask("pi-s1", { prompt: "Name it" }, Duration.seconds(30)),
            );
            while ((yield* completions.pending("pi-s1")).length === 0) {
              yield* Effect.yieldNow;
            }
            const [req] = yield* completions.pending("pi-s1");
            const frames: Array<Record<string, unknown>> = [];
            yield* hooks.cmdPages({ session_id: "pi-s1" }, "pi", {
              maxPasses: 1,
              emit: (line) =>
                Effect.sync(
                  () => void frames.push(JSON.parse(line) as Record<string, unknown>),
                ),
            });
            assert.strictEqual(frames.length, 1);
            assert.isUndefined(frames[0]!["waiting"]);
            assert.deepStrictEqual(frames[0]!["pages"], []);
            const [instruction] = frames[0]!["do"] as ReadonlyArray<
              Record<string, unknown>
            >;
            assert.strictEqual(instruction!["do"], "complete");
            assert.deepStrictEqual(instruction!["basis"], {
              kind: "completion",
              completion: req!.id,
            });
            yield* completions.replied("pi-s1", {
              ...instruction,
              text: "Named",
              model: "openai-codex/gpt-6.1-sol",
            });
            assert.deepStrictEqual(yield* Fiber.join(askFiber), {
              text: "Named",
              model: "openai-codex/gpt-6.1-sol",
            });
          }).pipe(
            Effect.provide(
              makeContractLayer(
                piEnv(stateHome, "pi-s1", { CLAUDE_PID: String(process.pid) }),
              ),
            ),
          );
        }),
      ),
  );

  it.live("follower's session watch wakes immediately when a completion is asked", () =>
    withClaude("leaf-hc-comp-wake-", ({ fs }) =>
      Effect.gen(function* () {
        const completions = yield* Completions;
        const home = yield* StateHome;
        yield* fs.makeDirectory(home.sessionsDir, { recursive: true });
        const feed = yield* openWatchFeed({ files: [home.sessionFiles("s1")] });
        const waitFiber = yield* Effect.forkChild(
          feed.awaitChange(Duration.seconds(30)),
        );
        const askFiber = yield* Effect.forkChild(
          completions.ask("s1", { prompt: "Name it" }, Duration.seconds(30)),
        );
        const woke = yield* Fiber.join(waitFiber);
        assert.isTrue(woke, "writing a completion must wake the session watch");
        const [instruction] = yield* completions.listed("s1");
        yield* completions.replied("s1", { ...instruction, text: "{}" });
        assert.deepStrictEqual(yield* Fiber.join(askFiber), { text: "{}" });
      }),
    ),
  );
});

// ============================================================================
// Group B: Turn opening/closing, multi-page scope, Stop vs Prompt vs named wait
// ============================================================================

describe("hooks contracts: turn lifecycle, multi-page scope, Stop vs Prompt", () => {
  it.live(
    "Stop records turn_closed behind claim without disturbing agent's running start or other sessions",
    () =>
      withClaude("leaf-hc-stop-", ({ at }) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const sessions = yield* Sessions;
          const leases = yield* Leases;
          const home = yield* StateHome;
          const page = yield* initPage(at("page"));
          yield* workingStart(page, "reading the reconnect traces");
          assert.isFalse(isTurnClosed(yield* sessions.readLifecycle("s1")));
          assert.isNull(
            (yield* presence.presence(page, yield* readEvents(page))).turn_closed,
          );

          // Live wait lease: Stop prints nothing and stamps turn_closed anyway.
          const waitLease = yield* leases.takeLease(
            home.sessionLeasePath("s1", "wait"),
          );
          assert.isTrue(Option.isSome(waitLease));
          assert.strictEqual(yield* cc("Stop"), "");
          const closed = (yield* presence.presence(page, yield* readEvents(page)))
            .turn_closed;
          assert.isNotNull(closed);
          const work = yield* workOf(page);
          assert.deepStrictEqual(
            [
              work.activity.presence,
              work.activity.state,
              work.activity.reason,
              work.activity.detail,
            ],
            ["here", "running", null, "reading the reconnect traces"],
          );

          // Re-entered Stop stamps turn_closed too.
          assert.strictEqual(yield* cc("Stop", "s1", { stop_hook_active: true }), "");
          const reentered = (yield* presence.presence(page, yield* readEvents(page)))
            .turn_closed!;
          assert.isTrue(reentered >= closed!);

          // Another session's Stop leaves s1's turn_closed untouched.
          yield* cc("Stop", "s2");
          assert.strictEqual(
            (yield* presence.presence(page, yield* readEvents(page))).turn_closed,
            reentered,
          );
        }),
      ),
  );

  it.live(
    "Pi delivery/wait observes the session turn across every owned page while isolating other sessions",
    () =>
      withPi("leaf-hc-multi-pi-", ({ at, dir }) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const claimed = yield* initPage(at("claimed"));
          const sibling = yield* initPage(at("sibling"));
          yield* workingStart(claimed, "answering the first comment");
          yield* workingStart(sibling, "reading the sibling");
          yield* serveFixture(claimed, 1);
          yield* serveFixture(sibling, 2);
          yield* pi("Stop", "s1", { stop_hook_active: true });
          assert.isNotNull(yield* turnClosed(claimed));
          assert.isNotNull(yield* turnClosed(sibling));
          yield* say(claimed, "one", { id: "c1" });
          yield* sessions.promptTurn("s1");
          const waitOut: Array<string> = [];
          const res = yield* cmdWait(undefined, {
            emit: (line) => Effect.sync(() => void waitOut.push(line)),
          });
          assert.strictEqual(res.exitCode, 0);
          assert.strictEqual(waitOut.length, 1);
          yield* (yield* Delivery).cmdDeliveryAck(String(res.delivery!["id"]));
          assert.isNull(yield* turnClosed(claimed));
          assert.isNull(yield* turnClosed(sibling));

          // Page held by s2 keeps its own closed turn untouched when s1's Stop delivers c2.
          const others = yield* initPage(at("others"), {
            claim: false,
          });
          yield* serveFixture(others, 3);
          yield* claimAs(others, { name: "pi", session: "s2", agent: "Pi" }, dir);
          yield* sessions.closeTurn("s2");
          const s2Closed = yield* turnClosed(others);
          assert.isNotNull(s2Closed);
          yield* say(claimed, "two", { id: "c2" });
          const stopOut = yield* pi("Stop");
          assert.deepStrictEqual(inlinedIds(stopOut), ["c2"]);
          assert.strictEqual(yield* turnClosed(others), s2Closed);
        }),
      ),
  );

  it.live(
    "UserPromptSubmit opens the turn on every page the session holds without moving handover or other sessions",
    () =>
      withClaude("leaf-hc-prompt-open-", ({ at }) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const claimed = yield* initPage(at("claimed"));
          const sibling = yield* initPage(at("sibling"));
          yield* workingStart(claimed, "first");
          yield* workingStart(sibling, "second");
          yield* serveFixture(claimed, 1);
          yield* serveFixture(sibling, 2);
          yield* cc("Stop", "s1", { stop_hook_active: true });
          assert.isNotNull(yield* turnClosed(claimed));
          assert.isNotNull(yield* turnClosed(sibling));
          const handoverBefore = (yield* presence.presence(
            claimed,
            yield* readEvents(claimed),
          )).handover;
          yield* cc("UserPromptSubmit");
          assert.isNull(yield* turnClosed(claimed));
          assert.isNull(yield* turnClosed(sibling));
          assert.deepStrictEqual(
            (yield* presence.presence(claimed, yield* readEvents(claimed))).handover,
            handoverBefore,
          );

          // Another session's prompt does not reopen s1's closed turn.
          yield* cc("Stop", "s1", { stop_hook_active: true });
          const closed = yield* turnClosed(claimed);
          assert.isNotNull(closed);
          yield* cc("UserPromptSubmit", "s2");
          assert.strictEqual(yield* turnClosed(claimed), closed);
        }),
      ),
  );

  it.live("named wait under Pi does not invent turn entry or record a pickup", () =>
    withPi("leaf-hc-named-wait-", ({ at }) =>
      Effect.gen(function* () {
        const presence = yield* Presence;
        const sessions = yield* Sessions;
        const page = yield* initPage(at("page"));
        yield* workingStart(page, "answering");
        yield* pi("Stop", "s1", { stop_hook_active: true });
        assert.isNotNull(yield* turnClosed(page));
        yield* serveFixture(page, 1);
        yield* say(page, "one", { id: "c1" });
        const handoverBefore = (yield* presence.presence(page, yield* readEvents(page)))
          .handover;
        const waitRes = yield* cmdWait(page, { emit: () => Effect.void });
        assert.strictEqual(waitRes.exitCode, 0);
        assert.isNotNull(yield* turnClosed(page));
        assert.deepStrictEqual(
          (yield* presence.presence(page, yield* readEvents(page))).handover,
          handoverBefore,
        );
        assert.strictEqual(yield* ackThrough(page), 0);
        assert.isFalse(yield* hasPickup(page));

        // Prompting + Stop carries c1 into the running turn and clears turn_closed.
        yield* sessions.promptTurn("s1");
        const stopOut = yield* pi("Stop", "s1", { stop_hook_active: true });
        assert.deepStrictEqual(inlinedIds(stopOut), ["c1"]);
        assert.isNull(yield* turnClosed(page));

        // Opening another session's turn leaves s1's closed turn unchanged.
        yield* pi("Stop", "s1", { stop_hook_active: true });
        const closed = yield* turnClosed(page);
        assert.isNotNull(closed);
        yield* say(page, "two", { id: "c2" });
        yield* sessions.openTurn("s2");
        assert.strictEqual(yield* turnClosed(page), closed);
      }),
    ),
  );

  it.live(
    "interactive Claude Code Stop leaves arriving input to a new turn, while Pi Stop keeps the turn open and repeated Stop continues only for user input",
    () =>
      withTempEnv("leaf-hc-stop-mode-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Interactive Claude Code: Stop emits nothing, next prompt opens new turn & hands over.
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("cc"));
            const initialTurn = (yield* sessions.readLifecycle("s1"))!.turn;
            const initialId = initialTurn.kind !== "unstarted" ? initialTurn.id : null;
            const comment = yield* say(page, "and this?");
            assert.strictEqual(yield* cc("Stop"), "");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));
            assert.isBelow(yield* ackThrough(page), comment.seq);
            const promptOut = yield* cc("UserPromptSubmit");
            assert.deepStrictEqual(inlinedIds(promptOut), [comment.id]);
            const after = (yield* sessions.readLifecycle("s1"))!;
            const afterId = after.turn.kind !== "unstarted" ? after.turn.id : null;
            assert.notStrictEqual(afterId, initialId);
            const pickups = selectPickups(yield* readEvents(page), { phase: "opened" });
            assert.strictEqual(pickups[pickups.length - 1]!["turn"], afterId);
          }).pipe(inClaude(stateHome, "s1", { interactive: true }));

          // 2. Pi --print: Stop hands over inline in the SAME turn; repeated Stop ignores error-only, continues on user comment.
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const leases = yield* Leases;
            const home = yield* StateHome;
            const page = yield* initPage(at("pi"));
            const beforeTurn = (yield* sessions.readLifecycle("s-pi"))!.turn;
            const beforeId = beforeTurn.kind !== "unstarted" ? beforeTurn.id : null;
            yield* leases.takeLease(home.sessionLeasePath("s-pi", "wait"));
            const comment = yield* say(page, "and this?");
            const stopOut = yield* pi("Stop", "s-pi");
            assert.deepStrictEqual(inlinedIds(stopOut), [comment.id]);
            const after = (yield* sessions.readLifecycle("s-pi"))!;
            assert.strictEqual(after.turn.kind, "open");
            assert.strictEqual(
              after.turn.kind === "open" ? after.turn.id : null,
              beforeId,
            );
            const pickups = selectPickups(yield* readEvents(page), { phase: "opened" });
            assert.strictEqual(pickups[pickups.length - 1]!["turn"], beforeId);

            // Repeated Stop with nothing new closes the turn.
            assert.strictEqual(
              yield* pi("Stop", "s-pi", { stop_hook_active: true }),
              "",
            );
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s-pi")));

            // Repeated Stop is NOT held open by a page error alone, then carries [error, comment] once user writes.
            const errEv = yield* txnAppend(page, {
              kind: "error",
              author: "page",
              text: "a widget threw",
            });
            const repeated = {
              hook_event_name: "Stop",
              session_id: "s-pi",
              stop_hook_active: true,
            };
            const ackBefore = yield* ackThrough(page);
            assert.strictEqual(yield* fireHook("pi", repeated), "");
            assert.strictEqual(yield* ackThrough(page), ackBefore);
            assert.deepStrictEqual(
              unacknowledged(yield* readEvents(page), ackBefore).map((e) => e.id),
              [errEv.id],
            );
            const userAsk = yield* say(page, "is it broken?");
            yield* sessions.promptTurn("s-pi");
            const continuedOut = yield* fireHook("pi", repeated);
            const [bothBatch] = batchesOf(inlinedOf(hookContext(continuedOut)));
            assert.deepStrictEqual(
              bothBatch!.events.map((e) => e["id"]),
              [errEv.id, userAsk.id],
            );
            assert.isTrue(yield* handed(page, errEv.id));
            assert.isTrue(yield* handed(page, userAsk.id));
            assert.strictEqual(yield* ackThrough(page), userAsk.seq);
            assert.strictEqual(yield* fireHook("pi", repeated), "");
          }).pipe(inPi(stateHome, "s-pi"));
        }),
      ),
  );
});

// ============================================================================
// Group C: Inline/pointer delivery, transfer race, pointer once/turn, transcript ack
// ============================================================================

describe("hooks contracts: inline/pointer delivery, transfer races, transcript ack", () => {
  it.live(
    "page transferred between capture and ack keeps its input pending and records omittedPages",
    () =>
      withTempEnv("leaf-hc-xfer-", ({ at, dir, stateHome }) =>
        Effect.gen(function* () {
          let transferTarget: string | undefined;
          let claimsRef: ClaimsService | undefined;
          let shouldTransfer = false;
          yield* Effect.gen(function* () {
            const claims = yield* Claims;
            claimsRef = claims;
            const moved = yield* initPage(at("a-moved"));
            const claimed = yield* initPage(at("claimed"));
            transferTarget = moved;
            const movedComment = yield* say(moved, "on a-moved");
            const claimedComment = yield* say(claimed, "on claimed");
            shouldTransfer = true;
            const out = yield* cc("UserPromptSubmit");
            shouldTransfer = false;
            const [batch] = batchesOf(inlinedOf(hookContext(out)));
            assert.strictEqual(batch!.page, claimed);
            assert.deepStrictEqual(
              batch!.events.map((e) => e["id"]),
              [claimedComment.id],
            );
            const [offer] = yield* readObservations(claimed, {
              types: ["hook_delivery"],
            });
            const [copy] = yield* readObservations(moved, {
              types: ["hook_delivery"],
            });
            assert.deepStrictEqual(copy, offer);
            assert.strictEqual(offer!["route"], "inline");
            assert.deepStrictEqual(offer!["omittedPages"], [moved]);
            assert.isBelow(
              Number(offer!["contextBytes"]),
              Number(offer!["candidateBytes"]),
            );
            assert.strictEqual((yield* claims.read(moved))?.claim.id, "s2");
            assert.strictEqual(yield* ackThrough(moved), 0);
            assert.isFalse(yield* hasPickup(moved));
            assert.isTrue(yield* handed(claimed, claimedComment.id));

            // PostToolBatch confirms claimed via transcript.
            assert.strictEqual(yield* cc("PostToolBatch"), "");
            assert.isAtLeast(yield* ackThrough(claimed), claimedComment.seq);

            // Reclaiming moved hands its still-pending comment over at the next prompt.
            yield* claimAs(
              moved,
              { name: "claude-code", session: "s1", agent: "Claude" },
              dir,
            );
            const again = yield* cc("UserPromptSubmit");
            const [movedBatch] = batchesOf(inlinedOf(hookContext(again)));
            assert.strictEqual(movedBatch!.page, moved);
            assert.deepStrictEqual(
              movedBatch!.events.map((e) => e["id"]),
              [movedComment.id],
            );
            assert.isTrue(yield* handed(moved, movedComment.id));
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapDelivery: (real) => ({
                ...real,
                recordDelivery: (batches) =>
                  real.recordDelivery(batches).pipe(
                    Effect.tap(() =>
                      shouldTransfer && transferTarget && claimsRef
                        ? claimsRef
                            .prepare(
                              { name: "claude-code", session: "s2", agent: "Claude" },
                              transferTarget,
                              dir,
                            )
                            .pipe(
                              Effect.flatMap((c) =>
                                claimsRef!.publish(transferTarget!, c),
                              ),
                              Effect.ignore,
                            )
                        : Effect.void,
                    ),
                  ),
              }),
            }),
          );
        }),
      ),
  );

  it.live(
    "oversized input goes as a pointer that delivery read confirms, queues delivery-acknowledged note, and logs leaf_command; Pi takes any size inline",
    () =>
      withTempEnv("leaf-hc-ptr-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const limit = CLAUDE_CODE_SPEC.hookContextBytes!;

          // 1. Claude Code oversized input -> pointer -> `leaf delivery read` confirms & queues note.
          const env = claudeEnv(stateHome);
          const { page, comment, deliveryId } = yield* Effect.gen(function* () {
            const page = yield* initPage(at("cc-big"));
            const comment = yield* say(page, "x".repeat(limit));
            const out = yield* cc("UserPromptSubmit");
            const ctx = hookContext(out);
            assert.isTrue(fitsHookContext("claude-code", ctx));
            const deliveryId = pointedDeliveryId(ctx);
            assert.isDefined(deliveryId);
            const opening = ctx.split("\n")[0]!;
            assert.include(opening, "1 update");
            assert.include(opening, page);
            assert.include(opening, `leaf delivery read ${deliveryId}`);
            assert.strictEqual(yield* ackThrough(page), 0);
            assert.isFalse(yield* hasPickup(page));
            return { page, comment, deliveryId: deliveryId! };
          }).pipe(Effect.provide(makeContractLayer(env)));
          const readCli = yield* runMainCli(["delivery", "read", deliveryId], { env });
          assert.strictEqual(readCli.exitCode, 0, readCli.stderr || readCli.stdout);
          const confirmed = JSON.parse(readCli.stdout) as Record<string, unknown>;
          assert.strictEqual(confirmed["ack"], "confirmed");
          assert.isNull(confirmed["acknowledge"]);
          assert.isUndefined(confirmed["findings"]);
          yield* Effect.gen(function* () {
            const heard = yield* queuedAgentLines("s1");
            assert.strictEqual(heard.length, 1);
            assert.isTrue(
              heard[0]!.startsWith(
                `Leaf's note on \`leaf delivery read\` (${deliveryId}): delivery ${deliveryId} acknowledged`,
              ),
            );
            const cmds = yield* readObservations(page, { types: ["leaf_command"] });
            const lastCmd = cmds[cmds.length - 1]!;
            assert.strictEqual(lastCmd["command"], "delivery read");
            assert.strictEqual(
              lastCmd["stdoutBytes"],
              new TextEncoder().encode(readCli.stdout).byteLength,
            );
            assert.isAbove(Number(lastCmd["stdoutBytes"]), 0);
            const [batch] = batchesOf(confirmed);
            assert.deepStrictEqual(
              batch!.events.map((e) => e["id"]),
              [comment.id],
            );
            assert.strictEqual(yield* ackThrough(page), comment.seq);
          }).pipe(Effect.provide(makeContractLayer(env)));

          // 2. Pi takes the exact same oversized input inline and confirms immediately.
          yield* Effect.gen(function* () {
            const piPage = yield* initPage(at("pi-big"));
            const text = "x".repeat(limit);
            const comment = yield* say(piPage, text);
            const stopOut = yield* pi("Stop", "s-pi");
            const [batch] = batchesOf(inlinedOf(hookContext(stopOut)));
            assert.deepStrictEqual(
              batch!.events.map((e) => [e["id"], e["text"]]),
              [[comment.id, text]],
            );
            assert.strictEqual(yield* ackThrough(piPage), comment.seq);
          }).pipe(inPi(stateHome, "s-pi"));
        }),
      ),
  );

  it.effect(
    "pointer is handed once per turn until confirmed, and reopening a turn lets tool boundary point again",
    () =>
      withTempEnv("leaf-hc-ptr-once-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const limit = CLAUDE_CODE_SPEC.hookContextBytes!;
          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const sessions = yield* Sessions;
            const page = yield* initPage(at("page"));
            const prompt = { hook_event_name: "UserPromptSubmit", session_id: "s1" };
            const boundary = { hook_event_name: "PostToolBatch", session_id: "s1" };
            const large = yield* say(page, "x".repeat(limit));
            const id1 = pointedDeliveryId(
              hookContext(yield* fireHook("claude-code", prompt)),
            );
            assert.isDefined(id1);

            // Later comment arrives while pointer is still unconfirmed: boundary stays silent.
            const later = yield* say(page, "And this");
            assert.strictEqual(yield* fireHook("claude-code", boundary), "");
            assert.isBelow(yield* ackThrough(page), large.seq);

            // Confirming pointer lets boundary hand over `later` inline.
            yield* delivery.cmdDeliveryAck(id1!);
            assert.strictEqual(yield* ackThrough(page), large.seq);
            const boundaryOut = yield* fireHook("claude-code", boundary);
            assert.deepStrictEqual(inlinedIds(boundaryOut), [later.id]);

            // New turn's prompt re-points an unconfirmed pointer under a new id.
            const unread = yield* say(page, "y".repeat(limit));
            const pointed = pointedDeliveryId(
              hookContext(yield* fireHook("claude-code", boundary)),
            );
            assert.isDefined(pointed);
            yield* sessions.closeTurn("s1");
            const again = pointedDeliveryId(
              hookContext(yield* fireHook("claude-code", prompt)),
            );
            assert.isDefined(again);
            assert.notStrictEqual(again, pointed);
            const readAgain = yield* delivery.readDelivery(again!);
            assert.deepStrictEqual(
              readAgain.batches[0]!.events.map((e) => e["id"]),
              [unread.id],
            );

            // Reopening the same turn at +1 ms lets PostToolBatch point again.
            const beforeTurn = (yield* sessions.readLifecycle("s1"))!;
            const beforeId =
              beforeTurn.turn.kind !== "unstarted" ? beforeTurn.turn.id : null;
            yield* TestClock.adjust("1 millis");
            yield* sessions.promptTurn("s1");
            const afterTurn = (yield* sessions.readLifecycle("s1"))!;
            assert.strictEqual(
              afterTurn.turn.kind !== "unstarted" ? afterTurn.turn.id : null,
              beforeId,
            );
            const repointed = pointedDeliveryId(
              hookContext(yield* fireHook("claude-code", boundary)),
            );
            assert.isDefined(repointed);
          }).pipe(inClaude(stateHome));
        }),
      ),
  );

  it.live(
    "Claude Code turn confirms handovers via transcript across prompt -> PostToolBatch -> Stop",
    () =>
      withClaude("leaf-hc-cc-ack-", ({ at }) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const delivery = yield* Delivery;
          const sessions = yield* Sessions;
          const leases = yield* Leases;
          const home = yield* StateHome;
          const page = yield* initPage(at("page"));
          yield* workingStart(page, "revising");
          const comment = yield* say(page, "hi");
          const beforePresence = yield* presence.presence(
            page,
            yield* readEvents(page),
          );
          assert.strictEqual(beforePresence.user_unacknowledged, 1);
          const beforeWork = (yield* presence.readWork(page, yield* readEvents(page)))
            .work;
          const wfBefore = beforeWork.workflows.find((w) => w.input === comment.id)!;
          assert.deepStrictEqual(
            [wfBefore.state, wfBefore.taken_in],
            ["waiting", false],
          );

          // Live wait lease changes nothing for prompt handover.
          const waitScope = yield* Scope.make();
          yield* leases
            .takeLease(home.sessionLeasePath("s1", "wait"))
            .pipe(Scope.provide(waitScope));
          const promptOut = yield* cc("UserPromptSubmit");
          yield* Scope.close(waitScope, Exit.void);
          const payload = inlinedOf(hookContext(promptOut));
          assert.isNull(payload["acknowledge"]);
          assert.deepStrictEqual(
            batchesOf(payload)[0]!.events.map((e) => e["id"]),
            [comment.id],
          );
          const afterWork = (yield* presence.readWork(page, yield* readEvents(page)))
            .work;
          const wfAfter = afterWork.workflows.find((w) => w.input === comment.id)!;
          assert.deepStrictEqual([wfAfter.state, wfAfter.taken_in], ["waiting", true]);
          assert.strictEqual(
            (yield* presence.presence(page, yield* readEvents(page)))
              .user_unacknowledged,
            1,
          );
          assert.deepStrictEqual(
            yield* withPageTransaction(page, {}, (txn) => delivery.deliverable(txn)),
            [],
          );
          const lc = (yield* sessions.readLifecycle("s1"))!;
          const turnId = lc.turn.kind !== "unstarted" ? lc.turn.id : null;
          const pickups1 = selectPickups(yield* readEvents(page), {
            phase: "opened",
          });
          const lastPickup = pickups1[pickups1.length - 1]!;
          assert.deepStrictEqual(
            [
              lastPickup["phase"],
              lastPickup["events"],
              lastPickup["session"],
              lastPickup["turn"],
            ],
            ["opened", [comment.id], "s1", turnId],
          );

          // Later comment arrives during turn -> PostToolBatch delivers it and confirms comment.
          const later = yield* say(page, "one more");
          const boundaryOut = yield* cc("PostToolBatch");
          const boundaryParsed = JSON.parse(boundaryOut) as {
            hookSpecificOutput: { hookEventName: string; additionalContext: string };
          };
          assert.strictEqual(
            boundaryParsed.hookSpecificOutput.hookEventName,
            "PostToolBatch",
          );
          const laterPayload = inlinedOf(
            boundaryParsed.hookSpecificOutput.additionalContext,
          );
          assert.isNull(laterPayload["acknowledge"]);
          assert.deepStrictEqual(
            batchesOf(laterPayload)[0]!.events.map((e) => e["id"]),
            [later.id],
          );
          assert.strictEqual(yield* ackThrough(page), comment.seq);

          // Stop confirms the second comment via transcript.
          yield* cc("Stop");
          assert.strictEqual(
            (yield* presence.presence(page, yield* readEvents(page)))
              .user_unacknowledged,
            0,
          );
        }),
      ),
  );

  it.live(
    "transcript confirms draft edits riding alongside comments (including undo), while a saved draft alone wakes nothing",
    () =>
      withTempEnv("leaf-hc-draft-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Draft edit after comment rides along and is confirmed via transcript; undo rides along too.
          const contexts: Array<string> = [];
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("with-comment"));
            const boundary = Effect.fnUntraced(function* () {
              const ctx = yield* ccCtx("PostToolBatch");
              contexts.push(ctx);
              return batchesOf(inlinedOf(ctx))[0]!.events.map((e) => String(e["id"]));
            });
            const mark = Effect.fnUntraced(function* () {
              const work = yield* workOf(page);
              const letter = work.workflows.find(
                (w) => w.subject.kind === "widget" && w.subject.id === "letter",
              )!;
              return [letter.input, letter.state, letter.taken_in] as const;
            });
            const first = yield* saveLetter(page, "Pay by 13 January.");
            const asked = yield* say(page, "Thanks, please send it.");
            const second = yield* saveLetter(page, "Pay by 15 January.");
            assert.deepStrictEqual(yield* mark(), [second.id, "waiting", false]);
            assert.deepStrictEqual(yield* boundary(), [asked.id, second.id]);
            assert.deepStrictEqual(yield* mark(), [second.id, "waiting", true]);
            const again = yield* say(page, "Is it sent?");
            assert.deepStrictEqual(yield* boundary(), [again.id]);
            assert.strictEqual(yield* ackThrough(page), second.seq);
            const undo = yield* txnAppend(page, {
              kind: "undo",
              author: "user",
              undoes: second.id,
              answered: true,
            });
            const last = yield* say(page, "I put the date back.");
            assert.deepStrictEqual(yield* mark(), [first.id, "waiting", false]);
            assert.deepStrictEqual(yield* boundary(), [first.id, undo.id, last.id]);
            assert.deepStrictEqual(yield* mark(), [first.id, "waiting", true]);
          }).pipe(
            inClaude(stateHome, "s1", {
              enteredContext: () => Effect.sync(() => [...contexts]),
            }),
          );

          // 2. Saved draft alone wakes no hook, watch, or server nudge.
          const nudged: Array<string> = [];
          yield* Effect.gen(function* () {
            const wake = yield* Wake;
            const page = yield* initPage(at("draft-only"));
            yield* serveFixture(page, 1);
            yield* saveLetter(page, "Pay by 13 January.");
            for (const event of ["PostToolBatch", "Stop"]) {
              assert.strictEqual(yield* cc(event, "s-alone"), "");
            }
            const woke = yield* watchOnce("claude-code", "Stop", "s-alone");
            assert.isNull(woke);
            yield* wake.wakePendingPage(page);
            assert.deepStrictEqual(nudged, []);
          }).pipe(
            inClaude(stateHome, "s-alone", {
              interactive: true,
              nudge: (line) => {
                nudged.push(line);
                return true;
              },
            }),
          );
        }),
      ),
  );

  it.live(
    "Escape-dropped prompt redelivers all updates once idle, caps repeated wakes at 2, and server nudges unwatched interrupted turn",
    () =>
      withTempEnv("leaf-hc-escape-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Dropped prompt p1 redelivered on p2 and confirmed on PreToolUse(p2).
          const ctxRec: ContextRecord = { dropped: new Set(["p1"]) };
          let liveState: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const sessions = yield* Sessions;
            const page = yield* initPage(at("esc-page"));
            const saved = yield* saveLetter(page, "Pay by 13 January.");
            const asked = yield* say(page, "which ships first?");
            const rev = latestRevision(yield* readEvents(page)) ?? 1;
            const agentAsk = yield* txnAppend(page, {
              kind: "comment",
              author: "agent",
              agent: "Claude",
              session: "s1",
              revision: rev,
              text: "Drop the banner?",
              question: true,
            });
            const resolve = yield* txnAppend(page, {
              kind: "resolve",
              author: "user",
              thread: agentAsk.id,
            });
            yield* serveFixture(page, 1);
            yield* sessions.recordHookSeen("s1");
            const updates = [saved.id, asked.id, resolve.id];
            const p1Out = yield* cc("UserPromptSubmit", "s1", { prompt_id: "p1" });
            assert.deepStrictEqual(inlinedIds(p1Out), updates);

            // While busy, prompt watch does not wake.
            const busyWoke = yield* watchOnce("claude-code", "UserPromptSubmit", "s1", {
              prompt_id: "p1",
            });
            assert.isNull(busyWoke);

            // Once idle, all 4 updates are deliverable again and prompt watch wakes.
            liveState = {
              state: "idle",
              since: DateTime.formatIso(yield* DateTime.now),
            };
            const deliv = yield* withPageTransaction(page, {}, (txn) =>
              delivery.deliverable(txn),
            );
            assert.deepStrictEqual(
              deliv.map((e) => e.id),
              updates,
            );
            const woke = yield* watchOnce("claude-code", "UserPromptSubmit", "s1", {
              prompt_id: "p1",
            });
            assert.isNotNull(woke);
            assert.isTrue(woke!.startsWith(`${page} has new input`));
            assert.strictEqual(yield* ackThrough(page), 0);
            const p2Out = yield* cc("UserPromptSubmit", "s1", { prompt_id: "p2" });
            assert.deepStrictEqual(inlinedIds(p2Out), updates);
            yield* cc("PreToolUse", "s1", { prompt_id: "p2" });
            assert.strictEqual(yield* ackThrough(page), resolve.seq);
          }).pipe(
            inClaude(stateHome, "s1", {
              interactive: true,
              contextRecord: ctxRec,
              liveTurn: () => liveState,
            }),
          );

          // 2. Input that never enters the conversation wakes at most twice; entering input resets cap.
          const capRec: ContextRecord = { dropped: new Set() };
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("cap-page"));
            yield* serveFixture(page, 2);
            let seq = 0;
            const hook = (event: string) =>
              fireHook("claude-code", {
                hook_event_name: event,
                session_id: "s-cap",
                prompt_id: `p${seq}`,
              });
            const commentOpens = Effect.fnUntraced(function* (
              text: string,
              enters: boolean,
            ) {
              yield* say(page, text);
              let opened = 0;
              while (true) {
                const woke = yield* watchOnce("claude-code", "Stop", "s-cap");
                if (woke === null) return opened;
                if (woke.includes("has new input")) opened += 1;
                assert.isBelow(
                  opened,
                  5,
                  "watch must stop waking after MAX_INPUT_WAKES",
                );
                seq += 1;
                if (!enters) capRec.dropped.add(`p${seq}`);
                yield* hook("UserPromptSubmit");
                yield* hook("Stop");
              }
            });
            yield* hook("UserPromptSubmit");
            yield* hook("Stop");
            assert.strictEqual(yield* commentOpens("first", false), 2);
            assert.strictEqual(yield* commentOpens("second", false), 2);
            for (const text of ["third", "fourth", "fifth"]) {
              assert.strictEqual(yield* commentOpens(text, true), 1);
            }
          }).pipe(
            inClaude(stateHome, "s-cap", {
              interactive: true,
              contextRecord: capRec,
            }),
          );

          // 3. Server nudges an unwatched interrupted claiming turn, suppressed while wait lease is held.
          let srvLive: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          const nudged: Array<string> = [];
          yield* Effect.gen(function* () {
            const wake = yield* Wake;
            const leases = yield* Leases;
            const home = yield* StateHome;
            const page = yield* initPage(at("srv-nudge"));
            yield* serveFixture(page, 3);
            yield* (yield* Sessions).recordHookSeen("s-srv");
            yield* say(page, "which ships first?");

            // Busy -> no nudge.
            yield* wake.wakeInterrupted(page, { listening: false, live_turn: srvLive });
            assert.deepStrictEqual(nudged, []);

            // Idle but watch holds lease -> no nudge.
            srvLive = {
              state: "idle",
              since: DateTime.formatIso(yield* DateTime.now),
            };
            const leaseScope = yield* Scope.make();
            yield* leases
              .takeLease(home.sessionLeasePath("s-srv", "wait"))
              .pipe(Scope.provide(leaseScope));
            yield* wake.wakeInterrupted(page, { listening: false, live_turn: srvLive });
            assert.deepStrictEqual(nudged, []);

            // Lease released -> server nudges with interrupted-turn wording.
            yield* Scope.close(leaseScope, Exit.void);
            yield* wake.wakeInterrupted(page, { listening: false, live_turn: srvLive });
            assert.deepStrictEqual(nudged, [
              `leaf wake: ${page} has new input, which arrives with this message. ` +
                "The user is waiting on the page for your answer, whatever you were stopped " +
                "doing in the terminal. The user wrote “which ships first?”",
            ]);
          }).pipe(
            inClaude(stateHome, "s-srv", {
              interactive: true,
              liveTurn: () => srvLive,
              nudge: (line) => {
                nudged.push(line);
                return true;
              },
            }),
          );
        }),
      ),
  );

  it.live(
    "Claude Code transcript parsing extracts entered inline contexts, ignores truncated/missing/empty files, and never advances ack past unshown handovers",
    () =>
      withTempEnv("leaf-hc-tr-", ({ fs, at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Real Harnesses.enteredContext parsing of JSONL transcript.
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const inline = [
              inlineContext({
                id: "0".repeat(16),
                batches: [{ page: "/tmp/p", events: [{ id: "e1" }, { id: "e2" }] }],
              }),
              "Leaf needs",
            ].join("\n");
            const records = [
              { type: "user", promptId: "p1", message: { content: "hi" } },
              {
                type: "attachment",
                attachment: {
                  type: "hook_additional_context",
                  content: [inline],
                  hookName: "PostToolBatch",
                },
              },
              {
                type: "attachment",
                attachment: {
                  type: "hook_additional_context",
                  content: ["Leaf needs attention: e3 is owed"],
                },
              },
            ];
            const beingWritten = JSON.stringify({
              ...records[1],
              uuid: "late",
            }).replace("e2", "e4");
            const transcript = at("session.jsonl");
            yield* fs.writeFileString(
              transcript,
              `${records.map((r) => JSON.stringify(r)).join("\n")}\n${beingWritten.slice(0, beingWritten.indexOf("e4") + 5)}`,
            );
            const empty = at("empty.jsonl");
            yield* fs.writeFileString(empty, "");
            const cc: HarnessInstance = {
              name: "claude-code",
              session: "s1",
              agent: "Claude",
            };
            const opening =
              "Leaf has new input for your turn. Read this complete delivery before answering.";
            assert.deepStrictEqual(
              yield* harnesses.enteredContext(
                cc,
                { transcript_path: transcript },
                opening,
              ),
              [inline],
            );
            assert.deepStrictEqual(
              yield* harnesses.enteredContext(
                cc,
                { transcript_path: at("missing.jsonl") },
                opening,
              ),
              [],
            );
            assert.deepStrictEqual(
              yield* harnesses.enteredContext(cc, { transcript_path: empty }, opening),
              [],
            );
            const norm = yield* harnesses.normalizeHookPayload("claude-code", {
              hook_event_name: "Stop",
              prompt_id: "p1",
            });
            assert.strictEqual(norm["turn_id"], "p1");
          }).pipe(inClaude(stateHome, "s1", { contextRecord: false }));

          // 2. Ack stops short of a dropped handover even when a later handover entered transcript.
          const shown = new Set<string>();
          let partialPage = "";
          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const page = yield* initPage(at("partial"));
            partialPage = page;
            const hook = (event: string) => cc(event, "s-part");
            const dropped = yield* say(page, "which ships first?");
            assert.include(yield* hook("UserPromptSubmit"), dropped.id);
            // Re-submitted prompt without prompt_id renews turn while dropped stays unshown.
            yield* hook("UserPromptSubmit");
            const later = yield* say(page, "one more");
            assert.include(yield* hook("PostToolBatch"), later.id);
            shown.add(later.id);
            yield* hook("PostToolBatch");
            assert.isBelow(yield* ackThrough(page), dropped.seq);
            yield* hook("Stop");
            const deliv = yield* withPageTransaction(page, {}, (txn) =>
              delivery.deliverable(txn),
            );
            assert.include(
              deliv.map((e) => e.id),
              dropped.id,
            );
          }).pipe(
            inClaude(stateHome, "s-part", {
              interactive: true,
              enteredContext: () =>
                Effect.sync(() =>
                  shown.size > 0
                    ? [
                        inlineContext({
                          id: "0".repeat(16),
                          batches: [
                            {
                              page: partialPage,
                              events: [...shown].map((id) => ({ id })),
                            },
                          ],
                        }),
                      ]
                    : [],
                ),
            }),
          );
        }),
      ),
  );

  it.live(
    "Claude Code steps open unnamed or closed-prompt turns, empty boundaries skip folding, and kept boundary handovers are never redelivered",
    () =>
      withTempEnv("leaf-hc-steps-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Step opens turn no prompt named + closed prompt_id opens p1#2 / p1#3 + empty boundary skips readPlans.
          const folded: Array<string> = [];
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("step-page"));
            const hook = (event: string, promptId: string) =>
              cc(event, "s1", { prompt_id: promptId });
            assert.isFalse((yield* sessions.readLifecycle("s1"))!.providerNamedTurns);
            yield* hook("PostToolBatch", "p9");
            const lc9 = (yield* sessions.readLifecycle("s1"))!;
            assert.strictEqual(lc9.turn.kind === "open" ? lc9.turn.id : null, "p9");
            yield* hook("Stop", "p9");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));

            // Typed while p10 runs; Escape submits under p11.
            yield* hook("UserPromptSubmit", "p10");
            yield* hook("UserPromptSubmit", "p10");
            const c1 = yield* say(page, "which ships first?");
            assert.include(yield* hook("PostToolBatch", "p11"), c1.id);
            const lc11 = (yield* sessions.readLifecycle("s1"))!;
            assert.strictEqual(lc11.turn.kind === "open" ? lc11.turn.id : null, "p11");
            yield* hook("Stop", "p11");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));

            // Re-running under closed prompt_id p1 via both PostToolBatch and UserPromptSubmit.
            yield* hook("UserPromptSubmit", "p1");
            yield* hook("Stop", "p1");
            for (const event of ["PostToolBatch", "UserPromptSubmit"]) {
              assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));
              const c = yield* say(page, "which first?");
              assert.include(yield* hook(event, "p1"), c.id);
              assert.isFalse(isTurnClosed(yield* sessions.readLifecycle("s1")));
              yield* receiveThrough(page, c.seq);
              yield* hook("Stop", "p1");
            }

            // Empty PostToolBatch answers from the log without folding readWork.
            yield* hook("UserPromptSubmit", "p2");
            folded.length = 0;
            assert.strictEqual(yield* hook("PostToolBatch", "p2"), "");
            assert.deepStrictEqual(folded, []);
            const c3 = yield* say(page, "now fold");
            assert.include(yield* hook("PostToolBatch", "p2"), c3.id);
            assert.isAbove(folded.length, 0);
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapPresence: (real) => ({
                ...real,
                readWork: (pageDir, events) => {
                  folded.push(pageDir);
                  return real.readWork(pageDir, events);
                },
              }),
            }),
          );

          // 2. Boundary handover Escape kept in transcript is confirmed first on p2 (only named as owed, not redelivered).
          let liveState: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("kept-boundary"));
            yield* serveFixture(page, 1);
            yield* sessions.recordHookSeen("s-kept");
            yield* cc("UserPromptSubmit", "s-kept", { prompt_id: "p1" });
            const asked = yield* say(page, "which ships first?");
            const boundaryOut = yield* cc("PostToolBatch", "s-kept", {
              prompt_id: "p1",
            });
            assert.include(hookContext(boundaryOut), asked.id);

            // Escape ends turn while transcript kept asked; page error moves log -> prompt watch wakes.
            liveState = {
              state: "idle",
              since: DateTime.formatIso(yield* DateTime.now),
            };
            yield* txnAppend(page, {
              kind: "error",
              author: "page",
              text: "moves the log",
            });
            const woke = yield* watchOnce("claude-code", "UserPromptSubmit", "s-kept", {
              prompt_id: "p1",
            });
            assert.isNotNull(woke);
            assert.isTrue(woke!.startsWith(`${page} has new input`));
            const p2Ctx = hookContext(
              yield* cc("UserPromptSubmit", "s-kept", { prompt_id: "p2" }),
            );
            assert.strictEqual(yield* ackThrough(page), asked.seq);
            assert.include(p2Ctx, asked.id);
            const [batch] = batchesOf(inlinedOf(p2Ctx));
            assert.notInclude(
              batch!.events.map((e) => e["id"]),
              asked.id,
            );
          }).pipe(
            inClaude(stateHome, "s-kept", {
              interactive: true,
              liveTurn: () => liveState,
            }),
          );
        }),
      ),
  );
});

// ============================================================================
// Group D: Owed-work wakes, starts across turns/compaction/interrupts,
//          reminders, compaction skill reload, worktree moves, complete recovery
// ============================================================================

describe("hooks contracts: owed wakes, starts, reminders, compaction, worktrees, recovery", () => {
  it.live("turn ends on its answer and watch wakes a separate reminder turn once", () =>
    withClaude(
      "leaf-hc-owed-",
      ({ at }) =>
        Effect.gen(function* () {
          const hooks = yield* Hooks;
          const sessions = yield* Sessions;
          const page = yield* initPage(at("page"));
          yield* serveFixture(page, 1);
          const asked = yield* say(page, "which ships first?");
          const prompt = { hook_event_name: "UserPromptSubmit", session_id: "s1" };
          const stop = { hook_event_name: "Stop", session_id: "s1" };
          yield* fireHook("claude-code", prompt);
          assert.deepStrictEqual(yield* leftOwedIds(page), []);
          assert.strictEqual(yield* fireHook("claude-code", stop), "");
          assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s1")));
          assert.deepStrictEqual(yield* leftOwedIds(page), [asked.id]);
          const woke = yield* hooks.cmdWatch("claude-code", stop, { maxPasses: 1 });
          assert.isNotNull(woke);
          assert.isTrue(
            woke!.startsWith(`${page}: your turn left 1 user update with no answer`),
          );
          assert.include(woke!, asked.id);
          const reminder = hookContext(yield* fireHook("claude-code", prompt));
          assert.include(reminder, asked.id);
          assert.deepStrictEqual(yield* leftOwedIds(page), []);
          assert.strictEqual(yield* fireHook("claude-code", stop), "");
          assert.deepStrictEqual(yield* leftOwedIds(page), []);
        }),
      { interactive: true },
    ),
  );

  it.live(
    "starts stand across turns, compactions, interrupts, and pre-claim creation without waking",
    () =>
      withTempEnv("leaf-hc-start-", ({ at, dir, stateHome }) =>
        Effect.gen(function* () {
          let liveState: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("page"));
            yield* serveFixture(page, 1);
            const asked = yield* say(page, "What does the lease allow?");
            const prompt = { hook_event_name: "UserPromptSubmit", session_id: "s1" };
            const stop = {
              hook_event_name: "Stop",
              session_id: "s1",
              background_tasks: [{ id: "a1", type: "subagent", status: "running" }],
            };
            const standing = Effect.fnUntraced(function* () {
              const work = yield* workOf(page);
              const wf = work.activity.workflows.find((w) => w.input === asked.id)!;
              return [wf.state, wf.reason] as const;
            });
            yield* fireHook("claude-code", prompt);
            yield* cmdTaskStatus(page, asked.id, "running", {
              text: "A fork reads the lease",
            });
            assert.strictEqual(yield* fireHook("claude-code", stop), "");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);

            // Later prompt lists running item; restating it and closing wakes nothing.
            assert.include(
              hookContext(yield* fireHook("claude-code", prompt)),
              runningListed(asked.id),
            );
            yield* cmdTaskStatus(page, asked.id, "running", {
              text: "A fork reads the lease and reports back",
            });
            yield* fireHook("claude-code", { ...stop, background_tasks: [] });
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            assert.deepStrictEqual(yield* standing(), ["running", null]);

            // Compaction between turns keeps start in hand.
            yield* cc("SessionStart", "s1", {
              source: "compact",
              prompt_id: "p-compact",
            });
            const other = yield* say(page, "Shorten the intro.");
            const afterCompact = hookContext(
              yield* fireHook("claude-code", { ...prompt, prompt_id: "p2" }),
            );
            assert.include(afterCompact, other.id);
            assert.include(afterCompact, runningListed(asked.id));
            liveState = {
              state: "idle",
              since: DateTime.formatIso(yield* DateTime.now),
            };
            assert.deepStrictEqual(yield* standing(), ["running", null]);
          }).pipe(
            inClaude(stateHome, "s1", {
              interactive: true,
              liveTurn: () => liveState,
            }),
          );

          // Start written before the page was held is listed once claimed.
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("pre-claim"), {
              claim: false,
            });
            yield* serveFixture(page, 2);
            const prompt = { hook_event_name: "UserPromptSubmit", session_id: "s-pre" };
            const stop = {
              hook_event_name: "Stop",
              session_id: "s-pre",
              background_tasks: [],
            };
            yield* fireHook("claude-code", prompt);
            const ownTask = yield* cmdTaskCreate(page, "page", "Write it", {
              status: "running",
              text: "Writing",
            });
            yield* claimAs(
              page,
              { name: "claude-code", session: "s-pre", agent: "Claude" },
              dir,
            );
            yield* fireHook("claude-code", stop);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            assert.include(
              hookContext(yield* fireHook("claude-code", prompt)),
              runningListed(ownTask.id),
            );
          }).pipe(inClaude(stateHome, "s-pre", { interactive: true }));
        }),
      ),
  );

  it.effect.each(["busy", "shell", "idle"] as const)(
    "start stands through a turn ending with no Stop when Claude Code status becomes %s",
    (runningStatus) =>
      withTempEnv("leaf-hc-nostop-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const claudeCfg = at("claude-cfg");
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("page"));
            yield* serveFixture(page, 1);
            const harnessSays = Effect.fnUntraced(function* (status: string) {
              yield* TestClock.adjust("2 seconds");
              const nowMs = yield* Clock.currentTimeMillis;
              yield* writeClaudeRegistry(claudeCfg, {
                sessionId: "s1",
                status,
                statusUpdatedAt: nowMs + 1,
              });
            });
            yield* harnessSays("busy");
            const asked = yield* say(page, "Which tests cover the lease?");
            yield* cc("UserPromptSubmit", "s1", { prompt_id: "p1" });
            yield* cmdTaskStatus(page, asked.id, "running", { text: "A fork looks" });
            const standing = Effect.fnUntraced(function* () {
              const work = yield* workOf(page);
              const wf = work.activity.workflows.find((w) => w.input === asked.id)!;
              return [wf.state, wf.reason] as const;
            });

            // Turn ends with no Stop; registry flips to busy/shell/idle.
            yield* harnessSays(runningStatus);
            assert.deepStrictEqual(yield* standing(), ["running", null]);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            yield* harnessSays("busy");
            const p2Out = yield* cc("UserPromptSubmit", "s1", { prompt_id: "p2" });
            assert.include(p2Out, runningListed(asked.id));
            assert.deepStrictEqual(yield* standing(), ["running", null]);
            yield* cc("Stop", "s1", { prompt_id: "p2", background_tasks: [] });
            yield* harnessSays("idle");
            assert.deepStrictEqual(yield* standing(), ["running", null]);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
          }).pipe(
            Effect.provide(
              makeContractLayer(
                claudeEnv(stateHome, "s1", { CLAUDE_CONFIG_DIR: claudeCfg }),
                { interactive: true },
              ),
            ),
          );
        }),
      ),
  );

  it.live.each(["update", "task"] as const)(
    "wake for owed %s records reminder itself so woken turn never re-wakes",
    (kind) =>
      withTempEnv("leaf-hc-wake-once-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let suppressPickup = false;
          let inCarryTurn = false;
          yield* Effect.gen(function* () {
            const hooks = yield* Hooks;
            const page = yield* initPage(at("page"));
            yield* serveFixture(page, 1);
            const prompt = { hook_event_name: "UserPromptSubmit", session_id: "s1" };
            const stop = {
              hook_event_name: "Stop",
              session_id: "s1",
              background_tasks: [],
            };
            const owedId =
              kind === "update"
                ? (yield* say(page, "Did CI pass?")).id
                : (yield* txnAppend(page, {
                    kind: "task",
                    author: "agent",
                    agent: "Claude",
                    session: "s1",
                    subject: { kind: "page" },
                    title: "Land the fix",
                  })).id;
            const runTurn = Effect.fnUntraced(function* (starts = false) {
              yield* fireHook("claude-code", prompt);
              if (starts) {
                yield* cmdTaskStatus(page, owedId, "running", {
                  text: "Waiting on CI",
                });
              }
              yield* fireHook("claude-code", stop);
            });
            if (kind === "update") yield* runTurn();
            suppressPickup = true;
            if (kind === "task") yield* runTurn();
            const woke = yield* hooks.cmdWatch("claude-code", stop, { maxPasses: 1 });
            assert.isNotNull(woke);
            assert.include(woke!, owedId);
            assert.include(
              woke!,
              kind === "update" ? "The user wrote “Did CI pass?”" : "`on_hold --text",
            );
            yield* runTurn();
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            yield* runTurn(true);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
          }).pipe(
            inClaude(stateHome, "s1", {
              interactive: true,
              wrapHookTransport: (real) => ({
                ...real,
                carryTurn: (harness, event, sid, payload, expected, opts) =>
                  Effect.sync(() => {
                    inCarryTurn = true;
                  }).pipe(
                    Effect.andThen(
                      real.carryTurn(harness, event, sid, payload, expected, opts),
                    ),
                    Effect.ensuring(
                      Effect.sync(() => {
                        inCarryTurn = false;
                      }),
                    ),
                  ),
              }),
              wrapDelivery: (real) => ({
                ...real,
                recordPickup: (txn, events, opts) =>
                  suppressPickup && inCarryTurn && opts?.reminder
                    ? Effect.succeed(null)
                    : real.recordPickup(txn, events, opts),
              }),
            }),
          );
        }),
      ),
  );

  it.live(
    "superseded watch still returns a reminder it already recorded, and a new owner hears a task its predecessor was reminded of",
    () =>
      withTempEnv("leaf-hc-sup-", ({ at, dir, stateHome }) =>
        Effect.gen(function* () {
          // 1. Watch superseded right after recording reminder STILL emits the wake line.
          let supersedeLease: Effect.Effect<void> = Effect.void;
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const leases = yield* Leases;
            const home = yield* StateHome;
            const page = yield* initPage(at("sup-page"));
            yield* serveFixture(page, 1);
            const ownTask = yield* cmdTaskCreate(page, "page", "Land the fix");
            yield* sessions.closeTurn("s1");
            supersedeLease = Effect.scoped(
              leases.takeLease(home.sessionLeasePath("s1", "wait"), {
                supersede: true,
              }),
            ).pipe(Effect.asVoid, Effect.ignore);
            const woke = yield* watchOnce("claude-code", "Stop");
            assert.isNotNull(woke);
            assert.include(woke!, ownTask.id);
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
          }).pipe(
            inClaude(stateHome, "s1", {
              interactive: true,
              wrapWake: (real) => ({
                ...real,
                recordReminder: (txn, left) =>
                  real.recordReminder(txn, left).pipe(Effect.tap(() => supersedeLease)),
              }),
            }),
          );

          // 2. New owner s2 hears a task s1 was already reminded of.
          const page = yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const claims = yield* Claims;
            const page = yield* initPage(at("new-owner"));
            yield* serveFixture(page, 2);
            const ownTask = yield* cmdTaskCreate(page, "page", "Land the fix");
            yield* sessions.closeTurn("s-prev");
            const woke = yield* watchOnce("claude-code", "Stop", "s-prev");
            assert.isNotNull(woke);
            assert.include(woke!, ownTask.id);
            yield* claims.remove(page);
            return { page, taskId: ownTask.id };
          }).pipe(inClaude(stateHome, "s-prev", { interactive: true }));
          yield* Effect.gen(function* () {
            yield* claimAs(
              page.page,
              { name: "claude-code", session: "s2", agent: "Claude" },
              dir,
            );
            const out = yield* cc("UserPromptSubmit", "s2");
            assert.include(out, page.taskId);
          }).pipe(inClaude(stateHome, "s2", { interactive: true }));
        }),
      ),
  );

  it.live(
    "task status transitions (running, on_hold, later, waiting) control leftOwed wakes, and prompt reopens acknowledged debt into the new turn",
    () =>
      withTempEnv("leaf-hc-progress-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let liveState: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* Effect.gen(function* () {
            const thread = yield* Thread;
            const page = yield* initPage(at("prog"));
            yield* serveFixture(page, 1);
            const prompt = { hook_event_name: "UserPromptSubmit", session_id: "s1" };
            const stop = { hook_event_name: "Stop", session_id: "s1" };
            const setLive = (state: "busy" | "idle") =>
              DateTime.now.pipe(
                Effect.map((now) => {
                  liveState = { state, since: DateTime.formatIso(now) };
                }),
              );

            // 1. Update reminded once, then started -> leftOwed clears.
            const asked = yield* say(page, "Run the audit.");
            yield* fireHook("claude-code", prompt);
            yield* fireHook("claude-code", stop);
            assert.deepStrictEqual(yield* leftOwedIds(page), [asked.id]);
            yield* fireHook("claude-code", prompt);
            yield* cmdTaskStatus(page, asked.id, "running", { text: "Round 2 audit" });
            yield* fireHook("claude-code", stop);
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);

            // 2. Reply task started -> no wake; moved to on_hold -> no wake.
            const reply = yield* thread.postReply(
              page,
              { parent: asked.id, responds: asked.id },
              {
                text: "Starting a follow-up.",
                task: { title: "Run full replay suite" },
              },
            );
            yield* setLive("busy");
            yield* fireHook("claude-code", prompt);
            yield* cmdTaskStatus(page, reply.id, "running", {
              text: "Running replay worker",
            });
            yield* fireHook("claude-code", stop);
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            yield* setLive("busy");
            yield* fireHook("claude-code", prompt);
            yield* cmdTaskStatus(page, reply.id, "running", { text: "Retry" });
            yield* cmdTaskStatus(page, reply.id, "on_hold", { text: "CI runner" });
            yield* fireHook("claude-code", stop);
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), []);

            // 3. Unstarted waiting task wakes; later does not; swapping flips leftOwed.
            yield* setLive("busy");
            yield* fireHook("claude-code", prompt);
            const activeTodo = yield* cmdTaskCreate(page, "page", "Unstarted active");
            const laterTodo = yield* cmdTaskCreate(page, "page", "Deferred later", {
              status: "later",
            });
            yield* fireHook("claude-code", stop);
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), [activeTodo.id]);
            yield* setLive("busy");
            yield* fireHook("claude-code", prompt);
            yield* cmdTaskStatus(page, activeTodo.id, "later");
            yield* cmdTaskStatus(page, laterTodo.id, "waiting");
            yield* fireHook("claude-code", stop);
            yield* setLive("idle");
            assert.deepStrictEqual(yield* leftOwedIds(page), [laterTodo.id]);
          }).pipe(
            inClaude(stateHome, "s1", {
              interactive: true,
              liveTurn: () => liveState,
            }),
          );

          // Prompt reopens acknowledged move into the new turn's delivery_turn and activity.
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("reopen"));
            const asked = yield* say(page, "still working on it?");
            yield* receiveThrough(page, asked.seq, "s-reopen");
            assert.strictEqual(yield* cc("Stop", "s-reopen"), "");
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("s-reopen")));
            const promptCtx = yield* ccCtx("UserPromptSubmit", "s-reopen");
            assert.include(promptCtx, asked.id);
            const lc = (yield* sessions.readLifecycle("s-reopen"))!;
            const turnId = lc.turn.kind !== "unstarted" ? lc.turn.id : null;
            const work = yield* workOf(page);
            assert.strictEqual(work.activity.state, "running");
            const [owedMove] = work.answers;
            assert.strictEqual(owedMove!.delivery_turn, turnId);
            assert.deepStrictEqual(
              [owedMove!.state, owedMove!.reason, owedMove!.taken_in],
              ["waiting", null, true],
            );
          }).pipe(inClaude(stateHome, "s-reopen"));
        }),
      ),
  );

  it.live(
    "compaction sends agent back to skill + valid config.toml instructions (ignoring invalid config), and prompt names undeclared worktree once",
    () =>
      withTempEnv("leaf-hc-cfg-", ({ fs, p, at, dir, stateHome }) =>
        Effect.gen(function* () {
          const configHome = at("config");
          yield* Effect.gen(function* () {
            const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
            yield* initPage(at("page"));
            const skill = p.join(yield* pluginRoot(), "skills/leaf/SKILL.md");
            assert.isTrue(yield* fs.exists(skill));
            const startCtx = Effect.fnUntraced(function* (source: string) {
              const out = yield* cc("SessionStart", "s1", { source });
              return out.length > 0 ? hookContext(out) : "";
            });
            assert.include(yield* startCtx("compact"), skill);
            assert.notInclude(yield* startCtx("resume"), skill);
            assert.notInclude(yield* cc("UserPromptSubmit"), skill);

            // Valid config.toml inlines instructions & ignores unknown keys; invalid falls back cleanly.
            const cfgPath = p.join(configHome, "leaf", "config.toml");
            yield* fs.makeDirectory(p.dirname(cfgPath), { recursive: true });
            yield* fs.writeFileString(
              cfgPath,
              "instructions = 'Prefer ui for technical reviews.'\n" +
                "instruction = 'typo'\n" +
                "future = { enabled = true }\n",
            );
            const compact = yield* startCtx("compact");
            assert.include(compact, cfgPath);
            assert.include(compact, "Prefer ui for technical reviews.");
            assert.notInclude(compact, "typo");
            for (const invalid of ["instructions = [\n", "instructions = 123\n"]) {
              yield* fs.writeFileString(cfgPath, invalid);
              const fallback = yield* startCtx("compact");
              assert.include(fallback, skill);
              assert.notInclude(fallback, cfgPath);
            }

            // Undeclared worktree warning fires once per new worktree after `leaf session set`.
            const [homeRepo, namedRepo, newRepo] = ["home", "named", "new"].map((n) =>
              at(n),
            );
            for (const repo of [homeRepo!, namedRepo!, newRepo!]) {
              yield* fs.makeDirectory(repo, { recursive: true });
              const status = yield* Effect.scoped(
                spawner
                  .spawn(
                    ChildProcess.make("git", ["init", "-q", repo], {
                      stdin: "ignore",
                      stdout: "ignore",
                      stderr: "ignore",
                    }),
                  )
                  .pipe(Effect.flatMap((h) => h.exitStatus)),
              );
              assert.strictEqual(status._tag, "Exited");
            }
            const newSrc = p.join(newRepo!, "src");
            yield* fs.makeDirectory(newSrc, { recursive: true });
            const promptAt = (cwd: string) => cc("UserPromptSubmit", "s1", { cwd });
            assert.notInclude(yield* promptAt(newRepo!), "leaf session set");
            yield* cmdSessionSet([namedRepo!], [], homeRepo!);
            for (const known of [homeRepo!, namedRepo!, dir]) {
              assert.notInclude(yield* promptAt(known), "leaf session set");
            }
            const said = yield* promptAt(newSrc);
            const canonicalNew = yield* canonicalPath(newRepo!);
            assert.include(said, "leaf session set");
            assert.include(said, canonicalNew);
            assert.notInclude(yield* promptAt(newRepo!), "leaf session set");
          }).pipe(
            Effect.provide(
              makeContractLayer(
                claudeEnv(stateHome, "s1", { XDG_CONFIG_HOME: configHome }),
              ),
            ),
          );
        }),
      ),
  );

  it.live(
    "complete interaction recovery lifecycle from comment arrival through watch wake, prompt delivery, reminder, close refusals, and thread reply settlement",
    () =>
      withClaude(
        "leaf-hc-recov-",
        ({ at }) =>
          Effect.gen(function* () {
            const thread = yield* Thread;
            const leases = yield* Leases;
            const home = yield* StateHome;
            const page = yield* initPage(at("page"), {
              html: PAGE_HTML.replace(
                "<p>Content</p>",
                '<lf-group id="g" label="Pick one"><lf-options id="choice"><lf-option id="a">A</lf-option></lf-options></lf-group>',
              ),
              stamp: true,
            });

            // 1. Stop with nothing pending returns empty.
            assert.strictEqual(yield* cc("Stop"), "");

            // 2. User comments -> page close refuses on unacknowledged event.
            const sent = yield* say(page, "Add the camera first.");
            const closeBeforePickup = yield* cmdClose(page).pipe(Effect.flip);
            assert.instanceOf(closeBeforePickup, RefusedError);
            assert.include(
              closeBeforePickup.reason,
              "1 event not acknowledged, so the page cannot close yet.",
            );

            // 3. Watch wakes session quoting user's comment.
            yield* serveFixture(page, 1);
            const woke = yield* watchOnce("claude-code", "Stop");
            assert.strictEqual(
              woke,
              `${page} has new input, which arrives with this message. The user wrote “Add the camera first.”`,
            );

            // 4. Prompt delivers inline with instruction line, JSON block, handling clauses, and answer.ref.
            const promptCtx = yield* ccCtx("UserPromptSubmit");
            const sep = promptCtx.indexOf("\n\n");
            const instruction = promptCtx.slice(0, sep);
            const block = readJsonBlock(promptCtx.slice(sep + 2));
            assert.isDefined(block);
            assert.strictEqual(
              instruction,
              "Leaf has new input for your turn. Read this complete delivery before answering.",
            );
            const [envelopeRaw, attention] = block!;
            const envelope = envelopeRaw as Record<string, unknown>;
            assert.strictEqual(envelope["ack"], "confirmed");
            assert.isNull(envelope["acknowledge"]);
            assert.strictEqual(attention, "");
            const [batch] = batchesOf(envelope);
            assert.strictEqual(batch!.page, page);
            const [ev] = batch!.events;
            assert.strictEqual(ev!["id"], sent.id);
            const answer = ev!["answer"] as {
              kind: string;
              parent: string;
              responds: string;
              ref: string;
            };
            assert.strictEqual(answer.kind, "reply");
            assert.strictEqual(answer.ref, answerRef(page, sent.id, "s1"));

            // 5. Stop closes turn (confirming delivery), watch wakes with owed-answer reminder.
            yield* leases.takeLease(home.sessionLeasePath("s1", "wait"));
            assert.strictEqual(yield* cc("Stop"), "");
            const remindedWake = yield* watchOnce("claude-code", "Stop");
            assert.isNotNull(remindedWake);
            assert.include(
              remindedWake!,
              `${page}: your turn left 1 user update with no answer (\`leaf thread reply ${answer.ref}\`)`,
            );
            assert.include(remindedWake!, "The user wrote “Add the camera first.”");

            // 6. Prompt reminds of acknowledged owed update; page close refuses on owed answer.
            const remindedPrompt = yield* ccCtx("UserPromptSubmit");
            assert.include(remindedPrompt, "Leaf needs attention:");
            assert.include(
              remindedPrompt,
              `1 acknowledged user update with no answer (\`leaf thread reply ${answer.ref}\`).`,
            );
            assert.include(
              remindedPrompt,
              "`leaf page state <page>` lists what is owed, and `leaf page state <page> <message>` reads a thread's history.",
            );
            const closeBeforeAnswer = yield* cmdClose(page).pipe(Effect.flip);
            assert.instanceOf(closeBeforeAnswer, RefusedError);
            assert.include(
              closeBeforeAnswer.reason,
              `1 acknowledged user update with no answer (\`leaf thread reply ${answer.ref}\`); answer before closing.`,
            );

            // 7. Answering via answer.ref settles thread; Stop exits cleanly.
            const reply = yield* thread.postAnswer(answer.ref, {
              done: true,
              text: "I will add the camera first.",
            });
            assert.strictEqual(reply.kind, "reply");
            assert.strictEqual(reply["responds"], sent.id);
            assert.strictEqual(yield* cc("Stop"), "");
          }),
        { interactive: true },
      ),
  );

  it.live(
    "Pi prompt & Stop name answer ref without redelivering, and a new owner gets predecessor's unanswered update inline under a fresh ref",
    () =>
      withTempEnv("leaf-hc-ref-", ({ at, dir, stateHome }) =>
        Effect.gen(function* () {
          // 1. Pi prompt and Stop name reply ref + state command with no <leaf-delivery.
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("pi-rem"));
            const asked = yield* say(page, "why B?");
            yield* receiveThrough(page, asked.seq, "s-pi");
            const ref = answerRef(page, asked.id, "s-pi");
            for (const name of ["UserPromptSubmit", "UserPromptSubmit", "Stop"]) {
              const ctx = yield* piCtx(name, "s-pi");
              assert.include(ctx, `\`leaf thread reply ${ref}\``);
              assert.include(ctx, "`leaf page state <page> <message>`");
              assert.notInclude(ctx, "<leaf-delivery");
            }
          }).pipe(inPi(stateHome, "s-pi"));

          // 2. New owner s2 receives predecessor s1's unanswered update inline with a fresh ref.
          const page = yield* Effect.gen(function* () {
            const page = yield* initPage(at("handoff"));
            const asked = yield* say(page, "why B?");
            yield* receiveThrough(page, asked.seq, "s1");
            return { page, askedId: asked.id };
          }).pipe(inClaude(stateHome, "s1"));
          yield* Effect.gen(function* () {
            const presence = yield* Presence;
            const delivery = yield* Delivery;
            const sessions = yield* Sessions;
            const thread = yield* Thread;
            const originalRef = answerRef(page.page, page.askedId, "s1");
            yield* claimAs(
              page.page,
              { name: "claude-code", session: "s2", agent: "Claude" },
              dir,
            );
            const beforeWork = (yield* presence.readWork(
              page.page,
              yield* readEvents(page.page),
            )).work;
            assert.isUndefined(beforeWork.answerByInput.get(page.askedId)?.ref);
            const fresh1 = yield* say(page.page, "why C?");
            const fresh2 = yield* say(page.page, "why D?");
            const captured = yield* withPageTransaction(page.page, {}, (txn) =>
              delivery
                .batchData(page.page, txn, [fresh1, fresh2])
                .pipe(Effect.flatMap((b) => delivery.recordDelivery([b]))),
            );
            yield* sessions.openTurn("s2");
            yield* delivery.receive(captured, "s2");
            yield* sessions.promptTurn("s2");
            const ctx = yield* ccCtx("UserPromptSubmit", "s2");
            for (const ev of captured.batches[0]!.events) {
              const ref = (ev["answer"] as { ref: string }).ref;
              assert.include(ctx, `\`leaf thread reply ${ref}\``);
            }
            const handedEnv = inlinedOf(ctx);
            const readHanded = yield* delivery.readDelivery(String(handedEnv["id"]));
            assert.deepStrictEqual(
              readHanded.batches[0]!.events.map((e) => e["id"]),
              [page.askedId],
            );
            const newRef = (
              batchesOf(handedEnv)[0]!.events[0]!["answer"] as { ref: string }
            ).ref;
            assert.notStrictEqual(newRef, originalRef);
            assert.strictEqual(newRef, answerRef(page.page, page.askedId, "s2"));
            yield* thread.postAnswer(newRef, { done: true, text: "Because." });
            const afterWork = (yield* presence.readWork(
              page.page,
              yield* readEvents(page.page),
            )).work;
            assert.notInclude(
              afterWork.answers.map((a) => a.input),
              page.askedId,
            );
          }).pipe(inClaude(stateHome, "s2"));
        }),
      ),
  );
});

// ============================================================================
// Group E: Concurrency, lock serialization, preemption, and hook deadlines
// ============================================================================

describe("hooks contracts: concurrency, preemption, and deadlines", () => {
  it.live(
    "hook snapshot serializes ack and reply under the page lock, and pickup skips responses settled after planning",
    () =>
      withTempEnv("leaf-hc-serial-", ({ p, at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Ack + reply writer contends on events.jsonl while readPlans holds the page transaction lock.
          let armWriter = false;
          let writerStarted = false;
          let lockProved = false;
          let writerFiber: Fiber.Fiber<void, unknown> | undefined;
          let pageRef = "";
          let askedId = "";
          let frozenBatch: Record<string, unknown> | undefined;
          let fileLockRef: FileLock["Service"] | undefined;
          let settleEffect: Effect.Effect<void, unknown> = Effect.void;
          yield* Effect.gen(function* () {
            const hookTransport = yield* HookTransport;
            const presence = yield* Presence;
            const delivery = yield* Delivery;
            const thread = yield* Thread;
            const fileLock = yield* FileLock;
            fileLockRef = fileLock;
            const ctx = yield* Effect.context<
              FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
            >();
            const claimed = yield* initPage(at("serial"));
            pageRef = claimed;
            const asked = yield* say(claimed, "why B?");
            askedId = asked.id;
            const [initialPlans] = yield* hookTransport.readPlans("s1");
            const [batch] = initialPlans.flatMap((p) => (p.batch ? [p.batch] : []));
            const recorded = yield* delivery.recordDelivery([batch!]);
            frozenBatch = recorded.batches[0]! as unknown as Record<string, unknown>;
            settleEffect = Effect.gen(function* () {
              yield* withPageTransaction(pageRef, {}, (txn) =>
                delivery.receiveOne(txn, frozenBatch as never, "s1"),
              );
              yield* thread.postReply(
                pageRef,
                { parent: askedId, responds: askedId },
                { text: "Because B preserves the invariant" },
              );
            }).pipe(Effect.provideContext(ctx));
            armWriter = true;
            const [plans] = yield* hookTransport.readPlans("s1");
            armWriter = false;
            assert.isDefined(writerFiber);
            yield* Fiber.join(writerFiber!);
            assert.isTrue(
              lockProved,
              "settlement writer did not observe held page lock",
            );
            assert.deepStrictEqual(plans[0]!.owed, []);
            assert.deepStrictEqual(
              plans[0]!.pending.map((e) => e.id),
              [asked.id],
            );
            yield* withPageTransaction(claimed, {}, (txn) =>
              Effect.gen(function* () {
                const after = yield* presence.readWork(claimed, txn.events);
                assert.deepStrictEqual(after.work.answers, []);
                assert.isAtLeast(txn.cursor, asked.seq);
              }),
            );

            // 2. pickUpAcknowledged does not restamp a response settled after planning.
            const settledPage = yield* initPage(at("settled"));
            const already = yield* say(settledPage, "Already handled");
            const [plansBefore] = yield* hookTransport.readPlans("s1");
            const settledBatch = plansBefore.find(
              (p) => p.page === settledPage,
            )!.batch!;
            const frozenSettled = (yield* delivery.recordDelivery([settledBatch]))
              .batches[0]!;
            yield* withPageTransaction(settledPage, {}, (txn) =>
              delivery.receiveOne(txn, frozenSettled, "s1"),
            );
            const [owedPlans] = yield* hookTransport.readPlans("s1");
            const owedPlan = owedPlans.find((p) => p.page === settledPage)!;
            assert.isAbove(owedPlan.owed.length, 0);
            yield* thread.postReply(
              settledPage,
              { parent: already.id, responds: already.id },
              { text: "Handled" },
            );
            const before = yield* readEvents(settledPage);
            yield* hookTransport.pickUpAcknowledged("s1", [owedPlan]);
            assert.deepStrictEqual(yield* readEvents(settledPage), before);
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapPresence: (real) => ({
                ...real,
                readWork: (pageDir, events) =>
                  Effect.gen(function* () {
                    if (
                      armWriter &&
                      !writerStarted &&
                      pageDir === pageRef &&
                      fileLockRef
                    ) {
                      writerStarted = true;
                      const probed = yield* Deferred.make<void>();
                      writerFiber = yield* Effect.forkDetach(
                        Effect.gen(function* () {
                          lockProved = yield* fileLockRef!.probeHeld(
                            p.join(pageRef, EVENTS_FILE),
                          );
                          yield* Deferred.succeed(probed, undefined);
                          yield* settleEffect;
                        }),
                      );
                      yield* Deferred.await(probed);
                    }
                    return yield* real.readWork(pageDir, events);
                  }),
              }),
            }),
          );
        }),
      ),
  );

  it.live(
    "newer Pi prompt supersedes Stop policy before emitting output, recording pickups, or closing the turn",
    () =>
      withTempEnv("leaf-hc-supersede-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          for (const phase of ["afterReadPlans", "beforeCloseTurn"] as const) {
            let sessionsRef: Sessions["Service"] | undefined;
            let newer: SessionLifecycle | null = null;
            let armed = false;
            yield* Effect.gen(function* () {
              const sessions = yield* Sessions;
              sessionsRef = sessions;
              const page = yield* initPage(at(`pi-${phase}`));
              yield* sessions.promptTurn("s1");
              yield* say(page, "For the new prompt");
              armed = true;
              const out = yield* pi("Stop");
              armed = false;
              assert.strictEqual(out, "");
              assert.isNotNull(newer);
              assert.deepStrictEqual(yield* sessions.readLifecycle("s1"), newer);
              assert.isFalse(yield* hasPickup(page));
              assert.strictEqual(yield* ackThrough(page), 0);
            }).pipe(
              Effect.provide(
                makeContractLayer(piEnv(stateHome, "s1", { LEAF_PI_WATCH: "1" }), {
                  wrapPresence: (real) => ({
                    ...real,
                    readWork: (pageDir, events) =>
                      real.readWork(pageDir, events).pipe(
                        Effect.tap(() =>
                          armed &&
                          phase === "afterReadPlans" &&
                          newer === null &&
                          sessionsRef
                            ? sessionsRef.promptTurn("s1").pipe(
                                Effect.tap((lc) =>
                                  Effect.sync(() => {
                                    newer = lc;
                                  }),
                                ),
                                Effect.asVoid,
                                Effect.ignore,
                              )
                            : Effect.void,
                        ),
                      ),
                  }),
                  wrapHookTransport: (real) => ({
                    ...real,
                    carryTurn: (harness, event, sid, payload, expected, opts) =>
                      real.carryTurn(harness, event, sid, payload, expected, opts).pipe(
                        Effect.tap((ended) =>
                          armed && phase === "beforeCloseTurn" && ended && sessionsRef
                            ? sessionsRef.promptTurn(sid).pipe(
                                Effect.tap((lc) =>
                                  Effect.sync(() => {
                                    newer = lc;
                                  }),
                                ),
                                Effect.asVoid,
                                Effect.ignore,
                              )
                            : Effect.void,
                        ),
                      ),
                  }),
                }),
              ),
            );
          }
        }),
      ),
  );

  it.live(
    "hook aborted before ack confirms nothing so retry hands over both pages, and replaced turn receives a pointer with no pickup",
    () =>
      withTempEnv("leaf-hc-abort-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Aborted before receiveHeld: nothing emitted, ack remains 0, retry delivers both pages.
          let abortReceive = false;
          yield* Effect.gen(function* () {
            const claimed = yield* initPage(at("claimed"));
            const sibling = yield* initPage(at("sibling"));
            for (const page of [claimed, sibling]) {
              yield* say(page, "Please answer");
            }
            abortReceive = true;
            const out: Array<string> = [];
            const exit = yield* Effect.exit(
              (yield* Hooks).cmdHook(
                "claude-code",
                { hook_event_name: "UserPromptSubmit", session_id: "s1" },
                {
                  emit: (line) => Effect.sync(() => void out.push(line)),
                },
              ),
            );
            abortReceive = false;
            assert.isTrue(Exit.isFailure(exit));
            assert.deepStrictEqual(out, []);
            assert.strictEqual(yield* ackThrough(claimed), 0);
            assert.strictEqual(yield* ackThrough(sibling), 0);
            const retryOut = yield* cc("UserPromptSubmit");
            const retry = inlinedOf(hookContext(retryOut));
            assert.deepStrictEqual(
              batchesOf(retry).map((b) => b.events.length),
              [1, 1],
            );
            for (const batch of batchesOf(retry)) {
              for (const ev of batch.events) {
                assert.isTrue(yield* handed(batch.page, String(ev["id"])));
              }
            }
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapDelivery: (real) => ({
                ...real,
                receiveHeld: (payload, sid, expected, opts) =>
                  abortReceive
                    ? Effect.die(new Error("the harness's timeout"))
                    : real.receiveHeld(payload, sid, expected, opts),
              }),
            }),
          );

          // 2. Replaced turn during receiveHeld: falls back to pointer with no ack or pickup.
          let sessionsRef: Sessions["Service"] | undefined;
          let replaceTurn = false;
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            sessionsRef = sessions;
            const page = yield* initPage(at("replaced"));
            const comment = yield* say(page, "Please answer");
            replaceTurn = true;
            const out = yield* cc("UserPromptSubmit", "s2");
            replaceTurn = false;
            assert.isDefined(pointedDeliveryId(hookContext(out)));
            assert.isBelow(yield* ackThrough(page), comment.seq);
            assert.isFalse(yield* hasPickup(page));
          }).pipe(
            inClaude(stateHome, "s2", {
              wrapDelivery: (real) => ({
                ...real,
                receiveHeld: (payload, sid, expected, opts) =>
                  Effect.gen(function* () {
                    if (replaceTurn && sessionsRef) {
                      yield* sessionsRef.closeTurn(sid).pipe(Effect.ignore);
                      const fresh = yield* sessionsRef
                        .promptTurn(sid)
                        .pipe(Effect.orElseSucceed(() => null));
                      assert.notDeepEqual(fresh, expected);
                    }
                    return yield* real.receiveHeld(payload, sid, expected, opts);
                  }),
              }),
            }),
          );
        }),
      ),
  );

  it.effect(
    "hook waits on no ack lock past CONFIRM_WITHIN and records no reminder past its deadline",
    () =>
      withTempEnv("leaf-hc-deadline-", ({ p, at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Claude Code prompt: sibling locked until CONFIRM_WITHIN expires; claimed delivered inline, sibling stays pending.
          let fileLockRef: FileLock["Service"] | undefined;
          let siblingPath = "";
          let lockScope: Scope.Closeable | undefined;
          let lockSiblingOnRecord = false;
          let waitingOnSibling: Deferred.Deferred<void> | undefined;
          yield* Effect.gen(function* () {
            const fileLock = yield* FileLock;
            fileLockRef = fileLock;
            waitingOnSibling = yield* Deferred.make<void>();
            const claimed = yield* initPage(at("a-claimed"));
            const sibling = yield* initPage(at("b-sibling"));
            siblingPath = sibling;
            for (const page of [claimed, sibling]) {
              yield* say(page, "Please answer");
            }
            lockScope = yield* Scope.make();
            lockSiblingOnRecord = true;
            const fiber = yield* Effect.forkChild(cc("UserPromptSubmit"));
            // Wait until a-claimed is confirmed and receiveHeld has entered b-sibling's contended lock.
            yield* Deferred.await(waitingOnSibling);
            yield* Effect.yieldNow;
            for (let i = 0; i < 22; i++) {
              yield* TestClock.adjust("500 millis");
            }
            const out = yield* Fiber.join(fiber);
            lockSiblingOnRecord = false;
            const envelope = inlinedOf(hookContext(out));
            assert.deepStrictEqual(
              batchesOf(envelope).map((b) => b.page),
              [claimed],
            );
            yield* Scope.close(lockScope, Exit.void);
            assert.isTrue(yield* hasPickup(claimed));
            assert.strictEqual(yield* ackThrough(sibling), 0);
            assert.isFalse(yield* hasPickup(sibling));

            // Zero/past deadline refuses immediately even when unlocked.
            const expired = yield* withPageTransaction(
              sibling,
              { deadline: "0 millis" },
              () => Effect.void,
            ).pipe(Effect.flip);
            assert.instanceOf(expired, LockTimeoutError);
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapFileLock: (real) => ({
                ...real,
                withLock: (filePath, use, opts) =>
                  Effect.gen(function* () {
                    if (
                      lockSiblingOnRecord &&
                      opts?.deadline !== undefined &&
                      filePath === p.join(siblingPath, EVENTS_FILE) &&
                      waitingOnSibling
                    ) {
                      yield* Deferred.succeed(waitingOnSibling, undefined);
                    }
                    return yield* real.withLock(filePath, use, opts);
                  }),
              }),
              wrapDelivery: (real) => ({
                ...real,
                recordDelivery: (batches) =>
                  real.recordDelivery(batches).pipe(
                    Effect.tap(() =>
                      lockSiblingOnRecord && fileLockRef && lockScope
                        ? fileLockRef
                            .acquire(p.join(siblingPath, EVENTS_FILE), {
                              openExisting: true,
                            })
                            .pipe(
                              Scope.provide(lockScope),
                              Effect.asVoid,
                              Effect.ignore,
                            )
                        : Effect.void,
                    ),
                  ),
              }),
            }),
          );

          // 2. Pi Stop: sibling locked + clock past deadline -> output still prints, reminder not recorded.
          let piLockRef: FileLock["Service"] | undefined;
          let piSiblingPath = "";
          let piLockScope: Scope.Closeable | undefined;
          let lockOnReceive = false;
          yield* Effect.gen(function* () {
            const fileLock = yield* FileLock;
            piLockRef = fileLock;
            const claimed = yield* initPage(at("pi-claimed"));
            const sibling = yield* initPage(at("pi-sibling"));
            piSiblingPath = sibling;
            const owed = yield* say(sibling, "Still owed");
            yield* receiveThrough(sibling, owed.seq, "s-pi");
            yield* say(claimed, "Please answer");
            const before = yield* readEvents(sibling);
            piLockScope = yield* Scope.make();
            lockOnReceive = true;
            const out = yield* pi("Stop", "s-pi");
            lockOnReceive = false;
            yield* Scope.close(piLockScope, Exit.void);
            const ctx = hookContext(out);
            assert.include(ctx, "Please answer");
            assert.include(ctx, sibling);
            assert.deepStrictEqual(yield* readEvents(sibling), before);
          }).pipe(
            inPi(stateHome, "s-pi", {
              wrapDelivery: (real) => ({
                ...real,
                receiveHeld: (payload, sid, expected, opts) =>
                  real.receiveHeld(payload, sid, expected, opts).pipe(
                    Effect.tap(() =>
                      lockOnReceive && piLockRef && piLockScope
                        ? Effect.gen(function* () {
                            yield* piLockRef!
                              .acquire(p.join(piSiblingPath, EVENTS_FILE), {
                                openExisting: true,
                              })
                              .pipe(
                                Scope.provide(piLockScope!),
                                Effect.asVoid,
                                Effect.ignore,
                              );
                            yield* TestClock.adjust("15 seconds");
                          })
                        : Effect.void,
                    ),
                  ),
              }),
            }),
          );
        }),
      ),
  );

  it.effect(
    "hook past CONFIRM_WITHIN hands over a deadline pointer; --no-ack leaves turn closed while read confirms in a fresh turn",
    () =>
      withTempEnv("leaf-hc-slow-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          const env = claudeEnv(stateHome);
          const { page, event, deliveryId, closed } = yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("slow"));
            const event = yield* say(page, "Please answer");
            const out = yield* cc("UserPromptSubmit");
            const deliveryId = pointedDeliveryId(hookContext(out));
            assert.isDefined(deliveryId);
            assert.isBelow(yield* ackThrough(page), event.seq);
            const [offer] = yield* readObservations(page, { types: ["hook_delivery"] });
            assert.deepStrictEqual(
              [offer!["delivery"], offer!["route"], offer!["reason"]],
              [deliveryId, "pointer", "deadline"],
            );
            yield* sessions.closeTurn("s1");
            const closed = (yield* sessions.readLifecycle("s1"))!;
            return { page, event, deliveryId: deliveryId!, closed };
          }).pipe(
            Effect.provide(
              makeContractLayer(env, {
                wrapDelivery: (real) => ({
                  ...real,
                  recordDelivery: (batches) =>
                    TestClock.adjust("10 seconds").pipe(
                      Effect.andThen(real.recordDelivery(batches)),
                    ),
                }),
              }),
            ),
          );

          // `delivery read --no-ack` leaves closed turn untouched and confirms nothing.
          const noAckCli = yield* runMainCli(
            ["delivery", "read", deliveryId, "--no-ack"],
            { env },
          );
          assert.strictEqual(noAckCli.exitCode, 0, noAckCli.stderr || noAckCli.stdout);
          const noAckBody = JSON.parse(noAckCli.stdout) as Record<string, unknown>;
          assert.strictEqual(noAckBody["id"], deliveryId);
          assert.strictEqual(noAckBody["ack"], "required");
          yield* Effect.gen(function* () {
            assert.deepStrictEqual(
              yield* (yield* Sessions).readLifecycle("s1"),
              closed,
            );
            assert.isBelow(yield* ackThrough(page), event.seq);
            assert.isFalse(yield* hasPickup(page));
          }).pipe(Effect.provide(makeContractLayer(env)));

          // Confirming `delivery read` opens a fresh unnamed turn, queues delivery-acknowledged, and stamps pickup.
          const ackCli = yield* runMainCli(["delivery", "read", deliveryId], { env });
          assert.strictEqual(ackCli.exitCode, 0, ackCli.stderr || ackCli.stdout);
          const ackBody = JSON.parse(ackCli.stdout) as Record<string, unknown>;
          assert.strictEqual(ackBody["ack"], "confirmed");
          assert.isUndefined(ackBody["findings"]);
          yield* Effect.gen(function* () {
            const heard = yield* queuedAgentLines("s1");
            assert.strictEqual(heard.length, 1);
            assert.isTrue(
              heard[0]!.startsWith(
                `Leaf's note on \`leaf delivery read\` (${deliveryId}): delivery ${deliveryId} acknowledged`,
              ),
            );
            const current = (yield* (yield* Sessions).readLifecycle("s1"))!;
            assert.strictEqual(current.turn.kind, "open");
            const closedTurnId =
              closed.turn.kind !== "unstarted" ? closed.turn.id : null;
            const currentTurnId = current.turn.kind === "open" ? current.turn.id : null;
            assert.notStrictEqual(currentTurnId, closedTurnId);
            assert.strictEqual(yield* ackThrough(page), event.seq);
            const pickups = selectPickups(yield* readEvents(page), { phase: null });
            const last = pickups[pickups.length - 1]!;
            assert.deepStrictEqual(
              [last.kind, last["events"], last["turn"]],
              ["pickup", [event.id], currentTurnId],
            );
          }).pipe(Effect.provide(makeContractLayer(env)));
        }),
      ),
  );

  it.live(
    "hook handover commits its pickup under the session lock before session end",
    () =>
      withTempEnv("leaf-hc-endlock-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let sessionsRef: Sessions["Service"] | undefined;
          let fileLockRef: FileLock["Service"] | undefined;
          let homeRef: StateHome["Service"] | undefined;
          let endFiber: Fiber.Fiber<void, unknown> | undefined;
          let ended = false;
          let inReceive = false;
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const fileLock = yield* FileLock;
            const home = yield* StateHome;
            sessionsRef = sessions;
            fileLockRef = fileLock;
            homeRef = home;
            const page = yield* initPage(at("page"));
            const event = yield* say(page, "Please answer");
            const out = yield* cc("UserPromptSubmit");
            assert.isDefined(inlinedOf(hookContext(out)));
            assert.isDefined(endFiber);
            yield* Fiber.join(endFiber!);
            assert.isTrue(ended);
            assert.isTrue(yield* handed(page, event.id));
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapDelivery: (real) => ({
                ...real,
                receiveHeld: (payload, sid, expected, opts) =>
                  Effect.sync(() => {
                    inReceive = true;
                  }).pipe(
                    Effect.andThen(real.receiveHeld(payload, sid, expected, opts)),
                    Effect.ensuring(
                      Effect.sync(() => {
                        inReceive = false;
                      }),
                    ),
                  ),
              }),
              wrapFileLock: (real) => ({
                ...real,
                withLock: (filePath, use, opts) =>
                  real.withLock(
                    filePath,
                    (lock) =>
                      Effect.gen(function* () {
                        if (
                          inReceive &&
                          !endFiber &&
                          sessionsRef &&
                          fileLockRef &&
                          homeRef &&
                          filePath === homeRef.sessionLockPath("s1")
                        ) {
                          const started = yield* Deferred.make<void>();
                          endFiber = yield* Effect.forkDetach(
                            Effect.gen(function* () {
                              yield* Deferred.succeed(started, undefined);
                              yield* sessionsRef!.endSession("s1");
                              ended = true;
                            }),
                          );
                          yield* Deferred.await(started);
                          assert.isTrue(
                            yield* fileLockRef.probeHeld(homeRef.sessionLockPath("s1")),
                          );
                          assert.isFalse(ended);
                          const lc = yield* sessionsRef
                            .readLifecycle("s1")
                            .pipe(Effect.orDie);
                          assert.isNotNull(lc);
                          assert.isNull(lc!.endedAt);
                        }
                        return yield* use(lock);
                      }),
                    opts,
                  ),
              }),
            }),
          );
        }),
      ),
  );
});

// ============================================================================
// Group F: Protocol renewal, unreadable logs, broken packages, foreign-Leaf guards
// ============================================================================

describe("hooks contracts: protocol renewal, unreadable pages, broken packages, foreign-Leaf guards", () => {
  it.live(
    "newer-protocol pages deliver nothing in watches or prompts, still remind of owed debt without writing, and resume once writable; older-protocol pages auto-renew on prompt",
    () =>
      withTempEnv("leaf-hc-proto-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Newer-protocol page: watch/wait/waitingDelivery deliver nothing; prompt refuses input, restores once layer writable.
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("newer-input"));
            const savedLayer = yield* readLayerRecord(page);
            assert.isNotNull(savedLayer);
            const comment = yield* say(page, "Please answer");
            yield* serveFixture(page, 1);
            yield* vendoredAtProtocol(page, { newer: true });
            assert.isNull(yield* watchOnce("claude-code", "Stop"));
            assert.isNull(yield* waitingDelivery("s1"));
            const waitRes = yield* waitSilent(page);
            assert.strictEqual(waitRes.exitCode, 2);
            const refusedCtx = yield* ccCtx("UserPromptSubmit");
            assert.include(refusedCtx, "page protocol");
            assert.isUndefined(inlineDelivery(refusedCtx));
            assert.isBelow(yield* ackThrough(page), comment.seq);

            // Restoring current layer.json lets the next prompt hand over inline.
            yield* writeLayerRecord(page, savedLayer!);
            const restoredCtx = yield* ccCtx("UserPromptSubmit");
            assert.isDefined(inlineDelivery(restoredCtx));
            assert.isTrue(yield* handed(page, comment.id));
          }).pipe(inClaude(stateHome, "s1", { interactive: true }));

          // 2. Newer-protocol page with acked debt: leftOwed returns empty, prompt reminds with reply ref & writes nothing.
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(at("newer-debt"));
            const asked = yield* say(page, "still working?");
            yield* receiveThrough(page, asked.seq, "s-debt");
            yield* sessions.closeTurn("s-debt");
            assert.deepStrictEqual(yield* leftOwedIds(page), [asked.id]);
            yield* vendoredAtProtocol(page, { newer: true });
            assert.deepStrictEqual(yield* leftOwedIds(page), []);
            const logged = yield* readEvents(page);
            const ctx = yield* ccCtx("UserPromptSubmit", "s-debt");
            assert.include(ctx, "page protocol");
            assert.include(
              ctx,
              `\`leaf thread reply ${answerRef(page, asked.id, "s-debt")}\``,
            );
            assert.notInclude(ctx, "<leaf-delivery");
            assert.deepStrictEqual(yield* readEvents(page), logged);
          }).pipe(inClaude(stateHome, "s-debt"));

          // 3. Older-protocol page auto-renews on first prompt and hands over waiting input.
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("older-renew"));
            const comment = yield* say(page, "Please answer");
            yield* vendoredAtProtocol(page);
            const ctx = yield* ccCtx("UserPromptSubmit", "s-old");
            assert.isDefined(inlineDelivery(ctx));
            assert.notInclude(ctx, "page protocol");
            assert.isTrue(yield* handed(page, comment.id));
            assert.isNull(yield* writeRefusal(page));
          }).pipe(inClaude(stateHome, "s-old"));
        }),
      ),
  );

  it.live.each([
    {
      label: "unknown event kind",
      reason: "its log holds events of types this Leaf doesn't know: todo_status",
      corrupt: (page: string) =>
        Effect.gen(function* () {
          yield* appendRawEvent(page, {
            kind: "todo_status",
            author: "agent",
            task: "462fa574",
            state: "done",
            attention: false,
          });
          yield* vendoredAtProtocol(page);
        }),
      defect: false,
    },
    {
      label: "revision missing activation",
      reason: "this Leaf finds no files for r1, a revision its log names",
      corrupt: (page: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const p = yield* Path.Path;
          yield* fs.writeFileString(p.join(page, EVENTS_FILE), "");
          yield* appendRawEvent(page, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Why?",
            attention: true,
          });
          yield* vendoredAtProtocol(page);
        }),
      defect: false,
    },
    {
      label: "missing stored revision files",
      reason: "it lacks the files of",
      corrupt: (page: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const p = yield* Path.Path;
          const revDir = p.join(page, REVISIONS_DIR);
          for (const entry of yield* fs.readDirectory(revDir)) {
            yield* fs.remove(p.join(revDir, entry), { recursive: true });
          }
        }),
      defect: false,
    },
    {
      label: "unexpected fold defect",
      reason: "TypeError: unexpected log shape",
      corrupt: () => Effect.void,
      defect: true,
    },
  ])(
    "hook names unreadable page ($label), carries on with sibling, and release clears the notice",
    ({ reason, corrupt, defect }) =>
      withTempEnv("leaf-hc-unrd-", ({ at, stateHome }) =>
        Effect.gen(function* () {
          let brokenPage = "";
          let throwDefect = false;
          yield* Effect.gen(function* () {
            const hookTransport = yield* HookTransport;
            const claimed = yield* initPage(at("broken"));
            brokenPage = claimed;
            yield* corrupt(claimed);
            const sibling = yield* initPage(at("sibling"));
            const waiting = yield* say(sibling, "And this one?");
            throwDefect = defect;
            const ctx = yield* ccCtx("UserPromptSubmit");
            assert.include(ctx, `${claimed}: Leaf can't read the page: ${reason}`);
            assert.include(ctx, `leaf page events ${claimed}`);
            assert.include(ctx, `Move ${claimed} to an unused name`);
            assert.isTrue(yield* handed(sibling, waiting.id));
            yield* hookTransport.newInput("s1");
            for (const event of ["PostToolBatch", "Stop"]) {
              yield* cc(event);
            }
            const released = yield* cmdRelease(claimed);
            assert.deepStrictEqual(released, { session: "s1" });
            const afterOut = yield* cc("UserPromptSubmit");
            assert.notInclude(afterOut, claimed);
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapPresence: (real) => ({
                ...real,
                readWork: (pageDir, events) =>
                  throwDefect && pageDir === brokenPage
                    ? Effect.die(new TypeError("unexpected log shape"))
                    : real.readWork(pageDir, events),
              }),
            }),
          );
        }),
      ),
  );

  it.live(
    "old log preserves user-added option words via `leaf page events`, and unreadable page with down server is named once",
    () =>
      withTempEnv("leaf-hc-oldlog-", ({ fs, p, at, stateHome }) =>
        Effect.gen(function* () {
          const env = claudeEnv(stateHome);
          const words = "Neither; ask Ana first";

          // 1. Old log with add + choose action events prints intact via `leaf page events`.
          const oldPage = yield* Effect.gen(function* () {
            const page = yield* initPage(at("old-opts"));
            yield* fs.writeFileString(p.join(page, EVENTS_FILE), "");
            for (const [verb, detail] of [
              ["add", { option: "choice-option-1", text: words }],
              ["choose", { value: ["choice-option-1"] }],
            ] as const) {
              yield* appendRawEvent(page, {
                kind: "action",
                author: "user",
                revision: 1,
                widget: "choice",
                verb,
                detail,
                answered: verb === "choose",
                attention: verb === "choose",
              });
            }
            yield* vendoredAtProtocol(page);
            const ctx = yield* ccCtx("UserPromptSubmit");
            assert.include(ctx, `leaf page events ${page}`);
            return page;
          }).pipe(Effect.provide(makeContractLayer(env)));
          const printed = yield* runMainCli(["page", "events", oldPage], { env });
          assert.strictEqual(printed.exitCode, 0, printed.stderr || printed.stdout);
          const details: Record<string, Record<string, unknown>> = {};
          for (const line of printed.stdout
            .split("\n")
            .filter((l) => l.trim().length > 0)) {
            const ev = JSON.parse(line) as Record<string, unknown>;
            if (ev["kind"] === "action") {
              details[String(ev["verb"])] = ev["detail"] as Record<string, unknown>;
            }
          }
          assert.deepStrictEqual(details["choose"]!["value"], [
            details["add"]!["option"],
          ]);
          assert.strictEqual(details["add"]!["text"], words);

          // 2. Unreadable page with down session server is named exactly once and server stays down.
          yield* Effect.gen(function* () {
            const pageServices = yield* PageServices;
            const page = yield* initPage(at("down-unrd"));
            yield* fs.writeFileString(p.join(page, EVENTS_FILE), "");
            yield* appendRawEvent(page, {
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Why?",
              attention: true,
            });
            yield* vendoredAtProtocol(page);
            yield* pageServices.writeService(page, {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port: 1,
              enabled: true,
              lifetime: "session",
              runtime: { path: yield* pluginRoot(), dirty: false },
              serverId: "dead-srv",
            });
            const ctx = yield* ccCtx("UserPromptSubmit", "s-down");
            assert.strictEqual(ctx.split("Leaf can't read the page").length - 1, 1);
            assert.isUndefined(yield* pageServices.runningServer(page));
          }).pipe(inClaude(stateHome, "s-down"));
        }),
      ),
  );

  it.live.each([
    {
      label: "missing local package directory",
      installed: false,
      named: "verdict' is not a directory",
      damage: (copy: string) =>
        FileSystem.FileSystem.use((fs) => fs.remove(copy, { recursive: true })),
    },
    {
      label: "awaits unknown verb",
      installed: false,
      named: "<lf-verdict>",
      damage: (copy: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const p = yield* Path.Path;
          const regPath = p.join(copy, "registry.json");
          const declared = JSON.parse(yield* fs.readFileString(regPath)) as Record<
            string,
            Record<string, unknown>
          >;
          declared["lf-verdict"]!["awaits"] = { value: "nope" };
          yield* fs.writeFileString(regPath, JSON.stringify(declared));
        }),
    },
    {
      label: "malformed $events.handling clause",
      installed: false,
      named: "handling",
      damage: (copy: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const p = yield* Path.Path;
          const regPath = p.join(copy, "registry.json");
          const declared = JSON.parse(yield* fs.readFileString(regPath)) as Record<
            string,
            unknown
          >;
          declared["$events"] = { handling: { comment: 3 } };
          yield* fs.writeFileString(regPath, JSON.stringify(declared));
        }),
    },
    {
      label: "deleted installed package snapshot",
      installed: true,
      named: "installed package 'verdict' has lost",
      damage: (copy: string) =>
        FileSystem.FileSystem.use((fs) => fs.remove(copy, { recursive: true })),
    },
  ])(
    "prompt names broken package ($label), delivers sibling, and delivers page once repaired",
    ({ installed, named, damage }) =>
      withTempEnv("leaf-hc-pkg-", ({ fs, p, at, stateHome }) =>
        Effect.gen(function* () {
          const env = claudeEnv(stateHome);
          const {
            abs: verdictAbs,
            rel: relVerdict,
            html: verdictHtml,
          } = yield* verdictSpec();
          const { claimed, broken, elsewhere, sent, copy } = yield* Effect.gen(
            function* () {
              const claimed = yield* initPage(at("claimed"));
              const elsewhere = yield* say(claimed, "And this one?");
              const brokenDir = at("broken");
              let copyPath: string;
              let selected: ReadonlyArray<string>;
              if (installed) {
                yield* cmdPackageInstall(verdictAbs);
                copyPath = yield* fs.realPath(
                  p.join(stateHome, "leaf", "packages", "names", "verdict"),
                );
                selected = ["reading", "verdict"];
              } else {
                selected = ["reading", relVerdict];
                copyPath = "";
              }
              const broken = yield* initPage(brokenDir, {
                selected,
                html: verdictHtml,
                stamp: true,
              });
              if (!installed) {
                copyPath = p.join(broken, PACKAGES_DIR, "verdict");
              }
              const sent = yield* say(broken, "Why?");
              return { claimed, broken, elsewhere, sent, copy: copyPath };
            },
          ).pipe(Effect.provide(makeContractLayer(env)));
          yield* damage(copy);

          // Fresh contract layer (clean RevisionCache) observes the broken package.
          yield* Effect.gen(function* () {
            const ctx = yield* ccCtx("UserPromptSubmit");
            const matching = ctx
              .split("\n")
              .filter((line) => line.includes(`- ${broken}: `));
            assert.strictEqual(matching.length, 1);
            const [line] = matching;
            assert.include(line!, "Leaf can't read the page");
            assert.include(line!, named);
            assert.include(line!, "leaf page init --package");
            assert.include(line!, "leaf package install");
            assert.isTrue(yield* handed(claimed, elsewhere.id));
            assert.isFalse(yield* handed(broken, sent.id));
          }).pipe(Effect.provide(makeContractLayer(env)));

          // Repair the package, then verify next prompt clears warning and delivers broken's comment.
          yield* Effect.gen(function* () {
            if (installed) {
              yield* cmdPackageInstall(verdictAbs);
            } else {
              yield* cmdInit(broken, { selected: ["reading", relVerdict] });
            }
          }).pipe(Effect.provide(makeContractLayer(env)));
          yield* Effect.gen(function* () {
            const ctx = yield* ccCtx("UserPromptSubmit");
            assert.notInclude(ctx, "Leaf can't read the page");
            assert.isTrue(yield* handed(broken, sent.id));
          }).pipe(Effect.provide(makeContractLayer(env)));
        }),
      ),
  );

  it.live(
    "Leaf fault on a sound package reads as a Leaf fault (ignoring broken CSS), and missing revision files read as earlier-Leaf unreadable",
    () =>
      withTempEnv("leaf-hc-fault-", ({ fs, p, at, stateHome }) =>
        Effect.gen(function* () {
          const { rel: relVerdict, html: verdictHtml } = yield* verdictSpec();

          // 1. Broken theme.css + Leaf defect -> reports Leaf fault, NOT package repair.
          let soundPage = "";
          let armFault = false;
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("sound"), {
              selected: ["reading", relVerdict],
              html: verdictHtml,
              stamp: true,
            });
            soundPage = page;
            yield* fs.writeFileString(
              p.join(page, PACKAGES_DIR, "verdict", "theme.css"),
              "p }",
            );
            armFault = true;
            const ctx = yield* ccCtx("UserPromptSubmit");
            armFault = false;
            assert.include(
              ctx,
              `${page}: Leaf can't read the page: Error: a fault of Leaf's`,
            );
            assert.notInclude(ctx, "leaf page init --package");
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapPresence: (real) => ({
                ...real,
                readWork: (pageDir, events) =>
                  armFault && pageDir === soundPage
                    ? Effect.die(new Error("a fault of Leaf's"))
                    : real.readWork(pageDir, events),
              }),
            }),
          );

          // 2. Page with revisions/ files deleted reads as earlier-Leaf unreadable ("Move <page> to an unused name").
          yield* Effect.gen(function* () {
            const presence = yield* Presence;
            const page = yield* initPage(at("no-revs"), {
              stamp: true,
            });
            const revDir = p.join(page, REVISIONS_DIR);
            for (const entry of yield* fs.readDirectory(revDir)) {
              yield* fs.remove(p.join(revDir, entry), { recursive: true });
            }
            const err = yield* presence
              .readWork(page, yield* readEvents(page))
              .pipe(Effect.flip);
            assert.instanceOf(err, RefusedError);
            assert.include(err.reason, "Leaf can't read the page:");
            assert.include(err.reason, `Move ${page} to an unused name`);
            assert.notInclude(err.reason, "leaf page init --package");
          }).pipe(inClaude(stateHome, "s-rev"));
        }),
      ),
  );

  it.live.each(["fold-defect", "missing-package", "malformed-clause"] as const)(
    "watch, wait, codex waitingDelivery, pages follower, and wakeSession skip unreadable pages (%s) while serving readable siblings",
    (mode) =>
      withTempEnv("leaf-hc-skip-", ({ fs, p, at, stateHome }) =>
        Effect.gen(function* () {
          const env = claudeEnv(stateHome);
          const { rel: relVerdict, html: verdictHtml } = yield* verdictSpec();
          const broken = yield* Effect.gen(function* () {
            if (mode === "fold-defect") {
              return yield* initPage(at("broken"));
            }
            const page = yield* initPage(at("broken"), {
              selected: ["reading", relVerdict],
              html: verdictHtml,
              stamp: true,
            });
            yield* say(page, "Why?");
            const pkgDir = p.join(page, PACKAGES_DIR, "verdict");
            if (mode === "missing-package") {
              yield* fs.remove(pkgDir, { recursive: true });
            } else {
              const regPath = p.join(pkgDir, "registry.json");
              const declared = JSON.parse(yield* fs.readFileString(regPath)) as Record<
                string,
                unknown
              >;
              declared["$events"] = { handling: { comment: 3 } };
              yield* fs.writeFileString(regPath, JSON.stringify(declared));
            }
            return page;
          }).pipe(Effect.provide(makeContractLayer(env)));
          const wrapFault =
            mode === "fold-defect"
              ? {
                  wrapPresence: (real: PresenceService): PresenceService => ({
                    ...real,
                    readWork: (pageDir, events) =>
                      pageDir === broken
                        ? Effect.die(new TypeError("corrupt fold"))
                        : real.readWork(pageDir, events),
                  }),
                }
              : {};

          // 1. waitingDelivery skips broken; sibling delivers via cmdWait & watchBetweenTurns; cmdPages runs cleanly.
          const nudged: Array<string> = [];
          yield* Effect.gen(function* () {
            const hooks = yield* Hooks;
            const claims = yield* Claims;
            const wake = yield* Wake;
            assert.isNull(yield* waitingDelivery("s1"));
            const sibling = yield* initPage(at("sibling"));
            const waiting = yield* say(sibling, "And this one?");
            yield* serveFixture(broken, 1);
            yield* serveFixture(sibling, 2);
            const waited = yield* waitSilent();
            assert.strictEqual(waited.exitCode, 0);
            const [batch] = batchesOf(waited.delivery!);
            assert.strictEqual(batch!.page, sibling);
            assert.deepStrictEqual(
              batch!.events.map((e) => e["id"]),
              [waiting.id],
            );

            // cmdPages runs cleanly without crashing on the broken page.
            const lines: Array<string> = [];
            yield* hooks.cmdPages({ session_id: "s1" }, "claude-code", {
              maxPasses: 1,
              emit: (line) => Effect.sync(() => void lines.push(line)),
            });
            assert.isAtLeast(lines.length, 1);

            // wakeSession skips broken and nudges only sibling.
            yield* (yield* Sessions).closeTurn("s1");
            yield* wake.wakeSession("s1");
            assert.strictEqual(nudged.length, 1);
            assert.include(nudged[0]!, sibling);
            assert.notInclude(nudged[0]!, broken);

            // Explicit `waitSilent(broken)` refuses with package repair guidance (for broken packages).
            if (mode !== "fold-defect") {
              const explicitErr = yield* cmdWait(broken).pipe(Effect.flip);
              assert.include(explicitErr.reason, "leaf page init --package");

              // After dropping sibling claim, `waitSilent()` with no other page refuses with repair guidance.
              yield* claims.remove(sibling);
              const fallbackErr = yield* cmdWait(undefined).pipe(Effect.flip);
              assert.include(fallbackErr.reason, "leaf page init --package");
            }
          }).pipe(
            Effect.provide(
              makeContractLayer(env, {
                interactive: true,
                ...wrapFault,
                nudge: (line) => {
                  nudged.push(line);
                  return true;
                },
              }),
            ),
          );
        }),
      ),
  );

  it.live(
    "claim with unknown harness holds page only while session lives, and bare shell cannot modify or start a held older-protocol page",
    () =>
      withTempEnv("leaf-hc-hold-", ({ fs, p, at, stateHome }) =>
        Effect.gen(function* () {
          // 1. Unknown harness name + ended session -> bare shell sees holder === null and cmdInit succeeds.
          const endedPage = yield* Effect.gen(function* () {
            const home = yield* StateHome;
            const sessions = yield* Sessions;
            const page = yield* initPage(at("future-harness"));
            const claimFile = PAGE_CLAIM.file(home.claimPath(page), p);
            const stored = JSON.parse(yield* fs.readFileString(claimFile)) as Record<
              string,
              unknown
            >;
            stored["harness"] = "a-harness-a-later-leaf-named";
            yield* sessions.endSession("s-end");
            yield* fs.writeFileString(claimFile, JSON.stringify(stored));
            return page;
          }).pipe(inClaude(stateHome, "s-end"));
          yield* Effect.gen(function* () {
            assert.isNull(yield* (yield* Claims).holder(endedPage));
            const res = yield* cmdInit(endedPage, { selected: [] });
            assert.deepStrictEqual(res.packages, []);
          }).pipe(inBare(stateHome));

          // 2. Held older-protocol page: bare shell renewLayer returns null; cmdInit / dryRun / startPage refuse with "is held by session s1"; holding session succeeds.
          const heldPage = yield* Effect.gen(function* () {
            const page = yield* initPage(at("held-old"), {
              selected: ["reading"],
            });
            yield* vendoredAtProtocol(page);
            return page;
          }).pipe(inClaude(stateHome, "s1"));
          yield* Effect.gen(function* () {
            assert.isNull(yield* renewLayer(heldPage, null));
            for (const op of [
              cmdInit(heldPage),
              cmdInit(heldPage, { dryRun: true }),
              startPage(heldPage, { claim: null }),
            ]) {
              const err = yield* op.pipe(Effect.flip);
              assert.instanceOf(err, RefusedError);
              assert.include(err.reason, "is held by session s1");
            }
            const refusal = yield* writeRefusal(heldPage);
            assert.isNotNull(refusal);
            assert.strictEqual(refusal!.code, "foreign-layer");
          }).pipe(inBare(stateHome));
          yield* Effect.gen(function* () {
            const res = yield* cmdInit(heldPage);
            assert.isNotEmpty(res.packages ?? []);
            assert.isNull(yield* writeRefusal(heldPage));
          }).pipe(inClaude(stateHome, "s1"));
        }),
      ),
  );

  it.live(
    "later Leaf refuses mutating or taking pages whose session hooks run an older protocol, while allowing released, preview, same-protocol, and removed-copy pages",
    () =>
      withTempEnv("leaf-hc-behind-", ({ fs, p, at, dir, stateHome }) =>
        Effect.gen(function* () {
          const copy = yield* canonicalPath(at("copy"));
          const expectedBin = `\`${copy}/bin/leaf\``;

          // 1. Held older-protocol page: server start, page init, page claim, task create all refused naming copy/bin/leaf; after hook catches up, renewLayer clears refusal.
          const env1 = claudeEnv(stateHome, "s1");
          const { page1, recorded1 } = yield* Effect.gen(function* () {
            const page = yield* initPage(at("held"));
            yield* hooksRanAnotherLeaf("s1", copy);
            yield* vendoredAtProtocol(page);
            const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
            return { page1: page, recorded1: bytes };
          }).pipe(Effect.provide(makeContractLayer(env1)));
          for (const args of [
            ["server", "start", page1],
            ["page", "init", page1],
            ["page", "claim", page1],
            ["task", "create", page1, "page", "--title", "Look into it"],
          ]) {
            const res = yield* runMainCli(args, { env: env1 });
            assert.strictEqual(
              res.exitCode,
              1,
              `expected refusal for ${args.join(" ")}`,
            );
            assert.include(JSON.parse(res.stdout).error, expectedBin);
            assert.deepStrictEqual(
              yield* fs.readFile(p.join(page1, LAYER_FILE)),
              recorded1,
            );
          }
          yield* Effect.gen(function* () {
            yield* (yield* Sessions).recordHookSeen("s1");
            yield* renewLayer(page1, yield* (yield* Harnesses).fromEnv);
            assert.isNull(yield* writeRefusal(page1));
          }).pipe(Effect.provide(makeContractLayer(env1)));

          // 2. s2 behind hooks cannot start/run/claim s1's older-protocol page; leaves layer, service, and s1's claim untouched.
          const env2 = claudeEnv(stateHome, "s2");
          const { page2, recorded2, s1Claim } = yield* Effect.gen(function* () {
            const page = yield* initPage(at("s1-owned"));
            yield* vendoredAtProtocol(page);
            const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
            const claim = (yield* (yield* Claims).read(page))?.claim;
            return { page2: page, recorded2: bytes, s1Claim: claim };
          }).pipe(Effect.provide(makeContractLayer(env1)));
          yield* hooksRanAnotherLeaf("s2", copy).pipe(
            Effect.provide(makeContractLayer(env2)),
          );
          for (const args of [
            ["server", "start", page2],
            ["server", "run", page2],
            ["page", "claim", page2],
          ]) {
            const res = yield* runMainCli(args, { env: env2 });
            assert.strictEqual(
              res.exitCode,
              1,
              `expected refusal for ${args.join(" ")}`,
            );
            assert.include(JSON.parse(res.stdout).error, expectedBin);
            assert.deepStrictEqual(
              yield* fs.readFile(p.join(page2, LAYER_FILE)),
              recorded2,
            );
          }
          yield* Effect.gen(function* () {
            assert.isUndefined(yield* (yield* PageServices).readService(page2));
            assert.deepStrictEqual(
              (yield* (yield* Claims).read(page2))?.claim,
              s1Claim,
            );
          }).pipe(Effect.provide(makeContractLayer(env2)));

          // 3. Released page at current protocol: behind-hooks session cannot take it via server start; CAN renew released older page.
          const env3 = claudeEnv(stateHome, "s3");
          const releasedCur = yield* Effect.gen(function* () {
            const page = yield* initPage(at("rel-cur"));
            yield* cmdRelease(page);
            yield* hooksRanAnotherLeaf("s3", copy);
            return page;
          }).pipe(Effect.provide(makeContractLayer(env3)));
          const startRel = yield* runMainCli(["server", "start", releasedCur], {
            env: env3,
          });
          assert.strictEqual(startRel.exitCode, 1);
          yield* Effect.gen(function* () {
            assert.isUndefined(yield* (yield* PageServices).readService(releasedCur));
            assert.isNull(yield* (yield* Claims).read(releasedCur));
            yield* vendoredAtProtocol(releasedCur);
            assert.isNull(
              yield* renewLayer(releasedCur, yield* (yield* Harnesses).fromEnv),
            );
            assert.isNull(yield* writeRefusal(releasedCur));
          }).pipe(Effect.provide(makeContractLayer(env3)));

          // 4. Session claims no page a newer Leaf made (leaves holder intact).
          const newerPage = yield* Effect.gen(function* () {
            const page = yield* initPage(at("newer-claim"));
            yield* vendoredAtProtocol(page, { newer: true });
            return page;
          }).pipe(Effect.provide(makeContractLayer(env1)));
          const claimNewer = yield* runMainCli(["page", "claim", newerPage], {
            env: claudeEnv(stateHome, "s4"),
          });
          assert.strictEqual(claimNewer.exitCode, 1);
          yield* Effect.gen(function* () {
            assert.strictEqual(
              (yield* (yield* Claims).read(newerPage))?.claim.id,
              "s1",
            );
          }).pipe(Effect.provide(makeContractLayer(env1)));

          // 5. Same-protocol copy or removed copy shares the session's pages and renews cleanly.
          for (const mode of ["same-protocol", "removed"] as const) {
            const sid = `s-${mode}`;
            const envMode = claudeEnv(stateHome, sid);
            const sameCopy = at(`copy-${mode}`);
            yield* Effect.gen(function* () {
              const page = yield* initPage(at(`share-${mode}`));
              if (mode === "same-protocol") {
                yield* hooksRanAnotherLeaf(sid, sameCopy, { older: false });
              } else {
                yield* (yield* Sessions).recordHookSeen(sid, sameCopy);
              }
              yield* vendoredAtProtocol(page);
              yield* cmdClaim(page);
              assert.isNull(yield* writeRefusal(page));
            }).pipe(Effect.provide(makeContractLayer(envMode)));
          }

          // 6. Developer preview moves to checkout's protocol even when hooks are behind.
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("dev-prev"), {
              selected: ["reading"],
            });
            yield* hooksRanAnotherLeaf("s-prev", copy);
            yield* vendoredAtProtocol(page);
            yield* markPreview(page);
            const initRes = yield* cmdInit(page);
            assert.isNotEmpty(initRes.packages ?? []);
            assert.isNull(yield* writeRefusal(page));
            yield* claimAs(
              page,
              { name: "claude-code", session: "s-prev", agent: "Claude" },
              dir,
            );
          }).pipe(inClaude(stateHome, "s-prev"));
        }),
      ),
  );

  it.live(
    "hook renewal skips pages taken by another session, skips developer previews, leaves unreadable pages running, serializes concurrent renewals, and yields to a newer Leaf's re-vendor",
    () =>
      withTempEnv("leaf-hc-renew-", ({ fs, p, at, dir, stateHome }) =>
        Effect.gen(function* () {
          // 1. Page taken by s2 after s1 listed it -> readPlans("s1") returns [[], []] without touching layer.json.
          const taken = yield* Effect.gen(function* () {
            const page = yield* initPage(at("taken"));
            yield* (yield* Sessions).recordHookSeen("s1", yield* pluginRoot());
            yield* vendoredAtProtocol(page);
            const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
            const stale = yield* (yield* Claims).held("s1");
            return { page, bytes, stale };
          }).pipe(inClaude(stateHome, "s1"));
          yield* claimAs(
            taken.page,
            { name: "claude-code", session: "s2", agent: "Claude" },
            dir,
          ).pipe(inClaude(stateHome, "s2"));
          yield* Effect.gen(function* () {
            const [plans, unreadable] = yield* (yield* HookTransport).readPlans("s1");
            assert.deepStrictEqual([plans, unreadable], [[], []]);
            assert.deepStrictEqual(
              yield* fs.readFile(p.join(taken.page, LAYER_FILE)),
              taken.bytes,
            );
          }).pipe(
            inClaude(stateHome, "s1", {
              wrapClaims: (real) => ({
                ...real,
                held: (sid) =>
                  sid === "s1" ? Effect.succeed(taken.stale) : real.held(sid),
              }),
            }),
          );

          // 2. readPlans skips renewing developer previews at an older protocol.
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("prev-skip"));
            yield* (yield* Sessions).recordHookSeen("s-ps", yield* pluginRoot());
            yield* vendoredAtProtocol(page);
            yield* markPreview(page);
            const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
            yield* (yield* HookTransport).readPlans("s-ps");
            assert.deepStrictEqual(yield* fs.readFile(p.join(page, LAYER_FILE)), bytes);
          }).pipe(inClaude(stateHome, "s-ps"));

          // 3. Unreadable page (unknown kind or deleted revisions) refuses renewLayer BEFORE touching serving.lock.
          for (const kind of ["renamed-type", "missing-revisions"] as const) {
            let servingTouched = false;
            yield* Effect.gen(function* () {
              const page = yield* initPage(at(`unrd-${kind}`));
              yield* (yield* Sessions).recordHookSeen("s-ur", yield* pluginRoot());
              if (kind === "renamed-type") {
                yield* appendRawEvent(page, {
                  kind: "todo_status",
                  author: "agent",
                  task: "462fa574",
                  state: "done",
                  attention: false,
                });
              } else {
                yield* fs.remove(p.join(page, REVISIONS_DIR), {
                  recursive: true,
                });
              }
              yield* vendoredAtProtocol(page);
              const bytes = yield* fs.readFile(p.join(page, LAYER_FILE));
              const harness = yield* (yield* Harnesses).fromEnv;
              const err = yield* renewLayer(page, harness).pipe(Effect.flip);
              assert.instanceOf(err, RefusedError);
              assert.isFalse(
                servingTouched,
                "serving lock was acquired for unreadable page",
              );
              assert.deepStrictEqual(
                yield* fs.readFile(p.join(page, LAYER_FILE)),
                bytes,
              );
            }).pipe(
              inClaude(stateHome, "s-ur", {
                wrapLeases: (real) => ({
                  ...real,
                  acquireServing: (p, opts) => {
                    servingTouched = true;
                    return real.acquireServing(p, opts);
                  },
                }),
              }),
            );
          }

          // 4. Two concurrent renewals take turns on serving.lock: second sees page already renewed and returns null.
          let acquireCalls = 0;
          let firstAcquired: Deferred.Deferred<void> | undefined;
          let secondWaiting: Deferred.Deferred<void> | undefined;
          yield* Effect.gen(function* () {
            firstAcquired = yield* Deferred.make<void>();
            secondWaiting = yield* Deferred.make<void>();
            const page = yield* initPage(at("two-renew"));
            yield* (yield* Sessions).recordHookSeen("s-2r", yield* pluginRoot());
            yield* vendoredAtProtocol(page);
            const harness = yield* (yield* Harnesses).fromEnv;
            const firstFiber = yield* Effect.forkChild(renewLayer(page, harness));
            yield* Deferred.await(firstAcquired);
            const secondFiber = yield* Effect.forkChild(renewLayer(page, harness));
            yield* Deferred.await(secondWaiting);
            const [first, second] = yield* Effect.all([
              Fiber.join(firstFiber),
              Fiber.join(secondFiber),
            ]);
            assert.deepStrictEqual([first, second], [null, null]);
            assert.isNull(yield* writeRefusal(page));
          }).pipe(
            inClaude(stateHome, "s-2r", {
              wrapLeases: (real) => ({
                ...real,
                acquireServing: (p, opts) => {
                  acquireCalls += 1;
                  const callNum = acquireCalls;
                  if (callNum === 1) {
                    return real.acquireServing(p, opts).pipe(
                      Effect.tap(() =>
                        Effect.gen(function* () {
                          yield* Deferred.succeed(firstAcquired!, undefined);
                          yield* Deferred.await(secondWaiting!);
                        }),
                      ),
                    );
                  }
                  return Deferred.succeed(secondWaiting!, undefined).pipe(
                    Effect.andThen(real.acquireServing(p, opts)),
                  );
                },
              }),
            }),
          );

          // 5. Re-vendor made first by a newer Leaf before page lock is acquired is NOT overwritten.
          let raced = false;
          let newerStampJson = "";
          let racePage = "";
          yield* Effect.gen(function* () {
            const page = yield* initPage(at("race-newer"));
            racePage = page;
            const orig = (yield* readLayerRecord(page))!;
            newerStampJson = `${JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
              packages: orig.packages,
            })}\n`;
            yield* vendoredAtProtocol(page);
            const harness = yield* (yield* Harnesses).fromEnv;
            const outcome = yield* renewLayer(page, harness);
            assert.isNull(outcome);
            assert.strictEqual(
              yield* fs.readFileString(p.join(page, LAYER_FILE)),
              newerStampJson,
            );
          }).pipe(
            inClaude(stateHome, "s-rn", {
              wrapFileLock: (real) => ({
                ...real,
                withLock: (filePath, use, opts) =>
                  Effect.gen(function* () {
                    if (!raced && opts?.directory && filePath === racePage) {
                      raced = true;
                      yield* fs
                        .writeFileString(p.join(racePage, LAYER_FILE), newerStampJson)
                        .pipe(Effect.orDie);
                    }
                    return yield* real.withLock(filePath, use, opts);
                  }),
              }),
            }),
          );
        }),
      ),
  );
});
