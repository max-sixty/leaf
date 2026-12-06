/* Compiled from lf-worktree.ts by build/typescript.mjs; edit that file. */ /* One native disclosure from delivery through live updates, drawn by an Effect UI
 * component (runtime/effect-widget.js) from the snapshot's attributes. The disclosure owns
 * its open state: the view writes `open` from the markup and never again while the
 * markup says the same, so the user's toggle stands. The author's evidence stands in the
 * disclosure's body, drawn via `drawAuthored`. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawAuthored, widgetProps } from "/runtime/effect-widget.js";

const WorktreeProps = Schema.Struct(widgetProps);

export const Worktree = Html.component({
  name: "Worktree",
  props: WorktreeProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const attrs = h.props.attrs ?? {};
    const label = attrs.label ?? "";
    const path = attrs.path ?? "";
    const branch = attrs.branch;
    const head = attrs.head;
    const identity = [branch || (head ? "Detached HEAD" : null), head?.slice(0, 8)]
      .filter(Boolean)
      .join(" · ");
    const status = attrs.status ?? "";
    const files = Number(attrs.files ?? 0);
    const binary = Number(attrs["binary-files"] ?? 0);
    const additions = attrs.additions ?? "";
    const deletions = attrs.deletions ?? "";
    const open = Object.hasOwn(attrs, "open");
    // Counts already say a row changed; only Clean/Unavailable need another word.
    const word =
      status === "clean" ? "Clean" : status === "unavailable" ? "Unavailable" : null;
    return h.details
      .class("lf-worktree-disclosure")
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
                status === "unavailable"
                  ? []
                  : [
                      h.span.children(`${files} ${files === 1 ? "file" : "files"}`),
                      h.span.class("lf-worktree-additions").children(`+${additions}`),
                      h.span.class("lf-worktree-deletions").children(`−${deletions}`),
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
        drawAuthored(h, h.props.children ?? [], {
          class: "lf-worktree-body",
          style: {},
        }),
      );
  },
});

export default defineWidget("lf-worktree", Worktree);
