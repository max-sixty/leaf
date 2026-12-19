/* Field reading, editors, and field-end presses for the floating panel
   (`floating-panel.js`): what the panel's two comment boxes say and do, the page's own
   (`general`) and an open thread's reply, which its view draws in the field
   (panel-view.ts, records/comment-field.js), empty-field readings
   (`fieldReading`), field-end press offers (`pagePress`, `reopenPress`,
   `modeClose`), selection-quote pointer handoff, and the `pageComment` comment
   destination. */
import { Atom } from "/vendor/effect-ui.js";
import { annotationsHiddenAtom } from "../annotations/annotation-layer.js";
import { hint } from "../records/field-frame.js";
import {
  holdsDraft,
  standsAtItsBox,
  writesIn,
  type RestPress,
} from "../records/comment-field.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import {
  PAGE_CONTROL_RANK,
  readPageControls,
  registerPageControl,
} from "../base/page-controls.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import {
  COMMENT_HINT,
  leafSays,
  REOPEN_HINT,
  REPLY_HINT,
  saidBy,
  voiceOf,
  voicedNodes,
  type WordPart,
  wordsText,
} from "../base/voice.js";
import { TEXT_FIELD } from "../dom/control-selectors.js";
import { claimReleaseClick, pressHolds, pressRecords } from "../dom/press.js";
import { currentLocationIn } from "../dom/focus.js";
import { letGo } from "../dom/focus-layers.js";
import { readCaret } from "../dom/focus-targets.js";
import { onUserInput } from "../dom/user-inputs.js";
import { advertisesKeys, spell } from "../dom/keyboard/bindings.js";
import { sameAddress } from "../dom/keyboard/key-reading.js";
import { askKey } from "../dom/keyboard/outside-keys.js";
import { keyReading, modeSays } from "../dom/keyboard/shown-keys.js";
import { versionPicker, versionsAtom } from "../features/version-picker.js";
import { comparisonBaseAtom, comparisonChangesAtom } from "../features/version.js";
import type { createThreadActions } from "../records/thread/actions.js";
import { actionName } from "../lib/icon-paths.js";
import { counted, excerptWords } from "../lib/words.js";
import { sectionsInView } from "../readings/reading-place.js";
import type { Hint, HintView } from "../records/field-frame.js";
import type { BoxPress } from "./field-readings.js";
import {
  latestSavedPageDraft,
  loadDraft,
  noticeDraftKept,
  PAGE_DRAFT,
  replyContext,
  saveDraft,
} from "../records/drafts.js";
import {
  type DraftField,
  registerDraftHost,
  shownIn,
} from "../records/draft-editors.js";
import { sendMessage } from "../records/draft-delivery.js";
import { parkPageDraft, type createWritingResume } from "../records/draft-resume.js";
import { threadStateAtom } from "../records/thread/state.js";
import type { DrawnThread } from "../records/thread/card.js";
import { datedWords, RESOLVED } from "../records/thread/workflow.js";
import {
  shownWalk,
  walkStops,
  walkWords,
  type WalkStops,
} from "../records/walk-position.js";
import { errorFace, errorOver, errorsAtom, Errors } from "../transport/errors.js";
import {
  answeringStepAtom,
  type FieldPress,
  Notifications,
  noticeReadingAtom,
} from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { EditorSessions } from "../records/editor-sessions.js";
import { passingWords, readField } from "./field-readings.js";
import { NEXT_THREAD, threadWalkLeads } from "./navigation.js";
import { NEXT_ON_ME } from "./on-list-walk.js";
import { goToWords } from "./page-keys/go-to-sequence.js";
import { addressOf, pressesOf } from "./page-keys/touch-controls.js";
import {
  type ObserveFeedbackFn,
  statusNodes,
  type StatusWord,
} from "./panel-helpers.js";
import { isLatestVersionOffered } from "./panel-keyboard-controller.js";
import {
  LATEST_VERSION_COMMAND,
  type PanelRoute,
  threadByKey,
  threadOf,
  threadTitle,
} from "./panel-routes.js";

type ThreadActions = ReturnType<typeof createThreadActions>;
type SelectedWords = { quote: string; comment: () => unknown };

// The page's field's name where no selection is offered.
const PAGE_FIELD_NAME = "Comment on the page";

const REOPEN_THREAD: FieldPress = {
  action: "reopen",
  command: "thread.resolution.reopen",
};

// The keys that would make the press's command from current focus, read through `get`
// from the keyboard's reading (page-keys/touch-controls.ts, `pressesOf`). Keycap
// visibility follows `advertisesKeys` separately in `CommentField` (panel/field-readings.ts).
const pressKeys = (press: FieldPress, get: AtomRead) =>
  press.command === null ? [] : pressesOf(get, press.command);
