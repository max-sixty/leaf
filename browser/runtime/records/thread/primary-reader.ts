/* The page's primary reader of threads: the one presentation, a package's or the
   floating panel's, that draws threads, or parts of them (records/thread/presentation.js,
   `attach`). Each draws its threads in its own view, in the document's tree: the floating
   panel its card of the open thread (panel/thread.js), and a package's reader each part
   its view draws a `ThreadPart` for (threads.js), which draws the part as an ordinary
   child of the view (`ReaderPart`). Where a route lands in either is read from what the
   view drew (`readerAt`).

   A package's view offers each part it draws (outlets.js, `partsOf`), which is how the
   reader knows what it draws (`readerPartsAtom`). A thread part is the whole thread,
   drawn as every surface draws one, the thread's card (card.ts, surface `reader`); the
   card holds back its own news, and a route lands in it as in any card. A message part
   is one of its thread's turns (state/thread/model.js, `turns`), drawn as On Me draws
   one (message-part.ts, `MessagePart`): its root, even a reaction, and its spoken
   messages. A reply part is the thread's reply box. Each part draws where the view
   draws it, but a whole thread draws every part of it, so a part of a thread the view
   also draws whole draws nothing. Rejected: drawing each part once, where no part of
   its thread stands before it in the layout, which needs the layout's order: the
   offers reach the reader a flush after the parts draw, so a duplicate drew for a frame
   and then went, moving what stood beside it. A view that offers a thread whole and a
   part of it at once gets the whole thread where it offers it, and one that offers a
   part twice gets it twice.

   A message part offers the user's rewrite of it, and a reply part ↑ to the latest, as
   a thread card does, through the thread's rewrites over the parts the reader draws
   (`readerCommandsAtom`). Layout and disclosure belong to the view. The thread's reply
   destination is the reply part's box, so Enter or `c` on a message part writes in it,
   as on a card (message-part.ts, `partsReply`). A reply part takes the presentation's
   words for its box, and lands its send on its turn once the view has laid out the
   threads the reader told it of since (`laidOutAtom`), as a card lands its own in the
   run that draws the reading it sent into (card.ts, `CardWork`); it stands in a
   resolved thread too, where a reply reopens the thread, as a card's reply row does.

   The reader's card of a thread and its parts of it are each a place of the thread
   (held-news.ts, `READER` and `PARTS`), which holds back news that would move what the
   reader reads. The card measures for itself; the reader measures its parts across
   them (message-part.ts, `measuringParts`, run by threads.js, `PrimaryReader`). The view
   is told each thread as its card or its parts show it (`heldThreadsAtom`), so it lays
   out the turns the parts draw. The notice of what the parts hold stands at the end of
   the head of the part that draws the thread's earliest message, in room every such
   head keeps for it, so news arriving moves none of the head's words, else in the reply
   part. The earliest is by the thread's order rather than the view's, which a view
   laying turns out newest first sees at its foot. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { threadKey } from "../../state/thread/model.js";
import { threadCollectionAtom } from "./state.js";
import { readAtom } from "../../base/state-atom.js";
import { sameFields } from "../../base/snapshot.js";
import { getService } from "../../base/document-context.js";
import { drawingWidget } from "../../base/widget-roots.js";
import { contents } from "../../lib/effect-helpers.js";
import { renderedUnder, treesUnder, under } from "../../lib/shadow-tree.js";
import { currentLocationIn } from "../../dom/focus.js";
import { elementById } from "../../readings/passages.js";
import { REPLY_HINT } from "../../base/voice.js";
import { ThreadActions } from "./actions.js";
import { ThreadCard } from "./card.js";
import { ReplyBox } from "./reply-box.js";
import { landSend, SendFootSchema } from "./reply-landing.js";
import { openWalkedRewrite } from "./message-edit.js";
import {
  drawnThreadsWithId,
  messageWithId,
  threadPart,
  wholeThread,
} from "./selectors.js";
import { threadReplyInput } from "./focus.js";
import { PartNews, PARTS, placesAtom, READER, showHeld, shownIn } from "./held-news.js";
import {
  drawnParts,
  MessagePart,
  partCommands,
  PartsShown,
  partsReply,
  partsShownAtom,
  type PartCommands,
} from "./message-part.js";
import { partsOf } from "./outlets.js";
import type { ThreadCollection } from "./state.js";
import type { ThreadRecord } from "./thread-card.js";
import type { ThreadPart } from "./destination.js";

export type PrimaryCollection = Pick<ThreadCollection, "phase" | "threads">;

/** What a package reader's view draws of threads, from the parts it offers: the parts
 *  it offers that draw nothing, by the id each reports (`idle`), each thread drawn whole
 *  (`whole`), each drawn as parts with the messages they draw (`parted`), each whose
 *  reply part draws (`replies`), and the part each thread drawn as parts says its notice
 *  in (`notice`). A part draws as its view first draws it, before its offer has
 *  reached the reader, so a route lands on it in the flush that drew it; one the offers
 *  then show the thread's whole drawing covers stops drawing. */
