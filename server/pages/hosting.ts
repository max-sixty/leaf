/**
 * Managed page server hosting, detached startup/restart, stop, revive/move
 * operations, and the live `ServerControl` layer (`ServerControlLiveLayer`).
 *
 * Uses Leaf's ONE Effect-scoped `PageServer` (`server/serving/page-server.ts`)
 * and Stage 3B-2's unified `@1` `PageServices`, `Claims`, and `Leases`.
 */
import {
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Predicate,
  Schema,
  Scope,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { Claims, claimantMatches } from "../agents/claims";
import { preparingAdapter } from "../agents/codex-adapter";
import { Harnesses, type HarnessInstance } from "../agents/harnesses/index";
import {
  ANSWER_INSTRUCTION,
  SCRUBBED_IDENTITY_OVERLAY,
} from "../agents/harnesses/types";
import { agentFindings, formatUnanswered, readPageEvents } from "../agents/page-ops";
import { Presence } from "../agents/presence";
import type { PageClaim, ResolvedClaim } from "../agents/schemas";
import { ServerControl } from "../agents/server-control";
import { Sessions } from "../agents/sessions";
import { jsonlLine, noteFindings } from "../platform/command-result";
import {
  StillStartingError,
  leafServerSpawnSpec,
  startDetached,
} from "../platform/detached";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
  type StartLock,
} from "../platform/file-lock";
import { writeFdLine, writeLeaseFd } from "../platform/fs-ops";
import {
  KERNEL_PROTOCOL,
  Leases,
  SERVER_LOCK,
  type ServerChangingError,
} from "../platform/leases";
import { RefusedError, type SourceFinding, findingToJson } from "../platform/refusals";
import { shellQuote } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { answerCommand, workLists } from "../records/activity";
import { writeRefusal } from "../records/admission";
import { acknowledged, unacknowledged } from "../records/events";
import { expireObservations } from "../records/observations";
import { withPageTransaction } from "../records/transaction";
import { startHandoverPass } from "../serving/handover";
import { recordServerExit, watchServiceLifetime } from "../serving/lifetime";
import { startListingPublisher } from "../serving/listing-publisher";
import { type PageServerHandle, startPageServer } from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import {
  PageServices,
  SERVICE,
  SERVICE_FILE,
  type ServiceRecord,
  pageOrigin,
  pageUrl,
} from "../serving/service-record";
import {
  HandoverRunner,
  LlmProvider,
  PresenceProvider,
  WakeNotifier,
} from "../serving/services";
import {
  isRunningLeaf,
  payloadProvenance,
  readLayerRecord,
  userInstructions,
} from "../source/layer";
import { RevisionCache } from "../source/revisions";
import {
  EVENTS_FILE,
  canonicalPath,
  lstatIfExists,
  pluginRoot,
} from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";

const SpawnAnswerSchema = Schema.Struct({
  url: Schema.NonEmptyString,
});

const serveErrorDetail = (err: {
  readonly message: string;
  readonly cause?: unknown;
}): string => {
  if (err.cause instanceof Error && err.cause.message.length > 0) {
    return err.cause.message;
  }
  if (err.message.length > 0) return err.message;
  return String(err.cause ?? "bind failed");
};

/**
 * Resolve effective server lifetime: unclaimed starts, explicit persistent
 * requests, and pages already recorded as persistent stay `"persistent"`.
 */
export const resolveServiceLifetime = (options: {
  readonly persistent?: boolean | undefined;
  readonly hasClaim?: boolean | undefined;
  readonly recordedLifetime?: "session" | "persistent" | undefined;
}): "session" | "persistent" =>
  options.persistent || !options.hasClaim || options.recordedLifetime === "persistent"
    ? "persistent"
    : "session";

/** Keep a page inside a project's `.leaf/` ignored by Git. */
export const hideFromGit = Effect.fn("hosting.hideFromGit")(function* (
  pageDir: string,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const segments = pageDir.split(/[\\/]/);
  if (!segments.includes(".leaf")) return;
  const ignorePath = pathService.join(pageDir, ".gitignore");
  const existing = yield* lstatIfExists(ignorePath);
  if (existing === undefined) {
    yield* fs.writeFileString(ignorePath, "*\n");
  }
});

/**
 * Signal the page's current server to stop and wait until `server.lock` is
 * released. Returns whether a server was running.
 */
const endServer = Effect.fn("hosting.endServer")(function* (
  pageDir: string,
  options?: { readonly stopping?: boolean },
): Effect.fn.Return<
  boolean,
  RecordCorruptError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | PageServices
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const pageServices = yield* PageServices;
  const canonicalDir = yield* canonicalPath(pageDir);
  const lockPath = pathService.join(canonicalDir, SERVER_LOCK);
  const servicePath = pathService.join(canonicalDir, SERVICE_FILE);

  const wasRunning = yield* fileLock.probeHeld(lockPath);
  const otherShapes = yield* SERVICE.others(servicePath);
  for (const other of otherShapes) {
    yield* fs.remove(other, { force: true }).pipe(Effect.ignore);
  }
  const service = yield* pageServices.readService(canonicalDir);
  if (service !== undefined) {
    const enabled = service.enabled && options?.stopping !== true;
    yield* pageServices.writeService(canonicalDir, {
      ...service,
      enabled,
      serverId: "",
    });
  }
  // Wait for the previous incarnation to drop `server.lock`.
  yield* fileLock.withLock(lockPath, () => Effect.void);
  return wasRunning;
});

