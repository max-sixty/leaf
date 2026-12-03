/* The plan names its hierarchy as one group, and wires the authored overview's Show
 * latest button, which stands outside the plan, to the workers and worktrees inside
 * it: the button is enabled while one of them holds a newer reading back, and a press
 * asks each to release its own. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { elementById } from "/runtime/widget-api.js";
import { SameNode } from "/runtime/lib/effect-helpers.js";
import { keeps } from "/runtime/lib/keeps.js";

const Props = Schema.Struct({
  host: SameNode,
  label: Schema.String,
  button: Schema.NullOr(SameNode),
});

const Message = UiSchema.TaggedEnum({
  PressedLatest: {},
});

export const ShowAtlasChildren = Command.make(
  "ShowAtlasChildren",
  { args: { host: SameNode } },
  ({ host }) =>
    Effect.sync(() => {
      for (const child of host.querySelectorAll("lf-atlas-worker, lf-atlas-tree"))
        child.dispatchEvent(new Event("atlas-show-latest"));
      return Component.noop;
    }),
);

const WatchLatest = Mount.makeStream(
  "WatchAtlasLatest",
  { args: Props.fields },
  (_marker, { host }, changes) => {
    const writes = Stream.zipLatestWith(
      changes.pipe(
        Stream.tap(({ label }) =>
          Effect.sync(() => {
            keeps(host, "role", "group");
            keeps(host, "aria-label", label);
          }),
        ),
      ),
      Stream.fromEventListener(host, "atlas-reading").pipe(Stream.prepend([undefined])),
      ({ button }) =>
        button?.toggleAttribute(
          "disabled",
          !host.querySelector("[data-atlas-pending]"),
        ),
    ).pipe(Stream.drain);
    const presses = changes.pipe(
      Stream.map(({ button }) => button),
      Stream.changesWith((a, b) => a === b),
      Stream.switchMap((button) =>
        button
          ? Stream.fromEventListener(button, "click").pipe(
              Stream.as(Message.PressedLatest()),
            )
          : Stream.empty,
      ),
    );
    return Stream.merge(writes, presses);
  },
);

export const AtlasPlan = Html.component({
  name: "AtlasPlan",
  props: Props,
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    PressedLatest: ($) => $.run(ShowAtlasChildren.make({ host: $.props.host })),
  },
  view: (h) => {
    const { host, label, button } = h.props;
    return h.span.attr("hidden", "").onMount(WatchLatest({ host, label, button }));
  },
});

defineWidget("lf-atlas-plan", AtlasPlan, {
  inputs: (host, { get }) => {
    const button = elementById(get, host.getAttribute("overview"), host)?.querySelector(
      ".atlas-refresh",
    );
    return {
      host,
      label: host.getAttribute("label") ?? "Plan",
      button: button instanceof HTMLElement ? button : null,
    };
  },
});
