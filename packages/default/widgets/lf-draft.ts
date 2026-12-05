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
 * Copy copies the Markdown source the box shows. The toolbar takes no room, so the box
 * is the same size with its controls as without them, and opening the editor adds no
 * row of buttons under it; a refused save's status joins the toolbar. Copy keeps the
 * last seat, and Discard opens where Edit stood, so a second press on the pencil gives
 * the box back unchanged. When the toolbar shows and takes presses is draft.css's,
 * which reads two marks the toolbar wears: `data-lf-typing`, from a keystroke in the
 * editor until the pointer has rested on the toolbar (`restArming`) or focus leaves
 * the editor, and `data-lf-pointed`, while the pointer is on the toolbar meanwhile.
 * The rest stands though ⌘Z takes a Discard back: a press aimed at the words under the
 * toolbar would otherwise land on Save, which sends the agent a turn, or on Discard,
 * which closes the editor mid-sentence. Clicking the prose still opens the editor at
 * that spot. Rejected: a resting row under the prose holding only Edit, which doubled a
 * one-line box, and marks set into the box's corner, which either covered the first
 * line's last words or took room from them and changed the box's size as the editor
 * opened. The same command declarations own pointer activation, keyboard routes,
 * availability and accessible shortcut hints. The editor's own keys, Save's and
 * Escape's, show in the shared command reference (`?`). The controls take no context
 * keys, so an obligation lends them no digits; Tab reaches them, as it does every
 * native button. Comments and workflow receipts keep their own annotation layer;
 * hiding annotations cannot hide the editor's controls. The editor and its tools are
 * Leaf surfaces even inside the document, so Draw and Design modes leave them operable
 * while the saved reading remains the page's to draw on or comment on.
 *
 * The editor opens where the prose stood and in its faces: its field takes each
 * block's type and the gaps between blocks from the draft's place on the page, and
 * draws a picture as the picture, under its source once the caret reaches it
 * (`facesOf`, annotations/composing/text-field.js), so no word moves as it opens. It
 * draws each blank line typed between blocks, and saving writes each run of them as the
 * one gap the prose draws (`valueToSave`). Rejected: drawing drafts in a sent message's
 * face, which the editor already wore, since drafts would lose their document type,
 * chosen by the user.
 *
 * A draft reads as a Markdown file: a line break inside a paragraph is a space
 * (`paintMarkdown`), so a draft wrapped for a wider editor, as an agent copies a
 * passage of a hard-wrapped file, wraps to the box, and the editor joins those lines
 * as the prose does. Return in a paragraph writes a hard break, which both show as a
 * line (the user's decision). Rejected: keeping each source line break as a hard one,
 * as a message does, which drew a passage wrapped at 88 columns in a narrower box with
 * a short line after each long one.
 *
 * The editor reads as an ordinary text box: its words stand in the field until the user
 * leaves it, and the field's own undo walks them back. Two ways out throw its changes
 * away, Discard and Escape, as a message rewrite's do, and ⌘Z, which their notice
 * offers, puts them back and opens the editor on them (the draft's `discard`), so a
 * stray press on Discard loses nothing for good; every other way out saves them as Save
 * does, which submits one absolute edit through the shared send generation. A press
 * away from the draft saves (dom/press.js, `onPressAway`), so a tap elsewhere on a
 * phone keeps what was typed without finding Save first, and Android's back gesture
 * saves the same way (`keep`, close-requests.js). A stray edge swipe therefore sends
 * the agent a turn, as a stray tap does (the user's decision). Rejected: back closing
 * the editor with its words kept unsaved, a third way out whose state the closed box
 * had to show beside Edit; and saving at each pause in the typing, as a form does,
 * since every save is an edit delivered to the agent, which would read half-written
 * words. Pointer Discard returns the frame over a short native size interpolation; its
 * words and Edit focus return at once. Keyboard discarding and reduced motion are
 * instant; reopening cancels the effect. A saved edit is withdrawn with the page's undo
 * (⌘Z), and the log keeps every version for the agent. Rejected: Escape setting unsent
 * words aside for the next opening, which needed a Close button beside Discard and left
 * a closed box holding words it gave no sign of; and a Changes list that restored
 * earlier versions, which the page's undo already does.
 *
 * The draft holds its source as its `text` output (the registry's `text-document`
 * contract), named as the Markdown file it reads as, `<id>.md`, so a reading bound to
 * it, such as a diff against an earlier text, shows it as it would a file's: the saved
 * text, the words a save sends while it travels, or the open editor's unsent words once
 * typing in them rests. It is a member of the draft's element (`members`), read from the
 * Model and Leaf's reading, so the Model holds the editor's words as of its opening and of
 * each rest.
 *
 * The shared draft store holds an open editor's words, so they survive a reload, a live
 * revision that replaces this element, the element leaving the page and coming back,
 * and the tab closing, and every tab's open editor shows the same words. Another tab's
 * settlement closes its matching editor without taking focus from an unrelated place.
 * A refused save reopens the retained source with Retry, and takes the focus only from
 * this draft or from nowhere. Print keeps the saved reading and omits controls.
 *
 * How it is drawn. An Effect UI component (runtime/effect-widget.js) draws beside the
 * authored body, in the light DOM, since comments, anchoring and the version diff read
 * the body there and its editor takes its place in the box's grid. Leaf's reading of
 * the draft arrives as `state`: the saved source and whether it may be edited.
 *
 * - `PaintBody` paints the saved source into the light body (`paintMarkdown`) and holds
 *   the drawing until its code and formulas are dressed (`dressCode`).
 * - `EditDraft` owns the editor, a `leaf-text` (CodeMirror inside), on a box of its
 *   own, together with what has to reach that editor synchronously: the draft store's
 *   words, the command rows whose Save reads them, the press away and Android's back,
 *   the caret a click carries in, focus as the editor opens, and the pause after
 *   typing that moves the `text` output. It reports what the user did as messages,
 *   and its args are Leaf's reading and the Model. The editor's live words and caret
 *   live only in the editor and the store, so no redraw, new reading or revision
 *   touches them.
 * - The Model is what the toolbar and the `text` output draw: whether the editor
 *   stands, its words as of their last rest, the words of a save in flight, whether
 *   one was refused, and the typing rest above.
 * - A save is `StartedSave`, whose update records the edit with `RecordAction`
 *   (effect-widget.js) under the draft's attempt (`draft`). A refusal gives the words back to
 *   the draft, where `EditDraft` hears them and opens the editor on them again, and
 *   the update shows Retry.
 *
 * As the editor the user was in closes, the update says where they go, so a keyboard
 * user isn't dropped at the page top: back to Edit, once the toolbar draws it
 * (`HtmlCommand.focus`), or, while a save is in flight and Edit can't act, the draft
 * itself, which `FocusDraft` finds from Edit. The props are data, the draft named by
 * its id, and each Mount finds the draft from its own node.
 *
 * A new reading while the editor stands repaints the hidden body and leaves the
 * editor's words alone, so the widget holds no drawing back for it. */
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
} from "/runtime/widget-api.js";
import {
  RecordAction,
  declare,
  Members,
  defineWidget,
  widgetProps,
  type WidgetState,
} from "/runtime/effect-widget.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { actionPress, offerAttributes, offer } from "/runtime/lib/controls.js";
import { keeps } from "/runtime/lib/keeps.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { restArming } from "/runtime/lib/rest-arming.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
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

const DraftProps = Schema.Struct({
  ...widgetProps,
  // The draft's id, which names the Markdown file its `text` output holds.
  id: Schema.String,
  exhibit: Schema.Boolean,
  named: Schema.String,
  // The key of the draft that keeps the editor's unsent words (`draft`).
  draft: Schema.String,
});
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
  // The words the user saves, as the prose will read them.
  StartedSave: { text: Schema.String },
  CompletedSave: {},
  RefusedSave: {},
});

