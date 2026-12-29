/* Compiled from lf-worktree.ts by build/typescript.mjs; edit that file. */ /* One native disclosure from delivery through live updates, drawn by an Effect UI
 * component (runtime/effect-widget.js) from the snapshot's attributes and any child
 * `<lf-diff>` summary collected via `DiffSummaryShare`, through which it reports its own
 * counts to the collection around it (`WorktreeCounts`). The disclosure owns its open
 * state: the view writes `open` from the markup and never again while the markup says
 * the same, so the user's toggle stands. The author's evidence stands in the
 * disclosure's body, inside `[data-lf-authored]`. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,

  widgetProps,
} from "/runtime/effect-widget.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { walkSourceElements } from "/runtime/lib/source-nodes.js";
import { counted, signedCount } from "/runtime/lib/words.js";
import { DiffSummaryReport, DiffSummaryShare,                  } from "./lf-diff.js";

const COUNT_ATTRS = ["files", "additions", "deletions", "binary-files"]         ;

function countChildDiffs(children                                   )         {
  let total = 0;
  for (const node of walkSourceElements(
    children,
    ({ tag }) => tag === "lf-diff" || tag === "lf-worktree",
  ))
    if (node.tag === "lf-diff") total += 1;
  return total;
}

/** Effective counts for an `<lf-worktree>` from its authored attributes and collected
 *  child `<lf-diff>` summaries: null when `unavailable`, when `changed` has neither count
 *  attributes nor a child `<lf-diff>`, or when `changed` relies on a child `<lf-diff>`
 *  whose summary is still pending or refused; otherwise explicit attributes win over
 *  child `<lf-diff>` totals (or `0` when `clean`). */
export function resolveWorktreeCounts(
  attrs                                  ,
  expectedDiffs        ,
  reports                              ,
)                     {
  const status = attrs.status ?? "";
  if (status === "unavailable") return null;
  const derived = { files: 0, additions: 0, deletions: 0, binaryFiles: 0 };
  if (status !== "clean") {
    if (expectedDiffs === 0 && COUNT_ATTRS.every((attr) => !Object.hasOwn(attrs, attr)))
      return null;
    const needsDerived = ["files", "additions", "deletions"].some(
      (attr) => !Object.hasOwn(attrs, attr),
    );
    if (needsDerived && reports.length < expectedDiffs) return null;
    for (const { summary } of reports) {
      if (!summary) {
        if (needsDerived) return null;
        continue;
      }
      derived.files += summary.files;
      derived.additions += summary.additions;
      derived.deletions += summary.deletions;
      derived.binaryFiles += summary.binaryFiles;
    }
  }
  const pick = (attr        , fallback        ) =>
    Object.hasOwn(attrs, attr) ? Number(attrs[attr]) : fallback;
  return {
    files: pick("files", derived.files),
    additions: pick("additions", derived.additions),
    deletions: pick("deletions", derived.deletions),
    binaryFiles: pick("binary-files", derived.binaryFiles),
  };
}

const CountsMsg = UiSchema.TaggedEnum({ Collected: {} });

/** Holds the summaries of the `<lf-diff>`s below it, and reports the worktree's counts
 *  to the collection above it. */
const WorktreeCounts = Html.component({
  name: "DiffSummary",
  props: Schema.Struct({
    attrs: Schema.Record(Schema.String, Schema.String),
    expectedDiffs: Schema.Number,
  }),
  model: Schema.Array(DiffSummaryReport),
  message: CountsMsg,
  reads: {
    collection: {
      provider: DiffSummaryShare,
      optional: true,
      report: (reports, { attrs, expectedDiffs }) => ({
        summary: resolveWorktreeCounts(attrs, expectedDiffs, reports),
      }),
    },
  },
  shares: {
    key: DiffSummaryShare,
    schema: Schema.Null,
    value: () => null,
    collects: { schema: DiffSummaryReport, onChange: () => CountsMsg.Collected() },
  },
}).make({
  init: () => [],
  update: { Collected: ($) => $.set($.collected) },
  parts: ({ props: { attrs, expectedDiffs } }, reports) => ({
    counts: resolveWorktreeCounts(attrs, expectedDiffs, reports),
  }),
});

/** Counts as a worktree's row and its collection's total both say them. */
export const drawCounts =      (h             , counts                    ) =>
  h.span
    .class("lf-worktree-stats")
    .children(
      counts && [
        h.span.children(counted(counts.files, "file")),
        h.span.class("lf-diff-additions").children(signedCount("+", counts.additions)),
        h.span.class("lf-diff-deletions").children(signedCount("−", counts.deletions)),
        counts.binaryFiles ? h.span.children(`${counts.binaryFiles} binary`) : null,
      ],
    );

// Tells the page, with an `error` event on the worktree's own element, once its markup
// says it changed and gives neither counts nor an `<lf-diff>` to count.
const ReportMissingCounts = Mount.make(
  "WorktreeMissingCounts",
  { args: { missing: Schema.Boolean } },
  (host             , initial, changes) =>
    Effect.gen(function* () {
      let reported = false;
      const sync = (missing         ) => {
        if (!missing || reported) return;
        reported = true;
        reportFailure(
          host,
          new Error(
            "A changed worktree without an <lf-diff> needs its files, additions and deletions attributes",
          ),
        );
      };
      sync(initial.missing);
      yield* Stream.runForEach(Stream.drop(changes, 1), ({ missing }) =>
        Effect.sync(() => sync(missing)),
      );
      return Component.noop;
    }),
);

export const Worktree = Html.component({
  name: "Worktree",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const attrs = h.props.attrs ?? {};
    const { label = "", path = "", branch, head, status } = attrs;
    const identity = [branch || (head ? "Detached HEAD" : null), head?.slice(0, 8)]
      .filter(Boolean)
      .join(" · ");
    const expectedDiffs = countChildDiffs(h.props.children);
    const missing =
      status === "changed" &&
      expectedDiffs === 0 &&
      resolveWorktreeCounts(attrs, 0, []) === null;
    // Counts already say a row changed; only Clean/Unavailable need another word.
    const word =
      status === "clean" ? "Clean" : status === "unavailable" ? "Unavailable" : null;
    return drawRoot(h, (root) =>
      root.onMount(ReportMissingCounts({ missing })).children(
        WorktreeCounts(h, {
          key: "counts",
          props: { attrs, expectedDiffs },
          view: ({ counts }) =>
            h.details
              .class("lf-worktree-disclosure")
              .attr("data-lf-gen", "1")
              .attr("open", attrs.open)
              .attr("data-lf-open-key", "fold")
              .children(
                h.summary
                  .class("lf-worktree-summary lf-disclosure-marker")
                  .attr("data-lf-gen", "1")
                  .attr("data-lf-said", "")
                  .children(
                    h.span
                      .class("lf-worktree-identity")
                      .children(
                        h.strong.class("lf-worktree-label").children(label),
                        " ",
                        h.span.class("lf-worktree-ref").children(identity),
                      ),
                    word && h.span.class("lf-worktree-status").children(word),
                    drawCounts(h, counts),
                  ),
                h.div
                  .class("lf-worktree-path")
                  .attr("data-lf-gen", "1")
                  .attr("data-lf-said", "")
                  .children(
                    h.span.children("Worktree"),
                    " ",
                    h.code.class("lf-worktree-dir").children(path),
                  ),
                h.div
                  .attr("data-lf-authored", "")
                  .style({ display: "contents" })
                  .children(drawSource(h, h.props.children ?? [])),
              ),
        }),
      ),
    );
  },
});

export default defineWidget("lf-worktree", Worktree);
