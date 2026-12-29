/**
 * Pure Effect `Schema` definitions and types for cached render readings
 * (`render-reading@58`) and on-demand drawn visuals (`drawn-visuals@75`).
 *
 * Separated from `render-reading.ts` so `server/render/` and Node Playwright
 * tests can import `DrawnVisual` without pulling in `server/storage/` or `bun:*`.
 */
import { Schema } from "effect";

const DrawnVisualPartSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

/** An item a widget drew, with the anchor a comment on it takes. */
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

export const RenderReadingSchema = Schema.Struct({
  page: Schema.String,
  digest: Schema.String,
  data: Schema.NullOr(Schema.String),
  findings: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  visuals: VisualsMapSchema,
});

export const DrawnVisualsRecordSchema = Schema.Struct({
  page: Schema.String,
  digest: Schema.String,
  data: Schema.String,
  visuals: VisualsMapSchema,
});

export type RenderReadingRecord = Schema.Schema.Type<typeof RenderReadingSchema>;
export type DrawnVisualsRecord = Schema.Schema.Type<typeof DrawnVisualsRecordSchema>;