type ReaderParts = Readonly<{
  idle: ReadonlySet<string>;
  whole: ReadonlySet<string>;
  parted: ReadonlyMap<string, readonly string[]>;
  replies: ReadonlySet<string>;
  notice: ReadonlyMap<string, string>;
  signature: string;
}>;
/** What the reader whose widget's id is `widget` draws (`ReaderParts`), read through
 *  `get`: each part where the view offers it, but a part of a thread it draws whole,
 *  and a message part that names no message. */
export const readerPartsAtom = Atom.family((widget: string) =>
  Atom.make((get): ReaderParts => {
    const offers = partsOf(get, widget);
    const whole = new Set(
      offers.filter(({ part }) => part === "thread").map(({ thread }) => thread),
    );
    const draws = new Set<string>();
    const idle = new Set<string>();
    const parted = new Map<string, string[]>();
    const replies = new Set<string>();
    // The part that draws each thread's message, by the thread's key and the message's.
    const messages = new Map<string, Map<string, string>>();
    for (const { outlet, part, thread, message } of offers) {
      if (
        (part !== "thread" && whole.has(thread)) ||
        (part === "message" && message === null)
      ) {
        idle.add(outlet);
        continue;
      }
      draws.add(outlet);
      if (part === "thread") continue;
      const own = parted.get(thread) ?? [];
      parted.set(thread, own);
      if (message === null) {
        replies.add(thread);
        continue;
      }
      own.push(message);
      const byMessage = messages.get(thread) ?? new Map<string, string>();
      if (!byMessage.has(message)) messages.set(thread, byMessage.set(message, outlet));
    }
    const notice = new Map<string, string>();
    if (parted.size)
      for (const thread of get(threadCollectionAtom).threads) {
        const key = threadKey(thread);
        if (!parted.has(key)) continue;
        const byMessage = messages.get(key);
        const first = byMessage && thread.turns.find(({ key }) => byMessage.has(key));
        const reply = offers.find(
          (offer) =>
            offer.thread === key && offer.part === "reply" && draws.has(offer.outlet),
        );
        const at = first ? byMessage.get(first.key) : reply?.outlet;
        if (at) notice.set(key, at);
      }
    return {
      idle,
      whole,
      parted,
      replies,
      notice,
      signature: JSON.stringify([
        [...idle],
        [...whole],
        [...parted],
        [...replies],
        [...notice],
      ]),
    };
  }).pipe(
    Atom.withEquality((a: ReaderParts, b: ReaderParts) => a.signature === b.signature),
  ),
);
// What the part a reader's view offers as `outlet` of the thread `thread` draws, by the
// three in JSON: whether it draws, whether it says the notice of what the thread's parts
// hold, and whether the view draws a reply part of the thread.
const partStateAtom = Atom.family((at: string) =>
  Atom.make((get) => {
    const [widget, outlet, thread] = JSON.parse(at) as [string, string, string];
    const { idle, notice, replies } = get(readerPartsAtom(widget));
    return {
      draws: !idle.has(outlet),
      notice: notice.get(thread) === outlet,
      replies: replies.has(thread),
    };
  }).pipe(Atom.withEquality(sameFields)),
);
const PartState = UiAtom.family(partStateAtom, { name: "ThreadPart.state" });

