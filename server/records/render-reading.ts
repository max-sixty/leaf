/**
 * Cached render-reading (`render-reading@58`) and on-demand drawn visuals
 * (`drawn-visuals@75`) in `$XDG_STATE_HOME/leaf/`.
 */
import { Effect, FileSystem, Path, type PlatformError, Schema } from "effect";
import { canonicalPath } from "../storage/files";
import { defineRecord } from "../storage/records";
import { pageKeyOfCanonical, stateHomeRoot } from "../storage/state-home";

const DrawnVisualPartSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

/** An item a widget that declares `inputs` drew, with the anchor a comment on it takes. */
const DrawnItemSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  anchor: Schema.Record(Schema.String, Schema.Unknown),
});

const DrawnVisualSchema = Schema.Struct({
  parts: Schema.Array(DrawnVisualPartSchema),
  whole: Schema.Boolean,
  items: Schema.optionalKey(Schema.Array(DrawnItemSchema)),
});

export type DrawnVisualPart = Schema.Schema.Type<typeof DrawnVisualPartSchema>;
export type DrawnVisual = Schema.Schema.Type<typeof DrawnVisualSchema>;

const VisualsMapSchema = Schema.Record(Schema.String, DrawnVisualSchema);

const RenderReadingSchema = Schema.Struct({
  page: Schema.String,
  digest: Schema.String,
  data: Schema.NullOr(Schema.String),
  findings: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  visuals: VisualsMapSchema,
});

const DrawnVisualsRecordSchema = Schema.Struct({
  page: Schema.String,
  digest: Schema.String,
  data: Schema.String,
  visuals: VisualsMapSchema,
});

export type RenderReadingRecord = Schema.Schema.Type<typeof RenderReadingSchema>;
type DrawnVisualsRecord = Schema.Schema.Type<typeof DrawnVisualsRecordSchema>;

const RENDER_READING_RECORD = defineRecord<RenderReadingRecord>({
  kind: "render-reading",
  since: 58,
  schema: RenderReadingSchema,
});

const DRAWN_VISUALS_RECORD = defineRecord<DrawnVisualsRecord>({
  kind: "drawn-visuals",
  since: 75,
  schema: DrawnVisualsRecordSchema,
});

const readingPath = Effect.fnUntraced(function* (pageDir: string) {
  const pathService = yield* Path.Path;
  const home = yield* stateHomeRoot();
  const canonical = yield* canonicalPath(pageDir);
  return pathService.join(
    home,
    "render-readings",
    `${pageKeyOfCanonical(canonical)}.json`,
  );
});

const visualsPath = Effect.fnUntraced(function* (pageDir: string) {
  const pathService = yield* Path.Path;
  const home = yield* stateHomeRoot();
  const canonical = yield* canonicalPath(pageDir);
  return pathService.join(
    home,
    "drawn-visuals",
    `${pageKeyOfCanonical(canonical)}.json`,
  );
});

export const readRenderReading = Effect.fn("renderReading.readRenderReading")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    RenderReadingRecord | null,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const target = yield* readingPath(pageDir);
    const record = yield* RENDER_READING_RECORD.read(target).pipe(
      Effect.catchTag("RecordCorruptError", () => Effect.undefined),
    );
    return record ?? null;
  },
);

const readDrawnVisualsCache = Effect.fn("renderReading.readDrawnVisualsCache")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    DrawnVisualsRecord | null,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const target = yield* visualsPath(pageDir);
    const record = yield* DRAWN_VISUALS_RECORD.read(target).pipe(
      Effect.catchTag("RecordCorruptError", () => Effect.undefined),
    );
    return record ?? null;
  },
);

/**
 * Atomically replace `<state-home>/render-readings/<page-key>@58.json`.
 */
export const writeRenderReading = Effect.fn("renderReading.writeRenderReading")(
  function* (
    pageDir: string,
    digest: string,
    data: string | null,
    findings: ReadonlyArray<Readonly<Record<string, unknown>>>,
    visuals: Readonly<Record<string, DrawnVisual>>,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const target = yield* readingPath(pageDir);
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    yield* RENDER_READING_RECORD.write(target, {
      page: pageDir,
      digest,
      data,
      findings: [...findings],
      visuals: { ...visuals },
    });
  },
);

/** Remove render readings and drawn visuals caches for `pageDir` across shapes. */
export const clearRenderReading = Effect.fn("renderReading.clearRenderReading")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    yield* RENDER_READING_RECORD.removeAll(yield* readingPath(pageDir));
    yield* DRAWN_VISUALS_RECORD.removeAll(yield* visualsPath(pageDir));
  },
);

/**
 * Cache single-pass drawn visuals for `(digest, data)` without altering the
 * page's full render reading (`render-reading@58`).
 */
export const writeVisuals = Effect.fn("renderReading.writeVisuals")(function* (
  pageDir: string,
  digest: string,
  data: string,
  visuals: Readonly<Record<string, DrawnVisual>>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const target = yield* visualsPath(pageDir);
  yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
  yield* DRAWN_VISUALS_RECORD.write(target, {
    page: pageDir,
    digest,
    data,
    visuals: { ...visuals },
  });
});

/**
 * What each visual, and each widget that draws data, drew, by its id, where the page's
 * render reading or on-demand visual cache matches `(digest, data)`; `{}` otherwise.
 */
export const drawnVisuals = Effect.fn("renderReading.drawnVisuals")(function* (
  pageDir: string,
  digest: string,
  data: string,
): Effect.fn.Return<
  Readonly<Record<string, DrawnVisual>>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const reading = yield* readRenderReading(pageDir);
  if (
    reading !== null &&
    reading.digest === digest &&
    reading.data === data &&
    Object.keys(reading.visuals).length > 0
  ) {
    return reading.visuals;
  }
  const cached = yield* readDrawnVisualsCache(pageDir);
  if (cached !== null && cached.digest === digest && cached.data === data) {
    return cached.visuals;
  }
  return {};
});
