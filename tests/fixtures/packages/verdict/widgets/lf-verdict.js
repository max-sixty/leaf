/* Compiled from lf-verdict.ts by build/typescript.mjs; edit that file. */ // <lf-verdict>: a ship-or-hold decision using Leaf's single-tree Effect UI contract.
//
// `Seat` passes `state` as the decision's reading moves and `notes`, a line for each
// choice, as the source its `source` names delivers. A press records `decide` via
// `RecordAction`, and each choice carries `data-lf-part`, making it a comment target.
// Off a Leaf page `state` is undefined and the choices stay unavailable.
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  InputReading,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";

const CHOICES = [
  ["ship", "Ship"],
  ["hold", "Hold"],
]         ;

const Message = UiSchema.TaggedEnum({
  Chose: { value: Schema.String, label: Schema.String },
});

const Verdict = Html.component({
  name: "FixtureVerdict",
  props: Schema.Struct({
    ...widgetProps,
    notes: Schema.optional(InputReading                                  ()),
  }),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Chose: ($, { value, label }) =>
      $.props.state?.decide?.available
        ? $.run(
            RecordAction.make({
              verb: "decide",
              detail: { value },
              says: `Chose “${label}”`,
            }).pipe(Command.asNoop),
          )
        : $.model,
  },
  view: (h) => {
    const decide = h.props.state?.decide;
    const notes = h.props.notes?.value ?? null;
    return drawRoot(h, (root) =>
      root.children(
        CHOICES.map(([value, label]) =>
          h.button
            .key(value)
            .attr("type", "button")
            .attr("value", value)
            .attr("data-lf-part", `choice:${value}`)
            .attr("aria-pressed", decide?.value === value ? "true" : "false")
            .attr("aria-disabled", decide?.available ? "false" : "true")
            .attr("title", notes?.[value] ?? undefined)
            .on("click", Message.Chose({ value, label }))
            .children(label),
        ),
      ),
    );
  },
});

export default defineWidget("lf-verdict", Verdict, {
  answerWords(value) {
    return CHOICES.find(([choice]) => choice === value)?.[1] ?? "";
  },
});
