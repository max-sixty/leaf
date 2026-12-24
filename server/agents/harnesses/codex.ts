/**
 * Codex harness (`src/leaf/base/harnesses/codex.py`):
 * ancestor process discovery, desktop chat transcript ownership, session index
 * thread naming, dialog live-turn reading, Stop block formatting, and
 * transcript context confirmation.
 */
import {
  DateTime,
  Effect,
  type FileSystem,
  Option,
  type Path,
  Schema,
} from "effect";
import { homeDir } from "../../platform/fs-ops";
import type { LeasesService } from "../../platform/leases";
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
  type HarnessInstance,
  type HarnessSpec,
  isRegularFile,
  linesHolding,
  readEnv,
} from "./types";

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

/** Codex Stop hook blocks with a reason instead of `hookSpecificOutput`. */
export const codexHookContext = (
  event: string,
  message: string,
): Readonly<Record<string, unknown>> =>
  event === "Stop"
    ? { decision: "block", reason: message }
    : defaultHookContext(event, message);

const CodexIndexLineSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    thread_name: Schema.NonEmptyString,
  }),
);
const decodeCodexIndexLine = Schema.decodeUnknownOption(CodexIndexLineSchema);

const HOOK_PROMPT_RE = /<hook_prompt\b[^>]*>([\s\S]*?)<\/hook_prompt>/g;

const unescapeXml = (text: string): string =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");

const CodexEnteredLineSchema = Schema.fromJsonString(
  Schema.Struct({
    payload: Schema.Union([
      Schema.Struct({
        type: Schema.Literal("message"),
        content: Schema.Array(
          Schema.Struct({
            text: Schema.optional(Schema.NullOr(Schema.String)),
          }),
        ),
      }),
      Schema.Struct({
        type: Schema.Literal("item_completed"),
        item: Schema.Struct({
          name: Schema.Literal("leaf_delivery"),
          output: Schema.String,
        }),
      }),
    ]),
  }),
);
const decodeCodexEnteredLine = Schema.decodeUnknownOption(CodexEnteredLineSchema);

/** Parse delivered contexts out of filtered Codex rollout JSONL lines. */
export const parseCodexEntered = (
  lines: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const entered: Array<string> = [];
  for (const line of lines) {
    const parsed = decodeCodexEnteredLine(line);
    if (Option.isNone(parsed)) continue;
    const payload = parsed.value.payload;
    const texts =
      payload.type === "message"
        ? payload.content.map((part) => part.text ?? "")
        : [payload.item.output];
    for (const text of texts) {
      entered.push(
        text.replace(HOOK_PROMPT_RE, (_match, inner: string) => unescapeXml(inner)),
      );
    }
  }
  return entered;
};

export interface CodexDeps {
  readonly fs: FileSystem.FileSystem;
  readonly pathService: Path.Path;
  readonly proc: ProcessInfo["Service"];
  readonly sessions: SessionsService;
  readonly leases: LeasesService;
  readonly home: StateHomeService;
}

export const makeCodexRuntime = (deps: CodexDeps) =>
  Effect.gen(function* () {
    const { fs, pathService, proc, sessions, leases, home } = deps;

    const codexHome = Effect.gen(function* () {
      return (yield* readEnv("CODEX_HOME")) ?? pathService.join(homeDir(), ".codex");
    });

    const threadNamesCache = yield* Effect.cached(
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

    const chatExists = (
      session: SessionLifecycle | null,
    ): Effect.Effect<boolean> => {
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
      sessionId: string,
    ): Effect.fn.Return<SessionOwner, RefusedError> {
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

    const sessionName = (sessionId: string): Effect.Effect<string | null> =>
      threadNamesCache.pipe(Effect.map((names) => names.get(sessionId) ?? null));

    const liveTurn = (sessionId: string): Effect.Effect<LiveTurn | null> =>
      Effect.gen(function* () {
        const [state, record, adapterLive] = yield* Effect.all([
          sessions.readState(sessionId).pipe(Effect.orElseSucceed(() => null)),
          sessions.readLifecycle(sessionId).pipe(Effect.orElseSucceed(() => null)),
          leases.isHeld(home.sessionLeasePath(sessionId, "adapter")),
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

    const reconcileTurn = (
      harness: HarnessInstance,
      payload: Readonly<Record<string, unknown>>,
    ): Effect.Effect<SessionLifecycle | null> => {
      const pathValue = payload["transcript_path"];
      const transcriptPath =
        typeof pathValue === "string" && pathValue.length > 0 ? pathValue : undefined;
      return sessions
        .syncTranscriptTurn(harness.session, transcriptPath)
        .pipe(Effect.orElseSucceed(() => null));
    };

    const enteredContext = (
      payload: Readonly<Record<string, unknown>>,
      marker: string,
    ): Effect.Effect<ReadonlyArray<string>> => {
      const pathValue = payload["transcript_path"];
      if (typeof pathValue !== "string" || pathValue.length === 0) {
        return Effect.succeed([]);
      }
      return linesHolding(fs, pathValue, marker).pipe(Effect.map(parseCodexEntered));
    };

    return {
      processPid,
      owner,
      chatExists,
      sessionName,
      liveTurn,
      reconcileTurn,
      enteredContext,
    };
  });