// The draft's reading as Leaf set it: its saved Markdown and whether it may be edited.
const readingOf = (state: WidgetState | undefined) => {
  const edit = state?.edit;
  if (typeof edit?.value !== "string")
    throw new Error("A draft reading must contain its Markdown text");
  return { saved: edit.value, available: edit.available };
};

const hostOf = (node: Element) => {
  const host = node.closest("lf-draft");
  if (!(host instanceof HTMLElement)) throw new Error("draft drawn outside lf-draft");
  return host;
};
const bodyOf = (host: HTMLElement) => {
  const body = host.querySelector<HTMLElement>(":scope > .lf-markdown-body");
  if (!body) throw new Error("draft needs its prepared Markdown body");
  return body;
};

// Carry a rendered caret into source; a padding press has no caret to transfer.
function caretAt(body: HTMLElement, x: number, y: number): Caret | null {
  const pos = document.caretPositionFromPoint(x, y);
  const source = body.dataset.lfSourceWords;
  if (!pos || source === undefined) return null;
  const offset = markdownSourceOffset(body, source, pos.offsetNode, pos.offset, false);
  return offset === null ? null : [offset, offset];
}

// The saved source in the light body, and its code and formulas dressed before the
// drawing counts as done (`pending-task`).
const PaintBody = Mount.make(
  "PaintBody",
  { args: { text: Schema.String } },
  (face: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, ({ text }) =>
      Effect.sync(() => {
        const host = hostOf(face);
        const body = bodyOf(host);
        keeps(body, "class", "lf-draft-body lf-markdown-body"); // NOT .lf-ui: anchoring and Δ must see this
        paintMarkdown(body, text, pageLinks);
        host.dispatchEvent(new PendingTaskEvent(dressCode(body)));
      }),
    ).pipe(Effect.as(Component.noop)),
);

