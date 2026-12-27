/* Compiled from host-keys-probe.ts by build/typescript.mjs; edit that file. */ /* A widget whose key works anywhere in it. Its button is replaced at each count. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({ Counted: {} });

const HostKeys = Html.component({
  name: "lf-host-keys",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ count: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ count: 0 }),
  update: { Counted: ($) => $.evolve({ count: (count) => count + 1 }) },
  view: (h, { count }) =>
    drawRoot(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "In the counter",
            at: "host",
            rows: [
              {
                id: "probe.count",
                keys: ["y"],
                title: "Count",
                message: Message.Counted(),
              },
            ],
          },
          () =>
            h.div.children(
              h.button
                .key(`button-${count}`)
                .attrs(offerAttributes("button", "count-btn"))
                .on("click", Message.Counted())
                .children("Count"),
              h.output.attrs(offerAttributes("output", "")).children(`${count}`),
            ),
        ),
      ),
    ),
});

export default defineWidget("lf-host-keys", HostKeys);
