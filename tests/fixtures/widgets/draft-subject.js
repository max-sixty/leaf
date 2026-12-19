/* Compiled from draft-subject.ts by build/typescript.mjs; edit that file. */ /* A widget drawing one datum whose words and key can change while it stays (`datumMarks`),
 * under the identity `subject` where its element carries `identified`, and words of
 * its own beside it. `show(words, key)` on its element draws the datum anew, under
 * the key `datum` where none is given. */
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
  Show: { words: Schema.String, key: Schema.String },
});

const AttachShow = Mount.makeStream("test/DraftSubjectShow", {}, (node             ) =>
  Stream.callback                     ((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const host = node.closest("lf-draft-subject");
        if (host)
          Object.assign(host, {
            show: (words        , key = "datum") =>
              Queue.offerUnsafe(queue, Message.Show({ words, key })),
          });
        return host;
      }),
      (host) =>
        Effect.sync(() => {
          if (host) Reflect.deleteProperty(host, "show");
        }),
    ),
  ),
);

const DraftSubject = Html.component({
  name: "DraftSubject",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ words: Schema.String, key: Schema.String }),
  message: Message,
}).make({
  init: () => ({ words: "Original datum words.", key: "datum" }),
  update: {
    Show: ($, { words, key }) => $.evolve({ words, key }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(AttachShow())
          .children(
            h.p
              .attrs(
                datumMarks(model.key, null, {
                  label: "Datum",
                  identity: Object.hasOwn(h.props.attrs ?? {}, "identified")
                    ? "subject"
                    : undefined,
                }),
              )
              .children(model.words),
            h.p.children("Other words in the same widget."),
          ),
      ),
    ),
});

export default defineWidget("lf-draft-subject", DraftSubject);
