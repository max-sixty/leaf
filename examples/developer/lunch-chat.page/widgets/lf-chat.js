/* lf-chat: every conversation on the page as one chat, beside the page it is about.
 *
 * It is the page's reader (`PrimaryReader`). Leaf keeps the threads, and draws each
 * message and the reply box. The chat lays the messages of all of them out in the order
 * they were sent, and gives the one box at its foot to the thread the user last opened,
 * so a comment on a passage carries on here and its next words go to the same place.
 *
 * New messages join at the end of a box that follows its end, where they move nothing
 * the user is reading, so the chat shows each as it comes (`release`) rather than
 * holding it back. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PrimaryReader, readThreads, ThreadPart } from "/runtime/threads.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { nextDraw } from "/runtime/lib/effect-helpers.js";
import { drawInline, quotedInline } from "/runtime/lib/inline.js";
import { nameOf, scrollIntoView } from "/runtime/widget-api.js";

const Said = Schema.Struct({
  thread: Schema.String,
  message: Schema.String,
  mine: Schema.Boolean,
  at: Schema.String,
});

const Message = UiSchema.TaggedEnum({
  Arrived: {},
  Released: { atEnd: Schema.Boolean },
  Showed: {
    token: Schema.Number,
    said: Schema.Array(Said),
    main: Schema.NullOr(Schema.String),
  },
  Reached: { token: Schema.Number, thread: Schema.String },
  Returned: {},
});

/** A thread's messages, with what the agent said of its progress only while that is the
 *  last thing it said. */
const spoken = (turns) =>
  turns.filter((turn, at) => !turn.ephemeral || !turns[at + 1]);
/** The element a thread stands on, named by the words quoted there or else as Leaf names
 *  it. */
const placeOf = (get, anchor) =>
  anchor?.element
    ? {
        id: anchor.element,
        name: anchor.quote
          ? quotedInline(anchor.quote, 60)
          : nameOf(get, anchor.element),
      }
    : null;
/** The page's threads as they stand, news the reader holds back included. */
const Standing = UiAtom.share(
  Atom.make((get) =>
    Object.fromEntries(
      readThreads(get).threads.map((thread) => [
        thread.key,
        {
          place: placeOf(get, thread.anchor),
          messages: thread.turns.map((turn) => [
            turn.key,
            turn.content_version,
          ]),
        },
      ]),
    ),
  ),
  { name: "Chat.standing" },
);

const stream = (id) => document.getElementById(id)?.querySelector(".stream");
// Leaf keeps the message the user stands on still, as the comment they just sent is, so
// an answer to it would come in below the end of the stream. Someone at the end when it
// came is shown it.
const Release = Command.make(
  "Chat.release",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.sync(() => {
      const box = stream(id);
      const below = box
        ? box.scrollHeight - box.clientHeight - box.scrollTop
        : 0;
      return Message.Released({ atEnd: below < 2 });
    }),
);
const ShowNewest = Command.make(
  "Chat.showNewest",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      scrollIntoView(stream(id)?.lastElementChild, { block: "end" });
      return Component.noop;
    }),
);

const Chat = Html.component({
  name: "Chat",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    said: Schema.Array(Said),
    main: Schema.NullOr(Schema.String),
    to: Schema.NullOr(Schema.String),
    ready: Schema.Number,
    release: Schema.Number,
    atEnd: Schema.Boolean,
  }),
  message: Message,
  reads: {
    standing: { provider: Standing, onChange: () => Message.Arrived() },
  },
}).make({
  init: () => ({
    said: [],
    main: null,
    to: null,
    ready: 0,
    release: 0,
    atEnd: false,
  }),
  update: {
    Arrived: ($) => $.run(Release.make({ id: $.props.id })),
    Released: ($, { atEnd }) =>
      $.evolve({ release: $.model.release + 1, atEnd }),
    Showed: ($, { token, said, main }) => {
      const { id } = $.props;
      const { atEnd } = $.model;
      const more = said.length > $.model.said.length;
      const next = $.evolve({
        said,
        main,
        ready: Math.max($.model.ready, token),
      });
      return atEnd && more ? next.run(ShowNewest.make({ id })) : next;
    },
    Reached: ($, { token, thread }) =>
      $.evolve({ to: thread, ready: Math.max($.model.ready, token) }),
    Returned: ($) => $.evolve({ to: null }),
  },
  view: (h, model) => {
    const { said, main } = model;
    const to = model.to ?? main;
    const placeOfThread = (thread) => h.reads.standing[thread]?.place ?? null;
    const placeLink = (place) =>
      h.a
        .key("place")
        .class("place")
        .attr("href", `#${place.id}`)
        .children(...[drawInline(h, place.name)].flat());
    const about = to && to !== main ? placeOfThread(to) : null;
    const reader = PrimaryReader({
      ready: model.ready,
      release: model.release,
    }).pipe(
      Mount.map((event) =>
        event._tag === "Open"
          ? Message.Reached({ token: event.token, thread: event.thread })
          : Message.Showed({
              token: event.token,
              main: event.threads.find((thread) => !thread.anchor)?.key ?? null,
              said: event.threads
                .flatMap((thread) =>
                  spoken(thread.turns).map((turn) => ({
                    thread: thread.key,
                    message: turn.key,
                    mine: turn.author === "user",
                    at: turn.ts ?? new Date().toISOString(),
                  })),
                )
                .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
            }),
      ),
    );
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .class("chat")
          .onMount(reader)
          .children(
            h.ol
              .key("said")
              .class("stream")
              .pipe(asReadingRegion({ name: "chat", bound: "end" }))
              .children(
                said.map((one, at) => {
                  const place =
                    said[at - 1]?.thread === one.thread
                      ? null
                      : placeOfThread(one.thread);
                  return h.li
                    .key(one.message)
                    .attr("class", one.mine ? "said mine" : "said")
                    .children(
                      place ? placeLink(place) : null,
                      ThreadPart(h, {
                        key: "words",
                        props: {
                          kind: "message",
                          thread: one.thread,
                          message: one.message,
                          class: "words",
                        },
                      }),
                    );
                }),
              ),
            h.div
              .key("write")
              .class("write")
              .children(
                about
                  ? h.div
                      .key("about")
                      .class("about")
                      .children(
                        h.span.children("About "),
                        placeLink(about),
                        h.button
                          .attrs(
                            pressAttributes("word", "back", "Back to the chat"),
                          )
                          .on("click", Message.Returned())
                          .children("Back to the chat"),
                      )
                  : null,
                to
                  ? ThreadPart(h, {
                      key: to,
                      props: { kind: "reply", thread: to, class: "box" },
                    })
                  : null,
              ),
          ),
      ),
    );
  },
});

export default defineWidget("lf-chat", Chat);
