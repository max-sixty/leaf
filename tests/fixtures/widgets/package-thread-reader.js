/* Compiled from package-thread-reader.ts by build/typescript.mjs; edit that file. */ /* A package's read-only view of Leaf's shared Thread reading. Its element carries the
 * collection, the name of the first thread and whether two reads of the collection in
 * one reading gave the same threads; its text is every turn's words. */
import { Atom, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { readThreads } from "/runtime/threads.js";
import { nameOf } from "/runtime/widget-api.js";

const ThreadsReading = UiAtom.share(
  Atom.make((get) => {
    const collection = readThreads(get);
    return {
      collection,
      sameReading: collection.threads === readThreads(get).threads,
      topic: collection.threads[0] && nameOf(get, collection.threads[0]),
      text: collection.threads
        .map((thread) => thread.turns.map((message) => message.body.text).join("\n"))
        .join("\n"),
    };
  }),
  { name: "ThreadReader.reading" },
);

const ThreadReader = Html.component({
  name: "ThreadReader",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: { reading: ThreadsReading },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { collection, sameReading, topic, text } = h.reads.reading;
    return drawRoot(h, (root) =>
      root.props({ collection, sameReading, topic }).children(h.pre.children(text)),
    );
  },
});

export default defineWidget("lf-thread-reader", ThreadReader);
