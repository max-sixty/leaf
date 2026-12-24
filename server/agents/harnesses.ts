/**
 * Harness session liveness (`ownerLives`) and live session naming
 * (`sessionName`) backed by an Effect-cached `HarnessReaders` service
 * (`src/leaf/base/harness.py`, `src/leaf/base/harnesses/*.py`).
 */
import { Database } from "bun:sqlite";
import {
  Cache,
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { homeDir } from "../platform/fs-ops";
import { ProcessInfo } from "../platform/process-info";
import { defineRecord } from "../storage/records";
import { StateHome } from "../storage/state-home";
import type { SessionRecord } from "./sessions";

const AntigravityEndpointSchema = Schema.Struct({
  address: Schema.String,
  token: Schema.String,
  pid: Schema.Int,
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
    name: Schema.optional(Schema.NullOr(Schema.String)),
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

const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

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
}

export class HarnessReaders extends Context.Service<
  HarnessReaders,
  HarnessReadersService
>()("leaf/server/agents/HarnessReaders") {
  static readonly layer: Layer.Layer<
    HarnessReaders,
    never,
    FileSystem.FileSystem | Path.Path | ProcessInfo | HttpClient.HttpClient | StateHome
  > = Layer.effect(
    HarnessReaders,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const proc = yield* ProcessInfo;
      const client = yield* HttpClient.HttpClient;
      const home = yield* StateHome;

      const isFile = (filePath: string): Effect.Effect<boolean> =>
        fs.stat(filePath).pipe(
          Effect.map((info) => info.type === "File"),
          Effect.orElseSucceed(() => false),
        );

      const claudeRegistry = yield* Effect.cached(
        Effect.gen(function* () {
          const configDir =
            (yield* readEnv("CLAUDE_CONFIG_DIR")) ??
            pathService.join(homeDir(), ".claude");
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
          return records as ReadonlyArray<ClaudeRegistryEntry>;
        }),
      );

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

        // Bound both headers and body read inside one 1.5s timeout so a stalled body cannot hang.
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
                ? Effect.succeed<AntigravityLookupResult>({ _tag: "unavailable" })
                : fetchAntigravityConversation(sessionId, endpoint),
            ),
          ),
      });

      const readAntigravitySummaryTitle = (
        sessionId: string,
      ): Effect.Effect<string | null> =>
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
                const row = db
                  .query<{ title: unknown }, [string]>(
                    "SELECT title FROM conversation_summaries WHERE conversation_id = ?",
                  )
                  .get(sessionId);
                if (row !== null && typeof row.title === "string") {
                  const trimmed = row.title.trim();
                  return trimmed.length > 0 ? trimmed : null;
                }
                return null;
              }),
            (db) => Effect.sync(() => db.close()),
          ).pipe(Effect.orElseSucceed(() => null));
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

      const sessionName = Effect.fn("HarnessReaders.sessionName")(function* (
        claim: HarnessClaimRef,
        session: SessionRecord | undefined,
      ): Effect.fn.Return<string | null> {
        switch (claim.harness) {
          case "claude-code": {
            const records = yield* claudeRegistry;
            let newestAt = -Infinity;
            let rawName: string | undefined;
            for (const record of records) {
              if (record.sessionId !== claim.id) continue;
              if (!(yield* proc.pidAlive(record.pid))) continue;
              if (record.statusUpdatedAt > newestAt) {
                newestAt = record.statusUpdatedAt;
                rawName =
                  typeof record.name === "string" && record.name.length > 0
                    ? record.name
                    : undefined;
              }
            }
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
            return yield* readAntigravitySummaryTitle(claim.id);
          }
          default:
            return null;
        }
      });

      return HarnessReaders.of({ ownerLives, sessionName });
    }),
  );
}