/** Summary returned beside a started server's URL. */
const serverReading = Effect.fn("hosting.serverReading")(function* (
  pageDir: string,
): Effect.fn.Return<
  {
    readonly page: string;
    readonly lifetime: string;
    readonly stop?: string;
    readonly runtime: unknown;
  },
  RefusedError | RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | PageServices
> {
  const pageServices = yield* PageServices;
  const canonicalDir = yield* canonicalPath(pageDir);
  const service = yield* pageServices.readService(canonicalDir);
  if (service === undefined) {
    return yield* new RefusedError({
      reason: `no service record in ${canonicalDir}`,
    });
  }
  const lifetime = service.lifetime;
  return {
    page: canonicalDir,
    lifetime,
    ...(lifetime === "persistent"
      ? { stop: `leaf server stop ${shellQuote(canonicalDir)}` }
      : {}),
    runtime: service.runtime,
  };
});

/** Summary returned for a started server, including any active sidecar URL. */
export const startedServer = Effect.fn("hosting.startedServer")(function* (
  pageDir: string,
  url: string,
  harness?: HarnessInstance | null,
): Effect.fn.Return<
  {
    readonly url: string;
    readonly sidecar_url?: string;
    readonly page: string;
    readonly lifetime: string;
    readonly stop?: string;
    readonly runtime: unknown;
  },
  RefusedError | RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | PageServices | Harnesses
> {
  const harnesses = yield* Harnesses;
  const active = harness !== undefined ? harness : yield* harnesses.fromEnv;
  const sidecar = active !== null ? yield* harnesses.sidecarUrl(active) : null;
  if (sidecar !== null) {
    yield* noteFindings(agentFindings.sidecarHandoff(sidecar));
  }
  const reading = yield* serverReading(pageDir);
  return {
    url,
    ...(sidecar !== null ? { sidecar_url: sidecar } : {}),
    ...reading,
  };
});

/**
 * Activate saved source and return compact handoff counts (`questions`, `tasks`,
 * `source_error`) plus `user_instructions` when configured, noting any owed
 * user updates via `AdviceCollector`.
 */
export const handoffPage = Effect.fn("hosting.handoffPage")(function* (
  pageDir: string,
): Effect.fn.Return<
  {
    readonly user_instructions?: string;
    readonly questions?: number;
    readonly tasks?: number;
    readonly source_error?: string | null;
  },
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache | Presence
> {
  const presence = yield* Presence;
  const canonicalDir = yield* canonicalPath(pageDir);
  if ((yield* writeRefusal(canonicalDir)) !== null) return {};
  const instructions = yield* userInstructions();
  yield* hideFromGit(canonicalDir);

  const summary = yield* withActivatedPage(canonicalDir, ({ tx, activation }) =>
    Effect.gen(function* () {
      const workReading = yield* presence.readWork(canonicalDir, tx.events);
      const { work } = workReading;
      const allRecords = [...work.durable.questions.all, ...work.tasks];
      const lists = workLists(
        work.workflows,
        allRecords,
        work.durable.threads,
        work.durable.within,
      );
      return {
        owed: work.answers,
        questions: lists.questions.length,
        tasks: lists.tasks.length,
        sourceError: activation.error,
      };
    }),
  ).pipe(
    Effect.catchTags({
      EventRefusedError: (err) =>
        Effect.fail(new RefusedError({ reason: err.message })),
      DuplicateEventIdError: (err) =>
        Effect.fail(new RefusedError({ reason: err.message })),
    }),
  );

  if (summary.owed.length > 0) {
    yield* noteFindings(
      agentFindings.pageOpenOwes(
        summary.owed.map((item) => answerCommand(item.answer, canonicalDir)),
      ),
    );
  }
  return {
    ...(instructions !== null ? { user_instructions: instructions } : {}),
    questions: summary.questions,
    tasks: summary.tasks,
    source_error: summary.sourceError,
  };
});

