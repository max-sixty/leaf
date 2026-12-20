/* The page's primary reader of Thread conversations: the one presentation, a
   package's or the floating panel's, that draws threads, or parts of them, in outlets it
   names (records/thread/presentation.js, `attach`). A package's reader paints in the
   Mount that draws its outlets (threads.js, `PrimaryReader`), and asks it to paint again
   where something besides its reading moves what its parts show: a part's news or
   words, and the user arriving in a part (`paintAgain`). The floating panel's view
   draws its card of each thread itself, so its reader is the card lookup every reader
   builds on (`cardReader`), with no parts. */
import { Atom, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { threadKey } from "../../state/thread/model.js";
import { threadCollectionAtom } from "./state.js";
import { randomId } from "../../base/ids.js";
import { documentRuntimeFor } from "../../base/effect-runtime.js";
import {
  mountChrome,
  type ChromeComponent,
  type ChromeView,
} from "../../readings/effect-root.js";
import {
  byRenderedOrder,
  renderedUnder,
  shadowHost,
  treesUnder,
  under,
} from "../../lib/shadow-tree.js";
import { threadReading, threadReadingAtom } from "./thread-card.js";
import { ThreadCard } from "./card.js";
import { messageReading, type MessageReading } from "./messages.js";
import { threadLeading } from "./workflow.js";
import { ALONE, ThreadMessage } from "./transcript.js";
import { REPLY_HINT } from "../../base/voice.js";
import { ReplyBox } from "./reply-box.js";
import { landSend, SendFootSchema, type SendFoot } from "./reply-landing.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { keeps } from "../../lib/keeps.js";
import { contents } from "../../lib/effect-helpers.js";
import { generatedElement } from "../../base/element-markers.js";
import { elementById } from "../../readings/passages.js";
import {
  THREAD,
  declareThreadParts,
  drawnThreadsWithId,
  messageWithId,
  threadPart,
  wholeThread,
} from "./selectors.js";
import { threadReplyInput } from "./focus.js";
import { openWalkedRewrite, threadRewrites } from "./message-edit.js";
import { orderChildren } from "../../dom/dom-children.js";
import { followPartArrivals, measureParts, watchHeldParts } from "./message-part.js";
import {
  askedQuestion,
  drawingScopes,
  messageScopes,
  nameDrawing,
  threadScopes,
} from "./thread-keys.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { landInThread } from "./landing.js";
import {
  PartNews,
  PARTS,
  placesAtom,
  plain,
  READER,
  showHeld,
  shownIn,
  type NewsNotice,
  type ShownThread,
} from "./held-news.js";
import { turns } from "../../state/thread/model.js";
import type { SemanticDocument } from "../../state/semantic-application.js";
import type { ThreadCollection } from "./state.js";
import type { SurfaceContext } from "./inline.js";
import type { ThreadCommands, ThreadRecord } from "./thread-card.js";
import type { ThreadPart } from "./destination.js";
import type { PartOffer } from "./outlets.js";

// The places a primary reader draws its threads at: its own layout, and its message and
// reply parts (held-news.js). The floating panel's view shows what its card holds as
// it opens a thread itself (panel/panel-thread-controller.js, `showOpened`).
const OWN_PLACES = Object.freeze([READER, PARTS]);

/* A selected primary reader joins the required thread presentation. It draws complete
   conversations or retained fragments in the outlets its presentation's view draws and
   offers (outlets.js, `PartOffer`); core owns their generated roots, editors,
   exact-version read observation and message widgets (each surface mounts its own `Seat`
   backed by shared `WidgetState`). A thread part is the whole thread, drawn as every
   surface draws one, the thread's card (card.ts), in a box of the reader's; the card
   holds back its own news, and a route lands in it as in any card (`cardReader`). A
   message part is one of its thread's turns (state/thread/model.js,
   `turns`), the messages a card draws: its root, even a reaction, and its spoken
   messages.
   A later reaction stands as the pressed chip on the message it answers, so naming one
   as a part of its own is refused, as naming a message the thread lacks is. A message
   part offers the user's rewrite of it, and a reply part ↑ to the latest, as a thread
   card does, through the thread's one rewrite owner over the parts this reader draws
   (`threadRewrites`). Layout and disclosure belong to the caller. The thread's reply
   destination is its reply box as the parts stand: a thread's or a reply part's, or the
   one the presentation drawing them declares (selectors.js, `threadPart`), as the
   floating panel declares its field. A message part holds no box of its own and
   declares that one as its reply, so where the reader draws the thread's reply box,
   Enter or `c` on a message part a walk or a rewrite's Save left the user on writes in
   it, as on a card. A reply part takes the presentation's words for its box. Its send's
   turn is a message part of its own, so the send lands in the paint that draws the turn,
   while the send's gesture is still the user's latest (reply-landing.js, `landSend`), as
   a card lands its own in the run that draws the reading it sent into (card.ts,
   `CardWork`). It stands in a resolved thread too,
   where a reply reopens the thread, as a card's reply row does.
   The reader's card of a thread and its parts of it are each a place of the thread
   (held-news.ts, `READER` and `PARTS`), which holds back news that would move what the
   reader reads. The card measures for itself; the reader measures what its parts would
   move of each reading (`partsMove`) as it prepares a paint, and the thread's places
   decide what they show. The presentation is told what the reader shows of each thread,
   as its card or its parts draw it, before it chooses its outlets (`held`), and the
   parts draw that. The notice of what the parts hold stands at the end of the first
   message part's head, in room every such head keeps for it, so news arriving moves
   none of the head's words, else in the reply part. */
export type PrimaryCollection = Pick<ThreadCollection, "phase" | "threads">;
// What the reader's card and its parts hold of the thread `key` names, else null for
// each, which a decision of another place drawing the thread leaves as it was.
const readerHeldAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const { places } = get(placesAtom(key));
    const held = (place: string) => {
      const shown = places[place]?.shown;
      return shown?.held ? shown : null;
    };
    return [held(READER), held(PARTS)] as const;
  }).pipe(
    Atom.withEquality(
      (was: readonly unknown[], now: readonly unknown[]) =>
        was[0] === now[0] && was[1] === now[1],
    ),
  ),
);
/** What the primary reader's card and parts hold of each thread on the page, read
 *  through `get` (held-news.ts, `READER` and `PARTS`): the reading each holds back, else
 *  null. Each change, a decision of the reader's card or a gesture's release, draws the
 *  reader's parts again and tells its presentation (`held`). */
