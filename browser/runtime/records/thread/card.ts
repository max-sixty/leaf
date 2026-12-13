/* A thread's card: the component a surface draws for each thread it seats, keyed by the
   thread (`ThreadCard`). It draws the thread's view (thread-view.ts, `ThreadCardView`)
   in its own node, `.lf-page-thread`, from the thread as the document's registry reads
   it, and holds back news that would move what the reader reads (held-news.ts).

   What must outlive one card lives in the registry, keyed by the thread, so a card drawn
   on another surface takes it up: the reply's words, caret and undo history (replies.ts,
   which the card's scope hands back as it ends), and what the thread's cards show
   (held-news.ts, `shownAtom`), so a hold survives a move. A release, by a route
   (`showHeld`), a press on the notice or a reply's reactions, opening a rewrite or
   settling, clears what they show, so every card of the thread draws it as it stands.
   Each is dropped once its thread leaves the page. What dies with the node stays in the
   card's Model: its helpers.

   A seat (inline.ts) passes no head line, no scroller and no reply place, so the card
   draws its notice and settlement in its body, Next unread nowhere, and its reply box
   in the thread, where Enter on the thread lands.

   A card decides whether to show or hold a reading once it has drawn the one before,
   since only its drawn transcript says whether the news would move what the reader sees
   (`CardWork`): the view draws what the cards show, and the decision follows in the
   next flush, before the frame. A release shows the thread as it stands in the flush
   that asks. The user arriving at the card from outside it releases what it holds; a
   press into it decides again, as for a user in the thread. */
import {
  Atom,
  Command,
  Component,
  Context,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { invalidate, invalidation, readAtom } from "../../base/state-atom.js";
import { sameFields } from "../../base/snapshot.js";
import { contents, strictRef } from "../../lib/effect-helpers.js";
import { excerptWords } from "../../lib/words.js";
import { REOPEN_HINT, REPLY_HINT } from "../../base/voice.js";
import { growthIsSeen, whenNone } from "../../dom/geometry.js";
import { currentLocationIn, focused, onCurrentLocation } from "../../dom/focus.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { focusPlace } from "../../readings/user-place.js";
import {
  readingIsContinuous,
  watchReadingContinuity,
} from "../../base/reading-continuity.js";
import { agentAtom } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import { threadNamed, threadStateAtom } from "./state.js";
import type { TranscriptCommands } from "./transcript.js";
import { LISTED_NAME } from "./messages.js";
import {
  quoteReading,
  settlementProps,
  threadReading,
  type ThreadCommands,
  type ThreadReading,
} from "./thread-card.js";
import { ThreadCardView, type ThreadCardEvent } from "./thread-view.js";
import {
  keptOpenSummaries,
  said,
  shownAtom,
  threadChange,
  transcriptFoot,
  transcriptNewsMoves,
  withheld,
  type HeldThread,
  type ThreadChange,
} from "./held-news.js";
import { createReplyView, dismissReply } from "./replies.js";
import { threadRewrites } from "./message-edit.js";
import { settleThread } from "./folding.js";
import { landInThread, sayAlreadyResolved } from "./landing.js";
import { pinnedReply, scrollThreadIntoView } from "./reply-landing.js";
import { messageWithId, SAY_BOX, THREAD_SAY_ROW } from "./selectors.js";
import { askedQuestion, drawingScopes, nameDrawing } from "./thread-keys.js";

// ---------------------------------------------------------------------------
// The thread as the registry reads it, one member for each thread
// ---------------------------------------------------------------------------

const recordAtom = Atom.family((key: string) =>
  Atom.make((get) => threadNamed(key, get(threadStateAtom))),
);
// The thread's reading, which every card of it draws from, read once as its record or
// the page's agent changes. Each card names its own surface to its transcript.
const readingAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const record = get(recordAtom(key));
    return record ? threadReading(record, "card", {}, get(agentAtom)) : null;
  }),
);
const sameQuote = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// The words the thread is about, which follow the page and where placement puts them
// as well as the thread.
const quoteAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const record = get(recordAtom(key));
    return record ? quoteReading(get, record) : null;
  }).pipe(Atom.withEquality(sameQuote)),
);
// What a card draws its thread from: its reading and quote, whether the page has read
// the log, and whether a gesture of the user's stands in the thread.
const sourceAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const record = get(recordAtom(key));
    return {
      reading: get(readingAtom(key)),
      quote: get(quoteAtom(key)),
      ready: get(runtimeAtoms.phase) === "ready",
      gestured: Boolean(record && get(threadStateAtom).gestured.includes(record.id)),
    };
  }).pipe(Atom.withEquality(sameFields)),
);
const CardSource = UiAtom.family(sourceAtom, { name: "ThreadCardSource" });
const CardShown = UiAtom.family(shownAtom, { name: "ThreadCardShown" });

