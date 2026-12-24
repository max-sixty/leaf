/**
 * Codex harness (`src/leaf/base/harnesses/codex.py`):
 * ancestor process discovery, desktop chat transcript ownership, 1s-TTL
 * session index thread naming, and dialog live-turn reading.
 */
import { DateTime, Effect, type FileSystem, Option, Path, Schema } from "effect";
import type { FileLock } from "../../platform/file-lock";
import { homeDir, linesHolding } from "../../platform/fs-ops";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import type { StateHomeService } from "../../storage/state-home";
import {
  type LiveTurn,
  parseAwareInstant,
  type SessionLifecycle,
  type SessionOwner,
} from "../schemas";
import { isTurnOpen, type SessionsService } from "../sessions";
import {
  defaultHookContext,
  HARNESS_CACHE_TTL,
  type HarnessInstance,
  type HarnessRuntime,
  type HarnessSpec,
  type HookPayload,
  isRegularFile,
  readEnv,
} from "./types";

const POLL_UNIFIED_EXEC =
  "the existing shell session running `leaf wait`, alone or after " +
  "`leaf delivery ack`, with `write_stdin`";

const HOOK_PROMPT_RE = /<hook_prompt\b[^>]*>([\s\S]*?)<\/hook_prompt>/g;

const unescapeXmlEntities = (text: string): string =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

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

    const processPid = (): Effect.Effect<number | undefined> =>
      proc
        .ancestry()
        .pipe(Effect.map((chain) => chain.find((a) => a.name === "codex")?.pid));

    const owner = Effect.fn("Codex.owner")(function* (
      harness: HarnessInstance,
    ): Effect.fn.Return<SessionOwner, RefusedError> {
      const sessionId = harness.session;
      const pid = yield* processPid();
      if (pid !== undefined) {
        const argv = (yield* proc.processArgv(pid)) ?? [];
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
          "LEAF_SESSION_ID names a Codex session but no codex process runs " +
          `above this one (${chain}); leaf takes the session's owner from it`,
      });
    });

    const sessionName = (claim: {
      readonly id: string;
    }): Effect.Effect<string | null> =>
      threadNamesCache.pipe(Effect.map((names) => names.get(claim.id) ?? null));

    const liveTurn = (harness: HarnessInstance): Effect.Effect<LiveTurn | null> =>
      Effect.gen(function* () {
        const sessionId = harness.session;
        const [state, record, adapterLive] = yield* Effect.all([
          sessions.readState(sessionId).pipe(Effect.orElseSucceed(() => null)),
          sessions.readLifecycle(sessionId).pipe(Effect.orElseSucceed(() => null)),
          fileLock.probeHeld(home.sessionLeasePath(sessionId, "adapter")),
        ]);
        const dialogSince = state?.dialogSince;
        if (
          dialogSince === undefined ||
          !isTurnOpen(record) ||
          record === null ||
          record.turn.kind !== "open" ||
          !adapterLive
        ) {
          return null;
        }
        const dialogInst = parseAwareInstant(dialogSince);
        const openedInst = parseAwareInstant(record.turn.openedAt);
        const since =
          Option.isSome(dialogInst) &&
          Option.isSome(openedInst) &&
          DateTime.toEpochMillis(openedInst.value) >
            DateTime.toEpochMillis(dialogInst.value)
            ? record.turn.openedAt
            : dialogSince;
        return { state: "terminal", since };
      });

    const transcriptPath = (sessionId: string): Effect.Effect<string | undefined> =>
      Effect.gen(function* () {
        const record = yield* sessions
          .readLifecycle(sessionId)
          .pipe(Effect.orElseSucceed(() => null));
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
    ): Effect.Effect<SessionLifecycle | null> => {
      const pathArg =
        typeof payload["transcript_path"] === "string"
          ? payload["transcript_path"]
          : undefined;
      return sessions
        .syncTranscriptTurn(harness.session, pathArg)
        .pipe(Effect.orElseSucceed(() => expected));
    };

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
            entered.push(
              text.replace(HOOK_PROMPT_RE, (_m, inner: string) =>
                unescapeXmlEntities(inner),
              ),
            );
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
        return parseCodexEnteredLines(lines);
      });

    const watcherLive = (
      harness: HarnessInstance,
      listening: boolean,
    ): Effect.Effect<boolean> =>
      listening
        ? fileLock.probeHeld(home.sessionLeasePath(harness.session, "adapter"))
        : Effect.succeed(false);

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
        `run \`${command}\` in unified exec and poll it with \`write_stdin\``,
      inputUnpicked: (pageDir, listening) =>
        listening
          ? `Poll ${POLL_UNIFIED_EXEC}.`
          : `Start \`leaf page claim ${pageDir}\` so later updates reach this task in new turns.`,
      nothingListening: (pageDir, listening) =>
        listening
          ? `the Codex page is still live. Keep this turn active and poll ${POLL_UNIFIED_EXEC}.`
          : `no delivery adapter. Start \`leaf page claim ${pageDir}\` so this turn can finish and later updates start new turns; or run \`leaf page close <page>\` if the page is done.`,
    };

    return { runtime, chatExists };
  });
