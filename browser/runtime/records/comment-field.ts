/* The comment box's field (`CommentField`): the editor a user writes in, with its frame,
   its shelf and its Send, which every box draws, in every place a box stands: a
   passage's comment, a thread's reply, the floating panel's own field, a message's
   rewrite and a widget's verb, as a question's answer in the user's own words is.

   Its owner draws it where the box stands, keyed by the draft it writes (records/
   drafts.js), and gives it as props what the box says and offers there. The field
   tells its owner what the user asked of it (`CommentFieldEvents`): the draft as it now
   stands, words and pictures together (`Edited`), which the owner saves with what it
   keeps beside the words, as the passage a comment is about; a send (`RequestedSend`); a press of one of the owner's keys or of
   the press at the field's end; and a drawing's own presses. The owner decides each,
   and says what holds the box meanwhile, such as a send still out (`busy`).

   The words are the draft's: the field shows its reading (`draftAtom`), nothing while
   this document sends it, and the owner's words where it holds none (`blank`), as a
   rewrite shows its message's, unless another device settled the draft under the user
   in it (`follow`). Its editor (`leaf-text`) holds the user's caret, undo history and
   an input method's unfinished words, which no draw rebuilds: the field draws the
   element and its one Mount (`AttachEditor`) writes a reading's words into it only
   where they differ from the editor's own, so the echo of the user's typing writes
   nothing, and words a refusal gives back ahead of the box's own go in ahead of them,
   so the caret and the history stay with what the user began since (`putAhead`). The
   Mount presents the box's editing session while the box stands
   (records/editor-sessions.js), so a box drawn afresh for the same draft, as a thread's
   reply on the next surface is, takes up the caret, history, upload and dictation the
   last held. A box drawn where no session holds them, as a reply's once the user has
   pressed away from its closed card, starts its caret where the user left it in the
   words when the Mount stands the box as the draft's editor (records/draft-editors.js,
   `registerDraftEditor`), so Resume writing, history and revisions find it too.

   Return sends from a fine pointer's keyboard, where Shift+Return makes a line, which the
   box's hint and Send's tooltip say; Mod+Enter sends from every box. A press on Send is that Return pressed
   from the box, so it leaves the user where Return does: wherever the send hands them
   on to, or else in the box, never on the control (`backFrom`). While an input
   method holds unfinished words, a press on Send takes the focus, which finishes them
   before the click sends them. A send key on a box holding nothing says so aloud.

   The user writes in a box while focus is in it, on its editor or a press in its corner
   such as Dictate, or while a dictation runs in it. The box's press at rest at the
   field's end (`enters`) stands only while they don't, as its owner offers it: only
   where a key of its would make it now, or where it acts the same from anywhere
   (panel/field-readings.ts, `stands`). A box whose corner stays empty at rest (`cornerAtRest` false), as
   the floating panel's field is, shows Dictate or Send there only while the user writes,
   or while it holds words the user put there (`own`), so no Send arrives under a pointer
   resting where the corner stood empty.

   What the draft holds beside its words stands in the box's shelf: the drawing a stroke
   attached, then each picture, each with its own removal. It stands where the box's
   owner places it (`shelf`, field-frame.js): a widget's field stands it under the
   field, which keeps the field still in the page's flow as pictures arrive. A
   rewrite's pictures stand under its words, as its message draws them, where a pasted
   one can stand out of view: it is the paste's result, so it comes into view as it
   draws (`IntoView`). A paste or drop of pictures uploads them in the box's session,
   unless the box takes none (`refusesMedia`), which it says over its words. Each stands
   in the shelf from then, at the size it keeps, and takes presses once it has uploaded.
   An error about the box or its draft (transport/errors.js) stands over its words and
   actions until the user comes back to them: an edit, a picture pasted, a press on the
   cover or a key there, a send key or press, which only lifts it and puts the caret at
   the words' end, or Resume writing. While it stands the box sends nothing, so words the user has not seen
   again are never sent. An error about the box itself goes as the box does. */
import {
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Layer,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Atom } from "/vendor/effect-ui.js";
import { capitalized, counted } from "../lib/text-format.js";
import { keepsFocus, registered } from "../lib/effect-helpers.js";
import { buttonView, selectableAttributes } from "../lib/controls.js";
import { titleWhereCut } from "../shared/tooltip.js";
import { closestAcross } from "../shared/shadow-tree.js";
import { canvas2D } from "../lib/canvas.js";
import { asReadingRegion } from "../readings/reading-regions.js";
import { ariaKeys, spell, submitBindings } from "../dom/keyboard/bindings.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { KeyRow } from "../dom/keyboard/key-reading.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { KeySequence, neutralSteps } from "../dom/keyboard/key-sequence.js";
import {
  AdvertisesKeys,
  ScopeBindings,
  UnderFinger,
} from "../dom/keyboard/shown-keys.js";
import { chosenPress, OpenMethod, optionsPress, optionsRow } from "./field-options.js";
import { focusDestination, focused, focusLost, lastPlace } from "../dom/focus.js";
import { PAGE_SCOPE } from "../state/storage.js";
import { standsFor } from "../dom/press.js";
import { createStateAtom, readAtom } from "../base/state-atom.js";
import { caretAtKey, fieldCaret, readCaret } from "../dom/focus-targets.js";
import type { AtomRead } from "../base/state-atom.js";
import {
  activeDraft,
  draftAtom,
  type DraftReading,
  isQuoteAlone,
  widgetDraft,
} from "./drafts.js";
import { AskToSend, Draft } from "./draft-delivery.js";
import { StopPips, WalkStopsSchema } from "./walk-pips.js";
import {
  editorsForContext,
  registerDraftEditor,
  rememberWriting,
  shownIn,
} from "./draft-editors.js";
import {
  EditorSessions,
  sessionAt,
  sessionAtom,
  SESSION,
  type Blank,
  type InputField,
  type SessionField,
  type SessionReading,
} from "./editor-sessions.js";
import { readAttachedMedia, scopedMediaUrl, writeAttachedMedia } from "./media.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { followBoxGrowth, readBoxPlace } from "./thread/reply-landing.js";
import { leaveBox } from "./thread/landing.js";
import { errorOver, Errors, errorsAtom } from "../transport/errors.js";
import type { RaisedError } from "../transport/errors.js";
import { Notifications, NOTICE_PRESS } from "../transport/notifications.js";
import {
  BoxHint,
  CompositionFrame,
  HintWordsSchema,
  ShelfPlace,
} from "./field-frame.js";
import type { HintProps, SendProps } from "./field-frame.js";

type Editor = HTMLElementTagNameMap["leaf-text"];

// Leaf's text field, whose words its Mount writes (`AttachEditor`), taking typing or
// not as a property.
const TextField = Html.customElement({
  tag: "leaf-text",
  properties: { readOnly: Schema.Boolean },
});
const EditorRef = Renderer.ref<Editor>("CommentField.editor");

// The box `c` enters from where the user is, and the keys that make it, as of the last
// frame, which one owner publishes (annotations/composing/comment-destination.js,
// `showWhereCommentGoes`).
const enteredBox = createStateAtom<{ box: Element | null; label: string } | null>(null);
/** The box the comment key enters from where the user is, and its keys, which that
 *  box's placeholder says while the user isn't in it: what shows where `c` goes
 *  publishes them (annotations/composing/comment-destination.js, `showWhereCommentGoes`). */
export const publishInputHint = (
  hint: { box: Element | null; label: string } | null = null,
) => {
  const was = enteredBox.peek();
  if (was?.box !== hint?.box || was?.label !== hint?.label) enteredBox.set(hint);
};

// The name of the scope a box's words stand in, which the frame reports, and which the
// box's seat names too, so a reading finds the box from where focus is: the box's own,
// one word of `KEY_SCOPE`'s list (key-location.js), apart from any other box on the same
// draft, as a seated thread's reply and the panel's both are.
const BOX = "data-lf-box";

// Where the user is as to a box, read from where focus is: in its words (`here`), or on
// anything the box holds (`inBox`), and the key that enters the box from there, where the
// comment key's destination is this box (`publishInputHint`).
const boxPlace = Atom.family((scope: string) =>
  Atom.make((get) => {
    const at = focused(get);
    const entered = get(enteredBox.atom);
    return {
      here: at?.getAttribute(KEY_SCOPE) === scope,
      inBox: closestAcross(at, `[${BOX}]`)?.getAttribute(BOX) === scope,
      hint: entered?.box?.getAttribute(KEY_SCOPE) === scope ? entered.label : "",
    };
  }).pipe(Atom.withEquality(Equal.equals)),
);
export const BoxPlaces = UiAtom.family(boxPlace, { name: "CommentField.place" });
export const Drafts = UiAtom.family(draftAtom, { name: "CommentField.draft" });
export const Sessions = UiAtom.family(sessionAtom, { name: "CommentField.session" });
const errorAt = Atom.family((draft: string) =>
  Atom.make((get) => errorOver(get, draft)?.message ?? null),
);
export const ErrorsAt = UiAtom.family(errorAt, { name: "CommentField.error" });

