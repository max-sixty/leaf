/* lf-prose-diff: a rendered Markdown diff between two texts of a document, drawn in
 * the light DOM so the reading theme, word selection, passage comments, and syntax /
 * math dressing apply directly to the prose.
 *
 * Inputs reuse the existing `text-document` contract (`before` + `after` or `for`, the
 * same bindings `lf-diff` accepts), so a prose diff can compare two snapshots or follow
 * a live editor (`lf-file-editor` / `lf-draft`) with no new data contract.
 *
 * The view reads each text as a Markdown file with its HTML (`markdownFileFragment`)
 * into Source (`markdownSource`), diffs the two readings (`diffProse`) and folds long
 * unchanged stretches (`foldProse`), again only when a text changes (`h.lazy`).
 * `FoldedProse` draws the result as the page draws Source (`drawSource`), which
 * dresses whole code blocks and formulas, beneath its toolbar, and owns which folds
 * stand open: the reader's toggles and Expand all or Collapse all, which sets the folds
 * it shows. A fold keeps its state by its name as the texts change elsewhere, and one a
 * change makes or brings back arrives closed. */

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
  Announce,
  defineWidget,
  drawSource,
  markdownSource,
  widgetProps,
  type SourceElement,
} from "/runtime/effect-widget.js";
import { pageLinks } from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { contents, strictRef } from "/runtime/lib/effect-helpers.js";
import { markdownFileFragment } from "/runtime/lib/markdown-file.js";
import { counted } from "/runtime/lib/words.js";
import type { DataTextDocument } from "../../../browser/types/contract.js";
import { diffProse, foldProse, type ProseFold } from "./prose-diff.js";

function textOf(doc: DataTextDocument): string {
  return typeof doc === "string" ? doc : doc.text;
}

function nameOf(doc: DataTextDocument): string | null {
  return typeof doc === "string" ? null : doc.name;
}

/** A text's reading as Source, keyed after `side`. A code block's Source holds its
 * markup whole, beyond the diff's reach, so the ids in it go first, as a file's preview
 * takes them out: a second copy would repeat them, and a file's anchor would stand
 * before the page's own. */
function readingOf(doc: DataTextDocument, side: string) {
  const reading = markdownFileFragment(textOf(doc), pageLinks);
  for (const named of reading.querySelectorAll("pre [id], pre a[name]")) {
    named.removeAttribute("id");
    if (named.localName === "a") named.removeAttribute("name");
  }
  return markdownSource(reading, side);
}

const TextDocument = strictRef(
  (value: unknown): value is DataTextDocument =>
    typeof value === "string" || (typeof value === "object" && value !== null),
);

type ProsePart = SourceElement | ProseFold;

const ProseParts = strictRef((value: unknown): value is readonly ProsePart[] =>
  Array.isArray(value),
);

const foldsOf = (parts: readonly ProsePart[]) =>
  parts.filter((part): part is ProseFold => "fold" in part);

export const FoldedProseMessage = UiSchema.TaggedEnum({
  ToggledFold: { fold: Schema.String, open: Schema.Boolean },
  ClickedToggleAll: {},
  ChangedParts: {},
});
type FoldedProseMessage = typeof FoldedProseMessage.Type;

const drawPart = (h: Html.H<FoldedProseMessage>, part: ProsePart, open: boolean) =>
  "fold" in part
    ? h.details
        .key(part.fold)
        .class("lf-prose-diff-fold")
        .open(open)
        .on("toggle", ({ open }) =>
          FoldedProseMessage.ToggledFold({ fold: part.fold, open }),
        )
        .children(
          h.summary
            .class("lf-prose-diff-fold-summary lf-disclosure-marker")
            .children(counted(part.count, "unchanged section")),
          h.div.class("lf-prose-diff-fold-body").children(drawSource(h, part.nodes)),
        )
    : drawSource(h, part);

/** The diff's toolbar and body, given what the texts' comparison made of them, with
 * which folds stand open (`open`, by name). */
