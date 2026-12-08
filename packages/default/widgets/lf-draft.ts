/* lf-draft: one Markdown source, read as prose and edited in place.
 *
 * The body record and edit log hold the complete source. The shared declared-format
 * renderer supplies safe Markdown in the light DOM, where comments and revision
 * comparison can read it. The editor opens that source unchanged and carries a
 * clicked caret through the shared source/visible alignment. Links and selections
 * keep their native gestures. Quoted drafts are read-only exhibits.
 *
 * Editing controls belong to the box, as marks on a small toolbar hovering over its
 * edge at the right, the top edge for a pointer and the bottom under a finger
 * (draft.css): Edit (a pencil) and Copy at rest, Save, Discard and Copy while editing.
 * Copy copies the Markdown source the box shows.
 *
 * Single-tree Effect UI: `Draft` reads `widgetProps` (`id`, `state`, `exhibit`, `scope`),
 * publishes its `text` output via `WidgetOutput`, declares its keyboard commands via
 * `Contribute` (with `escape: "inner"` while editing — zero `lfCommands` writes), draws
 * the Markdown body inside `<div data-lf-authored class="lf-draft-body lf-markdown-body">`
 * via `PaintBody`, and draws the open CodeMirror editor (`leaf-text`), one per opening,
 * which `EditDraft` fills in and focuses. Save and Discard stand on the editor itself
 * through its own `Contribute`, since keys declared on the draft come after the keys a
 * focused text box takes (Mod+Enter among them). */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  aimedAt,
  nameOf,
  motion,
  draft,
  dressCode,
  focusDestination,
  scrollIntoView,
  onCurrentLocation,
  onPressAway,
  pageLinks,
  readAtom,
} from "/runtime/widget-api.js";
import {
  Contribute,
  HoldPresentation,
  RecordAction,
  WidgetOutput,
  defineWidget,
  widgetProps,
  type DrawnKeys,
  type WidgetState,
} from "/runtime/effect-widget.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { restArming } from "/runtime/lib/rest-arming.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  paintMarkdown,
  markdownSourceOffset,
  markdownWords,
} from "/runtime/lib/markdown.js";

type Editor = HTMLElementTagNameMap["leaf-text"];
type Caret = [number, number];
type Tool = "edit" | "save" | "cancel";

// How long typing in the editor rests before the `text` output takes its words, in ms,
// the pause a file editor waits before it saves.
const PAUSE = 500;

const DraftProps = Schema.Struct(widgetProps);
const DraftModel = Schema.Struct({
  editing: Schema.Boolean,
  // Which opening the drawn editor belongs to: each opening draws a new editor, with
  // its own undo history.
  opening: Schema.Number,
  // The open editor's words as of its opening and its typing's last rest, which the
  // `text` output holds while it stands.
  held: Schema.NullOr(Schema.String),
  // The words a save in flight sends, which the `text` output holds meanwhile.
  submitted: Schema.NullOr(Schema.String),
  failed: Schema.Boolean,
  typing: Schema.Boolean,
  pointed: Schema.Boolean,
  dressed: Schema.NullOr(Schema.String),
});
const DraftMessage = UiSchema.TaggedEnum({
  Dressed: { text: Schema.String },
  // The words the editor opened on.
  OpenedEditor: { text: Schema.String },
  // Whether the user was in the draft as its editor closed.
  ClosedEditor: { focused: Schema.Boolean },
  TypedInEditor: {},
  // The editor's words once typing in them has rested.
  RestedTyping: { text: Schema.String },
  KeptTools: {},
  PointedAtTools: {},
  LeftTools: {},
  // The words the user saves, as the prose will read them.
  StartedSave: { text: Schema.String, named: Schema.optional(Schema.String) },
  CompletedSave: {},
  RefusedSave: {},
});
type DraftMsg = typeof DraftMessage.Type;

// The draft's reading as Leaf set it: its saved Markdown and whether it may be edited.
const readingOf = (state: WidgetState | undefined) => {
  const edit = state?.edit;
  if (typeof edit?.value !== "string")
    throw new Error("A draft reading must contain its Markdown text");
  return { saved: edit.value, available: edit.available };
};

