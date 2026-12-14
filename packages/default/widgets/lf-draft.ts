/* lf-draft: one Markdown source, read as prose and edited in place.
 *
 * The body record and edit log hold the complete source. The shared declared-format
 * renderer supplies safe Markdown in the light DOM, where comments and revision
 * comparison can read it. Plain mouse clicks stay in reading mode so native word
 * selection and passage commenting work unobstructed. Edit opens the source unchanged
 * (carrying any selected words in the body into the editor), ⌘-click (Ctrl-click off a
 * Mac) on non-link prose opens on `mousedown` straight at the clicked caret through the
 * shared source/visible alignment, and touch keeps plain tap-to-edit. While ⌘ (or Ctrl off a
 * Mac) is held over a hovered editable draft, its frame and Edit mark arm as a visual
 * cue. Links and selections keep their native gestures. Quoted drafts are read-only
 * exhibits.
 *
 * Editing controls belong to the box, as marks on a small toolbar in its corner —
 * inside the top-right corner and sticking while tall blocks scroll for a pointer, and
 * on the bottom border under a finger (draft.css): Edit (a pencil, whose tooltip names the ⌘-click
 * route) and Copy at rest, Save, Discard and Copy while editing. Copy copies
 * the Markdown source the box shows. Escape saves changed words, as a press away does,
 * so a stray back swipe sends a turn as a stray tap does (Max's decision). Discard has
 * no key, and ⌘Z takes a discard back (records/undo.js). An editor opened again on the
 * words it last held, as after a save, goes on with its undo history while the draft
 * stands, so ⌘Z there walks back the typing that made them.
 *
 * Single-tree Effect UI: `Draft` reads `widgetProps` (`id`, `state`, `exhibit`, `scope`),
 * publishes its `text` output via `WidgetOutput`, gives its keys from its view
 * (`withKeys`, on the open editor too, which carries their `field`), sends a mark's
 * press, by pointer or key, to the editor as the Model's `asked`, draws the saved Markdown inside
 * `<div data-lf-authored class="lf-draft-body lf-markdown-body">` as the page draws a
 * Markdown body (`markdownSource`), and owns the live CodeMirror editor (`leaf-text`)
 * inside `EditDraft`. */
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
  focusDestination,
  scrollIntoView,
  onCurrentLocation,
  onPressAway,
  pageLinks,
  readAtom,
} from "/runtime/widget-api.js";
import {
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  markdownSource,
  RecordAction,
  WidgetOutput,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { actionPress, offerAttributes, offer } from "/runtime/lib/controls.js";
import {
  CODE_BLOCK_KEYS,
  COPY_KEY,
  copyMark,
  copyRow,
  pressCopy,
} from "./copy-mark.js";
import { MAC, plainPress, watchModifier } from "/runtime/lib/keys.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { restArming } from "/runtime/lib/rest-arming.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { keepsAttributes } from "/runtime/lib/keeps.js";
import {
  markdownBodyFragment,
  markdownSourceOffset,
  markdownWords,
} from "/runtime/lib/markdown.js";

type Editor = HTMLElementTagNameMap["leaf-text"];
type Caret = [number, number];
const Tool = Schema.Literals(["edit", "save", "cancel"]);
type Tool = typeof Tool.Type;
// A press of a toolbar mark, by pointer or key, which the editor takes (`DraftEditing`):
// the mark, and how many presses the draft has had, so each is one.
// A mark's press, and whether a pointer made it, since Discard by pointer keeps the room
// the editor took while the draft folds back (`#close`).
const Asked = Schema.NullOr(
  Schema.Struct({ tool: Tool, count: Schema.Number, pointer: Schema.Boolean }),
);

// How long typing in the editor rests before the `text` output takes its words, in ms,
// the pause a file editor waits before it saves.
const PAUSE = 500;
const EDIT_MOD_HINT = MAC ? "Or ⌘-click text" : "Or Ctrl-click text";
const hasEditModifier = (event: MouseEvent | KeyboardEvent) =>
  (MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
  !event.altKey &&
  !event.shiftKey;
const canTouchTap = (event: MouseEvent) =>
  (matchMedia("(hover: none)").matches ||
    (event instanceof PointerEvent && event.pointerType === "touch")) &&
  plainPress(event);

const DraftProps = Schema.Struct(widgetProps);
const DraftModel = Schema.Struct({
  editing: Schema.Boolean,
  // The open editor's words as of its opening and its typing's last rest, which the
  // `text` output holds while it stands.
  held: Schema.NullOr(Schema.String),
  // The words a save in flight sends, which the `text` output holds meanwhile.
  submitted: Schema.NullOr(Schema.String),
  failed: Schema.Boolean,
  typing: Schema.Boolean,
  pointed: Schema.Boolean,
  armed: Schema.Boolean,
  asked: Asked,
});
const DraftMessage = UiSchema.TaggedEnum({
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
  ArmedEdit: { armed: Schema.Boolean },
  // The words the user saves, as the prose will read them, and the generation of the
  // draft that holds them (`attempt`), which the save sends.
  StartedSave: {
    text: Schema.String,
    named: Schema.optional(Schema.String),
    attempt: Schema.optional(Schema.String),
  },
  CompletedSave: {},
  PressedCopy: {},
  RefusedSave: {},
  // A press of a toolbar mark, by pointer or key.
  PressedTool: { tool: Tool, pointer: Schema.optional(Schema.Boolean) },
});
type DraftMsg = typeof DraftMessage.Type;

// The draft's reading as Leaf set it: its saved Markdown and whether it may be edited.
const readingOf = (state: WidgetState | undefined) => {
  const edit = state?.edit;
  if (typeof edit?.value !== "string")
    throw new Error("A draft reading must contain its Markdown text");
  return { saved: edit.value, available: edit.available };
};

// Carry a rendered caret into `source`, which `body` draws; a padding press has no
// caret to transfer.
function caretAt(
  body: HTMLElement,
  source: string,
  x: number,
  y: number,
): Caret | null {
  const pos = document.caretPositionFromPoint(x, y);
  if (!pos) return null;
  const offset = markdownSourceOffset(body, source, pos.offsetNode, pos.offset, false);
  return offset === null ? null : [offset, offset];
}

// Carry an active rendered selection inside `body` into offsets in `source` for Edit.
function selectionIn(body: HTMLElement, source: string): Caret | null {
  const sel = getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!body.contains(range.startContainer) || !body.contains(range.endContainer))
    return null;
  const start = markdownSourceOffset(
    body,
    source,
    range.startContainer,
    range.startOffset,
    false,
  );
  const end = markdownSourceOffset(
    body,
    source,
    range.endContainer,
    range.endOffset,
    false,
  );
  if (start === null || end === null) return null;
  return [start, end];
}

type EditArgs = {
  saved: string;
  available: boolean;
  id: string;
  editing: boolean;
  submitted: string | null;
  failed: boolean;
  typing: boolean;
  asked: typeof Asked.Type;
  // The attributes of the draft's keys, which the open editor carries (`withKeys`'
  // `field`).
  field: Readonly<Record<string, string>>;
};

/* The editor and everything that reaches it synchronously, for one draft element while
 * its root stands. It reports to the component what the user does, and reads the Model
 * from its args. */
class DraftEditing {
  readonly #host: HTMLElement;
  readonly #room: HTMLElement;
  readonly #tools: HTMLElement;
  readonly #body: HTMLElement;
  readonly #edit: ReturnType<typeof draft>;
  readonly #send: (message: DraftMsg) => void;
  #args: EditArgs;
  // The draft's one editor, kept while it is closed, so an opening on the words it last
  // held goes on with its undo history and caret, and an opening on other words starts
  // both afresh (`leaf-text`'s `value`). Its CodeMirror view waits for its first
  // opening.
  readonly #field: Editor;
  // The editor while it is open.
  #editor: Editor | null = null;
  #armed = false;
  #hover: PointerEvent | null = null;
  #stopArmKeys: (() => void) | null = null;
  #rests = 0;
  #returnMotion: ReturnType<typeof motion> | null = null;
  #stopPressAway: (() => void) | null = null;
  readonly #stops: (() => void)[] = [];
  #stopWatch = () => {};
  // The toolbar shows again, after typing put it away, while the pointer is on it, and
  // takes presses once the pointer has rested there.
  readonly #arming: ReturnType<typeof restArming>;

  constructor(
    room: HTMLElement,
    { host, body, tools }: { host: HTMLElement; body: HTMLElement; tools: HTMLElement },
    args: EditArgs,
    send: (message: DraftMsg) => void,
  ) {
    this.#room = room;
    this.#body = body;
    this.#args = args;
    this.#send = send;
    this.#host = host;
    this.#tools = tools;
    // The unsent edit. Deleting every character is an unsent edit too, so only a
    // missing record means none is pending.
    this.#edit = draft(args.id, "edit");
    this.#arming = restArming(() => this.#tools, {
      point: () => send(DraftMessage.PointedAtTools()),
      arm: () => this.#keepTools(),
      unpoint: () => send(DraftMessage.LeftTools()),
    });
    const editor = (this.#field = offer("leaf-text", "lf-draft-edit"));
    editor.dataset.lfRuntime = "";
    // The draft's keys work in the editor, ahead of the keys its text claims.
    keepsAttributes(editor, {}, args.field);
    // It stands where the body did, and reads its words as the body does.
    editor.toggleAttribute("file", true);
    editor.addEventListener("input", () => {
      this.#arming.reset();
      this.#edit.save(editor.value);
      this.#restText();
      this.#send(DraftMessage.TypedInEditor());
    });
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

  // Typing moves the output, and the words Copy takes, once it rests.
  #restText() {
    clearTimeout(this.#rests);
    this.#rests = window.setTimeout(() => this.#rested(), PAUSE);
  }

  #rested() {
    clearTimeout(this.#rests);
    this.#rests = 0;
    if (this.#editor)
      this.#send(DraftMessage.RestedTyping({ text: this.#editor.value }));
  }

  #setArmed(on: boolean) {
    const next =
      on && this.#hover !== null && aimedAt(this.#hover, this.#host) === this.#host;
    if (next === this.#armed) return;
    this.#armed = next;
    this.#send(DraftMessage.ArmedEdit({ armed: next }));
  }

  #watchArmKeys() {
    if (this.#stopArmKeys) return;
    this.#stopArmKeys = watchModifier(hasEditModifier, (on) => this.#setArmed(on));
  }

  #stopArming() {
    this.#stopArmKeys?.();
    this.#stopArmKeys = null;
    this.#hover = null;
    this.#setArmed(false);
  }

  #listen() {
    const host = this.#host;
    const controller = new AbortController();
    const { signal } = controller;
    this.#stops.push(() => controller.abort());
    // Track modifier-hold arming only while a non-touch pointer hovers this draft, so
    // resting drafts hold no global listeners and nothing writes to `body`.
    const hover = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      this.#hover = event;
      this.#watchArmKeys();
      this.#setArmed(hasEditModifier(event));
    };
    host.addEventListener("pointerenter", hover, { signal });
    host.addEventListener("pointermove", hover, { signal });
    host.addEventListener("pointerleave", () => this.#stopArming(), { signal });
    // While typing has put the toolbar away, the pointer coming onto it, which stands
    // inside the box, brings it back.
    const point = (event: PointerEvent) => {
      if (this.#editor && this.#args.typing) this.#arming.move(event);
    };
    host.addEventListener("pointermove", point, { signal });
    host.addEventListener("pointerleave", point, { signal });
    const openAt = (event: MouseEvent, allowSelected = false) => {
      if (!(event.target instanceof Element) || !this.#args.available) return;
      const aim = aimedAt(event, host);
      if (aim !== host && !(allowSelected && aim === null)) return;
      event.preventDefault();
      if (this.#waitsForSave()) return;
      this.#open(
        undefined,
        caretAt(this.#body, this.#args.saved, event.clientX, event.clientY),
      );
    };
    // Desktop ⌘-click (Ctrl-click off a Mac) opens on `mousedown` so the editor border
    // paints on press rather than waiting for release. `mousedown` never ends a drag
    // selection, so `aim === null` (an older selection in the draft) still opens at the
    // pressed caret; links and controls stay `aim !== host`. While editing, clicking the
    // draft's own frame/padding (including through a hidden typing toolbar in its
    // corner) keeps focus in the open editor.
    host.addEventListener(
      "mousedown",
      (event) => {
        if (event.button !== 0) return;
        if (this.#editor) {
          if (event.target !== host) return;
          event.preventDefault();
          if (document.activeElement !== this.#editor)
            focusDestination(this.#editor, "press");
          return;
        }
        if (hasEditModifier(event)) openAt(event, true);
      },
      { signal },
    );
    // Touch keeps plain tap-to-edit on `click` so touch-drag scrolling never opens
    // a draft; controls, links, and selections keep their own gestures (`aimedAt`).
    host.addEventListener(
      "click",
      (event) => {
        if (event.detail === 0 || event.button !== 0 || this.#editor) return;
        if (canTouchTap(event)) openAt(event);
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
    const { asked } = args;
    const pressed = asked && asked.count !== this.#args.asked?.count;
    keepsAttributes(this.#field, this.#args.field, args.field);
    this.#args = args;
    // A mark's press, which its key makes too: the view drew it live (`Draft`).
    if (pressed && asked.tool === "edit")
      this.#open(undefined, selectionIn(this.#body, args.saved) ?? undefined);
    else if (pressed && asked.tool === "save") this.#save();
    // Discard by pointer folds the draft back from the room the editor took.
    else if (pressed && asked.tool === "cancel")
      this.#close(
        true,
        asked.pointer ? this.#host.getBoundingClientRect().height : null,
      );
    if (this.#editor) this.#editor.readOnly = !args.available;
  }

  close() {
    clearTimeout(this.#rests);
    this.#returnMotion?.cancel();
    this.#stopPressAway?.();
    this.#stopArming();
    for (const stop of this.#stops.splice(0)) stop();
  }

  // The tools take presses once the user leaves the editor or rests the pointer on
  // them, by which time the typing has rested, so Copy takes every word typed.
  #keepTools() {
    this.#arming.reset();
    if (this.#rests) this.#rested();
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

  #open(seed?: string, at?: Caret | null, arrive = true) {
    this.#returnMotion?.cancel();
    this.#returnMotion = null;
    if (this.#editor) return;
    const editor = this.#field;
    const saved = this.#args.saved;
    editor.value = seed ?? this.#edit.read()?.text ?? saved;
    editor.readOnly = !this.#args.available;
    editor.setAttribute("aria-label", `Edit ${this.#named()}`);
    this.#editor = editor;
    this.#watch();
    this.#room.append(editor);
    this.#send(DraftMessage.OpenedEditor({ text: editor.value }));
    // Its toolbar stands inside the draft, so Discard and Copy are no press away.
    this.#stopPressAway = onPressAway(
      (path) => !path.includes(this.#host),
      () => this.#save(),
    );
    if (at && editor.value === saved) editor.setSelectionRange(at[0], at[1]);
    if (arrive) {
      focusDestination(editor, "move");
      // Keep the reader's scroll position when opening a draft that is already in view
      // and either taller than the window or scrolled past its top (sticky Edit).
      if (at === undefined) {
        const box = this.#host.getBoundingClientRect();
        const tall =
          this.#host.scrollHeight > this.#host.clientHeight + 1 ||
          box.height > window.innerHeight;
        const scrolledPastTop = this.#host.scrollTop > 0 || box.top < 0;
        if (
          box.bottom <= 0 ||
          box.top >= window.innerHeight ||
          (!tall && !scrolledPastTop)
        )
          scrollIntoView(editor, { block: "nearest" });
      }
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

  // `before` is the draft's height to fold back from, where the close keeps the room the
  // editor took.
  #close(discard: boolean, before: number | null = null) {
    const editor = this.#editor;
    if (!editor) return;
    const native = CSS.supports("block-size", "calc-size(auto, size)");
    // The fold clips only its block end, so nothing standing past the box's other edges
    // is cut while the draft folds.
    const clipPath = "inset(-100vmax -100vmax 0 -100vmax)";
    const frames = (to: string) => [
      { blockSize: `${before}px`, clipPath },
      { blockSize: to, clipPath },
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
    editor.remove();
    this.#editor = null;
    if (before !== null && this.#returnMotion && !native) {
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
      const after = Math.max(bodyHeight + chrome, Number.isFinite(min) ? min : 0);
      const effect = this.#returnMotion.effect;
      if (effect instanceof KeyframeEffect) effect.setKeyframes(frames(`${after}px`));
    }
    this.#watch();
    clearTimeout(this.#rests);
    this.#rests = 0;
    this.#arming.reset();
    this.#send(DraftMessage.ClosedEditor({ focused }));
  }

  #save() {
    const editor = this.#editor;
    if (!editor || !this.#args.available) return;
    const { saved } = this.#args;
    const text = editor.value;
    if (text === saved) return this.#close(true);
    const attempt = this.#edit.read()?.attempt;
    this.#send(
      DraftMessage.StartedSave({
        text,
        named: this.#named(),
        ...(attempt && { attempt }),
      }),
    );
    this.#close(false);
  }
}

const TOOLS: [Tool, string][] = [
  ["edit", "edit"],
  ["save", "save"],
  ["cancel", "discard"],
];
// The draft's own element, the toolbar, its marks (`Mark.at(key)` for each `Tool`) and
// the authored body box.
const DraftRoot = Renderer.ref<HTMLElement>("Draft.root");
const Tools = Html.ref("Draft.tools", "div");
const Mark = Html.ref("Draft.mark", "button");
const BodyRef = Html.ref("Draft.body", "div");

// The saved Markdown, drawn as the page draws a Markdown body, and built again only
// when the words change (`h.lazy`), so the draft's other redraws leave it alone.
const drawBody = (h: Html.H<DraftMsg>, saved: string) =>
  h.div
    .ref(BodyRef)
    .attr("data-lf-authored", "")
    .attr("data-lf-source-words", saved)
    .class("lf-draft-body lf-markdown-body")
    .children(
      drawSource(h, markdownSource(markdownBodyFragment(saved, pageLinks), "md")),
    );

// The editor on its own box, fed Leaf's reading and the Model, and reporting what the
// user does.
const EditDraft = Mount.makeStream(
  "EditDraft",
  {
    args: {
      saved: Schema.String,
      available: Schema.Boolean,
      id: Schema.String,
      editing: Schema.Boolean,
      submitted: Schema.NullOr(Schema.String),
      failed: Schema.Boolean,
      typing: Schema.Boolean,
      asked: Asked,
      field: Schema.Record(Schema.String, Schema.String),
    },
  },
  (room: HTMLElement, args, changes) =>
    Stream.callback<DraftMsg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const host = Option.getOrNull(yield* refs.lookup(DraftRoot));
        const body = Option.getOrNull(yield* refs.lookup(BodyRef));
        const tools = Option.getOrNull(yield* refs.lookup(Tools));
        if (!host || !body || !tools)
          throw new Error("draft needs its box, body and toolbar");
        const editing = new DraftEditing(room, { host, body, tools }, args, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => editing.close()));
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => editing.show(next)),
        );
      }),
    ),
);

// The draft's answers, as its marks: each works while the view draws its mark live. The
// keys stand on the draft and its open editor (`EditDraft`), where they come before the
// keys the editor's text claims, so they act from inside it rather than reaching the
// editor or the browser.
const live = (
  tool: Tool,
  { editing, submitted }: { editing: boolean; submitted: string | null },
  available: boolean,
) =>
  tool === "edit"
    ? !editing && submitted === null && available
    : editing && (tool === "cancel" || available);
const draftKeys = (
  model: { editing: boolean; submitted: string | null; failed: boolean },
  available: boolean,
): DrawnKeys<DraftMsg> => ({
  title: "On a draft",
  at: "host",
  rows: [
    {
      id: "draft.edit",
      decision: true,
      title: "Edit",
      when: live("edit", model, available),
      message: DraftMessage.PressedTool({ tool: "edit" }),
    },
    {
      id: "draft.save",
      keys: ["Mod+s", "Mod+Enter", "Escape"],
      decision: true,
      title: model.failed ? "Retry" : "Save",
      when: live("save", model, available),
      message: DraftMessage.PressedTool({ tool: "save" }),
    },
    {
      id: "draft.cancel",
      decision: true,
      title: "Discard",
      when: live("cancel", model, available),
      message: DraftMessage.PressedTool({ tool: "cancel" }),
    },
  ],
});
// Enter on the draft itself, where Leaf returns the user after a save, copies its
// Markdown as Copy does, under the name a code block's Enter goes by; a code block in its
// words keeps its own Enter. The open editor keeps Enter for its lines, so the row stands
// only while the draft is closed.
const copyKeys = (editing: boolean): DrawnKeys<DraftMsg> => ({
  title: CODE_BLOCK_KEYS,
  at: "host",
  rows: editing ? [] : [copyRow("Markdown", DraftMessage.PressedCopy())],
});

// Puts the user on the draft itself, as Leaf returns them there.
export const FocusDraft = Command.make("FocusDraft", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const draft = Option.getOrNull(yield* refs.lookup(DraftRoot));
    if (draft) focusDestination(draft, "return");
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
      provider: WidgetOutput,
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
  init: ($) => ({
    editing: false,
    held: draft($.props.id ?? "", "edit").read()?.text ?? null,
    submitted: null,
    failed: false,
    typing: false,
    pointed: false,
    armed: false,
    asked: null,
  }),
  update: {
    PressedTool: ($, { tool, pointer = false }) =>
      live(tool, $.model, readingOf($.props.state).available)
        ? $.evolve({
            asked: { tool, count: ($.model.asked?.count ?? 0) + 1, pointer },
          })
        : $.model,
    OpenedEditor: ($, { text }) => $.evolve({ editing: true, held: text }),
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
    ArmedEdit: ($, { armed }) => ($.model.armed === armed ? $ : $.evolve({ armed })),
    StartedSave: ($, { text, named, attempt }) =>
      $.evolve({ submitted: text, failed: false }).run(
        RecordAction.make({
          verb: "edit",
          detail: { value: text },
          says: `Edited ${named ?? "the draft"}`,
          ...(attempt && { attempt }),
        }).pipe(
          Command.map((delivery) =>
            delivery === "refused"
              ? DraftMessage.RefusedSave()
              : DraftMessage.CompletedSave(),
          ),
        ),
      ),
    CompletedSave: ($) => $.evolve({ submitted: null }),
    PressedCopy: ($) => $.run(pressCopy()),
    RefusedSave: ($) => $.evolve({ submitted: null, failed: true }),
  },
  view: (h, model) => {
    const { saved, available } = readingOf(h.props.state);
    const body = h.lazy(drawBody, saved);
    // A quoted draft is an exhibit: the same formatted text, none of the doors: no
    // controls, box press or editing shortcuts. Quoting gates the action channel, not
    // presentation.
    if (h.props.exhibit) return drawRoot(h, (root) => root.children(body));
    const { editing, submitted, failed, typing, pointed, armed, asked } = model;
    const id = h.props.id ?? "";
    return withKeys(h, draftKeys(model, available), (keys) =>
      withKeys(h, copyKeys(editing), (copying) =>
        drawRoot(h, (root) =>
          // A save in flight is the draft's own business, which it says on its element
          // as Leaf says its loading there.
          copying
            .control(
              submitted !== null ? root.attr("aria-busy", "true") : root,
              COPY_KEY,
            )
            .ref(DraftRoot)
            .attr(
              "data-lf-armed",
              armed && !editing && available && submitted === null ? "" : undefined,
            )
            .children(
              body,
              h.div.class("lf-draft-room").onMount(
                EditDraft({
                  saved,
                  available,
                  id,
                  editing,
                  submitted,
                  failed,
                  typing,
                  asked,
                  field: keys.field,
                }),
              ),
              // A refused save's status stands in the toolbar, before its marks, so saying
              // it moves no words either.
              h.div
                .ref(Tools)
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
                    actionPress(
                      h,
                      "mark",
                      "",
                      undefined,
                      {
                        key,
                        action: key === "save" && failed ? "retry" : action,
                        detail: [key === "edit" && available && EDIT_MOD_HINT],
                      },
                      (press) =>
                        keys
                          .control(press, `draft.${key}`)
                          .ref(Mark.at(key))
                          .attr("data-lf-draft-action", key)
                          // A click from the keyboard carries no pointer (`pointerId` -1).
                          .on("click", ({ pointerId }) =>
                            DraftMessage.PressedTool({
                              tool: key,
                              pointer: pointerId !== -1,
                            }),
                          )
                          .attr(
                            "hidden",
                            (key === "edit" ? editing : !editing) ? "" : undefined,
                          )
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
                  // Copy stands last, so Tab from the editor reaches Save first. It
                  // copies the words the box shows, the open editor's as of its typing's
                  // last rest, which leaving the editor settles.
                  copyMark(h, { noun: "Markdown", value: model.held ?? saved }),
                ),
            ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-draft", Draft, { answerWords });
