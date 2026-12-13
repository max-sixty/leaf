/* A thread's card: the component a surface draws for each thread it seats, keyed by the
   thread (`ThreadCard`). It draws the thread's view (thread-view.ts, `ThreadCardView`)
   in its own node, `.lf-page-thread`, from the thread as the document's registry reads
   it, and holds back news that would move what the reader reads (held-news.ts).

   What must outlive one card lives in the registry, keyed by the thread, so a card drawn
   on another surface takes it up: the reply's words, caret and undo history (replies.ts,
   which the card's scope hands back as it ends), and what the card last showed
   (`shownAtom`), so a hold survives a move. A route or an arrival asks every card of a
   thread to show what it holds, or to decide again as for a user now in it
   (`wakeCards`). Each is dropped once its thread leaves the page. What dies with the
   node stays in the card's Model: what it draws now, and its helpers.

   A seat (inline.ts) passes no head line, no scroller and no reply place, so the card
   draws its notice and settlement in its body, Next unread nowhere, and its reply box
   in the thread, where Enter on the thread lands.

   A card decides whether to show or hold a reading once it has drawn the one before,
   since only its drawn transcript says whether the news would move what the reader sees
   (`CardNews`): the view draws what the card last showed, and the decision follows in
   the next flush, before the frame. A release, by a route, an arrival or a press, shows
   the thread as it stands in the flush that asks. */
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
import { getService } from "../../base/document-context.js";
import { sameFields } from "../../base/snapshot.js";
import { contents, strictRef } from "../../lib/effect-helpers.js";
import { excerptWords } from "../../lib/words.js";
import { REOPEN_HINT, REPLY_HINT } from "../../base/voice.js";
import { growthIsSeen, whenNone } from "../../dom/geometry.js";
import { currentLocationIn, focused } from "../../dom/focus.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import {
  readingIsContinuous,
  watchReadingContinuity,
} from "../../base/reading-continuity.js";
import { agentAtom } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import { threadNamed, threadStateAtom } from "./state.js";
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
  NO_WAKE,
  keptOpenSummaries,
  standing,
  said,
  threadChange,
  transcriptFoot,
  transcriptNewsMoves,
  wakeCards,
  wakes,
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

// What a card holding news of each thread shows, the baseline a card of it drawn next
// reads its readings against, so a hold survives a move. A card showing the thread as
// it stands holds none, and the next card draws the thread as it stands.
const shownMap = Atom.make<ReadonlyMap<string, HeldThread>>(new Map()).pipe(
  Atom.keepAlive,
);
const shownAtom = Atom.family((key: string) =>
  Atom.writable(
    (get): HeldThread | null =>
      get(recordAtom(key)) ? (get(shownMap).get(key) ?? null) : null,
    (ctx, shown: HeldThread | null) => {
      const next = standing(ctx.get(shownMap), ctx.get(threadStateAtom));
      if (shown) next.set(key, shown);
      else next.delete(key);
      ctx.set(shownMap, next);
    },
  ),
);
const CardShown = UiAtom.family(shownAtom, { name: "ThreadCardShown" });

/** Moves as a card's node comes onto the page or leaves it, so a reading of the node a
 *  surface draws for a thread (surfaces.js, `surfaceFocusTarget`) follows the draws. */
export const cardsDrawnAtom = invalidation();

// What a card draws its thread from: its reading and quote, whether the page has read
// the log, whether a gesture of the user's stands in the thread, and what a route or an
// arrival last asked of it.
const sourceAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const record = get(recordAtom(key));
    return {
      reading: get(readingAtom(key)),
      quote: get(quoteAtom(key)),
      ready: get(runtimeAtoms.phase) === "ready",
      gestured: Boolean(record && get(threadStateAtom).gestured.includes(record.id)),
      wake: get(wakes).get(key) ?? NO_WAKE,
    };
  }).pipe(Atom.withEquality(sameFields)),
);
const CardSource = UiAtom.family(sourceAtom, { name: "ThreadCardSource" });
type Source = Atom.Type<ReturnType<typeof sourceAtom>>;