// Whether a notice's press stands at the field's end now (`pressKeys`). A Resolve
// chooses its Next thread as it resolves, before its landing moves the user on, so the
// press stands only while the thread walk would take them anywhere (navigation.ts,
// `threadWalkLeads`): not once the Resolve has moved them on to the last open thread.
const noticeRuns = (press: FieldPress, get: AtomRead) =>
  pressKeys(press, get).length > 0 &&
  (press.command !== NEXT_THREAD.command || threadWalkLeads(get));
// Make the command `id`'s press, as its key would, wherever the caret stands.
const pressCommand = (id: string, binding: string | null = null) => {
  const at = addressOf(readAtom, id);
  if (at) askKey(at, binding);
};

// Shows `comment.create`'s `c` where `c` runs, and `comment.page`'s own `g C` where only
// that does, as while a mode locks the field (menu-controller.ts, `menuControlRow`).
registerPageControl({
  key: "command:comment.page",
  rank: PAGE_CONTROL_RANK.comment,
  command: "comment.page",
  label: PAGE_FIELD_NAME,
  keysOf: "comment.create",
  group: "page",
  offered: (get) => addressOf(get, "comment.page") !== null,
  press: (_held, binding = null) => pressCommand("comment.page", binding),
});

// A notice's press, a walk's press, or a page's own (`pagePress`) stands at the field's
// end as `pressReading` reads it through `get` (panel/field-readings.ts, `end`;
// records/comment-field.js, `enters`): its action's word, its keys (`pressKeys`),
// optional tone, and what it does (its own `run`, else the command it names).
export const pressReading = (
  press: FieldPress,
  get: AtomRead = readAtom,
): BoxPress & { run: () => unknown } => ({
  word: actionName(press.action),
  keys: pressKeys(press, get),
  run: press.run ?? (() => press.command !== null && pressCommand(press.command)),
  ...(press.tone ? { tone: press.tone } : {}),
});
/** What a field's end shows (`enters`), from what it offers there. */
const endShown = (end: BoxPress | string | null): RestPress | string | null =>
  end === null || typeof end === "string"
    ? end
    : {
        word: end.word,
        keys: end.keys,
        ...(end.hint ? { hint: end.hint } : {}),
        ...(end.tone ? { tone: end.tone } : {}),
      };

const NO_STANDING: ReadonlySet<string> = new Set();
// The facts the user watches happen on the page beside the folded Leaf icon, which its peek
// would cover the page to repeat (transport/notifications.js, `about`): a thread closes
// or opens again where they pressed it, and an edit goes, or stays marked on its
// message. A page update flashes the blocks it changed while the Leaf icon sways. Where those
// blocks are out of view the sway is the only sign, and "Updated to v4" would add
// neither where the change is nor anything to press.
const SHOWN_FOLDED: ReadonlySet<string> = new Set(["resolution", "edit", "update"]);

// The walk the panel shows (records/walk-position.js, `shownWalk`) where it applies in
// the current mode, or null where a mode other than the one the walk began in holds the
// page.
function activeWalk(get: AtomRead) {
  const walk = shownWalk(get);
  if (!walk) return null;
  const mode = keyReading(get)?.reading.mode?.exit.command ?? null;
  return !mode || walk.mode === mode ? walk : null;
}

// What may pass in the panel's one seat, as a surface hears it: a notice while one
// shows, the Go-to filter's word while its sequence waits for a key, and a walk's
// position for a notice's moment after each step (transport/notifications.js,
// `answerStep`), in the words the screen lacks (records/walk-position.js, `walkWords`).
// `says` holds the facts the surface already shows, so a notice about one of them is left
// out: the page field's words say each fact `standing` does (`STANDING`), the page beside
// the folded Leaf icon shows others (`SHOWN_FOLDED`), and a thread's field says none. A field's
// end may offer the notice's press (`noticeRuns`), which those words don't say, on touch
// as on desktop, so the notice then shows. The Leaf icon's peek draws no press (`pressless`),
// so nothing there keeps a notice past its time (`held`). A walk over its list says its
// place alone.
function passingFacts(
  says: ReadonlySet<string>,
  get: AtomRead,
  { pressless = false } = {},
) {
  const notice = get(noticeReadingAtom);
  const goTo = goToWords(get);
  const walk = activeWalk(get);
  const offers = !pressless && notice.press !== null && noticeRuns(notice.press, get);
  const said = notice.about !== null && !offers && says.has(notice.about);
  const over = pressless && notice.held;
  return {
    notice: notice.visible && !said && !over ? notice : null,
    goTo,
    step: walk && get(answeringStepAtom) ? walkWords(walk, says) : null,
  };
}

// What the folded Leaf icon's peek says, over the page, or null: what passes in the panel's
// one seat (`passingFacts`), as field-readings.js orders it (`passingWords`). The user
// asked that whatever is not anchored to the page stand at the panel rather than against
// the window.
export function passing(get: AtomRead = readAtom) {
  return passingWords({
    thread: false,
    ...passingFacts(SHOWN_FOLDED, get, { pressless: true }),
  });
}

