/* Field reading, editors, and field-end presses for the floating panel
   (`panel.js`): what the panel's two comment boxes say and do, the page's own
   (`general`) and an open thread's reply, which its view draws in the field
   (panel-view.ts, records/comment-field.js), empty-field readings
   (`fieldReading`), field-end press offers (`pagePress`, `reopenPress`,
   `modeClose`), the selected words a press on the field comments on, the page's
   field as `c` and `g C` open it (`writeOnPage`), and whether the user goes on to the
   page's box or leaves a reply for no view as a draw takes the reply away
   (`leavesReply`). */
import { fieldEditor, inPanel, panelNodes, type PanelNodes } from "./panel-nodes.js";
import { isLocationWithin, focusDestination, onLocationChange } from "../dom/focus.js";
import { aboveKeyboardAtom } from "../dom/on-screen-keyboard.js";
import { heldInPress } from "../dom/press.js";
import { leavePanel, PanelNav } from "./panel-nav.js";
import { PanelBox } from "./box-motion.js";
import {
  Atom,
  AtomRegistry,
  Component,
  Effect,
  Mount,
  PubSub,
} from "/vendor/effect.js";
import { annotationsHiddenAtom } from "../annotations/annotation-layer.js";
import {
  commentOnWords,
  offeredWords,
  offersToFinger,
} from "../annotations/composing/page-selection.js";
import {
  longPressTarget,
  clearLongPressTarget,
} from "../annotations/composing/long-press.js";
import { hint } from "../records/field-frame.js";
import { holdsDraft, writesIn } from "../records/comment-field.js";
import { registerPageControl } from "../base/page-controls.js";
import { coarsePointer, pressIsKeyboardActivation } from "../base/pointer.js";
import { type AtomRead, createStateAtom, readAtom, until } from "../base/state-atom.js";
import {
  COMMENT_HINT,
  leafText,
  REOPEN_HINT,
  REPLY_HINT,
  voiceOf,
  voicedNodes,
  wordsText,
} from "../base/voice.js";
import { continuousAtom } from "../base/reading-continuity.js";
import { readCaret } from "../dom/focus-targets.js";
import { onUserInput } from "../dom/user-inputs.js";
import { advertisesKeys, quickShortcutsAtom } from "../dom/keyboard/bindings.js";
import { runsIf, sameAddress } from "../dom/keyboard/key-reading.js";
import { askKey } from "../dom/keyboard/key-scopes.js";
import { keyReading, modeSays } from "../dom/keyboard/shown-keys.js";
import { latestOffered, versionsAtom } from "../features/version-picker.js";
import {
  Versions,
  comparisonBaseAtom,
  comparisonChangesAtom,
} from "../features/version.js";
import { actionName } from "../shared/symbols.js";
import { isNews, quotedWords } from "../shared/thread-readings.js";
import { counted, excerptWords } from "../lib/text-format.js";
import { sectionsInView } from "../readings/reading-place.js";
import type { Hint } from "../records/field-frame.js";
import type { BoxPress } from "./field-readings.js";
import {
  atEnd,
  latestSavedPageDraft,
  loadDraft,
  noticeDraftKept,
  PAGE_DRAFT,
  replyContext,
  saveDraft,
} from "../records/drafts.js";
import { registerDraftHost, shownIn } from "../records/draft-editors.js";
import { sendMessage } from "../records/draft-delivery.js";
import { parkPageDraft } from "../records/draft-resume.js";
import { agentAtom, sendingAtom, unsentAtom } from "../state/semantic-state.js";
import { threadList, threadStateAtom } from "../records/thread/state.js";
import { PanelAct, PanelActs } from "./panel-events.js";
import { PanelStore } from "./panel-state.js";
import { panelStatus, statusEntryAtom } from "./page-status.js";
import { type RenderedThread, panelDrawnAtom } from "../records/thread/card.js";
import {
  datedWords,
  RESOLVED,
  threadLeading,
  WAITING_TO_SEND,
} from "../records/thread/workflow.js";
import { walkStops, type WalkStops } from "../records/walk-pips.js";
import { restingWalk, shownWalk, type WalkReading } from "../records/walk-position.js";
import { walkLeads, type Stop, type Walk } from "../records/walks.js";
import {
  errorFace,
  errorOver,
  errorsAtom,
  Errors,
  stayingError,
} from "../transport/errors.js";
import { reloadOwedAtom } from "../transport/server-client.js";
import {
  answeringStepAtom,
  type FieldPress,
  NOTICE_MS,
  Notifications,
  noticeReadingAtom,
  peekPress,
} from "../transport/notifications.js";
import { passingWords, readField, separated } from "./field-readings.js";
import { NEXT_QUESTION, QUESTION_WALK } from "./question-walk.js";
import { ThreadWalk } from "./thread-walk.js";
import { goToWords } from "./page-keys/go-to-state.js";
import { addressOf, leaveMode, pressesOf } from "./page-keys/touch-controls.js";
import { ledStatusNodes } from "./panel-helpers.js";
import { turns } from "../state/thread/model.js";
import { LATEST_VERSION_COMMAND, threadByKey, threadTitle } from "./panel-routes.js";
import { PageModes } from "../dom/page-modes.js";
import { ThreadActions } from "../records/thread/actions.js";
import { WritingResume } from "../records/app-services.js";
import { CommentBox, commentKeys } from "../annotations/composing/box.js";
import { targetCommentHint } from "../annotations/composing/comment-destination.js";

// The page's box among the field's, and its name where no selection is offered.
const PAGE_BOX = ".lf-fp-box";
const PAGE_FIELD_NAME = "Comment on the page";
// What a reload a new Leaf owes says while it waits for the user.
const LEAF_UPDATED = "Leaf updated";

// The page's box while it stands in the field, from its mount until it goes
// (panel-view.js, `fieldBox`), which Resume writing waits on (`present`).
const pageBox = createStateAtom<HTMLElement | null>(null);
export const MountPageComposer = Mount.make(
  "FloatingPanel.pageBox",
  { beforeCommit: true },
  (box: HTMLElement) =>
    Effect.acquireUseRelease(
      Effect.sync(() => pageBox.set(box)),
      () => Effect.never,
      () =>
        Effect.sync(() => {
          if (pageBox.peek() === box) pageBox.set(null);
        }),
    ).pipe(Effect.as(Component.noop)),
);