// ---------------------------------------------------------------------------
// What the card shows
// ---------------------------------------------------------------------------

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const ShownSchema = strictRef((value): value is HeldThread => isObject(value));
// The reading as it stands, with nothing held, its summaries kept open as `kept` says.
const plain = (reading: ThreadReading, keptOpen: readonly string[] = []): HeldThread =>
  Object.freeze({ ...reading, news: null, keptOpen: Object.freeze([...keptOpen]) });

/** The helpers a card's reply box and rewrites need beside its view (`CardHelpers`). */
type Helpers = Readonly<{
  reply: ReturnType<typeof createReplyView>;
  rewrites: ReturnType<typeof threadRewrites>;
}>;
const HelpersSchema = strictRef((value): value is Helpers => isObject(value));
const CommandsSchema = strictRef((value): value is ThreadCommands => isObject(value));

const CardRef = Html.ref("ThreadCard.node", "div");

const ThreadCardMessage = UiSchema.TaggedEnum({
  // The card decided what it shows (`CardNews`), as of the release it has shown.
  Decided: { shown: ShownSchema, release: Schema.Number },
  // Its reply box and rewrites stand (`CardHelpers`).
  Acquired: { helpers: HelpersSchema },
  // Its view asked for one of the thread's acts.
  Heard: {
    event: Schema.declare((value): value is ThreadCardEvent => isObject(value)),
  },
});
type Msg = (typeof ThreadCardMessage)["Type"];
/** What a card tells the surface drawing it: whether the thread it shows stands
 *  resolved, as it first shows it and whenever that changes, held news included. */
const ThreadCardEvents = UiSchema.TaggedEnum({
  Shown: { resolved: Schema.Boolean },
});

// What the card draws: what it last showed, unless a release asks for the thread as it
// stands; before it has shown anything, what the thread's last card showed, else the
// thread as it stands.
const drawnOf = (
  model: { shown: HeldThread | null; release: number },
  source: Source,
  baseline: HeldThread | null,
): HeldThread | null => {
  const reading = source.reading;
  if (!reading) return null;
  if (source.wake.show > model.release) return plain(reading, model.shown?.keptOpen);
  return model.shown ?? baseline ?? plain(reading);
};

// ---------------------------------------------------------------------------
// The card's decisions, on its own nodes
// ---------------------------------------------------------------------------

