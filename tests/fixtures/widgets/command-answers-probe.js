/* Compiled from command-answers-probe.ts by build/typescript.mjs; edit that file. */ /* A widget that asks a question with twelve answers, each a button: the first nine
 * answer by their digit wherever the user is in the question, the tenth by F10, the
 * eleventh by no key, and the twelfth by F12 where the widget's own keys stand.
 * Replace answers swaps them for one answer by 2. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {

  defineWidget,
  drawRoot,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({
  Applied: { action: Schema.String },
  Replaced: {},
});

const ACTIONS = Array.from({ length: 12 }, (_, at) => at + 1);

const ContextCommandProbe = Html.component({
  name: "ContextCommandProbe",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ output: Schema.String, replaced: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ output: "No action", replaced: false }),
  update: {
    Applied: ($, { action }) => $.evolve({ output: `${action} applied` }),
    Replaced: ($) => $.evolve({ replaced: true }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "In explicit actions",
            rows: model.replaced
              ? [
                  {
                    id: "probe.replacement",
                    title: "Replacement",
                    decision: true,
                    contextKeys: ["2"],
                    message: Message.Applied({ action: "Replacement" }),
                  },
                ]
              : ACTIONS.map((index)                => ({
                  id: `probe.action-${index}`,
                  title: `Action ${index}`,
                  decision: true,
                  contextKeys:
                    index <= 9 ? [String(index)] : index === 10 ? ["F10"] : undefined,
                  keys: index === 12 ? ["F12"] : undefined,
                  message: Message.Applied({ action: `Action ${index}` }),
                })),
          },
          (keys) =>
            keys.scope(h.div.style({ display: "contents" })).children(
              ACTIONS.map((index) =>
                h.button
                  .attrs(offerAttributes("button", ""))
                  .on("click", Message.Applied({ action: `Action ${index}` }))
                  .children(`Action ${index}`),
              ),
              h.output.attrs(offerAttributes("output", "")).children(model.output),
              h.button
                .attrs(offerAttributes("button", ""))
                .on("click", Message.Replaced())
                .children("Replace answers"),
            ),
        ),
      ),
    ),
});

export default defineWidget("lf-keyboard-probe", ContextCommandProbe);