/** Refuse claiming `pageDir` while `harness`'s session holds another page. */
const refuseOtherOwned = Effect.fn("hosting.refuseOtherOwned")(function* (
  pageDir: string,
  harness: HarnessInstance,
  options?: { readonly offerPersistent?: boolean },
): Effect.fn.Return<
  void,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | Claims
> {
  const claims = yield* Claims;
  const canonicalDir = yield* canonicalPath(pageDir);
  const held = yield* claims.list(harness.session);
  const others = held.filter((item) => item.claim.page !== canonicalDir);
  if (others.length === 0) return;
  const optionsText = [
    ...(options?.offerPersistent
      ? [
          "to try a copy out, `--lifetime persistent` serves it and no session " +
            "hears its input, until `leaf server stop`",
        ]
      : []),
    "for a second page the user will use, `--alongside`",
    "close each finished page with `leaf page close <page>`",
  ];
  const pagesText = others.map((item) => item.claim.page).join(", ");
  return yield* new RefusedError({
    reason:
      `this session already holds ${pagesText}; ` +
      `${optionsText.slice(0, -1).join("; ")}; or ${optionsText[optionsText.length - 1]!}`,
  });
});

/** Publish `claim` under `pageDir`'s event log lock (`_publish`). */
const publishClaimUnderLog = Effect.fnUntraced(function* (
  pageDir: string,
  claim: PageClaim,
): Effect.fn.Return<
  PageClaim,
  RecordCorruptError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | Claims
> {
  const claims = yield* Claims;
  return yield* withPageTransaction(pageDir, {}, () => claims.publish(pageDir, claim));
});

/** Prepare `harness`'s delivery adapter if needed, then publish its claim on `pageDir`. */
const claimForHarness = Effect.fn("hosting.claimForHarness")(function* (
  pageDir: string,
  harness: HarnessInstance,
): Effect.fn.Return<
  PageClaim,
  | RefusedError
  | ServerChangingError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | RevisionCache
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const claims = yield* Claims;
  const harnesses = yield* Harnesses;
  const leases = yield* Leases;
  const canonicalDir = yield* canonicalPath(pageDir);
  const prepared = yield* claims.prepare(harness, canonicalDir, process.cwd());
  return yield* Effect.scoped(
    Effect.gen(function* () {
      if (harnesses.specFor(harness.name).adapter) {
        yield* preparingAdapter(harness);
      }
      yield* leases.acquireServing(canonicalDir);
      return yield* publishClaimUnderLog(canonicalDir, prepared);
    }),
  );
});

/** Claim `pageDir` for the active agent session without starting/stopping its server. */
export const cmdClaim = Effect.fn("hosting.cmdClaim")(function* (
  pageDir: string,
  options?: { readonly alongside?: boolean },
): Effect.fn.Return<
  {
    readonly session: string;
    readonly user_instructions?: string;
    readonly questions?: number;
    readonly tasks?: number;
    readonly source_error?: string | null;
  },
  | RefusedError
  | ServerChangingError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | Presence
  | RevisionCache
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const harnesses = yield* Harnesses;
  const canonicalDir = yield* canonicalPath(pageDir);
  const harness = yield* harnesses.fromEnv;
  if (harness === null) {
    return yield* new RefusedError({
      reason: "only an agent session can claim a page",
    });
  }
  const refusal = yield* writeRefusal(canonicalDir);
  if (refusal !== null && refusal.code === "newer-layer") {
    return yield* new RefusedError({
      reason: refusal.text,
      findings: [refusal],
    });
  }
  if (!options?.alongside) {
    yield* refuseOtherOwned(canonicalDir, harness);
  }
  yield* claimForHarness(canonicalDir, harness);
  const handoff = yield* handoffPage(canonicalDir);
  return { session: harness.session, ...handoff };
});

const withDroppingClaim = <A, E, R>(
  pageDir: string,
  verb: string,
  use: (resolved: ResolvedClaim | null) => Effect.Effect<A, E, R>,
): Effect.Effect<
  A,
  | E
  | RefusedError
  | ServerChangingError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  R | FileSystem.FileSystem | Path.Path | FileLock | Leases | Harnesses | Claims
> =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const leases = yield* Leases;
    const harnesses = yield* Harnesses;
    const claims = yield* Claims;
    const canonicalDir = yield* canonicalPath(pageDir);
    const harness = yield* harnesses.fromEnv;

    return yield* Effect.scoped(
      Effect.gen(function* () {
        yield* leases.acquireServing(canonicalDir);
        return yield* fileLock.withLock(
          pathService.join(canonicalDir, EVENTS_FILE),
          () =>
            Effect.gen(function* () {
              const active = yield* claims.holder(canonicalDir);
              if (active !== null && !claimantMatches(active.claim, harness)) {
                return yield* new RefusedError({
                  reason: `${canonicalDir} is held by session ${active.claim.id}; only that session can ${verb} it`,
                });
              }
              const current = yield* claims.read(canonicalDir);
              const out = yield* use(current);
              yield* claims.remove(canonicalDir);
              return out;
            }),
        );
      }),
    );
  });

