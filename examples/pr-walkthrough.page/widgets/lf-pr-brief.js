/* The review packet draws the forge facts from its bound value. The article's key
 * retains its nodes across updates to the same pull request. Once the Markdown is
 * ready, the committed article reports the exact delivery it drew for comments. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { loadMarkdown, markdownReady, renderMarkdown } from "/runtime/lib/markdown.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { dressCode, pageLinks } from "/runtime/widget-api.js";

const Host = Schema.instanceOf(HTMLElement);
const PullRequest = Schema.Struct({
  repository: Schema.String,
  number: Schema.Number,
  title: Schema.String,
  author: Schema.String,
  base: Schema.String,
  head: Schema.String,
  revision: Schema.String,
  status: Schema.String,
  description: Schema.String,
  observedAt: Schema.String,
  diff: Schema.Struct({
    files: Schema.Number,
    additions: Schema.Number,
    deletions: Schema.Number,
    commits: Schema.Number,
  }),
  checks: Schema.Record(Schema.String, Schema.String),
});

// Identical fields can come from different deliveries. Leaf stamps each article with
// the source revision that supplied the object passed to its drawn event.
const Value = Schema.NullOr(PullRequest).pipe(
  Schema.overrideToEquivalence(() => (left, right) => left === right),
);
const Message = UiSchema.TaggedEnum({
  Prepared: { value: Value, ready: Schema.Boolean },
});
const Age = Html.customElement({ tag: "lf-age" });
const TONES = new Map([
  ["passed", "ok"],
  ["success", "ok"],
  ["failed", "danger"],
  ["failure", "danger"],
]);

// A bound delivery redraws without sending an update message. The Mount starts the
// parser when a value first arrives and retries on the next delivery after a failure.
// Its pending task follows the latest delivery through the committed report and code
// dressing, and leaves with the root.
const Present = Mount.makeStream(
  "PresentPrBrief",
  { args: { host: Host, value: Value, drawable: Schema.Boolean } },
  (/** @type {HTMLElement} */ node, { host }, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        /** @type {PromiseWithResolvers<void> | undefined} */
        let pending;
        yield* Effect.addFinalizer(() => Effect.sync(() => pending?.resolve()));

        return Stream.switchMap(changes, ({ value, drawable }) =>
          Stream.fromEffect(
            Effect.gen(function* () {
              if (!drawable) {
                if (!pending) {
                  pending = Promise.withResolvers();
                  host.dispatchEvent(new PendingTaskEvent(pending.promise));
                }
                const ready = yield* Effect.promise(() => loadMarkdown());
                return Message.Prepared({ value, ready });
              }

              host.classList.toggle("lf-rendered", value !== null);
              host.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
              const dressed = value ? dressCode(node) : undefined;
              if (pending) {
                pending.resolve(dressed);
                pending = undefined;
              } else if (dressed) {
                host.dispatchEvent(new PendingTaskEvent(dressed));
              }
              return Component.noop;
            }),
          ),
        );
      }),
    ),
);

const PrBrief = Html.component({
  name: "PrBrief",
  props: Schema.Struct({ ...widgetProps, host: Host, value: Schema.optional(Value) }),
  model: Schema.Struct({ ready: Schema.Boolean, failedFor: Value }),
  message: Message,
}).make({
  init: () => ({ ready: markdownReady(), failedFor: null }),
  update: {
    Prepared: ($, { ready, value }) =>
      $.set({ ready, failedFor: ready ? null : value }),
  },
  view: (h, model) => {
    const value = h.props.value ?? null;
    // While the parser loads, keep the reserved height. If it fails, show escaped
    // source for this delivery and let the next delivery attempt the load again.
    const drawable = !value || model.ready || model.failedFor === value;
    const drawing = h.div
      .style({ display: "contents" })
      .onMount(Present({ host: h.props.host, value, drawable }));
    if (!value)
      return drawing.children(
        h.p
          .attr("data-lf-datum", "unavailable")
          .children("Waiting for pull request data."),
      );
    if (!drawable) return drawing;

    const identity = `${value.repository}#${value.number}`;
    const checks = Object.entries(value.checks).sort(([a], [b]) => a.localeCompare(b));
    return drawing.children(
      h.article
        .key(identity)
        .class("pr-brief")
        .attr(
          "aria-label",
          `${value.repository} pull request ${value.number}: ${value.title}`,
        )
        .attr("data-lf-datum", identity)
        .attr("data-lf-identity", identity)
        .children(
          h.header.children(
            h.p.children(`${value.repository} · PR #${value.number} · ${value.status}`),
            h.h3.children(value.title),
            h.p.children(`Opened by ${value.author}`),
            h.p.children(`${value.base} → ${value.head} · revision ${value.revision}`),
          ),
          h.dl
            .class("lf-facts")
            .children(
              h.dt.children("Files"),
              h.dd.children(String(value.diff.files)),
              h.dt.children("Added"),
              h.dd.children(`+${value.diff.additions}`),
              h.dt.children("Deleted"),
              h.dd.children(`−${value.diff.deletions}`),
              h.dt.children("Commits"),
              h.dd.children(String(value.diff.commits)),
            ),
          h.section
            .class("pr-description")
            .children(
              h.h4.children("Author's description"),
              h.div.prop(
                "innerHTML",
                renderMarkdown(
                  value.description || "No description was provided by the author.",
                  pageLinks,
                ),
              ),
            ),
          h.table
            .class("pr-checks")
            .children(
              h.caption.children("Observed checks"),
              h.tbody.children(
                checks.length
                  ? checks.map(([name, status]) =>
                      h.tr
                        .key(name)
                        .children(
                          h.th.attr("scope", "row").children(name),
                          h.td.children(
                            h.small
                              .class("lf-tag", TONES.get(status) ?? "")
                              .children(status),
                          ),
                        ),
                    )
                  : h.tr.children(h.td.children("No checks reported")),
              ),
            ),
          h.p
            .class("pr-observed")
            .children("Observed ", Age(h).attr("datetime", value.observedAt)),
        ),
    );
  },
});

defineWidget("lf-pr-brief", PrBrief, {
  properties: ["value"],
  inputs: (host) => ({ host }),
});
