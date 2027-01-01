/* What the recorder (host/recorder.ts) hands the playback (panel/playback-view.ts). */
import { Schema } from "/vendor/effect-ui.js";

/** On an element whose drawing the recorder leaves out, as the playback's own is. */
export const NOT_RECORDED = "data-lf-not-recorded";
/** In a recording, on a popover that is open: its place among those opened so far. */
export const POPOVER_OPEN = "data-lf-popover-open";

/** In a recording, on an element with custom states: those that hold, which its styles
 *  then read from here (panel/playback-file.ts, `withSheets`). */
export const STATES = "data-lf-states";

export const ROWS = {
  pointer: "Pointer",
  scroll: "Scroll",
  keys: "Keys",
  leaf: "Leaf",
} as const;

const MarkSchema = Schema.Struct({
  row: Schema.Literals(["pointer", "scroll", "keys", "leaf"]),
  at: Schema.Number,
  until: Schema.Number,
  /** What happened, or nothing for a stretch of moving or scrolling. */
  label: Schema.String,
});
export type Mark = typeof MarkSchema.Type;

export const RecordingSchema = Schema.Struct({
  /** rrweb's events as JSON. Kept as text, which a view compares at once. */
  events: Schema.String,
  /** How long it is, in ms. */
  length: Schema.Number,
  /** What the strip shows, each at its time in ms from the recording's start. */
  marks: Schema.Array(MarkSchema),
});
export type Recording = typeof RecordingSchema.Type;
