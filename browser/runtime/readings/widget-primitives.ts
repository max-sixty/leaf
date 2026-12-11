/* Widget primitives shared by `effect-widget.ts` (the public widget API) and
   `host/widget-seat.ts` (Leaf's `Seat`). */
import {
  Cause,
  Command as UiCommand,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Schema,
  Stream,
  Subscription,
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

/** A `"presented"` hold carries the id of the `HoldPresentation` that reports it, so
 *  the seat gives each its own rendering hold and one producer's landing is never
 *  credited to the input that began another's. */
export const PresentationReport = Schema.Union([
  Schema.Literals(["mounted", "arrived", "loading"]),
  Schema.Struct({ presented: Schema.Number }),
]);
export type PresentationReport = typeof PresentationReport.Type;

/** The ids of the `HoldPresentation`s holding first drawing among `reports`. */
export const presentedHolds = (reports: readonly PresentationReport[]) =>
  reports.flatMap((report) => (typeof report === "object" ? [report.presented] : []));

/** Share provider mounted by `Seat` collecting live `"mounted"` status, the loading
 *  view's `"loading"`, and active `HoldPresentation` reports from the seated widget
 *  subtree. */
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
const EmittedEventRef = strictRef<{ readonly _tag: string }>(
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

const SeatedBoxEvent = UiSchema.TaggedEnum({
  Failed: { cause: Schema.Any },
});

const SeatedBoxProps = Schema.Struct({
  innerProps: Schema.Any,
  quietWords: Schema.String,
  authoredChildren: Schema.optional(SourceNodes),
});

const BoxMsg = UiSchema.TaggedEnum({
  Retried: {},
  Failed: { cause: Schema.Any },
  WidgetEmitted: { event: EmittedEventRef },
});

const BoxModel = Schema.Struct({
  attempt: Schema.Number,
  failedProps: Schema.Any,
  hasFailure: Schema.Boolean,
});

// Runs on the error fallback `.lf-error` element when a failed load or draw commits
// so `SeatRoot` drops `"mounted"` and records the failure.
export const FailedMount = Mount.make(
  "leaf/SeatFailed",
  { args: { cause: Schema.Any } },
  (_node: Element, { cause }) => Effect.succeed(BoxMsg.Failed({ cause })),
);

/** Leaf's declarative `.lf-error` view, shared by load, input, runtime, and `failSoft`
 *  failures on a `Seat`. */
export const renderFailureBox = <
  Msg,
  MountMsg extends Msg | Component.Noop = Component.Noop,
>(
  h: Html.H<Msg>,
  failure: FailureDetails,
  mount?: Mount.Issued<MountMsg, never, Element>,
) => {
  // The box takes no typing where the page around it is editable.
  const baseBox = h.div
    .class("lf-error")
    .attr("data-lf-gen", "1")
    .attr("role", "alert")
    .attr("contenteditable", "false");
  const errorBox = mount ? baseBox.onMount(mount) : baseBox;
  return errorBox.children(
    failure.message,
    failure.source ? h.pre.children(failure.source) : null,
  );
};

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

/** Render Leaf's uniform `.lf-error` box beside the widget's authored children so a
 *  load, input, or runtime failure never hides authored content. The authored children
 *  stay readable, and their links usable by pointer, keyboard and screen reader outside
 *  inert subtrees (`fixFor`); their fields and editable boxes take no input that the
 *  widget's recovery would replace. */
export const renderFailureWithAuthored = <
  Msg,
  MountMsg extends Msg | Component.Noop = Component.Noop,
>(
  h: Html.H<Msg>,
  tag: string,
  cause: unknown,
  authoredChildren: readonly SourceNode[] = [],
  mount?: Mount.Issued<MountMsg, never, Element>,
): never => {
  const reason = Cause.isCause(cause) ? Cause.squash(cause) : cause;
  return contents(h, [
    ...(drawSource(h, fixedSource(authoredChildren)) as unknown[]),
    renderFailureBox(h, { message: failureMessage(tag, reason), source: "" }, mount),
  ]);
};

const callMountedComponent = (
  Inner: Component.Mountable.Any,
  h: Html.H<typeof BoxMsg.Type>,
  key: string,
  props: unknown,
  tag: string,
  authoredChildren: readonly SourceNode[],
): never => {
  const invoke: (
    h: Html.H<typeof BoxMsg.Type>,
    options: {
      key: string;
      props: unknown;
      onEmit: (event: { readonly _tag: string }) => typeof BoxMsg.Type;
      fallback: (result: { cause?: unknown }) => unknown;
    },
  ) => never = Inner as never;
  return invoke(h, {
    key,
    props,
    onEmit: (event) => BoxMsg.WidgetEmitted({ event }),
    fallback: (result) =>
      renderFailureWithAuthored(
        h,
        tag,
        result.cause,
        authoredChildren,
        FailedMount({ cause: result.cause }),
      ),
  });
};

/** Draw a widget's `Component` directly inside `<tag>` (via `contents`, with no wrapper
 *  element) beside its optional provenance quiet span, emitting lifecycle events up to
 *  `SeatRoot`, dispatching widget events via `DispatchWidgetEvent`, and preserving
 *  authored children beside Leaf's error box if the inner component fails. Keeps `Inner`
 *  mounted while failed so its `fallback` draws the error box once (no second identical
 *  write on `<tag>`) and bumps its key only when `innerProps` changes to recover. */
export function wrapSeatedBox(tag: string, Inner: Component.Mountable.Any) {
  return Html.component({
    name: `${tag}:box`,
    props: SeatedBoxProps,
    model: BoxModel,
    message: BoxMsg,
    events: SeatedBoxEvent,
    reads: {
      presentation: {
        provider: WidgetPresentation,
        optional: true,
        report: (model) => (model.hasFailure ? null : ("mounted" as const)),
      },
    },
  }).make({
    init: ($) => $.set({ attempt: 0, failedProps: null, hasFailure: false }),
    update: {
      Retried: ($) =>
        $.set({
          attempt: $.model.attempt + 1,
          failedProps: null,
          hasFailure: false,
        }),
      Failed: ($, { cause }) => {
        const retry =
          $.model.hasFailure && !Equal.equals($.model.failedProps, $.props.innerProps);
        const attempt = retry ? $.model.attempt + 1 : $.model.attempt;
        return $.set({
          attempt,
          failedProps: $.props.innerProps,
          hasFailure: true,
        }).emit(SeatedBoxEvent.Failed({ cause }));
      },
      WidgetEmitted: ($, { event }) => $.run(DispatchWidgetEvent.make({ event })),
    },
    view: (h, model) => {
      const retry =
        model.hasFailure && !Equal.equals(model.failedProps, h.props.innerProps);
      const widgetKey = `widget:${retry ? model.attempt + 1 : model.attempt}`;
      return contents(h, [
        h.props.quietWords
          ? h.span
              .key("quiet")
              .class("lf-ui lf-quiet")
              .attr("data-lf-gen", "1")
              .children(h.props.quietWords)
          : null,
        callMountedComponent(
          Inner,
          h,
          widgetKey,
          h.props.innerProps,
          tag,
          h.props.authoredChildren ?? [],
        ),
      ]);
    },
    subscriptions: ({ props, model }) => [
      model.hasFailure && !Equal.equals(model.failedProps, props.innerProps)
        ? Subscription.make("leaf/SeatBoxRetry", [model.attempt], () =>
            Stream.make(BoxMsg.Retried()),
          )
        : null,
    ],
  });
}

export type SeatedBoxComponent = ReturnType<typeof wrapSeatedBox>;
