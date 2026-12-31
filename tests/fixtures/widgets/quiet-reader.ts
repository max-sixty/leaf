/* A page's own conversation reader (`PrimaryThreadView`) that draws none of a thread's
 * parts: it only acknowledges each layout Leaf hands it. */
import { Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PrimaryThreadView } from "/runtime/threads.js";

const Message = UiSchema.TaggedEnum({
  Ack: { token: Schema.Number },
});

const QuietReader = Html.component({
  name: "QuietReader",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ token: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ token: 0 }),
  update: { Ack: (_$, { token }) => ({ token }) },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div.onMount(
          PrimaryThreadView({ ready: model.token }).pipe(
            Mount.map((event) => Message.Ack({ token: event.token })),
          ),
        ),
      ),
    ),
});

export default QuietReader satisfies WidgetComponent;
