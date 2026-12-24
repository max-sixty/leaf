/**
 * Session lifecycle (`SESSION@69`) and runtime observation (`SESSION_RUNTIME@74`)
 * record readers (`src/leaf/base/sessions.py`).
 *
 * Optional turn/began fields keep minimal fixtures decoding while exposing the
 * full turn lifecycle needed by `presence` and `activity`.
 */
import {
  Effect,
  type FileSystem,
  Option,
  type Path,
  type PlatformError,
  Schema,
} from "effect";
import { parseAwareInstant } from "../records/observations";
import { defineRecord, type RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";

export const SESSION_SUFFIX = "lifecycle";
export const RUNTIME_SUFFIX = "runtime";

const SessionRecordSchema = Schema.Struct({
  generation: Schema.String,
  ended: Schema.NullOr(Schema.String),
  owner: Schema.Record(Schema.String, Schema.Unknown),
  transcript_path: Schema.optional(Schema.String),
  turn: Schema.optional(Schema.Unknown),
  turn_opened: Schema.optional(Schema.Unknown),
  turn_closed: Schema.optional(Schema.Unknown),
  began: Schema.optional(Schema.Unknown),
});

export type SessionRecord = typeof SessionRecordSchema.Type;

export const SESSION = defineRecord<SessionRecord>({
  kind: "session",
  since: 69,
  schema: SessionRecordSchema,
});

const SessionRuntimeSchema = Schema.Struct({
  hooks: Schema.optional(Schema.Boolean),
  root: Schema.optional(Schema.String),
  last_wake: Schema.optional(
    Schema.Struct({
      at: Schema.String,
      ending: Schema.String,
    }),
  ),
  dialog: Schema.optional(Schema.String),
});

export type SessionRuntimeRecord = typeof SessionRuntimeSchema.Type;

export const SESSION_RUNTIME = defineRecord<SessionRuntimeRecord>({
  kind: "session-runtime",
  since: 74,
  schema: SessionRuntimeSchema,
});

/**
 * Read `sessionId`'s lifecycle record at this Leaf's `SESSION` shape, or
 * `undefined` where none stands (`sessions.session_record`).
 */
export const sessionRecord = Effect.fn("sessions.sessionRecord")(function* (
  sessionId: string,
): Effect.fn.Return<
  SessionRecord | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const home = yield* StateHome;
  return yield* SESSION.read(home.sessionFile(sessionId, SESSION_SUFFIX));
});

/**
 * Read `sessionId`'s hook and runtime observations (`SESSION_RUNTIME@74`), or
 * `undefined` where absent or corrupt (`sessions.session_runtime`).
 */
export const sessionRuntime = Effect.fn("sessions.sessionRuntime")(function* (
  sessionId: string,
): Effect.fn.Return<
  SessionRuntimeRecord | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const home = yield* StateHome;
  return yield* SESSION_RUNTIME.read(home.sessionFile(sessionId, RUNTIME_SUFFIX)).pipe(
    Effect.catchTag("RecordCorruptError", () => Effect.undefined),
  );
});

/**
 * Whether the harness ran a Leaf hook for `sessionId` in this instance
 * (`sessions.hooks_ran`).
 */
export const hooksRan = Effect.fn("sessions.hooksRan")(function* (
  sessionId: string,
): Effect.fn.Return<
  boolean,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const runtime = yield* sessionRuntime(sessionId);
  return runtime?.hooks === true;
});

/**
 * When `sessionId` was last woken without a subsequent turn opening and its
 * harness now reports `idle` after the wake (`sessions.unanswered_wake`).
 */
export const unansweredWake = Effect.fn("sessions.unansweredWake")(function* (
  sessionId: string,
  turnOpened: string | null | undefined,
  live: Readonly<{ readonly state: string; readonly since: string }> | null,
): Effect.fn.Return<
  string | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  if (live === null || live.state !== "idle") return null;
  const runtime = yield* sessionRuntime(sessionId);
  const wake = runtime?.last_wake;
  if (wake === undefined) return null;
  const at = parseAwareInstant(wake.at);
  const since = parseAwareInstant(live.since);
  if (Option.isNone(at) || Option.isNone(since)) return null;
  if (turnOpened !== undefined && turnOpened !== null) {
    const opened = parseAwareInstant(turnOpened);
    if (Option.isSome(opened) && opened.value > at.value) return null;
  }
  return since.value > at.value ? wake.at : null;
});
