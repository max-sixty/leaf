/* lf-went-out: the changes that went out in the hour, each at its minute on the chart's
 * axis. It owns the change being looked at; a press on a change looks at it and asks the
 * chart for the minutes around it. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  Kept,
  Leaf,
  Tell,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { along, minuteOf, spell, within } from "../hour.js";

const AROUND = 5; // minutes either side of a change
const BEFORE = 15; // how long before the stretch a change still counts as just before it

const Msg = UiSchema.TaggedEnum({
  Pressed: { id: Schema.String },
  Asked: { command: Schema.String, value: Schema.String },
});

const Looking = Kept.atom({
  key: "looking",
  schema: Schema.NullOr(Schema.String),
  defaultValue: () => null,
});

// Where a change stands against the stretch, in words, or null where it is well before
// it or after it.
const against = (at, { from, to }) => {
  const before = minuteOf(from) - minuteOf(at);
  if (before > BEFORE || minuteOf(at) >= minuteOf(to)) return null;
  return before > 0 ? `${before} min before` : "during";
};

const WentOut = Html.component({
  name: "lf-went-out",
  props: Schema.Struct({
    ...widgetProps,
    data: Schema.optional(InputReading()),
    stretch: Schema.optional(InputReading()),
  }),
  model: Schema.Null,
  message: Msg,
  reads: {
    looking: { provider: Looking, select: (_model, props) => props },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke"
          ? Msg.Asked({ command: ask.command, value: ask.value })
          : undefined,
    },
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { id }) => look($, id),
    Asked: ($, { command, value }) => (command === "--look" ? look($, value) : $),
  },
  view: (h) => {
    const data = h.props.data?.value;
    if (!data)
      return renderHost(h, (root) => root.children("The changes haven't come."));
    const stretch = h.props.stretch?.value ?? null;
    const looking = h.reads.looking ?? h.props.attrs.opens;
    return renderHost(h, (root) =>
      root.children(
        Tell(h, {
          key: "looking",
          props: { outputs: { looking: { id: looking } } },
        }),
        stretch &&
          h.div.class("band").style({
            left: `${along(data, stretch.from) * 100}%`,
            right: `${(1 - along(data, stretch.to)) * 100}%`,
          }),
        data.changes.map(({ id, at, kind, title }) => {
          const near = stretch && against(at, stretch);
          return h.button
            .key(id)
            .attrs({
              ...offerAttributes("button", "change"),
              ...itemMarks(id, h.props.data.origin, {
                label: `${at} ${title}`,
                identity: id,
              }),
              "aria-pressed": String(id === looking),
              "data-near": near ? "" : undefined,
              "data-late": along(data, at) > 0.5 ? "" : undefined,
            })
            .style({ "--at": String(along(data, at)) })
            .on("click", Msg.Pressed({ id }))
            .children(
              h.i,
              h.span.children(
                h.b.children(at),
                ` ${kind}: ${title} `,
                h.small.children(near ?? ""),
              ),
            );
        }),
      ),
    );
  },
});

function look($, id) {
  const { data, attrs } = $.props;
  const change = data?.value?.changes.find((change) => change.id === id);
  if (!change) return $;
  const at = minuteOf(change.at);
  return $.run(Looking.set($.props, id)).run(
    Invoke.make({
      to: attrs.for,
      command: "--show",
      value: spell(within(data.value, at - AROUND, at + AROUND)),
    }),
  );
}

export default WentOut;
