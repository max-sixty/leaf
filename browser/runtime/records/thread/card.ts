/* A thread's card: the component a surface draws for each thread it seats, keyed by the
   thread (`ThreadCard`). It draws the thread's view (thread-view.ts, `ThreadCardView`)
   in its own node, `.lf-page-thread`, from the thread as the document's registry reads
   it, and holds back news that would move what the reader reads (held-news.ts).

   What must outlive one card lives in the registry, keyed by the thread, so a card drawn
   on another surface takes it up: the reply's words, caret and undo history (replies.ts,
   which the card's scope hands back as it ends); the summaries the user opened or closed
   (transcript.ts, `foldsAtom`); New reply's wait for an answer past the foot of the box
   that scrolls the thread (answers.ts, `answerWaitAtom`), which a card drawn on a
   surface that scrolls the thread takes up; and what each place drawing the thread
   shows (held-news.ts, `placesAtom`), a card being the place its surface names. A card
   drawn anew starts from a hold the card it takes over from left, so a hold survives a
   move. What dies with the node stays in the card's Model: its helpers.

   Each surface arranges the card its own way, by the name it gives (`surface`):
   - a seat (inline.ts, `outlet`) draws its notice and resolution in its body, Next
     unread nowhere, and its reply box in the thread, where Enter on the thread lands;
   - the margin's card (`margin`) floats over the page and places itself
     (`FloatingThread`): it draws the margin's head line, and its transcript scrolls
     itself (`region`);
   - the floating panel's view (`panel`) scrolls the card in its own box, draws the
     thread's notice, resolution and Next unread on its head line from what its card
     shows (`panelDrawnAtom`), resolving or reopening it through the one press of a resolution
     (`ResolutionPress`), stands the reply box in its field and reports the thread's keys
     under its own scopes (`PanelThread`). An answer to the user's last turn shows at
     once there, since the view makes room for it itself;
   - a primary reader's whole thread (`reader`, primary-reader.ts) draws as a seat does,
     in a box of the reader's.

   The card's Mount measures each reading against what the card draws once its view has
   drawn it, since only the drawn transcript says whether the news would move what the
   reader sees: the news, whether growth where it lands is seen, where the user stands,
   and the summaries arriving over the message they are on (`Measured`). The thread's
   places owner decides from that what the card shows (held-news.ts, `decide`), and the
   view draws it in the next flush, before the frame. The card measures again as it
   leaves the reader's sight or the reading breaks, which ends its own hold alone, and as
   a press puts the user in it. The user arriving at the card from outside it, a press on
   its notice or resolution, a reply's reactions and opening a rewrite show what every
   place of the thread holds (`ShowHeld`). */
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
import { randomId } from "../../base/ids.js";
import { sameFields } from "../../base/snapshot.js";
import { contents, strictRef } from "../../lib/effect-helpers.js";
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
import { focusPlace, holdUserPlace } from "../../readings/user-place.js";
import { scrollerFor } from "../../readings/reading-regions.js";
import {
  readingIsContinuous,
  watchReadingContinuity,
} from "../../base/reading-continuity.js";
import { TooltipDismissal } from "../../dom/tooltip-keys.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { ThreadActions } from "./actions.js";
import type { TranscriptCommands } from "./transcript.js";
import { LISTED_NAME } from "./messages.js";
import {
  quoteReading,
  resolutionProps,
  threadReadingAtom,
  threadRecordAtom,
  type ThreadCommands,
  type ThreadReading,
} from "./thread-card.js";
import { ThreadCardView, type HeadLine, type ThreadCardEvent } from "./thread-view.js";
import { answerWaitAtom, threadAnswers } from "./answers.js";
import { followEnd } from "../../dom/scrolling.js";
import { keepThreadLanding } from "./reply-landing.js";
import {
  FLOATING,
  keptOpenSummaries,
  PANEL,
  plain,
  placesAtom,
  SEAT,
  ShowHeld,
  showHeld,
  shownIn,
  threadChange,
  ThreadPlaces,
  transcriptFoot,
  transcriptNewsMoves,
  type ShownThread,
  type ThreadChange,
} from "./held-news.js";
import { dismissReply } from "./replies.js";
import { replyShrink } from "./reply-box.js";
import { openWalkedRewrite, threadRewrites } from "./message-edit.js";
import { changeResolution, landResolution, type Landing } from "./folding.js";
import { landInThread, PANEL_MESSAGES_SCOPE, sayAlreadyResolved } from "./landing.js";
import {
  landSend,
  pinnedReply,
  scrollThreadIntoView,
  SendFootSchema,
} from "./reply-landing.js";
import {
  messageWithId,
  SAY_BOX,
  SAY_ROW,
  THREAD_SAY_ROW,
  threadPart,
  wholeThread,
} from "./selectors.js";
import { threadReplyInput } from "./focus.js";
import { replyContext } from "../drafts.js";
import {
  askedQuestion,
  drawingScopes,
  messageScopes,
  nameDrawing,
  threadQuestion,
} from "./thread-keys.js";

