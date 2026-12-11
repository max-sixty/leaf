/* Widget primitives shared by `effect-widget.ts` (the public widget API) and
   `host/widget-seat.ts` (Leaf's `Seat`). */
import {
  Command as UiCommand,
  Equal,
  Equivalence,
  Html,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents, strictRef } from "../lib/effect-helpers.js";
import { failureMessage, type FailureDetails } from "../lib/failure.js";
import { drawSource, SourceNodes } from "./authored-tree.js";
import { sealed, type SourceElement, type SourceNode } from "../state/page-source.js";
import { upgrades } from "../state/registry.js";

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
 *  attempt) and what the widget's code or module threw, untouched. Each failure view
 *  makes a record of its own, which compares by reference: Effect's `Equal` finds two
 *  `Error`s with the same message equal, so the seat would otherwise not hear a new view
 *  whose failure reads like the one before it. */
export const FailureRef = Schema.Struct({
  attempt: Schema.Number,
  reason: Schema.Unknown,
}).pipe(Schema.overrideToEquivalence(Equivalence.strictEqual));
export type Failure = typeof FailureRef.Type;

/** What a seated widget's subtree reports to its `Seat`: `"mounted"` while the seat
 *  places the widget, `"loading"` while the loading view stands in the widget's place,
 *  the `failed` failure while the failure view stands there, `"arrived"` and each
 *  `"presented"` hold of a `HoldPresentation`. A `"presented"` hold carries the id of the
 *  `HoldPresentation` that reports it, so the seat gives each its own rendering hold and
 *  one producer's landing is never credited to the input that began another's. */
export const PresentationReport = Schema.Union([
  Schema.Literals(["mounted", "arrived", "loading"]),
  Schema.Struct({ presented: Schema.Number }),
  Schema.Struct({ failed: FailureRef }),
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

/** Leaf's declarative `.lf-error` view, shared by load, runtime and soft (`failSoft`)
 *  failures on a `Seat`. It takes no typing where the page around it is editable. */
export const renderFailureBox = <Msg>(h: Html.H<Msg>, failure: FailureDetails) =>
  h.div
    .class("lf-error")
    .attr("data-lf-gen", "1")
    .attr("role", "alert")
    .attr("contenteditable", "false")
    .children(failure.message, failure.source ? h.pre.children(failure.source) : null);

// The controls HTML gives a value the user enters, which `disabled` takes out of use.
const FIELDS = new Set(["input", "textarea", "select"]);
// The elements that draw another document inside them.
const FRAMES = new Set(["iframe", "object", "embed"]);

// The attribute a failure view sets on an element so it takes no input the widget's
// recovery would replace: `inert` where Leaf can't see what the element draws (a custom
// element no seat draws, which may draw its own shadow root, or a frame's document),
// `disabled` on a field, which keeps it visible and announced, and
// `contenteditable="false"` on a box the author made editable.
const fixFor = (
  tag: string,
  editable: string | null | undefined,
): readonly [string, string] | null =>
  tag.includes("-") || FRAMES.has(tag)
    ? ["inert", ""]
    : FIELDS.has(tag)
      ? ["disabled", ""]
      : editable != null && editable !== "false"
        ? ["contenteditable", "false"]
        : null;

// Markup Leaf holds as a string (`<pre>`, math), with each element in it fixed as a
// source element is, so a code block stays selectable and announced.
const fixedMarkup = (markup: string): string => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  let changed = false;
  for (const element of template.content.querySelectorAll("*")) {
    const fix = fixFor(element.localName, element.getAttribute("contenteditable"));
    if (!fix || element.getAttribute(fix[0]) === fix[1]) continue;
    element.setAttribute(fix[0], fix[1]);
    changed = true;
  }
  return changed ? template.innerHTML : markup;
};

// Authored children as a failure view shows them, each element fixed (`fixFor`) and a
// declared shadow root's host inert, so none takes input the widget's recovery would
// replace, while the rest of its prose, links and fields stay readable, usable where
// they are links, and announced. The host itself takes no typing either (`SeatRoot`).
// A widget Leaf seats stands as it is: its own seat draws it, live, and answers for its
// own loading and failure.
const fixedSource = (nodes: readonly SourceNode[]): readonly SourceNode[] =>
  nodes.map((node) => (typeof node === "string" ? node : fixedElement(node)));
const fixedElement = (node: SourceElement): SourceElement => {
  if (!node.opaque && upgrades(node.tag)) return node;
  const fix = node.shadow
    ? (["inert", ""] as const)
    : fixFor(node.tag, node.attrs.contenteditable);
  const attrs = fix ? Object.freeze({ ...node.attrs, [fix[0]]: fix[1] }) : node.attrs;
  if (fix?.[0] === "inert") return sealed({ ...node, attrs });
  const markup = node.markup === undefined ? undefined : fixedMarkup(node.markup);
  const children = fixedSource(node.children);
  return attrs === node.attrs &&
    markup === node.markup &&
    children.every((child, i) => child === node.children[i])
    ? node
    : sealed({ ...node, attrs, markup, children: sealed(children) });
};

/** The view that stands in a widget's place while its module failed to load or its
 *  code threw: Leaf's `.lf-error` box beside the widget's authored children, so a
 *  failure never hides authored content. The authored children stay readable, and their
 *  links usable by pointer, keyboard and screen reader outside inert subtrees
 *  (`fixFor`); their fields and editable boxes take no input that the widget's recovery
 *  would replace. It reports the failure it shows to the seat (`WidgetPresentation`), as
 *  the loading view reports that it stands, so the seat counts the widget failed for
 *  exactly as long as this view stands. */
export const SeatFailure = Html.component({
  name: "leaf/SeatFailure",
  props: Schema.Struct({
    tag: Schema.String,
    attempt: Schema.Number,
    reason: Schema.Any,
    children: SourceNodes,
  }),
  model: FailureRef,
  message: Schema.Never,
  reads: {
    presentation: {
      provider: WidgetPresentation,
      report: (model) => ({ failed: model }),
    },
  },
}).make({
  init: ({ props }) =>
    Equal.byReferenceUnsafe({ attempt: props.attempt, reason: props.reason }),
  update: {},
  view: (h) =>
    contents(h, [
      ...drawSource(h, fixedSource(h.props.children)),
      renderFailureBox(h, {
        message: failureMessage(h.props.tag, h.props.reason),
        source: "",
      }),
    ]),
});
