/**
 * Shared types, capability specs, cache TTL, and pure env helpers for Leaf's
 * agent harnesses.
 */
import { Duration, Effect, type FileSystem, type PlatformError, Schema } from "effect";
import { HARNESS_IDENTITY_ENV_VARS } from "../../platform/env";
import type { ProcessInfo } from "../../platform/process-info";
import { RefusedError, type RecordCorruptError } from "../../platform/refusals";
import { readEnv } from "../../platform/util";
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

export type EnvironmentHarnessName = "claude-code" | "codex" | "pi" | "antigravity";

export type HarnessName = EnvironmentHarnessName | "embedded";

type DeliveryAckMode = "none" | "on_return" | "transcript";

export type InferenceTransport =
  | "claude-completion"
  | "pi-completion"
  | "app-server"
  | "antigravity";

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
const HookPayloadSchema = Schema.StructWithRest(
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
  readonly name: HarnessName;
  readonly defaultAgent?: string | undefined;
  readonly sessionVariables: ReadonlyArray<string>;
  readonly identityVariables: ReadonlyArray<string>;
  readonly deliveryAck: DeliveryAckMode;
  readonly updatesInPlace: boolean;
  readonly adapter: boolean;
  readonly stopContinues: boolean;
  readonly hookContextBytes: number | null;
  readonly inference: InferenceTransport | null;
  readonly sandboxBridge: boolean;
}

export interface HarnessInstance {
  readonly name: HarnessName;
  readonly session: string;
  readonly agent: string;
  readonly job?: string | undefined;
  readonly appServerPid?: number | undefined;
}

export interface NudgeOptions {
  readonly title: string;
  readonly onFailure?:
    | ((code: number, detail: string) => Effect.Effect<void>)
    | undefined;
  readonly onUnavailable?: ((reason: string, detail: string) => void) | undefined;
}

export interface HarnessRuntime {
  readonly spec: HarnessSpec;
  readonly processPid?: () => Effect.Effect<number | undefined>;
  readonly refreshFromEnv?: () => Effect.Effect<void>;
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
  ) => Effect.Effect<LiveTurn | null, RecordCorruptError | PlatformError.PlatformError>;
  readonly nudge?: (
    harness: HarnessInstance,
    line: () => string,
    options: NudgeOptions,
  ) => Effect.Effect<boolean>;
  readonly sidecarUrl?: () => Effect.Effect<string | null>;
  readonly watchesBetweenTurns?: () => Effect.Effect<boolean>;
  readonly movedFrom?: (
    harness: HarnessInstance,
  ) => Effect.Effect<string | null, RefusedError>;
  readonly inputWakes?: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly normalizeHookPayload?: (
    payload: HookPayload,
  ) => Effect.Effect<HookPayload, RecordCorruptError | PlatformError.PlatformError>;
  readonly formatHookContext?: (
    event: string,
    message: string,
  ) => Readonly<Record<string, unknown>>;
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
  ) => Effect.Effect<
    string | undefined,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly watcherLive?: (
    harness: HarnessInstance,
    listening: boolean,
  ) => Effect.Effect<boolean>;
  readonly hooksSilent?: () => Effect.Effect<boolean>;
  readonly inputReaches?: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly processRuns?: () => Effect.Effect<boolean>;
  readonly runAck?: (command: string) => string;
  readonly inputUnpicked: (pageDir: string, listening: boolean) => string;
  readonly nothingListening?: (pageDir: string, listening: boolean) => string;
  readonly retitle?: (
    sessionId: string,
    questions: number,
  ) => Effect.Effect<string | null>;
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
