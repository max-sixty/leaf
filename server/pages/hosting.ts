/**
 * Managed page server hosting, machine access key minting, address resolution,
 * detached startup/restart, and stop operations.
 *
 * Uses Leaf's ONE Effect-scoped `PageServer` (`server/serving/page-server.ts`)
 * for both foreground/detached managed servers and loopback temporary servers.
 */
import {
  Config,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Scope,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import {
  ACCESS,
  SERVER_LOCK,
  SERVICE,
  SERVICE_FILE,
  SERVING_LOCK,
  type ServiceRecord,
  claimIsActive,
  pageClaim,
  pageOrigin,
  pageUrl,
  runningServer,
} from "../agents/claims";
import { HarnessReaders } from "../agents/harnesses";
import { jsonlLine } from "../platform/command-result";
import {
  StillStartingError,
  leafServerSpawnSpec,
  startDetached,
} from "../platform/detached";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { writeFdLine, writeLeaseFd } from "../platform/fs-ops";
import { RefusedError, type SourceFinding, findingToJson } from "../platform/refusals";
import { expireObservations } from "../records/observations";
import { startHandoverPass } from "../serving/handover";
import {
  readServiceRecord,
  recordServerExit,
  watchServiceLifetime,
  writeServiceRecord,
} from "../serving/lifetime";
import { startListingPublisher } from "../serving/listing-publisher";
import { type PageServerHandle, startPageServer } from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import { isIpAddress, isLoopbackIp, randomHex } from "../serving/security";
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
  readMachineSettings,
  settingsPath,
} from "../source/layer";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, lstatIfExists, pluginRoot } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { StateHome, holdMode } from "../storage/state-home";

const HOSTNAME_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;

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

export interface PageAccess {
  readonly host: string;
  readonly bind: string;
  readonly port?: number | undefined;
  readonly lifetime?: "session" | "persistent" | undefined;
}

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

/**
 * Read or mint the machine's shared serving handover key in
 * `<state-home>/access@13.json` (`0o600`) under `access.lock`.
 */
export const hostKey = Effect.fn("hosting.hostKey")(function* (): Effect.fn.Return<
  string,
  RecordCorruptError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const home = yield* StateHome;

  let access = yield* ACCESS.read(home.accessPath);
  if (access === undefined) {
    const lockPath = pathService.join(
      pathService.dirname(home.accessPath),
      "access.lock",
    );
    access = yield* fileLock.withLock(lockPath, () =>
      Effect.gen(function* () {
        const rechecked = yield* ACCESS.read(home.accessPath);
        if (rechecked !== undefined) return rechecked;
        const minted = { token: randomHex(16) };
        yield* ACCESS.write(home.accessPath, minted, { mode: 0o600 });
        return minted;
      }),
    );
  }
  const physical = ACCESS.file(home.accessPath, pathService);
  yield* holdMode(physical, 0o600).pipe(Effect.ignore);
  return access.token;
});

/**
 * Resolve where a page is reached (`host`, `bind`, optional `port`, `lifetime`)
 * from `service@15.json`, `--host`, `~/.config/leaf/config.toml`, and
 * `SSH_CONNECTION`.
 */
