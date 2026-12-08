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
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { invalidate, invalidation } from "../base/state-atom.js";
import { strictRef } from "../lib/effect-helpers.js";
import { describeFailure } from "../lib/exception.js";
import { Contents, drawNodes, SourceNodes, type SourceNode } from "./authored-tree.js";

export const FRAME_CLAIMS: Readonly<Record<string, string>> = {
  display: "contents",
  "--lf-full-height": "inherit",
  "--lf-block-frame": "inherit",
  "--lf-frame-start": "inherit",
  "--lf-frame-end": "inherit",
  "--lf-holds-edge": "inherit",
};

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

const SeatedBoxProps = Schema.Struct({
  innerProps: Schema.Any,
  quietWords: Schema.String,
  flow: Schema.optional(Schema.Boolean),
  authoredChildren: Schema.optional(SourceNodes),
  commitSeq: Schema.optional(Schema.Number),
  onSettled: Schema.optional(FnRef),
  onFailure: Schema.optional(FailureFnRef),
  onEmit: Schema.optional(EmitFnRef),
});

const BoxMsg = UiSchema.TaggedEnum({
  Failed: { cause: Schema.Any },
});

const BoxModel = Schema.Struct({
  failed: Schema.NullOr(
    Schema.Struct({
      cause: Schema.Any,
      innerProps: Schema.Any,
    }),
  ),
});

/** Render Leaf's uniform `.lf-error` box beside the widget's authored children so a
 *  load, input, or runtime failure never hides authored content. */
export const renderFailureWithAuthored = <Msg>(
  h: Html.H<Msg>,
  tag: string,
  cause: unknown,
  authoredChildren: readonly SourceNode[] = [],
  mount?: Mount.Issued<Msg, never, Element>,
): never => {
  const reason = Cause.isCause(cause) ? Cause.squash(cause) : cause;
  const baseBox = h.div
    .class("lf-error")
    .attr("data-lf-gen", "1")
    .attr("role", "alert");
  const errorBox = mount ? baseBox.onMount(mount) : baseBox;
  return Contents(h as never, {
    slots: {
      content: [
        ...(drawNodes(h, authoredChildren) as unknown[]),
        errorBox.children(`<${tag}> failed: ${describeFailure(reason)}`),
      ] as never,
    },
  }) as never;
};

// Mount attached inside `wrapSeatedBox` so `Seat` runs post-commit focus restoration,
// `lf-layout`, presentation acknowledgement, and readiness settlement strictly AFTER the
// resolved widget's DOM patch has committed (never during `Initial` fallback or atom reads).
const SettledMount = Mount.make(
  "leaf/SeatSettled",
  {
    args: {
      onSettled: FnRef,
      commitSeq: Schema.Number,
    },
  },
  (_node: Element, _initial, changes) =>
    Stream.runForEach(changes, ({ onSettled }) =>
      Effect.sync(() => {
        onSettled?.();
      }),
    ).pipe(Effect.as(Component.noop)),
);

const callMountedComponent = (
  Inner: Component.Mountable.Any,
  h: Html.H<typeof BoxMsg.Type>,
  props: unknown,
  tag: string,
  authoredChildren: readonly SourceNode[],
  onEmit?: (event: { readonly _tag: string }) => void,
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
    key: "widget",
    props,
    ...(onEmit && {
      onEmit: (event) => {
        onEmit(event);
        return undefined;
      },
    }),
    onFailure: (failure) => BoxMsg.Failed({ cause: failure.cause }),
    fallback: (result) =>
      renderFailureWithAuthored(h, tag, result.cause, authoredChildren),
  });
};

/** Wrap a widget's `Component` in `<div data-lf-gen="1" data-lf-seat style="display: contents; ...">`
 *  beside its provenance quiet span, firing `onSettled` strictly after each commit and
 *  preserving authored children directly beside Leaf's error box if the inner component fails. */
export function wrapSeatedBox(tag: string, Inner: Component.Mountable.Any) {
  return Html.component({
    name: `${tag}:box`,
    props: SeatedBoxProps,
    model: BoxModel,
    message: BoxMsg,
  }).make({
    init: () => ({ failed: null }),
    update: {
      Failed: ($, { cause }) => {
        $.props.onFailure?.(cause);
        return { failed: { cause, innerProps: $.props.innerProps } };
      },
    },
    view: (h, model) => {
      if (model.failed && model.failed.innerProps === h.props.innerProps) {
        return renderFailureWithAuthored(
          h,
          tag,
          model.failed.cause,
          h.props.authoredChildren ?? [],
        );
      }
      return h.span
        .attr("data-lf-gen", "1")
        .attr("data-lf-seat", "")
        .attr("data-lf-flow", h.props.flow ? "" : undefined)
        .style(FRAME_CLAIMS)
        .onMount(
          SettledMount({
            onSettled: h.props.onSettled,
            commitSeq: h.props.commitSeq ?? 0,
          }),
        )
        .children(
          h.props.quietWords
            ? h.span
                .class("lf-ui lf-quiet")
                .attr("data-lf-gen", "1")
                .children(h.props.quietWords)
            : null,
          callMountedComponent(
            Inner,
            h,
            h.props.innerProps,
            tag,
            h.props.authoredChildren ?? [],
            h.props.onEmit,
          ),
        );
    },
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
