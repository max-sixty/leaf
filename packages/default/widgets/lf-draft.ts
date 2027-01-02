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
 * exhibits. A draft with no words in it has none to select, so it reads as the field it
 * is: it shows its `placeholder`, and a plain press or Enter on it opens the editor.
 *
 * Editing controls belong to the box, as marks on a small toolbar in its corner —
 * inside the top-right corner and sticking while tall blocks scroll for a pointer, and
 * on the bottom border under a finger (draft.css): Edit (a pencil, whose tooltip names the ⌘-click
 * route) and Copy at rest, Save, Discard and Copy while editing. Copy copies
 * the Markdown source the box shows. Escape saves changed words, as a press away does,
 * so a stray back swipe sends a turn as a stray tap does (Max's decision). The tick over
 * an iPhone's keyboard is a press away too. Both save words the user typed on this visit
 * (`wrote`). Of words kept from an earlier one, a press away saves those in the window
 * where the draft hasn't changed since they were typed, by the agent or another window,
 * and Escape those that clash with no such change (`joined`). Otherwise, and after a
 * refused save, a press away leaves the editor open and Escape closes it, keeping the
 * words for Edit and Resume writing. Words an undo took back wait for Resume writing, and
 * Edit opens on what the draft shows; once resumed they are kept words too, so Escape or a
 * press away saves them again, which ⌘Z takes back. Saving changed
 * words shows a brief green Save symbol (`SAVED_MS`) in the corner — alone when the toolbar
 * is hidden, and inside `.lf-draft-tools` beside Edit and Copy while the toolbar shows
 * (Max's decision). ⌘Z takes a discard back (records/undo.js). An
 * editor opened again on the words the last one closed on, as after a save, goes on with
 * its undo history, so ⌘Z there walks back the typing that made them.
 *
 * Rejected simpler alternatives (maintainer decision):
 * - Dropping the ⌘-hover armed ring (`data-lf-armed`, ~45 LOC) was rejected: CSS lacks a
 *   `:modifier` pseudo-class and macOS swallows `keyup` on ⌘-Tab, so 4 hover-scoped
 *   document/window subscriptions (`keydown`, `keyup`, `blur`, `visibilitychange`) are
 *   required until CSS exposes modifier state.
 * - Dropping toolbar rest-arming (`lib/hover-dwell.js`) or the pointer Discard height
 *   fold (~25 LOC) was rejected: the sticky toolbar sits inside line 1's corner, so the
 *   dwell keeps a press made as the pointer starts to move from hitting Discard. Revisit
 *   rest-arming only if the toolbar moves outside the text box. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  HtmlSubscription,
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
import { diff3Merge, diffPatch } from "/vendor/array-diff.esm.js";
import {
  aimedAt,
  backgroundFlash,
  nameOf,
  motion,
  scrollerFor,
  onPress,
  onPressAway,
  sourceById,
  Announce,
  type WidgetComponent,
  Draft as LeafDraft,
  type RenderedKeys,
  renderHost,
  renderSource,
  Focus,
  Leaf,
  markdownSource,
  scrollIntoView,
  type SourceElement,
  type SourceNode,
  widgetContract,
  withKeys,
} from "/runtime/leaf.js";
import type { LfDraft } from "../registry.js";
import { listenEvents, registered } from "/runtime/lib/effect-helpers.js";
import { buttonView, controlAttributes } from "/runtime/lib/controls.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  CODE_BLOCK_KEYS,
  COPY_KEY,
  copyMark,
  copyRow,
  pressCopy,
} from "./copy-mark.js";
import { MAC, plainPress } from "/runtime/lib/keys.js";
import { addressableWord } from "/runtime/lib/element-label.js";
import { inlineText } from "/runtime/lib/inline.js";
import { hoverDwell } from "/runtime/lib/hover-dwell.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { markdownBodyFragment, markdownSourceOffset } from "/runtime/lib/markdown.js";

type Editor = HTMLElementTagNameMap["leaf-text"];
// An editor's words, caret and undo history as data another editor takes up (`held`,
// `adopt`), kept locally inside `HostDraft`.
type History = Editor["held"];
const Caret = Schema.Tuple([Schema.Number, Schema.Number]);
type Caret = typeof Caret.Type;
const Tool = Schema.Literals(["edit", "save", "cancel"]);
type Tool = typeof Tool.Type;

// How long typing in the editor rests before the `text` output takes its words, in ms,
// the pause a file editor waits before it saves.
const PAUSE = 500;
// How long the corner Save symbol shows after a changed edit exits, in ms.
const SAVED_MS = 1200;
const EDIT_MOD_HINT = MAC ? "Or ⌘-click text" : "Or Ctrl-click text";
const hasEditModifier = (event: {
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}) =>
  (MAC ? !!event.metaKey && !event.ctrlKey : !!event.ctrlKey && !event.metaKey) &&
  !event.altKey &&
  !event.shiftKey;
const isBlank = (words: string) => !words.trim();
const byTouch = (event: MouseEvent) =>
  matchMedia("(hover: none)").matches ||
  (event instanceof PointerEvent && event.pointerType === "touch");

const DraftSnapshot = Schema.Struct({
  attempt: Schema.String,
  text: Schema.String,
  payload: Schema.optional(Schema.Any),
});
const { props: draftWidgetProps, RecordAction } = widgetContract<LfDraft>();
const DraftProps = Schema.Struct({
  ...draftWidgetProps,
  draft: Schema.optional(Schema.NullOr(DraftSnapshot)),
});
const DrawnWords = Schema.Struct({
  saved: Schema.String,
  nodes: Schema.declare((value): value is readonly SourceNode[] =>
    Array.isArray(value),
  ),
});
// What an edit began from, kept beside its words until they are sent: the saved words
// then (`over`), and the agent's changes that those left out (`unmerged`).
const Unmerged = Schema.Array(
  Schema.Struct({ was: Schema.String, now: Schema.String }),
);
const Began = Schema.Struct({
  over: Schema.String,
  unmerged: Schema.optional(Unmerged),
});
type Began = typeof Began.Type;
const decodeBegan = Schema.decodeUnknownOption(Began);
const beganFrom = (payload: unknown, fallback: Began): Began =>
  Option.getOrElse(decodeBegan(payload), () => fallback);
const Words = { text: Schema.String, began: Began };
const DraftModel = Schema.Struct({
  // The saved Markdown and its reading as Source, continued from the one before, so a
  // change to the words keeps the blocks it leaves (`markdownSource`).
  drawn: DrawnWords,
  // The editor stands while the draft edits; `text` holds the words the Model owns
  // while it stands.
  editing: Schema.Boolean,
  text: Schema.NullOr(Schema.String),
  began: Began,
  // The unsaved words the user last typed on this visit, or null, so leaving the editor on
  // them saves. A discard they take back is still theirs to save.
  wrote: Schema.NullOr(Schema.String),
  // The words the editor opened on, which it takes as it stands. From then on it holds
  // its own words, and the Model follows them (`TypedInEditor`). A Model hears an input
  // after it happens, so drawing the editor from `text` would load a step's older words
  // into it when the next input came first, as Firefox's composition over a selection
  // sends two, and wipe its undo history.
  opened: Schema.NullOr(Schema.String),
  // The open editor's words as of its opening and its typing's last rest, which the
  // `text` output holds while it stands.
  held: Schema.NullOr(Schema.String),
  // The words a save in flight sends, which the `text` output holds meanwhile.
  submitted: Schema.NullOr(Schema.String),
  failed: Schema.Boolean,
  // Brief confirmation after a changed edit exits; cleared by `ClearSaved`, refusal, or reopen.
  confirming: Schema.Boolean,
  typing: Schema.Boolean,
  // A pointer that isn't a finger over the draft's prose (`hovering`), and the edit
  // modifier held with it (`armed`), which promises ⌘-click's direct entry.
  hovering: Schema.Boolean,
  armed: Schema.Boolean,
  // The height the draft folds back from as its editor closes, the room the editor
  // took, where a discard by pointer asked for the fold.
  fold: Schema.NullOr(Schema.Number),
});
// Where a draft stood as its editor closed: its top in the window, and how far its
// scroller had scrolled.
const Stood = Schema.Struct({ top: Schema.Number, scrolled: Schema.Number });
const DraftMessage = UiSchema.TaggedEnum({
  // A press that opens the editor, with the caret it carries, or none.
  AskedToOpen: { at: Schema.NullOr(Caret), arrive: Schema.Boolean },
  // Words the draft store gave back while a save was in flight, which the editor opens
  // on again.
  ReturnedEdit: { ...Words, arrive: Schema.Boolean },
  // The editor closed: whether the user was in the draft, the height its room folds
  // back from, where a press of Discard asked for the fold, where it stood, where the
  // draft keeps the words it shows (`KeepStill`), and whether to clear or discard its
  // stored draft.
  ClosedEditor: {
    focused: Schema.Boolean,
    fold: Schema.NullOr(Schema.Number),
    stood: Schema.NullOr(Stood),
    clear: Schema.Literals(["clear", "discard"]),
  },
  // The draft store's edit went, as another tab's save or an undo takes it, while the
  // user wasn't in the editor.
  ClearedEdit: { focused: Schema.Boolean },
  // Another tab's words for the open editor.
  ChangedElsewhere: Words,
  TypedInEditor: { text: Schema.String },
  // Typing in the editor has rested, so the `text` output takes its words.
  RestedTyping: {},
  KeptTools: {},
  LeftEditor: {},
  HoveredProse: { on: Schema.Boolean, held: Schema.Boolean },
  HeldModifier: { held: Schema.Boolean },
  // A press on the draft's frame while it edits, which keeps the user in the editor.
  PressedFrame: {},
  // The draft's saved words are others than it drew.
  ChangedWords: {},
  // Leaving the draft while it edits: a press away from it, or Escape where it
  // doesn't save.
  PressedAway: {},
  PressedEscape: {},
  // The words the save sends and the generation of the draft they come from
  // (`attempt`); whether the user was in the draft; where it stood, as above.
  StartedSave: {
    text: Schema.String,
    // What the agent changed that the save leaves out, which it tells the agent.
    unmerged: Unmerged,
    attempt: Schema.String,
    focused: Schema.Boolean,
    stood: Schema.NullOr(Stood),
  },
  CompletedSave: {},
  ClearedSaved: {},
  PressedCopy: {},
  RefusedSave: {},
  // A press of a toolbar mark, by pointer or key.
  PressedTool: { tool: Tool, pointer: Schema.optional(Schema.Boolean) },
});
type DraftMsg = typeof DraftMessage.Type;

// The draft's reading as Leaf set it: its saved Markdown and whether it may be edited.
const readingOf = (state: (typeof DraftProps.Type)["state"]) => {
  const edit = state?.edit;
  if (!edit) throw new Error("A draft reading must contain its Markdown text");
  const unmerged = edit.detail.unmerged;
  // What an edit begun now begins from.
  const fresh: Began = { over: edit.value, ...(unmerged && { unmerged }) };
  return { saved: edit.value, available: edit.available, fresh };
};

// Carry a rendered caret into `source`, which `body` draws; a padding press has no
// caret to transfer.
function caretAt(
  body: HTMLElement,
  source: string,
  x: number,
  y: number,
): Caret | null {
  const pos = document.caretPositionFromPoint?.(x, y);
  if (!pos) return null;
  const offset = markdownSourceOffset(body, source, pos.offsetNode, pos.offset);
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
  );
  const end = markdownSourceOffset(body, source, range.endContainer, range.endOffset);
  if (start === null || end === null) return null;
  return [start, end];
}