export const FoldedProse = Html.component({
  name: "FoldedProse",
  props: Schema.Struct({
    title: Schema.NullOr(Schema.String),
    changedBlocks: Schema.Number,
    parts: ProseParts,
  }),
  model: Schema.Struct({ open: Schema.Array(Schema.String) }),
  message: FoldedProseMessage,
}).make({
  init: () => ({ open: [] }),
  // A fold no longer shown is forgotten, so it arrives closed if it comes back.
  onPropsChange: (props, previous) =>
    props.parts === previous.parts ? undefined : FoldedProseMessage.ChangedParts(),
  update: {
    ToggledFold: ($, { fold, open }) =>
      open === $.model.open.includes(fold)
        ? $
        : $.evolve({
            open: open
              ? [...$.model.open, fold]
              : $.model.open.filter((name) => name !== fold),
          }),
    ClickedToggleAll: ($) => {
      const folds = foldsOf($.props.parts).map((part) => part.fold);
      const expand = folds.some((fold) => !$.model.open.includes(fold));
      return $.evolve({ open: expand ? folds : [] }).run(
        Announce.make({
          words: `${expand ? "Expanded" : "Collapsed"} all unchanged sections`,
        }),
      );
    },
    ChangedParts: ($) => {
      const shown = new Set(foldsOf($.props.parts).map((part) => part.fold));
      const open = $.model.open.filter((fold) => shown.has(fold));
      return open.length === $.model.open.length ? $ : $.evolve({ open });
    },
  },
  view: (h, { open }) => {
    const { title, changedBlocks, parts } = h.props;
    const folds = foldsOf(parts);
    const expand = folds.some((fold) => !open.includes(fold.fold));
    return contents(h, [
      h.div
        .key("head")
        .class("lf-prose-diff-head")
        .children(
          h.div
            .class("lf-prose-diff-title")
            .children(
              title ? h.code.class("lf-prose-diff-name").children(title) : null,
              h.span
                .class("lf-prose-diff-summary")
                .children(
                  changedBlocks === 0
                    ? "No changes"
                    : counted(changedBlocks, "changed block"),
                ),
            ),
          folds.length > 0
            ? actionPress(
                h,
                "symbol",
                "lf-prose-diff-toggle",
                folds.length === 1
                  ? `${expand ? "Expand" : "Collapse"} unchanged section`
                  : `${expand ? "Expand" : "Collapse"} all ${folds.length} unchanged sections`,
                { action: expand ? "expand-all" : "collapse-all" },
              ).on("click", FoldedProseMessage.ClickedToggleAll())
            : null,
        ),
      h.div
        .key("body")
        .class("lf-prose-diff-body lf-markdown-body")
        .children(
          parts.map((part) =>
            h.lazy(drawPart, part, "fold" in part && open.includes(part.fold)),
          ),
        ),
    ]);
  },
});

// The text a seat's stamp names (host/widget-seat.js, `handleDrawn`), reported to the
// seat as the view draws it, as lf-diff does. The report rises from the view's own
// node to the nearest `drawn` handler, which is this widget's seat.
const ReportDrawn = Mount.make(
  "ReportProseDiffDrawn",
  { args: { afterText: Schema.NullOr(TextDocument) } },
  (node: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, ({ afterText }) =>
      Effect.sync(() =>
        node.dispatchEvent(
          new CustomEvent("drawn", { bubbles: true, detail: { afterText } }),
        ),
      ),
    ).pipe(Effect.as(Component.noop)),
);

const drawProseDiff = (
  h: Html.H<never>,
  before: DataTextDocument | null,
  after: DataTextDocument | null,
) => {
  const frame = h.div
    .class("lf-prose-diff-frame")
    .attr("data-lf-gen", "1")
    .onMount(ReportDrawn({ afterText: before !== null ? after : null }));
  if (before === null || after === null)
    return frame.children(
      h.div
        .key("waiting")
        .class("lf-prose-diff-empty")
        .children("Waiting for before and after text."),
      h.div.key("body").class("lf-prose-diff-body lf-markdown-body"),
    );
  const { blocks, changedBlocks } = diffProse(
    readingOf(before, "before"),
    readingOf(after, "after"),
  );
  return frame.children(
    FoldedProse(h, {
      key: "diff",
      props: {
        title: nameOf(after) || nameOf(before),
        changedBlocks,
        parts: foldProse(blocks),
      },
    }),
  );
};

export const ProseDiff = Html.component({
  name: "ProseDiff",
  props: Schema.Struct({
    ...widgetProps,
    beforeText: Schema.optional(Schema.NullOr(TextDocument)),
    afterText: Schema.optional(Schema.NullOr(TextDocument)),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.lazy(drawProseDiff, h.props.beforeText ?? null, h.props.afterText ?? null),
});

export default defineWidget("lf-prose-diff", ProseDiff);
