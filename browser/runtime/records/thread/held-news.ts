/* News a thread surface holds back while it would move what the reader reads.

   These holds protect existing reading and active composition
   (`browser/AGENTS.md`, "Leaf's interface"). Each surface's rule below
   determines which surrounding content may move as messages arrive. A held change
   shows when a gesture takes the user to it. A hidden tab ends that reading. Returning reveals its held
   news and its first refreshed reading through the shared reading-continuity owner;
   keyboard blur alone leaves the reading protected. The ordinary message arrival
   tint explains the changed layout without withholding its words.

   A seat draws its threads in the page's flow (inline.js: a widget's seat, or a widget's
   outlet such as a diff line's), so whatever the agent adds to a thread grows the page
   there. A turn of the user's that this page did not just send, such as one from
   another tab, grows it the same way. Where that growth starts above the screen, the
   browser's scroll anchoring takes it into what the user has scrolled past; where it
   starts below, it moves nothing they see (dom/geometry.js, `motionBand`, says where that
   is). Where it starts on screen:

   - the thread the user is in, by focus or by a gesture of theirs still in flight
     (`gesturedOn`), draws what its news adds at once, as a chat does, and the seat
     keeps the control they are on still by scrolling what stands above it up by the
     growth (readings/user-place.js, `holdUserPlace`). That control is where the user
     is: a message they stand on stays and the reply box below it moves down by the
     turn; on the thread itself, as a send leaves them, its reply box stays. Where the
     page can't scroll by all of the growth, as when it is shorter than its window, the
     control moves by the rest. Its resolving or reopening waits as in the next case,
     with whatever arrives with it, since a settlement moves the thread between the
     seat's open threads and its Resolved disclosure, out from under the user;
   - any other thread drawn there keeps drawing what it drew, and says that news waits
     in its control row, the head row beside Resolve or Reopen, at a fixed size: its new
     turns, a reaction put on a reply or taken off it, a summary that comes or goes, and
     its resolving or reopening;
   - a thread not drawn yet draws at once, moving what follows it: one the agent starts
     in a seat or at a widget's datum, and one reopened out of a seat's closed Resolved
     disclosure. The user chose that over notices for these to wait
     behind: in the row the thread would follow, in place of the seat's first-message
     row, in the Resolved summary, and at the margin marker of a datum with no seat,
     which take a second hold for widgets out of what they are handed (surfaces.js).

   An open panel card shows appended messages immediately when no composition is
   active: its idle reply row and later cards may move, while existing messages keep
   their place. The margin's floating card grows at the edge it does not hold, so news
   at the thread's end shows at once where that edge keeps still what the user is on,
   and waits otherwise (thread-preview.js, `endNewsMoves`);
   everything else waits, but a settlement, which keeps the editor it interrupts
   (card.ts, `newsMoves`). An answer ending the step before it is such an
   appended message where that step's face stands at the thread's end, as the agent's
   acknowledgement does. Ending a step above a user's later message changes earlier
   content and uses the ordinary reading hold. A step itself is no reply: it is the
   thread's working message while the work runs, not one of its replies
   (transcript.js). The working message's arrival, its departure, and a new step
   whose words wrap to another height change the thread's height, so a seat holds any change of its words
   when that growth would move the reader. Its notice doesn't say that change (the
   user's choice): progress never counts as unread, and the receipt on the
   user's message, such as "On it", already says the agent is working, so a red
   "1 new message" over a draft announces news the user owes nothing. Held alone, it
   shows by any route below but the notice. Rejected: counting each held step as
   "1 new message", and "Work in progress" or "Work
   changed" where the working message changes alone, which repeat that receipt.
   A step goes when the message that ended it shows. Changes to other existing
   messages, reactions, folds and settlement use the same hold as a seat in page flow,
   and a notice calls a changed message an edit.
   A closed card holds nothing, since its title row draws at one size whatever it says.
   A reply pinned to its scrollport lets a turn joining the thread's end grow up into
   the room scrolled past, though nothing that changes above that end. A held change leaves the controls it touches drawn as they
   were, and a press on one means what it drew (actions.js, `setReaction` and
   `setResolved`) and shows what the thread holds.

   A thread's card is that one owner, for every card of the thread (card.ts, `CardWork`
   and `shownNext`). It reads every reading against the one the thread's cards last drew
   (`shownAtom`), the only baseline: news is whatever the seat would draw differently, the
   notice says exactly that difference, and a reading back to what is drawn holds
   nothing. The parts a primary reader draws of a thread apart from any card, its
   messages and its reply box, hold their news by the same rule against the reading they
   last drew (`HeldNews`): news waits while a part it would redraw stands where growth
   moves what the reader sees (primary-reader.ts, `partsMove`), and its notice stands
   at the end of the first message part's head (transcript.ts), else in the reply part.
   That is a second home for one decision, kept because parts draw in chrome roots of
   their own, outside the document root's place hold (readings/user-place.js,
   `ReadingPlace`), and no card decides for a thread drawn only as parts. It ends once
   parts read the per-thread decision the card's update makes (`shownAtom`) or draw in
   the document root.
   The gestures that show what a thread holds are the ones that take the user to it:

   - pressing its notice;
   - opening the thread: the floating panel's view opening it, or a package's reader
     changing what it shows (primary-reader.js, `release`);
   - arriving at it: coming to stand in it from outside it, by a move of theirs, a t/T
     walk, an obligation, a link, Tab, whatever route took them (focus.js,
     `onCurrentLocation`). A press into it, such as into its reply box, puts the user in
     it, so what its news adds draws as in any thread they are in, the pressed control
     held still, though the margin's card keeps its own rule for that (inline.js), and a
     settlement still waits for its notice. Coming back
     to the thread they were in is a stay, whatever puts them there, as when the runtime
     puts back a reply box a surface stopped drawing, and so is a move within it;
   - acting in it (`gesturedOn`): a reply, a reaction on one of its messages, settling
     it, an action on a widget one of them holds or one that closes it, as accepting
     the suggestion it asked for does;
   - changing the panel's view, which moves its cards anyway.

   Held news also shows once growth anywhere in the seat would move nothing the user
   sees: none of it stands where a change of size moves what is seen (dom/geometry.js,
   `growthIsSeen`), as when it is scrolled under the chrome. Where a route's destination
   is itself held, a message or an obligation in a held turn, the route shows it first
   (`showHeld`), since nothing undrawn can take focus. Anything held in a seat is not
   drawn, so it stays unread until it shows.

   Decisions. An idle open panel card shows appended messages (the user's decision,
   over a blanket hold), and an answer ending the step at the thread's end (the
   agent's first move is a progress acknowledgement, so holding that end holds nearly
   every answer). Everything above that step, the message the user
   is on and an active editor remain protected. Rejected: filling the list, which makes the
   open card as tall as the panel and leaves later cards below the fold; and letting a
   list that cannot scroll push its contents down, which needs the shift watch to stop
   checking such lists. Arrival is read from where the user is (the user's decision).
   Rejected: a `showHeld` call in each route that
   takes the user to a thread, which every new route had to remember and a route putting
   them back had to opt out of. The margin's floating card holds news that would move
   the reply the user writes (the user's decision), and its width never
   follows its words (comment-placement.js, `size-width`). Rejected: taking every change
   at once, which can widen it, carrying Resolve, Close and Send sideways, and raise it
   under a draft; keeping only its width, which can double the rise; keeping its
   box and scrolling the transcript, which scrolls Resolve away; and holding all news while it is open, which stops
   progress showing live where the user watches it. A presentation that makes room for
   the agent's answer to the user's last turn itself shows that answer at once, as the
   floating panel's thread view does (the user's decision, panel/floating-panel.js):
   held, the reply the user waits for stands unseen behind a small notice in their own
   message's head row.

   `HeldReading` is the same rule for a widget's region whose rows only the log or the
   clock decides, such as the page's activity feed. The first
   ready reading draws whole. After that, a reading that would change the region's size
   waits, the region staying as it was, while its growth would be seen, and a control
   of fixed size the widget already draws says so and shows it.

   No first paint can size such a region, so a widget keeps its rows closed until the
   reader opens them through that control, as the activity feed's disclosure does
   (`packages/default/widgets/lf-activity.ts`). The conversation
   workspace (`examples/developer/feature-gallery.page/widgets/lf-conversation-workspace.js`)
   is a known exception: it draws its lists at first paint, with "Show updated lists" as
   the control.
   A fixed-height box that scrolls the rows is no answer: a scroller shows no edge until
   it is scrolled, so nothing tells the reader a row is cut off. */
