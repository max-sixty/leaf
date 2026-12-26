/**
 * Claude Code harness: 1s-TTL session registry lookup, job/desktop-app
 * ownership, and peer Unix-socket messaging.
 */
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
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import { homeDir, sendUnixSocket } from "../../platform/fs-ops";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import { readEnv } from "../../platform/util";
import { canonicalPath, fileStamp } from "../../storage/files";
import type { LiveTurn, PageClaim, SessionLifecycle, SessionOwner } from "../schemas";
import { isSessionLive, isTurnClosed, type SessionsService } from "../sessions";
import {
  HARNESS_CACHE_TTL,
  type HarnessInstance,
  type HarnessRuntime,
  type HarnessSpec,
  type HookPayload,
  isRegularFile,
  linesHolding,
  readIntEnv,
} from "./types";

const QUESTION_MARK = "🍃";
const PROMPT_TURN_MARK = "#";

export const CLAUDE_CODE_SPEC: HarnessSpec = {
  name: "claude-code",
  defaultAgent: "Claude",
  sessionVariables: ["CLAUDE_CODE_SESSION_ID"],
  identityVariables: [
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_PID",
    "CLAUDE_JOB_DIR",
    "CLAUDE_CODE_HOST_SESSION_ID",
  ],
  deliveryAck: "transcript",
  updatesInPlace: false,
  adapter: false,
  stopContinues: false,
  hookContextBytes: 9_990,
  inference: "claude-completion",
  sandboxBridge: true,
};

/** Extract the Claude Code `prompt_id` from a Leaf turn id (`prompt#N` -> `prompt`). */
const claudeCodePrompt = (turn: string): string => {
  const idx = turn.indexOf(PROMPT_TURN_MARK);
  return idx === -1 ? turn : turn.slice(0, idx);
};

/**
 * Compute Leaf's turn id for a Claude Code hook carrying `prompt`: keeps the
 * open turn under `prompt`, or bumps `#ordinal` once the previous turn under
 * the same `prompt` has closed.
 */
const claudeCodeTurn = (prompt: string, record: SessionLifecycle | null): string => {
  const turn =
    record !== null && record.turn.kind !== "unstarted" ? record.turn.id : null;
  if (turn === null || claudeCodePrompt(turn) !== prompt) return prompt;
  if (!isTurnClosed(record)) return turn;
  const idx = turn.indexOf(PROMPT_TURN_MARK);
  const ordinal = idx === -1 ? 1 : Number.parseInt(turn.slice(idx + 1), 10) || 1;
  return `${prompt}${PROMPT_TURN_MARK}${ordinal + 1}`;
};

/** Strip the `🍃<count> ` Questions prefix Leaf adds to a Claude Code session name. */
export const uncountedName = (name: string): string => {
  if (!name.startsWith(QUESTION_MARK)) return name;
  const afterMark = name.slice(QUESTION_MARK.length);
  const space = afterMark.indexOf(" ");
  if (space <= 0) return name;
  const count = afterMark.slice(0, space);
  return /^[0-9]+$/.test(count) ? afterMark.slice(space + 1) : name;
};

/** Prefix `name` with `🍃<questions> ` when `questions > 0`, stripping any existing count. */
export const questionsTitle = (name: string, questions: number): string => {
  const named = uncountedName(name);
  return questions > 0 ? `${QUESTION_MARK}${questions} ${named}` : named;
};

const ClaudeRegistryEntrySchema = Schema.fromJsonString(
  Schema.Struct({
    sessionId: Schema.String,
    pid: Schema.Int,
    statusUpdatedAt: Schema.optional(Schema.NullOr(Schema.Finite)),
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
    sessionId: Schema.optional(Schema.String),
    name: Schema.optional(Schema.NullOr(Schema.String)),
    movedFromSessionId: Schema.optional(Schema.NullOr(Schema.String)),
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

const ClaudePeerKeySchema = Schema.fromJsonString(
  Schema.Struct({
    peerToken: Schema.NonEmptyString,
  }),
);
const decodeClaudePeerKey = Schema.decodeUnknownOption(ClaudePeerKeySchema);

const ClaudeSettingsSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown),
);
const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettingsSchema);