export const pageAccess = Effect.fn("hosting.pageAccess")(function* (
  pageDir: string,
  host?: string | undefined,
  port?: number | undefined,
): Effect.fn.Return<
  PageAccess,
  RefusedError | RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const existing = yield* readServiceRecord(pageDir);
  if (existing !== undefined && (host === undefined || host.length === 0)) {
    const lifetime =
      existing.lifetime === "persistent" || existing.lifetime === "session"
        ? existing.lifetime
        : undefined;
    return {
      host: existing.host,
      bind: typeof existing.bind === "string" ? existing.bind : existing.host,
      port: port ?? existing.port,
      ...(lifetime !== undefined ? { lifetime } : {}),
    };
  }

  const machineSettings = yield* readMachineSettings();
  const stated = host !== undefined && host.length > 0 ? host : machineSettings.host;

  if (stated !== undefined && stated.length > 0) {
    if (!isIpAddress(stated) && !HOSTNAME_RE.test(stated)) {
      const source =
        host !== undefined && host.length > 0
          ? `--host ${host}`
          : `${yield* settingsPath()}: host ${stated}`;
      return yield* new RefusedError({
        reason:
          `${source}: not a hostname or IP address ` +
          "(no scheme, no port — pass --port to choose one)",
      });
    }
    const addr = stated.toLowerCase() === "localhost" ? "127.0.0.1" : stated;
    const bind = isLoopbackIp(addr) ? addr : "::";
    const existingLifetime =
      existing?.lifetime === "persistent" || existing?.lifetime === "session"
        ? existing.lifetime
        : undefined;
    return {
      host: stated,
      bind,
      ...(port !== undefined
        ? { port }
        : existing !== undefined
          ? { port: existing.port }
          : {}),
      ...(existingLifetime !== undefined ? { lifetime: existingLifetime } : {}),
    };
  }

  const sshOpt = yield* Config.option(Config.String("SSH_CONNECTION")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const parts = Option.isSome(sshOpt) ? sshOpt.value.trim().split(/\s+/) : [];
  const addr =
    parts.length === 4 && parts[2] !== undefined && parts[2] !== "UNKNOWN"
      ? parts[2]
      : "127.0.0.1";
  return {
    host: addr,
    bind: addr,
    ...(port !== undefined ? { port } : {}),
  };
});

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
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalDir = yield* canonicalPath(pageDir);
  const lockPath = pathService.join(canonicalDir, SERVER_LOCK);
  const servicePath = pathService.join(canonicalDir, SERVICE_FILE);

  const wasRunning = yield* fileLock.probeHeld(lockPath);
  const otherShapes = yield* SERVICE.others(servicePath);
  for (const other of otherShapes) {
    yield* fs.remove(other, { force: true }).pipe(Effect.ignore);
  }
  const service = yield* readServiceRecord(canonicalDir);
  if (service !== undefined) {
    const enabled = service.enabled && options?.stopping !== true;
    yield* writeServiceRecord(canonicalDir, {
      ...service,
      enabled,
      server_id: "",
    });
  }
  // Wait for the previous incarnation to drop `server.lock`.
  yield* fileLock.withLock(lockPath, () => Effect.void);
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
  RefusedError | RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const canonicalDir = yield* canonicalPath(pageDir);
  const service = yield* readServiceRecord(canonicalDir);
  if (service === undefined) {
    return yield* new RefusedError({
      reason: `no service record in ${canonicalDir}`,
    });
  }
  const lifetime = typeof service.lifetime === "string" ? service.lifetime : "session";
  return {
    page: canonicalDir,
    lifetime,
    ...(lifetime === "persistent"
      ? { stop: `leaf server stop ${JSON.stringify(canonicalDir)}` }
      : {}),
    runtime: service.runtime ?? {},
  };
});

export interface ManagedServerOptions {
  readonly host: string;
  readonly bind: string;
  readonly port?: number | undefined;
  readonly lifetime: "session" | "persistent";
}

export interface ManagedServerHandle extends PageServerHandle {
  /** Wait until `service@15.json` stop/replacement, orphan timeout, or shutdown ends the server. */
  readonly waitUntilEnded: Effect.Effect<string>;
}

/**
 * Start a managed durable `PageServer` inside the caller's `Scope`:
 * acquires `server.lock` writing `serverId`, writes `service@15.json`, starts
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
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | StateHome
    | HarnessReaders
  > {
    const scope = yield* Scope.Scope;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const watchDeps = yield* Effect.context<
      | FileSystem.FileSystem
      | Path.Path
      | FileLock
      | StateHome
      | HarnessReaders
      | PresenceProvider
    >();
    const canonicalDir = yield* canonicalPath(pageDir);
    const token = yield* hostKey();
    const runtimeInfo = yield* payloadProvenance({ includePath: true });

    const requestedPort = serviceOptions.port ?? 0;
    const before = yield* readServiceRecord(canonicalDir);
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

    yield* writeServiceRecord(canonicalDir, {
      host: serviceOptions.host,
      bind: serviceOptions.bind,
      port: handle.port,
      enabled: true,
      lifetime: serviceOptions.lifetime,
      runtime: runtimeInfo,
      server_id: handle.serverId,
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
 * `servingLockFd` so the child finishes starting even if the caller times out.
 */