/** Drop this session's claim on `pageDir` when no unread input, owed answer, or own task remains. */
export const cmdClose = Effect.fn("hosting.cmdClose")(function* (
  pageDir: string,
): Effect.fn.Return<
  { readonly session: string | null },
  | RefusedError
  | ServerChangingError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | Harnesses
  | Claims
  | Presence
  | RevisionCache
> {
  const harnesses = yield* Harnesses;
  const presence = yield* Presence;
  const claims = yield* Claims;
  const canonicalDir = yield* canonicalPath(pageDir);

  return yield* withDroppingClaim(canonicalDir, "close", (resolved) =>
    Effect.gen(function* () {
      const events = yield* readPageEvents(canonicalDir);
      const present = yield* presence.presence(canonicalDir, events);
      const { work } = yield* presence.readWork(canonicalDir, events);
      const acked = acknowledged(events);
      const unacked = unacknowledged(events, acked);
      const owed = work.answers.filter((item) => item.seq <= acked && !item.queued);
      const ownTasks = work.durable.log.openOwnTasks;

      if (unacked.length > 0) {
        const active =
          resolved !== null && (yield* claims.isActive(resolved)) ? resolved : null;
        const holderHarness =
          active !== null ? harnesses.fromClaim(active.claim, active.session) : null;
        const remedy =
          holderHarness !== null
            ? harnesses.inputUnpicked(holderHarness, canonicalDir, present.listening)
            : "`leaf wait` prints them.";
        return yield* new RefusedError({
          reason:
            `${unacked.length} event${unacked.length !== 1 ? "s" : ""} not acknowledged, ` +
            `so the page cannot close yet. ${remedy}`,
        });
      }
      if (owed.length > 0) {
        return yield* new RefusedError({
          reason:
            `${formatUnanswered(owed, canonicalDir, { of: "acknowledged" })}; ` +
            `answer before closing. ${ANSWER_INSTRUCTION}`,
        });
      }
      if (ownTasks.length > 0) {
        const named = ownTasks
          .map((task) => `${task.id} (${task.prompt.text ?? task.id})`)
          .join("; ");
        return yield* new RefusedError({
          reason:
            `${ownTasks.length} open task${ownTasks.length !== 1 ? "s" : ""}: ${named}. ` +
            "End each before closing with " +
            '`leaf task status <page> <id> done --text "<where the result is>"`, or ' +
            '`leaf task status <page> <id> dropped --text "<why>"`.',
        });
      }
      return { session: resolved?.claim.id ?? null };
    }),
  );
});

/** Drop this session's claim on `pageDir`, noting any remaining work if readable. */
export const cmdRelease = Effect.fn("hosting.cmdRelease")(function* (
  pageDir: string,
): Effect.fn.Return<
  { readonly session: string | null },
  | RefusedError
  | ServerChangingError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | Harnesses
  | Claims
  | Presence
  | RevisionCache
> {
  const presence = yield* Presence;
  const canonicalDir = yield* canonicalPath(pageDir);
  let leftBehind:
    | {
        readonly page: string;
        readonly unacknowledged: number;
        readonly owed: number;
        readonly tasks: number;
      }
    | undefined;

  const result = yield* withDroppingClaim(canonicalDir, "release", (resolved) =>
    Effect.gen(function* () {
      if (resolved !== null && (yield* writeRefusal(canonicalDir)) === null) {
        yield* Effect.gen(function* () {
          const events = yield* readPageEvents(canonicalDir);
          const { work } = yield* presence.readWork(canonicalDir, events);
          const acked = acknowledged(events);
          const unackedCount = unacknowledged(events, acked).length;
          const owedCount = work.answers.filter(
            (item) => item.seq <= acked && !item.queued,
          ).length;
          const tasksCount = work.durable.log.openOwnTasks.length;
          if (unackedCount > 0 || owedCount > 0 || tasksCount > 0) {
            leftBehind = {
              page: canonicalDir,
              unacknowledged: unackedCount,
              owed: owedCount,
              tasks: tasksCount,
            };
          }
        }).pipe(Effect.ignore);
      }
      return { session: resolved?.claim.id ?? null };
    }),
  );

  if (leftBehind !== undefined) {
    yield* noteFindings(agentFindings.pageReleasedWithWork(leftBehind));
  }
  return result;
});

export interface ManagedServerOptions {
  readonly host: string;
  readonly bind: string;
  readonly port?: number | undefined;
  readonly lifetime: "session" | "persistent";
}

export interface ManagedServerHandle extends PageServerHandle {
  /** Wait until `service@1.json` stop/replacement, orphan timeout, or shutdown ends the server. */
  readonly waitUntilEnded: Effect.Effect<string>;
}

/**
 * Start a managed durable `PageServer` inside the caller's `Scope`:
 * acquires `server.lock` writing `serverId`, writes `service@1.json`, starts
 * `ListingPublisher`, `HandoverPass`, and `watchServiceLifetime` fibers, and
 * expires old observation logs.
 */
