/* lf-prose-diff: a rendered Markdown diff between two texts of a document, drawn in
 * the light DOM so the reading theme, word selection, passage comments, and syntax /
 * math dressing apply directly to the prose.
 *
 * Inputs reuse the existing `text-document` contract (`before` + `after` or `for`, the
 * same bindings `lf-diff` accepts), so a prose diff can compare two snapshots or follow
 * a live editor (`lf-file-editor` / `lf-draft`) with no new data contract.
 *
 * Markdown rendering (`markdownFileFragment`) is async and lazy; `RenderDiff` runs it
 * inside an Effect UI Mount, holds initial presentation via `HoldPresentation`, diffs
 * the sanitized fragments with `diffProseFragments`, folds long unchanged stretches
 * into native `<details>` elements (`buildFoldedProseTree`), and dresses whole code
 * blocks and math formulas with `dressCode`. */

import {
  Cause,
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Announce,
  defineWidget,
  HoldPresentation,
  widgetProps,
} from "/runtime/effect-widget.js";
import { dressCode, pageLinks } from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { loadMarkdown, markdownFileFragment } from "/runtime/lib/markdown.js";
import type { DataTextDocument } from "../../../browser/types/contract.js";
import { buildFoldedProseTree, diffProseFragments } from "./prose-diff.js";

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
  ready: Schema.Boolean,
  renderedBefore: Schema.NullOr(TextDocument),
  renderedAfter: Schema.NullOr(TextDocument),
  changedBlocks: Schema.Number,
  foldCount: Schema.Number,
  expand: Schema.Boolean,
});

export const ProseDiffMessage = UiSchema.TaggedEnum({
  Cleared: {},
  Rendered: {
    beforeText: Schema.NullOr(TextDocument),
    afterText: Schema.NullOr(TextDocument),
    changedBlocks: Schema.Number,
    foldCount: Schema.Number,
    expand: Schema.Boolean,
  },
  ClickedToggleAll: {},
  SyncedExpand: { expand: Schema.Boolean },
  Folded: { open: Schema.Boolean },
});

const BodyRef = Html.ref("ProseDiff.body", "div");

const ToggleAllFolds = Command.make("ToggleAllProseFolds", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const body = Option.getOrNull(yield* refs.lookup(BodyRef));
    if (!body) return ProseDiffMessage.SyncedExpand({ expand: false });
    const folds = [
      ...body.querySelectorAll<HTMLDetailsElement>(
        ":scope > details.lf-prose-diff-fold",
      ),
    ];
    const open = folds.some((fold) => !fold.open);
    for (const fold of folds) if (fold.open !== open) fold.open = open;
    return ProseDiffMessage.Folded({ open });
  }),
);

type RenderEvent =
  | { readonly kind: "cleared" }
  | {
      readonly kind: "rendered";
      readonly beforeText: DataTextDocument | null;
      readonly afterText: DataTextDocument | null;
      readonly changedBlocks: number;
      readonly foldCount: number;
      readonly expand: boolean;
    }
  | { readonly kind: "expand"; readonly expand: boolean };

const RenderDiff = Mount.makeStream(
  "RenderProseDiff",
  {
    args: {
      beforeText: Schema.NullOr(TextDocument),
      afterText: Schema.NullOr(TextDocument),
    },
  },
  (node: HTMLElement, _args, changes) =>
    Stream.callback<RenderEvent>((queue) =>
      Effect.gen(function* () {
        let renderSeq = 0;
        // A seat's stamp carries one source (host/widget-seat.js, `handleDrawn`),
        // so the diff names the text it draws as current, as lf-diff does.
        let drawnAfter: DataTextDocument | null | undefined;
        const reportDrawn = (
          element: Element | null,
          nextAfter: DataTextDocument | null,
        ) => {
          if (!element || nextAfter === drawnAfter) return;
          drawnAfter = nextAfter;
          element.dispatchEvent(
            new CustomEvent("drawn", { detail: { afterText: nextAfter } }),
          );
        };
        const readFolds = () => [
          ...node.querySelectorAll<HTMLDetailsElement>(
            ":scope > details.lf-prose-diff-fold",
          ),
        ];
        const onToggle = (event: Event) => {
          const target = event.target;
          if (
            target instanceof HTMLDetailsElement &&
            target.classList.contains("lf-prose-diff-fold")
          ) {
            Queue.offerUnsafe(queue, {
              kind: "expand",
              expand: readFolds().some((fold) => !fold.open),
            });
          }
        };
        node.addEventListener("toggle", onToggle, true);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            renderSeq++;
            node.removeEventListener("toggle", onToggle, true);
          }),
        );

        yield* Effect.forkScoped(
          Stream.runForEach(changes, ({ beforeText, afterText }) =>
            Effect.sync(() => {
              const seq = ++renderSeq;
              const element = node.closest("lf-prose-diff");
              if (beforeText === null || afterText === null) {
                node.replaceChildren();
                reportDrawn(element, null);
                Queue.offerUnsafe(queue, { kind: "cleared" });
                return;
              }
              void (async () => {
                try {
                  await loadMarkdown();
                  if (seq !== renderSeq) return;
                  const [beforeFrag, afterFrag] = await Promise.all([
                    markdownFileFragment(textOf(beforeText), pageLinks),
                    markdownFileFragment(textOf(afterText), pageLinks),
                  ]);
                  if (seq !== renderSeq) return;
                  const result = diffProseFragments(beforeFrag, afterFrag, document);
                  const openFoldKeys = new Set<string>();
                  for (const fold of readFolds()) {
                    const key = fold.dataset.lfFoldKey;
                    if (fold.open && key) openFoldKeys.add(key);
                  }
                  const tree = buildFoldedProseTree(
                    result.blocks,
                    document,
                    1,
                    3,
                    openFoldKeys,
                  );
                  await dressCode(tree);
                  if (seq !== renderSeq) return;
                  node.replaceChildren(tree);
                  const folds = readFolds();
                  reportDrawn(element, afterText);
                  Queue.offerUnsafe(queue, {
                    kind: "rendered",
                    beforeText,
                    afterText,
                    changedBlocks: result.changedBlocks,
                    foldCount: folds.length,
                    expand: folds.some((fold) => !fold.open),
                  });
                } catch (error) {
                  if (seq !== renderSeq) return;
                  Queue.failCauseUnsafe(queue, Cause.die(error));
                }
              })();
            }),
          ),
        );
      }),
    ),
);

