/**
 * Managed page server hosting, detached startup/restart, stop, claim/release/close,
 * and revive/move operations.
 *
 * Uses Leaf's ONE Effect-scoped `PageServer` (`server/serving/page-server.ts`)
 * and unified `@1` `PageServices`, `Claims`, and `Leases`.
 */
import {
  Clock,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
  Scope,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { stoppedActions } from "../agents/warnings";
import { Claims, claimantMatches } from "../agents/claims";
import { ensureAdapter } from "../agents/codex-adapter";
import { Delivery } from "../agents/delivery";
import { Harnesses, type HarnessInstance } from "../agents/harnesses/index";
import {
  ANSWER_INSTRUCTION,
  makeObservedSpawner,
  SCRUBBED_IDENTITY_OVERLAY,
} from "../agents/harnesses/types";
import { agentFindings, formatUnanswered } from "../agents/page-ops";
import { Presence } from "../agents/presence";
import type { PageClaim, ResolvedClaim } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { noteFindings } from "../platform/command-result";
import {
  StillStartingError,
  leafServerSpawnSpec,
  startDetached,
} from "../platform/detached";
import { FileLock, FileLockError, type LockTimeoutError } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { KERNEL_PROTOCOL, type Leases, SERVER_LOCK } from "../platform/leases";
import {
  RefusedError,
  errorMessage,
  type RecordCorruptError,
} from "../platform/refusals";
import { SignalExit, signalExitCode } from "../platform/run-main";
import { randomHex, shellJoin } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { answerCommand, blockingAnswers, workLists } from "../records/activity";
import { writeRefusal } from "../records/admission";
import { pressCommand } from "./packages";
import { renewForCommand } from "./renewal";
import { acknowledged, readEvents, unacknowledged } from "../records/events";
import { expireObservations } from "../records/observations";
import { withPageTransaction } from "../records/transaction";
import { acceptEvent, type RunScript } from "../serving/event-endpoint";
import { startHandoffPass } from "../serving/handoff";
import { recordServerExit, watchServiceLifetime } from "../serving/lifetime";
import { startListingPublisher } from "../serving/listing-publisher";
import { IDLE_LOOK_INTERVAL } from "../serving/page-inputs";
import { surroundingsNoter } from "../serving/surroundings";
import {
  type PageRouteServices,
  type PageServerHandle,
  judgePage,
  startPageServer,
} from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import {
  PageServices,
  SERVICE,
  SERVICE_FILE,
  type ServiceLifetime,
  ServiceLifetimeSchema,
  type ServiceRecord,
  pageOrigin,
  pageUrl,
} from "../serving/service-record";
import {
  isRunningLeaf,
  orLayerUnavailable,
  installProvenance,
  readLayerPackages,
  requireLayerRecord,
  userInstructions,
} from "../source/layer";
import { checkLayer } from "../source/layer-sheets";
import { RevisionCache } from "../source/revisions";
import {
  EVENTS_FILE,
  canonicalPath,
  launcher,
  lstatIfExists,
  pluginRoot,
} from "../storage/files";
import type { LockedRecordError } from "../storage/records";
import { StateHome, stateHomeRoot } from "../storage/state-home";
import { keepStateHomeReadme } from "./state-home-readme";

const SpawnAnswerSchema = Schema.Struct({
  url: Schema.optionalKey(Schema.NonEmptyString),
});

export class ServerSupersededError extends Schema.TaggedError<
  ServerSupersededError,
  { readonly brand: unique symbol }
>()("ServerSupersededError", {
  message: Schema.String,
}) {}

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

/** Cap waiting on a long-lived `server.lock` lease so an unresponsive holder refuses with an `lsof` hint. */
const SERVER_STOP_TIMEOUT: Duration.Duration = Duration.seconds(10);

/**
 * Serialize short read-compare-write critical sections on `service.json` via the
 * existing page directory lock (`{ directory: true }`), never held across binds,
 * `judgePage`, or `server.lock` waits.
 */
const withServiceLock = <A, E, R>(
  canonicalDir: string,
  use: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | FileLockError | LockTimeoutError, R | FileLock> =>
  FileLock.use((fileLock) =>
    fileLock.withLock(canonicalDir, () => use, { directory: true }),
  );

const takeServerLock = Effect.fnUntraced(function* (canonicalDir: string) {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const lockPath = pathService.join(canonicalDir, SERVER_LOCK);
  return yield* fileLock.acquire(lockPath, { deadline: SERVER_STOP_TIMEOUT }).pipe(
    Effect.catchTag("LockTimeoutError", () =>
      Effect.fail(
        new RefusedError({
          reason:
            `a process still holds ${lockPath} and did not stop; ` +
            `inspect it with \`${shellJoin("lsof", lockPath)}\`, stop it, and retry`,
        }),
      ),
    ),
  );
});

/**
 * Signal the page's current server to stop and wait until `server.lock` is
 * released. Returns whether a server was running.
 */
export const endServer = Effect.fn("hosting.endServer")(function* (
  pageDir: string,
  options?: { readonly stopping?: boolean },
): Effect.fn.Return<
  boolean,
  RefusedError | LockedRecordError,
  FileSystem.FileSystem | Path.Path | FileLock | PageServices
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const pageServices = yield* PageServices;
  const canonicalDir = yield* canonicalPath(pageDir);
  const lockPath = pathService.join(canonicalDir, SERVER_LOCK);
  const servicePath = pathService.join(canonicalDir, SERVICE_FILE);

  const wasRunning = yield* fileLock.probeHeld(lockPath);
  const stopping = options?.stopping === true;
  yield* withServiceLock(
    canonicalDir,
    Effect.gen(function* () {
      const before = yield* pageServices.readService(canonicalDir);
      if (before !== undefined) {
        yield* pageServices.writeService(canonicalDir, {
          ...before,
          enabled: before.enabled && !stopping,
          serverId: "",
        });
      } else {
        // A server whose record this Leaf can't read stops once the record is gone.
        yield* SERVICE.remove(servicePath);
      }
    }),
  );

  yield* Effect.scoped(takeServerLock(canonicalDir));
  return wasRunning;
});

/** The record of a started server, and the summary returned beside its URL. */
export const serverReading = Effect.fn("hosting.serverReading")(function* (
  pageDir: string,
): Effect.fn.Return<
  {
    readonly service: ServiceRecord;
    readonly reading: {
      readonly page: string;
      readonly lifetime: string;
      readonly stop?: string;
      readonly runtime: unknown;
    };
  },
  RefusedError | PlatformError.PlatformError,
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
    service,
    reading: {
      page: canonicalDir,
      lifetime,
      ...(lifetime === "persistent"
        ? { stop: shellJoin("leaf", "server", "stop", canonicalDir) }
        : {}),
      runtime: service.runtime,
    },
  };
});

