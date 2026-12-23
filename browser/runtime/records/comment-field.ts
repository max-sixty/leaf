/* The comment box's field (`CommentField`): the editor a user writes in, with its frame,
   its shelf and its Send, which every box draws, in every place a box stands: a
   passage's comment, a thread's reply, the floating panel's own field, a message's
   rewrite and a widget's verb, as an option written into a group of options is.

   Its owner draws it where the box stands, keyed by the draft it writes (records/
   drafts.js), and gives it as props what the box says and offers there. The field
   tells its owner what the user asked of it (`CommentFieldEvents`): the draft as it now
   stands, words and pictures together (`Edited`), which the owner saves with what it
   keeps beside the words, as the pick an option was written beside or the passage a
   comment is about; a send (`RequestedSend`); a press of one of the owner's keys or of
   the press at the field's end; and a drawing's own presses. The owner decides each,
   and says what holds the box meanwhile, such as a send still out (`busy`).

   The words are the draft's: the field shows its reading (`draftAtom`), nothing while
   this document sends it, and the owner's words where it holds none (`blank`), as a
   rewrite shows its message's. Its editor (`leaf-text`) holds the user's caret, undo
   history and an input method's unfinished words, which no draw rebuilds: the field
   draws the element and its one Mount (`AttachEditor`) writes a reading's words into it
   only where they differ from the editor's own, so the echo of the user's typing writes
   nothing, and words a refusal gives back ahead of the box's own go in ahead of them,
   so the caret and the history stay with what the user began since (`putAhead`). The
   Mount presents the box's editing session while the box stands (records/
   editor-sessions.js), so a box drawn afresh for the same draft, as a thread's reply on
   the next surface is, takes up the caret, history, upload and dictation the last held.
   A box drawn where no session holds them, as a reply's once the user has pressed away
   from its closed card, starts its caret where the user left it in the words when the
   Mount stands the box as the draft's editor (records/draft-editors.js,
   `registerDraftEditor`), so Resume writing, history and revisions find it too.

   Return sends a box that holds one line from every keyboard, and a box of lines from a
   fine pointer's, where Shift+Return makes a line, which the box's hint and Send's
   tooltip say; Mod+Enter sends from every box. A press on Send is that Return pressed
   from the box, so it leaves the user where Return does: wherever the send hands them
   on to, or else in the box, never on the control (`BackToWords`). While an input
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
   rewrite's pictures stand under its words, as its message draws them, where one an
   upload brings can arrive out of view: it is the paste's result, so it comes into
   view in the draw that first holds it, unless the user moved on meanwhile
   (`Landed`). A paste of pictures uploads them in the box's session, unless the box
   takes none (`refusesMedia`), which it says over its words. An error about the box or
   its draft (transport/errors.js) stands over its words and actions until the user
   comes back to them: an edit, a picture pasted, a press on the cover or a key there, a
   send key or press, which only lifts it and puts the caret at the words' end, or
   Resume writing. While it stands the box sends nothing, so words the user has not seen
   again are never sent. An error about the box itself goes as the box does. */
import {
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Layer,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Atom } from "/vendor/effect-ui.js";
import { capitalized, counted } from "../lib/words.js";
import { actionPress, selectableAttributes } from "../lib/controls.js";
import { noop } from "../lib/effect-helpers.js";
import { titleWhereCut } from "../lib/tooltip.js";
import { closestAcross } from "../lib/shadow-tree.js";
import { canvas2D } from "../lib/canvas.js";
import { asReadingRegion } from "../readings/reading-regions.js";
import { ariaKeys, spell, submitBindings } from "../dom/keyboard/bindings.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { KeyRow } from "../dom/keyboard/key-reading.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import { AdvertisesKeys, ScopeBindings } from "../dom/keyboard/shown-keys.js";
import { focusDestination, focused } from "../dom/focus.js";
import { standsFor } from "../dom/press.js";
import { createStateAtom, readAtom } from "../base/state-atom.js";
import { caretAtKey, fieldCaret, readCaret } from "../dom/focus-targets.js";
import type { AtomRead } from "../base/state-atom.js";
import { draftAtom, type DraftReading, widgetDraft } from "./drafts.js";
import { StopPips, WalkStopsSchema } from "./walk-position.js";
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
  type SessionReading,
} from "./editor-sessions.js";
import { readAttachedMedia, scopedMediaUrl, writeAttachedMedia } from "./media.js";
import { followBoxGrowth, readBoxPlace } from "./thread/reply-landing.js";
import { leaveBox } from "./thread/landing.js";
import { errorOver, Errors, errorsAtom } from "../transport/errors.js";
import type { RaisedError } from "../transport/errors.js";
import { Notifications, NOTICE_PRESS } from "../transport/notifications.js";
import {
  BoxHint,
  CompositionFrame,
  HintWordsSchema,
  NEW_LINE,
  ShelfPlace,
  frameScopeOf,
} from "./field-frame.js";
import { lentFace } from "../readings/key-badges/command-hints.js";
import type { HintProps, SendProps } from "./field-frame.js";