export const ProseDiff = Html.component({
  name: "ProseDiff",
  props: ProseDiffProps,
  model: ProseDiffModel,
  message: ProseDiffMessage,
}).make({
  init: () => ({
    ready: false,
    renderedBefore: null,
    renderedAfter: null,
    changedBlocks: 0,
    foldCount: 0,
    expand: false,
  }),
  subscriptions: ({ props, model }) => {
    const before = props.beforeText ?? null;
    const after = props.afterText ?? null;
    return before !== null &&
      after !== null &&
      (model.renderedBefore !== before || model.renderedAfter !== after)
      ? [HoldPresentation("prose-diff")]
      : [];
  },
  update: {
    Cleared: ($) =>
      $.evolve({
        ready: false,
        renderedBefore: null,
        renderedAfter: null,
        changedBlocks: 0,
        foldCount: 0,
        expand: false,
      }),
    Rendered: ($, { beforeText, afterText, changedBlocks, foldCount, expand }) =>
      $.evolve({
        ready: true,
        renderedBefore: beforeText,
        renderedAfter: afterText,
        changedBlocks,
        foldCount,
        expand,
      }),
    ClickedToggleAll: ($) => $.run(ToggleAllFolds.make()),
    SyncedExpand: ($, { expand }) =>
      $.model.expand === expand ? $ : $.evolve({ expand }),
    Folded: ($, { open }) =>
      $.evolve({ expand: !open }).run(
        Announce.make({
          words: `${open ? "Expanded" : "Collapsed"} all unchanged sections`,
        }),
      ),
  },
  view: (h, model) => {
    const beforeText = h.props.beforeText ?? null;
    const afterText = h.props.afterText ?? null;
    const ready = beforeText !== null && afterText !== null;
    const title =
      (afterText && nameOf(afterText)) || (beforeText && nameOf(beforeText)) || null;

    const statusText = !model.ready
      ? "Rendering prose diff…"
      : model.changedBlocks === 0
        ? "No changes"
        : `${model.changedBlocks} changed ${model.changedBlocks === 1 ? "block" : "blocks"}`;

    return h.div
      .class("lf-prose-diff-frame")
      .attr("data-lf-gen", "1")
      .children(
        ready
          ? h.div
              .key("head")
              .class("lf-prose-diff-head")
              .children(
                h.div
                  .class("lf-prose-diff-title")
                  .children(
                    title ? h.code.class("lf-prose-diff-name").children(title) : null,
                    h.span.class("lf-prose-diff-summary").children(statusText),
                  ),
                model.foldCount > 0
                  ? actionPress(
                      h,
                      "symbol",
                      "lf-prose-diff-toggle",
                      model.foldCount === 1
                        ? `${model.expand ? "Expand" : "Collapse"} unchanged section`
                        : `${model.expand ? "Expand" : "Collapse"} all ${model.foldCount} unchanged sections`,
                      { action: model.expand ? "expand-all" : "collapse-all" },
                    ).on("click", ProseDiffMessage.ClickedToggleAll())
                  : null,
              )
          : h.div
              .key("waiting")
              .class("lf-prose-diff-empty")
              .children("Waiting for before and after text."),
        h.div
          .key("body")
          .ref(BodyRef)
          .class("lf-prose-diff-body lf-markdown-body")
          .onMount(
            RenderDiff({ beforeText, afterText }).pipe(
              Mount.map((event) =>
                event.kind === "cleared"
                  ? ProseDiffMessage.Cleared()
                  : event.kind === "rendered"
                    ? ProseDiffMessage.Rendered({
                        beforeText: event.beforeText,
                        afterText: event.afterText,
                        changedBlocks: event.changedBlocks,
                        foldCount: event.foldCount,
                        expand: event.expand,
                      })
                    : ProseDiffMessage.SyncedExpand({ expand: event.expand }),
              ),
            ),
          ),
      );
  },
});

export default defineWidget("lf-prose-diff", ProseDiff);
