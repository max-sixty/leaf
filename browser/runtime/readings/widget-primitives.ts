/* Portable widget primitives shared by `effect-widget.ts` (public API + plain-page
   wrapper) and `host/widget-seat.ts` (Leaf page `Seat`).

   Stays 100% portable (imports nothing that reads `window.lfStorage` or Leaf-only
   delivery/records state) so plain HTML pages importing `/runtime/effect-widget.js`
   never pull in Leaf's page runtime. */
import {
  Atom,
  Cause,
  Command as UiCommand,
  Component,
  Effect,
  Html,
  type Mount,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { invalidate, invalidation } from "../base/state-atom.js";
import { afterCommit, contents, strictRef } from "../lib/effect-helpers.js";
import { describeFailure } from "../lib/exception.js";
import { drawSource, SourceNodes, type SourceNode } from "./authored-tree.js";

const OutputReported = UiSchema.TaggedEnum({
  Reported: { reports: Schema.Array(Schema.Any) },
});

/** Share owner mounted by each widget's `Seat`. A widget with declared `outputs` reports
 *  its current values through `reads: { output: { owner: WidgetOutput, optional: true,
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

/** Share owner mounted around each rendered authored message body so multiple mounted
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

export class PresentationHost extends UiCommand.Service<PresentationHost>()(
  "leaf/PresentationHost",
  { args: { complete: Schema.Any } },
) {}

const FnRef = strictRef<(() => void) | undefined>(
  (v): v is (() => void) | undefined => v === undefined || typeof v === "function",
);
const FailureFnRef = strictRef<((cause: unknown) => void) | undefined>(
  (v): v is ((cause: unknown) => void) | undefined =>
    v === undefined || typeof v === "function",
);
const EmitFnRef = strictRef<((event: { readonly _tag: string }) => void) | undefined>(
  (v): v is ((event: { readonly _tag: string }) => void) | undefined =>
    v === undefined || typeof v === "function",
);

const RenderAuthoredFnRef = strictRef<
  ((h: Html.H<any>) => readonly unknown[]) | undefined
>(
  (v): v is ((h: Html.H<any>) => readonly unknown[]) | undefined =>
    v === undefined || typeof v === "function",
);

const SeatedBoxProps = Schema.Struct({
  innerProps: Schema.Any,
  quietWords: Schema.String,
  authoredChildren: Schema.optional(SourceNodes),
  renderAuthored: Schema.optional(RenderAuthoredFnRef),
  commitSeq: Schema.optional(Schema.Number),
  onSettled: Schema.optional(FnRef),
  onFailure: Schema.optional(FailureFnRef),
  onEmit: Schema.optional(EmitFnRef),
});

const BoxMsg = UiSchema.TaggedEnum({
  Failed: { cause: Schema.Any },
});

const BoxModel = Schema.Struct({
  attempt: Schema.Number,
  failedProps: Schema.Any,
  hasFailure: Schema.Boolean,
});

/** Render Leaf's uniform `.lf-error` box beside the widget's authored children so a
 *  load, input, or runtime failure never hides authored content. */
export const renderFailureWithAuthored = <Msg>(
  h: Html.H<Msg>,
  tag: string,
  cause: unknown,
  authoredChildren: readonly SourceNode[] = [],
  mount?: Mount.Issued<Msg, never, Element>,
  renderAuthored?: (h: Html.H<Msg>) => readonly unknown[],
): never => {
  const reason = Cause.isCause(cause) ? Cause.squash(cause) : cause;
  const baseBox = h.div
    .class("lf-error")
    .attr("data-lf-gen", "1")
    .attr("role", "alert");
  const errorBox = mount ? baseBox.onMount(mount) : baseBox;
  return contents(h, [
    ...(renderAuthored
      ? renderAuthored(h)
      : (drawSource(h, authoredChildren) as unknown[])),
    errorBox.children(`<${tag}> failed: ${describeFailure(reason)}`),
  ]);
};

const callMountedComponent = (
  Inner: Component.Mountable.Any,
  h: Html.H<typeof BoxMsg.Type>,
  key: string,
  props: unknown,
  tag: string,
  authoredChildren: readonly SourceNode[],
  onEmit?: (event: { readonly _tag: string }) => void,
  renderAuthored?: (h: Html.H<typeof BoxMsg.Type>) => readonly unknown[],
): never => {
  const invoke: (
    h: Html.H<typeof BoxMsg.Type>,
    options: {
      key: string;
      props: unknown;
      onEmit?: (event: { readonly _tag: string }) => undefined;
      onFailure: (failure: { cause: unknown }) => typeof BoxMsg.Type;
      fallback: (result: { cause?: unknown }) => unknown;
    },
  ) => never = Inner as never;
  return invoke(h, {
    key,
    props,
    ...(onEmit && {
      onEmit: (event) => {
        onEmit(event);
        return undefined;
      },
    }),
    onFailure: (failure) => BoxMsg.Failed({ cause: failure.cause }),
    fallback: (result) =>
      renderFailureWithAuthored(
        h,
        tag,
        result.cause,
        authoredChildren,
        undefined,
        renderAuthored,
      ),
  });
};

/** Draw a widget's `Component` directly inside `<tag>` (via `contents`, with no wrapper
 *  element) beside its optional provenance quiet span, firing `onSettled` via subscription
 *  strictly after each DOM commit and preserving authored children beside Leaf's error box
 *  if the inner component fails. Keeps `Inner` mounted while failed so its `fallback` draws
 *  the error box once (no second identical write on `<tag>`) and bumps its key only when
 *  `innerProps` changes to recover. */
export function wrapSeatedBox(tag: string, Inner: Component.Mountable.Any) {
  return Html.component({
    name: `${tag}:box`,
    props: SeatedBoxProps,
    model: BoxModel,
    message: BoxMsg,
  }).make({
    init: () => ({ attempt: 0, failedProps: null, hasFailure: false }),
    update: {
      Failed: ($, { cause }) => {
        $.props.onFailure?.(cause);
        const attempt =
          $.model.hasFailure && $.model.failedProps !== $.props.innerProps
            ? $.model.attempt + 1
            : $.model.attempt;
        return { attempt, failedProps: $.props.innerProps, hasFailure: true };
      },
    },
    view: (h, model) => {
      const retry = model.hasFailure && model.failedProps !== h.props.innerProps;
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
          h.props.onEmit,
          h.props.renderAuthored,
        ),
      ]);
    },
    subscriptions: ({ props, model }) => [
      !(model.hasFailure && model.failedProps === props.innerProps) && props.onSettled
        ? Subscription.make("leaf/SeatSettled", [props.commitSeq ?? 0], () =>
            Stream.fromEffect(
              Effect.andThen(
                afterCommit,
                Effect.sync(() => {
                  props.onSettled?.();
                }),
              ),
            ).pipe(Stream.drain),
          )
        : null,
    ],
  });
}

const metaVersions = Atom.family((_tag: string) => invalidation());
export const metaVersion = (tag: string) => metaVersions(tag);
export const invalidateMetaVersion = (tag: string) => invalidate(metaVersions(tag));

export {
  committedFor,
  registerCommitted,
  unregisterCommitted,
} from "../base/view-reveals.js";
