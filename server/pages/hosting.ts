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
import { stoppedActions } from "../agents/advice";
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
import { FileLock, type HeldLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { KERNEL_PROTOCOL, type Leases, SERVER_LOCK } from "../platform/leases";
import {
  RefusedError,
  errorMessage,
  type RecordCorruptError,
} from "../platform/refusals";
import { SignalExit, signalExitCode } from "../platform/run-main";
import { randomHex, shellQuote } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { answerCommand, blockingAnswers, workLists } from "../records/activity";
import { writeRefusal } from "../records/admission";
import type { ServedReading } from "../serving/served-state";
import { pressCommand } from "./packages";
import { renewForCommand } from "./renewal";
import { acknowledged, readEvents, unacknowledged } from "../records/events";
import { expireObservations } from "../records/observations";
import { withPageTransaction } from "../records/transaction";
import { acceptEvent, type RunScript } from "../serving/event-endpoint";
import { startHandoverPass } from "../serving/handover";
import { recordServerExit, watchServiceLifetime } from "../serving/lifetime";
import { startListingPublisher } from "../serving/listing-publisher";
import {
  type PageRouteServices,
  type PageServerHandle,
  judgePage,
  startPageServer,
} from "../serving/page-server";
import { ServingRuntime, type ServingResource } from "../serving/runtime";
import {
  PageServices,
  SERVICE,
  SERVICE_FILE,
  type ServiceLifetime,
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

const SpawnAnswerSchema = Schema.Struct({
  url: Schema.String,
  superseded: Schema.optionalKey(Schema.Boolean),
});

export class ServerSupersededError extends Schema.TaggedError<
  ServerSupersededError,
  { readonly brand: unique symbol }
>()("ServerSupersededError", {
  pageDir: Schema.String,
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
 * Acquire `server.lock` inside the caller's `Scope` within `SERVER_STOP_TIMEOUT`,
 * returning `Option.none()` if `shouldYield` becomes true while contending
 * (for example, a newer start or stop superseded this request in `service.json`).
 */
const waitForServerLock = Effect.fn("hosting.waitForServerLock")(function* (
  canonicalDir: string,
  shouldYield: Effect.Effect<boolean, PlatformError.PlatformError>,
): Effect.fn.Return<
  Option.Option<HeldLock>,
  RefusedError | LockedRecordError,
  Scope.Scope | FileSystem.FileSystem | Path.Path | FileLock
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const lockPath = pathService.join(canonicalDir, SERVER_LOCK);
  const deadlineMs =
    (yield* Clock.currentTimeMillis) + Duration.toMillis(SERVER_STOP_TIMEOUT);

  while (true) {
    const lease = yield* fileLock.takeLease(lockPath);
    if (Option.isSome(lease)) return lease;
    if (yield* shouldYield) return Option.none();
    if ((yield* Clock.currentTimeMillis) >= deadlineMs) {
      return yield* new RefusedError({
        reason:
          `a process still holds ${lockPath} and did not stop; ` +
          `inspect it with \`lsof ${shellQuote(lockPath)}\`, stop it, and retry`,
      });
    }
    yield* Effect.sleep("10 millis");
  }
});

/**
 * Signal the page's current server to stop and wait until `server.lock` is
 * released (or, when `stopping`, until a newer start takes over). Returns
 * whether a server was running.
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
  const before = yield* pageServices.readService(canonicalDir);
  const stopping = options?.stopping === true;
  if (before !== undefined) {
    yield* pageServices.writeService(canonicalDir, {
      ...before,
      enabled: before.enabled && !stopping,
      serverId: "",
    });
  } else {
    yield* SERVICE.remove(servicePath);
  }

  const supersededByNewerStart = stopping
    ? pageServices
        .readService(canonicalDir)
        .pipe(
          Effect.map(
            (latest) =>
              latest !== undefined &&
              latest.enabled &&
              latest.serverId.length > 0 &&
              latest.serverId !== before?.serverId,
          ),
        )
    : Effect.succeed(false);

  yield* Effect.scoped(waitForServerLock(canonicalDir, supersededByNewerStart));
  return wasRunning;
});

/** Summary returned beside a started server's URL. */
export const serverReading = Effect.fn("hosting.serverReading")(function* (
  pageDir: string,
): Effect.fn.Return<
  {
    readonly page: string;
    readonly lifetime: string;
    readonly stop?: string;
    readonly runtime: unknown;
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
    page: canonicalDir,
    lifetime,
    ...(lifetime === "persistent"
      ? { stop: `leaf server stop ${shellQuote(canonicalDir)}` }
      : {}),
    runtime: service.runtime,
  };
});

/** Summary returned for a started server, including any active sidecar URL. */
const startedServer = Effect.fn("hosting.startedServer")(function* (
  pageDir: string,
  url: string,
  harness?: HarnessInstance | null,
  claimed?: boolean,
): Effect.fn.Return<
  {
    readonly url: string;
    readonly sidecar_url?: string;
    readonly page: string;
    readonly lifetime: string;
    readonly stop?: string;
    readonly runtime: unknown;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | PageServices | Harnesses
> {
  const harnesses = yield* Harnesses;
  const active = harness !== undefined ? harness : yield* harnesses.fromEnv;
  const sidecar = active !== null ? yield* harnesses.sidecarUrl(active) : null;
  if (sidecar !== null) {
    yield* noteFindings(agentFindings.sidecarHandoff(sidecar));
  }
  if (claimed === true && active !== null) {
    yield* harnesses.openPreview(active, url).pipe(Effect.ignore);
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

/** Refuse claiming `pageDir` while `harness`'s session holds another active page. */
const refuseOtherOwned = Effect.fn("hosting.refuseOtherOwned")(function* (
  pageDir: string,
  harness: HarnessInstance,
  options?: { readonly offerPersistent?: boolean },
): Effect.fn.Return<
  void,
  RefusedError | LockedRecordError,
  FileSystem.FileSystem | Path.Path | Claims
> {
  const claims = yield* Claims;
  const canonicalDir = yield* canonicalPath(pageDir);
  const held = yield* claims.held(harness.session);
  if (held.length === 0 || held.some((item) => item.claim.page === canonicalDir)) {
    return;
  }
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
  const pagesText = held.map((item) => item.claim.page).join(", ");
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
  RefusedError | LockedRecordError,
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
  const canonicalDir = yield* canonicalPath(pageDir);
  const prepared = yield* claims.prepare(harness, canonicalDir, process.cwd());
  if (harnesses.specFor(harness.name).adapter) {
    yield* ensureAdapter(harness);
  }
  return yield* publishClaimUnderLog(canonicalDir, prepared);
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
  if (!options?.alongside) {
    yield* refuseOtherOwned(canonicalDir, harness);
  }
  yield* claimForHarness(canonicalDir, harness);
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

export interface ManagedServerOptions {
  readonly host: string;
  readonly bind: string;
  readonly port?: number | undefined;
  readonly lifetime: ServiceLifetime;
  /** Refuse without overwriting `service.json` when the page is no longer enabled. */
  readonly requireEnabled?: boolean | undefined;
}

export interface ManagedServerHandle extends PageServerHandle {
  /** Wait until `service.json` stop/replacement, orphan timeout, or shutdown ends the server. */
  readonly waitUntilEnded: Effect.Effect<string>;
}

/**
 * Every page the state home knows: those in its own `pages/`, those a session claimed,
 * and those with a listing, whether or not a server runs for them.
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

/**
 * Start a managed durable `PageServer` inside the caller's `Scope`:
 * acquires `server.lock` writing `serverId`, writes `service.json`, starts
 * `ListingPublisher`, `HandoverPass`, and `watchServiceLifetime` fibers, and
 * expires the old observation logs of every page the state home knows.
 */
export const startManagedPageServer = Effect.fn("hosting.startManagedPageServer")(
  function* (
    pageDir: string,
    serviceOptions: ManagedServerOptions,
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
    const pathService = yield* Path.Path;
    const pageServices = yield* PageServices;
    const sessions = yield* Sessions;
    const harnesses = yield* Harnesses;
    const delivery = yield* Delivery;
    const watchDeps = yield* Effect.context<
      Scope.Scope | FileSystem.FileSystem | Path.Path | FileLock | PageServices | Claims
    >();
    const canonicalDir = yield* canonicalPath(pageDir);
    const token = yield* pageServices.hostKey;
    const runtimeInfo = yield* installProvenance({ includePath: true });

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
        Effect.flatMap((started) =>
          started ? Effect.void : failed(`${run.script} couldn't be started`),
        ),
        Effect.catch((error) => failed(errorMessage(error))),
        Effect.provideContext(pressDeps),
      );
    };

    yield* judgePage(canonicalDir);
    const before = yield* pageServices.readService(canonicalDir);
    if (serviceOptions.requireEnabled && (before === undefined || !before.enabled)) {
      return yield* new RefusedError({
        reason: `${canonicalDir} was stopped; not starting`,
      });
    }

    const serverScope = yield* Scope.fork(scope);
    const listening = yield* Scope.fork(scope);
    const requestedPort = serviceOptions.port ?? 0;
    const serverId = randomHex(16);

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

    const writeDesired = (port: number) =>
      pageServices.writeService(canonicalDir, {
        host: serviceOptions.host,
        bind: serviceOptions.bind,
        port,
        enabled: true,
        lifetime: serviceOptions.lifetime,
        runtime: { ...runtimeInfo, protocol: KERNEL_PROTOCOL },
        serverId,
      });

    const isSuperseded = pageServices
      .readService(canonicalDir)
      .pipe(
        Effect.map(
          (latest) =>
            latest === undefined || !latest.enabled || latest.serverId !== serverId,
        ),
      );
    const failSuperseded = Effect.fnUntraced(function* () {
      const latest = yield* pageServices.readService(canonicalDir);
      if (latest !== undefined && latest.enabled && latest.serverId !== serverId) {
        return yield* new ServerSupersededError({
          pageDir: canonicalDir,
          message: `${canonicalDir}'s server was replaced by a newer start`,
        });
      }
      return yield* new RefusedError({
        reason: `${canonicalDir}'s server was stopped while starting`,
      });
    });

    let serverLease: HeldLock;
    let handle: PageServerHandle;

    if (before === undefined) {
      // Fresh page or incompatible legacy `service.json`: remove any unreadable
      // record, wait for `server.lock`, then bind and write `service.json`.
      yield* SERVICE.remove(pathService.join(canonicalDir, SERVICE_FILE));
      const anotherStarted = pageServices
        .readService(canonicalDir)
        .pipe(Effect.map((latest) => latest !== undefined));
      const leaseOpt = yield* waitForServerLock(canonicalDir, anotherStarted).pipe(
        Scope.provide(serverScope),
      );
      if (Option.isNone(leaseOpt)) return yield* failSuperseded();
      serverLease = leaseOpt.value;
      handle = yield* bindServer(requestedPort);
      yield* writeLeaseFd(serverLease.fd, serverId);
      yield* Scope.addFinalizer(serverScope, Scope.close(listening, Exit.void));
      yield* writeDesired(handle.port);
    } else if (before.port !== requestedPort) {
      // Different port (or ephemeral): bind first so a refused start leaves the
      // existing server running untouched, then signal replacement via `service.json`.
      handle = yield* bindServer(requestedPort);
      yield* writeDesired(handle.port);
      const leaseOpt = yield* waitForServerLock(canonicalDir, isSuperseded).pipe(
        Scope.provide(serverScope),
      );
      if (Option.isNone(leaseOpt) || (yield* isSuperseded)) {
        return yield* failSuperseded();
      }
      serverLease = leaseOpt.value;
      yield* writeLeaseFd(serverLease.fd, serverId);
      yield* Scope.addFinalizer(serverScope, Scope.close(listening, Exit.void));
    } else {
      // Same port: signal the previous server to exit via `service.json`, acquire
      // `server.lock`, then bind and confirm no newer stop/start superseded us.
      yield* writeDesired(requestedPort);
      const leaseOpt = yield* waitForServerLock(canonicalDir, isSuperseded).pipe(
        Scope.provide(serverScope),
      );
      if (Option.isNone(leaseOpt) || (yield* isSuperseded)) {
        return yield* failSuperseded();
      }
      serverLease = leaseOpt.value;
      handle = yield* bindServer(requestedPort);
      if (yield* isSuperseded) return yield* failSuperseded();
      yield* writeLeaseFd(serverLease.fd, serverId);
      yield* Scope.addFinalizer(serverScope, Scope.close(listening, Exit.void));
    }

    const handover = yield* startHandoverPass({ pageDir: canonicalDir }).pipe(
      Scope.provide(serverScope),
    );
    yield* startListingPublisher({
      pageDir: canonicalDir,
      serverId: handle.serverId,
      url: handle.url,
      readListing: handle.source.pageListing,
      onMoved: handover.notifyMoved,
      onFileChange: handle.source.watchChanges,
    }).pipe(Scope.provide(serverScope));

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

    const sigExitOpt = yield* Effect.serviceOption(SignalExit);

    // A start that comes while this server closes finds none running, and replaces it.
    const end = (status: number, reason: string) =>
      writeLeaseFd(serverLease.fd, "").pipe(
        Effect.ignore,
        Effect.andThen(handle.shutdown),
        Effect.andThen(Scope.close(serverScope, Exit.void)),
        Effect.andThen(recordServerExit(canonicalDir, status, reason)),
      );

    const waitUntilEnded: Effect.Effect<string> = Effect.raceFirst(
      handle.awaitShutdown.pipe(Effect.as("shutdown")),
      watchServiceLifetime(canonicalDir, handle.serverId, {
        lastRequestAt: handle.lastRequestAt,
        sessionOpen: ({ claim, session }) => {
          const harness = harnesses.fromClaim(claim, session);
          return harness === null
            ? Effect.succeed(true)
            : harnesses.sessionOpen(harness);
        },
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
 * Spawn a detached managed `PageServer` (`leaf server _serve`).
 */
const spawnDetachedServer = Effect.fn("hosting.spawnDetachedServer")(function* (
  pageDir: string,
  service: ManagedServerOptions,
  deadline?: Duration.Input | undefined,
): Effect.fn.Return<
  string | undefined,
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
  if (answer.superseded === true) return undefined;
  if (answer.url.length === 0) {
    return yield* new RefusedError({
      reason: `the server for ${canonicalDir} sent an empty startup URL`,
    });
  }
  return answer.url;
});

/**
 * Start `pageDir`'s server again at the address and lifetime `service` records. One
 * still starting at `deadline` goes on without its caller, and answers undefined.
 */
const restartServer = (
  pageDir: string,
  { host, bind, port, lifetime }: ServiceRecord,
  deadline?: Duration.Input | undefined,
) =>
  spawnDetachedServer(
    pageDir,
    { host, bind, port, lifetime, requireEnabled: true },
    deadline,
  ).pipe(Effect.catchTag("StillStartingError", () => Effect.undefined));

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
    readonly alongside?: boolean | undefined;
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

  if (claim !== null && harness !== null && harnesses.specFor(harness.name).adapter) {
    yield* ensureAdapter(harness, options?.deadline);
  }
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
  const lifetime: ServiceLifetime =
    options?.lifetime ??
    (claim === null ? "persistent" : (existing?.lifetime ?? "session"));
  const running = yield* pageServices.runningServer(canonicalDir);
  const token = yield* pageServices.hostKey;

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

  if ((!sameServer || switches) && claim === null) {
    yield* claims.refuseHeld(canonicalDir, harness);
  }
  // A server started for the page would refuse it too, but could pass back only words.
  yield* requireLayerRecord(canonicalDir);

  const commitClaim =
    claim !== null
      ? withPageTransaction(canonicalDir, {}, () =>
          Effect.gen(function* () {
            yield* claims.refuseHeld(canonicalDir, harness);
            yield* claims.publish(canonicalDir, claim);
          }),
        )
      : Effect.void;

  const launchFresh = Effect.gen(function* () {
    const serviceOpts: ManagedServerOptions = {
      host: access.host,
      bind: access.bind,
      ...(access.port !== undefined ? { port: access.port } : {}),
      lifetime,
    };
    if (options?.serve !== undefined) {
      return yield* options
        .serve(canonicalDir, serviceOpts)
        .pipe(
          Effect.catchTag("ServerSupersededError", (err) =>
            Effect.fail(new RefusedError({ reason: err.message })),
          ),
        );
    }
    const spawned = yield* spawnDetachedServer(
      canonicalDir,
      serviceOpts,
      options?.deadline,
    );
    if (spawned !== undefined) return spawned;
    const winner = yield* pageServices.runningServer(canonicalDir);
    if (winner !== undefined) {
      return pageUrl(canonicalDir, winner.host, winner.port, token);
    }
    return yield* new RefusedError({
      reason: `${canonicalDir}'s server was replaced while starting`,
    });
  });

  let url: string;
  if (sameServer && running !== undefined) {
    // Commit claim/lifetime before trusting a reused server so an unheld `session`
    // server whose orphan grace just elapsed cannot retire after we decide to reuse it.
    yield* commitClaim;
    if (switches) {
      yield* pageServices.writeService(canonicalDir, {
        ...running,
        lifetime,
      });
    }
    const stillRunning = yield* pageServices.runningServer(canonicalDir);
    url =
      stillRunning !== undefined
        ? pageUrl(canonicalDir, stillRunning.host, stillRunning.port, token)
        : yield* launchFresh;
  } else {
    url = yield* launchFresh;
    yield* commitClaim;
  }

  return yield* startedServer(canonicalDir, url, harness, claim !== null);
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
    return yield* restartServer(canonicalDir, service, options?.deadline);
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
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const pageServices = yield* PageServices;
  const canonicalDir = yield* canonicalPath(pageDir);
  const running = yield* pageServices.runningServer(canonicalDir);
  if (running === undefined) return;
  if (Predicate.isObject(running.runtime) && (yield* isRunningLeaf(running.runtime))) {
    return;
  }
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
      readonly publication?: ServedReading["publication"] | undefined;
      readonly watchCaller?: boolean | undefined;
      readonly extraHead?: string | undefined;
      readonly extraResources?: ReadonlyMap<string, ServingResource> | undefined;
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
      publication: options?.publication,
      extraHead: options?.extraHead,
      extraResources: options?.extraResources,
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
