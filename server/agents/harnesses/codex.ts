/**
 * Codex harness: ancestor process discovery, desktop chat transcript
 * ownership, 1s-TTL session index thread naming, and dialog live-turn reading.
 */
import {
  DateTime,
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
import { readAdapterLeaf } from "../../platform/leases";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import { readEnv } from "../../platform/util";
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
  isRegularFile,
  linesHolding,
} from "./types";

const POLL_UNIFIED_EXEC =
  "the existing shell session running `leaf wait`, alone or after " +
  "`leaf delivery ack`, with `write_stdin`";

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
  updatesInPlace: true,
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

    const chatExists = (session: SessionLifecycle | null): Effect.Effect<boolean> => {
      const source = session?.transcriptPath;
      return source !== undefined && source.length > 0
        ? isRegularFile(fs, source)
        : Effect.succeed(false);
    };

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
      readAdapterLeaf(home.sessionLeasePath(sessionId, "wait")).pipe(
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
        if (
          record?.transcriptPath !== undefined &&
          (yield* isRegularFile(fs, record.transcriptPath))
        ) {
          return record.transcriptPath;
        }
        return yield* findNativeTranscript(sessionId);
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
          : `Run \`leaf page claim ${pageDir}\`, which hands them to this task in a new turn or says how else to get them.`,
      nothingListening: (pageDir, listening) =>
        listening
          ? `the Codex page is still live. Keep this turn active and poll ${POLL_UNIFIED_EXEC}.`
          : `no delivery adapter. Start \`leaf page claim ${pageDir}\` so this turn can finish and later updates start new turns; or run \`leaf page close <page>\` if the page is done.`,
    };

    return { runtime, chatExists };
  });
