/* Compiled from command-apply-probe.ts by build/typescript.mjs; edit that file. */ /* A widget with an Apply button whose command a key runs: by `1` and `x` of its own,
 * or, where it asks a question (`asks`), as the question's answer by `1` wherever the
 * user is in the question. A Quiet button runs by `q`, with no badge; a practice text
 * box; and buttons that disable Apply and withdraw its command while Apply stays
 * enabled. Apply's badge shows the key that runs it now. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({
  Applied: {},
  ToggledDisabled: {},
  ToggledAllowed: {},
  QuietApplied: {},
});

const KeyboardProbe = Html.component({
  name: "lf-keyboard-probe",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    count: Schema.Number,
    allowed: Schema.Boolean,
    disabled: Schema.Boolean,
    quietLabel: Schema.String,
  }),
  message: Message,
}).make({
  init: () => ({
    count: 0,
    allowed: true,
    disabled: false,
    quietLabel: "Quiet action",
  }),
  update: {
    Applied: ($) => $.evolve({ count: $.model.count + 1 }),
    ToggledDisabled: ($) => $.evolve({ disabled: !$.model.disabled }),
    ToggledAllowed: ($) => $.evolve({ allowed: !$.model.allowed }),
    QuietApplied: ($) => $.evolve({ quietLabel: "Quiet action applied" }),
  },
  view: (h, model) => {
    const asks = Object.hasOwn(h.props.attrs ?? {}, "asks");
    return drawRoot(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "In the command probe",
            rows: [
              {
                id: "probe.apply",
                decision: asks,
                contextKeys: asks ? ["1"] : undefined,
                keys: asks ? undefined : ["1", "x"],
                title: "Apply the operation",
                when: model.allowed && !model.disabled,
                message: Message.Applied(),
              },
              {
                id: "probe.quiet",
                keys: ["q"],
                title: "Activate without an inline hint",
                message: Message.QuietApplied(),
              },
            ],
          },
          (keys) =>
            keys.scope(h.div.style({ display: "contents" })).children(
              h.span
                .attrs(offerAttributes("span", ""))
                .style({
                  display: "inline-block",
                  position: "relative",
                  marginLeft: "24px",
                })
                .children(
                  keys.badge(
                    h.kbd.style({ right: "calc(100% + 4px)", top: "0" }),
                    "probe.apply",
                  ),
                  keys
                    .control(
                      h.button
                        .attrs(offerAttributes("button", "apply-btn"))
                        .attr("disabled", model.disabled ? "" : undefined)
                        .on("click", Message.Applied()),
                      "probe.apply",
                    )
                    .children("Apply"),
                ),
              h.input
                .attrs(offerAttributes("input", ""))
                .attr("aria-label", "Practice note"),
              h.output
                .attrs(offerAttributes("output", ""))
                .children(String(model.count)),
              h.button
                .attrs(offerAttributes("button", ""))
                .on("click", Message.ToggledDisabled())
                .children("Toggle disabled"),
              h.button
                .attrs(offerAttributes("button", ""))
                .on("click", Message.ToggledAllowed())
                .children("Toggle availability"),
              keys
                .control(
                  h.button
                    .attrs(offerAttributes("button", "quiet-btn"))
                    .on("click", Message.QuietApplied()),
                  "probe.quiet",
                )
                .children(model.quietLabel),
            ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-keyboard-probe", KeyboardProbe);
