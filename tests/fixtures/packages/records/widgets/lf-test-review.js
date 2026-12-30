/* A run's cases, one shown at a time: the fixture for threads seated on an item
 * that keeps its identity across new values. A case not shown is
 * `hidden="until-found"`, and opens on `beforematch`, as Leaf's travel and the
 * browser's find open it.
 * The shown case renders `ThreadCards({ item })`, seating threads and the comment box
 * on it; hidden cases render no thread seat, so their threads stay in the margin. A
 * case titled `Cannot be drawn` makes its view throw, as a widget's code can. */
import { Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import {
  itemMarks,
  defineWidget,
  renderHost,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";

// Shows the first case once the shown one leaves the run.
const ShowTarget = Mount.makeStream(
  "TestReviewShowTarget",
  { args: { target: Schema.NullOr(Schema.String) } },
  (_node, _args, changes) =>
    changes.pipe(
      Stream.map(({ target }) => target),
      Stream.filter((target) => target !== null),
    ),
);

const RevealCase = Mount.makeStream(
  "TestReviewRevealCase",
  {},
  /** @param {HTMLElement} article */
  (article) =>
    /** @type {Stream.Stream<Event>} */ (
      Stream.fromEventListener(article, "beforematch")
    ).pipe(Stream.filter((event) => event.target === article)),
);

const Message = UiSchema.TaggedEnum({
  ShowCase: { id: Schema.String },
});

// The run the test serves: its cases in order.
/** @typedef {{ readonly cases?: readonly { id: string; title: string }[] }} Run */

const TestReview = Html.component({
  name: "TestReview",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(
      /** @type {ReturnType<typeof InputReading<Run>>} */ (InputReading()),
    ),
  }),
  model: Schema.Struct({
    shown: Schema.NullOr(Schema.String),
  }),
  message: Message,
}).make({
  init: () => ({ shown: null }),
  update: {
    ShowCase: ($, { id }) =>
      $.model.shown === id ? $.model : { ...$.model, shown: id },
  },
  view: (h, model) => {
    const value = h.props.value?.value ?? null;
    const origin = h.props.value?.origin ?? null;
    const cases = value?.cases ?? [];
    if (cases.some(({ title }) => title === "Cannot be drawn"))
      throw new Error("a case can't be drawn");
    const shown = cases.some(({ id }) => id === model.shown)
      ? model.shown
      : (cases[0]?.id ?? null);
    const target = shown !== model.shown ? shown : null;
    return renderHost(h, (root) =>
      root
        .onMount(
          ShowTarget({ target }).pipe(Mount.map((id) => Message.ShowCase({ id }))),
        )
        .children(
          cases.map(({ id, title }) => {
            const active = id === shown;
            return h.article
              .key(id)
              .class("test-case")
              .attrs(
                itemMarks(id, origin, {
                  identity: id,
                  label: title,
                }),
              )
              .attr("hidden", active ? undefined : "until-found")
              .onMount(RevealCase({}).pipe(Mount.map(() => Message.ShowCase({ id }))))
              .children(
                h.h3.key("heading").children(title),
                active
                  ? ThreadCards(h, {
                      key: "threads",
                      props: { item: id, class: "test-threads lf-ui" },
                    })
                  : h.div
                      .key("threads-empty")
                      .class("test-threads lf-ui")
                      .attr("data-lf-gen", "1"),
              );
          }),
        ),
    );
  },
});

export default defineWidget("lf-test-review", TestReview);