/** Moves as a card's node comes onto the page or leaves it, so a reading of the node a
 *  surface draws for a thread (surfaces.js, `surfaceFocusTarget`) follows the draws. */
export const cardsDrawnAtom = invalidation();

/** What the surfaces that seat threads act by, which the application provides: the
 *  page's thread acts a card takes (`commands`), and what sends the comment box home
 *  from an outlet row that leaves (surfaces.ts, `releaseOutlet`). */
export class ThreadSurfaces extends Context.Service<
  ThreadSurfaces,
  Readonly<{ commands: ThreadCommands; releaseOutlet: (row: Element) => void }>
>()("leaf/ThreadSurfaces") {}

// ---------------------------------------------------------------------------
// What the card shows
// ---------------------------------------------------------------------------

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const ShownSchema = strictRef((value): value is HeldThread => isObject(value));
// The reading as it stands, with nothing held, its summaries kept open as `kept` says.
const plain = (reading: ThreadReading, keptOpen: readonly string[] = []): HeldThread =>
  Object.freeze({ ...reading, news: null, keptOpen: Object.freeze([...keptOpen]) });

/** What the card acts by beside its view (`CardWork`): its reply box, its rewrites of
 *  the user's own messages, and what its transcript acts by. */
type Helpers = Readonly<{
  reply: ReturnType<typeof createReplyView>;
  rewrites: ReturnType<typeof threadRewrites>;
  transcript: TranscriptCommands;
}>;
const HelpersSchema = strictRef((value): value is Helpers => isObject(value));

const CardRef = Html.ref("ThreadCard.node", "div");

const ThreadCardMessage = UiSchema.TaggedEnum({
  // The card decided what the thread's cards show (`CardWork`), and whether the user
  // stood in it and saw it as it decided.
  Decided: { shown: ShownSchema, seen: Schema.Boolean },
  // Show the thread as it stands: a release.
  ShowAll: {},
  // What the card acts by stands (`CardWork`).
  Acquired: { helpers: HelpersSchema },
  // Its view asked for one of the thread's acts.
  Heard: {
    event: Schema.declare((value): value is ThreadCardEvent => isObject(value)),
  },
});
type Msg = (typeof ThreadCardMessage)["Type"];
/** What a card tells the surface drawing it: whether the thread it shows stands
 *  resolved, as it first shows it and whenever that changes, held news included, and
 *  whether the user stood in the card and saw it then, so a surface that moves the
 *  thread away can bring the user's next place into view. */
const ThreadCardEvents = UiSchema.TaggedEnum({
  Shown: { resolved: Schema.Boolean, seen: Schema.Boolean },
});

// ---------------------------------------------------------------------------
// The card's decisions, on its own nodes
// ---------------------------------------------------------------------------

type NewsArgs = {
  readonly reading: ThreadReading;
  readonly drawn: HeldThread;
  readonly ready: boolean;
  readonly gestured: boolean;
  readonly folded: boolean;
};

