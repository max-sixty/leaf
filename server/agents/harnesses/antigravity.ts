/**
 * Antigravity (`agy` CLI and Antigravity Desktop App) harness:
 * per-PID `ANTIGRAVITY_ENDPOINT` persistence (`antigravity/<pid>.json`,
 * mode `0o600`, shared with the Desktop sidecar), 1s-TTL
 * `ConversationService/GetConversation` RPC (with 1.5s header+body timeout),
 * 1s-TTL `conversation_summaries.db` SQLite fallback, `sidecar: true` URL
 * check, and `agentapi send-message` wake launcher.
 *
 * The Desktop App keeps its conversations when it quits, and runs them again in a new
 * process when it opens. So a session it holds outlives the process its owner names,
 * until the conversation is archived or deleted, and Leaf finds the new process by the
 * record the app writes as it starts (`daemon/hub_*.json`). A conversation of the `agy`
 * CLI ends with its process, since nothing but the user runs it again.
 */
import {
  Cache,
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { type HttpClient, HttpClientRequest } from "effect/http";
import type { ChildProcessSpawner } from "effect/process";
import { homeDir, isExecutable } from "../../platform/fs-ops";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import { isRfc3339, parseRfc3339Utc } from "../../platform/rfc3339";
import { sandboxRemedy } from "../../platform/sandbox";
import { readEnv } from "../../platform/util";
import { findExecutable } from "../../platform/which";
import type { StateHomeService } from "../../storage/state-home";
import {
  ANTIGRAVITY_ENDPOINT,
  type AntigravityEndpoint,
  type LiveTurn,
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
  makeObservedSpawner,
  type NudgeOptions,
  withReadonlySqlite,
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

/** What the Desktop App writes in `daemon/` as it starts, and leaves there as it quits. */
const decodeAppRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      pid: Schema.Int,
      httpPort: Schema.Int,
      csrfToken: Schema.String,
    }),
  ),
);

/** Whether a conversation's annotations, in protobuf's text format, archive it. */
const archives = (annotations: string): boolean =>
  /\barchived:\s*true\b/.test(annotations.replaceAll(/"(?:\\.|[^"\\])*"/g, '""'));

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
  const parsed = parseRfc3339Utc(normalized);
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
  const result = yield* withReadonlySqlite(fs, dbPath, (db) => {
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
  });
  return result.ok ? result.value : null;
});

