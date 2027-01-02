/** CodeMirror owns editing, selection, history and conflict presentation.
 * The surrounding widget alone owns file revisions and disk writes.
 */
import type { StringStream } from "@codemirror/language";
import type { Extension, Text, TransactionSpec } from "@codemirror/state";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { langForPath, leafEditorView } from "/runtime/leaf.js";
import { nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { hangColumns, syntaxNow } from "/runtime/lib/syntax-tokens.js";
import * as codemirror from "/vendor/file-editor.esm.js";
import {
  ChangeSet,
  Compartment,
  Decoration,
  EditorState,
  StateEffect,
  StateField,
  Transaction,
  EditorView,
  ViewPlugin,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightActiveLine,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  drawSelection,
  history,
  historyKeymap,
  isolateHistory,
  defaultKeymap,
  HighlightStyle,
  StreamLanguage,
  Tag,
  syntaxHighlighting,
  placeholder,
  bracketMatching,
  diff,
  unifiedMergeView,
  getChunks,
  getOriginalDoc,
  originalDocChangeEffect,
  closeBrackets,
  closeBracketsKeymap,
} from "/vendor/file-editor.esm.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";

const LeafEditorView = leafEditorView(codemirror);
// Put the editor's scroller where a file was left, unless it stands there. CodeMirror
// guesses the height of a line it hasn't drawn, so the second pass places the scroller by
// the lines the first drew (`lineBlockAtHeight` measures them).
const placeScroll = (view: EditorView, { from, by }: Scroll) => {
  for (let pass = 0; pass < 2; pass++) {
    view.requestMeasure();
    view.lineBlockAtHeight(0);
    const line = view.lineBlockAt(Math.min(from, view.state.doc.length));
    const at = { top: line.top + by };
    if (scrollMoves(view.scrollDOM, at))
      view.scrollDOM.scrollTo({ ...at, behavior: "instant" });
  }
};

const theme = EditorView.theme({
  "&": { color: "var(--lf-ink)", backgroundColor: "var(--lf-card)" },
  "&.cm-focused": { outline: "none" },
  // A finger's larger type takes a taller line.
  ".cm-scroller": {
    fontFamily: "var(--lf-mono)",
    lineHeight: "max(var(--lf-code-line), 1.375em)",
  },
  ".cm-content": { caretColor: "var(--lf-accent)" },
  ".cm-line": { padding: "0 .85rem" },
  // A line another writer changed (`written`), tinted in the accent.
  ".cm-line.lf-written": {
    backgroundColor: "oklch(from var(--lf-accent) l c h / 0.1)",
  },
  // Where another writer took whole lines away, a rule in the accent across the gap.
  ".cm-line.lf-written-gap": { boxShadow: "inset 0 2px var(--lf-accent)" },
  ".cm-line.lf-written-gap-below": { boxShadow: "inset 0 -2px var(--lf-accent)" },
  ".cm-gutters": {
    "--lf-surface": "var(--lf-paper)",
    backgroundColor: "var(--lf-surface)",
    color: "var(--lf-muted)",
    borderRight: "1px solid var(--lf-rule)",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 .6rem 0 .8rem",
    // Room for two digits, so a file's tenth line doesn't move the text.
    minWidth: "calc(2ch + 1.4rem)",
  },
  ".cm-activeLine, .cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--lf-accent) 6%, transparent)",
  },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--lf-accent)" },
  ".cm-placeholder": { color: "var(--lf-muted)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "color-mix(in srgb, var(--lf-accent) 24%, transparent)" },
  ".cm-matchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--lf-accent) 18%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--lf-accent) 40%, transparent)",
  },
  "&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine": {
    backgroundColor: "color-mix(in srgb, var(--lf-ok) 9%, transparent)",
  },
  "&.cm-merge-b .cm-changedText": {
    backgroundColor: "color-mix(in srgb, var(--lf-ok) 23%, transparent)",
  },
  ".cm-deletedChunk": {
    backgroundColor: "color-mix(in srgb, var(--lf-danger) 9%, var(--lf-card))",
    padding: ".35rem .85rem",
  },
  ".cm-deletedChunk .cm-deletedText": {
    backgroundColor: "color-mix(in srgb, var(--lf-danger) 19%, transparent)",
  },
  ".cm-deletedChunk .cm-deletedLine": { textDecoration: "none", opacity: ".85" },
  ".cm-deletedText": { textDecoration: "line-through" },
  ".cm-changedLineGutter": { backgroundColor: "var(--lf-ok)" },
  ".cm-deletedLineGutter": { backgroundColor: "var(--lf-danger)" },
});

