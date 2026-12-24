/** Disposable snapshot of the reader's browser (`<pageDir>/reader@1.json`). */
import { Clock, Effect, FileSystem, Path, type PlatformError, Schema } from "effect";
import { RefusedError } from "../platform/refusals";
import { READER_FILE } from "../storage/files";
import { defineRecord } from "../storage/records";

const ReaderViewportSchema = Schema.Struct({
  width: Schema.Finite.check(Schema.isGreaterThan(0)),
  height: Schema.Finite.check(Schema.isGreaterThan(0)),
});

const ReaderPayloadSchema = Schema.Struct({
  viewport: ReaderViewportSchema,
  color_scheme: Schema.Literals(["light", "dark"]),
  user_agent: Schema.String,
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

const ALLOWED_PAYLOAD_KEYS = new Set(["viewport", "color_scheme", "user_agent"]);
const ALLOWED_VIEWPORT_KEYS = new Set(["width", "height"]);

/** The last human browser that showed the page, or `null` if none has. */
export const readReader = Effect.fn("reader.readReader")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReaderRecord | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const record = yield* READER_RECORD.read(pathService.join(pageDir, READER_FILE)).pipe(
    Effect.catchTag("RecordCorruptError", () => Effect.undefined),
  );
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

/** Validate and atomically replace `<pageDir>/reader@1.json` (`reader.observe_reader`). */
export const observeReader = Effect.fn("reader.observeReader")(function* (
  pageDir: string,
  payload: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_PAYLOAD_KEYS.has(key)) {
      return yield* new RefusedError({
        reason: `invalid reader snapshot: unexpected property ${JSON.stringify(key)}`,
      });
    }
  }
  const viewport = payload["viewport"];
  if (typeof viewport === "object" && viewport !== null && !Array.isArray(viewport)) {
    for (const key of Object.keys(viewport)) {
      if (!ALLOWED_VIEWPORT_KEYS.has(key)) {
        return yield* new RefusedError({
          reason: `invalid reader snapshot: unexpected viewport property ${JSON.stringify(key)}`,
        });
      }
    }
  }
  const decoded = yield* Schema.decodeUnknownEffect(ReaderPayloadSchema)(payload).pipe(
    Effect.mapError(
      (err) => new RefusedError({ reason: `invalid reader snapshot: ${err.message}` }),
    ),
  );
  const pathService = yield* Path.Path;
  const nowSec = (yield* Clock.currentTimeMillis) / 1000;
  yield* READER_RECORD.write(pathService.join(pageDir, READER_FILE), {
    ...decoded,
    viewed: nowSec,
  });
});
