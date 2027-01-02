/* A list that says so while it has no data, and throws as soon as some arrives. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  InputReading,
  renderHost,
  type WidgetComponent,
  widgetProps,
} from "/runtime/leaf.js";

const Rooms = Html.component({
  name: "Rooms",
  props: Schema.Struct({
    ...widgetProps,
    rooms: Schema.optional(InputReading<readonly string[]>()),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const rooms = h.props.rooms?.value;
    if (rooms) throw new Error(`no way to draw ${rooms.join(", ")}`);
    return renderHost(h, (root) => root.children(h.p.children("No rooms yet.")));
  },
});

export default Rooms satisfies WidgetComponent;
