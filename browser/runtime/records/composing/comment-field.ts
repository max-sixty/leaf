/* The comment box's field: the editor a user writes a comment, reply, rewrite or a
   widget's words in, with its frame, its Send and its microphone (`CommentField`). Its
   owner draws it as a child where the box stands and gives it what the box says and
   offers as props; the field tells its owner what the user asked of it (`events`): the
   words as they change (`Edited`), a send (`RequestedSend`), a key of the owner's rows
   (`PressedKey`) and the press it offers at rest (`PressedRest`). The owner decides
   each, and says what holds the box meanwhile, such as a send still out (`busy`).

   The words belong to their draft (records/drafts.js), keyed by `draft`: the field opens
   on what the draft holds (`initialValue`), and hears the draft's other changes, such
   as another tab's words or the emptiness a send leaves, as the draft's watchers do
   (`FieldEditor`, records/draft-editors.js, `watchDraft`). Its Model mirrors them, as
   `lf-draft`'s does, and its view writes them on the editor (`leaf-text`, bound as
   `TextField`), which ignores words equal to its own, so typing keeps its caret and
   history. The draft keeps pictures as image Markdown after the words, which the field
   shows in its shelf rather than its words (records/media.js).

   Every box takes one input contract here. Enter on a physical keyboard sends, and a
   press on Send is that Enter pressed from the box; Shift+Enter makes a line, and on a
   touch keyboard so does Enter, except in a one-line field (`oneLine`), where Return
   sends everywhere. Mod+Enter is another route to send. Where native speech
   recognition is available, an empty box offers its microphone in Send's place; where
   it is not, the empty box keeps Send, grey and unavailable (`aria-disabled`). The user
   chose that over a box that shows no Send until it holds words. A box whose corner
   stays empty at rest (`cornerAtRest` false), as the floating panel's field is, shows
   its microphone or Send only while the user writes, or while it holds words the user
   put there (`own`), so no Send arrives under a pointer resting where the corner stood
   empty (browser/AGENTS.md, "Controls stay where the user aims").

   A paste or capture of an image uploads its bytes to the page's media where the box
   takes images, and a box that takes none says so over its words (`refusesMedia`). The
   upload holds the editor read-only and keeps Send and the microphone, and the picture
   lands in the shelf once decoded, so its tile draws at its size; completion leaves
   wherever the user has gone since. The page's rendering waits on the upload until the
   draw that lands the picture (field-frame.js, `HoldsUpload`).

   An error about the box's draft (transport/errors.js), such as a refused send's whose
   words came back to it or an image it would not take, stands over the words and
   actions until the user comes back to them: an edit, an image attached, a press on the
   cover, a key there, a send key or press, which only lifts it and puts the caret at
   the words' end, or Resume writing (records/drafts.js). While it stands the box sends
   nothing, so words the user has not seen again are never sent.

   The placeholder says the box's hint, and while the box isn't written in, the key that
   enters it, or the one press it offers at rest (`enters`), such as a passing notice's
   Undo, with the keys that make it now. While the user writes in it, it says the send
   key, and where Return sends a box that holds lines, the key for a new line. Where it
   says more than its plain words it draws them in `BoxHint` in the editor's
   placeholder slot, and the press at rest in its `end` slot. */
import {
  Command,
  Component,
  Effect,
  Html,
  Layer,
  Mount,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Atom } from "/vendor/effect-ui.js";
