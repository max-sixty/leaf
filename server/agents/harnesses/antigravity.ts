/**
 * Antigravity (`agy` CLI and Antigravity Desktop App) harness:
 * unified `SessionState.antigravityEndpoint` persistence (mode `0o600`),
 * 1s-TTL `ConversationService/GetConversation` RPC (with 1.5s header+body
 * timeout), 1s-TTL `conversation_summaries.db` SQLite fallback,
 * `antigravity-app@67.json` sidecar URL check, and `agentapi send-message`
 * wake launcher.
 */
import { Database } from "bun:sqlite";
import {
  Cache,
  DateTime,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Option,
  Path,
  Predicate,
  Schema,
  Scope,
  Stream,
} from "effect";
import { type HttpClient, HttpClientRequest } from "effect/http";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import { isExecutable } from "../../platform/fs-ops";
import { findOnPath, readEnv } from "../../platform/util";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import { sandboxRemedy } from "../../platform/sandbox";
import type { StateHomeService } from "../../storage/state-home";
import {
  ANTIGRAVITY_APP,
  ANTIGRAVITY_ENDPOINT,
  type AntigravityEndpoint,
  type LiveTurn,
  parseAwareInstant,
  type SessionOwner,
} from "../schemas";
import type { SessionsService } from "../sessions";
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

