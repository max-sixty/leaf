/* A thread's card: the component a surface draws for each thread it seats, keyed by the
   thread (`ThreadCard`). It draws the thread's view (thread-view.ts, `ThreadCardView`)
   in its own node, `.lf-page-thread`, from the thread as the document's registry reads
   it, and holds back news that would move what the reader reads (held-news.ts).

   What must outlive one card lives in the registry, keyed by the thread, so a card drawn
   on another surface takes it up: the reply's words, caret and undo history (replies.ts,
   which the card's scope hands back as it ends), and what the thread's cards show
   (held-news.ts, `shownAtom`), so a hold survives a move. A release, by a press on the
   notice or a reply's reactions, its key, opening a rewrite or settling, has the card
   show the thread as it stands, with the summaries it brings open over the message the
   reader is on, which only the drawn card says; a route clears what the cards show
   (`showHeld`). Either way every card of the thread draws it as it stands. Each is
   dropped once its thread leaves the page. What dies with the node stays in the
   card's Model: its helpers.

   A seat (inline.ts) passes no head line, no scroller and no reply place, so the card
   draws its notice and settlement in its body, Next unread nowhere, and its reply box
   in the thread, where Enter on the thread lands.

   A card decides whether to show or hold a reading once it has drawn the one before,
   since only its drawn transcript says whether the news would move what the reader sees
   (`CardWork`): the view draws what the cards show, and the decision follows in the
   next flush, before the frame. The user arriving at the card from outside it releases
   what it holds; a press into it decides again, as for a user in the thread. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Context,
  Effect,
  Html,
  HtmlCommand,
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
import { contents, noop, strictRef } from "../../lib/effect-helpers.js";
import { excerptWords } from "../../lib/words.js";
import { REOPEN_HINT, REPLY_HINT } from "../../base/voice.js";
import { growthIsSeen, whenNone } from "../../dom/geometry.js";
import {
  currentLocationIn,
  focusDestination,
  focused,
  onCurrentLocation,
} from "../../dom/focus.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { focusPlace } from "../../readings/user-place.js";
import {
  readingIsContinuous,
  watchReadingContinuity,
} from "../../base/reading-continuity.js";
import { agentAtom } from "../../state/semantic-state.js";
import { TooltipDismissal } from "../../dom/tooltip-keys.js";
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
import { ThreadCardView, type HeadLine, type ThreadCardEvent } from "./thread-view.js";
import { threadAnswers } from "./answers.js";
import { followEnd } from "../../dom/scrolling.js";
import { keepThreadLanding } from "./reply-landing.js";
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
import {
  askedQuestion,
  drawingScopes,
  nameDrawing,
  threadQuestion,
} from "./thread-keys.js";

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
    return record ? threadReading(record, "card", get(agentAtom)) : null;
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
      // The question the user in a card standing apart from the words is in: the one
      // the thread asks, else the one holding the place it is about (thread-keys.ts).
      held: threadQuestion(get, record),
      ready: get(runtimeAtoms.phase) === "ready",
      gestured: Boolean(record && get(threadStateAtom).gestured.includes(record.id)),
    };
  }).pipe(Atom.withEquality(sameFields)),
);
const CardSource = UiAtom.family(sourceAtom, { name: "ThreadCardSource" });
const CardShown = UiAtom.family(shownAtom, { name: "ThreadCardShown" });

/** Moves as a card's node comes onto the page or leaves it, and as its view first draws
 *  the thread there, so a reading of the node a surface draws for a thread
 *  (surfaces.js, `surfaceFocusTarget`; thread-preview.ts, `accompanied`) follows the
 *  draws. */
export const cardsDrawnAtom = invalidation();

/** What the surfaces that seat threads act by, which the application provides: the
 *  page's thread acts a card takes (`commands`), and what sends the comment box home
 *  from an outlet row that leaves (surfaces.ts, `releaseOutlet`). */
export class ThreadSurfaces extends Context.Service<
  ThreadSurfaces,
  Readonly<{ commands: ThreadCommands; releaseOutlet: (row: Element) => void }>
>()("leaf/ThreadSurfaces") {}

