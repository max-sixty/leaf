/**
 * Codex harness: ancestor process discovery, desktop chat transcript
 * ownership, 1s-TTL session index thread naming, and dialog live-turn reading.
 */
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import * as parse5 from "parse5";
import { FileLock } from "../../platform/file-lock";
import { homeDir } from "../../platform/fs-ops";
import { readLeaseRecord } from "../../platform/leases";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import { readEnv, shellJoin } from "../../platform/util";
import { htmlElements, isHtmlText } from "../../source/html";
import type { StateHomeService } from "../../storage/state-home";
import { type LiveTurn, type SessionLifecycle, type SessionOwner } from "../schemas";
import { isTurnOpen, type SessionsService } from "../sessions";
import {
  defaultHookContext,
  HARNESS_CACHE_TTL,
  type HarnessInstance,
  type HarnessRuntime,
  type HarnessSpec,
  type HookPayload,
  savedTranscript,
  linesHolding,
} from "./types";

const POLL_UNIFIED_EXEC =
  "the existing shell session running `leaf wait`, alone or after " +
  "`leaf delivery ack`, with `write_stdin`";

/**
 * How long a thread may be out of every process's hands and still be open, as while
 * Codex's background process replaces itself. That process gives its threads 10 s to shut
 * down, and its successor loads them again as it starts. Where Codex says that it
 * unloaded the thread, the session's adapter ends the session without this wait.
 */
const RESTART_GRACE: Duration.Duration = Duration.seconds(30);

const unwrapHookPrompts = (text: string): string => {
  if (!text.toLowerCase().includes("<hook_prompt")) return text;
  const fragment = parse5.parseFragment(text, { sourceCodeLocationInfo: true });
  const spans: Array<{
    readonly start: number;
    readonly end: number;
    readonly body: string;
  }> = [];
  let coveredUntil = -1;
  for (const el of htmlElements(fragment)) {
    if (el.tagName !== "hook_prompt") continue;
    const loc = el.sourceCodeLocation;
    if (loc?.endTag === undefined || loc.startOffset < coveredUntil) continue;
    spans.push({
      start: loc.startOffset,
      end: loc.endOffset,
      body: el.childNodes
        .map((child) =>
          isHtmlText(child) ? child.value : parse5.serializeOuter(child),
        )
        .join(""),
    });
    coveredUntil = loc.endOffset;
  }
  if (spans.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start) + span.body;
    cursor = span.end;
  }
  return out + text.slice(cursor);
};

export const CODEX_SPEC: HarnessSpec = {
  name: "codex",
  defaultAgent: "Codex",
  sessionVariables: ["LEAF_SESSION_ID", "CODEX_THREAD_ID"],
  identityVariables: ["LEAF_SESSION_ID", "CODEX_THREAD_ID"],
  deliveryAck: "transcript",
  adapter: true,
  stopContinues: true,
  hookContextBytes: 10_000,
  inference: "app-server",
  sandboxBridge: false,
};

const CodexIndexLineSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    thread_name: Schema.NonEmptyString,
  }),
);
const decodeCodexIndexLine = Schema.decodeUnknownOption(CodexIndexLineSchema);

export interface CodexDeps {
  readonly fs: FileSystem.FileSystem;
  readonly pathService: Path.Path;
  readonly proc: ProcessInfo["Service"];
  readonly sessions: SessionsService;
  readonly fileLock: FileLock["Service"];
  readonly home: StateHomeService;
}

/** Resolve `$CODEX_HOME`, defaulting to `~/.codex`. */
export const codexHome: Effect.Effect<string, never, Path.Path> = Effect.gen(
  function* () {
    const pathService = yield* Path.Path;
    return (yield* readEnv("CODEX_HOME")) ?? pathService.join(homeDir(), ".codex");
  },
);