type Editor = HTMLElementTagNameMap["leaf-text"];

// Leaf's text field, whose words its Mount writes (`AttachEditor`), taking typing or
// not as a property.
const TextField = Html.customElement({
  tag: "leaf-text",
  properties: { readOnly: Schema.Boolean },
});
const EditorRef = Renderer.ref<Editor>("CommentField.editor");

/** Where the user is as to a box, read from where focus is: in its words (`here`), or
 *  on anything the box holds (`inBox`), and the key that enters the box from there,
 *  where the comment key's destination is this box (`publishInputHint`). */
const BoxPlace = Schema.Struct({
  here: Schema.Boolean,
  inBox: Schema.Boolean,
  hint: Schema.String,
});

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

const boxPlace = Atom.family((scope: string) =>
  Atom.make((get) => {
    const at = focused(get);
    const entered = get(enteredBox.atom);
    return {
      here: at?.getAttribute(KEY_SCOPE) === scope,
      inBox: closestAcross(at, `[${BOX}]`)?.getAttribute(BOX) === scope,
      hint: entered?.box?.getAttribute(KEY_SCOPE) === scope ? entered.label : "",
    };
  }).pipe(
    Atom.withEquality(
      (a: typeof BoxPlace.Type, b: typeof BoxPlace.Type) =>
        a.here === b.here && a.inBox === b.inBox && a.hint === b.hint,
    ),
  ),
);
const BoxPlaces = UiAtom.family(boxPlace, { name: "CommentField.place" });
const Drafts = UiAtom.family(draftAtom, { name: "CommentField.draft" });
const Sessions = UiAtom.family(sessionAtom, { name: "CommentField.session" });
const errorAt = Atom.family((draft: string) =>
  Atom.make((get) => errorOver(get, draft)?.message ?? null),
);
const ErrorsAt = UiAtom.family(errorAt, { name: "CommentField.error" });
const LentFaces = UiAtom.family(lentFace, { name: "CommentField.lent" });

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
    const reading = get(draftAtom(draft));
    return Boolean(reading && !reading.sending && reading.text);
  }),
);
/** Whether the draft `draft` holds words or pictures this document isn't sending, read
 *  through `get`. */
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

/** The frame of the box `field` and its key, while its words cover its placeholder and
 *  the user isn't in it, read through `get`: where the box shows the key that enters it
 *  (`.lf-compose-key`, response.css). */
export const coveredBox = (get: AtomRead, field: Element | null | undefined) => {
  const draft = field?.closest(`[${BOX}]`)?.getAttribute("data-lf-draft");
  if (!field || !draft || focused(get) === field || !holdsDraft(get, draft))
    return null;
  const frame = field.closest<HTMLElement>(".lf-compose-field");
  const key = frame?.querySelector<HTMLElement>(":scope > .lf-compose-key");
  return frame && key ? { frame, key } : null;
};

/** The draft the box holding `node` writes, or null outside one. */
export const draftAt = (node: Element | null | undefined) =>
  node?.closest(`[${BOX}]`)?.getAttribute("data-lf-draft") ?? null;

// The editors of the boxes that take no words now (`closed`), as each box says while it
// stands: each box its own, since two boxes can show one draft, as a seated thread's
// reply and the panel's do.
const closedBoxes = createStateAtom<ReadonlySet<Element>>(new Set());
const closeBox = (editor: Element, closed: boolean) => {
  const now = closedBoxes.peek();
  if (now.has(editor) === closed) return;
  const next = new Set(now);
  if (closed) next.add(editor);
  else next.delete(editor);
  closedBoxes.set(next);
};
/** Whether the box `field` takes no words now, read through `get`, as the panel's field
 *  while a mode stands: it asks `closed` rather than `readOnly`, which an upload in
 *  flight also sets on a box that `c` may still move to another passage. */
export const takesNoWords = (get: AtomRead, field: Element | null | undefined) =>
  Boolean(field && get(closedBoxes.atom).has(field));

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

