/* A comparison keeps its source chooser in place while each recording owns its
 * native timeline, playback and moments. Explicit bookmark keys pair results;
 * elapsed times and labels never establish correspondence. A chosen key also
 * reaches recordings whose data arrives later. Source switches share the image
 * inspection view and pause hidden recordings without moving their playheads.
 * Each direct authored child is one recording view: a trace or a wrapper holding
 * one, including its caption. The chooser's measured height clears focus and
 * navigation in the views via an inner custom property.
 *
 * Single-tree Effect UI architecture:
 * - Reads recording views directly from `props.children` (`SourceNode[]`) and draws
 *   them declaratively inside `<div class="lf-trace-compare-views" data-lf-authored>`
 *   with `data-lf-view`, `hidden`, and `aria-label` on each `<lf-trace>`.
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
  drawSource,
  viewsOf,
  widgetProps,
  type SourceElement,
  type SourceNode,
} from "/runtime/effect-widget.js";
import { radioGroup } from "/runtime/lib/controls.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/keeps.js";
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

const Props = Schema.Struct({
  ...widgetProps,
  members: Schema.optional(Schema.Array(Member)),
  initialSelected: Schema.optional(Schema.Number),
});
type Props = typeof Props.Type;

const parsedCache = new WeakMap<readonly SourceNode[], ParsedViews>();
function viewsFromProps(props: Props): ParsedViews {
  if (props.members !== undefined) {
    return { views: [], members: props.members };
  }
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

function initialSelectedOf(props: Props, parsed: ParsedViews): number {
  if (props.initialSelected !== undefined) return props.initialSelected;
  const active = props.activeView;
  if (active) {
    const byView = parsed.views.findIndex((view) => sourceContainsId(view, active));
    if (byView >= 0) return byView;
    const byMember = parsed.members.findIndex((member) => member.id === active);
    if (byMember >= 0) return byMember;
  }
  return parsed.members.length > 0 ? 0 : -1;
}

const Message = UiSchema.TaggedEnum({
  ChoseSource: { index: Schema.Number },
  SyncedOpening: { index: Schema.Number },
  RevealedView: { index: Schema.Number },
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

// The source chooser, from which a Command finds the comparison it stands in.
const ControlsRef = Html.ref("TraceComparison.controls", "div");
const comparison = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  const controls = Option.getOrNull(yield* refs.lookup(ControlsRef));
  return controls?.closest<HTMLElement>("lf-trace-compare") ?? null;
});

// Notifies Leaf's view store (`viewsOf(host).show`) and emits `lf-layout` after
// declarative visibility updates.
const ShowRecording = Command.make(
  "ShowComparedRecording",
  {
    args: {
      selected: Schema.Number,
      fromReveal: Schema.optional(Schema.Boolean),
    },
  },
  ({ selected, fromReveal }) =>
    Effect.gen(function* () {
      const host = yield* comparison;
      if (!host) return Component.noop;
      const views = viewsOf(host).members;
      if (!fromReveal) viewsOf(host).show(views[selected] ?? null);
      host.dispatchEvent(
        new CustomEvent("lf-layout", { bubbles: true, composed: true }),
      );
      return Component.noop;
    }),
);

const Observe = Mount.makeStream(
  "ObserveComparedRecordings",
  { args: { selected: Schema.Number } },
  (header: HTMLDivElement, initial) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const host = header.closest<HTMLElement>("lf-trace-compare")!;
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const views = viewsOf(host);
        // Consult Leaf's view store (fragment / tab-kept view) before recording
        // the opening selection so reload and fragment navigation keep their view.
        const opening = views.opening();
        const openingIndex = opening ? views.members.indexOf(opening) : -1;
        if (openingIndex >= 0) {
          views.show(opening);
          if (openingIndex !== initial.selected)
            send(Message.SyncedOpening({ index: openingIndex }));
        }
        host.dispatchEvent(
          new CustomEvent("lf-layout", { bubbles: true, composed: true }),
        );
        yield* Stream.runForEach(views.reveals, (view) =>
          Effect.sync(() => {
            const index = viewsOf(host).members.indexOf(view);
            if (index >= 0) send(Message.RevealedView({ index }));
          }),
        ).pipe(Effect.forkScoped);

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
                  send(Message.MeasuredHeader({ height }));
                }
              }
          });
        });
        size.observe(header, { box: "border-box" });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            size.disconnect();
            cancelRender(paint);
          }),
        );
        return yield* Effect.never;
      }),
    ),
);

const containsTrace = (node: SourceElement): boolean =>
  node.tag === "lf-trace" ||
  node.children.some((child) => typeof child !== "string" && containsTrace(child));

const drawWithTraceLabel = (h: Html.H<Msg>, node: SourceNode): unknown => {
  if (typeof node === "string") return node;
  if (node.tag === "lf-trace") {
    return drawSource(
      h,
      node,
      node.attrs.label ? { attrs: { "aria-label": node.attrs.label } } : undefined,
    );
  }
  if (!containsTrace(node)) return drawSource(h, node);
  return drawSource(h, node, {
    children: node.children.map((child) => drawWithTraceLabel(h, child)),
  });
};

const drawComparedView = (h: Html.H<Msg>, view: SourceElement, shown: boolean) => {
  const viewAttrs = {
    "data-lf-view": "",
    hidden: shown ? undefined : "",
    ...(view.tag === "lf-trace" && view.attrs.label
      ? { "aria-label": view.attrs.label }
      : {}),
  };
  if (view.tag === "lf-trace") return drawSource(h, view, { attrs: viewAttrs });
  return drawSource(h, view, {
    attrs: viewAttrs,
    children: view.children.map((child) => drawWithTraceLabel(h, child)),
  });
};

export const TraceComparison = Html.component({
  name: "TraceComparison",
  props: Props,
  model: Schema.Struct({
    selected: Schema.Number,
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
    return {
      selected: initialSelectedOf($.props, parsed),
      pairSeq: 0,
      paired: null,
      inspectionSeq: 0,
      inspection: null,
      inspections: {},
      headHeight: null,
    };
  },
  update: {
    ChoseSource: ($, { index }) => {
      const { members } = viewsFromProps($.props);
      const next = members[index];
      if (!next || index === $.model.selected) return $;
      const previous = members[$.model.selected];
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
      return $.evolve({ selected: index, ...transfer }).run(
        ShowRecording.make({ selected: index }),
      );
    },
    SyncedOpening: ($, { index }) => {
      const { members } = viewsFromProps($.props);
      if (!members[index] || index === $.model.selected) return $;
      return $.evolve({ selected: index });
    },
    RevealedView: ($, { index }) => {
      const { members } = viewsFromProps($.props);
      if (!members[index] || index === $.model.selected) return $;
      return $.evolve({ selected: index }).run(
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
  view: (h, { selected, paired, inspection, headHeight }) => {
    const { views, members } = viewsFromProps(h.props);
    const exhibit = Boolean(h.props.exhibit);
    const activeId = members[selected]?.id ?? null;
    return h.div
      .attr("data-lf-gen", "1")
      .style({
        display: "contents",
        ...(headHeight !== null
          ? { "--lf-trace-compare-head-h": layoutPx(headHeight) }
          : {}),
      })
      .children(
        h.div
          .ref(ControlsRef)
          .class("lf-trace-compare-controls")
          .onMount(Observe({ selected }))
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
                h.div
                  .class("lf-trace-compare-views")
                  .attr("data-lf-authored", "")
                  .style({ display: "contents" })
                  .children(
                    views.map((view, index) =>
                      drawComparedView(h, view, index === selected),
                    ),
                  ),
            })
          : null,
      );
  },
});

export default defineWidget("lf-trace-compare", TraceComparison);