// The line the user is reading, just over where a phone's keyboard comes up, while the
// draft isn't whole in view. A browser brings the caret into view, so one at the draft's
// end would take them there, and Safari on an iPhone brings one higher in the window down
// to the keyboard, which covers the words below it.
function lineInView(body: HTMLElement, source: string): Caret | null {
  const { left, top, bottom } = body.getBoundingClientRect();
  if (top >= 0 && bottom <= innerHeight) return null;
  return caretAt(body, source, left + 1, Math.max(top + 1, innerHeight * 0.45));
}

// The draft's name as Leaf says it, in quotes, else its kind, which the editor's label
// and a save's words carry.
const nameKeyOf = (props: typeof DraftProps.Type) => ({
  id: props.id ?? "",
  scope: props.scope ?? "",
});
export const DraftName = UiAtom.family(
  Atom.family((key: { id: string; scope: string }) =>
    Atom.make((get) => {
      const source = key.id
        ? (sourceById(get, key.id, key.scope || undefined) as SourceElement | undefined)
        : undefined;
      const label = source ? inlineText(nameOf(get, source)) : "";
      return label ? `“${label}”` : `the ${addressableWord(source) || "draft"}`;
    }),
  ),
  { name: "Draft.name" },
);

const TOOLS: [Tool, string][] = [
  ["edit", "edit"],
  ["save", "save"],
  ["cancel", "discard"],
];
// The nodes the draft's Commands look up: its own element, the saved words' body, and
// the open editor.
export const DraftRoot = Renderer.ref<HTMLElement>("Draft.root");
const BodyRef = Html.ref("Draft.body", "div");
const EditorRef = Renderer.ref<Editor>("Draft.editor");

