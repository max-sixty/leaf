/* Compiled from lf-trace-compare.ts by build/typescript.mjs; edit that file. */ /* A comparison keeps its source chooser in place while each recording owns its
 * native timeline, playback and moments. Explicit bookmark keys pair results;
 * elapsed times and labels never establish correspondence. A chosen key also
 * reaches recordings whose data arrives later. Source switches share the image
 * inspection view and pause hidden recordings without moving their playheads.
 * Each direct authored child is one recording view: a trace or a wrapper holding
 * one, including its caption. Prepaint knows membership from the start tag, so a
 * partial second wrapper stays hidden while the parser is still receiving its
 * trace. The chooser's measured height clears focus and navigation in the views. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { keepView, openingView, viewMembers } from "/runtime/widget-api.js";
import { actionClass } from "/runtime/lib/control-faces.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";

// Defines the recordings a comparison holds.
import "./lf-trace.js";

const Host = Schema.instanceOf(HTMLElement);
const View = Schema.instanceOf(Element);
const isRecording = (node         )                       =>
  node instanceof HTMLElement && node.localName === "lf-trace";
const Recording = Schema.declare(isRecording);
const Member = Schema.Struct({
  id: Schema.String,
  view: View,
  recording: Recording,
  label: Schema.NullOr(Schema.String),
});

const Message = UiSchema.TaggedEnum({
  ChoseSource: { index: Schema.Number },
  RevealedView: { view: View },
  ChoseMoment: { recording: Recording, key: Schema.String },
  MeasuredChooser: { height: Schema.Number },
});

const RadioGroup = Html.customElement({
  tag: "wa-radio-group",
  properties: {
    label: Schema.String,
    name: Schema.String,
    size: Schema.Literal("s"),
    orientation: Schema.Literal("horizontal"),
    value: Schema.String,
  },
});
const Radio = Html.customElement({
  tag: "wa-radio",
  properties: { value: Schema.String, disabled: Schema.Boolean },
});

const ShowRecording = Command.make(
  "ShowComparedRecording",
  {
    args: {
      host: Host,
      members: Schema.Array(Member),
      selected: Schema.optional(Member),
      previous: Schema.optional(Recording),
    },
  },
  ({ host, members, selected, previous }) =>
    Effect.sync(() => {
      const inspection = previous?.inspectionView ?? null;
      // Reveal first, so a layout read never sees an empty workspace and
      // clamps scrolling to its shorter end.
      keepView(host, selected?.view ?? null);
      for (const { recording } of members) {
        if (recording !== selected?.recording) recording.playing = false;
        keeps(recording, "aria-label", recording.getAttribute("label"));
      }
      if (selected && previous) selected.recording.inspectionView = inspection;
      host.dispatchEvent(
        new CustomEvent("lf-layout", { bubbles: true, composed: true }),
      );
      return Component.noop;
    }),
);

// The recording that chose the moment keeps its key itself.
const PairMoment = Command.make(
  "PairComparedMoment",
  { args: { members: Schema.Array(Member), source: Recording, key: Schema.String } },
  ({ members, source, key }) =>
    Effect.sync(() => {
      for (const { recording } of members)
        if (recording !== source) recording.pairedMoment = key;
      return Component.noop;
    }),
);

const SetClearance = Command.make(
  "SetRecordingChooserClearance",
  { args: { host: Host, height: Schema.Number } },
  ({ host, height }) =>
    Effect.sync(() => {
      host.style.setProperty("--lf-trace-compare-head-h", layoutPx(height));
      return Component.noop;
    }),
);

const Observe = Mount.makeStream(
  "ObserveComparedRecordings",
  { args: { host: Host } },
  (header                , { host }) =>
    Stream.callback                     ((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const signal = controller.signal;
          const send = (message                     ) =>
            Queue.offerUnsafe(queue, message);
          // Web Awesome's change event carries no value. Read the group's value
          // here so both its pointer and keyboard routes send the same message.
          header.addEventListener(
            "change",
            ({ target }) => {
              if (
                target instanceof HTMLElement &&
                target.localName === "wa-radio-group" &&
                "value" in target &&
                typeof target.value === "string"
              )
                send(Message.ChoseSource({ index: Number(target.value) }));
            },
            { signal },
          );
          host.addEventListener(
            "beforematch",
            ({ target }) => {
              if (target instanceof Element)
                send(Message.RevealedView({ view: target }));
            },
            { capture: true, signal },
          );
          host.addEventListener(
            "lf-trace-moment",
            ({ target, detail: { key } }) => {
              if (isRecording(target))
                send(Message.ChoseMoment({ recording: target, key }));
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
                  send(Message.MeasuredChooser({ height: box.blockSize }));
            });
          });
          size.observe(header, { box: "border-box" });
          return () => {
            controller.abort();
            size.disconnect();
            cancelRender(paint);
          };
        }),
        (stop) => Effect.sync(stop),
      ),
    ),
);

export const TraceComparison = Html.component({
  name: "TraceComparison",
  props: Schema.Struct({
    ...widgetProps,
    host: Host,
    members: Schema.Array(Member),
    chooserName: Schema.String,
    initialSelected: Schema.Number,
    exhibit: Schema.Boolean,
  }),
  model: Schema.Struct({ selected: Schema.Number }),
  message: Message,
}).make({
  init: ($) =>
    $.set({ selected: $.props.initialSelected }).run(
      ShowRecording.make({
        host: $.props.host,
        members: $.props.members,
        selected: $.props.members[$.props.initialSelected],
      }),
    ),
  update: {
    ChoseSource: ($, { index }) => {
      const { host, members } = $.props;
      const selected = members[index];
      if (!selected || index === $.model.selected) return $;
      return $.set({ selected: index }).run(
        ShowRecording.make({
          host,
          members,
          selected,
          previous: members[$.model.selected]?.recording,
        }),
      );
    },
    RevealedView: ($, { view }) => {
      const { host, members } = $.props;
      const index = members.findIndex((member) => member.view === view);
      if (index < 0 || index === $.model.selected) return $;
      return $.set({ selected: index }).run(
        ShowRecording.make({
          host,
          members,
          selected: members[index],
        }),
      );
    },
    ChoseMoment: ($, { recording, key }) => {
      const { members } = $.props;
      return members.some((member) => member.recording === recording)
        ? $.run(PairMoment.make({ members, source: recording, key }))
        : $;
    },
    MeasuredChooser: ($, { height }) =>
      $.run(SetClearance.make({ host: $.props.host, height })),
  },
  view: (h, { selected }) => {
    const { host, members, chooserName, exhibit } = h.props;
    return h.div
      .class("lf-trace-compare-controls")
      .onMount(Observe({ host }))
      .children(
        RadioGroup(h)
          .attrs(offerAttributes("wa-radio-group", "lf-trace-sources lf-label-hidden"))
          .label("Recording")
          .name(chooserName)
          .size("s")
          .orientation("horizontal")
          .value(String(selected))
          .children(
            ...members.map(({ id, label }, index) =>
              Radio(h)
                .key(id)
                .attrs(
                  offerAttributes("wa-radio", actionClass("word", "lf-trace-source"), {
                    pressable: true,
                  }),
                )
                .attr("appearance", "button")
                .value(String(index))
                .disabled(exhibit)
                .children(label),
            ),
          ),
      );
  },
});

defineWidget("lf-trace-compare", TraceComparison, {
  inputs: (host) => {
    const members = viewMembers(host).map((view) => {
      const recording = isRecording(view) ? view : view.querySelector("lf-trace");
      if (!recording)
        throw new Error(
          "Each lf-trace-compare child must be an lf-trace or contain one; put shared introductory text outside the comparison.",
        );
      return {
        id: recording.id,
        view,
        recording,
        label: recording.getAttribute("label") ?? recording.getAttribute("source"),
      };
    });
    const opening = openingView(host);
    return {
      host,
      members,
      chooserName: `${host.id}-recording`,
      initialSelected: members.findIndex((member) => member.view === opening),
      exhibit: host.matches("[data-lf-exhibit] *"),
    };
  },
});
