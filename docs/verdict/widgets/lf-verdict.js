import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";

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
              says: `Chose “${label}”`,
            }).pipe(Command.asNoop),
          ),
  },
  view: (h) => {
    const decide = h.props.state?.decide;
    return drawRoot(h, (root) =>
      root.children(
        CHOICES.map(([value, label]) =>
          h.button
            .attrs(pressAttributes("answer"))
            .attr("data-lf-part", `choice:${value}`)
            .attr("aria-pressed", String(decide?.value === value))
            .attr("aria-disabled", String(!decide?.available))
            .on("click", Message.Chose({ value, label }))
            .children(label),
        ),
      ),
    );
  },
});

export default defineWidget("lf-verdict", Verdict);