type NewsArgs = {
  readonly reading: ThreadReading;
  readonly drawn: HeldThread;
  readonly pinned: boolean;
  readonly ready: boolean;
  readonly gestured: boolean;
  readonly folded: boolean;
  readonly release: number;
  readonly redraw: number;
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
// what the reader reads, when it stands as drawn with a notice of what waits. Summaries
// arriving over a message the reader is on or reading stay open.
function decide(node: Element, args: NewsArgs, key: string): HeldThread {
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
            wakeCards(key, "show");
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
   - it holds its reply box and its rewrites of the user's own messages. The reply's
     words, caret and history go back to the thread's reply record as the card ends
     (replies.ts), and its thread, leaving this surface, goes on being written where it
     stands next. The box's empty words say the thread as the card draws it, held news
     included;
   - it decides what the card shows of each reading, release or redraw its args bring
     (the header), and while it holds news, shows it once growth of the card would move
     nothing the reader sees, or the reading the hold protects ends. */
const CardWork = Mount.makeStream(
  "ThreadCard",
  {
    args: {
      key: Schema.String,
      scope: Schema.String,
      commands: CommandsSchema,
      reading: strictRef((value): value is ThreadReading => isObject(value)),
      drawn: ShownSchema,
      pinned: Schema.Boolean,
      ready: Schema.Boolean,
      gestured: Schema.Boolean,
      folded: Schema.Boolean,
      release: Schema.Number,
      redraw: Schema.Number,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        let current = args;
        const { key, commands } = args;
        nameDrawing(node, args.scope);
        invalidate(cardsDrawnAtom);
        yield* Effect.addFinalizer(() => Effect.sync(() => invalidate(cardsDrawnAtom)));
        const helpers = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const rewrites = threadRewrites({
              messages: () =>
                current.drawn.messages.filter((message) => !message.progress),
              messageNode: (id) => node.querySelector(messageWithId(id)),
              box: () => reply.input,
              home: () => node,
              // Opening a rewrite shows what the thread holds.
              opening: () => wakeCards(key, "show"),
            });
            const reply = createReplyView(key, commands.reply, {
              hint: () => (current.drawn.resolved ? REOPEN_HINT : REPLY_HINT),
              editLast: rewrites.editLast,
            });
            return { reply, rewrites };
          }),
          ({ reply }) =>
            Effect.sync(() => {
              reply.release();
              reply.dispose();
            }),
        );
        Queue.offerUnsafe(queue, ThreadCardMessage.Acquired({ helpers }));

        let decided: { reading: ThreadReading; redraw: number } | null = null;
        let watching: (() => void) | null = null;
        const stopWatching = () => {
          watching?.();
          watching = null;
        };
        const send = (shown: HeldThread) =>
          Queue.offerUnsafe(
            queue,
            ThreadCardMessage.Decided({ shown, release: current.release }),
          );
        // Show the thread as it stands, as a hold ends.
        const showAll = () => {
          stopWatching();
          send(plain(current.reading, current.drawn.keptOpen));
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
        const decideFor = (next: typeof args) => {
          if (
            next.pinned &&
            decided?.reading === next.reading &&
            decided.redraw === next.redraw
          )
            return;
          decided = { reading: next.reading, redraw: next.redraw };
          const shown = next.pinned ? decide(node, next, key) : next.drawn;
          if (shown.news) watching ??= watch();
          else stopWatching();
          if (!next.pinned || shown !== next.drawn) send(shown);
        };
        const run = (next: typeof args) => {
          const was = current;
          current = next;
          if (next.scope !== was.scope) nameDrawing(node, next.scope);
          if (next.drawn !== was.drawn) {
            helpers.reply.sync();
            helpers.rewrites.drawn();
            // In-flow seats draw arrivals at their settled height at once, so scroll
            // anchoring and a send's landing hold the page still.
            helpers.reply.cancelShrink();
          }
          decideFor(next);
        };
        decideFor(args);
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => run(next)));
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
   user where they stand, which a seat's closed Resolved disclosure takes over as the
   thread folds into it (inline.ts), so the landing keeps that place in view. */
const Settle = Command.make(
  "ThreadCard.settle",
  {
    args: {
      key: Schema.String,
      id: Schema.String,
      reopen: Schema.Boolean,
      commands: CommandsSchema,
    },
  },
  ({ key, id, reopen, commands }) =>
    Effect.gen(function* () {
      const node = yield* cardNode;
      wakeCards(key, "show");
      if (!reopen) dismissReply(key);
      const prepareLanding = () => {
        if (!node) return null;
        const mayLand = retainUserIntent({
          source: node,
          available: () => node.isConnected,
        });
        return () => {
          const fold = node.parentElement?.matches(".lf-resolved-threads:not([open])")
            ? node.parentElement.querySelector(":scope > summary")
            : null;
          const place = fold ?? node;
          if (!mayLand() || !currentLocationIn(readAtom, place)) return false;
          if (reopen) landInThread(node.querySelector(SAY_BOX) ?? node);
          const control = focused(readAtom);
          if (control) scrollThreadIntoView(place, control);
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
      return Component.noop;
    }),
);

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

/** A thread's card, keyed by the thread: `ThreadCard(h, { key, props: { thread,
 *  surface, folded } })`, `thread` naming it by key, `surface` the surface drawing it,
 *  to its transcript's read tracking, and `folded` whether it stands in a closed
 *  disclosure, where nothing it changes moves what the reader sees. */
export const ThreadCard = Html.component({
  name: "leaf/ThreadCard",
  props: Schema.Struct({
    thread: Schema.String,
    surface: Schema.String,
    folded: Schema.Boolean,
  }),
  model: Schema.Struct({
    shown: Schema.NullOr(ShownSchema),
    release: Schema.Number,
    helpers: Schema.NullOr(HelpersSchema),
  }),
  message: ThreadCardMessage,
  events: ThreadCardEvents,
  reads: {
    source: { provider: CardSource, select: (_model, props) => props.thread },
    baseline: { provider: CardShown, select: (_model, props) => props.thread },
  },
}).make({
  init: () => ({ shown: null, release: 0, helpers: null }),
  update: {
    Decided: ($, { shown, release }) => {
      const step = $.evolve({ shown: () => shown, release: () => release }).run(
        CardShown.set($.props.thread, shown.news ? shown : null),
      );
      return $.model.shown?.resolved !== shown.resolved
        ? step.emit(ThreadCardEvents.Shown({ resolved: shown.resolved }))
        : step;
    },
    Acquired: ($, { helpers }) => $.evolve({ helpers: () => helpers }),
    Heard: ($, { event }) => {
      const thread = $.reads.source.reading;
      if (!thread) return $.model;
      switch (event._tag) {
        case "RequestedReply":
          return $.run(LandInReply.make({}));
        case "RequestedNews":
          return $.run(ShowHeld.make({ key: thread.key }));
        case "RequestedAlreadyResolved":
          return $.run(AlreadyResolved.make({ id: thread.id }));
        case "RequestedSettlement":
          return $.run(
            Settle.make({
              key: thread.key,
              id: thread.id,
              reopen: event.reopen,
              commands: commandsOf(),
            }),
          );
        default:
          return $.model;
      }
    },
  },
  view: (h, model) => {
    const source = h.reads.source;
    const live = source.reading;
    const drawn = drawnOf(model, source, h.reads.baseline);
    // A thread gone from the log leaves its card as its surface lets it go.
    if (!live || !drawn) return contents(h, []);
    const commands = commandsOf();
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
            commands,
            reading: live,
            drawn,
            pinned: model.shown !== null && source.wake.show <= model.release,
            ready: source.ready,
            gestured: source.gestured,
            folded: h.props.folded,
            release: source.wake.show,
            redraw: source.wake.redraw,
          }),
        )
        .children(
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
              reply: helpers?.reply.node ?? null,
              keys: { scope, of: drawn.id, replies: true },
              transcript: {
                messages: drawn.messages,
                summaries: drawn.summaries,
                keptOpen: drawn.keptOpen,
                working: drawn.working,
                surface: h.props.surface,
                arrived: model.shown !== null,
                awaited: null,
                region: null,
                keys: { scope: messages, of: drawn.id, at: scope },
                commands: transcriptCommands(commands, drawn.key, helpers),
              },
            },
            onEmit: (event) => ThreadCardMessage.Heard({ event }),
          }),
        )
    );
  },
});

