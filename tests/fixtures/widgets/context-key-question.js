/* Compiled from context-key-question.ts by build/typescript.mjs; edit that file. */ /* A question with one answer, by the context key 1, whose command is `<name>.go` for
 * its tag `lf-<name>`. With `badged` it draws a key face for the answer (`withKeys`'
 * `badge`). A test serves it under any tag, which it reads from the address Leaf
 * serves it at (`widgets/<tag>.js`). */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";
const command = `${tag.replace(/^lf-/, "")}.go`;

const Message = UiSchema.TaggedEnum({ Went: {} });

const Keyed = Html.component({
  name: `Keyed:${tag}`,
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: { Went: ($) => $.model },
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "Keyed",
            rows: [
              {
                id: command,
                title: "Go",
                decision: true,
                contextKeys: ["1"],
                message: Message.Went(),
              },
            ],
          },
          (keys) =>
            h.span.children(
              "Go",
              h.props.attrs && Object.hasOwn(h.props.attrs, "badged")
                ? keys.badge(h.span, command)
                : null,
            ),
        ),
      ),
    ),
});

export default defineWidget(tag, Keyed);
