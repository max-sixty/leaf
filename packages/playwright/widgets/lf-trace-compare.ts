/* A comparison keeps its source chooser in place while each recording owns its
 * native timeline, playback and moments. Explicit bookmark keys pair results;
 * elapsed times and labels never establish correspondence. A chosen key also
 * reaches recordings whose data arrives later. Source switches share the image
 * inspection view and pause hidden recordings without moving their playheads.
 * Each direct authored child is one recording view: a trace or a wrapper holding
 * one, including its caption. The comparison holds the recording it shows by the
 * recording's id, which a recording must have, so a revision that keeps it drawn leaves
 * the reader on the recording they chose, or, where it took that one away, on the one
 * after it (lib/held-member.js). The chooser's measured height clears focus and
 * navigation in the views through a custom property the widget sets on its own
 * `<lf-trace-compare>`.
 *
 * Single-tree Effect UI architecture:
 * - Reads recording views directly from `props.children` (`SourceNode[]`) and draws
 *   them as children of its own `<lf-trace-compare>` via `drawSource` with
 *   `data-lf-view` and `hidden`.
 * - Synchronizes sibling `<lf-trace>` widgets purely through `TraceCompareShare`
 *   (no imperative element properties or DOM custom events). */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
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
import { radioGroup } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import { heldMember } from "/runtime/lib/held-member.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  ImageView,
  TraceCompareInspection,
  TraceComparePaired,
  TraceCompareReport,
  TraceCompareShare,
  TraceCompareState,
} from "./lf-trace.js";

const SKIP_VIEW_TAGS = new Set(["script", "style", "template"]);

const findTraceInSource = (node: SourceElement): SourceElement | null => {
  if (node.tag === "lf-trace") return node;
  if (node.tag === "template" || node.opaque) return null;
  for (const child of node.children) {
    if (typeof child === "string") continue;
    const found = findTraceInSource(child);
    if (found) return found;
  }
  return null;
};

const sourceContainsId = (node: SourceElement, targetId: string): boolean => {
  if (node.attrs.id === targetId) return true;
  if (node.tag === "template" || node.opaque) return false;
  for (const child of node.children)
    if (typeof child !== "string" && sourceContainsId(child, targetId)) return true;
  return false;
};

// A recording view: its recording's id, and the name the source chooser shows.
const Member = Schema.Struct({
  id: Schema.String,
  label: Schema.NullOr(Schema.String),
});
type Member = typeof Member.Type;

type ParsedViews = Readonly<{
  views: readonly SourceElement[];
  members: readonly Member[];
}>;

const Props = Schema.Struct(widgetProps);
type Props = typeof Props.Type;

const parsedCache = new WeakMap<readonly SourceNode[], ParsedViews>();
function viewsFromProps(props: Props): ParsedViews {
  const children = props.children ?? [];
  const hit = parsedCache.get(children);
  if (hit) return hit;
  const views: SourceElement[] = [];
  const members: Member[] = [];
  for (const child of children) {
    if (typeof child === "string" || SKIP_VIEW_TAGS.has(child.tag)) continue;
    const recording = findTraceInSource(child);
    if (!recording)
      throw new Error(
        "Each lf-trace-compare child must be an lf-trace or contain one; put shared introductory text outside the comparison.",
      );
    views.push(child);
    members.push({
      id: recording.attrs.id ?? "",
      label: recording.attrs.label ?? recording.attrs.source ?? null,
    });
  }
  const result = { views, members };
  parsedCache.set(children, result);
  return result;
}

// Where the recording `id` stands, or -1 where none does.
const indexOfRecording = (members: readonly Member[], id: string | null) =>
  id === null ? -1 : members.findIndex((member) => member.id === id);

// The view `activeView` names, else the first.
function initialSelectedOf(props: Props, parsed: ParsedViews): number {
  const active = props.activeView;
  const named = active
    ? parsed.views.findIndex((view) => sourceContainsId(view, active))
    : -1;
  return named >= 0 ? named : parsed.views.length > 0 ? 0 : -1;
}

