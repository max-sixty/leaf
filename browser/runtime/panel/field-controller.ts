/* Field reading, editors, and field-end presses for the floating panel
   (`floating-panel.js`): owns the page comment editor, the thread reply outlet and
   options cache, empty-field readings (`fieldReading`), field-end press offers
   (`pagePress`, `reopenPress`, `stanceClose`), held early-key words, selection-quote
   pointer handoff, and the `pageComment` comment destination. */
import type { View } from "@effect/ui";
import { signal } from "/vendor/signals-core.js";
import { hint } from "../annotations/composing/field-frame.js";
import {
  type createCompositionInputs,
  draftOf,
  standsAtItsBox,
  writesIn,
} from "../annotations/composing/input.js";
import { textField } from "../annotations/composing/text-field.js";
import { pageControls } from "../base/page-controls.js";
import {
  COMMENT_HINT,
  leafSays,
  REOPEN_HINT,
  REPLY_HINT,
  type Said,
  saidBy,
  voiceOf,
  voicedNodes,
  wordsText,
} from "../base/voice.js";
import { TEXT_FIELD } from "../dom/control-selectors.js";
import {
  claimReleaseClick,
  currentLocationIn,
  inputCount,
  pressHolds,
  pressRecords,
} from "../dom/focus.js";
import {
  advertisesKeys,
  spell,
  titleOf as rowTitle,
} from "../dom/keyboard/bindings.js";
import { commandKeysNow } from "../dom/keyboard/control-keys.js";
import {
  escapeInvocation,
  innermostStance,
  pressCommand,
} from "../dom/keyboard/dispatch.js";
import { versionPicker } from "../features/version-picker.js";
import {
  comparisonBase,
  comparisonChanges,
  versionsReading,
} from "../features/version.js";
import type { mountApplication } from "../host/application.js";
import { el } from "../lib/elements.js";
import { actionName } from "../lib/icon-paths.js";
import { keeps } from "../lib/keeps.js";
import { counted, excerptWords } from "../lib/words.js";
import { sectionsInView } from "../readings/reading-place.js";
import type { BoxPress, Hint, HintView } from "../records/composition-input.js";
import {
  loadDraft,
  mirrorDraft,
  PAGE_DRAFT,
  saveDraft,
  sendMessage,
  tellDraft,
} from "../records/drafts.js";
import { threadName } from "../records/thread/messages.js";
import { threadNamed } from "../records/thread/state.js";
import type { DrawnThread, ThreadReplyOptions } from "../records/thread/thread-card.js";
import { RESOLVED } from "../records/thread/workflow.js";
import { walkWords } from "../records/walk-position.js";
import type { Words } from "../state/activity-words.js";
import { onUserCount } from "../state/queue-api.js";
import { errorsReading, passErrors } from "../transport/errors.js";
import {
  answeringStep,
  type NoticePress,
  noticeReading,
} from "../transport/notifications.js";
import { passingWords, readField } from "./field-readings.js";
import { stanceWords, statusContextReading } from "./page-keys/status-context.js";
import {
  type ObserveFeedbackFn,
  statusNodes,
  type StatusWord,
} from "./panel-helpers.js";
import type { PanelRoute } from "./panel-routes.js";

type Application = NonNullable<ReturnType<typeof mountApplication>>;
type FieldPress = Omit<NoticePress, "stands">;
type SelectedWords = { quote: string; comment: () => unknown };

// The page's field's name where no selection is offered, which the field the document
// serves wears too (`panelProps(true)`, drawn by `FloatingPanelView`).
export const PAGE_FIELD_NAME = "Comment on the page";

// The field's end at rest while On Me lists anything (`pageOffer`): the walk's route
// `m` takes (queue-walk.js). No notice carries it, so it has no `stands`; `pageOffer`
// decides when it stands.
const NEXT_ON_ME: FieldPress = { action: "next-on-me", command: "queue.next" };
const REOPEN_THREAD: FieldPress = {
  action: "reopen",
  command: "thread.resolution.reopen",
};