const REOPEN_THREAD: FieldPress = {
  action: "reopen",
  command: "thread.resolution.reopen",
};

// The keys that would make the press's command from current focus, read through `get`
// from the keyboard's reading (page-keys/touch-controls.ts, `pressesOf`). Keycap
// visibility follows `advertisesKeys` separately in `CommentField` (records/comment-field.ts).
const commandOf = ({ command }: FieldPress, get: AtomRead) =>
  typeof command === "function" ? command(get) : command;
const pressKeys = (press: FieldPress, get: AtomRead) => {
  const command = commandOf(press, get);
  return command === null ? [] : pressesOf(get, command);
};
// Whether a press acts now: it does its own work, or its command can run from where the
// user is (`addressOf`), which it can't in a mode that holds the page, or once an Undo's
// gesture is no longer the newest.
const pressActs = (press: FieldPress, get: AtomRead) => {
  const command = commandOf(press, get);
  return Boolean(press.run) || (command !== null && addressOf(get, command) !== null);
};
// Whether a notice's press acts now. A Resolve offers its walk's press before its
// landing, so the press acts only while that walk would take the user anywhere
// (records/walks.ts, `walkLeads`): not once the Resolve has moved them on to the last
// stop.
const noticeActs = (
  press: FieldPress,
  get: AtomRead,
  threadWalk?: Omit<Walk<Stop>, "arrive">,
) => {
  const command = commandOf(press, get);
  const walks: readonly Omit<Walk<Stop>, "arrive">[] = threadWalk
    ? [threadWalk, QUESTION_WALK]
    : [QUESTION_WALK];
  const walk = walks.find((one) => one.press?.command === command);
  return pressActs(press, get) && (!walk || walkLeads(walk, get));
};
// Make the command `id`'s press, as its key would, wherever the caret stands.
const pressCommand = (id: string | null, binding: string | null = null) => {
  const at = id && addressOf(readAtom, id);
  if (at) askKey(at, binding);
};

// Shows `comment.create`'s `c` where `c` runs, and `comment.page`'s own `g C` where only
// that does, as while a mode locks the field (menu.ts, `controlRow`).
registerPageControl({
  key: "command:comment.page",
  command: "comment.page",
  label: PAGE_FIELD_NAME,
  keysOf: "comment.create",
  offered: (get) => addressOf(get, "comment.page") !== null,
  press: (_held, binding = null) => pressCommand("comment.page", binding),
});

// A notice's press, a walk's press, or a page's own (`pagePress`) stands at the field's
// end as `pressReading` reads it through `get` (panel/field-readings.ts, `end`;
// records/comment-field.js, `enters`): its action's word, its keys (`pressKeys`),
// optional tone, and what it does (its own `run`, else the command it names). Null while
// it wouldn't act (`pressActs`).
export const pressReading = (
  press: FieldPress,
  get: AtomRead = readAtom,
): (BoxPress & { run: () => unknown }) | null =>
  pressActs(press, get)
    ? {
        word: actionName(press.action),
        keys: pressKeys(press, get),
        run: press.run ?? (() => pressCommand(commandOf(press, readAtom))),
        ...(press.tone ? { tone: press.tone } : {}),
      }
    : null;

const isPress = (end: FieldReading["end"]): end is BoxPress =>
  end !== null && typeof end !== "string";
const NO_STANDING: ReadonlySet<string> = new Set();
// The facts the user watches happen on the page beside the folded icon, which its peek
// would cover the page to repeat (transport/notifications.js, `about`): a thread closes
// or opens again where they pressed it, an edit goes, or stays marked on its message,
// and what a control's own Undo took back changes beside it. A page update flashes the
// blocks it changed while the icon sways. Where those blocks are out of view the
// sway is the only sign, and "Page updated" would add neither where the change is nor
// anything to press.
const SHOWN_FOLDED: ReadonlySet<string> = new Set([
  "resolution",
  "edit",
  "undo",
  "update",
]);

// The walk the panel shows (records/walk-position.js, `shownWalk`) where it applies in
// the current mode, or null where a mode other than the one the walk began in holds the
// page.
function activeWalk(
  get: AtomRead,
  read: (get: AtomRead) => ReturnType<typeof shownWalk> | WalkReading = shownWalk,
) {
  const walk = read(get);
  if (!walk) return null;
  const mode = keyReading(get).reading.mode?.exit.command ?? null;
  return !mode || walk.mode === mode ? walk : null;
}

// Change pips and Next change belong to the open comparison even between walks.
// Only a step can supply the folded icon's peek.
export const fieldWalk = (get: AtomRead, read?: Parameters<typeof activeWalk>[1]) =>
  activeWalk(get, read) ?? restingWalk(get);
// The field's words that follow where the user is wait for a press to end.
const shownWalkAtom = heldInPress(Atom.make((get) => fieldWalk(get)));
const targetHintAtom = heldInPress(Atom.make(targetCommentHint));

// A notice or the Go-to filter while its sequence waits for a key.
// `says` holds the facts the surface already shows, so a notice about one of them is left
// out: the page field's words say each fact `standing` does (`STANDING`), the page beside
// the folded icon shows others (`SHOWN_FOLDED`), and a thread's field says none. A field's
// end may offer the notice's press (`noticeActs`), which those words don't say, on touch
// as on desktop, so the notice then shows. A notice stands past its time (`held`) to keep
// its press under the user's hand, so not where there is none: on the icon's peek, which
// draws no press beside its words (`pressless`), where those words make none
// (`peekPress`), or once the press no longer acts (`noticeActs`). A walk over its list
// says its place alone.
function passingFacts(
  says: ReadonlySet<string>,
  get: AtomRead,
  {
    pressless = false,
    threadWalk,
  }: {
    pressless?: boolean;
    threadWalk?: Omit<Walk<Stop>, "arrive"> | undefined;
  } = {},
) {
  const notice = get(noticeReadingAtom);
  const goTo = goToWords(get);
  const acts = notice.press !== null && noticeActs(notice.press, get, threadWalk);
  const offers = !pressless && acts;
  const said = notice.about !== null && !offers && says.has(notice.about);
  const keeps = pressless ? peekPress(notice) : notice.press === null || acts;
  const over = notice.held && !keeps;
  return {
    notice: notice.visible && !said && !over ? notice : null,
    goTo,
  };
}