// Whether `change` would move what the reader sees of the card `node` (held-news.ts, the
// header): nothing while it stands folded in a closed disclosure, and for a reader in it
// only its settling, which moves it between a seat's open threads and its Resolved
// disclosure. A reply pinned to its scrollport takes growth at the thread's end.
function newsMoves(node: Element, change: ThreadChange, folded: boolean) {
  if (folded) return false;
  if (!change.news.settled && currentLocationIn(readAtom, node)) return false;
  const transcript = node.querySelector(".lf-thread-transcript");
  if (!transcript) return false;
  const pinned = pinnedReply(node.querySelector(".lf-thread-reply"));
  const followed = pinned && !change.news.settled ? transcriptFoot(transcript) : null;
  const settlement = node.querySelector(THREAD_SAY_ROW);
  return (
    transcriptNewsMoves(transcript, change, { followed }) ||
    Boolean(change.news.settled && settlement && growthIsSeen(settlement))
  );
}

// The reading the card shows next: the thread as it stands, unless its news would move
// what the reader reads, when it stands as drawn with a notice of what waits, whose
// press shows it (`release`). Summaries arriving over a message the reader is on or
// reading stay open.
function decide(node: Element, args: NewsArgs, release: () => void): HeldThread {
  const { reading, drawn } = args;
  const kept = new Set(drawn.keptOpen);
  const known = new Set(drawn.summaries.map(({ id }) => id));
  const keep = (base: Pick<HeldThread, "summaries" | "messages">) => {
    const added = base.summaries.filter(({ id }) => !known.has(id));
    for (const id of keptOpenSummaries(node, base.messages, added)) kept.add(id);
    const present = new Set(base.summaries.map(({ id }) => id));
    return [...kept].filter((id) => present.has(id));
  };
  const change =
    args.ready && readingIsContinuous() && !args.gestured
      ? threadChange(drawn, reading)
      : null;
  if (!change || !newsMoves(node, change, args.folded))
    return plain(reading, keep(reading));
  const notice = said(change.news);
  const held = reading.reread(withheld(drawn.source, reading.source));
  return Object.freeze({
    ...held,
    // The working message keeps its drawn presence while its arrival or departure is
    // held.
    working: change.news.working ? drawn.working : reading.working,
    news: notice
      ? {
          ...notice,
          // A press on the notice shows what the thread holds and lands a keyboard on
          // the card, since the notice goes with what it held.
          open: () => {
            release();
            return node;
          },
        }
      : null,
    keptOpen: Object.freeze(keep(held)),
  });
}

/* The card's work on its own node, as it stands:
   - it names the key scopes its node stands for, which the thread's keys and its
     messages' report under (thread-keys.ts);
   - it holds its reply box and its rewrites of the user's own messages, with the page's
     thread acts (`ThreadSurfaces`). The reply's words, caret and history go back to the
     thread's reply record as the card ends (replies.ts), and its thread, leaving this
     surface, goes on being written where it stands next. The box's empty words say the
     thread as the card draws it, held news included;
   - it decides what the thread's cards show of each reading (the header): a new card
     starts from a hold another card left, else from the thread as it stands, and while
     it holds news it shows it once growth of the card would move nothing the reader
     sees, the reading the hold protects ends, or the user arrives at the card. One
     Mount does all three, since an element takes one Mount. */