const summaryBusy = (summary: SummaryRow | null): boolean | null => {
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

    const endpointBeforeBun = Effect.fnUntraced(function* (sessionId: string) {
      const before = yield* ANTIGRAVITY_ENDPOINT.read(
        home.sessionFile(sessionId, "antigravity"),
      ).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
      );
      if (before === undefined) return undefined;
      const { app_data: appData, ...endpoint } = before;
      return { ...endpoint, ...(appData !== undefined ? { appData } : {}) };
    });

    const readEndpoint = (
      sessionId: string,
    ): Effect.Effect<AntigravityEndpoint | undefined> =>
      Effect.gen(function* () {
        const state = yield* sessions.readState(sessionId);
        const endpoint =
          state?.antigravityEndpoint ?? (yield* endpointBeforeBun(sessionId));
        if (endpoint === undefined) return undefined;
        return (yield* proc.pidAlive(endpoint.pid)) ? endpoint : undefined;
      }).pipe(Effect.orElseSucceed(() => undefined));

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
      lookup: (sessionId: string) =>
        readEndpoint(sessionId).pipe(
          Effect.flatMap((endpoint) =>
            endpoint === undefined
              ? Effect.succeed<ConversationLookup>({ _tag: "unavailable" })
              : fetchConversation(sessionId, endpoint),
          ),
        ),
    });

    const readSummaryRow = (
      sessionId: string,
      appData: string,
    ): Effect.Effect<SummaryRow | null> =>
      Effect.gen(function* () {
        const dbPath = pathService.join(appData, "conversation_summaries.db");
        if (!(yield* isRegularFile(fs, dbPath))) return null;
        return yield* Effect.acquireUseRelease(
          Effect.try(() => new Database(dbPath, { readonly: true })),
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
        ).pipe(
          Effect.catch(() =>
            // Fallback for minimal summary tables carrying only (conversation_id, title).
            Effect.acquireUseRelease(
              Effect.try(() => new Database(dbPath, { readonly: true })),
              (db) =>
                Effect.try(() => {
                  const row = db
                    .query<{ title: unknown }, [string]>(
                      "SELECT title FROM conversation_summaries WHERE conversation_id = ?",
                    )
                    .get(sessionId);
                  if (row === null) return null;
                  const title =
                    typeof row.title === "string" && row.title.trim().length > 0
                      ? row.title.trim()
                      : null;
                  return {
                    status: "",
                    notFullyIdle: false,
                    hasActiveChild: false,
                    updated: null,
                    title,
                  } satisfies SummaryRow;
                }),
              (db) => Effect.sync(() => db.close()),
            ).pipe(Effect.orElseSucceed(() => null)),
          ),
        );
      });

    const summaryCache = yield* Cache.make({
      capacity: 128,
      timeToLive: HARNESS_CACHE_TTL,
      lookup: (sessionId: string) =>
        readEndpoint(sessionId).pipe(
          Effect.flatMap((endpoint) =>
            endpoint?.appData
              ? readSummaryRow(sessionId, endpoint.appData)
              : Effect.succeed(null),
          ),
        ),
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

    const recordEndpoint = (sessionId: string, pid: number): Effect.Effect<void> =>
      Effect.gen(function* () {
        const address = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
        if (address === undefined) return;
        const token = (yield* readEnv("ANTIGRAVITY_CSRF_TOKEN")) ?? "";
        const exe = yield* readEnv("ANTIGRAVITY_AGENTAPI_EXE");
        const appData = yield* readEnv("ANTIGRAVITY_APP_DATA_DIR");
        const endpoint: AntigravityEndpoint = {
          address,
          token,
          pid,
          ...(exe !== undefined ? { exe } : {}),
          ...(appData !== undefined ? { appData } : {}),
        };
        yield* sessions
          .updateState(sessionId, (cur) =>
            Effect.succeed([
              { ...cur, antigravityEndpoint: endpoint },
              undefined,
            ] as const),
          )
          .pipe(Effect.ignore);
      });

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
        const endpoint = yield* readEndpoint(sessionId);
        if (endpoint !== undefined) pid = endpoint.pid;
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
      yield* recordEndpoint(sessionId, pid);
      return { kind: "antigravity", pid };
    });

    const ownerLives = (sessionId: string, pid: number): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (!(yield* proc.pidAlive(pid))) return false;
        const lookup = yield* Cache.get(conversationCache, sessionId);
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
    ): Effect.Effect<LiveTurn | null> =>
      Effect.gen(function* () {
        const record = yield* sessions
          .readLifecycle(sessionId)
          .pipe(Effect.orElseSucceed(() => null));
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

    const liveTurn = (harness: HarnessInstance): Effect.Effect<LiveTurn | null> =>
      Effect.gen(function* () {
        const sessionId = harness.session;
        const lookup = yield* Cache.get(conversationCache, sessionId);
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
            const summary = yield* Cache.get(summaryCache, sessionId);
            if (idleHasActiveChild(summary)) {
              return yield* busyTurn(sessionId, updated);
            }
            return idleTurn(updated);
          }
          return null;
        }
        const summary = yield* Cache.get(summaryCache, sessionId);
        const busy = summaryBusy(summary);
        if (busy === null || summary === null) return null;
        return busy
          ? yield* busyTurn(sessionId, summary.updated)
          : idleTurn(summary.updated);
      });

    const sessionName = (claim: {
      readonly id: string;
    }): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const lookup = yield* Cache.get(conversationCache, claim.id);
        if (lookup._tag === "found" && lookup.nonEmpty) {
          const title = lookup.conversation.annotations?.title?.trim();
          if (title !== undefined && title.length > 0) return title;
          const summary = lookup.conversation.state?.summary?.trim();
          if (summary !== undefined && summary.length > 0) return summary;
          return null;
        }
        const summary = yield* Cache.get(summaryCache, claim.id);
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
        const pathEnv = yield* readEnv("PATH");
        const agy = yield* findOnPath("agy", pathEnv);
        return agy !== undefined ? ([agy, "agentapi"] as const) : undefined;
      });

    const inputWakes = (harness: HarnessInstance): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const endpoint = yield* readEndpoint(harness.session);
        if (endpoint === undefined) return false;
        return (yield* agentapiCommand(endpoint)) !== undefined;
      });

    const nudge = (
      harness: HarnessInstance,
      line: () => string,
      options: NudgeOptions,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const endpoint = yield* readEndpoint(harness.session);
        if (endpoint === undefined) return false;
        const command = yield* agentapiCommand(endpoint);
        if (command === undefined) return false;
        const [exe, subcommand] = command;
        const text = line();
        const observeFailure = options.onFailure;
        if (observeFailure === undefined) {
          return yield* Effect.scoped(
            spawner
              .spawn(
                ChildProcess.make(
                  exe,
                  [
                    subcommand,
                    "send-message",
                    "--title",
                    options.title,
                    harness.session,
                    text,
                  ],
                  {
                    env: {
                      ANTIGRAVITY_LS_ADDRESS: endpoint.address,
                      ANTIGRAVITY_CSRF_TOKEN: endpoint.token,
                    },
                    extendEnv: true,
                    detached: true,
                    stdin: "ignore",
                    stdout: "ignore",
                    stderr: "ignore",
                  },
                ),
              )
              .pipe(
                Effect.tap((handle) => Effect.asVoid(handle.unref)),
                Effect.as(true),
                Effect.orElseSucceed(() => false),
              ),
          );
        }

        const spawnScope = yield* Scope.make();
        const spawned = yield* spawner
          .spawn(
            ChildProcess.make(
              exe,
              [
                subcommand,
                "send-message",
                "--title",
                options.title,
                harness.session,
                text,
              ],
              {
                env: {
                  ANTIGRAVITY_LS_ADDRESS: endpoint.address,
                  ANTIGRAVITY_CSRF_TOKEN: endpoint.token,
                },
                extendEnv: true,
                detached: true,
                stdin: "ignore",
                stdout: "ignore",
                stderr: "pipe",
              },
            ),
          )
          .pipe(
            Scope.provide(spawnScope),
            Effect.tap((handle) => Effect.asVoid(handle.unref)),
            Effect.option,
          );
        if (Option.isNone(spawned)) {
          yield* Scope.close(spawnScope, Exit.void);
          return false;
        }
        const handle = spawned.value;

        // Observe child exit asynchronously without holding the page lock;
        // Harnesses.layer's finalizer drains pending watchers before CLI exit.
        const watcher = yield* Effect.gen(function* () {
          const [stderrText, status] = yield* Effect.all(
            [
              handle.stderr.pipe(
                Stream.decodeText(),
                Stream.runFold(
                  () => "",
                  (acc, chunk) => acc + chunk,
                ),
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

    const normalizeHookPayload = (payload: HookPayload): Effect.Effect<HookPayload> =>
      Effect.succeed(
        (() => {
          const rawEvent =
            (typeof payload["hookEventName"] === "string" &&
              payload["hookEventName"]) ||
            (typeof payload["hook_event_name"] === "string" &&
              payload["hook_event_name"]) ||
            "";
          const sid =
            (typeof payload["conversationId"] === "string" &&
              payload["conversationId"]) ||
            (typeof payload["session_id"] === "string" && payload["session_id"]) ||
            "";
          const transcript =
            (typeof payload["transcriptPath"] === "string" &&
              payload["transcriptPath"]) ||
            (typeof payload["transcript_path"] === "string" &&
              payload["transcript_path"]) ||
            undefined;
          const normalized: Record<string, unknown> = { ...payload };
          if (sid) normalized["session_id"] = sid;
          if (transcript !== undefined) normalized["transcript_path"] = transcript;
          if (rawEvent === "PreInvocation") {
            const invocation =
              typeof payload["invocationNum"] === "number"
                ? payload["invocationNum"]
                : 0;
            normalized["hook_event_name"] =
              invocation === 0 ? "UserPromptSubmit" : "PostToolBatch";
          } else if (rawEvent === "Stop") {
            const reason = payload["terminationReason"];
            if (
              reason === undefined ||
              reason === null ||
              reason === "" ||
              reason === "NO_TOOL_CALL" ||
              reason === "model_stop"
            ) {
              normalized["hook_event_name"] = "Stop";
              if (payload["continuationActive"]) {
                normalized["stop_hook_active"] = true;
              }
            } else {
              normalized["hook_event_name"] = "Interrupt";
            }
          } else if (rawEvent) {
            normalized["hook_event_name"] = rawEvent;
          }
          return normalized;
        })(),
      );

    const formatHookContext = (
      event: string,
      message: string,
    ): Readonly<Record<string, unknown>> =>
      event === "Stop"
        ? { decision: "continue", reason: message }
        : { injectSteps: [{ systemMessage: { systemMessage: message } }] };

    const sidecarUrl = (): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const app = yield* ANTIGRAVITY_APP.read(home.antigravityAppPath).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.orElseSucceed(() => undefined),
        );
        if (app === undefined) return null;
        if (!(yield* proc.pidAlive(app.pid))) return null;
        const pid = yield* processPid();
        return pid !== undefined && pid === app.pid ? "sidecar://leaf/leaf/" : null;
      });

    const runtime: HarnessRuntime = {
      spec: ANTIGRAVITY_SPEC,
      processPid,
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

    return { runtime, ownerLives };
  });