const draftKeyOf = (id: string | undefined) => `edit:${id ?? ""}`;

const hostOf = (node: Element) => {
  const host = node.closest("lf-draft");
  if (!(host instanceof HTMLElement)) throw new Error("draft drawn outside lf-draft");
  return host;
};

// Stable per-instance keep callbacks so `Contribute` sees equal `keep` references across
// renders and Android's back gesture saves the open editor synchronously.
const openSaves = new Map<string, () => void>();
const keepCallbacks = new Map<string, () => void>();
const keepFor = (instanceKey: string): (() => void) => {
  let cb = keepCallbacks.get(instanceKey);
  if (!cb) {
    cb = () => openSaves.get(instanceKey)?.();
    keepCallbacks.set(instanceKey, cb);
  }
  return cb;
};

// Carry a rendered caret into source; a padding press has no caret to transfer.
function caretAt(body: HTMLElement, x: number, y: number): Caret | null {
  const pos = document.caretPositionFromPoint(x, y);
  const source = body.dataset.lfSourceWords;
  if (!pos || source === undefined) return null;
  const offset = markdownSourceOffset(body, source, pos.offsetNode, pos.offset, false);
  return offset === null ? null : [offset, offset];
}

// The saved source in the authored body, and its code and formulas dressed before the
// drawing counts as done (`HoldPresentation`).
const PaintBody = Mount.makeStream(
  "PaintBody",
  { args: { text: Schema.String } },
  (body: HTMLElement, _args, changes) =>
    changes.pipe(
      Stream.switchMap(({ text }) =>
        Stream.fromEffect(
          Effect.gen(function* () {
            paintMarkdown(body, text, pageLinks);
            yield* Effect.promise(() => dressCode(body));
            return DraftMessage.Dressed({ text });
          }),
        ),
      ),
    ),
);

type EditArgs = {
  saved: string;
  available: boolean;
  draft: string;
  instanceKey: string;
  editing: boolean;
  submitted: string | null;
  failed: boolean;
  typing: boolean;
};

/* The editor and everything that reaches it synchronously, for one draft element while
 * its root stands. It reports to the component what the user does, and reads the Model
 * from its args. */
class DraftEditing {
  readonly #host: HTMLElement;
  readonly #face: HTMLElement;
  readonly #room: HTMLElement;
  readonly #tools: HTMLElement;
  readonly #body: HTMLElement;
  readonly #edit: ReturnType<typeof draft>;
  readonly #send: (message: DraftMsg) => void;
  #args: EditArgs;
  #editor: Editor | null = null;
  // An opening waiting for the view to draw its editor.
  #opening: { text: string; at: Caret | null | undefined; arrive: boolean } | null =
    null;
  #cancelSize: number | null = null;
  #rests = 0;
  #returnMotion: ReturnType<typeof motion> | null = null;
  // Sets where a closing fold ends, once the body it ends at stands again.
  #foldTo: ((height: string) => void) | null = null;
  #stopPressAway: (() => void) | null = null;
  readonly #stops: (() => void)[] = [];
  #stopWatch = () => {};
  // The toolbar shows again, after typing put it away, while the pointer is on it, and
  // takes presses once the pointer has rested there.
  readonly #arming: ReturnType<typeof restArming>;

