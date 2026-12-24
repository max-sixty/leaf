/**
 * Codex harness (`src/leaf/base/harnesses/codex.py`):
 * ancestor process discovery, desktop chat transcript ownership, 1s-TTL
 * session index thread naming, and dialog live-turn reading.
 */
import { DateTime, Effect, type FileSystem, Option, type Path, Schema } from "effect";
import type { FileLock } from "../../platform/file-lock";
import { homeDir } from "../../platform/fs-ops";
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
  HARNESS_CACHE_TTL,
  type HarnessInstance,
  type HarnessRuntime,
  type HarnessSpec,
  isRegularFile,
  readEnv,
} from "./types";

export const CODEX_SPEC: HarnessSpec = {
  name: "codex",
  defaultAgent: "Codex",
  sessionVariables: ["LEAF_SESSION_ID", "CODEX_THREAD_ID"],
  identityVariables: ["LEAF_SESSION_ID", "CODEX_THREAD_ID"],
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

export const makeCodexRuntime = (deps: CodexDeps) =>
  Effect.gen(function* () {
    const { fs, pathService, proc, sessions, fileLock, home } = deps;

    const codexHome = Effect.gen(function* () {
      return (yield* readEnv("CODEX_HOME")) ?? pathService.join(homeDir(), ".codex");
    });

    const threadNamesCache = yield* Effect.cachedWithTTL(
      Effect.gen(function* () {
        const indexPath = pathService.join(yield* codexHome, "session_index.jsonl");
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
        const sessionsRoot = pathService.join(yield* codexHome, "sessions");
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

    const runtime: HarnessRuntime = {
      spec: CODEX_SPEC,
      processPid,
      owner,
      sessionName,
      liveTurn,
    };

    return { runtime, chatExists };
  });