/** What a card that floats over the page, as a margin card does, reads of the surface
 *  that places it: whether growth at the thread's end moves nothing the user is on,
 *  which the edge the surface keeps still says (thread-preview.ts, `endNewsMoves`), and
 *  each time the surface stands the card at its size (`placements`), whether or not
 *  the card's box changed. */
export class FloatingThread extends Context.Service<
  FloatingThread,
  Readonly<{
    endNewsMoves: () => boolean;
    placements: Stream.Stream<void>;
  }>
>()("leaf/FloatingThread") {}

// The surface whose card floats over the page and places itself (`FloatingThread`):
// news at its end shows where the edge it keeps still allows, and no landing scrolls
// the page to it.
const FLOATING = "margin";

// ---------------------------------------------------------------------------
// What the card shows
// ---------------------------------------------------------------------------

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const ShownSchema = strictRef((value): value is HeldThread => isObject(value));
// The reading as it stands, with nothing held, its summaries kept open as `kept` says.
const plain = (reading: ThreadReading, keptOpen: readonly string[] = []): HeldThread =>
  Object.freeze({
    ...reading,
    held: false,
    news: null,
    keptOpen: Object.freeze([...keptOpen]),
  });

/** What the card acts by beside its view (`CardWork`): its reply box, its rewrites of
 *  the user's own messages, and what its transcript acts by. */
type Helpers = Readonly<{
  reply: ReturnType<typeof createReplyView>;
  rewrites: ReturnType<typeof threadRewrites>;
  transcript: TranscriptCommands;
}>;
// A press the card's Mount answers (`asked`): New reply, a jump to the messages' start
// or end, Next unread, or showing what the card holds, numbered so a repeated press asks
// again.
const Asked = Schema.Struct({
  act: Schema.Literals(["answer", "start", "end", "unread", "news"]),
  n: Schema.Number,
});
const HelpersSchema = strictRef((value): value is Helpers => isObject(value));

const CardRef = Html.ref("ThreadCard.node", "div");

const ThreadCardMessage = UiSchema.TaggedEnum({
  // The card decided what the thread's cards show (`CardWork`), and whether the user
  // stood in it and saw it as it decided.
  Decided: { shown: ShownSchema, seen: Schema.Boolean },
  // What the card acts by stands (`CardWork`).
  Acquired: { helpers: HelpersSchema },
  // Its view asked for one of the thread's acts.
  Heard: {
    event: Schema.declare((value): value is ThreadCardEvent => isObject(value)),
  },
  // New reply waits at the box's foot with these words, or none does (answers.ts).
  Awaited: { label: Schema.NullOr(Schema.String) },
  // Whether this opening offers Next unread, read once its first placement stands.
  UnreadSeat: { offered: Schema.Boolean },
  // The words in its reply box changed, which moves a floating card's frame.
  ReplyChanged: {},
  // The surface asked the card to take the user (`focus`).
  FocusAsked: {},
  // The view's first draw of the thread has committed.
  Viewed: {},
});
type Msg = (typeof ThreadCardMessage)["Type"];
/** What a card tells the surface drawing it: whether the thread it shows stands
 *  resolved, as it first shows it and whenever that changes, held news included, and
 *  whether the user stood in the card and saw it then, so a surface that moves the
 *  thread away can bring the user's next place into view. */
export const ThreadCardEvents = UiSchema.TaggedEnum({
  Shown: { resolved: Schema.Boolean, seen: Schema.Boolean },
  // A head line's Previous or Next, Open in panel and Close (`line`), and a change of
  // the words in its reply box.
  Stepped: { delta: Schema.Literals([-1, 1]) },
  OpenedInPanel: { id: Schema.String },
  Dismissed: {},
  ReplyChanged: {},
});

export type ThreadCardEvents = (typeof ThreadCardEvents)["Type"];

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
// What a floating card reads of where it stands (`FloatingThread`), and whether its
// transcript's end follower holds the reader at the end.
type Floating = Readonly<{ endNewsMoves: () => boolean; standsAtEnd: () => boolean }>;

