/**
 * Antigravity (`agy` CLI and Antigravity Desktop App) harness:
 * per-PID `ANTIGRAVITY_ENDPOINT` persistence (`antigravity/<pid>@1.json`,
 * mode `0o600`, shared with the Desktop sidecar), 1s-TTL
 * `ConversationService/GetConversation` RPC (with 1.5s header+body timeout),
 * 1s-TTL `conversation_summaries.db` SQLite fallback, `sidecar: true` URL
 * check, and `agentapi send-message` wake launcher.
 */
import { Database, constants } from "bun:sqlite";
import {
  Cache,
  DateTime,
  Effect,
  Equal,
  Exit,
  Fiber,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
  Scope,
  Stream,
} from "effect";
import { type HttpClient, HttpClientRequest } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { spawnDetachedQuiet } from "../../platform/detached";
import { isExecutable } from "../../platform/fs-ops";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError, type RecordCorruptError } from "../../platform/refusals";
import { sandboxRemedy } from "../../platform/sandbox";
import { readEnv } from "../../platform/util";
import { findExecutable } from "../../platform/which";
import type { StateHomeService } from "../../storage/state-home";
import {
  ANTIGRAVITY_ENDPOINT,
  type AntigravityEndpoint,
  type AntigravityEndpointRecord,
  type LiveTurn,
  parseAwareInstant,
  type SessionLifecycle,
  type SessionOwner,
} from "../schemas";
import { readClaims, type SessionsService } from "../sessions";
import {
  HARNESS_CACHE_TTL,
  type HarnessInstance,
  type HarnessRuntime,
  type HarnessSpec,
  type HookPayload,
  isRegularFile,
  type NudgeOptions,
} from "./types";

export const ANTIGRAVITY_SPEC: HarnessSpec = {
  name: "antigravity",
  defaultAgent: "Antigravity",
  sessionVariables: ["ANTIGRAVITY_CONVERSATION_ID"],
  identityVariables: [
    "ANTIGRAVITY_CONVERSATION_ID",
    "ANTIGRAVITY_AGENT",
    "ANTIGRAVITY_LS_ADDRESS",
    "ANTIGRAVITY_CSRF_TOKEN",
    "ANTIGRAVITY_AGENTAPI_EXE",
    "ANTIGRAVITY_APP_DATA_DIR",
  ],
  deliveryAck: "on_return",
  updatesInPlace: true,
  adapter: false,
  stopContinues: true,
  hookContextBytes: 48_000,
  inference: "antigravity",
  sandboxBridge: false,
};

const AntigravityNotFoundSchema = Schema.Struct({
  code: Schema.Literal("not_found"),
});
const decodeAntigravityNotFound = Schema.decodeUnknownOption(AntigravityNotFoundSchema);

const AntigravityConversationSchema = Schema.Struct({
  annotations: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        archived: Schema.optional(Schema.NullOr(Schema.Boolean)),
        title: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
  state: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        runState: Schema.optional(Schema.NullOr(Schema.String)),
        updateTime: Schema.optional(Schema.NullOr(Schema.String)),
        summary: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});
type AntigravityConversation = typeof AntigravityConversationSchema.Type;
const decodeAntigravityConversation = Schema.decodeUnknownOption(
  AntigravityConversationSchema,
);

type ConversationLookup =
  | {
      readonly _tag: "found";
      readonly nonEmpty: boolean;
      readonly conversation: AntigravityConversation;
    }
  | { readonly _tag: "not_found" }
  | { readonly _tag: "unavailable" };

interface SummaryRow {
  readonly status: string;
  readonly notFullyIdle: boolean;
  readonly hasActiveChild: boolean;
  readonly updated: string | null;
  readonly title: string | null;
}

const normalizeSummaryInstant = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length === 0) return null;
  const normalized =
    value.includes(" ") && !value.includes("T") ? value.replace(" ", "T") : value;
  const parsed = parseAwareInstant(normalized);
  if (Option.isNone(parsed)) return null;
  // Drop Go's zero time.Time (`0001-01-01`).
  if (DateTime.getPartUtc(parsed.value, "year") <= 1) return null;
  return normalized;
};

