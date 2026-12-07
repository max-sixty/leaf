/* A run's cases, one shown at a time: the fixture for threads seated on a datum
 * that keeps its identity across new values. A case not shown is
 * `hidden="until-found"`, and opens on `beforematch`, as Leaf's travel and the
 * browser's find open it, hiding the case it leaves before the handler returns.
 * The shown case renders `ThreadCards({ datum })`, seating threads and the comment box
 * on it; hidden cases render no thread seat, so their threads stay in the margin. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";
import { keepsHidden } from "/runtime/lib/keeps.js";

const CaseItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
});

const RunValue = Schema.NullOr(
  Schema.Struct({
    cases: Schema.Array(CaseItem),
  }),
);
const RunIdentity = RunValue.pipe(
  Schema.overrideToEquivalence(() => (a, b) => a === b),
);

const ReportDrawn = Mount.makeStream(
  "ReportTestReviewDrawn",
  {
    args: {
      value: RunIdentity,
      target: Schema.NullOr(Schema.String),
    },
  },
  (node, _args, changes) => {
    const host = node.closest("lf-test-review");
    /** @type {unknown} */
    let lastValue = Symbol("unset");
    return changes.pipe(
      Stream.tap(({ value }) =>
        Effect.sync(() => {
          if (value === lastValue) return;
          lastValue = value;
          host?.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
        }),
      ),
      Stream.map(({ target }) => target),
      Stream.filter((target) => target !== null),
    );
  },
);

// Own `hidden="until-found"` in one place so `beforematch` hides leaving siblings
// synchronously (letting Leaf's travel observe `replacedView` immediately) and Effect UI
// reconciles via `keepsHidden` without redundant attribute writes.
const CaseVisibility = Mount.makeStream(
  "TestReviewCaseVisibility",
  { args: { id: Schema.String, active: Schema.Boolean } },
  (article, initial, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        keepsHidden(article, initial.active ? false : "until-found");
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            /** @param {Event} event */
            const onMatch = (event) => {
              if (event.target !== article) return;
              for (const sibling of article.parentElement?.children ?? []) {
                if (sibling !== article && sibling.classList.contains("test-case"))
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

const TestReview = Html.component({
  name: "TestReview",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(RunValue),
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
    const value = h.props.value ?? null;
    const cases = value?.cases ?? [];
    const shown = cases.some(({ id }) => id === model.shown)
      ? model.shown
      : (cases[0]?.id ?? null);
    const target = shown !== model.shown ? shown : null;
    return h.div
      .style({ display: "contents" })
      .onMount(
        ReportDrawn({ value, target }).pipe(
          Mount.map((id) => Message.ShowCase({ id })),
        ),
      )
      .children(
        cases.map(({ id, title }, index) => {
          const active = id === shown;
          return h.article
            .key(id)
            .class("test-case")
            .attr("data-lf-datum", id)
            .attr("data-lf-identity", id)
            .attr("data-lf-datum-label", title)
            .attr("data-lf-origin-path", JSON.stringify(["cases", index]))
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
      );
  },
});

export default defineWidget("lf-test-review", TestReview);
