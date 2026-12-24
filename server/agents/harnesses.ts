/**
 * Harness session liveness (`ownerLives`), live session naming
 * (`sessionName`), live turn state (`liveTurn`), wake capability (`inputWakes`),
 * and turn-input reception (`turnTakesInput`), backed by an Effect-cached
 * `HarnessReaders` service (`src/leaf/base/harness.py`, `src/leaf/base/harnesses/*.py`).
 */
import { Database } from "bun:sqlite";
import {
  Cache,
  Config,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { homeDir, isExecutableFile, whichExecutable } from "../platform/fs-ops";
import { ProcessInfo } from "../platform/process-info";
import { turnOpen } from "../records/activity";
import { parseAwareInstant } from "../records/observations";
import { defineRecord } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { type SessionRecord, hooksRan, sessionRuntime } from "./sessions";

const KNOWN_HARNESSES: ReadonlySet<string> = new Set([
  "claude-code",
  "codex",
  "antigravity",
  "pi",
]);

const AntigravityEndpointSchema = Schema.Struct({
  address: Schema.String,
  token: Schema.String,
  pid: Schema.Int,
  exe: Schema.optional(Schema.String),
  app_data: Schema.optional(Schema.String),
});

type AntigravityEndpointRecord = typeof AntigravityEndpointSchema.Type;

export const ANTIGRAVITY_ENDPOINT = defineRecord<AntigravityEndpointRecord>({
  kind: "antigravity",
  since: 66,
  schema: AntigravityEndpointSchema,
});

const ClaudeRegistryEntrySchema = Schema.fromJsonString(
  Schema.Struct({
    sessionId: Schema.String,
    pid: Schema.Int,
    statusUpdatedAt: Schema.Finite,
    status: Schema.optional(Schema.NullOr(Schema.String)),
    name: Schema.optional(Schema.NullOr(Schema.String)),
    cwd: Schema.optional(Schema.NullOr(Schema.String)),
    messagingSocketPath: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);
type ClaudeRegistryEntry = typeof ClaudeRegistryEntrySchema.Type;
const decodeClaudeRegistryEntry = Schema.decodeUnknownOption(ClaudeRegistryEntrySchema);

const ClaudeJobRecordSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);
const decodeClaudeJobRecord = Schema.decodeUnknownOption(ClaudeJobRecordSchema);

const ClaudePeerKeySchema = Schema.fromJsonString(
  Schema.Struct({
    peerToken: Schema.String,
  }),
);
const decodeClaudePeerKey = Schema.decodeUnknownOption(ClaudePeerKeySchema);

const ClaudeDesktopAppSchema = Schema.fromJsonString(
  Schema.Struct({
    cliSessionId: Schema.String,
    isArchived: Schema.Boolean,
  }),
);
const decodeClaudeDesktopApp = Schema.decodeUnknownOption(ClaudeDesktopAppSchema);

const CodexIndexLineSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    thread_name: Schema.NonEmptyString,
  }),
);
const decodeCodexIndexLine = Schema.decodeUnknownOption(CodexIndexLineSchema);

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
        summary: Schema.optional(Schema.NullOr(Schema.String)),
        runState: Schema.optional(Schema.NullOr(Schema.String)),
        updateTime: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});
type AntigravityConversation = typeof AntigravityConversationSchema.Type;
const decodeAntigravityConversation = Schema.decodeUnknownOption(
  AntigravityConversationSchema,
);

const QUESTION_MARK = "🍃";

/** Strip the `🍃<count> ` Questions prefix Leaf adds to a Claude Code session name. */
export const uncountedName = (name: string): string => {
  if (!name.startsWith(QUESTION_MARK)) return name;
  const afterMark = name.slice(QUESTION_MARK.length);
  const space = afterMark.indexOf(" ");
  if (space <= 0) return name;
  const count = afterMark.slice(0, space);
  return /^[0-9]+$/.test(count) ? afterMark.slice(space + 1) : name;
};

type AntigravityLookupResult =
  | {
      readonly _tag: "found";
      readonly nonEmpty: boolean;
      readonly conversation: AntigravityConversation;
    }
  | { readonly _tag: "not_found" }
  | { readonly _tag: "unavailable" };

