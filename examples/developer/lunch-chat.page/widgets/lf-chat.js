/* lf-chat: every conversation on the page as one chat, beside the page it is about.
 *
 * It is the page's reader (`PrimaryThreadView`). Leaf keeps the threads, and draws each
 * message and the reply box. The chat lays the messages of all of them out in the order
 * they were sent, and gives the one box at its foot to the thread the user last opened,
 * so a comment on a passage carries on here and its next words go to the same place.
 *
 * New messages join at the end, where they move nothing the user is reading, so the chat
 * shows each as it comes (`release`) rather than holding it back. It goes on to the end
 * with a user who stood there, and with one who sent the message. For a user reading
 * further up it says that there is something new, and a press goes to it. */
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
  renderHost,
  ScrollIntoView,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PrimaryThreadView, readThreads, ThreadPart } from "/runtime/threads.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { listenEvents, nextDraw } from "/runtime/lib/effect-helpers.js";
import { renderInline, quotedInline } from "/runtime/lib/inline.js";
import { nameOf } from "/runtime/widget-api.js";

const Said = Schema.Struct({
  thread: Schema.String,
  message: Schema.String,
  mine: Schema.Boolean,
  at: Schema.String,
});

const Message = UiSchema.TaggedEnum({
  Arrived: {},
  Showed: {
    token: Schema.Number,
    said: Schema.Array(Said),
    main: Schema.NullOr(Schema.String),
  },
  Reached: { token: Schema.Number, thread: Schema.String },
  Returned: {},
  Stood: { atEnd: Schema.Boolean },
  WantedNewest: {},
});

/** A thread's messages, with what the agent said of its progress only while that is the
 *  last thing it said. */
const spoken = (turns) => turns.filter((turn, at) => !turn.progress || !turns[at + 1]);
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
          name: thread.title ?? quotedInline(thread.turns[0].text ?? "", 60),
          messages: thread.turns.map((turn) => [turn.key, turn.content_version]),
        },
      ]),
    ),
  ),
  { name: "Chat.standing" },
);

const stream = (id) => document.getElementById(id)?.querySelector(".stream");
/** Whether the end of the stream is in view, which the last thing in it stands for. */
const AtEnd = Mount.makeStream("Chat.atEnd", {}, (end) =>
  listenEvents((send, signal) => {
    const watch = new IntersectionObserver(([entry]) => send(entry.isIntersecting), {
      root: end.parentElement,
      rootMargin: "0px 0px 24px",
    });
    watch.observe(end);
    signal.addEventListener("abort", () => watch.disconnect());
  }),
);
// Leaf keeps the message the user stands on still, as the comment they just sent is, so
// an answer to it would come in below the end of the stream.
const ShowNewest = Command.make(
  "Chat.showNewest",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      ScrollIntoView.to(stream(id)?.lastElementChild, { block: "end" });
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
    unseen: Schema.Boolean,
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
    atEnd: true,
    unseen: false,
  }),
  update: {
    Arrived: ($) => $.evolve({ release: $.model.release + 1 }),
    Stood: ($, { atEnd }) => $.evolve({ atEnd, unseen: $.model.unseen && !atEnd }),
    WantedNewest: ($) => $.run(ShowNewest.make({ id: $.props.id })),
    Showed: ($, { token, said, main }) => {
      const { id } = $.props;
      const was = $.model.said;
      const first = was.length === 0;
      const more = said.length > was.length;
      const follows = more && !first && ($.model.atEnd || said.at(-1).mine);
      const next = $.evolve({
        said,
        main,
        ready: Math.max($.model.ready, token),
        unseen: $.model.unseen || (more && !first && !follows),
      });
      return follows ? next.run(ShowNewest.make({ id })) : next;
    },
    Reached: ($, { token, thread }) =>
      $.evolve({ to: thread, ready: Math.max($.model.ready, token) }),
    Returned: ($) => $.evolve({ to: null }),
  },
  view: (h, model) => {
    const { said, main } = model;
    // A comment taken back leaves the box to the chat.
    const to = h.reads.standing[model.to] ? model.to : main;
    const placeOfThread = (thread) => h.reads.standing[thread]?.place ?? null;
    const placeLink = (place) =>
      h.a
        .key("place")
        .class("place")
        .attr("href", `#${place.id}`)
        .children(renderInline(h, place.name));
    const reader = PrimaryThreadView({
      ready: model.ready,
      release: model.release,
      keeps: true,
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
    return renderHost(h, (root) =>
      root.children(
        h.div
          .class("chat")
          .onMount(reader)
          .children(
            h.ol
              .key("said")
              .class("stream")
              .pipe(asReadingRegion({ name: "chat", scrollable: "end" }))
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
                h.li
                  .key("end")
                  .class("end")
                  .attr("aria-hidden", "true")
                  .onMount(
                    AtEnd().pipe(Mount.map((atEnd) => Message.Stood({ atEnd }))),
                  ),
              ),
            h.div
              .key("write")
              .class("write")
              .children(
                model.unseen
                  ? h.button
                      .key("newest")
                      .attrs(buttonAttributes("word", "newest"))
                      .on("click", Message.WantedNewest())
                      .children("New message below")
                  : null,
                to && to !== main
                  ? h.div
                      .key("about")
                      .class("about")
                      .children(
                        h.span.children("About "),
                        placeOfThread(to)
                          ? placeLink(placeOfThread(to))
                          : h.span
                              .key("name")
                              .class("place")
                              .children(renderInline(h, h.reads.standing[to].name)),
                        h.button
                          .attrs(buttonAttributes("word", "back"))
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
