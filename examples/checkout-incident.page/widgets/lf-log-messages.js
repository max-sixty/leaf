/* lf-log-messages: what the services logged in the stretch, one row for each message with
 * its count, and the hour it was logged in. A message that belongs to these minutes more
 * than to the rest of the hour comes first. Where Leaf takes the user to a message these
 * minutes lack, as to a comment on it, it asks the chart for the minutes that hold it. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  Leaf,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { clock, count, counted, minuteOf, spell, sumIn } from "../hour.js";

const Msg = UiSchema.TaggedEnum({
  Sought: { id: Schema.Number, key: Schema.String },
});
const keyOf = ({ service, message }) => `${service}: ${message}`;

// The minutes' counts as bars on a scale of their own, none too short to see.
const bars = (counts, drawn) => {
  const top = Math.max(...counts);
  return counts
    .map((n, i) => (n && drawn(i) ? `M${i + 0.5} 1V${0.7 - (0.7 * n) / top}` : ""))
    .join("");
};

const LogMessages = Html.component({
  name: "lf-log-messages",
  props: Schema.Struct({
    ...widgetProps,
    data: Schema.optional(InputReading()),
    stretch: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({
    shown: Schema.NullOr(
      Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
    ),
  }),
  message: Msg,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Msg.Sought({ id: ask.id, key: ask.key }) : undefined,
      report: ({ shown }) => ({ shown }),
    },
  },
}).make({
  init: () => ({ shown: null }),
  update: {
    Sought: ($, { id, key }) => {
      const { data, stretch, attrs } = $.props;
      const counts = data?.value?.messages.find((m) => keyOf(m) === key)?.counts;
      const next = $.evolve({ shown: () => ({ id, at: counts ? key : null }) });
      if (!counts || sumIn(counts, data.value.from, stretch.value)) return next;
      const start = minuteOf(data.value.from);
      const from = clock(start + counts.findIndex(Boolean));
      const to = clock(start + counts.findLastIndex(Boolean) + 1);
      return next.run(
        Invoke.make({ to: attrs.for, command: "--show", value: spell({ from, to }) }),
      );
    },
  },
  view: (h) => {
    const data = h.props.data?.value;
    const stretch = h.props.stretch?.value;
    if (!data || !stretch)
      return renderHost(h, (root) => root.children("The log hasn't come."));
    const start = minuteOf(data.from);
    const inside = (i) =>
      start + i >= minuteOf(stretch.from) && start + i < minuteOf(stretch.to);
    const rows = data.messages
      .map((message) => {
        const lines = sumIn(message.counts, data.from, stretch);
        const hour = message.counts.reduce((sum, n) => sum + n, 0);
        return { ...message, lines, share: lines / hour };
      })
      .filter(({ lines }) => lines)
      .sort((a, b) => b.share - a.share || b.lines - a.lines);
    const lines = rows.reduce((sum, row) => sum + row.lines, 0);

    return renderHost(h, (root) =>
      root.children(
        h.p.children(
          h.b.children(counted(lines, "line")),
          ` in ${counted(rows.length, "message")}, the unusual ones first`,
        ),
        h.ol.children(
          rows.map(({ level, service, message, counts, lines }) =>
            h.li
              .key(keyOf({ service, message }))
              .attrs({
                ...itemMarks(keyOf({ service, message }), h.props.data.origin, {
                  label: message,
                }),
                tabindex: "-1",
                "data-level": level,
              })
              .children(
                h.b.children(count(lines)),
                h.svg
                  .attrs({
                    viewBox: `0 0 ${counts.length} 1`,
                    preserveAspectRatio: "none",
                    "aria-hidden": "true",
                  })
                  .children(
                    h.path.attr(
                      "d",
                      bars(counts, (i) => !inside(i)),
                    ),
                    h.path.class("in").attr("d", bars(counts, inside)),
                  ),
                h.span.class("service").children(service),
                h.code.children(message),
              ),
          ),
        ),
      ),
    );
  },
});

export default LogMessages;