// What a field says (field-readings.js, `readField`), with the walk's pips the page's
// field draws before it (`fieldReading`).
type FieldReading = ReturnType<typeof readField> & { readonly pips: WalkStops | null };

const ABSENT: FieldReading = Object.freeze({
  says: "absent",
  words: [],
  lead: [],
  end: "",
  offers: false,
  pips: null,
});

// What the focused field says: the word it says at rest, as every comment box does
// with the caret in, which the user chose over naming where the words go, which a box
// beside its target or in its card repeats and cuts short. A reply to a resolved thread
// still says that it reopens it (events.md), since the Resolved that says so at rest
// goes with the caret.
const whereTo = (thread: { resolved: unknown } | null) =>
  leafSays(!thread ? COMMENT_HINT : thread.resolved ? REOPEN_HINT : REPLY_HINT);

export interface FieldControllerOptions {
  // The panel's host while its box stands (floating-panel.js, `bind`), else null.
  host: () => HTMLElement | null;
  threadActions: ThreadActions;
  observeFeedback: ObserveFeedbackFn;
  getStatus: (get?: AtomRead) => { summaryParts: readonly StatusWord[] };
  getTop: (get?: AtomRead) => PanelRoute | undefined;
  isFolded: (get?: AtomRead) => boolean;
  hasPointerAtom: Atom.Atom<boolean>;
  hasActiveSearch: (get?: AtomRead) => boolean;
  // Whether a press of the On Me walk takes the user anywhere (on-list-walk.ts, `leads`).
  onMeLeads: (get: AtomRead) => boolean;
  streamSend: () => void;
  // Opens a thread in the panel by the panel's own act, as a page comment's send
  // starts one, and lands the user there.
  showThread: (key: string) => unknown;
  openPageField: () => void;
  writeOnPage: () => void;
  focusPageField: () => void;
  resumeDraft: ReturnType<typeof createWritingResume>["resumeDraft"];
}

