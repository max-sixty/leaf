/* The ⋯ at the end of a bar, and the box of choices it opens, as the sidebar and the
 * Summary each draw one. It works as an `lf-shot`'s Image options does: the box opens on
 * the choice that stands, the arrows pick, and a press or Return closes it and leaves the
 * user on the ⋯. */
import { Component, Html, HtmlCommand, Schema, UiSchema } from "/vendor/effect-ui.js";
import { actionPress, offerAttributes, radioGroup } from "/runtime/lib/controls.js";
import { Press } from "/runtime/lib/effect-helpers.js";

const Trigger = Html.ref("Fleet.options", "button");
const Choice = Html.ref("Fleet.optionsChoice", "button");

const Message = UiSchema.TaggedEnum({
  Opened: {},
  Returned: {},
  Chose: { id: Schema.String },
});

export const OptionsBox = Html.component({
  name: "FleetOptionsBox",
  props: Schema.Struct({
    // What the ⋯ and its box are called.
    name: Schema.String,
    // The words over the choices.
    label: Schema.String,
    items: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
    value: Schema.String,
    readonly: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Message,
  events: UiSchema.TaggedEnum({ Picked: { id: Schema.String } }),
}).make({
  init: () => ({}),
  update: {
    Opened: ($) =>
      $.run(HtmlCommand.focus(Choice.at($.props.value), () => Component.noop)),
    Returned: ($) => $.run(Press.make({ ref: Trigger })),
    Chose: ($, { id }) => $.emit({ _tag: "Picked", id }),
  },
  view: (h) => {
    const { name, label, items, value, readonly } = h.props;
    const box = h.id("options");
    return h.div.class("lf-fleet-options").children(
      actionPress(
        h,
        "symbol",
        undefined,
        name,
        { key: "more", action: "more" },
        (press) =>
          press
            .ref(Trigger)
            .attr("popovertarget", box)
            .attr("disabled", readonly ? "" : undefined),
      ),
      h.div
        .attrs(offerAttributes("div", "lf-fleet-options-box lf-popover"))
        .attrs({ id: box, popover: "auto", role: "group", "aria-label": name })
        .on("toggle", ({ open }) => (open ? Message.Opened() : undefined))
        .children(
          h.span.attr("aria-hidden", "true").children(label),
          radioGroup(h, {
            key: "choices",
            label,
            items,
            value: ({ id }) => id,
            checked: ({ id }) => id === value,
            onPick: ({ id }) => Message.Chose({ id }),
            render: (button, { id, label: words }) =>
              button
                .ref(Choice.at(id))
                .attrs({ popovertarget: box, popovertargetaction: "hide" })
                // The kit cancels a radio's Enter, which would press it as Space does.
                .on("keydown", ({ key, repeat }) =>
                  key === "Enter" && !repeat ? Message.Returned() : undefined,
                )
                .children(words),
          }),
        ),
    );
  },
});