  constructor(
    room: HTMLElement,
    body: HTMLElement,
    args: EditArgs,
    send: (message: DraftMsg) => void,
  ) {
    this.#room = room;
    this.#body = body;
    this.#args = args;
    this.#send = send;
    this.#host = hostOf(room);
    const face = room.parentElement;
    if (!(face instanceof HTMLElement)) throw new Error("draft needs its face");
    this.#face = face;
    const tools = face.querySelector<HTMLElement>(":scope > .lf-draft-tools");
    if (!tools) throw new Error("draft needs its toolbar");
    this.#tools = tools;
    // The unsent edit. Deleting every character is an unsent edit too, so only a
    // missing record means none is pending.
    this.#edit = draft(args.draft);
    this.#arming = restArming(() => this.#tools, {
      point: () => send(DraftMessage.PointedAtTools()),
      arm: () => this.#keepTools(),
      unpoint: () => send(DraftMessage.LeftTools()),
    });
    // Leaf stands Copy last in the toolbar (`lfBar`), so Tab from the editor reaches
    // Save first. It copies the source the box shows, the editor's while it is open.
    face.lfCopy = () => this.#editor?.value ?? this.#args.saved;
    face.lfBar = tools;
    layoutChanged(face);
    this.#listen();
    // A recovered edit outranks the authored text: the user typed it and never got it
    // sent, so it must survive exactly as the composer's drafts do.
    const pending = this.#edit.read();
    if (pending) this.#open(pending.text, undefined, false);
  }

  #named() {
    const label = nameOf(readAtom, this.#host);
    return label ? `“${label}”` : `the ${addressableWord(this.#host)}`;
  }

  // Typing moves the output once it rests.
  #restText() {
    clearTimeout(this.#rests);
    this.#rests = window.setTimeout(() => {
      this.#rests = 0;
      if (this.#editor)
        this.#send(DraftMessage.RestedTyping({ text: this.#editor.value }));
    }, PAUSE);
  }

  #listen() {
    const host = this.#host;
    const controller = new AbortController();
    const { signal } = controller;
    this.#stops.push(() => controller.abort());
    // The pointer coming to the toolbar brings it back after typing put it away, and
    // resting there gives it its presses back.
    const point = (event: PointerEvent) => {
      if (this.#args.typing) this.#arming.move(event);
    };
    host.addEventListener("pointermove", point, { signal });
    host.addEventListener("pointerleave", point, { signal });
    // Capture only the pointer Discard's old allocation. The command still owns
    // closing, discarding and focus; its new reading is true before this effect.
    host.addEventListener(
      "click",
      (event) => {
        this.#cancelSize = null;
        if (
          event.button !== 0 ||
          event.detail === 0 ||
          !(
            event.target instanceof Element &&
            event.target.closest('[data-lf-draft-action="cancel"]')
          ) ||
          !this.#editor
        )
          return;
        this.#cancelSize = host.getBoundingClientRect().height;
      },
      { capture: true, signal },
    );
    // The toolbar's marks are the view's, which draws each one's availability; this
    // runs a live mark's press, which its key makes too (`Contribute`).
    host.addEventListener(
      "click",
      (event) => {
        const mark =
          event.target instanceof Element
            ? event.target.closest("[data-lf-draft-action]")
            : null;
        if (!mark || !this.#tools.contains(mark)) return;
        if (mark.getAttribute("aria-disabled") === "true") return;
        const key = mark.getAttribute("data-lf-draft-action");
        if (key === "edit") this.#open();
        else if (key === "save") this.#save();
        else if (key === "cancel") this.#close(true);
      },
      { signal },
    );
    // A click opens the exact source at its rendered caret. A control or link inside
    // the draft and a completed word selection own their own gestures (`aimedAt`);
    // what the draft stands in, such as a reply's thread message, does not.
    host.addEventListener(
      "click",
      (event) => {
        if (event.detail === 0 || event.button !== 0 || aimedAt(event, host) !== host)
          return;
        if (!this.#args.available) return;
        event.preventDefault();
        if (this.#waitsForSave()) return;
        this.#open(undefined, caretAt(this.#body, event.clientX, event.clientY));
      },
      { signal },
    );
    this.#watch();
    this.#stops.push(() => this.#stopWatch());
    // Typing lasts while the caret does: a box the user has left shows Save and
    // Discard, so it never reads as saved while it still holds their words.
    this.#stops.push(
      onCurrentLocation((node: Element | null) => {
        if (this.#editor && node !== this.#editor) this.#keepTools();
      }),
    );
  }

  show(args: EditArgs) {
    const prevKey = this.#args.instanceKey;
    this.#args = args;
    if (prevKey !== args.instanceKey && this.#editor) {
      openSaves.delete(prevKey);
      openSaves.set(args.instanceKey, () => this.#save());
    }
    if (this.#editor) this.#editor.readOnly = !args.available;
    if (!args.editing) this.#foldBack();
    const editor = this.#opening && args.editing ? this.#drawnEditor() : null;
    if (editor && this.#opening) {
      const { text, at, arrive } = this.#opening;
      this.#adopt(editor, text, at, arrive);
    }
  }

  close() {
    openSaves.delete(this.#args.instanceKey);
    clearTimeout(this.#rests);
    this.#returnMotion?.cancel();
    this.#stopPressAway?.();
    for (const stop of this.#stops.splice(0)) stop();
    this.#face.lfCopy = undefined;
    this.#face.lfBar = undefined;
    layoutChanged(this.#face);
  }

  #keepTools() {
    this.#arming.reset();
    this.#send(DraftMessage.KeptTools());
  }

  #waitsForSave() {
    if (this.#args.submitted === null) return false;
    window.dispatchEvent(
      new CustomEvent("lf-error", {
        detail: "Wait for the current edit to finish saving",
      }),
    );
    return true;
  }

  // The editor the view draws while the draft is open.
  #drawnEditor() {
    return this.#room.querySelector<Editor>(":scope > leaf-text");
  }

  // Open the editor: the view draws it as it hears the opening, within the gesture
  // that opens it, and this fills it in and focuses it. A recovered edit is already
  // open as the draft first draws.
  #open(seed?: string, at?: Caret | null, arrive = true) {
    this.#returnMotion?.cancel();
    this.#returnMotion = null;
    if (this.#editor || this.#opening) return;
    const text = seed ?? this.#edit.read()?.text ?? this.#args.saved;
    const editor = this.#args.editing ? this.#drawnEditor() : null;
    if (editor) return this.#adopt(editor, text, at, arrive);
    // The view draws the editor once it has heard the opening, in the microtask after
    // the press that opened it, still within the gesture; `show` then fills it in.
    this.#opening = { text, at, arrive };
    if (!this.#args.editing) this.#send(DraftMessage.OpenedEditor({ text }));
  }

  #adopt(editor: Editor, text: string, at: Caret | null | undefined, arrive: boolean) {
    this.#opening = null;
    const saved = this.#args.saved;
    editor.value = text;
    editor.readOnly = !this.#args.available;
    editor.setAttribute("aria-label", `Edit ${this.#named()}`);
    editor.addEventListener("input", () => {
      this.#arming.reset();
      this.#edit.save(editor.value);
      this.#restText();
      this.#send(DraftMessage.TypedInEditor());
    });
    this.#editor = editor;
    openSaves.set(this.#args.instanceKey, () => this.#save());
    this.#watch();
    // Its toolbar stands inside the draft, so Discard and Copy are no press away.
    this.#stopPressAway = onPressAway(
      (path) => !path.includes(this.#host),
      () => this.#save(),
    );
    if (at && editor.value === saved) editor.setSelectionRange(at[0], at[1]);
    if (arrive) {
      focusDestination(editor, "move");
      if (at === undefined) scrollIntoView(editor, { block: "nearest" });
    }
  }

  #watch() {
    this.#stopWatch();
    this.#stopWatch = this.#edit.watch(
      (text) => {
        if (text === null) this.#close(false);
        else if (this.#editor) {
          if (this.#editor.value === text) return;
          this.#editor.value = text;
          this.#restText();
        } else if (this.#args.submitted !== null) {
          const here = document.activeElement;
          this.#open(
            text,
            undefined,
            !here || here === document.body || this.#host.contains(here),
          );
        }
      },
      {
        ...(this.#editor && { input: this.#editor }),
        resume: () =>
          this.#args.available
            ? {
                where: this.#host,
                input: () => this.#editor,
                open: () => {
                  if (!this.#waitsForSave()) this.#open(undefined, undefined, false);
                },
              }
            : null,
      },
    );
  }

  #close(discard: boolean) {
    const editor = this.#editor;
    if (!editor) return;
    openSaves.delete(this.#args.instanceKey);
    const before = this.#cancelSize;
    this.#cancelSize = null;
    const native = CSS.supports("block-size", "calc-size(auto, size)");
    const frames = (to: string) => [
      { blockSize: `${before}px`, overflow: "clip" },
      { blockSize: to, overflow: "clip" },
    ];
    if (before !== null)
      this.#returnMotion = motion(
        this.#host,
        frames(native ? "calc-size(auto, size)" : "auto"),
        motionTime("--lf-motion-fold"),
      );
    if (discard && editor.value === this.#args.saved) this.#edit.clear();
    else if (discard) this.#edit.discard();
    this.#stopPressAway?.();
    this.#stopPressAway = null;
    const focused = this.#host.contains(document.activeElement);
    this.#editor = null;
    // Without `calc-size`, the fold ends at the body's height, which it has once the
    // view has taken the editor away (`show`).
    const returning = this.#returnMotion;
    if (before !== null && returning && !native)
      this.#foldTo = (bodyHeight) => {
        const effect = returning.effect;
        if (effect instanceof KeyframeEffect) effect.setKeyframes(frames(bodyHeight));
      };
    // The view takes the editor away as it hears the close.
    this.#send(DraftMessage.ClosedEditor({ focused }));
    this.#watch();
    clearTimeout(this.#rests);
    this.#rests = 0;
    this.#arming.reset();
  }

  // The height the draft folds back to once its editor has gone.
  #foldBack() {
    const fold = this.#foldTo;
    this.#foldTo = null;
    if (!fold) return;
    const style = getComputedStyle(this.#host);
    const bodyStyle = getComputedStyle(this.#body);
    const chrome =
      style.boxSizing === "border-box"
        ? parseFloat(style.paddingBlockStart) +
          parseFloat(style.paddingBlockEnd) +
          parseFloat(style.borderBlockStartWidth) +
          parseFloat(style.borderBlockEndWidth)
        : 0;
    const bodyHeight =
      this.#body.getBoundingClientRect().height +
      parseFloat(bodyStyle.marginBlockStart) +
      parseFloat(bodyStyle.marginBlockEnd);
    const min = parseFloat(style.minBlockSize);
    fold(`${Math.max(bodyHeight + chrome, Number.isFinite(min) ? min : 0)}px`);
  }

  #save() {
    const editor = this.#editor;
    if (!editor || !this.#args.available) return;
    const { saved } = this.#args;
    const text = editor.value;
    if (text === saved) return this.#close(true);
    this.#send(DraftMessage.StartedSave({ text, named: this.#named() }));
    this.#close(false);
  }
}

const TOOLS: [Tool, string][] = [
  ["edit", "edit"],
  ["save", "save"],
  ["cancel", "discard"],
];
// The toolbar's marks (`Mark.at(key)` for each `Tool`) and the authored body box.
const Mark = Html.ref("Draft.mark", "button");
const BodyRef = Html.ref("Draft.body", "div");

// The editor on its own box, fed Leaf's reading and the Model, and reporting what the
// user does.
const EditDraft = Mount.makeStream(
  "EditDraft",
  {
    args: {
      saved: Schema.String,
      available: Schema.Boolean,
      draft: Schema.String,
      instanceKey: Schema.String,
      editing: Schema.Boolean,
      submitted: Schema.NullOr(Schema.String),
      failed: Schema.Boolean,
      typing: Schema.Boolean,
    },
  },
  (room: HTMLElement, args, changes) =>
    Stream.callback<DraftMsg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const body = Option.getOrNull(yield* refs.lookup(BodyRef));
        if (!body) throw new Error("draft needs its Markdown body");
        const editing = new DraftEditing(room, body, args, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => editing.close()));
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => editing.show(next)),
        );
      }),
    ),
);

// Discard, from the open editor or from the draft's toolbar.
const discardRow = (instanceKey: string) => ({
  id: "draft.cancel",
  reach: "in an open draft editor",
  keys: ["Escape"],
  control: Mark.at("cancel"),
  decision: true,
  title: "Discard",
  keep: keepFor(instanceKey),
});

// The draft's own keys, which stand on the draft wherever the user is in it.
const draftKeys = (instanceKey: string, editing: boolean): DrawnKeys<DraftMsg> => ({
  title: "On a draft",
  ...(editing ? { escape: "inner" as const } : {}),
  rows: [
    {
      id: "draft.edit",
      keys: [],
      control: Mark.at("edit"),
      decision: true,
      title: "Edit",
    },
    ...(editing ? [discardRow(instanceKey)] : []),
  ],
});

// The open editor's keys, on the editor itself, so they come before the keys a text
// box takes.
const editorKeys = (instanceKey: string, failed: boolean): DrawnKeys<DraftMsg> => ({
  title: "In a draft editor",
  rows: [
    {
      id: "draft.save",
      reach: "in an open draft editor",
      keys: ["Mod+Enter"],
      control: Mark.at("save"),
      decision: true,
      title: failed ? "Retry" : "Save",
    },
    discardRow(instanceKey),
  ],
});

// Puts the user on the draft itself, which it finds from Edit, as Leaf returns them
// there.
export const FocusDraft = Command.make("FocusDraft", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const edit = Option.getOrNull(yield* refs.lookup(Mark.at("edit")));
    if (edit) focusDestination(hostOf(edit), "return");
    return Component.noop;
  }),
);