export function createFieldController({
  host,
  threadActions,
  observeFeedback,
  getStatus,
  getTop,
  isFolded,
  hasPointerAtom,
  hasActiveSearch,
  onMeLeads,
  streamSend,
  showThread,
  openPageField,
  writeOnPage,
  focusPageField,
  resumeDraft,
}: FieldControllerOptions) {
  const { registry } = documentRuntimeFor(document);
  // Whether the user is in the panel, which holds no one while its box doesn't stand.
  const inPanel = (get: AtomRead) => {
    const at = host();
    return at !== null && currentLocationIn(get, at);
  };
  // The draft of the box standing in the row now, the page's or the open thread's
  // reply, which still shows its words while a search takes the keys, or none while a
  // thread's view stands for a thread gone from the reading.
  const standingDraft = (get: AtomRead = readAtom) => {
    const top = getTop(get);
    return top?.thread
      ? threadOf(top, get(threadStateAtom))
        ? replyContext(top.thread)
        : null
      : PAGE_DRAFT;
  };
  const hasFieldDraft = (get: AtomRead = readAtom) => {
    const draft = standingDraft(get);
    return draft !== null && holdsDraft(get, draft);
  };

  // The errors the field can say now, newest first (transport/errors.js): about
  // nothing, not yet edited past, while the editor standing in the field is empty. An
  // error about the editor covers it instead, as at any box
  // (records/comment-field.js). A folded panel, or a view with no editor in the
  // field, can say none. The editor is the one this paint stands in the field, whether
  // or not it stands there yet: the paint that closes a thread's view reads before it
  // moves the page's editor in, and read from the DOM, the error would go unsaid for
  // that paint, and the Leaf icon's dot would be set and cleared in one task.
  function sayable(get: AtomRead = readAtom) {
    if (isFolded(get)) return [];
    if (hasFieldDraft(get) || hasActiveSearch(get) || standingDraft(get) === null)
      return [];
    return get(errorsAtom).filter(
      (error) =>
        !error.passed &&
        error.subject === null &&
        (error.draft === null || !shownIn(error.draft, get)),
    );
  }

  // The words selected on the page that a press on the page's field comments on, as
  // the response surface offers them (annotations/composing/surface.js,
  // `offerSelection`): their `quote`, and the `comment` that opens the comment on them.
  // Null while none stand.
  const selectedWords = createStateAtom<SelectedWords | null>(null, { registry });

  // Whether a mode stands, so the row is its (`modeName`) and the field takes no words
  // (field-readings.js, `still`; `closed`), read from the keyboard's reading, so the
  // field and the row's ✕ change together, and a command in the task that ends a mode,
  // as a Go-to destination's after `g i`, finds the field open.
  const modeHolds = (get: AtomRead) => modeSays(get) !== null;

  // The newest error the field can say, which it says where nothing newer claims it
  // (field-readings.js, "error").
  const fieldError = (get: AtomRead = readAtom) => sayable(get)[0] ?? null;

  // Whether an error waits unseen in the menu's Errors list: one the user hasn't opened
  // the list on, which neither the field says now (`reading`) nor stands at its own
  // box. The Leaf icon and the Errors row wear the same dot for it, so the row a press on
  // the dotted Leaf icon opens to is the one dotted there.
  function errorsWaiting(
    reading: ReturnType<typeof fieldReading> | null,
    get: AtomRead = readAtom,
  ) {
    const said = reading?.says === "error" ? fieldError(get) : null;
    return get(errorsAtom).some(
      (error) => !error.seen && error !== said && !standsAtItsBox(get, error),
    );
  }

  // Where the user stands on the page, which leads the page field's words for as long
  // as the user's own choice stands (field-readings.js, `lead`), each fact with its
  // words in the order they are said (`STANDING_PARTS`): the revision the page shows
  // where it is older than the latest (features/version-picker.js, `shownBehind`), how many
  // changes the page marks since the version it compares with (features/version.js),
  // whose bars say only that a block changed, and that the user hid the annotation
  // layer (`g H`, annotations/annotation-layer.js), which a reload keeps, or a page
  // whose marks are hidden would read as one with none. What passes on the page field
  // leaves to these words the facts they say (`STANDING`, `passingFacts`). They stand
  // in the field's words, so the field's width never follows them, and the status
  // changing after them leaves them where they stand. Each part carries its separator
  // in its own speaker's face, so words all Leaf's keep the native placeholder
  // (`saying`). A mode is named in the row's mode chip (`modeName`).
  const STANDING_PARTS: readonly [
    string,
    (get: AtomRead) => ReturnType<typeof leafSays> | null,
  ][] = [
    [
      "version",
      (get) => {
        const { shown } = get(versionsAtom).latest;
        return shown === null ? null : leafSays(shown);
      },
    ],
    [
      "comparison",
      (get) => {
        const base = get(comparisonBaseAtom);
        return base
          ? leafSays(
              `${counted(get(comparisonChangesAtom).length, "change")} since ${base.name}`,
            )
          : null;
      },
    ],
    [
      "annotations",
      (get) => (get(annotationsHiddenAtom) ? leafSays("Annotations hidden") : null),
    ],
  ];
  const STANDING = new Set(STANDING_PARTS.map(([about]) => about));
  function standing(get: AtomRead) {
    return STANDING_PARTS.map(([, words]) => words(get))
      .filter((part) => part !== null)
      .map((part) => saidBy(part.voice, `${part.text} · `));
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
    const held = keyReading(get)?.reading.mode;
    const exit = held
      ? readPageControls(get, { exitOnly: true }).find((entry) => entry.exit)
      : null;
    if (!held || !exit) return null;
    const reading = keyReading(get)?.reading;
    const ends =
      reading?.closes && reading.mode
        ? sameAddress(reading.closes, reading.mode.exit)
        : false;
    return {
      word: actionName("close"),
      keys: ends ? [spell("Escape")] : [],
      run: () => exit.press?.(null),
      hint: true,
    };
  }

  // Open latest, which the field's end offers while the page shows an older revision
  // than the latest, as its words say first (`standing`), when no other press is
  // offered there (`pagePress`). Its verb and its keys say it acts, as every other
  // press at the field's end says its key: "Latest" alone, in the dim face every word
  // at the field's end wears, read as a status. It names Versions' own `l`
  // (`panel-view.ts`), which opens the live page as the press does, where a version's digit
  // there opens that version pinned. The menu's row that opens the latest offers it too.
  const OPEN_LATEST: FieldPress = {
    action: "open-latest",
    command: LATEST_VERSION_COMMAND,
    // The press puts nothing away: a revision installed under an open thread hands back
    // the reply being written there (features/version-continuity.js, `restoreEditingContinuity`).
    run: () => versionPicker.latest(),
  };

  // A live multi-stop page walk's forward press (records/walk-position.js, `beginWalk`).
  // Inside a mode it stands only for a walk begun in that mode.
  function walkPress(get: AtomRead): BoxPress | null {
    const walk = activeWalk(get);
    if (walk?.press && walk.total > 1 && pressKeys(walk.press, get).length > 0)
      return pressReading(walk.press, get);
    return null;
  }

  // The page's own press at the field's end: Open latest while the page shows an older
  // revision (`OPEN_LATEST`), else Next On Me while On Me's walk would take the user
  // anywhere, or null where Comment… [c] stands (`pageOffer`; panel/field-readings.ts).
  // It comes and goes with the server's reading and with where the user stands, so while
  // the pointer rests on the panel the field's end keeps what it showed, and takes the
  // change at the user's next input or once the pointer leaves: a press arriving there
  // would stand where the user was about to press another (browser/AGENTS.md, "The page
  // holds still under the user's aim"). A notice's press needs no such hold: it comes
  // and goes with its words, which say why the end changed (transport/notifications.js,
  // `showNotice`).
  const pageOfferAtom = Atom.make((get): FieldPress | null =>
    isLatestVersionOffered(get(versionsAtom))
      ? OPEN_LATEST
      : onMeLeads(get)
        ? NEXT_ON_ME
        : null,
  );
  const heldOfferAtom = Atom.make((get): FieldPress | null => {
    if (!get(hasPointerAtom)) return get(pageOfferAtom);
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
    get.subscribe(pageOfferAtom, (next) => {
      if (open) accept(next);
    });
    window.addEventListener("click", yieldHold, { capture: true, passive: true });
    get.addFinalizer(() => {
      stopInput();
      window.removeEventListener("click", yieldHold, { capture: true });
    });
    return shown;
  });

  // Reopen (`R`) at a resolved thread's field end: carries its key only while focus
  // stands in the panel, keeping a resolved margin card elsewhere from claiming `R` and
  // gating the control on panel focus (panel/field-readings.ts). The panel's view presses
  // it as it presses its head line's Reopen (panel-view.ts, `PressedReopen`).
  const reopenPress = (get: AtomRead): BoxPress => ({
    word: actionName(REOPEN_THREAD.action),
    keys: inPanel(get) ? pressKeys(REOPEN_THREAD, get) : [],
    reopens: true,
  });

  // What the empty field says and what its end offers, as field-readings.js orders the
  // readings, from the moment's facts for the field asked about: the page's (`key`
  // null) or an open thread's reply box. `drawn` is the thread as its view draws it,
  // which the reply box's words read (`replyFieldProps`).
  function fieldReading(
    key: string | null,
    drawn: DrawnThread | null = null,
    get: AtomRead = readAtom,
  ): FieldReading {
    const thread = key ? threadByKey(key, get(threadStateAtom)) : null;
    // A retained field can repaint between a thread leaving the reading and its route
    // being retired. Its native row survives that interval, not its turn.
    if (key && !thread) return ABSENT;
    const page = !key;
    const { notice, goTo, step } = passingFacts(page ? STANDING : NO_STANDING, get);
    // The walk's pips lead both fields (the page's and an open thread's reply) for as
    // long as a walk applies in the current mode (records/walk-position.js,
    // `walkStops`), before whatever the field says at rest, so they keep their place at
    // the field's start while the user steps and while notices, errors, or selected words
    // pass. They stand in for the walk's position in words, which the user found they
    // made redundant, so the field goes on saying what it would without the walk. A stop
    // that joins or leaves on its own slides the words after them a pip's width, which
    // the user chose over pips after the words, where they would jump at each step as the
    // words before them changed length (`BoxHint`, records/field-frame.js).
    const walk = activeWalk(get);
    const pips = walk ? walkStops(walk) : null;
    const fault = fieldError(get);
    // An error about a draft the field says only while no box on screen holds the draft
    // (`sayable`), with what it adds there.
    const error = fault && errorFace(fault, fault.draft !== null);
    const picked = page ? get(selectedWords.atom) : null;
    const pageOffer = page ? get(heldOfferAtom) : null;
    const reading = readField({
      thread: !page,
      keys: advertisesKeys(get),
      // While a search holds the field, no box takes the keys.
      writing:
        !hasActiveSearch(get) && writesIn(get, key ? replyContext(key) : PAGE_DRAFT),
      error: error && {
        message: error.message,
        press:
          error.press?.stands(get) && pressKeys(error.press, get).length > 0
            ? pressReading(error.press, get)
            : null,
      },
      selected: picked ? excerptWords(picked.quote, 60) : null,
      notice: notice && {
        message: notice.message,
        press:
          notice.press && noticeRuns(notice.press, get)
            ? pressReading(notice.press, get)
            : null,
        owned: notice.press !== null,
        news: notice.news,
      },
      goTo,
      step: pips ? null : step,
      still: modeHolds(get),
      standing: () => (page ? standing(get) : []),
      destination: () => whereTo(drawn ?? thread),
      status: () => getStatus(get).summaryParts,
      close: () => modeClose(get),
      walkPress: () => walkPress(get),
      pagePress: () =>
        pageOffer && pressKeys(pageOffer, get).length > 0
          ? pressReading(pageOffer, get)
          : null,
      threadPress: () =>
        thread && (drawn ?? thread).resolved ? reopenPress(get) : null,
    });
    return { ...reading, pips };
  }

  // What stands before an open thread's reply while the field says its turn, beside the
  // Leaf icon (records/comment-field.js, `hintLead`): the thread's word, as Threads says it.
  // Walk pips stand in `slot="start"` via `fieldReading`'s `pips`, including while a
  // notice or error passes. The agent's own line, a promise's title or a start's, stays in
  // the thread, where the working message says it. A notice or the Go-to word, which pass
  // in a moment, take the turn's place. The thread's word is the one its view draws
  // (`drawn`), held news included, as its Resolve says it. The mode the user is in
  // stands in the mode chip, beside its ✕ (`panelProps`, drawn by `FloatingPanelView`).
  function replyTurn(
    drawn: DrawnThread,
    reading: FieldReading,
    get: AtomRead,
  ): Hint | null {
    if (reading.says !== "turn") return null;
    // A walk gone on to the page, leaving the thread's view open above the stop it
    // reached (`clearFor`), names that stop alone: the user is at it now, not at this
    // thread's turn.
    if (reading.pips && !inPanel(get)) return null;
    const settled = drawn.resolvedBy ? leafSays(drawn.resolvedBy) : RESOLVED;
    const word = drawn.resolved
      ? settled
      : drawn.leading && datedWords(drawn.leading.word, drawn.leading.since);
    return word ? hint(voicedNodes, word) : null;
  }

  // The words a hint says, as its editor draws them from the hint's data (`fieldHint`,
  // `replyTurn`): each drawing is one function for the panel's life, so a paint that
  // gives equal data draws nothing.
  const panelStatusNodes = (
    h: Parameters<typeof statusNodes<never>>[0],
    words: StatusWord | readonly StatusWord[],
  ) => statusNodes(h, words, observeFeedback);
  const standingNodes: HintView<{
    standing: readonly WordPart[];
    rest: readonly StatusWord[];
  }> = (h, { standing: lead, rest }) => [
    lead.length
      ? h.span
          .key("standing")
          .class("lf-fp-standing")
          .children(panelStatusNodes(h, lead))
      : null,
    ...panelStatusNodes(h, rest),
  ];

  // A field's empty words (records/comment-field.js, `hint`), and the
  // marks on its editor of whose reading they are, so the face the theme gives that
  // reading changes in the same draw as the words (floating-panel.css). Words all one
  // speaker says, such as an error or Leaf's own state, mark the editor with that
  // voice, which its placeholder's part wears whole (`voiceOf`).
  function saying(reading: FieldReading) {
    const { says, words, offers } = reading;
    const marks: Record<string, string> = { "data-lf-says": says };
    const voice = voiceOf(words);
    if (voice) marks["data-lf-voice"] = voice;
    if (offers) marks["data-lf-offers"] = "";
    return { words: wordsText(words), marks };
  }

  // The empty words drawn as parts in the editor's light tree, in their speakers'
  // faces, where the status's exposure registers the agent's sentence (`statusNodes`)
  // and the field's `title` reads which words the field cuts (`cuts`), neither of which
  // reaches the native placeholder inside the editor's closed tree: the status, with
  // where the user stands drawn apart before it, so the ink a status that asks wears
  // stays the status's (floating-panel.css). The editor draws them from their data
  // (`standingNodes`). Null, for no words, leaves the native placeholder.
  function fieldHint({ says, words, lead }: FieldReading): Hint | null {
    if (!wordsText(words)) return null;
    const parts = [words].flat();
    const leadParts = says === "status" ? lead : [];
    return hint(standingNodes, {
      standing: leadParts,
      rest: parts.slice(leadParts.length),
    });
  }

  // The page's own box, the field where no thread is open, which the panel's view keeps
  // drawn for the panel's life, hidden while a thread's reply stands in the field
  // (panel-view.ts): what it says, read through `get`.
  function pageFieldProps(get: AtomRead) {
    const reading = fieldReading(null, null, get);
    const { words, marks } = saying(reading);
    const closed = modeHolds(get);
    return {
      label:
        reading.says === "selection" ? "Comment on the selection" : PAGE_FIELD_NAME,
      hint: words,
      hintParts: fieldHint(reading),
      // The one press the moment offers at the field's end (field-readings.js, `end`).
      enters: endShown(reading.end),
      pips: reading.pips,
      // While a mode stands the field takes no words (field-readings.js, `still`).
      closed,
      marks: { ...marks, "data-lf-command": "comment.page" },
      saves: {
        title: holdsDraft(get, PAGE_DRAFT) ? "save draft" : "restore draft",
        does: closed ? ("unavailable" as const) : ("runs" as const),
      },
    };
  }

  // A thread's reply is the reply box every thread card has (records/thread/replies.js),
  // which the panel's view draws in its field apart from the thread's card, so ↑ to the
  // user's last message, the draft's editing session and Send work as in a card. The
  // panel says what the empty box reads, read from the thread as its view draws it
  // (`drawn`), and a send leaves the user on the view, as in a card
  // (records/thread/landing.js, `landSent`), landing the view at its end. A resolved
  // thread keeps its reply box, whose empty field says Resolved before Reply, and a
  // reply reopens the thread, as the user expects and as every thread card does.
  // Rejected: a field that takes no words there and says only Resolved, so writing in a
  // resolved thread takes Reopen first.
  function replyFieldProps(key: string, drawn: DrawnThread, get: AtomRead) {
    const reading = fieldReading(key, drawn, get);
    const { words, marks } = saying(reading);
    return {
      thread: key,
      label: `Reply to ${threadTitle(key, get(threadStateAtom))}`,
      hint: words,
      hintParts: fieldHint(reading),
      hintLead: replyTurn(drawn, reading, get),
      // A notice passing over the thread's field offers its press at the field's end,
      // as over the page's (field-readings.js, `end`).
      enters: endShown(reading.end),
      reopens:
        reading.end !== null &&
        typeof reading.end !== "string" &&
        "reopens" in reading.end,
      pips: reading.pips,
      closed: modeHolds(get),
      marks,
    };
  }
  // The press at the field's end, as the field's reading offers it now.
  function pressEnd(key: string | null, drawn: DrawnThread | null = null) {
    const { end } = fieldReading(key, drawn);
    if (end !== null && typeof end !== "string" && "run" in end) end.run();
  }
  // Jump directly to a stop clicked in `slot="start"`'s interactive walk pips.
  function jumpWalkStop(index: number) {
    activeWalk(readAtom)?.jump?.(index);
  }

  // The words the page's box holds go to the page's draft.
  const savePage = (value: string) => saveDraft(PAGE_DRAFT, value);
  // A page comment starts a thread, keyed by the attempt that sent it, which the panel
  // opens, its reply in the same field, and the send lands the user on its view, as
  // every send leaves its box for its thread (records/thread/landing.js, `landSent`). A
  // page comment has no passage, so it records the sections on screen as the user sends
  // it (readings/reading-place.js, `sectionsInView`).
  function sendPage(raw: string) {
    streamSend();
    const viewing = sectionsInView();
    let started: string | null = null;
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
        const top = getTop();
        if (top && top.thread !== started) return;
        focusPageField();
      },
    );
    if (!handle) return;
    started = handle.attempt;
    showThread(started);
  }
  // Mod+Shift+s puts the page's words away as a saved draft, or brings the latest saved
  // one back into an empty box; on words an error covers, it only lifts the cover.
  function pressPageKey(command: string) {
    if (command !== "comment.page.draft") return;
    if (errorOver(readAtom, PAGE_DRAFT)) {
      getService(Errors).passErrorsAt(PAGE_DRAFT);
      return;
    }
    if (loadDraft(PAGE_DRAFT)?.text.trim()) {
      if (!parkPageDraft(readCaret(pageField()))) return;
      noticeDraftKept();
      const at = host();
      if (at) letGo(at);
      return;
    }
    const saved = latestSavedPageDraft();
    if (!saved) {
      getService(Notifications).notice("No saved drafts");
      return;
    }
    void resumeDraft(saved, { travel: false });
  }

  // Resume writing (`g i`) comes back to the page's words here, in the panel, whose box
  // the panel's view stands once it opens for the page, and waits for the box to stand
  // (`mountPageBox`). Words a refusal gives back while a thread's view holds the field
  // wait there unshown, so only the box drawn holds them (records/draft-delivery.js,
  // `boxed`).
  let pageBox = Promise.withResolvers<void>();
  const mountPageBox = () => {
    pageBox.resolve();
    return () => {
      pageBox = Promise.withResolvers<void>();
    };
  };
  // The boxes the panel's view draws in its field: the page's, and the open thread's
  // reply; the one standing in the row now, which still shows its words while a search
  // takes the keys (`standingInput`); and the one the user writes in, which is none
  // while search owns the field (`fieldInput`). Each is read through `get`, or once.
  const pageField = () =>
    host()?.querySelector<HTMLElementTagNameMap["leaf-text"]>(
      `.lf-fp-box ${TEXT_FIELD}`,
    ) ?? null;
  const replyInput = () =>
    host()?.querySelector<DraftField>(`.lf-fp-reply-outlet ${TEXT_FIELD}`) ?? null;
  const standingInput = (get: AtomRead = readAtom) => {
    const draft = standingDraft(get);
    return draft === null ? null : draft === PAGE_DRAFT ? pageField() : replyInput();
  };
  const fieldInput = (get: AtomRead = readAtom) =>
    hasActiveSearch(get) ? null : standingInput(get);

  // A press on the page's editor while words stand selected on the page comments on
  // them, as its placeholder says, rather than writing on the page (`selectedWords`).
  // The words are the ones the field quotes as the press begins, so the press does what
  // the field says (an error the field says instead hides the words, and the press
  // writes on the page). The press's pointerdown is cancelled, so the editor never
  // takes focus, a phone raises no keyboard for it, and the page's selection stands
  // until the comment takes it. The comment opens as the press completes, since the
  // press is still one away from whatever comment box stands open on the page, which
  // goes as it completes (annotations/composing/surface.js, `standDown`). WebKit does
  // not deliver a click after this cancelled touch pointerdown, so the release owns the
  // handoff, and claims the click other engines deliver after it, which would land on
  // the comment box the release opened under the pointer, as on its Other responses. A
  // Tab through the row, or the runtime putting the caret there, writes on the page.
  // The words are kept against the press (dom/press.js, `pressing`), so a press that
  // never completes, cancelled or let go elsewhere, leaves none behind for a later
  // release.
  const pressedWords = pressRecords<SelectedWords>();
  const onPageField = (event: Event) => {
    const input = pageField();
    if (!input || !event.composedPath().includes(input)) return false;
    const target = event.target;
    return !(
      target instanceof Element && target.closest(".lf-stop-press, .lf-compose-press")
    );
  };
  const quotedWords = () =>
    standingDraft() === PAGE_DRAFT &&
    !hasActiveSearch() &&
    fieldReading(null).says === "selection"
      ? selectedWords.peek()
      : null;

  // The field's work while the panel's box stands (floating-panel.js, `bind`), which
  // goes with the box: its presses and edits, Resume writing's way to the page's box,
  // and the page draft's editing session.
  function bind(at: { host: HTMLElement; field: HTMLElement }) {
    const { field } = at;
    // Holding the caret, the slot runs to the panel's edges and wears the ring there
    // (floating-panel.css), so its padding reads as the field's: a press on it keeps the
    // focus the words hold.
    const holdCaret = (event: MouseEvent) => {
      if (event.target === event.currentTarget) event.preventDefault();
    };
    const pressWords = (event: PointerEvent) => {
      if (!event.isPrimary || !onPageField(event)) return;
      const words = quotedWords();
      if (!words) return;
      pressedWords.keep(event, words);
      event.preventDefault();
    };
    const releaseWords = (event: PointerEvent) => {
      const words = pressHolds(event) && pressedWords.kept();
      if (!words || !onPageField(event)) return;
      claimReleaseClick();
      words.comment();
    };
    // The user's first edit in the field passes every error it could say to the menu's
    // list, read before the edit changes what it could say. The user chose this. The
    // pass waits for the edit's `input`: Firefox inserts typed words before it runs what
    // the `beforeinput` queued, and the repaint the pass makes would land before
    // CodeMirror reads the words, whose update throws away a DOM change it hasn't read.
    let passing: number[] = [];
    const readPassing = () => {
      passing = sayable().map((error) => error.id);
    };
    const pass = () => {
      getService(Errors).passErrors(passing);
      passing = [];
    };
    field.addEventListener("mousedown", holdCaret);
    field.addEventListener("pointerdown", pressWords, true);
    field.addEventListener("pointerup", releaseWords);
    field.addEventListener("beforeinput", readPassing, { capture: true });
    field.addEventListener("input", pass, { capture: true });
    const unhost = registerDraftHost(PAGE_DRAFT, {
      destination: () => ({
        where: pageField() ?? at.host,
        input: pageField,
        open: openPageField,
        present: () => pageBox.promise,
      }),
    });
    // The page's box goes while a thread's view holds the field, and comes back as that
    // view goes (panel-view.ts, `fieldBoxes`): the panel keeps the page draft's editing
    // session while it stands, so the box drawn again takes up the caret and history
    // the last held (records/editor-sessions.js), as the comment box keeps its own.
    const letSessionGo = getService(EditorSessions).keep(PAGE_DRAFT);
    return () => {
      field.removeEventListener("mousedown", holdCaret);
      field.removeEventListener("pointerdown", pressWords, true);
      field.removeEventListener("pointerup", releaseWords);
      field.removeEventListener("beforeinput", readPassing, { capture: true });
      field.removeEventListener("input", pass, { capture: true });
      unhost();
      letSessionGo();
    };
  }

  // The page's comment box in this chrome, as `c`, `g C`, and Resume writing find it
  // (annotations/composing/surface.js, `commentDestination`), and the selected words a
  // press on it comments on (`offer`, `selectedWords`).
  const pageComment = Object.freeze({
    get box() {
      return pageField();
    },
    open: writeOnPage,
    close: () => {},
    offer(passage: SelectedWords | null) {
      if (passage?.quote !== selectedWords.peek()?.quote) selectedWords.set(passage);
    },
  });

  return {
    fieldReading,
    modeHolds,
    errorsWaiting,
    hasFieldDraft,
    pageFieldProps,
    replyFieldProps,
    pressEnd,
    jumpWalkStop,
    savePage,
    sendPage,
    pressPageKey,
    pageField,
    replyInput,
    fieldInput,
    standingInput,
    pageComment,
    mountPageBox,
    bind,
  };
}