import { counted } from "../../lib/words.js";
import {
  type ClipCache,
  growthAfterIsSeen,
  growthIsSeen,
  seenRect,
  showsContents,
  whenNone,
} from "../../dom/geometry.js";
import { actionPress } from "../../lib/controls.js";
import { callbackRef, contents } from "../../lib/effect-helpers.js";
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { focusThread } from "./focus.js";
import { isReaction, messageKey, threadKey, turns } from "../../state/thread/model.js";
import { threadIdNamed, threadNamed, threadStateAtom } from "./state.js";
import { drawnThreadId, THREAD, wholeThread } from "./selectors.js";
import { runtime } from "../../state/context.js";
import { whenDocumentPresented } from "../../state/semantic-state.js";
import { focused, onCurrentLocation } from "../../dom/focus.js";
import { readAtom } from "../../base/state-atom.js";
import {
  readingIsContinuous,
  watchReadingContinuity,
} from "../../base/reading-continuity.js";
import { pagePresented } from "../../base/page-paint.js";
import { firstAnswer, stateApplied } from "../../readings/presentation.js";
import { watchOwner } from "../../dom/arrivals.js";
import { holdUserPlace } from "../../readings/user-place.js";
import { closestAcross, renderedUnder } from "../../lib/shadow-tree.js";
import type { ThreadReading, ThreadRecord } from "./thread-card.js";
import type { messageReading } from "./messages.js";

type MessageReading = ReturnType<typeof messageReading>;

// The reactions in force a strip draws, by emoji, since a reaction keeps its emoji but
// not its id when the log answers it.
const inForceEmoji = (reactions: NonNullable<MessageReading["reactions"]>) =>
  new Set(reactions.choices.filter(({ inForce }) => inForce).map(({ emoji }) => emoji));

// A summary as a card draws it: the messages of `drawn`, the ids of the turns the card
// draws, that it folds. A reaction reply it covers draws as a strip.
const fold = (
  summary: ThreadReading["summaries"][number],
  drawn: ReadonlySet<string>,
) => JSON.stringify([summary.id, summary.covers.filter((id) => drawn.has(id))]);

// The edit a message's words were last rewritten by, or null for words as first said.
const rewritten = (message: Pick<MessageReading, "base" | "id">) =>
  message.base === message.id ? null : message.base;

// How the seat would draw `message` differently in its words from `prior`, the same
// message as it drew it, or null where they stand as drawn:
// - "joined": a turn new to the thread, the agent's reply or a message of the user's
//   such as one from another tab;
// - "rewritten": words a new revision changed, an edit;
// - "grew": words that changed under the same revision, still that message arriving.
function messageChange(prior: MessageReading | undefined, message: MessageReading) {
  if (!prior) return "joined";
  if (JSON.stringify(prior.body) === JSON.stringify(message.body)) return null;
  return rewritten(prior) === rewritten(message) ? "grew" : "rewritten";
}

type ChangeReading = Pick<
  ThreadReading,
  "messages" | "resolved" | "working" | "summaries" | "source"
>;

