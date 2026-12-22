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
     (`thread.gestured`), draws what its news adds at once, as a chat does, and the seat
     keeps the control they are on still by scrolling what stands above it up by the
     growth (readings/user-place.js, `holdUserPlace`). That control is where the user
     is: a message they stand on stays and the reply box below it moves down by the
     turn; on the thread itself, as a send leaves them, its reply box stays. Where the
     page can't scroll by all of the growth, as when it is shorter than its window, the
     control moves by the rest. Its resolving or reopening waits as in the next case,
     with whatever arrives with it, since a resolution moves the thread between the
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
   and waits otherwise (margin-card.js, `endNewsMoves`);
   everything else waits, but a resolution, which keeps the editor it interrupts
   (`decide`). An answer ending the step before it is such an
   appended message where that step's face stands at the thread's end, as the agent's
   acknowledgement does. Ending a step above a user's later message changes earlier
   content and uses the ordinary reading hold. A step itself is no reply: it is the
   thread's working message while the work runs, not one of its replies
   (transcript.js). The working message's arrival, its departure, and a new step taller
   than those before it (transcript.js, `holdStepRoom`) change the thread's height, so a
   seat holds any change of its words when that growth would move the reader. Its notice
   doesn't say that change (the user's choice): progress never counts as unread, and the
   receipt on the user's message, such as "On it", already says the agent is working, so
   a red "1 new message" over a draft announces news the user owes nothing. Held alone,
   it shows by any route below but the notice. Rejected: counting each held step as "1
   new message", and "Work in progress" or "Work changed" where the working message
   changes alone, which repeat that receipt.
   A step goes when the message that ended it shows. Changes to other existing
   messages, reactions, folds and resolution use the same hold as a seat in page flow,
   and a notice calls a changed message an edit.
   A closed card holds nothing, since its title row draws at one size whatever it says.
   A reply pinned to its scrollport lets a turn joining the thread's end grow up into
   the room scrolled past, though nothing that changes above that end. A held change leaves the controls it touches drawn as they
   were, and a press on one means what it drew (actions.js, `setReaction` and
   `setResolved`) and shows what the thread holds.

   One owner, keyed by the thread in the document's registry, decides what each place
   drawing the thread shows (`placesAtom`). A place is a card on a surface (card.ts), or
   the parts drawn of the thread (primary-reader.ts, message-part.ts), its messages and
   its reply box, whose notice stands at the end of the first message part's head
   (transcript.ts), else in the reply part. Each place reads every reading against the
   one it last drew, its only baseline: news is whatever it would draw differently, the
   notice says exactly that difference, and a reading back to what is drawn holds
   nothing. The place reports what it measures (`Measure`): the news (`threadChange`),
   whether growth where the news lands would move what its reader sees, and whether the
   user stands in it. The owner decides from that, the page's readiness, the reading's
   continuity and the user's gestures in the thread what the place shows, with its
   notice and the summaries it keeps open (`decide`). Each place holds for its own
   reader, so a seat scrolled out of sight shows what it held while the floating
   panel's view of the same thread keeps its hold.
   The gestures that show what a thread holds are the ones that take the user to it,
   and they show it in every place drawing the thread (`showHeld`):

   - pressing its notice;
   - opening the thread: the floating panel's view opening it, which shows it in the
     card the view draws (panel/thread.js, `showOpened`), or a
     package's reader changing what it shows, which shows it in the places that reader
     draws (primary-reader.js, `showReaderHeld`);
   - arriving at it: coming to stand in it from outside it, by a move of theirs, a t/T
     walk, a question, a link, Tab, whatever route took them (focus.js,
     `onCurrentLocation`). A press into it, such as into its reply box, puts the user in
     it, so what its news adds draws as in any thread they are in, the pressed control
     held still, though the margin's card keeps its own rule for that (inline.js), and a
     resolution still waits for its notice. Coming back
     to the thread they were in is a stay, whatever puts them there, as when the runtime
     puts back a reply box a surface stopped drawing, and so is a move within it;
   - acting in it (`thread.gestured`): a reply, a reaction on one of its messages,
     settling it, an action on a widget one of them holds or one that closes it, as
     accepting the suggestion it asked for does;
   - changing the panel's view, which moves its cards anyway.

   A place also shows what it holds once growth anywhere in it would move nothing the
   user sees: none of it stands where a change of size moves what is seen
   (dom/geometry.js, `growthIsSeen`), as when it is scrolled under the chrome or out of
   the window. That ends only its own hold. A place that starts drawing the thread, as
   the thread moves between surfaces, starts from what the place it took over from held,
   or what another place still drawing it holds, so a hold survives a move. Where a
   route's destination is itself held, a message or a question in a held turn, the
   route shows it first (`showHeld`), since nothing undrawn can take focus. Anything
   held in a place is not drawn there, so it stays unread until it shows.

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
   floating panel's thread view does (the user's decision, panel/panel.js):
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
import { contents } from "../../lib/effect-helpers.js";
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { focusThread } from "./focus.js";
import { isReaction, messageKey, threadKey, turns } from "../../state/thread/model.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { THREAD, wholeThread } from "./selectors.js";
import { runtime, runtimeAtoms } from "../../state/context.js";
import { agentAtom } from "../../state/semantic-state.js";
import { focused } from "../../dom/focus.js";
import { readAtom } from "../../base/state-atom.js";
import {
  continuousAtom,
  readingIsContinuous,
  watchReadingContinuity,
} from "../../base/reading-continuity.js";
import { pagePresented } from "../../base/page-paint.js";
import { stateApplied } from "../../readings/presentation.js";
import { watchOwner } from "../../dom/arrivals.js";
import { closestAcross, renderedUnder } from "../../lib/shadow-tree.js";
import { threadReading, type ThreadReading, type ThreadRecord } from "./thread-card.js";
import type { messageReading } from "./messages.js";
import { summaryRanges } from "./summary-ranges.js";