const CardWork = Mount.makeStream(
  "ThreadCard",
  {
    args: {
      key: Schema.String,
      scope: Schema.String,
      reading: strictRef((value): value is ThreadReading => isObject(value)),
      shown: Schema.NullOr(ShownSchema),
      ready: Schema.Boolean,
      gestured: Schema.Boolean,
      folded: Schema.Boolean,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const { commands } = yield* ThreadSurfaces;
        return Stream.callback<Msg>((queue) =>
          Effect.gen(function* () {
            let current = args;
            const { key } = args;
            const offer = (message: Msg) => Queue.offerUnsafe(queue, message);
            const showAll = () => offer(ThreadCardMessage.ShowAll());
            nameDrawing(node, args.scope);
            invalidate(cardsDrawnAtom);
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => invalidate(cardsDrawnAtom)),
            );
            const helpers = yield* Effect.acquireRelease(
              Effect.sync((): Helpers => {
                const drawn = () => current.shown ?? plain(current.reading);
                const rewrites = threadRewrites({
                  messages: () =>
                    drawn().messages.filter((message) => !message.progress),
                  messageNode: (id) => node.querySelector(messageWithId(id)),
                  box: () => reply.input,
                  home: () => node,
                  // Opening a rewrite shows what the thread holds.
                  opening: showAll,
                });
                const reply = createReplyView(key, commands.reply, {
                  hint: () => (drawn().resolved ? REOPEN_HINT : REPLY_HINT),
                  editLast: rewrites.editLast,
                });
                // A press on a reply's reactions is the user acting in the thread, so what
                // it holds shows with it.
                const transcript = {
                  ...commands,
                  reaction: { ...commands.reaction, pressed: showAll },
                  edit: rewrites.edit,
                };
                return { reply, rewrites, transcript };
              }),
              ({ reply }) =>
                Effect.sync(() => {
                  reply.release();
                  reply.dispose();
                }),
            );
            offer(ThreadCardMessage.Acquired({ helpers }));

            let decided: ThreadReading | null = null;
            let watching: (() => void) | null = null;
            const stopWatching = () => {
              watching?.();
              watching = null;
            };
            const watch = () => {
              const unwatch = whenNone([node], growthIsSeen, showAll);
              const uninterrupt = watchReadingContinuity((continuous) => {
                if (!continuous) showAll();
              });
              return () => {
                unwatch();
                uninterrupt();
              };
            };
            yield* Effect.addFinalizer(() => Effect.sync(stopWatching));
            // Whether the user stands in the card where they can see it (`focusPlace`).
            const seen = () => {
              const place = focusPlace();
              return Boolean(place && node.contains(place));
            };
            // Show the thread as it stands, keeping the summaries the cards keep open.
            const pin = (next: typeof args) => {
              decided = next.reading;
              offer(
                ThreadCardMessage.Decided({
                  shown: plain(next.reading, next.shown?.keptOpen),
                  seen: seen(),
                }),
              );
            };
            const decideFor = (next: typeof args) => {
              if (next.shown?.news) watching ??= watch();
              else stopWatching();
              if (!next.shown) return pin(next);
              if (decided === next.reading) return;
              decided = next.reading;
              const shown = decide(node, { ...next, drawn: next.shown }, showAll);
              if (shown !== next.shown)
                offer(ThreadCardMessage.Decided({ shown, seen: seen() }));
            };
            const run = (next: typeof args) => {
              const was = current;
              current = next;
              if (next.scope !== was.scope) nameDrawing(node, next.scope);
              if (next.shown !== was.shown) {
                helpers.reply.sync();
                helpers.rewrites.drawn();
                // In-flow seats draw arrivals at their settled height at once, so scroll
                // anchoring and a send's landing hold the page still.
                helpers.reply.cancelShrink();
              }
              decideFor(next);
            };
            // Where the user is: arriving at the card from outside it shows what it holds,
            // and a press into it decides again, as for a user in the thread. A focus Leaf
            // restores or drops is no arrival.
            let inside = currentLocationIn(readAtom, node);
            yield* Effect.acquireRelease(
              Effect.sync(() =>
                onCurrentLocation((at, cause) => {
                  const was = inside;
                  inside = Boolean(at && node.contains(at));
                  if (!inside || was || cause === "drop" || cause === "return") return;
                  if (cause !== "press") return showAll();
                  decided = null;
                  decideFor(current);
                }),
              ),
              (stop) => Effect.sync(stop),
            );
            // A new card starts from a hold another card of the thread left, else from the
            // thread as it stands.
            if (args.shown?.news) decideFor(args);
            else pin(args);
            yield* Stream.runForEach(changes, (next) => Effect.sync(() => run(next)));
          }),
        );
      }),
    ),
);