// What the obligation was answered with: the current words, read as the body draws
// them, as a Markdown file.
function answerWords(value: unknown) {
  if (typeof value !== "string")
    throw new Error("A draft answer must be Markdown text");
  return markdownWords(value, false).trim() || "Empty";
}

export const Draft = Html.component({
  name: "Draft",
  props: DraftProps,
  model: DraftModel,
  message: DraftMessage,
  reads: {
    output: {
      owner: WidgetOutput,
      optional: true,
      // The draft's source as a Markdown file, which a quoted draft doesn't give.
      report: (model, props) => ({
        text: props.exhibit
          ? undefined
          : {
              name: `${props.id ?? ""}.md`,
              text: model.held ?? model.submitted ?? readingOf(props.state).saved,
            },
      }),
    },
  },
}).make({
  // Words the draft store holds open an editor on them as the draft first draws, so
  // the first `text` the draft holds is already theirs.
  init: ($) => {
    const held = draft(draftKeyOf($.props.id)).read()?.text ?? null;
    return {
      editing: held !== null,
      opening: 0,
      held,
      submitted: null,
      failed: false,
      typing: false,
      pointed: false,
      dressed: null,
    };
  },
  subscriptions: ({ props, model }) =>
    readingOf(props.state).saved === model.dressed ? [] : [HoldPresentation("body")],
  update: {
    Dressed: ($, { text }) =>
      $.model.dressed === text ? $ : $.evolve({ dressed: text }),
    OpenedEditor: ($, { text }) =>
      $.evolve({ editing: true, opening: $.model.opening + 1, held: text }),
    ClosedEditor: ($, { focused }) => {
      const closed = $.evolve({
        editing: false,
        held: null,
        failed: false,
        typing: false,
        pointed: false,
      });
      if (!focused) return closed;
      return closed.run(
        $.model.submitted === null
          ? HtmlCommand.focus(Mark.at("edit"), noop)
          : FocusDraft.make(),
      );
    },
    TypedInEditor: ($) => $.evolve({ typing: true, pointed: false, failed: false }),
    RestedTyping: ($, { text }) => ($.model.editing ? $.evolve({ held: text }) : $),
    KeptTools: ($) => $.evolve({ typing: false, pointed: false }),
    PointedAtTools: ($) => $.evolve({ pointed: true }),
    LeftTools: ($) => $.evolve({ pointed: false }),
    StartedSave: ($, { text, named }) =>
      $.evolve({ submitted: text, failed: false }).run(
        RecordAction.make({
          draft: draftKeyOf($.props.id),
          verb: "edit",
          detail: { value: text },
          says: `Edited ${named ?? "the draft"}`,
        }).pipe(
          Command.map((delivery) =>
            delivery === "refused"
              ? DraftMessage.RefusedSave()
              : DraftMessage.CompletedSave(),
          ),
        ),
      ),
    CompletedSave: ($) => $.evolve({ submitted: null }),
    RefusedSave: ($) => $.evolve({ submitted: null, failed: true }),
  },
  view: (h, model) => {
    const { saved, available } = readingOf(h.props.state);
    const body = h.div
      .ref(BodyRef)
      .attr("data-lf-authored", "")
      .class("lf-draft-body lf-markdown-body")
      .onMount(PaintBody({ text: saved }));
    // A quoted draft is an exhibit: the same formatted text, none of the doors: no
    // controls, box press or editing shortcuts. Quoting gates the action channel, not
    // presentation.
    if (h.props.exhibit) return h.div.class("lf-draft-face").children(body);
    const { editing, submitted, failed, typing, pointed } = model;
    const id = h.props.id ?? "";
    const draftKey = draftKeyOf(id);
    const instanceKey = `${h.props.scope ?? "page"}:${id}`;
    return h.div
      .class("lf-draft-face")
      .attr("data-lf-gen", "1")
      .attr("data-lf-copy", "Markdown")
      .attr("aria-busy", submitted !== null ? "true" : undefined)
      .onMount(Contribute({ keys: draftKeys(instanceKey, editing) }))
      .children(
        body,
        h.div
          .class("lf-draft-room")
          .onMount(
            EditDraft({
              saved,
              available,
              draft: draftKey,
              instanceKey,
              editing,
              submitted,
              failed,
              typing,
            }),
          )
          .children(
            // The open editor, which stands where the body did and reads its words as
            // the body does (`file`). Its keys stand on it, so they come before the
            // keys a text box takes (`EditDraft` fills it in and focuses it).
            editing
              ? h
                  .el("leaf-text")
                  .key(`edit-${model.opening}`)
                  .attrs(offerAttributes("leaf-text", "lf-draft-edit"))
                  .attr("data-lf-runtime", "")
                  .attr("file", "")
                  .onMount(
                    // `h.el` types its node as unknown; the keys stand on an element.
                    Contribute({
                      keys: editorKeys(instanceKey, failed),
                    }) as Mount.Issued<DraftMsg, never, unknown>,
                  )
              : null,
          ),
        // A refused save's status stands in the toolbar, before its marks, so saying it
        // moves no words either.
        h.div
          .attrs(offerAttributes("div", "lf-draft-tools lf-mark-bar"))
          .attr("data-lf-runtime", "")
          .attr("data-lf-joined", "")
          .attr("data-lf-typing", typing ? "" : undefined)
          .attr("data-lf-pointed", pointed ? "" : undefined)
          .children(
            h.span
              .attrs(offerAttributes("span", "lf-draft-status"))
              .attr("role", "status")
              .attr("hidden", failed ? undefined : "")
              .children(failed ? "Save failed. The edit is kept." : ""),
            TOOLS.map(([key, action]) =>
              actionPress(h, "mark", "", undefined, {
                action: key === "save" && failed ? "retry" : action,
              })
                .ref(Mark.at(key))
                .attr("data-lf-draft-action", key)
                .attr("hidden", (key === "edit" ? editing : !editing) ? "" : undefined)
                .attr(
                  "aria-disabled",
                  (
                    key === "edit"
                      ? editing || submitted !== null || !available
                      : !editing || (key === "save" && !available)
                  )
                    ? "true"
                    : undefined,
                )
                .attr(
                  "aria-expanded",
                  key === "edit" ? (editing ? "true" : "false") : undefined,
                ),
            ),
          ),
      );
  },
});

export default defineWidget("lf-draft", Draft, { answerWords });
