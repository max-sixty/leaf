/**
 * Harness session resolution (`sessionHarness`, `harnessOwner`), liveness
 * (`ownerLives`, `claimIsActive`), and live session naming (`sessionName`)
 * (`src/leaf/base/harness.py`, `src/leaf/base/harnesses/*.py`,
 * `src/leaf/base/service.py`, `src/leaf/base/machine.py`).
 */
import { Database } from "bun:sqlite";
import {
  Cache,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { FileLock, FileLockError, LockTimeoutError } from "../platform/file-lock";
import { homeDir } from "../platform/fs-ops";
import { ProcessInfo, type ProcessAncestor } from "../platform/process-info";
import { readEnv, RefusedError, sandboxRemedy } from "../platform/refusals";
import { canonicalPath, sandboxDocs } from "../storage/files";
import { defineRecord, type RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { type ClaimRecord, heldClaims } from "./claims";
import { sessionRecord, type SessionOwner, type SessionRecord } from "./sessions";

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

const JsonObjectSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown),
);
const decodeJsonObject = Schema.decodeUnknownOption(JsonObjectSchema);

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
const POSITIVE_INT_RE = /^[1-9][0-9]*$/;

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

const parsePositivePid = (raw: string | undefined): number | undefined => {
  if (raw === undefined || !POSITIVE_INT_RE.test(raw)) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

const isRegularFile = (
  filePath: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) =>
    fs.stat(filePath).pipe(
      Effect.map((info) => info.type === "File"),
      Effect.orElseSucceed(() => false),
    ),
  );

const readJsonObjectFile = (
  filePath: string,
): Effect.Effect<
  Readonly<Record<string, unknown>> | undefined,
  never,
  FileSystem.FileSystem
> =>
  FileSystem.FileSystem.use((fs) =>
    fs.readFileString(filePath).pipe(
      Effect.map((text) => Option.getOrUndefined(decodeJsonObject(text))),
      Effect.orElseSucceed(() => undefined),
    ),
  );

type EnvironmentHarnessName = "claude-code" | "codex" | "pi" | "antigravity";

export interface SessionHarness {
  readonly name: EnvironmentHarnessName;
  readonly session: string;
}

const ENVIRONMENT_HARNESSES: ReadonlyArray<{
  readonly name: EnvironmentHarnessName;
  readonly sessionVariables: ReadonlyArray<string>;
}> = [
  { name: "claude-code", sessionVariables: ["CLAUDE_CODE_SESSION_ID"] },
  { name: "codex", sessionVariables: ["LEAF_SESSION_ID", "CODEX_THREAD_ID"] },
  { name: "pi", sessionVariables: ["PI_SESSION_ID"] },
  { name: "antigravity", sessionVariables: ["ANTIGRAVITY_CONVERSATION_ID"] },
];

const harnessPid = (
  name: EnvironmentHarnessName,
  chain: ReadonlyArray<ProcessAncestor>,
): Effect.Effect<number | undefined> => {
  switch (name) {
    case "claude-code":
      return readEnv("CLAUDE_PID").pipe(Effect.map(parsePositivePid));
    case "codex":
      return Effect.succeed(chain.find((entry) => entry.name === "codex")?.pid);
    case "pi":
      return readEnv("LEAF_PI_PID").pipe(Effect.map(parsePositivePid));
    case "antigravity":
      return Effect.succeed(
        chain.find(
          (entry) => entry.name === "antigravity" || entry.name === "language_server",
        )?.pid,
      );
  }
};

/**
 * The agent harness implied by the current environment, ranking nested
 * harnesses by nearest ancestor process (`harness.session_harness`).
 */
export const sessionHarness = Effect.fn("harnesses.sessionHarness")(
  function* (): Effect.fn.Return<SessionHarness | undefined, never, ProcessInfo> {
    const implied: Array<SessionHarness> = [];
    for (const spec of ENVIRONMENT_HARNESSES) {
      let found: string | undefined;
      for (const variable of spec.sessionVariables) {
        found = yield* readEnv(variable);
        if (found !== undefined) break;
      }
      if (found !== undefined) {
        implied.push({ name: spec.name, session: found });
      }
    }
    if (implied.length === 0) return undefined;

    let winner = implied[0]!;
    if (implied.length > 1) {
      const proc = yield* ProcessInfo;
      const chain = yield* proc.ancestry();
      const depth = new Map<number, number>(
        chain.map((ancestor, index) => [ancestor.pid, index]),
      );
      let bestRank = depth.size + 1;
      for (const candidate of implied) {
        const pid = yield* harnessPid(candidate.name, chain);
        const rank = pid !== undefined ? (depth.get(pid) ?? depth.size) : depth.size;
        if (rank < bestRank) {
          bestRank = rank;
          winner = candidate;
        }
      }
    }

    return winner;
  },
);