import { capitalized } from "../../lib/words.js";
import { describeFailure } from "../../lib/exception.js";
import { selectableAttributes } from "../../lib/controls.js";
import { listenEvents } from "../../lib/effect-helpers.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../../dom/keyboard/key-sequence.js";
import { ariaKeys, spell, submitBindings } from "../../dom/keyboard/bindings.js";
import { inScope, KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { KeyRow, type KeyScope } from "../../dom/keyboard/key-reading.js";
import { AdvertisesKeys, ScopeBindings } from "../../dom/keyboard/shown-keys.js";
import { readAttachedMedia, scopedMediaUrl, writeAttachedMedia } from "../media.js";
import { draftIn, rememberWriting, shownIn, watchDraft } from "../draft-editors.js";
import {
  draftHasContent,
  draftsAtom,
  loadDraft,
  saveDraft,
  tellDraft,
  widgetDraft,
} from "../drafts.js";
import { INPUT_DRAFT, type InputSync } from "../composition-input.js";
import { Notifications, NOTICE_PRESS } from "../../transport/notifications.js";
import { LayerClient } from "../../transport/layer-client.js";
import { errorOver, Errors, type RaisedError } from "../../transport/errors.js";
import { currentLocationIn, focusDestination, focused } from "../../dom/focus.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { standsFor } from "../../dom/press.js";
import { followBoxGrowth, readBoxPlace } from "../thread/reply-landing.js";
import { sharedDictationAtom } from "./dictation-atom.js";
import {
  BoxHint,
  CompositionFrame,
  HintWordsSchema,
  NEW_LINE,
  type HintProps,
  type SendProps,
} from "./field-frame.js";

// Leaf's text field, which takes its words and whether it takes typing as properties,
// and says before an edit lands, as its caret moves, and as Return asks for a line. The
// runtime defines the element (annotations/composing/text-field.js) before any box
// draws, as the entry that hands the box to packages does (widget-api.js).
const TextField = Html.customElement({
  tag: "leaf-text",
  properties: { value: Schema.String, readOnly: Schema.Boolean },
  events: {
    "lf-before-edit": Schema.Struct({}),
    "lf-caret-move": Schema.Struct({}),
    "lf-edit-return": Schema.Struct({}),
  },
});
type Editor = HTMLElementTagNameMap["leaf-text"];
const EditorRef = Renderer.ref<Editor>("CommentField.editor");

// The one press a box offers at rest in its placeholder's place: its word and the keys
// of the command that makes it (`enters`).
const RestPress = Schema.Struct({
  word: Schema.String,
  keys: Schema.Array(Schema.String),
});

const CommentFieldProps = Schema.Struct({
  // The draft the field writes (records/drafts.js), and what it holds as the field opens.
  draft: Schema.String,
  initialValue: Schema.String,
  // The key scope the box's words stand in, which the frame reports: one per box its
  // owner draws (`h.id`), since two may stand for one draft at once, as a thread's reply
  // in its seat and in the panel, and a key there is the box's the user is in.
  scope: Schema.String,
  // The editor's name, classes and other attributes, and its accessible name.
  name: Schema.String,
  className: Schema.optional(Schema.String),
  attrs: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
  label: Schema.optional(Schema.NullOr(Schema.String)),
  // What the placeholder says (the header): the hint in plain words, as the field's
  // own placeholder says them; the owner's words where they say more, as the panel's
  // field draws a held key's chip (`hintParts`); words before it while it stands; and
  // what entering the box does with its key, or the press the box offers at rest; null
  // where no key enters the box at rest, so not even its key stands there.
  hint: Schema.String,
  hintParts: Schema.optional(Schema.NullOr(HintWordsSchema)),
  hintLead: Schema.optional(Schema.NullOr(HintWordsSchema)),
  enters: Schema.optional(Schema.NullOr(Schema.Union([Schema.String, RestPress]))),
  // Whether the box takes no words now, as the panel's field while a stance stands: its
  // draft stays, unwritable, and it offers neither Send nor the microphone.
  closed: Schema.optional(Schema.Boolean),
  cornerAtRest: Schema.optional(Schema.Boolean),
  // Whether the box's owner holds it from sending now, as while its send is out.
  busy: Schema.optional(Schema.Boolean),
  // The box's own send, said as a verb, the symbol its control shows and its class.
  sends: Schema.String,
  action: Schema.optional(Schema.String),
  sendClass: Schema.optional(Schema.String),
  // Why the box takes no image, or null where it takes them.
  refusesMedia: Schema.optional(Schema.NullOr(Schema.String)),
  // What the box sends: any draft (`some`), one with words beyond space (`words`), or
  // even an empty one, as an emptied rewrite deletes its message (`any`).
  sendable: Schema.optional(Schema.Literals(["some", "words", "any"])),
  // Keys the box answers on its words beyond sending (key-reading.js, `KeyRow`), and
  // further bindings that send it.
  keys: Schema.optional(Schema.Array(KeyRow)),
  // Keys that run only while the box holds nothing, as a reply's ↑ to the user's last
  // message, which a box holding words leaves to its caret.
  emptyKeys: Schema.optional(Schema.Array(KeyRow)),
  extraSubmitKeys: Schema.optional(Schema.Array(Schema.String)),
  oneLine: Schema.optional(Schema.Boolean),
  // Whether Escape leaves the box for the thread it stands in (`PressedLeave`).
  leaves: Schema.optional(Schema.Boolean),
  // How the box stands among its draft's editors (records/draft-editors.js,
  // `watchDraft`): one of several views of a thread's reply (`mirrored`), and one that
  // stays a view while a pass takes it out of the page (`retained`).
  mirrored: Schema.optional(Schema.Boolean),
  retained: Schema.optional(Schema.Boolean),
});
type Props = typeof CommentFieldProps.Type;

const FieldModel = Schema.Struct({
  // The draft's words and its pictures' paths, as the field shows them.
  text: Schema.String,
  media: Schema.Array(Schema.String),
  // Whether the words are the user's own: those the field opened on, or ones it held
  // while they wrote in it since it was last empty; words loaded while they weren't
  // writing there are not.
  own: Schema.Boolean,
  // Whether an input method holds unfinished words in the editor.
  composing: Schema.Boolean,
  // Whether an image is uploading into the box.
  uploading: Schema.Boolean,
});
type Model = typeof FieldModel.Type;

// A picture pasted into the box.
const Picture = Schema.instanceOf(window.Blob);

const FieldMessage = UiSchema.TaggedEnum({
  TypedInEditor: { text: Schema.String },
  // The draft as another view of it or another tab left it, and whether the box's
  // dictation wrote it, as it was told.
  LoadedDraft: { value: Schema.NullOr(Schema.String), dictated: Schema.Boolean },
  PressedWords: {},
  StartedComposing: {},
  EndedComposing: {},
  PastedImages: { images: Schema.Array(Picture) },
  LandedImages: { paths: Schema.Array(Schema.String) },
  EndedUpload: {},
  CameBack: {},
  PressedSend: { alternate: Schema.Boolean },
  PressedCover: {},
  PressedRemoveMedia: { index: Schema.Number },
  PressedKey: { command: Schema.String },
  PressedLeave: {},
  PressedEnter: {},
  PressedRest: {},
  PressedDictate: {},
  Ignored: {},
});
type Msg = (typeof FieldMessage)["Type"];

/** What the user asked of the box, which its owner decides on. */
const CommentFieldEvent = UiSchema.TaggedEnum({
  // The draft as it now stands: its words with its pictures' Markdown.
  Edited: { value: Schema.String },
  // A send of the draft (`raw`, its words trimmed as `text`, the words alone `typed`),
  // by its second send where `alternate`.
  RequestedSend: {
    text: Schema.String,
    raw: Schema.String,
    typed: Schema.String,
    alternate: Schema.Boolean,
  },
  PressedKey: { command: Schema.String },
  PressedRest: {},
  // The draft as another of its views or another tab left it, or null where it was
  // sent or put away, as the field has taken it up.
  Heard: { value: Schema.NullOr(Schema.String) },
  // A press on the words, or a dictation begun in them: the user's own act in the box.
  PressedWords: {},
  // Escape from a box that stands in a thread (`leaves`), which its owner takes back to
  // the thread (records/thread/landing.js, `leaveBox`).
  PressedLeave: {},
});

// The error over the box's words: the newest one about its draft not yet passed.
const DraftError = UiAtom.family(
  (draft: string) => Atom.make((get) => errorOver(get, null, draft)?.message ?? null),
  { name: "CommentField.error" },
);

/** Whether an error stands at a box, read through `get`, which says it there on the
 *  cover its frame draws: the box it is about, or the box on screen holding the draft
 *  it is about. The panel's dot marks only those that stand nowhere. */
export const standsAtItsBox = (get: AtomRead, error: RaisedError) => {
  const box =
    error.subject ?? (error.draft === null ? null : shownIn(error.draft, get));
  return Boolean(box?.closest(".lf-compose-field")) && !error.passed;
};

/** Whether the user writes in the box `editor` stands in, read through `get`: focus in
 *  the box, or its dictation running (dictation-atom.js). */
export const writesIn = (get: AtomRead, editor: Element | null) => {
  if (!editor) return false;
  const seat = editor.closest(".lf-compose-seat");
  const draft = draftIn(editor, get);
  return (
    Boolean(seat && currentLocationIn(get, seat)) ||
    (draft !== null && get(sharedDictationAtom(draft)).phase !== "idle")
  );
};

// The box `c` enters from where the user is, and the key that enters it, which the
// application reads with the geometry its repaint reads (annotations/composing/surface.js, `commentHint`); the
// box it names says the key as the key that enters it (`enteringHint`).
const enteringHint = createStateAtom<{ box: Element | null; label: string }>({
  box: null,
  label: "",
});
export const publishEnteringHint = (
  hint: { box: Element | null; label: string } | null,
) => enteringHint.set({ box: hint?.box ?? null, label: hint?.label ?? "" });
/** The key that enters `box` where it is the comment key's destination now, read
 *  through `get`. */
export const enteringHintAt = (get: AtomRead, box: Element) => {
  const hint = get(enteringHint.atom);
  return hint.box === box ? hint.label : "";
};
/** A box shows the key that enters it: in its placeholder while it is empty, and once
 *  its words cover the placeholder, in its own corner before Send (`.lf-compose-key`,
 *  response.css), so a box the user isn't in says how to get back into its words. The
 *  user chose this rule, accepting one more mark wherever the key would go into a box
 *  holding words, over the key only in an empty box; and the corner inside the box, where
 *  the key gives way to words that reach it, over a key chip hung on the box's corner or
 *  a column kept for it beside Send. This is the box's frame and the key it lends the
 *  key hints while its words cover its placeholder and the caret isn't in them, read
 *  through `get` (annotations/composing/surface.js, `commentBadge`). */
export const coveredBox = (get: AtomRead, box: Element | null | undefined) => {
  const wired = (box as (Element & { [INPUT_DRAFT]?: InputSync }) | null | undefined)?.[
    INPUT_DRAFT
  ];
  if (wired) return wired.covered(get);
  if (!box || focused(get) === box) return null;
  const draft = draftIn(box, get);
  get(draftsAtom);
  if (draft === null || !draftHasContent(draft)) return null;
  const field = box.closest<HTMLElement>(".lf-compose-field");
  const key = field?.querySelector<HTMLElement>(":scope > .lf-compose-key");
  return field && key ? { frame: field, key } : null;
};

// The key that enters the box whose words stand in the key scope `scope`.
const EnteringHint = UiAtom.family(
  (scope: string) =>
    Atom.make((get) => {
      const { box, label } = get(enteringHint.atom);
      return box?.getAttribute(KEY_SCOPE) === scope ? label : "";
    }),
  { name: "CommentField.enteringHint" },
);

// Where the user stands in the box whose words carry the key scope `scope`: in its
// words, elsewhere in its frame, as on its microphone or Send, or out of it.
const StandsIn = UiAtom.family(
  (scope: string) =>
    Atom.make((get): "words" | "frame" | null =>
      get(inScope(scope)) ? "words" : get(inScope(`${scope}.frame`)) ? "frame" : null,
    ),
  { name: "CommentField.standsIn" },
);

// An owner's attributes on the editor, one null where the owner draws none.
const drawnAttrs = (attrs: Props["attrs"]) =>
  Object.fromEntries(
    Object.entries(attrs ?? {}).flatMap(([name, value]) =>
      value === null ? [] : [[name, value]],
    ),
  );

const valueOf = (model: Pick<Model, "text" | "media">) =>
  writeAttachedMedia(model.text, model.media);
const hasContent = (props: Props, raw: string) =>
  props.sendable === "any"
    ? true
    : props.sendable === "words"
      ? Boolean(raw.trim())
      : Boolean(raw);
const sendBindings = (props: Props) => [
  ...(props.oneLine ? ["Enter", "Mod+Enter"] : submitBindings()),
  ...(props.extraSubmitKeys ?? []),
];
const sendKey = (props: Props) => sendBindings(props).slice(0, 1).map(spell).join("");
// Where Return sends a box that holds lines, Shift+Return makes one.
const lineKeyOf = (props: Props, sendKeys: string) =>
  sendKeys === spell("Enter") && !props.oneLine ? spell("Shift+Enter") : "";

// ---------------------------------------------------------------------------
// What the field does beyond its view
// ---------------------------------------------------------------------------

const withEditor = <A>(
  then: (editor: Editor) => A,
): Effect.Effect<A | null, never, Renderer.Refs> =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const editor = Option.getOrNull(yield* refs.lookup(EditorRef));
    return editor ? then(editor) : null;
  });