/**
 * Summary returned for a started server, including any active sidecar URL, which notes
 * how the user's browser reaches the page where its `url` may not open there.
 */
const startedServer = Effect.fn("hosting.startedServer")(function* (
  canonicalDir: string,
  harness: HarnessInstance | null,
  claimed: boolean,
): Effect.fn.Return<
  {
    readonly url: string;
    readonly sidecar_url?: string;
    readonly page: string;
    readonly lifetime: string;
    readonly stop?: string;
    readonly runtime: unknown;
  },
  RefusedError | RecordCorruptError | LockedRecordError,
  FileSystem.FileSystem | Path.Path | PageServices | Harnesses
> {
  const harnesses = yield* Harnesses;
  const pageServices = yield* PageServices;
  const { service, reading } = yield* serverReading(canonicalDir);
  const {
    userUrl: url,
    tunnel,
    contained,
  } = yield* pageServices.pageLinks(
    pageUrl(canonicalDir, service.host, service.port, yield* pageServices.hostKey),
    service,
  );
  if (tunnel !== undefined) {
    yield* noteFindings(agentFindings.linkMayNeedTunnel(url, tunnel));
  } else if (contained) {
    yield* noteFindings(agentFindings.linkInContainer(canonicalDir, url, service.port));
  }
  const sidecar = harness !== null ? yield* harnesses.sidecarUrl(harness) : null;
  if (sidecar !== null) {
    yield* noteFindings(agentFindings.sidecarHandoff(sidecar));
  }
  if (claimed && harness !== null) {
    yield* harnesses.openPreview(harness, url).pipe(Effect.ignore);
  }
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
  RefusedError | LockedRecordError,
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
        stopped: work.durable.page === null ? [] : stoppedActions(work.durable.page),
      };
    }),
  );

  yield* noteFindings(...summary.stopped);
  if (summary.owed.length > 0) {
    yield* noteFindings(
      agentFindings.pageOpenOwes(
        summary.owed.map((item) => answerCommand(item.answer, canonicalDir, true)),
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

/** Tell `harness`'s session which other pages it holds as it takes `pageDir`. */
const noteOtherHeld = Effect.fn("hosting.noteOtherHeld")(function* (
  canonicalDir: string,
  harness: HarnessInstance,
): Effect.fn.Return<
  void,
  RefusedError | LockedRecordError,
  FileSystem.FileSystem | Path.Path | Claims
> {
  const claims = yield* Claims;
  const held = (yield* claims.held(harness.session)).map(({ claim }) => claim.page);
  if (held.length === 0 || held.includes(canonicalDir)) return;
  yield* noteFindings(agentFindings.otherPagesHeld(held));
});

/** Publish `claim` under `pageDir`'s log lock and ensure `harness`'s delivery adapter is live. */
const publishClaimWithAdapter = Effect.fn("hosting.publishClaimWithAdapter")(function* (
  canonicalDir: string,
  claim: PageClaim,
  harness: HarnessInstance | null,
  options?: {
    readonly refuseForeign?: boolean | undefined;
    readonly deadline?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  void,
  RefusedError | LockedRecordError,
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
  const publishClaim = withPageTransaction(canonicalDir, {}, () =>
    Effect.gen(function* () {
      if (options?.refuseForeign) {
        yield* claims.refuseHeld(canonicalDir, harness);
      }
      yield* claims.publish(canonicalDir, claim);
    }),
  );
  if (harness !== null && harnesses.specFor(harness.name).adapter) {
    yield* ensureAdapter(harness, {
      deadline: options?.deadline,
      publishClaim,
    });
  } else {
    yield* publishClaim;
  }
});

/** Claim `pageDir` for the active agent session without starting/stopping its server. */
export const cmdClaim = Effect.fn("hosting.cmdClaim")(function* (
  pageDir: string,
): Effect.fn.Return<
  {
    readonly session: string;
    readonly user_instructions?: string;
    readonly questions?: number;
    readonly tasks?: number;
    readonly source_error?: string | null;
  },
  RefusedError | LockedRecordError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | Presence
  | PageServices
  | RevisionCache
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const canonicalDir = yield* canonicalPath(pageDir);
  const harness = yield* harnesses.fromEnv;
  if (harness === null) {
    return yield* new RefusedError({
      reason: "only an agent session can claim a page",
    });
  }
  const refusal = yield* writeRefusal(canonicalDir);
  if (refusal !== null && refusal.code === "newer-protocol") {
    return yield* new RefusedError({
      reason: refusal.text,
      findings: [refusal],
    });
  }
  yield* noteOtherHeld(canonicalDir, harness);
  const prepared = yield* claims.prepare(harness, canonicalDir, process.cwd());
  yield* publishClaimWithAdapter(canonicalDir, prepared, harness);
  yield* renewForCommand(canonicalDir);
  const handoff = yield* handoffPage(canonicalDir);
  return { session: harness.session, ...handoff };
});

const withDroppingClaim = <A, E, R>(
  pageDir: string,
  verb: string,
  use: (resolved: ResolvedClaim | null) => Effect.Effect<A, E, R>,
): Effect.Effect<
  A,
  E | RefusedError | LockedRecordError,
  R | FileSystem.FileSystem | Path.Path | FileLock | Harnesses | Claims
> =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const harnesses = yield* Harnesses;
    const claims = yield* Claims;
    const canonicalDir = yield* canonicalPath(pageDir);
    const harness = yield* harnesses.fromEnv;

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
      { openExisting: true },
    );
  });