// Each language a file's path names (`langForPath`, the registry's `$languages`), colored
// by Leaf's one tokenizer and token theme (`syntaxNow`), as code blocks, diffs and
// lf-code are, so a value, a key or a heading reads in the editor as it does in a code
// block of its file. CodeMirror's StreamLanguage keeps the grammar state each line ends
// in and colors only the lines up to those it draws, each from the state the line
// before ended in, so an edit colors again from near its line to the window's foot,
// whatever the file holds past it. Each declaration a token's style can hold, a color
// or a font style, is a tag, and a token takes the tags its style holds, which the
// editor's highlighter styles as the theme does. A language loads with its grammar the
// first time a file of it opens; a file in any other language reads as plain text.
type Tokenized = ReturnType<Awaited<ReturnType<typeof syntaxNow>>["tokenize"]>;
type LineState = { grammar: Tokenized["state"] | undefined; line: Tokenized["tokens"] };

const coloredAs = async (lang: string): Promise<Extension> => {
  const { tokenize, declarations } = await syntaxNow(lang);
  // The tokenizer runs inside CodeMirror's update, where a throw would take the
  // keystroke that reached the line with it, and every one after. A line it fails on
  // stays plain instead, and the failure is said once, where the render check reads it.
  let failed = false;
  const lineTokens = (line: string, grammar: LineState["grammar"]): Tokenized => {
    try {
      return tokenize(line, grammar);
    } catch (error) {
      if (!failed) console.error(`leaf: the ${lang} tokenizer failed`, error);
      failed = true;
      return { tokens: [], state: grammar } as Tokenized;
    }
  };
  const named = new Map(
    declarations.map(([property, value], n) => [`${property}: ${value}`, `t${n}`]),
  );
  const tokenTable: Record<string, Tag> = {};
  for (const name of named.values()) tokenTable[name] = Tag.define();
  return [
    StreamLanguage.define({
      name: lang,
      startState: (): LineState => ({ grammar: undefined, line: [] }),
      copyState: ({ grammar, line }: LineState) => ({ grammar, line: [...line] }),
      token(stream: StringStream, state: LineState) {
        if (stream.sol())
          ({ tokens: state.line, state: state.grammar } = lineTokens(
            stream.string,
            state.grammar,
          ));
        const token = state.line.shift();
        if (!token) {
          stream.skipToEnd();
          return null;
        }
        stream.pos += token.text.length;
        const names = Object.entries(token.style).map(([property, value]) =>
          named.get(`${property}: ${value}`),
        );
        return names.filter(Boolean).join(" ") || null;
      },
      blankLine(state: LineState) {
        state.grammar = lineTokens("", state.grammar).state;
      },
      tokenTable,
    }),
    syntaxHighlighting(
      HighlightStyle.define(
        declarations.map(([property, value], n) => ({
          tag: tokenTable[`t${n}`] as Tag,
          [property]: value,
        })),
      ),
    ),
  ];
};
const loading = new Map<string, Promise<Extension>>();
const loaded = new Map<string, Extension>();
const loadLanguage = (name: string) => {
  let pending = loading.get(name);
  if (!pending) {
    pending = coloredAs(name);
    loading.set(name, pending);
    void pending.then((extension) => loaded.set(name, extension));
  }
  return pending;
};
/** Whether the file at `path` holds prose, which reads and is typed as a message does:
 * in the interface's type with the browser's spelling, and with no line numbers. */