// Whether the caret stands at the start of the words of the box whose scope is `scope`,
// as it stood before the key the keyboard is reading (dom/focus-targets.js,
// `caretAtKey`), else as it stands now; read while the user is in the words.
const caretAtStart = Atom.family((scope: string) =>
  Atom.make((get) => {
    const at = focused(get);
    if (!at || at.getAttribute(KEY_SCOPE) !== scope) return false;
    fieldCaret(get, at);
    const caret = caretAtKey(get, at) ?? readCaret(at);
    return caret?.[0] === 0 && caret[1] === 0;
  }),
);
const CaretsAtStart = UiAtom.family(caretAtStart, { name: "CommentField.atStart" });

/** Whether the user writes in a box of the session `session` now, read through `get`:
 *  focus is on anything it holds, or a dictation runs in it. */
export const writesIn = (get: AtomRead, session: string) =>
  sessionAt(focused(get)) === session ||
  get(sessionAtom(session)).dictation.phase !== "idle";

// Whether a draft holds words, its own reading, so a reader of it, such as the floating
// panel's props, moves as the draft fills or empties, not at every keystroke.
const holding = Atom.family((draft: string) =>
  Atom.make((get) => {
    const reading = activeDraft(get, draft);
    return Boolean(reading?.text && !isQuoteAlone(reading));
  }),
);
/** Whether the draft `draft` holds words or pictures of the user's that this document
 *  isn't sending, read through `get`. */
export const holdsDraft = (get: AtomRead, draft: string) => get(holding(draft));

/** Whether an error stands at a box, read through `get`, which says it there on the
 *  cover its frame draws: the box on screen writing the draft it is about. The panel's
 *  dot marks only those that stand nowhere. */
export const standsAtItsBox = (get: AtomRead, error: RaisedError) => {
  const draft = error.subject ?? error.draft;
  return (
    draft !== null &&
    !error.passed &&
    Boolean(shownIn(draft, get)?.closest(".lf-compose-field"))
  );
};

// ---------------------------------------------------------------------------
// What the box is
// ---------------------------------------------------------------------------

/** A drawing's picture, which the canvas in its press paints (`PaintDrawing`): its
 *  strokes, in page pixels, in the box of the page around them (`left`, `top`, `width`,
 *  `height`), drawn at `scale`, over the crop of the page behind them once it has come
 *  (`crop`, the URL of its image). */
export const DrawingPicture = Schema.Struct({
  strokes: Schema.Array(Schema.Array(Schema.Tuple([Schema.Number, Schema.Number]))),
  left: Schema.Number,
  top: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
  scale: Schema.Number,
  crop: Schema.NullOr(Schema.String),
});
export type DrawingPicture = typeof DrawingPicture.Type;

/** A drawing's thumbnail in the shelf: the picture its owner makes of it once per
 *  drawing (drawing-context.js, `drawingPicture`), how far that has got with the page
 *  behind its ink, and what it says of that, which the press follows. */
export const ShelfDrawing = Schema.Struct({
  picture: DrawingPicture,
  context: Schema.Literals(["pending", "ready", "unavailable"]),
  detail: Schema.optional(Schema.String),
});
export type ShelfDrawing = typeof ShelfDrawing.Type;

/** The one press a box offers at rest at its field's end, such as Next question or a
 *  passing notice's Undo: its word, the keys that make it now, whether it is a quiet
 *  shortcut hint (duplicate mode exit `Close [esc]`), and an optional tone. */
export const RestPressSchema = Schema.Struct({
  word: Schema.String,
  keys: Schema.Array(Schema.String),
  hint: Schema.optional(Schema.Boolean),
  tone: Schema.optional(Schema.Literals(["user", "thread"])),
});
type RestPress = typeof RestPressSchema.Type;

/** What makes a box hold something to send: any character (`words`), words beyond
 *  space (`text`), as an answer typed under a question, or always, as a rewrite, which an empty box
 *  deletes. A drawing counts as something too. */
const Content = Schema.Literals(["words", "text", "always"]);

const BlankSchema = Schema.Struct({
  text: Schema.String,
  payload: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
const NO_BLANK: typeof BlankSchema.Type = { text: "" };

export const CommentFieldProps = Schema.Struct({
  // The draft the box writes (records/drafts.js), whose editing session it presents.
  draft: Schema.String,
  // The editor's name and its accessible name.
  name: Schema.String,
  label: Schema.String,
  // What the empty box says, and, where its owner draws them, words of its own in the
  // placeholder and the words that stand before them (field-frame.js, `BoxHint`).
  hint: Schema.String,
  hintParts: Schema.optional(Schema.NullOr(HintWordsSchema)),
  hintLead: Schema.optional(Schema.NullOr(HintWordsSchema)),
  // Walk pips or track drawn in `slot="start"` ahead of the placeholder text.
  pips: Schema.optional(Schema.NullOr(WalkStopsSchema)),
  // What entering the box says, beside its key or alone under a finger, or the one press
  // it offers at rest at its field's end; null where no key enters it at rest.
  enters: Schema.optional(
    Schema.NullOr(Schema.Union([Schema.String, RestPressSchema])),
  ),
  // Whether the box takes no words now, as the panel's field while a mode stands.
  closed: Schema.optional(Schema.Boolean),
  // Whether the corner shows Dictate or Send while the user isn't writing in the box.
  cornerAtRest: Schema.optional(Schema.Boolean),
  // The box's own send, said as a verb, the symbol its control shows and its class;
  // where its owner seats the send in a group of its own (`seated`), as a rewrite's
  // Save stands in its message's head, the frame draws none, and the owner draws it
  // there (`SeatedSend`).
  sends: Schema.String,
  action: Schema.optional(Schema.String),
  sendClass: Schema.optional(Schema.String),
  seated: Schema.optional(Schema.Boolean),
  // The words of a second send beside the field, as an outlet's hold offers.
  alternate: Schema.optional(Schema.NullOr(Schema.String)),
  // Why the box takes no picture, which it says over its words when one is pasted.
  refusesMedia: Schema.optional(Schema.NullOr(Schema.String)),
  // Where the box's shelf stands, over its field unless its owner says otherwise.
  shelf: Schema.optional(ShelfPlace),
  busy: Schema.optional(Schema.Boolean),
  // What the box shows while its draft holds none, and what a draft started from those
  // words while no box shows the session keeps beside them (records/editor-sessions.js,
  // `Blank`): a rewrite's message's words, and that message's content version; or a
  // comment's passage.
  blank: Schema.optional(BlankSchema),
  content: Schema.optional(Content),
  // Keys the box answers on its words beyond sending, as they stand, and the keys that
  // send beside Return and Mod+Enter, as Mod+s saves a rewrite.
  rows: Schema.optional(Schema.Array(KeyRow)),
  // Keys the box answers only while the caret stands at its words' start, as ↑ in a
  // rewrite walks to the message before, ahead of the field's own ↑.
  startRows: Schema.optional(Schema.Array(KeyRow)),
  extraSendKeys: Schema.optional(Schema.Array(Schema.String)),
  // The drawing the draft holds beside its words, in the shelf (`shelf`).
  drawing: Schema.optional(Schema.NullOr(ShelfDrawing)),
  // Whether the box stands in a thread, which Escape leaves it for where the user has keys.
  inThread: Schema.optional(Schema.Boolean),
  // Whether the box mirrors a draft a thread owns, which Resume writing reaches through
  // the thread (records/draft-editors.js).
  mirrored: Schema.optional(Schema.Boolean),
  // Whether leaving the box records its words, as its owner does (`WidgetField`, `saved`).
  saves: Schema.optional(Schema.Boolean),
  // Whether the surface lets the box's thread go on elsewhere as the box goes, rather
  // than putting it away, as a seat a widget stops drawing does (records/
  // editor-sessions.js, `release`).
  releases: Schema.optional(Schema.Boolean),
  // Whether the field's title reads its words whole where it cuts them short.
  cuts: Schema.optional(Schema.Boolean),
  // Attributes of the owner's on the editor, such as an id other controls name.
  marks: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  // What draws the box's focus ring (element-marks.css, `data-lf-focus-face`): its own
  // frame, on its edge (`box`, the default), or over it where the field meets its card's
  // edge, as a floating comment box and a card's reply box do (`over`); or a surface
  // around it, as the floating panel's field and an option group (`surface`).
  ring: Schema.optional(Schema.Literals(["box", "over", "surface"])),
});
export type CommentFieldProps = typeof CommentFieldProps.Type;

const FieldModel = Schema.Struct({
  // Whether an input method holds unfinished words in the editor.
  composing: Schema.Boolean,
  // Whether the box's words are the user's own: those it was drawn holding, or ones it
  // held while they wrote in it since it was last empty (the header).
  own: Schema.Boolean,
  // The box's scope (`scope`), as it stood.
  scope: Schema.String,
  // Whether the browser hears speech, read as the box stood.
  dictates: Schema.Boolean,
  // The draft a kept press sends (`PutMedia`), until its owner has saved it: a package's
  // owner reads the draft as it hears the send (extending-verbs.md, `WidgetField`).
  sends: Schema.NullOr(
    Schema.Struct({
      text: Schema.String,
      alternate: Schema.Boolean,
      lands: Schema.Boolean,
    }),
  ),
  // The pasted file's object URL each landed picture stood at while it uploaded, which
  // keys its tile in the shelf from then on (`shelf`).
  stoodAt: Schema.Record(Schema.String, Schema.String),
});
type Model = typeof FieldModel.Type;

const Files = Schema.Array(Schema.instanceOf(window.Blob));
const FieldMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Composing: { on: Schema.Boolean },
  CameBack: {},
  // An upload landing, or a step of the box's history taken back or redone, changes its
  // pictures from `from` to `to` (`changePictures`), and then goes on with the press of
  // Send kept while they uploaded. A landing says which object URL each of its pictures
  // stood at (`stoodAt`).
  PutMedia: {
    from: Schema.Array(Schema.String),
    to: Schema.Array(Schema.String),
    stoodAt: Schema.Record(Schema.String, Schema.String),
    send: Schema.NullOr(
      Schema.Struct({ alternate: Schema.Boolean, lands: Schema.Boolean }),
    ),
  },
  Stood: { scope: Schema.String, dictates: Schema.Boolean },
  Moved: {},
  PressedSend: { alternate: Schema.Boolean },
  PressedKey: { command: Schema.String },
  PressedLeave: {},
  PressedEnter: {},
  PressedCover: {},
  PressedDictate: {},
  PressedRest: {},
  PressedStop: { destination: Schema.String },
  RemovedMedia: { index: Schema.Number },
  UndidStroke: {},
  RemovedDrawing: {},
  Pasted: { files: Files },
});
type Msg = (typeof FieldMessage)["Type"];

