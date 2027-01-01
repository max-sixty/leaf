/* lf-shown-change: of the sections its author wrote, one for each change, the one about
 * the change being looked at. Where Leaf takes the user to a comment in another section,
 * it asks for that change. */
import { Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  renderHost,
  renderSource,
  viewsOf,
  widgetProps,
} from "/runtime/leaf.js";

const Msg = UiSchema.TaggedEnum({ Revealed: { change: Schema.String } });

const Reveals = Mount.makeStream("Reveals", {}, (host) =>
  viewsOf(host).reveals.pipe(
    Stream.map((section) => Msg.Revealed({ change: section.dataset.change })),
  ),
);

const ShownChange = Html.component({
  name: "lf-shown-change",
  props: Schema.Struct({ ...widgetProps, looking: Schema.optional(InputReading()) }),
  model: Schema.Null,
  message: Msg,
}).make({
  init: () => null,
  update: {
    Revealed: ($, { change }) =>
      $.run(Invoke.make({ to: $.props.attrs.for, command: "--look", value: change })),
  },
  view: (h) => {
    const id = h.props.looking?.value?.id;
    return renderHost(h, (root) =>
      root.onMount(Reveals()).children(
        (h.props.children ?? [])
          .filter((child) => typeof child !== "string")
          .map((child) =>
            renderSource(h, child, {
              attrs: { hidden: child.attrs["data-change"] === id ? undefined : "" },
            }),
          ),
      ),
    );
  },
});

export default ShownChange;
