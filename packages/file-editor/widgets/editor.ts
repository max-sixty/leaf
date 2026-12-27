/** CodeMirror owns editing, selection, history and conflict presentation.
 * The surrounding widget alone owns file revisions and disk writes.
 */
import type { StringStream } from "@codemirror/language";
import type { Extension, Text, TransactionSpec } from "@codemirror/state";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { langForPath, leafEditorView } from "/runtime/widget-api.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { hangColumns, syntaxNow } from "/runtime/lib/syntax-tokens.js";
import * as codemirror from "/vendor/file-editor.esm.js";
import {
  Annotation,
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
  defaultKeymap,
  HighlightStyle,
  StreamLanguage,
  Tag,
  syntaxHighlighting,
  placeholder,
  bracketMatching,
  diff,
  unifiedMergeView,
  getOriginalDoc,
  originalDocChangeEffect,
  closeBrackets,
  closeBracketsKeymap,
} from "/vendor/file-editor.esm.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";

const LeafEditorView = leafEditorView(codemirror);
// Put the editor's scroller where a file was left, unless it stands there.
const placeScroll = (port: Element, at: { top: number; left: number }) => {
  if (scrollMoves(port, at)) port.scrollTo({ ...at, behavior: "instant" });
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
    "--lf-ground": "var(--lf-paper)",
    backgroundColor: "var(--lf-ground)",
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
  ".cm-placeholder": { color: "var(--lf-quiet)" },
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

// Each language a file's path names (`langForPath`, the registry's `$languages`), coloured
// by Leaf's one tokenizer and token theme (`syntaxNow`), as code blocks, diffs and
// lf-code are, so a value, a key or a heading reads in the editor as it does in a code
// block of its file. CodeMirror's StreamLanguage keeps the grammar state each line ends
// in and colours only the lines up to those it draws, each from the state the line
// before ended in, so an edit colours again from near its line to the window's foot,
// whatever the file holds past it. Each declaration a token's style can hold, a colour
// or a font style, is a tag, and a token takes the tags its style holds, which the
// editor's highlighter styles as the theme does. A language loads with its grammar the
// first time a file of it opens; a file in any other language reads as plain text.
type Tokenized = ReturnType<Awaited<ReturnType<typeof syntaxNow>>["tokenize"]>;
type LineState = { grammar: Tokenized["state"] | undefined; line: Tokenized["tokens"] };

const colouredAs = async (lang: string): Promise<Extension> => {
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
    pending = colouredAs(name);
    loading.set(name, pending);
    void pending.then((extension) => loaded.set(name, extension));
  }
  return pending;
};
// Each line in view is a line of code whose wrapped rows hang from its indent, as a
// code block's are (marks.css, `[data-lf-pre-line]`), so a row a long line
// wraps onto reads as the rest of that line: started at the editor's edge, it read as a
// line of its own, and in YAML as a new top-level key. The line states its hang
// (`--lf-code-hang`), which CSS can't count, from its leading spaces and tabs at the
// editor's tab stops.
const lineHangs = (view: EditorView) => {
  const marks = [];
  for (const { from, to } of view.visibleRanges)
    for (let at = from; at <= to;) {
      const { text, from: start, to: end } = view.state.doc.lineAt(at);
      marks.push(
        Decoration.line({
          attributes: {
            "data-lf-pre-line": "",
            style: `--lf-code-hang: ${hangColumns(text, view.state.tabSize)}`,
          },
        }).range(start),
      );
      at = end + 1;
    }
  return Decoration.set(marks);
};
const hangs = ViewPlugin.fromClass(
  class {
    declare decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = lineHangs(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged)
        this.decorations = lineHangs(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
// The lines the last write from elsewhere changed, such as an agent's: shown until
// the next one replaces them, and each until the reader edits that line, so a reader
// whose file changed under them sees where. A file's first reading marks nothing.
const fromElsewhere = Annotation.define<boolean>();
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
    if (transaction.annotation(fromElsewhere)) return marks;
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
// Every editor's undo history, in one compartment the module shares, so a write from
// elsewhere restarts a kept file's history as it restarts the shown one's.
const undoHistory = new Compartment();
// The transactions a write from elsewhere makes of `changes` on `state`: the change,
// not the reader's to undo, marking the lines it changed (or with `mark` false taking
// every mark away), then a new undo history. CodeMirror maps the history it keeps
// through a change it doesn't record, and an earlier edit the change overlaps then
// undoes into neither version: "one" typed over as "user" and then written "agent"
// elsewhere undid to "agonent", which autosave would write to disk. So the edits before
// a write from elsewhere belong to the version it replaced, whether the editor follows
// the write or merges it into a draft, and whether the file is shown or kept.
const writeFromElsewhere = (
  state: EditorState,
  changes: ChangeSet,
  mark = true,
): TransactionSpec[] => [
  {
    changes,
    effects: [
      undoHistory.reconfigure([]),
      markWritten.of(
        mark
          ? writtenMarks(changes, state.doc, changes.apply(state.doc))
          : Decoration.none,
      ),
    ],
    annotations: [Transaction.addToHistory.of(false), fromElsewhere.of(true)],
  },
  { effects: undoHistory.reconfigure(history()) },
];
const applied = (state: EditorState, specs: TransactionSpec[]) =>
  specs.reduce((at, spec) => at.update(spec).state, state);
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

/** What the editor holds of one file while another is open (`suspend`). */
export type KeptFile = {
  state: EditorState;
  scroll: { top: number; left: number };
};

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
export function followKept(kept: KeptFile, text: string): KeptFile {
  const changes = changesBetween(kept.state.doc.toString(), text);
  return {
    ...kept,
    state: applied(kept.state, writeFromElsewhere(kept.state, changes)),
  };
}

/** Create a file editor. External text changes use CodeMirror transactions,
 * mapping selection through the dependency's diff. Taking in text written elsewhere,
 * followed or merged, starts a new undo history (`writeFromElsewhere`). */
export function createEditor(
  parent: HTMLElement,
  {
    text = "",
    filename = "",
    original = null,
    readOnly = false,
    label = "File contents",
    description = "Saves automatically",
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
    // (effect-widget.js, `withKeys`' `field`).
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
        ? [lineNumbers(), highlightActiveLineGutter(), highlightActiveLine()]
        : [];
  let readonly = readOnly,
    shownLanguage: string | null | undefined = null,
    conflict = original,
    replacing = false,
    // Where `goToLine` put the caret, until the caret moves or the view scrolls. A
    // reveal of the caret meanwhile keeps it in the middle of the view: CodeMirror
    // scrolls once a frame, to the last request, and a link's landing asks to reveal
    // the caret just after the line is placed, which at the nearest edge left the line
    // at the editor's foot. Once the view has scrolled, by the centring or the reader,
    // a reveal, as on a resize, takes the nearest edge and keeps the reader's place.
    centred = -1;
  const readonlyExtension = () => [
    EditorState.readOnly.of(readonly),
    EditorView.editable.of(!readonly),
    EditorView.contentAttributes.of({
      "aria-readonly": String(readonly),
      ...(readonly ? { tabindex: "0" } : {}),
    }),
  ];
  const state = (value: string) =>
    EditorState.create({
      doc: value,
      extensions: [
        undoHistory.of(history()),
        written,
        drawSelection(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        language.of([]),
        hint.of(beside()),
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
          "aria-description": description,
          "aria-multiline": "true",
          spellcheck: "false",
          autocapitalize: "off",
          autocomplete: "off",
        }),
        keyed.of(EditorView.contentAttributes.of(shownKeys)),
        editable.of(readonlyExtension()),
        EditorView.lineWrapping,
        hangs,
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
            centred = -1;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet && update.state.selection.main.head !== centred)
            centred = -1;
          if (update.docChanged && !replacing) onChange?.(update.state.doc.toString());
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
  // Take the text through `changes`, written elsewhere (`writeFromElsewhere`).
  const write = (changes: ChangeSet, mark?: boolean) => {
    replacing = true;
    try {
      for (const spec of writeFromElsewhere(view.state, changes, mark))
        view.dispatch(spec);
    } finally {
      replacing = false;
    }
  };
  // Adopt `value` as the file's text; `mark` marks the lines it changed as written
  // elsewhere, and otherwise every mark goes.
  const adopt = (value: string, mark: boolean) => {
    if (value === view.state.doc.toString()) return;
    write(changesBetween(view.state.doc.toString(), value), mark);
  };
  let destroyed = false;
  const view = new LeafEditorView({ state: state(text), parent });
  showLanguage(langForPath(filename));
  const revealCaret = () => {
    const head = view.state.selection.main.head;
    view.dispatch({
      effects: EditorView.scrollIntoView(head, {
        y: head === centred ? "center" : "nearest",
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
      adopt(value, false);
    },
    // Take the text to `value`, which the reader chose over their own words. It starts a
    // new undo history as `value` does, but is the first change in it, so Undo gives the
    // words back.
    choose(value: string) {
      const text = view.state.doc.toString();
      if (value === text) return;
      write(ChangeSet.empty(text.length), false);
      view.dispatch({ changes: changesBetween(text, value) });
    },
    // Take the text to `value`, a version written elsewhere, as `value` does, and mark
    // the lines it changed (`written`).
    follow(value: string) {
      adopt(value, true);
    },
    // What the editor would keep of `text` read afresh, for a file not yet shown.
    keep(text: string): KeptFile {
      return { state: state(text), scroll: { top: 0, left: 0 } };
    },
    // Words an empty editor shows in place of the file, such as why no file is there.
    set placeholder(text: string) {
      if (shownHint === text) return;
      shownHint = text;
      view.dispatch({ effects: hint.reconfigure(beside()) });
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
      const { scrollTop, scrollLeft } = view.scrollDOM;
      return { state: view.state, scroll: { top: scrollTop, left: scrollLeft } };
    },
    // Show another file: what `suspend` kept of it, or else `text` with a history of
    // its own, read from the top. Neither is an edit, so neither reports a change.
    resume(kept: KeptFile | null, text: string, name: string) {
      const next = kept?.state ?? state(text);
      const scroll = kept?.scroll ?? { top: 0, left: 0 };
      centred = -1;
      // The state shown takes this file's language with its other settings, in the one
      // update, since it may hold another file's or none yet.
      const settings = next.update({
        effects: [
          editable.reconfigure(readonlyExtension()),
          hint.reconfigure(beside()),
          keyed.reconfigure(EditorView.contentAttributes.of(shownKeys)),
          languageEffect(langForPath(name)),
        ],
      }).state;
      view.setState(settings);
      placeScroll(view.scrollDOM, scroll);
    },
    // Put the caret at the start of line `number`, or the last line where the file is
    // shorter, and bring that line to the middle of the editor's view.
    goToLine(number: number) {
      const doc = view.state.doc;
      const { from } = doc.line(Math.min(Math.max(1, number), doc.lines));
      centred = from;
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