/** What the user asked of the box, which its owner decides on. */
const CommentFieldEvents = UiSchema.TaggedEnum({
  // The draft as it now stands, its words with its pictures' Markdown.
  Edited: { value: Schema.String },
  // A send of the draft, exactly as it stands: whether the second send asked for it, and
  // whether it takes the user to its thread, as every send does but one kept for a
  // picture while they went on to something else.
  RequestedSend: {
    text: Schema.String,
    alternate: Schema.Boolean,
    lands: Schema.Boolean,
  },
  // A key of the owner's rows, or the press at the field's end.
  PressedKey: { command: Schema.String },
  PressedRest: {},
  PressedStop: { destination: Schema.String },
  // The drawing's own presses in the shelf.
  RequestedUndoStroke: {},
  RequestedRemoveDrawing: {},
});
type FieldEvent = (typeof CommentFieldEvents)["Type"];

// ---------------------------------------------------------------------------
// What the box reads
// ---------------------------------------------------------------------------

// A history step's way of changing a box's pictures: each field's Mount stands one on
// its editor, so a step taken back in whichever field the session's history now stands
// in changes them there (text-field.js, `record`).
const PUT_MEDIA = Symbol("comment field pictures");
type WithMedia = HTMLElement & {
  [PUT_MEDIA]?: (from: readonly string[], to: readonly string[]) => void;
};

// The pictures of `a` that `b` doesn't match one for one, each with its place in `a`.
const unmatched = (a: readonly string[], b: readonly string[]) => {
  const rest = [...b];
  return a.flatMap((path, at) => {
    const match = rest.indexOf(path);
    if (match < 0) return [{ path, at }];
    rest.splice(match, 1);
    return [];
  });
};
// Applies to the pictures `now` the change a history step makes from `from` to `to`:
// each picture `from` holds and `to` lacks comes out of `now`, and each picture `to`
// holds and `from` lacks goes in at its place in `to`. Taking a step back or redoing it
// so changes only the pictures the step itself changed, and keeps a picture another tab
// added or removed in the meantime. Where nobody else changed them, `now` equals `from`
// and the result equals `to`.
const changePictures = (
  now: readonly string[],
  from: readonly string[],
  to: readonly string[],
) => {
  const pictures = [...now];
  for (const { path } of unmatched(from, to)) {
    const at = pictures.lastIndexOf(path);
    if (at >= 0) pictures.splice(at, 1);
  }
  for (const { path, at } of unmatched(to, from))
    pictures.splice(Math.min(at, pictures.length), 0, path);
  return pictures;
};

// What the box shows of its draft: the words in its editor and the pictures in its
// shelf, of the draft as it stands, or the owner's own where it holds none.
const shownDraft = (
  props: { readonly blank?: Blank | undefined },
  reading: DraftReading | null,
) => {
  const raw = reading && !reading.sending ? reading.text : (props.blank?.text ?? "");
  const { text, paths } = readAttachedMedia(raw);
  return { raw, text, paths, ahead: reading && !reading.sending ? reading.ahead : "" };
};
const holdsWith = (props: CommentFieldProps, raw: string) => {
  const content = props.content ?? "words";
  return (
    content === "always" ||
    Boolean(props.drawing) ||
    (content === "text" ? Boolean(raw.trim()) : Boolean(raw))
  );
};
const sendBindingsOf = (props: CommentFieldProps) => [
  ...submitBindings(),
  ...(props.extraSendKeys ?? []),
];
// Whether the box offers a dictation: a box that sends, where the browser hears speech
// (`dictates`, which the box reads as it stands).
const offersDictation = (props: CommentFieldProps, model: Model) =>
  model.dictates && (props.action ?? "send") === "send" && !props.seated;

// ---------------------------------------------------------------------------
// What the box does beyond its view
// ---------------------------------------------------------------------------

const ownEditor = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  return Option.getOrNull(yield* refs.lookup(EditorRef));
});
const withEditor = <A>(then: (editor: Editor) => A) =>
  Effect.map(ownEditor, (editor) => (editor ? then(editor) : null));
const onEditor = (name: string, then: (editor: Editor) => unknown) =>
  Command.make(name, {}, () => withEditor(then).pipe(Effect.as(Component.noop)));

// A send key on covered words lifts the cover and sends nothing, and puts the caret at
// the words' end, where Enter from the frame puts it too.
const atWordsEnd = (editor: InputField) => {
  const end = editor.value.length;
  focusDestination(editor, "move", { caret: [end, end] });
};
const ReturnToWords = onEditor("CommentField.returnToWords", (editor) =>
  focusDestination(editor, "return"),
);
const Leave = onEditor("CommentField.leave", (editor) => leaveBox(editor));
const RememberWriting = onEditor("CommentField.rememberWriting", (editor) =>
  rememberWriting(editor),
);
// A press on Send leaves the user where Return does: wherever the send hands them on
// to, or else in the box, never on the control or wherever a press that takes no focus
// left them, as a press on Send in Firefox and Safari does, where the next letters
// would fall elsewhere. It starts before its owner's send, which a component's update
// issues after its own commands, so where the user stood at the press is where they
// stand as it starts.
const backFrom = (
  get: AtomRead,
  editorOf: Effect.Effect<InputField | null, never, Renderer.Refs>,
) =>
  Effect.gen(function* () {
    const from = focused(get);
    const place = lastPlace();
    // After the owner's send, which may hand the user on, onto where the press left
    // them too, as Safari's press on Save focuses the thread around it.
    yield* Effect.yieldNow;
    const editor = yield* editorOf;
    const stayed = focused(get) === from && lastPlace() === place;
    if (editor && from !== editor && (stayed || focusLost(get)))
      focusDestination(editor, "return");
  });
// A change to the box's pictures is a step of its history, which ⌘Z takes back and ⌘⇧Z
// redoes, whichever field the session's history stands in then.
const RecordPictures = Command.make(
  "CommentField.recordPictures",
  {
    args: {
      before: Schema.Array(Schema.String),
      after: Schema.Array(Schema.String),
    },
  },
  ({ before, after }) =>
    withEditor((editor) =>
      editor.record(
        (host) => (host as WithMedia)[PUT_MEDIA]?.(after, before),
        (host) => (host as WithMedia)[PUT_MEDIA]?.(before, after),
      ),
    ).pipe(Effect.as(Component.noop)),
);