export const startManagedPageServer = Effect.fn("hosting.startManagedPageServer")(
  function* (
    pageDir: string,
    serviceOptions: ManagedServerOptions,
  ): Effect.fn.Return<
    ManagedServerHandle,
    | RefusedError
    | RecordCorruptError
    | FileLockError
    | LockTimeoutError
    | PlatformError.PlatformError,
    | Scope.Scope
    | ServingRuntime
    | RevisionCache
    | PresenceProvider
    | WakeNotifier
    | HandoverRunner
    | LlmProvider
    | PageServices
    | Claims
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | StateHome
  > {
    const scope = yield* Scope.Scope;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const pageServices = yield* PageServices;
    const watchDeps = yield* Effect.context<
      FileSystem.FileSystem | Path.Path | FileLock | PageServices | PresenceProvider
    >();
    const canonicalDir = yield* canonicalPath(pageDir);
    const token = yield* pageServices.hostKey;
    const runtimeInfo = yield* payloadProvenance({ includePath: true });

    const requestedPort = serviceOptions.port ?? 0;
    const before = yield* pageServices.readService(canonicalDir);
    if (before === undefined || before.port === requestedPort) {
      yield* endServer(canonicalDir);
    }

    let nudgeListing: Effect.Effect<void> = Effect.void;
    const handle = yield* startPageServer({
      mode: "live",
      pageDir: canonicalDir,
      host: serviceOptions.host,
      bindHost: serviceOptions.bind,
      port: requestedPort,
      token,
      onAdmitted: Effect.suspend(() => nudgeListing),
    }).pipe(
      Effect.mapError((err) =>
        err._tag === "ServeError"
          ? new RefusedError({
              reason:
                `can't serve ${canonicalDir} at ${pageOrigin(serviceOptions.bind, requestedPort)}: ${serveErrorDetail(err)}. ` +
                "`leaf server start` serves it elsewhere with `--port PORT`, or with `--host NAME`",
            })
          : err,
      ),
    );

    yield* endServer(canonicalDir);

    // Hold `server.lock` for the lifetime of this Scope and record `serverId`.
    const lockPath = pathService.join(canonicalDir, SERVER_LOCK);
    const serverLease = yield* fileLock.acquire(lockPath);
    yield* writeLeaseFd(serverLease.fd, handle.serverId);

    yield* pageServices.writeService(canonicalDir, {
      host: serviceOptions.host,
      bind: serviceOptions.bind,
      port: handle.port,
      enabled: true,
      lifetime: serviceOptions.lifetime,
      runtime: { ...runtimeInfo, protocol: KERNEL_PROTOCOL },
      serverId: handle.serverId,
    });

    const handover = yield* startHandoverPass({ pageDir: canonicalDir });
    const publisher = yield* startListingPublisher({
      pageDir: canonicalDir,
      serverId: handle.serverId,
      url: handle.url,
      readListing: handle.source.pageListing,
      onMoved: handover.notifyMoved,
    });
    nudgeListing = publisher.nudge;

    // Best-effort observation expiry on startup in background.
    yield* Effect.forkIn(expireObservations([canonicalDir]), scope);

    const waitUntilEnded: Effect.Effect<string> = Effect.raceFirst(
      handle.awaitShutdown.pipe(Effect.as("shutdown")),
      watchServiceLifetime(canonicalDir, handle.serverId),
    ).pipe(
      Effect.tap((reason) =>
        handle.shutdown.pipe(Effect.andThen(recordServerExit(canonicalDir, 0, reason))),
      ),
      Effect.provideContext(watchDeps),
    );

    return {
      ...handle,
      waitUntilEnded,
    };
  },
);

/**
 * Spawn a detached managed `PageServer` (`leaf server _serve`) handing over
 * `servingLock` so the child finishes starting even if the caller times out.
 */
const spawnDetachedServer = Effect.fn("hosting.spawnDetachedServer")(function* (
  pageDir: string,
  service: ManagedServerOptions,
  servingLock: StartLock,
  deadline?: Duration.Input | undefined,
): Effect.fn.Return<
  string,
  RefusedError | StillStartingError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const canonicalDir = yield* canonicalPath(pageDir);
  const rootDir = yield* pluginRoot();
  const spec = leafServerSpawnSpec(rootDir, pathService, [
    "server",
    "_serve",
    canonicalDir,
    JSON.stringify(service),
  ]);
  const answer = yield* startDetached({
    command: spec.command,
    args: spec.args,
    cwd: canonicalDir,
    env: SCRUBBED_IDENTITY_OVERLAY,
    what: `the server for ${canonicalDir}`,
    lock: servingLock,
    answerSchema: SpawnAnswerSchema,
    deadline,
  }).pipe(
    Effect.catchTag("DetachedStartError", (err) =>
      Effect.fail(new RefusedError({ reason: err.reason })),
    ),
  );
  return answer.url;
});

/**
 * Ensure `pageDir` is served at its requested or recorded address, reusing an
 * already-running server when its host, bind, port, lifetime, and Leaf runtime
 * all match.
 */
