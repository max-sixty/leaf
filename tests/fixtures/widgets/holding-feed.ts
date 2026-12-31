/* A feed bound to page data whose view stands busy over each value it hasn't drawn
 * until `/feed-hold` answers, so the data's delivery, and with it the application of
 * the reading that brings the value, waits on it (effect-widget.js, `Tell`). */
import { Effect, Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  Tell,
  widgetProps,
} from "/runtime/effect-widget.js";

const Fetch = Mount.make("test/HoldFeed", { args: { value: Schema.String } }, () =>
  Effect.promise(() => fetch("/feed-hold")),
);
const FeedMessage = UiSchema.TaggedEnum({ Drew: { value: Schema.String } });
const Feed = Html.component({
  name: "HoldingFeed",
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Unknown) }),
  model: Schema.Struct({ drawn: Schema.String }),
  message: FeedMessage,
}).make({
  init: ($) => ({ drawn: JSON.stringify($.props.value ?? null) }),
  update: { Drew: ($, { value }) => $.evolve({ drawn: () => value }) },
  view: (h, model) => {
    const value = JSON.stringify(h.props.value ?? null);
    const waiting = value !== model.drawn;
    return renderHost(h, (root) =>
      root.children(
        h.output.children(model.drawn),
        waiting
          ? h.span
              .key(value)
              .onMount(
                Fetch({ value }).pipe(Mount.map(() => FeedMessage.Drew({ value }))),
              )
          : null,
        waiting ? Tell(h, { key: value, props: { busy: true } }) : null,
      ),
    );
  },
});

export default Feed satisfies WidgetComponent;
