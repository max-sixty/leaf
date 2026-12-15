// One helper wires every durable composition surface: the general box, each per-thread
// reply, the compact anchored composer, and composition boxes contributed by widgets.
// `wireInput` gives every such text field one input contract: persist each edit, keep the
// action button and placeholder current, prevent parallel submissions of one local
// surface (an impatient second click), and submit with Enter on a physical keyboard. A
// press on a submit control is that Enter, pressed from the box.
// Where native speech recognition is available, an empty comment offers a microphone
// in Send's place. Where it is not, as in a Firefox without it, the empty box keeps
// Send, grey and unavailable (`aria-disabled`). The user chose that over a box that
// shows no Send until it holds words.
// Dictation uses the same draft and send contract in every surface:
// empty-field status stays in the placeholder, words keep their place, and the mic's
// face carries listening. Sending and explicit closing retire capture before the
// draft can change; Escape keeps its existing close-and-keep-draft meaning.
// Shift+Enter inserts a line, the field's own binding; on touch keyboards Enter does too,
// except in a one-line field (`one-line`), where Return sends everywhere.
// Mod+Enter remains another route to submit. The field grows with its words, within the
// room supplied by floating placement; script does not derive its height from its text. When the surface
// accepts images, a paste or capture uploads bytes to page media; one that does not says
// so in a notice, so no box answers an image with silence. The draft keeps the resulting
// Markdown, while the field shows only the user's words and a thumbnail projection.
// An upload completion changes that draft; it is not another typing or focus gesture.
// The field retains focus while read-only, and completion preserves wherever the user
// has moved since the attachment began.
// So the box holds more than its .value, and wire() returns the seam that says so:
// sync.value() reads the complete draft, sync.addMedia() attaches images, sync.load()
// replaces it — a stored record, a draft mirrored from another tab, or the emptiness a
// send leaves — and sync() says the box's standing changed. Outside this module,
// .value is the user's words alone and
// nothing writes it.
// The submit binding owns the shortcut spelling used by the placeholder and tooltip.
//
// The user writes in a box while focus is in it, on its editor or a press in its
// corner such as Dictate, or while a dictation runs in it (`writesInWith`). The box's press
// at rest (`enters`) stands only while they don't, so it never stands beside the press
// in the corner, nor while the box holds a draft, an attachment alone included. A box
// whose corner stays empty at rest (`cornerAtRest` false), as the floating panel's
// field is, shows Dictate or Send there only while the user writes, or while it holds
// words the user put there (`ownWords`), and its owner keeps the corner's room exactly
// while one shows (floating-panel.css). Words that arrive in it empty from elsewhere
// (`sync.load`), such as a draft mirrored from another tab, bring no Send until the
// user's own move, so no Send arrives under a pointer resting where the corner stood
// empty (browser/AGENTS.md, "Controls stay where the user aims").
//
// An error about a box (transport/errors.js, its `subject`), such as a refused send's whose words
// came back to it or an image it would not take, stands over the box's words and
// actions, wrapping within its lines, until the user comes back to them: an edit there,
// an image attached, a press on the cover or a key there, a send key or a press putting
// the caret at the words' end and sending nothing, or Resume writing (records/drafts.js). While it stands the box sends nothing, so words the user
// has not seen again are never sent. The error is about the words, not the node, so it
// also passes once the box stops showing them: it takes up another draft (`arrive`), as
// the one passage composer does on each passage, or it is hidden or leaves the page
// (`unshown`). Every box takes this from here, the floating panel's field and a
// passage's comment box alike, and a passed error waits in the leaf's menu.
//
// One Effect UI component draws the box's frame, its shelf and its controls
// (field-frame.js, `CompositionFrame`), mounted into a seat that stands where the editor
// stood. Where a caller seats Send in its own action row (`submitIn`), a retained
// plain-DOM button stands directly in that row. They stand while the box does: a box
// that leaves the page lets them go and draws them anew as it comes back, unless its
// owner keeps it for the page's life (`lasting`), so the box reads their nodes when it
// is asked for them (`sync.composition`, `sync.button`). This module is their owner: it
// reads the draft, the page and the caller's options into props in one paint, and
// decides what each press reports. The editor is the box's own node, which the frame
// adopts and never draws, so no paint replaces its words, caret or history. Each paint
// follows the box's focus, hint and error atoms, and runs once in each
// microtask that asks for it, so a script's changes paint once, as they end; the box's
// own changes (including dictation) and caller `sync()` calls ask too (`refresh`). A box out of the document
// follows nothing and paints as it comes back. The frame reports the keys of the box's
// words, which this module reads from the box and the caller's rows, and those of the
// nodes it draws (field-frame.js, `frameScope`), and tells this module of a press of
// one as it does of a click. The placeholder, where it says more than its plain words, draws in `BoxHint`
// mounted into the editor's placeholder slot, while the box's press at rest is a
// plain-DOM element slotted into the editor's far end (`slot="end"`).
import { capitalized, counted } from "../../lib/words.js";
import { describeFailure } from "../../lib/exception.js";
import { draftIn, rememberWriting, shownIn } from "../../records/draft-editors.js";
import { alike } from "../../records/drafts.js";
import { offerAction, selectableAttributes } from "../../lib/controls.js";
import { showAction } from "../../lib/icon-paths.js";
import { keeps, keepsText } from "../../lib/keeps.js";
import {
  keySequenceModel,
  neutralSteps,
  paintKeySequence,
} from "../../dom/keyboard/key-sequence.js";
import {
  advertisesKeys,
  ariaKeys,
  submitBindings,
  spell,
} from "../../dom/keyboard/bindings.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { ScopeBindings } from "../../dom/keyboard/shown-keys.js";
import type { KeyRow } from "../../dom/keyboard/key-reading.js";
import {
  readAttachedMedia,
  scopedMediaUrl,
  writeAttachedMedia,
} from "../../records/media.js";
import { Notifications, NOTICE_PRESS } from "../../transport/notifications.js";
import { LayerClient } from "../../transport/layer-client.js";
import { getService } from "../../base/document-context.js";
import { randomId } from "../../base/ids.js";
import { drawingThumbnail } from "./drawing-context.js";
import {
  attachedPicture,
  BoxHint,
  CompositionFrame,
  NEW_LINE,
  submitAttributes,
} from "./field-frame.js";
import type {
  FrameEventType,
  FrameProps,
  HintProps,
  SendProps,
  ThumbnailContext,
} from "./field-frame.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import {
  type AtomRead,
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
} from "../../base/state-atom.js";
import { mountChrome } from "../../readings/effect-root.js";
import "./text-field.js";
import { followBoxGrowth, readBoxPlace } from "../../records/thread/reply-landing.js";
import { beginReplyAt } from "../../records/thread/replies.js";
import { leaveBox } from "../../records/thread/landing.js";
import { threadIn } from "../../records/thread/focus.js";
import { currentLocationIn, focusDestination, focused } from "../../dom/focus.js";
import { documentHoldsKeysAtom } from "../../dom/focus-targets.js";
import { retainUserIntent } from "../../dom/user-intent.js";

import { connectOwner, whileConnected } from "../../dom/arrivals.js";
import { move } from "../../dom/dom-move.js";
import { standsFor } from "../../dom/press.js";
import { applicationState } from "../../state/semantic-state.js";
import { errorOver, Errors } from "../../transport/errors.js";
import { holdRendering } from "../../base/rendering.js";
import { sizeObserver } from "../../lib/frame-pass.js";
import { coarsePointer } from "../../base/pointer.js";

