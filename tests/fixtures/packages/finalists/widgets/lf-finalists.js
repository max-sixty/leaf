// lf-finalists: the picked candidates of a shortlist another widget holds.
//
// The widget keeps no picks. `Seat` supplies `value` from the output of the widget its
// `for` names, again whenever that widget reports a new shortlist or a revision replaces
// it. Each Drop is an invoker command to that widget, which owns the picks:
// `command="--toggle"` with the candidate's key as the button's value.
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";

const Candidate = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  picked: Schema.Boolean,
});
const Shortlist = Schema.NullOr(Schema.Struct({ candidates: Schema.Array(Candidate) }));
const ShortlistIdentity = Shortlist.pipe(
  Schema.overrideToEquivalence(() => (a, b) => a === b),
);

const ReportDrawn = Mount.make(
  "ReportFinalistsDrawn",
  { args: { value: ShortlistIdentity } },
  (node, _args, changes) => {
    const host = node.closest("lf-finalists");
    return Stream.runForEach(changes, ({ value }) =>
      Effect.sync(() => {
        // Name the value these rows show, so a comment on a row follows its
        // candidate across new values. Nothing listens on a page without Leaf.
        host?.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
      }),
    ).pipe(Effect.as(Component.noop));
  },
);

const Finalists = Html.component({
  name: "Finalists",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Shortlist),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const target = h.props.attrs?.for ?? null;
    const value = h.props.value ?? null;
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
                .attrs({
                  "data-lf-datum": candidate.key,
                  "data-lf-identity": candidate.key,
                  "data-lf-datum-label": candidate.name,
                })
                .children(
                  h.span.class("lf-finalists-name").children(candidate.name),
                  h.button
                    .attrs({
                      ...pressAttributes("word", "lf-finalists-drop"),
                      ...(target ? { commandfor: target } : {}),
                      command: "--toggle",
                      value: candidate.key,
                      "aria-label": `Drop ${candidate.name}`,
                    })
                    .children("Drop"),
                ),
            ),
          );
    return h.div
      .style({ display: "contents" })
      .onMount(ReportDrawn({ value }))
      .children(content);
  },
});

export default defineWidget("lf-finalists", Finalists);