// Leaf's text field, which takes its words and whether it takes typing as properties.
// The view writes the Model's words on every draw, and the field ignores words equal
// to its own, so typing keeps its caret and history.
const TextField = Html.customElement({
  tag: "leaf-text",
  properties: { value: Schema.String, readOnly: Schema.Boolean },
});

// Source's keys start from the draft's id, so a code block's Copy finds this draft's
// block and no other draft's (readings/block-attributes.js, `blockAnchor`).
const drawnWords = (
  saved: string,
  from: string | readonly SourceNode[],
): typeof DrawnWords.Type => ({
  saved,
  nodes: markdownSource(saved, from),
});
// The saved Markdown, drawn as the page draws a Markdown body, and built again only
// when the words change (`h.lazy`), so the draft's other redraws leave it alone.
const drawBody = (h: Html.H<DraftMsg>, { saved, nodes }: typeof DrawnWords.Type) =>
  h.div
    .key("body")
    .ref(BodyRef)
    .attr("data-lf-authored", "")
    .attr("data-lf-source-words", saved)
    .class("lf-draft-body lf-markdown-body")
    .children(renderSource(h, nodes));

// The draft's own element: one cohesive host Mount owning its DOM listeners, draft-store
// watch, local editor undo history, and pointer-discard fold.
// - At rest, ⌘-click (Ctrl-click off a Mac) on prose or the frame opens on `mousedown`
//   (carrying the pressed prose caret where on prose), a touch tap, or any plain press on
//   a draft with no words, opens on `click`, and
//   hovering prose with the modifier arms Edit; links, controls and selections keep
//   their own gestures (`aimedAt`).
// - While editing, a press on the frame keeps focus in the editor, and the editor's
//   `input` events save its words to the draft store and report them. The tick over an
//   iPhone's keyboard sends no press, only the editor's focus going nowhere, which a
//   press on the draft's own marks also does. Where focus went is read a task later, as
//   Firefox names a frame that took it only then. An editor the page hid, as Back to
//   another tab or a closed fold does, loses focus the same way, and keeps its words
//   for Resume writing rather than save them.
// - `LeafDraft.register` keeps the Resume-writing target on `<lf-draft>` while
//   `AttachDraftEditor` registers the open `<leaf-text>`, saves each edit synchronously,
//   and mirrors external changes (`ClearedEdit` / `ChangedElsewhere`).
// - Closing the editor snapshots `editor.held` into Mount-local `history`; reopening on
//   the same words adopts that history (`beforeCommit`, before `ArriveInEditor` places
//   any caret), while opening on other words starts afresh.
// - A discard by pointer folds the draft back from its height with the editor (`fold`)
//   to its height without it, measured as that draw commits (`beforeCommit`).
// - Typing hides the toolbar, and `hoverDwell` brings it back a moment after the pointer
//   next moves over the draft, so a press where the pointer already stood, as over the
//   mark that opened the editor, reaches the words.
const HostDraft = Mount.makeStream(
  "HostDraft",
  {
    args: {
      id: Schema.String,
      fresh: Began,
      available: Schema.Boolean,
      editing: Schema.Boolean,
      typing: Schema.Boolean,
      submitted: Schema.NullOr(Schema.String),
      fold: DraftModel.fields.fold,
      draft: Schema.NullOr(DraftSnapshot),
    },
    beforeCommit: true,
  },
  (host: HTMLElement, initial, changes) =>
    Stream.callback<DraftMsg>((queue) =>
      Effect.gen(function* () {
        const send = (message: DraftMsg) => Queue.offerUnsafe(queue, message);
        let args = initial;
        let editor: Editor | null = null;
        let history: History | null = null;
        let folding: Animation | null = null;
        const signal = yield* Effect.abortSignal;
        const bodyOf = () => host.querySelector<HTMLElement>(":scope > .lf-draft-body");
        const arming = hoverDwell(() => host, {
          arm: () => send(DraftMessage.KeptTools()),
        });
        const open = (at: Caret | null, arrive: boolean) =>
          send(DraftMessage.AskedToOpen({ at, arrive }));
        const openAt = (
          event: MouseEvent,
          body: HTMLElement | null,
          allowSelected: boolean,
        ) => {
          if (!args.available) return;
          if (body) {
            const aim = aimedAt(event, body);
            if (aim !== body && !(allowSelected && aim === null)) return;
          }
          event.preventDefault();
          const { clientX, clientY } = event;
          open(body && caretAt(body, args.fresh.over, clientX, clientY), true);
        };
        host.addEventListener(
          "mousedown",
          (event) => {
            if (event.button !== 0) return;
            if (event.target === host) {
              if (args.editing) {
                event.preventDefault();
                send(DraftMessage.PressedFrame());
              } else if (hasEditModifier(event)) openAt(event, null, false);
              return;
            }
            if (args.editing || !hasEditModifier(event)) return;
            const body = bodyOf();
            if (body && event.target instanceof Node && body.contains(event.target))
              openAt(event, body, true);
          },
          { signal },
        );
        host.addEventListener(
          "click",
          (event) => {
            if (
              event.detail === 0 ||
              args.editing ||
              !plainPress(event) ||
              !(byTouch(event) || isBlank(args.fresh.over))
            )
              return;
            if (event.target === host) {
              openAt(event, null, false);
              return;
            }
            const body = bodyOf();
            if (body && event.target instanceof Node && body.contains(event.target))
              openAt(event, body, false);
          },
          { signal },
        );
        // A selection the user makes on the prose, as a double-click does, leaves it to
        // the selection's gestures, as ⌘C to copy, so the pointer's release judges
        // the aim again.
        const hover = (event: MouseEvent) => {
          if (args.editing) {
            if (args.typing && event instanceof PointerEvent) arming.move(event);
            return;
          }
          const body = bodyOf();
          const on =
            event.type !== "pointerleave" &&
            (!(event instanceof PointerEvent) || event.pointerType !== "touch") &&
            body !== null &&
            event.target instanceof Node &&
            body.contains(event.target) &&
            aimedAt(event, body) === body;
          send(DraftMessage.HoveredProse({ on, held: on && hasEditModifier(event) }));
        };
        for (const type of [
          "pointermove",
          "pointerleave",
          "mouseup",
          "dblclick",
        ] as const)
          host.addEventListener(type, hover, { signal });
        host.addEventListener("input", () => arming.reset(), { signal });
        let pressed = false;
        const stopPresses = onPress(() => {
          pressed = true;
          return () => () => {
            pressed = false;
          };
        });
        host.addEventListener(
          "focusout",
          (event) => {
            const left = editor;
            if (pressed || event.relatedTarget || !left || event.target !== left)
              return;
            setTimeout(() => {
              if (
                host.isConnected &&
                left.checkVisibility() &&
                document.hasFocus() &&
                document.activeElement === document.body
              )
                send(DraftMessage.PressedAway());
            });
          },
          { signal },
        );
        yield* LeafDraft.register(
          { id: initial.id, verb: "edit" },
          {
            resume: () =>
              args.available
                ? { where: host, input: () => editor, open: () => open(null, false) }
                : null,
          },
        );
        // The fold clips only its block end, so nothing standing past the box's other
        // edges is cut while the draft folds.
        const fold = (from: number) => {
          const clipPath = "inset(-100vmax -100vmax 0 -100vmax)";
          const to = host.getBoundingClientRect().height;
          folding = motion(
            host,
            [
              { blockSize: `${from}px`, clipPath },
              { blockSize: `${to}px`, clipPath },
            ],
            motionTime("--lf-motion-fold"),
          );
        };
        // A save takes in what a version changed since the edit began, which the user
        // hasn't seen, so the blocks of `now` that their own words don't hold take the
        // tint a version's changes do.
        const tintBeside = (own: string, now: string) => {
          const typed = [...markdownBodyFragment(own).children];
          [...markdownBodyFragment(now).children].forEach((block, at) => {
            const drawn = bodyOf()?.children[at];
            if (drawn && !typed.some((one) => one.isEqualNode(block)))
              backgroundFlash(drawn);
          });
        };
        const follow = (next: typeof initial) => {
          const was = args;
          args = next;
          if (!next.typing) arming.reset();
          if (next.editing) {
            folding?.cancel();
            folding = null;
            const nextEditor = host.querySelector<Editor>(":scope > leaf-text");
            if (nextEditor && nextEditor !== editor) {
              if (history?.text === nextEditor.value) nextEditor.adopt(history);
              history = null;
              editor = nextEditor;
            }
          } else {
            if (editor) {
              history = editor.held;
              editor = null;
            }
            if (was.editing && next.fold !== null) fold(next.fold);
            const { over: saved } = next.fresh;
            if (saved !== was.fresh.over && saved === next.submitted && history)
              tintBeside(history.text, saved);
            // A save in flight returned words (refusal or another tab) while closed.
            if (next.draft && !was.draft && was.submitted !== null) {
              const here = document.activeElement;
              const arrive = !here || here === document.body || host.contains(here);
              send(
                DraftMessage.ReturnedEdit({
                  text: next.draft.text,
                  began: beganFrom(next.draft.payload, next.fresh),
                  arrive,
                }),
              );
            }
          }
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stopPresses();
            arming.reset();
            folding?.cancel();
          }),
        );
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => follow(next)));
      }),
    ),
);