// Leaf's reading, and the Model, whose drawn controls and titles the command rows name.
type EditArgs = {
  saved: string;
  available: boolean;
  named: string;
  draft: string;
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
  readonly #room: HTMLElement;
  readonly #tools: HTMLElement;
  readonly #body: HTMLElement;
  readonly #edit: ReturnType<typeof draft>;
  readonly #send: (message: typeof DraftMessage.Type) => void;
  #args: EditArgs;
  #editor: Editor | null = null;
  #cancelSize: number | null = null;
  #rests = 0;
  #returnMotion: ReturnType<typeof motion> | null = null;
  #stopPressAway: (() => void) | null = null;
  readonly #stops: (() => void)[] = [];
  #stopWatch = () => {};
  readonly #commands: NonNullable<HTMLElement["lfCommands"]>;
  // The toolbar shows again, after typing put it away, while the pointer is on it, and
  // takes presses once the pointer has rested there.
  readonly #arming: ReturnType<typeof restArming>;

  constructor(
    room: HTMLElement,
    args: EditArgs,
    send: (message: typeof DraftMessage.Type) => void,
  ) {
    this.#room = room;
    this.#args = args;
    this.#send = send;
    const host = (this.#host = hostOf(room));
    this.#body = bodyOf(host);
    const tools = room.parentElement?.querySelector<HTMLElement>(
      ":scope > .lf-draft-tools",
    );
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
    this.#commands = {
      title: "On a draft",
      rows: [
        {
          id: "draft.edit",
          keys: [],
          control: () => this.#control("edit"),
          decision: true,
          title: "Edit",
        },
        {
          id: "draft.save",
          reach: "in an open draft editor",
          keys: ["Mod+Enter"],
          control: () => this.#control("save"),
          decision: true,
          title: () => (this.#args.failed ? "Retry" : "Save"),
        },
        {
          id: "draft.cancel",
          reach: "in an open draft editor",
          keys: ["Escape"],
          control: () => this.#control("cancel"),
          decision: true,
          title: "Discard",
          keep: () => this.#save(),
        },
      ],
    };
    // Leaf stands Copy last in the toolbar (`lfBar`), so Tab from the editor reaches
    // Save first. It copies the source the box shows, the editor's while it is open.
    declare(room, {
      lfCopy: () => this.#editor?.value ?? this.#args.saved,
      lfBar: tools,
    });
    // The keys press the toolbar's marks, whose presses this class runs on the editor
    // it keeps (`#listen`), so they stand on the element as the keys of code that
    // builds its own nodes do (extending-leaf.md, "Commands and keyboard routes"), until
    // the editor's work follows from the component's messages.
    host.lfCommands = this.#commands;
    this.#sayKeys(host);
    host.dataset.lfCopy = "Markdown";
    this.#listen();
    // A recovered edit outranks the authored text: the user typed it and never got it
    // sent, so it must survive exactly as the composer's drafts do. The store holds
    // words only while an editor stands open on them, so any it holds reopen that
    // editor. They are not compared with the current text: words walking a saved edit
    // back to the authored text are an edit all the same.
    //
    // An edit coming back is not the user arriving, though, so the box does not take
    // the focus. A revision that rewrote this draft connects it again while the user
    // stands somewhere else, and news with no gesture behind it moves nobody, the same
    // reason the store's news leaves a closed box closed. On a page that has just
    // loaded, startup hands the focus to the page after this runs either way.
    const pending = this.#edit.read();
    if (pending) this.#open(pending.text, undefined, false);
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
    // runs a live mark's press, which its key makes too (`#commands`).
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
        // A keyboard activation carries no place, and the keyboard's door is the ✎. The
        // primary button only: a middle- or right-press is not the gesture this is for.
        if (event.detail === 0 || event.button !== 0 || aimedAt(event, host) !== host)
          return;
        if (!this.#args.available) return;
        event.preventDefault();
        if (this.#waitsForSave()) return;
        this.#open(undefined, caretAt(this.#body, event.clientX, event.clientY));
      },
      { signal },
    );
    // One edit, however many tabs are open on the page. An open box follows what is
    // typed in another; a closed one stays closed, because news arriving has no gesture
    // behind it and the box would open under whatever the user is doing here; it takes
    // up the words at the next opening either way (`#open` reads the store). A
    // settlement is the case that does move this tab: the words are sent or discarded,
    // so an open box holding them has nothing left to hold. So does a refusal of this
    // box's own save: its words come back to the draft while the save is in flight, and
    // the box opens on them again before the refusal's notice looks for them. A press
    // away may have taken the user on to another place, such as the next draft's
    // editor, which keeps the focus.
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
    const drew =
      args.editing !== this.#args.editing || args.failed !== this.#args.failed;
    keeps(this.#host, "aria-busy", args.submitted !== null ? "true" : null);
    this.#args = args;
    if (this.#editor) this.#editor.readOnly = !args.available;
    // The toolbar has drawn the controls and title the rows name: Leaf reads them again.
    if (drew) this.#sayKeys(this.#host);
  }

  close() {
    this.#host.lfCommands = null;
    this.#sayKeys(this.#host);
    clearTimeout(this.#rests);
    this.#returnMotion?.cancel();
    this.#stopPressAway?.();
    for (const stop of this.#stops.splice(0)) stop();
    keeps(this.#host, "aria-busy", null);
    delete this.#host.dataset.lfCopy;
  }

  #sayKeys(at: Element) {
    at.dispatchEvent(new CustomEvent("lf-commands", { bubbles: true, composed: true }));
  }

  #control(key: Tool) {
    return this.#tools.querySelector<HTMLButtonElement>(
      `[data-lf-draft-action="${key}"]`,
    );
  }

  // The toolbar stands and takes presses as it does before any typing. The update
  // keeps the Model as it is where typing never put the toolbar away.
  #keepTools() {
    this.#arming.reset();
    this.#send(DraftMessage.KeptTools());
  }

  // Whether a save is in flight, which a gesture that would open the editor waits for.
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
    const editor = offer("leaf-text", "lf-draft-edit");
    editor.dataset.lfRuntime = "";
    // It stands where the prose did, so it reads in the prose's faces.
    editor.facesOf = this.#body;
    // Words another tab's open editor holds outrank the current text: they are the
    // same unsent edit.
    const saved = this.#args.saved;
    editor.value = seed ?? this.#edit.read()?.text ?? saved;
    editor.readOnly = !this.#args.available;
    editor.setAttribute("aria-label", `Edit ${this.#args.named}`);
    editor.addEventListener("input", () => {
      this.#arming.reset();
      this.#edit.save(editor.value);
      this.#restText();
      this.#send(DraftMessage.TypedInEditor());
    });
    // The composer's bindings on the box that replaces the page's own words. Escape
    // being the innermost scope's is what keeps the runtime's own rung from running
    // behind it and closing a panel too.
    this.#editor = editor;
    this.#watch();
    editor.lfCommands = this.#commands;
    this.#room.append(editor);
    this.#send(DraftMessage.OpenedEditor({ text: editor.value }));
    this.#sayKeys(editor);
    // Its toolbar stands inside the draft, so Discard and Copy are no press away.
    this.#stopPressAway = onPressAway(
      (path) => !path.includes(this.#host),
      () => this.#save(),
    );
    // Only the pointer names a place; the Edit control and a recovered draft leave the
    // caret where focus put it, at the end of the text. The range was measured in the
    // body's text, so it names a word only in a box holding that text: a resumed edit
    // opens with different words at those offsets. A padding press carries null.
    if (at && editor.value === saved) editor.setSelectionRange(at[0], at[1]);
    if (arrive) {
      focusDestination(editor, "move");
      if (at === undefined) scrollIntoView(editor, { block: "nearest" });
    }
  }

  // The edit's watch, with the box it is written in while one stands, which a keystroke
  // in it is found by: it is made again as the box opens and closes.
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

  // Close the editor, throwing its words away where `discard` says so.
  #close(discard: boolean) {
    const editor = this.#editor;
    if (!editor) return;
    const before = this.#cancelSize;
    this.#cancelSize = null;
    // Firefox lacks calc-size(auto, size).
    const native = CSS.supports("block-size", "calc-size(auto, size)");
    const frames = (to: string) => [
      { blockSize: `${before}px`, overflow: "clip" },
      { blockSize: to, overflow: "clip" },
    ];
    // Hold the old allocation before any control repaint can read layout and clamp a
    // reader at the document foot. Native auto follows the restored body; without
    // calc-size, measure the restored body once the editor leaves while the effect still
    // holds `before` and update the target keyframe before the next paint.
    if (before !== null)
      this.#returnMotion = motion(
        this.#host,
        frames(native ? "calc-size(auto, size)" : "auto"),
        motionTime("--lf-motion-fold"),
      );
    // Words the box already says are no loss, so only changed ones are kept for ⌘Z to
    // take back.
    if (discard && editor.value === this.#args.saved) this.#edit.clear();
    else if (discard) this.#edit.discard();
    this.#stopPressAway?.();
    this.#stopPressAway = null;
    // Whether the user was in the draft, which a press away or another tab's
    // settlement leaves them outside of.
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

  // Save the editor's words, as Save, a press away and Android's back do: the update
  // records them, and the draft keeps them until the log answers.
  #save() {
    const editor = this.#editor;
    if (!editor || !this.#args.available) return;
    const { saved } = this.#args;
    // Saved as the prose reads it, with one blank line for each gap. Opening and
    // leaving a draft written with more saves nothing.
    const text = editor.value === saved ? saved : editor.valueToSave;
    if (text === saved) return this.#close(true);
    this.#send(DraftMessage.StartedSave({ text }));
    this.#close(false);
  }
}

// The editor on its own box, fed Leaf's reading and the Model, and reporting what the
// user does.
const EditDraft = Mount.makeStream(
  "EditDraft",
  {
    args: {
      saved: Schema.String,
      available: Schema.Boolean,
      named: Schema.String,
      draft: Schema.String,
      editing: Schema.Boolean,
      submitted: Schema.NullOr(Schema.String),
      failed: Schema.Boolean,
      typing: Schema.Boolean,
    },
  },
  (room: HTMLElement, args, changes) =>
    Stream.callback<typeof DraftMessage.Type>((queue) =>
      Effect.gen(function* () {
        const editing = new DraftEditing(room, args, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => editing.close()));
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => editing.show(next)),
        );
      }),
    ),
);