import {
  INPUT_DRAFT,
  type BoxPress,
  type InputField,
  type InputOptions,
  type InputSync,
  type PendingUpload,
} from "../../records/composition-input.js";
import type { DraftDrawing } from "../../../types/domain.js";
import type { RaisedError } from "../../transport/errors.js";
import type { createDictation } from "./dictation.js";
type Drawing = DraftDrawing;
type WiredInput = InputField & {
  [INPUT_DRAFT]?: InputSync;
  [INPUT_MEDIA]?: (media: readonly string[]) => void;
};
type DictationPhase = ReturnType<typeof createDictation>["phase"];

function makeDictationAtom() {
  return Atom.make((get) => {
    const fields = new Set<WiredInput>();
    let target: WiredInput | null = null;
    let dictation: ReturnType<typeof createDictation> | null = null;
    let loading = false;
    let generation = 0;
    let loadingFailure = "";
    let stopRevision: (() => void) | null = null;
    let writingNow = false;
    let lastWords = "";

    const phase = (): DictationPhase =>
      loading ? "starting" : (dictation?.phase ?? "idle");
    const activeField = (): WiredInput | null => {
      if (target?.isConnected) return target;
      const current = focused(readAtom);
      for (const field of fields)
        if (field === current && field.isConnected) return field;
      for (const field of fields) if (field.isConnected) return field;
      return null;
    };
    const notify = () => {
      if (phase() === "idle") {
        stopRevision?.();
        stopRevision = null;
      }
      Atom.batch(() => get.setSelf(snapshot()));
    };
    const cancel = () => {
      stopRevision?.();
      stopRevision = null;
      generation += 1;
      const dirty = loading || Boolean(loadingFailure);
      loading = false;
      loadingFailure = "";
      dictation?.cancel();
      if (dirty) notify();
    };
    const activate = async (field: WiredInput) => {
      const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
      if (!Recognition) return;
      target = field;
      lastWords = field.value;
      if (loading) return cancel();
      if (dictation && dictation.phase !== "idle") return dictation.stop();
      focusDestination(field, "return");
      beginReplyAt(field);
      const revision = applicationState.peek().document.revision;
      stopRevision ??= applicationState
        .select((root) => root.document.revision)
        .subscribe((next) => {
          if (next !== revision) cancel();
        });
      if (!dictation) {
        const currentGeneration = ++generation;
        loading = true;
        loadingFailure = "";
        notify();
        let createDictation;
        try {
          ({ createDictation } = await import("./dictation.js"));
        } catch (error) {
          if (currentGeneration !== generation) return;
          loading = false;
          loadingFailure = "Dictation couldn’t start";
          notify();
          getService(Notifications).announce(loadingFailure);
          throw error;
        }
        if (currentGeneration !== generation) return;
        loading = false;
        dictation = createDictation({
          Recognition,
          language: document.documentElement.lang || navigator.language,
          read: () => activeField()?.value ?? lastWords,
          write: (words) => {
            lastWords = words;
            const live = activeField();
            if (!live) return;
            writingNow = true;
            try {
              live.edit(words);
            } finally {
              writingNow = false;
            }
          },
          changed: notify,
          announce: (news) => getService(Notifications).announce(news),
        });
      }
      dictation.start();
    };
    const edited = () => {
      if (loadingFailure) {
        loadingFailure = "";
        notify();
      }
      dictation?.edited();
      if (loading) cancel();
    };
    const slot = {
      writing: () => writingNow,
      activate,
      edited,
      cancel,
      attach: (field: WiredInput) => fields.add(field),
      release: (field: WiredInput) => {
        fields.delete(field);
        if (target === field) target = null;
      },
    };
    const snapshot = () => ({
      phase: phase(),
      status: loading
        ? "Starting microphone…"
        : loadingFailure || dictation?.status || "",
      failure: loadingFailure ? "start" : (dictation?.failure?.error ?? null),
      slot,
    });
    get.addFinalizer(cancel);
    return snapshot();
  });
}

// Shared dictation atoms keyed by `dictationKey`, so a thread reply keeps listening when
// its editor remounts on another surface (records/thread/replies.js). The atom's
// finalizer cancels recognition automatically once no surface or presentation pass holds
// a subscription.
const sharedDictationAtom = Atom.family((_key: string) => makeDictationAtom());

const INPUT_MEDIA = Symbol("composition media");
// Moves whenever a box is wired, so reactive readers that checked an unwired box
// re-evaluate once `INPUT_DRAFT` is installed and subscribe to its per-box atoms.
const inputWired = invalidation();

let thumbnailVersion = 0;

