/* The gallery's read through the host's `example` connection: Read asks for /items
   once, and the status line says what came back, a missing grant included. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { FetchFromConnection } from "/runtime/widget-services.js";

const Message = UiSchema.TaggedEnum({
  Pressed: {},
  Answered: { status: Schema.String },
});

const ConnectionRead = Html.component({
  name: "ConnectionRead",
  props: Schema.Struct({ ...widgetProps, quoted: Schema.Boolean }),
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
    h.div.children(
      h.button
        .attr("type", "button")
        .attr("disabled", model.busy || h.props.quoted ? "" : undefined)
        .on("click", Message.Pressed())
        .children("Read"),
      h.p.attr("role", "status").children(model.status),
    ),
});

// A quoted copy, as inside an exhibit, draws its button disabled.
defineWidget("lf-connection-read", ConnectionRead, {
  inputs: (element) => ({ quoted: element.matches("[data-lf-exhibit] *") }),
});
