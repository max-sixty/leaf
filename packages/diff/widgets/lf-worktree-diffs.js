/* Compiled from lf-worktree-diffs.ts by build/typescript.mjs; edit that file. */ /* The collection's totals, drawn by an Effect UI component (runtime/effect-widget.js) from
 * the members' effective counts (explicit attributes or child `<lf-diff>` summaries), and
 * read again as a revision's members connect or a child diff updates. Unavailable
 * snapshots stay apart from the known totals. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { watchWorktreeDiffs, worktreeCounts } from "./lf-worktree.js";

const WorktreeDiffsProps = Schema.Struct({
  ...widgetProps,
  members: Schema.Number,
  known: Schema.Number,
  files: Schema.Number,
  binary: Schema.Number,
  additions: Schema.Number,
  deletions: Schema.Number,
});

const WorktreeDiffs = Html.component({
  name: "WorktreeDiffs",
  props: WorktreeDiffsProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { members, known, files, binary, additions, deletions } = h.props;
    // The overview stands in defineWidget's box before the members, so it and they
    // are items of the collection's one grid.
    return h.div
      .class("lf-worktree-overview")
      .attr("data-lf-gen", "1")
      .attr("data-lf-said", "")
      .children(
        h.strong
          .class("lf-worktree-total")
          .children(
            members
              ? `${members} ${members === 1 ? "worktree" : "worktrees"}`
              : "No worktrees supplied",
          ),
        h.span
          .class("lf-worktree-stats")
          .attr("hidden", known ? undefined : "")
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
          .attr("hidden", known === members ? "" : undefined)
          .children(`${members - known} unavailable`),
      );
  },
});

defineWidget("lf-worktree-diffs", WorktreeDiffs, {
  inputs: (host, { reread, signal }) => {
    const members = [...host.querySelectorAll(":scope > lf-worktree")];
    let known = 0;
    let files = 0;
    let binary = 0;
    let additions = 0;
    let deletions = 0;
    for (const member of members) {
      watchWorktreeDiffs(member, reread, signal);
      const counts = worktreeCounts(member);
      if (!counts) continue;
      known += 1;
      files += counts.files;
      binary += counts.binaryFiles;
      additions += counts.additions;
      deletions += counts.deletions;
    }
    return {
      members: members.length,
      known,
      files,
      binary,
      additions,
      deletions,
    };
  },
});
