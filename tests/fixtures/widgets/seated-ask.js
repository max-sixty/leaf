/* Compiled from seated-ask.ts by build/typescript.mjs; edit that file. */ /* A seated question whose press paints optimistically before dispatching settlement. */
import { Atom, Command, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ComposeThread, ThreadCards, readThreads } from "/runtime/threads.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";



const SeatedThreads = UiAtom.family(
  Atom.family((id        ) =>
    Atom.make((get) => {
      const threads = id ? readThreads(get, id) : null;
      return {
        commentable: Boolean(threads?.commentable),
        writing: Boolean(threads?.composing?.seated),
      };
    }).pipe(
      Atom.withEquality(
        (a        , b        ) =>
          a.commentable === b.commentable && a.writing === b.writing,
      ),
    ),
  ),
  { name: "SeatedVerdict.threads" },
);

const Message = UiSchema.TaggedEnum({
  PressedSettle: {},
  Settled: {},
  PressedComment: {},
});

const SeatedVerdict = Html.component({
  name: "SeatedVerdict",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    optimistic: Schema.Boolean,
  }),
  message: Message,
  reads: {
    threads: {
      provider: SeatedThreads,
      select: (_model, props) => props.id ?? "",
    },
  },
}).make({
  init: () => ({ optimistic: false }),
  update: {
    PressedSettle: ($) =>
      $.evolve({ optimistic: true }).run(
        RecordAction.make({ verb: "settle", detail: { answer: "yes" } }).pipe(
          Command.map(() => Message.Settled()),
        ),
      ),
    Settled: () => ({ optimistic: false }),
    PressedComment: ($) => $.run(ComposeThread.make({})),
  },
  view: (h, model) => {
    const { commentable, writing } = h.reads.threads;
    const settled = model.optimistic || Boolean(h.props.state?.settle?.value);
    return drawRoot(h, (root) =>
      root.children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
        h.button
          .key("press")
          .attrs(offerAttributes("button", "lf-settle"))
          .attr("aria-pressed", settled ? "true" : "false")
          .on("click", Message.PressedSettle())
          .children(settled ? "Accepted" : "Accept"),
        ThreadCards(h, {
          key: "threads",
          props: { class: "lf-test-threads lf-ui lf-ui-face" },
        }),
        actionPress(
          h,
          "symbol",
          "lf-test-comment",
          undefined,
          { action: "comment", key: "comment" },
          (press) =>
            press
              .attr("hidden", writing || !commentable ? "" : undefined)
              .on("click", Message.PressedComment()),
        ),
      ),
    );
  },
});

export default defineWidget("lf-verdict", SeatedVerdict);