// What of `now` the seat would draw differently from `was`, the thread as it drew it:
// each message's words (`messageChange`), each reaction put on a reply or taken off it,
// each summary that comes or goes, and the thread's settlement.
// `changed` the keys of the messages the news changes in place, every one where the
// settlement changes, which moves the thread's controls into or out of its head row;
// `folds` the keys of the messages a summary that
// comes or goes covers, and the ids of those that go, whose checkpoints a summary's
// change redraws from their tops. A step a new message ends, as the agent's answer
// ends the step before it, is that message's news, so the notice does not count it;
// one its turn ended is a change the notice says nothing of, as the working message's
// is. Where the step stood at the thread's foot (`footFold`) its end changes only that
// foot, as the answer's arrival does. `answers`
// names the user's turn and the first reply answering it (null while only work
// has arrived), when the user had the last turn as drawn: all of
// it, the reply, the work under way on it and that work's fold, lies after that turn,
// which the floating panel's view shows at once (card.ts, `newsMoves`). A message the log
// took back is no news: it goes. Null where nothing differs.
export function threadChange(was: ChangeReading, now: ChangeReading) {
  const drawn = new Map(was.messages.map((message) => [message.key, message]));
  const settled =
    Boolean(was.resolved) === Boolean(now.resolved)
      ? null
      : now.resolved
        ? "Resolved"
        : "Reopened";
  const news = {
    settled,
    working: was.working?.words !== now.working?.words,
    replies: 0,
    messages: 0,
    edits: 0,
    reactions: 0,
    summaries: 0,
    appended: false,
  };
  const changed = new Set<string>();
  const arrived = new Set<string>();
  for (const message of now.messages) {
    const prior = drawn.get(message.key);
    const change = messageChange(prior, message);
    if (!prior) arrived.add(message.id);
    // A step joins the thread as its working message, not as a reply, so it is the
    // working message's news (`news.working`), which the notice doesn't say.
    if (change === "joined" && message.progress) continue;
    if (change === "joined") {
      if (message.author === "agent") news.replies += 1;
      else news.messages += 1;
      news.appended = true;
    } else {
      if (change === "grew" || change === "rewritten") {
        news[change === "grew" ? "replies" : "edits"] += 1;
        changed.add(message.key);
      } else if (settled) changed.add(message.key);
      if (message.reactions && prior?.reactions) {
        const turned = inForceEmoji(prior.reactions).symmetricDifference(
          inForceEmoji(message.reactions),
        );
        news.reactions += turned.size;
        if (turned.size) changed.add(message.key);
      }
    }
  }
  const summaries = (reading: ChangeReading) => {
    const ids = new Set(reading.messages.map(({ id }) => id));
    return new Map(reading.summaries.map((summary) => [fold(summary, ids), summary]));
  };
  const before = summaries(was);
  const after = summaries(now);
  const added = [...after].filter(([at]) => !before.has(at)).map(([, each]) => each);
  const gone = [...before].filter(([at]) => !after.has(at)).map(([, each]) => each);
  news.summaries = added.length || gone.length;
  // An ended step leaves the presentation, but stays in the source reading. The
  // message that ended it is the news, and a step its turn ended (`null`) goes as one
  // a message ended does; taking back a message by Undo remains no news.
  const visible = new Set(now.messages.map(({ id }) => id));
  const retired = new Set(
    now.source.msgs
      .filter(
        ({ completed_by }) =>
          completed_by === null ||
          (typeof completed_by === "string" && visible.has(completed_by)),
      )
      .map(({ key }) => key),
  );
  const removed = was.messages.filter(({ key }) => retired.has(key));
  const keys = new Map(
    [...was.messages, ...now.messages].map(({ id, key }) => [id, key]),
  );
  // Ending only the step at the foot changes the same foot as an arriving answer. A
  // step before a user's interjection also goes, so its old position participates in
  // the ordinary reading hold.
  const arrivals = new Set(
    now.messages.filter(({ id }) => arrived.has(id)).map(({ key }) => key),
  );
  const tail = was.messages.map(({ key }) => key).filter((key) => !arrivals.has(key));
  const footFold =
    removed.length > 0 &&
    !added.length &&
    !gone.length &&
    tail.slice(-removed.length).every((key) => retired.has(key));
  const folds = {
    messages: [
      ...removed.map(({ key }) => key),
      ...[...added, ...gone].flatMap(({ covers }) =>
        covers.flatMap((id) => keys.get(id) ?? []),
      ),
    ],
    summaries: gone.map(({ id }) => id),
  };
  const counts: (keyof typeof news)[] = [
    "working",
    "replies",
    "messages",
    "edits",
    "reactions",
    "summaries",
  ];
  if (!settled && !removed.length && counts.every((count) => !news[count])) return null;
  const appendedAtEnd =
    news.appended &&
    was.messages
      .filter(({ key }) => !retired.has(key))
      .every((message, index) => now.messages[index]?.key === message.key);
  const turn = was.messages.findLastIndex(
    (message) => message.author === "user" && !message.progress,
  );
  const previousTurn = was.messages[turn];
  const asked = new Set(was.messages.slice(0, turn + 1).map(({ key }) => key));
  const currentTurn = now.messages.findIndex(
    (message) => message.key === was.messages[turn]?.key,
  );
  const answering =
    previousTurn !== undefined &&
    currentTurn >= 0 &&
    was.messages.slice(turn + 1).every((message) => message.progress) &&
    !settled &&
    !news.messages &&
    !news.edits &&
    !news.reactions &&
    !news.summaries &&
    !folds.summaries.length &&
    (!news.appended || appendedAtEnd) &&
    ![...changed, ...folds.messages].some((key) => asked.has(key));
  const answers = answering
    ? Object.freeze({
        turn: previousTurn.key,
        reply:
          now.messages.slice(currentTurn + 1).find((message) => !message.progress)
            ?.key ?? null,
      })
    : null;
  return { news, changed, folds, appendedAtEnd, footFold, answers };
}