// The open editor's draft binding: registers `<leaf-text>` as the draft's live input,
// saves each edit synchronously to `LeafDraft` as the editor changes (rather than in a
// Command the update runs later, whose words the editor may have moved past), and
// follows external clears or edits from another tab.
const AttachDraftEditor = Mount.makeStream(
  "AttachDraftEditor",
  { args: { id: Schema.String, began: Began } },
  (editor: Editor, initial, changes) =>
    Stream.callback<DraftMsg, never, AtomRegistry.AtomRegistry>((queue) =>
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const send = (message: DraftMsg) => Queue.offerUnsafe(queue, message);
        const signal = yield* Effect.abortSignal;
        let began = initial.began;
        const key = { id: initial.id, verb: "edit" };
        const atom = LeafDraft.family(key);
        yield* LeafDraft.register(key, { input: editor });
        editor.addEventListener(
          "input",
          () => {
            const text = editor.value;
            if (registry.get(atom)?.text !== text)
              registry.set(atom, { text, payload: began });
            send(DraftMessage.TypedInEditor({ text }));
          },
          { signal },
        );
        yield* registered(() =>
          registry.subscribe(atom, (reading) => {
            if (reading === null) {
              // The user may be typing here yet.
              const focused = document.activeElement === editor;
              if (!focused || !document.hasFocus())
                send(DraftMessage.ClearedEdit({ focused }));
              return;
            }
            const nextBegan = beganFrom(reading.payload, began);
            // The editor's own words, as its saves above give back, are no news;
            // another tab's go into the editor, which the Model then follows.
            if (reading.text !== editor.value || nextBegan.over !== began.over) {
              editor.value = reading.text;
              send(
                DraftMessage.ChangedElsewhere({
                  text: reading.text,
                  began: nextBegan,
                }),
              );
            }
          }),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            began = next.began;
          }),
        );
      }),
    ),
);

// Waits for typing in the editor to rest before the `text` output takes its words.
// Each keystroke switches to a fresh timer (`mode: "switch"`); a late rest after leaving
// or closing the editor is ignored (`RestedTyping`).
export const RestTyping = Command.make("RestDraftTyping", { mode: "switch" }, () =>
  Effect.sleep(PAUSE).pipe(Effect.as(DraftMessage.RestedTyping())),
);
// Clears the post-save corner symbol after `SAVED_MS`; a newer save restarts the timer.
export const ClearSaved = Command.make("ClearDraftSaved", { mode: "switch" }, () =>
  Effect.sleep(SAVED_MS).pipe(Effect.as(DraftMessage.ClearedSaved())),
);

const paragraphs = (text: string) => text.split(/(\n\s*\n)/);

/** What a save of `own`, written from `was`, holds where the draft now reads `now`: the
 *  paragraphs each side changed, whole. Where both changed one place, or places that
 *  touch, `text` is `own` exactly, and `unmerged` lists every change that `now` made. */
