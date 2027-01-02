/* `<lf-keyboard-probe>`: a question with three answers, by 1, 2 and 3 wherever the user
 * is in it, and a command of its own by 3 on its Inspect button. Its `<output>` lists
 * what each key ran. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import { controlAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({ Ran: { what: Schema.String } });

const DigitProbe = Html.component({
  name: "DigitProbe",
  props: Schema.Struct(widgetProps),
  model: Schema.Array(Schema.String),
  message: Message,
}).make({
  init: () => [],
  update: { Ran: ($, { what }) => [...$.model, what] },
  view: (h, ran) =>
    renderHost(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "Inspect control",
            rows: [
              ...["1", "2", "3"].map((digit) => ({
                id: `probe.answer-${digit}`,
                title: `Answer ${digit}`,
                answer: true,
                message: Message.Ran({ what: `answer ${digit}` }),
              })),
              {
                id: "probe.local-three",
                keys: ["3"],
                title: "Run the local third command",
                message: Message.Ran({ what: "local three" }),
              },
            ],
          },
          (keys) =>
            h.div
              .style({ display: "contents" })
              .children(
                keys
                  .scope(h.button.attrs(controlAttributes("button", "")))
                  .children("Inspect"),
                h.output
                  .attrs(controlAttributes("output", ""))
                  .children(ran.join(", ")),
              ),
        ),
      ),
    ),
});

export default DigitProbe satisfies WidgetComponent;
