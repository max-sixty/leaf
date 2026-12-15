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
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { KeyRow, type KeyScope } from "../../dom/keyboard/key-reading.js";
import { AdvertisesKeys, ScopeBindings } from "../../dom/keyboard/shown-keys.js";
import {
  readAttachedMedia,
  scopedMediaUrl,
  uploadImages,
  writeAttachedMedia,
} from "../../records/media.js";
import { rememberWriting, shownIn, watchDraft } from "../../records/draft-editors.js";
import { Notifications, NOTICE_PRESS } from "../../transport/notifications.js";
import { LayerClient } from "../../transport/layer-client.js";
import { errorOver, Errors, type RaisedError } from "../../transport/errors.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { type AtomRead, readAtom } from "../../base/state-atom.js";
import { standsFor } from "../../dom/press.js";
import { followBoxGrowth, readBoxPlace } from "../../records/thread/reply-landing.js";
import { leaveBox } from "../../records/thread/landing.js";
import {
  BoxHint,
  CompositionFrame,
  HintWordsSchema,
  NEW_LINE,
  type HintProps,
  type SendProps,
} from "./field-frame.js";
import "./text-field.js";

// Leaf's text field, which takes its words and whether it takes typing as properties,
// and says before an edit lands, as its caret moves, and as Return asks for a line.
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
  // The editor's name, classes and other attributes, and its accessible name.
  name: Schema.String,
  className: Schema.optional(Schema.String),
  attrs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  label: Schema.optional(Schema.NullOr(Schema.String)),
  // What the placeholder says (the header): the hint, words before it while it stands,
  // and what entering the box does with its key, or the press the box offers at rest;
  // null where no key enters the box at rest, so not even its key stands there.
  hint: HintWordsSchema,
  hintLead: Schema.optional(Schema.NullOr(HintWordsSchema)),
  enters: Schema.optional(Schema.NullOr(Schema.Union([Schema.String, RestPress]))),
  // The key that enters the box where it is the comment key's destination now
  // (surface.js, `commentHint`).
  enteringHint: Schema.optional(Schema.String),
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
  extraSubmitKeys: Schema.optional(Schema.Array(Schema.String)),
  oneLine: Schema.optional(Schema.Boolean),
  // Whether Escape leaves the box for the thread it stands in (records/thread/
  // landing.js, `leaveBox`).
  leaves: Schema.optional(Schema.Boolean),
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
  // Whether focus is in the editor, and anywhere in the box.
  focused: Schema.Boolean,
  within: Schema.Boolean,
  // Whether an input method holds unfinished words in the editor.
  composing: Schema.Boolean,
  // Whether an image is uploading into the box.
  uploading: Schema.Boolean,
});
type Model = typeof FieldModel.Type;

const BlobSchema = Schema.declare(
  (value): value is Blob => value instanceof window.Blob,
);