export function joined(was: string, own: string, now: string) {
  const [base, mine, theirs] = [paragraphs(was), paragraphs(own), paragraphs(now)];
  // A change both made alike is a clash too: each may have moved its sentence to a
  // different paragraph, and the join would hold it twice.
  const parts = diff3Merge(mine, base, theirs, { excludeFalseConflicts: false });
  // So is a paragraph both added, or both took a copy of out, in two places.
  const gained = (side: string[], part: string) => {
    const times = (text: string[]) => text.filter((other) => other === part).length;
    return times(side) - times(base);
  };
  const astray = (part: string) => gained(mine, part) * gained(theirs, part) > 0;
  if (parts.every(({ ok }) => ok) && !mine.some((part) => part.trim() && astray(part)))
    return { text: parts.flatMap(({ ok }) => ok ?? []).join(""), unmerged: [] };
  // One the user made as well is listed: they may have moved the words that the agent
  // took out.
  const unmerged = diffPatch(base, theirs).map(({ buffer1, buffer2 }) => ({
    was: buffer1.chunk.join(""),
    now: buffer2.chunk.join(""),
  }));
  return { text: own, unmerged };
}

// The open box, and what Save sends from it: the words it shows (`own`), joined with what
// changed in the saved words since those the edit began from. `unmerged` lists once each
// of the agent's changes left out now, by the saved words, or by those the edit began from.
const BOX = { id: Schema.String, fresh: Began, began: Began };
const readBox = (fresh: Began, began: Began) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const host = Option.getOrNull(yield* refs.lookup(DraftRoot));
    const saved = fresh.over;
    const own = Option.getOrNull(yield* refs.lookup(EditorRef))?.value ?? saved;
    const save = joined(began.over, own, saved);
    const left = [fresh, began, save].flatMap(({ unmerged = [] }) => unmerged);
    return {
      host,
      own,
      saved,
      focused: Boolean(host?.contains(document.activeElement)),
      stood:
        host && save.text === own
          ? {
              top: host.getBoundingClientRect().top,
              scrolled: scrollerFor(host).scrollTop,
            }
          : null,
      text: save.text,
      unmerged: [...new Map(left.map((one) => [JSON.stringify(one), one])).values()],
    };
  });

const inWindow = (node: Element) => {
  const { top, right, bottom, left } = node.getBoundingClientRect();
  const across = right > 0 && left < innerWidth;
  return node.checkVisibility() && across && bottom > 0 && top < innerHeight;
};

// Saves the open editor's words: words left as they were close it, keeping nothing. A
// press away from words kept from an earlier visit (`kept`) may leave it open on them (the
// header). Where another device cleared or overwrote the draft while this editor stood
// open, the words are saved back so the action carries their active `attempt`.
class SaveEdit extends Command.Service<SaveEdit>()("SaveDraftEdit", {
  args: { ...BOX, kept: Schema.Boolean },
  success: Schema.Union([DraftMessage, Component.Noop]),
}) {}
const SaveEditLayer = SaveEdit.toLayer(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    return ({ id, fresh, began, kept }) =>
      Effect.gen(function* () {
        const { host, own, saved, text, ...box } = yield* readBox(fresh, began);
        if (text === saved) {
          const { focused, stood } = box;
          return DraftMessage.ClosedEditor({
            focused,
            fold: null,
            stood,
            clear: "clear",
          });
        }
        if (kept && !(host && inWindow(host) && began.over === saved))
          return Component.noop;
        const atom = LeafDraft.family({ id, verb: "edit" });
        if (registry.get(atom)?.text !== own)
          registry.set(atom, { text: own, payload: began });
        return DraftMessage.StartedSave({
          ...box,
          text,
          attempt: registry.get(atom)!.attempt,
        });
      });
  }),
);

// Discards the open editor's words, which ⌘Z takes back, or clears them where they
// were the saved ones. Discard by pointer folds the draft back from its height with
// the editor (`fold`).
const DiscardEdit = Command.make(
  "DiscardDraftEdit",
  { args: { ...BOX, pointer: Schema.Boolean } },
  ({ fresh, began, pointer }) =>
    Effect.gen(function* () {
      const { host, saved, text, focused } = yield* readBox(fresh, began);
      const fold = pointer && host ? host.getBoundingClientRect().height : null;
      return DraftMessage.ClosedEditor({
        focused,
        fold,
        stood: null,
        clear: text === saved ? "clear" : "discard",
      });
    }),
);

// Edit carries the words the user selected in the body into the editor, or else a line
// of a long draft the user is reading.
const OpenEdit = Command.make("OpenDraftEdit", { args: BOX }, ({ fresh }) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const body = Option.getOrNull(yield* refs.lookup(BodyRef));
    const at = body && (selectionIn(body, fresh.over) ?? lineInView(body, fresh.over));
    return DraftMessage.AskedToOpen({ at, arrive: true });
  }),
);

// Places the caret and brings the user into the editor the view has just drawn (after
// `HostDraft` has adopted any matching local history in `beforeCommit`): its caret at
// `at`, where the opening carried one, focus there, and, where it carried none, the
// editor into view, unless the draft already stands in view and is taller than the
// window or scrolled past its top (sticky Edit), where the reader's scroll position
// stays.
const ArriveInEditor = Command.make(
  "ArriveInDraftEditor",
  {
    args: {
      at: Schema.NullOr(Caret),
      arrive: Schema.Boolean,
    },
  },
  ({ at, arrive }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const editor = Option.getOrNull(yield* refs.lookup(EditorRef));
      const host = Option.getOrNull(yield* refs.lookup(DraftRoot));
      if (!editor || !host) return Component.noop;
      if (at) editor.setSelectionRange(at[0], at[1]);
      if (!arrive) return Component.noop;
      Focus.to(editor, "move");
      if (at) return Component.noop;
      const box = host.getBoundingClientRect();
      const tall =
        host.scrollHeight > host.clientHeight + 1 || box.height > window.innerHeight;
      const pastTop = host.scrollTop > 0 || box.top < 0;
      if (box.bottom <= 0 || box.top >= window.innerHeight || (!tall && !pastTop))
        scrollIntoView(editor, { block: "nearest" });
      return Component.noop;
    }),
);

// Focus leaving the editor gives the toolbar back, unless the window lost it, as a
// switch to another tab does: the editor stays the document's active element there,
// and the user in it.
const LeaveEditor = Command.make("LeaveDraftEditor", {}, () =>
  Effect.sync(() => (document.hasFocus() ? DraftMessage.KeptTools() : Component.noop)),
);

// A save in flight keeps the editor shut until Leaf answers.
const sayWaitForSave = Announce.make({
  words: "Wait for the current edit to finish saving",
  shown: true,
});