const idleHasActiveChild = (summary: SummaryRow | null): boolean =>
  summary !== null && summary.notFullyIdle && summary.hasActiveChild;

export const summaryBusy = (summary: SummaryRow | null): boolean | null => {
  if (summary === null) return null;
  if (summary.status === "CASCADE_RUN_STATUS_CANCELING") return false;
  if (
    summary.status === "CASCADE_RUN_STATUS_RUNNING" ||
    summary.status === "CASCADE_RUN_STATUS_BUSY"
  ) {
    return true;
  }
  if (summary.status === "CASCADE_RUN_STATUS_IDLE") {
    return idleHasActiveChild(summary);
  }
  return null;
};

export const readSummaryRow = Effect.fn("antigravity.readSummaryRow")(function* (
  sessionId: string,
  appData: string,
): Effect.fn.Return<SummaryRow | null, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dbPath = pathService.resolve(appData, "conversation_summaries.db");
  if (!(yield* isRegularFile(fs, dbPath))) return null;
  const hasWal = yield* fs
    .exists(`${dbPath}-wal`)
    .pipe(Effect.orElseSucceed(() => false));
  return yield* Effect.acquireUseRelease(
    Effect.try(() =>
      hasWal
        ? new Database(dbPath, { readonly: true })
        : new Database(
            `${Bun.pathToFileURL(dbPath).href}?immutable=1`,
            constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI,
          ),
    ),
    (db) =>
      Effect.try(() => {
        const row = db
          .query<
            {
              status: unknown;
              not_fully_idle: unknown;
              last_modified_time: unknown;
              title: unknown;
              has_active_child: unknown;
            },
            [string, string]
          >(
            "SELECT status, not_fully_idle, last_modified_time, title, " +
              "CASE WHEN not_fully_idle != 0 THEN EXISTS(" +
              "SELECT 1 FROM conversation_summaries " +
              "WHERE parent_conversation_id = ? AND not_fully_idle != 0" +
              ") ELSE 0 END AS has_active_child " +
              "FROM conversation_summaries WHERE conversation_id = ?",
          )
          .get(sessionId, sessionId);
        if (row === null) return null;
        const rawNotIdle = row.not_fully_idle;
        const notFullyIdle =
          typeof rawNotIdle === "number" || typeof rawNotIdle === "boolean"
            ? Boolean(rawNotIdle)
            : ["1", "true"].includes(String(rawNotIdle).trim().toLowerCase());
        const rawTitle = row.title;
        const title =
          typeof rawTitle === "string" && rawTitle.trim().length > 0
            ? rawTitle.trim()
            : null;
        return {
          status: typeof row.status === "string" ? row.status : "",
          notFullyIdle,
          hasActiveChild: Boolean(row.has_active_child),
          updated: normalizeSummaryInstant(row.last_modified_time),
          title,
        } satisfies SummaryRow;
      }),
    (db) => Effect.sync(() => db.close()),
  ).pipe(Effect.orElseSucceed(() => null));
});

export interface AntigravityDeps {
  readonly fs: FileSystem.FileSystem;
  readonly pathService: Path.Path;
  readonly proc: ProcessInfo["Service"];
  readonly client: HttpClient.HttpClient;
  readonly sessions: SessionsService;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly home: StateHomeService;
}

