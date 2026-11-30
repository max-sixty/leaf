/* The Errors list, a view of the floating panel (panel/floating-panel.js, `VIEWS`): the
   errors the user has met, newest first, each saying what failed and when, with the
   press that recovers from it where it has one, a press that copies it with its context
   where the browser can copy, and one that dismisses it, whose names carry the error,
   since a list's keys reach only its presses. The list keeps the errors it opened
   with: new ones wait behind the leaf's dot until it opens again. An error whose cause
   ends clears its words but keeps its room, so the next control stays under the reader.
   A copy copies the error with the page's details as they stand when it is pressed
   (`CopiesReport`).

   One Effect UI component (`ErrorsList`). Its props are the rows the panel derives from
   the errors it opened with, each with whether it still stands and whether its press
   can run now, and whether the browser can copy. It keeps no state of its own. Its
   events tell the panel of a press, a dismissal and a list left with nothing to stand
   on. Where the user goes as a row goes is the component's to say, with `HtmlCommand`
   on its Dismiss presses: a dismissal, or an error whose cause ended under the user,
   which the panel tells it of (`Cleared`), moves the user to the next error's Dismiss,
   or the one before, or, where none is left, asks the panel to put them on its way
   back (`RequestedBack`). */
import {
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { pageControls } from "../base/page-controls.js";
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
  copies: Schema.Boolean,
});
type ErrorsListProps = typeof ErrorsListProps.Type;

const ErrorsListMessage = UiSchema.TaggedEnum({
  PressedRecover: { id: Schema.Number },
  PressedDismiss: { id: Schema.Number },
  PressedDismissAll: {},
  // The error's cause ended while the user stood on one of its presses.
  Cleared: { id: Schema.Number },
});
type ErrorsListMessage = (typeof ErrorsListMessage)["Type"];
type H = Html.H<ErrorsListMessage>;

const ErrorsListEvents = UiSchema.TaggedEnum({
  Pressed: { id: Schema.Number },
  // One error dismissed, or all of them (`id` null).
  Dismissed: { id: Schema.NullOr(Schema.Number) },
  RequestedBack: {},
});
type ErrorsListEvents = (typeof ErrorsListEvents)["Type"];

const DismissRef = Html.ref("ErrorsList.dismiss", "button");
const noop = () => Component.noop;

// The Dismiss the user moves to as the row `id` goes: the next error that still
// stands, else the one before it, else none.
function nextStanding(rows: readonly ErrorRow[], id: number | null) {
  if (id === null) return null;
  const at = rows.findIndex((row) => row.id === id);
  return (
    rows.find((row, index) => index > at && row.live) ??
    rows.findLast((row, index) => index < at && row.live) ??
    null
  );
}

// What a copied error says, for whoever the user hands it to, a person or an agent:
// the error, when, on which revision and from which stack it was raised, then what
// About this page copies to say which page, Leaf and agent session the page runs as
// the copy is pressed (panel/page-about.js). The page's link stays out, since it grants
// access to every page on this machine. The row writes it into its copy as a press
// reaches the copy, before Web Awesome's button or Leaf's selection copy reads the
// value (transport/copy-control.js).
export const CopiesReport = Mount.make(
  "CopiesReport",
  { args: { error: Schema.String } },
  (row: HTMLElement, { error }) => {
    const write = (event: Event) => {
      const copy = row.querySelector("wa-copy-button");
      if (!copy || !event.composedPath().includes(copy)) return;
      copy.value = [
        error,
        ...pageControls()
          .filter((entry) => entry.copies && entry.group === "about")
          .map((entry) => entry.copies),
      ].join("\n\n");
    };
    return Effect.acquireRelease(
      Effect.sync(() => row.addEventListener("click", write, { capture: true })),
      () =>
        Effect.sync(() => row.removeEventListener("click", write, { capture: true })),
    ).pipe(Effect.as(Component.noop));
  },
);

const ErrorView = (h: H, row: ErrorRow, copies: boolean) => {
  const at = timeOfDay(row.at);
  const named = `${row.message}, ${at}`;
  const error = [
    `Leaf error: ${row.message}`,
    `raised: ${new Date(row.at).toISOString()}`,
    ...(row.revision === null ? [] : [`revision: ${row.revision}`]),
    row.stack,
  ].join("\n");
  const drawn = h.div
    .key(String(row.id))
    .class("lf-fp-error")
    .attr("data-lf-key", String(row.id))
    .attr("style", row.live ? undefined : "visibility: hidden");
  return (copies ? drawn.onMount(CopiesReport({ error })) : drawn).children(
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
    copies
      ? WaCopyButton(h).onMount(
          PresentCopy({
            className: "lf-fp-error-copy",
            label: `Copy with page details: ${named}`,
            success: "Error copied",
            error: "Error not copied",
            trigger: false,
          }),
        )
      : null,
    h.button
      .ref(DismissRef.at(String(row.id)))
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
    // The user moves on before the list draws again, so they land once.
    PressedDismiss: ($, { id }) => {
      const next = nextStanding($.props.rows, id);
      const moved = next
        ? $.run(HtmlCommand.focus(DismissRef.at(String(next.id)), noop))
        : $.emit(ErrorsListEvents.RequestedBack());
      return moved.emit(ErrorsListEvents.Dismissed({ id }));
    },
    PressedDismissAll: ($) =>
      $.emit(ErrorsListEvents.RequestedBack()).emit(
        ErrorsListEvents.Dismissed({ id: null }),
      ),
    Cleared: ($, { id }) => {
      const next = nextStanding($.props.rows, id);
      return next
        ? $.run(HtmlCommand.focus(DismissRef.at(String(next.id)), noop))
        : $.emit(ErrorsListEvents.RequestedBack());
    },
  },
  view: (h) => {
    const { rows, copies } = h.props;
    if (!rows.length)
      return h.div.children(h.p.class("lf-rows-empty").children("No errors."));
    return h.div.children(
      rows.map((row) => ErrorView(h, row, copies)),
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