type MessageReading = ReturnType<typeof messageReading>;

// The reactions in force a strip draws, by emoji, since a reaction keeps its emoji but
// not its id when the log answers it.
const inForceEmoji = (reactions: NonNullable<MessageReading["reactions"]>) =>
  new Set(reactions.choices.filter(({ inForce }) => inForce).map(({ emoji }) => emoji));

// Key each fold by its identity and the turns the transcript actually shows.
// A range covering only reactions or steps draws no checkpoint and is no news.
function drawnFolds({ summaries, messages }: ChangeReading) {
  const folds = new Map<string, { id: string; covers: string[] }>();
  if (!summaries.length) return folds;
  for (const range of summaryRanges(messages, summaries)) {
    if (range.kind === "message") continue;
    const { id } = range.summary;
    const covers = range.messages.map((message) => message.id);
    folds.set(JSON.stringify([id, covers]), { id, covers });
  }
  return folds;
}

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

/** What a thread's news is read from (`threadChange`). */
export type ChangeReading = Pick<
  ThreadReading,
  "messages" | "resolved" | "working" | "summaries" | "source"
>;

// What of `now` the seat would draw differently from `was`, the thread as it drew it:
// each message's words (`messageChange`), each reaction put on a reply or taken off it,
// each summary that comes or goes, and the thread's resolution.
// `changed` the keys of the messages the news changes in place, every one where the
// resolution changes, which moves the thread's controls into or out of its head row;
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
// which the floating panel's view shows at once (`decide`). A message the log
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
  const before = drawnFolds(was);
  const after = drawnFolds(now);
  const added = [...after].flatMap(([key, fold]) => (before.has(key) ? [] : [fold]));
  const gone = [...before].flatMap(([key, fold]) => (after.has(key) ? [] : [fold]));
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
    !news.summaries &&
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
// back: what the log's news changed, as drawn. That is its resolution; its messages, the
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
const said = (news: ThreadChange["news"]) => {
  const { settled, replies, messages, edits, reactions, summaries } = news;
  const total = (settled ? 1 : 0) + replies + messages + edits + reactions + summaries;
  return total ? { text: newsCount(total), label: newsParts(news).join(" · ") } : null;
};

