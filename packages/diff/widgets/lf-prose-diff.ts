/* lf-prose-diff: a rendered Markdown diff between two texts of a document, drawn in
 * the light DOM so the reading theme, word selection, passage comments, and syntax /
 * math dressing apply directly to the prose.
 *
 * Inputs reuse the existing `text-document` contract (`before` + `after` or `for`, the
 * same bindings `lf-diff` accepts), so a prose diff can compare two snapshots or follow
 * a live editor (`lf-file-editor` / `lf-draft`) with no new data contract.
 *
 * The view reads each text as a Markdown file with its HTML (`markdownSource`), diffs
 * the two readings into Source (`diffProse`), folds long unchanged stretches into
 * native `<details>` (`foldProse`) and draws the result as the page draws Source
 * (`drawSource`), which dresses whole code blocks and formulas. It builds all of that
 * again only when the texts or the folds change (`h.lazy`). Which folds stand open is
 * the Model's: Expand all or Collapse all sets every fold, and the reader's own
 * toggles turn single ones from that, by the fold's name, so a fold keeps its state as
 * the texts change elsewhere. */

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
} from "/runtime/effect-widget.js";
import { actionPress } from "/runtime/lib/controls.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { counted } from "/runtime/lib/words.js";
import type { DataTextDocument } from "../../../browser/types/contract.js";
import { diffProse, foldProse, type ProseFold } from "./prose-diff.js";

function textOf(doc: DataTextDocument): string {
  return typeof doc === "string" ? doc : doc.text;
}

function nameOf(doc: DataTextDocument): string | null {
  return typeof doc === "string" ? null : doc.name;
}

const TextDocument = strictRef(
  (value: unknown): value is DataTextDocument =>
    typeof value === "string" || (typeof value === "object" && value !== null),
);

const ProseDiffProps = Schema.Struct({
  ...widgetProps,
  beforeText: Schema.optional(Schema.NullOr(TextDocument)),
  afterText: Schema.optional(Schema.NullOr(TextDocument)),
});

const ProseDiffModel = Schema.Struct({
  // Each fold stands open while `unfolded` holds, unless the reader turned it.
  unfolded: Schema.Boolean,
  turned: Schema.Array(Schema.String),
});
type ProseDiffModel = typeof ProseDiffModel.Type;

export const ProseDiffMessage = UiSchema.TaggedEnum({
  ToggledFold: { fold: Schema.String, open: Schema.Boolean },
  ClickedToggleAll: { open: Schema.Boolean },
});
type ProseDiffMessage = typeof ProseDiffMessage.Type;

const isOpen = (model: ProseDiffModel, fold: string) =>
  model.unfolded !== model.turned.includes(fold);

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

const drawFold = (h: Html.H<ProseDiffMessage>, fold: ProseFold, open: boolean) =>
  h.details
    .key(fold.fold)
    .class("lf-prose-diff-fold")
    .open(open)
    .on("toggle", ({ open }) => ProseDiffMessage.ToggledFold({ fold: fold.fold, open }))
    .children(
      h.summary
        .class("lf-prose-diff-fold-summary lf-disclosure-marker")
        .children(counted(fold.count, "unchanged section")),
      h.div.class("lf-prose-diff-fold-body").children(drawSource(h, fold.nodes)),
    );

const drawProseDiff = (
  h: Html.H<ProseDiffMessage>,
  before: DataTextDocument | null,
  after: DataTextDocument | null,
  model: ProseDiffModel,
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
    markdownSource(textOf(before), "before", { html: true }),
    markdownSource(textOf(after), "after", { html: true }),
  );
  const parts = foldProse(blocks);
  const folds = parts.filter((part): part is ProseFold => "fold" in part);
  const expand = folds.some((fold) => !isOpen(model, fold.fold));
  const title = nameOf(after) || nameOf(before);
  return frame.children(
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
            ).on("click", ProseDiffMessage.ClickedToggleAll({ open: expand }))
          : null,
      ),
    h.div
      .key("body")
      .class("lf-prose-diff-body lf-markdown-body")
      .children(
        parts.map((part) =>
          "fold" in part
            ? drawFold(h, part, isOpen(model, part.fold))
            : drawSource(h, part),
        ),
      ),
  );
};

export const ProseDiff = Html.component({
  name: "ProseDiff",
  props: ProseDiffProps,
  model: ProseDiffModel,
  message: ProseDiffMessage,
}).make({
  init: () => ({ unfolded: false, turned: [] }),
  update: {
    ToggledFold: ($, { fold, open }) => {
      const turned = $.model.turned.includes(fold);
      return open === ($.model.unfolded !== turned)
        ? $
        : $.evolve({
            turned: turned
              ? $.model.turned.filter((name) => name !== fold)
              : [...$.model.turned, fold],
          });
    },
    ClickedToggleAll: ($, { open }) =>
      $.evolve({ unfolded: open, turned: [] }).run(
        Announce.make({
          words: `${open ? "Expanded" : "Collapsed"} all unchanged sections`,
        }),
      ),
  },
  view: (h, model) =>
    h.lazy(drawProseDiff, h.props.beforeText ?? null, h.props.afterText ?? null, model),
});

export default defineWidget("lf-prose-diff", ProseDiff);
