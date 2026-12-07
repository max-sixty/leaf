/* One native disclosure from delivery through live updates, drawn by an Effect UI
 * component (runtime/effect-widget.js) from the snapshot's attributes and any child
 * `<lf-diff>` summary. The disclosure owns its open state: the view writes `open` from
 * the markup and never again while the markup says the same, so the user's toggle
 * stands. The author's evidence stands in the disclosure's body, in the place the view
 * holds it (`authored`). */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  authored,
  authoredProps,
  defineWidget,
  widgetProps,
} from "/runtime/effect-widget.js";
import type { DiffSummary } from "./lf-diff.js";

type DiffWithSummary = HTMLElement & { readonly summary?: DiffSummary | null };

const COUNT_ATTRS = ["files", "additions", "deletions", "binary-files"] as const;

function worktreeDiffsOf(host: Element): DiffWithSummary[] {
  return [...host.querySelectorAll<DiffWithSummary>("lf-diff")].filter(
    (diff) => diff.closest("lf-worktree") === host,
  );
}

/** Re-read when any child `<lf-diff>` inside `host` reports or updates its summary. */
export function watchWorktreeDiffs(
  host: Element,
  reread: () => void,
  signal: AbortSignal,
) {
  for (const diff of worktreeDiffsOf(host))
    diff.addEventListener("change", reread, { signal });
}

/** Effective counts for an `<lf-worktree>`: null when `unavailable`, when `changed`
 *  has neither count attributes nor a child `<lf-diff>`, or when `changed` relies on a
 *  child `<lf-diff>` whose summary is still pending or refused; otherwise explicit
 *  attributes winning over child `<lf-diff>` totals (or `0` when `clean`). */
export function worktreeCounts(host: Element): DiffSummary | null {
  const status = host.getAttribute("status");
  if (status === "unavailable") return null;
  const derived = { files: 0, additions: 0, deletions: 0, binaryFiles: 0 };
  if (status !== "clean") {
    const diffs = worktreeDiffsOf(host);
    if (!diffs.length && COUNT_ATTRS.every((attr) => !host.hasAttribute(attr)))
      return null;
    const needsDerived = ["files", "additions", "deletions"].some(
      (attr) => !host.hasAttribute(attr),
    );
    for (const diff of diffs) {
      const summary = diff.summary;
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
  const pick = (attr: string, fallback: number) => {
    const raw = host.getAttribute(attr);
    return raw === null ? fallback : Number(raw);
  };
  return {
    files: pick("files", derived.files),
    additions: pick("additions", derived.additions),
    deletions: pick("deletions", derived.deletions),
    binaryFiles: pick("binary-files", derived.binaryFiles),
  };
}

const WorktreeProps = Schema.Struct({
  ...widgetProps,
  ...authoredProps,
  label: Schema.String,
  path: Schema.String,
  identity: Schema.String,
  status: Schema.String,
  known: Schema.Boolean,
  files: Schema.Number,
  binary: Schema.Number,
  additions: Schema.String,
  deletions: Schema.String,
  open: Schema.Boolean,
});

const Worktree = Html.component({
  name: "Worktree",
  props: WorktreeProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const {
      label,
      path,
      identity,
      status,
      known,
      files,
      binary,
      additions,
      deletions,
    } = h.props;
    // Counts already say a row changed; only Clean/Unavailable need another word.
    const word =
      status === "clean" ? "Clean" : status === "unavailable" ? "Unavailable" : null;
    return h.details
      .class("lf-worktree-disclosure")
      .attr("open", h.props.open ? "" : undefined)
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
        h.div.class("lf-worktree-body").children(authored(h)),
      );
  },
});

defineWidget("lf-worktree", Worktree, {
  inputs: (host, { reread, signal }) => {
    watchWorktreeDiffs(host, reread, signal);
    const branch = host.getAttribute("branch");
    const head = host.getAttribute("head");
    const status = host.getAttribute("status") ?? "";
    const counts = worktreeCounts(host);
    if (status === "changed" && counts === null && !worktreeDiffsOf(host).length)
      throw new Error(
        "A changed worktree without an <lf-diff> needs explicit count attributes",
      );
    return {
      label: host.getAttribute("label") ?? "",
      path: host.getAttribute("path") ?? "",
      identity: [branch || (head ? "Detached HEAD" : null), head?.slice(0, 8)]
        .filter(Boolean)
        .join(" · "),
      status,
      known: counts !== null,
      files: counts?.files ?? 0,
      binary: counts?.binaryFiles ?? 0,
      additions: String(counts?.additions ?? 0),
      deletions: String(counts?.deletions ?? 0),
      open: host.hasAttribute("open"),
    };
  },
});