// Whether `change` would move what the reader sees of the floating card `node`, which
// grows at one of its own edges: the one it does not hold (thread-preview.ts,
// `keptLine`). News shows at once only where it changes the thread's end and the
// surface says growth there moves nothing the user is on (`endNewsMoves`). A change to
// the last message is such news where the transcript, at its cap, follows it there, as
// its end follower does for a reader it says stands at the end. Anything else would
// move the messages being read, so it waits. A settlement shows at once, keeping the
// editor it interrupts, as every thread keeps its reply box.
function floatingNewsMoves(
  node: Element,
  change: ThreadChange,
  drawn: HeldThread,
  floating: Floating,
) {
  const { news, changed, folds, appendedAtEnd, footFold } = change;
  if (news.settled) return false;
  const last = drawn.messages.at(-1)?.key;
  const list = node.querySelector(".lf-thread-transcript");
  const follows = Boolean(
    list && list.scrollHeight > list.clientHeight + 0.5 && floating.standsAtEnd(),
  );
  const atEnd =
    (!news.appended || appendedAtEnd) &&
    !news.summaries &&
    [...changed].every((key) => key === last && follows) &&
    // An answer ending the step at the thread's end changes only the thread's foot, as
    // the answer's arrival does.
    (footFold || (!folds.messages.length && !folds.summaries.length));
  return growthIsSeen(node) && (!atEnd || floating.endNewsMoves());
}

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

// The summaries the card `node`, drawn as `drawn`, keeps open as it shows `base`: those
// it kept that `base` still holds, and each arriving over a message the reader is on or
// reading (held-news.ts, `keptOpenSummaries`).
function keptOpen(
  node: Element,
  drawn: HeldThread,
  base: Pick<HeldThread, "summaries" | "messages">,
) {
  const kept = new Set(drawn.keptOpen);
  const known = new Set(drawn.summaries.map(({ id }) => id));
  const added = base.summaries.filter(({ id }) => !known.has(id));
  for (const id of keptOpenSummaries(node, base.messages, added)) kept.add(id);
  const present = new Set(base.summaries.map(({ id }) => id));
  return [...kept].filter((id) => present.has(id));
}