/** Each thread on the page as the reader whose widget's id is `widget` shows it, held
 *  news and all, read through `get`: as its card shows it, where the reader draws it
 *  whole, as its parts show it, where it draws parts of it, else as it stands. */
export const heldThreadsAtom = Atom.family((widget: string) =>
  Atom.make((get): PrimaryCollection => {
    const { phase, threads } = get(threadCollectionAtom);
    const { whole, parted } = get(readerPartsAtom(widget));
    return {
      phase,
      threads: threads.map((thread) => {
        const key = threadKey(thread);
        const place = whole.has(key) ? READER : parted.has(key) ? PARTS : null;
        return (place && shownIn(get(placesAtom(key)), place)?.source) || thread;
      }),
    };
  }).pipe(
    Atom.withEquality(
      (a: PrimaryCollection, b: PrimaryCollection) =>
        a.phase === b.phase &&
        a.threads.length === b.threads.length &&
        a.threads.every((thread, at) => thread === b.threads[at]),
    ),
  ),
);

/** Shows what the places of each thread a reader draws (`ReaderParts`) hold, its
 *  card's and its parts' (held-news.ts, `showHeld`), as its view asks
 *  (threads.js, `PrimaryReader`'s `release`). A seat drawing the same thread keeps what
 *  it holds back, so its words stay where the user reads them. */
export const showReaderHeld = ({ whole, parted }: ReaderParts) => {
  for (const key of [...whole, ...parted.keys()]) showHeld(key, [READER, PARTS]);
};

/** Whether the view of the reader whose widget's id is `widget` has laid out the threads
 *  the reader last told it of (threads.js, `PrimaryReader`, which writes it), which a
 *  reply part reads to land its send on the turn the view lays out. */
export const laidOutAtom = Atom.family((_widget: string) =>
  Atom.make(true).pipe(Atom.keepAlive),
);
const LaidOut = UiAtom.family(laidOutAtom, { name: "ThreadPart.laidOut" });

// What the message parts the reader whose widget's id and thread's key `at` names in
// JSON draw of the thread act by: the page's thread acts, with the thread's rewrites
// over the message parts the reader draws, in the thread's order as its parts show it,
// and its reply part's box, and opening one showing what the thread holds
// (message-edit.js, `threadRewrites`). A whole thread's card keeps its own.
const readerCommandsAtom = Atom.family((at: string) =>
  Atom.make((get): PartCommands => {
    const [widget, key] = JSON.parse(at) as [string, string];
    const shown = get(partsShownAtom(key));
    const view = () => elementById(widget) ?? document;
    return partCommands(getService(ThreadActions).commands, {
      messages: () => {
        const drawn = new Set(
          drawnParts(view(), key).map((part) => part.dataset.lfMessage),
        );
        return (shown?.messages ?? []).filter(
          (message) => drawn.has(message.key) && !message.progress,
        );
      },
      messageNode: (id) =>
        view().querySelector(
          `[data-lf-part-of="${CSS.escape(key)}"] ${messageWithId(id)}`,
        ),
      box: () => partsReply(view(), key),
      opening: () => showHeld(key),
    });
  }),
);
const ReaderCommands = UiAtom.family(readerCommandsAtom, {
  name: "ThreadPart.commands",
});

// ---------------------------------------------------------------------------
// The reply part
// ---------------------------------------------------------------------------

const Sent = Schema.Struct({ foot: SendFootSchema, n: Schema.Number });
const ReplyRef = Html.ref("ReplyPart.box", "div");

// ↑ from the reply part's box rewrites the user's last message where a message part of
// the reader draws it.
const OpenPartRewrite = Command.make(
  "ReplyPart.rewrite",
  { args: { thread: Schema.String, id: Schema.String } },
  ({ thread, id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const box = Option.getOrNull(yield* refs.lookup(ReplyRef));
      const view = box && (drawingWidget(box) ?? document);
      openWalkedRewrite(
        view?.querySelector(
          `[data-lf-part-of="${CSS.escape(thread)}"] ${messageWithId(id)}`,
        ) ?? null,
      );
      return Component.noop;
    }),
);

