/* Compiled from command-sibling-probe.ts by build/typescript.mjs; edit that file. */ /* Two actions of one widget, by 1 and 2, each a button with its badge; the first's
 * command can't run, as its button is disabled. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({ Applied: { which: Schema.String } });

const RouteProbe = Html.component({
  name: "lf-keyboard-probe",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ output: Schema.String, firstDisabled: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ output: "No action", firstDisabled: true }),
  update: {
    Applied: ($, { which }) => $.evolve({ output: `${which} applied` }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "In parameterized actions",
            rows: [
              {
                id: "probe.first",
                keys: ["1"],
                title: "Apply the first action",
                when: !model.firstDisabled,
                message: Message.Applied({ which: "First" }),
              },
              {
                id: "probe.second",
                keys: ["2"],
                title: "Apply the second action",
                message: Message.Applied({ which: "Second" }),
              },
            ],
          },
          (keys) =>
            keys.scope(h.div.style({ display: "contents" })).children(
              (
                [
                  ["first", "First"],
                  ["second", "Second"],
                ]
              ).map(([id, word]) =>
                h.span
                  .attrs(offerAttributes("span", ""))
                  .style({
                    display: "inline-block",
                    position: "relative",
                    marginLeft: "24px",
                  })
                  .children(
                    keys.badge(
                      h.kbd
                        .class(`${id}-badge`)
                        .style({ right: "calc(100% + 4px)", top: "0" }),
                      `probe.${id}`,
                    ),
                    keys
                      .control(
                        h.button
                          .attrs(offerAttributes("button", `${id}-btn`))
                          .attr(
                            "disabled",
                            id === "first" && model.firstDisabled ? "" : undefined,
                          )
                          .on("click", Message.Applied({ which: word })),
                        `probe.${id}`,
                      )
                      .children(`${word} action`),
                  ),
              ),
              h.output.attrs(offerAttributes("output", "")).children(model.output),
            ),
        ),
      ),
    ),
});

export default defineWidget("lf-keyboard-probe", RouteProbe);