export const LIVE_STATUS_MAP: Readonly<Record<string, LiveTurn["state"]>> = {
  busy: "busy",
  waiting: "terminal",
  idle: "idle",
  shell: "idle",
};

/** What Claude Code records of the session whose registry file is at `path`. */
const readRegistryEntry = Effect.fnUntraced(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(path).pipe(Effect.option);
  return Option.flatMap(text, decodeClaudeRegistryEntry);
});

/** Read live Claude Code session registry entries directly from `<configDir>/sessions/*.json`. */
export const readClaudeCodeRegistry = Effect.fn("claudeCode.readRegistry")(function* (
  configDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const sessionsDir = pathService.join(configDir, "sessions");
  const names = yield* fs
    .readDirectory(sessionsDir)
    .pipe(Effect.orElseSucceed(() => [] as Array<string>));
  const records: Array<ClaudeRegistryEntry> = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const record = yield* readRegistryEntry(pathService.join(sessionsDir, name));
    if (Option.isSome(record)) records.push(record.value);
  }
  return records as ReadonlyArray<ClaudeRegistryEntry>;
});

export interface ClaudeCodeDeps {
  readonly fs: FileSystem.FileSystem;
  readonly pathService: Path.Path;
  readonly proc: ProcessInfo["Service"];
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly sessions: SessionsService;
}

/** Claude Code's configuration directory. */
export const claudeCodeConfigDir = Effect.gen(function* () {
  const pathService = yield* Path.Path;
  return (
    (yield* readEnv("CLAUDE_CONFIG_DIR")) ?? pathService.join(homeDir(), ".claude")
  );
});

/** Where Claude Code keeps a session's transcript, or `undefined` where it isn't here. */
export const claudeCodeTranscriptPath = Effect.fn("claudeCode.transcriptPath")(
  function* (sessionId: string) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const projectsDir = pathService.join(yield* claudeCodeConfigDir, "projects");
    const projects = yield* fs
      .readDirectory(projectsDir)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    for (const project of projects.sort()) {
      const candidate = pathService.join(projectsDir, project, `${sessionId}.jsonl`);
      if (yield* isRegularFile(fs, candidate)) return candidate;
    }
    return undefined;
  },
);

