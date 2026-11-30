/* Compiled from lf-worktree-diffs.ts by build/typescript.mjs; edit that file. */ /* The collection's totals, drawn by an Effect UI component (runtime/effect-widget.js) from
 * the members' supplied scalars, never their rendered labels or patch text, and read
 * again as a revision's members connect. Unavailable snapshots stay apart from the
 * known totals. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";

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
  statics: { lfPatch: "members" },
  inputs: (host) => {
    const members = [...host.querySelectorAll(":scope > lf-worktree")];
    const known = members.filter(
      (member) => member.getAttribute("status") !== "unavailable",
    );
    const sum = (attribute        ) =>
      known.reduce(
        (total, member) => total + Number(member.getAttribute(attribute) ?? 0),
        0,
      );
    return {
      members: members.length,
      known: known.length,
      files: sum("files"),
      binary: sum("binary-files"),
      additions: sum("additions"),
      deletions: sum("deletions"),
    };
  },
});