// The settlement's press runs through the card's event (`RequestedSettlement`).
const NO_SETTLE = { resolve: () => {}, reopen: () => {} };

// Show what the cards of the thread hold, as a press on one of its controls does.
const ShowHeld = Command.make(
  "ThreadCard.showHeld",
  { args: { key: Schema.String } },
  ({ key }) => Effect.sync(() => (wakeCards(key, "show"), Component.noop)),
);

/** What the surfaces that seat threads act by, which the application provides: the
 *  page's thread acts a card takes (`commands`), and what sends the comment box home
 *  from an outlet row that leaves (surfaces.ts, `releaseOutlet`). */
export class ThreadSurfaces extends Context.Service<
  ThreadSurfaces,
  Readonly<{ commands: ThreadCommands; releaseOutlet: (row: Element) => void }>
>()("leaf/ThreadSurfaces") {}

const commandsOf = (): ThreadCommands => getService(ThreadSurfaces).commands;

// What the transcript acts by: the page's commands, a press on a reply's reactions
// showing what the thread holds, and the card's rewrites.
const transcriptCommands = (
  commands: ThreadCommands,
  key: string,
  helpers: Helpers | null,
) => ({
  ...commands,
  reaction: { ...commands.reaction, pressed: () => wakeCards(key, "show") },
  edit: helpers?.rewrites.edit ?? NO_EDIT,
});
// Until the card's rewrites stand, a rewrite has nowhere to open.
const NO_EDIT: Helpers["rewrites"]["edit"] = {
  land: () => {},
  saved: () => {},
  previous: () => null,
  opening: () => {},
  reveal: () => {},
};