export const isProse = (path: string) => langForPath(path) === "markdown";
// A paragraph of prose wraps to the edge it starts at, as it will read.
const PARAGRAPH = /^(?![-*+>]\s|\d+[.)]\s)\S/;
// Each line in view wraps with its continuation rows hanging from its indent, so a row
// a long line wraps onto reads as the rest of that line: started at the editor's edge,
// it read as a line of its own, and in YAML as a new top-level key. The line states its
// hang inline from its leading spaces and tabs at the editor's tab stops, capped at 100%
// so Firefox does not inflate intrinsic sizing.
const lineHangs = (view: EditorView, prose: boolean) => {
  const marks = [];
  for (const { from, to } of view.visibleRanges)
    for (let at = from; at <= to;) {
      const { text, from: start, to: end } = view.state.doc.lineAt(at);
      at = end + 1;
      if (prose && PARAGRAPH.test(text)) continue;
      marks.push(
        Decoration.line({
          attributes: {
            style: `text-indent: min(${hangColumns(text, view.state.tabSize)}ch, 100%) hanging`,
          },
        }).range(start),
      );
    }
  return Decoration.set(marks);
};
const hanging = (prose: boolean) =>
  ViewPlugin.fromClass(
    class {
      declare decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = lineHangs(view, prose);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged)
          this.decorations = lineHangs(update.view, prose);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
const hangs = hanging(false);
const proseHangs = hanging(true);
// The lines the last write from elsewhere changed, such as an agent's: shown until
// the next one replaces them, and each until the reader edits that line, so a reader
// whose file changed under them sees where. A file's first reading marks nothing.
const markWritten = StateEffect.define<DecorationSet>();
const writtenLine = Decoration.line({ class: "lf-written" });
// Where it took whole lines away: the line after the gap, or the last line where the
// gap ends the file.
const gapAbove = Decoration.line({ class: "lf-written-gap" });
const gapBelow = Decoration.line({ class: "lf-written-gap-below" });
const written = StateField.define({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects)
      if (effect.is(markWritten)) return effect.value;
    if (!transaction.docChanged) return marks;
    marks = marks.map(transaction.changes);
    // The reader's edit takes the mark off each line it touches.
    const doc = transaction.state.doc;
    const touched: [number, number][] = [];
    transaction.changes.iterChangedRanges((_fromA, _toA, from, to) =>
      touched.push([doc.lineAt(from).from, doc.lineAt(to).from]),
    );
    return marks.update({
      filter: (from) => !touched.some(([start, end]) => from >= start && from <= end),
    });
  },
  provide: (field) => EditorView.decorations.from(field),
});
// The marks for `changes`, a write from elsewhere that took `before` to `after`: each
// line of `after` whose text differs from the line it replaced, and where it took
// lines away and put none in their place, the gap they leave. A change from the
// dependency's diff starts and ends wherever the two texts stop agreeing, which can be
// within a line the write left alone: a line inserted above "three" can arrive as
// "wo\nt" inserted after the "t" of "three", and one appended below "one" as "\ntwo"
// after it. So each change is read as the whole lines it touches, before and after,
// and the lines the two ends of that run share are left unmarked.
const writtenMarks = (changes: ChangeSet, before: Text, after: Text) => {
  const marks = new Map<number, Decoration>();
  const linesOf = (doc: Text, from: number, to: number) => {
    const first = doc.lineAt(from).number;
    const texts: string[] = [];
    for (let n = first; n <= doc.lineAt(to).number; n++) texts.push(doc.line(n).text);
    return { first, texts };
  };
  changes.iterChanges((fromA, toA, fromB, toB) => {
    const old = linesOf(before, fromA, toA).texts;
    const { first, texts } = linesOf(after, fromB, toB);
    const shared = Math.min(old.length, texts.length);
    let lead = 0;
    while (lead < shared && old[lead] === texts[lead]) lead++;
    let trail = 0;
    while (trail < shared - lead && old.at(-1 - trail) === texts.at(-1 - trail))
      trail++;
    for (let n = first + lead; n < first + texts.length - trail; n++)
      marks.set(after.line(n).from, writtenLine);
    if (lead + trail < texts.length || lead + trail === old.length) return;
    const at = first + lead;
    const line = after.line(Math.min(at, after.lines));
    if (!marks.has(line.from))
      marks.set(line.from, at > after.lines ? gapBelow : gapAbove);
  });
  return Decoration.set(
    [...marks].sort(([a], [b]) => a - b).map(([at, mark]) => mark.range(at)),
  );
};
/** The changes that turn `from` into `to`, in CodeMirror's terms. */
const changesBetween = (from: string, to: string) =>
  ChangeSet.of(
    diff(from, to).map((change) => ({
      from: change.fromA,
      to: change.toA,
      insert: to.slice(change.fromB, change.toB),
    })),
    from.length,
  );

