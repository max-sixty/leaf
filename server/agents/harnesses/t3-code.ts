/**
 * T3 Code (`t3`) host harness:
 * read-only `statev2.sqlite` thread/run/dialog/provider queries (1s-TTL `Cache`),
 * `server-runtime.json` liveness checks (1s-TTL `Cache`),
 * optional `SessionState.t3CliPath` persistence (mode `0o600`),
 * `t3 thread send` wake launcher, and `t3 browser open --in-app --reuse` preview handoff.
 */
import {
  Cache,
  Duration,
  Effect,
  Exit,
  type FileSystem,
  Option,
  type Path,
  type PlatformError,
  Schema,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { spawnDetachedQuiet } from "../../platform/detached";
import { homeDir, isExecutable } from "../../platform/fs-ops";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import { isRfc3339, parseRfc3339Utc } from "../../platform/rfc3339";
import { readEnv, shellJoin } from "../../platform/util";
import { findExecutable } from "../../platform/which";
import type { TurnCut } from "../../records/served-readings";
import { expandHome } from "../../storage/files";
import {
  type LiveTurn,
  type PageClaim,
  type SessionLifecycle,
  type SessionOwner,
} from "../schemas";
import { isSessionLive, isTurnOpen, type SessionsService } from "../sessions";
import {
  HARNESS_CACHE_TTL,
  type HarnessInstance,
  type HarnessRuntime,
  type HarnessSpec,
  type HookPayload,
  isRegularFile,
  makeObservedSpawner,
  type NudgeOptions,
  SCRUBBED_IDENTITY_OVERLAY,
  withReadonlySqlite,
} from "./types";

export const T3_CODE_SPEC: HarnessSpec = {
  name: "t3-code",
  defaultAgent: "T3 Code",
  sessionVariables: ["T3CODE_THREAD_ID"],
  identityVariables: [
    "T3CODE_THREAD_ID",
    "T3CODE_CLI_PATH",
    "T3CODE_DESKTOP_HOST_SCOPE",
    "T3_ACP_MCP_ENDPOINT",
    "T3_ACP_MCP_AUTHORIZATION",
    "T3_ACP_MCP_NODE",
    "T3_ACP_MCP_ENTRYPOINT",
  ],
  deliveryAck: "none",
  adapter: false,
  stopContinues: false,
  hookContextBytes: null,
  inference: "t3-code",
  sandboxBridge: false,
};

const ACTIVE_RUN_STATUSES = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

const TERMINAL_RUN_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "rolled_back",
]);

const RUN_CUTS: Readonly<Record<string, TurnCut>> = {
  failed: "failed",
  cancelled: "interrupted",
  interrupted: "interrupted",
};

const DEV_SERVER_URL_SENTINEL = "http://localhost:5733";

const ServerRuntimeStateSchema = Schema.fromJsonString(
  Schema.Struct({
    pid: Schema.Int,
  }),
);
const decodeServerRuntimeState = Schema.decodeUnknownOption(ServerRuntimeStateSchema);

interface T3RunSnapshot {
  readonly id: string;
  readonly status: string;
  readonly requestedAt: string | null;
  readonly completedAt: string | null;
}

type T3ThreadSnapshot =
  | {
      readonly kind: "alive";
      readonly title: string | null;
      readonly provider: string | null;
      readonly hasPendingRequest: boolean;
      readonly pendingRequestSince: string | null;
      readonly latestRun: T3RunSnapshot | null;
    }
  | { readonly kind: "dead" }
  | { readonly kind: "unavailable" };

export interface T3ProviderInfo {
  readonly driver: string;
  readonly antigravityEnv?: Readonly<Record<string, string | undefined>> | undefined;
}

const nonEmptyTrimmed = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

const normalizeInstant = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length === 0) return null;
  const candidate = value.trim().replace(" ", "T");
  return isRfc3339(candidate) ? candidate : null;
};

interface T3CodeDeps {
  readonly fs: FileSystem.FileSystem;
  readonly pathService: Path.Path;
  readonly proc: ProcessInfo["Service"];
  readonly sessions: SessionsService;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
}