// Only the folded icon needs words for a walk, and only while the walk has a stop left.
// The open field has the strip.
export function passing(
  get: AtomRead = readAtom,
  threadWalk?: Omit<Walk<Stop>, "arrive">,
) {
  const walk = get(answeringStepAtom) ? activeWalk(get) : null;
  return (
    passingWords(passingFacts(SHOWN_FOLDED, get, { pressless: true, threadWalk })) ??
    (walk?.total ? walk.text : null)
  );
}

// What a field says (field-readings.js, `readField`), with the walk's pips the page's
// field draws before it (`fieldReading`), and what a press on a notice's words, or on the
// name of what a finger held, does (`opens`).
type FieldReading = ReturnType<typeof readField> & {
  readonly pips: WalkStops | null;
  readonly opens: (() => unknown) | null;
};

const ABSENT: FieldReading = Object.freeze({
  says: "absent",
  words: [],
  lead: [],
  end: "",
  offers: false,
  pips: null,
  opens: null,
});

// What the focused field says: the word it says at rest, as every comment box does
// with the caret in, which the user chose over naming where the words go, which a box
// beside its target or in its card repeats and cuts short. A reply to a resolved thread
// still says that it reopens it (events.md), since the Resolved that says so at rest
// goes with the caret.
const whereTo = (thread: { resolved: unknown } | null) =>
  leafText(!thread ? COMMENT_HINT : thread.resolved ? REOPEN_HINT : REPLY_HINT);