// The places Undo and Redo would edit, in the text as it stands.
const undoable = StateField.define<readonly (readonly [number, number])[]>({
  create: () => [],
  update(places, transaction) {
    const { changes } = transaction;
    if (changes.empty) return places;
    const next = places.map(
      ([from, to]) => [changes.mapPos(from, -1), changes.mapPos(to, 1)] as const,
    );
    if (transaction.annotation(Transaction.addToHistory) !== false)
      changes.iterChangedRanges((_fromA, _toA, from, to) => {
        if (!next.some(([start, end]) => start <= from && to <= end))
          next.push([from, to]);
      });
    return next;
  },
});
// The transaction that takes `state` to `value`, a version written elsewhere. Where it
// leaves alone every line that Undo or Redo would edit, the history maps through it and
// takes back the reader's own typing. Where it changes one, mapping would undo into
// neither version, which autosave would write to disk, so the write is a step of the
// history itself: Undo first brings back the lines it took. `step` makes it one
// regardless, and `mark` marks the lines it changed or else takes every mark away.
const writeFromElsewhere = (
  state: EditorState,
  value: string,
  { mark = true, step = false } = {},
): TransactionSpec => {
  const { doc } = state;
  const changes = changesBetween(doc.toString(), value);
  const line = (at: number) => doc.lineAt(at).number;
  changes.iterChangedRanges((from, to) => {
    step ||= state
      .field(undoable)
      .some(([start, end]) => line(from) <= line(end) && line(start) <= line(to));
  });
  return {
    changes,
    effects: markWritten.of(
      mark ? writtenMarks(changes, doc, changes.apply(doc)) : Decoration.none,
    ),
    annotations: [
      Transaction.remote.of(true),
      step ? isolateHistory.of("full") : Transaction.addToHistory.of(false),
    ],
  };
};

/** How far an editor is scrolled: where a line starts in the text, and the pixels from
 * that line's top, since a file shown afresh only guesses the heights above it. */
type Scroll = { from: number; by: number };
/** What the editor holds of one file while another is open (`suspend`). */
export type KeptFile = { state: EditorState; scroll: Scroll };
/** Where the reader is in the open file: the ends of their selection and the scroll. */
export type Place = Scroll & { anchor: number; head: number };

/** Folds `theirs`, a version of `base` written elsewhere, into `ours`, the reader's edit
 * of `base`: `text` and `base` are `ours` and `base` with each change of `theirs` to
 * lines `ours` left alone, or changed the same way. Where they changed a line
 * differently, `text` keeps the reader's, and `clash` says so. */