export const makeAntigravityRuntime = (deps: AntigravityDeps) =>
  Effect.gen(function* () {
    const { fs, pathService, proc, client, sessions, spawner, home } = deps;
    const pendingNudgeWatchers = new Set<Fiber.Fiber<void, never>>();

    yield* Effect.addFinalizer(() =>
      pendingNudgeWatchers.size === 0
        ? Effect.void
        : Effect.forEach([...pendingNudgeWatchers], (fiber) => Fiber.await(fiber), {
            concurrency: "unbounded",
          }).pipe(Effect.timeoutOption("3 seconds"), Effect.asVoid),
    );

    const cacheKey = (pid: number, sessionId: string): string => `${pid}\0${sessionId}`;
    const parseCacheKey = (key: string): readonly [number, string] => {
      const sep = key.indexOf("\0");
      return [Number(key.slice(0, sep)), key.slice(sep + 1)] as const;
    };

    const readLs = (
      pid: number,
    ): Effect.Effect<AntigravityEndpointRecord | undefined> =>
      Effect.gen(function* () {
        if (!(yield* proc.pidAlive(pid))) return undefined;
        const record = yield* ANTIGRAVITY_ENDPOINT.read(
          home.antigravityEndpointPath(pid),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );
        return record !== undefined && record.pid === pid ? record : undefined;
      }).pipe(Effect.orElseSucceed(() => undefined));

    const readEndpointByPid = (
      pid: number,
    ): Effect.Effect<AntigravityEndpoint | undefined> =>
      readLs(pid).pipe(
        Effect.map((record) =>
          record !== undefined && record.address !== undefined
            ? {
                pid: record.pid,
                address: record.address,
                token: record.token ?? "",
                ...(record.exe !== undefined ? { exe: record.exe } : {}),
                ...(record.appData !== undefined ? { appData: record.appData } : {}),
                ...(record.sidecar !== undefined ? { sidecar: record.sidecar } : {}),
              }
            : undefined,
        ),
      );

    const sessionPid = (
      sessionId: string,
      session?: SessionLifecycle | null,
    ): Effect.Effect<number | undefined> =>
      Effect.gen(function* () {
        const lifecycle =
          session !== undefined && session !== null
            ? session
            : yield* sessions
                .readLifecycle(sessionId)
                .pipe(Effect.orElseSucceed(() => null));
        return lifecycle?.owner.kind === "antigravity"
          ? lifecycle.owner.pid
          : undefined;
      });

    const fetchConversation = (
      sessionId: string,
      endpoint: AntigravityEndpoint,
    ): Effect.Effect<ConversationLookup> => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
      };
      if (endpoint.token.length > 0) {
        headers["x-antigravity-csrf-token"] = endpoint.token;
      }
      const request = HttpClientRequest.post(
        `http://${endpoint.address}/product.v1.ConversationService/GetConversation`,
      ).pipe(
        HttpClientRequest.setHeaders(headers),
        HttpClientRequest.bodyJsonUnsafe({ conversationId: sessionId }),
      );

      // Bound both headers and body read inside one 1.5s timeout so a stalled body cannot hang.
      return Effect.gen(function* () {
        const response = yield* client.execute(request);
        if (response.status === 404) {
          const body = yield* response.json.pipe(Effect.orElseSucceed(() => undefined));
          return Option.isSome(decodeAntigravityNotFound(body))
            ? ({ _tag: "not_found" } as const)
            : ({ _tag: "unavailable" } as const);
        }
        if (response.status < 200 || response.status >= 300) {
          return { _tag: "unavailable" } as const;
        }
        const body = yield* response.json;
        if (!Predicate.isObject(body) || Array.isArray(body)) {
          return { _tag: "unavailable" } as const;
        }
        const parsed = decodeAntigravityConversation(body);
        if (Option.isNone(parsed)) {
          return { _tag: "unavailable" } as const;
        }
        return {
          _tag: "found" as const,
          nonEmpty: Object.keys(body).length > 0,
          conversation: parsed.value,
        };
      }).pipe(
        Effect.timeoutOption("1500 millis"),
        Effect.orElseSucceed(() => Option.none<ConversationLookup>()),
        Effect.map(
          Option.getOrElse(() => ({ _tag: "unavailable" }) as ConversationLookup),
        ),
      );
    };

    const conversationCache = yield* Cache.make({
      capacity: 128,
      timeToLive: HARNESS_CACHE_TTL,
      lookup: (key: string) => {
        const [pid, sessionId] = parseCacheKey(key);
        return readEndpointByPid(pid).pipe(
          Effect.flatMap((endpoint) =>
            endpoint === undefined
              ? Effect.succeed<ConversationLookup>({ _tag: "unavailable" })
              : fetchConversation(sessionId, endpoint),
          ),
        );
      },
    });

    const summaryCache = yield* Cache.make({
      capacity: 128,
      timeToLive: HARNESS_CACHE_TTL,
      lookup: (key: string) => {
        const [pid, sessionId] = parseCacheKey(key);
        return readEndpointByPid(pid).pipe(
          Effect.flatMap((endpoint) =>
            endpoint?.appData
              ? readSummaryRow(sessionId, endpoint.appData).pipe(
                  Effect.provideService(FileSystem.FileSystem, fs),
                  Effect.provideService(Path.Path, pathService),
                )
              : Effect.succeed(null),
          ),
        );
      },
    });

    const processPid = (): Effect.Effect<number | undefined> =>
      proc
        .ancestry()
        .pipe(
          Effect.map(
            (chain) =>
              chain.find(
                (a) => a.name === "antigravity" || a.name === "language_server",
              )?.pid,
          ),
        );

    const recordEndpointFromEnv = (pid: number): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const address = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
        if (address === undefined) return false;
        const token = (yield* readEnv("ANTIGRAVITY_CSRF_TOKEN")) ?? "";
        const exe = yield* readEnv("ANTIGRAVITY_AGENTAPI_EXE");
        const appData = yield* readEnv("ANTIGRAVITY_APP_DATA_DIR");
        const target = home.antigravityEndpointPath(pid);
        const existing = yield* ANTIGRAVITY_ENDPOINT.read(target).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.orElseSucceed(() => undefined),
        );
        const next: AntigravityEndpointRecord = {
          pid,
          address,
          token,
          ...(exe !== undefined
            ? { exe }
            : existing?.exe !== undefined
              ? { exe: existing.exe }
              : {}),
          ...(appData !== undefined
            ? { appData }
            : existing?.appData !== undefined
              ? { appData: existing.appData }
              : {}),
          ...(existing?.sidecar === true ? { sidecar: true } : {}),
        };
        if (existing !== undefined && Equal.equals(existing, next)) {
          return true;
        }
        yield* ANTIGRAVITY_ENDPOINT.write(target, next).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.ignore,
        );
        return true;
      });

    const refreshFromEnv = (): Effect.Effect<void> =>
      Effect.gen(function* () {
        if ((yield* readEnv("ANTIGRAVITY_LS_ADDRESS")) === undefined) return;
        const pid = yield* processPid();
        if (pid === undefined) return;
        yield* recordEndpointFromEnv(pid);
      }).pipe(Effect.ignore);

    // Antigravity gives its address to the agent's commands and the Desktop sidecar, not
    // to hooks. Where no live endpoint is recorded for the current process, ask the agent
    // once per process to run a `leaf` command so idle wakes recover.
    const askForEndpoint = (sessionId: string, pid: number): Effect.Effect<void> =>
      Effect.gen(function* () {
        if ((yield* readEndpointByPid(pid)) !== undefined) return;
        const [held] = yield* readClaims(home, sessionId).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );
        if (held === undefined) return;
        const line =
          "Leaf: Leaf doesn't have Antigravity's current address, so a comment can't " +
          `wake you while you are idle. Run \`leaf server start ${held.claim.page}\` ` +
          "once, which mends that.";
        yield* sessions.updateState(sessionId, (cur) => {
          if (cur.endpointAskedPid === pid) {
            return Effect.succeed([undefined, undefined] as const);
          }
          return Effect.succeed([
            {
              ...cur,
              endpointAskedPid: pid,
              queuedLines: [...(cur.queuedLines ?? []), line],
            },
            undefined,
          ] as const);
        });
      }).pipe(Effect.ignore);

    const owner = Effect.fn("Antigravity.owner")(function* (
      harness: HarnessInstance,
    ): Effect.fn.Return<SessionOwner, RefusedError> {
      const sessionId = harness.session;
      const remedy = yield* sandboxRemedy.pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
      );
      if (remedy !== undefined) {
        return yield* new RefusedError({ reason: remedy });
      }
      let pid = yield* processPid();
      if (pid === undefined) {
        const lastPid = yield* sessionPid(sessionId);
        if (lastPid !== undefined && (yield* proc.pidAlive(lastPid))) {
          pid = lastPid;
        }
      }
      if (pid === undefined) {
        const chain = (yield* proc.ancestry()).map((a) => a.name).join(" → ");
        return yield* new RefusedError({
          reason:
            "ANTIGRAVITY_CONVERSATION_ID names an Antigravity session but no " +
            `antigravity or language_server process runs above this one (${chain}); ` +
            "leaf takes the session's owner from it",
        });
      }
      const recorded = yield* recordEndpointFromEnv(pid);
      if (!recorded) {
        yield* askForEndpoint(sessionId, pid);
      }
      return { kind: "antigravity", pid };
    });

    const ownerLives = (sessionId: string, pid: number): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (!(yield* proc.pidAlive(pid))) return false;
        const lookup = yield* Cache.get(conversationCache, cacheKey(pid, sessionId));
        if (lookup._tag === "not_found") return false;
        if (
          lookup._tag === "found" &&
          lookup.conversation.annotations?.archived === true
        ) {
          return false;
        }
        return true;
      });

    const busyTurn = (
      sessionId: string,
      fallbackUpdated: string | null | undefined,
    ): Effect.Effect<
      LiveTurn | null,
      RecordCorruptError | PlatformError.PlatformError
    > =>
      Effect.gen(function* () {
        const record = yield* sessions.readLifecycle(sessionId);
        const opened =
          record !== null && record.turn.kind !== "unstarted"
            ? record.turn.openedAt
            : null;
        const since =
          opened !== null
            ? DateTime.formatIso(opened)
            : fallbackUpdated !== null &&
                fallbackUpdated !== undefined &&
                Option.isSome(parseAwareInstant(fallbackUpdated))
              ? fallbackUpdated
              : null;
        if (since === null) return null;
        return { state: "busy", since };
      });

    const idleTurn = (updated: string | null | undefined): LiveTurn | null => {
      if (
        updated === null ||
        updated === undefined ||
        Option.isNone(parseAwareInstant(updated))
      ) {
        return null;
      }
      return { state: "idle", since: updated };
    };

    const liveTurn = (
      harness: HarnessInstance,
    ): Effect.Effect<
      LiveTurn | null,
      RecordCorruptError | PlatformError.PlatformError
    > =>
      Effect.gen(function* () {
        const sessionId = harness.session;
        const pid = yield* sessionPid(sessionId);
        if (pid === undefined) return null;
        const key = cacheKey(pid, sessionId);
        const lookup = yield* Cache.get(conversationCache, key);
        if (lookup._tag === "found" && lookup.nonEmpty) {
          const state = lookup.conversation.state;
          const runState = state?.runState;
          const updated = state?.updateTime ?? null;
          if (runState === "RUN_STATE_RUNNING") {
            return yield* busyTurn(sessionId, updated);
          }
          if (runState === "RUN_STATE_CANCELLING") {
            return idleTurn(updated);
          }
          if (runState === "RUN_STATE_IDLE") {
            const summary = yield* Cache.get(summaryCache, key);
            if (idleHasActiveChild(summary)) {
              return yield* busyTurn(sessionId, updated);
            }
            return idleTurn(updated);
          }
          return null;
        }
        const summary = yield* Cache.get(summaryCache, key);
        const busy = summaryBusy(summary);
        if (busy === null || summary === null) return null;
        return busy
          ? yield* busyTurn(sessionId, summary.updated)
          : idleTurn(summary.updated);
      });

    const sessionName = (
      claim: { readonly id: string },
      session: SessionLifecycle | null,
    ): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const pid = yield* sessionPid(claim.id, session);
        if (pid === undefined) return null;
        const key = cacheKey(pid, claim.id);
        const lookup = yield* Cache.get(conversationCache, key);
        if (lookup._tag === "found" && lookup.nonEmpty) {
          const title = lookup.conversation.annotations?.title?.trim();
          if (title !== undefined && title.length > 0) return title;
          const summary = lookup.conversation.state?.summary?.trim();
          if (summary !== undefined && summary.length > 0) return summary;
          return null;
        }
        const summary = yield* Cache.get(summaryCache, key);
        return summary?.title ?? null;
      });

    const agentapiCommand = (
      endpoint: AntigravityEndpoint,
    ): Effect.Effect<readonly [string, string] | undefined> =>
      Effect.gen(function* () {
        if (endpoint.exe !== undefined && endpoint.exe.length > 0) {
          if (yield* isExecutable(endpoint.exe)) {
            return [endpoint.exe, "agentapi"] as const;
          }
        }
        const agy = yield* findExecutable("agy");
        return agy !== undefined ? ([agy, "agentapi"] as const) : undefined;
      });

    const inputWakes = (harness: HarnessInstance): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const pid = yield* sessionPid(harness.session);
        if (pid === undefined) return false;
        const endpoint = yield* readEndpointByPid(pid);
        if (endpoint === undefined) return false;
        return (yield* agentapiCommand(endpoint)) !== undefined;
      });

    const nudge = (
      harness: HarnessInstance,
      line: () => string,
      options: NudgeOptions,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const pid = yield* sessionPid(harness.session);
        const endpoint = pid !== undefined ? yield* readEndpointByPid(pid) : undefined;
        if (endpoint === undefined) {
          options.onUnavailable?.(
            "missing_endpoint",
            pid !== undefined
              ? `no live Antigravity endpoint recorded for PID ${pid}`
              : "no Antigravity process PID recorded for session",
          );
          return false;
        }
        const command = yield* agentapiCommand(endpoint);
        if (command === undefined) {
          options.onUnavailable?.(
            "missing_agentapi",
            endpoint.exe !== undefined && endpoint.exe.length > 0
              ? `agentapi executable not runnable (${endpoint.exe}) and agy not on PATH`
              : "no ANTIGRAVITY_AGENTAPI_EXE recorded and agy not on PATH",
          );
          return false;
        }
        const [exe, subcommand] = command;
        const text = line();
        const observeFailure = options.onFailure;
        const nudgeArgs = [
          subcommand,
          "send-message",
          "--title",
          options.title,
          harness.session,
          text,
        ];
        const nudgeEnv = {
          ANTIGRAVITY_LS_ADDRESS: endpoint.address,
          ANTIGRAVITY_CSRF_TOKEN: endpoint.token,
        };
        if (observeFailure === undefined) {
          const ok = yield* spawnDetachedQuiet(exe, nudgeArgs, { env: nudgeEnv }).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          );
          if (!ok) {
            options.onUnavailable?.(
              "spawn_failed",
              `failed to spawn ${exe} ${subcommand} send-message`,
            );
          }
          return ok;
        }

        const spawnScope = yield* Scope.make();
        const spawned = yield* spawner
          .spawn(
            ChildProcess.make(exe, nudgeArgs, {
              env: nudgeEnv,
              extendEnv: true,
              detached: true,
              stdin: "ignore",
              stdout: "ignore",
              stderr: "pipe",
            }),
          )
          .pipe(
            Scope.provide(spawnScope),
            Effect.tap((handle) => Effect.asVoid(handle.unref)),
            Effect.option,
          );
        if (Option.isNone(spawned)) {
          yield* Scope.close(spawnScope, Exit.void);
          options.onUnavailable?.(
            "spawn_failed",
            `failed to spawn ${exe} ${subcommand} send-message`,
          );
          return false;
        }
        const handle = spawned.value;

        // Observe child exit asynchronously without holding the page lock;
        // Harnesses.layer's finalizer drains pending watchers before CLI exit.
        const watcher = yield* Effect.gen(function* () {
          const [stderrText, status] = yield* Effect.all(
            [
              Stream.mkString(Stream.decodeText(handle.stderr)).pipe(
                Effect.orElseSucceed(() => ""),
              ),
              handle.exitStatus,
            ],
            { concurrency: "unbounded" },
          );
          const code = status._tag === "Exited" ? Number(status.code) : 1;
          if (code !== 0) {
            yield* observeFailure(code, stderrText.trim());
          }
        }).pipe(
          Effect.ignore,
          Effect.ensuring(Scope.close(spawnScope, Exit.void)),
          Effect.forkDetach,
        );
        pendingNudgeWatchers.add(watcher);
        watcher.addObserver(() => {
          pendingNudgeWatchers.delete(watcher);
        });
        return true;
      });

    const normalizeHookPayload = (payload: HookPayload): Effect.Effect<HookPayload> => {
      const rawEvent = payload.hookEventName || payload.hook_event_name || "";
      const sid = payload.conversationId || payload.session_id || "";
      const transcript = payload.transcriptPath || payload.transcript_path || undefined;
      let hookEventName: string | undefined;
      let stopHookActive = false;

      if (rawEvent === "PreInvocation") {
        const invocation = payload.invocationNum ?? 0;
        hookEventName = invocation === 0 ? "UserPromptSubmit" : "PostToolBatch";
      } else if (rawEvent === "Stop") {
        const reason = payload.terminationReason;
        if (
          reason === undefined ||
          reason === null ||
          reason === "" ||
          reason === "NO_TOOL_CALL" ||
          reason === "model_stop"
        ) {
          hookEventName = "Stop";
          // Its guide names `continuationActive` for this, which stays false (1.5.25).
          stopHookActive = (payload.executionNum ?? 0) > 0;
        } else {
          hookEventName = "Interrupt";
        }
      } else if (rawEvent) {
        hookEventName = rawEvent;
      }

      return Effect.succeed<HookPayload>({
        ...payload,
        ...(sid ? { session_id: sid } : {}),
        ...(transcript !== undefined ? { transcript_path: transcript } : {}),
        ...(hookEventName !== undefined ? { hook_event_name: hookEventName } : {}),
        ...(stopHookActive ? { stop_hook_active: true } : {}),
      });
    };

    const formatHookContext = (
      event: string,
      message: string,
    ): Readonly<Record<string, unknown>> =>
      event === "Stop"
        ? { decision: "continue", reason: message }
        : { injectSteps: [{ systemMessage: { systemMessage: message } }] };

    const sidecarUrl = (): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const pid = yield* processPid();
        if (pid === undefined) return null;
        const ls = yield* readLs(pid);
        return ls?.sidecar === true ? "sidecar://leaf/leaf/" : null;
      });

    const retireDead: Effect.Effect<void> = Effect.gen(function* () {
      const files = yield* ANTIGRAVITY_ENDPOINT.glob(home.antigravityDir).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
      );
      for (const filePath of files) {
        const record = yield* ANTIGRAVITY_ENDPOINT.read(filePath).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.catchTag("RecordCorruptError", () => Effect.undefined),
        );
        const rawPid = record?.pid ?? Number(pathService.parse(filePath).name);
        if (
          Number.isSafeInteger(rawPid) &&
          rawPid > 0 &&
          (yield* proc.pidAlive(rawPid))
        ) {
          continue;
        }
        yield* ANTIGRAVITY_ENDPOINT.remove(filePath).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );
      }
    }).pipe(Effect.ignore);

    const runtime: HarnessRuntime = {
      spec: ANTIGRAVITY_SPEC,
      processPid,
      refreshFromEnv,
      owner,
      liveTurn,
      sessionName,
      inputWakes,
      nudge,
      sidecarUrl,
      normalizeHookPayload,
      formatHookContext,
      inputUnpicked: () =>
        "Leaf's Antigravity hooks put them in your context at your next turn.",
    };

    return { runtime, ownerLives, retireDead };
  });
