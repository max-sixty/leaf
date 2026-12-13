/* One native disclosure from delivery through live updates, drawn by an Effect UI
 * component (runtime/effect-widget.js) from the snapshot's attributes and any child
 * `<lf-diff>` summary collected via `DiffSummaryShare`. The disclosure owns its open
 * state: the view writes `open` from the markup and never again while the markup says
 * the same, so the user's toggle stands. The author's evidence stands in the
 * disclosure's body inside `.lf-worktree-body`, drawn via `drawAuthored`. */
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
  type SourceNode,
  widgetProps,
} from "/runtime/effect-widget.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { DiffSummaryReport, DiffSummaryShare, type DiffSummary } from "./lf-diff.js";

const COUNT_ATTRS = ["files", "additions", "deletions", "binary-files"] as const;

export const WorktreeSummaryReport = Schema.Struct({
  known: Schema.Boolean,
  files: Schema.Number,
  additions: Schema.Number,
  deletions: Schema.Number,
  binaryFiles: Schema.Number,
});
export type WorktreeSummaryReport = typeof WorktreeSummaryReport.Type;

/** Shared upward report from `<lf-worktree>` to its enclosing `<lf-worktree-diffs>`. */
export const WorktreeSummaryShare = Component.sharedKey({
  name: "WorktreeSummary",
  schema: Schema.Null,
  reports: WorktreeSummaryReport,
});

function countChildDiffs(children: readonly SourceNode[] | undefined): number {
  if (!children) return 0;
  let total = 0;
  for (const child of children) {
    if (typeof child === "string") continue;
    if (child.tag === "lf-diff") {
      total += 1;
      continue;
    }
    if (child.tag === "lf-worktree" || child.tag === "template" || child.opaque)
      continue;
    total += countChildDiffs(child.children);
  }
  return total;
}

const DiffScopeMsg = UiSchema.TaggedEnum({
  Collected: { reports: Schema.Array(DiffSummaryReport) },
});