// What the box asks of Leaf's services: passing the errors over it as the user comes
// back to it, refusing a picture, saying a send found nothing, and the dictation and
// uploads of its session (records/editor-sessions.js), which land pictures in whichever
// box presents the session once their bytes are there. Where a send puts the user in the
// box (`words-end`, `back`), that is the box's own editor, or for a send its owner seats
// outside the box (`SeatedSend`), the one presenting the session.
const Act = Schema.Literals([
  "pass",
  "refuse",
  "say",
  "dictate",
  "stop-dictating",
  "words-end",
  "back",
  "keep-send",
  "keep-alternate",
]);
class BoxActs extends Command.Service<BoxActs>()("CommentField.acts", {
  args: {
    act: Act,
    draft: Schema.String,
    words: Schema.String,
  },
}) {}
class Upload extends Command.Service<Upload>()("CommentField.upload", {
  args: { draft: Schema.String, pictures: Files },
}) {}
const fieldServices = Layer.mergeAll(
  BoxActs.toLayer(
    Effect.gen(function* () {
      const errors = yield* Errors;
      const notifications = yield* Notifications;
      const sessions = yield* EditorSessions;
      const registry = yield* AtomRegistry.AtomRegistry;
      const editorOf = (draft: string) =>
        Effect.map(ownEditor, (own) => {
          const editor = own ?? sessions.field(draft);
          return editor?.isConnected ? editor : null;
        });
      return ({ act, draft, words }) =>
        act === "dictate"
          ? // The box pressed presents the dictation, where two show one draft.
            Effect.map(ownEditor, (own) => sessions.dictate(draft, own ?? undefined))
          : act === "back"
            ? backFrom((atom) => registry.get(atom), editorOf(draft))
            : act === "words-end"
              ? Effect.map(editorOf(draft), (editor) => editor && atWordsEnd(editor))
              : Effect.sync(() => {
                  if (act === "pass") errors.passErrorsAt(draft);
                  else if (act === "refuse")
                    errors.raiseError(words, { subject: draft });
                  else if (act === "say") notifications.announce(words);
                  else if (act === "keep-send" || act === "keep-alternate") {
                    sessions.keepSend(draft, act === "keep-alternate");
                    notifications.notice("Sending once the image is added", {
                      stands: (get) => get(sessionAtom(draft)).send !== null,
                    });
                  } else sessions.cancelDictation(draft);
                });
    }),
  ),
  Upload.toLayer(
    Effect.map(
      EditorSessions,
      (sessions) =>
        ({ draft, pictures }) =>
          Effect.promise(() => sessions.upload(draft, Effect.succeed(pictures))),
    ),
  ),
);
const acting = (act: typeof Act.Type, props: CommentFieldProps, words = "") =>
  BoxActs.make({ act, draft: props.draft, words }).pipe(Command.asNoop);

const isPicture = (file: Blob) => file.type.startsWith("image/");

/** The editor's life in the page, which one Mount holds: it stands the box as its
 *  draft's editor and presents its session while it stands, writes the draft's words
 *  where they differ from the editor's own, and says what the user does in it. It
 *  follows the draft's reading as the reading changes, in the task that changes it: an
 *  edit's own save then finds the editor already holding its words, where a reading
 *  that reached the editor later could be one the user has typed past. */
const AttachEditor = Mount.makeStream(
  "CommentField.attachEditor",
  {
    args: {
      draft: Schema.String,
      // The box's own key scope (`scope`).
      scope: Schema.String,
      // What the box holds with no draft (`CommentFieldProps.blank`).
      blank: BlankSchema,
      closed: Schema.Boolean,
      mirrored: Schema.Boolean,
      saves: Schema.Boolean,
      releases: Schema.Boolean,
      cuts: Schema.Boolean,
      // Whether Return sends the box, which its editor's own Return then leaves alone.
      returns: Schema.Boolean,
    },
  },
  (editor: Editor, args, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const sessions = yield* EditorSessions;
        const errors = yield* Errors;
        const registry = yield* AtomRegistry.AtomRegistry;
        return Stream.callback<Msg>((queue) =>
          Effect.gen(function* () {
            const send = (message: Msg) => Queue.offerUnsafe(queue, message);
            let current = args;
            const signal = yield* Effect.abortSignal;
            const options = { signal };
            const reading = draftAtom(args.draft);
            editor.value = shownDraft(args, registry.get(reading)).text;
            editor.addEventListener(
              "input",
              () => {
                sessions.dictationEdited(current.draft);
                sessions.engage(current.draft);
                send(FieldMessage.Typed({ text: editor.value }));
                // A box keeps its controls in view as it grows, on the user's own
                // keystrokes alone: a send settling after they scrolled away, or a draft
                // from another tab, must not pull the page back (reply-landing.js).
                if (focused(readAtom) === editor) followBoxGrowth(editor);
              },
              options,
            );
            editor.addEventListener("focus", () => readBoxPlace(editor), options);
            editor.addEventListener(
              "lf-before-edit" satisfies keyof DocumentEventMap,
              () => {
                readBoxPlace(editor);
                send(FieldMessage.CameBack());
              },
              { capture: true, signal },
            );
            // A key in a covered box lifts the cover, as a press on it does, and keeps its
            // meaning: an edit or a caret move lands as typed. A send key only lifts it.
            editor.addEventListener(
              "lf-caret-move",
              () => send(FieldMessage.CameBack()),
              options,
            );
            editor.addEventListener(
              "compositionstart",
              () => send(FieldMessage.Composing({ on: true })),
              options,
            );
            editor.addEventListener(
              "compositionend",
              () => send(FieldMessage.Composing({ on: false })),
              options,
            );
            // A press on a box that takes no words leaves the caret where it was, and goes
            // on to whatever its owner does with it. A press on the editor itself, not a
            // press at its end, is the user's own act in the box.
            editor.addEventListener(
              "pointerdown",
              (event) => {
                if (current.closed) event.preventDefault();
                else if (event.target === editor) sessions.engage(current.draft);
              },
              options,
            );
            // iOS sends a tap beside the box to it from the mousedown on.
            editor.addEventListener(
              "mousedown",
              (event) => {
                if (!current.closed) return;
                event.preventDefault();
                event.stopImmediatePropagation();
              },
              { capture: true, signal },
            );
            // The field owns text editing; the box reserves Return for its send.
            editor.addEventListener(
              "lf-edit-return",
              (event) => {
                if (current.returns) event.preventDefault();
              },
              options,
            );
            // Pictures dropped anywhere on the box go the way pasted ones do. The field puts
            // in the words of the other files, and the box refuses those that hold none. Off
            // the words, a browser drops a file only where `dragover` is cancelled, and
            // otherwise opens it itself.
            const box = editor.closest<HTMLElement>(".lf-compose-seat")!;
            const allowFiles = (event: DragEvent) => {
              if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
            };
            const takeFiles = (event: DragEvent) => {
              const files = [...(event.dataTransfer?.files ?? [])];
              if (!files.length) return;
              event.preventDefault();
              const take = (taken: readonly File[]) => {
                focusDestination(editor, "return");
                if (taken.length) send(FieldMessage.Pasted({ files: taken }));
              };
              const pictures = files.filter(isPicture);
              const others = files.filter((file) => !isPicture(file));
              if (pictures.length) take(pictures);
              if (others.length)
                void editor.putIn(others, event).then((left) => {
                  if (!signal.aborted) take(left);
                });
            };
            box.addEventListener("dragover", allowFiles, options);
            box.addEventListener("drop", takeFiles, { capture: true, signal });
            if (args.cuts) titleWhereCut(editor, signal);
            const putMedia: SessionField["putMedia"] = (from, to, kept, stoodAt = {}) =>
              send(
                FieldMessage.PutMedia({
                  from: [...from],
                  to: [...to],
                  send: kept,
                  stoodAt: { ...stoodAt },
                }),
              );
            (editor as WithMedia)[PUT_MEDIA] = (from, to) => putMedia(from, to, null);
            const unregister = registerDraftEditor(args.draft, {
              input: editor,
              mirrored: args.mirrored,
              saves: args.saves,
              closed: () => current.closed,
              box: () => editor.closest<HTMLElement>(".lf-compose-seat"),
            });
            // Presenting the session takes up what the field that last presented it held,
            // and hands it on as this Mount's scope closes.
            yield* sessions.attach(args.draft, {
              field: editor,
              get blank() {
                return current.blank;
              },
              putMedia,
            });
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                delete (editor as WithMedia)[PUT_MEDIA];
                if (current.releases) sessions.release(current.draft, editor);
                unregister();
                // The errors about this box itself go with the last box on its draft,
                // as a seated thread's reply and the panel's both show one.
                if (![...editorsForContext(current.draft)].some(({ input }) => input))
                  errors.passErrors(
                    readAtom(errorsAtom)
                      .filter((error) => error.subject === current.draft)
                      .map((error) => error.id),
                  );
              }),
            );
            // Words put ahead of the box's own go in ahead of them; any other words replace
            // them, and the history starts there. Words that differ from those in the field
            // presenting the session came from elsewhere, as another tab or a refusal
            // giving words back, and stop a dictation there, which would write its words
            // over them; a second box on the draft only follows them. Where a box
            // writes over words of its owner's (`blank`), a draft settled elsewhere
            // leaves its words to the user in the editor, who may be typing.
            const follow = (now: DraftReading | null, blank = current.blank.text) => {
              const { text, ahead } = shownDraft(current, now);
              if (text === editor.value) return;
              const changed = blank && editor.value.trim() && editor.value !== blank;
              const at = focused((atom) => registry.get(atom));
              const writing = at === editor && document.hasFocus();
              if (!now && changed && writing) return;
              if (sessions.field(current.draft) === editor)
                sessions.cancelDictation(current.draft);
              if (ahead && text === ahead + editor.value) editor.putAhead(ahead);
              else editor.value = text;
            };
            yield* registered(() =>
              registry.subscribe(reading, (now) => {
                // Words sent over the owner's stand until the view says what the owner's
                // are now, since those it said last are the ones these replace.
                if (!now?.sending || !current.blank.text) follow(now);
              }),
            );
            // The box stood holding what its draft held, which were the user's words.
            // Firefox lacks speech recognition; WebKit has it only under its prefix.
            send(
              FieldMessage.Stood({
                scope: args.scope,
                dictates: Boolean(
                  window.SpeechRecognition ?? window.webkitSpeechRecognition,
                ),
              }),
            );
            yield* Stream.runForEach(changes, (next) =>
              Effect.sync(() => {
                const was = current;
                current = next;
                if (next.blank.text !== was.blank.text)
                  follow(registry.get(reading), was.blank.text);
              }),
            ).pipe(Effect.forkScoped);
          }),
        );
      }),
    ),
);