export const startPage = Effect.fn("hosting.startPage")(function* (
  pageDir: string,
  options?: {
    readonly host?: string | undefined;
    readonly port?: number | undefined;
    readonly persistent?: boolean | undefined;
    readonly hasClaim?: boolean | undefined;
    readonly alongside?: boolean | undefined;
    readonly claim?: PageClaim | null | undefined;
    readonly harness?: HarnessInstance | null | undefined;
    readonly deadline?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  {
    readonly url: string;
    readonly sidecar_url?: string;
    readonly page: string;
    readonly lifetime: string;
    readonly stop?: string;
    readonly runtime: unknown;
  },
  | RefusedError
  | StillStartingError
  | ServerChangingError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | PageServices
  | RevisionCache
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const leases = yield* Leases;
  const pageServices = yield* PageServices;
  const claims = yield* Claims;
  const harnesses = yield* Harnesses;
  const canonicalDir = yield* canonicalPath(pageDir);
  const claim = options?.claim ?? null;
  const harness =
    options?.harness !== undefined ? options.harness : yield* harnesses.fromEnv;

  const url = yield* Effect.scoped(
    Effect.gen(function* () {
      if (
        claim !== null &&
        harness !== null &&
        harnesses.specFor(harness.name).adapter
      ) {
        yield* preparingAdapter(harness, options?.deadline);
      }
      const lock = yield* leases.acquireServing(canonicalDir, {
        deadline: options?.deadline,
      });
      if (claim !== null && harness !== null) {
        yield* claims.refuseHeld(canonicalDir, harness);
        if (!options?.alongside) {
          yield* refuseOtherOwned(canonicalDir, harness, { offerPersistent: true });
        }
      }
      const existing = yield* pageServices.readService(canonicalDir);
      const access = yield* pageServices.pageAccess(canonicalDir, {
        host: options?.host,
        port: options?.port,
      });
      const lifetime = resolveServiceLifetime({
        persistent: options?.persistent,
        hasClaim: claim !== null ? true : options?.hasClaim,
        recordedLifetime: existing?.lifetime,
      });
      const running = yield* pageServices.runningServer(canonicalDir);
      const token = yield* pageServices.hostKey;

      const sameLeaf =
        running !== undefined &&
        Predicate.isObject(running.runtime) &&
        (yield* isRunningLeaf(running.runtime));
      const matches =
        sameLeaf &&
        running.host === access.host &&
        running.bind === access.bind &&
        (access.port === undefined || running.port === access.port) &&
        (!options?.persistent || running.lifetime === "persistent");

      let servedUrl: string;
      if (matches && running !== undefined) {
        const layer = yield* readLayerRecord(canonicalDir);
        if (layer === null) {
          return yield* new RefusedError({
            reason: `no layer.json in ${canonicalDir}; run \`leaf page init\` first`,
          });
        }
        servedUrl = pageUrl(canonicalDir, running.host, running.port, token);
      } else {
        if (claim === null) {
          yield* claims.refuseHeld(canonicalDir, harness);
        }
        servedUrl = yield* spawnDetachedServer(
          canonicalDir,
          {
            host: access.host,
            bind: access.bind,
            ...(access.port !== undefined ? { port: access.port } : {}),
            lifetime,
          },
          lock,
          options?.deadline,
        );
      }
      if (claim !== null) {
        yield* publishClaimUnderLog(canonicalDir, claim);
      }
      return servedUrl;
    }),
  );

  return yield* startedServer(canonicalDir, url, harness);
});

/**
 * Stop serving `pageDir` until started again.
 * Returns whether a server was running.
 */
export const cmdStop = Effect.fn("hosting.cmdStop")(function* (
  pageDir: string,
): Effect.fn.Return<
  boolean,
  | ServerChangingError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | Leases | PageServices
> {
  const leases = yield* Leases;
  const canonicalDir = yield* canonicalPath(pageDir);
  return yield* Effect.scoped(
    Effect.gen(function* () {
      yield* leases.acquireServing(canonicalDir);
      return yield* endServer(canonicalDir, { stopping: true });
    }),
  );
});

const meantToServe = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  ServiceRecord | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  PageServices | Claims
> {
  const pageServices = yield* PageServices;
  const claims = yield* Claims;
  const service = yield* pageServices.readService(pageDir);
  if (service === undefined || !service.enabled) return undefined;
  if (service.lifetime === "persistent") return service;
  const holder = yield* claims.holder(pageDir);
  return holder !== null ? service : undefined;
});

/**
 * Revive a stopped-but-enabled server for `pageDir` at its recorded address
 * unless a server is already running once `serving.lock` is acquired.
 */
