/* The review packet draws the forge facts from its bound value. The article's key
 * retains its nodes across updates to the same pull request. The committed article
 * reports the exact delivery it drew for comments. */
import {
  Component,
  Effect,
  Equivalence,
  Html,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { renderMarkdown } from "/runtime/lib/markdown.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { dressCode, pageLinks } from "/runtime/widget-api.js";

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
  Schema.overrideToEquivalence(Equivalence.strictEqual),
);
const TONES = new Map([
  ["passed", "ok"],
  ["success", "ok"],
  ["failed", "danger"],
  ["failure", "danger"],
]);

// A bound delivery redraws without sending an update message. The Mount reports each
// delivery the view drew, and holds the page's presentation while its code dresses.
const Present = Mount.makeStream(
  "PresentPrBrief",
  { args: { value: Value } },
  (/** @type {HTMLElement} */ node, _args, changes) =>
    Stream.mapEffect(changes, ({ value }) =>
      Effect.sync(() => {
        const host = /** @type {HTMLElement} */ (node.closest("lf-pr-brief"));
        host.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
        if (value) host.dispatchEvent(new PendingTaskEvent(dressCode(node)));
        return Component.noop;
      }),
    ),
);

const PrBrief = Html.component({
  name: "PrBrief",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Value),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const value = h.props.value ?? null;
    const drawing = h.div.style({ display: "contents" }).onMount(Present({ value }));
    if (!value)
      return drawing.children(
        h.p
          .attr("data-lf-datum", "unavailable")
          .children("Waiting for pull request data."),
      );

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
            .children("Observed ", h.el("lf-age").attr("datetime", value.observedAt)),
        ),
    );
  },
});

export default defineWidget("lf-pr-brief", PrBrief);