// ---------------------------------------------------------------------------
// The box
// ---------------------------------------------------------------------------

type Step = Component.Step<Model, Msg, FieldEvent>;
// What a send reads of its box: its draft, its session and the error over it.
type SendReads = Readonly<{
  draft: DraftReading | null;
  session: SessionReading;
  error: string | null;
}>;

// The draft changed by the user: it goes to the owner, which keeps it.
const edited = ($: Step, props: CommentFieldProps, value: string) =>
  $.evolve({ own: holdsWith(props, value), sends: null }).emit(
    CommentFieldEvents.Edited({ value }),
  );

// Whether a press of the box's send would send, now or as its picture lands: nothing
// holds the box, and it holds something to send or a picture on its way.
const takesSend = (props: CommentFieldProps, reads: SendReads) =>
  !props.busy &&
  reads.error === null &&
  (reads.session.uploading !== null ||
    holdsWith(props, shownDraft(props, reads.draft).raw));

// A send: a covered box only lifts its cover and puts the caret at the words' end
// (`words-end`); one held sends nothing; one whose picture is still uploading keeps the
// press until the picture lands (`PutMedia`); and a send key on a box holding nothing says
// the nothing out loud, since silence reads as a send that happened.
const sending = <M, S, R, L>(
  $: Component.Step<M, S, FieldEvent, R, L>,
  props: CommentFieldProps,
  reads: SendReads,
  alternate: boolean,
) => {
  if (reads.error !== null)
    return $.run(acting("pass", props)).run(acting("words-end", props));
  if (props.busy) return $;
  const stopped = $.run(acting("stop-dictating", props));
  if (reads.session.uploading !== null)
    return stopped.run(acting(alternate ? "keep-alternate" : "keep-send", props));
  const { raw } = shownDraft(props, reads.draft);
  if (!holdsWith(props, raw))
    return stopped.run(
      acting("say", props, `Nothing to ${props.sends} — the box is empty`),
    );
  return stopped.emit(
    CommentFieldEvents.RequestedSend({ text: raw, alternate, lands: true }),
  );
};

// The keys of the box's words, which the frame reports while the user is in them: one
// `text.send` row in every box, whose word is this box's, then its owner's rows, those
// that act from the words' start only while the caret stands there.
const boxKeys = (
  props: CommentFieldProps,
  scope: string,
  atStart: boolean,
): KeyScope => {
  const bindings = sendBindingsOf(props);
  return {
    scope,
    title: "In a text box",
    stands: "around",
    rows: [
      {
        command: "text.send",
        title: props.sends,
        keys: bindings,
        label: bindings.slice(0, 1).map(spell).join(""),
        does: "runs",
      },
      ...(props.startRows ?? []).map((row) =>
        atStart ? row : { ...row, does: "unavailable" as const },
      ),
      ...(props.rows ?? []),
    ],
  };
};

// ---------------------------------------------------------------------------
// The shelf
// ---------------------------------------------------------------------------

type H = Html.H<Msg>;
const IntoView = Mount.make("CommentField.intoView", {}, (picture: HTMLElement) =>
  Effect.sync(() => {
    scrollIntoView(picture, { block: "nearest" });
    return Component.noop;
  }),
);

// Paints a drawing's picture on the canvas it stands on, at the picture's size: the
// crop, once its image has come, under the ink. The ink takes the canvas's own color,
// which the stylesheet sets to the user's ink. It is a Mount rather than a `Canvas` view,
// whose shapes name their color, since a canvas can't take the `light-dark()` the theme
// writes that ink with (Chromium paints `currentcolor` through one as black).
const PaintDrawing = Mount.make(
  "CommentField.paintDrawing",
  { args: { picture: DrawingPicture } },
  (canvas: HTMLCanvasElement, { picture: first }, changes) =>
    Effect.gen(function* () {
      const crop = canvas.ownerDocument.createElement("img");
      let picture = first;
      const paint = () => {
        const { strokes, left, top, width, height, scale } = picture;
        const across = Math.ceil(width * scale);
        const down = Math.ceil(height * scale);
        if (canvas.width !== across) canvas.width = across;
        if (canvas.height !== down) canvas.height = down;
        const ctx = canvas2D(canvas);
        ctx.clearRect(0, 0, across, down);
        if (picture.crop && crop.complete && crop.naturalWidth)
          ctx.drawImage(crop, 0, 0, across, down);
        ctx.save();
        ctx.scale(across / width, down / height);
        ctx.translate(-left, -top);
        ctx.strokeStyle = getComputedStyle(canvas).color;
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (const stroke of strokes)
          stroke.forEach(([x, y], index) =>
            index ? ctx.lineTo(x, y) : ctx.moveTo(x, y),
          );
        ctx.stroke();
        ctx.restore();
      };
      const signal = yield* Effect.abortSignal;
      yield* Stream.runForEach(changes, ({ picture: next }) =>
        Effect.sync(() => {
          picture = next;
          if (next.crop && crop.getAttribute("src") !== next.crop) {
            crop.src = next.crop;
            // An image the page has let go of loads again, and paints once it has.
            if (!crop.complete)
              crop.addEventListener("load", paint, {
                once: true,
                signal,
              });
          }
          paint();
        }),
      );
      return Component.noop;
    }),
);

// A drawing's press opens it in the media viewer (records/media.js), which reads what
// the press says of the page behind the ink and the picture its canvas holds.
const drawingItem = (h: H, { picture, context, detail }: ShelfDrawing) =>
  h.span
    .key("drawing")
    .class("lf-compose-media-item lf-compose-drawing")
    .children(
      buttonView(
        h,
        "picture",
        "lf-media-open lf-compose-media-open",
        undefined,
        { key: "drawing", name: "Inspect drawing", detail: [detail?.trim()] },
        (press) =>
          press
            .attr("data-lf-frame", "")
            .attr("data-lf-media-canvas", "")
            .attr(
              "aria-label",
              `Inspect drawing, ${counted(picture.strokes.length, "stroke")}${
                context === "unavailable" ? "; page preview unavailable" : ""
              }`,
            )
            .attr(
              "data-lf-media-alt",
              context === "ready" ? "Drawing over page preview" : "Drawing",
            )
            .attr(
              "data-lf-media-caption",
              context === "ready"
                ? ""
                : context === "pending"
                  ? "Drawing only; page preview was not ready when opened."
                  : "Drawing only; page preview unavailable.",
            )
            .children(
              h.canvas
                .attr("aria-hidden", "true")
                .attr("data-lf-drawing-context", context)
                .onMount(PaintDrawing({ picture })),
              h.span
                .class("lf-drawing-context-status")
                .attr("hidden", context === "unavailable" ? undefined : "")
                .children("Page preview unavailable"),
            ),
      ),
      buttonView(
        h,
        "mark",
        "lf-compose-drawing-undo",
        "Undo last stroke",
        { key: "undo-stroke", action: "undo" },
        (press) =>
          press
            .attr("data-lf-corner", "")
            .on("mousedown", () => undefined, keepsFocus)
            .on("click", FieldMessage.UndidStroke()),
      ),
      buttonView(
        h,
        "mark",
        "",
        "Remove drawing",
        { key: "remove-drawing", action: "remove" },
        (press) =>
          press
            .attr("data-lf-corner", "")
            .on("mousedown", () => undefined, keepsFocus)
            .on("click", FieldMessage.RemovedDrawing()),
      ),
    );