const revivePage = Effect.fn("hosting.revivePage")(function* (
  pageDir: string,
  harness: HarnessInstance | null = null,
  options?: {
    readonly deadline?: Duration.Input | undefined;
    readonly held?: StartLock | undefined;
  },
): Effect.fn.Return<
  string | undefined,
  RefusedError,
  | FileSystem.FileSystem
  | Path.Path
  | Leases
  | PageServices
  | Claims
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const leases = yield* Leases;
  const pageServices = yield* PageServices;
  const claims = yield* Claims;

  const runWithLock = (lock: StartLock) =>
    Effect.gen(function* () {
      const canonicalDir = yield* canonicalPath(pageDir);
      if ((yield* pageServices.runningServer(canonicalDir)) !== undefined) {
        return undefined;
      }
      yield* claims.refuseHeld(canonicalDir, harness);
      const service = yield* meantToServe(canonicalDir);
      if (service === undefined) {
        return yield* new RefusedError({
          reason: `${canonicalDir} was stopped, or no session holds it; not reviving`,
        });
      }
      return yield* spawnDetachedServer(
        canonicalDir,
        {
          host: service.host,
          bind: service.bind,
          port: service.port,
          lifetime: service.lifetime,
        },
        lock,
        options?.deadline,
      ).pipe(Effect.catchTag("StillStartingError", () => Effect.undefined));
    });

  const effect =
    options?.held !== undefined
      ? runWithLock(options.held)
      : Effect.scoped(
          Effect.gen(function* () {
            const canonicalDir = yield* canonicalPath(pageDir);
            const lock = yield* leases.acquireServing(canonicalDir, {
              deadline: options?.deadline,
            });
            return yield* runWithLock(lock);
          }),
        );

  return yield* effect.pipe(
    Effect.catchIf(
      (err): err is Exclude<typeof err, RefusedError> => !(err instanceof RefusedError),
      (err) =>
        Effect.fail(
          new RefusedError({
            reason: err instanceof Error ? err.message : String(err),
          }),
        ),
    ),
  );
});

/**
 * Have this copy of Leaf replace `pageDir`'s running server at its recorded
 * address without blocking on startup completion.
 */
const movePageServer = Effect.fn("hosting.movePageServer")(function* (
  pageDir: string,
  held?: StartLock,
): Effect.fn.Return<
  void,
  never,
  | FileSystem.FileSystem
  | Path.Path
  | Leases
  | PageServices
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const leases = yield* Leases;
  const pageServices = yield* PageServices;

  const runWithLock = (lock: StartLock) =>
    Effect.gen(function* () {
      const canonicalDir = yield* canonicalPath(pageDir);
      const running = yield* pageServices.runningServer(canonicalDir);
      if (running === undefined) return;
      yield* spawnDetachedServer(
        canonicalDir,
        {
          host: running.host,
          bind: running.bind,
          port: running.port,
          lifetime: running.lifetime,
        },
        lock,
        Duration.zero,
      ).pipe(Effect.asVoid, Effect.ignore);
    });

  yield* (
    held !== undefined
      ? runWithLock(held)
      : Effect.scoped(
          Effect.gen(function* () {
            const canonicalDir = yield* canonicalPath(pageDir);
            const lock = yield* leases.acquireServing(canonicalDir);
            yield* runWithLock(lock);
          }),
        )
  ).pipe(Effect.ignore);
});

/**
 * Live `ServerControl` layer wiring Stage 3B-2's `Reconnect` and `watch` loops
 * directly onto Stage 3A's managed `PageServer` hosting.
 */
export const ServerControlLiveLayer: Layer.Layer<
  ServerControl,
  never,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | PageServices
  | Claims
  | RevisionCache
  | ChildProcessSpawner.ChildProcessSpawner
> = Layer.effect(
  ServerControl,
  Effect.gen(function* () {
    const deps = yield* Effect.context<
      | FileSystem.FileSystem
      | Path.Path
      | FileLock
      | Leases
      | StateHome
      | Sessions
      | Harnesses
      | PageServices
      | Claims
      | RevisionCache
      | ChildProcessSpawner.ChildProcessSpawner
    >();
    const provide = Effect.provideContext(deps);
    const claims = yield* Claims;
    const pageServices = yield* PageServices;

    return ServerControl.of({
      revive: (pageDir, harness, options) =>
        provide(revivePage(pageDir, harness ?? null, options)),

      moveServer: (pageDir, held) => provide(movePageServer(pageDir, held)),

      ensureServing: (pageDir, options) =>
        provide(
          Effect.gen(function* () {
            const canonicalDir = yield* canonicalPath(pageDir);
            yield* claims.refuseHeld(canonicalDir, options?.harness ?? null);
            const hasClaim = (yield* claims.holder(canonicalDir)) !== null;
            const started = yield* startPage(canonicalDir, {
              hasClaim,
              deadline: options?.deadline,
            }).pipe(
              Effect.map((r) => r.url as string | undefined),
              Effect.catchTag("StillStartingError", () => Effect.undefined),
            );
            return started;
          }),
        ).pipe(
          Effect.catchIf(
            (err): err is Exclude<typeof err, RefusedError> =>
              !(err instanceof RefusedError),
            (err) =>
              Effect.fail(
                new RefusedError({
                  reason: err instanceof Error ? err.message : String(err),
                }),
              ),
          ),
        ),

      nudge: (pageDir) =>
        provide(
          Effect.gen(function* () {
            const canonicalDir = yield* canonicalPath(pageDir);
            const running = yield* pageServices.runningServer(canonicalDir);
            if (running !== undefined) return;
            yield* revivePage(canonicalDir, null).pipe(Effect.ignore);
          }),
        ).pipe(Effect.ignore),

      reload: (pageDir) => provide(movePageServer(pageDir)),
    });
  }),
);