export const makeT3CodeRuntime = (deps: T3CodeDeps) =>
  Effect.gen(function* () {
    const { fs, pathService, proc, sessions, spawner } = deps;
    const { spawnObserved } = yield* makeObservedSpawner(spawner);

    const readThreadSnapshotUncached = (
      threadId: string,
      stateDir: string,
    ): Effect.Effect<T3ThreadSnapshot> =>
      Effect.gen(function* () {
        const dbPath = pathService.resolve(stateDir, "statev2.sqlite");
        const result = yield* withReadonlySqlite(fs, dbPath, (db) => {
          const thread = db
            .query<
              {
                title: unknown;
                archived_at: unknown;
                deleted_at: unknown;
              },
              [string]
            >(
              "SELECT title, archived_at, deleted_at " +
                "FROM orchestration_v2_projection_threads " +
                "WHERE thread_id = ? LIMIT 1",
            )
            .get(threadId);
          if (thread === null) return { kind: "dead" } as const;
          if (thread.deleted_at !== null || thread.archived_at !== null) {
            return { kind: "dead" } as const;
          }

          const title = nonEmptyTrimmed(thread.title);

          const provider = (() => {
            try {
              const row = db
                .query<{ active_driver: unknown; default_provider: unknown }, [string]>(
                  "SELECT t.default_provider, " +
                    "(SELECT json_extract(p.payload_json, '$.driver') " +
                    "FROM orchestration_v2_projection_provider_threads p " +
                    "WHERE p.provider_thread_id = t.active_provider_thread_id " +
                    "AND json_valid(p.payload_json) LIMIT 1) AS active_driver " +
                    "FROM orchestration_v2_projection_threads t " +
                    "WHERE t.thread_id = ? LIMIT 1",
                )
                .get(threadId);
              if (row === null) return null;
              return (
                nonEmptyTrimmed(row.active_driver) ??
                nonEmptyTrimmed(row.default_provider)
              );
            } catch {
              return null;
            }
          })();

          const pending = (() => {
            try {
              return db
                .query<{ created_at: unknown }, [string]>(
                  "SELECT created_at " +
                    "FROM orchestration_v2_projection_runtime_requests " +
                    "WHERE thread_id = ? AND status = 'pending' " +
                    "ORDER BY created_at ASC LIMIT 1",
                )
                .get(threadId);
            } catch {
              return null;
            }
          })();

          const run = (() => {
            try {
              return db
                .query<
                  {
                    run_id: unknown;
                    status: unknown;
                    requested_at: unknown;
                    completed_at: unknown;
                  },
                  [string]
                >(
                  "SELECT run_id, status, requested_at, completed_at " +
                    "FROM orchestration_v2_projection_runs " +
                    "WHERE thread_id = ? " +
                    "ORDER BY ordinal DESC LIMIT 1",
                )
                .get(threadId);
            } catch {
              return null;
            }
          })();

          const latestRun: T3RunSnapshot | null =
            run !== null &&
            typeof run.run_id === "string" &&
            typeof run.status === "string"
              ? {
                  id: run.run_id,
                  status: run.status,
                  requestedAt: normalizeInstant(run.requested_at),
                  completedAt: normalizeInstant(run.completed_at),
                }
              : null;

          return {
            kind: "alive",
            title,
            provider,
            hasPendingRequest: pending !== null,
            pendingRequestSince: normalizeInstant(pending?.created_at),
            latestRun,
          } satisfies T3ThreadSnapshot;
        });

        if (!result.ok) {
          return result.reason === "absent"
            ? { kind: "dead" }
            : { kind: "unavailable" };
        }
        return result.value;
      });

    const threadOwnsNativeSession = (
      threadId: string,
      nativeSessionId: string,
      stateDir: string,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const dbPath = pathService.resolve(stateDir, "statev2.sqlite");
        const result = yield* withReadonlySqlite(fs, dbPath, (db) => {
          const hit = db
            .query<{ found: number }, [string, string]>(
              "SELECT 1 AS found FROM orchestration_v2_projection_provider_threads " +
                "WHERE thread_id = ? AND json_valid(payload_json) " +
                "AND json_extract(payload_json, '$.nativeThreadRef.nativeId') = ? " +
                "LIMIT 1",
            )
            .get(threadId, nativeSessionId);
          return hit !== null;
        });
        return result.ok && result.value;
      });

    const resolveEnvLocation = (
      threadId: string,
    ): Effect.Effect<{
      readonly baseDir: string;
      readonly stateDir: string;
      readonly cliPath?: string | undefined;
    }> =>
      Effect.gen(function* () {
        const rawHome = yield* readEnv("T3CODE_HOME");
        const rawCli = yield* readEnv("T3CODE_CLI_PATH");
        const devUrl = yield* readEnv("VITE_DEV_SERVER_URL");
        const cliPath =
          rawCli !== undefined && rawCli.trim().length > 0 ? rawCli.trim() : undefined;

        let baseDir: string;
        if (rawHome !== undefined && rawHome.trim().length > 0) {
          baseDir = pathService.resolve(expandHome(rawHome.trim(), pathService));
        } else {
          let inferred: string | undefined;
          if (cliPath !== undefined) {
            const resolved = pathService.resolve(cliPath);
            if (pathService.basename(pathService.dirname(resolved)) === "bin") {
              const candidate = pathService.dirname(pathService.dirname(resolved));
              const hasDb =
                (yield* isRegularFile(
                  fs,
                  pathService.join(candidate, "userdata", "statev2.sqlite"),
                )) ||
                (yield* isRegularFile(
                  fs,
                  pathService.join(candidate, "dev", "statev2.sqlite"),
                ));
              if (hasDb) inferred = candidate;
            }
          }
          baseDir = inferred ?? pathService.join(homeDir(), ".t3");
        }

        const userdataDir = pathService.join(baseDir, "userdata");
        const devDir = pathService.join(baseDir, "dev");
        const candidates =
          devUrl !== undefined && rawHome === undefined
            ? ([devDir, userdataDir] as const)
            : ([userdataDir, devDir] as const);

        let stateDir: string = candidates[0];
        for (const candidate of candidates) {
          const snap = yield* readThreadSnapshotUncached(threadId, candidate);
          if (snap.kind !== "dead") {
            stateDir = candidate;
            break;
          }
        }

        return {
          baseDir,
          stateDir,
          ...(cliPath !== undefined ? { cliPath } : {}),
        };
      });

    const readServerPid = (stateDir: string): Effect.Effect<number | undefined> =>
      fs.readFileString(pathService.join(stateDir, "server-runtime.json")).pipe(
        Effect.map((text) => {
          const parsed = decodeServerRuntimeState(text);
          return Option.isSome(parsed) && parsed.value.pid > 0
            ? parsed.value.pid
            : undefined;
        }),
        Effect.orElseSucceed(() => undefined),
      );

    const serverPidCache = yield* Cache.make({
      capacity: 16,
      timeToLive: HARNESS_CACHE_TTL,
      lookup: (stateDir: string) =>
        Effect.gen(function* () {
          const pid = yield* readServerPid(stateDir);
          if (pid === undefined) return undefined;
          return (yield* proc.pidAlive(pid)) ? pid : undefined;
        }),
    });

    const snapshotCache = yield* Cache.makeWith(
      (key: readonly [threadId: string, stateDir: string]) =>
        readThreadSnapshotUncached(key[0], key[1]),
      {
        capacity: 128,
        // Never cache transient SQLite lock/IO errors across polls.
        timeToLive: (exit) =>
          Exit.isFailure(exit) || exit.value.kind === "unavailable"
            ? Duration.zero
            : HARNESS_CACHE_TTL,
      },
    );

    const readSnapshot = (
      threadId: string,
      stateDir: string,
    ): Effect.Effect<T3ThreadSnapshot> =>
      Cache.get(snapshotCache, [threadId, stateDir]);

    const stateDirFor = (sessionId: string): Effect.Effect<string | undefined> =>
      sessions.readLifecycle(sessionId).pipe(
        Effect.map((lifecycle) =>
          lifecycle?.owner.kind === "t3-code" ? lifecycle.owner.stateDir : undefined,
        ),
        Effect.orElseSucceed(() => undefined),
      );

    const t3CliInvocation = (stateDir: string) => {
      const baseDir = pathService.dirname(stateDir);
      const isDevDir = pathService.basename(stateDir) === "dev";
      const locationArgs = isDevDir
        ? ([] as const)
        : (["--base-dir", baseDir] as const);
      // T3's CLI resolves `<baseDir>/dev` only when VITE_DEV_SERVER_URL is set and
      // neither `--base-dir` nor `T3CODE_HOME` is explicit.
      const env: Readonly<Record<string, string | undefined>> = isDevDir
        ? {
            ...SCRUBBED_IDENTITY_OVERLAY,
            T3CODE_HOME: undefined,
            VITE_DEV_SERVER_URL: DEV_SERVER_URL_SENTINEL,
          }
        : SCRUBBED_IDENTITY_OVERLAY;
      return { locationArgs, env };
    };

    const antigravityEnvFor = (
      stateDir: string,
    ): Effect.Effect<Readonly<Record<string, string | undefined>> | undefined> =>
      Effect.gen(function* () {
        const currentGeminiHome = yield* readEnv("GEMINI_HOME");
        if (currentGeminiHome === undefined || currentGeminiHome.length === 0) {
          return undefined;
        }
        const t3AgyRoot = pathService.resolve(stateDir, "providers", "antigravity");
        const resolvedHome = pathService.resolve(currentGeminiHome);
        const insideT3Profile =
          resolvedHome === t3AgyRoot ||
          resolvedHome.startsWith(`${t3AgyRoot}${pathService.sep}`);
        // T3 points GEMINI_HOME at its isolated ACP profile (which holds
        // antigravity-acp/, not antigravity-cli/); strip it so `agy` reads
        // the user's normal CLI auth and never writes into T3's userdata.
        return insideT3Profile
          ? {
              GEMINI_HOME: undefined,
              AGY_ACP_FORCE_FILE_STORAGE: undefined,
              AGY_CLI_FORCE_FILE_TOKEN_STORAGE: undefined,
            }
          : undefined;
      });

    const providerFor = (sessionId: string): Effect.Effect<T3ProviderInfo | null> =>
      Effect.gen(function* () {
        const stateDir = yield* stateDirFor(sessionId);
        if (stateDir === undefined) return null;
        const snapshot = yield* readSnapshot(sessionId, stateDir);
        if (snapshot.kind !== "alive" || snapshot.provider === null) return null;
        const antigravityEnv =
          snapshot.provider === "antigravity"
            ? yield* antigravityEnvFor(stateDir)
            : undefined;
        return {
          driver: snapshot.provider,
          ...(antigravityEnv !== undefined ? { antigravityEnv } : {}),
        };
      });

    const t3CliCommand = (
      sessionId: string,
      stateDir: string,
    ): Effect.Effect<string | undefined> =>
      Effect.gen(function* () {
        const state = yield* sessions
          .readState(sessionId)
          .pipe(Effect.orElseSucceed(() => null));
        if (state?.t3CliPath !== undefined && state.t3CliPath.length > 0) {
          if (yield* isExecutable(state.t3CliPath)) return state.t3CliPath;
        }
        const bundled = pathService.join(pathService.dirname(stateDir), "bin", "t3");
        if (yield* isExecutable(bundled)) return bundled;
        return yield* findExecutable("t3");
      });

    const processPid = (): Effect.Effect<number | undefined> =>
      Effect.gen(function* () {
        const threadId = yield* readEnv("T3CODE_THREAD_ID");
        if (threadId === undefined) return undefined;
        const { stateDir } = yield* resolveEnvLocation(threadId);
        return yield* Cache.get(serverPidCache, stateDir);
      });

    const ownsChild = (
      threadId: string,
      childSession: string,
      childPid: number | undefined,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const { stateDir } = yield* resolveEnvLocation(threadId);
        if (yield* threadOwnsNativeSession(threadId, childSession, stateDir)) {
          return true;
        }
        if (childPid !== undefined) {
          const serverPid = yield* Cache.get(serverPidCache, stateDir);
          if (serverPid !== undefined) {
            const info = yield* proc.processInfo(childPid);
            if (info?.ppid === serverPid) return true;
          }
        }
        return false;
      });

    const owner = Effect.fn("T3Code.owner")(function* (
      harness: HarnessInstance,
    ): Effect.fn.Return<SessionOwner, RefusedError> {
      const location = yield* resolveEnvLocation(harness.session);
      const snapshot = yield* readThreadSnapshotUncached(
        harness.session,
        location.stateDir,
      );
      if (snapshot.kind !== "alive") {
        return yield* new RefusedError({
          reason:
            `T3CODE_THREAD_ID (${harness.session}) names no active thread in ` +
            `${pathService.join(location.stateDir, "statev2.sqlite")}; ` +
            "run the command from an open T3 Code thread, or unset T3CODE_THREAD_ID",
        });
      }
      // Persist T3CODE_CLI_PATH only when it differs from `<baseDir>/bin/t3`.
      const bundledCli = pathService.join(location.baseDir, "bin", "t3");
      if (
        location.cliPath !== undefined &&
        pathService.resolve(location.cliPath) !== pathService.resolve(bundledCli)
      ) {
        yield* sessions
          .updateState(harness.session, (cur) =>
            cur.t3CliPath === location.cliPath
              ? Effect.succeed([undefined, undefined] as const)
              : Effect.succeed([
                  { ...cur, t3CliPath: location.cliPath },
                  undefined,
                ] as const),
          )
          .pipe(Effect.ignore);
      }
      return { kind: "t3-code", stateDir: location.stateDir };
    });

    const ownerLives = (sessionId: string, stateDir: string): Effect.Effect<boolean> =>
      readSnapshot(sessionId, stateDir).pipe(
        // Fail open on transient SQLite errors so a WAL checkpoint never retires a live page.
        Effect.map((snapshot) => snapshot.kind !== "dead"),
      );

    const liveTurn = (
      harness: HarnessInstance,
    ): Effect.Effect<LiveTurn | null, PlatformError.PlatformError> =>
      Effect.gen(function* () {
        const stateDir = yield* stateDirFor(harness.session);
        if (stateDir === undefined) return null;
        const snapshot = yield* readSnapshot(harness.session, stateDir);
        if (snapshot.kind !== "alive") return null;

        if (snapshot.hasPendingRequest) {
          const since =
            snapshot.pendingRequestSince ?? snapshot.latestRun?.requestedAt ?? null;
          return since !== null ? { state: "awaiting_user", since } : null;
        }
        const run = snapshot.latestRun;
        if (run === null) return null;
        if (ACTIVE_RUN_STATUSES.has(run.status)) {
          const since = run.requestedAt;
          return since !== null ? { state: "busy", since } : null;
        }
        if (TERMINAL_RUN_STATUSES.has(run.status)) {
          const since = run.completedAt ?? run.requestedAt;
          return since !== null
            ? {
                state: "idle",
                since,
                ...(RUN_CUTS[run.status] && { cut: RUN_CUTS[run.status] }),
              }
            : null;
        }
        return null;
      });

    const sessionName = (
      claim: Pick<PageClaim, "id" | "generation">,
      session: SessionLifecycle | null,
    ): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const stateDir =
          session !== null &&
          session.generation === claim.generation &&
          session.owner.kind === "t3-code"
            ? session.owner.stateDir
            : yield* stateDirFor(claim.id);
        if (stateDir === undefined) return null;
        const snapshot = yield* readSnapshot(claim.id, stateDir);
        return snapshot.kind === "alive" ? snapshot.title : null;
      });

    const reconcileTurn = (
      harness: HarnessInstance,
      _payload: HookPayload,
      expected: SessionLifecycle | null,
    ): Effect.Effect<SessionLifecycle | null> =>
      Effect.gen(function* () {
        const stateDir = yield* stateDirFor(harness.session);
        if (stateDir === undefined) return expected;
        // Bypass the 1s cache so a command in a newly opened turn sees its run id at once.
        const snapshot = yield* readThreadSnapshotUncached(harness.session, stateDir);
        if (snapshot.kind !== "alive") return expected;
        const run = snapshot.latestRun;
        if (run === null) return expected;
        if (
          !ACTIVE_RUN_STATUSES.has(run.status) &&
          !TERMINAL_RUN_STATUSES.has(run.status)
        ) {
          return expected;
        }

        const current = yield* sessions
          .readLifecycle(harness.session)
          .pipe(Effect.orElseSucceed(() => expected));
        if (!isSessionLive(current)) return current;
        if (isTurnOpen(current, run.id)) return current;
        if (current.turn.kind === "closed" && current.turn.id === run.id) {
          return current;
        }

        const rawObserved = run.requestedAt ?? run.completedAt;
        const observedAt =
          rawObserved !== null
            ? Option.getOrUndefined(parseRfc3339Utc(rawObserved))
            : undefined;
        // Keep the turn open under T3's latest run id so liveTurn governs
        // busy / terminal / idle without hooks closing turns.
        return yield* sessions
          .advanceTurn(harness.session, {
            turnId: run.id,
            running: true,
            observedAt,
          })
          .pipe(Effect.orElseSucceed(() => current));
      });

    const inputWakes = (harness: HarnessInstance): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const stateDir = yield* stateDirFor(harness.session);
        if (stateDir === undefined) return false;
        const pid = yield* Cache.get(serverPidCache, stateDir);
        if (pid === undefined) return false;
        return (yield* t3CliCommand(harness.session, stateDir)) !== undefined;
      });

    const nudge = (
      harness: HarnessInstance,
      line: () => string,
      options: NudgeOptions,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const stateDir = yield* stateDirFor(harness.session);
        if (stateDir === undefined) return false;
        const serverPid = yield* Cache.get(serverPidCache, stateDir);
        if (serverPid === undefined) return false;
        const cli = yield* t3CliCommand(harness.session, stateDir);
        if (cli === undefined) return false;
        // Re-read uncached state right before spawning `t3 thread send`: T3 treats
        // `thread send` on a pending runtime request as answering that dialog, and
        // a run may have started within the 1s cache window.
        const fresh = yield* readThreadSnapshotUncached(harness.session, stateDir);
        if (
          fresh.kind !== "alive" ||
          fresh.hasPendingRequest ||
          (fresh.latestRun !== null && ACTIVE_RUN_STATUSES.has(fresh.latestRun.status))
        ) {
          return false;
        }

        const { locationArgs, env } = t3CliInvocation(stateDir);
        const args = ["thread", "send", ...locationArgs, harness.session, "-"];

        yield* spawnObserved(cli, args, {
          env,
          stdin: line(),
          onFailure: options.onFailure,
        });
        return true;
      });

    const openPreview = (
      harness: HarnessInstance,
      url: string,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const stateDir = yield* stateDirFor(harness.session);
        if (stateDir === undefined) return false;
        const serverPid = yield* Cache.get(serverPidCache, stateDir);
        if (serverPid === undefined) return false;
        const cli = yield* t3CliCommand(harness.session, stateDir);
        if (cli === undefined) return false;
        const { locationArgs, env } = t3CliInvocation(stateDir);
        const args = ["browser", "open", "--in-app", "--reuse", ...locationArgs, url];
        return yield* spawnDetachedQuiet(cli, args, {
          env: { ...env, T3CODE_THREAD_ID: harness.session },
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        );
      });

    const runtime: HarnessRuntime = {
      spec: T3_CODE_SPEC,
      processPid,
      ownsChild,
      owner,
      liveTurn,
      sessionName,
      reconcileTurn,
      inputWakes,
      nudge,
      openPreview,
      inputUnpicked: (pageDir) =>
        `Leaf wakes this T3 Code thread for new input once the turn ends, or run \`${shellJoin("leaf", "page", "state", pageDir)}\` to read it now.`,
    };

    return { runtime, ownerLives, providerFor };
  });