export function mergeFileText(base: string, ours: string, theirs: string) {
  const lines = EditorState.create({ doc: base }).doc;
  const changes = (text: string) =>
    diff(base, text).map((change) => ({
      from: change.fromA,
      to: change.toA,
      insert: text.slice(change.fromB, change.toB),
      first: lines.lineAt(change.fromA).number,
      // Taking away a line break changes the line it joins too.
      last: lines.lineAt(change.toA).number,
    }));
  const reader = changes(ours);
  const other = changes(theirs);
  const known = (list: typeof reader, { from, to, insert }: (typeof reader)[number]) =>
    list.some((each) => each.from === from && each.to === to && each.insert === insert);
  const shared = other.filter((change) => known(reader, change));
  const mine = reader.filter((change) => !known(other, change));
  let taken = other.filter((change) => !known(reader, change));
  const all = taken.length;
  // A line is taken in whole or not at all, so a change left out takes with it each
  // other that shares a line with it.
  for (let out = mine; out.length;) {
    out = taken.filter((b) => out.some((a) => a.first <= b.last && b.first <= a.last));
    taken = taken.filter((change) => !out.includes(change));
  }
  const spec = (list: typeof mine) =>
    ChangeSet.of(
      list.map(({ from, to, insert }) => ({ from, to, insert })),
      base.length,
    );
  return {
    base: spec([...shared, ...taken])
      .apply(lines)
      .toString(),
    text: spec(taken)
      .map(spec(reader))
      .apply(EditorState.create({ doc: ours }).doc)
      .toString(),
    clash: taken.length < all,
  };
}

/** What the editor keeps of a file while another is open, taken to `text`, written
 * elsewhere, as `follow` takes the open file. */
export function followKept({ state, scroll }: KeptFile, text: string): KeptFile {
  const written = state.update(writeFromElsewhere(state, text));
  const from = written.changes.mapPos(scroll.from);
  return { state: written.state, scroll: { ...scroll, from } };
}

/** Create a file editor. External text changes use CodeMirror transactions,
 * mapping selection through the dependency's diff. `writeFromElsewhere` says what Undo
 * does after one. */
