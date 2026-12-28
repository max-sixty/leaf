/* Compiled from command-escape-probe.ts by build/typescript.mjs; edit that file. */ /* A widget whose one answer to its question runs by Escape wherever the user is in
 * the question, and by its button, counting each run. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({ Applied: {} });

const EscapeProbe = Html.component({
  name: "lf-keyboard-probe",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ count: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ count: 0 }),
  update: { Applied: ($) => $.evolve({ count: $.model.count + 1 }) },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "In escape operation",
            at: "host",
            rows: [
              {
                id: "probe.escape",
                title: "Apply operation",
                answer: true,
                keys: ["Escape"],
                message: Message.Applied(),
              },
            ],
          },
          (keys) =>
            h.div
              .style({ display: "contents" })
              .children(
                keys
                  .control(
                    h.button
                      .attrs(offerAttributes("button", "apply-btn"))
                      .on("click", Message.Applied()),
                    "probe.escape",
                  )
                  .children("Apply operation"),
                h.output
                  .attrs(offerAttributes("output", ""))
                  .children(model.count ? `Applied ${model.count}` : "No action"),
              ),
        ),
      ),
    ),
});

export default defineWidget("lf-keyboard-probe", EscapeProbe);
