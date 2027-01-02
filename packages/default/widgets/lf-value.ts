/* lf-value: a value that several widgets share and none of them owns, such as the place
 * on a walk that a map and a height chart both show. It draws nothing. `value` in the
 * markup is where it starts. Each widget that names it in `for` reads it, and asks it to
 * change with `--set`, so any one of them can be taken away or exchanged. What the user
 * sets lasts as long as the page is open.
 *
 * A page gives it a contract by declaring a tag of its own with this module. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { Leaf, type WidgetComponent, renderHost, widgetProps } from "/runtime/leaf.js";

const Message = UiSchema.TaggedEnum({ Set: { value: Schema.Json } });

/** JSON where it is JSON, as a number or a list is, else the words as they stand. */
const read = (written: string): Schema.Json => {
  try {
    return JSON.parse(written) as Schema.Json;
  } catch {
    return written;
  }
};

const Value = Html.component({
  name: "Value",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ value: Schema.Json }),
  message: Message,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--set"
          ? Message.Set({ value: read(ask.value) })
          : undefined,
      report: ({ value }) => ({ outputs: { value } }),
    },
  },
}).make({
  init: ($) => ({ value: read($.props.attrs?.value ?? "null") }),
  update: { Set: ($, { value }) => $.evolve({ value }) },
  view: (h) => renderHost(h, (root) => root.attr("hidden", "")),
});

export default Value satisfies WidgetComponent;