interface AntigravitySummaryRow {
  readonly status: string;
  readonly not_fully_idle: boolean;
  readonly has_active_child: boolean;
  readonly updated: string | null;
  readonly title: string | null;
}

export interface LiveTurn {
  readonly state: "busy" | "terminal" | "idle";
  readonly since: string;
}

const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

const formatLocalIsoFromMs = (ms: number): string => {
  const localZone = DateTime.zoneMakeLocal();
  const zoned = DateTime.setZone(DateTime.makeUnsafe(ms), localZone);
  return DateTime.formatIsoOffset(zoned);
};

const normalizeSummaryInstant = (value: unknown): string | null => {
  if (!Predicate.isString(value) || value.length === 0) return null;
  const normalized =
    value.includes(" ") && !value.includes("T") ? value.replace(" ", "T") : value;
  const parsed = parseAwareInstant(normalized);
  if (Option.isNone(parsed)) return null;
  // Drop Go's zero `time.Time` (`0001-01-01`).
  if (/^000[01]-/.test(normalized)) return null;
  return normalized;
};

const idleHasActiveChild = (summary: AntigravitySummaryRow | null): boolean =>
  summary !== null && summary.not_fully_idle && summary.has_active_child;

const summaryBusy = (summary: AntigravitySummaryRow | null): boolean | null => {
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

const CLAUDE_STATUS_MAP: Readonly<Record<string, LiveTurn["state"]>> = {
  busy: "busy",
  waiting: "terminal",
  idle: "idle",
  shell: "idle",
};

interface HarnessClaimRef {
  readonly harness: string;
  readonly id: string;
  readonly generation: string;
}

export interface HarnessReadersService {
  readonly ownerLives: (
    owner: Readonly<Record<string, unknown>>,
    record: SessionRecord | undefined,
  ) => Effect.Effect<boolean>;
  readonly sessionName: (
    claim: HarnessClaimRef,
    session: SessionRecord | undefined,
  ) => Effect.Effect<string | null>;
  readonly liveTurn: (
    claim: HarnessClaimRef,
    session: SessionRecord | undefined,
  ) => Effect.Effect<LiveTurn | null>;
  readonly inputWakes: (
    claim: HarnessClaimRef,
    session: SessionRecord | undefined,
  ) => Effect.Effect<boolean>;
  readonly turnTakesInput: (claim: HarnessClaimRef) => Effect.Effect<boolean>;
}

export class HarnessReaders extends Context.Service<
  HarnessReaders,
  HarnessReadersService
>()("leaf/server/agents/HarnessReaders") {
  static readonly layer: Layer.Layer<
    HarnessReaders,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | ProcessInfo
    | HttpClient.HttpClient
    | StateHome
  > = Layer.effect(
    HarnessReaders,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const proc = yield* ProcessInfo;
      const client = yield* HttpClient.HttpClient;
      const home = yield* StateHome;

      const isFile = (filePath: string): Effect.Effect<boolean> =>
        fs.stat(filePath).pipe(
          Effect.map((info) => info.type === "File"),
          Effect.orElseSucceed(() => false),
        );

      const exists = (targetPath: string): Effect.Effect<boolean> =>
        fs.exists(targetPath).pipe(Effect.orElseSucceed(() => false));

      const claudeConfigDir = yield* Effect.cached(
        readEnv("CLAUDE_CONFIG_DIR").pipe(
          Effect.map((dir) => dir ?? pathService.join(homeDir(), ".claude")),
        ),
      );

      const claudeRegistry = yield* Effect.cached(
        Effect.gen(function* () {
          const configDir = yield* claudeConfigDir;
          const sessionsDir = pathService.join(configDir, "sessions");
          const names = yield* fs
            .readDirectory(sessionsDir)
            .pipe(Effect.orElseSucceed(() => [] as Array<string>));
          const records: Array<ClaudeRegistryEntry> = [];
          for (const name of names) {
            if (!name.endsWith(".json")) continue;
            const text = yield* fs
              .readFileString(pathService.join(sessionsDir, name))
              .pipe(Effect.orElseSucceed(() => undefined));
            if (text === undefined) continue;
            const parsed = decodeClaudeRegistryEntry(text);
            if (Option.isSome(parsed)) {
              records.push(parsed.value);
            }
          }
          return {
            sessionsDir,
            names: names as ReadonlyArray<string>,
            records: records as ReadonlyArray<ClaudeRegistryEntry>,
          };
        }),
      );

      const readClaudeInbound = (
        filePath: string,
      ): Effect.Effect<unknown | null | false> =>
        fs.readFileString(filePath).pipe(
          Effect.flatMap((text) => Effect.try(() => JSON.parse(text) as unknown)),
          Effect.map((parsed) =>
            Predicate.isObject(parsed) && !Array.isArray(parsed)
              ? (parsed["crossSessionInbound"] ?? null)
              : false,
          ),
          Effect.catch((err) =>
            Predicate.isObject(err) &&
            Predicate.isObject((err as { readonly reason?: unknown }).reason) &&
            (err as { readonly reason: { readonly _tag?: unknown } }).reason._tag ===
              "NotFound"
              ? Effect.succeed<unknown | null | false>(null)
              : Effect.succeed<unknown | null | false>(false),
          ),
        );

      const claudeAcceptsPeers = Effect.fnUntraced(function* (
        cwd: string | null | undefined,
      ): Effect.fn.Return<boolean> {
        const configDir = yield* claudeConfigDir;
        if (
          (yield* readClaudeInbound(pathService.join(configDir, "settings.json"))) !==
          "accept"
        ) {
          return false;
        }
        const userHome = pathService.resolve(homeDir());
        let dir: string | null =
          Predicate.isString(cwd) && cwd.length > 0 ? pathService.resolve(cwd) : null;
        while (dir !== null && dir !== userHome) {
          for (const file of ["settings.json", "settings.local.json"]) {
            const val = yield* readClaudeInbound(
              pathService.join(dir, ".claude", file),
            );
            if (val !== null && val !== "accept") return false;
          }
          const isRepo = yield* exists(pathService.join(dir, ".git"));
          const parent = pathService.dirname(dir);
          dir = isRepo || parent === dir ? null : parent;
        }
        return true;
      });

      const codexThreadNames = yield* Effect.cached(
        Effect.gen(function* () {
          const codexHome =
            (yield* readEnv("CODEX_HOME")) ?? pathService.join(homeDir(), ".codex");
          const text = yield* fs
            .readFileString(pathService.join(codexHome, "session_index.jsonl"))
            .pipe(Effect.orElseSucceed(() => undefined));
          const names = new Map<string, string>();
          if (text !== undefined) {
            for (const line of text.split(/\r?\n/)) {
              if (line.length === 0) continue;
              const entry = decodeCodexIndexLine(line);
              if (Option.isSome(entry)) {
                names.set(entry.value.id, entry.value.thread_name);
              }
            }
          }
          return names as ReadonlyMap<string, string>;
        }),
      );

      const readAntigravityEndpoint = (
        sessionId: string,
      ): Effect.Effect<AntigravityEndpointRecord | undefined> =>
        ANTIGRAVITY_ENDPOINT.read(home.sessionFile(sessionId, "antigravity")).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.orElseSucceed(() => undefined),
          Effect.flatMap((record) =>
            record === undefined
              ? Effect.undefined
              : proc
                  .pidAlive(record.pid)
                  .pipe(Effect.map((alive) => (alive ? record : undefined))),
          ),
        );

      const fetchAntigravityConversation = (
        sessionId: string,
        endpoint: AntigravityEndpointRecord,
      ): Effect.Effect<AntigravityLookupResult> => {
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

        return Effect.gen(function* () {
          const response = yield* client.execute(request);
          if (response.status === 404) {
            const body = yield* response.json.pipe(
              Effect.orElseSucceed(() => undefined),
            );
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
          Effect.orElseSucceed(() => Option.none<AntigravityLookupResult>()),
          Effect.map(
            Option.getOrElse(
              () => ({ _tag: "unavailable" }) as AntigravityLookupResult,
            ),
          ),
        );
      };

      const antigravityCache = yield* Cache.make({
        capacity: 128,
        lookup: (sessionId: string) =>
          readAntigravityEndpoint(sessionId).pipe(
            Effect.flatMap((endpoint) =>
              endpoint === undefined
                ? Effect.succeed<AntigravityLookupResult>({
                    _tag: "unavailable",
                  })
                : fetchAntigravityConversation(sessionId, endpoint),
            ),
          ),
      });

      const antigravitySummaryCache = yield* Cache.make({
        capacity: 128,
        lookup: (sessionId: string): Effect.Effect<AntigravitySummaryRow | null> =>
          Effect.gen(function* () {
            const endpoint = yield* readAntigravityEndpoint(sessionId);
            const appData = endpoint?.app_data;
            if (appData === undefined || appData.length === 0) return null;
            const dbPath = pathService.join(appData, "conversation_summaries.db");
            if (!(yield* isFile(dbPath))) return null;
            return yield* Effect.acquireUseRelease(
              Effect.try(() => new Database(dbPath, { readonly: true })),
              (db) =>
                Effect.try(() => {
                  let row: {
                    status?: unknown;
                    not_fully_idle?: unknown;
                    last_modified_time?: unknown;
                    title?: unknown;
                    has_active_child?: unknown;
                  } | null;
                  try {
                    row = db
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
                  } catch {
                    row = db
                      .query<{ title: unknown }, [string]>(
                        "SELECT title FROM conversation_summaries WHERE conversation_id = ?",
                      )
                      .get(sessionId);
                  }
                  if (row === null) return null;
                  const notFullyIdle =
                    typeof row.not_fully_idle === "number" ||
                    typeof row.not_fully_idle === "boolean"
                      ? Boolean(row.not_fully_idle)
                      : ["1", "true"].includes(
                          String(row.not_fully_idle ?? "")
                            .trim()
                            .toLowerCase(),
                        );
                  const title =
                    typeof row.title === "string" && row.title.trim().length > 0
                      ? row.title.trim()
                      : null;
                  return {
                    status: typeof row.status === "string" ? row.status : "",
                    not_fully_idle: notFullyIdle,
                    has_active_child: Boolean(row.has_active_child),
                    updated: normalizeSummaryInstant(row.last_modified_time),
                    title,
                  } satisfies AntigravitySummaryRow;
                }),
              (db) => Effect.sync(() => db.close()),
            ).pipe(Effect.orElseSucceed(() => null));
          }),
      });

      const ownerLives = Effect.fn("HarnessReaders.ownerLives")(function* (
        owner: Readonly<Record<string, unknown>>,
        record: SessionRecord | undefined,
      ): Effect.fn.Return<boolean> {
        if (record !== undefined && record.ended !== null) {
          return false;
        }
        if ("job" in owner && typeof owner["job"] === "string") {
          return yield* isFile(pathService.join(owner["job"], "state.json"));
        }
        if (
          "app" in owner &&
          typeof owner["app"] === "string" &&
          typeof owner["id"] === "string"
        ) {
          const text = yield* fs
            .readFileString(owner["app"])
            .pipe(Effect.orElseSucceed(() => undefined));
          if (text === undefined) return false;
          const app = decodeClaudeDesktopApp(text);
          return (
            Option.isSome(app) &&
            !app.value.isArchived &&
            app.value.cliSessionId === owner["id"]
          );
        }
        if (owner["chat"] === true) {
          const source = record?.transcript_path;
          return source !== undefined && source.length > 0
            ? yield* isFile(source)
            : false;
        }
        if (
          "antigravity" in owner &&
          typeof owner["antigravity"] === "number" &&
          typeof owner["id"] === "string"
        ) {
          if (!(yield* proc.pidAlive(owner["antigravity"]))) return false;
          const result = yield* Cache.get(antigravityCache, owner["id"]);
          if (result._tag === "not_found") return false;
          if (
            result._tag === "found" &&
            result.conversation.annotations?.archived === true
          ) {
            return false;
          }
          return true;
        }
        if ("app_server" in owner && typeof owner["app_server"] === "number") {
          return yield* proc.pidAlive(owner["app_server"]);
        }
        if ("pid" in owner && typeof owner["pid"] === "number") {
          return yield* proc.pidAlive(owner["pid"]);
        }
        return Object.keys(owner).some((key) => key !== "id");
      });

      const currentClaudeRecord = Effect.fnUntraced(function* (sessionId: string) {
        const { records } = yield* claudeRegistry;
        let newest: ClaudeRegistryEntry | undefined;
        for (const record of records) {
          if (record.sessionId !== sessionId) continue;
          if (!(yield* proc.pidAlive(record.pid))) continue;
          if (newest === undefined || record.statusUpdatedAt > newest.statusUpdatedAt) {
            newest = record;
          }
        }
        return newest;
      });

      const sessionName = Effect.fn("HarnessReaders.sessionName")(function* (
        claim: HarnessClaimRef,
        session: SessionRecord | undefined,
      ): Effect.fn.Return<string | null> {
        switch (claim.harness) {
          case "claude-code": {
            const newest = yield* currentClaudeRecord(claim.id);
            let rawName =
              typeof newest?.name === "string" && newest.name.length > 0
                ? newest.name
                : undefined;
            if (
              rawName === undefined &&
              session !== undefined &&
              session.generation === claim.generation &&
              typeof session.owner["job"] === "string" &&
              session.owner["job"].length > 0
            ) {
              const text = yield* fs
                .readFileString(pathService.join(session.owner["job"], "state.json"))
                .pipe(Effect.orElseSucceed(() => undefined));
              if (text !== undefined) {
                const jobRecord = decodeClaudeJobRecord(text);
                if (
                  Option.isSome(jobRecord) &&
                  typeof jobRecord.value.name === "string" &&
                  jobRecord.value.name.length > 0
                ) {
                  rawName = jobRecord.value.name;
                }
              }
            }
            return rawName === undefined ? null : uncountedName(rawName);
          }
          case "codex":
            return (yield* codexThreadNames).get(claim.id) ?? null;
          case "antigravity": {
            const lookup = yield* Cache.get(antigravityCache, claim.id);
            if (lookup._tag === "found" && lookup.nonEmpty) {
              const title = lookup.conversation.annotations?.title?.trim();
              if (title !== undefined && title.length > 0) return title;
              const summary = lookup.conversation.state?.summary?.trim();
              if (summary !== undefined && summary.length > 0) return summary;
              return null;
            }
            const summary = yield* Cache.get(antigravitySummaryCache, claim.id);
            return summary?.title ?? null;
          }
          default:
            return null;
        }
      });

      const antigravityBusyTurn = (
        session: SessionRecord | undefined,
        fallbackUpdated: string | null | undefined,
      ): LiveTurn | null => {
        const opened = session?.turn_opened;
        const since =
          Predicate.isString(opened) && Option.isSome(parseAwareInstant(opened))
            ? opened
            : fallbackUpdated;
        if (!Predicate.isString(since) || Option.isNone(parseAwareInstant(since))) {
          return null;
        }
        return { state: "busy", since };
      };

      const antigravityIdleTurn = (updated: unknown): LiveTurn | null =>
        Predicate.isString(updated) && Option.isSome(parseAwareInstant(updated))
          ? { state: "idle", since: updated }
          : null;

      const liveTurn = Effect.fn("HarnessReaders.liveTurn")(function* (
        claim: HarnessClaimRef,
        session: SessionRecord | undefined,
      ): Effect.fn.Return<LiveTurn | null> {
        switch (claim.harness) {
          case "claude-code": {
            const newest = yield* currentClaudeRecord(claim.id);
            const rawStatus = newest?.status;
            if (
              newest === undefined ||
              !Predicate.isString(rawStatus) ||
              !Object.hasOwn(CLAUDE_STATUS_MAP, rawStatus)
            ) {
              return null;
            }
            return {
              state: CLAUDE_STATUS_MAP[rawStatus]!,
              since: formatLocalIsoFromMs(newest.statusUpdatedAt),
            };
          }
          case "codex": {
            const runtime = yield* sessionRuntime(claim.id).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, pathService),
              Effect.provideService(StateHome, home),
              Effect.orElseSucceed(() => undefined),
            );
            const dialog = runtime?.dialog;
            if (dialog === undefined || session === undefined) return null;
            const open = turnOpen({
              ended: session.ended,
              turn: Predicate.isString(session.turn) ? session.turn : null,
              turn_closed: Predicate.isString(session.turn_closed)
                ? session.turn_closed
                : null,
            });
            if (!open) return null;
            const adapterLive = yield* fileLock.probeHeld(
              home.sessionFile(claim.id, "adapter"),
            );
            if (!adapterLive) return null;
            const opened = session.turn_opened;
            if (!Predicate.isString(opened)) return null;
            const dUs = parseAwareInstant(dialog);
            const oUs = parseAwareInstant(opened);
            if (Option.isNone(dUs) || Option.isNone(oUs)) return null;
            return {
              state: "terminal",
              since: dUs.value >= oUs.value ? dialog : opened,
            };
          }
          case "antigravity": {
            const lookup = yield* Cache.get(antigravityCache, claim.id);
            if (lookup._tag === "found" && lookup.nonEmpty) {
              const state = lookup.conversation.state;
              const runState = state?.runState;
              const updated = state?.updateTime;
              if (runState === "RUN_STATE_RUNNING") {
                return antigravityBusyTurn(session, updated);
              }
              if (runState === "RUN_STATE_CANCELLING") {
                return antigravityIdleTurn(updated);
              }
              if (runState === "RUN_STATE_IDLE") {
                const summary = yield* Cache.get(antigravitySummaryCache, claim.id);
                return idleHasActiveChild(summary)
                  ? antigravityBusyTurn(session, updated)
                  : antigravityIdleTurn(updated);
              }
              return null;
            }
            const summary = yield* Cache.get(antigravitySummaryCache, claim.id);
            const busy = summaryBusy(summary);
            if (busy === null || summary === null) return null;
            return busy
              ? antigravityBusyTurn(session, summary.updated)
              : antigravityIdleTurn(summary.updated);
          }
          default:
            return null;
        }
      });

      const inputWakes = Effect.fn("HarnessReaders.inputWakes")(function* (
        claim: HarnessClaimRef,
        session: SessionRecord | undefined,
      ): Effect.fn.Return<boolean> {
        switch (claim.harness) {
          case "claude-code": {
            const { sessionsDir, names, records } = yield* claudeRegistry;
            const matching = records.filter((r) => r.sessionId === claim.id);
            let workerRuns = false;
            for (const rec of matching) {
              if (yield* proc.pidAlive(rec.pid)) {
                workerRuns = true;
                break;
              }
            }
            if (!workerRuns) {
              return (
                typeof session?.owner["job"] === "string" &&
                session.owner["job"].length > 0
              );
            }
            for (const rec of matching) {
              if (
                !Predicate.isString(rec.messagingSocketPath) ||
                rec.messagingSocketPath.length === 0
              ) {
                continue;
              }
              if (!(yield* proc.pidAlive(rec.pid))) continue;
              const keyPrefix = `${rec.pid}.`;
              const keyName = names.find(
                (n) => n.startsWith(keyPrefix) && n.endsWith(".key"),
              );
              if (keyName === undefined) continue;
              const keyText = yield* fs
                .readFileString(pathService.join(sessionsDir, keyName))
                .pipe(Effect.orElseSucceed(() => undefined));
              if (keyText === undefined) continue;
              if (Option.isNone(decodeClaudePeerKey(keyText))) continue;
              if (yield* claudeAcceptsPeers(rec.cwd)) return true;
            }
            return false;
          }
          case "antigravity": {
            const endpoint = yield* readAntigravityEndpoint(claim.id);
            if (endpoint === undefined) return false;
            if (
              Predicate.isString(endpoint.exe) &&
              endpoint.exe.length > 0 &&
              (yield* isExecutableFile(endpoint.exe))
            ) {
              return true;
            }
            return (yield* whichExecutable("agy")) !== null;
          }
          default:
            return false;
        }
      });

      const turnTakesInput = Effect.fn("HarnessReaders.turnTakesInput")(function* (
        claim: HarnessClaimRef,
      ): Effect.fn.Return<boolean> {
        if (!KNOWN_HARNESSES.has(claim.harness)) return false;
        return yield* hooksRan(claim.id).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.provideService(StateHome, home),
          Effect.orElseSucceed(() => false),
        );
      });

      return HarnessReaders.of({
        ownerLives,
        sessionName,
        liveTurn,
        inputWakes,
        turnTakesInput,
      });
    }),
  );
}
