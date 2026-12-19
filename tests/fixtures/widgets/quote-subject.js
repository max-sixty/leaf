/* Compiled from quote-subject.ts by build/typescript.mjs; edit that file. */ /* A widget drawing one named subject, the datum `plan` under the identity `plan`,
 * whose label and words change while its identity stays. It starts as "Old plan" with
 * the words of its `data-words` attribute; `show(label, words)` on its element, which
 * it also leaves at `window.quoteSubject`, draws the subject anew. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Show: { label: Schema.String, words: Schema.String },
});

const AttachShow = Mount.makeStream("test/QuoteSubjectShow", {}, (node             ) =>
  Stream.callback                     ((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const host = node.closest("lf-quote-subject");
        if (host) {
          Object.assign(host, {
            show: (label        , words        ) =>
              Queue.offerUnsafe(queue, Message.Show({ label, words })),
          });
          Object.assign(window, { quoteSubject: host });
        }
        return host;
      }),
      (host) =>
        Effect.sync(() => {
          if (host) Reflect.deleteProperty(host, "show");
        }),
    ),
  ),
);

const QuoteSubject = Html.component({
  name: "QuoteSubject",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ label: Schema.String, words: Schema.String }),
  message: Message,
}).make({
  init: ($) => ({ label: "Old plan", words: $.props.attrs?.["data-words"] ?? "" }),
  update: {
    Show: ($, { label, words }) => $.evolve({ label, words }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(AttachShow())
          .children(
            h.p
              .attrs(datumMarks("plan", null, { identity: "plan", label: model.label }))
              .children(model.words),
          ),
      ),
    ),
});

export default defineWidget("lf-quote-subject", QuoteSubject);
