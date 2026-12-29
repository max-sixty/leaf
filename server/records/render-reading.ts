/**
 * Cached render-reading (`render-reading@58`) and on-demand drawn visuals
 * (`drawn-visuals@75`) in `$XDG_STATE_HOME/leaf/`.
 */
import { Effect, type FileSystem, Path, type PlatformError } from "effect";
import { canonicalPath } from "../storage/files";
import { defineRecord } from "../storage/records";
import { pageKeyOfCanonical, stateHomeRoot } from "../storage/state-home";
import {
  type DrawnVisual,
  type DrawnVisualPart,
  type DrawnVisualsRecord,
  DrawnVisualsRecordSchema,
  type RenderReadingRecord,
  RenderReadingSchema,
} from "./render-reading-schema";

export type { DrawnVisual, DrawnVisualPart, RenderReadingRecord };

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

const cachePath = Effect.fnUntraced(function* (
  dir: "render-readings" | "drawn-visuals",
  pageDir: string,
) {
  const pathService = yield* Path.Path;
  const home = yield* stateHomeRoot();
  const canonical = yield* canonicalPath(pageDir);
  return pathService.join(home, dir, `${pageKeyOfCanonical(canonical)}.json`);
});

export const readRenderReading = Effect.fn("renderReading.readRenderReading")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    RenderReadingRecord | null,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const target = yield* cachePath("render-readings", pageDir);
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
    const target = yield* cachePath("drawn-visuals", pageDir);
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
    yield* RENDER_READING_RECORD.write(yield* cachePath("render-readings", pageDir), {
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
    yield* RENDER_READING_RECORD.removeAll(
      yield* cachePath("render-readings", pageDir),
    );
    yield* DRAWN_VISUALS_RECORD.removeAll(yield* cachePath("drawn-visuals", pageDir));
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
  yield* DRAWN_VISUALS_RECORD.write(yield* cachePath("drawn-visuals", pageDir), {
    page: pageDir,
    digest,
    data,
    visuals: { ...visuals },
  });
});

/**
 * What each widget drew, by its id, where the page's render reading or on-demand
 * visual cache matches `(digest, data)`; `{}` otherwise.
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