// An attached image, which a press opens in the media viewer, with its removal on its
// corner. A rewrite's picture is the one its message draws (records/page-markdown.js,
// `pageLinks`), in a paragraph of its own as the message sets it. One still uploading
// (`arriving`) shows the same picture and takes no press.
const mediaItem = (
  h: H,
  url: string,
  index: number,
  total: number,
  sent: boolean,
  key: string,
  arriving: boolean,
) => {
  const numbered = total > 1;
  const open = buttonView(
    h,
    "picture",
    sent ? "lf-media-open lf-message-media" : "lf-media-open lf-compose-media-open",
    undefined,
    { key: `open:${key}`, name: "View image" },
    (press) =>
      press
        .attr("data-lf-frame", sent ? undefined : "")
        .attr("data-lf-media-url", url)
        .on("mousedown", () => undefined, keepsFocus)
        .attr(
          "aria-label",
          numbered ? `View image, ${index + 1} of ${total}` : "View image",
        )
        .children(h.img.attr("src", url).attr("alt", "")),
  );
  const remove = buttonView(
    h,
    "mark",
    "lf-compose-media-remove",
    numbered ? `Remove image, ${index + 1} of ${total}` : "Remove image",
    { key: `remove:${key}`, name: "Remove image", action: "remove" },
    (press) =>
      press
        .attr("data-lf-corner", "")
        .on("click", FieldMessage.RemovedMedia({ index })),
  );
  const item = (sent ? h.p : h.span).key(key).class("lf-compose-media-item");
  if (!arriving) return item.children(open, remove);
  const still = item.attr("inert", "").children(open);
  return sent ? still.onMount(IntoView({})) : still;
};

// What the draft carries beside its words: the drawing a stroke attached, then each
// attached image. Each shows itself rather than its transport and each comes off with
// its own control, so nothing rides along with a comment unseen or beyond the user's
// reach. The drawing also takes back its last stroke here: the route a pointer or a
// finger has to that, wherever the box stands. Each is keyed by what it shows, an
// image by its picture and how many of the same came before it, so a picture coming or
// going leaves the others' presses, and the focus on one, where they were. A landed
// picture keeps the key of the pasted file it stood at while it uploaded (`stoodAt`), so
// its tile keeps its element and only its source changes. A browser paints an element's
// old picture until its new source has loaded, but paints a new element's picture only
// once it has loaded, even one decoded already, and meanwhile the empty tile shrinks and
// moves the pictures after it.
const shelf = (
  h: H,
  drawing: ShelfDrawing | null,
  paths: readonly string[],
  uploading: readonly string[],
  sent: boolean,
  stoodAt: Readonly<Record<string, string>>,
) => {
  const seen = new Map<string, number>();
  const keyOf = (picture: string) => {
    const before = seen.get(picture) ?? 0;
    seen.set(picture, before + 1);
    return `image:${before}:${picture}`;
  };
  // A picture that has landed stands once, as itself, while its upload ends.
  const landed = new Set(paths.flatMap((path) => stoodAt[path] ?? []));
  const arriving = uploading.filter((url) => !landed.has(url));
  const media = [...paths.map(scopedMediaUrl), ...arriving];
  const keys = [...paths.map((path) => stoodAt[path] ?? path), ...arriving].map(keyOf);
  const items = h.div
    .class(sent ? "lf-msg-media" : "lf-compose-media")
    .attr("role", "group")
    .attr("aria-label", "Attachments")
    .attr("hidden", drawing || media.length ? undefined : "")
    .children(
      drawing ? drawingItem(h, drawing) : null,
      media.map((url, index) =>
        mediaItem(
          h,
          url,
          index,
          media.length,
          sent,
          keys[index]!,
          index >= paths.length,
        ),
      ),
    );
  // A comment field's shelf scrolls its attachments sideways (response.css); a rewrite's
  // holds them in flow.
  return sent ? items : items.pipe(asReadingRegion({ name: "" }));
};