// Whether a key event's modifiers are the ones that edit a draft at a press.
const editModifierHeld = (key: Html.KeyPayload) =>
  hasEditModifier({
    metaKey: key.meta,
    ctrlKey: key.ctrl,
    altKey: key.alt,
    shiftKey: key.shift,
  });

// What the draft hears beyond its own nodes: while it edits, a press away from it
// leaves it, judged by whether its own element, by its id, stands on the press's path.
// While a pointer rests over its prose, the modifier's keys arm or disarm Edit, heard
// before any field keeps its keys to itself, as Leaf's text field does, and the window
// losing focus or the page going out of sight, as ⌘-Tab away does, disarms it.
const draftSubscriptions = (
  { editing, hovering }: typeof DraftModel.Type,
  id: string,
) => [
  editing &&
    Subscription.make("Draft.away", id, (draftId) =>
      listenEvents<DraftMsg>((send) =>
        onPressAway(
          (path) =>
            !path.some(
              (node) =>
                node instanceof Element &&
                node.localName === "lf-draft" &&
                node.id === draftId,
            ),
          () => send(DraftMessage.PressedAway()),
        ),
      ),
    ),
  hovering &&
    HtmlSubscription.onDocument(
      "keydown",
      (key) => DraftMessage.HeldModifier({ held: editModifierHeld(key) }),
      { capture: true },
    ),
  hovering &&
    HtmlSubscription.onDocument(
      "keyup",
      (key) => DraftMessage.HeldModifier({ held: editModifierHeld(key) }),
      { capture: true },
    ),
  hovering &&
    HtmlSubscription.onWindow("blur", DraftMessage.HeldModifier({ held: false })),
  hovering &&
    HtmlSubscription.onVisibility((visible) =>
      visible ? undefined : DraftMessage.HeldModifier({ held: false }),
    ),
];

// The draft's keys stand on it and its open editor, where they come before the keys the
// editor's text claims, so they act from inside it rather than reaching the editor or
// the browser.
const live = (
  tool: Tool,
  { editing, submitted }: { editing: boolean; submitted: string | null },
  available: boolean,
) =>
  tool === "edit"
    ? !editing && submitted === null && available
    : editing && (tool === "cancel" || available);
const WRITE_KEY = "draft.write";
const PROMPT = "Write here…";
// Whether Escape saves the open editor's words, or else closes it (the header).
const savesOnEscape = (
  { editing, failed, text, wrote, began }: typeof DraftModel.Type,
  saved: string,
  available: boolean,
) => {
  if (!editing || !available || failed || text === null || text === saved) return false;
  if (text === wrote || began.over === saved) return true;
  const save = joined(began.over, text, saved);
  return save.text !== saved && !save.unmerged.length;
};
const draftKeys = (
  model: {
    editing: boolean;
    submitted: string | null;
    failed: boolean;
  },
  escapeSaves: boolean,
  available: boolean,
  writes: boolean,
): RenderedKeys<DraftMsg> => ({
  title: "On a draft",
  at: "host",
  rows: [
    ...(writes
      ? [
          {
            id: WRITE_KEY,
            keys: ["Enter"],
            title: "Edit",
            message: DraftMessage.PressedTool({ tool: "edit" }),
            itself: true,
          },
        ]
      : []),
    {
      id: "draft.save",
      keys: ["Mod+s", "Mod+Enter", ...(escapeSaves ? ["Escape"] : [])],
      title: model.failed ? "Retry" : "Save",
      when: live("save", model, available),
      message: DraftMessage.PressedTool({ tool: "save" }),
    },
    ...(escapeSaves
      ? []
      : [
          {
            id: "draft.leave",
            keys: ["Escape"],
            title: "Close",
            when: model.editing,
            message: DraftMessage.PressedEscape(),
          },
        ]),
  ],
});
// Enter on the draft itself, where Leaf returns the user after a save, copies its
// Markdown as Copy does, under the name a code block's Enter goes by; a code block in its
// words keeps its own Enter. The open editor keeps Enter for its lines, and a draft with no
// words opens on it (`draftKeys`), so the row stands only on a closed draft with words.
const copyKeys = (offered: boolean): RenderedKeys<DraftMsg> => ({
  title: CODE_BLOCK_KEYS,
  at: "host",
  rows: offered ? [copyRow("draft", DraftMessage.PressedCopy())] : [],
});

// Keeps the draft where it stood as its editor closes on the same words. While the body
// takes the editor's place, Safari on an iPhone lays the page out shorter for a moment, and
// where the page ends soon after the draft it scrolls up by as much (seen on iOS 27.3).
// Only that scroll is undone: where the scroller stayed put, the draft moved with the
// layout around it, and scrolling after it would fight the layout. Where the page came
// out shorter, the scroller may lack the room to go back, and a scroll that moves
// nothing would still stop one under way, so the move is cut to the room there is.
const KeepStill = Command.make(
  "KeepDraftStill",
  { args: Stood.fields },
  ({ top, scrolled }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const draft = Option.getOrNull(yield* refs.lookup(DraftRoot));
      if (!draft) return Component.noop;
      const scroller = scrollerFor(draft);
      const at = scroller.scrollTop;
      if (Math.abs(at - scrolled) < 1) return Component.noop;
      const room = scroller.scrollHeight - scroller.clientHeight - at;
      const moved = Math.min(
        Math.max(draft.getBoundingClientRect().top - top, -at),
        room,
      );
      if (Math.abs(moved) >= 1) scroller.scrollBy({ top: moved, behavior: "instant" });
      return Component.noop;
    }),
);

type DraftStep = Component.Step<typeof DraftModel.Type, DraftMsg, never>;
// The editor closes, and the toolbar comes back at rest. A user who was in the draft
// returns to the draft itself, where Enter copies its words, or writes in an empty one,
// and Tab reaches Edit without pinning the toolbar over line 1.
function closeEditor(
  $: DraftStep,
  focused: boolean,
  fold: (typeof DraftModel.Type)["fold"] = null,
  stood: typeof Stood.Type | null = null,
) {
  const closed = $.evolve({
    editing: false,
    text: null,
    opened: null,
    held: null,
    failed: false,
    typing: false,
    fold,
  });
  const kept = stood === null ? closed : closed.run(KeepStill.make(stood));
  return focused ? kept.run(Focus.make({ ref: DraftRoot, cause: "return" })) : kept;
}
// The editor opens on `text`, with the user brought into it where the opening asks.
// `HostDraft` adopts any matching closed-editor undo history locally as the editor mounts.
type Opening = { text: string; began: Began; at: Caret | null; arrive: boolean };
function openEditor($: DraftStep, { text, began, at, arrive }: Opening) {
  const opened = $.evolve({
    editing: true,
    text,
    began,
    opened: text,
    held: text,
    confirming: false,
    hovering: false,
    armed: false,
    fold: null,
  });
  return arrive || at ? opened.run(ArriveInEditor.make({ at, arrive })) : opened;
}