export function createEditor(
  parent: HTMLElement,
  {
    text = "",
    filename = "",
    original = null,
    readOnly = false,
    label = "File contents",
    description = "",
    keys = {},
    onChange,
  }: {
    text?: string;
    filename?: string;
    original?: string | null;
    readOnly?: boolean;
    label?: string;
    description?: string;
    // The attributes of the widget's keys, which the text carries so they work while the
    // user types in it, ahead of the keys the text claims, and it says them
    // (`/runtime/leaf.js`, `withKeys`' `field`).
    keys?: Readonly<Record<string, string>>;
    onChange?: (text: string) => void;
  } = {},
) {
  const editable = new Compartment(),
    language = new Compartment(),
    hint = new Compartment(),
    keyed = new Compartment();
  let shownKeys = keys;
  let shownHint = "";
  // Line numbers wait for the file, since a longer one's wider numbers would push its
  // text along as it lands. The read-only comparison presents both versions through text
  // decorations and has none.
  const beside = () =>
    shownHint
      ? placeholder(shownHint)
      : original === null
        ? [
            highlightActiveLine(),
            ...(prose ? [] : [lineNumbers(), highlightActiveLineGutter()]),
          ]
        : [];
  // The browser corrects prose as it does a message, and leaves code as typed.
  const typedAs = () => [
    beside(),
    prose ? proseHangs : hangs,
    EditorView.contentAttributes.of({
      spellcheck: String(prose),
      autocapitalize: prose ? "sentences" : "off",
      autocomplete: "off",
    }),
  ];
  let prose = isProse(filename),
    readonly = readOnly,
    shownLanguage: string | null | undefined = null,
    conflict = original,
    // Where `goToLine` put the caret, until the caret moves or the view scrolls. A
    // reveal of the caret meanwhile keeps it in the middle of the view: CodeMirror
    // scrolls once a frame, to the last request, and a link's landing asks to reveal
    // the caret just after the line is placed, which at the nearest edge left the line
    // at the editor's foot. Once the view has scrolled, by the centering or the reader,
    // a reveal, as on a resize, takes the nearest edge and keeps the reader's place.
    centered = -1;
  const readonlyExtension = () => [
    EditorState.readOnly.of(readonly),
    EditorView.editable.of(!readonly),
    EditorView.contentAttributes.of({
      "aria-readonly": String(readonly),
      "aria-description": readonly ? description : "Auto-saves",
      tabindex: "0",
    }),
  ];
  // The scroll as it stands by the line at `from`, the view's top line unless given.
  const scrolledBy = (
    from = view.lineBlockAtHeight(view.scrollDOM.scrollTop).from,
  ): Scroll => ({ from, by: view.scrollDOM.scrollTop - view.lineBlockAt(from).top });
  const state = (value: string) =>
    EditorState.create({
      doc: value,
      extensions: [
        history(),
        undoable,
        written,
        drawSelection(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        language.of([]),
        hint.of(typedAs()),
        theme,
        dropCursor(),
        rectangularSelection(),
        crosshairCursor(),
        EditorState.allowMultipleSelections.of(true),
        bracketMatching(),
        closeBrackets(),
        keymap.of(closeBracketsKeymap),
        EditorState.tabSize.of(4),
        EditorView.editorAttributes.of({
          "data-lf-focus-face": "over",
        }),
        EditorView.contentAttributes.of({
          "data-lf-focus-face": "control",
          role: "textbox",
          "aria-label": label,
          "aria-multiline": "true",
        }),
        keyed.of(EditorView.contentAttributes.of(shownKeys)),
        editable.of(readonlyExtension()),
        EditorView.lineWrapping,
        // A comparison is created with the disk version it shows and only ever moves
        // to a later one (`setConflict`); the primary editor never shows one.
        original === null
          ? []
          : unifiedMergeView({
              original,
              mergeControls: false,
              allowInlineDiffs: true,
              gutter: false,
            }),
        EditorView.domEventHandlers({
          scroll() {
            centered = -1;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.geometryChanged)
            parent.style.setProperty(
              "--lf-file-editor-words",
              `${Math.ceil(update.view.contentHeight)}px`,
            );
          if (update.selectionSet && update.state.selection.main.head !== centered)
            centered = -1;
          if (
            update.docChanged &&
            !update.transactions.some((each) => each.annotation(Transaction.remote))
          )
            onChange?.(update.state.doc.toString());
        }),
      ],
    });
  // Highlight in `name`'s language: at once where it has loaded, else plain until it
  // has, unless the editor has moved on to another file's language by then.
  const showLanguage = (name: string | null | undefined) => {
    if (name === shownLanguage) return;
    view.dispatch({ effects: languageEffect(name) });
  };
  // The effect that gives the state shown `name`'s language where it has loaded, or
  // none until then, loading it to follow.
  const languageEffect = (name: string | null | undefined) => {
    shownLanguage = name;
    const ready = name && loaded.get(name);
    if (name && !ready)
      void loadLanguage(name).then((extension) => {
        if (!destroyed && shownLanguage === name)
          view.dispatch({ effects: language.reconfigure(extension) });
      });
    return language.reconfigure(ready || []);
  };
  // One transaction, since CodeMirror holds the view's top line in place through one and
  // loses it through two in a frame. While the user types, the line they are in is held,
  // once CodeMirror has measured: a scroll any sooner falls inside the hold Leaf takes on
  // the user's place (user-place.js), which then moves the page to undo it.
  const adopt = (value: string, how?: Parameters<typeof writeFromElsewhere>[2]) => {
    if (value === view.state.doc.toString()) return;
    const { from, height } = view.lineBlockAt(view.state.selection.main.head);
    const { by } = scrolledBy(from);
    view.dispatch(writeFromElsewhere(view.state, value, how));
    if (view.hasFocus && by < height && -by < view.scrollDOM.clientHeight)
      nextRender(() => placeScroll(view, { from: view.state.selection.main.head, by }));
  };
  let destroyed = false;
  const view = new LeafEditorView({ state: state(text), parent });
  showLanguage(langForPath(filename));
  const first = getChunks(view.state)?.chunks[0];
  if (first)
    view.dispatch({ effects: EditorView.scrollIntoView(first.fromB, { y: "center" }) });
  const revealCaret = () => {
    const head = view.state.selection.main.head;
    view.dispatch({
      effects: EditorView.scrollIntoView(head, {
        y: head === centered ? "center" : "nearest",
      }),
    });
  };
  const resize =
    original === null
      ? sizeObserver(() => {
          if (view.hasFocus) revealCaret();
        })
      : null;
  resize?.observe(view.scrollDOM);
  return {
    set value(value: string) {
      if (value !== view.state.doc.toString())
        view.dispatch(writeFromElsewhere(view.state, value, { mark: false }));
    },
    // Take the text to `value`, which the reader chose over their own words, as one step
    // of the undo history, so Undo gives the words back.
    choose(value: string) {
      adopt(value, { mark: false, step: true });
    },
    // Take the text to `value`, a version written elsewhere, as `value` does, and mark
    // the lines it changed (`written`).
    follow(value: string) {
      adopt(value);
    },
    // What the editor would keep of `text` read afresh, for a file not yet shown.
    keep(text: string): KeptFile {
      return { state: state(text), scroll: { from: 0, by: 0 } };
    },
    get place(): Place {
      const { anchor, head } = view.state.selection.main;
      return { anchor, head, ...scrolledBy() };
    },
    set place({ anchor, head, ...scroll }: Place) {
      const end = view.state.doc.length;
      const selection = { anchor: Math.min(anchor, end), head: Math.min(head, end) };
      view.setState(view.state.update({ selection }).state);
      placeScroll(view, scroll);
    },
    // Words an empty editor shows in place of the file, such as why no file is there.
    set placeholder(text: string) {
      if (shownHint === text) return;
      shownHint = text;
      view.dispatch({ effects: hint.reconfigure(typedAs()) });
    },
    // The attributes of the widget's keys as they stand now.
    set keys(value: Readonly<Record<string, string>>) {
      const names = Object.keys(value);
      if (
        names.length === Object.keys(shownKeys).length &&
        names.every((name) => shownKeys[name] === value[name])
      )
        return;
      shownKeys = value;
      view.dispatch({
        effects: keyed.reconfigure(EditorView.contentAttributes.of(value)),
      });
    },
    set readOnly(value: boolean) {
      if (readonly === value) return;
      readonly = value;
      view.dispatch({ effects: editable.reconfigure(readonlyExtension()) });
    },
    get contentDOM() {
      return view.contentDOM;
    },
    setLabel(label: string) {
      if (prose !== isProse(label)) {
        prose = !prose;
        view.dispatch({ effects: hint.reconfigure(typedAs()) });
      }
      showLanguage(langForPath(label));
    },
    setConflict(value: string) {
      if (conflict === value) return;
      conflict = value;
      const originalLength = getOriginalDoc(view.state).length;
      const changes = ChangeSet.of(
        { from: 0, to: originalLength, insert: value },
        originalLength,
      );
      view.dispatch({ effects: originalDocChangeEffect(view.state, changes) });
    },
    // Everything the editor holds of one file, its text, selection, undo history and
    // scroll, for `resume` to put back when the reader returns to that file.
    suspend(): KeptFile {
      return { state: view.state, scroll: scrolledBy() };
    },
    // Show another file, as `suspend` or `keep` gave it. It is no edit, so it reports no
    // change.
    resume({ state: next, scroll }: KeptFile, name: string) {
      centered = -1;
      prose = isProse(name);
      // The state shown takes this file's language with its other settings, in the one
      // update, since it may hold another file's or none yet.
      const settings = next.update({
        effects: [
          editable.reconfigure(readonlyExtension()),
          hint.reconfigure(typedAs()),
          keyed.reconfigure(EditorView.contentAttributes.of(shownKeys)),
          languageEffect(langForPath(name)),
        ],
      }).state;
      view.setState(settings);
      placeScroll(view, scroll);
    },
    // Put the caret at the start of line `number`, or the last line where the file is
    // shorter, and bring that line to the middle of the editor's view.
    goToLine(number: number) {
      const doc = view.state.doc;
      const { from } = doc.line(Math.min(Math.max(1, number), doc.lines));
      centered = from;
      view.dispatch({
        selection: { anchor: from },
        effects: EditorView.scrollIntoView(from, { y: "center" }),
      });
    },
    // Bring the caret into the editor's view, as a landing on the editor does: its room
    // may have shrunk under the caret while the reader stood elsewhere.
    revealCaret,
    destroy() {
      destroyed = true;
      resize?.disconnect();
      view.destroy();
    },
  };
}