const CommentFieldNoDeps = Html.component({
  name: "CommentField",
  props: CommentFieldProps,
  model: FieldModel,
  message: FieldMessage,
  events: CommentFieldEvents,
  // The owner's nodes beside the words in the field, as the comment box's ⋯, and what it
  // keeps in view at the words' end (text-field.ts, the slot `foot`).
  slots: ["trailing", "foot"],
  reads: {
    draft: {
      provider: Drafts,
      select: (_model, props) => props.draft,
      onChange: () => FieldMessage.Moved(),
    },
    session: { provider: Sessions, select: (_model, props) => props.draft },
    error: { provider: ErrorsAt, select: (_model, props) => props.draft },
    place: {
      provider: BoxPlaces,
      select: (model) => model.scope,
      onChange: () => FieldMessage.Moved(),
    },
    shortcuts: {
      provider: ScopeBindings,
      select: (model) => ({ scope: model.scope }),
    },
    advertises: AdvertisesKeys,
    finger: UnderFinger,
    atStart: {
      provider: CaretsAtStart,
      select: (model) => model.scope,
    },
  },
}).make({
  init: () => ({
    composing: false,
    own: false,
    sends: null,
    scope: "",
    dictates: false,
    stoodAt: {},
  }),
  update: {
    Typed: ($, { text }) =>
      edited(
        $,
        $.props,
        writeAttachedMedia(text, shownDraft($.props, $.reads.draft).paths),
      ),
    Composing: ($, { on }) => $.evolve({ composing: on }),
    // The words a box stands holding are the user's own; then those it holds while they
    // write in it are, and none are once it is empty.
    Stood: ($, { scope, dictates }) =>
      $.evolve({
        scope,
        dictates,
        own: holdsWith($.props, shownDraft($.props, $.reads.draft).raw),
      }),
    // The draft or the user's place moved.
    Moved: ($) => {
      const { raw } = shownDraft($.props, $.reads.draft);
      const holds = holdsWith($.props, raw);
      const { here, inBox } = $.reads.place;
      const own = !holds ? false : here || inBox ? true : $.model.own;
      const { sends } = $.model;
      if (sends?.text === raw)
        return $.evolve({ own, sends: null }).emit(
          CommentFieldEvents.RequestedSend(sends),
        );
      return own === $.model.own ? $ : $.evolve({ own });
    },
    CameBack: ($) => ($.reads.error === null ? $ : $.run(acting("pass", $.props))),
    PutMedia: ($, { from, to, send, stoodAt }) => {
      const { text, paths } = shownDraft($.props, $.reads.draft);
      const raw = writeAttachedMedia(text, changePictures(paths, from, to));
      const held = send === null || $.props.busy || $.reads.error !== null;
      return edited($, $.props, raw).evolve({
        sends: held ? null : { text: raw, ...send },
        stoodAt: { ...$.model.stoodAt, ...stoodAt },
      });
    },
    PressedSend: ($, { alternate }) =>
      sending($, $.props, $.reads, alternate).run(acting("back", $.props)),
    PressedKey: ($, { command }) =>
      command === "text.send"
        ? sending($, $.props, $.reads, false)
        : $.emit(CommentFieldEvents.PressedKey({ command })),
    PressedLeave: ($) => $.run(Leave.make({})),
    PressedEnter: ($) => $.run(acting("words-end", $.props)),
    PressedCover: ($) =>
      $.run(acting("pass", $.props)).run(acting("words-end", $.props)),
    // The frame asks for a dictation only of a microphone that would act.
    PressedDictate: ($) => $.run(acting("dictate", $.props)),
    PressedRest: ($) => $.emit(CommentFieldEvents.PressedRest()),
    PressedStop: ($, { destination }) =>
      $.emit(CommentFieldEvents.PressedStop({ destination })),
    RemovedMedia: ($, { index }) => {
      const { text, paths: before } = shownDraft($.props, $.reads.draft);
      const after = before.filter((_path, at) => at !== index);
      return edited($, $.props, writeAttachedMedia(text, after))
        .run(RecordPictures.make({ before, after }))
        .run(RememberWriting.make({}))
        .run(ReturnToWords.make({}));
    },
    // Keeping a drawing leaves its Undo under the user; removing it returns to words.
    UndidStroke: ($) => $.emit(CommentFieldEvents.RequestedUndoStroke()),
    RemovedDrawing: ($) =>
      $.emit(CommentFieldEvents.RequestedRemoveDrawing()).run(ReturnToWords.make({})),
    // Pasting files is the user coming back to the box. It takes pictures, and says so of
    // any other file, and a box that takes none says why, over an earlier refusal too, so
    // every paste is answered.
    Pasted: ($, { files }) => {
      const passed = $.run(acting("pass", $.props));
      if ($.props.busy) return passed;
      const pictures = files.filter(isPicture);
      const refusal = $.props.refusesMedia;
      if (pictures.length && refusal)
        return passed.run(acting("refuse", $.props, refusal));
      const taken = pictures.length
        ? passed
            .run(acting("stop-dictating", $.props))
            .run(RememberWriting.make({}))
            .run(Upload.make({ draft: $.props.draft, pictures }).pipe(Command.asNoop))
        : passed;
      return pictures.length < files.length
        ? taken.run(
            acting("refuse", $.props, "Files other than images can’t be attached"),
          )
        : taken;
    },
  },
  view: (h, model) => {
    const props = h.props;
    const { session, error, place, shortcuts, advertises, finger } = h.reads;
    const { raw, paths } = shownDraft(props, h.reads.draft);
    const holds = holdsWith(props, raw);
    const { phase, status, failure } = session.dictation;
    const writing = place.here || place.inBox || phase !== "idle";
    const bindings = sendBindingsOf(props);
    const sendKey = advertises ? spell(bindings[0] ?? "") : "";
    // The box at rest, which a press at its end and a walk's pips before its words are
    // for. Neither stands once the user writes in the box, holds words there or
    // dictates: the box is then for their words.
    const resting = !writing && !holds && !status;
    const offered = !resting ? "" : props.enters === undefined ? "" : props.enters;
    const press = offered === null || typeof offered === "string" ? null : offered;
    const suffix =
      !advertises || offered === null
        ? ""
        : place.here
          ? sendKey
          : press
            ? ""
            : place.hint;
    // The field's owner offers only a press that stands (panel/field-readings.ts,
    // `stands`); a hint shows only where keys are advertised.
    const rest =
      press && (!press.hint || advertises)
        ? { ...press, keys: advertises ? press.keys : [] }
        : null;
    const pressText = rest ? [rest.word, ...rest.keys.map(spell)].join(" ") : "";
    const startPips = resting && props.pips ? props.pips : null;
    const carriesPips = props.pips !== undefined && !holds;
    const word = status || props.hint;
    const entering = typeof offered === "string" && (suffix || finger) ? offered : "";
    const keyed = [[word, entering].filter(Boolean).join(" · "), suffix]
      .filter(Boolean)
      .join(" ");
    const placeholder =
      (suffix || rest || entering) && !status
        ? [keyed, pressText].filter(Boolean).join(" · ")
        : word;
    const parts = status ? null : (props.hintParts ?? null);
    const lead = status ? "" : (props.hintLead ?? "");
    const hint: HintProps = {
      rich: Boolean(
        ((suffix || rest || entering || startPips) && !status) ||
        parts !== null ||
        lead,
      ),
      reflow: !carriesPips,
      lead,
      words: parts ?? word,
      entering,
      key: suffix,
    };
    const closed = Boolean(props.closed);
    const uploading = session.uploading !== null;
    const corner = (props.cornerAtRest ?? true) || writing;
    const canSend = takesSend(props, h.reads);
    const micShown =
      offersDictation(props, model) &&
      !closed &&
      (phase !== "idle" || (!holds && !uploading && corner));
    const send: SendProps = {
      label: capitalized(props.sends),
      action: props.action ?? "send",
      className: props.sendClass ?? "",
      disabled: !canSend,
      sending: session.send === false,
      hidden: micShown || closed || (!corner && !(holds && model.own)),
      empty: !holds,
      keys: ariaKeys(bindings) ?? "",
      binding: bindings[0] ?? null,
      line: sendKey === spell("Enter") ? "Shift+Enter" : "",
      composing: model.composing,
      session: props.draft,
    };
    const scope = h.id("box");
    const ring = props.ring ?? "box";
    const shelfPlace = props.shelf ?? "over";
    const editor = TextField(h)
      .key("editor")
      .ref(EditorRef)
      .readOnly(closed)
      .attrs(props.marks ?? {})
      .attr("name", props.name)
      .attr("data-lf-voice", props.marks?.["data-lf-voice"] ?? "leaf")
      .attr(KEY_SCOPE, scope)
      .attr("data-lf-focus-face", "control")
      .attr("placeholder", placeholder || undefined)
      .attr("aria-label", props.label)
      .attr("aria-busy", uploading ? "true" : undefined)
      // On a field that can hold a `slot="start"` walk strip (the floating panel's empty
      // boxes), the stationary `leaf-text` owns the reflow allowance across strip entry
      // and exit (`"text"` at rest so controls still cannot shift passively; `"controls"`
      // while a strip stands so joining/leaving stops may repack). Other boxes keep the
      // narrower `data-lf-reflow="text"` on `BoxHint`.
      .attr(
        "data-lf-reflow",
        carriesPips ? (startPips ? "controls" : "text") : undefined,
      )
      .attr("aria-keyshortcuts", ariaKeys(Object.values(shortcuts).flat()) ?? undefined)
      // A pasted picture is the box's to take or refuse, ahead of the editor reading
      // the paste as text; a paste of words alone is the editor's.
      .on(
        "paste",
        ({ files }) => (files.length ? FieldMessage.Pasted({ files }) : undefined),
        { preventDefault: true },
      )
      .onMount(
        AttachEditor({
          draft: props.draft,
          scope,
          blank: props.blank ?? NO_BLANK,
          closed,
          mirrored: Boolean(props.mirrored),
          saves: Boolean(props.saves),
          releases: Boolean(props.releases),
          cuts: Boolean(props.cuts),
          returns: bindings.includes("Enter"),
        }),
      )
      .children(
        startPips
          ? StopPips(h, startPips, (destination) =>
              FieldMessage.PressedStop({ destination }),
            ).onMount(StandsWhereTheUserIs({}))
          : null,
        BoxHint(h, { key: "hint", props: hint }),
        rest ? restPress(h, rest) : null,
        h.slots.foot,
      );
    return h.div
      .class("lf-compose-seat")
      .attr(BOX, scope)
      .attr("data-lf-draft", props.draft)
      .attr(SESSION, props.draft)
      .children(
        CompositionFrame(h, {
          key: "frame",
          props: {
            send: props.seated ? null : send,
            words: holds,
            shelf: shelfPlace,
            dictation: offersDictation(props, model)
              ? {
                  phase,
                  failure,
                  status,
                  hidden: !micShown,
                  disabled:
                    phase === "stopping" ||
                    Boolean(props.busy) ||
                    uploading ||
                    error !== null,
                }
              : null,
            error,
            alternate: props.alternate
              ? {
                  word: props.alternate,
                  disabled: !canSend,
                  sending: session.send === true,
                  composing: model.composing,
                }
              : null,
            keys: {
              box: boxKeys(props, scope, h.reads.atStart),
              // A finger sees nothing change as the words let go of a caret whose
              // keyboard has gone, so its back gesture takes the next step.
              leaves: Boolean(props.inThread) && advertises,
            },
            hint: raw && !place.here ? place.hint : "",
            focusFace: ring === "box" ? "" : ring === "over" ? "over" : null,
          },
          onEmit: {
            RequestedSend: ({ alternate }) => FieldMessage.PressedSend({ alternate }),
            RequestedUncover: () => FieldMessage.PressedCover(),
            RequestedDictate: () => FieldMessage.PressedDictate(),
            RequestedKey: ({ command }) => FieldMessage.PressedKey({ command }),
            RequestedLeave: () => FieldMessage.PressedLeave(),
            RequestedEnter: () => FieldMessage.PressedEnter(),
          },
          slots: {
            shelf: shelf(
              h,
              props.drawing ?? null,
              paths,
              session.uploading ?? [],
              shelfPlace === "message",
              model.stoodAt,
            ),
            words: editor,
            trailing: h.slots.trailing,
          },
        }),
      );
  },
});

/** The comment box's field (the header), keyed by the draft it writes:
 *  `CommentField(h, { key: draft, props: { draft, ... }, onEmit })`. */
export const CommentField = Component.provide(CommentFieldNoDeps, [fieldServices]);

const SeatedMessage = UiSchema.TaggedEnum({ Pressed: {} });
/** The send of a box whose owner seats it outside the box (`seated`), as a rewrite's Save
 *  stands in its message's head, drawn there from the box's props:
 *  `SeatedSend(h, { key, props, onEmit })`. It reads what the box reads, so it says
 *  when a press would send nothing as the frame's Send does, and a press of it is the
 *  box's send press, with its checks (`sending`): it tells the owner `RequestedSend`,
 *  and leaves the user where the frame's Send does, in the box presenting the session. */
const SeatedSendNoDeps = Html.component({
  name: "CommentField.SeatedSend",
  props: CommentFieldProps,
  model: Schema.Null,
  message: SeatedMessage,
  events: CommentFieldEvents,
  reads: {
    draft: { provider: Drafts, select: (_model, props) => props.draft },
    session: { provider: Sessions, select: (_model, props) => props.draft },
    error: { provider: ErrorsAt, select: (_model, props) => props.draft },
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($) => sending($, $.props, $.reads, false).run(acting("back", $.props)),
  },
  view: (h) => {
    const props = h.props;
    const label = capitalized(props.sends);
    const bindings = sendBindingsOf(props);
    return buttonView(
      h,
      "symbol",
      `${props.sendClass ?? ""} lf-compose-submit`.trim(),
      label,
      {
        key: "send",
        action: props.action ?? "send",
        keys: bindings.slice(0, 1).map((binding) => [spell(binding)]),
      },
      (press) =>
        press
          .attr("aria-label", label)
          .attr("aria-disabled", takesSend(props, h.reads) ? "false" : "true")
          .attr("aria-busy", h.reads.session.send === null ? undefined : "true")
          .attr("data-lf-tone", "user")
          .attr("aria-keyshortcuts", ariaKeys(bindings) ?? "")
          .attr(SESSION, props.draft)
          .on("click", SeatedMessage.Pressed()),
    );
  },
});
export const SeatedSend = Component.provide(SeatedSendNoDeps, [fieldServices]);