// The reading the card shows next: the thread as it stands, unless its news would move
// what the reader reads, when it stands as drawn with a notice of what waits, whose
// press shows it (`release`).
function decide(
  node: Element,
  args: NewsArgs,
  release: () => void,
  floating: Floating | null,
): HeldThread {
  const { reading, drawn } = args;
  const keep = (base: Pick<HeldThread, "summaries" | "messages">) =>
    keptOpen(node, drawn, base);
  const change =
    args.ready && readingIsContinuous() && !args.gestured
      ? threadChange(drawn, reading)
      : null;
  const moves =
    change &&
    (floating
      ? floatingNewsMoves(node, change, drawn, floating)
      : newsMoves(node, change, args.folded));
  if (!change || !moves) return plain(reading, keep(reading));
  const notice = said(change.news);
  const held = reading.reread(withheld(drawn.source, reading.source));
  return Object.freeze({
    ...held,
    // The working message keeps its drawn presence while its arrival or departure is
    // held.
    working: change.news.working ? drawn.working : reading.working,
    held: true,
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
     sees, the reading the hold protects ends, or the user arrives at the card;
   - where its transcript scrolls itself (`region`), it keeps the reader at the
     transcript's end as it grows and places the answer to the user's turn
     (answers.ts), each time the surface that floats it has stood it at its size
     (`FloatingThread`, `placements`), and asks once, as the first placement stands,
     whether this opening offers Next unread. A floating card reads the surface's growth
     rule as it decides.
   One Mount does all four, since an element takes one Mount. */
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
      surface: Schema.String,
      lined: Schema.Boolean,
      region: Schema.NullOr(Schema.String),
      arrived: Schema.Boolean,
      awaited: Schema.NullOr(Schema.String),
      asked: Schema.NullOr(Asked),
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const { commands } = yield* ThreadSurfaces;
        const surface = Option.getOrNull(yield* Effect.serviceOption(FloatingThread));
        const registry = yield* AtomRegistry.AtomRegistry;
        return Stream.callback<Msg>((queue) =>
          Effect.gen(function* () {
            let current = args;
            const { key } = args;
            const offer = (message: Msg) => Queue.offerUnsafe(queue, message);
            nameDrawing(node, args.scope);
            invalidate(cardsDrawnAtom);
            // A thread gone from the page takes what its cards showed with it, the node
            // its notice's press lands on included (`decide`), as its last card ends.
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                invalidate(cardsDrawnAtom);
                if (!threadNamed(key, registry.get(threadStateAtom)))
                  registry.set(shownAtom(key), null);
              }),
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
                  opening: () => release(),
                });
                // The user's turn takes New reply away (answers.ts, `replied`).
                const actions = commands.reply.actions;
                const replyCommands = {
                  ...commands.reply,
                  actions: {
                    ...actions,
                    reply: (...turn: Parameters<typeof actions.reply>) => {
                      if (answers.replied())
                        offer(ThreadCardMessage.Awaited({ label: null }));
                      return actions.reply(...turn);
                    },
                  },
                };
                const reply = createReplyView(key, replyCommands, {
                  hint: () => (drawn().resolved ? REOPEN_HINT : REPLY_HINT),
                  editLast: rewrites.editLast,
                  // A floating card's frame follows what its reply box holds.
                  ...(args.surface === FLOATING && {
                    onChange: () => offer(ThreadCardMessage.ReplyChanged()),
                  }),
                });
                // A press on a reply's reactions is the user acting in the thread, so what
                // it holds shows with it.
                const transcript = {
                  ...commands,
                  reaction: { ...commands.reaction, pressed: () => release() },
                  edit: rewrites.edit,
                };
                return { reply, rewrites, transcript };
              }),
              // A seat that stops drawing the card lets its thread go on to the next
              // surface (replies.ts, `release`); a floating card that closes puts its
              // reply away, for the next card of its thread to take up.
              ({ reply }) =>
                Effect.sync(() => {
                  if (args.surface !== FLOATING) reply.release();
                  reply.dispose();
                }),
            );
            offer(ThreadCardMessage.Acquired({ helpers }));

            // The transcript the view draws once the card's acts stand, and what the card
            // does with the answers arriving in it, where it scrolls itself.
            let list: HTMLElement | null = null;
            const transcript = () =>
              (list ??= node.querySelector<HTMLElement>(
                ":scope > .lf-thread-view .lf-thread-transcript",
              ));
            const box = () => (current.region === null ? null : transcript());
            // New reply's words as `answers` says them now: the Model's target, which
            // the view draws, and which the card acts on once it has drawn (`run`).
            const awaited = () => answers.awaited()?.label ?? null;
            const answers = threadAnswers({
              node: () => node,
              transcript: () => transcript() ?? node,
              box,
              redraw: () => {
                if (awaited() === current.awaited) answers.awaitedDrawn();
                else offer(ThreadCardMessage.Awaited({ label: awaited() }));
              },
              reply: () => helpers.reply,
            });
            yield* Effect.addFinalizer(() => Effect.sync(() => answers.stop()));
            // A floating card's growth rule, with its end follower's reading.
            let end: ReturnType<typeof followEnd> | null = null;
            yield* Effect.addFinalizer(() => Effect.sync(() => end?.stop()));
            const floating: Floating | null =
              surface && args.surface === FLOATING
                ? {
                    endNewsMoves: surface.endNewsMoves,
                    standsAtEnd: () => Boolean(end?.standsAtEnd()),
                  }
                : null;
            // The box follows its end; until the surface first stands the card, the
            // thread places it.
            let stood = false;
            const follow = () => {
              const scroller = box();
              if (end || !scroller) return;
              end = followEnd(
                scroller,
                (before) => !stood || answers.placesEnd(before),
              );
            };
            // How the box stood as each draw began, which `drawing` reads after it.
            if (args.region !== null)
              yield* Renderer.onFlush({
                before: () => {
                  if (box()) answers.measure();
                },
              });
            let drawnFrom: object | null = null;
            let drawnHeld = false;

            let decided: ThreadReading | null = null;
            let watching: (() => void) | null = null;
            const stopWatching = () => {
              watching?.();
              watching = null;
            };
            const watch = () => {
              const unwatch = whenNone([node], growthIsSeen, release);
              const uninterrupt = watchReadingContinuity((continuous) => {
                if (!continuous) release();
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
            // Show the thread as it stands over what the card drew, keeping open the
            // summaries it kept and those arriving over the message the reader is on.
            const pin = (next: typeof args, drawn: HeldThread) => {
              decided = next.reading;
              offer(
                ThreadCardMessage.Decided({
                  shown: plain(next.reading, keptOpen(node, drawn, next.reading)),
                  seen: seen(),
                }),
              );
            };
            // A release shows what the card holds.
            const release = () => {
              if (current.shown?.held) pin(current, current.shown);
            };
            const decideFor = (next: typeof args, drawn: HeldThread | null) => {
              if (next.shown?.held) watching ??= watch();
              else stopWatching();
              if (!next.shown) return pin(next, drawn ?? plain(next.reading));
              if (decided === next.reading) return;
              decided = next.reading;
              const shown = decide(
                node,
                { ...next, drawn: next.shown },
                release,
                floating,
              );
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
                if (next.region === null) helpers.reply.cancelShrink();
              }
              // What the view drew, read after its draw (answers.ts, `drawing`).
              const from = next.shown ?? next.reading;
              if (from !== drawnFrom && transcript()) {
                const model = next.shown ?? plain(next.reading);
                answers.drawing(
                  model,
                  !(drawnHeld && !model.held) && readingIsContinuous(),
                );
                drawnFrom = from;
                drawnHeld = model.held;
              }
              follow();
              if (next.awaited !== was.awaited && next.awaited === awaited())
                answers.awaitedDrawn();
              const asked = next.asked;
              if (asked && asked.n !== was.asked?.n) {
                if (asked.act === "answer") answers.showAnswer();
                else if (asked.act === "unread") void commands.read.firstUnread(key);
                else if (asked.act === "news") release();
                else answers.jump(asked.act);
              }
              decideFor(next, was.shown);
            };
            // The surface stood the card at its size, in the task its draw ran in and
            // before the frame: the thread fits its answer and unfolds what arrived,
            // keeps a landing standing unless an answer is its to place, and, the first
            // time, reads whether the opening offers Next unread.
            const settle = () => {
              answers.settled();
              if (!answers.answering()) keepThreadLanding(node);
              const first = !stood;
              stood = true;
              if (!first || !current.lined) return;
              commands.read.afterPass(() =>
                offer(
                  ThreadCardMessage.UnreadSeat({
                    offered:
                      (threadNamed(key, readAtom(threadStateAtom))?.unread.length ??
                        0) > 0,
                  }),
                ),
              );
            };
            // Where the user is: arriving at the card from outside it shows what it holds,
            // and a press into it decides again, as for a user in the thread. A focus Leaf
            // restores or drops is no arrival. A head line's row dropping to one thread
            // takes its steps away, and a user it drops from one goes on to Close, the
            // line's next control.
            let inside = currentLocationIn(readAtom, node);
            yield* Effect.acquireRelease(
              Effect.sync(() =>
                onCurrentLocation((at, cause, left) => {
                  const was = inside;
                  inside = Boolean(at && node.contains(at));
                  if (
                    cause === "drop" &&
                    was &&
                    left?.matches(".lf-margin-preview-step")
                  ) {
                    const close = node.querySelector(".lf-margin-preview-close");
                    if (close) focusDestination(close, "return");
                    return;
                  }
                  if (!inside || was || cause === "drop" || cause === "return") return;
                  if (cause !== "press") return release();
                  decided = null;
                  decideFor(current, current.shown);
                }),
              ),
              (stop) => Effect.sync(stop),
            );
            // Heard from the card's start, so no placement lands unheard.
            if (floating && surface)
              yield* Stream.runForEach(surface.placements, () =>
                Effect.sync(settle),
              ).pipe(Effect.forkScoped({ startImmediately: true }));
            // A new card starts from a hold another card of the thread left, else from the
            // thread as it stands.
            if (args.shown?.held) decideFor(args, null);
            else pin(args, args.shown ?? plain(args.reading));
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

// The card's view has drawn the thread, which readings of the drawn card follow.
const ViewDrawn = Command.make("ThreadCard.viewDrawn", { args: {} }, () =>
  Effect.sync(() => {
    invalidate(cardsDrawnAtom);
    return Component.noop;
  }),
);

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
  args: {
    key: Schema.String,
    id: Schema.String,
    reopen: Schema.Boolean,
    floats: Schema.Boolean,
  },
}) {}
const settleLayer = SettleThread.toLayer(
  Effect.gen(function* () {
    const { commands } = yield* ThreadSurfaces;
    return ({ key, id, reopen, floats }) =>
      Effect.gen(function* () {
        const node = yield* cardNode;
        if (!reopen) dismissReply(key);
        const prepareLanding = () => {
          // A floating card's surface places it as it resolves; the landing stands
          // only so a refusal still takes the user back.
          if (floats && !reopen) return () => true;
          if (!node) return null;
          const mayLand = retainUserIntent({
            source: node,
            available: () => node.isConnected,
          });
          return () => {
            if (!mayLand() || !currentLocationIn(readAtom, node)) return false;
            if (reopen) landInThread(node.querySelector(SAY_BOX) ?? node);
            // A floating card stands itself, so landing in it scrolls nothing.
            const control = focused(readAtom);
            if (control && !floats) scrollThreadIntoView(node, control);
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

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

/** A thread's card, keyed by the thread: `ThreadCard(h, { key, props: { thread,
 *  surface, folded, line?, region?, focus? } })`, `thread` naming it by key, `surface`
 *  the surface drawing it, to its transcript's read tracking, where `margin` floats over
 *  the page and places itself (`FloatingThread`), and `folded` whether it stands in a
 *  closed disclosure, where nothing it changes moves what the reader sees. A floating
 *  card draws the surface's head line (`line`), and its transcript scrolls itself as the
 *  reading region `region`. `focus` is a target the surface counts up: a `focus` naming
 *  the card's thread puts the user on the card as it is drawn or asked anew. */
const ThreadCardNoDeps = Html.component({
  name: "leaf/ThreadCard",
  props: Schema.Struct({
    thread: Schema.String,
    surface: Schema.String,
    folded: Schema.Boolean,
    line: Schema.optional(
      Schema.NullOr(Schema.declare((value): value is HeadLine => isObject(value))),
    ),
    region: Schema.optional(Schema.NullOr(Schema.String)),
    focus: Schema.optional(
      Schema.NullOr(Schema.Struct({ thread: Schema.String, n: Schema.Number })),
    ),
  }),
  model: Schema.Struct({
    helpers: Schema.NullOr(HelpersSchema),
    // Whether the thread stood resolved as the card last told its surface, null
    // before it first shows the thread.
    told: Schema.NullOr(Schema.Boolean),
    // New reply's words while it waits at the transcript's foot (answers.ts).
    awaited: Schema.NullOr(Schema.String),
    // Whether this opening offers Next unread, in a head line (`CardWork`).
    unreadSeat: Schema.Boolean,
    // The latest press the card's Mount answers (`Asked`).
    asked: Schema.NullOr(Asked),
    // Whether the card's view has drawn the thread, so what it draws next arrives.
    arrived: Schema.Boolean,
  }),
  message: ThreadCardMessage,
  events: ThreadCardEvents,
  reads: {
    source: { provider: CardSource, select: (_model, props) => props.thread },
    shown: { provider: CardShown, select: (_model, props) => props.thread },
  },
}).make({
  // A card drawn as the surface asks to put the user on its thread takes them, and so
  // does one the surface asks again.
  init: ($) => {
    const step = $.set({
      helpers: null,
      told: null,
      awaited: null,
      unreadSeat: false,
      asked: null,
      arrived: false,
    });
    return $.props.focus?.thread === $.props.thread
      ? step.run(HtmlCommand.focus(CardRef, noop))
      : step;
  },
  onPropsChange: (props, previous) =>
    props.focus &&
    props.focus.thread === props.thread &&
    props.focus.n !== previous.focus?.n
      ? ThreadCardMessage.FocusAsked()
      : undefined,
  update: {
    // A route clears what the cards show before the card decides again, so the card
    // compares with what it last told, not with the registry.
    Decided: ($, { shown, seen }) => {
      const store = CardShown.set($.props.thread, shown);
      return $.model.told === shown.resolved
        ? $.run(store)
        : $.evolve({ told: () => shown.resolved })
            .run(store)
            .emit(ThreadCardEvents.Shown({ resolved: shown.resolved, seen }));
    },
    // The view first draws the thread in the draw this update starts; once that draw
    // has committed, what the view draws next arrives (`arrived`).
    Acquired: ($, { helpers }) =>
      $.evolve({ helpers: () => helpers }).run(
        HtmlCommand.measure(CardRef, () => ThreadCardMessage.Viewed()),
      ),
    Viewed: ($) =>
      $.model.arrived
        ? $.model
        : $.evolve({ arrived: () => true }).run(ViewDrawn.make({})),
    Awaited: ($, { label }) =>
      label === $.model.awaited ? $.model : $.evolve({ awaited: () => label }),
    UnreadSeat: ($, { offered }) =>
      offered === $.model.unreadSeat
        ? $.model
        : $.evolve({ unreadSeat: () => offered }),
    ReplyChanged: ($) => $.emit(ThreadCardEvents.ReplyChanged()),
    FocusAsked: ($) => $.run(HtmlCommand.focus(CardRef, noop)),
    Heard: ($, { event }) => {
      const thread = $.reads.source.reading;
      if (!thread) return $.model;
      const ask = (act: (typeof Asked.Type)["act"]) =>
        $.evolve({ asked: (was) => ({ act, n: (was?.n ?? 0) + 1 }) });
      switch (event._tag) {
        case "PressedNewReply":
          return ask("answer");
        case "RequestedJump":
          return ask(event.to);
        case "RequestedFirstUnread":
          return ask("unread");
        case "RequestedStep":
          return $.emit(ThreadCardEvents.Stepped({ delta: event.delta }));
        case "RequestedOpenInPanel":
          return $.emit(ThreadCardEvents.OpenedInPanel({ id: thread.id }));
        case "RequestedDismiss":
          return $.emit(ThreadCardEvents.Dismissed());
        case "RequestedReply":
          return $.run(LandInReply.make({}));
        case "RequestedNews":
          return ask("news");
        case "RequestedAlreadyResolved":
          return $.run(AlreadyResolved.make({ id: thread.id }));
        case "RequestedSettlement":
          return ask("news").run(
            SettleThread.make({
              key: thread.key,
              id: thread.id,
              reopen: event.reopen,
              floats: $.props.surface === FLOATING,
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
    // A thread gone from the log leaves its card as its surface lets it go.
    if (!live) return contents(h, []);
    const drawn = h.reads.shown ?? plain(live);
    const scope = `thread.${h.id("keys")}`;
    const messages = `${scope}.messages`;
    const helpers = model.helpers;
    const quote = source.quote;
    const settlement = drawn.settlement
      ? settlementProps(drawn, drawn.settlement)
      : null;
    const line = h.props.line ?? null;
    const region = h.props.region ?? null;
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
          drawingScopes(
            `${scope} ${messages}`,
            h.props.surface === FLOATING ? source.held : askedQuestion(drawn.source),
          ),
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
            surface: h.props.surface,
            lined: Boolean(line),
            region,
            arrived: model.arrived,
            awaited: model.awaited,
            asked: model.asked,
          }),
        )
        // The view draws once the card's acts stand, in the flush after its node.
        .children(
          helpers &&
            ThreadCardView(h, {
              key: "view",
              props: {
                line,
                scrolls: region !== null,
                quote,
                quoteShown: Boolean(quote?.unmarked),
                quoteTrail: false,
                quoteId: h.id("quote"),
                news: drawn.news,
                settlement,
                unread:
                  line && model.unreadSeat ? drawn.source.unread.length > 0 : null,
                reply: helpers.reply.node,
                keys: { scope, of: drawn.id, replies: true },
                transcript: {
                  messages: drawn.messages,
                  summaries: drawn.summaries,
                  keptOpen: drawn.keptOpen,
                  working: drawn.working,
                  surface: h.props.surface,
                  arrived: model.arrived,
                  awaited: model.awaited === null ? null : { label: model.awaited },
                  region,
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
// The card settles its thread with the page's thread acts (`ThreadSurfaces`), and its
// tooltips stand under it (dom/tooltip-keys.ts, `TooltipDismissal`), so a tooltip of one
// card opening or closing asks no other card's tooltips whether they stand.
export const ThreadCard = Component.provide(ThreadCardNoDeps, [
  settleLayer,
  TooltipDismissal,
]);
