/**
 * Shared types, capability specs, cache TTL, and pure env helpers for Leaf's
 * agent harnesses.
 */
import { Database, constants } from "bun:sqlite";
import {
  type DateTime,
  Duration,
  Effect,
  Exit,
  FiberSet,
  type FileSystem,
  type PlatformError,
  Result,
  Schema,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import { HARNESS_ENV, HARNESS_IDENTITY_ENV_VARS } from "../../platform/env";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError, errorMessage } from "../../platform/refusals";
import { readEnv } from "../../platform/util";
import type { SessionCall } from "../../records/activity";
import type { LiveTurn, PageClaim, SessionLifecycle, SessionOwner } from "../schemas";

/** TTL for per-process harness caches so long-lived page servers refresh within 1s. */
export const HARNESS_CACHE_TTL: Duration.Duration = Duration.seconds(1);

/** Hook timeout shared across every harness registration (`HOOK_TIMEOUT_S`). */
export const HOOK_TIMEOUT_SECONDS = 20;

/** Prefix opening every Leaf wake nudge (`NUDGE_OPENING`). */
export const NUDGE_OPENING = "leaf wake: ";

export const ANSWER_INSTRUCTION =
  "`leaf page state <page>` lists what is owed, and " +
  "`leaf page state <page> <message>` reads a thread's history. A reply takes its " +
  "words with `--text` and says whose turn it leaves with `--done`, `--question` or " +
  '`--task "<what you owe>"`.';

export const HOOK_HARNESS_NAMES = [
  "claude-code",
  "codex",
  "pi",
  "antigravity",
] as const;
export type HookHarnessName = (typeof HOOK_HARNESS_NAMES)[number];

export type EnvironmentHarnessName = keyof typeof HARNESS_ENV;

export type HarnessName = EnvironmentHarnessName | "embedded";

type DeliveryAckMode = "none" | "on_return" | "transcript";

export type InferenceTransport =
  | "claude-completion"
  | "pi-completion"
  | "app-server"
  | "antigravity"
  | "t3-code";