// The node the card drew, which its acts land on.
const cardNode = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  return Option.getOrNull(yield* refs.lookup(CardRef));
});

// Enter on the thread lands in its reply box.
const LandInReply = Command.make("ThreadCard.landInReply", { args: {} }, () =>
  Effect.gen(function* () {
    const node = yield* cardNode;
    landInThread(node?.querySelector(SAY_BOX) ?? null);
    return Component.noop;
  }),
);
const AlreadyResolved = Command.make(
  "ThreadCard.alreadyResolved",
  { args: { id: Schema.String } },
  ({ id }) => Effect.sync(() => (sayAlreadyResolved(id), Component.noop)),
);
/* A press of the settlement means what it drew, Reopen where it drew the thread
   resolved, even where a newer reading has yet to draw, and shows what the thread
   holds; where the thread already stands as the press means, it sends nothing
   (actions.js, `setResolved`). Reopening lands in the reply box; resolving leaves the
   user where they stand, and a seat whose closed Resolved disclosure the thread folds
   into puts them on its summary and brings it into view (inline.ts, `FoldOnto`). */
class SettleThread extends Command.Service<SettleThread>()("ThreadCard.settle", {
  args: { key: Schema.String, id: Schema.String, reopen: Schema.Boolean },
}) {}
const settleLayer = SettleThread.toLayer(
  Effect.gen(function* () {
    const { commands } = yield* ThreadSurfaces;
    return ({ key, id, reopen }) =>
      Effect.gen(function* () {
        const node = yield* cardNode;
        if (!reopen) dismissReply(key);
        const prepareLanding = () => {
          if (!node) return null;
          const mayLand = retainUserIntent({
            source: node,
            available: () => node.isConnected,
          });
          return () => {
            if (!mayLand() || !currentLocationIn(readAtom, node)) return false;
            if (reopen) landInThread(node.querySelector(SAY_BOX) ?? node);
            const control = focused(readAtom);
            if (control) scrollThreadIntoView(node, control);
            return true;
          };
        };
        void settleThread({
          parent: () => id,
          key,
          resolved: reopen,
          prepareLanding,
          ...commands.settlement,
        }).catch(() => {});
      });
  }),
);

// The settlement's press runs through the card's event (`RequestedSettlement`).
const NO_SETTLE = { resolve: () => {}, reopen: () => {} };

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

/** A thread's card, keyed by the thread: `ThreadCard(h, { key, props: { thread,
 *  surface, folded } })`, `thread` naming it by key, `surface` the surface drawing it,
 *  to its transcript's read tracking, and `folded` whether it stands in a closed
 *  disclosure, where nothing it changes moves what the reader sees. */
