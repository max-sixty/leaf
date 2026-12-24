/** Disposable snapshot of the reader's browser (`<pageDir>/reader@1.json`). */
import { Effect, FileSystem, Path, type PlatformError, Schema } from "effect";
import { READER_FILE } from "../storage/files";
import { defineRecord } from "../storage/records";

const ReaderViewportSchema = Schema.Struct({
  width: Schema.Finite.check(Schema.isGreaterThan(0)),
  height: Schema.Finite.check(Schema.isGreaterThan(0)),
});

const ReaderRecordSchema = Schema.Struct({
  viewport: ReaderViewportSchema,
  color_scheme: Schema.Literals(["light", "dark"]),
  user_agent: Schema.String,
  viewed: Schema.Finite,
});

export type ReaderRecord = Schema.Schema.Type<typeof ReaderRecordSchema>;

const READER_RECORD = defineRecord<ReaderRecord>({
  kind: "reader",
  since: 1,
  schema: ReaderRecordSchema,
});

/** The last human browser that showed the page, or `null` if none has. */
const readReader = Effect.fn("reader.readReader")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReaderRecord | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const record = yield* READER_RECORD.read(
    pathService.join(pageDir, READER_FILE),
  ).pipe(Effect.catchTag("RecordCorruptError", () => Effect.undefined));
  return record ?? null;
});

/** When a human browser tab last viewed the page (POSIX seconds), or `null`. */
export const viewedAt = Effect.fn("reader.viewedAt")(function* (
  pageDir: string,
): Effect.fn.Return<
  number | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const reader = yield* readReader(pageDir);
  return reader !== null ? reader.viewed : null;
});
