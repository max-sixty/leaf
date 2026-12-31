/* The review packet draws the forge facts from its bound value. The article's key
 * retains its nodes across updates to the same pull request, and its datum marks name
 * where the value came from, for comments. */
import {
  Effect,
  Equivalence,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  itemMarks,
  defineWidget,
  renderHost,
  InputReading,
  Tell,
  widgetProps,
} from "/runtime/effect-widget.js";
import { renderMarkdown } from "/runtime/lib/markdown.js";
import { highlightCode, pageLinks } from "/runtime/widget-api.js";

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

// Identical fields can come from different deliveries, so each is compared as itself.
const Value = Schema.NullOr(PullRequest).pipe(
  Schema.overrideToEquivalence(Equivalence.strictEqual),
);
const TONES = new Map([
  ["passed", "ok"],
  ["success", "ok"],
  ["failed", "danger"],
  ["failure", "danger"],
]);

// Dresses the code of each value the view draws, and takes the last dressing off as the
// Mount ends; a dressing repaints what an earlier one painted. The page waits on it,
// since the view holds the page's presentation until the value it shows is the one last
// dressed.
const Message = UiSchema.TaggedEnum({ Dressed: { value: Value } });
const Dress = Mount.makeStream(
  "DressPrBrief",
  { args: { value: Value } },
  (/** @type {HTMLElement} */ node, _args, changes) => {
    let release = () => {};
    return changes.pipe(
      Stream.mapEffect(({ value }) =>
        Effect.promise(() => highlightCode(node)).pipe(
          Effect.map((next) => {
            release = next;
            return Message.Dressed({ value });
          }),
        ),
      ),
      Stream.ensuring(Effect.sync(() => release())),
    );
  },
);

const PrBrief = Html.component({
  name: "PrBrief",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({ dressed: Value }),
  message: Message,
}).make({
  init: () => ({ dressed: null }),
  update: { Dressed: ($, { value }) => $.evolve({ dressed: () => value }) },
  view: (h, { dressed }) => {
    const value = h.props.value?.value ?? null;
    const origin = h.props.value?.origin ?? null;
    if (!value)
      return renderHost(h, (root) =>
        root
          .onMount(Dress({ value }))
          .children(
            h.p
              .attrs(itemMarks("unavailable", null))
              .children("Waiting for pull request data."),
          ),
      );

    const identity = `${value.repository}#${value.number}`;
    const checks = Object.entries(value.checks).sort(([a], [b]) => a.localeCompare(b));
    return renderHost(h, (root) =>
      root.onMount(Dress({ value })).children(
        h.article
          .key(identity)
          .class("pr-brief")
          .attr(
            "aria-label",
            `${value.repository} pull request ${value.number}: ${value.title}`,
          )
          .attrs(itemMarks(identity, origin, { identity }))
          .children(
            dressed !== value && Tell(h, { props: { busy: true } }),
            h.header.children(
              h.p.children(
                `${value.repository} · PR #${value.number} · ${value.status}`,
              ),
              h.h3.children(value.title),
              h.p.children(`Opened by ${value.author}`),
              h.p.children(
                `${value.base} → ${value.head} · revision ${value.revision}`,
              ),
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
      ),
    );
  },
});

export default defineWidget("lf-pr-brief", PrBrief);
