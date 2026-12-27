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
 * so a stray back swipe sends a turn as a stray tap does (Max's decision). The tick over
 * an iPhone's keyboard is a press away too. Both save words the user typed on this visit
 * (`wrote`). A press away also saves words kept from an earlier one while the open editor
 * is in the window and the agent hasn't changed the draft since they were typed. Otherwise
 * they stay in the open editor, for Save to send, as the words of a refused save do, so
 * that a press on the refusal doesn't send them again. Words an undo took back wait for
 * Resume writing, and Edit opens on what the draft shows. Saving changed
 * words shows a brief green Save symbol (`SAVED_MS`) in the corner — alone when the toolbar
 * is hidden, and inside `.lf-draft-tools` beside Edit and Copy while the toolbar shows
 * (Max's decision). Discard has no key, and ⌘Z takes a discard back (records/undo.js). An
 * editor opened again on the words the last one closed on, as after a save, goes on with
 * its undo history, so ⌘Z there walks back the typing that made them.
 *
 * Single-tree Effect UI: `Draft` reads `widgetProps` (`id`, `state`, `exhibit`, `scope`),
 * publishes its `text` output via `WidgetOutput`, gives its keys from its view
 * (`withKeys`, on the open editor too, which carries their `field`), and draws the saved
 * Markdown inside `<div data-lf-authored class="lf-draft-body lf-markdown-body">` as the
 * page draws a Markdown body (`markdownSource`). The Model says whether the draft edits
 * and owns the words while it does (`text`), and the view draws the CodeMirror editor
 * (`leaf-text`, bound as `TextField`) directly inside `<lf-draft>`. A mark's press, by
 * pointer or key, acts in `update`; the caret, focus, scroll and typing-rest debounce
 * (`RestTyping`) are Commands; what the draft hears beyond its own nodes while it edits
 * or hovers are Subscriptions. One cohesive Mount on `<lf-draft>` (`HostDraft`) watches
 * the draft store, listens for prose/frame/editor events, keeps the closed editor's undo
 * history locally for reopening on the same words, folds back after a pointer
 * discard, and brings the corner toolbar back once the pointer moves over the draft
 * after typing. A
 * ref stays only where a Command looks one up.
 *
 * Rejected simpler alternatives (maintainer decision):
 * - Dropping the ⌘-hover armed ring (`data-lf-armed`, ~45 LOC) was rejected: CSS lacks a
 *   `:modifier` pseudo-class and macOS swallows `keyup` on ⌘-Tab, so 4 hover-scoped
 *   document/window subscriptions (`keydown`, `keyup`, `blur`, `visibilitychange`) are
 *   required until CSS exposes modifier state.
 * - Dropping toolbar rest-arming (`lib/rest-arming.js`) or the pointer Discard height
 *   fold (~25 LOC) was rejected: the sticky toolbar sits inside line 1's corner, so the
 *   dwell keeps a press made as the pointer starts to move from hitting Discard. Revisit
 *   rest-arming only if the toolbar moves outside the text box. */
import {
  Atom,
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
import { diffArrays } from "/vendor/array-diff.esm.js";
import {
  aimedAt,
  backgroundFlash,
  nameOf,
  motion,
  draft,
  focusDestination,
  scrollIntoView,
  onPress,
  onPressAway,
  pageLinks,
  sourceById,
} from "/runtime/widget-api.js";
import {
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  markdownSource,
  RecordAction,
  type SourceElement,
  type SourceNode,
  WidgetOutput,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  CODE_BLOCK_KEYS,
  COPY_KEY,
  copyMark,
  copyRow,
  pressCopy,
} from "./copy-mark.js";
import { MAC, plainPress } from "/runtime/lib/keys.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { inlineFromHtml, inlineText } from "/runtime/lib/inline.js";
import { restArming } from "/runtime/lib/rest-arming.js";
import { sentenceUnits, textUnits } from "/runtime/lib/text-alignment.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import {
  markdownBodyFragment,
  markdownSourceOffset,
  renderMarkdown,
} from "/runtime/lib/markdown.js";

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
const canTouchTap = (event: MouseEvent) =>
  (matchMedia("(hover: none)").matches ||
    (event instanceof PointerEvent && event.pointerType === "touch")) &&
  plainPress(event);

const DraftProps = Schema.Struct(widgetProps);
const DrawnWords = Schema.Struct({
  saved: Schema.String,
  nodes: Schema.declare((value): value is readonly SourceNode[] =>
    Array.isArray(value),
  ),
});
const DraftModel = Schema.Struct({
  // The saved Markdown and its reading as Source, continued from the one before, so a
  // change to the words keeps the blocks it leaves (`markdownSource`).
  drawn: DrawnWords,
  // The editor stands while the draft edits; `text` holds the words the Model owns
  // while it stands.
  editing: Schema.Boolean,
  text: Schema.NullOr(Schema.String),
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
const DraftMessage = UiSchema.TaggedEnum({
  // A press that opens the editor, with the caret it carries, or none, and the unsent
  // edit the draft store holds (`kept`), which the editor opens on.
  AskedToOpen: {
    at: Schema.NullOr(Caret),
    arrive: Schema.Boolean,
    kept: Schema.NullOr(Schema.String),
  },
  // Words the draft store gave back while a save was in flight, which the editor opens
  // on again.
  ReturnedEdit: { text: Schema.String, arrive: Schema.Boolean },
  // The editor closed: whether the user was in the draft and the height its room folds
  // back from, where a press of Discard asked for the fold.
  ClosedEditor: {
    focused: Schema.Boolean,
    fold: Schema.NullOr(Schema.Number),
  },
  // The draft store's edit went, as another tab's save or an undo takes it, while the
  // user wasn't in the editor.
  ClearedEdit: { focused: Schema.Boolean },
  // Another tab's words for the open editor.
  ChangedElsewhere: { text: Schema.String },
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
  // Leaving the draft while it edits: a press away from it, or Escape where the user
  // typed nothing.
  PressedAway: {},
  PressedEscape: {},
  // The words the save sends and the generation of the draft they come from
  // (`attempt`); whether the user was in the draft.
  StartedSave: {
    text: Schema.String,
    attempt: Schema.optional(Schema.String),
    focused: Schema.Boolean,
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
const DraftRoot = Renderer.ref<HTMLElement>("Draft.root");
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
// block and no other draft's (readings/block-anchors.js, `blockAnchor`).
const drawnWords = (
  saved: string,
  from: string | readonly SourceNode[],
): typeof DrawnWords.Type => ({
  saved,
  nodes: markdownSource(markdownBodyFragment(saved, pageLinks), from),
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
    .children(drawSource(h, nodes));

// The draft's own element: one cohesive host Mount owning its DOM listeners, draft-store
// watch, local editor undo history, and pointer-discard fold.
// - At rest, ⌘-click (Ctrl-click off a Mac) on prose or the frame opens on `mousedown`
//   (carrying the pressed prose caret where on prose), touch tap opens on `click`, and
//   hovering prose with the modifier arms Edit; links, controls and selections keep
//   their own gestures (`aimedAt`).
// - While editing, a press on the frame keeps focus in the editor, and the editor's
//   `input` events save its words to the draft store and report them. The tick over an
//   iPhone's keyboard sends no press, only the editor's focus going nowhere, which a
//   press on the draft's own marks also does. Where focus went is read a task later, as
//   Firefox names a frame that took it only then.
// - One `draft(id, "edit").watch` switches between `{ resume }` at rest (reopening when
//   a save in flight returns words, or via Resume writing) and `{ input: editor }` while
//   editing (reporting `ClearedEdit` / `ChangedElsewhere`).
// - Closing the editor snapshots `editor.held` into Mount-local `history`; reopening on
//   the same words adopts that history (`beforeCommit`, before `ArriveInEditor` places
//   any caret), while opening on other words starts afresh.
// - A discard by pointer folds the draft back from its height with the editor (`fold`)
//   to its height without it, measured as that draw commits (`beforeCommit`).
// - Typing hides the toolbar, and `restArming` brings it back a moment after the pointer
//   next moves over the draft, so a press where the pointer already stood, as over the
//   mark that opened the editor, reaches the words.
const HostDraft = Mount.makeStream(
  "HostDraft",
  {
    args: {
      id: Schema.String,
      saved: Schema.String,
      available: Schema.Boolean,
      editing: Schema.Boolean,
      typing: Schema.Boolean,
      submitted: Schema.NullOr(Schema.String),
      fold: DraftModel.fields.fold,
    },
    beforeCommit: true,
  },
  (host: HTMLElement, initial, changes) =>
    Stream.callback<DraftMsg>((queue) =>
      Effect.gen(function* () {
        const send = (message: DraftMsg) => Queue.offerUnsafe(queue, message);
        let args = initial;
        let editor: Editor | null = null;
        let over = initial.saved;
        let history: History | null = null;
        let standing: (() => void) | null = null;
        let folding: Animation | null = null;
        const edit = draft(args.id, "edit");
        const controller = new AbortController();
        const { signal } = controller;
        const bodyOf = () => host.querySelector<HTMLElement>(":scope > .lf-draft-body");
        const arming = restArming(() => host, {
          arm: () => send(DraftMessage.KeptTools()),
        });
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
          const at = body
            ? caretAt(body, args.saved, event.clientX, event.clientY)
            : null;
          send(
            DraftMessage.AskedToOpen({
              at,
              arrive: true,
              kept: keptEdit(args.id, args.saved),
            }),
          );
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
              event.button !== 0 ||
              args.editing ||
              !canTouchTap(event)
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
        // The draft store keeps each edit as the user types it, so a reload or another
        // tab finds the words unsent. It keeps them here, as the editor changes, rather
        // than in a Command the update runs later, whose words the editor may have moved
        // past: their reading would come back below as another tab's words and load
        // the older words into the editor.
        host.addEventListener(
          "input",
          (event) => {
            arming.reset();
            if (!editor || event.target !== editor) return;
            const text = editor.value;
            const kept = unsentEdit(args.id);
            if (kept?.text !== text)
              edit.save(text, { over: kept?.over ?? over, typed: true });
            send(DraftMessage.TypedInEditor({ text }));
          },
          { signal },
        );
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
            if (pressed || event.relatedTarget || event.target !== editor) return;
            setTimeout(() => {
              if (
                host.isConnected &&
                document.hasFocus() &&
                document.activeElement === document.body
              )
                send(DraftMessage.PressedAway());
            });
          },
          { signal },
        );
        const withdrawn = (text: string | null) =>
          text !== null && !unsentEdit(args.id);
        const watch = (input: Editor | null) => {
          standing?.();
          standing = input
            ? edit.watch(
                (text) => {
                  // The editor's own words, as its saves above give back, are no news;
                  // another tab's go into the editor, which the Model then follows.
                  if (text === input.value || withdrawn(text)) return;
                  if (text === null) {
                    const focused = document.activeElement === input;
                    if (!focused || !document.hasFocus())
                      send(DraftMessage.ClearedEdit({ focused }));
                    // The user may be typing here yet. Where these words were saved, not
                    // discarded, their next ones are an edit of these.
                    else if (args.saved !== over) over = input.value;
                    return;
                  }
                  input.value = text;
                  send(DraftMessage.ChangedElsewhere({ text }));
                },
                { input },
              )
            : edit.watch(
                (text) => {
                  if (text === null || args.submitted === null || withdrawn(text))
                    return;
                  const here = document.activeElement;
                  send(
                    DraftMessage.ReturnedEdit({
                      text,
                      arrive: !here || here === document.body || host.contains(here),
                    }),
                  );
                },
                {
                  resume: () =>
                    args.available
                      ? {
                          where: host,
                          input: () => null,
                          open: () => {
                            takeUpEdit(args.id);
                            send(
                              DraftMessage.AskedToOpen({
                                at: null,
                                arrive: false,
                                kept: keptEdit(args.id, args.saved),
                              }),
                            );
                          },
                        }
                      : null,
                },
              );
        };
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
          const typed = [...markdownBodyFragment(own, pageLinks).children];
          [...markdownBodyFragment(now, pageLinks).children].forEach((block, at) => {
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
              over = next.saved;
              watch(editor);
            }
          } else {
            if (editor) {
              history = editor.held;
              editor = null;
            }
            if (!standing || was.editing) watch(null);
            if (was.editing && next.fold !== null) fold(next.fold);
            if (next.saved !== was.saved && next.saved === next.submitted && history)
              tintBeside(history.text, next.saved);
          }
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            controller.abort();
            stopPresses();
            arming.reset();
            standing?.();
            folding?.cancel();
          }),
        );
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => follow(next)));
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

// The unsent edit the draft store holds, with the words it began from (`over`), which an
// undo names too. Words an undo took back aren't one until the user asks for them by
// Resume writing (`takeUpEdit`): only then, or once typed or joined to words another
// device typed, are they `typed`.
const unsentEdit = (id: string) => {
  const kept = draft(id, "edit").read();
  const beside = kept?.payload as { over?: string; typed?: true } | undefined;
  return kept && beside?.typed ? { text: kept.text, over: beside.over } : null;
};
const takeUpEdit = (id: string) => {
  const edit = draft(id, "edit");
  const kept = edit.read();
  if (kept && !unsentEdit(id)) edit.save(kept.text, { ...kept.payload, typed: true });
};
const clearEdit = (id: string) => {
  if (unsentEdit(id)) draft(id, "edit").clear();
};

// The unsent words the editor opens on. An edit whose words are the saved ones holds
// nothing unsent, so it goes, as a save of unchanged words clears it. Such an edit stands
// here after another tab saves it, until this tab's drafts read settles it, and an editor
// opened on it would close as that read arrives.
const keptEdit = (id: string, saved: string) => {
  const kept = unsentEdit(id)?.text ?? null;
  if (kept !== saved) return kept;
  clearEdit(id);
  return null;
};

/** `own`, which began as `was`, with what `now` changed in it, except where `own` changed
 *  the same words. Where `now` holds each paragraph `own` changed word for word, they
 *  stand where `now` moved them. */
export function mergeEdits(was: string, own: string, now: string) {
  const [base, edited, current] = [paragraphs(was), paragraphs(own), paragraphs(now)];
  const keptOnce = (paragraph: string) =>
    [base, current].every(
      (text) => text.filter((part) => part === paragraph).length === 1,
    );
  if (
    edited.length === base.length &&
    base.every((part, at) => part === edited[at] || keptOnce(part))
  )
    return current.map((part) => edited[base.indexOf(part)] ?? part).join("");
  const merged = mergeBy([paragraphs, sentences, words], was, own, now);
  // The user's text stands whole where a sentence that both hold would go.
  const lost = (part: string) => now.includes(part) && !merged.includes(part);
  return sentences(own).some((part) => lost(part.trim())) ? own : merged;
}

type Split = (text: string) => string[];
const paragraphs: Split = (text) => text.split(/(\n\s*\n)/);
// The space after a sentence is a part of its own, so a sentence keeps its words where
// another comes after it.
const sentences: Split = (text) =>
  [...sentenceUnits.segment(text)].flatMap(({ segment }) =>
    segment.split(/(\s+)$/).filter(Boolean),
  );
const words: Split = (text) =>
  [...textUnits.segment(text)].map(({ segment }) => segment);

// Parts of a text put in the place of those from `from` to `to`, or one that is `still`
// the part it replaces, reworded.
type Edit = { from: number; to: number; put: string[]; still?: true };

// `edit` with each part it only reworded an edit of its own. Two parts are one reworded
// where most of the shorter one's words stand in both, those that share the most first.
function paired(base: string[], { from, to, put }: Edit): Edit[] {
  const wordsIn = (part: string) => new Set(words(part).filter((word) => word.trim()));
  const news = put.map(wordsIn);
  const alike = base
    .slice(from, to)
    .map(wordsIn)
    .flatMap((old, at) =>
      news.map((now, i) => {
        const shared = old.intersection(now).size;
        const most = shared * 2 > Math.min(old.size, now.size);
        return { at: from + at, i, shared: most ? shared : 0 };
      }),
    )
    .sort((a, b) => b.shared - a.shared);
  const pairs: typeof alike = [];
  for (const pair of alike)
    if (pair.shared && pairs.every(({ at, i }) => (pair.at - at) * (pair.i - i) > 0))
      pairs.push(pair);
  const edits: Edit[] = [];
  let [start, next] = [from, 0];
  for (const { at, i } of pairs.sort((a, b) => a.at - b.at)) {
    edits.push(
      { from: start, to: at, put: put.slice(next, i) },
      { from: at, to: at + 1, put: [put[i]!], still: true },
    );
    [start, next] = [at + 1, i + 1];
  }
  return [...edits, { from: start, to, put: put.slice(next) }];
}

// The two edits of `was` together, part by part. A part both changed merges by its own
// parts, down to the words of a sentence. Two rewrites of a sentence make no sense
// interleaved, so one where both changed the same words, or words side by side, stays
// the user's, as does a part that either of them took out or put another in place of.
// In a paragraph the user changed, no sentence that stood in their box goes, nor stands
// twice: where the agent's whole text (`letter`) lacks one, or it splits one both
// reworded, the paragraph stays whole as the user has it.
function mergeBy(
  [split, ...finer]: Split[],
  was: string,
  own: string,
  now: string,
  letter = now,
): string {
  const base = split!(was);
  const editsIn = (text: string[]) => {
    const edits: Edit[] = [];
    let at = 0;
    for (const { added, removed, value } of diffArrays(base, text)) {
      if (added || removed) {
        let edit = edits.at(-1);
        const between = base.slice(edit?.to, at);
        // Space both texts hold doesn't say that the parts beside it are the same ones.
        if (!edit || (finer.length ? between.join("").trim() : between.length))
          edits.push((edit = { from: at, to: at, put: [] }));
        else edit.put.push(...between);
        if (added) edit.put.push(...value);
        edit.to = removed ? at + value.length : at;
      }
      if (!added) at += value.length;
    }
    if (!finer.length) return edits;
    return edits
      .flatMap((edit) => paired(base, edit))
      .filter(({ from, to, put }) => put.join("") !== base.slice(from, to).join(""));
  };
  const mine = editsIn(split!(own));
  const edits = [...mine];
  const theirs = editsIn(split!(now));
  const recut = finer.length === 1 && theirs.some(({ still }) => !still);
  for (const edit of theirs) {
    const { from, to, put, still } = edit;
    const same = mine.find((at) => at.from === from && at.to === to);
    const apart = (end: number, start: number) =>
      finer.length ? end <= start : end < start;
    const gone = base
      .slice(from, to)
      .filter((part) => part.trim() && !letter.includes(part));
    if (recut && gone.length > put.filter((part) => part.trim()).length) return own;
    if (!same && mine.every((at) => apart(at.to, from) || apart(to, at.from)))
      edits.push(edit);
    else if (same?.put.join() === put.join() && (put.length || !recut)) continue;
    else if (!finer.length) return own;
    else if (same?.still && still) {
      const both = mergeBy(finer, base[from]!, same.put[0]!, put[0]!, letter);
      if (recut && both === same.put[0]) return own;
      same.put = [both];
    }
    // Each part goes with the space beside it, and one both added stands once, as does
    // one the user wrote on from after another device saved it.
    else if (same && from === to)
      same.put = same.put.concat(
        put.filter(
          (part, at) =>
            !same.put.some((own) =>
              own.startsWith(part.trim() ? part : (put[at ^ 1] ?? "")),
            ),
        ),
      );
    else if (recut) return own;
  }
  for (const { from, to, put } of edits.sort((a, b) => b.from - a.from || b.to - a.to))
    base.splice(from, to - from, ...put);
  return base.join("");
}

// The words the open editor saves: those the user typed, with what changed in the saved
// words since the ones the edit began from (`over`, kept beside it in the draft store).
const wordsToSave = (id: string, saved: string) => {
  const kept = unsentEdit(id);
  return kept ? mergeEdits(kept.over ?? saved, kept.text, saved) : saved;
};

// Saves the open editor's words: words left as they were close it, keeping nothing.
const SaveEdit = Command.make(
  "SaveDraftEdit",
  { args: { id: Schema.String, saved: Schema.String } },
  ({ id, saved }) =>
    Effect.gen(function* () {
      const text = wordsToSave(id, saved);
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(DraftRoot));
      const focused = Boolean(host?.contains(document.activeElement));
      if (text === saved) {
        clearEdit(id);
        return DraftMessage.ClosedEditor({ focused, fold: null });
      }
      const attempt = draft(id, "edit").read()?.attempt;
      return DraftMessage.StartedSave({
        text,
        focused,
        ...(attempt && { attempt }),
      });
    }),
);

const inWindow = (node: Element) => {
  const { top, right, bottom, left } = node.getBoundingClientRect();
  const across = right > 0 && left < innerWidth;
  return node.checkVisibility() && across && bottom > 0 && top < innerHeight;
};

// Closes the editor the user typed nothing in, keeping any unsent words it opened on for
// Edit. A press away (`away`) saves such words or leaves it open on them (the header).
const LeaveEdit = Command.make(
  "LeaveDraftEdit",
  { args: { id: Schema.String, saved: Schema.String, away: Schema.Boolean } },
  ({ id, saved, away }) =>
    Effect.gen(function* () {
      const kept = keptEdit(id, saved);
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(DraftRoot));
      if (away && kept !== null)
        return host && inWindow(host) && unsentEdit(id)?.over === saved
          ? DraftMessage.PressedTool({ tool: "save" })
          : Component.noop;
      const focused = Boolean(host?.contains(document.activeElement));
      return DraftMessage.ClosedEditor({ focused, fold: null });
    }),
);

// Discards the open editor's words, which ⌘Z takes back, or clears them where they
// were the saved ones. Discard by pointer folds the draft back from its height with
// the editor (`fold`).
const DiscardEdit = Command.make(
  "DiscardDraftEdit",
  {
    args: {
      id: Schema.String,
      saved: Schema.String,
      pointer: Schema.Boolean,
    },
  },
  ({ id, saved, pointer }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(DraftRoot));
      const focused = Boolean(host?.contains(document.activeElement));
      if (wordsToSave(id, saved) === saved) clearEdit(id);
      else draft(id, "edit").discard();
      const fold = pointer && host ? host.getBoundingClientRect().height : null;
      return DraftMessage.ClosedEditor({ focused, fold });
    }),
);

// Edit carries the words the user selected in the body into the editor.
const OpenEdit = Command.make(
  "OpenDraftEdit",
  { args: { id: Schema.String, saved: Schema.String } },
  ({ id, saved }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const body = Option.getOrNull(yield* refs.lookup(BodyRef));
      const at = body && selectionIn(body, saved);
      return DraftMessage.AskedToOpen({ at, arrive: true, kept: keptEdit(id, saved) });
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
      focusDestination(editor, "move");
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

// Puts the user back in the open editor, as a press on the draft's frame does.
const FocusEditor = Command.make("FocusDraftEditor", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const editor = Option.getOrNull(yield* refs.lookup(EditorRef));
    if (editor && document.activeElement !== editor) focusDestination(editor, "press");
    return Component.noop;
  }),
);

// A save in flight keeps the editor shut until Leaf answers.
const SayWaitForSave = Command.make("SayWaitForDraftSave", {}, () =>
  Effect.sync(() => {
    window.dispatchEvent(
      new CustomEvent("lf-error", {
        detail: "Wait for the current edit to finish saving",
      }),
    );
    return Component.noop;
  }),
);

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

// The draft's answers, as its marks: each works while the view draws its mark live. The
// keys stand on the draft and its open editor, where they come before the keys the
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
const draftKeys = (
  model: {
    editing: boolean;
    submitted: string | null;
    failed: boolean;
    text: string | null;
    wrote: string | null;
  },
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
      keys: ["Mod+s", "Mod+Enter", ...(model.text === model.wrote ? ["Escape"] : [])],
      decision: true,
      title: model.failed ? "Retry" : "Save",
      when: live("save", model, available),
      message: DraftMessage.PressedTool({ tool: "save" }),
    },
    ...(model.text === model.wrote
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
  rows: editing ? [] : [copyRow("draft", DraftMessage.PressedCopy())],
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

// What the question was answered with: the current words, read as the body draws them.
function answerWords(value: unknown) {
  if (typeof value !== "string")
    throw new Error("A draft answer must be Markdown text");
  return inlineFromHtml(renderMarkdown(value, {})) || "Empty";
}

type DraftStep = Component.Step<typeof DraftModel.Type, DraftMsg, never>;
// The editor closes, and the toolbar comes back at rest. A user who was in the draft
// returns to the draft itself, where Enter copies and Tab reaches Edit without pinning
// the toolbar over line 1.
function closeEditor(
  $: DraftStep,
  focused: boolean,
  fold: (typeof DraftModel.Type)["fold"],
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
  return focused ? closed.run(FocusDraft.make()) : closed;
}
// The editor opens on `text`, with the user brought into it where the opening asks.
// `HostDraft` adopts any matching closed-editor undo history locally as the editor mounts.
function openEditor($: DraftStep, text: string, at: Caret | null, arrive: boolean) {
  const opened = $.evolve({
    editing: true,
    text,
    opened: text,
    held: text,
    confirming: false,
    hovering: false,
    armed: false,
    fold: null,
  });
  return arrive || at ? opened.run(ArriveInEditor.make({ at, arrive })) : opened;
}

export const Draft = Html.component({
  name: "Draft",
  props: DraftProps,
  model: DraftModel,
  message: DraftMessage,
  reads: {
    name: { provider: DraftName, select: (_model, props) => nameKeyOf(props) },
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
  // An unsent edit the draft store holds opens the editor on it as the draft first
  // draws, so the first `text` the draft holds is already its words: the user typed
  // them and never got them sent, so they survive as the anchored comment box's drafts do.
  init: ($) => {
    const id = $.props.id ?? "";
    const pending = $.props.exhibit ? null : (unsentEdit(id)?.text ?? null);
    return {
      drawn: drawnWords(readingOf($.props.state).saved, `md:${id}`),
      editing: pending !== null,
      text: pending,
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
      const { saved, available } = readingOf($.props.state);
      if (!live(tool, $.model, available)) return $;
      const id = $.props.id ?? "";
      if (tool === "edit") return $.run(OpenEdit.make({ id, saved }));
      if (tool === "save") return $.run(SaveEdit.make({ id, saved }));
      return $.run(DiscardEdit.make({ id, saved, pointer }));
    },
    AskedToOpen: ($, { at, arrive, kept }) => {
      const { saved, available } = readingOf($.props.state);
      if ($.model.editing || !available) return $;
      if ($.model.submitted !== null) return $.run(SayWaitForSave.make());
      const text = kept ?? saved;
      return openEditor($, text, text === saved ? at : null, arrive);
    },
    ReturnedEdit: ($, { text, arrive }) =>
      $.model.editing ? $ : openEditor($, text, null, arrive),
    ClosedEditor: ($, { focused, fold }) => closeEditor($, focused, fold),
    ClearedEdit: ($, { focused }) =>
      $.model.editing ? closeEditor($, focused, null) : $,
    ChangedElsewhere: ($, { text }) =>
      $.model.editing && text !== $.model.text ? $.evolve({ text, held: text }) : $,
    PressedFrame: ($) => ($.model.editing ? $.run(FocusEditor.make()) : $),
    PressedAway: ($) => {
      if (!$.model.editing || $.model.failed) return $;
      const { saved } = readingOf($.props.state);
      const id = $.props.id ?? "";
      return $.run(
        $.model.text === $.model.wrote
          ? SaveEdit.make({ id, saved })
          : LeaveEdit.make({ id, saved, away: true }),
      );
    },
    PressedEscape: ($) => {
      if (!$.model.editing) return $;
      const { saved } = readingOf($.props.state);
      return $.run(LeaveEdit.make({ id: $.props.id ?? "", saved, away: false }));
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
    StartedSave: ($, { text, attempt, focused }) =>
      closeEditor(
        $.evolve({ submitted: text, wrote: null, failed: false, confirming: true }),
        focused,
        null,
      ).run(
        ClearSaved.make(),
        RecordAction.make({
          verb: "edit",
          detail: { value: text },
          says: `Edited ${$.reads.name}`,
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
    ClearedSaved: ($) => $.evolve({ confirming: false }),
    PressedCopy: ($) => $.run(pressCopy()),
    RefusedSave: ($) => $.evolve({ submitted: null, failed: true, confirming: false }),
  },
  subscriptions: ({ model, props }) =>
    props.exhibit ? [] : draftSubscriptions(model, props.id ?? ""),
  view: (h, model) => {
    const { saved, available } = readingOf(h.props.state);
    const body = h.lazy(drawBody, model.drawn);
    // A quoted draft is an exhibit: the same formatted text, none of the doors: no
    // controls, box press or editing shortcuts. Quoting gates the action channel, not
    // presentation.
    if (h.props.exhibit) return drawRoot(h, (root) => root.children(body));
    const { editing, opened, submitted, failed, confirming, typing, armed, fold } =
      model;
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
            .attr("data-lf-focus-face", "")
            .attr(
              "data-lf-armed",
              armed && !editing && available && submitted === null ? "" : undefined,
            )
            .onMount(
              HostDraft({ id, saved, available, editing, typing, submitted, fold }),
            )
            .children(
              body,
              // The editor stands where the body did, and wears its faces (`body`). The
              // draft's keys work in it, ahead of the keys its text claims
              // (`keys.field`).
              editing && opened !== null
                ? TextField(h)
                    .ref(EditorRef)
                    .attrs(offerAttributes("leaf-text", "lf-draft-edit"))
                    .attr("data-lf-focus-face", "control")
                    .attr("data-lf-runtime", "")
                    .attr("body", "")
                    .attr("aria-label", `Edit ${h.reads.name}`)
                    .attrs(keys.field)
                    // The words it opened on, which the field takes before it
                    // connects, so it draws them from its first frame.
                    .prop("value", opened)
                    .readOnly(!available)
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
                .attrs(offerAttributes("div", "lf-draft-tools lf-mark-bar"))
                .attr("data-lf-runtime", "")
                .attr("data-lf-joined", "")
                .attr("data-lf-typing", typing ? "" : undefined)
                .children(
                  confirming
                    ? h.span
                        .attrs(offerAttributes("span", "lf-draft-saved"))
                        .children(symbolSvg(h, "save", "lf-action-symbol"))
                    : null,
                  h.span
                    .attrs(offerAttributes("span", "lf-draft-status"))
                    .attr("role", "status")
                    .attr("hidden", failed ? undefined : "")
                    .children(failed ? "Not saved; edit kept" : ""),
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
                .attrs(offerAttributes("span", "lf-draft-saved lf-mark-bar"))
                .attr("data-lf-runtime", "")
                .attr("data-lf-shown", confirming ? "" : undefined)
                .children(symbolSvg(h, "save", "lf-action-symbol")),
            ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-draft", Draft, { answerWords });