export const readerHoldsAtom = Atom.make((get) =>
  get(threadCollectionAtom).threads.flatMap((thread) =>
    get(readerHeldAtom(threadKey(thread))),
  ),
).pipe(
  Atom.withEquality(
    (a: readonly unknown[], b: readonly unknown[]) =>
      a.length === b.length && a.every((each, at) => each === b[at]),
  ),
);
/** What the presentation that draws the reader's outlets gives it: the threads the
 *  reader holds, each paint, for a view that draws parts of them (`held`), and whether
 *  its view has drawn the layout for the threads it was last given (`laidOut`). */
export type PrimaryParts = {
  held?: (collection: PrimaryCollection) => void;
  laidOut?: () => boolean;
};
type PartBase = {
  // The thread the part draws, by its key.
  key: string;
  node: HTMLDivElement;
  dispose: () => void;
};
type WholePart = PartBase & { kind: "thread" };
type MessagePart = PartBase & {
  kind: "message";
  messageKey: string;
  // The message as the paint that last placed the part read it.
  reading: MessageReading | null;
  present: (
    reading: MessageReading,
    news: NewsNotice | null,
    thread: string,
    question: string | null,
  ) => Promise<void>;
};
type ReplyPart = PartBase & {
  kind: "reply";
  notice: (news: NewsNotice | null) => Promise<void>;
};
type RetainedPart = WholePart | MessagePart | ReplyPart;
type PartRequest = { key: string; outlet: Element } & (
  | { kind: "thread"; message: null }
  | { kind: "reply"; message: null }
  | { kind: "message"; message: string }
);
type Nomination = PartRequest & { identity: string; thread: ThreadRecord };
// The widgets that messages draw.
const threadWidgets = (descriptors: SemanticDocument["descriptors"]) =>
  [...descriptors.values()]
    .filter((descriptor) => descriptor.document.kind === "thread")
    .map((descriptor) => descriptor.id);