export const makeClaudeCodeRuntime = (deps: ClaudeCodeDeps) =>
  Effect.gen(function* () {
    const { fs, pathService, proc, spawner, sessions } = deps;

    const configDir = claudeCodeConfigDir.pipe(
      Effect.provideService(Path.Path, pathService),
    );

    // Kept under the folder's stamp, which a session that registers or leaves moves at
    // once. Claude Code rewrites a status in place, so one can be as old as the cache,
    // and `liveTurn` reads its session's own file again.
    const registryCache = yield* Cache.make({
      capacity: 1,
      timeToLive: HARNESS_CACHE_TTL,
      lookup: Effect.fnUntraced(function* (_stamp: string | null) {
        return yield* Effect.flatMap(configDir, readClaudeCodeRegistry).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );
      }),
    });

    const sessionRecords = (
      sessionId: string,
    ): Effect.Effect<ReadonlyArray<ClaudeRegistryEntry>> =>
      configDir.pipe(
        Effect.flatMap((dir) => fileStamp(pathService.join(dir, "sessions"))),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.flatMap((stamp) => Cache.get(registryCache, stamp)),
        Effect.map((all) => all.filter((r) => r.sessionId === sessionId)),
      );

    const currentRecord = (
      sessionId: string,
    ): Effect.Effect<ClaudeRegistryEntry | undefined> =>
      Effect.gen(function* () {
        const records = yield* sessionRecords(sessionId);
        let newest: ClaudeRegistryEntry | undefined;
        for (const record of records) {
          if (!(yield* proc.pidAlive(record.pid))) continue;
          if (
            newest === undefined ||
            (record.statusUpdatedAt ?? 0) > (newest.statusUpdatedAt ?? 0)
          ) {
            newest = record;
          }
        }
        return newest;
      });

    const desktopSessionRecord = (
      hostSession: string,
    ): Effect.Effect<string | undefined> =>
      Effect.gen(function* () {
        const base = pathService.join(
          homeDir(),
          "Library",
          "Application Support",
          "Claude",
          "claude-code-sessions",
        );
        const accounts = yield* fs
          .readDirectory(base)
          .pipe(Effect.orElseSucceed(() => [] as Array<string>));
        for (const account of accounts) {
          const accountDir = pathService.join(base, account);
          const orgs = yield* fs
            .readDirectory(accountDir)
            .pipe(Effect.orElseSucceed(() => [] as Array<string>));
          for (const org of orgs) {
            const candidate = pathService.join(accountDir, org, `${hostSession}.json`);
            if (yield* isRegularFile(fs, candidate)) return candidate;
          }
        }
        return undefined;
      });

    const readJobRecord = (jobDir: string) =>
      fs.readFileString(pathService.join(jobDir, "state.json")).pipe(
        Effect.map(decodeClaudeJobRecord),
        Effect.orElseSucceed(() => Option.none()),
      );

    const processPid = (): Effect.Effect<number | undefined> =>
      readIntEnv("CLAUDE_PID");

    const fromClaim = (
      claim: PageClaim,
      session: SessionLifecycle | null,
    ): HarnessInstance => {
      const job =
        session !== null &&
        session.generation === claim.generation &&
        session.owner.kind === "job"
          ? session.owner.dir
          : undefined;
      return {
        name: "claude-code",
        session: claim.id,
        agent: claim.agent,
        ...(job !== undefined ? { job } : {}),
      };
    };

    const owner = Effect.fn("ClaudeCode.owner")(function* (
      harness: HarnessInstance,
    ): Effect.fn.Return<SessionOwner, RefusedError> {
      const sessionId = harness.session;
      const jobDir = yield* readEnv("CLAUDE_JOB_DIR");
      if (jobDir !== undefined) {
        const jobRecord = yield* readJobRecord(jobDir);
        if (Option.isNone(jobRecord)) {
          return yield* new RefusedError({
            reason:
              `CLAUDE_JOB_DIR names no job record (${jobDir}/state.json); ` +
              "leaf takes a background job's owner from it",
          });
        }
        if (jobRecord.value.sessionId === sessionId) {
          const resolved = yield* canonicalPath(jobDir).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.orElseSucceed(() => pathService.resolve(jobDir)),
          );
          return { kind: "job", dir: resolved };
        }
      }

      const hostSession = yield* readEnv("CLAUDE_CODE_HOST_SESSION_ID");
      if (hostSession !== undefined) {
        const recordPath = yield* desktopSessionRecord(hostSession);
        if (recordPath !== undefined) {
          const text = yield* fs
            .readFileString(recordPath)
            .pipe(Effect.orElseSucceed(() => undefined));
          if (text !== undefined) {
            const app = decodeClaudeDesktopApp(text);
            if (Option.isSome(app) && app.value.cliSessionId === sessionId) {
              return { kind: "app", recordPath };
            }
          }
        }
      }

      const pid = yield* processPid();
      if (pid === undefined) {
        return yield* new RefusedError({
          reason:
            "CLAUDE_CODE_SESSION_ID names a Claude Code session but CLAUDE_PID is " +
            "unset, and leaf takes the session's owner from it; run the command " +
            "from the session's shell, or unset CLAUDE_CODE_SESSION_ID",
        });
      }
      return { kind: "pid", pid };
    });

    const jobLives = (jobDir: string): Effect.Effect<boolean> =>
      isRegularFile(fs, pathService.join(jobDir, "state.json"));

    const appLives = (sessionId: string, recordPath: string): Effect.Effect<boolean> =>
      fs.readFileString(recordPath).pipe(
        Effect.map((text) => {
          const parsed = decodeClaudeDesktopApp(text);
          return (
            Option.isSome(parsed) &&
            !parsed.value.isArchived &&
            parsed.value.cliSessionId === sessionId
          );
        }),
        Effect.orElseSucceed(() => false),
      );

    const sessionName = (
      claim: Pick<PageClaim, "id" | "generation">,
      session: SessionLifecycle | null,
    ): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const current = yield* currentRecord(claim.id);
        let rawName =
          typeof current?.name === "string" && current.name.length > 0
            ? current.name
            : undefined;
        if (
          rawName === undefined &&
          session !== null &&
          session.generation === claim.generation &&
          session.owner.kind === "job"
        ) {
          const job = yield* readJobRecord(session.owner.dir);
          if (
            Option.isSome(job) &&
            typeof job.value.name === "string" &&
            job.value.name.length > 0
          ) {
            rawName = job.value.name;
          }
        }
        return rawName === undefined ? null : uncountedName(rawName);
      });

    const liveTurn = (harness: HarnessInstance): Effect.Effect<LiveTurn | null> =>
      Effect.gen(function* () {
        const listed = yield* currentRecord(harness.session);
        if (listed === undefined) return null;
        const file = pathService.join(
          yield* configDir,
          "sessions",
          `${listed.pid}.json`,
        );
        const current = Option.getOrElse(yield* readRegistryEntry(file), () => listed);
        if (typeof current.status !== "string") return null;
        if (typeof current.statusUpdatedAt !== "number") return null;
        const mapped = LIVE_STATUS_MAP[current.status];
        if (mapped === undefined) return null;
        const instant = DateTime.make(current.statusUpdatedAt);
        if (Option.isNone(instant)) return null;
        return { state: mapped, since: DateTime.formatIso(instant.value) };
      }).pipe(Effect.provideService(FileSystem.FileSystem, fs));

    const watchesBetweenTurns = (): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const pid = yield* processPid();
        if (pid === undefined) return false;
        const argv = (yield* proc.processArgv(pid)) ?? [];
        const printing = argv.includes("-p") || argv.includes("--print");
        if (!printing) return true;
        if (argv.includes("--input-format=stream-json")) return true;
        for (let i = 0; i + 1 < argv.length; i++) {
          if (argv[i] === "--input-format" && argv[i + 1] === "stream-json") {
            return true;
          }
        }
        return false;
      });

    const movedFrom = (harness: HarnessInstance): Effect.Effect<string | null> =>
      owner(harness).pipe(
        Effect.flatMap((resolved) => {
          if (resolved.kind !== "job") return Effect.succeed(null);
          return readJobRecord(resolved.dir).pipe(
            Effect.map((job) =>
              Option.isSome(job) &&
              typeof job.value.movedFromSessionId === "string" &&
              job.value.movedFromSessionId.length > 0
                ? job.value.movedFromSessionId
                : null,
            ),
          );
        }),
        Effect.orElseSucceed(() => null),
      );

    const readInboundSetting = (
      settingsPath: string,
    ): Effect.Effect<unknown | undefined | false> =>
      fs.readFileString(settingsPath).pipe(
        Effect.map((text) => {
          const parsed = decodeClaudeSettings(text);
          if (Option.isNone(parsed) || !Predicate.isObject(parsed.value)) {
            return false as const;
          }
          return parsed.value["crossSessionInbound"];
        }),
        Effect.catch((err) =>
          err.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.succeed(false as const),
        ),
      );

    const acceptsPeers = (cwd: string | null | undefined): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const cfgDir = yield* configDir;
        if (
          (yield* readInboundSetting(pathService.join(cfgDir, "settings.json"))) !==
          "accept"
        ) {
          return false;
        }
        const userHome = homeDir();
        let dir: string | undefined = cwd ?? undefined;
        while (dir !== undefined && dir !== userHome) {
          for (const name of ["settings.json", "settings.local.json"]) {
            const setting = yield* readInboundSetting(
              pathService.join(dir, ".claude", name),
            );
            if (setting !== undefined && setting !== "accept") return false;
          }
          const hasGit = yield* fs
            .exists(pathService.join(dir, ".git"))
            .pipe(Effect.orElseSucceed(() => false));
          const parent = pathService.dirname(dir);
          dir = hasGit || parent === dir ? undefined : parent;
        }
        return true;
      });

    const peersFor = (
      sessionId: string,
    ): Effect.Effect<
      ReadonlyArray<{
        readonly record: ClaudeRegistryEntry;
        readonly socketPath: string;
        readonly token: string;
      }>
    > =>
      Effect.gen(function* () {
        const sessionsDir = pathService.join(yield* configDir, "sessions");
        const allFiles = yield* fs
          .readDirectory(sessionsDir)
          .pipe(Effect.orElseSucceed(() => [] as Array<string>));
        const records = yield* sessionRecords(sessionId);
        const peers: Array<{
          readonly record: ClaudeRegistryEntry;
          readonly socketPath: string;
          readonly token: string;
        }> = [];
        for (const record of records) {
          if (
            typeof record.messagingSocketPath !== "string" ||
            record.messagingSocketPath.length === 0
          ) {
            continue;
          }
          const keyFile = allFiles.find(
            (f) => f.startsWith(`${record.pid}.`) && f.endsWith(".key"),
          );
          if (keyFile === undefined) continue;
          const text = yield* fs
            .readFileString(pathService.join(sessionsDir, keyFile))
            .pipe(Effect.orElseSucceed(() => undefined));
          if (text === undefined) continue;
          const parsed = decodeClaudePeerKey(text);
          if (Option.isSome(parsed)) {
            peers.push({
              record,
              socketPath: record.messagingSocketPath,
              token: parsed.value.peerToken,
            });
          }
        }
        return peers;
      });

    const workerRuns = (sessionId: string): Effect.Effect<boolean> =>
      currentRecord(sessionId).pipe(Effect.map((r) => r !== undefined));

    const messageSession = (sessionId: string, text: string): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const peers = yield* peersFor(sessionId);
        for (const peer of peers) {
          const payload =
            `${JSON.stringify({ type: "auth", token: peer.token })}\n` +
            `${JSON.stringify({
              type: "user",
              session_id: sessionId,
              message: { role: "user", content: text },
            })}\n`;
          if (yield* sendUnixSocket(peer.socketPath, payload, 1000)) {
            return true;
          }
        }
        return false;
      });

    const resumeJob = (sessionId: string, text: string): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (yield* workerRuns(sessionId)) return false;
        return yield* Effect.scoped(
          spawner
            .spawn(
              ChildProcess.make("claude", ["--bg", "--resume", sessionId, text], {
                detached: true,
                stdin: "ignore",
                stdout: "ignore",
                stderr: "ignore",
              }),
            )
            .pipe(
              Effect.tap((handle) => Effect.asVoid(handle.unref)),
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            ),
        );
      });

    const nudge = (
      harness: HarnessInstance,
      line: () => string,
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const text = line();
        if (yield* messageSession(harness.session, text)) return true;
        if (harness.job !== undefined) {
          return yield* resumeJob(harness.session, text);
        }
        return false;
      });

    const inputWakes = (harness: HarnessInstance): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (yield* workerRuns(harness.session)) {
          const peers = yield* peersFor(harness.session);
          for (const peer of peers) {
            if (
              (yield* proc.pidAlive(peer.record.pid)) &&
              (yield* acceptsPeers(peer.record.cwd))
            ) {
              return true;
            }
          }
          return false;
        }
        return harness.job !== undefined;
      });

    const transcriptPath = (sessionId: string): Effect.Effect<string | undefined> =>
      claudeCodeTranscriptPath(sessionId).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
      );

    const normalizeHookPayload = (payload: HookPayload): Effect.Effect<HookPayload> =>
      Effect.gen(function* () {
        const prompt =
          typeof payload["prompt_id"] === "string" ? payload["prompt_id"] : "";
        if (!prompt || payload["hook_event_name"] === "SessionStart") {
          return payload;
        }
        const sid =
          typeof payload["session_id"] === "string" ? payload["session_id"] : "";
        const record = sid
          ? yield* sessions.readLifecycle(sid).pipe(Effect.orElseSucceed(() => null))
          : null;
        return { ...payload, turn_id: claudeCodeTurn(prompt, record) };
      });

    const reconcileTurn = (
      harness: HarnessInstance,
      payload: HookPayload,
      expected: SessionLifecycle | null,
    ): Effect.Effect<SessionLifecycle | null> =>
      Effect.gen(function* () {
        const turn = typeof payload["turn_id"] === "string" ? payload["turn_id"] : "";
        const expectedTurnId =
          expected !== null && expected.turn.kind !== "unstarted"
            ? expected.turn.id
            : null;
        if (
          !turn ||
          payload["hook_event_name"] === "UserPromptSubmit" ||
          expectedTurnId === turn
        ) {
          return expected;
        }
        const current = yield* sessions
          .readLifecycle(harness.session)
          .pipe(Effect.orElseSucceed(() => null));
        if (!isSessionLive(current)) return current;
        if (current.turn.kind !== "unstarted" && current.turn.id === turn) {
          return current;
        }
        return yield* sessions
          .advanceTurn(harness.session, { turnId: turn, running: true })
          .pipe(Effect.orElseSucceed(() => current));
      });

    const parseClaudeEnteredLines = (
      lines: ReadonlyArray<string>,
    ): ReadonlyArray<string> => {
      const entered: Array<string> = [];
      for (const line of lines) {
        if (!line.includes('"hook_additional_context"')) continue;
        try {
          const parsed = JSON.parse(line) as {
            attachment?: { content?: ReadonlyArray<unknown> };
          };
          const content = parsed.attachment?.content;
          if (Array.isArray(content)) {
            for (const item of content) {
              if (typeof item === "string") entered.push(item);
            }
          }
        } catch {
          continue;
        }
      }
      return entered;
    };

    const enteredContext = (
      _harness: HarnessInstance,
      payload: HookPayload,
      marker: string,
    ): Effect.Effect<ReadonlyArray<string>> =>
      Effect.gen(function* () {
        const rawPath = payload["transcript_path"];
        if (typeof rawPath !== "string" || rawPath.length === 0) return [];
        const lines = yield* linesHolding(rawPath, marker);
        return parseClaudeEnteredLines(lines);
      });

    const hooksSilent = (): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const delivers = yield* readEnv("LEAF_DELIVERS");
        const claudePid = yield* readEnv("CLAUDE_PID");
        return delivers === undefined || delivers !== claudePid;
      });

    const inputReaches = (harness: HarnessInstance): Effect.Effect<boolean> =>
      sessions.readState(harness.session).pipe(
        Effect.map((state) => state?.hooksRan === true),
        Effect.orElseSucceed(() => false),
      );

    const processRuns = (): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const pid = yield* processPid();
        return pid !== undefined ? yield* proc.pidAlive(pid) : false;
      });

    const retitle = (
      sessionId: string,
      questions: number,
    ): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const current = yield* currentRecord(sessionId);
        const name =
          typeof current?.name === "string" && current.name.length > 0
            ? current.name
            : undefined;
        if (name === undefined) return null;
        const next = questionsTitle(name, questions);
        return next === name ? null : next;
      });

    const runtime: HarnessRuntime = {
      spec: CLAUDE_CODE_SPEC,
      processPid,
      fromClaim,
      owner,
      sessionName,
      liveTurn,
      watchesBetweenTurns,
      movedFrom,
      nudge,
      inputWakes,
      transcriptPath,
      normalizeHookPayload,
      reconcileTurn,
      enteredContext,
      hooksSilent,
      inputReaches,
      processRuns,
      inputUnpicked: () => "Leaf's hook puts them in your context at your next turn.",
      retitle,
    };

    return { runtime, jobLives, appLives };
  });
