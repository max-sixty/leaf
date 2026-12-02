// lf-finalists: the picked candidates of a shortlist another widget holds.
//
// The widget keeps no picks. It reads the `shortlist` value through its `value`
// property, which Leaf sets from the output of the widget its `for` names, again
// each time that widget says `change`, and from the new element when a revision
// replaces it; a page without Leaf sets the property itself. Each Drop is an
// invoker command to that widget, which owns the picks: `command="--toggle"`
// with the candidate's key as the button's value, so the browser delivers it on
// either host and the owner records the change as its own.
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { SameNode } from "/runtime/lib/effect-helpers.js";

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
  { args: { host: SameNode, value: ShortlistIdentity } },
  (_node, _args, changes) =>
    Stream.runForEach(changes, ({ host, value }) =>
      Effect.sync(() => {
        // Name the value these rows show, so a comment on a row follows its
        // candidate across new values. Nothing listens on a page without Leaf.
        host.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
      }),
    ).pipe(Effect.as(Component.noop)),
);

const Finalists = Html.component({
  name: "Finalists",
  props: Schema.Struct({
    ...widgetProps,
    host: SameNode,
    target: Schema.NullOr(Schema.String),
    value: Schema.optional(Shortlist),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { host, target } = h.props;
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
      .onMount(ReportDrawn({ host, value }))
      .children(content);
  },
});

defineWidget("lf-finalists", Finalists, {
  properties: ["value"],
  inputs: (host) => ({ host, target: host.getAttribute("for") }),
});