// The thread `now` with what `was`, the thread as the seat drew it, did not show held
// back: what the log's news changed, as drawn. That is its settlement; its messages, the
// new ones left out and a reaction taken off still present, and each one's words or
// mark as drawn, which only an edit or an undo of a reaction changes; and its
// summaries as drawn. A held thread is read from this as from
// any other, so what the reading derives from those, such as its title, its reaction
// strips or its controls, agrees with what it draws. A message with words the user took
// back in another tab is no news: it reads Deleted, or goes, at once.
// Whose turn it is and each message's delivery read as they stand, as the server
// derives them: they change the title's status and a message's head row in place, as
// in a thread that holds nothing, so a resolution held from the card already takes its
// turn off the title.
export function withheld(was: ThreadRecord, now: ThreadRecord) {
  const current = new Map(now.msgs.map((message) => [messageKey(message), message]));
  // How the drawn reading ended each message held from it, by the held message.
  const drawnEnd = new Map<object, string | null | undefined>();
  const msgs = was.msgs.flatMap((prior) => {
    const message = current.get(messageKey(prior));
    if (!message) return isReaction(prior) ? [prior] : [];
    // A reaction taken back while something stands on it is still the mark drawn.
    if (isReaction(prior) && !isReaction(message)) return [prior];
    // Its content version is the one its drawn words are, so the words a rewrite holds
    // back are neither marked read nor taken for the rewrite.
    const { text, body, edited, content_version, reactions } = prior;
    const held = { ...message, text, body, edited, content_version, reactions };
    drawnEnd.set(held, prior.completed_by);
    return [held];
  });
  // A step stands as drawn: one the drawn reading ended, by its turn or by a message
  // this one shows, stays ended, and one its turn ended since stands until the news
  // shows. A step a message held here ends stands too, as that message waits.
  const shown = new Set(msgs.map(({ id }) => id));
  const held = msgs.map((message) => {
    const ended = drawnEnd.get(message);
    return Object.freeze(
      ended === null ||
        (ended !== undefined && shown.has(ended)) ||
        (drawnEnd.has(message) && message.completed_by === null)
        ? { ...message, completed_by: ended }
        : message,
    );
  });
  const root =
    held.find((message) => messageKey(message) === messageKey(now.root)) ?? now.root;
  return Object.freeze({
    ...now,
    root,
    resolved: was.resolved,
    msgs: Object.freeze(held),
    turns: Object.freeze(turns({ msgs: held })),
    summaries: was.summaries,
  });
}

const newsParts = ({
  settled,
  replies,
  messages,
  edits,
  reactions,
  summaries,
}: ThreadChange["news"]) =>
  [
    settled,
    replies && counted(replies, "new reply", "new replies"),
    messages && counted(messages, "new message"),
    edits && counted(edits, "message edited", "messages edited"),
    reactions && counted(reactions, "reaction changed", "reactions changed"),
    summaries && counted(summaries, "summary changed", "summaries changed"),
  ].flatMap((part) => (typeof part === "string" && part.length > 0 ? [part] : []));

// How a notice says that things wait: one count of them all ("2 new"), a settling
// counting as one, on every surface that says news is held, Threads' notice of
// joining rows included.
export const newsCount = (total: number) => `${total} new`;

// The room a card holds for its notice's count: the widest count it says, in two
// figures of one width (`button.lf-thread-news`, surfaces.css), so a count past 99
// is cut.
const NEWS_ROOM = newsCount(99);

// What a notice says: the count (`text`), and each fact of the news, most telling
// first, as the line its title, and so its accessible description, reads (`label`).
// Null where only the working message changed, which waits with no notice (the header).
export const said = (news: ThreadChange["news"]) => {
  const { settled, replies, messages, edits, reactions, summaries } = news;
  const total = (settled ? 1 : 0) + replies + messages + edits + reactions + summaries;
  return total ? { text: newsCount(total), label: newsParts(news).join(" · ") } : null;
};

export type NewsNotice = { text: string; label: string };
/** A notice of what a primary reader's parts hold of their thread (`HeldNews`), with
 *  what shows it (`open`), which its press, its key and the parts' own acts run. */
export type HeldNotice = NewsNotice & { open: () => void };

/** The control that says what a thread holds back and shows it, drawn from the reading's
 *  `news` ({text, label}) while news waits and only then, as the thread's keys offer it
 *  only then (thread-keys.ts, `thread.news`). Its press is `pressed`, which its drawing
 *  answers by showing what the thread holds; a key on it lands the user on the thread
 *  around it, since the notice goes with what it held (`PressNews`). A thread's view
 *  draws it in its body (thread-view.js), the floating panel on the head line it draws
 *  apart, and a primary reader's parts in a message's head (transcript.ts) or a reply
 *  part (`PartNews`). `primary` marks a notice standing apart from its thread and `reflows`
 *  marks the notice a thread view draws in `.lf-thread-content`. It is an inline press
 *  that announces news waiting (`data-lf-news`, controls.css), in the accent ink.
 *  It says one count of all
 *  that waits, "2 new", in every placement, which is its accessible name too, so a
 *  voice user saying the words they see reaches it; its tooltip says each fact, "1 new
 *  reply · 1 new message", and a screen reader hears that as its description while it
 *  stands on focus (lib/tooltip.js). A name of the facts
 *  alone matches nothing the user sees. The user chose this over a line
 *  of facts that drops those past its room and counts them at its end ("1 new reply
 *  +1"), and says "2 new" only where even the first fact doesn't fit, so one piece of
 *  news reads three ways, in the danger ink an error wears. The words have a span of
 *  their own, so an inline notice (`reflows`) that holds its room (`data-lf-room`,
 *  controls.css) stays at the width of the widest count it says (`NEWS_ROOM`) in the
 *  fixed slot before the first message's controls, or at a summary header's end
 *  (surfaces.css). */
export type NewsNoticeProps<Msg> = {
  readonly news: NewsNotice;
  readonly pressed: Msg;
  readonly primary: boolean;
  readonly reflows: boolean;
  readonly key?: string | undefined;
  // Whether a key on it lands the user on the thread around it (`PressNews`); a notice
  // of the threads a list holds back lands them itself.
  readonly lands?: boolean;
};

/* What a press on a notice does besides its message: a pointer's press takes no focus,
   so a reply being written keeps its caret rather than the press taking it out of the
   box, and a key on the notice, which stands the user on it, lands them on the thread
   around it (selectors.js, `wholeThread`) where it `lands`, since the notice goes with
   what it held. It stands from before the draw that made the notice commits, so focus
   that draw places finds it. */
const PressNews = Mount.make(
  "NewsNotice.press",
  { args: { lands: Schema.Boolean }, beforeCommit: true },
  (notice: HTMLElement, { lands }) =>
    Effect.sync(() => {
      notice.addEventListener("mousedown", (event) => event.preventDefault());
      if (lands)
        notice.addEventListener("click", () => {
          if (focused(readAtom) !== notice) return;
          const thread = closestAcross(notice, THREAD);
          focusThread(thread ? wholeThread(thread) : notice, "move");
        });
    }).pipe(Effect.as(Component.noop)),
);