const Message = UiSchema.TaggedEnum({
  ChoseSource: { index: Schema.Number },
  RevealedView: { index: Schema.Number },
  Revised: { before: Schema.Array(Schema.String) },
  ChoseMoment: { id: Schema.String, key: Schema.String },
  CollectedTraces: { reports: Schema.Array(TraceCompareReport) },
  MeasuredHeader: { height: Schema.Number },
});
type Msg = typeof Message.Type;

const ScopeMsg = UiSchema.TaggedEnum({
  ChoseMoment: { id: Schema.String, key: Schema.String },
  Collected: { reports: Schema.Array(TraceCompareReport) },
});

const TraceCompareScope = Html.component({
  name: "TraceCompare",
  props: TraceCompareState,
  model: Schema.Null,
  message: ScopeMsg,
  events: ScopeMsg,
  shares: {
    key: TraceCompareShare,
    schema: TraceCompareState,
    value: ({ props }) => ({
      activeId: props.activeId,
      paired: props.paired,
      inspection: props.inspection,
    }),
    receives: ["ChoseMoment"],
    collects: {
      schema: TraceCompareReport,
      onChange: (reports) => ScopeMsg.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    ChoseMoment: ($, { id, key }) => $.emit(ScopeMsg.ChoseMoment({ id, key })),
    Collected: ($, { reports }) => $.emit(ScopeMsg.Collected({ reports })),
  },
  parts: () => ({}),
});

// The comparison's own element, whose views Leaf's view store shows.
const ComparisonRoot = Renderer.ref<HTMLElement>("TraceComparison.root");

// Notifies Leaf's view store (`viewsOf(host).show`) and emits `lf-layout` after
// declarative visibility updates.
const ShowRecording = Command.make(
  "ShowComparedRecording",
  {
    args: {
      selected: Schema.Number,
      // The recording the comparison moved off, where the reader chose another.
      from: Schema.optional(Schema.Number),
      fromReveal: Schema.optional(Schema.Boolean),
    },
  },
  ({ selected, from, fromReveal }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(ComparisonRoot));
      if (!host) return Component.noop;
      const views = viewsOf(host).members;
      if (!fromReveal)
        yield* viewsOf(host).show(
          views[selected] ?? null,
          from === undefined ? null : (views[from] ?? null),
        );
      layoutChanged(host);
      return Component.noop;
    }),
);

// Each view a link reveals on the comparison's own element.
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
  (header: HTMLDivElement) =>
    Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          let paint = 0;
          let lastHeight = -1;
          const size = sizeObserver((entries) => {
            cancelRender(paint);
            // Clearance resizes the stage. Publish outside size delivery.
            paint = nextRender(() => {
              for (const entry of entries)
                for (const box of entry.borderBoxSize) {
                  const height = Math.round(box.blockSize * 64) / 64;
                  if (height !== lastHeight) {
                    lastHeight = height;
                    Queue.offerUnsafe(queue, Message.MeasuredHeader({ height }));
                  }
                }
            });
          });
          size.observe(header, { box: "border-box" });
          return () => {
            size.disconnect();
            cancelRender(paint);
          };
        }),
        (stop) => Effect.sync(stop),
      ),
    ),
);

const drawComparedView = (h: Html.H<Msg>, view: SourceElement, shown: boolean) =>
  drawSource(h, view, {
    attrs: {
      "data-lf-view": "",
      hidden: shown ? undefined : "",
    },
  });