const DiffSummaryScope = Html.component({
  name: "DiffSummary",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: DiffScopeMsg,
  events: DiffScopeMsg,
  shares: {
    key: DiffSummaryShare,
    schema: Schema.Null,
    value: () => null,
    collects: {
      schema: DiffSummaryReport,
      onChange: (reports) => DiffScopeMsg.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    Collected: ($, { reports }) => $.emit(DiffScopeMsg.Collected({ reports })),
  },
  parts: () => ({}),
});

const WorktreeProps = Schema.Struct(widgetProps);
type WorktreeProps = typeof WorktreeProps.Type;

const WorktreeModel = Schema.Struct({
  diffs: Schema.Array(DiffSummaryReport),
});
type WorktreeModel = typeof WorktreeModel.Type;

const WorktreeMsg = UiSchema.TaggedEnum({
  CollectedDiffs: { reports: Schema.Array(DiffSummaryReport) },
});

/** Effective counts for an `<lf-worktree>` from its authored attributes and collected
 *  child `<lf-diff>` summaries: null when `unavailable`, when `changed` has neither count
 *  attributes nor a child `<lf-diff>`, or when `changed` relies on a child `<lf-diff>`
 *  whose summary is still pending or refused; otherwise explicit attributes win over
 *  child `<lf-diff>` totals (or `0` when `clean`). */
export function resolveWorktreeCounts(
  attrs: Readonly<Record<string, string>>,
  expectedDiffs: number,
  reports: readonly DiffSummaryReport[],
): DiffSummary | null {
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
  const pick = (attr: string, fallback: number) =>
    Object.hasOwn(attrs, attr) ? Number(attrs[attr]) : fallback;
  return {
    files: pick("files", derived.files),
    additions: pick("additions", derived.additions),
    deletions: pick("deletions", derived.deletions),
    binaryFiles: pick("binary-files", derived.binaryFiles),
  };
}

function worktreeSummaryOf(
  model: WorktreeModel,
  props: WorktreeProps,
): WorktreeSummaryReport {
  const attrs = props.attrs ?? {};
  const expectedDiffs = countChildDiffs(props.children);
  const counts = resolveWorktreeCounts(attrs, expectedDiffs, model.diffs);
  return counts
    ? { known: true, ...counts }
    : { known: false, files: 0, additions: 0, deletions: 0, binaryFiles: 0 };
}

// Tells the page, with an `error` event on the worktree's own element, once its markup
// says it changed and gives neither counts nor an `<lf-diff>` to count.
const ReportMissingCounts = Mount.make(
  "WorktreeMissingCounts",
  { args: { missing: Schema.Boolean } },
  (host: HTMLElement, initial, changes) =>
    Effect.gen(function* () {
      let reported = false;
      const sync = (missing: boolean) => {
        if (!missing || reported) return;
        reported = true;
        reportFailure(
          host,
          new Error(
            "A changed worktree without an <lf-diff> needs explicit count attributes",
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
  props: WorktreeProps,
  model: WorktreeModel,
  message: WorktreeMsg,
  reads: {
    collection: {
      provider: WorktreeSummaryShare,
      optional: true,
      report: (model, props) => worktreeSummaryOf(model, props),
    },
  },
}).make({
  init: () => ({ diffs: [] }),
  update: {
    CollectedDiffs: ($, { reports }) => $.evolve({ diffs: () => reports }),
  },
  view: (h, model) => {
    const attrs = h.props.attrs ?? {};
    const label = attrs.label ?? "";
    const path = attrs.path ?? "";
    const branch = attrs.branch;
    const head = attrs.head;
    const identity = [branch || (head ? "Detached HEAD" : null), head?.slice(0, 8)]
      .filter(Boolean)
      .join(" · ");
    const status = attrs.status ?? "";
    const expectedDiffs = countChildDiffs(h.props.children);
    const counts = resolveWorktreeCounts(attrs, expectedDiffs, model.diffs);
    const missingCounts =
      status === "changed" && counts === null && expectedDiffs === 0;
    const known = counts !== null;
    const files = counts?.files ?? 0;
    const binary = counts?.binaryFiles ?? 0;
    const additions = String(counts?.additions ?? 0);
    const deletions = String(counts?.deletions ?? 0);
    const open = Object.hasOwn(attrs, "open");
    // Counts already say a row changed; only Clean/Unavailable need another word.
    const word =
      status === "clean" ? "Clean" : status === "unavailable" ? "Unavailable" : null;
    return drawRoot(h, (root) =>
      root.onMount(ReportMissingCounts({ missing: missingCounts })).children(
        h.details
          .class("lf-worktree-disclosure")
          .attr("data-lf-gen", "1")
          .attr("open", open ? "" : undefined)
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
                h.span
                  .class("lf-worktree-stats")
                  .children(
                    !known
                      ? []
                      : [
                          h.span.children(`${files} ${files === 1 ? "file" : "files"}`),
                          h.span
                            .class("lf-worktree-additions")
                            .children(`+${additions}`),
                          h.span
                            .class("lf-worktree-deletions")
                            .children(`−${deletions}`),
                          binary
                            ? h.span
                                .class("lf-worktree-binary")
                                .children(`${binary} binary`)
                            : null,
                        ],
                  ),
              ),
            h.div
              .class("lf-worktree-path")
              .attr("data-lf-gen", "1")
              .attr("data-lf-said", "")
              .children(h.span.children("Worktree"), " ", h.code.children(path)),
            h.div
              .class("lf-worktree-body")
              .attr("data-lf-authored", "")
              .children(
                DiffSummaryScope(h, {
                  key: "diffs",
                  props: {},
                  onEmit: {
                    Collected: ({ reports }) => WorktreeMsg.CollectedDiffs({ reports }),
                  },
                  view: () => contents(h, drawSource(h, h.props.children ?? [])),
                }),
              ),
          ),
      ),
    );
  },
});

export default defineWidget("lf-worktree", Worktree);
