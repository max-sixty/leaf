/* Compiled from widget-primitives.ts by build/typescript.mjs; edit that file. */ /* Widget primitives shared by `effect-widget.ts` (the public widget API) and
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
import { failureMessage,                     } from "../lib/failure.js";
import { drawSource, SourceNodes } from "./authored-tree.js";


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

export const PresentationReport = Schema.Literals(["mounted", "presented", "arrived"]);


/** Share provider mounted by `Seat` collecting live `"mounted"` status and active
 *  `HoldPresentation` reports from the seated widget subtree. */
export const WidgetPresentation = Html.component({
  name: "leaf/WidgetPresentation",
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    schema: Schema.Array(PresentationReport),
    value: ({ collected }) =>
      collected.filter((report)                               => report !== null),
    collects: { schema: Schema.NullOr(PresentationReport) },
  },
}).make({
  init: () => null,
  update: {},
  parts: () => ({}),
});

/** Strict-reference schema preserving the full object of an emitted widget event. */
const EmittedEventRef = strictRef                           (
  (v)                                 =>
    typeof v === "object" &&
    v !== null &&
    typeof (v                      )._tag === "string",
);

// An event a widget sent with `$.emit`: a bubbling, composed CustomEvent named for its
// `_tag` in lower case, with the event as `detail`, as Effect UI's `defineElement` sends.
export class DispatchWidgetEvent extends UiCommand.Service                     ()(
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
  (_node         , { cause }) => Effect.succeed(BoxMsg.Failed({ cause })),
);

/** Leaf's declarative `.lf-error` view, shared by load, input, runtime, and `failSoft`
 *  failures on a `Seat`. */
export const renderFailureBox =


 (
  h             ,
  failure                ,
  mount                                         ,
) => {
  const baseBox = h.div
    .class("lf-error")
    .attr("data-lf-gen", "1")
    .attr("role", "alert");
  const errorBox = mount ? baseBox.onMount(mount) : baseBox;
  return errorBox.children(
    failure.message,
    failure.source ? h.pre.children(failure.source) : null,
  );
};

/** Render Leaf's uniform `.lf-error` box beside the widget's authored children so a
 *  load, input, or runtime failure never hides authored content. */
export const renderFailureWithAuthored =


 (
  h             ,
  tag        ,
  cause         ,
  authoredChildren                        = [],
  mount                                         ,
)        => {
  const reason = Cause.isCause(cause) ? Cause.squash(cause) : cause;
  return contents(h, [
    ...(drawSource(h, authoredChildren)             ),
    renderFailureBox(h, { message: failureMessage(tag, reason), source: "" }, mount),
  ]);
};

const callMountedComponent = (
  Inner                         ,
  h                            ,
  key        ,
  props         ,
  tag        ,
  authoredChildren                       ,
)        => {
  const invoke







             = Inner         ;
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
export function wrapSeatedBox(tag        , Inner                         ) {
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
        report: (model) => (model.hasFailure ? null : ("mounted"         )),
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