// A wired field's visible value omits generated image Markdown. Readers outside
// this module ask through this seam for the complete draft; an unwired box keeps
// its ordinary value.
export const draftOf = (
  ta:
    | (Element & { value?: string | null; [INPUT_DRAFT]?: InputSync })
    | null
    | undefined,
) => ta?.[INPUT_DRAFT]?.value() ?? ta?.value ?? "";
// Whether the user writes in a wired box (the module header).
export const writesInWith = (
  get: AtomRead,
  ta: (Element & { [INPUT_DRAFT]?: InputSync }) | null | undefined,
) => {
  const atom = ta?.[INPUT_DRAFT]?.writingAtom;
  if (atom) return get(atom);
  if (ta) get(inputWired);
  return false;
};
// Whether a box holds unsent words or media, following `wireInput`'s reactive emptiness.
export const holdsDraftWith = (
  get: AtomRead,
  ta:
    | (Element & { value?: string | null; [INPUT_DRAFT]?: InputSync })
    | null
    | undefined,
) => {
  const sync = ta?.[INPUT_DRAFT];
  if (sync) return !sync.empty(get);
  if (ta) get(inputWired);
  return Boolean(ta?.value);
};
// A box shows the key that enters it: in its placeholder while it is empty, and once its words cover the placeholder, as a draft's
// do, in its own corner before Send, over the words as Send stands (`.lf-compose-key`,
// response.css). So a box the user isn't in says how to get back into its words, as a
// thread card's reply box holding a draft does while `t` stands on the card. The user
// chose this rule, accepting one more mark wherever the key would go into a box holding
// words, over the key only in an empty box. They chose the corner inside the box, where
// the key gives way to words that reach it, leaving the key unsaid until the words
// leave it room, over a key chip hung on the box's corner, which stood over the page
// beside the box, and over a column kept for the key beside Send, which wrapped the
// words sooner. This is the box's frame and the key it lends the key hints, while its
// words cover its placeholder and the caret isn't in them. The key is `comment.create`'s
// `bindingBadge` (annotations/composing/surface.js); a box focus stands on lends it
// `text.enter`'s instead (below).
export const coveredBox = (
  get: AtomRead,
  ta: (Element & { [INPUT_DRAFT]?: InputSync }) | null | undefined,
) => ta?.[INPUT_DRAFT]?.covered(get) ?? null;
// Whether an error stands at a box, read through `get`, which says it there on the
// cover its frame draws: the box it is about, or the box on screen holding the draft it
// is about. The panel's dot marks only those that stand nowhere. A box that stops
// showing the words passes its own errors, so a standing one is always on screen.
export const standsAtItsBox = (get: AtomRead, error: RaisedError) => {
  const box: (Element & { [INPUT_DRAFT]?: InputSync }) | null | undefined =
    error.subject ?? (error.draft === null ? null : shownIn(error.draft, get));
  return Boolean(box?.[INPUT_DRAFT]?.composition().field) && !error.passed;
};
// Contextual destinations include geometry the application reads in its repaint.
// Publish those two values; each field reads them with its other reactive inputs.
const hintedBox = createStateAtom<Element | null>(null);
const hintLabel = createStateAtom("");
// A box's press stands only while a key of its would make it
// (panel/page-keys/touch-controls.ts, `pressesOf`), which the keyboard's reading decides
// from where the user is and the scopes reported rather than from anything a box reads, so this frame
// reads each offered press again, as it gives every box the comment key's
// destination, and repaints a box whose press now reads otherwise than it drew.
const pressing: Map<Element, { moved: () => boolean; refresh: () => void }> = new Map();
export function publishInputHint(
  hint: { box: Element | null; label: string } | null = null,
) {
  hintedBox.set(hint?.box ?? null);
  hintLabel.set(hint?.label ?? "");
  for (const [seat, { moved, refresh }] of pressing)
    if (!seat.isConnected) pressing.delete(seat);
    else if (moved()) refresh();
}
// `sends` states the box's own submit action, and `action` the symbol its control
// shows. Composers send by default; a caller whose action differs, such as adding an
// option, names that action, and one whose action turns on what the box holds, as an
// emptied rewrite deletes its message, answers both as it stands.
export function wireInput(
  ta: WiredInput,
  {
    hint,
    // A structured visual hint can mark the exact words its owner observes. It
    // shares the existing placeholder slot and send key; null keeps the plain hint.
    hintParts = null,
    // Words that stand before the hint while it does, such as whose turn it is, which
    // send the hint and its key to the empty box's far end and move none of its
    // controls as they come and go.
    hintLead = () => "",
    // What entering the box does, said with the key that enters it, where the box's
    // own words at rest say something else, as the panel's status does. Those words
    // stay first, and this word and its key stand after them, in a part of its own,
    // so the words never move between parts as focus comes and goes. Or, as a
    // `BoxPress`, the one press the box offers at rest in that place, such as a
    // passing notice's Undo: its word and the keys of the command that makes it, read
    // as the entering word and its key are, and pressed where they read by a pointer,
    // since it stands where the box's own words do and goes when they go
    // (`paintRestPress`). It stands only while one of its keys would make it now, so never
    // on a touchscreen, which is shown no keys: there a word alone reads as status
    // rather than a control, the user judged, and the panel's menu and lists reach each
    // press's result.
    // Null where no key enters the box at rest, so not even its key stands there, as
    // while the page holds keys pressed before it loaded, which a key would only join.
    enters = () => "",
    accessibleName = null,
    // Whether the box takes no words now, as the panel's field while a stance
    // stands (panel/field-readings.js, `still`): its draft stays, unwritable, and it
    // offers neither Send nor the microphone until this says otherwise.
    closed = () => false,
    // Whether the corner shows Dictate, or Send, while the user isn't writing in the
    // empty box; false leaves it empty then.
    cornerAtRest = () => true,
    save,
    send,
    sendClass = "",
    sends,
    action: submitAction = "send",
    // The words of a second send, standing beside the field while they are given,
    // whose press calls `send` with `alternate` true.
    altLabel = null,
    // `true` to take an attached image; otherwise the sentence the user is told instead.
    // True, or why the box takes no image.
    allowsMedia = (() => true) as () => true | string,
    busy = () => false,
    hasContent = (raw) => Boolean(raw),
    // A box whose draft can carry a drawing: `read` returns it or null, `replace` puts
    // another in its place (null takes it off), `undoStroke` takes back its last stroke
    // and `remove` takes it off the draft.
    drawing = null,
    // Keys this box answers beyond submitting, on its words, such as a rewrite's ↑ to
    // the message before it: the rows as they stand, read through `get`, and what a
    // press of one does.
    keys: callerKeys = null,
    extraSubmitKeys = [],
    // Where the submit control stands: in the field beside the words, or in a group of
    // the caller's that holds it elsewhere, as a rewrite's stands at its message's head.
    submitIn = null,
    // A box rewriting a sent message, whose attachments are the message's: they stand
    // where and as the message draws them (`.lf-msg-media`), in the field under its
    // words and each whole, rather than in a new draft's shelf over the field.
    sentMedia = false,
    // Nodes of the caller's own that stand in the field beside the words, as the
    // floating composer's Other responses does, which the frame holds after the editor
    // in each field it draws.
    fieldNodes = [],
    // A box its owner keeps for the page's life, as the floating composer and the
    // panel's own field are, keeps its views while it stands out of the page; any
    // other box lets them go as it leaves and draws them again as it comes back.
    lasting = false,
    dictationKey,
  }: InputOptions,
) {
  // The seat the frame draws in, where the editor stood, which takes no box of its
  // own (response.css). An editor wired out of the document stays detached until the
  // seat connects and the frame adopts it, so it is placed once, in its field, rather
  // than connected beside the seat and then moved; an already-connected editor stays
  // beside the seat so any focus or selection in it survives wiring.
  const seat = document.createElement("div");
  seat.className = "lf-compose-seat";
  if (ta.isConnected) ta.before(seat);
  else ta.replaceWith(seat);
  // Changes elsewhere in the page reach a field only when its own reading changes.
  const focusedHereAtom = Atom.make((get) => {
    return focused(get) === ta;
  });
  const focusInBoxAtom = Atom.make((get) => {
    return currentLocationIn(get, seat);
  });
  const enteringHintAtom = Atom.make((get) =>
    get(hintedBox.atom) === ta ? get(hintLabel.atom) : "",
  );
  // The error over the box's words: one about this field, or about the draft it holds
  // (records/draft-editors.js, `draftIn`).
  const inputErrorAtom = Atom.make((get) => errorOver(get, ta, draftIn(ta, get)));
  // The user coming back to the box passes what covers it, the draft's errors included.
  const passHere = () => getService(Errors).passErrorsAt(ta, draftIn(ta));
  // A one-line field, such as an option's title, has no line for Return to break, so
  // Return sends it from every keyboard, a phone's included.
  const oneLine = ta.hasAttribute("one-line");
  const sendBindings = () => [
    ...(oneLine ? ["Enter", "Mod+Enter"] : submitBindings()),
    ...extraSubmitKeys,
  ];
  const sendKey = () => sendBindings().slice(0, 1).map(spell).join("");
  // Where Return sends a box that holds lines, Shift+Return makes one.
  const lineKeyOf = (sendKeys: string) =>
    sendKeys === spell("Enter") && !oneLine ? spell("Shift+Enter") : "";
  // The box's own nodes the frame's field holds: the editor, then the caller's.
  const fieldHolds = [ta, ...fieldNodes];
  let composing = false;
  // Firefox lacks speech recognition; WebKit has it only under its prefix.
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const actionWord = () =>
    typeof submitAction === "function" ? submitAction(readAtom) : submitAction;
  const offersDictation = Boolean(Recognition && actionWord() === "send" && !submitIn);
  const dictationAtom =
    offersDictation && dictationKey
      ? sharedDictationAtom(dictationKey)
      : makeDictationAtom();
  const dictationPhase = () => readAtom(dictationAtom).phase;
  // The name of the scope the box's words stand in, which the frame reports (`boxKeys`).
  const boxScope = `text-box:${randomId()}`;
  ta.setAttribute(KEY_SCOPE, boxScope);
  // What the box's keys say (`boxKeys`): Send's word and the caller's rows. A caller's
  // row may read the box itself, which every paint's ask moves (`boxMoved`), so only a
  // change to what they say asks for another.
  const keyInputsAtom = Atom.make((get) => ({
    sends: typeof sends === "function" ? sends(get) : sends,
    rows: callerKeys?.rows(get, sync) ?? [],
  })).pipe(Atom.withEquality(Equal.equals));
  const boxInputsAtom = Atom.make((get) => {
    get(documentHoldsKeysAtom);
    get(dictationAtom);
    return {
      focusedHere: get(focusedHereAtom),
      focusInBox: get(focusInBoxAtom),
      enteringHint: get(enteringHintAtom),
      inputError: get(inputErrorAtom),
      keys: get(keyInputsAtom),
      // The keys that run the box's commands where the user is now, which its editor
      // names (`aria-keyshortcuts`) as a control names its own (shown-keys.js).
      shortcuts: get(ScopeBindings.family({ scope: boxScope })),
    };
  });
  // The editor stands beside the seat where the frame failed to draw (`holdOut`).
  // `writingAtom` derives from the boolean focus atoms so unrelated focus moves elsewhere
  // on the page do not invalidate callers reading `writesInWith`, and reads `boxPhase`
  // first so mounting it (as `holdReplyCompositions` does across thread surface handoffs)
  // keeps the shared dictation atom subscribed through Effect's dependency graph.
  const writingAtom: Atom.Atom<boolean> = Atom.make(
    (get) => boxPhase(get) !== "idle" || get(focusedHereAtom) || get(focusInBoxAtom),
  );
  const dictationStatus = () => readAtom(dictationAtom).status;
  // A send key on covered words lifts the cover and sends nothing.
  const uncover = () => {
    passHere();
    const end = ta.value.length;
    focusDestination(ta, "move", { caret: [end, end] });
  };
  const held = (get: AtomRead) => busy() || get(inputErrorAtom) !== null;
  let attachedMedia: string[] = [];
  const draftValue = () => writeAttachedMedia(ta.value, attachedMedia);
  const removeMedia = (index: number) => {
    attachedMedia.splice(index, 1);
    draftChanged();
    rememberWriting(ta);
    focusDestination(ta, "return");
  };
  // ⌘Z and ⌘⇧Z walk the whole draft in the order it changed. The words have the field's
  // own history, and each change to what the shelf holds beside them takes a step in
  // that history, whichever control made it: a stroke, a press on the shelf, Draw
  // mode's undo, an attached image. A step is one part of the shelf, the drawing or the
  // images, and taking it back or redoing it puts that part as it stood. What reaches
  // the box from outside is where its history stands rather than a step in it: a draft
  // loaded whole (`hydrate`), or one the box takes up afresh (`sync.arrive`), so no step
  // reaches across drafts or takes back another tab's change.
  let shelfSeen: { drawing: Drawing | null; media: readonly string[] } | null = null;
  const putDrawing: ((drawn: Drawing | null) => void) | null | undefined =
    drawing &&
    ((drawn) => {
      shelfSeen = { drawing: drawn, media: [...attachedMedia] };
      drawing.replace(drawn);
      const strokes = drawn?.strokes.length ?? 0;
      getService(Notifications).announce(
        strokes ? `Drawing, ${counted(strokes, "stroke")}.` : "No drawing.",
      );
    });
  const putMedia = (media: readonly string[]) => {
    shelfSeen = { drawing: drawing?.read() ?? null, media };
    attachedMedia = [...media];
    draftChanged();
  };
  const recordMedia = () => {
    const drawn = drawing?.read() ?? null;
    const media = [...attachedMedia];
    if (putDrawing && shelfSeen && !alike(drawn, shelfSeen.drawing)) {
      const before = shelfSeen.drawing;
      ta.record(
        () => putDrawing(before),
        () => putDrawing(drawn),
      );
    }
    if (shelfSeen && media.join("\n") !== shelfSeen.media.join("\n")) {
      const before = shelfSeen.media;
      ta.record(
        (host) => (host as WiredInput)[INPUT_MEDIA]?.(before),
        (host) => (host as WiredInput)[INPUT_MEDIA]?.(media),
      );
    }
    shelfSeen = { drawing: drawn, media };
  };
  const mediaActions = drawing && {
    target: drawing.target,
    removeMedia,
    // Keeping a drawing leaves its Undo under the user; removing it returns to words.
    undoStroke: () => {
      drawing.undoStroke();
      if (!drawing.read()) focusDestination(ta, "return");
    },
    removeDrawing: () => {
      drawing.remove();
      focusDestination(ta, "return");
    },
  };
  // Words put ahead of the box's own (`prepended`, records/drafts.js, `tellDraft`) go in
  // ahead of them, leaving the caret, the selection and the history where the user had
  // them; any other value replaces the words and starts the history again.
  const seed = (value: string, prepended = "") => {
    const restored = readAttachedMedia(value);
    attachedMedia = restored.paths;
    if (prepended && restored.text === prepended + ta.value) ta.putAhead(prepended);
    else {
      ta.value = restored.text;
      ta.restartHistory();
    }
    shelfSeen = null;
  };
  const hydrate = (value: string, prepended?: string) => {
    if (!readAtom(dictationAtom).slot.writing()) cancelDictation();
    seed(value, prepended);
  };
  seed(ta.value);
  // Whether the box's words are the user's own: those it was made holding, or ones it
  // held while they wrote in it since it was last empty; words loaded while they weren't
  // writing there are not.
  let ownWords = hasContent(draftValue());
  // Keep the full native placeholder, but paint a copy so only the key can use mono.
  // The accessible name stays independent of that changing hint. The send button's
  // tooltip spells out its keys. A focused box claims the send key, and where Return
  // sends a box that holds lines, the key for a new line after it; an unfocused box
  // may show the contextual key that enters it; a finger is shown none
  // (`advertisesKeys`). Labels can change while a box stands.
  const label = () => (typeof hint === "function" ? hint(readAtom) : hint);
  const name = () =>
    typeof accessibleName === "function" ? accessibleName(readAtom) : accessibleName;
  const sendWord = () => (typeof sends === "function" ? sends(readAtom) : sends);
  const sendLabel = () => capitalized(sendWord());
  let sending = false;
  // The image upload this box holds until it lands (`addMedia`, `takeOver`).
  let upload: PendingUpload | null = null;
  const canSend = () =>
    !sending && !upload && !held(readAtom) && hasContent(draftValue());
  // These are values of native editor state, rather than generated DOM. The
  // placeholder's rich words are `BoxHint`'s, and every control's attributes the
  // frame's.
  const watchError = sizeObserver(() => {
    if (!ta.isConnected || !ta.checkVisibility()) getService(Errors).passErrorsAt(ta);
  });
  let watchedError = false;
  // The drawing's thumbnail, made once per drawing and target, and how far it has got
  // with the page behind its ink (drawing-context.js, `drawingThumbnail`).
  let thumbnail: {
    record: string;
    target: Element | null;
    canvas: HTMLCanvasElement;
    context: ThumbnailContext;
    detail?: string;
  } | null = null;
  const thumbnailOf = (drawn: Drawing, target: Element | null) => {
    const record = JSON.stringify(drawn);
    if (thumbnail?.record !== record || thumbnail.target !== target) {
      const made: NonNullable<typeof thumbnail> = {
        record,
        target,
        context: "pending",
        canvas: drawingThumbnail(drawn, target, (context, detail) => {
          made.context = context;
          if (detail) made.detail = detail;
          else delete made.detail;
          if (thumbnail === made) refresh();
        }),
      };
      // Pixels do not appear in markup. Give each new picture an identity so DOM
      // readers distinguish its changed ink.
      made.canvas.dataset.lfDrawingVersion = String(++thumbnailVersion);
      thumbnail = made;
    }
    return {
      strokes: drawn.strokes.length,
      canvas: thumbnail.canvas,
      context: thumbnail.context,
      ...(thumbnail.detail ? { detail: thumbnail.detail } : {}),
    };
  };
  // The frame and placeholder view, plus plain-DOM nodes for a rewrite's seated Send
  // button and the press at rest in the editor's `end` slot.
  let frame: ReturnType<typeof mountFrame> | null = null;
  let frameProps: Atom.Writable<FrameProps> | null = null;
  let hintRoot: ReturnType<typeof mountHint> | null = null;
  let hintPropsAtom: Atom.Writable<HintProps> | null = null;
  let shownPress: BoxPress | null = null;
  let restPressNode: {
    root: HTMLSpanElement;
    word: HTMLSpanElement;
    keys: HTMLSpanElement | null;
  } | null = null;
  let seatedSend: { button: HTMLButtonElement; latest: SendProps } | null = null;
  const mountHint = (props: Atom.Atom<HintProps>) => mountChrome(BoxHint, ta, props);
  const paintRestPress = (press: { word: string; keys: readonly string[] } | null) => {
    if (!press) {
      restPressNode?.root.remove();
      restPressNode = null;
      return;
    }
    if (!restPressNode) {
      const root = document.createElement("span");
      for (const [attr, value] of Object.entries(
        selectableAttributes("button", "lf-compose-press", "inline"),
      ))
        root.setAttribute(attr, value);
      root.setAttribute("slot", "end");
      root.setAttribute("data-lf-hint", "");
      root.setAttribute("tabindex", "-1");
      root.setAttribute(NOTICE_PRESS, "");
      // The press leaves focus where it stands, and acts there, as the key it shows
      // would: a notice's press moves the thread it was raised for. So it is pressed
      // where the user stands (dom/press.js, `standsFor`), and a surface open there,
      // such as a thread's card, isn't put away at its release, which would take its
      // key, and so the press itself, out from under the click.
      root.addEventListener("mousedown", (event) => event.preventDefault());
      standsFor(root, () => focused(readAtom));
      root.addEventListener("click", () => shownPress?.run());
      const word = document.createElement("span");
      word.className = "lf-compose-press-word";
      root.append(word);
      ta.append(root);
      restPressNode = { root, word, keys: null };
    } else if (restPressNode.root.parentNode !== ta) {
      move(ta, restPressNode.root);
    }
    keepsText(restPressNode.word, press.word);
    if (press.keys.length) {
      if (!restPressNode.keys) {
        restPressNode.keys = document.createElement("span");
        restPressNode.root.append(restPressNode.keys);
      }
      paintKeySequence(restPressNode.keys, keySequenceModel(neutralSteps(press.keys)));
    } else if (restPressNode.keys) {
      restPressNode.keys.remove();
      restPressNode.keys = null;
    }
  };
  const paintSeatedSend = (into: HTMLElement, sendProps: SendProps) => {
    if (!seatedSend) {
      const button = offerAction(
        "symbol",
        `${sendProps.className} lf-compose-submit`.trim(),
        sendProps.label,
        { action: sendProps.action },
      );
      const entry = { button, latest: sendProps };
      button.addEventListener("mousedown", (event) => {
        if (!entry.latest.composing) event.preventDefault();
      });
      button.addEventListener("click", () => pressed());
      into.append(button);
      seatedSend = entry;
    } else {
      seatedSend.latest = sendProps;
      if (seatedSend.button.parentNode !== into) move(into, seatedSend.button);
    }
    const { button } = seatedSend;
    showAction(button, sendProps.action, "lf-action-icon");
    keeps(
      button,
      "title",
      sendProps.binding === null
        ? sendProps.label
        : `${sendProps.label} (${spell(sendProps.binding)})`,
    );
    for (const [attribute, value] of Object.entries(submitAttributes(sendProps)))
      keeps(button, attribute, value);
  };
  // The picture `addMedia` attached to a sent message since the last paint, which the
  // next paint's draw brings into view while the attachment is still the user's latest
  // word (`mayReveal`).
  let revealing: { index: number; mayReveal: () => boolean } | null = null;
  let ownedControl = false;
  // A frame that fails, or goes with a box that leaves the page, takes its nodes
  // away, so the box's own nodes, the editor with its words among them, go back where
  // the seat stands, which a frame drawn again takes them from.
  const holdOut = () => {
    const parent = seat.parentNode;
    if (parent) for (const node of fieldHolds) move(parent, node, seat);
  };
  const mountFrame = (props: Atom.Atom<FrameProps>) =>
    mountChrome(CompositionFrame, seat, props, {
      onEmit: heard,
      onFailure: holdOut,
      keep: { standIns: [ta] },
    });
  function heard(event: FrameEventType) {
    if (event._tag === "RequestedSend") pressed(event.alternate);
    else if (event._tag === "RequestedUncover") uncover();
    else if (event._tag === "RequestedRemoveMedia") removeMedia(event.index);
    else if (event._tag === "RequestedUndoStroke") mediaActions?.undoStroke();
    else if (event._tag === "RequestedDictate") void activateDictation();
    else if (event._tag === "RequestedKey") pressedKey(event.command);
    else if (event._tag === "RequestedLeave") leaveBox(ta);
    else if (event._tag === "RequestedEnter") {
      const end = ta.value.length;
      focusDestination(ta, "move", { caret: [end, end] });
    } else mediaActions?.removeDrawing();
  }
  // A control of the box the user was on that a draw hid or took away hands them back
  // to the words (readings/effect-root.js, `mountChrome`).
  //
  // What the box's rows read of it, read from the box as it stands: whether it holds no
  // words, whether its microphone takes a press, and where its dictation stands. A
  // reading through `get` reads them again as the box moves: every change to what they
  // read asks for a paint (`ask`), which moves `boxMoved` then. A box that goes leaves no
  // node behind once nothing reads it.
  const boxMoved = invalidation();
  // Whether the corner shows the microphone, as the paint draws it.
  const micShownWith = (
    get: AtomRead,
    writingNow: boolean,
    phase: string,
    hasWords: boolean,
  ) =>
    offersDictation &&
    !closed(get) &&
    (phase !== "idle" || (!hasWords && (cornerAtRest() || writingNow)));
  const boxEmpty = (get: AtomRead) => {
    get(boxMoved);
    return draftValue() === "";
  };
  const boxPhase = (get: AtomRead) => {
    get(boxMoved);
    return get(dictationAtom).phase;
  };
  const paint = () => {
    const inputs = documentRuntime.registry.get(boxInputsAtom);
    const phase = dictationPhase();
    const writingNow = inputs.focusedHere || inputs.focusInBox || phase !== "idle";
    const hasWords = hasContent(draftValue());
    const advertising = advertisesKeys(readAtom);
    const sendKeys = advertising ? sendKey() : "";
    const status = dictationStatus();
    const offered = writingNow || hasWords || status ? "" : enters();
    const press = typeof offered === "string" ? null : offered;
    const suffix =
      !advertising || offered === null
        ? ""
        : inputs.focusedHere
          ? sendKeys
          : press
            ? ""
            : inputs.enteringHint;
    const pressKeys = press && advertising ? press.keys : [];
    const word = status || label();
    // Where Return sends a box that holds lines, the box says which key makes one,
    // beside the key that sends, so a writer meets Shift+Return before Return sends
    // half a message; the send control's tooltip says the same.
    const lineKey = lineKeyOf(sendKeys);
    const lineHint = inputs.focusedHere && !status ? lineKey : "";
    const entering = suffix && typeof offered === "string" ? offered : "";
    // What a press says at rest: its word and the keys that would make it now, or
    // nothing where none would (`enters`).
    const said = (reading: BoxPress) =>
      advertisesKeys(readAtom) && reading.keys.length
        ? [reading.word, ...reading.keys].join(" ")
        : "";
    const pressText = press ? said(press) : "";
    // The press as drawn, whose keys its owner reads at each ask, so the recheck
    // costs that reading alone rather than the box's words.
    if (press) pressing.set(seat, { moved: () => said(press) !== pressText, refresh });
    else pressing.delete(seat);
    const shown = pressText ? press : null;
    // A box whose words are all at its end, as an open thread's Reply is in the
    // panel, starts with them.
    const keyed = [[word, entering].filter(Boolean).join(" · "), suffix]
      .filter(Boolean)
      .join(" ");
    const placeholder =
      (suffix || shown) && !status
        ? [keyed, pressText, lineHint && `${NEW_LINE} ${lineHint}`]
            .filter(Boolean)
            .join(" · ")
        : word;
    ta.placeholder = placeholder;
    // The paint is the one writer of `readOnly`: a box that takes no words, and one
    // whose image is still uploading (`addMedia`), which keeps its Send and microphone.
    const shut = closed(readAtom);
    ta.readOnly = shut || upload !== null;
    const ariaLabel = name();
    if (ariaLabel) keeps(ta, "aria-label", ariaLabel);
    keeps(
      ta,
      "aria-keyshortcuts",
      ariaKeys(Object.values(inputs.shortcuts).flat()) ?? null,
    );
    const parts = status ? null : hintParts?.();
    const lead = status ? "" : hintLead();
    const richHint = ((suffix || shown) && !status) || parts != null || lead;
    const hintProps: HintProps = {
      rich: Boolean(richHint),
      lead: lead ?? "",
      words: parts ?? word,
      entering,
      key: suffix,
      line: lineHint,
    };
    // Each mounts once it has something to draw, and stays while the box does.
    if (hintPropsAtom) documentRuntime.registry.set(hintPropsAtom, hintProps);
    else if (hintProps.rich) {
      hintPropsAtom = Atom.make(hintProps);
      hintRoot = mountHint(hintPropsAtom);
    }
    shownPress = shown && !status ? shown : null;
    paintRestPress(shownPress && { word: shownPress.word, keys: pressKeys });
    let error = inputs.inputError;
    if (error && !(ta.isConnected && ta.checkVisibility())) {
      getService(Errors).passErrorsAt(ta);
      error = null;
    }
    if (Boolean(error) !== watchedError) {
      watchedError = Boolean(error);
      if (error) watchError.observe(ta);
      else watchError.unobserve(ta);
    }
    const corner = cornerAtRest() || writingNow;
    if (writingNow && hasWords) ownWords = true;
    const micShown = micShownWith(readAtom, writingNow, phase, hasWords);
    const sendProps: SendProps = {
      label: sendLabel(),
      action: actionWord(),
      className: sendClass,
      disabled: !canSend(),
      hidden: micShown || shut || (!corner && !(hasWords && ownWords)),
      empty: !hasWords,
      keys: ariaKeys(sendBindings()) ?? "",
      binding: sendBindings()[0] ?? null,
      line: advertising ? lineKeyOf(sendKey()) : "",
      composing,
    };
    const drawn = drawing?.read() ?? null;
    const altWord = typeof altLabel === "function" ? altLabel(readAtom) : altLabel;
    const inPanelField = Boolean(seat.closest(".lf-fp-field"));
    const focusFace: "" | "over" | null = inPanelField
      ? null
      : seat.closest(".lf-comment-box")
        ? ""
        : seat.closest('.lf-fab-bar:not([data-lf-presentation="inline"])')
          ? "over"
          : null;
    if (inPanelField || focusFace !== null) {
      keeps(ta, "data-lf-focus-face", "control");
      ownedControl = true;
    } else if (ownedControl) {
      keeps(ta, "data-lf-focus-face", null);
      ownedControl = false;
    }
    const props: FrameProps = {
      nodes: fieldHolds,
      send: submitIn ? null : sendProps,
      words: hasWords,
      sentMedia,
      dictation: offersDictation
        ? {
            phase,
            failure: readAtom(dictationAtom).failure,
            status,
            hidden: !micShown,
            disabled: dictationHeld(readAtom),
          }
        : null,
      error: error?.message ?? null,
      alternate: altWord ? { word: altWord, disabled: !canSend(), composing } : null,
      drawing: drawn && mediaActions ? thumbnailOf(drawn, mediaActions.target()) : null,
      media: attachedMedia.map((path) => scopedMediaUrl(path)),
      // Whether the box stands in a thread, which Escape leaves it for (records/thread/
      // landing.js, `leaveBox`), read where the box stands as it paints, since its owner
      // may place it in a thread after wiring it, as the floating panel's field holds the
      // reply of the thread its view shows.
      keys: { box: boxKeys(inputs.keys), leaves: threadIn(seat) !== null },
      focusFace,
    };
    // A drawing taken off lets its thumbnail go.
    if (!props.drawing) thumbnail = null;
    if (frameProps) documentRuntime.registry.set(frameProps, props);
    else {
      frameProps = Atom.make(props);
      frame = mountFrame(frameProps);
    }
    // A picture attached since the last paint comes into view, once these props draw
    // it, unless the user has moved on since they attached it.
    if (revealing?.mayReveal() && frame)
      void frame.send(attachedPicture(revealing.index));
    revealing = null;
    if (submitIn) paintSeatedSend(submitIn, sendProps);
  };
  // The box paints once in each microtask that asks for it, so the changes a script
  // makes paint once, as they end. The paint writes the editor's own placeholder, and
  // its owner's readings of the words (`hint`) write the editor's attributes, so a
  // paint for each change would write them again as a script moves them away and
  // back (lib/keeps.js says what such a write costs). `boxInputsAtom` asks when focus,
  // hints or errors change, and `refresh` asks for caller, dictation or draft changes.
  // The box subscribes only while it is in the document, and paints as it comes back.
  let connected = false;
  let asked = false;
  let painting = false;
  let following: (() => void) | null = null;
  const repaint = () => {
    asked = false;
    // A script that asked for the box and then took it out of the document leaves
    // the batch that says so still to run, so this runs it (dom/arrivals.js): the box
    // follows nothing until it comes back, and its return follows again.
    if (connected && !seat.isConnected) connectOwner(seat);
    if (!connected) return;
    painting = true;
    try {
      paint();
    } finally {
      painting = false;
    }
  };
  const ask = () => {
    invalidate(boxMoved);
    if (asked || !connected) return;
    asked = true;
    queueMicrotask(repaint);
  };
  const refresh = () => {
    recordMedia();
    ask();
  };
  const draftChanged = () => {
    ownWords = hasContent(draftValue());
    save(draftValue());
    refresh();
  };
  // sync() asks for the paint of what the box holds. It is not how a draft gets in:
  // what the user would miss is the words and the attached images together, and the
  // images show only in the shelf, so a caller writing .value states half a draft.
  // Emptying a box that way would leave an image in a box the runtime then reads as
  // still holding something — the box would say "draft kept" over a comment it just
  // sent, and the picture would ride into the next passage's draft.
  const sync: InputSync = () => refresh();
  // Closing belongs to each surface's existing owner, rather than a DOM observer
  // guessing whether a hidden field is merely outside the viewport.
  sync.cancelDictation = cancelDictation;
  sync.value = draftValue;
  sync.closed = closed;
  sync.writingAtom = writingAtom;
  sync.empty = boxEmpty;
  sync.hasMedia = () => attachedMedia.length > 0;
  // The box takes up the draft it now stands on as it is, with a history of its own:
  // another draft, or this one as another tab left it. The caller's next paint shows
  // it, and shows any change made to it since as a step of that history.
  sync.arrive = () => {
    getService(Errors).passErrorsAt(ta);
    cancelDictation();
    if (upload) upload.moved = true;
    ta.restartHistory();
    shelfSeen = { drawing: drawing?.read() ?? null, media: [...attachedMedia] };
  };
  // The one way a draft enters from outside: the complete value, words and image Markdown
  // together, as the store holds it. A value the box already holds is left as it is, its
  // history included, which is what lets another tab's notification, a reopened
  // composer, and a mirrored panel box all say it unconditionally; another keeps the
  // caret where it stands in the words around what changed (text-field.js, `value`).
  sync.load = (value: string, prepended?: string) => {
    if (draftValue() !== value) hydrate(value, prepended);
    if (!value) ownWords = false;
    refresh();
  };
  // The frame's nodes as its latest draw left them, read when asked, since the frame
  // draws them again as the box comes back, and one that failed to draw has none. The
  // frame is the seat, which stands where the editor stood.
  const drawnField = () =>
    seat.querySelector<HTMLElement>(
      ":scope > leaf-composition-field > .lf-compose-field",
    );
  sync.composition = () => ({ field: drawnField(), frame: seat });
  sync.covered = (get) => {
    get(boxMoved);
    const field = focused(get) !== ta && hasContent(draftValue()) ? drawnField() : null;
    const key = field?.querySelector<HTMLElement>(":scope > .lf-compose-key");
    return field && key ? { frame: field, key } : null;
  };
  sync.button = () =>
    seatedSend?.button ??
    drawnField()?.querySelector<HTMLButtonElement>("button.lf-compose-submit") ??
    null;
  ta[INPUT_DRAFT] = sync;
  ta[INPUT_MEDIA] = putMedia;
  invalidate(inputWired);
  // The field can become visible before its first scheduled paint. Give a static
  // name to the native control in the task that constructs it.
  const initialName = name();
  if (initialName) keeps(ta, "aria-label", initialName);
  // The keys of the box's words, which the frame reports while the user is in them
  // (field-frame.js): one `text.send` row in every box the runtime wires, the general
  // box, each thread's reply, the selection composer, a widget thread, rather than one
  // row in the reference saying "in the focused composer" for a key that sends in all
  // of them. The sentence is the same in every box, so the reference names the key once
  // however many boxes the page holds; the word is this box's, because what the press
  // does here is what the line is for: a composer in suggestion mode and a thread's
  // reply are one key doing two things. Then come the caller's rows, as a reply's ↑ from
  // an empty box to the user's last message. ⌘Z stays the field's own undo, but in a box
  // reopened on words a Discard just threw away, untouched since, where the page's undo
  // offers it in the box's scope and takes the discard back (records/undo.js,
  // `reopenedBoxes`).
  //
  // The frame itself answers while the user stands on it rather than in its words, as a
  // walk's stop at a kept comment leaves them (features/anchor-travel.js, `onFrame`):
  // `c` or Enter into its words, with the caret after them. It keeps its resting edge
  // (response.css) and says `c` in its own corner (its key, the badge), since its words
  // cover the placeholder, as every box whose words do says the key that enters it
  // (`coveredBox`). The user chose this. Rejected: the key after the words, where the
  // caret will stand, which has no room where the last line runs to the box's end, as a
  // one-line comment's does in a wide window; the key in the panel's walk status, away
  // from the box the user is reading; and the words greyed until the caret enters,
  // which reads as a placeholder.
  const boxKeys = ({
    sends: word,
    rows,
  }: {
    sends: string;
    rows: readonly KeyRow[];
  }) => ({
    scope: boxScope,
    title: "In a text box",
    stands: "around" as const,
    rows: [
      {
        command: "text.send",
        title: word,
        keys: sendBindings(),
        label: sendKey(),
        does: "runs" as const,
      },
      ...rows,
    ],
  });
  const pressedKey = (command: string) => {
    if (command === "text.send") return pressed();
    callerKeys?.press(command);
  };
  // While a dictation finishes, a send or an upload runs or the box is held, a press
  // of the microphone does nothing, which it says (`aria-disabled`) and its key reads.
  const dictationHeld = (get: AtomRead) =>
    dictationPhase() === "stopping" || sending || upload !== null || held(get);
  const activateDictation = () => {
    if (!offersDictation || dictationHeld(readAtom)) return Promise.resolve();
    return readAtom(dictationAtom).slot.activate(ta);
  };
  const submit = async (alternate = false) => {
    if (sending || upload || held(readAtom)) return;
    cancelDictation();
    // A send key on an empty box answered with silence reads as a send that
    // happened — the blind drive believed exactly that. Say the nothing out loud; the
    // empty box already shows it to anyone who sees it.
    const raw = draftValue();
    const text = raw.trim();
    if (!hasContent(raw))
      return getService(Notifications).announce(
        `Nothing to ${sendWord()} — the box is empty`,
      );
    sending = true;
    refresh();
    try {
      await send(text, raw, () => draftValue() === raw, ta.value, alternate);
    } finally {
      sending = false;
      refresh();
    }
  };
  ta.addEventListener("input", () => {
    readAtom(dictationAtom).slot.edited();
    draftChanged();
    // A box a thread or seat holds keeps its controls in view as it grows
    // (`followBoxGrowth`). On the user's own keystrokes and nothing else: a send settling
    // after they scrolled away, or a draft mirrored from another tab, must not pull the
    // page back. Instant, not smooth — a line typed while the last line's glide is still
    // running lands where that glide was going, two lines short of the box it is now.
    if (focused(readAtom) === ta) followBoxGrowth(ta);
  });
  ta.addEventListener("focus", () => readBoxPlace(ta));
  // A press on a box that takes no words leaves the caret where it was (`closed`),
  // and goes on to whatever the box's owner does with it, such as commenting on words
  // selected on the page.
  ta.addEventListener("pointerdown", (event) => {
    if (closed(readAtom)) event.preventDefault();
  });
  ta.addEventListener(
    "lf-before-edit",
    () => {
      readBoxPlace(ta);
      passHere();
    },
    { capture: true },
  );
  // A key in a covered box lifts the cover, as a press on it does, and keeps its
  // meaning: an edit (`lf-before-edit` above) or a caret move lands as typed. A send
  // key only lifts it, through the box's own send binding (`pressed`), so nothing is
  // sent unseen and the next press sends. A modifier alone, Tab and Escape neither
  // edit nor move the caret, so none of them lifts it.
  ta.addEventListener("lf-caret-move", passHere);
  if (offersDictation) {
    whileConnected(ta, (signal) => {
      const unmount = documentRuntime.registry.mount(dictationAtom);
      readAtom(dictationAtom).slot.attach(ta);
      window.addEventListener("pagehide", cancelDictation, { signal });
      return () => {
        readAtom(dictationAtom).slot.release(ta);
        unmount();
      };
    });
  }
  // Paste and page capture enter through the same command. It owns delivery and the
  // whole draft's history, and refuses a second upload while the first owns the field.
  // The arrival generation prevents an image reaching another draft when the floating
  // composer moves to another passage before its bytes reach the server.
  // Attaching is the user coming back to the box, as an edit is. The upload and the
  // thumbnail it ends in belong to the rendering of the gesture that attached them
  // (base/rendering.js, `holdRendering`), so the box moves for the thumbnail as for the
  // user's own change rather than for news.
  sync.addMedia = (images: readonly Blob[]) => {
    if (images.length) passHere();
    if (!images.length || sending || upload || held(readAtom))
      return Promise.resolve(false);
    cancelDictation();
    const allowed = allowsMedia();
    if (allowed !== true) {
      getService(Errors).raiseError(allowed, { subject: ta });
      return Promise.resolve(false);
    }
    rememberWriting(ta);
    // The thumbnail arriving in the shelf is the attachment's result, so only a
    // listener is told; a failure, which shows nothing, is a notice.
    getService(Notifications).announce(
      images.length === 1 ? "Adding image…" : `Adding ${images.length} images…`,
    );
    const { uploadMedia } = getService(LayerClient);
    const release = holdRendering();
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const started: PendingUpload = {
      paths: Promise.all(images.map((image) => uploadMedia(image))),
      mayReveal: retainUserIntent(),
      landed: promise.finally(release),
      settle: resolve,
      moved: false,
    };
    void land(started);
    return started.landed;
  };
  // A box lands the upload it holds once the bytes are there, unless it has handed the
  // upload on, as a box that goes does, or another draft has come to it since. Each
  // picture is decoded first, since one decoding after its tile draws grows the tile from
  // its empty size and moves the shelf without input.
  const land = async (pending: PendingUpload) => {
    upload = pending;
    ta.setAttribute("aria-busy", "true");
    refresh();
    const holds = () => upload === pending;
    let attached = false;
    try {
      const paths = await pending.paths;
      if (!holds()) return;
      if (!paths.every((path): path is string => path !== null)) return;
      await Promise.all(
        paths.map((path) => {
          const picture = document.createElement("img");
          picture.src = scopedMediaUrl(path);
          return picture.decode().catch(() => {});
        }),
      );
      if (!holds()) return;
      if (pending.moved) {
        getService(Errors).raiseError(
          "Image not added — the comment moved before it finished uploading",
          { subject: ta },
        );
        return;
      }
      attachedMedia.push(...paths);
      revealing = { index: attachedMedia.length - 1, mayReveal: pending.mayReveal };
      draftChanged();
      getService(Notifications).announce(
        paths.length === 1 ? "Image added" : `${paths.length} images added`,
      );
      attached = true;
    } catch (error) {
      if (holds())
        getService(Errors).raiseError(
          `Could not add image — ${describeFailure(error)}`,
          {
            subject: ta,
          },
        );
    } finally {
      if (holds()) {
        upload = null;
        ta.removeAttribute("aria-busy");
        refresh();
        pending.settle(attached);
      }
    }
  };
  // The box going lets go of its upload, which neither it lands nor shows from here;
  // the next box takes it up (annotations/composing/selection.js, `standBox`).
  sync.handOver = () => {
    const pending = upload;
    if (!pending) return null;
    upload = null;
    ta.removeAttribute("aria-busy");
    refresh();
    return pending;
  };
  sync.takeOver = (pending: PendingUpload) => void land(pending);
  // The composer owns picture admission. Capture declines the field's ordinary text
  // paste before CodeMirror handles it; a direct editor without this owner keeps the
  // clipboard's text even when the payload also contains a picture.
  ta.addEventListener(
    "paste",
    (event) => {
      const images = [...(event.clipboardData?.items ?? [])]
        .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((file) => file !== null);
      if (!images.length) return;
      event.preventDefault();
      void sync.addMedia(images);
    },
    { capture: true },
  );
  // The field owns text editing; this owner alone reserves Return for its declared
  // submit binding. An unwired source editor therefore keeps Return on every device.
  ta.addEventListener("lf-edit-return", (event) => {
    if (sendBindings().includes("Enter")) event.preventDefault();
  });
  // A press on a submit control is the send key pressed from the box, so it leaves the
  // user where Enter does: wherever the send hands them on to, as every message does to
  // its thread (`landSent`), or else in the box, as a widget's box that stays to take
  // more, or a press that sent nothing, leaves them, never on the control, where the
  // next letters would fall on nothing. A pointer press never takes the focus (moving
  // it is mousedown's default), so the box keeps it until the send moves it. A keyboard
  // press on the control, or a pointer press while the user was elsewhere, puts the
  // user in the box only where the send left them where they were, so a send that
  // lands takes them from the control to its thread without passing through the box.
  //
  // Except while an input method holds unfinished words: leaving the box is what
  // finishes them, so there the press takes the focus, and the words
  // are committed before the click sends them. Held in the box, they would be sent
  // unfinished, and the input method's later commit would write them back into the box
  // the send just emptied. Enter never meets this, since the input method takes Enter.
  ta.addEventListener("compositionstart", () => {
    composing = true;
    refresh();
  });
  ta.addEventListener("compositionend", () => {
    composing = false;
    refresh();
  });
  // A send key, or Send reached by the keyboard, in a covered box lifts the cover and
  // sends nothing (`uncover`).
  const pressed = (alternate = false) => {
    if (readAtom(inputErrorAtom)) return uncover();
    const from = focused(readAtom);
    void submit(alternate);
    if (from !== ta && focused(readAtom) === from) focusDestination(ta, "return");
  };
  // The box's first paint draws its controls at once, since wiring declares their
  // keys, names its send button and placeholder, and keeps the focus bookkeeping if a
  // caller wires one the user is already in. A box in the document paints as it
  // starts following, and one wired out of it as it arrives, so a box its owner
  // discards before it ever stands mounts nothing. A lasting box paints at once
  // wherever it stands, since its owner reads its controls before placing it.
  recordMedia();
  whileConnected(seat, (signal) => {
    coarsePointer.addEventListener("change", refresh, { signal });
    connected = true;
    following?.();
    following = documentRuntime.registry.subscribe(boxInputsAtom, () => {
      if (!painting) ask();
    });
    repaint();
    // The readings of the box read the field its paint has drawn, and read it gone.
    invalidate(boxMoved);
    return () => {
      connected = false;
      following?.();
      following = null;
      // Every view the box mounted goes with it, unless the box lasts, and the
      // paint that brings it back mounts them again.
      if (!lasting) {
        holdOut();
        for (const mounted of [frame, hintRoot]) mounted?.close();
        frame = hintRoot = frameProps = hintPropsAtom = null;
        seatedSend?.button.remove();
        seatedSend = null;
        restPressNode?.root.remove();
        restPressNode = null;
      }
      watchError.disconnect();
      watchedError = false;
      getService(Errors).passErrorsAt(ta);
      invalidate(boxMoved);
    };
  });
  if (!frame && lasting) paint();
  return sync;

  function cancelDictation() {
    readAtom(dictationAtom).slot.cancel();
  }
}
