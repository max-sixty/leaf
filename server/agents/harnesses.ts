/**
 * Harness identity, session owner liveness (`ownerLives`), live session naming
 * (`claimHarness`), and active environment harness discovery (`sessionHarness`)
 * (`src/leaf/base/harness.py`, `src/leaf/base/harnesses/*.py`).
 */
import { Database } from "bun:sqlite";
import {
  Config,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { homeDir } from "../platform/fs-ops";
import { ProcessInfo } from "../platform/process-info";
import { defineRecord, type RecordCorruptError } from "../storage/records";
import { sessionFile } from "../storage/state-home";
import { sessionLive, type SessionRecord } from "./sessions";

const AntigravityEndpointSchema = Schema.StructWithRest(
  Schema.Struct({
    address: Schema.String,
    token: Schema.String,
    pid: Schema.Int,
    exe: Schema.optional(Schema.String),
    app_data: Schema.optional(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type AntigravityEndpointRecord = typeof AntigravityEndpointSchema.Type;

export const ANTIGRAVITY_ENDPOINT = defineRecord<AntigravityEndpointRecord>({
  kind: "antigravity",
  since: 66,
  schema: AntigravityEndpointSchema,
});

const ON_ME_MARK = "🍃";

/** Strip the `🍃<count> ` On Me prefix Leaf adds to a Claude Code session name. */
export const uncountedName = (name: string): string => {
  if (!name.startsWith(ON_ME_MARK)) return name;
  const afterMark = name.slice(ON_ME_MARK.length);
  const space = afterMark.indexOf(" ");
  if (space <= 0) return name;
  const count = afterMark.slice(0, space);
  return /^[0-9]+$/.test(count) ? afterMark.slice(space + 1) : name;
};

type AntigravityLookupResult =
  | { readonly _tag: "found"; readonly conversation: Readonly<Record<string, unknown>> }
  | { readonly _tag: "not_found" }
  | { readonly _tag: "unavailable" };

/**
 * Per-invocation read cache so a single `page list` pass queries each session's
 * Antigravity RPC, Claude Code session registry, and Codex session index once
 * without holding module-global mutable state.
 */
export interface HarnessReadCache {
  claudeRegistry?: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
  codexThreadNames?: ReadonlyMap<string, string> | undefined;
  readonly antigravityConversations: Map<string, AntigravityLookupResult>;
  readonly antigravitySummaries: Map<string, string | null>;
}

export const createHarnessReadCache = (): HarnessReadCache => ({
  antigravityConversations: new Map(),
  antigravitySummaries: new Map(),
});

const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

const parsePositiveInt = (raw: string | undefined): number | undefined => {
  if (raw === undefined || !/^[1-9][0-9]*$/.test(raw)) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

const isFile = Effect.fnUntraced(function* (
  filePath: string,
): Effect.fn.Return<boolean, never, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.stat(filePath).pipe(
    Effect.map((info) => info.type === "File"),
    Effect.orElseSucceed(() => false),
  );
});

const parseJsonObject = (
  text: string,
): Readonly<Record<string, unknown>> | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return Predicate.isObject(parsed) && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const parseCodexSessionIndex = (text: string): ReadonlyMap<string, string> => {
  const names = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (line.length === 0) continue;
    const entry = parseJsonObject(line);
    if (
      entry !== undefined &&
      typeof entry["id"] === "string" &&
      typeof entry["thread_name"] === "string" &&
      entry["thread_name"].length > 0
    ) {
      names.set(entry["id"], entry["thread_name"]);
    }
  }
  return names;
};

const readJsonObject = Effect.fnUntraced(function* (
  filePath: string,
): Effect.fn.Return<
  Readonly<Record<string, unknown>> | undefined,
  never,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs
    .readFileString(filePath)
    .pipe(Effect.orElseSucceed(() => undefined));
  return text === undefined ? undefined : parseJsonObject(text);
});

const claudeCodeConfigDir = Effect.fnUntraced(function* (): Effect.fn.Return<
  string,
  never,
  Path.Path
> {
  const pathService = yield* Path.Path;
  const configured = yield* readEnv("CLAUDE_CONFIG_DIR");
  return configured ?? pathService.join(homeDir(), ".claude");
});

const codexHomeDir = Effect.fnUntraced(function* (): Effect.fn.Return<
  string,
  never,
  Path.Path
> {
  const pathService = yield* Path.Path;
  const configured = yield* readEnv("CODEX_HOME");
  return configured ?? pathService.join(homeDir(), ".codex");
});

const claudeCodeJobLives = Effect.fn("harnesses.claudeCodeJobLives")(function* (
  jobDir: string,
): Effect.fn.Return<boolean, never, FileSystem.FileSystem | Path.Path> {
  const pathService = yield* Path.Path;
  return yield* isFile(pathService.join(jobDir, "state.json"));
});

const claudeCodeAppLives = Effect.fn("harnesses.claudeCodeAppLives")(function* (
  sessionId: string,
  recordPath: string,
): Effect.fn.Return<boolean, never, FileSystem.FileSystem> {
  const app = yield* readJsonObject(recordPath);
  return (
    app !== undefined &&
    !app["isArchived"] &&
    app["cliSessionId"] === sessionId
  );
});

const chatExists = Effect.fn("harnesses.chatExists")(function* (
  record: SessionRecord | undefined,
): Effect.fn.Return<boolean, never, FileSystem.FileSystem> {
  const source = record?.transcript_path;
  if (source === undefined || source.length === 0) return false;
  return yield* isFile(source);
});

const claudeCodeRegistry = Effect.fn("harnesses.claudeCodeRegistry")(function* (
  cache?: HarnessReadCache,
): Effect.fn.Return<
  ReadonlyArray<Readonly<Record<string, unknown>>>,
  never,
  FileSystem.FileSystem | Path.Path
> {
  if (cache?.claudeRegistry !== undefined) return cache.claudeRegistry;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const sessionsDir = pathService.join(yield* claudeCodeConfigDir(), "sessions");
  const names = yield* fs
    .readDirectory(sessionsDir)
    .pipe(Effect.orElseSucceed(() => [] as Array<string>));
  const records: Array<Readonly<Record<string, unknown>>> = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const parsed = yield* readJsonObject(pathService.join(sessionsDir, name));
    if (parsed !== undefined) {
      records.push(parsed);
    }
  }
  if (cache !== undefined) {
    cache.claudeRegistry = records;
  }
  return records;
});

const claudeCodeSessionName = Effect.fn("harnesses.claudeCodeSessionName")(function* (
  sessionId: string,
  jobDir: string | undefined,
  cache?: HarnessReadCache,
): Effect.fn.Return<
  string | null,
  never,
  FileSystem.FileSystem | Path.Path | ProcessInfo
> {
  const proc = yield* ProcessInfo;
  const pathService = yield* Path.Path;
  const records = yield* claudeCodeRegistry(cache);
  let newestAt = -Infinity;
  let registryName: string | undefined;

  for (const record of records) {
    if (record["sessionId"] !== sessionId) continue;
    const updatedAt = record["statusUpdatedAt"];
    const pid = record["pid"];
    if (
      typeof updatedAt !== "number" ||
      typeof pid !== "number" ||
      !Number.isInteger(pid)
    ) {
      continue;
    }
    if (!(yield* proc.pidAlive(pid))) continue;
    if (updatedAt > newestAt) {
      newestAt = updatedAt;
      const name = record["name"];
      registryName = typeof name === "string" && name.length > 0 ? name : undefined;
    }
  }

  let rawName = registryName;
  if (rawName === undefined && jobDir !== undefined && jobDir.length > 0) {
    const jobRecord = yield* readJsonObject(pathService.join(jobDir, "state.json"));
    const candidate = jobRecord?.["name"];
    if (typeof candidate === "string" && candidate.length > 0) {
      rawName = candidate;
    }
  }

  return rawName === undefined ? null : uncountedName(rawName);
});

const codexThreadNames = Effect.fn("harnesses.codexThreadNames")(function* (
  cache?: HarnessReadCache,
): Effect.fn.Return<
  ReadonlyMap<string, string>,
  never,
  FileSystem.FileSystem | Path.Path
> {
  if (cache?.codexThreadNames !== undefined) return cache.codexThreadNames;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const indexPath = pathService.join(yield* codexHomeDir(), "session_index.jsonl");
  const text = yield* fs
    .readFileString(indexPath)
    .pipe(Effect.orElseSucceed(() => undefined));
  const names: ReadonlyMap<string, string> =
    text === undefined ? new Map() : parseCodexSessionIndex(text);
  if (cache !== undefined) {
    cache.codexThreadNames = names;
  }
  return names;
});

/**
 * Live Antigravity Language Server endpoint recorded for `sessionId`, or
 * `undefined` if absent or its process has exited (`antigravity_endpoint`).
 */
const antigravityEndpoint = Effect.fn("harnesses.antigravityEndpoint")(
  function* (
    sessionId: string,
  ): Effect.fn.Return<
    AntigravityEndpointRecord | undefined,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | ProcessInfo
  > {
    const proc = yield* ProcessInfo;
    const record = yield* ANTIGRAVITY_ENDPOINT.read(
      yield* sessionFile(sessionId, "antigravity"),
    );
    if (record !== undefined && (yield* proc.pidAlive(record.pid))) {
      return record;
    }
    return undefined;
  },
);

const fetchAntigravityConversation = Effect.fn(
  "harnesses.fetchAntigravityConversation",
)(function* (
  sessionId: string,
  endpoint: AntigravityEndpointRecord,
): Effect.fn.Return<AntigravityLookupResult, never, HttpClient.HttpClient> {
  const client = yield* HttpClient.HttpClient;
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

  const responseOpt = yield* client.execute(request).pipe(
    Effect.timeoutOption(Duration.millis(1500)),
    Effect.orElseSucceed(() => Option.none()),
  );
  if (Option.isNone(responseOpt)) {
    return { _tag: "unavailable" };
  }
  const response = responseOpt.value;
  if (response.status === 404) {
    const body = yield* response.json.pipe(Effect.orElseSucceed(() => undefined));
    if (Predicate.isObject(body) && body["code"] === "not_found") {
      return { _tag: "not_found" };
    }
    return { _tag: "unavailable" };
  }
  if (response.status < 200 || response.status >= 300) {
    return { _tag: "unavailable" };
  }
  const parsed = yield* response.json.pipe(Effect.orElseSucceed(() => undefined));
  if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
    return { _tag: "unavailable" };
  }
  return { _tag: "found", conversation: parsed };
});

const lookupAntigravityConversation = Effect.fn(
  "harnesses.lookupAntigravityConversation",
)(function* (
  sessionId: string,
  cache?: HarnessReadCache,
): Effect.fn.Return<
  AntigravityLookupResult,
  never,
  FileSystem.FileSystem | Path.Path | ProcessInfo | HttpClient.HttpClient
> {
  const cached = cache?.antigravityConversations.get(sessionId);
  if (cached !== undefined) return cached;
  const endpoint = yield* antigravityEndpoint(sessionId).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  const result: AntigravityLookupResult =
    endpoint === undefined
      ? { _tag: "unavailable" }
      : yield* fetchAntigravityConversation(sessionId, endpoint);
  cache?.antigravityConversations.set(sessionId, result);
  return result;
});

const antigravitySessionLives = Effect.fn("harnesses.antigravitySessionLives")(
  function* (
    sessionId: string,
    pid: number,
    cache?: HarnessReadCache,
  ): Effect.fn.Return<
    boolean,
    never,
    FileSystem.FileSystem | Path.Path | ProcessInfo | HttpClient.HttpClient
  > {
    const proc = yield* ProcessInfo;
    if (!(yield* proc.pidAlive(pid))) return false;
    const result = yield* lookupAntigravityConversation(sessionId, cache);
    if (result._tag === "not_found") return false;
    if (result._tag === "found") {
      const annotations = result.conversation["annotations"];
      if (Predicate.isObject(annotations) && annotations["archived"] === true) {
        return false;
      }
    }
    return true;
  },
);

const readAntigravitySummaryTitle = Effect.fn("harnesses.readAntigravitySummaryTitle")(
  function* (
    sessionId: string,
    cache?: HarnessReadCache,
  ): Effect.fn.Return<
    string | null,
    never,
    FileSystem.FileSystem | Path.Path | ProcessInfo
  > {
    if (cache?.antigravitySummaries.has(sessionId)) {
      return cache.antigravitySummaries.get(sessionId) ?? null;
    }
    const pathService = yield* Path.Path;
    const endpoint = yield* antigravityEndpoint(sessionId).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const appData = endpoint?.app_data;
    let title: string | null = null;
    if (appData !== undefined && appData.length > 0) {
      const dbPath = pathService.join(appData, "conversation_summaries.db");
      if (yield* isFile(dbPath)) {
        title = yield* Effect.sync(() => {
          let db: Database | undefined;
          try {
            db = new Database(dbPath, { readonly: true });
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
          } catch {
            return null;
          } finally {
            db?.close();
          }
        });
      }
    }
    cache?.antigravitySummaries.set(sessionId, title);
    return title;
  },
);

const antigravitySessionName = Effect.fn("harnesses.antigravitySessionName")(function* (
  sessionId: string,
  cache?: HarnessReadCache,
): Effect.fn.Return<
  string | null,
  never,
  FileSystem.FileSystem | Path.Path | ProcessInfo | HttpClient.HttpClient
> {
  const lookup = yield* lookupAntigravityConversation(sessionId, cache);
  if (lookup._tag === "found" && Object.keys(lookup.conversation).length > 0) {
    const annotations = lookup.conversation["annotations"];
    if (Predicate.isObject(annotations) && typeof annotations["title"] === "string") {
      const trimmed = annotations["title"].trim();
      if (trimmed.length > 0) return trimmed;
    }
    const state = lookup.conversation["state"];
    if (Predicate.isObject(state) && typeof state["summary"] === "string") {
      const trimmed = state["summary"].trim();
      if (trimmed.length > 0) return trimmed;
    }
    return null;
  }
  return yield* readAntigravitySummaryTitle(sessionId, cache);
});

/**
 * Whether a session's owner still lives (`harness.owner_lives`).
 *
 * Unknown future owner kinds read as live until `record` says the session ended.
 */
export const ownerLives = Effect.fn("harnesses.ownerLives")(function* (
  owner: Readonly<Record<string, unknown>>,
  record: SessionRecord | undefined,
  cache?: HarnessReadCache,
): Effect.fn.Return<
  boolean,
  never,
  FileSystem.FileSystem | Path.Path | ProcessInfo | HttpClient.HttpClient
> {
  if (record !== undefined && !sessionLive(record)) {
    return false;
  }
  const proc = yield* ProcessInfo;
  if ("job" in owner && typeof owner["job"] === "string") {
    return yield* claudeCodeJobLives(owner["job"]);
  }
  if (
    "app" in owner &&
    typeof owner["app"] === "string" &&
    typeof owner["id"] === "string"
  ) {
    return yield* claudeCodeAppLives(owner["id"], owner["app"]);
  }
  if (owner["chat"] === true) {
    return yield* chatExists(record);
  }
  if (
    "antigravity" in owner &&
    typeof owner["antigravity"] === "number" &&
    typeof owner["id"] === "string"
  ) {
    return yield* antigravitySessionLives(owner["id"], owner["antigravity"], cache);
  }
  if ("app_server" in owner && typeof owner["app_server"] === "number") {
    return yield* proc.pidAlive(owner["app_server"]);
  }
  if ("pid" in owner && typeof owner["pid"] === "number") {
    return yield* proc.pidAlive(owner["pid"]);
  }
  return Object.keys(owner).some((key) => key !== "id");
});

type KnownHarnessName =
  | "claude-code"
  | "codex"
  | "pi"
  | "antigravity"
  | "embedded";

export interface ClaimHarnessInput {
  readonly harness: string;
  readonly id: string;
  readonly agent: string;
  readonly generation?: string | undefined;
}

export interface HarnessHandle {
  readonly name: KnownHarnessName;
  readonly session: string;
  readonly agent: string;
  readonly sessionName: (
    cache?: HarnessReadCache,
  ) => Effect.Effect<
    string | null,
    never,
    FileSystem.FileSystem | Path.Path | ProcessInfo | HttpClient.HttpClient
  >;
}

/**
 * Rebuild a claimant's harness from a claim and its session record, or
 * `undefined` for an unrecognized future harness name (`harness.claim_harness`).
 */
export const claimHarness = (
  claim: ClaimHarnessInput | undefined,
  session?: SessionRecord,
): HarnessHandle | undefined => {
  if (claim === undefined) return undefined;
  const activeOwner =
    session !== undefined &&
    (claim.generation === undefined || session.generation === claim.generation)
      ? session.owner
      : undefined;
  switch (claim.harness) {
    case "claude-code": {
      const jobDir =
        typeof activeOwner?.["job"] === "string" ? activeOwner["job"] : undefined;
      return {
        name: "claude-code",
        session: claim.id,
        agent: claim.agent,
        sessionName: (cache) => claudeCodeSessionName(claim.id, jobDir, cache),
      };
    }
    case "codex":
      return {
        name: "codex",
        session: claim.id,
        agent: claim.agent,
        sessionName: (cache) =>
          codexThreadNames(cache).pipe(
            Effect.map((names) => names.get(claim.id) ?? null),
          ),
      };
    case "antigravity":
      return {
        name: "antigravity",
        session: claim.id,
        agent: claim.agent,
        sessionName: (cache) => antigravitySessionName(claim.id, cache),
      };
    case "pi":
      return {
        name: "pi",
        session: claim.id,
        agent: claim.agent,
        sessionName: () => Effect.succeed(null),
      };
    case "embedded":
      return {
        name: "embedded",
        session: claim.id,
        agent: claim.agent,
        sessionName: () => Effect.succeed(null),
      };
    default:
      return undefined;
  }
};

interface EnvironmentHarnessSpec {
  readonly name: Exclude<KnownHarnessName, "embedded">;
  readonly defaultAgent: string;
  readonly sessionVariables: ReadonlyArray<string>;
  readonly processPid: (
    chain: ReadonlyArray<{ readonly pid: number; readonly name: string }>,
  ) => Effect.Effect<number | undefined, never, ProcessInfo>;
}

const findOwnedAncestorPid = (
  chain: ReadonlyArray<{ readonly pid: number; readonly name: string }>,
  names: ReadonlySet<string>,
): Effect.Effect<number | undefined, never, ProcessInfo> =>
  Effect.gen(function* () {
    const proc = yield* ProcessInfo;
    for (const ancestor of chain) {
      if (!names.has(ancestor.name)) continue;
      // Reject cross-user ancestors so another account's process is never claimed.
      if (yield* proc.pidAlive(ancestor.pid)) {
        return ancestor.pid;
      }
    }
    return undefined;
  });

const ENVIRONMENT_HARNESSES: ReadonlyArray<EnvironmentHarnessSpec> = [
  {
    name: "claude-code",
    defaultAgent: "Claude",
    sessionVariables: ["CLAUDE_CODE_SESSION_ID"],
    processPid: () => readEnv("CLAUDE_PID").pipe(Effect.map(parsePositiveInt)),
  },
  {
    name: "codex",
    defaultAgent: "Codex",
    sessionVariables: ["LEAF_SESSION_ID", "CODEX_THREAD_ID"],
    processPid: (chain) => findOwnedAncestorPid(chain, new Set(["codex"])),
  },
  {
    name: "pi",
    defaultAgent: "Pi",
    sessionVariables: ["PI_SESSION_ID"],
    processPid: () => readEnv("LEAF_PI_PID").pipe(Effect.map(parsePositiveInt)),
  },
  {
    name: "antigravity",
    defaultAgent: "Antigravity",
    sessionVariables: ["ANTIGRAVITY_CONVERSATION_ID"],
    processPid: (chain) =>
      findOwnedAncestorPid(chain, new Set(["antigravity", "language_server"])),
  },
];

/**
 * The nearest agent harness implied by the current environment and process
 * ancestry, or `undefined` outside an agent harness (`harness.session_harness`).
 */
export const sessionHarness = Effect.fn("harnesses.sessionHarness")(
  function* (): Effect.fn.Return<HarnessHandle | undefined, never, ProcessInfo> {
    const implied: Array<{
      readonly spec: EnvironmentHarnessSpec;
      readonly session: string;
    }> = [];
    for (const spec of ENVIRONMENT_HARNESSES) {
      for (const variable of spec.sessionVariables) {
        const value = yield* readEnv(variable);
        if (value !== undefined) {
          implied.push({ spec, session: value });
          break;
        }
      }
    }
    if (implied.length === 0) return undefined;

    let winner = implied[0]!;
    if (implied.length > 1) {
      const proc = yield* ProcessInfo;
      const chain = yield* proc.ancestry();
      const depthByPid = new Map<number, number>();
      for (let i = 0; i < chain.length; i++) {
        depthByPid.set(chain[i]!.pid, i);
      }
      let bestDepth = chain.length;
      for (const candidate of implied) {
        const pid = yield* candidate.spec.processPid(chain);
        const depth =
          pid !== undefined ? (depthByPid.get(pid) ?? chain.length) : chain.length;
        if (depth < bestDepth) {
          bestDepth = depth;
          winner = candidate;
        }
      }
    }

    const agent = (yield* readEnv("LEAF_AGENT")) ?? winner.spec.defaultAgent;
    return claimHarness({
      harness: winner.spec.name,
      id: winner.session,
      agent,
    });
  },
);
