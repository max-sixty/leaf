// lf-finalists: the picked candidates of a shortlist another widget holds.
//
// The widget keeps no picks. `Seat` supplies `value` from the output of the widget its
// `for` names, again whenever that widget reports a new shortlist or a revision replaces
// it. Each Drop is an invoker command to that widget, which owns the picks:
// `command="--toggle"` with the candidate's key as the button's value.
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  itemMarks,
  defineWidget,
  renderHost,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";
import { buttonAttributes } from "/runtime/lib/controls.js";

// The shortlist's `shortlist` output (shortlist/widgets/lf-shortlist.js).
/** @typedef {{ readonly candidates?: readonly { key: string; name: string; picked: boolean }[] }} Shortlist */

const Finalists = Html.component({
  name: "Finalists",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(
      /** @type {ReturnType<typeof InputReading<Shortlist>>} */ (InputReading()),
    ),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const target = h.props.attrs?.for ?? null;
    const value = h.props.value?.value ?? null;
    const origin = h.props.value?.origin ?? null;
    const candidates = value?.candidates;
    const picked = candidates?.filter((candidate) => candidate.picked) ?? [];
    const content = !candidates
      ? h.p.class("lf-finalists-empty").children("No shortlist to read.")
      : !picked.length
        ? h.p.class("lf-finalists-empty").children("Nobody is picked.")
        : h.ul.class("lf-finalists-list").children(
            picked.map((candidate) =>
              h.li
                .key(candidate.key)
                .class("lf-finalists-row")
                // The row names the shortlist it shows, so a comment on it follows
                // its candidate across new values.
                .attrs(
                  itemMarks(candidate.key, origin, {
                    identity: candidate.key,
                    label: candidate.name,
                  }),
                )
                .children(
                  h.span.class("lf-finalists-name").children(candidate.name),
                  h.button
                    .attrs({
                      ...buttonAttributes("word", "lf-finalists-drop"),
                      ...(target ? { commandfor: target } : {}),
                      command: "--toggle",
                      value: candidate.key,
                      "aria-label": `Drop ${candidate.name}`,
                    })
                    .children("Drop"),
                ),
            ),
          );
    return renderHost(h, (root) => root.children(content));
  },
});

export default defineWidget("lf-finalists", Finalists);