const reportRestartNote = (
  finding: SourceFinding,
  onNote?: (note: SourceFinding) => Effect.Effect<void>,
): Effect.Effect<void> =>
  onNote !== undefined
    ? onNote(finding)
    : writeFdLine(2, jsonlLine(findingToJson(finding, { text: true }))).pipe(
        Effect.ignore,
      );

/**
 * Hold the page's server down while `use` runs (e.g., `page init` rewriting
 * `layer.json`), then bring it back if the page is meant to serve, reporting
 * a `revive-refused` or `server-stays-down` finding if it stays down.
 */
export const withRestartingServer = <A, E, R>(
  pageDir: string,
  servingLock: StartLock,
  use: Effect.Effect<A, E, R>,
  options?: {
    readonly deadline?: Duration.Input | undefined;
    readonly onNote?: (note: SourceFinding) => Effect.Effect<void>;
  },
): Effect.Effect<
  A,
  | E
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | R
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | PageServices
  | Claims
  | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const canonicalDir = yield* canonicalPath(pageDir);
    const wasUp = yield* endServer(canonicalDir);
    return yield* use.pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          const service = yield* meantToServe(canonicalDir).pipe(
            Effect.orElseSucceed(() => undefined),
          );
          if (service !== undefined) {
            yield* spawnDetachedServer(
              canonicalDir,
              {
                host: service.host,
                bind: service.bind,
                port: service.port,
                lifetime: service.lifetime,
              },
              servingLock,
              options?.deadline,
            ).pipe(
              Effect.asVoid,
              Effect.catchTag("StillStartingError", () => Effect.void),
              Effect.catch((error) => {
                const detail =
                  error._tag === "RefusedError" ? error.reason : error.message;
                return reportRestartNote(
                  {
                    code: "revive-refused",
                    severity: "advice",
                    values: { page: canonicalDir, error: detail },
                    text: `${canonicalDir}: server was down and did not start again: ${detail}`,
                  },
                  options?.onNote,
                );
              }),
            );
          } else if (wasUp) {
            yield* reportRestartNote(
              {
                code: "server-stays-down",
                severity: "advice",
                values: { page: canonicalDir },
                text: `${canonicalDir}'s server stays down; \`leaf server start ${canonicalDir}\` serves it again.`,
              },
              options?.onNote,
            );
          }
        }),
      ),
    );
  });

const watchCallerExit = (
  shutdown: Effect.Effect<void>,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const initialPpid = process.ppid;
    yield* Effect.forkIn(
      Effect.gen(function* () {
        while (true) {
          yield* Effect.sleep(Duration.seconds(1));
          if (process.ppid !== initialPpid) {
            yield* shutdown;
            return;
          }
        }
      }),
      scope,
    );
  });

/**
 * Start a loopback-only temporary `PageServer` with no durable `service@1.json`
 * or claim. When `watchCaller` is true, shuts down automatically if the parent
 * process exits.
 */
export const startTemporaryPageServer = Effect.fn("hosting.startTemporaryPageServer")(
  function* (
    pageDir: string,
    options?: {
      readonly host?: string | undefined;
      readonly port?: number | undefined;
      readonly token?: string | undefined;
      readonly watchCaller?: boolean | undefined;
    },
  ): Effect.fn.Return<
    PageServerHandle,
    RefusedError | PlatformError.PlatformError,
    | Scope.Scope
    | ServingRuntime
    | RevisionCache
    | PresenceProvider
    | WakeNotifier
    | LlmProvider
    | PageServices
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | StateHome
  > {
    if (options?.host !== undefined && options.host.length > 0) {
      return yield* new RefusedError({
        reason: "a temporary server is loopback-only; omit --host",
      });
    }
    const canonicalDir = yield* canonicalPath(pageDir);
    const handle = yield* startPageServer({
      mode: "live",
      pageDir: canonicalDir,
      host: "127.0.0.1",
      bindHost: "127.0.0.1",
      port: options?.port ?? 0,
      token: options?.token,
    }).pipe(
      Effect.mapError((err) =>
        err._tag === "ServeError"
          ? new RefusedError({
              reason: `can't serve ${canonicalDir}: ${serveErrorDetail(err)}`,
            })
          : err,
      ),
    );
    if (options?.watchCaller === true) {
      yield* watchCallerExit(handle.shutdown);
    }
    return handle;
  },
);