// The keys that would make the press's command (control-keys.js, `commandKeysNow`).
// The field's end shows the press with them, and shows no press without them, as on a
// touchscreen or with the caret in a box.
const pressKeys = (press: FieldPress) =>
  press.command === null ? [] : commandKeysNow(press.command);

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
    return pressKeys(press);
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
// end shows it only with a key that would make it now (control-keys.js,
// `commandKeysNow`), so never on a touchscreen. A walk over its list says its place
// alone; the folded leaf's peek and a thread's field say none.
function passingFacts(says: ReadonlySet<string>) {
  const notice = noticeReading();
  const { goTo, walk } = statusContextReading();
  const offers = notice.press !== null && pressKeys(notice.press).length > 0;
  const said = notice.about !== null && !offers && says.has(notice.about);
  return {
    notice: notice.visible && !said ? notice : null,
    goTo,
    step: walk && answeringStep() ? walkWords(walk, says) : null,
  };
}

// What passes in the panel's one seat for words that pass, as a surface of the panel
// hears it (`passingFacts`), on the page, as field-readings.js orders it
// (`passingWords`), or null. The user asked that whatever is not anchored to the page
// stand at the panel rather than against the window.
export function passing() {
  return passingWords({ thread: false, ...passingFacts(NO_STANDING) });
}

export const heldText = (words: HeldWords) =>
  words.map((part) => (typeof part === "string" ? part : part.key)).join("");

const ABSENT: ReturnType<typeof readField> = Object.freeze({
  says: "absent",
  words: [],
  lead: [],
  end: "",
  offers: false,
});

// What the focused field says: the word it says at rest, as every comment box does
// with the caret in, which the user chose over naming where the words go, which a box
// beside its target or in its card repeats and cuts short. A reply to a resolved thread
// still says that it reopens it (events.md), since the Resolved that says so at rest
// goes with the caret.
const whereTo = (thread: { resolved: unknown } | null) =>
  leafSays(!thread ? COMMENT_HINT : thread.resolved ? REOPEN_HINT : REPLY_HINT);

const leadNodes: HintView<Words> = (h, lead) => voicedNodes(h, lead);

export interface FieldControllerOptions {
  host: HTMLElement;
  field: HTMLElement;
  wireInput: ReturnType<typeof createCompositionInputs>["wireInput"];
  threadActions: Application["threadActions"];
  annotationsHidden: () => boolean;
  observeFeedback: ObserveFeedbackFn;
  getStatus: () => { summaryParts: readonly StatusWord[] };
  getTop: () => PanelRoute | undefined;
  getTrailLength: () => number;
  hasPointer: () => boolean;
  isDrafted: () => boolean;
  hasActiveSearch: () => boolean;
  latestCommandId: string;
  latestOffered: () => boolean;
  streamSend: () => void;
  open: (
    route: PanelRoute,
    options?: { replace?: boolean; part?: "reply" | "thread"; travel?: boolean },
  ) => unknown;
  openPageField: () => void;
  writeOnPage: () => void;
  paint: () => Promise<void>;
  whenCommitted: () => Promise<void>;
  setCaretToField: () => void;
  onReplySent: (key: string) => void;
}

