/* Widget primitives shared by `effect-widget.ts` (the public widget API) and
   `host/widget-host.ts` (Leaf's `WidgetHost`). */
import {
  Cause,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { type RenderedOccurrence, MESSAGE_DRAWING } from "../base/ui-marks.js";
import { objectRef } from "../lib/effect-helpers.js";
import type { View } from "effect/ui";
import { failureView, reportFailure } from "../lib/failure.js";
import type { SourceElement } from "../state/page-source.js";
import { withSource } from "./authored-tree.js";
import { ReadingRegions, regionArgs } from "./reading-regions.js";

/** The `fallback` of a child component Leaf draws around a widget's own drawing, such as
 *  `renderHost`'s reading regions and `withKeys`'s key scope. Every child component is a
 *  failure boundary, so a fault in the drawing would fail only that child and leave the
 *  drawing's place empty; thrown on, it fails the widget, whose seat shows the failure,
 *  tells the page and tries the widget again (host/widget-host.ts). */
export const failWidget = ({
  cause,
}: {
  readonly cause: Cause.Cause<unknown>;
}): never => {
  throw Cause.squash(cause);
};

const OutputReported = UiSchema.TaggedEnum({
  Reported: { reports: Schema.Array(Schema.Any) },
});

/** Share provider mounted by each widget's `WidgetHost`. A widget with declared `outputs` reports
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
 *  wears it, so what a WidgetHost drew is found in its own copy (references.js, `drawnWidget`). */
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

/** A failure a failure view stands for: the try of the widget that failed (`WidgetHostInner`'s
 *  attempt) and what the widget's code or module threw. */
export const FailureRef = Schema.Struct({
  attempt: Schema.Number,
  reason: Schema.Unknown,
});
export type Failure = typeof FailureRef.Type;

/** What a seated widget's subtree reports to its `WidgetHost`: what the seat's reading held as
 *  its place last drew (`drew`, a `DerivedExternal` of host/widget-host.ts), what it drew
 *  in the last draw the seat knew to have committed (`committed`), `"root"` while
 *  `renderHost`'s element stands mounted (`RootStands`), `"loading"` while the
 *  loading view stands in the widget's place, the `failed` failure while the failure
 *  view stands there, and each `busy` report of a `Busy` the widget's view places while
 *  its work draws. A `busy` report carries the id of the `Busy` that
 *  reports it, so the seat gives each its own rendering hold and one producer's landing
 *  is never credited to the input that began another's. */
export const PresentationReport = Schema.Union([
  Schema.Literals(["loading", "root"]),
  Schema.Struct({ drew: Schema.Any }),
  Schema.Struct({ committed: Schema.Any }),
  Schema.Struct({ busy: Schema.Number }),
  Schema.Struct({ failed: FailureRef }),
]);
export type PresentationReport = typeof PresentationReport.Type;

/** The ids of the `Busy`s standing among `reports`. */
export const busyReports = (reports: readonly PresentationReport[]) =>
  reports.flatMap((report) =>
    typeof report === "object" && "busy" in report ? [report.busy] : [],
  );

/** The failure the failure view stands for, where one stands in the widget's place. */
export const failureIn = (reports: readonly PresentationReport[]) =>
  reports.find(
    (report): report is { readonly failed: Failure } =>
      typeof report === "object" && "failed" in report,
  )?.failed;

/** Share provider mounted by `WidgetHost` collecting what its widget's subtree reports
 *  (`PresentationReport`). */
export const WidgetPresentation = Html.component({
  name: "leaf/WidgetPresentation",
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    schema: Schema.Array(PresentationReport),
    value: ({ collected }) => collected,
    collects: { schema: PresentationReport },
  },
}).make({
  init: () => null,
  update: {},
  parts: () => ({}),
});

/** A failure that stands beside what a widget draws: what went wrong, and the text it
 *  went wrong on, where that helps the reader. */
export const FailureBeside = Schema.Struct({
  reason: Schema.Defect({ includeStack: true }),
  source: Schema.optional(Schema.String),
});
export type FailureBeside = typeof FailureBeside.Type;

/** What `HostMarks` collects: a failure a widget's view states beside its drawing
 *  (effect-widget.ts, `ShowFailure`), or the name of a key scope Leaf puts on the
 *  widget's element for its keys (effect-widget.ts, `withKeys`). */
const HostReport = Schema.Union([
  Schema.Struct({ keyScope: Schema.String }),
  Schema.Struct({ failure: FailureBeside }),
]);
type HostReport = typeof HostReport.Type;

const ResolvedHostReport = Schema.Struct({
  // The key scopes Leaf names on the widget's element, space-separated.
  keyScope: Schema.NullOr(Schema.String),
  // The failure the widget's view states.
  failure: Schema.NullOr(FailureBeside),
});

const mergeHostReports = (collected: readonly (HostReport | null)[]) => {
  const keyScopes: string[] = [];
  let failure: FailureBeside | null = null;
  for (const report of collected) {
    if (!report) continue;
    if ("keyScope" in report) keyScopes.push(report.keyScope);
    else failure ??= report.failure;
  }
  return { keyScope: keyScopes.length ? keyScopes.join(" ") : null, failure };
};

/** Share provider mounted by `WidgetHost` collecting what a widget's subtree says of the widget
 *  as a whole: a failure its view states beside its drawing, and the key scopes Leaf
 *  names on its element. */
