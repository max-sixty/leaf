/* Compiled from lf-worktree-diffs.ts by build/typescript.mjs; edit that file. */ /* The collection's totals, drawn by an Effect UI component (runtime/effect-widget.js) from
 * its `<lf-worktree>` members' effective counts (explicit attributes or derived child
 * `<lf-diff>` summaries collected via `WorktreeSummaryShare`), drawn ahead of the
 * authored `<lf-worktree>` members in the collection's one grid. Unavailable snapshots
 * stay apart from the known totals. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,

  widgetProps,
} from "/runtime/effect-widget.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { WorktreeSummaryReport, WorktreeSummaryShare } from "./lf-worktree.js";

const ScopeMsg = UiSchema.TaggedEnum({
  Collected: { reports: Schema.Array(WorktreeSummaryReport) },
});

const WorktreeSummaryScope = Html.component({
  name: "WorktreeSummary",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: ScopeMsg,
  events: ScopeMsg,
  shares: {
    key: WorktreeSummaryShare,
    schema: Schema.Null,
    value: () => null,
    collects: {
      schema: WorktreeSummaryReport,
      onChange: (reports) => ScopeMsg.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    Collected: ($, { reports }) => $.emit(ScopeMsg.Collected({ reports })),
  },
  parts: () => ({}),
});

const WorktreeDiffsProps = Schema.Struct(widgetProps);
const WorktreeDiffsModel = Schema.Struct({
  reports: Schema.Array(WorktreeSummaryReport),
});
const WorktreeDiffsMsg = UiSchema.TaggedEnum({
  CollectedWorktrees: { reports: Schema.Array(WorktreeSummaryReport) },
});

export const WorktreeDiffs = Html.component({
  name: "WorktreeDiffs",
  props: WorktreeDiffsProps,
  model: WorktreeDiffsModel,
  message: WorktreeDiffsMsg,
}).make({
  init: () => ({ reports: [] }),
  update: {
    CollectedWorktrees: ($, { reports }) => $.evolve({ reports: () => reports }),
  },
  view: (h, model) => {
    const children = h.props.children ?? [];
    const members = children.filter(
      (child)                         =>
        typeof child !== "string" && child.tag === "lf-worktree",
    );
    const memberCount = members.length;
    let knownCount = 0;
    let files = 0;
    let binary = 0;
    let additions = 0;
    let deletions = 0;
    for (const report of model.reports) {
      if (!report.known) continue;
      knownCount += 1;
      files += report.files;
      binary += report.binaryFiles;
      additions += report.additions;
      deletions += report.deletions;
    }
    // The overview stands directly before the authored members, so it and every
    // `<lf-worktree>` are direct items of the collection's one grid.
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .class("lf-worktree-overview")
          .attr("data-lf-gen", "1")
          .attr("data-lf-said", "")
          .children(
            h.strong
              .class("lf-worktree-total")
              .children(
                memberCount
                  ? `${memberCount} ${memberCount === 1 ? "worktree" : "worktrees"}`
                  : "No worktrees supplied",
              ),
            h.span
              .class("lf-worktree-stats")
              .attr("hidden", knownCount ? undefined : "")
              .children(
                h.span.children(`${files} ${files === 1 ? "file" : "files"}`),
                h.span.class("lf-worktree-additions").children(`+${additions}`),
                h.span.class("lf-worktree-deletions").children(`−${deletions}`),
                h.span
                  .class("lf-worktree-binary")
                  .attr("hidden", binary ? undefined : "")
                  .children(`${binary} binary`),
              ),
            h.span
              .class("lf-worktree-unavailable")
              .attr("hidden", knownCount === memberCount ? "" : undefined)
              .children(`${memberCount - knownCount} unavailable`),
          ),
        WorktreeSummaryScope(h, {
          key: "worktrees",
          props: {},
          onEmit: {
            Collected: ({ reports }) =>
              WorktreeDiffsMsg.CollectedWorktrees({ reports }),
          },
          view: () => contents(h, drawSource(h, children)),
        }),
      ),
    );
  },
});

export default defineWidget("lf-worktree-diffs", WorktreeDiffs);