export function createFieldController({
  host,
  field,
  wireInput,
  threadActions,
  annotationsHidden,
  observeFeedback,
  getStatus,
  getTop,
  getTrailLength,
  hasPointer,
  isDrafted,
  hasActiveSearch,
  latestCommandId,
  latestOffered,
  streamSend,
  open,
  openPageField,
  writeOnPage,
  paint,
  whenCommitted,
  setCaretToField,
  onReplySent,
}: FieldControllerOptions) {
  const threadByKey = (key: string | null | undefined) =>
    key ? threadNamed(key) : null;
  const threadOf = (route: PanelRoute | null | undefined) =>
    route?.thread ? threadByKey(route.thread) : null;
  const threadTitle = (key: string) => {
    const thread = threadByKey(key);
    return thread ? threadName(thread) : "this thread";
  };

  // The errors the field can say now, newest first (transport/errors.js): about
  // nothing, not yet edited past, while the editor standing in the field is empty. An
  // error about the editor covers it instead, as at any box
  // (annotations/composing/input.js). A folded panel, or a view with no editor in the
  // field, can say none. The editor is the one this paint stands in the field, whether
  // or not it stands there yet: the paint that closes a thread's view reads before it
  // moves the page's editor in, and read from the DOM, the error would go unsaid for
  // that paint, and the leaf's dot would be set and cleared in one task.
  function sayable() {
    const input = host.dataset.lfRest === "mark" ? null : fieldInput();
    if (!input || draftOf(input) !== "") return [];
    return errorsReading().filter((error) => !error.passed && error.subject === null);
  }

  // The words selected on the page that a press on the page's field comments on, as
  // the response surface offers them (annotations/composing/surface.js,
  // `offerSelection`): their `quote`, and the `comment` that opens the comment on them.
  // Null while none stand.
  let selectedWords: SelectedWords | null = null;

  // What the keys the bootstrap holds while the page loads say, until the runtime takes
  // them (bootstrap.js, `holdEarlyKeys`), or null while none are shown. They are the
  // user's latest keys and say what became of them, so the field says them in place of
  // whatever else it would but an error, which says why the page may not get ready, and
  // offers no press at its end while they wait, where a key would only join them. The
  // mode chip says them where an error or a draft takes the field's words, and the
  // folded leaf's peek as it says a notice.
  // Before the panel stands, the row the document served shows them (`panelProps(true)`,
  // drawn by `FloatingPanelView`), which goes as the panel offers its field (`mount`).
  const heldWords = signal<HeldWords | null>(null);

  // Whether a stance stands, so the row is its (`stanceName`) and the field takes no
  // words (field-readings.js, `still`), as the stance's words in the repaint frame say
  // it (status-context.js), so the field and the row's ✕ change in the same paint.
  const stanceStands = () => statusContextReading().stance !== null;
  // Whether the field takes no words now (`closed`), read from the dispatcher as the
  // repaint frame reads it, so a command in the task that ends a stance, as a Go-to
  // destination's after `g i`, finds the field open before that frame paints it.
  const stanceHolds = () => stanceWords(innermostStance()?.scope) !== null;

  // The newest error the field can say, which it says where nothing newer claims it
  // (field-readings.js, "error").
  const fieldError = () => sayable()[0] ?? null;

  // Whether an error waits unseen in the menu's Errors list: one the user hasn't opened
  // the list on, which neither the field says now (`reading`) nor stands at its own
  // box. The leaf and the Errors row wear the same dot for it, so the row a press on
  // the dotted leaf opens to is the one dotted there.
  function errorsWaiting(reading: ReturnType<typeof fieldReading> | null) {
    const said = reading?.says === "error" ? fieldError() : null;
    return errorsReading().some(
      (error) => !error.seen && error !== said && !standsAtItsBox(error),
    );
  }

  // Where the user stands on the page, which leads the page field's words for as long
  // as the user's own choice stands (field-readings.js, `lead`), each fact with its
  // words in the order they are said (`STANDING_PARTS`): the version the page shows
  // where it is older than the latest (features/version.js, `shownBehind`), how many
  // changes the page marks since the version it compares with (features/version.js),
  // whose bars say only that a block changed, and that the user hid the annotation
  // layer (`g H`, annotations/annotation-layer.js), which a reload keeps, or a page
  // whose marks are hidden would read as one with none. What passes on the page field
  // leaves to these words the facts they say (`STANDING`, `passingFacts`). They stand
  // in the field's words, so the field's width never follows them, and the status
  // changing after them leaves them where they stand. Each part carries its separator
  // in its own speaker's face, so words all Leaf's keep the native placeholder
  // (`saying`). A stance is named in the row's mode chip (`stanceName`).
  const STANDING_PARTS: readonly [string, () => ReturnType<typeof leafSays> | null][] =
    [
      [
        "version",
        () => {
          const { shown } = versionsReading().latest;
          return shown === null ? null : leafSays(shown);
        },
      ],
      [
        "comparison",
        () => {
          const base = comparisonBase();
          return base
            ? leafSays(
                `${counted(comparisonChanges().length, "change")} since ${base.name}`,
              )
            : null;
        },
      ],
      [
        "annotations",
        () => (annotationsHidden() ? leafSays("Annotations hidden") : null),
      ],
    ];
  const STANDING = new Set(STANDING_PARTS.map(([about]) => about));
  function standing() {
    return STANDING_PARTS.map(([, words]) => words())
      .filter((part) => part !== null)
      .map((part) => saidBy(part.voice, `${part.text} · `));
  }

  // The way out of the stance the user is in, as the field's end offers it while the
  // stance stands, on the page and in a thread (field-readings.js, `still`): Close, a
  // press that ends the stance at once, as the ✕ beside its name does
  // (page-keys/touch-controls.js), with `esc`, the key that leaves it. It stands only
  // while Escape takes the stance off now, as the dispatcher reads it
  // (`escapeInvocation`): its step is the stance's exit, or one titled as that exit,
  // the ladder's step for the stance. Where something stands over the stance, such as a
  // thread opened inside it or a widget's comment box in Design mode, Escape closes
  // that first, so Close leaves the end. A finger, shown no keys, has the ✕ as its way
  // out, so Close stands only where the page shows keys. It asks the dispatcher whether
  // a stance stands now (`innermostStance`), as `fieldExit` does.
  function stanceClose(): BoxPress | null {
    const held = innermostStance();
    const exit = held ? pageControls().find((entry) => entry.exit) : null;
    if (!held || !exit || !advertisesKeys()) return null;
    return {
      word: actionName("close"),
      // Read at each ask, as a notice's press's key is (`pressReading`).
      get keys() {
        const escape = escapeInvocation();
        const ends =
          escape !== null &&
          (escape.row === held.exit || rowTitle(escape.row) === rowTitle(held.exit));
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
  // (`latestRow`), which opens the live page as the press does, where a version's digit
  // there opens that version pinned. The menu's row that opens the latest offers it too.
  const OPEN_LATEST: FieldPress = {
    action: "open-latest",
    command: latestCommandId,
    // The press puts nothing away: a revision installed under an open thread hands back
    // the reply being written there (features/version.js, `restoreEditingContinuity`).
    run: () => versionPicker.latest(),
  };

  // The page's own press at the field's end: Open latest while the page shows an older
  // version (`OPEN_LATEST`), else Next On Me while On Me lists anything, or null, where
  // Comment and c stand (`pageOffer`). It comes and goes with the server's reading
  // rather than with the user's input, so while the pointer rests on the panel the
  // field's end keeps what it showed, and takes the change at the user's next input or
  // once the pointer leaves: a press arriving there would stand where the user was
  // about to press another (browser/AGENTS.md, "The page holds still under the user's
  // aim"). A notice's press needs no such hold: it comes and goes with its words, which
  // say why the end changed (transport/notifications.js, `showNotice`).
  const pageOffer = (): FieldPress | null =>
    latestOffered() ? OPEN_LATEST : onUserCount() ? NEXT_ON_ME : null;
  let shownOffer: FieldPress | null = null;
  let offerShownAt = -1;
  function pagePress(): BoxPress | null {
    if (!hasPointer() || inputCount() !== offerShownAt) {
      shownOffer = pageOffer();
      offerShownAt = inputCount();
    }
    return shownOffer ? pressReading(shownOffer) : null;
  }
  const pageOfferChanged = () => shownOffer !== pageOffer();

  // Reopen (`R`) at a resolved thread's field end, offered only while focus stands in
  // the panel so a resolved margin card open elsewhere on the page cannot lend its key
  // or take the click.
  const reopenPress = (): BoxPress => ({
    word: actionName(REOPEN_THREAD.action),
    get keys() {
      return currentLocationIn(host) ? pressKeys(REOPEN_THREAD) : [];
    },
    run: () => {
      if (currentLocationIn(host) && REOPEN_THREAD.command !== null)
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
  ) {
    const thread = key ? threadByKey(key) : null;
    // A retained field can repaint between a thread leaving the reading and its route
    // being retired. Its native row survives that interval, not its turn.
    if (key && !thread) return ABSENT;
    const held = heldWords.value;
    const page = !key;
    const { notice, goTo, step } = passingFacts(page ? STANDING : NO_STANDING);
    const error = fieldError();
    return readField({
      thread: !page,
      keys: advertisesKeys(),
      writing: writesIn(input),
      error: error && {
        message: error.message,
        press: error.press?.stands() ? pressReading(error.press) : null,
      },
      held: held && heldText(held),
      selected: page && selectedWords ? excerptWords(selectedWords.quote, 60) : null,
      notice: notice && {
        message: notice.message,
        press: notice.press ? pressReading(notice.press) : null,
        news: notice.news,
      },
      goTo,
      step,
      still: stanceStands(),
      standing: () => (page ? standing() : []),
      destination: () => whereTo(drawn ?? thread),
      status: () => getStatus().summaryParts,
      close: stanceClose,
      pagePress,
      threadPress: () => ((drawn ?? thread)?.resolved ? reopenPress() : null),
    });
  }

  // What stands before an open thread's reply while the field says it, beside the leaf
  // (annotations/composing/input.js, `hintLead`): the thread's word, as Threads says
  // it, then a walk's position. The thread walk standing on this thread says only its
  // place, "11 of 11", since the view names the thread; any other walk says what the
  // screen lacks with no words standing before it (records/walk-position.js,
  // `walkWords`), so a comparison's changes are named here, "Change 1 of 5 since v2".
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
  ): Hint | null {
    if (fieldReading(key, input).says !== "turn") return null;
    const thread = threadByKey(key);
    const { walk } = statusContextReading();
    const position = !walk
      ? ""
      : walk.kind === "thread" && walk.target === thread?.id
        ? walk.place
        : walkWords(walk, NO_STANDING);
    // A walk gone on to the page, leaving the thread's view open above the stop it
    // reached (`clearFor`), names that stop alone: the user is at it now, not at this
    // thread's turn.
    const away = Boolean(position) && !currentLocationIn(host);
    const settled = drawn.resolvedBy ? leafSays(drawn.resolvedBy) : RESOLVED;
    const word = away ? null : drawn.resolved ? settled : drawn.attention?.word;
    const lead = !word
      ? position && leafSays(position)
      : [word, ...(position ? [leafSays(` · ${position}`)] : [])];
    return lead ? hint(leadNodes, lead) : null;
  }

  // The words a hint says, as its editor draws them from the hint's data (`fieldHint`,
  // `turnLead`): each drawing is one function for the panel's life, so a paint that
  // gives equal data draws nothing.
  const panelStatusNodes = (
    h: Parameters<typeof statusNodes<never>>[0],
    words: Words,
  ) => statusNodes(h, words, observeFeedback);
  const heldNodes: HintView<HeldWords> = (h, held) => {
    const nodes: (string | View.Content<never>)[] = [];
    for (const part of held)
      if (typeof part === "string") nodes.push(...panelStatusNodes(h, leafSays(part)));
      else nodes.push(h.kbd.class("lf-key-badge lf-held-key").children(part.key));
    return nodes;
  };
  const standingNodes: HintView<{
    standing: readonly (string | Said)[];
    rest: Words;
  }> = (h, { standing: lead, rest }) => [
    lead.length
      ? h.span
          .key("standing")
          .class("lf-fp-standing")
          .children(...panelStatusNodes(h, lead))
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
    const { says, words, offers } = fieldReading(key, input, drawn);
    if (input) {
      keeps(input, "data-lf-says", says);
      keeps(input, "data-lf-voice", voiceOf(words));
      keeps(input, "data-lf-offers", offers ? "" : null);
    }
    return wordsText(words);
  }

  // The empty words drawn as parts in the editor's light tree, in their speakers'
  // faces, where the status's exposure registers the agent's sentence (`statusNodes`)
  // and the field's preview reads which words the field cuts (`pageEditor`), neither of
  // which reaches the native placeholder inside the editor's closed tree: held keys as
  // chips, or the status, with where the user stands drawn apart before it, so the ink
  // a status that asks wears stays the status's (floating-panel.css). The editor draws
  // them from their data (`heldNodes`, `standingNodes`). Null, for no words, leaves the
  // native placeholder.
  function fieldHint(
    key: string | null,
    input: Element | null,
    drawn: DrawnThread | null = null,
  ): Hint | null {
    const { says, words, lead } = fieldReading(key, input, drawn);
    const held = heldWords.value;
    if (says === "held" && held) return hint(heldNodes, held);
    if (!wordsText(words)) return null;
    const parts = [words].flat();
    const leadParts = says === "status" ? lead : [];
    return hint(standingNodes, {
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
    // Pointing at the field reads its words whole where it cuts them short
    // (floating-panel.js, "The row"); annotations/preview-reading.js drops words the field shows
    // whole (`beyondFace`). A draft hides the words, so the field previews nothing while
    // it holds one.
    input.lfPreview = () =>
      input.value ? null : { name: wordsText(fieldReading(null, input).words) };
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
      save: (text) => {
        saveDraft(PAGE_DRAFT, text);
        tellDraft(PAGE_DRAFT, text);
        retype();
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
          // and its view goes with it (`paintPanel`); the words go back to the page's
          // draft. Unless the user has opened another view since, the field stands for
          // the page again holding them, and the user who has done nothing since in it
          // (records/drafts.js, `sendMessage`).
          () => {
            if (getTrailLength() && getTop() !== route) return;
            setCaretToField();
            void paint();
          },
        );
        if (!handle) return;
        // The box empties as the send leaves; the row reads it again once it has.
        queueMicrotask(() => void paint());
        // A page comment starts a thread, keyed by the attempt that sent it, which the
        // panel opens, its reply in the same field, and the send lands the user on its
        // view, as every send leaves its box for its thread (records/thread/landing.js,
        // `landSent`).
        route = { view: "thread", thread: handle.attempt };
        open(route, { replace: true, part: "thread", travel: false });
      },
    });
    sync();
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

  // A thread's reply is the reply box every thread view has (records/thread/replies.js),
  // which the thread draws into the field where the panel gives it a place
  // (`nominateThread`), so ↑ to the user's last message, the draft's editing session
  // and Send work as in a card.
  // The panel says what the empty box reads, and a send leaves the user on the view, as
  // in a card (records/thread/landing.js, `landSent`), landing the view at its end. A
  // resolved thread keeps its reply box, whose empty field says Resolved before Reply,
  // and a reply reopens the thread, as the user expects and as every thread card does.
  // Rejected: a field that takes no words there and says only Resolved, so writing in a
  // resolved thread takes Reopen first.
  const replyOutlet = el("div", "lf-fp-reply-outlet");
  const replyInput = () => replyOutlet.querySelector(TEXT_FIELD);
  const replyOptions = new Map<string, ThreadReplyOptions>();
  const replyOptionsFor = (key: string): ThreadReplyOptions => {
    let options = replyOptions.get(key);
    if (!options)
      replyOptions.set(
        key,
        (options = {
          // The thread's view hands its words the thread as it draws it (`drawn`).
          hint: (drawn) => saying(key, replyInput(), drawn),
          hintParts: (drawn) => fieldHint(key, replyInput(), drawn),
          hintLead: (drawn) => turnLead(key, replyInput(), drawn),
          // A notice passing over the thread's field offers its press at the field's
          // end, as over the page's (field-readings.js, `end`).
          enters: (drawn) => fieldReading(key, replyInput(), drawn).end,
          closed: stanceHolds,
          cornerAtRest: () => false,
          accessibleName: () => `Reply to ${threadTitle(key)}`,
          sending: streamSend,
          // A turn the log refuses takes its room back from the view, and the words it
          // hands back grow the field as typing does, so the view's head and the
          // controls over the field move with them. The user chose this over holding
          // the head and the field's height through the refusal: the words the user is
          // about to send show whole first, the path is rare, and a hold for it costs
          // code.
          sent: () => onReplySent(key),
        }),
      );
    return options;
  };

  // The editor standing in the field now, the page's or the open thread's reply; none
  // while search owns the field.
  const fieldInput = () => {
    if (hasActiveSearch()) return null;
    const top = getTop();
    return top?.thread ? (threadOf(top) ? replyInput() : null) : pageEditor().input;
  };

  // A draft arriving in an empty field, or the last of it going, re-seats the row.
  function retype() {
    if (Boolean(draftOf(fieldInput())) !== isDrafted()) void paint();
  }
  field.addEventListener("input", retype);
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
  // The words are kept against the press (dom/focus.js, `pressing`), so a press that
  // never completes, cancelled or let go elsewhere, leaves none behind for a later
  // release.
  const pressedWords = pressRecords<SelectedWords>();
  const quotedWords = () =>
    general &&
    fieldInput() === general.input &&
    fieldReading(null, general.input).says === "selection"
      ? selectedWords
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
    () => passErrors(sayable().map((error) => error.id)),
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
      const moved = passage?.quote !== selectedWords?.quote;
      selectedWords = passage;
      if (moved) void paint();
    },
  });

  return {
    heldWords,
    fieldReading,
    stanceHolds,
    errorsWaiting,
    pageOfferChanged,
    hasPageDraft: () => Boolean(draftOf(general?.input)),
    pageEditor,
    replyOutlet,
    replyInput,
    replyOptionsFor,
    fieldInput,
    pageComment,
  };
}