// The send from the part's box lands on its turn (reply-landing.js, `landSend`) once
// the reader's view has laid out the threads it was told of since (`laidOut`), while the
// user stands in the part where the send left them. Each send lands once, by its number.
const LandsSend = Mount.make(
  "ReplyPart.send",
  { args: { sent: Schema.NullOr(Sent), laidOut: Schema.Boolean } },
  (node: HTMLElement, args, changes) =>
    Effect.gen(function* () {
      let landed = args.sent?.n ?? 0;
      yield* Stream.runForEach(changes, ({ sent, laidOut }) =>
        Effect.sync(() => {
          if (!sent || sent.n === landed || !laidOut) return;
          landed = sent.n;
          if (currentLocationIn(readAtom, node)) landSend(node, sent.foot);
        }),
      );
      return Component.noop;
    }),
);

const ReplyPartMessage = UiSchema.TaggedEnum({
  EditLast: { id: Schema.String },
  Sent: { foot: SendFootSchema },
});
// A reply part: the thread's reply box, and after it, in room the part keeps for it
// (surfaces.css, `.lf-primary-news`), the notice of what the parts hold where the part
// says it (`notice`).
const ReplyPart = Html.component({
  name: "leaf/ReplyPart",
  props: Schema.Struct({
    widget: Schema.String,
    thread: Schema.String,
    notice: Schema.Boolean,
  }),
  model: Schema.Struct({ sent: Schema.NullOr(Sent) }),
  message: ReplyPartMessage,
  reads: {
    shown: { provider: PartsShown, select: (_model, props) => props.thread },
    laidOut: { provider: LaidOut, select: (_model, props) => props.widget },
  },
}).make({
  init: () => ({ sent: null }),
  update: {
    EditLast: ($, { id }) =>
      $.run(OpenPartRewrite.make({ thread: $.props.thread, id })),
    Sent: ($, { foot }) => $.set({ sent: { foot, n: ($.model.sent?.n ?? 0) + 1 } }),
  },
  view: (h, model) => {
    const { shown, laidOut } = h.reads;
    const { thread, notice } = h.props;
    if (!shown) return contents(h, []);
    return h.div
      .class("lf-page-thread lf-ui lf-primary-part")
      .ref(ReplyRef)
      .attr("data-lf-focus-face", "over")
      .attr("data-lf-kind", "reply")
      .attr("tabindex", "-1")
      .attr("data-lf-offer", "")
      .attr("data-lf-thread", shown.id)
      .attr("data-lf-attempt", shown.source.root.attempt ?? undefined)
      .onMount(LandsSend({ sent: model.sent, laidOut }))
      .children(
        ReplyBox(h, {
          key: thread,
          props: { thread, hint: REPLY_HINT },
          onEmit: {
            Changed: () => undefined,
            EditLast: ({ id }) => ReplyPartMessage.EditLast({ id }),
            Sent: ({ foot }) => ReplyPartMessage.Sent({ foot }),
            PressedRest: () => undefined,
            PressedStop: () => undefined,
          },
        }),
        h.div
          .key("news")
          .children(
            PartNews(h, {
              key: "news",
              props: { news: notice ? shown.news : null, thread },
            }),
          ),
      );
  },
});

