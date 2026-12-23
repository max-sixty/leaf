/* A comparison shows one of its recordings at a time. Each direct child is a recording
 * view, an `lf-trace` or a wrapper holding one, whose recording must have an id. The
 * recordings share the image's view, and a moment chosen in one is found in the others
 * by its bookmark key alone. A hidden recording keeps its playhead. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  type SourceElement,
  type SourceNode,
  viewsOf,
  widgetProps,
} from "/runtime/effect-widget.js";
import { offerAttributes, radioGroup } from "/runtime/lib/controls.js";
import { contents, listenEvents } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { heldMember } from "/runtime/lib/held-member.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  TraceCompareReport,
  TraceCompareShare,
  TraceCompareState,
} from "./lf-trace.js";

const under = (node: SourceElement): readonly SourceElement[] => [
  node,
  ...(node.tag === "template" || node.opaque
    ? []
    : node.children.flatMap((child) =>
        typeof child === "string" ? [] : under(child),
      )),
];
type View = {
  readonly source: SourceElement;
  readonly ids: readonly (string | undefined)[];
  readonly id: string;
  readonly label: string | null;
};
const read = new WeakMap<readonly SourceNode[], readonly View[]>();
function recordingViews(children: readonly SourceNode[] = []) {
  let views = read.get(children);
  if (!views) {
    views = children
      .filter((child) => typeof child !== "string")
      .filter(({ view }) => view)
      .map((source) => {
        const nodes = under(source);
        const attrs = nodes.find(({ tag }) => tag === "lf-trace")?.attrs;
        if (!attrs)
          throw new Error(
            "Each lf-trace-compare child must be an lf-trace or contain one; put shared introductory text outside the comparison.",
          );
        return {
          source,
          ids: nodes.map((node) => node.attrs.id),
          id: attrs.id ?? "",
          label: attrs.label ?? attrs.source ?? null,
        };
      });
    read.set(children, views);
  }
  return views;
}

const Message = UiSchema.TaggedEnum({
  ChoseSource: { id: Schema.String },
  RevealedView: { index: Schema.Number },
  Revised: { before: Schema.Array(Schema.String) },
  ChoseMoment: { id: Schema.String, key: Schema.String },
  CollectedTraces: { reports: Schema.Array(TraceCompareReport) },
  MeasuredHeader: { height: Schema.Number },
});
type Msg = typeof Message.Type;

const ScopeMessage = UiSchema.TaggedEnum({
  ChoseMoment: { id: Schema.String, key: Schema.String },
  Collected: { reports: Schema.Array(TraceCompareReport) },
});
const TraceCompareScope = Html.component({
  name: "TraceCompare",
  props: TraceCompareState,
  model: Schema.Null,
  message: ScopeMessage,
  events: ScopeMessage,
  shares: {
    key: TraceCompareShare,
    schema: TraceCompareState,
    value: ({ props }) => props,
    receives: ["ChoseMoment"],
    collects: {
      schema: TraceCompareReport,
      onChange: (reports) => ScopeMessage.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    ChoseMoment: ($, message) => $.emit(message),
    Collected: ($, message) => $.emit(message),
  },
  parts: () => ({}),
});

const ComparisonRoot = Renderer.ref<HTMLElement>("TraceComparison.root");
const ShowRecording = Command.make(
  "ShowComparedRecording",
  { args: { index: Schema.Number, revealed: Schema.Boolean } },
  ({ index, revealed }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(ComparisonRoot));
      if (!host) return Component.noop;
      const views = viewsOf(host);
      if (!revealed) yield* views.show(views.members[index] ?? null);
      layoutChanged(host);
      return Component.noop;
    }),
);
const FollowViews = Mount.makeStream("FollowComparedViews", {}, (host: HTMLElement) => {
  const views = viewsOf(host);
  return views.reveals.pipe(
    Stream.map((view) => Message.RevealedView({ index: views.members.indexOf(view) })),
  );
});
// The chooser's height, which the views' sticky tops clear.
const MeasureHeader = Mount.makeStream(
  "MeasureComparisonHeader",
  {},
  (header: HTMLElement) =>
    listenEvents<Msg>((send) => {
      const size = sizeObserver(() => {
        const { height } = header.getBoundingClientRect();
        send(Message.MeasuredHeader({ height }));
      });
      size.observe(header, { box: "border-box" });
      return () => size.disconnect();
    }),
);

export const TraceComparison = Html.component({
  name: "TraceComparison",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    selected: Schema.NullOr(Schema.String),
    paired: TraceCompareState.fields.paired,
    reports: Schema.Array(TraceCompareReport),
    headHeight: Schema.NullOr(Schema.Number),
  }),
  message: Message,
}).make({
  init: ($) => {
    const { activeView, children } = $.props;
    const views = recordingViews(children);
    const named = activeView
      ? views.findIndex(({ ids }) => ids.includes(activeView))
      : 0;
    const index = Math.max(0, named);
    return $.set({
      selected: views[index]?.id ?? null,
      paired: null,
      reports: [],
      headHeight: null,
    }).run(ShowRecording.make({ index, revealed: false }));
  },
  onPropsChange: (props, previous) =>
    props.children === previous.children
      ? undefined
      : Message.Revised({
          before: recordingViews(previous.children).map(({ id }) => id),
        }),
  update: {
    Revised: ($, { before }) => {
      const ids = recordingViews($.props.children).map(({ id }) => id);
      const selected = heldMember($.model.selected, before, ids);
      if (selected === $.model.selected) return $;
      const index = ids.indexOf(selected ?? "");
      return $.evolve({ selected }).run(ShowRecording.make({ index, revealed: false }));
    },
    ChoseSource: ($, { id }) => {
      if (id === $.model.selected) return $;
      const index = recordingViews($.props.children).findIndex(
        (view) => view.id === id,
      );
      return $.evolve({ selected: id }).run(
        ShowRecording.make({ index, revealed: false }),
      );
    },
    RevealedView: ($, { index }) => {
      const id = recordingViews($.props.children)[index]?.id;
      return id === undefined || id === $.model.selected
        ? $
        : $.evolve({ selected: id }).run(ShowRecording.make({ index, revealed: true }));
    },
    ChoseMoment: ($, { id, key }) =>
      $.evolve({
        paired: { sourceId: id, key, seq: ($.model.paired?.seq ?? 0) + 1 },
      }),
    CollectedTraces: ($, { reports }) => $.evolve({ reports }),
    MeasuredHeader: ($, { height }) => $.evolve({ headHeight: height }),
  },
  view: (h, { selected, paired, reports, headHeight }) => {
    const views = recordingViews(h.props.children);
    return drawRoot(h, (root) =>
      root
        .ref(ComparisonRoot)
        .style({
          "--lf-trace-compare-head-h": headHeight !== null && layoutPx(headHeight),
        })
        .onMount(FollowViews({}))
        .children(
          h.div
            .attrs(offerAttributes("div", "lf-trace-compare-controls"))
            .onMount(MeasureHeader({}))
            .children(
              radioGroup(h, {
                className: "lf-trace-sources",
                label: "Recording",
                items: views,
                optionClass: "lf-trace-source",
                value: ({ id }) => id,
                checked: ({ id }) => id === selected,
                disabled: Boolean(h.props.exhibit),
                onPick: ({ id }) => Message.ChoseSource({ id }),
                render: (button, { label }) => button.children(label),
              }),
            ),
          views.length
            ? TraceCompareScope(h, {
                props: {
                  activeId: selected,
                  view: reports.find(({ id }) => id === selected)?.view ?? null,
                  paired,
                },
                onEmit: {
                  ChoseMoment: Message.ChoseMoment,
                  Collected: Message.CollectedTraces,
                },
                view: () =>
                  contents(
                    h,
                    views.map(({ source, id }) =>
                      drawSource(h, source, {
                        attrs: {
                          "data-lf-view": "",
                          hidden: id === selected ? undefined : "",
                        },
                      }),
                    ),
                  ),
              })
            : null,
        ),
    );
  },
});

export default defineWidget("lf-trace-compare", TraceComparison);