// The user coming back to the box passes what covers it; a send key on covered words
// lifts the cover and sends nothing, and puts the caret at the words' end, where Enter
// from the frame puts it too.
class PassErrors extends Command.Service<PassErrors>()("CommentField.passErrors", {
  args: { draft: Schema.String },
}) {}
const ToWordsEnd = Command.make("CommentField.toWordsEnd", {}, () =>
  Effect.gen(function* () {
    yield* withEditor((editor) => {
      const end = editor.value.length;
      focusDestination(editor, "move", { caret: [end, end] });
    });
    return Component.noop;
  }),
);

// A press on Send is the send key pressed from the box, so it leaves the user where
// Enter does: wherever the send hands them on to, or else in the box, never on the
// control or wherever a press that takes no focus left them, as a press on Send in
// Firefox and Safari does, where the next letters would fall elsewhere. The command
// starts before its owner's send, which a component's update issues after its own
// commands, so where the user stood at the press is where they stand as it starts.
const BackToWords = Command.make("CommentField.backToWords", {}, () =>
  Effect.gen(function* () {
    const from = focused(readAtom);
    // After the owner's send, which may hand the user on.
    yield* Effect.yieldNow;
    yield* withEditor((editor) => {
      if (from !== editor && focused(readAtom) === from)
        focusDestination(editor, "return");
    });
    return Component.noop;
  }),
);

