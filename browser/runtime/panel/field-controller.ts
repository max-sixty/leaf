/* Field reading, editors, and field-end presses for the floating panel
   (`floating-panel.js`): owns the page comment editor, the thread reply outlet and
   options cache, empty-field readings (`fieldReading`), field-end press offers
   (`pagePress`, `reopenPress`, `stanceClose`), selection-quote pointer handoff, and
   the `pageComment` comment destination. */
import { Atom } from "/vendor/effect-ui.js";
import { annotationsHiddenAtom } from "../annotations/annotation-layer.js";
import { hint } from "../annotations/composing/field-frame.js";
import { standsAtItsBox, writesIn } from "../annotations/composing/comment-field.js";
import {
  holdsDraftWith,
  wireInput,
  writesInWith,
} from "../annotations/composing/input.js";
import { textField } from "../annotations/composing/text-field.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { readPageControls } from "../base/page-controls.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import {
  COMMENT_HINT,
  leafSays,
  REOPEN_HINT,
  REPLY_HINT,
  runOf,
  saidBy,
  voiceOf,
  voicedNodes,
  type WordPart,
  type Words as VoiceWords,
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
import { keyReading } from "../dom/keyboard/shown-keys.js";
import { versionPicker, versionsAtom } from "../features/version-picker.js";
import { comparisonBaseAtom, comparisonChangesAtom } from "../features/version.js";
import type { createThreadActions } from "../records/thread/actions.js";
import { el } from "../lib/elements.js";
import { titleWhereCut } from "../lib/tooltip.js";
import { actionName } from "../lib/icon-paths.js";
import { keeps } from "../lib/keeps.js";
import { counted, excerptWords } from "../lib/words.js";
import { sectionsInView } from "../readings/reading-place.js";
import type { BoxPress, Hint, HintView } from "../records/composition-input.js";
import {
  draftHasContent,
  draftsAtom,
  latestSavedPageDraft,
  loadDraft,
  noticeDraftKept,
  PAGE_DRAFT,
  replyContext,
  saveDraft,
  tellDraft,
} from "../records/drafts.js";
import { draftIn, mirrorDraft, shownIn } from "../records/draft-editors.js";
import { sendMessage } from "../records/draft-delivery.js";
import { parkPageDraft, type createWritingResume } from "../records/draft-resume.js";
import { threadStateAtom } from "../records/thread/state.js";
import type { DrawnThread } from "../records/thread/card.js";
import { datedWords, RESOLVED } from "../records/thread/workflow.js";
import { walkStops, walkWords, type WalkStops } from "../records/walk-position.js";
import { onUserCountAtom } from "../state/queue-api.js";
import { errorFace, errorOver, errorsAtom, Errors } from "../transport/errors.js";
import {
  answeringStepAtom,
  type FieldPress,
  Notifications,
  noticeReadingAtom,
} from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { passingWords, readField } from "./field-readings.js";
import { NEXT_ON_ME } from "./queue-walk.js";
import { stanceSays, statusContextAtom } from "./page-keys/status-context.js";
import { addressOf, pressesOf } from "./page-keys/touch-controls.js";
import {
  type ObserveFeedbackFn,
  statusNodes,
  type StatusWord,
  StopPips,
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

// The keys that would make the press's command, read through `get` from the keyboard's
// reading (page-keys/touch-controls.ts, `pressesOf`): a reading of the field that
// follows it follows them, and a press or an ask of a box reads them as they stand. The
// field's end shows the press with them, and shows no press without them, as with the
// caret in a box, or on a touchscreen, which is shown no keys (`advertisesKeys`).
const pressKeys = (press: FieldPress, get: AtomRead) =>
  press.command === null || !advertisesKeys(get) ? [] : pressesOf(get, press.command);
// Make the command `id`'s press, as its key would, wherever the caret stands.
const pressCommand = (id: string) => {
  const at = addressOf(readAtom, id);
  if (at) askKey(at);
};

// A notice's press, or a page's own (`pagePress`), stands at the field's end as
// `pressReading` reads it (annotations/composing/input.js, `BoxPress`): its action's
// word, its keys (`pressKeys`), read at each ask so a box standing it rechecks its keys
// without reading the field's words again (annotations/composing/input.js, `pressing`),
// and what it does (its own `run`, else the command it names). The user chose that the
// right side of the box is for shortcuts, so a notice's press stands there with its
// key, in the face Comment and c wear, over the notice's own line with an inked Undo
// over the field's start, the one press in the row in a face of its own.
export const pressReading = (press: FieldPress): BoxPress => ({
  word: actionName(press.action),
  get keys() {
    return pressKeys(press, readAtom);
  },
  run: press.run ?? (() => press.command !== null && pressCommand(press.command)),
});

const NO_STANDING: ReadonlySet<string> = new Set();

// What may pass in the panel's one seat, as a surface hears it: a notice while one
// shows, the Go-to filter's word while its sequence waits for a key, and a walk's
// position for a notice's moment after each step (transport/notifications.js,
// `answerStep`), in the words the screen lacks (records/walk-position.js, `walkWords`).
// `says` is what the surface's own words say of where the user stands: the page field's
// say each fact `standing` does (`STANDING`), so a notice about one of them is left to
// those words, unless the field's end shows its press, which those words don't say. The
// end shows it only with a key that would make it now (`pressKeys`), so never on a
// touchscreen. A walk over its list says its place alone; the folded leaf's peek and a
// thread's field say none.
function passingFacts(says: ReadonlySet<string>, get: AtomRead) {
  const notice = get(noticeReadingAtom);
  const { goTo, walk } = get(statusContextAtom);
  const offers = notice.press !== null && pressKeys(notice.press, get).length > 0;
  const said = notice.about !== null && !offers && says.has(notice.about);
  return {
    notice: notice.visible && !said ? notice : null,
    goTo,
    step: walk && get(answeringStepAtom) ? walkWords(walk, says) : null,
  };
}

// What passes in the panel's one seat for words that pass, as a surface of the panel
// hears it (`passingFacts`), on the page, as field-readings.js orders it
// (`passingWords`), or null. The user asked that whatever is not anchored to the page
// stand at the panel rather than against the window.
export function passing(get: AtomRead = readAtom) {
  return passingWords({ thread: false, ...passingFacts(NO_STANDING, get) });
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

const leadNodes: HintView<{ pips: WalkStops | null; lead: VoiceWords }> = (
  h,
  { pips, lead },
) => [pips && StopPips(h, pips), ...voicedNodes(h, lead)];

export interface FieldControllerOptions {
  host: HTMLElement;
  field: HTMLElement;
  threadActions: ThreadActions;
  observeFeedback: ObserveFeedbackFn;
  getStatus: (get?: AtomRead) => { summaryParts: readonly StatusWord[] };
  getTop: (get?: AtomRead) => PanelRoute | undefined;
  getTrailLength: () => number;
  isFolded: (get?: AtomRead) => boolean;
  hasPointerAtom: Atom.Atom<boolean>;
  hasActiveSearch: (get?: AtomRead) => boolean;
  streamSend: () => void;
  open: (
    route: PanelRoute,
    options?: { replace?: boolean; part?: "reply" | "thread"; travel?: boolean },
  ) => unknown;
  openPageField: () => void;
  writeOnPage: () => void;
  whenCommitted: () => Promise<void>;
  focusPageField: (source?: unknown) => void;
  resumeDraft: ReturnType<typeof createWritingResume>["resumeDraft"];
  onPageDraftCleared: () => void;
}

export function createFieldController({
  host,
  field,
  threadActions,
  observeFeedback,
  getStatus,
  getTop,
  getTrailLength,
  isFolded,
  hasPointerAtom,
  hasActiveSearch,
  streamSend,
  open,
  openPageField,
  writeOnPage,
  whenCommitted,
  focusPageField,
  resumeDraft,
  onPageDraftCleared,
}: FieldControllerOptions) {
  const { registry } = documentRuntimeFor(host.ownerDocument);
  // The open thread's reply, which the panel's view draws in the field
  // (panel-view.ts, `.lf-fp-reply-outlet`), and its editor.
  const replyOutlet = () => field.querySelector<HTMLElement>(".lf-fp-reply-outlet");
  const replyInput = () => replyOutlet()?.querySelector(TEXT_FIELD) ?? null;
  // Whether the field's draft holds words: the page's editor's, or the open thread's
  // reply draft.
  const fieldDraftAtom = Atom.make((get) => {
    const thread = getTop(get)?.thread;
    if (!thread) return holdsDraftWith(get, fieldInput(get));
    get(draftsAtom);
    return draftHasContent(replyContext(thread));
  });
  const hasFieldDraft = (get: AtomRead = readAtom) => get(fieldDraftAtom);

  // The errors the field can say now, newest first (transport/errors.js): about
  // nothing, not yet edited past, while the editor standing in the field is empty. An
  // error about the editor covers it instead, as at any box
  // (annotations/composing/input.js). A folded panel, or a view with no editor in the
  // field, can say none. The editor is the one this paint stands in the field, whether
  // or not it stands there yet: the paint that closes a thread's view reads before it
  // moves the page's editor in, and read from the DOM, the error would go unsaid for
  // that paint, and the leaf's dot would be set and cleared in one task.
  function sayable(get: AtomRead = readAtom) {
    if (isFolded(get)) return [];
    if (hasFieldDraft(get) || !fieldInput(get)) return [];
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

  // Whether a stance stands, so the row is its (`stanceName`) and the field takes no
  // words (field-readings.js, `still`), as the stance's words in the repaint frame say
  // it (status-context.js), so the field and the row's ✕ change in the same paint.
  const stanceStands = (get: AtomRead = readAtom) =>
    get(statusContextAtom).stance !== null;
  // Whether the field takes no words now (`closed`), read from the keyboard's reading as
  // the repaint frame reads it, so a command in the task that ends a stance, as a Go-to
  // destination's after `g i`, finds the field open before that frame paints it.
  const stanceHolds = (get: AtomRead) => stanceSays(get) !== null;

  // The newest error the field can say, which it says where nothing newer claims it
  // (field-readings.js, "error").
  const fieldError = (get: AtomRead = readAtom) => sayable(get)[0] ?? null;

  // Whether an error waits unseen in the menu's Errors list: one the user hasn't opened
  // the list on, which neither the field says now (`reading`) nor stands at its own
  // box. The leaf and the Errors row wear the same dot for it, so the row a press on
  // the dotted leaf opens to is the one dotted there.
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
  // words in the order they are said (`STANDING_PARTS`): the version the page shows
  // where it is older than the latest (features/version-picker.js, `shownBehind`), how many
  // changes the page marks since the version it compares with (features/version.js),
  // whose bars say only that a block changed, and that the user hid the annotation
  // layer (`g H`, annotations/annotation-layer.js), which a reload keeps, or a page
  // whose marks are hidden would read as one with none. What passes on the page field
  // leaves to these words the facts they say (`STANDING`, `passingFacts`). They stand
  // in the field's words, so the field's width never follows them, and the status
  // changing after them leaves them where they stand. Each part carries its separator
  // in its own speaker's face, so words all Leaf's keep the native placeholder
  // (`saying`). A stance is named in the row's mode chip (`stanceName`).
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

  // The way out of the stance the user is in, as the field's end offers it while the
  // stance stands, on the page and in a thread (field-readings.js, `still`): Close, a
  // press that ends the stance at once, as the ✕ beside its name does
  // (page-keys/touch-controls.js), with `esc`, the key that leaves it. It stands only
  // while Escape takes the stance off now, as the keyboard reads it (`closes`): its step
  // is the stance's way out. Where something stands over the stance, such as a thread
  // opened inside it or a widget's comment box in Design mode, Escape closes that first,
  // so Close leaves the end. A finger, shown no keys, has the ✕ as its way out, so Close
  // stands only where the page shows keys. It reads the stance from the keyboard's
  // reading, as `fieldExit` does.
  function stanceClose(get: AtomRead): BoxPress | null {
    const held = keyReading(get)?.reading.stance;
    const exit = held
      ? readPageControls(get, { exitOnly: true }).find((entry) => entry.exit)
      : null;
    if (!held || !exit || !advertisesKeys(get)) return null;
    return {
      word: actionName("close"),
      // Read at each ask, as a notice's press's key is (`pressReading`).
      get keys() {
        const reading = keyReading(readAtom)?.reading;
        const ends =
          reading?.closes && reading.stance
            ? sameAddress(reading.closes, reading.stance.exit)
            : false;
        return ends ? [spell("Escape")] : [];
      },
      run: () => exit.press?.(null),
    };
  }

  // Open latest, which the field's end offers while the page shows an older version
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
  // Like `pagePress`, it stays offered without checking keys so `wireInput` keeps watching
  // its keys across focus moves. Inside a stance it stands only for a walk begun in that
  // stance, so entering a mode over an existing walk offers `Close esc` while stepping
  // inside Comparison mode offers `Next change h`.
  function walkPress(get: AtomRead): BoxPress | null {
    const { walk } = get(statusContextAtom);
    if (!walk?.press || walk.total <= 1) return null;
    const stance = keyReading(get)?.reading.stance?.exit.command ?? null;
    if (stance && walk.stance !== stance) return null;
    return pressReading(walk.press);
  }

  // The page's own press at the field's end: Open latest while the page shows an older
  // version (`OPEN_LATEST`), else Next On Me while On Me lists anything, or null, where
  // Comment and c stand (`pageOffer`). It comes and goes with the server's reading
  // rather than with the user's input, so while the pointer rests on the panel the
  // field's end keeps what it showed, and takes the change at the user's next input or
  // once the pointer leaves: a press arriving there would stand where the user was
  // about to press another (browser/AGENTS.md, "The page holds still under the user's
  // aim"). A notice's press needs no such hold: it comes and goes with its words, which
  // say why the end changed (transport/notifications.js, `showNotice`).
  const pageOfferAtom = Atom.make((get): FieldPress | null =>
    isLatestVersionOffered(get(versionsAtom))
      ? OPEN_LATEST
      : get(onUserCountAtom)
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

  // Reopen (`R`) at a resolved thread's field end, offered only while focus stands in
  // the panel so a resolved margin card open elsewhere on the page cannot lend its key
  // or take the click.
  const reopenPress = (): BoxPress => ({
    word: actionName(REOPEN_THREAD.action),
    get keys() {
      return currentLocationIn(readAtom, host)
        ? pressKeys(REOPEN_THREAD, readAtom)
        : [];
    },
    run: () => {
      if (currentLocationIn(readAtom, host) && REOPEN_THREAD.command !== null)
        pressCommand(REOPEN_THREAD.command);
    },
  });

  // What the empty field says and what its end offers, as field-readings.js orders the
  // readings, from the moment's facts for the field asked about: the page's (`key`
  // null) or an open thread's reply box. `drawn` is the thread as its view draws it,
  // which the reply box's words read (`replyOptionsFor`).
  function fieldReading(
    key: string | null,
    input: Element | null,
    drawn: DrawnThread | null = null,
    get: AtomRead = readAtom,
  ): FieldReading {
    const thread = key ? threadByKey(key, get(threadStateAtom)) : null;
    // A retained field can repaint between a thread leaving the reading and its route
    // being retired. Its native row survives that interval, not its turn.
    if (key && !thread) return ABSENT;
    const page = !key;
    const { notice, goTo, step } = passingFacts(page ? STANDING : NO_STANDING, get);
    // The walk's pips lead the page's field for as long as a walk whose stops have marks
    // stands (records/walk-position.js, `walkStops`), before whatever the field says, so
    // they keep their place at the field's start while the user steps and while a notice
    // or selected words pass. They stand in for the walk's position in words, which the
    // user found they made redundant, so the field goes on saying what it would without
    // the walk. An open thread's field draws them in its lead (`turnLead`). A stop that
    // joins or leaves on its own slides the words after them a pip's width, which the
    // user chose over pips after the words, where they would jump at each step as the
    // words before them changed length (`BoxHint`, annotations/composing/field-frame.js).
    const { walk } = get(statusContextAtom);
    const pips = page && walk ? walkStops(walk) : null;
    const fault = fieldError(get);
    // An error about a draft the field says only while no box on screen holds the draft
    // (`sayable`), with what it adds there.
    const error = fault && errorFace(fault, fault.draft !== null);
    const picked = page ? get(selectedWords.atom) : null;
    const pageOffer = page ? get(heldOfferAtom) : null;
    const reading = readField({
      thread: !page,
      keys: advertisesKeys(get),
      writing: writesInWith(get, input) || writesIn(get, input),
      error: error && {
        message: error.message,
        press: error.press?.stands(get) ? pressReading(error.press) : null,
      },
      selected: picked ? excerptWords(picked.quote, 60) : null,
      notice: notice && {
        message: notice.message,
        press: notice.press ? pressReading(notice.press) : null,
        news: notice.news,
      },
      goTo,
      step: pips ? null : step,
      still: stanceStands(get),
      standing: () => (page ? standing(get) : []),
      destination: () => whereTo(drawn ?? thread),
      status: () => getStatus(get).summaryParts,
      close: () => stanceClose(get),
      walkPress: () => walkPress(get),
      pagePress: () => (pageOffer ? pressReading(pageOffer) : null),
      threadPress: () => ((drawn ?? thread)?.resolved ? reopenPress() : null),
    });
    return { ...reading, pips };
  }

  // What stands before an open thread's reply while the field says it, beside the leaf
  // (annotations/composing/input.js, `hintLead`): a walk's pips where it has them
  // (`fieldReading`), which stand in for its position's words, the thread's word, as
  // Threads says it, then a walk's position where it has no pips. The thread walk
  // standing on this thread says only its place, "11 of 11", since the view names the
  // thread; any other walk says what the screen lacks with no words standing before it
  // (records/walk-position.js, `walkWords`), so a comparison's changes are named here,
  // "Change 1 of 5 since v2".
  // The agent's own line, a to-do's title or a start's, stays in the thread, where the
  // working message says it. A notice or the Go-to word, which pass in a moment, take
  // its place. The thread's word is the one its view draws (`drawn`), held news
  // included, as its Resolve says it. The stance the user is in stands in the mode
  // chip, beside its ✕ (`panelProps`, drawn by `FloatingPanelView`).
  // The editor draws it from its data (`leadNodes`); null, where the field says no
  // turn, draws nothing.
  function turnLead(
    key: string | null,
    input: Element | null,
    drawn: DrawnThread,
    get: AtomRead = readAtom,
  ): Hint | null {
    if (fieldReading(key, input, null, get).says !== "turn") return null;
    const thread = threadByKey(key, get(threadStateAtom));
    const { walk } = get(statusContextAtom);
    const position = !walk
      ? ""
      : walk.kind === "thread" && walk.target === thread?.id
        ? walk.place
        : walkWords(walk, NO_STANDING);
    // A walk gone on to the page, leaving the thread's view open above the stop it
    // reached (`clearFor`), names that stop alone: the user is at it now, not at this
    // thread's turn.
    const away = Boolean(position) && !currentLocationIn(get, host);
    const settled = drawn.resolvedBy ? leafSays(drawn.resolvedBy) : RESOLVED;
    const word = away
      ? null
      : drawn.resolved
        ? settled
        : drawn.attention && datedWords(drawn.attention.word, drawn.attention.since);
    const pips = walk && position ? walkStops(walk) : null;
    const said = pips ? "" : position;
    const lead = !word
      ? said && leafSays(said)
      : [...runOf(word), ...(said ? [leafSays(` · ${said}`)] : [])];
    return lead || pips ? hint(leadNodes, { pips, lead: lead || [] }) : null;
  }

  // The words a hint says, as its editor draws them from the hint's data (`fieldHint`,
  // `turnLead`): each drawing is one function for the panel's life, so a paint that
  // gives equal data draws nothing.
  const panelStatusNodes = (
    h: Parameters<typeof statusNodes<never>>[0],
    words: StatusWord | readonly StatusWord[],
  ) => statusNodes(h, words, observeFeedback);
  const standingNodes: HintView<{
    pips: WalkStops | null;
    standing: readonly WordPart[];
    rest: readonly StatusWord[];
  }> = (h, { pips, standing: lead, rest }) => [
    pips && StopPips(h, pips),
    lead.length
      ? h.span
          .key("standing")
          .class("lf-fp-standing")
          .children(panelStatusNodes(h, lead))
      : null,
    ...panelStatusNodes(h, rest),
  ];

  // An editor's empty words, as its own paint draws them
  // (annotations/composing/input.js, `hint`), which marks the editor with whose reading
  // they are, so the face the theme gives that reading changes in the same paint as the
  // words (floating-panel.css). Words all one speaker says, such as an error or Leaf's
  // own state, mark the editor with that voice, which its placeholder's part wears
  // whole (`voiceOf`).
  function saying(
    key: string | null,
    input: Element | null,
    drawn: DrawnThread | null = null,
  ) {
    const { text, attrs } = sayingFace(key, input, drawn);
    if (input)
      for (const [name, value] of Object.entries(attrs)) keeps(input, name, value);
    return text;
  }
  // What `saying` writes on the editor, as attributes a view draws on it.
  function sayingFace(
    key: string | null,
    input: Element | null,
    drawn: DrawnThread | null = null,
    get: AtomRead = readAtom,
  ) {
    const { says, words, offers } = fieldReading(key, input, drawn, get);
    return {
      text: wordsText(words),
      attrs: {
        "data-lf-says": says,
        "data-lf-voice": voiceOf(words),
        "data-lf-offers": offers ? "" : null,
      },
    };
  }

  // The empty words drawn as parts in the editor's light tree, in their speakers'
  // faces, where the status's exposure registers the agent's sentence (`statusNodes`)
  // and the field's `title` reads which words the field cuts (`pageEditor`), neither of
  // which reaches the native placeholder inside the editor's closed tree: the status,
  // with where the user stands drawn apart before it, so the ink a status that asks
  // wears stays the status's (floating-panel.css). The editor draws them from their
  // data (`standingNodes`). Null, for no words, leaves the native placeholder.
  function fieldHint(
    key: string | null,
    input: Element | null,
    drawn: DrawnThread | null = null,
    get: AtomRead = readAtom,
  ): Hint | null {
    const { says, words, lead, pips } = fieldReading(key, input, drawn, get);
    if (!wordsText(words) && !pips) return null;
    const parts = [words].flat();
    const leadParts = says === "status" ? lead : [];
    return hint(standingNodes, {
      pips,
      standing: leadParts,
      rest: parts.slice(leadParts.length),
    });
  }

  // The page's own editor: the field where no thread is open.
  let general: {
    box: HTMLDivElement;
    input: ReturnType<typeof textField>;
    sync: () => void;
  } | null = null;
  function pageEditor() {
    if (general) return general;
    const input = textField();
    input.name = "comment";
    input.dataset.lfCommand = "comment.page";
    // The field reads its words whole where it cuts them short (floating-panel.js, "The
    // row").
    titleWhereCut(input);
    const box = el("div", "lf-fp-box");
    box.append(input);
    input.value = loadDraft(PAGE_DRAFT)?.text ?? "";
    // The first render reads this editor through the panel's field selectors.
    general = { box, input, sync: () => sync() };
    const sync = wireInput(input, {
      // The page's own field stands for the panel's life.
      lasting: true,
      hint: () => saying(null, input),
      hintParts: () => fieldHint(null, input),
      // The one press the moment offers at the field's end (field-readings.js, `end`).
      enters: () => fieldReading(null, input).end,
      // While a stance stands the field takes no words (field-readings.js, `still`).
      closed: stanceHolds,
      cornerAtRest: () => false,
      // Named for what a press there does, as the field's reading says it, once the
      // editor this builds is the one the reading reads.
      accessibleName: () =>
        general && fieldReading(null, input).says === "selection"
          ? "Comment on the selection"
          : PAGE_FIELD_NAME,
      sends: "send",
      sendClass: "lf-fp-send",
      keys: {
        rows: (get, field) => [
          {
            command: "comment.page.draft",
            title: field.empty(get) ? "restore draft" : "save draft",
            keys: ["Mod+Shift+s"],
            does: stanceHolds(get) ? "unavailable" : "runs",
          },
        ],
        press: () => {
          const draft = draftIn(input);
          if (errorOver(readAtom, input, draft)) {
            getService(Errors).passErrorsAt(input, draft);
            return;
          }
          if (sync.value().trim()) {
            if (!parkPageDraft(readCaret(input))) return;
            noticeDraftKept();
            letGo(host);
            return;
          }
          const saved = latestSavedPageDraft();
          if (!saved) {
            getService(Notifications).notice("No saved drafts");
            return;
          }
          void resumeDraft(saved, { travel: false });
        },
      },
      save: (text) => {
        saveDraft(PAGE_DRAFT, text);
        tellDraft(PAGE_DRAFT, text);
      },
      send: (_text, raw, owns) => {
        streamSend();
        // A page comment has no passage, so it records the sections on screen as the
        // user sends it (readings/reading-place.js, `sectionsInView`).
        const viewing = sectionsInView();
        let route: PanelRoute | null = null;
        const handle = sendMessage(
          PAGE_DRAFT,
          owns,
          (attempt) =>
            threadActions.create({
              attempt,
              text: raw,
              ...(viewing.length && { viewing }),
            })?.delivery,
          // A refusal takes back the thread the send drew, which the server never held,
          // and its view closes with it (`missingThreadAtom`); the words go back to the page's
          // draft. Unless the user has opened another view since, the field stands for
          // the page again holding them, and the user who has done nothing since in it
          // (records/draft-delivery.js, `sendMessage`).
          () => {
            if (getTrailLength() && getTop() !== route) return;
            focusPageField(document.documentElement);
          },
        );
        if (!handle) return;
        // A page comment starts a thread, keyed by the attempt that sent it, which the
        // panel opens, its reply in the same field, and the send lands the user on its
        // view, as every send leaves its box for its thread (records/thread/landing.js,
        // `landSent`).
        route = { view: "thread", thread: handle.attempt };
        open(route, { replace: true, part: "thread", travel: false });
      },
    });
    sync();
    registry.subscribe(
      Atom.make((get) => holdsDraftWith(get, input)),
      (has) => {
        if (!has) onPageDraftCleared();
      },
    );
    // Resume writing (`g i`) comes back to the page's words here, in the panel.
    mirrorDraft(input, sync, PAGE_DRAFT, {
      retained: true,
      resume: () => ({
        where: input,
        input: () => input,
        open: openPageField,
        present: whenCommitted,
      }),
    });
    return general;
  }

  // A thread's reply is the reply box every thread card has (records/thread/replies.js),
  // which the card stands in the field the panel gives it (records/thread/card.js,
  // `PanelThread`), so ↑ to the user's last message, the draft's editing session and
  // Send work as in a card.
  // The panel says what the empty box reads, and a send leaves the user on the view, as
  // in a card (records/thread/landing.js, `landSent`), landing the view at its end. A
  // resolved thread keeps its reply box, whose empty field says Resolved before Reply,
  // and a reply reopens the thread, as the user expects and as every thread card does.
  // Rejected: a field that takes no words there and says only Resolved, so writing in a
  // resolved thread takes Reopen first.
  const replyFace = (key: string, drawn: DrawnThread | null, get: AtomRead) => {
    const input = replyInput();
    const reading = fieldReading(key, input, drawn, get);
    const { text, attrs } = sayingFace(key, input, drawn, get);
    const end = reading.end;
    return {
      thread: key,
      // The thread's view hands its words the thread as it draws it (`drawn`).
      hint: text,
      hintParts: fieldHint(key, input, drawn, get),
      hintLead: drawn ? turnLead(key, input, drawn, get) : null,
      // A notice passing over the thread's field offers its press at the field's end,
      // as over the page's (field-readings.js, `end`).
      enters:
        end === null || typeof end === "string"
          ? end
          : { word: end.word, keys: [...end.keys] },
      closed: stanceHolds(get),
      label: `Reply to ${threadTitle(key, get(threadStateAtom))}`,
      attrs,
    };
  };
  // The press the thread's field offers at its end, as its box drew it.
  const pressReplyRest = (key: string, drawn: DrawnThread | null) => {
    const end = fieldReading(key, replyInput(), drawn).end;
    if (end !== null && typeof end !== "string") end.run();
  };

  // The editor standing in the row now, the page's or the open thread's reply, which
  // still shows its words while a search takes the keys (`standingInput`); the editor
  // the user writes in, which is none while search owns the field (`fieldInput`). Each
  // is read through `get`, or once with `readAtom`.
  const standingInput = (get: AtomRead = readAtom) => {
    const top = getTop(get);
    return top?.thread
      ? threadOf(top, get(threadStateAtom))
        ? replyInput()
        : null
      : pageEditor().input;
  };
  const fieldInput = (get: AtomRead = readAtom) =>
    hasActiveSearch(get) ? null : standingInput(get);

  // Holding the caret, the slot runs to the panel's edges and wears the ring there
  // (floating-panel.css), so its padding reads as the field's: a press on it keeps the
  // focus the words hold.
  field.addEventListener("mousedown", (event) => {
    if (event.target === event.currentTarget) event.preventDefault();
  });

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
  const quotedWords = () =>
    general &&
    fieldInput() === general.input &&
    fieldReading(null, general.input).says === "selection"
      ? selectedWords.peek()
      : null;
  field.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary || !general || !event.composedPath().includes(general.input))
        return;
      const words = quotedWords();
      if (!words) return;
      pressedWords.keep(event, words);
      event.preventDefault();
    },
    true,
  );
  field.addEventListener("pointerup", (event) => {
    const words = pressHolds(event) && pressedWords.kept();
    if (!words || !general || !event.composedPath().includes(general.input)) return;
    claimReleaseClick();
    words.comment();
  });
  // The user's first edit in the field passes every error it could say to the menu's
  // list, read before the edit changes what it could say. The user chose this.
  field.addEventListener(
    "beforeinput",
    () => getService(Errors).passErrors(sayable().map((error) => error.id)),
    { capture: true },
  );

  // The page's comment box in this chrome, as `c`, `g C`, and Resume writing find it
  // (annotations/composing/surface.js, `commentDestination`), and the selected words a
  // press on it comments on (`offer`, `selectedWords`).
  const pageComment = Object.freeze({
    get box() {
      return pageEditor().input;
    },
    open: writeOnPage,
    close: () => {},
    sync: () => pageEditor().sync(),
    offer(passage: SelectedWords | null) {
      if (passage?.quote !== selectedWords.peek()?.quote) selectedWords.set(passage);
    },
  });

  return {
    fieldReading,
    stanceHolds,
    errorsWaiting,
    hasFieldDraft,
    pageEditor,
    replyOutlet,
    replyInput,
    replyFace,
    pressReplyRest,
    fieldInput,
    standingInput,
    pageComment,
  };
}