// ---------------------------------------------------------------------------
// The thread as the registry reads it, one member for each thread
// ---------------------------------------------------------------------------

const sameQuote = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// The words the thread is about, which follow the page and where placement puts them
// as well as the thread.
const quoteAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const record = get(threadRecordAtom(key));
    return record ? quoteReading(get, record) : null;
  }).pipe(Atom.withEquality(sameQuote)),
);
// What a card draws its thread from: its reading and quote.
const sourceAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const record = get(threadRecordAtom(key));
    return {
      reading: get(threadReadingAtom(key)),
      quote: get(quoteAtom(key)),
      // The question the user in a card standing apart from the words is in: the one
      // the thread asks, else the one holding the place it is about (thread-keys.ts).
      held: threadQuestion(get, record),
    };
  }).pipe(Atom.withEquality(sameFields)),
);
/** What the floating panel's card draws of the thread `key` names, held news included,
 *  else the thread as it stands, as the card draws it before it first measures; the
 *  panel's head line reads it (floating-panel.ts, `headProps`). */
export const panelDrawnAtom = Atom.family((key: string) =>
  Atom.make((get): ShownThread | null => {
    const reading = get(threadReadingAtom(key));
    return reading && (shownIn(get(placesAtom(key)), PANEL) ?? plain(reading));
  }),
);
const CardSource = UiAtom.family(sourceAtom, { name: "ThreadCardSource" });
const CardAwaited = UiAtom.family(answerWaitAtom, { name: "ThreadCardAwaited" });

/** Moves as a card's node comes onto the page or leaves it, and as its view first draws
 *  the thread there, so a reading of the node a surface draws for a thread
 *  (surfaces.js, `surfaceFocusTarget`; margin-card.ts, `accompanied`) follows the
 *  draws. */
export const cardsDrawnAtom = invalidation();

/** What a card that floats over the page, as a margin card does, reads of the surface
 *  that places it: whether growth at the thread's end moves nothing the user is on,
 *  which the edge the surface keeps still says (margin-card.ts, `endNewsMoves`), and
 *  each time the surface stands the card at its size (`placements`), whether or not
 *  the card's box changed. */
export class FloatingThread extends Context.Service<
  FloatingThread,
  Readonly<{
    endNewsMoves: () => boolean;
    placements: Stream.Stream<void>;
  }>
>()("leaf/FloatingThread") {}

/** The thread as a card draws it, held news included, which its reply box's words read:
 *  whether it is resolved and by which agent, and whose turn it is (workflow.js,
 *  `threadLeading`). */
export type DrawnThread = Pick<ThreadReading, "resolved" | "resolvedBy" | "leading">;
/** What a card the floating panel's view draws, and the view's head line, read of the
 *  panel (panel/panel-thread-controller.ts): what the view does each time the card has
 *  drawn the thread, before the card fits its answer: it lands the reader where its
 *  opening, a send or a press on its news asked (`drawn`); and what a press of the
 *  thread's resolution takes of the view (`resolving`): the card it resolves or reopens,
 *  and where the view takes the user once the thread has resolved or reopened, which the press reads as it
 *  comes, holding the view's height. The view draws the thread's reply box in its
 *  field, apart from the card. */
export class PanelThread extends Context.Service<
  PanelThread,
  Readonly<{
    drawn: (key: string) => void;
    resolving: (
      key: string,
      reopen: boolean,
    ) => { node: HTMLElement | null; landing: Landing | null };
  }>
>()("leaf/PanelThread") {}

// The surfaces a card stands on (held-news.ts): the margin's card floats over the page
// and places itself (`FloatingThread`), so no landing scrolls the page to it; a widget's
// seat (inline.ts) lets its thread go on to the next surface as it stops drawing the
// card; and the floating panel's view scrolls the card in its own box and draws the
// thread's head and reply box apart (`PanelThread`).

// ---------------------------------------------------------------------------
// What the card shows
// ---------------------------------------------------------------------------

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const ShownSchema = strictRef((value): value is ShownThread => isObject(value));
const ChangeSchema = strictRef((value): value is ThreadChange => isObject(value));

/** What the card acts by beside its view (`CardWork`): its rewrites of the user's own
 *  messages, and what its transcript acts by. */
type Helpers = Readonly<{
  rewrites: ReturnType<typeof threadRewrites>;
  transcript: TranscriptCommands;
}>;
// A press the card's Mount answers (`asked`): New reply, a jump to the messages' start
// or end, or Next unread, numbered so a repeated press asks again.
const Asked = Schema.Struct({
  act: Schema.Literals(["answer", "start", "end", "unread"]),
  n: Schema.Number,
});
// A send from the card's own reply box, which the Mount lands once the card draws the
// reading it sent into (`sent`): where the box stood as the user sent, numbered so each
// send lands once.
const Sent = Schema.Struct({ foot: SendFootSchema, n: Schema.Number });
const HelpersSchema = strictRef((value): value is Helpers => isObject(value));