const ThreadCardNoDeps = Html.component({
  name: "leaf/ThreadCard",
  props: Schema.Struct({
    thread: Schema.String,
    surface: Schema.String,
    folded: Schema.Boolean,
  }),
  model: Schema.Struct({
    helpers: Schema.NullOr(HelpersSchema),
    // Whether the thread stood resolved as the card last told its surface, null
    // before it first shows the thread.
    told: Schema.NullOr(Schema.Boolean),
  }),
  message: ThreadCardMessage,
  events: ThreadCardEvents,
  reads: {
    source: { provider: CardSource, select: (_model, props) => props.thread },
    shown: { provider: CardShown, select: (_model, props) => props.thread },
  },
}).make({
  init: () => ({ helpers: null, told: null }),
  update: {
    // A release clears what the cards show before the card decides again, so the
    // card compares with what it last told, not with the registry.
    Decided: ($, { shown, seen }) => {
      const store = CardShown.set($.props.thread, shown);
      return $.model.told === shown.resolved
        ? $.run(store)
        : $.evolve({ told: () => shown.resolved })
            .run(store)
            .emit(ThreadCardEvents.Shown({ resolved: shown.resolved, seen }));
    },
    ShowAll: ($) =>
      $.reads.shown ? $.run(CardShown.set($.props.thread, null)) : $.model,
    Acquired: ($, { helpers }) => $.evolve({ helpers: () => helpers }),
    Heard: ($, { event }) => {
      const thread = $.reads.source.reading;
      if (!thread) return $.model;
      switch (event._tag) {
        case "RequestedReply":
          return $.run(LandInReply.make({}));
        case "RequestedNews":
          return $.run(CardShown.set(thread.key, null));
        case "RequestedAlreadyResolved":
          return $.run(AlreadyResolved.make({ id: thread.id }));
        case "RequestedSettlement":
          return $.run(
            CardShown.set(thread.key, null),
            SettleThread.make({ key: thread.key, id: thread.id, reopen: event.reopen }),
          );
        default:
          return $.model;
      }
    },
  },
  view: (h, model) => {
    const source = h.reads.source;
    const live = source.reading;
    // A thread gone from the log leaves its card as its surface lets it go.
    if (!live) return contents(h, []);
    const drawn = h.reads.shown ?? plain(live);
    const scope = `thread.${h.id("keys")}`;
    const messages = `${scope}.messages`;
    const helpers = model.helpers;
    const quote = source.quote;
    const settlement = drawn.settlement
      ? settlementProps(drawn, drawn.settlement, NO_SETTLE)
      : null;
    return (
      h.div
        .key(drawn.key)
        .ref(CardRef)
        .attr("class", "lf-page-thread lf-ring-overlay lf-ui")
        .attr("tabindex", "-1")
        .attr("data-lf-runtime", "")
        .attr("data-lf-gen", "1")
        .attr("data-lf-offer", "")
        .attr("data-lf-thread", drawn.id)
        .attr("data-lf-resolved", drawn.resolved ? "" : undefined)
        .attr("data-lf-attempt", drawn.attempt || undefined)
        // A card is itself where a send or a walk stands the user, so it carries the
        // thread's name, cut short: an untitled thread's name is its first message,
        // which the card reads next, and said whole in the name it was heard twice.
        .attr("role", "group")
        .attr("aria-label", `Thread, ${excerptWords(drawn.name, LISTED_NAME)}`)
        .attr(
          KEY_SCOPE,
          drawingScopes(`${scope} ${messages}`, askedQuestion(drawn.source)),
        )
        .onMount(
          CardWork({
            key: drawn.key,
            scope,
            reading: live,
            shown: h.reads.shown,
            ready: source.ready,
            gestured: source.gestured,
            folded: h.props.folded,
          }),
        )
        // The view draws once the card's acts stand, in the flush after its node.
        .children(
          helpers &&
            ThreadCardView(h, {
              key: "view",
              props: {
                line: null,
                scrolls: false,
                quote,
                quoteShown: Boolean(quote?.unmarked),
                quoteTrail: false,
                quoteId: h.id("quote"),
                news: drawn.news,
                settlement,
                unread: null,
                reply: helpers.reply.node,
                keys: { scope, of: drawn.id, replies: true },
                transcript: {
                  messages: drawn.messages,
                  summaries: drawn.summaries,
                  keptOpen: drawn.keptOpen,
                  working: drawn.working,
                  surface: h.props.surface,
                  arrived: model.told !== null,
                  awaited: null,
                  region: null,
                  keys: { scope: messages, of: drawn.id, at: scope },
                  commands: helpers.transcript,
                },
              },
              onEmit: (event) => ThreadCardMessage.Heard({ event }),
            }),
        )
    );
  },
});
// The card settles its thread with the page's thread acts (`ThreadSurfaces`).
export const ThreadCard = Component.provide(ThreadCardNoDeps, settleLayer);