type LiveAntigravityAddress = AntigravityEndpoint & {
  readonly address: string;
};
const hasAddress = (
  endpoint: AntigravityEndpoint | undefined,
): endpoint is LiveAntigravityAddress => endpoint?.address !== undefined;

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
    const { spawnObserved } = yield* makeObservedSpawner(spawner);

    /** The Desktop App's data directory, which its conversations stay in. */
    const appDataDir = () => pathService.join(homeDir(), ".gemini", "antigravity");

    /** Whether the Desktop App has the conversation, running or not, and unarchived. */
    const appKeeps = (sessionId: string): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const appData = appDataDir();
        const conversation = pathService.join(
          appData,
          "conversations",
          `${sessionId}.db`,
        );
        if (!(yield* isRegularFile(fs, conversation))) return false;
        return yield* fs
          .readFileString(
            pathService.join(appData, "annotations", `${sessionId}.pbtxt`),
          )
          .pipe(
            Effect.map((annotations) => !archives(annotations)),
            Effect.orElseSucceed(() => true),
          );
      });

    /** The Desktop App's endpoint, by its own record, where it is running. */
    const appEndpoint: Effect.Effect<LiveAntigravityAddress | undefined> = Effect.gen(
      function* () {
        const appData = appDataDir();
        const daemon = pathService.join(appData, "daemon");
        const names = yield* fs.readDirectory(daemon);
        for (const name of names) {
          if (!/^hub_.*\.json$/.test(name)) continue;
          const text = yield* fs
            .readFileString(pathService.join(daemon, name))
            .pipe(Effect.orElseSucceed(() => ""));
          const record = Option.getOrUndefined(decodeAppRecord(text));
          if (record === undefined) continue;
          // Another program can have the pid of an app that has quit.
          if ((yield* proc.processInfo(record.pid))?.name !== "language_server") {
            continue;
          }
          // The app's `agentapi` is a command of the program that serves it.
          const exe = (yield* proc.processArgv(record.pid))?.[0];
          return {
            pid: record.pid,
            address: `127.0.0.1:${record.httpPort}`,
            token: record.csrfToken,
            appData,
            ...(exe !== undefined ? { exe } : {}),
          };
        }
        return undefined;
      },
    ).pipe(Effect.orElseSucceed(() => undefined));

    /** What Leaf knows of how to reach the process `pid`, or undefined once it has gone. */
    const readEndpointByPid = (
      pid: number,
      findApp = appEndpoint,
    ): Effect.Effect<AntigravityEndpoint | undefined> =>
      Effect.gen(function* () {
        if (!(yield* proc.pidAlive(pid))) return undefined;
        const read = yield* ANTIGRAVITY_ENDPOINT.read(
          home.antigravityEndpointPath(pid),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.orElseSucceed(() => undefined),
        );
        const record = read?.pid === pid ? read : { pid };
        if (hasAddress(record)) return record;
        const app = yield* findApp;
        return app?.pid === pid ? { ...app, ...record } : record;
      });

    const ownerPid = (sessionId: string): Effect.Effect<number | undefined> =>
      sessions.readLifecycle(sessionId).pipe(
        Effect.map((lifecycle) =>
          lifecycle?.owner.kind === "antigravity" ? lifecycle.owner.pid : undefined,
        ),
        Effect.orElseSucceed(() => undefined),
      );

    /** How to reach the process that has the session open now, or undefined where none
     *  has: the Desktop App, for a conversation it keeps, or else the owner's process. */
    const readEndpoint = (
      sessionId: string,
    ): Effect.Effect<AntigravityEndpoint | undefined> =>
      Effect.gen(function* () {
        const pid = yield* ownerPid(sessionId);
        if (pid === undefined) return undefined;
        const app = (yield* appKeeps(sessionId)) ? yield* appEndpoint : undefined;
        return app === undefined
          ? yield* readEndpointByPid(pid)
          : yield* readEndpointByPid(app.pid, Effect.succeed(app));
      });

    const fetchConversation = (
      sessionId: string,
      endpoint: LiveAntigravityAddress,
    ): Effect.Effect<ConversationLookup> => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
      };
      const token = endpoint.token ?? "";
      if (token.length > 0) {
        headers["x-antigravity-csrf-token"] = token;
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
            hasAddress(endpoint)
              ? fetchConversation(sessionId, endpoint)
              : Effect.succeed<ConversationLookup>({ _tag: "unavailable" }),
          ),
        ),
    });

    const summaryCache = yield* Cache.make({
      capacity: 128,
      timeToLive: HARNESS_CACHE_TTL,
      lookup: (sessionId: string) =>
        Effect.gen(function* () {
          const appData =
            (yield* readEndpoint(sessionId))?.appData ??
            ((yield* appKeeps(sessionId)) ? appDataDir() : undefined);
          if (appData === undefined) return null;
          return yield* readSummaryRow(sessionId, appData);
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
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

    const refreshFromEnv = (): Effect.Effect<void> =>
      Effect.gen(function* () {
        const address = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
        if (address === undefined) return;
        const pid = yield* processPid();
        if (pid === undefined) return;
        const token = (yield* readEnv("ANTIGRAVITY_CSRF_TOKEN")) ?? "";
        const exe = yield* readEnv("ANTIGRAVITY_AGENTAPI_EXE");
        const appData = yield* readEnv("ANTIGRAVITY_APP_DATA_DIR");
        const target = home.antigravityEndpointPath(pid);
        const existing = yield* ANTIGRAVITY_ENDPOINT.read(target).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.orElseSucceed(() => undefined),
        );
        const next: AntigravityEndpoint = {
          pid,
          address,
          token,
          ...(exe !== undefined ? { exe } : {}),
          ...(appData !== undefined ? { appData } : {}),
          ...(existing?.sidecar === true ? { sidecar: true } : {}),
        };
        if (existing !== undefined && Equal.equals(existing, next)) return;
        yield* ANTIGRAVITY_ENDPOINT.write(target, next).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );
      }).pipe(Effect.ignore);

    // Antigravity gives its address to the agent's commands and the Desktop sidecar, not
    // to hooks. Where no live endpoint is recorded for the current process, ask the agent
    // once per process to run a `leaf` command so idle wakes recover.
    const askForEndpoint = (sessionId: string, pid: number): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (hasAddress(yield* readEndpointByPid(pid))) return;
        const [held] = yield* readClaims(home, sessionId).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );
        if (held === undefined) return;
        const line =
          "Leaf doesn't have Antigravity's current address, so a comment can't " +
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
      pid ??= (yield* readEndpoint(sessionId))?.pid;
      if (pid === undefined) {
        const chain = (yield* proc.ancestry()).map((a) => a.name).join(" → ");
        return yield* new RefusedError({
          reason:
            "ANTIGRAVITY_CONVERSATION_ID names an Antigravity session but no " +
            `antigravity or language_server process runs above this one (${chain}); ` +
            "leaf takes the session's owner from it",
        });
      }
      yield* askForEndpoint(sessionId, pid);
      return { kind: "antigravity", pid };
    });

    const ownerLives = (sessionId: string, pid: number): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (!(yield* proc.pidAlive(pid)) && !(yield* appKeeps(sessionId))) return false;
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
    ): Effect.Effect<LiveTurn | null, PlatformError.PlatformError> =>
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
                isRfc3339(fallbackUpdated)
              ? fallbackUpdated
              : null;
        if (since === null) return null;
        return { state: "busy", since };
      });

    const idleTurn = (updated: string | null | undefined): LiveTurn | null => {
      if (updated === null || updated === undefined || !isRfc3339(updated)) {
        return null;
      }
      return { state: "idle", since: updated };
    };

    /** The turn of a session whose owner's process has gone, before a turn of the process
     *  that has it now makes that its owner. The turn it quit in is over, whatever was
     *  last written of it. */
    const turnSinceQuit = (
      sessionId: string,
      lookup: ConversationLookup,
    ): Effect.Effect<LiveTurn | null, PlatformError.PlatformError> =>
      Effect.gen(function* () {
        const state = lookup._tag === "found" ? lookup.conversation.state : undefined;
        const updated =
          state?.updateTime ?? (yield* Cache.get(summaryCache, sessionId))?.updated;
        if (state?.runState === "RUN_STATE_RUNNING") {
          return yield* busyTurn(sessionId, updated);
        }
        const turn = (yield* sessions.readLifecycle(sessionId))?.turn;
        const opened = turn?.kind === "open" ? turn.openedAt : undefined;
        const at = Option.getOrUndefined(parseRfc3339Utc(updated ?? ""));
        return opened !== undefined &&
          (at === undefined || DateTime.isGreaterThan(opened, at))
          ? { state: "idle", since: DateTime.formatIso(opened) }
          : idleTurn(updated);
      });

    const liveTurn = (
      harness: HarnessInstance,
    ): Effect.Effect<LiveTurn | null, PlatformError.PlatformError> =>
      Effect.gen(function* () {
        const sessionId = harness.session;
        const lookup = yield* Cache.get(conversationCache, sessionId);
        const pid = yield* ownerPid(sessionId);
        if ((yield* readEndpoint(sessionId))?.pid !== pid) {
          return yield* turnSinceQuit(sessionId, lookup);
        }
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
        const agy = yield* findExecutable("agy");
        return agy !== undefined ? ([agy, "agentapi"] as const) : undefined;
      });

    const sessionOpen = (harness: HarnessInstance): Effect.Effect<boolean> =>
      readEndpoint(harness.session).pipe(
        Effect.map((endpoint) => endpoint !== undefined),
      );

    const inputWakes = (harness: HarnessInstance): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const endpoint = yield* readEndpoint(harness.session);
        // Input for a conversation the app isn't running wakes it once the app opens.
        if (endpoint === undefined) return yield* appKeeps(harness.session);
        if (!hasAddress(endpoint)) return false;
        return (yield* agentapiCommand(endpoint)) !== undefined;
      });

    const nudge = (
      harness: HarnessInstance,
      line: () => string,
      options: NudgeOptions,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const endpoint = yield* readEndpoint(harness.session);
        if (!hasAddress(endpoint)) {
          options.onUnavailable?.(
            "missing_endpoint",
            "no live Antigravity endpoint recorded for session",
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
        const ok = yield* spawnObserved(
          exe,
          [
            subcommand,
            "send-message",
            "--title",
            options.title,
            harness.session,
            line(),
          ],
          {
            env: {
              ANTIGRAVITY_LS_ADDRESS: endpoint.address,
              ANTIGRAVITY_CSRF_TOKEN: endpoint.token ?? "",
            },
            onFailure: options.onFailure,
          },
        );
        if (!ok) {
          options.onUnavailable?.(
            "spawn_failed",
            `failed to spawn ${exe} ${subcommand} send-message`,
          );
        }
        return ok;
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
        const endpoint = yield* readEndpointByPid(pid);
        return endpoint?.sidecar === true ? "sidecar://leaf/leaf/" : null;
      });

    const retireDead: Effect.Effect<void> = Effect.gen(function* () {
      const files = yield* ANTIGRAVITY_ENDPOINT.glob(home.antigravityDir).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
      );
      for (const filePath of files) {
        const pid = Number(pathService.parse(filePath).name);
        if (yield* proc.pidAlive(pid)) continue;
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
      sessionOpen,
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