// What the editor opens on: stored unsent words unless they already match `fresh.over`
// (`stale`, which the caller clears), else the saved words.
const opening = (kept: typeof DraftSnapshot.Type | null | undefined, fresh: Began) => {
  const stale = kept?.text === fresh.over;
  const words =
    kept && !stale
      ? { text: kept.text, began: beganFrom(kept.payload, fresh) }
      : { text: fresh.over, began: fresh };
  return { ...words, stale };
};

export const Draft = Html.component({
  name: "Draft",
  props: DraftProps,
  model: DraftModel,
  message: DraftMessage,
  reads: {
    name: { provider: DraftName, select: (_model, props) => nameKeyOf(props) },
    leaf: {
      provider: Leaf,
      optional: true,
      // The draft's source as a Markdown file, which a quoted draft doesn't give.
      report: (model, props) => ({
        outputs: {
          text: props.readonly
            ? undefined
            : {
                name: `${props.id ?? ""}.md`,
                text: model.held ?? model.submitted ?? readingOf(props.state).saved,
              },
        },
      }),
    },
  },
}).make({
  // An unsent edit the draft store holds opens the editor on it as the draft first
  // draws, so the first `text` the draft holds is already its words: the user typed
  // them and never got them sent, so they survive as the anchored comment box's drafts do.
  init: ($) => {
    const id = $.props.id ?? "";
    const { saved, fresh } = readingOf($.props.state);
    const { text, began, stale } = opening(
      $.props.readonly ? null : $.props.draft,
      fresh,
    );
    const pending = text === saved ? null : text;
    const model = {
      drawn: drawnWords(saved, `md:${id}`),
      editing: pending !== null,
      text: pending,
      began,
      wrote: null,
      opened: pending,
      held: pending,
      submitted: null,
      failed: false,
      confirming: false,
      typing: false,
      hovering: false,
      armed: false,
      fold: null,
    };
    return stale ? $.set(model).run(LeafDraft.set({ id, verb: "edit" }, null)) : model;
  },
  onPropsChange: (props, previous) =>
    readingOf(props.state).saved === readingOf(previous.state).saved
      ? undefined
      : DraftMessage.ChangedWords(),
  update: {
    ChangedWords: ($) =>
      $.evolve({
        drawn: drawnWords(readingOf($.props.state).saved, $.model.drawn.nodes),
      }),
    PressedTool: ($, { tool, pointer = false }) => {
      const { available, fresh } = readingOf($.props.state);
      if (!live(tool, $.model, available)) return $;
      const box = { id: $.props.id ?? "", fresh, began: $.model.began };
      if (tool === "edit") return $.run(OpenEdit.make(box));
      if (tool === "save") return $.run(SaveEdit.make({ ...box, kept: false }));
      return $.run(DiscardEdit.make({ ...box, pointer }));
    },
    AskedToOpen: ($, { at, arrive }) => {
      const { saved, fresh, available } = readingOf($.props.state);
      if ($.model.editing || !available) return $;
      if ($.model.submitted !== null) return $.run(sayWaitForSave);
      const { text, began, stale } = opening($.props.draft, fresh);
      const opened = openEditor($, {
        text,
        began,
        at: text === saved ? at : null,
        arrive,
      });
      return stale && $.props.id
        ? opened.run(LeafDraft.set({ id: $.props.id, verb: "edit" }, null))
        : opened;
    },
    ReturnedEdit: ($, words) =>
      $.model.editing ? $ : openEditor($, { ...words, at: null }),
    ClosedEditor: ($, { focused, fold, stood, clear }) => {
      const closed = closeEditor($, focused, fold, stood);
      const id = $.props.id ?? "";
      if (!id) return closed;
      return closed.run(
        clear === "clear"
          ? LeafDraft.set({ id, verb: "edit" }, null)
          : LeafDraft.discard({ id, verb: "edit" }),
      );
    },
    ClearedEdit: ($, { focused }) => ($.model.editing ? closeEditor($, focused) : $),
    ChangedElsewhere: ($, { text, began }) =>
      $.model.editing ? $.evolve({ text, began, held: text }) : $,
    PressedFrame: ($) =>
      $.model.editing ? $.run(Focus.make({ ref: EditorRef, cause: "press" })) : $,
    PressedAway: ($) => {
      if (!$.model.editing || $.model.failed) return $;
      const { fresh } = readingOf($.props.state);
      const { began, text, wrote } = $.model;
      const id = $.props.id ?? "";
      return $.run(SaveEdit.make({ id, fresh, began, kept: text !== wrote }));
    },
    // The user is in the draft, whose key this is. Its unsent words stay for Edit, unless
    // a save of them would change nothing.
    PressedEscape: ($) => {
      if (!$.model.editing) return $;
      const closed = closeEditor($, true);
      const { id = "", draft } = $.props;
      const { saved } = readingOf($.props.state);
      return draft && joined($.model.began.over, draft.text, saved).text === saved
        ? closed.run(LeafDraft.set({ id, verb: "edit" }, null))
        : closed;
    },
    TypedInEditor: ($, { text }) =>
      $.model.editing && text !== $.model.text
        ? $.evolve({
            text,
            wrote: text === readingOf($.props.state).saved ? null : text,
            typing: true,
            failed: false,
          }).run(RestTyping.make())
        : $,
    RestedTyping: ($) =>
      $.model.editing && $.model.typing ? $.evolve({ held: $.model.text }) : $,
    LeftEditor: ($) => ($.model.editing ? $.run(LeaveEditor.make()) : $),
    // The tools appear and take presses once the user leaves the editor or moves the
    // pointer over the draft, by which time the typing has rested, so Copy takes every
    // word typed.
    KeptTools: ($) =>
      $.model.typing
        ? $.evolve({
            typing: false,
            held: $.model.text ?? $.model.held,
          })
        : $,
    HoveredProse: ($, { on, held }) =>
      $.model.hovering === on && $.model.armed === (on && held)
        ? $
        : $.evolve({ hovering: on, armed: on && held }),
    HeldModifier: ($, { held }) => {
      const armed = $.model.hovering && held;
      return $.model.armed === armed ? $ : $.evolve({ armed });
    },
    StartedSave: ($, { text, unmerged, attempt, focused, stood }) =>
      closeEditor(
        $.evolve({ submitted: text, wrote: null, failed: false, confirming: true }),
        focused,
        null,
        stood,
      ).run(
        ClearSaved.make(),
        RecordAction.withAdmission({
          verb: "edit",
          detail: { value: text, ...(unmerged.length && { unmerged }) },
          summary: `Edited ${$.reads.name}`,
          attempt,
        }).pipe(
          Command.map((delivery) =>
            delivery === "refused"
              ? DraftMessage.RefusedSave()
              : DraftMessage.CompletedSave(),
          ),
        ),
      ),
    CompletedSave: ($) => $.evolve({ submitted: null }),
    ClearedSaved: ($) => $.evolve({ confirming: false }),
    PressedCopy: ($) => $.run(pressCopy()),
    RefusedSave: ($) => $.evolve({ submitted: null, failed: true, confirming: false }),
  },
  subscriptions: ({ model, props }) =>
    props.readonly ? [] : draftSubscriptions(model, props.id ?? ""),
  view: (h, model) => {
    const { saved, available, fresh } = readingOf(h.props.state);
    const body = h.lazy(drawBody, model.drawn);
    // A quoted draft is an exhibit: the same formatted text, none of the doors: no
    // controls, box press or editing shortcuts. Quoting gates the action channel, not
    // presentation.
    if (h.props.readonly) return renderHost(h, (root) => root.children(body));
    const { editing, opened, submitted, failed, confirming, typing, armed, fold } =
      model;
    const id = h.props.id ?? "";
    const writes = isBlank(saved) && available && !editing;
    // Where the editor opened on no words, the prompt stands on under it, so that opening
    // it, and the first words typed in it, move nothing below the draft.
    const prompts = writes || (editing && opened !== null && isBlank(opened));
    // The author's words, or Leaf's in Leaf's voice.
    const asked = h.props.attrs.placeholder;
    const placeholder = asked ?? PROMPT;
    const voice = asked === undefined ? "leaf" : undefined;
    const escapeSaves = savesOnEscape(model, saved, available);
    return withKeys(h, draftKeys(model, escapeSaves, available, writes), (keys) =>
      withKeys(h, copyKeys(!editing && !writes), (copying) =>
        renderHost(h, (root) =>
          // A save in flight is the draft's own business, which it says on its element
          // as Leaf says its loading there.
          (writes ? keys : copying)
            .control(
              submitted !== null ? root.attr("aria-busy", "true") : root,
              writes ? WRITE_KEY : COPY_KEY,
            )
            .ref(DraftRoot)
            .attr("data-lf-focus-face", "")
            .attr(
              "data-lf-armed",
              armed && !editing && available && submitted === null ? "" : undefined,
            )
            .onMount(
              HostDraft({
                ...{ id, fresh, available, editing, typing, submitted, fold },
                draft: h.props.draft ?? null,
              }),
            )
            .children(
              body,
              // Leaf's part, so a static copy, where nobody can write, leaves it out.
              prompts
                ? h.span
                    .class("lf-draft-prompt")
                    .attr("data-lf-voice", voice)
                    .attr("data-lf-runtime", "")
                    .children(placeholder)
                : null,
              // The editor stands where the body did, and wears its faces (`body`). The
              // draft's keys work in it, ahead of the keys its text claims
              // (`keys.field`).
              editing && opened !== null
                ? TextField(h)
                    .ref(EditorRef)
                    .attrs(controlAttributes("leaf-text", "lf-draft-edit"))
                    .attr("data-lf-focus-face", "control")
                    .attr("data-lf-runtime", "")
                    .attr("body", "")
                    .attr("aria-label", `Edit ${h.reads.name}`)
                    .attr("placeholder", placeholder)
                    .attr("data-lf-voice", voice)
                    .attrs(keys.field)
                    // The words it opened on, which the field takes before it
                    // connects, so it draws them from its first frame.
                    .prop("value", opened)
                    .readOnly(!available)
                    .onMount(AttachDraftEditor({ id, began: model.began }))
                    // Focus leaving the editor, for its tools or anywhere else.
                    .on("focusout", ({ within }) =>
                      within ? undefined : DraftMessage.LeftEditor(),
                    )
                : null,
              // A refused save's status (and brief saved symbol while the toolbar shows)
              // stands in the toolbar, before its marks, so saying it moves no words.
              // Stands before the lone corner chip so `.lf-draft-tools:focus-within + .lf-draft-saved`
              // keeps the two mutually exclusive without `:has()` reading focus.
              h.div
                .attrs(controlAttributes("div", "lf-draft-tools lf-mark-bar"))
                .attr("data-lf-runtime", "")
                .attr("data-lf-joined", "")
                .attr("data-lf-typing", typing ? "" : undefined)
                .children(
                  confirming
                    ? h.span
                        .attrs(controlAttributes("span", "lf-draft-saved"))
                        .children(symbolSvg(h, "save", "lf-action-symbol"))
                    : null,
                  h.span
                    .attrs(controlAttributes("span", "lf-draft-status"))
                    .attr("role", "status")
                    .attr("hidden", failed ? undefined : "")
                    .children(failed ? "Not saved; edit kept" : ""),
                  TOOLS.map(([key, action]) =>
                    buttonView(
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
                  copyMark(h, { noun: "draft", value: model.held ?? saved }),
                ),
              // Its own element, so its fade-out never shows Edit and Copy.
              h.span
                .attrs(controlAttributes("span", "lf-draft-saved lf-mark-bar"))
                .attr("data-lf-runtime", "")
                .attr("data-lf-draft-shown", confirming ? "" : undefined)
                .children(symbolSvg(h, "save", "lf-action-symbol")),
            ),
        ),
      ),
    );
  },
});

const DraftHost = Component.provide(
  Html.component({
    name: "DraftHost",
    props: Schema.Struct(draftWidgetProps),
    model: Schema.Null,
    message: Schema.Never,
    reads: {
      edit: {
        provider: LeafDraft,
        select: (_model, props) => ({ id: props.id ?? "", verb: "edit" }),
      },
    },
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      Draft(h, {
        key: "draft",
        props: { ...h.props, draft: h.reads.edit },
      }),
  }),
  [SaveEditLayer],
);

export default DraftHost satisfies WidgetComponent;
