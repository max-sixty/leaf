/**
 * Session lifecycle record reader (`src/leaf/base/sessions.py`).
 *
 * `SESSION` (`since=69`, `sessions/<digest>@69.lifecycle`) owns a session's
 * owner, generation, and ending stamp. Only the fields `page list` consumes
 * are decoded so unread malformed fields never break listing.
 */
import { Effect, type FileSystem, type Path, type PlatformError, Schema } from "effect";
import { defineRecord, type RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";

export const SESSION_SUFFIX = "lifecycle";

const SessionRecordSchema = Schema.Struct({
  id: Schema.String,
  generation: Schema.String,
  ended: Schema.NullOr(Schema.String),
  owner: Schema.Record(Schema.String, Schema.Unknown),
  transcript_path: Schema.optional(Schema.String),
});

export type SessionRecord = typeof SessionRecordSchema.Type;

export const SESSION = defineRecord<SessionRecord>({
  kind: "session",
  since: 69,
  schema: SessionRecordSchema,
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
