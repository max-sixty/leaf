/**
 * Antigravity (`agy` CLI and Antigravity Desktop App) harness
 * (`src/leaf/base/harnesses/antigravity.py`):
 * unified `SessionState.antigravityEndpoint` persistence (mode `0o600`),
 * `ConversationService/GetConversation` RPC (with 1.5s header+body timeout),
 * `conversation_summaries.db` SQLite fallback, `antigravity-app@67.json`
 * sidecar URL check, and `agentapi send-message` wake launcher.
 */
import { Database } from "bun:sqlite";
import {
  Cache,
  DateTime,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Schema,
} from "effect";
import { type HttpClient, HttpClientRequest } from "effect/http";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import { findOnPath, isExecutable } from "../../platform/fs-ops";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import type { StateHomeService } from "../../storage/state-home";
import {
  ANTIGRAVITY_APP,
  type AntigravityEndpoint,
  type LiveTurn,
  parseAwareInstant,
  type SessionOwner,
} from "../schemas";
import type { SessionsService } from "../sessions";
import {
  type HarnessSpec,
  isRegularFile,
  type NudgeOptions,
  readEnv,
  sandboxRemedy,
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

/** Normalize Antigravity's camelCase hook payload into Leaf's canonical fields. */
export const antigravityHookPayload = (
  payload: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const rawEvent =
    (typeof payload["hookEventName"] === "string" && payload["hookEventName"]) ||
    (typeof payload["hook_event_name"] === "string" && payload["hook_event_name"]) ||
    "";
  const sid =
    (typeof payload["conversationId"] === "string" && payload["conversationId"]) ||
    (typeof payload["session_id"] === "string" && payload["session_id"]) ||
    "";
  const transcript =
    (typeof payload["transcriptPath"] === "string" && payload["transcriptPath"]) ||
    (typeof payload["transcript_path"] === "string" && payload["transcript_path"]) ||
    "";

  const normalized: Record<string, unknown> = { ...payload };
  if (sid.length > 0) normalized["session_id"] = sid;
  if (transcript.length > 0) normalized["transcript_path"] = transcript;

  if (rawEvent === "PreInvocation") {
    const invocation =
      typeof payload["invocationNum"] === "number" ? payload["invocationNum"] : 0;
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
  } else if (rawEvent.length > 0) {
    normalized["hook_event_name"] = rawEvent;
  }
  return normalized;
};

/** Format Antigravity hook context (`injectSteps` or Stop `continue`). */
export const antigravityHookContext = (
  event: string,
  message: string,
): Readonly<Record<string, unknown>> =>
  event === "Stop"
    ? { decision: "continue", reason: message }
    : { injectSteps: [{ systemMessage: { systemMessage: message } }] };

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

    const readEndpoint = (
      sessionId: string,
    ): Effect.Effect<AntigravityEndpoint | undefined> =>
      sessions.readState(sessionId).pipe(
        Effect.orElseSucceed(() => null),
        Effect.flatMap((state) => {
          const endpoint = state?.antigravityEndpoint;
          if (endpoint === undefined) return Effect.undefined;
          return proc
            .pidAlive(endpoint.pid)
            .pipe(Effect.map((alive) => (alive ? endpoint : undefined)));
        }),
      );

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

    const recordEndpoint = (
      sessionId: string,
      pid: number,
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        const address = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
        if (address === undefined) return;
        const token = (yield* readEnv("ANTIGRAVITY_CSRF_TOKEN")) ?? "";
        const exe = yield* readEnv("ANTIGRAVITY_AGENTAPI_EXE");
        const appData = yield* readEnv("ANTIGRAVITY_APP_DATA_DIR");
        yield* sessions
          .setAntigravityEndpoint(sessionId, {
            address,
            token,
            pid,
            ...(exe !== undefined ? { exe } : {}),
            ...(appData !== undefined ? { appData } : {}),
          })
          .pipe(Effect.ignore);
      });

    const owner = Effect.fn("Antigravity.owner")(function* (
      sessionId: string,
    ): Effect.fn.Return<SessionOwner, RefusedError> {
      const remedy = yield* sandboxRemedy().pipe(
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
          opened !== null && Option.isSome(parseAwareInstant(opened))
            ? opened
            : fallbackUpdated ?? null;
        if (since === null || Option.isNone(parseAwareInstant(since))) return null;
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

    const liveTurn = (sessionId: string): Effect.Effect<LiveTurn | null> =>
      Effect.gen(function* () {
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
        return busy ? yield* busyTurn(sessionId, summary.updated) : idleTurn(summary.updated);
      });

    const sessionName = (sessionId: string): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const lookup = yield* Cache.get(conversationCache, sessionId);
        if (lookup._tag === "found" && lookup.nonEmpty) {
          const title = lookup.conversation.annotations?.title?.trim();
          if (title !== undefined && title.length > 0) return title;
          const summary = lookup.conversation.state?.summary?.trim();
          if (summary !== undefined && summary.length > 0) return summary;
          return null;
        }
        const summary = yield* Cache.get(summaryCache, sessionId);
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

    const inputWakes = (sessionId: string): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const endpoint = yield* readEndpoint(sessionId);
        if (endpoint === undefined) return false;
        return (yield* agentapiCommand(endpoint)) !== undefined;
      });

    const nudge = (
      sessionId: string,
      line: () => string,
      options: NudgeOptions,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const endpoint = yield* readEndpoint(sessionId);
        if (endpoint === undefined) return false;
        const command = yield* agentapiCommand(endpoint);
        if (command === undefined) return false;
        const [exe, subcommand] = command;
        const text = line();
        return yield* Effect.scoped(
          spawner
            .spawn(
              ChildProcess.make(
                exe,
                [subcommand, "send-message", "--title", options.title, sessionId, text],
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
      });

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

    return {
      processPid,
      owner,
      ownerLives,
      liveTurn,
      sessionName,
      inputWakes,
      nudge,
      sidecarUrl,
    };
  });
