/* Compiled from lf-test-review.ts by build/typescript.mjs; edit that file. */ /* A run's cases, one shown at a time: the fixture for threads seated on a datum
 * that keeps its identity across new values. A case not shown is
 * `hidden="until-found"`, and opens on `beforematch`, as Leaf's travel and the
 * browser's find open it, hiding the case it leaves before the handler returns.
 * The shown case renders `ThreadCards({ datum })`, seating threads and the comment box
 * on it; hidden cases render no thread seat, so their threads stay in the margin. A
 * case titled `Cannot be drawn` makes its view throw, as a widget's code can. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";
import { keepsHidden } from "/runtime/lib/keeps.js";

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

// Own `hidden="until-found"` in one place so `beforematch` hides leaving siblings
// synchronously (letting Leaf's travel observe `replacedView` immediately) and Effect UI
// reconciles via `keepsHidden` without redundant attribute writes.
const CaseVisibility = Mount.makeStream(
  "TestReviewCaseVisibility",
  { args: { id: Schema.String, active: Schema.Boolean } },
  (article             , initial, changes) =>
    Stream.callback        ((queue) =>
      Effect.gen(function* () {
        keepsHidden(article, initial.active ? false : "until-found");
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const onMatch = (event       ) => {
              if (event.target !== article) return;
              for (const sibling of article.parentElement?.children ?? []) {
                if (
                  sibling instanceof HTMLElement &&
                  sibling !== article &&
                  sibling.classList.contains("test-case")
                )
                  keepsHidden(sibling, "until-found");
              }
              keepsHidden(article, false);
              Queue.offerUnsafe(queue, initial.id);
            };
            article.addEventListener("beforematch", onMatch);
            return () => article.removeEventListener("beforematch", onMatch);
          }),
          (stop) => Effect.sync(stop),
        );
        yield* Stream.runForEach(Stream.drop(changes, 1), ({ active }) =>
          Effect.sync(() => {
            keepsHidden(article, active ? false : "until-found");
          }),
        );
      }),
    ),
);

const Message = UiSchema.TaggedEnum({
  ShowCase: { id: Schema.String },
});

// The run the test serves: its cases in order.


const TestReview = Html.component({
  name: "TestReview",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading     ()),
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
    return drawRoot(h, (root) =>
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
                datumMarks(id, origin, {
                  identity: id,
                  label: title,
                }),
              )
              .onMount(
                CaseVisibility({ id, active }).pipe(
                  Mount.map((matched) => Message.ShowCase({ id: matched })),
                ),
              )
              .children(
                h.h3.key("heading").children(title),
                active
                  ? ThreadCards(h, {
                      key: "threads",
                      props: { datum: id, class: "test-threads lf-ui" },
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
