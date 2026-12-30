// <lf-level>: a level on a scale, rendered as a native range input wired to `set`.
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Changed: { value: Schema.String },
});

/**
 * @param {string} raw
 * @param {string | undefined} [minStr]
 * @param {string | undefined} [maxStr]
 */
const clampValue = (raw, minStr, maxStr) => {
  const num = Number(raw);
  if (raw === "" || Number.isNaN(num)) return raw;
  const min = minStr !== undefined && minStr !== "" ? Number(minStr) : -Infinity;
  const max = maxStr !== undefined && maxStr !== "" ? Number(maxStr) : Infinity;
  return String(Math.min(max, Math.max(min, num)));
};

const Level = Html.component({
  name: "Level",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ localValue: Schema.NullOr(Schema.String) }),
  message: Message,
}).make({
  init: () => ({ localValue: null }),
  update: {
    Changed: ($, { value }) => {
      if ($.props.readonly) return $.model;
      if ($.props.state) {
        if (!$.props.state.set?.available) return $.model;
        return $.run(
          RecordAction.make({ verb: "set", detail: { value } }).pipe(Command.asNoop),
        );
      }
      return $.evolve({ localValue: value });
    },
  },
  view: (h, model) => {
    const attrs = h.props.attrs ?? {};
    const raw = h.props.state
      ? String(h.props.state.set?.value ?? attrs.value ?? "")
      : (model.localValue ?? attrs.value ?? "");
    const value = clampValue(raw, attrs.min, attrs.max);
    return renderHost(h, (root) =>
      root.children(
        h.input
          .attr("type", "range")
          .attr("min", attrs.min)
          .attr("max", attrs.max)
          .attr("aria-label", attrs.label ?? "")
          .value(value)
          .on("input", ({ value: next }) => Message.Changed({ value: next })),
      ),
    );
  },
});

export default defineWidget("lf-level", Level);