class Announce extends Command.Service<Announce>()("CommentField.announce", {
  args: { words: Schema.String },
}) {}
class RefuseMedia extends Command.Service<RefuseMedia>()("CommentField.refuseMedia", {
  args: { draft: Schema.String, words: Schema.String },
}) {}

// A picture landing in the box or taken off it is a step of the box's history, beside its
// words' (#1928), so ⌘Z takes back the last of either: taking the step back writes the
// draft with the pictures it had, and redoing it with the pictures it got, which every
// view of the draft hears as it does a draft from elsewhere, keeping that out of the
// history (`LoadedDraft`).
const RecordShelf = Command.make(
  "CommentField.recordShelf",
  {
    args: {
      draft: Schema.String,
      before: Schema.Array(Schema.String),
      media: Schema.Array(Schema.String),
    },
  },
  ({ draft, before, media }) =>
    Effect.gen(function* () {
      const shelve = (pictures: readonly string[]) => (host: HTMLElement) => {
        const value = writeAttachedMedia((host as Editor).value, pictures);
        saveDraft(draft, value);
        tellDraft(draft, value);
      };
      yield* withEditor((editor) => editor.record(shelve(before), shelve(media)));
      return Component.noop;
    }),
);

// Removing a picture is the user's own change, which keeps their place in the box.
const KeepPlace = Command.make("CommentField.keepPlace", {}, () =>
  Effect.gen(function* () {
    yield* withEditor((editor) => {
      rememberWriting(editor);
      focusDestination(editor, "return");
    });
    return Component.noop;
  }),
);

// The images' bytes go to the page's media, and the box lands them once they are
// there and decoded, since one decoding after its tile draws grows the tile from its
// empty size and moves the shelf without input: their paths, or null where they
// didn't all get there. Attaching is the user coming back to the box, as an edit is.
class Upload extends Command.Service<Upload>()("CommentField.upload", {
  args: { draft: Schema.String, images: Schema.Array(Picture) },
  success: Schema.NullOr(Schema.Array(Schema.String)),
}) {}