export const createField = Effect.fnUntraced(function* (
  // The thread a page comment starts, shown in the panel (threads.js).
  showThread: (key: string) => unknown,
) {
  const panel = yield* PanelStore;
  const nav = yield* PanelNav;
  const box = yield* PanelBox;
  const panelActs = yield* PanelActs;
  const errors = yield* Errors;
  const notifications = yield* Notifications;
  const threadWalk = yield* ThreadWalk;
  const registry = yield* AtomRegistry.AtomRegistry;
  const read: AtomRead = (atom) => registry.get(atom);
  const comment = yield* CommentBox;
  const modes = yield* PageModes;
  const { threadActions } = yield* ThreadActions;
  const { resumeDraft } = yield* WritingResume;
  const versions = yield* Versions;
  // Whether the user can see what the field reads (`reading`): it holds no words, the
  // panel stands unfolded, and neither a search nor the seated comment box, which an open
  // view keeps out (floating-panel.css, `.lf-fp-response`), has its place. What the field
  // doesn't say is said elsewhere: an error by the icon's dot, and a staying error, a
  // status that asks the user to act or a waiting page by the peek (panel.ts, `peekProps`).
  const shows = (get: AtomRead) => {
    const { folded, response } = panel.row(get);
    const seated = response && !panel.top(get);
    return !(folded || seated || panel.search(get) || panel.hasFieldDraft(get));
  };

  // The errors the field can say now, newest first (transport/errors.js): about
  // nothing, not yet edited past, while the user can see the field's own words. An error
  // about the editor covers it instead, as at any box (records/comment-field.js). A
  // staying error leaves the field to a thread's reply and to the caret, for the peek. The
  // editor is the one this paint stands in the field, whether or not it stands there yet:
  // the paint that closes a thread's view reads before it moves the page's editor in, and
  // read from the DOM, the error would go unsaid for that paint, and the icon's dot would
  // be set and cleared in one task.
  function sayable(get: AtomRead = read) {
    if (!shows(get)) return [];
    const taken = Boolean(panel.top(get)?.thread) || writesIn(get, PAGE_DRAFT);
    return get(errorsAtom).filter(
      (error) =>
        !error.passed &&
        !(error.stays && taken) &&
        error.subject === null &&
        (error.draft === null || !shownIn(error.draft, get)),
    );
  }

  // The newest error the field can say, which it says where nothing newer claims it
  // (field-readings.js, "error").
  const fieldError = (get: AtomRead = read) => sayable(get)[0] ?? null;

  // Where the user stands on the page, which leads the page field's words for as long
  // as it holds (field-readings.js, `lead`), each fact with its
  // words in the order they are said (`STATUS_PREFIX_PARTS`): that something they did
  // waits to send (state/semantic-state.js, `unsentAtom`), that a Leaf update waits to
  // reload the page (transport/server-client.js, `reloadOwedAtom`), the newer revision
  // ready on the live page, or the revision a pinned page shows where it is older than the
  // latest (features/version-picker.js, `ready`, `shownBehind`), how many
  // changes the page marks since the version it compares with (features/version.js),
  // whose bars say only that a block changed, and that the user hid the annotation
  // layer (`g H`, annotations/annotation-layer.js), which a reload keeps, or a page
  // whose marks are hidden would read as one with none. What passes on the page field
  // leaves to these words the facts they say (`STANDING`, `passingFacts`). They stand
  // in the field's words, so the field's width never follows them, and the status
  // changing after them leaves them where they stand. The field's readings put a
  // separator after each part that something follows, in the part's own speaker's face,
  // so words all Leaf's keep the native placeholder (field-readings.js, `separated`;
  // `fieldHint`). A mode is named in the row's mode chip (`modeName`).
  const STATUS_PREFIX_PARTS: readonly [
    string,
    (get: AtomRead) => ReturnType<typeof leafText> | null,
  ][] = [
    ["unsent", (get) => (get(unsentAtom) ? WAITING_TO_SEND : null)],
    ["reload", (get) => (get(reloadOwedAtom) ? leafText(LEAF_UPDATED) : null)],
    [
      "version",
      (get) => {
        const { ready, shown } = get(versionsAtom).latest;
        const said = ready ?? shown;
        return said === null ? null : leafText(said);
      },
    ],
    [
      "comparison",
      (get) => {
        const base = get(comparisonBaseAtom);
        return base
          ? leafText(
              `${counted(get(comparisonChangesAtom).length, "change")} since ${base.name}`,
            )
          : null;
      },
    ],
    [
      "annotations",
      (get) => (get(annotationsHiddenAtom) ? leafText("Annotations hidden") : null),
    ],
  ];
  const STANDING = new Set(STATUS_PREFIX_PARTS.map(([about]) => about));
  // The newer page that waits for the user, in the words that say it is ready, or null: a
  // reload a new Leaf owes, or a revision held while they work. The field then says it and
  // offers Open latest, and the agent's status, which beside it would read as news of that
  // page, waits until the user has taken it.
  const pageWaits = (get: AtomRead) =>
    get(reloadOwedAtom) ? LEAF_UPDATED : get(versionsAtom).latest.ready;
  // The page that waits while the field doesn't lead with it (`standing`), once that has
  // lasted `NOTICE_MS`.
  const lasting = (unsaid: (get: AtomRead) => boolean) => {
    const unsaidAtom = Atom.make(unsaid);
    return Atom.make((get): boolean => {
      if (!get(unsaidAtom)) return false;
      const timer = setTimeout(() => get.setSelf(true), NOTICE_MS);
      get.addFinalizer(() => clearTimeout(timer));
      return false;
    });
  };
  const readyShownAtom = lasting(
    (get) => pageWaits(get) !== null && !(shows(get) && get(reading).lead.length),
  );
  const readyUnsaid = (get: AtomRead) =>
    panel.row(get).folded || get(readyShownAtom) ? pageWaits(get) : null;
  // Whether the agent's status has asked the user to act for `NOTICE_MS` (state/
  // status-copy.ts, `asks`), which lets a lost connection come back first. From then on
  // the peek says it whole, at every width, while the page's field offers Comment…
  // (`fieldReading`): for as long as it names a call that only the user's answer moves on
  // (`needsAnswer`), and otherwise while it is new, after which the field says it again. A
  // finger has no tooltip to ask the icon by, so its press on the icon, which opens
  // Threads, has the peek say the status while Threads stands. “No agent” names nothing to
  // do and always fits, so the field keeps it, and the peek says it only where the field
  // can't and no view stands open, whose threads say it of themselves. An updated Leaf's
  // server answers nothing this page reads, which the status takes for a page offline, so
  // while the reload it needs is owed the peek offers that instead.
  const statusStandsAtom = lasting(
    (get) => panelStatus(get).asks && !get(reloadOwedAtom),
  );
  const nobodyAsks = (get: AtomRead) =>
    get(statusEntryAtom).status.kind === "unclaimed";
  // The peek covers the page, so words that pass stand in it only while they are news: for
  // `NOTICE_MS` after they change, after the user sends something, and after they come
  // back to the page. Folding the panel or covering the field makes them no newer. The
  // time runs only while the peek can be seen, and the peek never goes from under a
  // pointer or focus on its press. What stands after that the icon marks (icon-press.ts,
  // `marks`).
  const peekUsed = () =>
    panelNodes()?.host.querySelector(".lf-fp-peek:is(:hover, :focus-within)") != null;
  const whileNew = (words: (get: AtomRead) => unknown) => {
    const newsAtom = Atom.make((get) => {
      const said = words(get);
      return said && `${said} ${get(sendingAtom).length > 0}`;
    });
    return Atom.make((get): boolean => {
      if (!get(newsAtom)) return false;
      if (!get(continuousAtom) || get(aboveKeyboardAtom)) return true;
      let timer: ReturnType<typeof setTimeout>;
      const pass = () => {
        timer = setTimeout(() => (peekUsed() ? pass() : get.setSelf(false)), NOTICE_MS);
      };
      pass();
      get.addFinalizer(() => clearTimeout(timer));
      return true;
    });
  };
  const statusNewAtom = whileNew(
    (get) => get(statusStandsAtom) && panelStatus(get).summary,
  );
  const peekStays = (get: AtomRead) =>
    panelStatus(get).needsAnswer ||
    (coarsePointer.matches && panel.shows("threads", get) && !nobodyAsks(get));
  const peekKeepsStatus = (get: AtomRead) =>
    get(statusStandsAtom) &&
    (peekStays(get) || (!nobodyAsks(get) && get(statusNewAtom)));
  const fieldSaysStatus = (get: AtomRead) =>
    !peekKeepsStatus(get) &&
    shows(get) &&
    !panel.top(get)?.thread &&
    pageWaits(get) === null &&
    ["status", "notice", "selection"].includes(get(reading).says);
  // What says the status in the peek's place while it stands open: Leaf's menu, or a
  // thread whose own word is all that Leaf says in the status.
  const viewSaysStatus = (get: AtomRead) => {
    if (panel.shows("menu", get)) return true;
    const thread = panel.thread(get);
    const word = thread && threadLeading(thread, get(agentAtom))?.word;
    const said = panelStatus(get).summaryParts[0];
    return Boolean(word && said && wordsText(said) === wordsText(word));
  };
  // What the user did that waits to send leads it at once, where the user can't see the
  // page field's words and no message of the open thread says so, as none does for a
  // reaction.
  const unsaidStatus = (get: AtomRead) => {
    const thread = panel.thread(get);
    const sending = new Set(
      thread?.workflows.flatMap(({ unsent, message }) => (unsent ? [message] : [])),
    );
    const rest =
      get(statusStandsAtom) && !viewSaysStatus(get) && !fieldSaysStatus(get)
        ? panelStatus(get).summaryParts
        : [];
    const unsent =
      get(unsentAtom) &&
      !(shows(get) && !panel.top(get)?.thread) &&
      !(thread && turns(thread).some(({ id }) => sending.has(id)));
    const lead = unsent ? separated([WAITING_TO_SEND], rest.length > 0) : [];
    return lead.length || rest.length ? { lead, rest } : null;
  };
  // A staying error whenever the empty field isn't already showing it (panel.ts,
  // `peekProps`).
  function unsaidError(get: AtomRead) {
    const error = stayingError(get);
    if (!error || get(said)?.id === error.id) return null;
    return {
      id: error.id,
      words: error.message,
      action: error.press?.stands(get) ? error.press.action : null,
    };
  }
  // What stands that the field doesn't say.
  function unsaid(get: AtomRead) {
    const error = unsaidError(get);
    if (error) return { kind: "error" as const, ...error };
    const status = unsaidStatus(get);
    if (status) return { kind: "status" as const, ...status };
    const ready = readyUnsaid(get);
    return ready ? { kind: "ready" as const, words: ready } : null;
  }
  const unsentNewAtom = whileNew((get) => get(unsentAtom));
  const errorNewAtom = whileNew((get) => unsaidError(get)?.id);
  const readyNewAtom = whileNew(readyUnsaid);
  // What the peek says of it now. Each word's time is read first, so it runs while the
  // field says the word too.
  function peekSays(get: AtomRead) {
    const [errorNew, statusNew, unsentNew, readyNew] = [
      get(errorNewAtom),
      get(statusNewAtom),
      get(unsentNewAtom),
      get(readyNewAtom),
    ];
    const error = unsaidError(get);
    if (error && errorNew) return { kind: "error" as const, ...error };
    const status = unsaidStatus(get);
    const passes = statusNew && !(nobodyAsks(get) && panel.top(get));
    const rest = status && (peekStays(get) || passes) ? status.rest : [];
    const lead =
      status?.lead.length && (unsentNew || rest.length)
        ? separated([WAITING_TO_SEND], rest.length > 0)
        : [];
    if (lead.length || rest.length) return { kind: "status" as const, lead, rest };
    const ready = readyUnsaid(get);
    return ready && readyNew ? { kind: "ready" as const, words: ready } : null;
  }
  function standing(get: AtomRead) {
    return STATUS_PREFIX_PARTS.map(([, words]) => words(get)).filter(
      (part) => part !== null,
    );
  }

  // The way out of the mode the user is in, as the field's end offers it while the
  // mode stands, on the page and in a thread (field-readings.js, `still`): Close, a
  // press that ends the mode at once, as the ✕ beside its name does
  // (page-keys/touch-controls.js), with `esc`, the key that leaves it. It stands only
  // while Escape takes the mode off now, as the keyboard reads it (`closes`): its step
  // is the mode's way out. Where something stands over the mode, such as a thread
  // opened inside it or a widget's comment box in Design mode, Escape closes that first,
  // so Close leaves the end. A finger, shown no keys, has the ✕ as its way out, so Close
  // stands only where the page shows keys. It reads the mode from the keyboard's
  // reading, as `fieldExit` does.
  function modeClose(get: AtomRead): BoxPress | null {
    const { closes, mode } = keyReading(get).reading;
    if (!mode || !closes || !sameAddress(closes, mode.exit) || !advertisesKeys(get))
      return null;
    return {
      word: actionName("close"),
      keys: ["Escape"],
      run: leaveMode,
      hint: true,
    };
  }

  // Open latest, which the field's end offers while the page shows an older revision
  // than the latest, as its words say first (`standing`), when no other press is
  // offered there (`pagePress`). Its verb and its keys say it acts, as every other
  // press at the field's end says its key: "Latest" alone, in the dim face of the
  // field's words, read as a status. It names Versions' own `l`
  // (`panel-view.ts`), which opens the live page as the press does, where a version's digit
  // there opens that version pinned. The menu's row that opens the latest offers it too.
  // It takes a reload the page owes for a Leaf that served it anew too, which waits while
  // the user types (features/version.js, `showLatest`).
  const OPEN_LATEST: FieldPress = {
    action: "open-latest",
    command: LATEST_VERSION_COMMAND,
    // The press puts nothing away: the thread opening outlives a revision, and a reload
    // carries the words being written (records/history.js, `beginArrival`).
    run: versions.showLatest,
  };

  // The forward action for the same walk as the pips.
  function walkPress(get: AtomRead, walk: WalkReading | null): BoxPress | null {
    if (walk?.press && walk.total > 1) return pressReading(walk.press, get);
    return null;
  }

  // The page's own press at the field's end: Open latest while a newer page waits
  // (`pageWaits`) or the page shows an older revision, else Next question while
  // Questions' walk would take the user anywhere, else Next thread while a thread is news,
  // as the icon's dot says, and its walk would, or null where Comment… [c] stands
  // (`pageOffer`; panel/field-readings.ts). It comes and goes with the server's reading
  // and with where the user stands, so while the pointer rests on the panel the field's
  // end keeps what it showed, and takes the change at the user's next input, when focus
  // moves, or once the pointer leaves: a press arriving there would stand where the user
  // another (browser/AGENTS.md, "The page holds still under the user's aim"). A notice's
  // press holds itself, and only under a pointer resting on it
  // (transport/notifications.js, `showNotice`).
  const pageOfferAtom = heldInPress(
    Atom.make((get): FieldPress | null =>
      get(reloadOwedAtom) || latestOffered(get(versionsAtom))
        ? OPEN_LATEST
        : walkLeads(QUESTION_WALK, get)
          ? NEXT_QUESTION
          : threadList(get).some(isNews) && walkLeads(threadWalk, get)
            ? threadWalk.press
            : null,
    ),
  );
  const heldOfferAtom = Atom.make((get): FieldPress | null => {
    if (!get(box.boxPointedAtom)) return get(pageOfferAtom);
    let shown: FieldPress | null = get.once(pageOfferAtom);
    let open = false;
    const accept = (next: FieldPress | null) => {
      if (next === shown) return;
      shown = next;
      Atom.batch(() => get.setSelf(next));
    };
    const yieldHold = () => {
      open = true;
      accept(get.once(pageOfferAtom));
      queueMicrotask(() => {
        open = false;
      });
    };
    const stopInput = onUserInput((event) => {
      if (event.type !== "pointerdown") yieldHold();
    });
    const stopFocus = onLocationChange(() => yieldHold());
    get.subscribe(pageOfferAtom, (next) => {
      if (open) accept(next);
    });
    // Bubble phase so clicking a held press runs the displayed action before yielding.
    window.addEventListener("click", yieldHold, { passive: true });
    get.addFinalizer(() => {
      stopInput();
      stopFocus();
      window.removeEventListener("click", yieldHold);
    });
    return shown;
  });

  // A quiet hint press naming the target `c` acts on when no box already stands there
  // (annotations/composing/comment-destination.js, `targetCommentHint`): clicking it
  // opens the comment box on that target without moving focus off it first
  // (records/comment-field.js, `StandsWhereTheUserIs`).
  const targetCommentPress = (get: AtomRead): BoxPress | null => {
    const word = get(targetHintAtom);
    const keys = commentKeys(get);
    if (!word || !keys.length) return null;
    return {
      word,
      keys,
      run: () => pressCommand("comment.create"),
      hint: true,
    };
  };

  // Reopen (`R`) at a resolved thread's field end: carries its key only while focus
  // stands in the panel, keeping a resolved margin card elsewhere from claiming `R`. The panel's view presses
  // it as it presses its head line's Reopen (panel-view.ts, `PressedReopen`).
  const reopenPress = (get: AtomRead): BoxPress => ({
    word: actionName(REOPEN_THREAD.action),
    keys: inPanel(get) ? pressKeys(REOPEN_THREAD, get) : [],
    reopens: true,
  });

  // What the empty field says and what its end offers, as field-readings.js orders the
  // readings, from the moment's facts for the field asked about: the page's (`key`
  // null) or an open thread's reply box. `drawn` is the thread as its view draws it,
  // which the reply box's words read (`face`).
  function fieldReading(
    key: string | null,
    drawn: RenderedThread | null = null,
    get: AtomRead = read,
  ): FieldReading {
    const thread = key ? threadByKey(key, get(threadStateAtom)) : null;
    // A retained field can repaint between a thread leaving the reading and its route
    // being retired. Its native row survives that interval, not its turn.
    if (key && !thread) return ABSENT;
    const page = !key;
    const { notice, goTo } = passingFacts(page ? STANDING : NO_STANDING, get, {
      threadWalk,
    });
    // The walk's pips lead both fields (the page's and an open thread's reply) for as
    // long as a walk applies in the current mode (records/walk-pips.js,
    // `walkStops`), before whatever the field says at rest, so they keep their place at
    // the field's start while the user steps and while notices, errors, or selected words
    // pass. They stand in for the walk's position in words, which the user found they
    // made redundant, so the field goes on saying what it would without the walk. A stop
    // that joins or leaves on its own slides the words after them a pip's width, which
    // the user chose over pips after the words, where they would jump at each step as the
    // words before them changed length (`BoxHint`, records/field-frame.js).
    const walk = get(shownWalkAtom);
    const pips = walk ? walkStops(walk) : null;
    const fault = fieldError(get);
    // An error about a draft the field says only while no box on screen holds the draft
    // (`sayable`), with what it adds there.
    const error = fault && errorFace(fault, fault.draft !== null);
    const offers = page || !holdsDraft(get, replyContext(key));
    const picked = offers && (page || offersToFinger(get)) ? get(offeredWords) : null;
    const held = offers && !picked ? get(longPressTarget) : null;
    const pageOffer = page ? get(heldOfferAtom) : null;
    const noticed =
      notice?.press && noticeActs(notice.press, get, threadWalk)
        ? pressReading(notice.press, get)
        : null;
    const reading = readField({
      thread: !page,
      keys: advertisesKeys(get) && get(quickShortcutsAtom),
      // While a search holds the field, no box takes the keys.
      writing:
        !panel.search(get) && writesIn(get, key ? replyContext(key) : PAGE_DRAFT),
      error: error && {
        message: error.message,
        press: error.press?.stands(get) ? pressReading(error.press, get) : null,
      },
      selected: picked
        ? `“${excerptWords(quotedWords(picked), 60)}”`
        : (held?.label ?? null),
      notice: notice && {
        message: notice.message,
        press: noticed && { ...noticed, notice: true },
        owned: notice.press !== null || notice.opens !== null,
        news: notice.news,
      },
      goTo,
      still: modeSays(get) !== null,
      standing: () => (page ? standing(get) : []),
      destination: () => whereTo(drawn ?? thread),
      status: () =>
        pageWaits(get)
          ? []
          : peekKeepsStatus(get)
            ? null
            : panelStatus(get).summaryParts,
      close: () => modeClose(get),
      walkPress: () => walkPress(get, walk),
      pagePress: () => (pageOffer ? pressReading(pageOffer, get) : null),
      commentPress: () => targetCommentPress(get),
      threadPress: () =>
        thread && (drawn ?? thread).resolved ? reopenPress(get) : null,
    });
    const commentOnHeld = () => {
      clearLongPressTarget();
      if (held) comment.commentOn(held);
    };
    return { ...reading, pips, opens: held ? commentOnHeld : (notice?.opens ?? null) };
  }

  // What stands before an open thread's reply while the field says its turn, beside the
  // icon (records/comment-field.js, `hintLead`): the thread's word, as Threads says it.
  // Walk pips stand in `slot="start"` via `fieldReading`'s `pips`, including while a
  // notice or error passes. The agent's own line, an own task's title or a start's, stays
  // in the thread, where the working message says it. A notice or the Go-to word, which
  // pass in a moment, take the turn's place. The thread's word is the one its view draws
  // (`drawn`), held news included, as its Resolve says it. The mode the user is in
  // stands in the mode chip, beside its ✕ (`panelProps`, drawn by `FloatingPanelView`).
  function replyTurn(
    drawn: RenderedThread,
    reading: FieldReading,
    get: AtomRead,
  ): Hint | null {
    if (reading.says !== "turn") return null;
    // A walk gone on to the page, leaving the thread's view open above the stop it
    // reached (`clearFor`), names that stop alone: the user is at it now, not at this
    // thread's turn.
    if (reading.pips && !inPanel(get)) return null;
    const settled = drawn.resolvedBy ? leafText(drawn.resolvedBy) : RESOLVED;
    const word = drawn.resolved
      ? settled
      : drawn.leading && datedWords(drawn.leading.word, drawn.leading.since);
    // The peek says it with the call it names.
    const inPeek = peekSays(get);
    if (
      word &&
      inPeek?.kind === "status" &&
      wordsText(inPeek.rest).startsWith(wordsText(word))
    )
      return null;
    return word ? hint(voicedNodes, word) : null;
  }

  // A field's empty words (records/comment-field.js, `hint`), and the
  // marks on its editor of whose reading they are, so the face the theme gives that
  // reading changes in the same draw as the words (floating-panel.css). Words all one
  // speaker says, such as an error or Leaf's own state, mark the editor with that
  // voice, which its placeholder's part wears whole (`voiceOf`).
  function marks({ says, words, offers }: FieldReading): Record<string, string> {
    const voice = voiceOf(words);
    return {
      "data-lf-says": says,
      ...(voice && { "data-lf-voice": voice }),
      ...(offers && { "data-lf-offers": "" }),
    };
  }

  // The empty words drawn as parts in the editor's light tree, in their speakers'
  // faces, where the status's exposure registers the agent's sentence (`statusNodes`)
  // and the field's `title` reads which words the field cuts (`cuts`), neither of which
  // reaches the native placeholder inside the editor's closed tree: the status, with
  // where the user stands drawn apart before it, so the ink a status that asks wears
  // stays the status's (floating-panel.css). The editor draws them from their data
  // (`ledStatusNodes`). Null, for no words, leaves the native placeholder.
  function fieldHint({ says, words, lead }: FieldReading): Hint | null {
    if (!wordsText(words)) return null;
    const parts = [words].flat();
    const leadParts = says === "status" ? lead : [];
    return hint(ledStatusNodes, {
      lead: leadParts,
      rest: parts.slice(leadParts.length),
    });
  }

  // The field under the view standing now: the page's box, or the open thread's reply,
  // whose thread reads as its view draws it, held news included (records/thread/card.js,
  // `panelDrawnAtom`), and null where the thread is gone. The two never stand together,
  // so one reading says what either does (panel-view.ts, `fieldBox`).
  const drawnAtom = Atom.make((get) => {
    const thread = panel.thread(get);
    return thread && get(panelDrawnAtom(thread.id));
  });
  const reading = Atom.make((get) =>
    fieldReading(panel.top(get)?.thread ?? null, get(drawnAtom), get),
  );
  // The error the field says, if it says one.
  const said = Atom.make((get) =>
    get(reading).says === "error" ? fieldError(get) : null,
  );
  function face(get: AtomRead) {
    const now = get(reading);
    const key = panel.top(get)?.thread ?? null;
    const drawn = get(drawnAtom);
    const closed = modeSays(get) !== null;
    return {
      thread: key,
      threadId: panel.thread(get)?.id ?? null,
      says: {
        label:
          now.says === "selection"
            ? "Comment on the selection"
            : key
              ? `Reply to ${threadTitle(key, get(threadStateAtom))}`
              : PAGE_FIELD_NAME,
        hint: wordsText(now.words),
        hintParts: fieldHint(now),
        enters: now.end,
        pips: now.pips,
        closed,
        marks: {
          ...marks(now),
          ...(!key && { "data-lf-command": "comment.page" }),
        },
      },
      hintLead: drawn && replyTurn(drawn, now, get),
      // Whether the press at the field's end is the thread's Reopen, which the view
      // presses as the head line's (`PressedReopen`).
      reopens: isPress(now.end) && "reopens" in now.end,
      // Mod+Shift+s on the page's box: what it does now, and whether it would.
      saves: {
        title: holdsDraft(get, PAGE_DRAFT) ? "save draft" : "restore draft",
        does: runsIf(!closed),
      },
    };
  }

  // A page comment starts a thread under its attempt-derived id, which the panel
  // opens, its reply in the same field, and the send lands the user on its view, as
  // every send leaves its box for its thread (records/thread/landing.js, `landSent`). A
  // page comment has no passage, so it records the sections on screen as the user sends
  // it (readings/reading-place.js, `sectionsInView`).
  function sendPage(raw: string, lands: boolean) {
    const viewing = sectionsInView();
    const from = panel.peek().opening;
    const handle = sendMessage(
      PAGE_DRAFT,
      () => loadDraft(PAGE_DRAFT)?.text === raw,
      (attempt) =>
        threadActions.create({
          attempt,
          text: raw,
          ...(viewing.length && { viewing }),
        })?.delivery,
      // A refusal takes back the thread the send drew, which the server never held, and
      // its view closes with it (panel-state.js, `createPanelStore`); the words go back
      // to the page's draft. Unless the user has opened another view since, the field
      // stands for the page again holding them, and the user who has done nothing since
      // in it (records/draft-delivery.js, `sendMessage`).
      () => {
        const top = panel.top();
        if (top && top.thread !== handle?.id) return;
        nav.clearPanelRow();
        focusPageField();
      },
    );
    if (!handle || !lands) return;
    box.sendShows(handle.id, from);
    showThread(handle.id);
  }
  // Mod+Shift+s puts the page's words away as a saved draft, or brings the latest saved
  // one back into an empty box; on words an error covers, it only lifts the cover.
  function savePage() {
    if (errorOver(read, PAGE_DRAFT)) {
      errors.passErrorsAt(PAGE_DRAFT);
      return;
    }
    if (loadDraft(PAGE_DRAFT)?.text.trim()) {
      const parked = parkPageDraft(readCaret(fieldEditor(PAGE_BOX)));
      if (!parked) return;
      noticeDraftKept(parked, notifications);
      leavePanel(read);
      return;
    }
    const saved = latestSavedPageDraft();
    if (!saved) {
      notifications.notice("No saved page comment");
      return;
    }
    void resumeDraft(saved, { travel: false });
  }

  // A press on the page's editor while words stand selected on the page comments on
  // them, as its placeholder says, rather than writing on the page (`offeredWords`), and
  // one on a notice's words does what they offer (`opens`).
  // The words are the ones the field quotes as the press begins, so the press does what
  // the field says. The press's mousedown is cancelled, so the editor never takes
  // focus and the page's selection stands until the comment takes it. The comment opens
  // on the press's click, by when a box standing open on the page has gone with the
  // press away from it (annotations/composing/page-selection.js). The click is the one
  // ending every browser gives a press: Safari on iOS 27 can hold a finger's `pointerup`
  // back until the next finger lands, and then calls that one no primary pointer, so the
  // field asks neither. A Tab through the row, or the runtime putting the caret there,
  // writes on the page. A press let go elsewhere or taken for a scroll has no click here:
  // the next one quotes afresh, and a click no press began, as an assistive tool sends,
  // takes no words from it.
  let taken: (() => unknown) | null = null;
  // The field's editor, or the one in its part `seat`, where a press landed in it and on
  // no control it holds.
  const pressedEditor = (event: Event, seat = "") => {
    const input = fieldEditor(seat);
    if (!input || !event.composedPath().includes(input)) return null;
    const target = event.target;
    return target instanceof Element &&
      target.closest(".lf-stop-press, .lf-compose-press")
      ? null
      : input;
  };
  // The field's work while the panel's box stands (panel.js, `bind`), which
  // goes with the box: its presses and edits, and Resume writing's way to the page's box.
  // Resume writing (`g i`) comes back to the page's words here, in the panel, whose box
  // the panel's view stands once it opens for the page, and waits for the box to stand
  // (`pageBox`). Words a refusal gives back while a thread's view holds the field
  // wait there unshown, so only the box drawn holds them (records/draft-delivery.js,
  // `boxed`).
  function bind({ host, field }: PanelNodes) {
    const off = new AbortController();
    const { signal } = off;
    const takeWords = (event: PointerEvent) => {
      taken = null;
      if (!pressedEditor(event)) return;
      const { says, opens } = read(reading);
      const quoted = says === "selection" ? read(offeredWords) : null;
      if (quoted) taken = () => commentOnWords(comment, quoted);
      else if (
        says === "selection" ||
        (says === "notice" && pressedEditor(event, PAGE_BOX))
      )
        taken = opens;
    };
    const holdWords = (event: MouseEvent) => {
      if (!taken) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // A press while a mode stands, when the field takes no words, enters the editor, which
    // ends the mode (application.ts; page-keys/go-to-sequence.ts for Go-to).
    const enterPressed = (event: MouseEvent) => {
      const act = taken;
      taken = null;
      if (act && !pressIsKeyboardActivation(event) && pressedEditor(event)) act();
      else if (modeSays(read) !== null) {
        const editor = pressedEditor(event);
        if (!editor) return;
        // The page's field stays drawn where the panel rests folded, which the mode held up.
        if (pressedEditor(event, PAGE_BOX)) openPageField();
        focusDestination(editor, "press");
      }
    };
    // The user's first edit in the field passes every error it could say to the menu's
    // list, read before the edit changes what it could say. The user chose this. The
    // pass waits for the edit's `input`: Firefox inserts typed words before it runs what
    // the `beforeinput` queued, and the repaint the pass makes would land before
    // CodeMirror reads the words, whose update throws away a DOM change it hasn't read.
    let passingIds: number[] = [];
    const readPassing = () => {
      passingIds = sayable()
        .filter((error) => !error.stays)
        .map((error) => error.id);
    };
    const pass = () => {
      errors.passErrors(passingIds);
      passingIds = [];
    };
    field.addEventListener("pointerdown", takeWords, { signal, capture: true });
    field.addEventListener("mousedown", holdWords, { signal, capture: true });
    field.addEventListener("click", enterPressed, { signal });
    field.addEventListener("beforeinput", readPassing, { signal, capture: true });
    field.addEventListener("input", pass, { signal, capture: true });
    const input = () => fieldEditor(PAGE_BOX);
    const unhost = registerDraftHost(PAGE_DRAFT, {
      destination: (ctx) =>
        ctx === PAGE_DRAFT
          ? {
              where: input() ?? host,
              input,
              frame: () => input()?.closest<HTMLElement>(".lf-compose-field") ?? null,
              close: panel.doneWriting,
              open: openPageField,
              present: () => until((get) => get(pageBox.atom)),
            }
          : null,
    });
    return () => {
      off.abort();
      unhost();
    };
  }

  // The opening in which an act of the user's went on to the page's field (`toPage`),
  // after which the draw that takes a thread's reply away leaves them to that field.
  const toPage = createStateAtom<string | null>(null, { registry });
  const goesToPage = () => toPage.set(panel.peek().opening);
  // Whether the draw about to write leaves the user in a thread's reply for no view, as
  // the state it draws stands no thread and no search where the field's reply holds
  // them, and no act of theirs went on to the page's field: the panel puts them on the
  // icon then (panel.js, `bind`). Read before the draw writes, while the reply stands.
  function leavesReply() {
    const seat = panelNodes()?.editorSeat;
    return Boolean(
      seat?.querySelector(".lf-fp-reply-outlet") &&
      isLocationWithin(read, seat) &&
      !panel.top()?.thread &&
      !panel.search() &&
      toPage.peek() !== panel.peek().opening,
    );
  }
  // The page's field is asked for; the view lands in it where the field stands for the
  // page (panel-view.js, `PageFieldAsked`).
  function focusPageField() {
    goesToPage();
    PubSub.publishUnsafe(panelActs, PanelAct.PageFieldAsked());
  }
  // The field standing for the page again, with the caret left to an arrival that
  // places it itself once the panel has committed (Resume writing, records/draft-resume.js,
  // `resumeDraft`). A caret this panel moved in its own commit would land after the
  // arrival's handoff, and read to it as the user going elsewhere.
  function openPageField() {
    modes.leaveAll();
    nav.clearPanelRow();
    goesToPage();
  }
  function writeOnPage() {
    openPageField();
    focusPageField();
  }

  const askAgent = (words: string) =>
    nav.putAwayThen(() => {
      if (loadDraft(PAGE_DRAFT)?.text !== words) {
        const parked = parkPageDraft(readCaret(fieldEditor(PAGE_BOX)));
        if (parked) noticeDraftKept(parked, notifications);
        saveDraft(PAGE_DRAFT, words);
      }
      void resumeDraft(PAGE_DRAFT, { caret: atEnd(PAGE_DRAFT), travel: false });
    });

  // The press at the field's end, as the field reads it now.
  function pressEnd() {
    const { end } = read(reading);
    if (isPress(end) && "run" in end) end.run();
  }
  return {
    unsaid,
    peekSays,
    reading,
    said,
    face,
    passing: (get: AtomRead = read) => passing(get, threadWalk),
    sendPage: (raw: string, lands: boolean) => {
      panel.clearFieldExpanded();
      sendPage(raw, lands);
    },
    savePage,
    pressEnd,
    writeOnPage,
    askAgent,
    bind,
    leavesReply,
  };
});
