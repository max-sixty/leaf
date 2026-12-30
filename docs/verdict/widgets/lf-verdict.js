import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { symbolSvg } from "/runtime/lib/symbols.js";

const CHOICES = [
  ["ship", "Ship"],
  ["hold", "Hold"],
];
const Message = UiSchema.TaggedEnum({
  Chose: { value: Schema.String, label: Schema.String },
});

const Verdict = Html.component({
  name: "Verdict",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Chose: ($, { value, label }) =>
      $.props.state?.decide?.undoable && value === $.props.state.decide.value
        ? $.model
        : $.run(
            RecordAction.make({
              verb: "decide",
              detail: { value },
              summary: label,
            }).pipe(Command.asNoop),
          ),
  },
  view: (h) => {
    const decide = h.props.state?.decide;
    return renderHost(h, (root) =>
      root.children(
        CHOICES.map(([value, label]) => {
          const pressed = decide?.value === value;
          return h.button
            .attrs(buttonAttributes("answer"))
            .attr("data-lf-part", `choice:${value}`)
            .attr("aria-pressed", String(pressed))
            .attr("aria-disabled", String(!decide?.available))
            .attr("title", pressed && decide?.delivered ? "Delivered" : undefined)
            .on("click", Message.Chose({ value, label }))
            .children(
              pressed
                ? symbolSvg(h, decide?.delivered ? "delivered" : "check", "lf-picked")
                : null,
              label,
            );
        }),
      ),
    );
  },
});

export default defineWidget("lf-verdict", Verdict);