const fieldServices = Layer.mergeAll(
  PassErrors.toLayer(
    Effect.gen(function* () {
      const errors = yield* Errors;
      return ({ draft }) => Effect.sync(() => errors.passErrorsAt(null, draft));
    }),
  ),
  Announce.toLayer(
    Effect.gen(function* () {
      const notifications = yield* Notifications;
      return ({ words }) => Effect.sync(() => notifications.announce(words));
    }),
  ),
  RefuseMedia.toLayer(
    Effect.gen(function* () {
      const errors = yield* Errors;
      return ({ draft, words }) =>
        Effect.sync(() => errors.raiseError(words, { draft }));
    }),
  ),
  Upload.toLayer(
    Effect.gen(function* () {
      const errors = yield* Errors;
      const notifications = yield* Notifications;
      const { uploadMedia } = yield* LayerClient;
      return ({ draft, images }) =>
        Effect.gen(function* () {
          yield* withEditor(rememberWriting);
          notifications.announce(
            images.length === 1 ? "Adding image…" : `Adding ${images.length} images…`,
          );
          return yield* Effect.promise(async () => {
            try {
              // Interim until the upload moves into the draft session (#9692, D).
              const paths = await Promise.all(
                images.map((image) => uploadMedia(image)),
              );
              if (!paths.every((path): path is string => path !== null)) return null;
              await Promise.all(
                paths.map((path) => {
                  const picture = document.createElement("img");
                  picture.src = scopedMediaUrl(path);
                  return picture.decode().catch(() => {});
                }),
              );
              notifications.announce(
                paths.length === 1 ? "Image added" : `${paths.length} images added`,
              );
              return paths;
            } catch (error) {
              errors.raiseError(`Could not add image — ${describeFailure(error)}`, {
                draft,
              });
              return null;
            }
          });
        });
    }),
  ),
);

// The editor: its words as the user types them, focus coming to it, an input method's
// unfinished words, and pictures pasted into it, which the box takes before the editor
// reads the paste as text. It stands for the draft among the page's boxes, so Resume
// writing finds it and the draft's other changes reach it (records/draft-editors.js).
const FieldEditor = Mount.makeStream(
  "CommentField.editor",
  {
    args: {
      draft: Schema.String,
      mirrored: Schema.Boolean,
      retained: Schema.Boolean,
    },
  },
  (editor: Editor, { draft, mirrored, retained }) =>
    listenEvents<Msg>((send, signal) => {
      // A press on the editor itself, not on a press of the box's own slotted into it,
      // as the press at rest is.
      editor.addEventListener(
        "pointerdown",
        (event) => {
          if (event.target === editor) send(FieldMessage.PressedWords());
        },
        { signal },
      );
      // The box's dictation writes into it while it stands, and stops as the page goes.
      const dictating = readAtom(sharedDictationAtom(draft)).slot;
      dictating.attach(editor);
      window.addEventListener("pagehide", dictating.cancel, { signal });
      editor.addEventListener(
        "input",
        () => {
          // An edit of the user's own stops a dictation; the dictation's own writes
          // don't, which it tells as they land, in this task.
          dictating.edited();
          send(FieldMessage.TypedInEditor({ text: editor.value }));
          // A box a thread holds keeps its controls in view as it grows, on the user's
          // own keystrokes alone (reply-landing.js, `followBoxGrowth`).
          if (focused(readAtom) === editor) followBoxGrowth(editor);
        },
        { signal },
      );
      editor.addEventListener("focus", () => readBoxPlace(editor), { signal });
      editor.addEventListener("lf-before-edit", () => readBoxPlace(editor), {
        capture: true,
        signal,
      });
      editor.addEventListener(
        "compositionstart",
        () => send(FieldMessage.StartedComposing()),
        { signal },
      );
      editor.addEventListener(
        "compositionend",
        () => send(FieldMessage.EndedComposing()),
        { signal },
      );
      const unwatch = watchDraft(
        draft,
        (value, _payload, prepended) => {
          // Words put ahead of the box's own, as a refusal gives its words back ahead of
          // those typed since (records/drafts.js, `tellDraft`), go in ahead of them,
          // leaving the caret, a selection and the history where the user had them;
          // the view then writes words the editor already holds.
          if (
            prepended &&
            value !== null &&
            opened(value).text === prepended + editor.value
          )
            editor.putAhead(prepended);
          send(
            FieldMessage.LoadedDraft({
              value,
              dictated: dictating.writing(value ?? ""),
            }),
          );
        },
        {
          input: editor,
          mirrored,
          retained,
          box: () => editor.closest(".lf-compose-seat"),
        },
      );
      return () => {
        unwatch();
        dictating.release(editor);
      };
    }),
);

// The box's dictation: it begins in the box's words, which it holds focus in.
const Dictate = Command.make(
  "CommentField.dictate",
  { args: { key: Schema.String } },
  ({ key }) =>
    Effect.gen(function* () {
      yield* withEditor((editor) => {
        void readAtom(sharedDictationAtom(key)).slot.activate(editor);
      });
      return Component.noop;
    }),
);
// A send, a draft taken up from elsewhere or the box going stops its dictation, unless
// the words it takes up are the dictation's own.
const StopDictating = Command.make(
  "CommentField.stopDictating",
  { args: { key: Schema.String } },
  ({ key }) =>
    Effect.sync(() => {
      readAtom(sharedDictationAtom(key)).slot.cancel();
      return Component.noop;
    }),
);

// The press the box offers at rest is pressed where the user stands, so a surface open
// there isn't put away at its release (dom/press.js, `standsFor`).
const StandsWhereFocused = Mount.make(
  "CommentField.restPress",
  {},
  (press: HTMLElement) =>
    Effect.sync(() => {
      standsFor(press, () => focused(readAtom));
      return Component.noop;
    }),
);

// ---------------------------------------------------------------------------
// The field
// ---------------------------------------------------------------------------