export type NewsNotice = { text: string; label: string };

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

/** Shows what every place holds of the thread `thread` names, by any of its names
 *  (`showHeld`): a press on a notice of what the thread holds, or its key. */
export const ShowHeld = Command.make(
  "ThreadPlaces.showHeld",
  { args: { thread: Schema.String } },
  ({ thread }) =>
    Effect.sync(() => {
      showHeld(thread);
      return Component.noop;
    }),
);

const PartNewsMessage = UiSchema.TaggedEnum({ Pressed: {} });
/** The notice of what a primary reader's parts hold of the thread `thread`, drawn where
 *  no view of the thread's message stands around it: in a reply part
 *  (primary-reader.ts). A message part draws it in its message's head (transcript.ts). */
export const PartNews = Html.component({
  name: "leaf/PartNews",
  props: Schema.Struct({
    news: Schema.NullOr(Schema.Struct({ text: Schema.String, label: Schema.String })),
    thread: Schema.String,
  }),
  model: Schema.Null,
  message: PartNewsMessage,
}).make({
  init: () => null,
  update: {
    Pressed: ($) => $.run(ShowHeld.make({ thread: $.props.thread })),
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

// ---------------------------------------------------------------------------
// What each place drawing a thread shows
// ---------------------------------------------------------------------------

/** The places that draw a thread: a card, named by its surface, a widget's seat
 *  (inline.ts), the margin's floating card (card.ts, `FloatingThread`), the floating
 *  panel's view or a primary reader's whole thread (primary-reader.ts); and the parts
 *  drawn of the thread, its messages and reply box, by a primary reader or by On Me's
 *  list (message-part.ts). */
export const SEAT = "outlet";
export const FLOATING = "margin";
export const PANEL = "panel";
export const READER = "reader";
export const PARTS = "parts";

/** The thread as one place draws it: as it stands, or as the place drew it, holding news
 *  (`held`), with the notice of what it holds, which a hold of the working message alone
 *  goes without (`said`), and the summaries the place keeps open (`keptOpen`). */
export type ShownThread = ThreadReading &
  Readonly<{
    held: boolean;
    news: NewsNotice | null;
    keptOpen: readonly string[];
  }>;

/** The reading as it stands, nothing held, its summaries kept open as `keptOpen` says. */
export const plain = (
  reading: ThreadReading,
  keptOpen: readonly string[] = [],
): ShownThread =>
  Object.freeze({
    ...reading,
    held: false,
    news: null,
    keptOpen: Object.freeze([...keptOpen]),
  });

// The thread as `drawn` shows it, holding back the news `change` of `reading`, read as
// the page that calls its agent `agent` reads it: what the news changes stands as drawn
// (`withheld`), the working message keeping its drawn presence while its arrival or
// departure is held, and the summaries `drawn` kept open where they still stand.
function heldReading(
  drawn: ShownThread,
  reading: ThreadReading,
  change: ThreadChange,
  agent: string,
): ShownThread {
  const held = threadReading(withheld(drawn.source, reading.source), agent);
  return Object.freeze({
    ...held,
    working: change.news.working ? drawn.working : reading.working,
    held: true,
    news: said(change.news),
    keptOpen: drawn.keptOpen,
  });
}

/** What a place measured of a reading against what it draws: whether growth where the
 *  news lands would move what its reader sees (`moves`), and growth at the resolution it
 *  draws in its body (`resolution`); whether the user stands in it (`inside`), and there
 *  where they see it (`seen`), and whether it stands folded in a closed disclosure
 *  (`folded`); and the summaries it keeps open once it shows the reading as it stands
 *  (`kept`): those it kept, and each arriving over a message the reader is on or
 *  reading (`keptOpenSummaries`). */
export type Measure = Readonly<{
  moves: boolean;
  resolution: boolean;
  inside: boolean;
  seen: boolean;
  folded: boolean;
  kept: readonly string[];
}>;

/** What the owner of a thread's places hears (`placesAtom`), each place's news signed
 *  by the drawing that sends it (`by`), a token no other drawing of the thread shares:
 *  - `Measured`: the place `place` measured `reading` against what it draws, `against`
 *    (null where it draws the thread as it stands), whose news is `change`;
 *  - `Released`: a gesture that takes the user to the thread shows what every place
 *    holds, or each place `places` names where it names some, as a primary reader's
 *    layout shows its own (primary-reader.js, `showReaderHeld`);
 *  - `Left`: the drawing `by` stopped drawing the thread at the place `place`. */
export type PlaceNews =
  | Readonly<{
      _tag: "Measured";
      place: string;
      by: string;
      reading: ThreadReading;
      against: ShownThread | null;
      change: ThreadChange | null;
      measure: Measure;
    }>
  | Readonly<{ _tag: "Released"; places?: readonly string[] }>
  | Readonly<{ _tag: "Left"; place: string; by: string }>;

/** One place's state: what it draws (`shown`), the reading it last measured
 *  (`standing`), the summaries it keeps open once it shows that reading (`kept`), so a
 *  release shows it at once, whether the user saw it from inside it as it last measured
 *  (`seen`), which a surface moving the thread away reads (card.ts, `Shown`), and the
 *  drawing that last measured there (`by`). */
export type Place = Readonly<{
  shown: ShownThread;
  standing: ThreadReading;
  kept: readonly string[];
  seen: boolean;
  by: string;
}>;
/** What the places drawing a thread show: each place's state, by its name, and what a
 *  place that stopped drawing the thread held, which the next place to draw it starts
 *  from (`handed`). */
export type Places = Readonly<{
  places: Readonly<Record<string, Place>>;
  handed: ShownThread | null;
}>;
const NO_PLACES: Places = Object.freeze({ places: Object.freeze({}), handed: null });

/** What `place` draws of a thread whose places stand as `state`: its own reading, else
 *  what a place that stopped drawing the thread held, else a hold another place drawing
 *  it keeps, else null, the thread as it stands. */
export const shownIn = (state: Places, place: string): ShownThread | null =>
  state.places[place]?.shown ??
  state.handed ??
  Object.values(state.places).find(({ shown }) => shown.held)?.shown ??
  null;

// What the owner reads besides a place's measure: whether the page has read the log,
// whether the reader has seen the page throughout (base/reading-continuity.js), whether a
// gesture of the user's stands in the thread, of any kind, the refusal that takes one
// back included until the reading it restores is drawn (`thread.gestured`), the thread's
// record as it stands, and what the page calls its agent, which a reading is read with.
type Facts = Readonly<{
  ready: boolean;
  continuous: boolean;
  gestured: boolean;
  record: ThreadRecord;
  agent: string;
}>;

// Whether `place` holds the news `change`, by what it measured: only once the page has
// read the log, the reading goes on and no gesture of the user's stands in the thread,
// and where the news would move what its reader sees, at what the news changes
// (`moves`) or, for a resolution, at the resolution it draws (`resolution`); nothing
// moves in a closed disclosure. Each surface's own rule (the header): the floating
// panel's view makes room itself for the answer to the user's last turn; the margin's
// floating card shows a resolution at once, keeping the editor it interrupts; and a seat
// in the page's flow, whose control the page holds still for a reader in it
// (readings/user-place.js), shows that reader all but a resolution, which moves the
// thread between its open threads and its Resolved disclosure.
function holds(place: string, change: ThreadChange, measure: Measure, facts: Facts) {
  const { ready, continuous, gestured } = facts;
  if (!ready || !continuous || gestured || measure.folded) return false;
  const { settled } = change.news;
  if (place === PANEL && change.answers) return false;
  if (place === FLOATING && settled) return false;
  if (place === SEAT && !settled && measure.inside) return false;
  return measure.moves || Boolean(settled && measure.resolution);
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, at) => id === b[at]);

/** What the places drawing a thread show once `news` arrives, as they stood as `state`,
 *  by `facts`. A measure of what a place no longer draws is dropped, for the place to
 *  measure again as it draws anew, and a reading decided as it was leaves `state` as it
 *  was. A drawing that leaves a place another drawing has measured at since leaves it to
 *  that one, as a seat's card leaves its place to the card of the outlet its thread
 *  moved to, which can measure before the first card's end runs. */
export function decide(state: Places, news: PlaceNews, facts: Facts): Places {
  if (news._tag === "Released") {
    const entries = Object.entries(state.places);
    if (!state.handed && !entries.some(([, { shown }]) => shown.held)) return state;
    // Each place that holds shows the thread as it stands, with the summaries it measured
    // it would keep open, where they still stand.
    let current: ThreadReading | null = null;
    const show = (place: Place): Place => {
      const { standing, kept } = place;
      const now =
        standing.source === facts.record
          ? standing
          : (current ??= threadReading(facts.record, facts.agent));
      const present = new Set(now.summaries.map(({ id }) => id));
      const keeps = kept.filter((id) => present.has(id));
      return Object.freeze({
        ...place,
        shown: plain(now, keeps),
        standing: now,
        kept: keeps,
      });
    };
    return Object.freeze({
      places: Object.freeze(
        Object.fromEntries(
          entries.map(([name, place]) => [
            name,
            place.shown.held && (!news.places || news.places.includes(name))
              ? show(place)
              : place,
          ]),
        ),
      ),
      handed: null,
    });
  }
  if (news._tag === "Left") {
    const left = state.places[news.place];
    if (!left || left.by !== news.by) return state;
    const { [news.place]: _, ...places } = state.places;
    // What it held, or the summaries it kept open over what the reader reads, goes to
    // the next place that draws the thread.
    const hands = left.shown.held || left.shown.keptOpen.length > 0;
    return Object.freeze({
      places: Object.freeze(places),
      handed: hands ? left.shown : state.handed,
    });
  }
  const { place, by, reading, against, change, measure } = news;
  const drawn = shownIn(state, place);
  if (against !== drawn) return state;
  const held =
    drawn !== null && change !== null && holds(place, change, measure, facts)
      ? heldReading(drawn, reading, change, facts.agent)
      : null;
  const entry = state.places[place];
  const { kept, seen } = measure;
  // The same reading decided again, held again or shown again.
  const again =
    entry !== undefined &&
    entry.standing === reading &&
    entry.shown.held === Boolean(held);
  const keepsOpen = entry !== undefined && sameIds(entry.kept, kept);
  if (again && keepsOpen && entry.by === by && entry.seen === seen) return state;
  return Object.freeze({
    places: Object.freeze({
      ...state.places,
      [place]: Object.freeze({
        // A decision that leaves what the place draws as it was keeps the object it
        // draws, so a change of who measured or whether the user saw it draws nothing:
        // a hold decided again for the same reading, or the reading shown again with
        // the same summaries kept open.
        shown:
          again && (held !== null || keepsOpen)
            ? entry.shown
            : (held ?? plain(reading, kept)),
        standing: reading,
        kept: Object.freeze([...kept]),
        seen,
        by,
      }),
    }),
    // A place drawing the thread anew takes up what the place it took over from held.
    handed: entry ? state.handed : null,
  });
}

// Places compare by value, as Effect UI compares a shared value for the cards that read
// it: a decision that gives places equal to those standing keeps the standing object. A
// card's measure names the object it drew as what it was taken against (`decide`), so
// the owner and the card must keep the same object.
const placesValue = Atom.family((_key: string) =>
  Atom.make<Places>(NO_PLACES).pipe(Atom.keepAlive, Atom.withEquality(Equal.equals)),
);
/** What the places drawing the thread `key` names show (`Places`), which reads as none
 *  once the thread has left the page. Each place writes what it measured, a gesture's
 *  release or its leaving (`PlaceNews`), and `decide` answers it with the page's facts as
 *  they stand. Each thread's is an atom of its own, so a place writing its thread's wakes
 *  no other thread's places. */
export const placesAtom = Atom.family((key: string) =>
  Atom.writable(
    (get): Places =>
      threadNamed(key, get(threadStateAtom)) ? get(placesValue(key)) : NO_PLACES,
    (ctx, news: PlaceNews) => {
      const state = ctx.get(threadStateAtom);
      const thread = threadNamed(key, state);
      const was = ctx.get(placesValue(key));
      const next = thread
        ? decide(was, news, {
            ready: ctx.get(runtimeAtoms.phase) === "ready",
            continuous: ctx.get(continuousAtom),
            gestured: state.gestured.includes(thread.id),
            record: thread,
            agent: ctx.get(agentAtom),
          })
        : NO_PLACES;
      if (next !== was) ctx.set(placesValue(key), next);
    },
  ),
);
/** The places drawing each thread, as a component reads and writes them, by the thread's
 *  key. */
export const ThreadPlaces = UiAtom.family(placesAtom, { name: "ThreadPlaces" });

const RELEASED: PlaceNews = Object.freeze({ _tag: "Released" });
/** Shows what every place holds of the thread `id` names, a message's id naming its
 *  thread: a gesture that takes the user to it, or a route whose destination it holds;
 *  or what the places `places` name hold, as a primary reader shows its own. Each place
 *  that holds it draws the thread as it stands in the flush this starts (`decide`). */
export function showHeld(id: string, places?: readonly string[]) {
  const record = threadNamed(id, readAtom(threadStateAtom));
  if (record)
    documentRuntime.registry.set(
      placesAtom(threadKey(record)),
      places ? Object.freeze({ _tag: "Released", places }) : RELEASED,
    );
}

// A growth change can wait while it would move the reader's place.
const growthMovesReading = (nodes: readonly Element[]) =>
  readingIsContinuous() && nodes.some((node) => growthIsSeen(node));

const watchGrowth = (nodes: readonly Element[], show: () => void) =>
  whenNone(nodes, growthIsSeen, show);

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
 *  (readings/presentation.js, `stateAppliedAtom`); for the explicit-baseline form, whose
 *  caller already draws its baseline, until the page's state is ready, since a caller
 *  holding the log against what its tab kept, as the activity feed does, has its log
 *  with that state and would otherwise show its first reading whole. The owner reads
 *  again as the first answer applies (`HoldReading`, effect-widget.js), so the reading
 *  of that data becomes the baseline even where the source held still. Once ready,
 *  `decide` returns `current` when `released` is true, if there is no baseline yet
 *  (`UNSET` for implicit mode, explicit `null` for two-argument mode) or
 *  `moves(shown, current)` is false, if reading is interrupted, or if growth would
 *  leave the reader's place alone. Otherwise it returns the baseline and watches the
 *  region. When growth would no longer move what the reader sees, the reading calls
 *  `changed()` so the owner (`HoldReading`) admits the committed reading with
 *  `released: true`.
 *
 *  Disconnecting pauses its viewport watch and reconnecting resumes it. `dispose()` stops
 *  the watch and the connection subscription. */
export class HeldReading<T> {
  #region;
  #changed;
  readonly dispose;
  #shown: T | typeof UNSET = UNSET;
  #watch: { nodes: readonly Element[]; stop: (() => void) | null } | null = null;

  constructor(
    owner: Element,
    region: () => readonly Element[],
    changed: () => void,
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
    this.dispose = () => {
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
    this.#changed();
  };

  #stop() {
    this.#watch?.stop?.();
    this.#watch = null;
  }
}

export function createHeldReading<T>(
  owner: Element,
  region: () => readonly Element[],
  changed: () => void,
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