/** Drop this session's claim on `pageDir` when no unread input, owed answer, or own task remains. */
export const cmdClose = Effect.fn("hosting.cmdClose")(function* (
  pageDir: string,
): Effect.fn.Return<
  { readonly session: string | null },
  RefusedError | LockedRecordError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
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
      const events = yield* readEvents(canonicalDir);
      const present = yield* presence.presence(canonicalDir, events);
      const { work } = yield* presence.readWork(canonicalDir, events);
      const acked = acknowledged(events);
      const unacked = unacknowledged(events, acked);
      const owed = blockingAnswers(work);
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
            `${formatUnanswered(owed, canonicalDir, "acknowledged ")}; ` +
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
            `\`${shellJoin("leaf", "task", "status", canonicalDir)} <id> done --text "<where the result is>"\`, or ` +
            `\`${shellJoin("leaf", "task", "status", canonicalDir)} <id> dropped --text "<why>"\`.`,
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
  RefusedError | LockedRecordError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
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
          const events = yield* readEvents(canonicalDir);
          const { work } = yield* presence.readWork(canonicalDir, events);
          const acked = acknowledged(events);
          const unackedCount = unacknowledged(events, acked).length;
          const owedCount = blockingAnswers(work).length;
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

export const ManagedServerOptionsSchema = Schema.Struct({
  host: Schema.String,
  bind: Schema.String,
  port: Schema.optionalKey(Schema.Int),
  lifetime: ServiceLifetimeSchema,
  /** The server id this start replaces; a page stopped or served anew since is left alone. */
  replaces: Schema.optionalKey(Schema.String),
});
export type ManagedServerOptions = typeof ManagedServerOptionsSchema.Type;

export interface ManagedServerHandle extends PageServerHandle {
  /** Wait until `service.json` stop/replacement, orphan timeout, or shutdown ends the server. */
  readonly waitUntilEnded: Effect.Effect<string>;
}

/**
 * Every page the state home knows: those in its own `pages/` and those a session claimed,
 * whether or not a server runs for them, and any other page whose server is up.
 */
export const knownPages = Effect.fn("hosting.knownPages")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const none = Effect.orElseSucceed((): ReadonlyArray<string> => []);
  const own = yield* fs.readDirectory(home.pagesDir).pipe(none);
  const claimed = yield* (yield* Claims).list().pipe(
    Effect.map((claims) => claims.map(({ claim }) => claim.page)),
    none,
  );
  const listed = yield* (yield* Presence).neighborCandidates.pipe(
    Effect.map((candidates) => candidates.map(({ page }) => page)),
    none,
  );
  const pages = [
    ...own.map((name) => pathService.join(home.pagesDir, name)),
    ...claimed,
    ...listed,
  ];
  return new Set(
    yield* Effect.forEach(pages, (page) =>
      canonicalPath(page).pipe(Effect.orElseSucceed(() => page)),
    ),
  );
});