// The draft the field opens on, or takes up from elsewhere: its words and pictures.
const opened = (value: string) => {
  const { text, paths } = readAttachedMedia(value);
  return { text, media: paths };
};

// The draft changed by the user: it goes to the owner, which keeps it.
type FieldStep = Component.Step<Model, Msg, (typeof CommentFieldEvent)["Type"]>;
const edited = ($: FieldStep, props: Props, next: Pick<Model, "text" | "media">) => {
  const value = valueOf(next);
  return $.evolve({ ...next, own: hasContent(props, value) }).emit(
    CommentFieldEvent.Edited({ value }),
  );
};

// Whether a press of the box's microphone would do nothing now: while a dictation
// finishes, an image uploads or the box is held.
const held = (props: Props, model: Model, error: string | null, phase: string) =>
  phase === "stopping" || Boolean(props.busy) || model.uploading || error !== null;

// Whether the box offers dictation: where the platform recognises speech (`offered`,
// dictation-atom.js) and the box sends, rather than adding or saving.
const dictates = (props: Props, offered: boolean) =>
  offered && (props.action ?? "send") === "send";
const Dictation = UiAtom.family(sharedDictationAtom, {
  name: "CommentField.dictation",
});

// A send: one the box can make now goes to its owner, and a send key on an empty box
// says the nothing out loud, since silence reads as a send that happened. A send key on
// covered words only lifts the cover, so nothing is sent unseen.
const sending = (
  $: FieldStep,
  props: Props,
  error: string | null,
  alternate: boolean,
) => {
  const raw = valueOf($.model);
  if (error !== null)
    return $.run(PassErrors.make({ draft: props.draft }).pipe(Command.asNoop)).run(
      ToWordsEnd.make(),
    );
  if (props.busy || $.model.uploading) return $;
  const stopped = $.run(StopDictating.make({ key: props.draft }));
  if (!hasContent(props, raw))
    return stopped.run(
      Announce.make({ words: `Nothing to ${props.sends} — the box is empty` }).pipe(
        Command.asNoop,
      ),
    );
  return stopped.emit(
    CommentFieldEvent.RequestedSend({
      text: raw.trim(),
      raw,
      typed: $.model.text,
      alternate,
    }),
  );
};