export const newsNoticeView = <Msg>(
  h: Html.H<Msg>,
  { news, pressed, primary, reflows, key = "news", lands = true }: NewsNoticeProps<Msg>,
) =>
  actionPress(
    h,
    "inline",
    primary ? "lf-thread-news lf-primary-news" : "lf-thread-news",
    undefined,
    // Its whole label, under the count it shows.
    { key, detail: [news.label] },
    (press) =>
      press
        .attr("data-lf-news", "")
        .attr("data-lf-reflow", reflows ? "text" : undefined)
        .attr("data-lf-room", reflows ? NEWS_ROOM : undefined)
        .on("click", pressed)
        .onMount(PressNews({ lands }))
        // The news is Leaf's, so the words wear Leaf's voice, as the panel's field does
        // a reading all Leaf says (base/voice.js).
        .children(h.span.attr("data-lf-voice", "leaf").children(news.text)),
  );

/** Shows what a primary reader's parts hold of a thread: a press on their notice or its
 *  key (`HeldNotice.open`). */
export const OpenNews = Command.make(
  "HeldNews.open",
  { args: { open: callbackRef<() => void>() } },
  ({ open }) =>
    Effect.sync(() => {
      open();
      return Component.noop;
    }),
);

export const HeldNoticeSchema = Schema.declare(
  (value): value is HeldNotice => typeof value === "object" && value !== null,
);
const PartNewsMessage = UiSchema.TaggedEnum({ Pressed: {} });
/** The notice of what a primary reader's parts hold of a thread, drawn where no view of
 *  the thread's message stands around it: in a reply part (primary-reader.ts). A message
 *  part draws it in its message's head (transcript.ts). */
export const PartNews = Html.component({
  name: "leaf/PartNews",
  props: Schema.Struct({ news: Schema.NullOr(HeldNoticeSchema) }),
  model: Schema.Null,
  message: PartNewsMessage,
}).make({
  init: () => null,
  update: {
    Pressed: ($) => {
      const news = $.props.news;
      return news ? $.run(OpenNews.make({ open: news.open })) : $.model;
    },
  },
  view: (h) => {
    const news = h.props.news;
    return contents(h, [
      news &&
        newsNoticeView(h, {
          news,
          pressed: PartNewsMessage.Pressed(),
          primary: true,
          reflows: false,
        }),
    ]);
  },
});

// What the cards of each thread show (card.ts), by its key: the reading they last drew,
// held news and all. A card drawn next starts from it, so a hold survives a move; a
// release or a route sets it anew, and every card of the thread then draws it. Each
// thread's is an atom of its own, so a card writing its thread's wakes no other
// thread's cards, and it reads as nothing once its thread has left the page.
const shownValue = Atom.family((_key: string) =>
  Atom.make<HeldThread | null>(null).pipe(Atom.keepAlive),
);
export const shownAtom = Atom.family((key: string) =>
  Atom.writable(
    (get): HeldThread | null =>
      threadNamed(key, get(threadStateAtom)) ? get(shownValue(key)) : null,
    (ctx, shown: HeldThread | null) => ctx.set(shownValue(key), shown),
  ),
);

// Every live HeldNews, so an arrival can show what any of them holds of its thread.
const holders = new Set<HeldNews>();

/** Shows what every surface holds of the thread `id` names, a message's id naming its
 *  thread: an arrival at it, or a route whose destination it holds. Its cards show it in
 *  the flush this starts (`shownAtom`; card.ts, `CardWork`); a HeldNews draws it as the
 *  reader whose parts it holds draws them again. Gives those draws (`HeldNews.show`), or
 *  null where no HeldNews held anything of it. */
export function showHeld(id: string) {
  const state = readAtom(threadStateAtom);
  const record = threadNamed(id, state);
  const shown = record && shownAtom(threadKey(record));
  const { registry } = documentRuntime;
  if (shown && registry.get(shown)?.held) registry.set(shown, null);
  const thread = threadIdNamed(id, state);
  const draws = [...holders].flatMap((held) => held.show(thread) ?? []);
  return draws.length ? Promise.all(draws) : null;
}

// The thread the user is in, and their arrivals at another, for the parts a HeldNews
// holds (a card hears its own, card.ts). A move or a step there shows what it holds. A
// press there puts the user in it, so each reader holding it draws its parts again and
// the parts' rule for a user in it decides. No reading brings either draw, so an arrival
// on a control in the thread, as a press into its reply box, takes the hold a reading
// takes, which keeps that control where it stood (readings/user-place.js,
// `holdUserPlace`). An arrival on the thread itself, by a walk or a press on one of its
// messages, takes none: the hold would keep its reply box still, and so move what they
// arrived on up by the news.
let currentLocation: string | null = null;
onCurrentLocation((node: Node | null, cause: string) => {
  // A drop leaves them in the thread, for its owner to put them back in.
  if (cause === "drop") return;
  const thread = node && closestAcross(node, THREAD);
  const id = drawnThreadId(thread);
  const arrived = id !== null && id !== currentLocation;
  currentLocation = id;
  if (!arrived || cause === "return") return;
  const holding = [...holders].filter((held) => held.holds(id));
  if (!holding.length) return;
  const keep = node === thread ? () => {} : holdUserPlace();
  // The keep follows the draws this arrival starts.
  const draws = holding.map((held) =>
    cause === "press" ? held.redraw(id) : held.show(id),
  );
  void Promise.all(draws).then(keep);
});

export type ThreadChange = NonNullable<ReturnType<typeof threadChange>>;

/** The message element drawn for `key` directly inside `transcript`. */
export const transcriptMessage = (transcript: Element, key: string) =>
  transcript.querySelector<HTMLElement>(
    `:scope > [data-lf-message="${CSS.escape(key)}"]`,
  );

const transcriptSummary = (transcript: Element, id: string) =>
  transcript.querySelector(`:scope > [data-lf-summary-id="${CSS.escape(id)}"]`);

const transcriptStep = (transcript: Element, key: string) =>
  transcript.querySelector(`:scope > [data-lf-step="${CSS.escape(key)}"]`);

/** The last visible node in `transcript` (skipping `.lf-awaited` and folded messages). */
export const transcriptFoot = (transcript: Element) =>
  [...transcript.children].findLast(
    (node) => !node.matches(".lf-awaited") && showsContents(node),
  ) ?? null;

/** Whether held news would move what the reader sees of `transcript`: a changed message
 *  or the transcript's end with growth after it in sight (unless `followed`), or a fold
 *  coming or going over what is in sight. */
