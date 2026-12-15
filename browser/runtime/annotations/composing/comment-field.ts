/* The comment box's field: the editor a user writes a widget's words in, with its frame
   and its Send (`CommentField`). Its owner draws it as a child where the box stands and
   gives it what the box says and offers as props; the field tells its owner what the
   user asked of it (`events`): the words as they change (`Edited`) and a send
   (`RequestedSend`). The owner decides each, and says what holds the box meanwhile,
   such as a send still out (`busy`). A package draws it on the draft Leaf keeps for its
   widget's verb (`WidgetField`). Each later surface brings what it adds with its caller.

   The words belong to their draft (records/drafts.js), keyed by `draft`: the field opens
   on what the draft holds (`initialValue`), and hears the draft's other changes, such
   as another tab's words or the emptiness a send leaves, as the draft's watchers do
   (`FieldEditor`, records/draft-editors.js, `watchDraft`). Its Model mirrors them, as
   `lf-draft`'s does, and its view writes them on the editor (`leaf-text`, bound as
   `TextField`), which ignores words equal to its own, so typing keeps its caret and
   history. Words a refusal gives back ahead of the box's own go in ahead of them, so
   the caret and a selection stay in what the user has begun since. The draft keeps
   pictures as image Markdown after the words, which the field shows in its shelf rather
   than its words (records/media.js).

   Enter on a physical keyboard sends, and a press on Send is that Enter pressed from
   the box, which puts the user back in it wherever the send didn't hand them on;
   Shift+Enter makes a line, and on a touch keyboard so does Enter, except in a one-line
   field (`oneLine`), where Return sends everywhere. Mod+Enter is another route to send.
   An empty box keeps Send, grey and unavailable (`aria-disabled`).

   A paste of an image uploads its bytes to the page's media where the box takes images,
   and a box that takes none says so over its words (`refusesMedia`). The upload holds
   the editor read-only, and the picture lands in the shelf once decoded, so its tile
   draws at its size; completion leaves wherever the user has gone since. The page's
   rendering waits on the upload until the draw that lands the picture (field-frame.js,
   `HoldsUpload`).

   An error about the box's draft (transport/errors.js), such as a refused send's whose
   words came back to it or an image it would not take, stands over the words and
   actions until the user comes back to them: an edit, an image attached, a press on the
   cover, a key there, a send key or press, which only lifts it and puts the caret at
   the words' end, or Resume writing (records/drafts.js). While it stands the box sends
   nothing, so words the user has not seen again are never sent.

   The placeholder says the box's hint, and while the user writes in it, the send key,
   and where Return sends a box that holds lines, the key for a new line, which it draws
   in `BoxHint` in the editor's placeholder slot. */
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
import { listenEvents } from "../../lib/effect-helpers.js";
import { ariaKeys, spell, submitBindings } from "../../dom/keyboard/bindings.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { AdvertisesKeys, ScopeBindings } from "../../dom/keyboard/shown-keys.js";
import {
  readAttachedMedia,
  scopedMediaUrl,
  uploadImages,
  writeAttachedMedia,
} from "../../records/media.js";
import { rememberWriting, shownIn, watchDraft } from "../../records/draft-editors.js";
import { loadDraft, widgetDraft } from "../../records/drafts.js";
import { Notifications } from "../../transport/notifications.js";
import { LayerClient } from "../../transport/layer-client.js";
import { errorOver, Errors, type RaisedError } from "../../transport/errors.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { type AtomRead, readAtom } from "../../base/state-atom.js";
import { followBoxGrowth, readBoxPlace } from "../../records/thread/reply-landing.js";
import { Announce } from "../../host/leaf-services.js";
import {
  BoxHint,
  CompositionFrame,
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

const CommentFieldProps = Schema.Struct({
  // The draft the field writes (records/drafts.js), and what it holds as the field opens.
  draft: Schema.String,
  initialValue: Schema.String,
  // The editor's name and its accessible name.
  name: Schema.String,
  label: Schema.optional(Schema.NullOr(Schema.String)),
  // What the placeholder says (the header).
  hint: Schema.String,
  // Whether the box's owner holds it from sending now, as while its send is out.
  busy: Schema.optional(Schema.Boolean),
  // The box's own send, said as a verb, the symbol its control shows and its class.
  sends: Schema.String,
  action: Schema.optional(Schema.String),
  sendClass: Schema.optional(Schema.String),
  // Why the box takes no image, or null where it takes them.
  refusesMedia: Schema.optional(Schema.NullOr(Schema.String)),
  // What the box sends: any draft (`some`), or one with words beyond space (`words`).
  sendable: Schema.optional(Schema.Literals(["some", "words"])),
  oneLine: Schema.optional(Schema.Boolean),
});
type Props = typeof CommentFieldProps.Type;

const FieldModel = Schema.Struct({
  // The draft's words and its pictures' paths, as the field shows them.
  text: Schema.String,
  media: Schema.Array(Schema.String),
  // Whether focus is in the editor.
  focused: Schema.Boolean,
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
  LoadedDraft: { value: Schema.String },
  FocusedEditor: {},
  LeftEditor: {},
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
  PressedEnter: {},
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
  props.sendable === "words" ? Boolean(raw.trim()) : Boolean(raw);
const sendBindings = (props: Props) =>
  props.oneLine ? ["Enter", "Mod+Enter"] : submitBindings();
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

class RefuseMedia extends Command.Service<RefuseMedia>()("CommentField.refuseMedia", {
  args: { draft: Schema.String, words: Schema.String },
}) {}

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
const edited = ($: FieldStep, next: Pick<Model, "text" | "media">) =>
  $.evolve(next).emit(CommentFieldEvent.Edited({ value: valueOf(next) }));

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
      focused: false,
      composing: false,
      uploading: false,
    };
  },
  update: {
    TypedInEditor: ($, { text }) =>
      text === $.model.text ? $ : edited($, { text, media: $.model.media }),
    // A draft that comes from elsewhere is where the box's history stands rather than
    // a step in it; a value the box already holds is left as it is.
    LoadedDraft: ($, { value }) =>
      value === valueOf($.model) ? $ : $.evolve(opened(value)),
    FocusedEditor: ($) => $.evolve({ focused: true }),
    LeftEditor: ($) => $.evolve({ focused: false }),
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
      edited($.evolve({ uploading: false }), {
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
      edited($, {
        text: $.model.text,
        media: $.model.media.filter((_, at) => at !== index),
      }).run(KeepPlace.make()),
    PressedKey: ($, { command }) =>
      command === "text.send" ? sending($, $.props, $.reads.error, false) : $,
    PressedEnter: ($) => $.run(ToWordsEnd.make()),
    Ignored: ($) => $,
  },
  view: (h, model) => {
    const props = h.props;
    const { error, shortcuts, advertises } = h.reads;
    const raw = valueOf(model);
    const hasWords = hasContent(props, raw);
    const sendKeys = advertises && model.focused ? sendKey(props) : "";
    const lineHint = sendKeys && lineKeyOf(props, sendKeys);
    const placeholder = sendKeys
      ? [`${props.hint} ${sendKeys}`, lineHint && `${NEW_LINE} ${lineHint}`]
          .filter(Boolean)
          .join(" · ")
      : props.hint;
    const hint: HintProps = {
      rich: Boolean(sendKeys),
      lead: "",
      words: props.hint,
      entering: "",
      key: sendKeys,
      line: lineHint,
    };
    const canSend =
      !props.busy && !model.uploading && error === null && hasContent(props, raw);
    const bindings = sendBindings(props);
    const send: SendProps = {
      label: capitalized(props.sends),
      action: props.action ?? "send",
      className: props.sendClass ?? "",
      disabled: !canSend,
      hidden: false,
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
          uploading: model.uploading,
          dictation: null,
          error,
          alternate: null,
          drawing: null,
          media: model.media.map((path) => scopedMediaUrl(path)),
          keys: { box, leaves: false },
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
          RequestedLeave: () => FieldMessage.Ignored(),
          RequestedEnter: () => FieldMessage.PressedEnter(),
        },
        slots: {
          words: [
            TextField(h)
              .key("editor")
              .ref(EditorRef)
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
              // A box whose image is still uploading takes no words until it lands.
              .readOnly(model.uploading)
              .on("focusin", FieldMessage.FocusedEditor())
              .on("focusout", FieldMessage.LeftEditor())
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
              .onMount(FieldEditor({ draft: props.draft }))
              .children(BoxHint(h, { key: "hint", props: hint })),
          ],
        },
      }),
    );
  },
});

const CommentField = CommentFieldNoDeps.pipe(Component.provide(fieldServices));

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
    props: Omit<Props, "draft" | "initialValue"> & { widget: string; verb: string };
    onEmit: Component.ChildOptions<Props, typeof CommentFieldEvent.Type, Msg>["onEmit"];
  },
) => {
  const draft = widgetDraft(widget, verb);
  return CommentField(h, {
    key,
    props: { ...props, draft, initialValue: loadDraft(draft)?.text ?? "" },
    onEmit,
  });
};
