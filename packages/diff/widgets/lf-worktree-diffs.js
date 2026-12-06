/* Compiled from lf-worktree-diffs.ts by build/typescript.mjs; edit that file. */ /* The collection's totals, drawn by an Effect UI component (runtime/effect-widget.js) from
 * the members' supplied `Source` attributes, never their rendered labels or patch text,
 * and drawn ahead of the authored `<lf-worktree>` members in the collection's one grid.
 * Unavailable snapshots stay apart from the known totals. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawAuthored,
  widgetProps,

} from "/runtime/effect-widget.js";

const WorktreeDiffsProps = Schema.Struct(widgetProps);

export const WorktreeDiffs = Html.component({
  name: "WorktreeDiffs",
  props: WorktreeDiffsProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const children = h.props.children ?? [];
    const members = children.filter(
      (child)                         =>
        typeof child !== "string" && child.tag === "lf-worktree",
    );
    const known = members.filter((member) => member.attrs.status !== "unavailable");
    const sum = (attribute        ) =>
      known.reduce((total, member) => total + Number(member.attrs[attribute] ?? 0), 0);
    const memberCount = members.length;
    const knownCount = known.length;
    const files = sum("files");
    const binary = sum("binary-files");
    const additions = sum("additions");
    const deletions = sum("deletions");
    // The overview stands before the authored members inside display: contents boxes, so
    // it and every `<lf-worktree>` are items of the collection's one grid.
    return h.div.style({ display: "contents" }).children(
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
      drawAuthored(h, children),
    );
  },
});

export default defineWidget("lf-worktree-diffs", WorktreeDiffs);