export function transcriptNewsMoves(
  transcript: Element,
  {
    news,
    changed,
    folds,
    footFold,
  }: Pick<ThreadChange, "news" | "changed" | "folds" | "footFold">,
  { followed = null }: { followed?: Element | null } = {},
) {
  const clips: ClipCache = new Map();
  const afterIsSeen = (node: Element) => {
    if (growthAfterIsSeen(node, clips)) return true;
    const content = [...node.children].findLast(
      (child) => child.getBoundingClientRect().height > 0,
    );
    return Boolean(content && growthAfterIsSeen(content, clips));
  };
  return (
    [
      ...[...changed].flatMap((key) => [
        transcriptStep(transcript, key),
        transcriptMessage(transcript, key),
      ]),
      (news.appended || news.settled || news.working) && transcriptFoot(transcript),
    ].some((node) => node && node !== followed && afterIsSeen(node)) ||
    [
      ...(footFold ? [] : folds.messages).map(
        (key) => transcriptStep(transcript, key) ?? transcriptMessage(transcript, key),
      ),
      ...folds.summaries.map((id) => transcriptSummary(transcript, id)),
    ].some((node) => node && growthIsSeen(node, clips))
  );
}

/** Which newly added summaries cover a message the user currently holds focus in or is
 *  reading on screen inside `container`, querying only the covered message elements. */
export function keptOpenSummaries(
  container: Element,
  messages: readonly Pick<MessageReading, "id" | "key">[],
  addedSummaries: readonly ThreadReading["summaries"][number][],
): string[] {
  if (!addedSummaries.length) return [];
  const transcript = container.matches(".lf-thread-transcript")
    ? container
    : (container.querySelector(".lf-thread-transcript") ?? container);
  const currentLocation = focused(readAtom);
  const clips: ClipCache = new Map();
  const keys = new Map(messages.map(({ id, key }) => [id, key]));
  const heldOrRead = (id: string) => {
    const key = keys.get(id);
    const node = key === undefined ? null : transcriptMessage(transcript, key);
    return Boolean(
      node &&
      (renderedUnder(currentLocation, node) ||
        (node.isConnected && seenRect(node, clips))),
    );
  };
  return addedSummaries
    .filter((summary) => summary.covers.some(heldOrRead))
    .map(({ id }) => id);
}

type DrawableThread = ThreadReading & { visible?: boolean; folding?: boolean };
export type HeldThread = Omit<DrawableThread, "settlement"> & {
  settlement: ThreadReading["settlement"] | null;
  // Whether it stands as drawn, holding news, and the notice of what it holds, which
  // a hold of the working message alone goes without (`said`).
  held: boolean;
  news: NewsNotice | null;
  keptOpen: readonly string[];
};

// Whether this page's ledger holds a gesture of the user's on the thread `id`, of any
// kind, the refusal that takes one back included until the reading it restores is
// drawn, among `gestured`, the threads the application publisher says each stands in
// (`thread.gestured`). Their words from another tab arrive like the agent's. The
// reader's reading holds `gestured`, so its parts draw again as each gesture leaves the
// ledger.
const gesturedOn = (gestured: readonly string[], id: string) => gestured.includes(id);

/** A thread as a primary reader's parts draw it (`HeldNews`): as it stands, or as they
 *  drew it, holding news, with the notice of what it holds, which a hold of the working
 *  message alone goes without (`said`). */
export type HeldPart = ThreadReading & { held: boolean; news: HeldNotice | null };
type HeldCollection = { threads: readonly HeldPart[] };
// A reader's whole reading of the threads it draws parts of, and of the page they stand
// on: whether the page has read the log (`ready`), and the threads the user's gestures
// stand in (`gestured`).
type HeldInput = {
  threads: readonly ThreadReading[];
  ready: boolean;
  gestured: readonly string[];
};

/** The parts a primary reader draws of its threads hold back news that would move what
 *  the reader reads, as a card does (the header); a card holds its own. It reads every
 *  reading against the one the parts drew last, the only baseline. `moves(key, change)`
 *  says whether the news `change` of the thread `key` would move what the reader reads
 *  of its parts, false where it draws none; `changed()` draws the parts again from the
 *  reading the reader holds, and its promise is that draw's. */
export class HeldNews {
  #owner;
  #moves;
  #changed;
  // The reading last drawn, the one each reading is read against; the threads it draws
  // holding news; the threads whose news the user asked to see, which the next reading
  // draws as they stand, each settled once that reading is on screen; the wait `show`
  // gives for a thread while the draw it asked for runs; and each thread's key by its id.
  #shown: HeldCollection | null = null;
  #holds: Set<string> = new Set();
  #released: Map<string, PromiseWithResolvers<void>> = new Map();
  #waiting: Map<string, Promise<unknown>> = new Map();
  #keys: Map<string, string> = new Map();
  #stopWatching: (() => void) | null = null;

  constructor(
    owner: Element,
    moves: (key: string, change: ThreadChange) => boolean,
    changed: () => Promise<unknown>,
  ) {
    this.#owner = owner;
    this.#moves = moves;
    // A reader taken off the page draws nothing again: its parts would take back
    // controls the live one now holds.
    this.#changed = () => (owner.isConnected ? changed() : null);
    holders.add(this);
  }

