/* Widget primitives shared by `leaf.ts` (the public runtime API) and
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
} from "/vendor/effect.js";
import { type RenderedOccurrence, MESSAGE_DRAWING } from "../base/ui-marks.js";
import { objectRef, strictRef } from "../lib/effect-helpers.js";
import type { View } from "effect/ui";
import { failureView, reportFailure } from "../lib/failure.js";
import { NOT_LIVE } from "../shared/copied-controls.js";
import type { SourceElement } from "../state/page-source.js";
import type { WidgetState } from "../../types/domain.js";
import { SourceNodes, withSource } from "./authored-tree.js";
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

/** What a seated widget's internal subtree reports to its `WidgetHost`: what the host's
 *  reading held as its place last drew (`drew`, a `DerivedExternal` of
 *  host/widget-host.ts), what it drew in the last draw the host knew to have committed
 *  (`committed`), `"root"` while `renderHost`'s element stands mounted (`RootStands`),
 *  `"loading"` while the loading view stands in the widget's place, and the `failed`
 *  failure while the failure view stands there. */
export const PresentationReport = Schema.Union([
  Schema.Literals(["loading", "root"]),
  Schema.Struct({ drew: Schema.Any }),
  Schema.Struct({ committed: Schema.Any }),
  Schema.Struct({ failed: FailureRef }),
]);
export type PresentationReport = typeof PresentationReport.Type;

/** The failure the failure view stands for, where one stands in the widget's place. */
export const failureIn = (reports: readonly PresentationReport[]) =>
  reports.find(
    (report): report is { readonly failed: Failure } =>
      typeof report === "object" && "failed" in report,
  )?.failed;

/** Share provider mounted by `WidgetHost` collecting what its internal host views report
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

/** A travel request asking a widget to draw the place `key` names (`LeafAsk`). */
const LeafShow = Schema.TaggedStruct("Show", {
  id: Schema.Number,
  key: Schema.String,
});

/** An HTML `commandfor` invoker command dispatched on the widget's `<tag>` (`LeafAsk`). */
const LeafInvoke = Schema.TaggedStruct("Invoke", {
  id: Schema.Number,
  command: Schema.String,
  value: Schema.String,
  label: Schema.String,
});
export type LeafInvoke = typeof LeafInvoke.Type;

/** What a widget's `WidgetHost` asks of the widget through the `Leaf` share: a travel reveal
 *  (`Show`), an HTML `commandfor` invocation (`Invoke`), or `null` at rest. */
export const LeafAsk = Schema.NullOr(Schema.Union([LeafShow, LeafInvoke]));
export type LeafAsk = typeof LeafAsk.Type;

/** What a widget reports back to settle a `LeafShow` trip (`id`, and the address `at` it
 *  drew the place under, or `null` where it has no such place). */
const LeafAnswer = Schema.Struct({
  id: Schema.Number,
  at: Schema.NullOr(Schema.String),
});

/** What a widget or its `Tell` / `withKeys` children report upward to its `WidgetHost`
 *  through the `Leaf` share: declared `outputs`, a reveal answer (`shown`), a `busy`
 *  hold id, a `failure` shown beside the drawing, or a host `keyScope` name. */
export const LeafReport = Schema.Struct({
  outputs: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  shown: Schema.optional(Schema.NullOr(LeafAnswer)),
  busy: Schema.optional(Schema.String),
  failure: Schema.optional(Schema.NullOr(FailureBeside)),
  keyScope: Schema.optional(Schema.String),
});
export type LeafReport = typeof LeafReport.Type;

/** The shared key between each widget and its `WidgetHost`: downward it delivers the
 *  host's current request (`LeafAsk`), and upward it collects `LeafReport` values from
 *  the widget and any `Tell` or `withKeys` children it draws. */
export const Leaf = Component.sharedKey({
  name: "leaf/Leaf",
  schema: LeafAsk,
  reports: LeafReport,
});

/** What Leaf computes once for a widget's own `<tag>`, which the widget, its loading
 *  view and its failure view each draw (`renderHost`): the element's attributes (the
 *  author's and their inline style, recorded values and Leaf's marks), the Source it
 *  was drawn from with the data the widget draws from and its `standIn`, the
 *  provenance a listener hears before the drawing, a failure that stands beside the
 *  drawing, and whether the widget asks an export's reader something they can't answer. */