// A message part, which acts by the reader's commands for its thread.
const ReaderMessage = Html.component({
  name: "leaf/ReaderMessage",
  props: Schema.Struct({
    widget: Schema.String,
    thread: Schema.String,
    message: Schema.String,
    notice: Schema.Boolean,
    replies: Schema.Boolean,
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    commands: {
      provider: ReaderCommands,
      select: (_model, { widget, thread }) => JSON.stringify([widget, thread]),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { thread, message, notice, replies } = h.props;
    return MessagePart(h, {
      key: message,
      props: { thread, message, notice, replies, commands: h.reads.commands },
    });
  },
});

/** The part of a thread a package reader's view draws where it offers it (threads.js,
 *  `ThreadPart`): `widget` the reader's widget's id, `outlet` the id the part reports
 *  its offer under, `kind` the part, `thread` the thread's key and `message` the turn's
 *  key for a message part. It draws nothing where the reader draws the part elsewhere
 *  (`readerPartsAtom`); a message or reply part stands in a box marked with its thread
 *  and message, which the reader's measure of its news and its routes find. */
export const ReaderPart = Html.component({
  name: "leaf/ReaderPart",
  props: Schema.Struct({
    widget: Schema.String,
    outlet: Schema.String,
    kind: Schema.Literals(["thread", "message", "reply"]),
    thread: Schema.String,
    message: Schema.NullOr(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    part: {
      provider: PartState,
      select: (_model, { widget, outlet, thread }) =>
        JSON.stringify([widget, outlet, thread]),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { widget, kind, thread, message } = h.props;
    const { draws, notice, replies } = h.reads.part;
    if (!draws) return contents(h, []);
    if (kind === "thread")
      return ThreadCard(h, {
        key: thread,
        props: { thread, surface: READER, folded: false },
      });
    return h.div
      .attr("data-lf-part-of", thread)
      .attr("data-lf-message", message ?? undefined)
      .children(
        kind === "message" && message !== null
          ? ReaderMessage(h, {
              key: message,
              props: { widget, thread, message, notice, replies },
            })
          : ReplyPart(h, { key: "reply", props: { widget, thread, notice } }),
      );
  },
});

// ---------------------------------------------------------------------------
// Where a route lands
// ---------------------------------------------------------------------------

/** What a route asks to land on in a thread: the message `message` names, the thread
 *  whole (`part: "thread"`), or else its reply box. */
type Landing = { message?: string | null; part?: ThreadPart };
// The id of the message `message` names in `thread`, null where it names none.
const messageId = (thread: Pick<ThreadRecord, "msgs">, message: string | null) =>
  (message && thread.msgs.find((item) => item.key === message)?.id) || null;
// A thread's card, which a reader's message and reply parts don't count as, though they
// wear a card's marks.
const CARD = ".lf-page-thread[data-lf-thread]:not(.lf-primary-part)";

/** Where a route lands in the threads drawn under `owner`, the reader's view, in its
 *  document or a shadow tree its view lays cards out in: on the message a route names,
 *  the thread whole, or its reply box (`destination`), in the thread's card, else in
 *  its parts, on the message, the first part, or the reply part's box. A message drawn
 *  as no row of its own, as a later reaction, is reached at its thread (focus.js,
 *  `threadFocusDestination`). It may land inside a card or a part, or on a thread whole
 *  or reply box standing apart from its card, as the floating panel's view and field
 *  are (`ownsDestination`). */
export function readerAt(owner: Element) {
  const cards = () =>
    treesUnder(owner).flatMap((tree) => [...tree.querySelectorAll(CARD)]);
  const cardOf = (id: string) => {
    for (const tree of treesUnder(owner))
      for (const node of drawnThreadsWithId(tree, id))
        if (node.matches(CARD) && renderedUnder(node, owner)) return node;
    return null;
  };
  return Object.freeze({
    owner,
    destination: (
      thread: Pick<ThreadRecord, "key" | "id" | "msgs">,
      { message = null, part = null }: Landing = {},
    ) => {
      const id = messageId(thread, message);
      if (message && !id) return null;
      const card = cardOf(thread.id);
      if (card) {
        const node = id ? card.querySelector(messageWithId(id)) : null;
        if (node) return node;
        if (message || part === "thread") return wholeThread(card);
        return threadReplyInput(card) ?? wholeThread(card);
      }
      const parts = drawnParts(owner, thread.key);
      if (id)
        for (const box of parts) {
          const node = box.querySelector(messageWithId(id));
          if (node) return node;
        }
      const first = parts[0]?.querySelector(":scope > .lf-primary-part") ?? null;
      if (message || part === "thread") return first;
      return partsReply(owner, thread.key) ?? first;
    },
    ownsDestination: (node: Element) =>
      cards().some(
        (card) =>
          under(node, card) ||
          wholeThread(card) === node ||
          threadPart(card, "reply") === node,
      ) ||
      [...owner.querySelectorAll("[data-lf-part-of]")].some((part) =>
        under(node, part),
      ),
  });
}
/** The page's primary reader as a route reaches it (records/thread/destination.js). */
export type ReaderDestinations = ReturnType<typeof readerAt>;
