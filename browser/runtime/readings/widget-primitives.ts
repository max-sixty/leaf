/* Widget primitives shared by `effect-widget.ts` (the public widget API) and
   `host/widget-seat.ts` (Leaf's `Seat`). */
import { Command as UiCommand, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { MESSAGE_DRAWING } from "../base/ui-marks.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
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

/** Share provider mounted around each drawing of a message's authored HTML. It names that
 *  drawing among the copies of the message that stand at once: its Seats read the name
 *  for their presentation regions, their outputs and their services, and its `body` part
 *  wears it, so what a Seat drew is found in its own copy (references.js, `drawnWidget`). */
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
  parts: (p, model) => ({
    body: p.part((box) => box.attr(MESSAGE_DRAWING, model)),
  }),
});

/** A failure a failure view stands for: the try of the widget that failed (`SeatInner`'s
 *  attempt) and what the widget's code or module threw. */
export const FailureRef = Schema.Struct({
  attempt: Schema.Number,
  reason: Schema.Unknown,
});
export type Failure = typeof FailureRef.Type;

/** What a seated widget's subtree reports to its `Seat`: `mounted` while the seat
 *  places the widget, with the readings of its inputs it places it with, `"loading"`
 *  while the loading view stands in the widget's place, the `failed` failure while the
 *  failure view stands there, `"arrived"` and each `"presented"` hold of a
 *  `HoldPresentation`. A `"presented"` hold carries the id of the `HoldPresentation`
 *  that reports it, so the seat gives each its own rendering hold and one producer's
 *  landing is never credited to the input that began another's. */
export const PresentationReport = Schema.Union([
  Schema.Literals(["arrived", "loading"]),
  Schema.Struct({ mounted: Schema.Record(Schema.String, Schema.Unknown) }),
  Schema.Struct({ presented: Schema.Number }),
  Schema.Struct({ failed: FailureRef }),
]);
export type PresentationReport = typeof PresentationReport.Type;

/** The readings the seat places the widget with, while it places it. */
export const mountedWith = (reports: readonly PresentationReport[]) =>
  reports.find(
    (report): report is { readonly mounted: Readonly<Record<string, unknown>> } =>
      typeof report === "object" && "mounted" in report,
  )?.mounted;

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

/** A failure that stands beside what a widget draws: what went wrong, and the text it
 *  went wrong on, where that helps the reader. */
const FailureBeside = Schema.Struct({
  reason: Schema.Defect({ includeStack: true }),
  source: Schema.optional(Schema.String),
});
export type FailureBeside = typeof FailureBeside.Type;

export const HostReport = Schema.Struct({
  attrs: Schema.optional(
    Schema.Record(Schema.String, Schema.UndefinedOr(HostAttrValue)),
  ),
  style: Schema.optional(
    Schema.Record(Schema.String, Schema.UndefinedOr(HostStyleValue)),
  ),
  failure: Schema.optional(FailureBeside),
});
export type HostReport = typeof HostReport.Type;
/** What `HostMarks` collects: a widget's `MarkHost`, or the name of a key scope Leaf
 *  puts on the host for the widget's keys (effect-widget.ts, `withKeys`), which no mark
 *  of the widget's may set. */
const CollectedHostReport = Schema.Union([
  Schema.Struct({ keyScope: Schema.String }),
  HostReport,
]);
type CollectedHostReport = typeof CollectedHostReport.Type;

const ResolvedHostReport = Schema.Struct({
  attrs: Schema.Record(Schema.String, Schema.String),
  style: Schema.String,
  // The failure the widget states, or a mark of its that Leaf refuses.
  failure: Schema.NullOr(FailureBeside),
});
type ResolvedHostReport = typeof ResolvedHostReport.Type;

const mergeHostReports = (
  tag: string,
  collected: readonly (CollectedHostReport | null)[],
): ResolvedHostReport => {
  const attrPrefix = `data-${tag}-`;
  const stylePrefix = `--${tag}-`;
  const attrs: Record<string, string> = {};
  const keyScopes: string[] = [];
  let style: CSSStyleDeclaration | undefined;
  let failure: FailureBeside | null = null;
  for (const report of collected) {
    if (!report) continue;
    if ("keyScope" in report) {
      keyScopes.push(report.keyScope);
      continue;
    }
    failure ??= report.failure ?? null;
    if (report.attrs) {
      for (const [name, value] of Object.entries(report.attrs)) {
        if (!name.startsWith(attrPrefix)) {
          failure ??= {
            reason: `MarkHost: host attribute "${name}" must match ${attrPrefix}*`,
          };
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
          failure ??= {
            reason: `MarkHost: host style property "${prop}" must match ${stylePrefix}*`,
          };
          continue;
        }
        // A field value must stay one property even when it contains a semicolon.
        style ??= document.createElement("span").style;
        style.setProperty(prop, value || "");
      }
    }
  }
  if (keyScopes.length) attrs[KEY_SCOPE] = keyScopes.join(" ");
  return { attrs, style: style?.cssText ?? "", failure };
};

/** Share provider mounted by `Seat` collecting what `MarkHost` reports for `<tag>`:
 *  widget-owned `data-<tag>-*` attributes and `--<tag>-*` custom properties, and a
 *  failure of the widget's drawing; and the key scopes Leaf names on `<tag>`. */
export const HostMarks = Html.component({
  name: "leaf/HostMarks",
  props: Schema.Struct({ tag: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    schema: ResolvedHostReport,
    value: ({ props, collected }) => mergeHostReports(props.tag, collected),
    collects: { schema: Schema.NullOr(CollectedHostReport) },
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