export type WidgetRoot = Readonly<{
  attrs: Readonly<Record<string, string>>;
  source: SourceElement;
  widget: NonNullable<RenderedOccurrence["widget"]>;
  quiet: string;
  failure: FailureBeside | null;
  notLive: boolean;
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

/** What an exported page says where it can't take what the reader would do. */
const notLive = <Msg>(h: Html.H<Msg>) =>
  h.p
    .key("lf-not-live")
    .class("lf-ui lf-not-live")
    .attr("data-lf-gen", "1")
    .children(NOT_LIVE);

/** Draws a widget's own `<tag>` from what Leaf computes for it (`WidgetRoot`, the
 *  `root` prop): `view` gets the element with Leaf's attributes and the provenance a
 *  listener hears first, and adds the widget's own attributes, class, style, handlers,
 *  Mount and children. The author's inline style stands after the widget's own, so a
 *  declaration the author wrote wins; a failure the widget states stands in a box after
 *  what `view` draws; and an element its attributes make a reading region's body or
 *  bound holds that region (readings/reading-regions.js, `ReadingRegions`).
 *
 *  In an exported page, an open question ends in a note that the page isn't live. A
 *  widget whose send stands elsewhere takes the note from `placeNote`, `view`'s second
 *  argument, called as `view` runs, and draws it there; it is null where there is no
 *  such question. A component drawn with no `root`, as a story draws one, draws a `div`. */
export const renderHost = <Msg, B extends Html.Element<Msg, any, any, any, any>>(
  h: Html.H<Msg>,
  view: (
    root: Html.Element<Msg, never, Html.Events, HTMLElement>,
    placeNote: () => ReturnType<typeof notLive<Msg>> | null,
  ) => B,
) => {
  const root = (h.props as { readonly root?: WidgetRoot } | undefined)?.root;
  // Both branches carry what the drawing requires to the widget's own requirements.
  if (!root) return view(h.div as never, () => null);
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
  let note = root.notLive ? notLive(h) : null;
  // The widget's view runs in the widget's own view, so what it throws fails the
  // widget; only the region's part is applied in `ReadingRegions`'s.
  let drawn: Html.Element<Msg, View.Requirements<B>, any, any, any> = view(
    element.children(RootStands(h, { key: "lf-root" }), quiet),
    () => {
      const placed = note;
      note = null;
      return placed;
    },
  );
  if (!(drawn instanceof Html.Element))
    throw new TypeError(
      "leaf: renderHost's callback returns the root it is given, such as" +
        " root.children(withKeys(…)), not what stands in it",
    );
  const own = drawn.elementAttrs.style;
  if (authoredStyle !== undefined)
    drawn = drawn.attr("style", own ? `${own};${authoredStyle}` : authoredStyle);
  if (note) drawn = drawn.children(note);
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

const isWidgetState = (value: unknown): value is WidgetState =>
  value !== null && typeof value === "object";

/** Base props every widget component receives from `WidgetHost`: `root` is what Leaf
 *  computes for the widget's own `<tag>`, which its view draws with `renderHost`. */
export const widgetProps = {
  id: Schema.optional(Schema.String),
  attrs: objectRef<Readonly<Record<string, string>>>(),
  children: Schema.optional(SourceNodes),
  state: Schema.optional(strictRef<WidgetState>(isWidgetState)),
  // Whether the user can't act on the widget, as where a page quotes it, or in an
  // exported page if the widget has `verbs`.
  readonly: Schema.optional(Schema.Boolean),
  // Whether the page is an exported one. Nothing there is recorded or sent, and what the
  // widget does by itself, such as trying a setting, still works.
  exported: Schema.optional(Schema.Boolean),
  surface: Schema.optional(Schema.Literals(["page", "message"])),
  scope: Schema.optional(Schema.String),
  activeView: Schema.optional(Schema.NullOr(Schema.String)),
  root: Schema.optional(WidgetRootRef),
};