const TOOLS: [Tool, string][] = [
  ["edit", "edit"],
  ["save", "save"],
  ["cancel", "discard"],
];
// The toolbar's marks, `Mark.at(key)` for each `Tool`.
const Mark = Html.ref("Draft.mark", "button");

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

export const Draft = Html.component({
  name: "Draft",
  props: DraftProps,
  model: DraftModel,
  message: DraftMessage,
  reads: {
    members: {
      owner: Members,
      optional: true,
      // The draft's source as a Markdown file, which a quoted draft doesn't give.
      report: (model, props) => ({
        text: props.exhibit
          ? undefined
          : {
              name: `${props.id}.md`,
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
    held: draft($.props.draft).read()?.text ?? null,
    submitted: null,
    failed: false,
    typing: false,
    pointed: false,
  }),
  update: {
    OpenedEditor: ($, { text }) => $.evolve({ editing: true, held: text }),
    // The user goes back to Edit, or waits on the draft while Edit can't act, as a save
    // travels.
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
    // The edit goes under the draft's attempt, so a refusal gives its words back to the
    // draft, and a draft that holds no words any more, as once another tab sent them,
    // has nothing to retry.
    StartedSave: ($, { text }) =>
      $.evolve({ submitted: text, failed: false }).run(
        RecordAction.make({
          draft: $.props.draft,
          verb: "edit",
          detail: { value: text },
          says: `Edited ${$.props.named}`,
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
    const face = h.div.class("lf-draft-face").onMount(PaintBody({ text: saved }));
    // A quoted draft is an exhibit: the same formatted text, none of the doors: no
    // controls, box press or editing shortcuts. Quoting gates the action channel, not
    // presentation.
    if (h.props.exhibit) return face;
    const { editing, submitted, failed, typing, pointed } = model;
    const { named, draft } = h.props;
    return face.children(
      h.div.class("lf-draft-room").onMount(
        EditDraft({
          saved,
          available,
          named,
          draft,
          editing,
          submitted,
          failed,
          typing,
        }),
      ),
      // A refused save's status stands in the toolbar, before its marks, so saying it
      // moves no words either.
      h.div
        .attrs(offerAttributes("div", "lf-draft-tools lf-mark-bar"))
        .attr("data-lf-runtime", "")
        // Its marks join into one toolbar (controls.css, `data-lf-joined`).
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
            // A toolbar mark: its face and the symbol of the action it names.
            actionPress(h, "mark", "", undefined, {
              action: key === "save" && failed ? "retry" : action,
            })
              .ref(Mark.at(key))
              .attr("data-lf-draft-action", key)
              .attr("hidden", (key === "edit" ? editing : !editing) ? "" : undefined)
              // A mark presses only while its key would: Edit while no editor stands
              // and no save travels, Save while the draft takes edits, and either
              // only while it shows. Its key reads this (bindings.js,
              // `commandAvailable`).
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

defineWidget("lf-draft", Draft, {
  members: { text: {} },
  // The draft as the rest of the chrome names it, never by its id.
  inputs: (element, { get }) => {
    const label = nameOf(get, element);
    return {
      id: element.id,
      exhibit: element.matches("[data-lf-exhibit] *"),
      named: label ? `“${label}”` : `the ${addressableWord(element)}`,
      draft: `edit:${element.id}`,
    };
  },
  statics: {
    // What the obligation was answered with: the current words, read as the body draws
    // them, as a Markdown file.
    answerWords(value: unknown) {
      if (typeof value !== "string")
        throw new Error("A draft answer must be Markdown text");
      return markdownWords(value, false).trim() || "Empty";
    },
  },
});