const FieldMessage = UiSchema.TaggedEnum({
  TypedInEditor: { text: Schema.String },
  LoadedDraft: { value: Schema.String },
  FocusedEditor: {},
  LeftEditor: {},
  EnteredBox: {},
  LeftBox: { within: Schema.Boolean },
  StartedComposing: {},
  EndedComposing: {},
  PastedImages: { images: Schema.Array(BlobSchema) },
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

// The name of the scope the box's words stand in, which the frame reports.
const scopeOf = (draft: string) => `text-box:${draft}`;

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
const writingIn = (model: Model) => model.focused || model.within;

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

// Escape from the box goes to the thread it stands in.
const Leave = Command.make("CommentField.leave", {}, () =>
  Effect.gen(function* () {
    yield* withEditor((editor) => leaveBox(editor));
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
  args: { draft: Schema.String, images: Schema.Array(BlobSchema) },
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
              const paths = await uploadImages(images, uploadMedia);
              if (!paths.every((path): path is string => path !== null)) return null;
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
  { args: { draft: Schema.String } },
  (editor: Editor, { draft }) =>
    listenEvents<Msg>((send, signal) => {
      editor.addEventListener(
        "input",
        () => {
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
      editor.addEventListener(
        "paste",
        (event) => {
          const images = [...(event.clipboardData?.items ?? [])]
            .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
            .map((item) => item.getAsFile())
            .filter((file) => file !== null);
          if (!images.length) return;
          event.preventDefault();
          send(FieldMessage.PastedImages({ images }));
        },
        { capture: true, signal },
      );
      return watchDraft(
        draft,
        (value, _payload, prepended) => {
          // Words put ahead of the box's own, as a refusal gives its words back ahead of
          // those typed since (records/drafts.js, `tellDraft`), go in ahead of them,
          // leaving the caret, a selection and the history where the user had them;
          // the view then writes words the editor already holds.
          if (prepended && value && opened(value).text === prepended + editor.value)
            editor.putAhead(prepended);
          send(FieldMessage.LoadedDraft({ value: value ?? "" }));
        },
        { input: editor, box: () => editor.closest(".lf-compose-seat") },
      );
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

// A send: one the box can make now goes to its owner, and a send key on an empty box
// says the nothing out loud, since silence reads as a send that happened.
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
  if (!hasContent(props, raw))
    return $.run(
      Announce.make({ words: `Nothing to ${props.sends} — the box is empty` }).pipe(
        Command.asNoop,
      ),
    );
  return $.emit(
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
      select: (_model, props) => ({ scope: scopeOf(props.draft) }),
    },
    advertises: AdvertisesKeys,
  },
}).make({
  init: ($) => {
    const { text, media } = opened($.props.initialValue);
    return {
      text,
      media,
      own: hasContent($.props, $.props.initialValue),
      focused: false,
      within: false,
      composing: false,
      uploading: false,
    };
  },
  update: {
    TypedInEditor: ($, { text }) =>
      text === $.model.text ? $ : edited($, $.props, { text, media: $.model.media }),
    // A draft that comes from elsewhere is where the box's history stands rather than
    // a step in it; a value the box already holds is left as it is.
    LoadedDraft: ($, { value }) => {
      if (value === valueOf($.model)) return $;
      const next = opened(value);
      return $.evolve({
        ...next,
        own: value ? $.model.own && writingIn($.model) : false,
      });
    },
    FocusedEditor: ($) => $.evolve({ focused: true }),
    LeftEditor: ($) => $.evolve({ focused: false }),
    EnteredBox: ($) => $.evolve({ within: true }),
    LeftBox: ($, { within }) => (within ? $ : $.evolve({ within: false })),
    StartedComposing: ($) => $.evolve({ composing: true }),
    EndedComposing: ($) => $.evolve({ composing: false }),
    PastedImages: ($, { images }) => {
      const passed = $.run(
        PassErrors.make({ draft: $.props.draft }).pipe(Command.asNoop),
      );
      if ($.props.busy || $.model.uploading || $.reads.error !== null) return passed;
      const refused = $.props.refusesMedia ?? null;
      if (refused !== null)
        return passed.run(
          RefuseMedia.make({ draft: $.props.draft, words: refused }).pipe(
            Command.asNoop,
          ),
        );
      return passed
        .evolve({ uploading: true })
        .run(
          Upload.make({ draft: $.props.draft, images }).pipe(
            Command.map((paths) =>
              paths ? FieldMessage.LandedImages({ paths }) : FieldMessage.EndedUpload(),
            ),
          ),
        );
    },
    LandedImages: ($, { paths }) =>
      edited($.evolve({ uploading: false }), $.props, {
        text: $.model.text,
        media: [...$.model.media, ...paths],
      }),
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
    PressedRemoveMedia: ($, { index }) =>
      edited($, $.props, {
        text: $.model.text,
        media: $.model.media.filter((_, at) => at !== index),
      }).run(KeepPlace.make()),
    PressedKey: ($, { command }) =>
      command === "text.send"
        ? sending($, $.props, $.reads.error, false)
        : $.emit(CommentFieldEvent.PressedKey({ command })),
    PressedLeave: ($) => $.run(Leave.make()),
    PressedEnter: ($) => $.run(ToWordsEnd.make()),
    PressedRest: ($) => $.emit(CommentFieldEvent.PressedRest()),
    Ignored: ($) => $,
  },
  view: (h, model) => {
    const props = h.props;
    const { error, shortcuts, advertises } = h.reads;
    const raw = valueOf(model);
    const hasWords = hasContent(props, raw);
    const writing = writingIn(model);
    const sendKeys = advertises ? sendKey(props) : "";
    const enters = props.enters === undefined ? "" : props.enters;
    const offered = writing || hasWords ? "" : enters;
    const press = offered !== null && typeof offered === "object" ? offered : null;
    const pressKeys = press && advertises ? press.keys : [];
    const pressShown = press && pressKeys.length ? press : null;
    const suffix =
      !advertises || offered === null
        ? ""
        : model.focused
          ? sendKeys
          : press
            ? ""
            : (props.enteringHint ?? "");
    const lineHint = model.focused ? lineKeyOf(props, sendKeys) : "";
    const entering = suffix && typeof offered === "string" ? offered : "";
    const word = typeof props.hint === "string" ? props.hint : "";
    const pressText = pressShown ? [pressShown.word, ...pressShown.keys].join(" ") : "";
    const keyed = [[word, entering].filter(Boolean).join(" · "), suffix]
      .filter(Boolean)
      .join(" ");
    const placeholder =
      suffix || pressShown
        ? [keyed, pressText, lineHint && `${NEW_LINE} ${lineHint}`]
            .filter(Boolean)
            .join(" · ")
        : word;
    const lead = props.hintLead ?? "";
    const rich = Boolean(
      suffix || pressShown || typeof props.hint !== "string" || lead,
    );
    const hint: HintProps = {
      rich,
      lead,
      words: props.hint,
      entering,
      key: suffix,
      line: lineHint,
    };
    const closed = props.closed ?? false;
    const canSend =
      !props.busy && !model.uploading && error === null && hasContent(props, raw);
    const corner = (props.cornerAtRest ?? true) || writing;
    const bindings = sendBindings(props);
    const send: SendProps = {
      label: capitalized(props.sends),
      action: props.action ?? "send",
      className: props.sendClass ?? "",
      disabled: !canSend,
      hidden: closed || (!corner && !(hasWords && model.own)),
      empty: !hasWords,
      keys: ariaKeys(bindings) ?? "",
      binding: bindings[0] ?? null,
      line: advertises ? lineKeyOf(props, sendKey(props)) : "",
      composing: model.composing,
    };
    const scope = scopeOf(props.draft);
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
      ],
    };
    const returnSends = bindings.includes("Enter");
    return h.div
      .class("lf-compose-seat")
      .on("focusin", FieldMessage.EnteredBox())
      .on("focusout", ({ within }) => FieldMessage.LeftBox({ within }))
      .children(
        CompositionFrame(h, {
          key: "frame",
          props: {
            nodes: [],
            send,
            words: hasWords,
            sentMedia: false,
            uploading: model.uploading,
            dictation: null,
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
            RequestedDictate: () => FieldMessage.Ignored(),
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
                .attrs(props.attrs ?? {})
                .attr("name", props.name)
                .attr("data-lf-voice", "leaf")
                .attr(KEY_SCOPE, scope)
                .attr("one-line", props.oneLine ? "" : undefined)
                .attr("placeholder", placeholder)
                .attr("aria-label", props.label ?? undefined)
                .attr("aria-busy", model.uploading ? "true" : undefined)
                .attr(
                  "aria-keyshortcuts",
                  ariaKeys(Object.values(shortcuts).flat()) ?? undefined,
                )
                .prop("value", model.text)
                // A box that takes no words, and one whose image is still uploading,
                // which keeps its Send and microphone.
                .readOnly(closed || model.uploading)
                .on("focusin", FieldMessage.FocusedEditor())
                .on("focusout", FieldMessage.LeftEditor())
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
                .onMount(FieldEditor({ draft: props.draft }))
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
                          h.span
                            .class("lf-compose-press-word")
                            .children(pressShown.word),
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

export const CommentField = CommentFieldNoDeps.pipe(Component.provide(fieldServices));