const spawnDetachedServer = Effect.fn("hosting.spawnDetachedServer")(function* (
  pageDir: string,
  service: ManagedServerOptions,
  servingLockFd: number,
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
    what: `the server for ${canonicalDir}`,
    lockFd: servingLockFd,
    deadline,
  });
  const url = answer["url"];
  if (typeof url !== "string" || url.length === 0) {
    return yield* new RefusedError({
      reason: `the server for ${canonicalDir} returned no URL`,
    });
  }
  return url;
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
    readonly deadline?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  {
    readonly url: string;
    readonly page: string;
    readonly lifetime: string;
    readonly stop?: string;
    readonly runtime: unknown;
  },
  | RefusedError
  | StillStartingError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | StateHome
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalDir = yield* canonicalPath(pageDir);
  const servingLockPath = pathService.join(canonicalDir, SERVING_LOCK);

  const url = yield* fileLock.withLock(servingLockPath, (lock) =>
    Effect.gen(function* () {
      const access = yield* pageAccess(canonicalDir, options?.host, options?.port);
      const lifetime = resolveServiceLifetime({
        persistent: options?.persistent,
        hasClaim: options?.hasClaim,
        recordedLifetime: access.lifetime,
      });
      const running = yield* runningServer(canonicalDir);
      const token = yield* hostKey();

      const sameLeaf =
        running !== undefined &&
        Predicate.isObject(running.runtime) &&
        (yield* isRunningLeaf(running.runtime));
      const matches =
        sameLeaf &&
        running.host === access.host &&
        (typeof running.bind === "string" ? running.bind : running.host) ===
          access.bind &&
        (access.port === undefined || running.port === access.port) &&
        (!options?.persistent || running.lifetime === "persistent");

      if (matches && running !== undefined) {
        const layer = yield* readLayerRecord(canonicalDir);
        if (layer === null) {
          return yield* new RefusedError({
            reason: `no layer.json in ${canonicalDir}; run \`leaf page init\` first`,
          });
        }
        return pageUrl(canonicalDir, running.host, running.port, token);
      }

      return yield* spawnDetachedServer(
        canonicalDir,
        {
          host: access.host,
          bind: access.bind,
          ...(access.port !== undefined ? { port: access.port } : {}),
          lifetime,
        },
        lock.fd,
        options?.deadline,
      );
    }),
  );

  const reading = yield* serverReading(canonicalDir);
  return { url, ...reading };
});

/**
 * Stop serving `pageDir` until started again.
 * Returns whether a server was running.
 */
export const cmdStop = Effect.fn("hosting.cmdStop")(function* (
  pageDir: string,
): Effect.fn.Return<
  boolean,
  RecordCorruptError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalDir = yield* canonicalPath(pageDir);
  return yield* fileLock.withLock(pathService.join(canonicalDir, SERVING_LOCK), () =>
    endServer(canonicalDir, { stopping: true }),
  );
});

const meantToServe = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  ServiceRecord | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome | HarnessReaders
> {
  const service = yield* readServiceRecord(pageDir);
  if (service === undefined || !service.enabled) return undefined;
  if (service.lifetime === "persistent") return service;
  const claim = yield* pageClaim(pageDir);
  const alive = claim !== null ? yield* claimIsActive(claim) : false;
  return alive ? service : undefined;
});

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
  servingLockFd: number,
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
  | StateHome
  | HarnessReaders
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
                bind: typeof service.bind === "string" ? service.bind : service.host,
                port: service.port,
                lifetime: service.lifetime === "persistent" ? "persistent" : "session",
              },
              servingLockFd,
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
 * Start a loopback-only temporary `PageServer` with no durable `service@15.json`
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
