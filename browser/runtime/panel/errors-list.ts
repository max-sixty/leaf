/* The Errors list, a view of the floating panel (panel/floating-panel.js, `VIEWS`): the
   errors the user has met, newest first, each saying what failed and when, with the
   press that recovers from it where it has one, a press that copies it with its context
   where the browser can copy, and one that dismisses it, whose names carry the error,
   since a list's keys reach only its presses. The list keeps the errors it opened
   with: new ones wait behind the leaf's dot until it opens again. An error whose cause
   ends clears its words but keeps its room, so the next control stays under the reader.

   One Effect UI component (`ErrorsList`). Its props are the rows the panel derives from
   the errors it opened with, each with whether it still stands and whether its press
   can run now, and what a copy adds after the error, or null where the browser can't
   copy. It keeps no state of its own and draws only what the panel hands it, so every
   row that goes, goes in a paint of the panel's, whose hold keeps the user's place.
   Its events tell the panel of a press and a dismissal. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { pressAttributes } from "../lib/controls.js";
import { timeOfDay } from "../state/presence.js";
import { PresentCopy, WaCopyButton } from "../transport/copy-control.js";

const ErrorRow = Schema.Struct({
  id: Schema.Number,
  message: Schema.String,
  // When it was raised, in epoch milliseconds, the revision the page showed then, and
  // the stack it was raised from (transport/errors.js).
  at: Schema.Number,
  revision: Schema.NullOr(Schema.Number),
  stack: Schema.String,
  // The word of the press that recovers from it, where it has one.
  press: Schema.NullOr(Schema.String),
  // Whether that press can run now.
  stands: Schema.Boolean,
  // Whether its cause still stands; one that ended keeps its room, emptied.
  live: Schema.Boolean,
});
type ErrorRow = typeof ErrorRow.Type;

const ErrorsListProps = Schema.Struct({
  rows: Schema.Array(ErrorRow),
  // What About this page copies to say which page, Leaf and agent session the page
  // runs as (panel/page-about.js), which a copy adds after the error; null where the
  // browser can't copy.
  details: Schema.NullOr(Schema.String),
});
type ErrorsListProps = typeof ErrorsListProps.Type;

const ErrorsListMessage = UiSchema.TaggedEnum({
  PressedRecover: { id: Schema.Number },
  PressedDismiss: { id: Schema.Number },
  PressedDismissAll: {},
});
type ErrorsListMessage = (typeof ErrorsListMessage)["Type"];
type H = Html.H<ErrorsListMessage>;

const ErrorsListEvents = UiSchema.TaggedEnum({
  Pressed: { id: Schema.Number },
  // One error dismissed, or all of them (`id` null).
  Dismissed: { id: Schema.NullOr(Schema.Number) },
});
type ErrorsListEvents = (typeof ErrorsListEvents)["Type"];

// What a copied error says, for whoever the user hands it to, a person or an agent:
// the error, when, on which revision and from which stack it was raised, then the
// page's details. The page's link stays out, since it grants access to every page on
// this machine.
const report = (row: ErrorRow, details: string) =>
  [
    [
      `Leaf error: ${row.message}`,
      `raised: ${new Date(row.at).toISOString()}`,
      ...(row.revision === null ? [] : [`revision: ${row.revision}`]),
      row.stack,
    ].join("\n"),
    details,
  ].join("\n\n");

const ErrorView = (h: H, row: ErrorRow, details: string | null) => {
  const at = timeOfDay(row.at);
  const named = `${row.message}, ${at}`;
  return h.div
    .key(String(row.id))
    .class("lf-fp-error")
    .attr("data-lf-key", String(row.id))
    .attr("style", row.live ? undefined : "visibility: hidden")
    .children(
      h.p
        .class("lf-fp-error-words")
        .attr("aria-hidden", "true")
        .children(h.b.children(row.message), h.span.class("lf-fp-note").children(at)),
      row.press
        ? h.button
            .attrs(pressAttributes("word", "lf-fp-error-press"))
            .attr("aria-label", `${row.press}: ${named}`)
            .disabled(!row.live || !row.stands)
            .on("click", ErrorsListMessage.PressedRecover({ id: row.id }))
            .children(row.press)
        : null,
      details === null
        ? null
        : WaCopyButton(h)
            .prop("value", report(row, details))
            .onMount(
              PresentCopy({
                className: "lf-fp-error-copy",
                label: `Copy with page details: ${named}`,
                success: "Error copied",
                error: "Error not copied",
                trigger: false,
              }),
            ),
      h.button
        .attrs(pressAttributes("word", "lf-fp-dismiss"))
        .attr("aria-label", `Dismiss: ${named}`)
        .disabled(!row.live)
        .on("click", ErrorsListMessage.PressedDismiss({ id: row.id }))
        .children("Dismiss"),
    );
};

export const ErrorsList = Html.component({
  name: "ErrorsList",
  props: ErrorsListProps,
  model: Schema.Struct({}),
  message: ErrorsListMessage,
  events: ErrorsListEvents,
}).make({
  init: () => ({}),
  update: {
    PressedRecover: ($, { id }) => $.emit(ErrorsListEvents.Pressed({ id })),
    PressedDismiss: ($, { id }) => $.emit(ErrorsListEvents.Dismissed({ id })),
    PressedDismissAll: ($) => $.emit(ErrorsListEvents.Dismissed({ id: null })),
  },
  view: (h) => {
    const { rows, details } = h.props;
    if (!rows.length)
      return h.div.children(h.p.class("lf-rows-empty").children("No errors."));
    return h.div.children(
      rows.map((row) => ErrorView(h, row, details)),
      rows.length > 1
        ? [
            h.hr.class("lf-fp-rule"),
            h.button
              .attrs(pressAttributes("row", "lf-fp-item"))
              .on("click", ErrorsListMessage.PressedDismissAll())
              .children(
                h.span.class("lf-fp-label lf-row-main").children("Dismiss all"),
                h.span.class("lf-fp-end lf-row-end"),
              ),
          ]
        : [],
    );
  },
});

export type { ErrorsListEvents, ErrorsListProps };