/** The one press a box offers at rest at its field's end, such as Next On Me or a
 *  passing notice's Undo: its word, the keys that make it now, whether it is a quiet
 *  shortcut hint (duplicate mode exit `Close [esc]`), and an optional tone. */
export const RestPressSchema = Schema.Struct({
  word: Schema.String,
  keys: Schema.Array(Schema.String),
  hint: Schema.optional(Schema.Boolean),
  tone: Schema.optional(Schema.Literals(["user", "thread"])),
});
export type RestPress = typeof RestPressSchema.Type;

/** What makes a box hold something to send: any character (`words`), words beyond
 *  space (`text`), as an option's title, or always, as a rewrite, which an empty box
 *  deletes. A drawing counts as something too. */
const Content = Schema.Literals(["words", "text", "always"]);

const BlankSchema = Schema.Struct({
  text: Schema.String,
  payload: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const NO_BLANK: typeof BlankSchema.Type = { text: "" };

export const CommentFieldProps = Schema.Struct({
  // The draft the box writes (records/drafts.js) and the editing session it presents,
  // which is the draft's own where it names none.
  draft: Schema.String,
  session: Schema.optional(Schema.String),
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
  // What entering the box says beside its key, or the one press it offers at rest at
  // its field's end; null where no key enters it at rest.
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
  // A box of one line, as an option's title, where Return sends from every keyboard.
  oneLine: Schema.optional(Schema.Boolean),
  busy: Schema.optional(Schema.Boolean),
  // What the box shows while its draft holds none, and what a draft started from those
  // words while no box shows the session keeps beside them (records/editor-sessions.js,
  // `Blank`): a rewrite's message's words, and that message's content version.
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
  // Whether the box stands in a thread, which Escape leaves it for.
  inThread: Schema.optional(Schema.Boolean),
  // Whether the user's own act in the box begins their writing there, as a thread's
  // reply's does (records/editor-sessions.js, `engage`).
  engages: Schema.optional(Schema.Boolean),
  // Whether the box mirrors a draft a thread owns, which Resume writing reaches through
  // the thread (records/draft-editors.js).
  mirrored: Schema.optional(Schema.Boolean),
  // Whether the surface lets the box's thread go on elsewhere as the box goes, rather
  // than putting it away, as a seat a widget stops drawing does (records/
  // editor-sessions.js, `release`).
  releases: Schema.optional(Schema.Boolean),
  // Whether the field's title reads its words whole where it cuts them short.
  cuts: Schema.optional(Schema.Boolean),
  // Attributes of the owner's on the editor, such as an id other controls name.
  marks: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  // What draws the box's focus ring (element-marks.css, `data-lf-focus-face`): its own
  // frame, as a comment box's (`box`, the default), or a floating comment box's over it
  // (`over`); a surface around it, as the floating panel's field and an option group
  // (`surface`); or the editor itself, as an outlet's comment box rings (`self`).
  ring: Schema.optional(Schema.Literals(["box", "over", "surface", "self"])),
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
  // The place among the draft's pictures of the newest an upload brought to a rewrite
  // while the user's word on seeing it stood, until the draw that first holds it
  // brings it into view (`Landed`).
  arriving: Schema.NullOr(Schema.Number),
  // The draft a kept press sends (`Landed`), until its owner has saved it: a package's
  // owner reads the draft as it hears the send (extending-leaf.md, `WidgetField`).
  sends: Schema.NullOr(
    Schema.Struct({ raw: Schema.String, alternate: Schema.Boolean }),
  ),
});
type Model = typeof FieldModel.Type;

const Pictures = Schema.Array(Schema.instanceOf(window.Blob));
const FieldMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Composing: { on: Schema.Boolean },
  CameBack: {},
  // An upload brought pictures, the newest to come into view where `reveal`.
  Landed: {
    paths: Schema.Array(Schema.String),
    reveal: Schema.Boolean,
    send: Schema.NullOr(Schema.Boolean),
  },
  // Taking back or redoing a step of the box's history changes its pictures from
  // `from` to `to` (`changePictures`).
  PutMedia: { from: Schema.Array(Schema.String), to: Schema.Array(Schema.String) },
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
  Pasted: { pictures: Pictures },
});
type Msg = (typeof FieldMessage)["Type"];

