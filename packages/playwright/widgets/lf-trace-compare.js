/* Compiled from lf-trace-compare.ts by build/typescript.mjs; edit that file. */ /* A comparison keeps its source chooser in place while each recording owns its
 * native timeline, playback and moments. Explicit bookmark keys pair results;
 * elapsed times and labels never establish correspondence. A chosen key also
 * reaches recordings whose data arrives later. Source switches share the image
 * inspection view and pause hidden recordings without moving their playheads.
 * Each direct authored child is one recording view: a trace or a wrapper holding
 * one, including its caption. Prepaint knows membership from the start tag, so a
 * partial second wrapper stays hidden while the parser is still receiving its
 * trace. The chooser's measured height clears focus and navigation in the views.
 * The props and messages name each view by its place among the comparison's views,
 * and the Commands and the chooser's Mount find the views from the chooser. */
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
import { defineWidget, viewsOf, widgetProps } from "/runtime/effect-widget.js";
import { radioGroup } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";

// Defines the recordings a comparison holds.
import "./lf-trace.js";

const isRecording = (node         )                       =>
  node instanceof HTMLElement && node.localName === "lf-trace";
// The recording a view holds: the view itself, or the one it wraps.
const recordingOf = (view         ) =>
  isRecording(view) ? view : view.querySelector              ("lf-trace");
// Each view's recording, in the order of the views, which the props and messages name
// by their places in it.
const recordingsIn = (comparison             ) =>
  viewsOf(comparison).members.map(recordingOf);

// A recording view: its recording's id, and the name the source chooser shows.
const Member = Schema.Struct({
  id: Schema.String,
  label: Schema.NullOr(Schema.String),
});

const Message = UiSchema.TaggedEnum({
  ChoseSource: { index: Schema.Number },
  RevealedView: { index: Schema.Number },
  ChoseMoment: { index: Schema.Number, key: Schema.String },
});

// The source chooser, from which a Command finds the comparison it stands in.
const ControlsRef = Html.ref("TraceComparison.controls", "div");
const comparison = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  const controls = Option.getOrNull(yield* refs.lookup(ControlsRef));
  return controls?.closest             ("lf-trace-compare") ?? null;
});

// Shows the view at `selected`, to which the recording at `previous` hands its image
// inspection.
const ShowRecording = Command.make(
  "ShowComparedRecording",
  {
    args: {
      selected: Schema.Number,
      previous: Schema.optional(Schema.Number),
      fromReveal: Schema.optional(Schema.Boolean),
    },
  },
  ({ selected, previous, fromReveal }) =>
    Effect.gen(function* () {
      const host = yield* comparison;
      if (!host) return Component.noop;
      const views = viewsOf(host).members;
      const recordings = views.map(recordingOf);
      const shown = recordings[selected] ?? null;
      const left = previous === undefined ? null : (recordings[previous] ?? null);
      const inspection = left?.inspectionView ?? null;
      // Reveal first, so a layout read never sees an empty workspace and
      // clamps scrolling to its shorter end. Skip `show()` when handling an
      // external reveal: Leaf's capture listener already switched the view.
      if (!fromReveal) viewsOf(host).show(views[selected] ?? null);
      for (const recording of recordings) {
        if (!recording) continue;
        if (recording !== shown) recording.playing = false;
        keeps(recording, "aria-label", recording.getAttribute("label"));
      }
      if (shown && left) shown.inspectionView = inspection;
      host.dispatchEvent(
        new CustomEvent("lf-layout", { bubbles: true, composed: true }),
      );
      return Component.noop;
    }),
);

// The recording that chose the moment, at `source`, keeps its key itself.
const PairMoment = Command.make(
  "PairComparedMoment",
  { args: { source: Schema.Number, key: Schema.String } },
  ({ source, key }) =>
    Effect.gen(function* () {
      const host = yield* comparison;
      if (!host) return Component.noop;
      for (const [index, recording] of recordingsIn(host).entries())
        if (recording && index !== source) recording.pairedMoment = key;
      return Component.noop;
    }),
);

const Observe = Mount.makeStream(
  "ObserveComparedRecordings",
  {},
  (header                ) => {
    const host = header.closest             ("lf-trace-compare") ;
    return Stream.merge(
      viewsOf(host).reveals.pipe(
        Stream.map((view) =>
          Message.RevealedView({ index: viewsOf(host).members.indexOf(view) }),
        ),
      ),
      listenEvents                     ((send, signal) => {
        host.addEventListener(
          "lf-trace-moment",
          ({ target, detail: { key } }) => {
            const index = isRecording(target) ? recordingsIn(host).indexOf(target) : -1;
            if (index >= 0) send(Message.ChoseMoment({ index, key }));
          },
          { capture: true, signal },
        );

        let paint = 0;
        const size = sizeObserver((entries) => {
          cancelRender(paint);
          // Clearance resizes the stage. Publish outside size delivery.
          paint = nextRender(() => {
            for (const entry of entries)
              for (const box of entry.borderBoxSize)
                host.style.setProperty(
                  "--lf-trace-compare-head-h",
                  layoutPx(box.blockSize),
                );
          });
        });
        size.observe(header, { box: "border-box" });
        return () => {
          size.disconnect();
          cancelRender(paint);
        };
      }),
    );
  },
);

export const TraceComparison = Html.component({
  name: "TraceComparison",
  props: Schema.Struct({
    ...widgetProps,
    members: Schema.Array(Member),
    initialSelected: Schema.Number,
    exhibit: Schema.Boolean,
  }),
  model: Schema.Struct({ selected: Schema.Number }),
  message: Message,
}).make({
  init: ($) =>
    $.set({ selected: $.props.initialSelected }).run(
      ShowRecording.make({ selected: $.props.initialSelected }),
    ),
  update: {
    ChoseSource: ($, { index }) => {
      if (!$.props.members[index] || index === $.model.selected) return $;
      return $.set({ selected: index }).run(
        ShowRecording.make({ selected: index, previous: $.model.selected }),
      );
    },
    RevealedView: ($, { index }) => {
      if (!$.props.members[index] || index === $.model.selected) return $;
      return $.set({ selected: index }).run(
        ShowRecording.make({ selected: index, fromReveal: true }),
      );
    },
    ChoseMoment: ($, { index, key }) =>
      $.props.members[index] ? $.run(PairMoment.make({ source: index, key })) : $,
  },
  view: (h, { selected }) => {
    const { members, exhibit } = h.props;
    return h.div
      .ref(ControlsRef)
      .class("lf-trace-compare-controls")
      .onMount(Observe())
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
      );
  },
});

defineWidget("lf-trace-compare", TraceComparison, {
  inputs: (host) => {
    const views = viewsOf(host);
    const members = views.members.map((view) => {
      const recording = recordingOf(view);
      if (!recording)
        throw new Error(
          "Each lf-trace-compare child must be an lf-trace or contain one; put shared introductory text outside the comparison.",
        );
      return {
        id: recording.id,
        label: recording.getAttribute("label") ?? recording.getAttribute("source"),
      };
    });
    const opening = views.opening();
    return {
      members,
      initialSelected: opening ? views.members.indexOf(opening) : -1,
      exhibit: host.matches("[data-lf-exhibit] *"),
    };
  },
});