// A part's view: `component` drawn in the part's box `node` by a root of its own, from
// the props each `draw` gives it, whose promise is that draw's.
function partView<Props, Model, Msg, Events, R>(
  component: ChromeComponent<Props, Model, Msg, Events, R>,
  node: Element,
  onEmit?: (event: Events) => void,
) {
  let mounted: ChromeView<Msg> | null = null;
  let propsAtom: Atom.Writable<Props> | null = null;
  return {
    draw(props: Props): Promise<void> {
      if (mounted && propsAtom) {
        documentRuntimeFor(node.ownerDocument).registry.set(propsAtom, props);
        return mounted.committed();
      }
      propsAtom = Atom.make(props);
      mounted = mountChrome(component, node, propsAtom, onEmit ? { onEmit } : {});
      return Promise.resolve();
    },
    close() {
      mounted?.close();
      mounted = null;
      propsAtom = null;
    },
  };
}
// A whole thread's part: the thread's card, as the child of a root of its own
// (`partView`), since a root provides the tooltip scope the card provides itself
// (readings/effect-root.ts, `mountChrome`), and one component can't provide it twice.
const WholeThread = Html.component({
  name: "leaf/PrimaryThread",
  props: Schema.Struct({ thread: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(h, [
      ThreadCard(h, {
        key: h.props.thread,
        props: { thread: h.props.thread, surface: "reader", folded: false },
      }),
    ]),
});
// A reply part's view: the thread's reply box, which takes the presentation's words,
// and after it, in room the part keeps for it (surfaces.css, `.lf-primary-news`), the
// notice of what the parts hold (`PartNews`). It tells the reader of a change to the
// box's words, of ↑ asking to rewrite the user's last message (replies.js), and of a
// send, from where the box stood (`landSend`, reply-landing.js).
const ReplyPartEvents = UiSchema.TaggedEnum({
  Changed: {},
  EditLast: { id: Schema.String },
  Sent: { foot: SendFootSchema },
});
const ReplyPartView = Html.component({
  name: "leaf/PrimaryReply",
  props: Schema.Struct({
    thread: Schema.String,
    news: Schema.NullOr(Schema.Struct({ text: Schema.String, label: Schema.String })),
  }),
  model: Schema.Null,
  message: ReplyPartEvents,
  events: ReplyPartEvents,
}).make({
  init: () => null,
  update: ($, event) => $.emit(event),
  view: (h) => {
    const { thread, news } = h.props;
    return contents(h, [
      ReplyBox(h, {
        key: thread,
        props: { thread, hint: REPLY_HINT },
        onEmit: {
          Changed: () => ReplyPartEvents.Changed(),
          EditLast: ({ id }) => ReplyPartEvents.EditLast({ id }),
          Sent: ({ foot }) => ReplyPartEvents.Sent({ foot }),
          PressedRest: () => undefined,
          PressedStop: () => undefined,
        },
      }),
      h.div.key("news").children(PartNews(h, { key: "news", props: { news, thread } })),
    ]);
  },
});
// The box a part stands in, which Leaf generates and draws.
const partBox = (className: string) => {
  const node = document.createElement("div");
  node.className = className;
  node.dataset.lfRuntime = ""; // readings/passages.js, leafSurface
  generatedElement(node);
  return node;
};
/** What a route asks to land on in a thread: the message `message` names, the thread
 *  whole (`part: "thread"`), or else its reply box. */
type Landing = { message?: string | null; part?: ThreadPart };
// The id of the message `message` names in `thread`, null where it names none.
const messageId = (thread: Pick<ThreadRecord, "msgs">, message: string | null) =>
  (message && thread.msgs.find((item) => item.key === message)?.id) || null;

/** The cards of threads drawn under `owner`, in its document or a shadow tree its view
 *  lays parts out in, apart from a reader's own parts (`parts`), which wear a card's
 *  marks. A route lands in a thread's card on the message it names, the thread whole,
 *  or its reply box (`destination`); a message drawn as no row of its own, as a later
 *  reaction, is reached at its thread (focus.js, `threadFocusDestination`). It may land
 *  inside a card, or on its thread whole or reply box standing apart from it, as the
 *  floating panel's view and field are (`ownsDestination`). This is the whole reader
 *  of the floating panel, whose view draws its cards itself. */
export function cardReader(
  owner: Element,
  parts: () => ReadonlySet<Element> = () => new Set(),
) {
  const cards = () => {
    const own = parts();
    return treesUnder(owner).flatMap((tree) =>
      [...tree.querySelectorAll(".lf-page-thread[data-lf-thread]")].filter(
        (node) => !own.has(node),
      ),
    );
  };
  const cardOf = (id: string) => {
    const own = parts();
    for (const tree of treesUnder(owner))
      for (const node of drawnThreadsWithId(tree, id))
        if (!own.has(node) && renderedUnder(node, owner)) return node;
    return null;
  };
  return Object.freeze({
    owner,
    cards,
    destination: (
      thread: Pick<ThreadRecord, "key" | "id" | "msgs">,
      { message = null, part = null }: Landing = {},
    ) => {
      const id = messageId(thread, message);
      const card = (!message || id) && cardOf(thread.id);
      if (!card) return null;
      const node = id ? card.querySelector(messageWithId(id)) : null;
      if (node) return node;
      if (message || part === "thread") return wholeThread(card);
      return threadReplyInput(card) ?? wholeThread(card);
    },
    ownsDestination: (node: Element) =>
      cards().some(
        (card) =>
          under(node, card) ||
          wholeThread(card) === node ||
          threadPart(card, "reply") === node,
      ),
  });
}
/** The page's primary reader as a route reaches it (records/thread/destination.js). */
export type ReaderDestinations = Pick<
  ReturnType<typeof cardReader>,
  "owner" | "destination" | "ownsDestination"
>;

export function createPrimaryReader(
  owner: Element,
  { held: heldBy, laidOut = () => true }: PrimaryParts,
  commands: ThreadCommands,
  paintAgain: () => Promise<unknown>,
  { onFailure = () => {} }: { onFailure?: () => void } = {},
) {
  let active = true;
  // Whether the presentation's own part of the current paint failed: what it was told
  // the reader holds (`held`), or its paint.
  // The paint that fails cancels the reader, which
  // then says so (`onFailure`), and reads as `failed` until a later paint draws.
  let failing = false;
  let failed = false;
  let generation = 0;
  let selected: Nomination[] = [];
  const views = new Map<string, RetainedPart>();
  const destinations = new Map<string, RetainedPart[]>();
  const { registry } = documentRuntimeFor(owner.ownerDocument);
  // The reader's own name among the drawings of each thread, which signs what its parts
  // tell the thread's places, so its leaving drops only a place it measured at last
  // (held-news.ts, `decide`).
  const by = randomId();
  // Each thread the reader holds, by its key, as the paint that last placed parts drew it,
  // held news and all, as its card or its parts show it.
  let shown = new Map<string, ShownThread>();
  // The threads the last paint measured the parts of.
  let measured: ReadonlySet<string> = new Set<string>();
  // The sends from a reply part's box that have yet to land, each in the paint that
  // draws its turn (the header): its box and where the box stood as the user sent.
  const sends: { node: HTMLElement; foot: SendFoot | null; mayLand: () => boolean }[] =
    [];
  // Whether the reader draws the thread `key` whole, as its card, rather than as parts.
  const drawnWhole = (key: string) =>
    (destinations.get(key) ?? []).some((part) => part.kind === "thread");
  // The next paint, which measures the parts again.
  const again = () => void paintAgain().catch(() => {});
  // While the parts hold news of a thread, the reader paints again once its growth
  // would move nothing the user sees (message-part.ts, `watchHeldParts`).
  const watch = watchHeldParts(owner, again);
  // The user's arrivals in the reader's parts (message-part.ts, `followPartArrivals`),
  // after which the reader paints again, no reading bringing that paint. A card the
  // reader draws hears its own.
  const stopArrivals = followPartArrivals(
    (node) => {
      const part = [...views.values()].find(
        (view) => view.kind !== "thread" && under(node, view.node),
      );
      return part ? { box: part.node, key: part.key } : null;
    },
    (key) => Boolean(shown.get(key)?.held),
    (_key, keep) => void paintAgain().then(keep, keep),
  );
  // The reader stops drawing the parts of every thread it holds.
  const leave = () => {
    for (const key of shown.keys())
      registry.set(placesAtom(key), { _tag: "Left", place: PARTS, by });
  };
  // Each thread's rewrites over the message parts of it this reader draws
  // (`threadRewrites`): its messages in the thread's order, and its reply box. A whole
  // thread's card keeps its own.
  const rewrites = new Map<string, ReturnType<typeof threadRewrites>>();
  const partsOf = <K extends RetainedPart["kind"]>(
    key: string,
    kind: K,
  ): Extract<RetainedPart, { kind: K }>[] => {
    const parts: Extract<RetainedPart, { kind: K }>[] = [];
    for (const item of selected) {
      const view = views.get(item.identity);
      if (item.key === key && view && isKind(view, kind)) parts.push(view);
    }
    return parts;
  };
  const isKind = <K extends RetainedPart["kind"]>(
    view: RetainedPart,
    kind: K,
  ): view is Extract<RetainedPart, { kind: K }> => view.kind === kind;
  // The thread's reply box as the parts drawn stand, in a reply part or where the
  // presentation around them declares it. A message part holds none of its own and
  // declares this one as its reply.
  const replyOf = (key: string) => {
    for (const view of destinations.get(key) ?? []) {
      if (view.kind !== "reply") continue;
      const input = !view.node.hidden && threadPart(view.node, "reply");
      if (input) return input;
    }
    return null;
  };
  const rewritesOf = (key: string) => {
    let rewrite = rewrites.get(key);
    if (!rewrite) {
      rewrite = threadRewrites({
        messages: () => {
          const order = shown.get(key)?.source.msgs.map((message) => message.key);
          return partsOf(key, "message")
            .toSorted(
              (a, b) =>
                (order?.indexOf(a.messageKey) ?? 0) -
                (order?.indexOf(b.messageKey) ?? 0),
            )
            .flatMap((view) => (view.reading ? [view.reading] : []));
        },
        messageNode: (id) =>
          partsOf(key, "message")
            .find((view) => view.reading?.id === id)
            ?.node.querySelector(messageWithId(id)) ?? null,
        box: () => replyOf(key),
        home: (node) => {
          const home = node?.closest(THREAD);
          if (!home)
            throw new Error("A primary message must stand in its drawn thread");
          return home;
        },
        // Opening a rewrite shows what the thread holds.
        opening: () => showHeld(key),
      });
      rewrites.set(key, rewrite);
    }
    return rewrite;
  };
  // The slots each box a part stands reaches its place through, by the box.
  const slotsOf = new Map<Element, HTMLSlotElement[]>();
  // Takes a box out of its place, with the slots it stood in.
  const unplace = (box: Element) => {
    box.remove();
    for (const slot of slotsOf.get(box) ?? []) slot.remove();
    slotsOf.delete(box);
  };
  // The nominations every place of which still stands inside the connected owner: an
  // outlet the view took away since the paint read it draws nothing.
  const standing = (items: readonly Nomination[]) =>
    items.filter(
      ({ outlet }) => owner.isConnected && outlet.isConnected && under(outlet, owner),
    );
  const clear = () => {
    sends.length = 0;
    for (const view of views.values()) {
      view.dispose();
      unplace(view.node);
    }
    views.clear();
    destinations.clear();
    rewrites.clear();
    leave();
    watch(false);
  };
  // A paint reads `collection` by `context` (inline.js), whose fields it draws by too,
  // and which of its messages' widgets are threads' by the document it presents
  // (`descriptors`). It draws each part in the outlet `parts` offers for it, in
  // the order the outlets stand: a whole thread once, where no part of it stands before,
  // and each of its messages, and its reply, once where no whole thread does; an outlet
  // for a thread the reader holds no more, or a message the thread lacks, draws nothing.
  function prepare(
    context: SurfaceContext,
    collection: PrimaryCollection,
    { descriptors }: Pick<SemanticDocument, "descriptors">,
    parts: readonly PartOffer[],
  ) {
    const current = ++generation;
    failing = false;
    // Each thread as the reader shows it, held news and all, which the presentation's
    // view is told too, so it lays out the turns the parts draw: as its card shows it,
    // where the reader draws it whole, else as the thread's places decide of what the
    // reader measured of its parts, which it measures each paint where its outlets offer
    // a part of the thread or it draws one; as it stands where it draws none, so a
    // reader drawing no parts, as the floating panel's draws none, measures nothing.
    const byKey = new Map<string, ShownThread>();
    const offered = new Set(parts.map(({ thread }) => thread));
    const measuring = new Set<string>();
    for (const thread of collection.threads) {
      // The thread's reading every place of it measures, so a reading as it was reads
      // as the same one (thread-card.ts, `threadReadingAtom`).
      const reading =
        registry.get(threadReadingAtom(threadKey(thread))) ??
        threadReading(thread, context.agent);
      if (!offered.has(reading.key) && !destinations.has(reading.key)) {
        byKey.set(reading.key, plain(reading));
        continue;
      }
      measuring.add(reading.key);
      measureParts(
        by,
        reading,
        (destinations.get(reading.key) ?? []).flatMap((part) =>
          part.kind === "thread"
            ? []
            : [
                {
                  node: part.node,
                  message: part.kind === "message" ? part.messageKey : null,
                },
              ],
        ),
      );
      const places = placesAtom(reading.key);
      const place = drawnWhole(reading.key) ? READER : PARTS;
      byKey.set(reading.key, shownIn(registry.get(places), place) ?? plain(reading));
    }
    // The presentation's own calls: one that throws fails its part of the paint.
    const presenting = <T>(call: () => T) => {
      try {
        return call();
      } catch (error) {
        failing = true;
        throw error;
      }
    };
    presenting(() =>
      heldBy?.(
        Object.freeze({
          phase: collection.phase,
          threads: Object.freeze([...byKey.values()].map(({ source }) => source)),
        }),
      ),
    );
    const nominations: Nomination[] = [];
    // Each outlet by the id its element wears, in the owner's document or in a shadow
    // tree the owner's view attaches to lay its parts out, which the reader reaches
    // through slots (`paint`).
    let trees: readonly (Element | ShadowRoot)[] | null = null;
    const outletOf = (id: string) =>
      elementById(id, owner) ??
      (trees ??= treesUnder(owner).slice(1))
        .map((tree) => tree.querySelector(`[id="${CSS.escape(id)}"]`))
        .find((found) => found !== null) ??
      null;
    const placed = byRenderedOrder(
      parts.flatMap((offer) => {
        const outlet = outletOf(offer.outlet);
        return outlet && renderedUnder(outlet, owner) ? [{ offer, outlet }] : [];
      }),
      ({ outlet }) => outlet,
    );
    for (const { offer, outlet } of placed) {
      const thread = byKey.get(offer.thread)?.source;
      const message = offer.part === "message" ? offer.message : null;
      if (!thread || (offer.part === "message" && message === null)) continue;
      if (message !== null && !turns(thread).some((item) => item.key === message))
        continue;
      const identity = JSON.stringify([offer.part, offer.thread, message]);
      // A whole thread draws every part of it.
      const covers = (kind: PartRequest["kind"]) => kind === "thread";
      if (
        nominations.some(
          (item) =>
            item.identity === identity ||
            (item.key === offer.thread && (covers(item.kind) || covers(offer.part))),
        )
      )
        continue;
      const key = offer.thread;
      nominations.push(
        message !== null
          ? { kind: "message", key, message, outlet, identity, thread }
          : {
              kind: offer.part === "thread" ? "thread" : "reply",
              key,
              message: null,
              outlet,
              identity,
              thread,
            },
      );
    }
    if (!active || current !== generation) return null;
    selected = nominations;
    shown = byKey;
    // A thread the reader stops measuring leaves its parts place, as the reader's own
    // leaving does (`leave`), so a hold the reader placed there goes with it.
    for (const key of measured)
      if (!measuring.has(key))
        registry.set(placesAtom(key), { _tag: "Left", place: PARTS, by });
    measured = measuring;
    watch([...byKey].some(([key, thread]) => thread.held && !drawnWhole(key)));
    return {
      // Resolves once the reader has drawn, with the widgets of the messages it drew,
      // which its paint waits for apart from its words (presentation.js).
      paint: async () => {
        const widgets = await paint(context.agent, descriptors, current).catch(
          (error: unknown) => {
            failing ||= current === generation;
            throw error;
          },
        );
        if (active && current === generation) failed = false;
        return widgets;
      },
      current: () => active && current === generation,
    };
  }
  const messageSource = (thread: ThreadRecord, key: string) => {
    const message = thread.msgs.find((entry) => entry.key === key);
    if (!message) throw new Error(`Thread ${thread.key} has no message ${key}`);
    return message;
  };
  const messageModel = (thread: ThreadRecord, key: string, agent: string) => {
    const message = messageSource(thread, key);
    return messageReading(message, {
      agent,
      workflows: message.workflows,
      userTurn: threadLeading(thread, agent)?.turn === "user",
    });
  };
  // A new part's view of the thread `item` nominates, in its box.
  function partFor(item: Nomination): RetainedPart {
    if (item.kind === "thread") {
      // The thread's card, which a box of the reader's holds so the box can stand in the
      // outlet as any part does.
      const node = partBox("lf-ui");
      const card = partView(WholeThread, node);
      void card.draw({ thread: item.key });
      return { kind: "thread", key: item.key, node, dispose: () => card.close() };
    }
    const node = partBox("lf-page-thread lf-ui lf-primary-part");
    node.dataset.lfFocusFace = "over";
    node.dataset.lfKind = item.kind;
    node.tabIndex = -1;
    node.dataset.lfOffer = "";
    if (item.kind === "reply") {
      // A change to the box's words draws the reader again, and so does a send, whose
      // paint draws its turn and lands it (`sends`); ↑ from it rewrites the user's last
      // message where a message part of the reader draws it.
      const reply = partView(ReplyPartView, node, (event) => {
        if (event._tag === "Changed") again();
        else if (event._tag === "Sent") {
          sends.push({
            node,
            foot: event.foot,
            mayLand: retainUserIntent({ available: () => node.isConnected }),
          });
          again();
        } else
          openWalkedRewrite(
            partsOf(item.key, "message")
              .find((view) => view.reading?.id === event.id)
              ?.node.querySelector(messageWithId(event.id)) ?? null,
          );
      });
      void reply.draw({ thread: item.key, news: null });
      return {
        kind: "reply",
        key: item.key,
        node,
        notice: (news) => reply.draw({ thread: item.key, news }),
        dispose: () => reply.close(),
      };
    }
    // A press on a reply's reactions is the user acting in this thread, so what the
    // thread holds shows with it, as in a card (card.ts). The part's box holds
    // `ThreadMessage` directly, its notice in its head, and names its key scopes as a
    // drawing of the thread (thread-keys.ts).
    const partCommands = {
      ...commands,
      reaction: {
        ...commands.reaction,
        pressed: () => showHeld(item.key),
      },
      edit: rewritesOf(item.key).edit,
    };
    const message = partView(ThreadMessage, node, (event) => {
      if (event._tag === "RequestedReply") landInThread(replyOf(item.key));
    });
    const scopes = threadScopes();
    nameDrawing(node, scopes.thread);
    declareThreadParts(node, {
      reply: () => replyOf(item.key),
      resolution: () => null,
      move: () => null,
      whole: (part) => part,
      controls: () => null,
    });
    return {
      kind: "message",
      key: item.key,
      node,
      messageKey: item.message,
      reading: null,
      present(reading, news, thread, question) {
        this.reading = reading;
        keeps(
          node,
          KEY_SCOPE,
          drawingScopes(`${scopes.thread} ${messageScopes(scopes.messages)}`, question),
        );
        return message.draw({
          message: reading,
          place: ALONE,
          folded: false,
          arrived: false,
          news,
          // The part's one message is its latest, which the copy key takes while the
          // user is in no part of the thread.
          copying: {
            scope: scopes.messages,
            of: thread,
            at: scopes.thread,
            latest: true,
          },
          keys: {
            ...scopes,
            of: thread,
            // Enter on the part writes in the reply its reader draws for the thread,
            // where it draws one.
            replies: (destinations.get(item.key) ?? []).some(
              (part) => part.kind === "reply",
            ),
          },
          commands: partCommands,
        });
      },
      dispose() {
        this.reading = null;
        message.close();
      },
    };
  }
  async function paint(
    agent: string,
    descriptors: SemanticDocument["descriptors"],
    current: number,
  ): Promise<readonly string[]> {
    if (!active || generation !== current) return [];
    selected = standing(selected);
    const wanted = new Set(selected.map((item) => item.identity));
    const keys = new Set(selected.map((item) => item.key));
    for (const key of rewrites.keys()) if (!keys.has(key)) rewrites.delete(key);
    for (const [key, view] of views)
      if (!wanted.has(key)) {
        view.dispose();
        unplace(view.node);
        views.delete(key);
      }
    destinations.clear();
    const children = new Map<Element, Element[]>();
    const place = (parent: Element, node: Element) => {
      const nodes = children.get(parent) ?? [];
      nodes.push(node);
      children.set(parent, nodes);
    };
    const drawing: { item: Nomination; view: RetainedPart }[] = [];
    for (const item of selected) {
      let view = views.get(item.identity);
      if (!view) {
        view = partFor(item);
        views.set(item.identity, view);
      }
      // A native slot keeps the canonical conversation and its authored widgets in
      // the document's stylesheet scope, including html/body state conditions.
      // The package's shadow tree owns only their physical layout. No copied style
      // sheet or second renderer is needed for arbitrary nested package widgets.
      const box = view.node;
      const slots = slotsOf.get(box) ?? [];
      slotsOf.set(box, slots);
      let destination = item.outlet;
      let previous = null;
      let depth = 0;
      for (let host; (host = shadowHost(destination.getRootNode()));) {
        let slot = slots[depth];
        if (!slot) {
          slot = document.createElement("slot");
          slot.name = "lf-thread-part-" + randomId();
          slots.push(slot);
        }
        keeps(slot, "slot", previous?.name ?? null);
        place(destination, slot);
        previous = slot;
        destination = host;
        depth++;
      }
      for (const slot of slots.splice(depth)) slot.remove();
      keeps(box, "slot", previous?.name ?? null);
      place(destination, box);
      const parts = destinations.get(item.key) ?? [];
      parts.push(view);
      destinations.set(item.key, parts);
      drawing.push({ item, view });
    }
    for (const [parent, nodes] of children) orderChildren(parent, nodes);
    // Each part draws where it now stands. A whole thread's card draws itself.
    const draws: Promise<unknown>[] = [];
    for (const { item, view } of drawing) {
      if (view.kind === "thread") continue;
      keeps(view.node, "data-lf-thread", item.thread.id);
      keeps(view.node, "data-lf-attempt", item.thread.root.attempt ?? null);
      // The notice of what the parts hold stands in the thread's first message part,
      // else in its reply part.
      const first =
        selected.find((part) => part.key === item.key && part.kind === "message") ??
        selected.find((part) => part.key === item.key);
      const notice = first === item ? (shown.get(item.key)?.news ?? null) : null;
      if (view.kind === "message") {
        draws.push(
          view.present(
            messageModel(item.thread, view.messageKey, agent),
            notice,
            item.thread.id,
            askedQuestion(item.thread),
          ),
        );
      } else draws.push(view.notice(notice));
    }
    // What the reader drew is on screen once its views' draws have committed
    // (transcript.js), and a send from a reply part lands there before the next frame.
    // Widget preparation is separate readiness, which the paint waits for once the parts
    // have drawn, so it postpones neither these words nor what the page's seats draw.
    await Promise.all(draws);
    // A send lands once the view has drawn the layout for the threads the reader holds,
    // the turn the send made among them, so the paint has drawn the turn above the box
    // it was sent from.
    if (laidOut() && active && generation === current)
      for (const { node, foot, mayLand } of sends.splice(0))
        if (mayLand()) landSend(node, foot);
    // Which widgets the presentation waits for is read once: a widget arriving is no
    // change to what the reader drew. Look up inside `owner` so a second copy mounted
    // earlier on the page never hides this reader's own copy.
    return threadWidgets(descriptors).filter((id) =>
      renderedUnder(elementById(id, owner), owner),
    );
  }
  // The cards drawn of threads under the owner, apart from the reader's own parts, which
  // wear a card's marks.
  const cards = cardReader(
    owner,
    () => new Set<Element>([...views.values()].map((view) => view.node)),
  );
  // Where a route lands in `thread` among the parts the reader draws, where no card of
  // it stands (`cardReader`): the message `message` names, the first part, or the
  // thread's reply box.
  const partDestination = (
    thread: Pick<ThreadRecord, "key" | "msgs">,
    { message = null, part = null }: Landing = {},
  ) => {
    const { key } = thread;
    const id = messageId(thread, message);
    if (message && !id) return null;
    const parts = destinations.get(key) ?? [];
    if (id)
      for (const view of parts) {
        const node = view.node.querySelector(messageWithId(id));
        if (node) return node;
      }
    const first = parts[0]?.node ?? null;
    if (message || part === "thread") return first;
    return replyOf(key) || first;
  };
  return Object.freeze({
    owner,
    // The reader's own places show what they hold of each thread the reader holds news
    // of, and of each the reader draws a card of (held-news.js, `showHeld`): its parts,
    // and the cards it or its presentation's view draws. A seat drawing the same thread
    // keeps what it holds back, so its words stay where the user reads them.
    release: () => {
      for (const [key, thread] of shown) if (thread.held) showHeld(key, OWN_PLACES);
      for (const card of cards.cards()) {
        const id = card.getAttribute("data-lf-thread");
        if (id) showHeld(id, OWN_PLACES);
      }
    },
    prepare,
    destination: (
      thread: Pick<ThreadRecord, "key" | "id" | "msgs">,
      request?: Landing,
    ) => cards.destination(thread, request) ?? partDestination(thread, request),
    // A node a route may land on: inside a part the reader draws, a reply part's box, or
    // one of the cards (`cardReader`).
    ownsDestination: (node: Element) =>
      [...views.values()].some((view) => under(node, view.node)) ||
      [...destinations.keys()].some((key) => replyOf(key) === node) ||
      cards.ownsDestination(node),
    cancel() {
      ++generation;
      clear();
      if (failing) {
        failing = false;
        failed = true;
        onFailure();
      }
    },
    get failed() {
      return failed;
    },
    unregister() {
      active = false;
      ++generation;
      clear();
      stopArrivals();
    },
  });
}
