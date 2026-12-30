/* A seating plan with one state for the whole widget: each press moves a guest to the far
 * table, beside those the widget shows there already. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Moved: { guest: Schema.String } });

const farGuests = (state: Readonly<Record<string, unknown>> | undefined) => {
  const seat = state?.["seat"] as
    | { readonly detail?: { readonly far?: readonly string[] } }
    | undefined;
  return seat?.detail?.far ?? [];
};

const Seats = Html.component({
  name: "Seats",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Moved: ($, { guest }) =>
      $.run(
        RecordAction.make({
          verb: "seat",
          detail: { far: [...farGuests($.props.state), guest].sort() },
          summary: `Moved ${guest}`,
        }).pipe(Command.asNoop),
      ),
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.p.children(`Far table: ${farGuests(h.props.state).join(", ")}`),
        ["Ada", "Ben", "Cy"].map((guest) =>
          h.button
            .key(guest)
            .attrs({ type: "button" })
            .on("click", Message.Moved({ guest }))
            .children(`Move ${guest}`),
        ),
      ),
    ),
});

export default defineWidget("lf-seats", Seats);