export const TraceComparison = Html.component({
  name: "TraceComparison",
  props: Props,
  model: Schema.Struct({
    selected: Schema.NullOr(Schema.String),
    pairSeq: Schema.Number,
    paired: Schema.NullOr(TraceComparePaired),
    inspectionSeq: Schema.Number,
    inspection: Schema.NullOr(TraceCompareInspection),
    inspections: Schema.Record(Schema.String, Schema.NullOr(ImageView)),
    headHeight: Schema.NullOr(Schema.Number),
  }),
  message: Message,
}).make({
  init: ($) => {
    const parsed = viewsFromProps($.props);
    const selected = initialSelectedOf($.props, parsed);
    return $.set({
      selected: parsed.members[selected]?.id ?? null,
      pairSeq: 0,
      paired: null,
      inspectionSeq: 0,
      inspection: null,
      inspections: {},
      headHeight: null,
    }).run(ShowRecording.make({ selected }));
  },
  // A revision that keeps the comparison drawn may reorder or remove its views.
  onPropsChange: (props, previous) =>
    props.children === previous.children
      ? undefined
      : Message.Revised({
          before: viewsFromProps(previous).members.map(({ id }) => id),
        }),
  update: {
    Revised: ($, { before }) => {
      const ids = viewsFromProps($.props).members.map(({ id }) => id);
      const selected = heldMember($.model.selected, before, ids);
      if (selected === $.model.selected) return $;
      const at = selected === null ? -1 : ids.indexOf(selected);
      const shown = $.evolve({ selected });
      return at >= 0 ? shown.run(ShowRecording.make({ selected: at })) : shown;
    },
    ChoseSource: ($, { index }) => {
      const { members } = viewsFromProps($.props);
      const next = members[index];
      const shown = indexOfRecording(members, $.model.selected);
      if (!next || index === shown) return $;
      const previous = members[shown];
      const nextSeq = $.model.inspectionSeq + 1;
      const transfer =
        previous && next.id
          ? {
              inspectionSeq: nextSeq,
              inspection: {
                targetId: next.id,
                view: $.model.inspections[previous.id] ?? null,
                seq: nextSeq,
              },
            }
          : {};
      return $.evolve({ selected: next.id, ...transfer }).run(
        ShowRecording.make({ selected: index, ...(shown >= 0 && { from: shown }) }),
      );
    },
    RevealedView: ($, { index }) => {
      const { members } = viewsFromProps($.props);
      const view = members[index];
      if (!view || index === indexOfRecording(members, $.model.selected)) return $;
      return $.evolve({ selected: view.id }).run(
        ShowRecording.make({ selected: index, fromReveal: true }),
      );
    },
    ChoseMoment: ($, { id, key }) => {
      const seq = $.model.pairSeq + 1;
      return $.evolve({
        pairSeq: seq,
        paired: { sourceId: id, key, seq },
      });
    },
    CollectedTraces: ($, { reports }) => {
      const inspections: Record<string, typeof ImageView.Type | null> = {};
      for (const report of reports) {
        if (report.id) inspections[report.id] = report.inspectionView;
      }
      return $.evolve({ inspections });
    },
    MeasuredHeader: ($, { height }) => $.evolve({ headHeight: height }),
  },
  view: (h, { selected: key, paired, inspection, headHeight }) => {
    const { views, members } = viewsFromProps(h.props);
    const exhibit = Boolean(h.props.exhibit);
    const selected = indexOfRecording(members, key);
    const activeId = members[selected]?.id ?? null;
    return drawRoot(h, (root) =>
      root
        .ref(ComparisonRoot)
        .style({
          "--lf-trace-compare-head-h": headHeight !== null && layoutPx(headHeight),
        })
        .onMount(FollowViews({}))
        .children(
          h.div
            .class("lf-trace-compare-controls")
            .attr("data-lf-gen", "1")
            .onMount(MeasureHeader({}))
            .children(
              radioGroup(h, {
                className: "lf-trace-sources",
                label: "Recording",
                items: members,
                optionClass: "lf-trace-source",
                value: ({ id }) => id,
                checked: (_member, index) => index === selected,
                disabled: exhibit,
                onPick: (_member, index) => Message.ChoseSource({ index }),
                render: (button, { label }) => button.children(label),
              }),
            ),
          views.length
            ? TraceCompareScope(h, {
                props: { activeId, paired, inspection },
                onEmit: {
                  ChoseMoment: ({ id, key }) => Message.ChoseMoment({ id, key }),
                  Collected: ({ reports }) => Message.CollectedTraces({ reports }),
                },
                view: () =>
                  contents(
                    h,
                    views.map((view, index) =>
                      drawComparedView(h, view, index === selected),
                    ),
                  ),
              })
            : null,
        ),
    );
  },
});

export default defineWidget("lf-trace-compare", TraceComparison);