const CardRef = Html.ref("ThreadCard.node", "div");

const ReadingSchema = strictRef((value): value is ThreadReading => isObject(value));
const ThreadCardMessage = UiSchema.TaggedEnum({
  // What the card's Mount `by` measured of `reading` against what the card draws,
  // `against` (held-news.ts, `Measured`), and whether the user stands in the card and
  // sees it.
  Measured: {
    by: Schema.String,
    reading: ReadingSchema,
    against: Schema.NullOr(ShownSchema),
    change: Schema.NullOr(ChangeSchema),
    measure: Schema.Struct({
      moves: Schema.Boolean,
      resolution: Schema.Boolean,
      inside: Schema.Boolean,
      folded: Schema.Boolean,
      kept: Schema.Array(Schema.String),
    }),
    seen: Schema.Boolean,
  },
  // The user acted in the card or arrived at it, which shows what the thread holds.
  Released: {},
  // What the thread's places show changed.
  PlacesChanged: {},
  // What the card acts by stands (`CardWork`).
  Acquired: { helpers: HelpersSchema },
  // Its view asked for one of the thread's acts.
  Heard: {
    event: Schema.declare((value): value is ThreadCardEvent => isObject(value)),
  },
  // Whether this opening offers Next unread, read once its first placement stands.
  UnreadSeat: { offered: Schema.Boolean },
  // The view's first draw of the thread has committed.
  Viewed: {},
  // A press of the thread's resolution sent its gesture under `attempt`, which the
  // card's draw now shows (`ResolutionPress`, `LandResolution`).
  Resolving: { attempt: Schema.String },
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
  // This opening offers Next unread on the head line its surface draws apart, read once
  // its first placement stands, as the panel's view draws it.
  OfferedUnread: {},
});

export type ThreadCardEvents = (typeof ThreadCardEvents)["Type"];

// ---------------------------------------------------------------------------
// What the card measures, on its own nodes
// ---------------------------------------------------------------------------

// What a floating card reads of where it stands (`FloatingThread`), and whether its
// transcript's end follower holds the reader at the end.
type Floating = Readonly<{ endNewsMoves: () => boolean; standsAtEnd: () => boolean }>;