// The one press the box offers at rest at its field's end (`enters`): it leaves focus
// where it stands, and acts there, as the key it shows would, so it is pressed where the
// user stands (dom/press.js, `standsFor`), and a surface open there, such as a thread's
// card, isn't put away at its release.
export const StandsWhereTheUserIs = Mount.make(
  "CommentField.restPress",
  {},
  (press: HTMLElement) =>
    Effect.sync(() => {
      standsFor(press, () => focused(readAtom));
      return Component.noop;
    }),
);
const restPress = (h: Html.H<Msg>, { word, keys, hint, tone }: RestPress) =>
  h.span
    .key("rest")
    .attrs(selectableAttributes("button", "lf-compose-press", "inline"))
    .attr("slot", "end")
    .attr("data-lf-hint", hint ? "" : undefined)
    .attr("data-lf-control", hint ? undefined : "")
    .attr("data-lf-tone", !hint && tone ? tone : undefined)
    .attr("tabindex", "-1")
    .attr(NOTICE_PRESS, "")
    .on("mousedown", () => undefined, keepsFocus)
    .on("click", FieldMessage.PressedRest())
    .onMount(StandsWhereTheUserIs({}))
    .children(
      h.span.class("lf-compose-press-word").children(word),
      keys.length ? KeySequence(h, neutralSteps(keys)) : null,
    );

const WidgetFieldProps = Schema.Struct({
  widget: Schema.String,
  verb: Schema.String,
  unit: Schema.optional(Schema.String),
  framed: Schema.optional(Schema.Boolean),
  name: Schema.String,
  label: Schema.String,
  hint: Schema.String,
  sends: Schema.optional(Schema.String),
  saved: Schema.optional(Schema.String),
  refusesMedia: Schema.optional(Schema.NullOr(Schema.String)),
  busy: Schema.optional(Schema.Boolean),
  cornerAtRest: Schema.optional(Schema.Boolean),
  // What the user chose in the `options` slot, in the few words that stand for it: empty
  // while they have chosen nothing, and absent from a field that offers no options, since
  // a view can't tell whether its slot was filled.
  chosen: Schema.optional(Schema.String),
});

const WidgetFieldMessage = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  RequestedSend: { text: Schema.String },
  PressedOptions: { method: OpenMethod },
  ClosedOptions: {},
});

// The lock a tab holds on `draft` while its user is in the draft's box, and waits for to
// learn that no other tab's user is. A page served over plain http has no locks.
const draftLock = (draft: string, holds: boolean) =>
  Effect.promise((signal) => {
    const until = async () => {
      if (holds) await new Promise((end) => signal.addEventListener("abort", end));
    };
    const locks = navigator.locks as LockManager | undefined;
    const name = `${PAGE_SCOPE}lf-writing:${draft}`;
    return locks?.request(name, { signal }, until) ?? until();
  });
// Whether the user is in the box of `draft`, though they are in another window meanwhile.
const inBox = Atom.family((draft: string) =>
  Atom.make((get) => sessionAt(focused(get)) === draft),
);
// Asks to send the words of `draft` each time the user leaves its box, and as it is drawn
// with the user elsewhere, for words a closed tab or another device left.
const outOfBox = (draft: string) =>
  Subscription.make("WidgetField.outOfBox", draft, (draft) =>
    Atom.toStream(inBox(draft)).pipe(
      Stream.zipWithIndex,
      Stream.switchMap(([inside, index]) => {
        const locked = Stream.fromEffect(draftLock(draft, inside));
        const left = Stream.make(WidgetFieldMessage.RequestedSend({ text: "" }));
        if (inside) return Stream.drain(locked);
        return index ? left : Stream.flatMap(locked, () => left);
      }),
    ),
  );

const WidgetFieldEvents = UiSchema.TaggedEnum({
  RequestedSend: {
    text: Schema.String,
    attempt: Schema.optional(Schema.String),
  },
});

/** The field a package draws for its widget `widget`'s verb `verb`: Leaf keeps its words
 *  in the verb's `Draft` (`widgetDraft`), saving edits automatically and reporting the
 *  draft's `attempt` on `RequestedSend`, so a package neither names a draft nor writes a
 *  save Command of its own. A send of a box holding only space says it holds nothing. It
 *  wears a comment box's border and ring, which `framed: false` leaves to a box the
 *  package draws round it.
 *
 *  What a package draws in `options`, choices that go along with the words, opens in a row
 *  under the field from a ⋯ before Send (field-options.ts). The package keeps what the user
 *  chose, in the draft's `payload`, which lasts and leaves with its words, and names it in
 *  `chosen`, which stands in the ⋯'s place and opens the row as it does. A field given no
 *  `chosen`, not even an empty one, has no ⋯. Opened by a pointer, the row leaves the
 *  caret in the words. Writing on closes it.
 *
 *  A field takes `sends`, what its Send does, or else `saved`, the words its verb holds
 *  now. With `saved` it shows those until the user changes them, draws no Send, and asks
 *  to send the change as they leave it, or as it is drawn where a closed tab left one,
 *  so words at rest in it are always recorded; `text` is empty where the user cleared
 *  them. */
export const WidgetField = Html.component({
  name: "WidgetField",
  props: WidgetFieldProps,
  // How the user opened the options, or null while they are closed.
  model: Schema.Struct({ opened: Schema.NullOr(OpenMethod) }),
  message: WidgetFieldMessage,
  events: WidgetFieldEvents,
  slots: ["options"],
  reads: {
    draft: {
      provider: Draft,
      select: (_model, props) => ({
        id: props.widget,
        verb: props.verb,
        unit: props.unit,
      }),
    },
  },
}).make({
  init: () => ({ opened: null }),
  update: {
    Edited: ($, { value }) =>
      !value && $.reads.draft === null && !$.props.saved
        ? $.evolve({ opened: null })
        : $.evolve({ opened: null }).run(
            Draft.set(
              { id: $.props.widget, verb: $.props.verb, unit: $.props.unit },
              { text: value, payload: $.reads.draft?.payload },
            ),
          ),
    RequestedSend: ($, { text }) => {
      const { saved, widget: id, verb, unit } = $.props;
      const { draft } = $.reads;
      if (saved !== undefined) {
        if (!draft) return $.model;
        if (draft.text === saved) return $.run(Draft.set({ id, verb, unit }, null));
      }
      const attempt = draft?.attempt;
      return $.evolve({ opened: null })
        .run(...(attempt === undefined ? [] : [AskToSend.set(id, attempt)]))
        .emit(
          WidgetFieldEvents.RequestedSend({
            text: saved === undefined ? text : (draft?.text ?? ""),
            ...(attempt !== undefined && { attempt }),
          }),
        );
    },
    PressedOptions: ($, { method }) =>
      $.evolve({ opened: $.model.opened === null ? method : null }),
    ClosedOptions: ($) => $.evolve({ opened: null }),
  },
  subscriptions: ({ props: { widget, verb, unit, saved } }) =>
    saved === undefined ? [] : [outOfBox(widgetDraft(widget, verb, unit))],
  view: (h, { opened }) => {
    const {
      widget,
      verb,
      unit,
      framed = true,
      chosen,
      saved,
      sends = "send",
      ...props
    } = h.props;
    const draft = widgetDraft(widget, verb, unit);
    const words = h.id("words");
    const row = h.id("options");
    const open = opened !== null;
    const opens = { id: row, label: "Options", open, withWords: true };
    const onPress = (method: OpenMethod) =>
      WidgetFieldMessage.PressedOptions({ method });
    const closes = () => WidgetFieldMessage.ClosedOptions();
    const offers = chosen !== undefined;
    return CommentField(h, {
      key: draft,
      props: {
        ...props,
        sends,
        draft,
        content: "text",
        ring: framed ? "box" : "surface",
        shelf: "under",
        ...(saved !== undefined && {
          blank: { text: saved },
          seated: true,
          saves: true,
        }),
        ...(offers && { marks: { id: words, "data-final-focus": row } }),
      },
      onEmit: (event) =>
        event._tag === "Edited"
          ? WidgetFieldMessage.Edited({ value: event.value })
          : event._tag === "RequestedSend"
            ? WidgetFieldMessage.RequestedSend({ text: event.text })
            : undefined,
      slots: offers
        ? {
            // The ⋯ stands for as long as the row does, so a choice made there changes
            // nothing in the field under the user's aim.
            trailing: [
              open || !chosen ? optionsPress(h, { ...opens, onPress }) : null,
              optionsRow(
                h,
                {
                  ...opens,
                  open: opened,
                  field: words,
                  side: "bottom",
                  onClose: closes,
                  onLeave: closes,
                },
                (row) => row.children(h.slots.options),
              ),
            ],
            foot:
              open || !chosen ? null : chosenPress(h, { ...opens, chosen, onPress }),
          }
        : {},
    });
  },
});
