/* Compiled from lf-worktree-diffs.ts by build/typescript.mjs; edit that file. */ /* The collection's totals, drawn by an Effect UI component (runtime/effect-widget.js) from
 * its `<lf-worktree>` members' effective counts (explicit attributes or derived child
 * `<lf-diff>` summaries collected via `DiffSummaryShare`), drawn ahead of the
 * authored `<lf-worktree>` members in the collection's one grid. Unavailable snapshots
 * stay apart from the known totals. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { counted } from "/runtime/lib/words.js";
import { DiffSummaryReport, DiffSummaryShare,                  } from "./lf-diff.js";
import { drawCounts } from "./lf-worktree.js";

const MemberCounts = Html.component({
  name: "DiffSummary",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    key: DiffSummaryShare,
    schema: Schema.Null,
    value: () => null,
    collects: { schema: DiffSummaryReport },
  },
}).make({
  init: () => null,
  update: {},
  parts: ({ collected }) => ({
    known: collected.flatMap(({ summary }) => summary ?? []),
  }),
});

export const WorktreeDiffs = Html.component({
  name: "WorktreeDiffs",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const children = h.props.children ?? [];
    const members = children.filter(
      (child) => typeof child !== "string" && child.tag === "lf-worktree",
    ).length;
    const total = (known                        , count                   ) =>
      known.reduce((sum, summary) => sum + summary[count], 0);
    // The overview stands directly before the authored members, so it and every
    // `<lf-worktree>` are direct items of the collection's one grid.
    return drawRoot(h, (root) =>
      root.children(
        MemberCounts(h, {
          key: "worktrees",
          props: {},
          view: ({ known }) =>
            contents(h, [
              h.div
                .class("lf-worktree-overview")
                .attr("data-lf-gen", "1")
                .attr("data-lf-said", "")
                .children(
                  h.strong
                    .class("lf-worktree-total")
                    .children(
                      members ? counted(members, "worktree") : "No worktrees supplied",
                    ),
                  known.length
                    ? drawCounts(h, {
                        files: total(known, "files"),
                        additions: total(known, "additions"),
                        deletions: total(known, "deletions"),
                        binaryFiles: total(known, "binaryFiles"),
                      })
                    : null,
                  known.length === members
                    ? null
                    : h.span
                        .class("lf-worktree-unavailable")
                        .children(`${members - known.length} not counted`),
                ),
              ...drawSource(h, children),
            ]),
        }),
      ),
    );
  },
});

export default defineWidget("lf-worktree-diffs", WorktreeDiffs);