// Whether growth where `change` lands would move what the reader sees of the floating
// card `node`, drawn as `drawn`, which grows at one of its own edges: the one it does not
// hold (margin-card.ts, `keptLine`). Growth at the thread's end moves nothing where
// the surface says growth there moves nothing the user is on (`endNewsMoves`). A change
// to the last message is such growth where the transcript, at its cap, follows it
// there, as its end follower does for a reader it says stands at the end. Any other
// growth moves the messages being read.
function floatingMoves(
  node: Element,
  change: ThreadChange,
  drawn: ShownThread,
  floating: Floating,
) {
  const { news, changed, folds, appendedAtEnd, footFold } = change;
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

// Whether growth where `change` lands would move what the reader sees of the card
// `node`'s transcript (held-news.ts, `transcriptNewsMoves`): a reply `reply` pinned to its
// scrollport takes growth at the thread's end.
function transcriptMoves(node: Element, reply: Element | null, change: ThreadChange) {
  const transcript = node.querySelector(".lf-thread-transcript");
  if (!transcript) return false;
  const pinned = pinnedReply(reply);
  const followed = pinned && !change.news.settled ? transcriptFoot(transcript) : null;
  return transcriptNewsMoves(transcript, change, { followed });
}

// The summaries the card `node`, drawn as `drawn`, keeps open as it shows `base`: those
// it kept that `base` still holds, and each arriving over a message the reader is on or
// reading (held-news.ts, `keptOpenSummaries`).
function keptOpen(
  node: Element,
  drawn: ShownThread,
  base: Pick<ShownThread, "summaries" | "messages">,
) {
  const kept = new Set(drawn.keptOpen);
  const known = new Set(drawn.summaries.map(({ id }) => id));
  const added = base.summaries.filter(({ id }) => !known.has(id));
  for (const id of keptOpenSummaries(node, base.messages, added)) kept.add(id);
  const present = new Set(base.summaries.map(({ id }) => id));
  return [...kept].filter((id) => present.has(id));
}

// Whether a box scrolls the card's transcript: its own, a reading region of its own
// (`region`), or the panel's view.
const boxed = (args: { readonly region: string | null; readonly surface: string }) =>
  args.region !== null || args.surface === PANEL;

/* The card's work on its own node, as it stands:
   - it names the key scopes its node stands for, which the thread's keys and its
     messages' report under (thread-keys.ts), where its surface names none of its own;
   - it holds its reply box and its rewrites of the user's own messages, with the page's
     thread acts (`ThreadActions`). The reply's words, caret and history go back to the
     thread's reply record as the card ends (replies.ts), and its thread, leaving a seat,
     goes on being written where it stands next. The box's empty words say the thread as
     the card draws it, held news included. In the panel's view the box stands in the
     field and says what the field says (`PanelThread`);
   - it measures each reading against what the card draws (the header), once its view
     has drawn the thread, and again while it holds news as growth of the card comes to
     move nothing the reader sees, the reading the hold protects ends, or a press puts
     the user in the card; and it tells the thread's places as it ends (`Left`);
   - where a box scrolls its transcript (`boxed`), it places the answer to the user's
     turn (answers.ts) each time the surface has stood the card at its size: the margin
     as it says (`FloatingThread`, `placements`), where the card also keeps the reader at
     the transcript's end as it grows and asks once, as the first placement stands,
     whether this opening offers Next unread; the panel's view once the card has drawn a
     reading and the view has landed it (`PanelThread`, `drawn`). A floating card reads
     the surface's growth rule as it measures.
   One Mount does all four, since an element takes one Mount. */
const CardWork = Mount.makeStream(
  "ThreadCard",
  {
    args: {
      key: Schema.String,
      scope: Schema.String,
      reading: ReadingSchema,
      shown: Schema.NullOr(ShownSchema),
      standing: Schema.NullOr(ReadingSchema),
      folded: Schema.Boolean,
      surface: Schema.String,
      lined: Schema.Boolean,
      region: Schema.NullOr(Schema.String),
      arrived: Schema.Boolean,
      awaited: Schema.NullOr(Schema.String),
      asked: Schema.NullOr(Asked),
      sent: Schema.NullOr(Sent),
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const { commands } = yield* ThreadActions;
        const surface = Option.getOrNull(yield* Effect.serviceOption(FloatingThread));
        const panel =
          args.surface === PANEL
            ? Option.getOrNull(yield* Effect.serviceOption(PanelThread))
            : null;
        const registry = yield* AtomRegistry.AtomRegistry;
        return Stream.callback<Msg>((queue) =>
          Effect.gen(function* () {
            let current = args;
            const { key } = args;
            const offer = (message: Msg) => Queue.offerUnsafe(queue, message);
            // The user acting in the thread shows what it holds.
            const release = () => offer(ThreadCardMessage.Released());
            nameDrawing(node, args.scope);
            invalidate(cardsDrawnAtom);
            // The card's own name among the drawings of its thread, which signs what it
            // tells the thread's places, so its leaving drops only a place it measured
            // at last (held-news.ts, `decide`).
            const by = randomId();
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                invalidate(cardsDrawnAtom);
                registry.set(placesAtom(key), {
                  _tag: "Left",
                  place: args.surface,
                  by,
                });
              }),
            );
            const drawn = () => current.shown ?? plain(current.reading);
            const rewrites = threadRewrites({
              messages: () => drawn().messages.filter((message) => !message.progress),
              messageNode: (id) => node.querySelector(messageWithId(id)),
              box: () => threadPart(node, "reply"),
              home: () => node,
              // Opening a rewrite shows what the thread holds.
              opening: release,
            });
            // A press on a reply's reactions is the user acting in the thread, so what it
            // holds shows with it.
            const helpers: Helpers = {
              rewrites,
              transcript: {
                ...commands,
                reaction: { ...commands.reaction, pressed: release },
                edit: rewrites.edit,
              },
            };
            offer(ThreadCardMessage.Acquired({ helpers }));
            // The thread's reply row, which shrinks as a send's words leave it
            // (reply-box.ts, `replyShrink`): the card's own, or the panel's field, which
            // draws the reply to the thread its view shows.
            const replyRow = () =>
              panel
                ? ((node.getRootNode() as ParentNode)
                    .querySelector(
                      `.lf-fp-reply-outlet [data-lf-draft="${CSS.escape(replyContext(key))}"]`,
                    )
                    ?.closest(SAY_ROW) ?? null)
                : node.querySelector(THREAD_SAY_ROW);

            // The transcript the view draws once the card's acts stand, and the box that
            // scrolls it, where one does (`boxed`): its own, or the panel's view.
            let list: HTMLElement | null = null;
            const transcript = () =>
              (list ??= node.querySelector<HTMLElement>(
                ":scope > .lf-thread-view .lf-thread-transcript",
              ));
            const box = (): HTMLElement | null =>
              current.region !== null
                ? transcript()
                : panel
                  ? (scrollerFor(node) as HTMLElement)
                  : null;
            // New reply's words as the thread's wait says them, which the view draws, and
            // which the card acts on once it has drawn them (`run`).
            const awaited = () => registry.get(answerWaitAtom(key))?.label ?? null;
            const answers = threadAnswers({
              node: () => node,
              transcript: () => transcript() ?? node,
              box,
              redraw: () => {
                if (awaited() === current.awaited) answers.awaitedDrawn();
              },
              shrink: () => replyShrink(replyRow()),
              wait: answerWaitAtom(key),
              registry,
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
            // A transcript scrolling itself follows its end; until the surface first
            // stands the card, the thread places it.
            let stood = false;
            const follow = () => {
              const scroller = current.region === null ? null : box();
              if (end || !scroller) return;
              end = followEnd(
                scroller,
                (before) => !stood || answers.placesEnd(before),
              );
            };
            // How the box stood as each draw began, which `drawing` reads after it.
            if (boxed(args))
              yield* Renderer.onFlush({
                before: () => {
                  if (box()) answers.measure();
                },
              });
            let drawnFrom: object | null = null;
            let drawnHeld = false;
            // The send from the card's box last landed (`sent`).
            let landed = args.sent?.n ?? 0;

            // The reading the card last measured.
            let decided: ThreadReading | null = null;
            let watching: (() => void) | null = null;
            const stopWatching = () => {
              watching?.();
              watching = null;
            };
            const watch = () => {
              const unwatch = whenNone([node], growthIsSeen, remeasure);
              const uninterrupt = watchReadingContinuity((continuous) => {
                if (!continuous) remeasure();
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
            // Reports what the card measures of `next.reading` against what it draws.
            const report = (next: typeof args) => {
              decided = next.reading;
              const drawn = next.shown;
              const change = drawn ? threadChange(drawn, next.reading) : null;
              const resolution = node.querySelector(THREAD_SAY_ROW);
              offer(
                ThreadCardMessage.Measured({
                  by,
                  reading: next.reading,
                  against: drawn,
                  change,
                  measure: {
                    moves: Boolean(
                      drawn &&
                      change &&
                      (floating
                        ? floatingMoves(node, change, drawn, floating)
                        : transcriptMoves(node, replyRow(), change)),
                    ),
                    resolution: Boolean(
                      change?.news.settled && resolution && growthIsSeen(resolution),
                    ),
                    inside: currentLocationIn(readAtom, node),
                    folded: next.folded,
                    kept: keptOpen(node, drawn ?? plain(next.reading), next.reading),
                  },
                  seen: seen(),
                }),
              );
            };
            // The card measures once its view has drawn the thread: each new reading, and
            // the reading as it stands where the thread's places hold no measure of it
            // from this card, as a card drawn anew takes up a hold from elsewhere. While
            // it holds news it watches for that hold's end.
            const decideFor = (next: typeof args) => {
              if (next.shown?.held) watching ??= watch();
              else stopWatching();
              if (!transcript()) return;
              if (decided !== next.reading || next.standing !== next.reading)
                report(next);
            };
            const remeasure = () => {
              decided = null;
              decideFor(current);
            };
            // The hold an arrival on a control in the card takes (`onCurrentLocation`
            // below), kept once the card draws what the thread held.
            let keepPlace: (() => void) | null = null;
            yield* Effect.addFinalizer(() => Effect.sync(() => keepPlace?.()));
            const run = (next: typeof args) => {
              const was = current;
              current = next;
              if (keepPlace && next.shown !== was.shown && !next.shown?.held) {
                keepPlace();
                keepPlace = null;
              }
              if (next.scope !== was.scope) nameDrawing(node, next.scope);
              // In-flow seats draw arrivals at their settled height at once, so scroll
              // anchoring and a send's landing hold the page still.
              if (next.shown !== was.shown && !boxed(next))
                replyShrink(replyRow())?.cancel();
              // What the view drew, read after its draw (answers.ts, `drawing`). A send
              // from the card's own box lands on the reading it drew, while the user
              // stands in the card where the send left them (reply-landing.js,
              // `landSend`). The panel's view lands what it drew, and the card then fits
              // its answer (`settle`).
              const from = next.shown ?? next.reading;
              if (from !== drawnFrom && transcript()) {
                const model = next.shown ?? plain(next.reading);
                answers.drawing(
                  model,
                  !(drawnHeld && !model.held) && readingIsContinuous(),
                );
                drawnFrom = from;
                drawnHeld = model.held;
                const sent = next.sent;
                if (sent && sent.n !== landed) {
                  landed = sent.n;
                  if (currentLocationIn(readAtom, node)) landSend(node, sent.foot);
                }
                if (panel) {
                  panel.drawn(key);
                  settle();
                }
              }
              follow();
              if (next.awaited !== was.awaited && next.awaited === awaited())
                answers.awaitedDrawn();
              const asked = next.asked;
              if (asked && asked.n !== was.asked?.n) {
                if (asked.act === "answer") answers.showAnswer();
                else if (asked.act === "unread") void commands.read.firstUnread(key);
                else answers.jump(asked.act);
              }
              decideFor(next);
            };
            // The surface stood the card at its size, in the task its draw ran in and
            // before the frame: the thread fits its answer and unfolds what arrived,
            // keeps a landing standing unless an answer is its to place, and, the first
            // time, reads whether the opening offers Next unread on its head line, its own
            // or the one the panel's view draws apart.
            const settle = () => {
              answers.settled();
              if (!answers.answering()) keepThreadLanding(node);
              const first = !stood;
              stood = true;
              if (!first || !(current.lined || current.surface === PANEL)) return;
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
            // Where the user is: arriving at the card from outside it shows what the
            // thread holds, and a press into it measures again, as for a user in the
            // thread. A focus Leaf restores or drops is no arrival. A head line's row
            // dropping to one thread takes its steps away, and a user it drops from one
            // goes on to Close, the line's next control.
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
                  // No reading brings the draw that shows what the thread held, so an
                  // arrival on a control in the card, as a press into its reply box or a
                  // Tab into its reply row, takes the hold a reading takes, which keeps
                  // that control where it stood (readings/user-place.js,
                  // `holdUserPlace`). An arrival on the card itself takes none: the hold
                  // would keep its reply box still, and so move what they arrived on up
                  // by the news.
                  keepPlace?.();
                  keepPlace =
                    at !== node && current.shown?.held ? holdUserPlace() : null;
                  if (cause !== "press") return release();
                  remeasure();
                }),
              ),
              (stop) => Effect.sync(stop),
            );
            // Heard from the card's start, so no placement lands unheard.
            if (floating && surface)
              yield* Stream.runForEach(surface.placements, () =>
                Effect.sync(settle),
              ).pipe(Effect.forkScoped({ startImmediately: true }));
            decideFor(args);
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

// ↑ from the reply box rewrites the user's message `id` names where the card draws it.
const EditMessage = Command.make(
  "ThreadCard.editMessage",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      const node = yield* cardNode;
      openWalkedRewrite(node?.querySelector(messageWithId(id)) ?? null);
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
/** Resolves or reopens the thread as `press`, a press of its resolution on the surface
 *  `press.surface`, means (`ResolutionPress`): it shows what every place of the thread
 *  holds, then resolves or reopens it, landing the user where the surface takes them (`landing`),
 *  as the floating panel's view does (panel-thread-controller.ts), else in the
 *  thread's card `node` as the card lands them. A press the panel's field end makes,
 *  outside any view, resolves or reopens through it too (panel/field-controller.ts,
 *  `reopenPress`). */
export function pressResolution(
  {
    key,
    id,
    reopen,
    surface,
  }: Readonly<{ key: string; id: string; reopen: boolean; surface: string }>,
  { node, landing }: { node: HTMLElement | null; landing: Landing | null },
  commands: ThreadCommands["resolution"],
) {
  showHeld(key);
  const floats = surface === FLOATING;
  if (!reopen) dismissReply(key);
  const ownLanding = () => {
    // A floating card's surface places it as it resolves; the landing stands only so a
    // refusal still takes the user back.
    if (floats && !reopen) return () => true;
    if (!node) return null;
    // The user stands in the thread in its card, or in the controls and the reply box
    // it declares apart, as the panel's view draws them on its head line and in its
    // field (selectors.ts, `threadPart`).
    const places = [
      node,
      threadPart(wholeThread(node), "controls"),
      threadPart(node, "reply"),
    ].filter((place) => place !== null);
    const within = () => places.find((at) => currentLocationIn(readAtom, at));
    const mayLand = retainUserIntent({
      source: within() ?? node,
      available: () => node.isConnected,
    });
    return () => {
      if (!mayLand() || !within()) return false;
      if (reopen) landInThread(threadReplyInput(node) ?? node);
      // A floating card stands itself, so landing in it scrolls nothing.
      const control = focused(readAtom);
      if (control && !floats) scrollThreadIntoView(node, control);
      return true;
    };
  };
  return changeResolution({
    parent: () => id,
    key,
    resolved: reopen,
    prepareLanding: () => landing ?? ownLanding(),
    ...commands,
  });
}
/** A press of the resolution drawn for the thread `id` (its key `key`) on the surface
 *  `surface`, Reopen where `reopen`: a card's own, and the floating panel's head line's,
 *  which stands apart from its card. It means what it drew, even where a newer reading
 *  has yet to draw, and where the thread already stands as the press means it sends
 *  nothing (actions.js, `setResolved`). It shows what every place of the thread holds,
 *  then resolves or reopens it. Reopening lands in the thread's reply box; resolving leaves the user
 *  where they stand, and a seat whose closed Resolved disclosure the thread folds into
 *  puts them on its summary and brings it into view (inline.ts, `HandOn`). The panel's
 *  view first holds its height and reads where it takes the user once the thread has
 *  resolved or reopened (`PanelThread`, `resolving`): the next thread, or back. */
export class ResolutionPress extends Command.Service<ResolutionPress>()(
  "ThreadCard.resolution",
  {
    args: {
      key: Schema.String,
      id: Schema.String,
      reopen: Schema.Boolean,
      surface: Schema.String,
    },
    success: Schema.NullOr(Schema.String),
  },
) {}
/** Lands the resolution a press sent under `attempt` (folding.ts, `landResolution`): the
 *  view that took the press issues it from its update for the press's result, which runs
 *  once the draw showing the gesture has committed. */
export const LandResolution = Command.make(
  "ThreadCard.landResolution",
  { args: { attempt: Schema.String } },
  ({ attempt }) =>
    Effect.promise(() => landResolution(attempt)).pipe(Effect.as(Component.noop)),
);
/** What a resolution's press acts by (`ResolutionPress`), which every view drawing one
 *  provides: a card, and the floating panel's head line and field end. It says the
 *  gesture's attempt, which the view lands once it has drawn the gesture
 *  (`LandResolution`). */
export const threadResolution = ResolutionPress.toLayer(
  Effect.gen(function* () {
    const { commands } = yield* ThreadActions;
    return (press) =>
      Effect.gen(function* () {
        const panel =
          press.surface === PANEL
            ? Option.getOrNull(yield* Effect.serviceOption(PanelThread))
            : null;
        return pressResolution(
          press,
          panel?.resolving(press.key, press.reopen) ?? {
            node: yield* cardNode,
            landing: null,
          },
          commands.resolution,
        );
      });
  }),
);

// A press of the thread's resolution on the surface `surface`, Reopen where `reopen`,
// whose gesture the card lands once it has drawn it (`Resolving`).
const resolutionPress = (thread: ThreadReading, reopen: boolean, surface: string) =>
  ResolutionPress.make({ key: thread.key, id: thread.id, reopen, surface }).pipe(
    Command.map((attempt) =>
      attempt === null ? Component.noop : ThreadCardMessage.Resolving({ attempt }),
    ),
  );

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

/** A thread's card, keyed by the thread: `ThreadCard(h, { key, props: { thread,
 *  surface, folded, line?, region? } })`, `thread` naming it by key, `surface` the
 *  surface drawing it (the header), to its transcript's read tracking and rewrites too,
 *  and `folded` whether it stands in a closed disclosure, where nothing it changes moves
 *  what the reader sees. A floating card draws the surface's head line (`line`), and its
 *  transcript scrolls itself as the reading region `region`. A surface puts the user on
 *  the card itself, where it draws it (inline.js, `HandOn`; margin-card.js,
 *  `setIntent`'s `land`). */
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
  }),
  model: Schema.Struct({
    helpers: Schema.NullOr(HelpersSchema),
    // Whether the thread stood resolved as the card last told its surface, null
    // before it first shows the thread, and whether the user stood in the card and saw
    // it as it last measured.
    told: Schema.NullOr(Schema.Boolean),
    seen: Schema.Boolean,
    // Whether this opening offers Next unread, in a head line (`CardWork`).
    unreadSeat: Schema.Boolean,
    // The latest press the card's Mount answers (`Asked`), and the latest send from its
    // reply box it lands (`Sent`).
    asked: Schema.NullOr(Asked),
    sent: Schema.NullOr(Sent),
    // Whether the card's view has drawn the thread, so what it draws next arrives.
    arrived: Schema.Boolean,
  }),
  message: ThreadCardMessage,
  events: ThreadCardEvents,
  reads: {
    source: { provider: CardSource, select: (_model, props) => props.thread },
    places: {
      provider: ThreadPlaces,
      select: (_model, props) => props.thread,
      onChange: () => ThreadCardMessage.PlacesChanged(),
    },
    awaited: { provider: CardAwaited, select: (_model, props) => props.thread },
  },
}).make({
  init: () => ({
    helpers: null,
    told: null,
    seen: false,
    unreadSeat: false,
    asked: null,
    sent: null,
    arrived: false,
  }),
  update: {
    // What the Mount measured goes to the thread's places, which decide what the card
    // shows (held-news.ts, `decide`).
    Measured: ($, { by, reading, against, change, measure, seen }) =>
      $.evolve({ seen: () => seen }).run(
        ThreadPlaces.set($.props.thread, {
          _tag: "Measured",
          place: $.props.surface,
          by,
          reading,
          against,
          change,
          measure,
        }),
      ),
    Released: ($) => $.run(ShowHeld.make({ thread: $.props.thread })),
    // The card tells its surface whether the thread it shows stands resolved.
    PlacesChanged: ($) => {
      const live = $.reads.source.reading;
      if (!live) return $.model;
      const { resolved } = shownIn($.reads.places, $.props.surface) ?? live;
      return $.model.told === resolved
        ? $.model
        : $.evolve({ told: () => resolved }).emit(
            ThreadCardEvents.Shown({ resolved, seen: $.model.seen }),
          );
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
    Resolving: ($, { attempt }) => $.run(LandResolution.make({ attempt })),
    UnreadSeat: ($, { offered }) =>
      offered === $.model.unreadSeat
        ? $.model
        : $.evolve({ unreadSeat: () => offered }).emit(
            ThreadCardEvents.OfferedUnread(),
          ),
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
          return $.run(ShowHeld.make({ thread: thread.key }));
        case "RequestedAlreadyResolved":
          return $.run(AlreadyResolved.make({ id: thread.id }));
        case "RequestedResolution":
          return $.run(resolutionPress(thread, event.reopen, $.props.surface));
        // A floating card's frame follows what its reply box holds.
        case "ReplyChanged":
          return $.props.surface === FLOATING
            ? $.emit(ThreadCardEvents.ReplyChanged())
            : $.model;
        case "RequestedEditLast":
          return $.run(EditMessage.make({ id: event.id }));
        case "ReplySent":
          return $.evolve({
            sent: (was) => ({ foot: event.foot, n: (was?.n ?? 0) + 1 }),
          });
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
    const { surface } = h.props;
    const places = h.reads.places;
    const shown = shownIn(places, surface);
    const drawn = shown ?? plain(live);
    const standing = places.places[surface]?.standing ?? null;
    // The panel's view draws the thread's head and its reply box apart, and its keys and
    // its messages' report under the view's scopes (panel-view.ts).
    const apart = surface === PANEL;
    const scope = `thread.${h.id("keys")}`;
    const messages = apart ? PANEL_MESSAGES_SCOPE : `${scope}.messages`;
    const helpers = model.helpers;
    const quote = source.quote;
    const resolution = apart ? null : resolutionProps(drawn);
    const line = h.props.line ?? null;
    const region = h.props.region ?? null;
    const scrolls = boxed({ region, surface });
    // New reply, where a box scrolls the transcript.
    const awaited = scrolls ? h.reads.awaited : null;
    return (
      h.div
        .key(drawn.key)
        .ref(CardRef)
        .attr("class", "lf-page-thread lf-ui")
        .attr("data-lf-focus-face", surface === "margin" ? "control" : "over")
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
        // A thread whose reply stands apart ends with its messages, so it grows only at
        // its foot, the growing tail of the region holding it (tests/shift_watch.js).
        .attr("data-lf-append-tail", apart ? "" : undefined)
        .attr(
          KEY_SCOPE,
          apart
            ? undefined
            : drawingScopes(
                `${scope} ${messageScopes(messages)}`,
                surface === FLOATING ? source.held : askedQuestion(drawn.source),
              ),
        )
        .onMount(
          CardWork({
            key: drawn.key,
            scope,
            reading: live,
            shown,
            standing,
            folded: h.props.folded,
            surface,
            lined: Boolean(line),
            region,
            arrived: model.arrived,
            awaited: awaited?.label ?? null,
            asked: model.asked,
            sent: model.sent,
          }),
        )
        // The view draws once the card's acts stand, in the flush after its node.
        .children(
          helpers &&
            ThreadCardView(h, {
              key: "view",
              props: {
                line,
                scrolls,
                quote,
                // The panel's view stands away from the words the thread is about, so it
                // quotes them over the messages.
                quoteShown: Boolean(quote && (apart || quote.unmarked)),
                quoteTrail: apart,
                quoteId: h.id("quote"),
                news: apart ? null : drawn.news,
                resolution,
                unread:
                  line && model.unreadSeat ? drawn.source.unread.length > 0 : null,
                reply: apart
                  ? null
                  : {
                      hint: drawn.resolved ? REOPEN_HINT : REPLY_HINT,
                      releases: surface === SEAT,
                    },
                keys: { scope, of: drawn.id, replies: !apart },
                transcript: {
                  thread: drawn.key,
                  messages: drawn.messages,
                  summaries: drawn.summaries,
                  keptOpen: drawn.keptOpen,
                  working: drawn.working,
                  surface,
                  arrived: model.arrived,
                  awaited: awaited ? { label: awaited.label } : null,
                  region,
                  keys: { scope: messages, of: drawn.id, at: apart ? "" : scope },
                  commands: helpers.transcript,
                },
              },
              onEmit: (event) => ThreadCardMessage.Heard({ event }),
            }),
        )
    );
  },
});
// The card resolves or reopens its thread with the page's thread acts (`ThreadActions`), and its
// tooltips stand under it (dom/tooltip-keys.ts, `TooltipDismissal`), so a tooltip of one
// card opening or closing asks no other card's tooltips whether they stand.
export const ThreadCard = Component.provide(ThreadCardNoDeps, [
  threadResolution,
  TooltipDismissal,
]);