/** The Leaf this process serves with, as it was when the process read it. */
export const servingLeaf = Effect.gen(function* () {
  const { producer } = yield* ServingRuntime;
  return { ...(yield* producer), path: yield* pluginRoot() };
});

/**
 * Start a managed durable `PageServer` inside the caller's `Scope`:
 * acquires `server.lock` writing `serverId`, writes `service.json`, starts
 * `ListingPublisher`, `HandoffPass`, and `watchServiceLifetime` fibers, and
 * expires the old observation logs of every page the state home knows.
 */
export const startManagedPageServer = Effect.fn("hosting.startManagedPageServer")(
  function* (
    pageDir: string,
    serviceOptions: ManagedServerOptions,
    /** The session whose process this is, where it is one. */
    session?: string,
  ): Effect.fn.Return<
    ManagedServerHandle,
    RefusedError | ServerSupersededError | RecordCorruptError | LockedRecordError,
    | Scope.Scope
    | PageRouteServices
    | ServingRuntime
    | Presence
    | ChildProcessSpawner.ChildProcessSpawner
    | Claims
    | Sessions
    | Harnesses
    | Delivery
    | StateHome
  > {
    const scope = yield* Scope.Scope;
    const pageServices = yield* PageServices;
    const sessions = yield* Sessions;
    const harnesses = yield* Harnesses;
    const claims = yield* Claims;
    const delivery = yield* Delivery;
    const noteDeps = yield* Effect.context<
      | FileSystem.FileSystem
      | Path.Path
      | FileLock
      | ChildProcessSpawner.ChildProcessSpawner
    >();
    const watchDeps = yield* Effect.context<
      Scope.Scope | FileSystem.FileSystem | Path.Path | FileLock | PageServices | Claims
    >();
    const canonicalDir = yield* canonicalPath(pageDir);
    const token = yield* pageServices.hostKey;
    const runtimeInfo = yield* servingLeaf;

    const { spawnObserved } = yield* makeObservedSpawner(
      yield* ChildProcessSpawner.ChildProcessSpawner,
    );
    const pressDeps = yield* Effect.context<
      PageRouteServices | ChildProcessSpawner.ChildProcessSpawner
    >();
    const runScript: RunScript = (run, id) => {
      // The agent hears of a script that failed as it does of the page's other faults, and
      // sees to the press itself.
      const failed = (how: string) => {
        const text = `<${run.tag}> ran ${run.script} for the user's press ${id}, which failed: ${how}`;
        return acceptEvent(canonicalDir, { kind: "error", text }).pipe(
          Effect.provideContext(pressDeps),
          Effect.asVoid,
        );
      };
      return pressCommand(canonicalDir, run, id).pipe(
        Effect.flatMap(({ program, args }) =>
          Effect.flatMap(launcher(), (leaf) =>
            spawnObserved(program, args, {
              env: { ...SCRUBBED_IDENTITY_OVERLAY, LEAF_BIN: leaf },
              onFailure: (code, detail) => failed(`exit ${code}. ${detail}`.trim()),
            }),
          ),
        ),
        Effect.catch((error) => failed(errorMessage(error))),
        Effect.provideContext(pressDeps),
      );
    };

    yield* judgePage(canonicalDir);
    const superseded = new ServerSupersededError({
      message: `${canonicalDir}'s server was stopped or replaced while starting`,
    });
    const before = yield* pageServices.readService(canonicalDir);

    const serverScope = yield* Scope.fork(scope);
    const listening = yield* Scope.fork(scope);
    const requestedPort = serviceOptions.port ?? 0;
    const serverId = randomHex(16);
    // A start names itself apart from the server it becomes, so a revival that saw it
    // starting yields once it is up.
    const starting = `starting-${serverId}`;

    const bindServer = (port: number) =>
      startPageServer({
        pageDir: canonicalDir,
        host: serviceOptions.host,
        bindHost: serviceOptions.bind,
        port,
        token,
        serverId,
        runScript,
      }).pipe(
        Scope.provide(listening),
        Effect.mapError((err) =>
          err._tag === "ServeError"
            ? new RefusedError({
                reason:
                  `can't serve ${canonicalDir} at ${pageOrigin(serviceOptions.bind, port)}: ${serveErrorDetail(err)}. ` +
                  "`leaf server start` serves it elsewhere with `--port PORT`, or with `--host NAME` " +
                  "where this machine no longer has the address; the user then needs the URL it prints",
                cause: err.cause,
              })
            : err,
        ),
      );

    // Close our forked scopes on any startup error so an in-process caller (`server run`)
    // that catches `ServerSupersededError` never holds `server.lock` while awaiting the winner.
    const releaseScopes = Scope.close(listening, Exit.void).pipe(
      Effect.andThen(Scope.close(serverScope, Exit.void)),
    );

    const { handle, serverLease } = yield* Effect.gen(function* () {
      // Bind first whenever we are not reusing `before.port`, so a refused bind leaves
      // `service.json` and any running server untouched.
      let bound =
        before?.port === requestedPort ? undefined : yield* bindServer(requestedPort);

      // Claim our turn in `service.json` without changing `enabled` or unverified address
      // fields, so a refused same-port bind never resurrects a stopped page or persists a bad host.
      yield* withServiceLock(
        canonicalDir,
        Effect.gen(function* () {
          const current = yield* pageServices.readService(canonicalDir);
          if (
            serviceOptions.replaces !== undefined &&
            (!current?.enabled || current.serverId !== serviceOptions.replaces)
          ) {
            return yield* superseded;
          }
          // If another start already brought up an identical server on this Leaf, yield
          // cleanly instead of tearing down its port (for example, concurrent first starts).
          if (
            serviceOptions.replaces === undefined &&
            current !== undefined &&
            current.enabled &&
            current.serverId.length > 0 &&
            !current.serverId.startsWith("starting-") &&
            current.host === serviceOptions.host &&
            current.bind === serviceOptions.bind &&
            current.lifetime === serviceOptions.lifetime &&
            (serviceOptions.port === undefined ||
              current.port === serviceOptions.port) &&
            Predicate.isObject(current.runtime) &&
            (yield* isRunningLeaf(current.runtime)) &&
            (yield* pageServices.runningServer(canonicalDir)) !== undefined
          ) {
            return yield* superseded;
          }
          if (current !== undefined) {
            yield* pageServices.writeService(canonicalDir, {
              ...current,
              serverId: starting,
            });
          } else {
            yield* pageServices.writeService(canonicalDir, {
              host: serviceOptions.host,
              bind: serviceOptions.bind,
              port: bound?.port ?? requestedPort,
              enabled: false,
              lifetime: serviceOptions.lifetime,
              runtime: { ...runtimeInfo, protocol: KERNEL_PROTOCOL },
              serverId: starting,
            });
          }
        }),
      );

      const clearStarting = withServiceLock(
        canonicalDir,
        Effect.gen(function* () {
          const latest = yield* pageServices.readService(canonicalDir);
          if (latest?.serverId === starting) {
            yield* pageServices.writeService(canonicalDir, {
              ...latest,
              serverId: "",
            });
          }
        }),
      ).pipe(Effect.ignore);

      const watchSuperseded = Effect.gen(function* () {
        while (true) {
          yield* Effect.sleep("25 millis");
          const latest = yield* pageServices.readService(canonicalDir);
          if (latest?.serverId !== starting) return yield* superseded;
        }
      });
      const lease = yield* Effect.raceFirst(
        takeServerLock(canonicalDir),
        watchSuperseded,
      ).pipe(
        Scope.provide(serverScope),
        Effect.onError(() => clearStarting),
      );
      if (bound === undefined) {
        bound = yield* bindServer(requestedPort).pipe(
          Effect.onError(() => clearStarting),
        );
      }

      yield* withServiceLock(
        canonicalDir,
        Effect.gen(function* () {
          const latest = yield* pageServices.readService(canonicalDir);
          if (latest?.serverId !== starting) return yield* superseded;
          yield* writeLeaseFd(lease.fd, serverId);
          yield* Scope.addFinalizer(serverScope, Scope.close(listening, Exit.void));
          yield* pageServices.writeService(canonicalDir, {
            host: serviceOptions.host,
            bind: serviceOptions.bind,
            port: bound.port,
            enabled: true,
            lifetime: serviceOptions.lifetime,
            runtime: { ...runtimeInfo, protocol: KERNEL_PROTOCOL },
            serverId,
            ...(session !== undefined ? { session } : {}),
          });
        }),
      );

      const handoff = yield* startHandoffPass({ pageDir: canonicalDir }).pipe(
        Scope.provide(serverScope),
      );
      const note = yield* surroundingsNoter(canonicalDir);
      yield* startListingPublisher({
        pageDir: canonicalDir,
        serverId: bound.serverId,
        url: bound.url,
        // Noted beside the publisher, so that neighbors never wait on Git.
        readListing: bound.source.pageListing.pipe(
          Effect.tap((read) => Effect.forkIn(note(read), serverScope)),
          Effect.provideContext(noteDeps),
        ),
        onMoved: handoff.notifyMoved,
        onFileChange: bound.source.watchChanges,
      }).pipe(Scope.provide(serverScope));

      return { handle: bound, serverLease: lease };
    }).pipe(Effect.onError(() => releaseScopes));

    // Best-effort background housekeeping on startup.
    yield* Effect.forkIn(
      knownPages().pipe(
        Effect.flatMap((pages) => expireObservations(pages.add(canonicalDir))),
      ),
      scope,
    );
    yield* Effect.forkIn(
      sessions
        .retireDead((rec) => harnesses.ownerLives(rec.owner, rec, rec.id))
        .pipe(Effect.andThen(harnesses.retireDead), Effect.asVoid, Effect.ignore),
      scope,
    );
    yield* Effect.forkIn(
      delivery.retireGoneDeliveries.pipe(Effect.asVoid, Effect.ignore),
      scope,
    );
    yield* Effect.forkIn(keepStateHomeReadme.pipe(Effect.ignore), scope);

    // Starting leaves code that won't run again, which the engine otherwise keeps for as
    // long as the server runs. Deprecated in Bun, whose `gc` doesn't free it.
    yield* Effect.sleep(IDLE_LOOK_INTERVAL).pipe(
      Effect.andThen(Effect.sync(() => Bun.shrink())),
      Effect.forkIn(scope),
    );

    const sigExitOpt = yield* Effect.serviceOption(SignalExit);

    // A start that comes while this server closes finds none running, and replaces it.
    // `server_exit` is written before `server.lock` is released, so a stop that waits
    // for the lock finds the exit recorded.
    const end = (status: number, reason: string) =>
      writeLeaseFd(serverLease.fd, "").pipe(
        Effect.ignore,
        Effect.andThen(handle.shutdown),
        Effect.andThen(recordServerExit(canonicalDir, status, reason)),
        Effect.andThen(Scope.close(serverScope, Exit.void)),
      );

    const waitUntilEnded: Effect.Effect<string> = Effect.raceFirst(
      handle.awaitShutdown.pipe(Effect.as("shutdown")),
      watchServiceLifetime(canonicalDir, handle.serverId, {
        lastRequestAt: handle.lastRequestAt,
        sessionOpen: claims.sessionOpen,
      }),
    ).pipe(
      Effect.tap((reason) => end(0, reason)),
      Effect.onInterrupt(() =>
        Effect.gen(function* () {
          const sig = Option.isSome(sigExitOpt)
            ? yield* sigExitOpt.value.receivedSignal
            : undefined;
          const status = sig !== undefined ? signalExitCode(sig) : 143;
          yield* end(status, "signal");
        }).pipe(Effect.ignore),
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
 * Serve `pageDir` from the process of the session that holds it (`session-process.ts`).
 * One that no session holds gets a process of its own, as does one served from a checkout
 * with uncommitted changes, which then runs the code as it is now.
 */
const spawnDetachedServer = Effect.fn("hosting.spawnDetachedServer")(function* (
  pageDir: string,
  service: ManagedServerOptions,
  deadline?: Duration.Input | undefined,
): Effect.fn.Return<
  string | undefined,
  RefusedError | StillStartingError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner | Claims | FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const canonicalDir = yield* canonicalPath(pageDir);
  const rootDir = yield* pluginRoot();
  const holder =
    (yield* installProvenance()).dirty === true
      ? null
      : yield* (yield* Claims).holder(canonicalDir);
  const spec = leafServerSpawnSpec(rootDir, pathService, [
    "server",
    ...(holder === null ? ["_serve"] : ["_session", holder.claim.id]),
    canonicalDir,
    JSON.stringify(service),
  ]);
  const answer = yield* startDetached({
    command: spec.command,
    args: spec.args,
    cwd: yield* stateHomeRoot(),
    env: SCRUBBED_IDENTITY_OVERLAY,
    what: `the server for ${canonicalDir}`,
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
 * Wait while a winning concurrent start (`serverId: "starting-..."`) finishes
 * publishing its live server, returning its `ServiceRecord` or `undefined`.
 */
const awaitStartingWinner = Effect.fnUntraced(function* (
  canonicalDir: string,
  deadline?: Duration.Input | undefined,
): Effect.fn.Return<
  ServiceRecord | undefined,
  PlatformError.PlatformError,
  PageServices
> {
  const pageServices = yield* PageServices;
  const budget =
    deadline !== undefined ? Duration.fromInputUnsafe(deadline) : SERVER_STOP_TIMEOUT;
  const deadlineMs = (yield* Clock.currentTimeMillis) + Duration.toMillis(budget);
  while (true) {
    const running = yield* pageServices.runningServer(canonicalDir);
    if (running !== undefined) return running;
    const latest = yield* pageServices.readService(canonicalDir);
    if (latest === undefined || !latest.serverId.startsWith("starting-")) {
      return yield* pageServices.runningServer(canonicalDir);
    }
    if ((yield* Clock.currentTimeMillis) >= deadlineMs) {
      return undefined;
    }
    yield* Effect.sleep("25 millis");
  }
});

/**
 * Start `pageDir`'s server again at the address and lifetime `service` records. One
 * still starting at `deadline` goes on without its caller, and answers undefined.
 */
const restartServer = Effect.fnUntraced(function* (
  pageDir: string,
  { host, bind, port, lifetime, serverId }: ServiceRecord,
  deadline?: Duration.Input | undefined,
) {
  const canonicalDir = yield* canonicalPath(pageDir);
  const result = yield* spawnDetachedServer(
    canonicalDir,
    { host, bind, port, lifetime, replaces: serverId },
    deadline,
  ).pipe(
    Effect.map((url) => ({ url, stillStarting: false as const })),
    Effect.catchTag("StillStartingError", () =>
      Effect.succeed({ url: undefined, stillStarting: true as const }),
    ),
  );
  if (
    result.url === undefined &&
    !result.stillStarting &&
    (deadline === undefined || !Duration.isZero(Duration.fromInputUnsafe(deadline)))
  ) {
    // Another start superseded this restart; wait for its `starting-` transition to
    // publish so callers like `withRestartingServer` never return while the page is down.
    yield* awaitStartingWinner(canonicalDir, deadline);
  }
  return result.url;
});

/**
 * Ensure `pageDir` is served at its requested or recorded address, reusing an
 * already-running server when its host, bind, port, and Leaf runtime match
 * (updating `service.json` in place when only `lifetime` changes). Pass `serve`
 * to host the server in-process (`server run`) instead of spawning a detached
 * child.
 */
export const startPage = Effect.fn("hosting.startPage")(function* <R = never>(
  pageDir: string,
  options?: {
    readonly host?: string | undefined;
    readonly port?: number | undefined;
    readonly lifetime?: ServiceLifetime | undefined;
    readonly claim?: PageClaim | null | undefined;
    readonly harness?: HarnessInstance | null | undefined;
    readonly deadline?: Duration.Input | undefined;
    readonly serve?:
      | ((
          canonicalDir: string,
          service: ManagedServerOptions,
        ) => Effect.Effect<
          string,
          | RefusedError
          | ServerSupersededError
          | RecordCorruptError
          | StillStartingError
          | LockedRecordError,
          R
        >)
      | undefined;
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
  RefusedError | RecordCorruptError | StillStartingError | LockedRecordError,
  | R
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
  const pageServices = yield* PageServices;
  const claims = yield* Claims;
  const harnesses = yield* Harnesses;
  const canonicalDir = yield* canonicalPath(pageDir);
  const claim = options?.claim ?? null;
  const harness =
    options?.harness !== undefined ? options.harness : yield* harnesses.fromEnv;

  const existing = yield* pageServices.readService(canonicalDir);
  const access = yield* pageServices.pageAccess(canonicalDir, {
    host: options?.host,
    port: options?.port,
  });
  const lifetime: ServiceLifetime =
    options?.lifetime ??
    (claim === null ? "persistent" : (existing?.lifetime ?? "session"));

  if (claim !== null) {
    if (harness !== null) {
      yield* claims.refuseHeld(canonicalDir, harness);
      yield* noteOtherHeld(canonicalDir, harness);
    }
    // A server started for the page would refuse it too, but could pass back only words.
    yield* requireLayerRecord(canonicalDir);
    yield* publishClaimWithAdapter(canonicalDir, claim, harness, {
      refuseForeign: true,
      deadline: options?.deadline,
    });
  }

  const running = yield* pageServices.runningServer(canonicalDir);
  const sameLeaf =
    running !== undefined &&
    Predicate.isObject(running.runtime) &&
    (yield* isRunningLeaf(running.runtime));
  const sameServer =
    sameLeaf &&
    running.host === access.host &&
    running.bind === access.bind &&
    (access.port === undefined || running.port === access.port);
  const switches =
    sameServer &&
    options?.lifetime !== undefined &&
    running.lifetime !== options.lifetime;

  if (claim === null) {
    if (!sameServer || switches) {
      yield* claims.refuseHeld(canonicalDir, harness);
    }
    // A server started for the page would refuse it too, but could pass back only words.
    yield* requireLayerRecord(canonicalDir);
  }

  if (switches) {
    yield* withServiceLock(
      canonicalDir,
      Effect.gen(function* () {
        const latest = yield* pageServices.readService(canonicalDir);
        if (latest?.enabled && latest.serverId === running.serverId) {
          yield* pageServices.writeService(canonicalDir, {
            ...latest,
            lifetime,
          });
        }
      }),
    );
  } else if (!sameServer) {
    const serviceOpts: ManagedServerOptions = {
      host: access.host,
      bind: access.bind,
      ...(access.port !== undefined ? { port: access.port } : {}),
      lifetime,
    };
    const spawned =
      options?.serve !== undefined
        ? yield* options
            .serve(canonicalDir, serviceOpts)
            .pipe(Effect.catchTag("ServerSupersededError", () => Effect.undefined))
        : yield* spawnDetachedServer(canonicalDir, serviceOpts, options?.deadline);
    if (
      spawned === undefined &&
      (yield* awaitStartingWinner(canonicalDir, options?.deadline)) === undefined
    ) {
      return yield* new RefusedError({
        reason: `${canonicalDir}'s server was stopped or replaced while starting`,
      });
    }
  }

  return yield* startedServer(canonicalDir, harness, claim !== null);
});

/**
 * Stop serving `pageDir` until started again.
 * Returns whether a server was running.
 */
export const cmdStop = Effect.fn("hosting.cmdStop")(function* (
  pageDir: string,
): Effect.fn.Return<
  boolean,
  RefusedError | LockedRecordError,
  FileSystem.FileSystem | Path.Path | FileLock | PageServices
> {
  return yield* endServer(pageDir, { stopping: true });
});

const meantToServe = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  ServiceRecord | undefined,
  PlatformError.PlatformError,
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
 * unless a server is already running.
 */
export const revivePage = Effect.fn("hosting.revivePage")(function* (
  pageDir: string,
  harness: HarnessInstance | null = null,
  options?: {
    readonly deadline?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  string | undefined,
  RefusedError,
  | FileSystem.FileSystem
  | Path.Path
  | PageServices
  | Claims
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const pageServices = yield* PageServices;
  const claims = yield* Claims;

  const effect = Effect.gen(function* () {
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
    const url = yield* restartServer(canonicalDir, service, options?.deadline);
    return url && (yield* pageServices.pageLinks(url, service)).userUrl;
  });

  return yield* effect.pipe(
    Effect.catchIf(
      (err): err is Exclude<typeof err, RefusedError> => !(err instanceof RefusedError),
      (err) =>
        Effect.fail(
          new RefusedError({
            reason: errorMessage(err),
          }),
        ),
    ),
  );
});

/**
 * Have this copy of Leaf replace `pageDir`'s running server at its recorded
 * address without blocking on startup completion. A page this copy can't serve is
 * refused, and stays with the server it has. This process has no `ServingRuntime`, so it
 * makes `judgePage`'s check itself.
 */
export const movePageServer = Effect.fn("hosting.movePageServer")(function* (
  pageDir: string,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | PageServices
  | Claims
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const pageServices = yield* PageServices;
  const canonicalDir = yield* canonicalPath(pageDir);
  const running = yield* pageServices.runningServer(canonicalDir);
  if (running === undefined) return;
  const record = yield* requireLayerRecord(canonicalDir);
  const packages = yield* readLayerPackages(record, canonicalDir);
  yield* checkLayer(packages, []).pipe(orLayerUnavailable);
  yield* readEvents(canonicalDir);
  yield* restartServer(canonicalDir, running, Duration.zero);
});

/**
 * Hold the page's server down while `use` runs (e.g., `page init` rewriting
 * `layer.json`), then bring it back if the page is meant to serve, noting a
 * `revive-refused` or `server-stays-down` finding via `noteFindings`. A caller with no
 * time left before its `deadline` is refused where a server is up, which goes on serving.
 */
export const withRestartingServer = <A, E, R>(
  pageDir: string,
  use: Effect.Effect<A, E, R>,
  options?: {
    readonly deadline?: Duration.Input | undefined;
  },
): Effect.Effect<
  A,
  E | RefusedError | LockedRecordError,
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
    if (
      options?.deadline !== undefined &&
      Duration.isZero(Duration.fromInputUnsafe(options.deadline)) &&
      (yield* (yield* FileLock).probeHeld(
        (yield* Path.Path).join(canonicalDir, SERVER_LOCK),
      ))
    ) {
      return yield* new RefusedError({
        reason: `the hook had no time left to replace ${canonicalDir}'s server`,
      });
    }
    const wasUp = yield* endServer(canonicalDir);
    return yield* use.pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          const service = yield* meantToServe(canonicalDir).pipe(
            Effect.orElseSucceed(() => undefined),
          );
          if (service !== undefined) {
            yield* restartServer(canonicalDir, service, options?.deadline).pipe(
              Effect.catch((error) =>
                noteFindings(
                  agentFindings.reviveRefused(canonicalDir, errorMessage(error)),
                ),
              ),
            );
          } else if (wasUp) {
            yield* noteFindings(agentFindings.serverStaysDown(canonicalDir));
          }
        }),
      ),
    );
  });

/** Run `shutdown` once the process that started this one is gone. */
export const watchCallerExit = (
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
 * Start a loopback-only temporary `PageServer` with no durable `service.json`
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
      readonly extraHead?: string | undefined;
    },
  ): Effect.fn.Return<
    PageServerHandle,
    RefusedError | PlatformError.PlatformError,
    Scope.Scope | PageRouteServices | ServingRuntime | Presence | StateHome
  > {
    if (options?.host !== undefined && options.host.length > 0) {
      return yield* new RefusedError({
        reason: "a temporary server is loopback-only; omit --host",
      });
    }
    const canonicalDir = yield* canonicalPath(pageDir);
    const handle = yield* startPageServer({
      pageDir: canonicalDir,
      host: "127.0.0.1",
      bindHost: "127.0.0.1",
      port: options?.port ?? 0,
      token: options?.token,
      extraHead: options?.extraHead,
    }).pipe(
      Effect.mapError((err) =>
        err._tag === "ServeError"
          ? new RefusedError({
              reason: `can't serve ${canonicalDir}: ${serveErrorDetail(err)}`,
              cause: err.cause,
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