/** The Claude desktop app's record of the session it calls `hostSession`. */
const findDesktopSessionRecord = Effect.fnUntraced(function* (
  hostSession: string,
): Effect.fn.Return<string | undefined, never, FileSystem.FileSystem | Path.Path> {
  if (hostSession.includes("/") || hostSession.includes("..")) return undefined;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = pathService.join(
    homeDir(),
    "Library/Application Support/Claude/claude-code-sessions",
  );
  const [found] = yield* fs
    .glob(`*/*/${hostSession}.json`, { root })
    .pipe(Effect.orElseSucceed(() => [] as Array<string>));
  return found === undefined ? undefined : pathService.join(root, found);
});

const liveAntigravityEndpoint = Effect.fnUntraced(function* (
  sessionId: string,
): Effect.fn.Return<
  AntigravityEndpointRecord | undefined,
  never,
  FileSystem.FileSystem | Path.Path | ProcessInfo | StateHome
> {
  const home = yield* StateHome;
  const proc = yield* ProcessInfo;
  const record = yield* ANTIGRAVITY_ENDPOINT.read(
    home.sessionFile(sessionId, "antigravity"),
  ).pipe(Effect.orElseSucceed(() => undefined));
  if (record === undefined) return undefined;
  return (yield* proc.pidAlive(record.pid)) ? record : undefined;
});

const recordAntigravityEndpoint = Effect.fnUntraced(function* (
  sessionId: string,
  pid: number,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const address = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
  if (address === undefined) return;
  const home = yield* StateHome;
  const token = (yield* readEnv("ANTIGRAVITY_CSRF_TOKEN")) ?? "";
  const exe = yield* readEnv("ANTIGRAVITY_AGENTAPI_EXE");
  const appData = yield* readEnv("ANTIGRAVITY_APP_DATA_DIR");
  const endpointPath = home.sessionFile(sessionId, "antigravity");
  const record: AntigravityEndpointRecord = {
    address,
    token,
    pid,
    ...(exe !== undefined ? { exe } : {}),
    ...(appData !== undefined ? { app_data: appData } : {}),
  };
  yield* ANTIGRAVITY_ENDPOINT.write(endpointPath, record);
});

/**
 * Resolve what keeps `harness`'s session alive (`Harness.owner`), failing with
 * `RefusedError` when the environment lacks the required ownership evidence.
 */