/** What the user asked of the box, which its owner decides on. */
const CommentFieldEvents = UiSchema.TaggedEnum({
  // The draft as it now stands, its words with its pictures' Markdown.
  Edited: { value: Schema.String },
  // A send of the draft: its words trimmed, the draft whole, whether the second send
  // asked for it, and whether it takes the user to its thread, as every send does but
  // one kept for a picture while they went elsewhere.
  RequestedSend: {
    text: Schema.String,
    raw: Schema.String,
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
  ...(props.oneLine ? ["Enter", "Mod+Enter"] : submitBindings()),
  ...(props.extraSendKeys ?? []),
];
// Whether the box offers a dictation: a box that sends, where the browser hears speech
// (`dictates`, which the box reads as it stands).
const offersDictation = (props: CommentFieldProps, model: Model) =>
  model.dictates && (props.action ?? "send") === "send" && !props.seated;
const sessionOf = (props: CommentFieldProps) => props.session ?? props.draft;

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
const ToWordsEnd = onEditor("CommentField.toWordsEnd", atWordsEnd);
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
const backFrom = <R>(
  get: AtomRead,
  editorOf: Effect.Effect<InputField | null, never, R>,
) =>
  Effect.gen(function* () {
    const from = focused(get);
    // After the owner's send, which may hand the user on.
    yield* Effect.yieldNow;
    const editor = yield* editorOf;
    if (editor && from !== editor && focused(get) === from)
      focusDestination(editor, "return");
  });
const BackToWords = Command.make("CommentField.backToWords", {}, () =>
  backFrom(readAtom, ownEditor).pipe(Effect.as(Component.noop)),
);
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
// box presents the session once their bytes are there. A send its owner seats outside
// the box (`SeatedSend`) asks too for what the frame's Send does in its own editor
// (`ToWordsEnd`, `BackToWords`), in the box presenting the session.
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
  "drop-send",
]);
class BoxActs extends Command.Service<BoxActs>()("CommentField.acts", {
  args: {
    act: Act,
    draft: Schema.String,
    session: Schema.String,
    words: Schema.String,
  },
}) {}
class Upload extends Command.Service<Upload>()("CommentField.upload", {
  args: { session: Schema.String, pictures: Pictures },
}) {}
const fieldServices = Layer.mergeAll(
  BoxActs.toLayer(
    Effect.gen(function* () {
      const errors = yield* Errors;
      const notifications = yield* Notifications;
      const sessions = yield* EditorSessions;
      const registry = yield* AtomRegistry.AtomRegistry;
      const presenting = (session: string) => {
        const editor = sessions.field(session);
        return editor?.isConnected ? editor : null;
      };
      return ({ act, draft, session, words }) =>
        act === "dictate"
          ? // The box pressed presents the dictation, where two show one draft.
            Effect.gen(function* () {
              const refs = yield* Renderer.Refs;
              const editor = Option.getOrUndefined(yield* refs.lookup(EditorRef));
              yield* Effect.promise(() => sessions.dictate(session, editor));
            })
          : act === "back"
            ? backFrom(
                (atom) => registry.get(atom),
                Effect.sync(() => presenting(session)),
              )
            : Effect.sync(() => {
                if (act === "pass") errors.passErrorsAt(draft);
                else if (act === "refuse") errors.raiseError(words, { subject: draft });
                else if (act === "say") notifications.announce(words);
                else if (act === "keep-send" || act === "keep-alternate") {
                  sessions.keepSend(session, act === "keep-alternate");
                  notifications.notice("Sending once the image is added", {
                    stands: (get) => get(sessionAtom(session)).send !== null,
                  });
                } else if (act === "drop-send") sessions.keepSend(session, null);
                else if (act === "words-end") {
                  const editor = presenting(session);
                  if (editor) atWordsEnd(editor);
                } else sessions.cancelDictation(session);
              });
    }),
  ),
  // The thumbnail arriving in the shelf is the paste's result, so only a listener is
  // told it began.
  Upload.toLayer(
    Effect.gen(function* () {
      const notifications = yield* Notifications;
      const sessions = yield* EditorSessions;
      return ({ session, pictures }) =>
        Effect.promise(() => {
          notifications.announce(
            pictures.length === 1
              ? "Adding image…"
              : `Adding ${pictures.length} images…`,
          );
          return sessions.upload(session, pictures);
        });
    }),
  ),
);
const acting = (act: typeof Act.Type, props: CommentFieldProps, words = "") =>
  BoxActs.make({ act, draft: props.draft, session: sessionOf(props), words }).pipe(
    Command.asNoop,
  );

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
      session: Schema.String,
      // The box's own key scope (`scope`).
      scope: Schema.String,
      // What the box holds with no draft (`CommentFieldProps.blank`).
      blank: BlankSchema,
      closed: Schema.Boolean,
      engages: Schema.Boolean,
      mirrored: Schema.Boolean,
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
            const listening = new AbortController();
            const { signal } = listening;
            const options = { signal };
            const reading = draftAtom(args.draft);
            editor.value = shownDraft(args, registry.get(reading)).text;
            editor.addEventListener(
              "input",
              () => {
                sessions.dictationEdited(current.session);
                if (current.engages) sessions.engage(current.session);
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
                else if (current.engages && event.target === editor)
                  sessions.engage(current.session);
              },
              options,
            );
            // The field owns text editing; the box reserves Return for its send.
            editor.addEventListener(
              "lf-edit-return",
              (event) => {
                if (current.returns) event.preventDefault();
              },
              options,
            );
            if (args.cuts) titleWhereCut(editor, signal);
            (editor as WithMedia)[PUT_MEDIA] = (from, to) =>
              send(FieldMessage.PutMedia({ from: [...from], to: [...to] }));
            closeBox(editor, args.closed);
            const unregister = registerDraftEditor(args.draft, {
              input: editor,
              mirrored: args.mirrored,
              closed: () => current.closed,
              box: () => editor.closest<HTMLElement>(".lf-compose-seat"),
            });
            // Presenting the session takes up what the field that last presented it held,
            // and hands it on as this Mount's scope closes.
            yield* sessions.attach(args.session, {
              field: editor,
              draft: args.draft,
              get blank() {
                return current.blank;
              },
              land: (paths, mayReveal, kept) =>
                send(
                  FieldMessage.Landed({
                    paths: [...paths],
                    reveal: mayReveal(),
                    send: kept,
                  }),
                ),
            });
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                listening.abort();
                delete (editor as WithMedia)[PUT_MEDIA];
                if (current.releases) sessions.release(current.session, editor);
                closeBox(editor, false);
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
            // over them; a second box on the draft only follows them.
            const follow = (now: DraftReading | null) => {
              const { text, ahead } = shownDraft(current, now);
              if (text === editor.value) return;
              if (sessions.field(current.session) === editor)
                sessions.cancelDictation(current.session);
              if (ahead && text === ahead + editor.value) editor.putAhead(ahead);
              else editor.value = text;
            };
            yield* Effect.acquireRelease(
              Effect.sync(() => registry.subscribe(reading, follow)),
              (stop) => Effect.sync(stop),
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
                closeBox(editor, next.closed);
                if (next.blank.text !== was.blank.text) follow(registry.get(reading));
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

// The draft changed by the user: it goes to the owner, which keeps it, and takes back a
// send still waiting for a picture.
const edited = ($: Step, props: CommentFieldProps, value: string) =>
  $.evolve({ own: holdsWith(props, value), sends: null })
    .emit(CommentFieldEvents.Edited({ value }))
    .run(acting("drop-send", props));

// Whether a press of the box's send would send, now or as its picture lands: nothing
// holds the box, and it holds something to send or a picture on its way.
const takesSend = (props: CommentFieldProps, reads: SendReads) =>
  !props.busy &&
  reads.error === null &&
  (reads.session.uploading || holdsWith(props, shownDraft(props, reads.draft).raw));

// A send: a covered box only lifts its cover and puts the caret at the words' end
// (`toWordsEnd`); one held sends nothing; one whose picture is still uploading keeps the
// press until the picture lands (`Landed`); and a send key on a box holding nothing says
// the nothing out loud, since silence reads as a send that happened.
const sending = <M, S, R, L, W>(
  $: Component.Step<M, S, FieldEvent, R, L>,
  props: CommentFieldProps,
  reads: SendReads,
  alternate: boolean,
  toWordsEnd: Command.Command<Component.Noop, W>,
) => {
  if (reads.error !== null) return $.run(acting("pass", props)).run(toWordsEnd);
  if (props.busy) return $;
  if (reads.session.uploading)
    return $.run(acting(alternate ? "keep-alternate" : "keep-send", props));
  const { raw } = shownDraft(props, reads.draft);
  const stopped = $.run(acting("stop-dictating", props));
  if (!holdsWith(props, raw))
    return stopped.run(
      acting("say", props, `Nothing to ${props.sends} — the box is empty`),
    );
  return stopped.emit(
    CommentFieldEvents.RequestedSend({ text: raw.trim(), raw, alternate, lands: true }),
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
// A press that keeps the caret and focus where they are, as the shelf's marks do.
const keepsFocus = { preventDefault: "always" } as const;
// A rewrite's picture, by its place among them.
const SentPicture = Html.ref("CommentField.sentPicture", "p");

// Paints a drawing's picture on the canvas it stands on, at the picture's size: the
// crop, once its image has come, under the ink. The ink takes the canvas's own colour,
// which the stylesheet sets to the user's ink. It is a Mount rather than a `Canvas` view,
// whose shapes name their colour, since a canvas can't take the `light-dark()` the theme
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
      const listening = new AbortController();
      yield* Effect.addFinalizer(() => Effect.sync(() => listening.abort()));
      yield* Stream.runForEach(changes, ({ picture: next }) =>
        Effect.sync(() => {
          picture = next;
          if (next.crop && crop.getAttribute("src") !== next.crop) {
            crop.src = next.crop;
            // An image the page has let go of loads again, and paints once it has.
            if (!crop.complete)
              crop.addEventListener("load", paint, {
                once: true,
                signal: listening.signal,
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
      actionPress(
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
      actionPress(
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
      actionPress(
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
// `pageLinks`), in a paragraph of its own as the message sets it.
const mediaItem = (
  h: H,
  url: string,
  index: number,
  total: number,
  sent: boolean,
  key: string,
) => {
  const numbered = total > 1;
  const open = actionPress(
    h,
    "picture",
    sent ? "lf-media-open lf-message-media" : "lf-media-open lf-compose-media-open",
    undefined,
    { key: `open:${key}`, name: "View image" },
    (press) =>
      press
        .attr("data-lf-frame", sent ? undefined : "")
        .attr("data-lf-media-url", url)
        .attr(
          "aria-label",
          numbered ? `View image, ${index + 1} of ${total}` : "View image",
        )
        .children(h.img.attr("src", url).attr("alt", "")),
  );
  const remove = actionPress(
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
  return (sent ? h.p.ref(SentPicture.at(String(index))) : h.span)
    .key(key)
    .class("lf-compose-media-item")
    .children(open, remove);
};

// What the draft carries beside its words: the drawing a stroke attached, then each
// attached image. Each shows itself rather than its transport and each comes off with
// its own control, so nothing rides along with a comment unseen or beyond the user's
// reach. The drawing also takes back its last stroke here: the route a pointer or a
// finger has to that, wherever the box stands. Each is keyed by what it shows, an
// image by its picture and how many of the same came before it, so a picture coming or
// going leaves the others' presses, and the focus on one, where they were.
const shelf = (
  h: H,
  drawing: ShelfDrawing | null,
  paths: readonly string[],
  sent: boolean,
) => {
  const seen = new Map<string, number>();
  const keyOf = (url: string) => {
    const before = seen.get(url) ?? 0;
    seen.set(url, before + 1);
    return `image:${before}:${url}`;
  };
  const media = paths.map((path) => scopedMediaUrl(path));
  const items = h.div
    .class(sent ? "lf-msg-media" : "lf-compose-media")
    .attr("role", "group")
    .attr("aria-label", "Attachments")
    .attr("hidden", drawing || media.length ? undefined : "")
    .children(
      drawing ? drawingItem(h, drawing) : null,
      media.map((url, index) =>
        mediaItem(h, url, index, media.length, sent, keyOf(url)),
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
  // The owner's nodes beside the words in the field, as the comment box's ⋯.
  slots: ["trailing"],
  reads: {
    draft: {
      provider: Drafts,
      select: (_model, props) => props.draft,
      onChange: () => FieldMessage.Moved(),
    },
    session: { provider: Sessions, select: (_model, props) => sessionOf(props) },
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
    // The key its frame is lent to wear at its corner (readings/key-badges/command-hints.js).
    lent: { provider: LentFaces, select: (model) => frameScopeOf(model.scope) },
    atStart: {
      provider: CaretsAtStart,
      select: (model) => model.scope,
    },
  },
}).make({
  init: () => ({
    composing: false,
    own: false,
    arriving: null,
    sends: null,
    scope: "",
    dictates: false,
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
    // The draft or the user's place moved. The draw that first holds a picture an upload
    // brought to a rewrite brings it into view, as the paste's result; the session
    // decoded the picture before it landed, so it draws at its size.
    Moved: ($) => {
      const { raw, paths } = shownDraft($.props, $.reads.draft);
      const holds = holdsWith($.props, raw);
      const { here, inBox } = $.reads.place;
      const own = !holds ? false : here || inBox ? true : $.model.own;
      const { arriving, sends } = $.model;
      if (sends?.raw === raw)
        return $.evolve({ own, sends: null }).emit(
          CommentFieldEvents.RequestedSend({
            ...sends,
            text: raw.trim(),
            lands: here || inBox,
          }),
        );
      if (arriving === null || paths.length <= arriving)
        return own === $.model.own ? $ : $.evolve({ own });
      return $.evolve({ own, arriving: null }).run(
        HtmlCommand.scrollIntoView(SentPicture.at(String(arriving)), noop, {
          block: "nearest",
        }),
      );
    },
    CameBack: ($) => ($.reads.error === null ? $ : $.run(acting("pass", $.props))),
    // The pictures an upload brought join the draft as a step of its history. A
    // rewrite's stand under its words, where the newest can arrive out of view, so it
    // comes into view once drawn, while the user's word on seeing it stands (`reveal`).
    Landed: ($, { paths, reveal, send }) => {
      const { text, paths: before } = shownDraft($.props, $.reads.draft);
      const after = [...before, ...paths];
      const shown =
        reveal && $.props.shelf === "message"
          ? $.evolve({ arriving: after.length - 1 })
          : $;
      const raw = writeAttachedMedia(text, after);
      const held = send === null || $.props.busy || $.reads.error !== null;
      return edited(shown, $.props, raw)
        .evolve({ sends: held ? null : { raw, alternate: send } })
        .run(RecordPictures.make({ before, after }));
    },
    PutMedia: ($, { from, to }) => {
      const { text, paths } = shownDraft($.props, $.reads.draft);
      return edited(
        $,
        $.props,
        writeAttachedMedia(text, changePictures(paths, from, to)),
      );
    },
    PressedSend: ($, { alternate }) =>
      sending($, $.props, $.reads, alternate, ToWordsEnd.make({})).run(
        BackToWords.make({}),
      ),
    PressedKey: ($, { command }) =>
      command === "text.send"
        ? sending($, $.props, $.reads, false, ToWordsEnd.make({}))
        : $.emit(CommentFieldEvents.PressedKey({ command })),
    PressedLeave: ($) => $.run(Leave.make({})),
    PressedEnter: ($) => $.run(ToWordsEnd.make({})),
    PressedCover: ($) => $.run(acting("pass", $.props)).run(ToWordsEnd.make({})),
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
    // Pasting pictures is the user coming back to the box. A box that takes none says
    // why, over an earlier refusal too, so every paste is answered.
    Pasted: ($, { pictures }) => {
      const passed = $.run(acting("pass", $.props));
      if ($.props.busy || $.reads.session.uploading) return passed;
      const refusal = $.props.refusesMedia;
      return refusal
        ? passed.run(acting("refuse", $.props, refusal))
        : passed
            .run(acting("stop-dictating", $.props))
            .run(RememberWriting.make({}))
            .run(
              Upload.make({
                session: sessionOf($.props),
                pictures: [...pictures],
              }).pipe(Command.asNoop),
            );
    },
  },
  view: (h, model) => {
    const props = h.props;
    const { draft: reading, session, error, place, shortcuts, advertises } = h.reads;
    const { raw, paths } = shownDraft(props, reading);
    const holds = holdsWith(props, raw);
    const { phase, status, failure } = session.dictation;
    const writing = place.here || place.inBox || phase !== "idle";
    const bindings = sendBindingsOf(props);
    const oneLine = Boolean(props.oneLine);
    const sendKey = advertises ? spell(bindings[0] ?? "") : "";
    // Where Return sends a box that holds lines, Shift+Return makes one, which the box
    // says beside the send key, so a writer meets it before Return sends half a message.
    const lineKeyOf = (key: string) =>
      key === spell("Enter") && !oneLine ? spell("Shift+Enter") : "";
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
    const pressText = rest ? [rest.word, ...rest.keys].join(" ") : "";
    const startPips = resting && props.pips ? props.pips : null;
    const carriesPips = props.pips !== undefined && !holds;
    const word = status || props.hint;
    const lineHint = place.here && !status ? lineKeyOf(sendKey) : "";
    const entering = suffix && typeof offered === "string" ? offered : "";
    const keyed = [[word, entering].filter(Boolean).join(" · "), suffix]
      .filter(Boolean)
      .join(" ");
    const placeholder =
      (suffix || rest) && !status
        ? [keyed, pressText, lineHint && `${NEW_LINE} ${lineHint}`]
            .filter(Boolean)
            .join(" · ")
        : word;
    const parts = status ? null : (props.hintParts ?? null);
    const lead = status ? "" : (props.hintLead ?? "");
    const hint: HintProps = {
      rich: Boolean(
        ((suffix || rest || startPips) && !status) || parts !== null || lead,
      ),
      reflow: !carriesPips,
      lead,
      words: parts ?? word,
      entering,
      key: suffix,
      line: lineHint,
    };
    const closed = Boolean(props.closed);
    const uploading = session.uploading;
    const corner = (props.cornerAtRest ?? true) || writing;
    const canSend = takesSend(props, h.reads);
    const micShown =
      offersDictation(props, model) &&
      !closed &&
      (phase !== "idle" || (!holds && !uploading && corner));
    const sessionKey = sessionOf(props);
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
      line: advertises ? lineKeyOf(spell(bindings[0] ?? "")) : "",
      composing: model.composing,
      session: sessionKey,
    };
    const scope = h.id("box");
    const ring = props.ring ?? "box";
    const shelfPlace = props.shelf ?? "over";
    const editor = TextField(h)
      .key("editor")
      .ref(EditorRef)
      .readOnly(closed || uploading)
      .attrs(props.marks ?? {})
      .attr("name", props.name)
      .attr("data-lf-voice", props.marks?.["data-lf-voice"] ?? "leaf")
      .attr(KEY_SCOPE, scope)
      .attr("data-lf-focus-face", ring === "self" ? undefined : "control")
      .attr("one-line", oneLine ? "" : undefined)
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
        ({ files }) => {
          const pictures = files.filter((file) => file.type.startsWith("image/"));
          return pictures.length ? FieldMessage.Pasted({ pictures }) : undefined;
        },
        { preventDefault: true },
      )
      .onMount(
        AttachEditor({
          draft: props.draft,
          session: sessionKey,
          scope,
          blank: props.blank ?? NO_BLANK,
          closed,
          engages: Boolean(props.engages),
          mirrored: Boolean(props.mirrored),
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
      );
    return h.div
      .class("lf-compose-seat")
      .attr(BOX, scope)
      .attr("data-lf-draft", props.draft)
      .attr(SESSION, sessionKey)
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
              leaves: Boolean(props.inThread),
            },
            lent: h.reads.lent,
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
            shelf: shelf(h, props.drawing ?? null, paths, shelfPlace === "message"),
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
    session: { provider: Sessions, select: (_model, props) => sessionOf(props) },
    error: { provider: ErrorsAt, select: (_model, props) => props.draft },
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($) =>
      sending($, $.props, $.reads, false, acting("words-end", $.props)).run(
        acting("back", $.props),
      ),
  },
  view: (h) => {
    const props = h.props;
    const label = capitalized(props.sends);
    const bindings = sendBindingsOf(props);
    return actionPress(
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
          .attr("data-lf-tone", "accent")
          .attr("aria-keyshortcuts", ariaKeys(bindings) ?? "")
          .attr(SESSION, sessionOf(props))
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
    .on("mousedown", () => undefined, { preventDefault: "always" })
    .on("click", FieldMessage.PressedRest())
    .onMount(StandsWhereTheUserIs({}))
    .children(
      h.span.class("lf-compose-press-word").children(word),
      keys.length ? KeySequence(h, keySequenceModel(neutralSteps(keys))) : null,
    );

/** The field a package draws for its widget `widget`'s verb `verb`: Leaf keeps its words
 *  in the draft it names for them (records/drafts.js, `widgetDraft`), so a package
 *  names no draft of its own (widget-api.js), and a send of a box holding only space
 *  says it holds nothing. */
export const WidgetField = <M>(
  h: Html.H<M>,
  {
    key,
    props: { widget, verb, ...props },
    onEmit,
  }: {
    key: string;
    props: Pick<CommentFieldProps, "name" | "label" | "hint" | "sends"> &
      Partial<
        Pick<
          CommentFieldProps,
          "action" | "sendClass" | "refusesMedia" | "busy" | "oneLine"
        >
      > & { widget: string; verb: string };
    onEmit: {
      Edited: (event: Extract<FieldEvent, { _tag: "Edited" }>) => M | undefined;
      RequestedSend: (
        event: Extract<FieldEvent, { _tag: "RequestedSend" }>,
      ) => M | undefined;
    };
  },
) => {
  const draft = widgetDraft(widget, verb);
  return CommentField(h, {
    key: `${key}:${draft}`,
    props: { ...props, draft, content: "text", ring: "surface", shelf: "under" },
    onEmit: (event) =>
      event._tag === "Edited"
        ? onEmit.Edited(event)
        : event._tag === "RequestedSend"
          ? onEmit.RequestedSend(event)
          : undefined,
  });
};
