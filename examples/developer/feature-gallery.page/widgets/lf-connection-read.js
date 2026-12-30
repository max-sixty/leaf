/* The gallery's read through the host's `example` connection: Read asks for /items
   once, and the status line says what came back, a missing grant included. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  FetchFromConnection,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Pressed: {},
  Answered: { status: Schema.String },
});

const ConnectionRead = Html.component({
  name: "ConnectionRead",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ status: Schema.String, busy: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ status: "No HTTP read requested.", busy: false }),
  update: {
    Pressed: ($) =>
      $.evolve({ status: "Reading…", busy: true }).run(
        FetchFromConnection.make({ connection: "example", path: "/items" }).pipe(
          Command.match({
            onSuccess: ({ status, body }) =>
              Message.Answered({ status: `HTTP ${status}: ${body.slice(0, 500)}` }),
            onFailure: (error) => Message.Answered({ status: error.message }),
          }),
        ),
      ),
    Answered: ($, { status }) => $.evolve({ status, busy: false }),
  },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.button
          .attr("type", "button")
          .attr("disabled", model.busy || h.props.readonly ? "" : undefined)
          .on("click", Message.Pressed())
          .children("Read"),
        h.p.attr("role", "status").children(model.status),
      ),
    ),
});

export default defineWidget("lf-connection-read", ConnectionRead);