export const makeCodexRuntime = (deps: CodexDeps) =>
  Effect.gen(function* () {
    const { fs, pathService, proc, sessions, fileLock, home } = deps;

    const codexHomeDir = codexHome.pipe(Effect.provideService(Path.Path, pathService));

    const threadNamesCache = yield* Effect.cachedWithTTL(
      Effect.gen(function* () {
        const indexPath = pathService.join(yield* codexHomeDir, "session_index.jsonl");
        const text = yield* fs
          .readFileString(indexPath)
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
      HARNESS_CACHE_TTL,
    );

    const findNativeTranscript = (
      sessionId: string,
    ): Effect.Effect<string | undefined> =>
      Effect.gen(function* () {
        const sessionsRoot = pathService.join(yield* codexHomeDir, "sessions");
        const suffix = `-${sessionId}.jsonl`;
        let newest: string | undefined;
        const years = yield* fs
          .readDirectory(sessionsRoot)
          .pipe(Effect.orElseSucceed(() => [] as Array<string>));
        for (const year of years) {
          const months = yield* fs
            .readDirectory(pathService.join(sessionsRoot, year))
            .pipe(Effect.orElseSucceed(() => [] as Array<string>));
          for (const month of months) {
            const days = yield* fs
              .readDirectory(pathService.join(sessionsRoot, year, month))
              .pipe(Effect.orElseSucceed(() => [] as Array<string>));
            for (const day of days) {
              const dayDir = pathService.join(sessionsRoot, year, month, day);
              const files = yield* fs
                .readDirectory(dayDir)
                .pipe(Effect.orElseSucceed(() => [] as Array<string>));
              for (const file of files) {
                if (file.startsWith("rollout") && file.endsWith(suffix)) {
                  const full = pathService.join(dayDir, file);
                  if (newest === undefined || full > newest) {
                    newest = full;
                  }
                }
              }
            }
          }
        }
        return newest;
      });

    const chatExists = (session: SessionLifecycle | null): Effect.Effect<boolean> =>
      savedTranscript(fs, session).pipe(Effect.map((saved) => saved !== undefined));

    const closedSince = new Map<string, number | null>();
    /**
     * Whether a process has the thread loaded, for which Codex holds `lockPath`. Codex's
     * background process unloads a thread a minute after its last window closes, unless a
     * turn is running. Only a process that has seen the thread open waits out a restart,
     * since to any other a thread nobody has loaded looks the same as one left long ago.
     */
    const threadOpen = Effect.fn("Codex.threadOpen")(function* (lockPath: string) {
      if (yield* fileLock.probeHeld(lockPath)) {
        closedSince.set(lockPath, null);
        return true;
      }
      const seen = closedSince.get(lockPath);
      if (seen === undefined) return false;
      const now = yield* Clock.currentTimeMillis;
      const since = seen ?? now;
      closedSince.set(lockPath, since);
      return now - since < Duration.toMillis(RESTART_GRACE);
    });

    /**
     * The nearest `codex` above this command. On Linux, Codex's sandbox runs each command
     * under a process that is named `codex` too and ends with the command.
     */
    const codexAbove = Effect.gen(function* () {
      for (const { pid, name } of yield* proc.ancestry()) {
        if (name !== "codex") continue;
        const argv = (yield* proc.processArgv(pid)) ?? [];
        if (pathService.basename(argv[0] ?? name) !== "codex-linux-sandbox") {
          return { pid, argv };
        }
      }
      return undefined;
    });
    const processPid = () => codexAbove.pipe(Effect.map((codex) => codex?.pid));

    const owner = Effect.fn("Codex.owner")(function* (
      harness: HarnessInstance,
    ): Effect.fn.Return<SessionOwner, RefusedError> {
      const sessionId = harness.session;
      const codex = yield* codexAbove;
      if (codex !== undefined) {
        const { pid, argv } = codex;
        // A terminal's background process listens on `unix://`, and the lock below is
        // where it keeps a loaded thread. Both are Codex's internals (read in its source at
        // 0.177.4 and 0.180.0), and a Codex that changes one fails silently here. Without
        // the argument a terminal's session reads as a desktop chat, which outlives
        // quitting. Without the lock its owner is the process, which ends at each update.
        if (argv.includes("app-server") && !argv.includes("unix://")) {
          let record = yield* sessions
            .readLifecycle(sessionId)
            .pipe(Effect.orElseSucceed(() => null));
          if (!(yield* chatExists(record))) {
            const nativePath = yield* findNativeTranscript(sessionId);
            if (nativePath !== undefined) {
              record = yield* sessions
                .syncTranscriptTurn(sessionId, nativePath)
                .pipe(Effect.orElseSucceed(() => record));
            }
          }
          if (!(yield* chatExists(record))) {
            return yield* new RefusedError({
              reason:
                "Leaf cannot establish this desktop Codex chat's owner: " +
                "its validated native transcript is unavailable. Run a new " +
                "prompt with Leaf's Codex hooks enabled, then retry.",
            });
          }
          return { kind: "codex-chat" };
        }
        if (argv.includes("app-server")) {
          const lockPath = pathService.join(
            yield* codexHomeDir,
            "thread-writer-locks",
            `${sessionId}.lock`,
          );
          // Codex keeps no lock for a thread it doesn't save.
          if (yield* threadOpen(lockPath)) return { kind: "codex-thread", lockPath };
        }
        return { kind: "pid", pid };
      }

      const chain = (yield* proc.ancestry()).map((a) => a.name).join(" → ");
      return yield* new RefusedError({
        reason:
          "this command's environment names a Codex session but no codex process runs " +
          `above this one (${chain}); leaf takes the session's owner from it`,
      });
    });

    const sessionName = (claim: {
      readonly id: string;
    }): Effect.Effect<string | null> =>
      threadNamesCache.pipe(Effect.map((names) => names.get(claim.id) ?? null));

    const adapterLive = (sessionId: string): Effect.Effect<boolean> =>
      readLeaseRecord(home.sessionLeasePath(sessionId, "wait")).pipe(
        Effect.provideService(FileLock, fileLock),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.map((leaf) => leaf !== undefined),
      );

    const liveTurn = (
      harness: HarnessInstance,
    ): Effect.Effect<LiveTurn | null, PlatformError.PlatformError> =>
      Effect.gen(function* () {
        const sessionId = harness.session;
        const [state, record, hasAdapter] = yield* Effect.all([
          // Match `Presence.liveFacts`: a damaged wake/dialog state file falls back
          // to null so `/api/state` stays up on Codex pages too.
          sessions.readState(sessionId).pipe(Effect.orElseSucceed(() => null)),
          sessions.readLifecycle(sessionId),
          adapterLive(sessionId),
        ]);
        const dialogSince = state?.dialogSince;
        if (dialogSince === undefined || !isTurnOpen(record) || !hasAdapter) {
          return null;
        }
        const since = DateTime.formatIso(
          DateTime.isGreaterThan(record.turn.openedAt, dialogSince)
            ? record.turn.openedAt
            : dialogSince,
        );
        return { state: "awaiting_user", since };
      });

    const transcriptPath = (
      sessionId: string,
    ): Effect.Effect<string | undefined, PlatformError.PlatformError> =>
      Effect.gen(function* () {
        const record = yield* sessions.readLifecycle(sessionId);
        return (
          (yield* savedTranscript(fs, record)) ??
          (yield* findNativeTranscript(sessionId))
        );
      });

    const reconcileTurn = (
      harness: HarnessInstance,
      payload: HookPayload,
      expected: SessionLifecycle | null,
    ): Effect.Effect<SessionLifecycle | null> =>
      sessions
        .syncTranscriptTurn(harness.session, payload.transcript_path ?? undefined)
        .pipe(Effect.orElseSucceed(() => expected));

    const parseCodexEnteredLines = (
      lines: ReadonlyArray<string>,
    ): ReadonlyArray<string> => {
      const entered: Array<string> = [];
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as {
            payload?: {
              type?: string;
              content?: ReadonlyArray<{ text?: unknown }>;
              item?: { name?: unknown; output?: unknown };
            };
          };
          const p = parsed.payload;
          if (p === undefined) continue;
          const texts: Array<string> = [];
          if (p.type === "message" && Array.isArray(p.content)) {
            for (const part of p.content) {
              if (typeof part.text === "string") texts.push(part.text);
            }
          } else if (
            p.type === "item_completed" &&
            p.item?.name === "leaf_delivery" &&
            typeof p.item.output === "string"
          ) {
            texts.push(p.item.output);
          }
          for (const text of texts) {
            entered.push(unwrapHookPrompts(text));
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
        const rawPath = payload.transcript_path;
        if (rawPath == null || rawPath.length === 0) return [];
        const lines = yield* linesHolding(rawPath, marker);
        return parseCodexEnteredLines(lines);
      });

    const watcherLive = (
      harness: HarnessInstance,
      listening: boolean,
    ): Effect.Effect<boolean> =>
      listening ? adapterLive(harness.session) : Effect.succeed(false);

    const runtime: HarnessRuntime = {
      spec: CODEX_SPEC,
      processPid,
      owner,
      sessionName,
      liveTurn,
      transcriptPath,
      reconcileTurn,
      enteredContext,
      watcherLive,
      formatHookContext: (event, message) =>
        event === "Stop"
          ? { decision: "block", reason: message }
          : defaultHookContext(event, message),
      runAck: (command) =>
        `run \`${command}\` in unified exec as you did before and poll it with ` +
        "`write_stdin`; if you end the turn instead, tell the user that you have " +
        "stopped watching the page and that a message in this chat brings you back to it",
      inputUnpicked: (pageDir, listening) =>
        listening
          ? `Poll ${POLL_UNIFIED_EXEC}.`
          : `Run \`${shellJoin("leaf", "page", "claim", pageDir)}\`, which hands them to this task in a new turn or says how else to get them.`,
      nothingListening: (pageDir, listening) =>
        listening
          ? `the Codex page is still live. Keep this turn active and poll ${POLL_UNIFIED_EXEC}.`
          : `no delivery adapter. Start \`${shellJoin("leaf", "page", "claim", pageDir)}\` so this turn can finish and later updates start new turns.`,
    };

    return { runtime, chatExists, threadOpen };
  });