const HookBasisSchema = Schema.StructWithRest(
  Schema.Struct({
    kind: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

/**
 * Schema for native harness hook JSON payloads (stdin of `leaf hook` and
 * `leaf session-end`). Validates known canonical, Antigravity camelCase, and
 * `--fork` fields while preserving harness-specific extra properties.
 */
export const HookPayloadSchema = Schema.StructWithRest(
  Schema.Struct({
    // Canonical hook fields
    session_id: Schema.optional(Schema.NullOr(Schema.String)),
    hook_event_name: Schema.optional(Schema.NullOr(Schema.String)),
    turn_id: Schema.optional(Schema.NullOr(Schema.String)),
    prompt_id: Schema.optional(Schema.NullOr(Schema.String)),
    transcript_path: Schema.optional(Schema.NullOr(Schema.String)),
    cwd: Schema.optional(Schema.NullOr(Schema.String)),
    source: Schema.optional(Schema.NullOr(Schema.String)),
    ended_at: Schema.optional(Schema.NullOr(Schema.Finite)),
    stop_hook_active: Schema.optional(Schema.NullOr(Schema.Boolean)),
    // On a Stop: the turn was cut short, as by a request that failed, before the agent
    // was done
    turn_cut: Schema.optional(Schema.Boolean),
    // Claude Code's permission hooks
    tool_name: Schema.optional(Schema.NullOr(Schema.String)),
    tool_input: Schema.optional(
      Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
    ),
    prompt: Schema.optional(Schema.NullOr(Schema.String)),
    // Antigravity camelCase fields (normalized to canonical snake_case)
    hookEventName: Schema.optional(Schema.NullOr(Schema.String)),
    conversationId: Schema.optional(Schema.NullOr(Schema.String)),
    transcriptPath: Schema.optional(Schema.NullOr(Schema.String)),
    invocationNum: Schema.optional(Schema.NullOr(Schema.Finite)),
    terminationReason: Schema.optional(Schema.NullOr(Schema.String)),
    executionNum: Schema.optional(Schema.NullOr(Schema.Finite)),
    // `--fork` report fields
    turn_end: Schema.optional(Schema.NullOr(Schema.Boolean)),
    basis: Schema.optional(Schema.NullOr(HookBasisSchema)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type HookPayload = typeof HookPayloadSchema.Type;

const HookPayloadJsonSchema = Schema.fromJsonString(HookPayloadSchema);

/** Decode one raw JSON stdin payload for `leaf hook` or `leaf session-end`. */
export const decodeHookPayloadJson = (
  raw: string,
): Effect.Effect<HookPayload, RefusedError> =>
  Schema.decodeEffect(HookPayloadJsonSchema)(raw).pipe(
    Effect.mapError(
      (err) =>
        new RefusedError({
          reason: `hook expects the harness's JSON payload on stdin (${err.message})`,
        }),
    ),
  );

export interface HarnessSpec {
  readonly defaultAgent?: string | undefined;
  readonly deliveryAck: DeliveryAckMode;
  readonly adapter: boolean;
  readonly stopContinues: boolean;
  /** Set where nothing the agent does outlasts its turn, so the turn is its last chance to
   *  answer a message, even one it has marked running. */
  readonly endsWithTurn?: true | undefined;
  /** Set where Leaf can end a running turn, as Esc does in the harness's own window. */
  readonly interrupts?: true | undefined;
  /** Set where no hook runs for the user's interrupt and a Stop hook runs at every other
   *  end of a turn, so a turn still open at the next prompt was cut short. */
  readonly silentInterrupt?: true | undefined;
  readonly hookContextBytes: number | null;
  readonly inference: InferenceTransport | null;
  readonly sandboxBridge: boolean;
}

export interface HarnessInstance {
  readonly name: HarnessName;
  readonly session: string;
  readonly agent: string;
  /** What input can start the session again from once no process runs it. */
  readonly saved?:
    | (Extract<SessionOwner, { kind: "job" | "conversation" }> & {
        readonly folder?: string | undefined;
      })
    | undefined;
  readonly appServerPid?: number | undefined;
}

export interface NudgeOptions {
  readonly title: string;
  readonly onFailure?:
    | ((code: number, detail: string) => Effect.Effect<void>)
    | undefined;
  readonly onUnavailable?: ((reason: string, detail: string) => void) | undefined;
}

/** How a turn came out. */
export interface LastAnswer {
  /** The model that last answered in it, or null where none did. */
  readonly model: string | null;
  /** Why the harness gave up on the turn, in its own word for it, such as Claude Code's
   *  `rate_limit` where the account's quota ran out; null where it was answered. */
  readonly failed: string | null;
  /** What the harness told the user of that failure. */
  readonly why: string | null;
}

export interface HarnessRuntime {
  readonly processPid?: () => Effect.Effect<number | undefined>;
  readonly refreshFromEnv?: () => Effect.Effect<void>;
  readonly ownsChild?: (
    session: string,
    childSession: string,
    childPid: number | undefined,
  ) => Effect.Effect<boolean>;
  readonly fromClaim?: (
    claim: PageClaim,
    session: SessionLifecycle | null,
  ) => HarnessInstance;
  readonly owner: (
    harness: HarnessInstance,
  ) => Effect.Effect<SessionOwner, RefusedError>;
  readonly sessionName?: (
    claim: Pick<PageClaim, "id" | "generation">,
    session: SessionLifecycle | null,
  ) => Effect.Effect<string | null>;
  readonly liveTurn?: (
    harness: HarnessInstance,
  ) => Effect.Effect<LiveTurn | null, PlatformError.PlatformError>;
  /** What the agent said of the call that the turn opened at `opened` is making. */
  readonly doing?: (
    harness: HarnessInstance,
    opened: DateTime.DateTime,
  ) => Effect.Effect<SessionCall | null>;
  /** How the turn that ran from `opened` to `closed` came out. */
  readonly lastAnswer?: (
    harness: HarnessInstance,
    opened: DateTime.Utc,
    closed: DateTime.Utc,
  ) => Effect.Effect<LastAnswer | null>;
  readonly nudge?: (
    harness: HarnessInstance,
    line: () => string,
    options: NudgeOptions,
  ) => Effect.Effect<boolean>;
  readonly sidecarUrl?: () => Effect.Effect<string | null>;
  readonly openPreview?: (
    harness: HarnessInstance,
    url: string,
  ) => Effect.Effect<boolean>;
  readonly watchesBetweenTurns?: () => Effect.Effect<boolean>;
  readonly movedFrom?: (
    harness: HarnessInstance,
  ) => Effect.Effect<string | null, RefusedError>;
  readonly inputWakes?: (harness: HarnessInstance) => Effect.Effect<boolean>;
  /**
   * Whether a process has the session open now, on a harness whose sessions can outlive
   * their process. A page of one that no process has open is served only while it is
   * read (`watchServiceLifetime`).
   */
  readonly sessionOpen?: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly normalizeHookPayload?: (
    payload: HookPayload,
  ) => Effect.Effect<HookPayload, PlatformError.PlatformError>;
  readonly formatHookContext?: (
    event: string,
    message: string,
  ) => Readonly<Record<string, unknown>>;
  /** Whether a subagent or fork of the session's has worked on since its turn `ended`. */
  readonly worksPast?: (
    sessionId: string,
    ended: DateTime.Utc,
  ) => Effect.Effect<boolean>;
  readonly reconcileTurn?: (
    harness: HarnessInstance,
    payload: HookPayload,
    expected: SessionLifecycle | null,
  ) => Effect.Effect<SessionLifecycle | null>;
  readonly enteredContext?: (
    harness: HarnessInstance,
    payload: HookPayload,
    marker: string,
  ) => Effect.Effect<ReadonlyArray<string>>;
  readonly transcriptPath?: (
    sessionId: string,
  ) => Effect.Effect<string | undefined, PlatformError.PlatformError>;
  readonly watcherLive?: (
    harness: HarnessInstance,
    listening: boolean,
  ) => Effect.Effect<boolean>;
  readonly hooksSilent?: () => Effect.Effect<boolean>;
  /** Whether the process a hook runs for leaves the session's turn to another. */
  readonly standsAside?: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly processRuns?: () => Effect.Effect<boolean>;
  readonly runAck?: (command: string) => string;
  readonly inputUnpicked: (pageDir: string, listening: boolean) => string;
  readonly nothingListening?: (pageDir: string, listening: boolean) => string;
}

/**
 * The lines of `filePath` that hold `marker`, text JSON writes unescaped, oldest first
 * (`[]` on a missing or unreadable file). It maps the file rather than loading it, since
 * every hook of a session that holds a page searches its transcript.
 */
export const linesHolding = (
  filePath: string,
  marker: string,
): Effect.Effect<ReadonlyArray<string>> =>
  Effect.try(() => {
    const mapped = Bun.mmap(filePath);
    // Bun wraps a search's own offset past 2 GiB, so each search starts at a slice.
    let rest = Buffer.from(mapped.buffer, mapped.byteOffset, mapped.byteLength);
    const lines: Array<string> = [];
    while (true) {
      const hit = rest.indexOf(marker);
      if (hit === -1) return lines;
      const start = rest.subarray(0, hit).lastIndexOf("\n") + 1;
      const length = rest.subarray(hit).indexOf("\n");
      const end = length === -1 ? rest.length : hit + length;
      lines.push(rest.subarray(start, end).toString());
      rest = rest.subarray(end);
    }
  }).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

export const processRunsByPid =
  (processPid: () => Effect.Effect<number | undefined>, proc: ProcessInfo["Service"]) =>
  (): Effect.Effect<boolean> =>
    processPid().pipe(
      Effect.flatMap((pid) =>
        pid !== undefined ? proc.pidAlive(pid) : Effect.succeed(false),
      ),
    );

export const readIntEnv = (name: string): Effect.Effect<number | undefined> =>
  readEnv(name).pipe(
    Effect.map((raw) => {
      if (raw === undefined || !/^[0-9]+$/.test(raw)) return undefined;
      const parsed = Number.parseInt(raw, 10);
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
    }),
  );

export const isRegularFile = (
  fs: FileSystem.FileSystem,
  filePath: string,
): Effect.Effect<boolean> =>
  fs.stat(filePath).pipe(
    Effect.map((info) => info.type === "File"),
    Effect.orElseSucceed(() => false),
  );

export type ReadonlySqliteResult<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly reason: "absent" | "error" };

/**
 * Open a SQLite database read-only (`PRAGMA busy_timeout = 500` when a WAL
 * sidecar is present, or `?immutable=1` otherwise) and run `read(db)`.
 * Distinguishes an absent file from a transient lock or read error.
 */
export const withReadonlySqlite = <A>(
  fs: FileSystem.FileSystem,
  dbPath: string,
  read: (db: Database) => A,
): Effect.Effect<ReadonlySqliteResult<A>> =>
  Effect.gen(function* () {
    if (!(yield* isRegularFile(fs, dbPath))) {
      return { ok: false, reason: "absent" } as const;
    }
    const hasWal = yield* fs
      .exists(`${dbPath}-wal`)
      .pipe(Effect.orElseSucceed(() => false));
    return yield* Effect.acquireUseRelease(
      Effect.try(() => {
        if (hasWal) {
          const db = new Database(dbPath, { readonly: true });
          db.run("PRAGMA busy_timeout = 500");
          return db;
        }
        return new Database(
          `${Bun.pathToFileURL(dbPath).href}?immutable=1`,
          constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI,
        );
      }),
      (db) => Effect.try(() => ({ ok: true, value: read(db) }) as const),
      (db) => Effect.sync(() => db.close()),
    ).pipe(Effect.orElseSucceed(() => ({ ok: false, reason: "error" }) as const));
  });

const utf8Encoder = new TextEncoder();

/** The exit status a shell gives a command it couldn't start. */
const NOT_STARTED = 127;

/**
 * Scoped helper for spawning detached wake commands and observing them asynchronously
 * without holding the page lock: `onFailure` hears of a command that couldn't start, as
 * of one that exits with a failure. Registers a finalizer that drains pending watchers
 * (up to 3 s) before CLI/layer exit.
 */
export const makeObservedSpawner = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
) =>
  Effect.gen(function* () {
    const pending = yield* FiberSet.make<void, never>();

    // Runs before `FiberSet.make`'s interrupt finalizer (LIFO).
    yield* Effect.addFinalizer(() =>
      FiberSet.awaitEmpty(pending).pipe(
        Effect.timeoutOption("3 seconds"),
        Effect.asVoid,
      ),
    );

    const spawnObserved = (
      command: string,
      args: ReadonlyArray<string>,
      options: {
        readonly env: Readonly<Record<string, string | undefined>>;
        readonly cwd?: string | undefined;
        readonly stdin?: string | undefined;
        readonly onFailure?:
          | ((code: number, detail: string) => Effect.Effect<void>)
          | undefined;
      },
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        const observeFailure = options.onFailure;
        const spawnScope = yield* Scope.make();
        const spawned = yield* spawner
          .spawn(
            ChildProcess.make(command, args, {
              ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
              env: options.env,
              extendEnv: true,
              detached: true,
              stdin:
                options.stdin !== undefined
                  ? { stream: Stream.make(utf8Encoder.encode(options.stdin)) }
                  : "ignore",
              stdout: "ignore",
              stderr: "pipe",
            }),
          )
          .pipe(
            Scope.provide(spawnScope),
            Effect.tap((handle) => Effect.asVoid(handle.unref)),
            Effect.result,
          );
        if (Result.isFailure(spawned)) {
          yield* Scope.close(spawnScope, Exit.void);
          if (observeFailure !== undefined) {
            yield* FiberSet.run(
              pending,
              observeFailure(NOT_STARTED, errorMessage(spawned.failure)),
            );
          }
          return;
        }
        const handle = spawned.success;

        yield* FiberSet.run(
          pending,
          Effect.gen(function* () {
            const [stderrText, status] = yield* Effect.all(
              [
                Stream.mkString(Stream.decodeText(handle.stderr)).pipe(
                  Effect.orElseSucceed(() => ""),
                ),
                handle.exitStatus,
              ],
              { concurrency: "unbounded" },
            );
            const code = status._tag === "Exited" ? Number(status.code) : 1;
            if (code !== 0 && observeFailure !== undefined) {
              yield* observeFailure(code, stderrText.trim());
            }
          }).pipe(Effect.ignore, Effect.ensuring(Scope.close(spawnScope, Exit.void))),
        );
      });

    return spawnObserved;
  });
export type SpawnObserved = Effect.Success<ReturnType<typeof makeObservedSpawner>>;

/** The file a session's record says its conversation is saved in, while it is there. */
export const savedTranscript = (
  fs: FileSystem.FileSystem,
  session: SessionLifecycle | null,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const saved = session?.transcriptPath;
    if (saved === undefined || saved.length === 0) return undefined;
    return (yield* isRegularFile(fs, saved)) ? saved : undefined;
  });

/** Overlay stripping all harness identity variables for `ChildProcess.make(..., { extendEnv: true })`. */
export const SCRUBBED_IDENTITY_OVERLAY: Readonly<Record<string, undefined>> =
  Object.fromEntries(HARNESS_IDENTITY_ENV_VARS.map((name) => [name, undefined]));

/** Default hook output wrapping `message` as `hookSpecificOutput.additionalContext`. */
export const defaultHookContext = (
  event: string,
  message: string,
): Readonly<Record<string, unknown>> => ({
  hookSpecificOutput: { hookEventName: event, additionalContext: message },
});