export const harnessOwner = Effect.fn("harnesses.harnessOwner")(function* (
  harness: SessionHarness,
): Effect.fn.Return<
  SessionOwner,
  RefusedError | RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | ProcessInfo | StateHome
> {
  const pathService = yield* Path.Path;
  const proc = yield* ProcessInfo;

  switch (harness.name) {
    case "claude-code": {
      const job = yield* readEnv("CLAUDE_JOB_DIR");
      if (job !== undefined) {
        const record = yield* readJsonObjectFile(pathService.join(job, "state.json"));
        if (record === undefined) {
          return yield* new RefusedError({
            reason:
              `CLAUDE_JOB_DIR names no job record (${job}/state.json); ` +
              "leaf takes a background job's owner from it",
          });
        }
        if (record["sessionId"] === harness.session) {
          return { job: yield* canonicalPath(job) };
        }
      }
      const host = yield* readEnv("CLAUDE_CODE_HOST_SESSION_ID");
      if (host !== undefined) {
        const appPath = yield* findDesktopSessionRecord(host);
        if (appPath !== undefined) {
          const app = yield* readJsonObjectFile(appPath);
          if (app !== undefined && app["cliSessionId"] === harness.session) {
            return { app: appPath };
          }
        }
      }
      const pid = yield* harnessPid("claude-code", []);
      if (pid === undefined) {
        return yield* new RefusedError({
          reason:
            "CLAUDE_CODE_SESSION_ID names a Claude Code session but CLAUDE_PID is " +
            "unset, and leaf takes the session's owner from it; run the command " +
            "from the session's shell, or unset CLAUDE_CODE_SESSION_ID",
        });
      }
      return { pid };
    }
    case "codex": {
      const chain = yield* proc.ancestry();
      const pid = yield* harnessPid("codex", chain);
      if (pid !== undefined) {
        const argv = (yield* proc.processArgv(pid)) ?? [];
        if (argv.includes("app-server") && !argv.includes("unix://")) {
          const record = yield* sessionRecord(harness.session);
          const source = record?.transcript_path;
          const exists =
            source !== undefined && source.length > 0
              ? yield* isRegularFile(source)
              : false;
          if (!exists) {
            return yield* new RefusedError({
              reason:
                "Leaf cannot establish this desktop Codex chat's owner: " +
                "its validated native transcript is unavailable. Run a new " +
                "prompt with Leaf's Codex hooks enabled, then retry.",
            });
          }
          return { chat: true };
        }
        return { pid };
      }
      const walked = chain.map((entry) => entry.name).join(" → ");
      return yield* new RefusedError({
        reason:
          "LEAF_SESSION_ID names a Codex session but no codex process runs " +
          `above this one (${walked}); leaf takes the session's owner from it`,
      });
    }
    case "pi": {
      const pid = yield* harnessPid("pi", []);
      if (pid === undefined) {
        return yield* new RefusedError({
          reason:
            "PI_SESSION_ID names a Pi session but LEAF_PI_PID is unset: Leaf's " +
            "Pi extension (hooks/pi.ts) is not loaded in it",
        });
      }
      return { pid };
    }
    case "antigravity": {
      const remedy = yield* sandboxRemedy(sandboxDocs());
      if (remedy !== undefined) {
        return yield* new RefusedError({ reason: remedy });
      }
      const chain = yield* proc.ancestry();
      const pid =
        (yield* harnessPid("antigravity", chain)) ??
        (yield* liveAntigravityEndpoint(harness.session))?.pid;
      if (pid === undefined) {
        const walked = chain.map((entry) => entry.name).join(" → ");
        return yield* new RefusedError({
          reason:
            "ANTIGRAVITY_CONVERSATION_ID names an Antigravity session but no " +
            `antigravity or language_server process runs above this one (${walked}); ` +
            "leaf takes the session's owner from it",
        });
      }
      yield* recordAntigravityEndpoint(harness.session, pid);
      return { antigravity: pid };
    }
  }
});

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
        isRegularFile(filePath).pipe(Effect.provideService(FileSystem.FileSystem, fs));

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
        liveAntigravityEndpoint(sessionId).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.provideService(ProcessInfo, proc),
          Effect.provideService(StateHome, home),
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

export interface ResolvedClaim {
  readonly claim: ClaimRecord;
  readonly session: SessionRecord | undefined;
}

/** Standing claims paired with each claimant's lifecycle record read once. */
export const resolvedClaims = Effect.fn("harnesses.resolvedClaims")(
  function* (): Effect.fn.Return<
    ReadonlyArray<ResolvedClaim>,
    RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
    FileSystem.FileSystem | Path.Path | FileLock | StateHome
  > {
    const claims = yield* heldClaims();
    const resolved: Array<ResolvedClaim> = [];
    for (const claim of claims) {
      resolved.push({ claim, session: yield* sessionRecord(claim.id) });
    }
    return resolved;
  },
);

/**
 * Whether `resolved` names an active generation whose session has not ended and
 * whose owner still lives (`service.claim_is_active`).
 */
export const claimIsActive = Effect.fn("harnesses.claimIsActive")(function* (
  resolved: ResolvedClaim | undefined,
): Effect.fn.Return<boolean, never, HarnessReaders> {
  if (resolved === undefined) return false;
  const { claim, session } = resolved;
  if (session === undefined || session.generation !== claim.generation) {
    return false;
  }
  const readers = yield* HarnessReaders;
  return yield* readers.ownerLives({ id: claim.id, ...session.owner }, session);
});
