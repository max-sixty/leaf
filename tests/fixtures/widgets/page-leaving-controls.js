/* Compiled from page-leaving-controls.ts by build/typescript.mjs; edit that file. */ /* `<lf-leaving>`: two presses that would take the page elsewhere: a form with no
 * submit handler, which its Enter and Go submit, and a Back button that goes back in
 * history, which asks the server for nothing. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const Leaving = Html.component({
  name: "Leaving",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.children(
          h.form.children(
            h.input.attr("aria-label", "Query").attr("name", "q"),
            h.button.children("Go"),
          ),
          h.button
            .on("click", () => {
              history.back();
            })
            .children("Back"),
        ),
      ),
    ),
});

export default defineWidget("lf-leaving", Leaving);