  // The reading to draw from `reading`, the reader's whole reading of its threads. The
  // first reading drawn from the read log is what the parts show on arrival, so none of
  // it is news; one drawn before the log is read, or while the server is away, is no
  // baseline either. Only the candidate actually drawn becomes the baseline for the next
  // comparison (`commit`), which its drawer says once it has drawn, and gives the draw
  // that puts it on screen (`drawn`), so a release it takes settles once it shows.
  prepare<R extends HeldInput>(reading: R) {
    const read = reading.ready;
    if (!read || !readingIsContinuous()) this.#forget();
    const prior = read ? this.#shown : null;
    this.#keys = new Map(reading.threads.map(({ id, key }) => [id, key]));
    const shown = this.#draw(prior, reading);
    const released = new Map(this.#released);
    // Waiting for all of the reader to go keeps news held a little longer than it
    // needs, never shorter. A hidden tab ends the reading the holds protect, so they
    // show then too, whether or not anything else draws the parts again.
    if (this.#holds.size) this.#stopWatching ??= this.#watch();
    else this.#stop();
    return {
      reading: shown,
      commit: (drawn: PromiseLike<unknown> = Promise.resolve()) => {
        // A release issued while this candidate awaited paint belongs to the next
        // reading. Consume only the intents this candidate actually drew.
        const taken: PromiseWithResolvers<void>[] = [];
        for (const [key, release] of released)
          if (this.#released.get(key) === release) {
            this.#released.delete(key);
            taken.push(release);
          }
        this.#shown = read ? shown : null;
        const settle = () => {
          for (const release of taken) release.resolve();
        };
        if (taken.length) void Promise.resolve(drawn).then(settle, settle);
      },
    };
  }

  // Each thread as it stands, except one whose news would move what the reader reads,
  // which stands as it was drawn, its notice saying what waits, if anything but the
  // working message does.
  #draw<R extends HeldInput>(
    prior: HeldCollection | null,
    reading: R,
  ): Omit<R, "threads"> & HeldCollection {
    this.#holds.clear();
    const drawn = new Map(prior?.threads.map((thread) => [thread.key, thread]));
    const threads = reading.threads.map((thread): HeldPart => {
      const was = drawn.get(thread.key);
      const change =
        was && !this.#released.has(thread.key) && threadChange(was, thread);
      if (
        !was ||
        !change ||
        gesturedOn(reading.gestured, thread.id) ||
        !this.#moves(thread.key, change)
      )
        return { ...thread, held: false, news: null };
      this.#holds.add(thread.key);
      const notice = said(change.news);
      const key = thread.key;
      // What the news changes stands as drawn.
      return {
        ...thread.reread(withheld(was.source, thread.source)),
        // Workflows and to-dos update in place, but the working message itself keeps
        // its drawn presence while its arrival or departure is held.
        working: change.news.working ? was.working : thread.working,
        held: true,
        news: notice
          ? { ...notice, open: was.news?.open ?? (() => void showHeld(key)) }
          : null,
      };
    });
    return Object.freeze({ ...reading, threads: Object.freeze(threads) });
  }

  // Whether the parts hold news of the thread `id`.
  holds(id: string) {
    const key = this.#keys.get(id);
    return key !== undefined && this.#holds.has(key);
  }

  // Shows what the parts hold of the thread `id`, and gives the wait for the draw that
  // shows it, which settles once a reading the reader draws takes the release and is
  // on screen, or once the draw this asked for ends without drawing it. Callers while
  // that draw runs share its wait; a call after it asks for another. Null where the
  // parts hold nothing of the thread.
  show(id: string): Promise<unknown> | null {
    const key = this.#keys.get(id);
    if (key === undefined || !this.#holds.has(key)) return null;
    const waiting = this.#waiting.get(key);
    if (waiting) return waiting;
    let release = this.#released.get(key);
    if (!release) this.#released.set(key, (release = Promise.withResolvers()));
    // A thread held while the user acts in it has a newer reading on its way, which
    // draws it as it stands; drawing the one held now would show a state that reading
    // replaces in the same task. That reading's draw is the page's pass under way, if
    // one is.
    const drawing = gesturedOn(readAtom(threadStateAtom).gestured, id)
      ? whenDocumentPresented()
      : this.#changed();
    if (!drawing) return Promise.resolve();
    const settled = () => {};
    const wait = Promise.race([release.promise, drawing.then(settled, settled)]);
    this.#waiting.set(key, wait);
    void wait.then(() => {
      if (this.#waiting.get(key) === wait) this.#waiting.delete(key);
    });
    return wait;
  }

  // Draws the parts again where they hold the thread `id`, so the thread's rule for a
  // user now in it decides, and gives that draw, or null where it starts none.
  redraw(id: string) {
    return this.holds(id) ? this.#changed() : null;
  }

  // The next reading draws every thread as it stands, as when the user changes what
  // the reader shows, which moves its parts anyway.
  release() {
    this.#forget();
  }

  #all = () => {
    if (!this.#holds.size) return;
    this.#forget();
    void this.#changed();
  };

  // Every thread the parts hold shows on the next reading.
  #forget() {
    for (const thread of this.#shown?.threads ?? [])
      if (!this.#released.has(thread.key))
        this.#released.set(thread.key, Promise.withResolvers());
  }

  #watch() {
    const unwatch = whenNone([this.#owner], growthIsSeen, this.#all);
    const uninterrupt = watchReadingContinuity((continuous) => {
      if (!continuous) this.#all();
    });
    return () => {
      unwatch();
      uninterrupt();
    };
  }

  #stop() {
    this.#stopWatching?.();
    this.#stopWatching = null;
  }

  dispose() {
    this.#stop();
    holders.delete(this);
    for (const release of this.#released.values()) release.resolve();
  }
}

// A growth change can wait while it would move the reader's place.
const growthMovesReading = (nodes: readonly Element[]) =>
  readingIsContinuous() && nodes.some((node) => growthIsSeen(node));

const watchGrowth = (nodes: readonly Element[], show: () => void) =>
  whenNone(nodes, growthIsSeen, show);

export type HoldWake = "ready" | "show";

export type HoldOptions<T> = {
  readonly shown?: T | null;
  readonly hasShown?: boolean;
  readonly moves?: (shown: T, current: T) => boolean;
  readonly released?: boolean;
};

export type HoldDecision<T> = {
  readonly shown: T;
  readonly pending: boolean;
};

export type HeldBaseline<T> =
  | { readonly set: true; readonly value: T }
  | { readonly set: false };

export type HeldReadingHandle<T> = {
  readonly hold: (reading: T, options?: HoldOptions<T>) => HoldDecision<T>;
  readonly baseline: () => HeldBaseline<T>;
  readonly dispose: () => void;
};

const defaultMoves = <T>(shown: T, current: T) => shown !== current;
// Distinct sentinel for "no implicit baseline accepted yet" so `null` and `undefined`
// remain valid accepted baselines (e.g. an empty worktree placeholder).
const UNSET = Symbol("unset");

/** Holds a region's reading while growth would move what the reader sees.
 *  `region()` gives the nodes the reading draws. Once ready, `decide(current)` remembers
 *  the returned reading as the next baseline; `{ hasShown: true, shown }` uses the
 *  caller's drawn value for this decision and leaves the remembered baseline alone.
 *
 *  During preparation, `decide` returns `current`, and the implicit-baseline form clears
 *  the remembered baseline. For the implicit form preparation lasts until the page has
 *  applied its first answer, that answer's data delivered to every widget
 *  (readings/presentation.js, `markStateApplied`); for the explicit-baseline form, whose
 *  caller already draws its baseline, until the page's state is ready, since a caller
 *  holding the log against what its tab kept, as the activity feed does, has its log
 *  with that state and would otherwise show its first reading whole. As the first
 *  answer applies the reading calls `changed("ready")` once, so its owner reads again and
 *  its first reading of that data becomes the baseline even where the source held
 *  still. Once ready, `decide` returns `current` when `released` is true, if there is no
 *  baseline yet (`UNSET` for implicit mode, explicit `null` for two-argument mode) or
 *  `moves(shown, current)` is false, if reading is interrupted, or if growth would
 *  leave the reader's place alone. Otherwise it returns the baseline and watches the
 *  region. When growth would no longer move what the reader sees, the reading calls
 *  `changed("show")` so the owner (`HoldReading`) admits the committed reading with
 *  `released: true`.
 *
 *  Disconnecting pauses its viewport watch and reconnecting resumes it. `dispose()` stops
 *  the watch, the wake at the first answer, and the connection subscription. */
export class HeldReading<T> {
  #region;
  #changed;
  readonly dispose;
  #shown: T | typeof UNSET = UNSET;
  #watch: { nodes: readonly Element[]; stop: (() => void) | null } | null = null;

  constructor(
    owner: Element,
    region: () => readonly Element[],
    changed: (reason: HoldWake) => void,
    initial?: { readonly value: T },
  ) {
    this.#region = region;
    this.#changed = changed;
    if (initial) this.#shown = initial.value;
    // A held watch keeps its nodes while the owner is away, with no stop to call.
    const unwatch = watchOwner(owner, {
      connect: () => {
        if (this.#watch && !this.#watch.stop)
          this.#watch.stop = watchGrowth(this.#watch.nodes, this.show);
      },
      disconnect: () => {
        this.#watch?.stop?.();
        if (this.#watch) this.#watch.stop = null;
      },
    });
    // A listener of its own, which another reading's `changed` can't stand for.
    const woken = new AbortController();
    if (!stateApplied())
      firstAnswer.addEventListener("applied", () => changed("ready"), {
        once: true,
        signal: woken.signal,
      });
    this.dispose = () => {
      woken.abort();
      this.#stop();
      unwatch();
    };
  }

  baseline(): HeldBaseline<T> {
    return this.#shown === UNSET ? { set: false } : { set: true, value: this.#shown };
  }

  decide(reading: T, options: HoldOptions<T> = {}): HoldDecision<T> {
    const hasShown = options.hasShown === true;
    const moves = options.moves ?? defaultMoves;
    const released = options.released === true;
    // Preparation draws no baseline. The first reading of the first answer's data
    // stands whole, unless the caller already owns a drawn reading, for instance in a
    // Model, which it compares from the moment the state is ready.
    if (hasShown ? runtime.statePhase !== "ready" : !stateApplied()) {
      if (!hasShown) this.#shown = UNSET;
      this.#stop();
      return { shown: reading, pending: false };
    }
    if (hasShown) {
      const shown = options.shown === null ? UNSET : (options.shown as T);
      return this.#read(reading, shown, moves, released);
    }
    const result = this.#read(reading, this.#shown, moves, released);
    this.#shown = result.shown;
    return result;
  }

  hold(reading: T, ...baseline: [] | [shown: T | null]): T {
    return baseline.length
      ? this.decide(reading, { hasShown: true, shown: baseline[0] }).shown
      : this.decide(reading).shown;
  }

  #read(
    reading: T,
    shown: T | typeof UNSET,
    moves: (shown: T, current: T) => boolean,
    released: boolean,
  ): HoldDecision<T> {
    if (shown === UNSET || !moves(shown, reading)) {
      this.#stop();
      return { shown: reading, pending: false };
    }
    const nodes = this.#region();
    if (released || !growthMovesReading(nodes)) {
      this.#stop();
      return { shown: reading, pending: false };
    }
    if (
      !this.#watch ||
      this.#watch.nodes.length !== nodes.length ||
      this.#watch.nodes.some((node, at) => node !== nodes[at])
    ) {
      this.#stop();
      this.#watch = { nodes, stop: watchGrowth(nodes, this.show) };
    }
    return { shown, pending: true };
  }

  show = () => {
    this.#changed("show");
  };

  #stop() {
    this.#watch?.stop?.();
    this.#watch = null;
  }
}

export function createHeldReading<T>(
  owner: Element,
  region: () => readonly Element[],
  changed: (reason: HoldWake) => void,
  initial?: { readonly value: T },
): HeldReadingHandle<T> {
  const reading = new HeldReading<T>(owner, region, changed, initial);
  return {
    hold: (value, options) => reading.decide(value, options),
    baseline: () => reading.baseline(),
    dispose: reading.dispose,
  };
}

/** The same rule for one box whose size no gesture of the reader's changes, such as a
 *  live sample's frame taking its child's height as the child arrives: `change()`
 *  applies the new size now where it would move nothing the reader sees, which it does
 *  before the page presents, while their reading is interrupted, or while growth
 *  anywhere in `node` is unseen (dom/geometry.js, `growthIsSeen`). Otherwise `node` stands
 *  as drawn and the change waits until that growth would move nothing seen, or until
 *  the reading breaks, as a hidden tab breaks it. Returns a step that drops a waiting
 *  change. A gesture of the reader's into the box is theirs to move it: the owner,
 *  which knows what counts as one, drops the wait and applies the change itself, as a
 *  live sample's host does on a click or key inside its child (host/sample.js). */
export function heldGrowth(node: Element, change: () => void) {
  if (!pagePresented() || !growthMovesReading([node])) {
    change();
    return () => {};
  }
  let waiting = true;
  const stop = () => {
    if (!waiting) return;
    waiting = false;
    unwatch();
    uninterrupt();
  };
  const show = () => {
    stop();
    change();
  };
  const unwatch = watchGrowth([node], show);
  const uninterrupt = watchReadingContinuity((continuous) => {
    if (!continuous) show();
  });
  return stop;
}
