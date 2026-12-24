/**
 * Session lifecycle record reader and phase predicates
 * (`src/leaf/base/sessions.py`).
 *
 * `SESSION` (`since=69`, `sessions/<digest>@69.lifecycle`) owns a session's
 * owner, generation, and turn stamps. Readers ask `sessionPhase`,
 * `sessionLive`, `turnOpen`, and `turnClosed` rather than interpreting stamps
 * directly.
 */
import { Effect, type FileSystem, type Path, type PlatformError, Schema } from "effect";
import { defineRecord, type RecordCorruptError } from "../storage/records";
import { sessionFile } from "../storage/state-home";

export const SESSION_SUFFIX = "lifecycle";

const NullableString = Schema.Union([Schema.String, Schema.Null]);

const SessionRecordSchema = Schema.StructWithRest(
  Schema.Struct({
    id: Schema.String,
    generation: Schema.String,
    ended: NullableString,
    turn: NullableString,
    turn_opened: NullableString,
    turn_closed: NullableString,
    began: Schema.String,
    revision: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
    provider: Schema.Boolean,
    owner: Schema.Record(Schema.String, Schema.Unknown),
    transcript_path: Schema.optional(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type SessionRecord = typeof SessionRecordSchema.Type;

export const SESSION = defineRecord<SessionRecord>({
  kind: "session",
  since: 69,
  schema: SessionRecordSchema,
});

export type SessionPhase = "unstarted" | "open" | "closed" | "ended";

export interface TurnStampView {
  readonly ended?: string | null | undefined;
  readonly turn: string | null;
  readonly turn_closed: string | null;
}

/**
 * The phase a session lifecycle record or claim reading encodes
 * (`sessions.session_phase`).
 */
export const sessionPhase = (
  record: TurnStampView | undefined,
): SessionPhase | undefined => {
  if (record === undefined) return undefined;
  if (record.ended !== undefined && record.ended !== null) return "ended";
  if (record.turn_closed !== null) return "closed";
  if (record.turn !== null) return "open";
  return "unstarted";
};

/** Whether `record` names a session that has not ended (`sessions.session_live`). */
export const sessionLive = <T extends TurnStampView>(
  record: T | undefined,
): record is T => {
  const phase = sessionPhase(record);
  return phase !== undefined && phase !== "ended";
};

/** Whether `record`'s latest turn is open (and matches `turnId` when given). */
export const turnOpen = <T extends TurnStampView>(
  record: T | undefined,
  turnId?: string,
): record is T =>
  sessionPhase(record) === "open" &&
  record !== undefined &&
  (turnId === undefined || record.turn === turnId);

/** Whether `record`'s latest turn has closed (and matches `turnId` when given). */
export const turnClosed = <T extends TurnStampView>(
  record: T | undefined,
  turnId?: string,
): record is T =>
  record !== undefined &&
  record.turn_closed !== null &&
  (turnId === undefined || record.turn === turnId);

/**
 * Read `sessionId`'s lifecycle record at this Leaf's `SESSION` shape, or
 * `undefined` where none stands (`sessions.session_record`).
 */
export const sessionRecord = Effect.fn("sessions.sessionRecord")(function* (
  sessionId: string,
): Effect.fn.Return<
  SessionRecord | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  return yield* SESSION.read(yield* sessionFile(sessionId, SESSION_SUFFIX));
});
