/* The Errors list, a view of the floating panel (panel/floating-panel.js, `VIEWS`): the
   errors the user has met, newest first, each saying what failed and when, with the
   press that recovers from it where it has one, a press that copies it with its context
   where the browser can copy, and one that dismisses it, whose names carry the error,
   since a list's keys reach only its presses. The list keeps the errors it opened
   with: new ones wait behind the Leaf icon's dot until it opens again. An error whose cause
   ends clears its words but keeps its room, so the next control stays under the reader.

   A stateless Effect UI view (`errorsListView`) rendered directly inside
   `FloatingPanelView` (`panel/panel-view.ts`). Its props are the rows the panel derives
   from the errors it opened with, each with whether it still stands and whether its
   press can run now, and what a copy adds after the error, or null where the browser
   can't copy. Its events tell the panel of a press and a dismissal. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { actionPress } from "../lib/controls.js";
import { timeOfDay } from "../state/clock.js";
import { PresentCopy } from "../transport/copy-control.js";
import { menuRow } from "./menu-row.js";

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

export const ErrorsListProps = Schema.Struct({
  rows: Schema.Array(ErrorRow),
  // What About this page copies to say which page, Leaf and agent session the page
  // runs as (panel/page-about.js), which a copy adds after the error; null where the
  // browser can't copy.
  details: Schema.NullOr(Schema.String),
});
export type ErrorsListProps = typeof ErrorsListProps.Type;

export const ErrorsListEvents = UiSchema.TaggedEnum({
  Pressed: { id: Schema.Number },
  // One error dismissed, or all of them (`id` null).
  Dismissed: { id: Schema.NullOr(Schema.Number) },
});
export type ErrorsListEvents = (typeof ErrorsListEvents)["Type"];

// What a copied error says, for whoever the user hands it to, a person or an agent:
// the error, when, on which revision and from which stack it was raised, then the
// page's details. The page's link stays out, since it grants access to every page on
// this machine.
const report = (row: ErrorRow, details: string) =>
  [
    [
      `Leaf error: ${row.message}`,
      `raised: ${new Date(row.at).toISOString()}`,
      ...(row.revision === null ? [] : [`revision: r${row.revision}`]),
      row.stack,
    ].join("\n"),
    details,
  ].join("\n\n");

const errorView = <Msg>(
  h: Html.H<Msg>,
  row: ErrorRow,
  details: string | null,
  onEvent: (event: ErrorsListEvents) => Msg,
) => {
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
        ? actionPress(
            h,
            "word",
            "lf-fp-error-press",
            undefined,
            { key: `press:${row.id}` },
            (press) =>
              press
                .attr("aria-label", `${row.press}: ${named}`)
                .disabled(!row.live || !row.stands)
                .on("click", onEvent(ErrorsListEvents.Pressed({ id: row.id })))
                .children(row.press),
          )
        : null,
      details === null
        ? null
        : actionPress(
            h,
            "symbol",
            "lf-fp-error-copy",
            `Copy with page details: ${named}`,
            { key: `copy:${row.id}`, action: "copy" },
            (press) =>
              press.onMount(
                PresentCopy({
                  value: report(row, details),
                  success: "Error copied",
                  error: "Error not copied",
                }),
              ),
          ),
      actionPress(
        h,
        "word",
        "lf-fp-dismiss",
        undefined,
        { key: `dismiss:${row.id}` },
        (press) =>
          press
            .attr("aria-label", `Dismiss: ${named}`)
            .disabled(!row.live)
            .on("click", onEvent(ErrorsListEvents.Dismissed({ id: row.id })))
            .children("Dismiss"),
      ),
    );
};

export const errorsListView = <Msg>(
  h: Html.H<Msg>,
  { rows, details }: ErrorsListProps,
  onEvent: (event: ErrorsListEvents) => Msg,
) => {
  if (!rows.length)
    return h.div.children(h.p.class("lf-rows-empty").children("No errors."));
  return h.div.children(
    rows.map((row) => errorView(h, row, details, onEvent)),
    rows.length > 1
      ? [
          h.hr.class("lf-fp-rule"),
          menuRow(h, "Dismiss all").on(
            "click",
            onEvent(ErrorsListEvents.Dismissed({ id: null })),
          ),
        ]
      : [],
  );
};
