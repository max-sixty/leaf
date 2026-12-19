/* Compiled from package-thread-filter.ts by build/typescript.mjs; edit that file. */ /* An instance-local filter over Leaf's shared Thread reading. Each instance keeps its
 * own query, starting from its `filter` attribute, lists the threads whose names hold
 * it, and opens a thread through core's `OpenThread`. Its element carries the
 * collection it last drew, whether two reads in one reading gave the same threads, and
 * how many readings it has drawn. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { inlineText } from "/runtime/lib/inline.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import { nameOf } from "/runtime/widget-api.js";

const Message = UiSchema.TaggedEnum({
  Filtered: { query: Schema.String },
  Opened: { thread: Schema.String },
});

const FilterReading = UiAtom.share(
  Atom.make((get) => {
    const collection = readThreads(get);
    return {
      collection,
      sameReading: collection.threads === readThreads(get).threads,
      threads: collection.threads.map((thread) => ({
        key: thread.key,
        name: inlineText(nameOf(get, thread)),
      })),
    };
  }),
  { name: "ThreadFilter.reading" },
);

const MirrorFilter = Mount.make(
  "test/MirrorThreadFilter",
  { args: { reading: Schema.Any } },
  (host             , _initial, changes) =>
    Effect.suspend(() => {
      let updates = 0;
      return Stream.runForEach(changes, ({ reading }) =>
        Effect.sync(() => {
          if (!host.isConnected) return;
          updates += 1;
          Object.assign(host, {
            collection: reading.collection,
            sameReading: reading.sameReading,
            updates,
          });
        }),
      ).pipe(Effect.as(Component.noop));
    }),
);

const ThreadFilter = Html.component({
  name: "ThreadFilter",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ query: Schema.String }),
  message: Message,
  reads: { reading: FilterReading },
}).make({
  init: ($) => ({ query: $.props.attrs?.filter ?? "" }),
  update: {
    Filtered: ($, { query }) => $.evolve({ query }),
    Opened: ($, { thread }) =>
      $.run(
        OpenThread.make({ thread, part: "thread" }).pipe(
          Command.map(() => Component.noop),
        ),
      ),
  },
  view: (h, model) => {
    const shown = h.reads.reading.threads.filter((thread) =>
      thread.name.toLowerCase().includes(model.query.toLowerCase()),
    );
    return drawRoot(h, (root) =>
      root.onMount(MirrorFilter({ reading: h.reads.reading })).children(
        h.input
          .attr("aria-label", `Filter ${h.props.id ?? ""}`)
          .value(model.query)
          .on("input", ({ value }) => Message.Filtered({ query: value })),
        h.ul.children(
          shown.map((thread) =>
            h.li
              .key(thread.key)
              .children(
                h.button
                  .on("click", Message.Opened({ thread: thread.key }))
                  .children(thread.name),
              ),
          ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-thread-filter", ThreadFilter);