export const HostMarks = Html.component({
  name: "leaf/HostMarks",
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    schema: ResolvedHostReport,
    value: ({ collected }) => mergeHostReports(collected),
    collects: { schema: Schema.NullOr(HostReport) },
  },
}).make({
  init: () => null,
  update: {},
  parts: () => ({}),
});

/** What Leaf computes once for a widget's own `<tag>`, which the widget, its loading
 *  view and its failure view each draw (`renderHost`): the element's attributes (the
 *  author's and their inline style, recorded values and Leaf's marks), the Source it
 *  was drawn from with the data the widget draws from and its `standIn`, the
 *  provenance a listener hears before the drawing, and a failure that stands beside the
 *  drawing. */
export type WidgetRoot = Readonly<{
  attrs: Readonly<Record<string, string>>;
  source: SourceElement;
  widget: NonNullable<RenderedOccurrence["widget"]>;
  quiet: string;
  failure: FailureBeside | null;
}>;

export const WidgetRootRef = objectRef<WidgetRoot>();

/** Tells the page of the failure a box beside a widget's drawing shows, with an `error`
 *  event on the widget's element, the box's parent, as the box first stands and again
 *  as its reason changes: once for each failure while it stands. */
const TellBeside = Mount.make(
  "leaf/TellBeside",
  { args: { reason: Schema.Any } },
  (node: Element, initial, changes) =>
    Effect.gen(function* () {
      let told = initial.reason;
      const tell = (reason: unknown) => {
        if (node.parentElement) reportFailure(node.parentElement, reason);
      };
      tell(told);
      yield* Stream.runForEach(changes, ({ reason }) =>
        Effect.sync(() => {
          if (Equal.equals(reason, told)) return;
          told = reason;
          tell(reason);
        }),
      );
      return Component.noop;
    }),
);

/** A word only a listener hears, such as what a short form stands for or that a line is
 *  highlighted, drawn first in the part it speaks for. It is clipped to nothing on
 *  screen (`.lf-quiet`, surfaces.css), and the render check counts it among no words
 *  the page shows. No word draws nothing. */
export const srOnly = <Msg>(h: Html.H<Msg>, word: string | null | undefined) =>
  word
    ? h.span
        .key("lf-quiet")
        .class("lf-ui lf-quiet")
        .attr("data-lf-gen", "1")
        .children(word)
    : null;

/** Placed inside `renderHost`'s element before the callback runs so `WidgetHost` (`Rooted`)
 *  knows the widget mounted the root element it was given. */
const RootStands = Component.define({
  name: "leaf/RootStands",
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    presentation: {
      provider: WidgetPresentation,
      optional: true,
      report: () => "root" as const,
    },
  },
}).logic({
  init: () => null,
  update: {},
});

/** Draws a widget's own `<tag>` from what Leaf computes for it (`WidgetRoot`, the
 *  `root` prop): `view` gets the element with Leaf's attributes and the provenance a
 *  listener hears first, and adds the widget's own attributes, class, style, handlers,
 *  Mount and children. The author's inline style stands after the widget's own, so a
 *  declaration the author wrote wins; a failure the widget states stands in a box after
 *  what `view` draws; and an element its attributes make a reading region's body or
 *  bound holds that region (readings/reading-regions.js, `ReadingRegions`). A component
 *  drawn with no `root`, as a story draws one, draws a `div`. */
export const renderHost = <Msg, B extends Html.Element<Msg, any, any, any, any>>(
  h: Html.H<Msg>,
  view: (root: Html.Element<Msg, never, Html.Events, HTMLElement>) => B,
) => {
  const root = (h.props as { readonly root?: WidgetRoot } | undefined)?.root;
  // Both branches carry what the drawing requires to the widget's own requirements.
  if (!root) return view(h.div as never);
  const { style: authoredStyle, ...attrs } = root.attrs;
  const quiet = srOnly(h, root.quiet);
  const element = withSource(
    new Html.Element<Msg, never, Html.Events, HTMLElement>(root.source.tag).attrs(
      attrs,
    ),
    root.source,
    root.widget,
  );
  const region = regionArgs(root.attrs);
  // The widget's view runs in the widget's own view, so what it throws fails the
  // widget; only the region's part is applied in `ReadingRegions`'s.
  let drawn: Html.Element<Msg, View.Requirements<B>, any, any, any> = view(
    element.children(RootStands(h, { key: "lf-root" }), quiet),
  );
  if (!(drawn instanceof Html.Element))
    throw new TypeError(
      "leaf: renderHost's callback returns the root it is given, such as" +
        " root.children(withKeys(…)), not what stands in it",
    );
  const own = drawn.elementAttrs.style;
  if (authoredStyle !== undefined)
    drawn = drawn.attr("style", own ? `${own};${authoredStyle}` : authoredStyle);
  if (root.failure)
    drawn = drawn.children(
      failureView(h, root.source.tag, root.failure.reason, {
        source: root.failure.source,
      })
        .key("lf-failure")
        .onMount(TellBeside({ reason: root.failure.reason })),
    );
  return ReadingRegions(h, {
    fallback: failWidget,
    view: (regions) => (region === undefined ? drawn : regions.region(drawn, region)),
  });
};
