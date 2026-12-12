/* Widget primitives shared by `effect-widget.ts` (the public widget API) and
   `host/widget-seat.ts` (Leaf's `Seat`). */
import { Command as UiCommand, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { strictRef } from "../lib/effect-helpers.js";

const OutputReported = UiSchema.TaggedEnum({
  Reported: { reports: Schema.Array(Schema.Any) },
});

/** Share provider mounted by each widget's `Seat`. A widget with declared `outputs` reports
 *  its current values through `reads: { output: { provider: WidgetOutput, optional: true,
 *  report: (model, props) => ({ ... }) } }`. */
export const WidgetOutput = Html.component({
  name: "leaf/WidgetOutput",
  model: Schema.Null,
  message: OutputReported,
  events: OutputReported,
  shares: {
    value: () => null,
    schema: Schema.Null,
    collects: {
      schema: Schema.Record(Schema.String, Schema.Unknown),
      onChange: (reports) => OutputReported.Reported({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    Reported: ($, { reports }) => $.emit(OutputReported.Reported({ reports })),
  },
  parts: () => ({}),
});

let nextDrawing = 0;

/** Share provider mounted around each rendered authored message body so multiple mounted
 *  copies of one message each give their Seats a distinct drawing key for presentation
 *  regions and intra-message `WidgetOutput` atoms without sharing a mutable key. */
export const DrawingScope = Html.component({
  name: "leaf/DrawingScope",
  model: Schema.String,
  message: Schema.Never,
  shares: {
    value: ({ model }) => model,
    schema: Schema.String,
  },
}).make({
  init: () => String(++nextDrawing),
  update: {},
  parts: () => ({}),
});

/** A failure a failure view stands for: the try of the widget that failed (`SeatInner`'s
 *  attempt) and what the widget's code or module threw. */
export const FailureRef = Schema.Struct({
  attempt: Schema.Number,
  reason: Schema.Unknown,
});
export type Failure = typeof FailureRef.Type;

/** A failure the widget's own view shows (`ShowFailure`, effect-widget.ts): what went
 *  wrong, and the text it went wrong on, where that helps the reader. */
export const ShownFailure = Schema.Struct({
  reason: Schema.Defect({ includeStack: true }),
  source: Schema.optional(Schema.String),
});
export type ShownFailure = typeof ShownFailure.Type;

/** What a seated widget's subtree reports to its `Seat`: `"mounted"` while the seat
 *  places the widget, `"loading"` while the loading view stands in the widget's place,
 *  the `failed` failure while the failure view stands there, each failure the widget
 *  `shows` beside what it draws, `"arrived"` and each `"presented"` hold of a
 *  `HoldPresentation`. A `"presented"` hold carries the id of the `HoldPresentation` that
 *  reports it, so the seat gives each its own rendering hold and one producer's landing
 *  is never credited to the input that began another's. */
export const PresentationReport = Schema.Union([
  Schema.Literals(["mounted", "arrived", "loading"]),
  Schema.Struct({ presented: Schema.Number }),
  Schema.Struct({ failed: FailureRef }),
  Schema.Struct({ shows: ShownFailure }),
]);
export type PresentationReport = typeof PresentationReport.Type;

/** The ids of the `HoldPresentation`s holding first drawing among `reports`. */
export const presentedHolds = (reports: readonly PresentationReport[]) =>
  reports.flatMap((report) =>
    typeof report === "object" && "presented" in report ? [report.presented] : [],
  );

/** The failure the failure view stands for, where one stands in the widget's place. */
export const failureIn = (reports: readonly PresentationReport[]) =>
  reports.find(
    (report): report is { readonly failed: Failure } =>
      typeof report === "object" && "failed" in report,
  )?.failed;

/** The failure the widget shows beside what it draws, the first where it shows several. */
export const shownIn = (reports: readonly PresentationReport[]) =>
  reports.find(
    (report): report is { readonly shows: ShownFailure } =>
      typeof report === "object" && "shows" in report,
  )?.shows;

/** Share provider mounted by `Seat` collecting what its widget's subtree reports
 *  (`PresentationReport`). */
export const WidgetPresentation = Html.component({
  name: "leaf/WidgetPresentation",
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    schema: Schema.Array(PresentationReport),
    value: ({ collected }) =>
      collected.filter((report): report is PresentationReport => report !== null),
    collects: { schema: Schema.NullOr(PresentationReport) },
  },
}).make({
  init: () => null,
  update: {},
  parts: () => ({}),
});

const HostAttrValue = Schema.NullOr(Schema.Union([Schema.String, Schema.Boolean]));
const HostStyleValue = Schema.NullOr(
  Schema.Union([Schema.String, Schema.Literal(false)]),
);

export const HostReport = Schema.Struct({
  attrs: Schema.optional(
    Schema.Record(Schema.String, Schema.UndefinedOr(HostAttrValue)),
  ),
  style: Schema.optional(
    Schema.Record(Schema.String, Schema.UndefinedOr(HostStyleValue)),
  ),
});
export type HostReport = typeof HostReport.Type;

const ResolvedHostReport = Schema.Struct({
  attrs: Schema.Record(Schema.String, Schema.String),
  style: Schema.String,
  error: Schema.NullOr(Schema.String),
});
type ResolvedHostReport = typeof ResolvedHostReport.Type;

const mergeHostReports = (
  tag: string,
  collected: readonly (HostReport | null)[],
): ResolvedHostReport => {
  const attrPrefix = `data-${tag}-`;
  const stylePrefix = `--${tag}-`;
  const attrs: Record<string, string> = {};
  const styleEntries: Record<string, string> = {};
  let error: string | null = null;
  for (const report of collected) {
    if (!report) continue;
    if (report.attrs) {
      for (const [name, value] of Object.entries(report.attrs)) {
        if (!name.startsWith(attrPrefix)) {
          error ??= `MarkHost: host attribute "${name}" must match ${attrPrefix}*`;
          continue;
        }
        if (value === false || value === null || value === undefined)
          delete attrs[name];
        else attrs[name] = value === true ? "" : value;
      }
    }
    if (report.style) {
      for (const [prop, value] of Object.entries(report.style)) {
        if (!prop.startsWith(stylePrefix)) {
          error ??= `MarkHost: host style property "${prop}" must match ${stylePrefix}*`;
          continue;
        }
        if (!value) delete styleEntries[prop];
        else styleEntries[prop] = value;
      }
    }
  }
  const declarations = Object.entries(styleEntries).map(
    ([prop, value]) => `${prop}:${value}`,
  );
  return { attrs, style: declarations.join(";"), error };
};

/** Share provider mounted by `Seat` collecting widget-owned `data-<tag>-*` attributes
 *  and `--<tag>-*` custom properties reported via `MarkHost` onto `<tag>`. */
export const HostMarks = Html.component({
  name: "leaf/HostMarks",
  props: Schema.Struct({ tag: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    schema: ResolvedHostReport,
    value: ({ props, collected }) => mergeHostReports(props.tag, collected),
    collects: { schema: Schema.NullOr(HostReport) },
  },
}).make({
  init: () => null,
  update: {},
  parts: () => ({}),
});

/** Strict-reference schema preserving the full object of an emitted widget event. */
export const EmittedEventRef = strictRef<{ readonly _tag: string }>(
  (v): v is { readonly _tag: string } =>
    typeof v === "object" &&
    v !== null &&
    typeof (v as { _tag?: unknown })._tag === "string",
);

// An event a widget sent with `$.emit`: a bubbling, composed CustomEvent named for its
// `_tag` in lower case, with the event as `detail`, as Effect UI's `defineElement` sends.
export class DispatchWidgetEvent extends UiCommand.Service<DispatchWidgetEvent>()(
  "leaf/SeatDispatchWidgetEvent",
  { args: { event: EmittedEventRef } },
) {}