const CommentFieldNoDeps = Html.component({
  name: "CommentField",
  props: CommentFieldProps,
  model: FieldModel,
  message: FieldMessage,
  events: CommentFieldEvent,
  slots: ["beside"],
  reads: {
    error: { provider: DraftError, select: (_model, props) => props.draft },
    shortcuts: {
      provider: ScopeBindings,
      select: (_model, props) => ({ scope: props.scope }),
    },
    advertises: AdvertisesKeys,
    dictation: { provider: Dictation, select: (_model, props) => props.draft },
    entering: { provider: EnteringHint, select: (_model, props) => props.scope },
    stands: { provider: StandsIn, select: (_model, props) => props.scope },
  },
}).make({
  init: ($) => {
    const { text, media } = opened($.props.initialValue);
    return {
      text,
      media,
      own: hasContent($.props, $.props.initialValue),
      composing: false,
      uploading: false,
    };
  },
  update: {
    TypedInEditor: ($, { text }) =>
      text === $.model.text ? $ : edited($, $.props, { text, media: $.model.media }),
    // A draft that comes from elsewhere is where the box's history stands rather than
    // a step in it; a value the box already holds is left as it is. Words a dictation
    // writes elsewhere for this draft keep it listening; any others stop it.
    LoadedDraft: ($, { value, dictated }) => {
      const loaded = value ?? "";
      // Words the box already holds, as its own edit told back to it, are no news to its
      // owner; a draft sent or put away (null) is, even where the box stands empty.
      if (value !== null && loaded === valueOf($.model)) return $;
      const heard = $.emit(CommentFieldEvent.Heard({ value }));
      if (loaded === valueOf($.model)) return heard;
      const next = opened(loaded);
      const step = heard.evolve({
        ...next,
        own: loaded ? $.model.own && $.reads.stands !== null : false,
      });
      return dictated ? step : step.run(StopDictating.make({ key: $.props.draft }));
    },
    PressedWords: ($) =>
      $.props.closed ? $ : $.emit(CommentFieldEvent.PressedWords()),
    StartedComposing: ($) => $.evolve({ composing: true }),
    EndedComposing: ($) => $.evolve({ composing: false }),
    PastedImages: ($, { images }) => {
      const passed = $.run(
        PassErrors.make({ draft: $.props.draft }).pipe(Command.asNoop),
      );
      // A picture attached is the user coming back to the box: it passes what covers
      // the box and goes on, as one pasted into an uncovered box does.
      if ($.props.busy || $.model.uploading) return passed;
      const refused = $.props.refusesMedia ?? null;
      if (refused !== null)
        return passed.run(
          RefuseMedia.make({ draft: $.props.draft, words: refused }).pipe(
            Command.asNoop,
          ),
        );
      return passed
        .evolve({ uploading: true })
        .run(StopDictating.make({ key: $.props.draft }))
        .run(
          Upload.make({ draft: $.props.draft, images }).pipe(
            Command.map((paths) =>
              paths ? FieldMessage.LandedImages({ paths }) : FieldMessage.EndedUpload(),
            ),
          ),
        );
    },
    LandedImages: ($, { paths }) => {
      const media = [...$.model.media, ...paths];
      return edited($.evolve({ uploading: false }), $.props, {
        text: $.model.text,
        media,
      }).run(RecordShelf.make({ draft: $.props.draft, before: $.model.media, media }));
    },
    EndedUpload: ($) => $.evolve({ uploading: false }),
    CameBack: ($) =>
      $.reads.error === null
        ? $
        : $.run(PassErrors.make({ draft: $.props.draft }).pipe(Command.asNoop)),
    PressedSend: ($, { alternate }) =>
      sending($, $.props, $.reads.error, alternate).run(BackToWords.make()),
    PressedCover: ($) =>
      $.run(PassErrors.make({ draft: $.props.draft }).pipe(Command.asNoop)).run(
        ToWordsEnd.make(),
      ),
    PressedRemoveMedia: ($, { index }) => {
      const media = $.model.media.filter((_, at) => at !== index);
      return edited($, $.props, { text: $.model.text, media })
        .run(RecordShelf.make({ draft: $.props.draft, before: $.model.media, media }))
        .run(KeepPlace.make());
    },
    PressedKey: ($, { command }) =>
      command === "text.send"
        ? sending($, $.props, $.reads.error, false)
        : $.emit(CommentFieldEvent.PressedKey({ command })),
    PressedLeave: ($) => $.emit(CommentFieldEvent.PressedLeave()),
    PressedEnter: ($) => $.run(ToWordsEnd.make()),
    PressedRest: ($) => $.emit(CommentFieldEvent.PressedRest()),
    // A press of the microphone does nothing while a dictation finishes, an upload
    // runs or the box is held, which the microphone says (`aria-disabled`).
    PressedDictate: ($) =>
      held($.props, $.model, $.reads.error, $.reads.dictation.phase)
        ? $
        : $.run(Dictate.make({ key: $.props.draft })).emit(
            CommentFieldEvent.PressedWords(),
          ),
    Ignored: ($) => $,
  },
  view: (h, model) => {
    const props = h.props;
    const { error, shortcuts, advertises, dictation } = h.reads;
    const raw = valueOf(model);
    const hasWords = hasContent(props, raw);
    const phase = dictation.phase;
    const status = dictation.status;
    const writing = h.reads.stands !== null || phase !== "idle";
    const sendKeys = advertises ? sendKey(props) : "";
    const enters = props.enters === undefined ? "" : props.enters;
    const offered = writing || hasWords || status ? "" : enters;
    const press = offered !== null && typeof offered === "object" ? offered : null;
    const pressKeys = press && advertises ? press.keys : [];
    const pressShown = press && pressKeys.length && !status ? press : null;
    const suffix =
      !advertises || offered === null
        ? ""
        : h.reads.stands === "words"
          ? sendKeys
          : press
            ? ""
            : h.reads.entering;
    // Where Return sends a box that holds lines, the box says which key makes one,
    // beside the key that sends, so a writer meets Shift+Return before Return sends
    // half a message; the send control's tooltip says the same.
    const lineHint =
      h.reads.stands === "words" && !status ? lineKeyOf(props, sendKeys) : "";
    const entering = suffix && typeof offered === "string" ? offered : "";
    const word = status || props.hint;
    const pressText = pressShown ? [pressShown.word, ...pressShown.keys].join(" ") : "";
    const keyed = [[word, entering].filter(Boolean).join(" · "), suffix]
      .filter(Boolean)
      .join(" ");
    const placeholder =
      (suffix || pressShown) && !status
        ? [keyed, pressText, lineHint && `${NEW_LINE} ${lineHint}`]
            .filter(Boolean)
            .join(" · ")
        : word;
    const parts = status ? null : (props.hintParts ?? null);
    const lead = status ? "" : (props.hintLead ?? "");
    const hint: HintProps = {
      rich: Boolean(((suffix || pressShown) && !status) || parts !== null || lead),
      lead,
      words: parts ?? word,
      entering,
      key: suffix,
      line: lineHint,
    };
    const closed = props.closed ?? false;
    const canSend =
      !props.busy && !model.uploading && error === null && hasContent(props, raw);
    const corner = (props.cornerAtRest ?? true) || writing;
    const micShown =
      dictates(props, dictation.offered) &&
      !closed &&
      (phase !== "idle" || (!hasWords && corner));
    const bindings = sendBindings(props);
    const send: SendProps = {
      label: capitalized(props.sends),
      action: props.action ?? "send",
      className: props.sendClass ?? "",
      disabled: !canSend,
      hidden: micShown || closed || (!corner && !(hasWords && model.own)),
      empty: !hasWords,
      keys: ariaKeys(bindings) ?? "",
      binding: bindings[0] ?? null,
      line: advertises ? lineKeyOf(props, sendKey(props)) : "",
      composing: model.composing,
    };
    const scope = props.scope;
    const box: KeyScope = {
      scope,
      title: "In a text box",
      stands: "around",
      rows: [
        {
          command: "text.send",
          title: props.sends,
          keys: bindings,
          label: sendKey(props),
          does: "runs",
        },
        ...(props.keys ?? []),
        ...(props.emptyKeys ?? []).map((row) =>
          raw === "" ? row : { ...row, does: "unavailable" as const },
        ),
      ],
    };
    const returnSends = bindings.includes("Enter");
    return h.div.class("lf-compose-seat").children(
      CompositionFrame(h, {
        key: "frame",
        props: {
          nodes: [],
          send,
          words: hasWords,
          sentMedia: false,
          dictation: dictates(props, dictation.offered)
            ? {
                phase,
                failure: dictation.failure,
                status,
                hidden: !micShown,
                disabled: held(props, model, error, phase),
              }
            : null,
          error,
          alternate: null,
          drawing: null,
          media: model.media.map((path) => scopedMediaUrl(path)),
          keys: { box, leaves: props.leaves ?? false },
        },
        onEmit: {
          RequestedSend: ({ alternate }) => FieldMessage.PressedSend({ alternate }),
          RequestedUncover: () => FieldMessage.PressedCover(),
          RequestedRemoveMedia: ({ index }) =>
            FieldMessage.PressedRemoveMedia({ index }),
          RequestedUndoStroke: () => FieldMessage.Ignored(),
          RequestedRemoveDrawing: () => FieldMessage.Ignored(),
          RequestedDictate: () => FieldMessage.PressedDictate(),
          RequestedKey: ({ command }) => FieldMessage.PressedKey({ command }),
          RequestedLeave: () => FieldMessage.PressedLeave(),
          RequestedEnter: () => FieldMessage.PressedEnter(),
        },
        slots: {
          words: [
            TextField(h)
              .key("editor")
              .ref(EditorRef)
              .class(props.className ?? "")
              .attrs(drawnAttrs(props.attrs))
              .attr("name", props.name)
              .attr("data-lf-voice", "leaf")
              .attr(KEY_SCOPE, scope)
              .attr("one-line", props.oneLine ? "" : undefined)
              .attr("placeholder", placeholder || undefined)
              .attr("aria-label", props.label ?? undefined)
              .attr("aria-busy", model.uploading ? "true" : undefined)
              // A box that takes no words says so, which Go-to and `c` read
              // (records/composition-input.js, `takesNoWords`).
              .attr("data-lf-closed", closed ? "" : undefined)
              .attr(
                "aria-keyshortcuts",
                ariaKeys(Object.values(shortcuts).flat()) ?? undefined,
              )
              .prop("value", model.text)
              // A box that takes no words, and one whose image is still uploading,
              // which keeps its Send and microphone.
              .readOnly(closed || model.uploading)
              // A press on a box that takes no words leaves the caret where it was.
              .on("pointerdown", FieldMessage.Ignored(), {
                preventDefault: closed ? "always" : false,
              })
              // A key in a covered box lifts the cover and keeps its meaning.
              .on("lf-before-edit", FieldMessage.CameBack())
              .on("lf-caret-move", FieldMessage.CameBack())
              // The field owns text editing; this box reserves Return for its send.
              .on("lf-edit-return", FieldMessage.Ignored(), {
                preventDefault: returnSends ? "always" : false,
              })
              // A pasted picture is the box's to take, ahead of the editor reading the
              // paste as text; a paste of words alone is the editor's.
              .on(
                "paste",
                ({ files }) => {
                  const images = files.filter((file) => file.type.startsWith("image/"));
                  return images.length
                    ? FieldMessage.PastedImages({ images })
                    : undefined;
                },
                { preventDefault: true },
              )
              .onMount(
                FieldEditor({
                  draft: props.draft,
                  mirrored: props.mirrored ?? false,
                  retained: props.retained ?? false,
                }),
              )
              .children(
                BoxHint(h, { key: "hint", props: hint }),
                pressShown
                  ? h.span
                      .key("rest")
                      .attrs(
                        selectableAttributes("button", "lf-compose-press", "inline"),
                      )
                      .attr("slot", "end")
                      .attr("data-lf-hint", "")
                      .attr("tabindex", "-1")
                      .attr(NOTICE_PRESS, "")
                      .on("mousedown", FieldMessage.Ignored(), {
                        preventDefault: "always",
                      })
                      .on("click", FieldMessage.PressedRest())
                      .onMount(StandsWhereFocused({}))
                      .children(
                        h.span.class("lf-compose-press-word").children(pressShown.word),
                        KeySequence(
                          h,
                          keySequenceModel(neutralSteps(pressShown.keys)),
                        ).key("keys"),
                      )
                  : null,
              ),
            h.slots.beside,
          ],
        },
      }),
    );
  },
});

export const CommentField = Component.provide(CommentFieldNoDeps, [fieldServices]);

/** The field a package draws for its widget `widget`'s verb `verb`: Leaf keeps its words
 *  in the draft it names for them (records/drafts.js, `widgetDraft`), which the field
 *  opens on, so a package names no draft of its own (widget-api.js). */
export const WidgetField = <Msg>(
  h: Html.H<Msg>,
  {
    key,
    props: { widget, verb, ...props },
    onEmit,
  }: {
    key: string;
    props: Omit<Props, "draft" | "initialValue" | "scope"> & {
      widget: string;
      verb: string;
    };
    onEmit: Component.ChildOptions<Props, typeof CommentFieldEvent.Type, Msg>["onEmit"];
  },
) => {
  const draft = widgetDraft(widget, verb);
  return CommentField(h, {
    key,
    props: {
      ...props,
      draft,
      initialValue: loadDraft(draft)?.text ?? "",
      scope: `text-box:${h.id("keys", key)}`,
    },
    onEmit,
  });
};
