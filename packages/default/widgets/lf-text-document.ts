/* A document owns one text and its source/preview readings. The text is its `value`,
 * which Leaf sets from a bound source or widget output, or from the `<pre>` the page
 * wrote when the markup binds neither (host/element-data.js, "Bound values"). A value
 * may name its file beside the text, which the caption shows and the readings' identity
 * carries (`marks`). Optional previews switch between Preview and Source tabs with
 * keyboard, reveal, and tab memory. A document takes its text's height,
 * up to `--lf-bound`, and scrolls inside that box past it. A preview's Source tab
 * takes the preview's height (`holdSource`), so switching tabs keeps the page still.
 * A document drawn on its Source tab, as after a reload, has not drawn its preview, so
 * its Source tab keeps the box the page first painted, and switching to the preview
 * then takes the preview's height. While the document's text runs past its bound, a
 * press under it shows the whole document in every reading (`more`), as a quote's
 * label opens a thread's whole quote: a reflow the reader asks for. The box scrolls
 * rather than cutting its text off, so travel to a comment past the bound,
 * find-in-page and copy reach the text as in any box that scrolls. That was the
 * user's choice: a cut that folded the rest `hidden="until-found"`, so travel and find
 * could open it, took about 140 lines and still left text a live edit or a long list
 * could hide. An author sets the bound with `--lf-bound`, in lines with `lh`, or shows
 * the whole document with `none`. Filling a workspace pane, or following its end as a
 * log does, a document scrolls without the press (text-document.css). Bound text
 * arrives after first paint, so its box changes height as the text arrives and as
 * later writes change its length.
 * The source reading is a numbered listing of plain rows, one a line (`fill`), so
 * every document's whole text stands in the page for find-in-page, selection, copy
 * and comments, in a tab nobody has opened too; held back until its tab opened, a
 * document's text would be out of Find's reach. Line numbers are generated content
 * (text-document.css), so selecting or copying the source never includes them. The
 * rows stand in runs that the browser draws only in view (`run`), each sized ahead
 * of drawing by the lines its rows fill (`sizeRuns`), and syntax colour is painted on
 * the runs in view alone, as highlights over their text (`RunColours`). Built whole,
 * with a span for each token and a gutter cell for each number, a page of large
 * documents would take seconds and gigabytes to show the one in view. The Markdown
 * preview renders a file,
 * whose soft line breaks are spaces, so a paragraph wraps to the preview's width. A new
 * text rewrites only the source rows it changes (`rewrite`) and the preview's text it
 * changes, so code and formulas it leaves stay as drawn (`preparePreview`). Each
 * block a reader names in it, such as a paragraph or a table, is a comment target of
 * its own (`BLOCKS`), as a block with an id is on the page. The preview's blocks carry
 * no ids, the file's being its own places, and nothing of a block outlasts a new text
 * but its words, so a pointed comment on one quotes them, as selecting them would.
 * A picture has no words, so each is a target named by its path (`markPictures`).
 * A double-click on a word in the Markdown preview of the file an editor holds puts the
 * editor's caret at the start of that word's line in the file (`editAtLine`), as a
 * double-click on VS Code's preview does (the user's decision). Its second press
 * selects no word, so in that preview a reader selects words to comment on by
 * dragging. The reader reaches the same caret in the editor itself, so the
 * double-click needs no keyboard or touch route of its own. HTML lives in a separate
 * frame so its styles and scripts cannot access Leaf’s document. Source provenance is
 * stamped with its text before awaiting the frame's presentation.
 *
 * How it is drawn. An Effect UI component (runtime/effect-widget.js) draws the frame in
 * defineWidget's box, before the `<pre>` the page wrote, which the stylesheet hides
 * once the document has drawn: the figure and its caption, the lf-tabs set and its two
 * panels, the listing's `pre` and `code`, an HTML preview's frame and the text it
 * loads, and the press under the readings with its count, from the Model. The Model
 * holds the value the readings last drew (`drawn`), what the reader did and what the
 * page measured of what they see: whether they asked for the whole document (`all`),
 * whether the reading shown runs past its bound (`overflows`), and the height the
 * Source tab keeps (`previewBlock`). Leaf requires the words a widget shows and the
 * marks naming their value to change together (records/projection/data.js), and a new
 * value's rows are ready only once the readings have loaded its grammar and rendered
 * its preview. So the caption, the count, the marks and the frame's text are the drawn
 * value's: once its rows are ready, the readings say the value (`Drew`), and write the
 * rows in the draw that names it (`follow`), before the browser paints. One Mount on
 * the figure (`Readings`) does the rest, since what it writes the renderer can't draw:
 *
 * - The listing's rows, in `code`, which the view gives no children. A new text keeps
 *   the row of each line it leaves, with the selection and colour on it, and rewrites
 *   only the rows it changes (`rewrite`). A view has no identity for a row across two
 *   texts: a key for one would need a diff against the previous text, which `update`
 *   has nothing to compute from. So the Mount, which holds the text it drew, diffs the
 *   new one against it (`changes`) and patches the rows.
 * - The Markdown preview's blocks, in the preview's box, which the view gives no
 *   children: the file's HTML as the dialect renders it, whose unchanged blocks stay as
 *   drawn and dressed, a selection in them included (`setRenderedChildren`).
 * - The colours, the observers that size and colour the runs in view, and the
 *   measures it tells `update`, which the view draws.
 *
 * It also tracks once the first drawing stands (`Seat` owns `data-lf-rendered` on the
 * host), says each drawing once the view names it (`drawn`, `settle`), waits for the
 * frame to load each text (`followFrame`), and declares the parts a link reaches
 * (`lfElementsFor`). */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Contribute,
  declare,
  defineWidget,
  drawSource,
  HoldPresentation,
  Navigate,
  viewsOf,
  widgetProps,
  type DrawnKeys,
  type SourceElement,
  type SourceNode,
} from "/runtime/effect-widget.js";
import {
  setRenderedChildren,
  setChildLists,
  focusDestination,
  afterPresentation,
  pageLinks,
  dressCode,
  aimedAt,
  boundFile,
  readAtom,
} from "/runtime/widget-api.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { failSoft } from "/runtime/lib/failure.js";
import {
  offerAttributes,
  pressAttributes,
  selectableAttributes,
} from "/runtime/lib/controls.js";
import { sizeObserver, nextFrame } from "/runtime/lib/frame-pass.js";
import { plainPress, PRESS } from "/runtime/lib/keys.js";
import {
  loadMarkdown,
  markdownFileFragment,
  markdownSourceOffset,
} from "/runtime/lib/markdown.js";
import { MAX_EDIT_LENGTH } from "/runtime/lib/text-alignment.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import { syntaxLanguageNames } from "/runtime/lib/syntax-languages.js";
import { ensureSyntaxLanguage, syntax } from "/runtime/lib/syntax-tokens.js";
import { textWidth } from "/runtime/lib/text-width.js";
import { WALK } from "/runtime/lib/widget-events.js";
import { diffArrays } from "/vendor/array-diff.esm.js";
import type { DataTextDocument as DocumentValue } from "../../../browser/types/contract.js";

// A fragment's words, as a heading's address spells them (`headingSlugs`).
const slugWords = (fragment: string) => {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
};

// A node of a rendering as its markup, the same for nodes that draw the same.
const drawnMarkup = (node: Node) =>
  node instanceof Element ? node.outerHTML : `${node.nodeType}:${node.textContent}`;

// The key a place of the Markdown preview takes before its name (`lfElementsFor`).
const PLACE = "preview:";

// The blocks of the Markdown preview a reader points at, each a comment target of its
// own (`data-lf-passage`), as a block with an id is on the page: its paragraphs,
// headings, code blocks, terms and captions, each list item whose words no paragraph
// holds, and each table whole, nothing in it a target of its own. A quote's or a list
// item's paragraphs are its blocks, so pointing names one target however it is reached.
const BLOCKS =
  ":is(p, h1, h2, h3, h4, h5, h6, pre, dt, dd, summary, figcaption, li:not(:has(> p))):not(table *), table:not(table *)";

// Each reading shows the same document whatever text its source holds, so its key is
// also its identity (records/projection/data.js), with the file's where the value names
// one, since one document can show several files in turn, as an editor's open file. A
// comment on a passage then follows the passage's words across replacements, stays
// marked while they still stand, and stays with the file it was made on.
const marks = (key: string, file: string | null) => ({
  "data-lf-datum": key,
  "data-lf-identity": file ? `${key}:${file}` : key,
});

// Each picture of the Markdown preview is a datum of its own, keyed by the path the
// file gives it, with a count after a path an earlier picture took. A picture has no
// words for a comment to quote, so a comment on the README's chart names the chart,
// and follows it by its path across new texts, where it would otherwise name the whole
// preview.
function markPictures(content: ParentNode, file: string | null) {
  const taken = new Map<string, number>();
  for (const picture of content.querySelectorAll("img[src]")) {
    const path = picture.getAttribute("src") ?? "";
    const count = (taken.get(path) ?? 0) + 1;
    taken.set(path, count);
    const key = `picture:${path}${count > 1 ? `#${count}` : ""}`;
    for (const [name, value] of Object.entries(marks(key, file)))
      picture.setAttribute(name, value);
  }
}

// A heading's address in a file, as GitHub writes it for a link from the file to the
// heading: its words lowercased, without punctuation, each space a hyphen, and a count
// after an address an earlier heading took (github-slugger).
function headingSlugs(headings: Iterable<Element>) {
  const slugs = new Map<string, Element>();
  const taken = new Map<string, number>();
  for (const heading of headings) {
    const base = heading.textContent
      .toLowerCase()
      .replace(
        /[^\p{Letter}\p{Mark}\p{Decimal_Number}\p{Letter_Number}\p{Connector_Punctuation} -]/gu,
        "",
      )
      .replace(/ /g, "-");
    let slug = base;
    while (taken.has(slug)) {
      const count = (taken.get(base) ?? 0) + 1;
      taken.set(base, count);
      slug = `${base}-${count}`;
    }
    taken.set(slug, 0);
    slugs.set(slug, heading);
  }
  return slugs;
}

// The text a value holds, its file's name, and the file it names: its stable key where
// it gives one, else its name.
const textOf = (value: DocumentValue | null) =>
  typeof value === "string" ? value : (value?.text ?? "");
const nameOf = (value: DocumentValue | null) =>
  typeof value === "string" ? null : (value?.name ?? null);
const fileOf = (value: DocumentValue | null) =>
  typeof value === "string" ? null : (value?.key ?? value?.name ?? null);

// The candidates of a `srcset`, each its URL and its size, as `640w` or `2x`: a URL runs
// to HTML's whitespace, and a comma it ends with, or the first after its size, ends the
// candidate (HTML's "parse a srcset attribute").
function srcsetCandidates(srcset: string) {
  const candidates: [string, string][] = [];
  let at = 0;
  while (at < srcset.length) {
    const start = srcset.slice(at).search(/[^\t\n\f\r ,]/);
    if (start < 0) break;
    at += start;
    const end = at + srcset.slice(at).search(/[\t\n\f\r ]|$/);
    const url = srcset.slice(at, end);
    at = end;
    if (url.endsWith(",")) {
      candidates.push([url.replace(/,+$/, ""), ""]);
      continue;
    }
    const comma = srcset.indexOf(",", at);
    const stop = comma < 0 ? srcset.length : comma;
    candidates.push([url, srcset.slice(at, stop).trim()]);
    at = stop + 1;
  }
  return candidates;
}

// The places in a Markdown file a link of the file can name, as GitHub's rendering
// answers it: each heading by its address (`headingSlugs`), and each element the file
// names by `id` or `name`, as `<a name="top">`, by that name (`data-lf-place`), which
// the preview carries rather than give the page the file's ids (`preparePreview`).
function filePlaces(root: ParentNode) {
  const places = headingSlugs(root.querySelectorAll("h1, h2, h3, h4, h5, h6"));
  for (const element of root.querySelectorAll("[data-lf-place]")) {
    const name = element.getAttribute("data-lf-place") ?? "";
    if (!places.has(name)) places.set(name, element);
  }
  return places;
}

// Rows per run: several times the lines a document's box shows, so the runs in view
// are cheap to draw and colour, and a megabyte of text makes about 150 runs.
const RUN = 128;

// A text as the listing draws it, a row a line: each line without its ending (`text`),
// and the ending after it (`endings`). A row holds both, exactly as the source has
// them, so the listing's text is the source, a final newline (or its absence) included.
type Lines = { text: readonly string[]; endings: readonly string[] };
const lines = (source: string): Lines => ({
  text: source.split(/\r\n|\r|\n/),
  endings: source.match(/\r\n|\r|\n/g) ?? [],
});

// How many lines a text holds, as `lines` splits it, counted without splitting it, so
// the view counts a long text's lines on each draw for little. Exported for its test.
export function lineCount(source: string) {
  let count = 1;
  for (let at = 0; at < source.length; at++) {
    const code = source.charCodeAt(at);
    if (code === 10) count++;
    else if (code === 13) {
      count++;
      if (source.charCodeAt(at + 1) === 10) at++;
    }
  }
  return count;
}

/** The words of row `at` of `drawn`. */
const words = ({ text, endings }: Lines, at: number) =>
  (text[at] ?? "") + (endings[at] ?? "");

/** A new row holding `words`. */
function row(words: string) {
  const row = document.createElement("div");
  if (words) row.append(words);
  return row;
}

// The source's rows as the listing draws them, in `code`, the view's, which owns the
// native reach stop inside the `pre`, which owns scroll and provenance: in runs of
// `RUN` (`run`). Returns the line each run starts on. A row's number is its place,
// counted in the stylesheet.
function fill(code: HTMLElement, drawn: Lines) {
  const starts = [];
  const runs = [];
  for (let first = 0; first < drawn.text.length; first += RUN) {
    const count = Math.min(RUN, drawn.text.length - first);
    const held = run(count);
    for (let at = first; at < first + count; at++) held.append(row(words(drawn, at)));
    number(held.firstElementChild, first);
    runs.push(held);
    starts.push(first);
  }
  code.append(...runs);
  return starts;
}

// Every number takes the width of the text's widest one, so every row's text starts at
// the same x.
const digits = (count: number) => `${String(count).length}`;

// A run for `count` rows: a box the browser skips while it is out of view
// (`content-visibility: auto`). The browser styles and lays out a skipped run only when
// it comes into view, a search lands in it, or a script measures it, and its text stays
// in the DOM for find-in-page, selection, copy and comments. With every row styled on
// each change to the page, a few megabytes of text would take seconds and gigabytes of
// memory to draw. A lone run stays drawn (text-document.css): skipping it
// buys nothing, and its rows would stand undrawn for the frames after the document
// scrolls into view.
function run(count: number) {
  const run = document.createElement("div");
  run.className = "lf-text-document-run";
  // A line a row until the drawn listing says how long a line is (`sizeRuns`).
  run.style.containIntrinsicBlockSize = `auto ${count}lh`;
  return run;
}

// A run counts its numbers on from its first line, which its first row holds
// (`--lf-lines-before`, text-document.css). Held by the run, it would reach every row,
// and a line added at the top of a long text would have Firefox, which styles the rows
// of runs it skips, restyle all of them. A row no longer first keeps a number the
// stylesheet doesn't read.
function number(row: Element | null | undefined, first: number) {
  if (row instanceof HTMLElement)
    row.style.setProperty("--lf-lines-before", `${first}`);
}

/** The place of the run holding line `line`, from the runs' first lines. */
function runAt(firsts: readonly number[], line: number) {
  let low = 0;
  let high = firsts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (firsts[middle]! <= line) low = middle;
    else high = middle - 1;
  }
  return low;
}

// What a new text changes in the rows of `before`, each change `{at, removed, to,
// added}`: the `removed` rows from row `at` give way to the `added` rows of `after` from
// row `to`, in order, from a walk over whole rows capped as the runtime's text alignment
// is; null where a rewrite runs past the cap (`refill`). Two rows are the same where
// their lines and endings are. Exported for its test.
type Change = { at: number; removed: number; to: number; added: number };
export function changes(
  before: Lines,
  after: Lines,
  maxEditLength: number = MAX_EDIT_LENGTH,
): Change[] | null {
  const walked = diffArrays([...before.text.keys()], [...after.text.keys()], {
    comparator: (old: number, now: number) =>
      before.text[old] === after.text[now] &&
      before.endings[old] === after.endings[now],
    maxEditLength,
  });
  if (!walked) return null;
  const found: Change[] = [];
  let at = 0;
  let to = 0;
  for (const { count = 0, added, removed } of walked) {
    if (!added && !removed) {
      at += count;
      to += count;
      continue;
    }
    // jsdiff puts a removed run before the added run that replaces it.
    let change = found.at(-1);
    if (!change || change.at + change.removed !== at || change.to + change.added !== to)
      found.push((change = { at, removed: 0, to, added: 0 }));
    if (removed) {
      change.removed += count;
      at += count;
    } else {
      change.added += count;
      to += count;
    }
  }
  return found;
}

// Makes the rows on the page (`code`) the rows of `after`, by `found` (`changes`), and
// returns the runs whose rows changed. A row a change replaces keeps its node, and
// takes the new row's words as its text's least edit (`setRenderedChildren`), so a
// selection in the words it keeps stays; a row past the new ones leaves, and a new row
// past the old ones stands beside the last it follows, or before the row after it.
// The changes apply last to first, so each finds its rows by the runs' first lines as
// they were. Runs are a drawing boundary, not a row's place: lines added or removed
// leave every other run's rows where they were (`regroup`). Rejected: reconciling over
// every row and moving rows so each run holds `RUN`, which makes a one-line rewrite of a
// long text a pass over every row, and carries the lines added across each later run's
// edge, the runtime hearing each row move. `firsts` is the line each run starts on.
function rewrite(
  code: Element,
  found: readonly Change[],
  after: Lines,
  shown: Set<Element>,
  firsts: readonly number[],
) {
  const runs = [...code.children];
  const heads = runs.map((held) => held.firstElementChild);
  const touched = new Set<Element>();
  for (const { at, removed, to, added } of [...found].reverse()) {
    let place = runAt(firsts, at);
    let held = runs[place]!;
    let next: Element | null = held.children[at - firsts[place]!] ?? null;
    let last: Element | null = null;
    for (let line = 0; line < removed; line++) {
      while (!next && place + 1 < runs.length)
        next = (held = runs[++place]!).firstElementChild;
      if (!next) break;
      const old = next;
      next = old.nextElementSibling;
      touched.add(held);
      if (line < added) {
        const now = words(after, to + line);
        setRenderedChildren(old, now ? [document.createTextNode(now)] : []);
        last = old;
      } else old.remove();
    }
    if (added <= removed) continue;
    const rows = [];
    for (let line = removed; line < added; line++)
      rows.push(row(words(after, to + line)));
    if (last) last.after(...rows);
    else if (next) next.before(...rows);
    else held.append(...rows);
    touched.add(last?.parentElement ?? next?.parentElement ?? held);
  }
  return regroup(code, runs, touched, shown, firsts, heads);
}

// Past the line walk's cap, each run reconciles its rows with as many of the new
// text's rows at its place (`setRenderedChildren`), and runs of `RUN` hold the rows the
// new text adds past the old ones. The reconciliation finds a row's words wherever they
// stand in its run, so a selection on lines a rewrite reindented and moved a line stays
// on its words; patched row by row, each row took the words of the line before it.
// The cap spares a walk to the end of a large text rewritten throughout.
function refill(
  code: Element,
  after: Lines,
  shown: Set<Element>,
  firsts: readonly number[],
) {
  const runs = [...code.children];
  const heads = runs.map((held) => held.firstElementChild);
  const count = after.text.length;
  let line = 0;
  for (const held of runs) {
    const rows = [];
    const first = line;
    for (const end = Math.min(line + held.childElementCount, count); line < end; line++)
      rows.push(row(words(after, line)));
    // The reconciliation gives each row the new row's attributes, so the first carries
    // its number in: patched bare, it lost the number, and where the run kept its first
    // line and first row, nothing numbered it again (`regroup`).
    number(rows[0], first);
    setRenderedChildren(held, rows);
  }
  const added: Element[] = [];
  for (; line < count; line += RUN) {
    const held = run(0);
    for (let at = line; at < Math.min(line + RUN, count); at++)
      held.append(row(words(after, at)));
    added.push(held);
  }
  const all = [...runs, ...added];
  return regroup(code, all, new Set(all), shown, firsts, heads);
}

// Puts the runs (`runs`, in order) in `code` after a rewrite, numbers each whose first
// line or first row changed (`number`), and returns the runs whose rows changed
// (`touched`) and the line each run now starts on (`starts`). A run
// the rewrite `touched` folds onto the end of the run before it where the two fit in
// `RUN` rows, or where it fell under a quarter of `RUN`, and one it filled to twice
// `RUN` splits into runs of `RUN`. So the runs a session's rewrites leave are bounded by
// the text's size rather than the session's length. Both move rows (`setChildLists`,
// which keeps a selection in a
// row it moves), and a moved row lands only at a run's end or in a run the split has
// just made, never at the head of a run the page holds: Chromium drops the line number
// of a row `moveBefore` puts first in a run it skips, and numbers the rows after it
// from 1 (notes/browser-support.md). A run the browser draws (`shown`) passes that on to
// the runs its rows move into, since the browser reports their drawing only after the
// frame. `firsts` and `heads` are the first line and first row of each run before the
// rewrite.
function regroup(
  code: Element,
  runs: readonly Element[],
  touched: Set<Element>,
  shown: Set<Element>,
  firsts: readonly number[],
  heads: readonly (Element | null)[],
) {
  const was = new Map(runs.map((held, at) => [held, at]));
  // A run's rows: counted where the rewrite touched it, and otherwise known from where
  // it and the run after it started, so a rewrite counts only the rows it touched.
  const size = (held: Element) => {
    const at = was.get(held) ?? -1;
    const next = firsts[at + 1];
    return touched.has(held) || at < 0 || next === undefined
      ? held.childElementCount
      : next - firsts[at]!;
  };
  // Each run that stays, with its rows where they change.
  const folded: [Element, Element[] | null][] = [];
  for (const held of runs) {
    const before = folded.at(-1);
    if (!touched.has(held) || !before) {
      if (size(held)) folded.push([held, null]);
      continue;
    }
    const count = held.childElementCount;
    if (!count) continue;
    const together = (before[1]?.length ?? size(before[0])) + count;
    if (count < RUN / 4 || together <= RUN) {
      before[1] = [...(before[1] ?? before[0].children), ...held.children];
      touched.add(before[0]);
      if (shown.has(held)) shown.add(before[0]);
    } else folded.push([held, null]);
  }
  const placed: [Element, Element[] | null][] = [];
  for (const [held, moved] of folded) {
    const rows =
      moved ??
      (touched.has(held) && held.childElementCount >= 2 * RUN
        ? [...held.children]
        : null);
    if (!rows || rows.length < 2 * RUN) {
      placed.push([held, moved]);
      continue;
    }
    // A short last part stays with the one before it.
    for (let first = 0; first < rows.length;) {
      const end = rows.length - first < RUN + RUN / 4 ? rows.length : first + RUN;
      const part = first ? run(0) : held;
      placed.push([part, rows.slice(first, end)]);
      touched.add(part);
      if (shown.has(held)) shown.add(part);
      first = end;
    }
  }
  const kept = placed.map(([held]) => held);
  const lists: [Element, Element[]][] = [];
  for (const [held, rows] of placed) if (rows) lists.push([held, rows]);
  if (
    kept.length !== code.childElementCount ||
    kept.some((held, at) => code.children[at] !== held) ||
    lists.length
  )
    setChildLists([[code, kept], ...lists]);
  const starts = [];
  let line = 0;
  for (const held of kept) {
    const at = was.get(held) ?? -1;
    if (firsts[at] !== line || heads[at] !== held.firstElementChild)
      number(held.firstElementChild, line);
    starts.push(line);
    line += size(held);
  }
  return { touched: new Set(kept.filter((held) => touched.has(held))), starts };
}

// The runs of `code` that its `pre` and the window show, found by their boxes, which a
// run has whether or not the browser draws its rows.
function runsInView(code: Element) {
  const box = code.parentElement?.getBoundingClientRect();
  const runs = [...code.children];
  if (!box) return [];
  const top = Math.max(box.top, 0);
  const bottom = Math.min(box.bottom, innerHeight);
  let low = 0;
  let high = runs.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (runs[middle]!.getBoundingClientRect().bottom <= top) low = middle + 1;
    else high = middle;
  }
  const shown = [];
  for (const run of runs.slice(low)) {
    if (run.getBoundingClientRect().top >= bottom) break;
    shown.push(run);
  }
  return shown;
}

// How many characters a line of the listing holds, and a tab's width in them: a row's
// text box over the average advance of the first run's one-line rows, as drawn. The
// face drawn need not be the one named: a freshly started Firefox sets the listing in a
// proportional fallback until its font list loads, seconds later. Null while the rows
// aren't drawn, as in a closed tab, which is asked before any box: Chromium lays a
// closed tab's rows out to answer for their width.
type LineLength = { columns: number; tab: number };
function lineColumns(code: Element): LineLength | null {
  const rows = [...(code.firstElementChild?.children ?? [])];
  const first = rows[0];
  if (!(first instanceof HTMLElement) || !code.checkVisibility() || !first.clientWidth)
    return null;
  const style = getComputedStyle(first);
  const line = parseFloat(style.lineHeight);
  const range = document.createRange();
  let width = 0;
  let characters = 0;
  for (const row of rows) {
    const text = row.textContent.replace(/\r?\n$/, "");
    if (text.length < 8 || text.includes("\t")) continue;
    if (row.getBoundingClientRect().height > line * 1.5) continue;
    range.selectNodeContents(row);
    width += range.getBoundingClientRect().width;
    characters += text.length;
    if (characters > 1000) break;
  }
  const face = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const advance = characters ? width / characters : textWidth("0", face);
  const room =
    first.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return {
    columns: Math.max(1, Math.floor(room / advance)),
    tab: parseFloat(style.tabSize) || 8,
  };
}

// The lines a row takes in a line of `columns` characters, broken as `pre-wrap` breaks
// it: after a space, where the spaces past a line's end hang, and within a word longer
// than a line. A tab counts `tab` characters.
function rowLines(row: string, columns: number, tab: number) {
  if (row.length <= columns && !row.includes("\t")) return 1;
  let lines = 1;
  let used = 0;
  for (const piece of row.replaceAll("\t", " ".repeat(tab)).split(/(?<= )(?=[^ ])/)) {
    const word = piece.trimEnd().length;
    if (used && used + word > columns) {
      lines++;
      used = 0;
    }
    if (word > columns) {
      lines += Math.ceil(word / columns) - 1;
      used = word % columns || columns;
      used += piece.length - word;
    } else used += piece.length;
  }
  return lines;
}

// The height the browser gives each run until it draws it, in lines (`rowLines`). That
// is exact for a monospaced face and close for any other. A run the browser has drawn
// keeps its drawn height (`auto`). Estimated a line a row, wrapped text was thousands
// of pixels short, and End, a drag to the bottom and travel to a line each stopped
// short as the runs they passed took their real heights.
//
// A skipped run keeps the height it was last drawn at, whatever its size says, until
// its style resolves with neither `auto` nor `content-visibility: auto`. Chromium,
// Firefox and WebKit all do so, though css-sizing-4 says otherwise
// (notes/browser-support.md). Narrowed after its last runs were drawn, a long text
// can leave End short. So when the line length changes, each run the
// browser has `drawn` that is skipped now resolves its style once as `hidden` without
// `auto`, and takes both back before anything is drawn. Only those runs, since
// resolving every resized run costs Firefox far more on a large text.
// A rewrite sizes only the runs whose rows it changed (`only`).
function sizeRuns(
  code: Element,
  text: readonly string[],
  starts: readonly number[],
  { columns, tab }: LineLength,
  drawn?: WeakSet<Element>,
  only?: ReadonlySet<Element>,
) {
  const resized: [HTMLElement, number][] = [];
  for (const [place, run] of [...code.children].entries()) {
    if (!(run instanceof HTMLElement) || (only && !only.has(run))) continue;
    let lines = 0;
    for (
      let at = starts[place] ?? 0, end = starts[place + 1] ?? text.length;
      at < end;
      at++
    )
      lines += rowLines(text[at] ?? "", columns, tab);
    if (run.style.containIntrinsicBlockSize !== `auto ${lines}lh`)
      resized.push([run, lines]);
  }
  const forgetting = resized.filter(
    ([run]) =>
      drawn?.has(run) &&
      run.firstElementChild?.checkVisibility({
        contentVisibilityAuto: true,
      }) === false,
  );
  for (const [run, lines] of forgetting) {
    drawn?.delete(run);
    run.style.contentVisibility = "hidden";
    run.style.containIntrinsicBlockSize = `${lines}lh`;
  }
  for (const [run] of forgetting) getComputedStyle(run).contentVisibility;
  for (const [run] of forgetting) run.style.removeProperty("content-visibility");
  for (const [run, lines] of resized)
    run.style.containIntrinsicBlockSize = `auto ${lines}lh`;
}

// Each token colour's highlight, registered once for every document in the page and
// named by the token theme's colour variable, which text-document.css paints. A
// highlight paints only what doesn't change layout (css-highlight-api-1), so a token
// keeps its theme colour but not its font style: a comment, italic in a code block,
// stands upright here. A token whose colour is no variable, or that has none, has no
// highlight (null). The rules are declared rather than written as each colour first
// appears: Firefox can restyle the whole page for each rule a sheet gains, which beside
// a long document delays even End's scroll.
// They rank under the comment marks (priority -1), whose ink the marked words wear
// however late a colour first appears: at equal priority the highlight registered
// last paints on top, so a string scrolled to after the marks were painted would keep
// its syntax colour inside a violet mark.
const tokenHighlights = new Map<string, Highlight>();
function tokenHighlight(style: { color?: string }) {
  const colour = style.color?.match(/^var\(--lf-([\w-]+)\)$/)?.[1];
  if (!colour) return null;
  let highlight = tokenHighlights.get(colour);
  if (!highlight) {
    highlight = Object.assign(new Highlight(), { priority: -1 });
    CSS.highlights.set(`lf-token-${colour}`, highlight);
    tokenHighlights.set(colour, highlight);
  }
  return highlight;
}

// Syntax colour for the runs the browser draws and their neighbours (`follow`), painted
// over their rows' text as highlights rather than spans, so the rows stay one text each
// and colour costs nothing where the reader isn't looking. A run is tokenized from the
// grammar state the run before it ended in (`syntax`), so a run starting inside a block
// comment or a fenced code block is coloured as the whole text would be. Those states
// are kept, and a run far down whose state isn't known yet is painted at once from a
// fresh state, then again once `walk` has tokenized the runs before it, a slice of the
// main thread at a time: waiting for its state, End on a large text would stand
// uncoloured for seconds. Until then only a construct open across
// the run's first line, such as a docstring, reads wrong. A new text keeps the states
// and the paint of the runs before its first changed line.
type SyntaxState = Awaited<ReturnType<typeof syntax>>["state"];
type Paint = { exact: boolean; ranges: [Highlight, StaticRange][] };
class RunColours {
  /** The state each run starts in, as far down as it is known. */
  states: (SyntaxState | undefined)[] = [undefined];
  painted = new Map<Element, Paint>();
  /** The runs to paint (`follow`). */
  near = new Set<Element>();
  text: readonly string[] = [];
  /** The line each run starts on. */
  starts: readonly number[] = [];
  version = 0;
  queue: Promise<void> = Promise.resolve();
  walking = false;
  readonly lang: string;
  readonly failed: (error: unknown) => void;

  constructor(lang: string, failed: (error: unknown) => void) {
    this.lang = lang;
    this.failed = failed;
  }

  // The text's lines from `from` on are new, and each run now starts on its line in
  // `starts`, which change only here, through a new text. A state stands for its run
  // while the run starts on the line it did and that line comes before the change: the
  // lines before it are the same, so the tokenizer is in the same state there. So the
  // states go from the first run that holds the change, before the new text or after
  // it, or that starts elsewhere, and the paint of the runs from there on with them. A
  // split run's later parts start mid-way through the old run, where no state was kept.
  changed(
    text: readonly string[],
    code: Element,
    from: number,
    starts: readonly number[],
  ) {
    const before = this.starts;
    this.text = text;
    this.starts = starts;
    this.version++;
    let cut =
      from === Infinity ? Infinity : Math.min(runAt(before, from), runAt(starts, from));
    // The states known: through the start of the run holding the change.
    let known = cut + 1;
    for (let at = 0; at <= cut && at < starts.length; at++)
      if (before[at] !== starts[at]) {
        cut = known = at;
        break;
      }
    this.states.length = Math.max(1, Math.min(this.states.length, known));
    const runs = [...code.children];
    this.unpaint(
      [...this.painted.keys()].filter((painted) => {
        const place = runs.indexOf(painted);
        return place < 0 || place >= cut;
      }),
    );
  }

  // Paint the runs the browser draws (`shown`) and the run on either side of each, and
  // no others, so a run scrolling into view is coloured before it shows: Firefox draws
  // a run only once it enters the view, and painted then, its first frame there stood
  // uncoloured.
  follow(code: Element, shown: ReadonlySet<Element>) {
    const runs = [...code.children];
    this.near.clear();
    for (const run of shown) {
      const at = runs.indexOf(run);
      if (at >= 0)
        for (const near of runs.slice(Math.max(0, at - 1), at + 2)) this.near.add(near);
    }
    this.unpaint([...this.painted.keys()].filter((run) => !this.near.has(run)));
    for (const run of this.near) if (!this.painted.has(run)) this.paint(code, run);
    this.walk(code).catch(this.failed);
  }

  paint(code: Element, run: Element) {
    const { version } = this;
    this.queue = this.queue
      .then(() => this.#paint(code, run, version))
      .catch(this.failed);
  }

  // Paints `run` from its state where that is known, else from a fresh one, replacing
  // its paint in the same task, so it never stands uncoloured between the two.
  async #paint(code: Element, run: Element, version: number) {
    const current = () => version === this.version && this.near.has(run);
    if (!current() || this.painted.get(run)?.exact) return;
    const at = [...code.children].indexOf(run);
    if (at < 0) return;
    const exact = at < this.states.length;
    const first = this.starts[at] ?? 0;
    const { tokens, state } = await syntax(
      this.lines(at),
      this.lang,
      exact ? this.states[at] : undefined,
    );
    if (!current() || this.painted.get(run)?.exact) return;
    if (exact && this.states.length === at + 1) this.states.push(state);
    const ranges: [Highlight, StaticRange][] = [];
    const rows = [...run.children];
    // Where each row's text starts in the run's, a newline between rows. An offset at
    // a line's end, its newline's place, stays on its line.
    let row = 0;
    let start = 0;
    const lengths = rows.map((_, index) => this.text[first + index]?.length ?? 0);
    const place = (offset: number) => {
      while (row < rows.length - 1 && offset > start + (lengths[row] ?? 0)) {
        start += (lengths[row] ?? 0) + 1;
        row++;
      }
      const node = rows[row]?.firstChild;
      return (
        node && {
          node,
          offset: Math.min(offset - start, node.textContent?.length ?? 0),
        }
      );
    };
    let offset = 0;
    for (const { text, style } of tokens) {
      const highlight = tokenHighlight(style);
      if (highlight) {
        const from = place(offset);
        const to = place(offset + text.length);
        if (from && to) {
          const range = new StaticRange({
            startContainer: from.node,
            startOffset: from.offset,
            endContainer: to.node,
            endOffset: to.offset,
          });
          highlight.add(range);
          ranges.push([highlight, range]);
        }
      }
      offset += text.length;
    }
    this.unpaint([run]);
    this.painted.set(run, { exact, ranges });
  }

  // Tokenizes the runs before the farthest run near the view whose state isn't known,
  // in order, yielding to input between slices, and paints each near run again once its
  // state is known. One walk at a time; a new text or view steers the walk under way.
  async walk(code: Element) {
    if (this.walking) return;
    this.walking = true;
    try {
      let slice = performance.now();
      for (;;) {
        const runs = [...code.children];
        const known = this.states.length;
        for (const run of this.near) {
          const at = runs.indexOf(run);
          if (at >= 0 && at < known && this.painted.get(run)?.exact === false)
            this.paint(code, run);
        }
        const far = Math.max(-1, ...[...this.near].map((run) => runs.indexOf(run)));
        if (far < known) return;
        const { version } = this;
        const before = known - 1;
        const { state } = await syntax(
          this.lines(before),
          this.lang,
          this.states[before],
        );
        if (version === this.version && this.states.length === known)
          this.states.push(state);
        if (performance.now() - slice > 8) {
          await new Promise((resolve) => setTimeout(resolve));
          slice = performance.now();
        }
      }
    } finally {
      this.walking = false;
    }
  }

  // The lines of the run at `at`, as the tokenizer reads them, found by where it and
  // the next run start: counted from each run's rows instead, colouring the way to the
  // end of a long text would count every row before each run it tokenized, which
  // Chromium does one child at a time.
  lines(at: number) {
    return this.text
      .slice(this.starts[at] ?? 0, this.starts[at + 1] ?? this.text.length)
      .join("\n");
  }

  // Takes the paint off `runs`. Each highlight it touches is rebuilt from the ranges it
  // keeps rather than losing each of its ranges in turn: Firefox finds a range to delete
  // by walking the highlight's list, so taking runs off it range by range can hold a
  // frame. The highlights hold only the ranges of the runs in
  // view and beside them, since a fold takes a closed tab's out (`fold`), so the rebuild
  // costs what the window shows.
  unpaint(runs: Iterable<Element>) {
    const gone = new Map<Highlight, Set<AbstractRange>>();
    for (const run of runs) {
      for (const [highlight, range] of this.painted.get(run)?.ranges ?? []) {
        const ranges = gone.get(highlight) ?? new Set();
        gone.set(highlight, ranges.add(range));
      }
      this.painted.delete(run);
    }
    for (const [highlight, ranges] of gone) {
      const kept = [...highlight].filter((range) => !ranges.has(range));
      highlight.clear();
      for (const range of kept) highlight.add(range);
    }
  }

  clear() {
    this.version++;
    this.near.clear();
    this.unpaint([...this.painted.keys()]);
  }
}

// First draws the page doesn't show, as in a closed tab, made once it has presented, one
// a task in the order their documents asked (`show`). A comment on a document's data
// stands on the document until the page presents its draw (records/projection/data.js).
const drawingLater: { readings: Readings; args: ReadingArgs; rendering: number }[] = [];
let drawingAfterPresentation: Promise<void> | null = null;
function drawLater(readings: Readings, args: ReadingArgs, rendering: number) {
  drawingLater.push({ readings, args, rendering });
  drawingAfterPresentation ??= afterPresentation(async () => {
    for (let next; (next = drawingLater.shift());) {
      await new Promise((resolve) => setTimeout(resolve));
      if (next.rendering !== next.readings.rendering) continue;
      await next.readings.show(next.args, true);
    }
    drawingAfterPresentation = null;
  });
}

// What the drawing reads: the value to draw, compared as itself, since Leaf names the
// snapshot that supplied a drawing by the value it set (`drawn`); the value the view
// names now, which the Model holds, undefined until the first draw (`Drew`); the
// preview's kind; the language the source is coloured in; the element's id, which the
// preview's links to its places name; and whether `for` names a widget whose file the
// preview may edit.
const Value = strictRef(
  (value: unknown): value is DocumentValue =>
    typeof value === "string" || (typeof value === "object" && value !== null),
);
const Drawn = Schema.UndefinedOr(Schema.NullOr(Value));
const ReadingArgs = Schema.Struct({
  value: Schema.NullOr(Value),
  drawn: Drawn,
  preview: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  id: Schema.String,
  follows: Schema.Boolean,
});
type ReadingArgs = typeof ReadingArgs.Type;
type DrawnValue = typeof Drawn.Type;

const TabKey = Schema.Literals(["preview", "source"]);
type TabKey = typeof TabKey.Type;

const LANGUAGE_CLASS = /(?:^|\s)language-(\S+)/;
const classLanguage = (cls: string | undefined): string | null | undefined => {
  const name = cls?.match(LANGUAGE_CLASS)?.[1];
  if (!name) return undefined;
  return Object.hasOwn(syntaxLanguageNames, name) ? syntaxLanguageNames[name] : null;
};

const preLanguageCache = new WeakMap<SourceElement, string | null | undefined>();
function preCodeLanguage(pre: SourceElement): string | null | undefined {
  if (preLanguageCache.has(pre)) return preLanguageCache.get(pre);
  let found: string | null | undefined;
  if (pre.markup !== undefined) {
    const scratch = document.createElement("pre");
    scratch.innerHTML = pre.markup;
    found = classLanguage(
      scratch.querySelector(":scope > code")?.getAttribute("class") ?? undefined,
    );
  } else {
    const code = pre.children.find(
      (node): node is SourceElement => typeof node !== "string" && node.tag === "code",
    );
    found = classLanguage(code?.attrs.class);
  }
  preLanguageCache.set(pre, found);
  return found;
}

function sourceCodeLanguage(
  attrs: Readonly<Record<string, string>> | undefined,
  children: readonly SourceNode[] | undefined,
): string | null | undefined {
  const pre = children?.find(
    (node): node is SourceElement => typeof node !== "string" && node.tag === "pre",
  );
  const fromPre = pre ? preCodeLanguage(pre) : undefined;
  return fromPre === undefined ? classLanguage(attrs?.class) : fromPre;
}

export const TextDocumentMessage = UiSchema.TaggedEnum({
  Drew: { value: Schema.NullOr(Value) },
  Settled: { value: Schema.NullOr(Value) },
  PressedMore: {},
  HeldSource: { block: Schema.String },
  Overflowed: { overflows: Schema.Boolean },
  EditedAtLine: { key: Schema.String, line: Schema.Number, name: Schema.String },
  PickedTab: { tab: TabKey, focus: Schema.Boolean },
  FocusedTab: { tab: TabKey },
  RevealedTab: { tab: TabKey },
});
type Msg = typeof TextDocumentMessage.Type;

// The drawing of one root, on the figure its view drew: the listing's rows, the
// preview's blocks or frame, their colour and their measures (the header's "How it is
// drawn"). It stands for the Mount's lifetime, and `close` releases what it holds.
class Readings {
  rendering = 0;
  readonly host: HTMLElement;
  readonly code: HTMLElement;
  readonly pre: HTMLElement;
  readonly listing: HTMLElement;
  readonly preview: HTMLElement | null;
  readonly panels: { preview: HTMLElement; source: HTMLElement } | null;
  readonly signal: AbortSignal;
  #controller = new AbortController();
  // Whether the rows stand: a document the page doesn't show draws them later
  // (`drawLater`).
  built = false;
  /** The text the listing draws. */
  lines: Lines = { text: [], endings: [] };
  // The line each run starts on, counted as the runs are made or regrouped (`fill`,
  // `regroup`) rather than from their rows when a run's lines are read (`RunColours`).
  starts: readonly number[] = [];
  lineLength: LineLength | null = null;
  // The runs the browser has drawn since they last forgot a height (`sizeRuns`).
  drawn = new WeakSet<Element>();
  // The runs the browser draws now, which syntax colour paints (`RunColours`), while
  // the listing has a box (`listed`), so a document in a tab closed since the page
  // loaded takes no colour.
  shown = new Set<Element>();
  listed = false;
  colours: RunColours | null = null;
  // Whether the preview has shown, which gives the Source tab its height (`holdSource`).
  previewShown = false;
  // The markup each block of the Markdown preview was drawn from (`preparePreview`).
  drawnFrom = new WeakMap<Node, string>();
  // The value the Markdown preview draws, set in the task that draws it, so a gesture
  // on the preview reads the text it shows though a newer value is still drawing.
  previewed: DocumentValue | null = null;
  // Whether the latest first click on the Markdown preview went to a link or control in
  // it, which a double-click there must not begin with (`editAtLine`).
  clickedControl = false;
  // The value the view names, from the Model (`Drew`), and the `show` whose value it is
  // to name next: its writing of the rows, which `follow` runs in the draw that names
  // it, and its wait, which `settle` ends once that draw has committed.
  named: DrawnValue = undefined;
  #waiting: {
    value: DocumentValue | null;
    write: () => void;
    done: () => void;
  } | null = null;
  // The box the page first painted, which the first drawing's measure reads
  // (`holdSource`).
  firstBox: number | null = null;
  // The wait for the HTML preview's frame to load the text it was last given
  // (`followFrame`).
  frameText: string | null = null;
  finishFrame: (() => void) | null = null;
  frameLoaded: Promise<void> | undefined;
  // A new width gives the listing's lines another length, and its runs another height.
  // So can a new face, which shows where a drawn run changes height. The runs are
  // sized again in the next frame, outside the observer's delivery: sized in it as
  // Firefox's face arrives, they would resize the code it watches, and Firefox can
  // report the notification it couldn't deliver as an error. A document the page shows
  // is sized as it draws (`show`), so the observer's first delivery already sees its
  // runs at their lines' heights; left to the next frame, Firefox can report a loop of
  // undelivered notifications for a long document.
  // A hidden one is sized by the observer once its listing has a box: measured as each
  // document drew, every closed tab's listing would be a read of the page's layout, and
  // Chromium's answer can take longer for each document drawn before it.
  sizes = sizeObserver((entries) => {
    for (const { target, contentRect } of entries)
      if (target === this.listing) this.list(contentRect.width > 0);
    nextFrame(() => {
      if (this.signal.aborted) return;
      this.refit();
      this.holdSource();
      this.measureMore();
    });
  });
  // The rows meet the `pre` while it shows them, and stop as a fold closes over them
  // (`fold`), or as the document leaves the page.
  sight: IntersectionObserver;
  readonly figure: HTMLElement;
  readonly send: (message: Msg) => void;
  args: ReadingArgs;

  constructor(
    figure: HTMLElement,
    parts: {
      listing: HTMLElement;
      pre: HTMLElement;
      code: HTMLElement;
      preview: HTMLElement | null;
    },
    send: (message: Msg) => void,
    args: ReadingArgs,
  ) {
    this.figure = figure;
    this.send = send;
    this.args = args;
    this.signal = this.#controller.signal;
    this.host = figure.closest<HTMLElement>("lf-text-document")!;
    this.listing = parts.listing;
    this.pre = parts.pre;
    this.code = parts.code;
    this.preview = parts.preview;
    const source = this.listing.parentElement;
    const shown = this.preview?.parentElement;
    this.panels =
      shown && source && source !== figure ? { preview: shown, source } : null;
    if (this.panels) this.firstBox = this.host.getBoundingClientRect().height;
    this.sight = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting === false) this.fold();
      },
      { root: this.pre },
    );
    const { signal } = this;
    this.code.addEventListener(
      "contentvisibilityautostatechange",
      (event) => {
        const { skipped, target } = event as ContentVisibilityAutoStateChangeEvent;
        if (!(target instanceof Element)) return;
        if (!skipped) this.drawn.add(target);
        if (target.parentElement !== this.code) return;
        // A run reported skipped while it stands in view stays shown, read off the
        // boxes as `list` reads them. As a tab opens again, Chromium reports the runs
        // in view skipped before it draws them, and its report that they draw can
        // come after the frame that does.
        if (skipped) {
          if (runsInView(this.code).includes(target)) return;
          this.shown.delete(target);
        } else this.shown.add(target);
        this.colourShown();
      },
      { capture: true, signal },
    );
    const drawn = this.preview;
    if (drawn instanceof HTMLDivElement) {
      // A first click is read as it descends, since a link's own handler may stop it.
      // `aimedAt` answers null for a click on selected words, where a double-click may
      // also begin.
      drawn.addEventListener(
        "click",
        (event) => {
          if (event.detail !== 1) return;
          const aim = aimedAt(event, drawn);
          this.clickedControl = aim !== null && aim !== drawn;
        },
        { capture: true, signal },
      );
      // A double-click's second press selects no word, which would stand selected in
      // the preview as the editor takes the caret.
      drawn.addEventListener(
        "mousedown",
        (event) => {
          if (event.detail > 1 && !this.clickedControl && this.wordsAt(event))
            event.preventDefault();
        },
        { signal },
      );
      drawn.addEventListener("dblclick", (event) => this.editAtLine(event), {
        signal,
      });
    }
    declare(figure, { lfElementsFor: (key) => this.elementsFor(key) });
  }

  // A key names a reading's datum (`marks`), or, after `preview:`, a heading of the
  // Markdown preview by its address in the file (`headingSlugs`), so a heading's
  // address never takes a datum's.
  elementsFor(key: string): Element[] {
    const preview = this.preview;
    if (key.startsWith(PLACE)) {
      if (!(preview instanceof HTMLDivElement)) return [];
      const place = filePlaces(preview).get(key.slice(PLACE.length));
      return place ? [place] : [];
    }
    const datum = this.host.querySelector(`[data-lf-datum="${CSS.escape(key)}"]`);
    return datum ? [datum] : [];
  }

  close() {
    this.rendering++;
    this.#controller.abort();
    this.#waiting?.done();
    this.#waiting = null;
    this.finishFrame?.();
    this.sizes.disconnect();
    this.sight.disconnect();
    this.colours?.clear();
    this.shown.clear();
  }

  // The Source tab takes the preview's height once the preview has shown, so switching
  // to it moves nothing below the document. A closed tab lays out nothing it holds
  // (`hidden`), so the height is read while the preview shows, after
  // each of its resizes. A document drawn on Source, as after a reload, never showed
  // its preview; it keeps the box the page first painted (`firstBox`), the written
  // source's (text-document.css), so the draw moves nothing either. Either reaches the
  // Source tab before the frame paints, through the view (`previewBlock`).
  holdSource(firstBox: number | null = null) {
    const { preview, panels } = this;
    if (!preview || !panels) return;
    let measured;
    if (!panels.preview.hidden) {
      measured = preview.getBoundingClientRect().height;
      this.previewShown = true;
    } else if (firstBox !== null)
      measured =
        panels.source.getBoundingClientRect().height +
        firstBox -
        this.host.getBoundingClientRect().height;
    else return;
    this.send(TextDocumentMessage.HeldSource({ block: layoutPx(measured) }));
  }

  // The press shows while the document's text runs past its bound: its preview's,
  // where it has one, or its listing's. Once the preview has shown, the Source tab
  // takes its height, so the press follows the preview alone: it stays as the reader
  // switches tabs and the page holds still, and a source longer than its preview
  // scrolls without one. A document drawn on its Source tab, as after a reload,
  // measures that tab until its preview shows. A closed reading keeps the press as it
  // stood, since measuring it would lay out what the browser skips. The stylesheet
  // hides the press where the document fills a pane or follows its end, since there
  // the box that scrolls is the reading (text-document.css).
  measureMore() {
    const { panels } = this;
    const box = !panels ? this.pre : this.previewShown ? panels.preview : panels.source;
    if (!box.hidden)
      this.send(
        TextDocumentMessage.Overflowed({
          overflows: box.scrollHeight > box.clientHeight + 1,
        }),
      );
  }

  // As the listing takes a box, the runs it shows are read off their boxes
  // (`runsInView`), since the browser reports which runs it draws only after the frame;
  // without a box it shows none. Kept from before a fold instead, the runs a rewrite
  // made while the fold was shut, which hold the lines now in view, stood uncoloured
  // for a frame or two as it opened.
  list(listed: boolean) {
    if (listed === this.listed) return;
    this.listed = listed;
    this.shown.clear();
    if (listed && this.built)
      for (const run of runsInView(this.code)) this.shown.add(run);
    this.colourShown();
  }

  // A fold closing over the listing, a closed tab's panel or a shut details, takes the
  // colour of its runs out of the highlights every document shares. The fold makes the
  // runs `visible` (text-document.css), so they report nothing as it closes, but the
  // rows stop meeting their `pre`, which an intersection observer reports after the
  // frame (`sight`). Kept, the colour of every tab a reader had opened would stand in
  // those highlights for the rest of the session, and the ranges they hold, growing with
  // each tab opened, would slow uncolouring (`unpaint`) and hit tests at every scroll
  // step. A size
  // observer reports only a change from the size it last reported, and the fold opens
  // at that size, so the listing is observed afresh: the observer then reports its box
  // before the frame that shows it paints, and the runs in view are coloured in that
  // frame (`list`), as they would be if the fold kept their colour.
  fold() {
    this.list(false);
    this.sizes.unobserve(this.listing);
    this.sizes.observe(this.listing);
  }

  colourShown() {
    if (this.built)
      this.colours?.follow(this.code, this.listed ? this.shown : new Set());
  }

  // Size the drawn runs again where the listing's line length changed.
  refit() {
    const length = this.built ? lineColumns(this.code) : null;
    const last = this.lineLength;
    if (!length || (length.columns === last?.columns && length.tab === last.tab))
      return;
    this.lineLength = length;
    sizeRuns(this.code, this.lines.text, this.starts, length, this.drawn);
  }

  // A lone run is never skipped (`run`), so no change of state says it shows.
  showLone() {
    const run = this.code.childElementCount === 1 ? this.code.firstElementChild : null;
    if (!run) return;
    this.shown.add(run);
    this.colourShown();
  }

  // The words a plain primary press on the Markdown preview lands on, as a caret in
  // their text, with the file the preview draws, when `for` names the widget holding
  // the file. Null for a press on a link, a control or a picture, and for a preview
  // bound otherwise.
  wordsAt(event: MouseEvent) {
    const value = this.previewed;
    const preview = this.preview;
    if (
      typeof value !== "object" ||
      !value?.key ||
      !preview ||
      !plainPress(event) ||
      !this.args.follows ||
      aimedAt(event, preview) !== preview
    )
      return null;
    const caret = document.caretPositionFromPoint(event.clientX, event.clientY);
    return caret?.offsetNode instanceof Text
      ? {
          key: value.key,
          name: value.name,
          text: value.text,
          preview,
          caret: { node: caret.offsetNode, offset: caret.offset },
        }
      : null;
  }

  // Puts the editor's caret at the start of the double-clicked word's line in the
  // file. The dialect's alignment of rendered words to source finds the word in the
  // file (`markdownSourceOffset`), reading the file's HTML as the preview draws it
  // (`markdownFileFragment`), and the widget `for` names reveals `<key>:<line>`,
  // as the file editor does for a link to that line (lf-file-editor.js,
  // `lfRevealDatum`), which `update` asks of Leaf. The widget is assumed to answer such
  // a key: the file editor is the one widget whose `text-document` value names a file
  // by `key`. A double-click whose first click followed a link acts no further, though
  // the link scrolled other words under its second press.
  editAtLine(event: MouseEvent) {
    const words = this.clickedControl ? null : this.wordsAt(event);
    const offset =
      words &&
      markdownSourceOffset(
        words.preview,
        words.text,
        words.caret.node,
        words.caret.offset,
        true,
      );
    if (!words || offset === null) return;
    const line = words.text.slice(0, offset).split(/\r\n|\r|\n/).length;
    this.send(
      TextDocumentMessage.EditedAtLine({ key: words.key, line, name: words.name }),
    );
  }

  // The Markdown preview's next children. A block whose markup is unchanged stands as a
  // copy of the block already drawn for it, its code coloured and formulas typeset
  // (`dressCode`); a changed block is dressed before it stands, so the reconciliation
  // keeps every node the text leaves as it was, and any selection in it, and the
  // dressing costs only what the text changed. A first draw stands undressed, and
  // `show` dresses it in place. The file reads with its HTML (`markdownFileFragment`),
  // and as GitHub's rendering of the file answers them, a
  // link the file makes to one of its own places names that place in the preview
  // (`filePlaces`), and a picture or a file it names by a path is the one beside the
  // file, where the page binds the file (`boundFile`). A link to another file opens
  // it in a new tab, as a link that leaves the page does (`pageLinks`). Any other
  // fragment names the page's own place. A fold the text changed inside stays as the
  // reader left it.
  async preparePreview(
    source: string,
    file: string | null,
    binding: string | null,
    rendering: number,
  ) {
    const content = await markdownFileFragment(source, pageLinks);
    for (const element of content.querySelectorAll("[id], a[name]")) {
      const name = element.getAttribute("id") ?? element.getAttribute("name") ?? "";
      element.removeAttribute("id");
      if (element.localName === "a") element.removeAttribute("name");
      element.setAttribute("data-lf-place", name);
    }
    for (const block of content.querySelectorAll(BLOCKS))
      block.setAttribute("data-lf-passage", "");
    markPictures(content, file);
    const places = filePlaces(content);
    const { id } = this.args;
    for (const link of content.querySelectorAll('a[href^="#"]')) {
      const name = (link.getAttribute("href") ?? "").slice(1);
      if (id && name && places.has(slugWords(name)))
        link.setAttribute("href", `#${id}:${PLACE}${name}`);
    }
    const files = binding ? boundFile(readAtom, binding) : null;
    if (files) {
      // A reference with no scheme or root of its own, as `docs/guide.md` or
      // `../logo.svg`, names a file by its path from the bound file's folder.
      const beside = (reference: string | null) => {
        if (reference === null || URL.parse(reference) || /^[/?#]/.test(reference))
          return null;
        const path = reference.split(/[?#]/)[0];
        if (!path) return null;
        try {
          return files.beside(decodeURIComponent(path));
        } catch {
          return files.beside(path);
        }
      };
      for (const link of content.querySelectorAll("a[href]:not([href^='#'])")) {
        const href = beside(link.getAttribute("href"));
        if (!href) continue;
        link.setAttribute("href", href);
        link.setAttribute("target", "_blank");
      }
      for (const image of content.querySelectorAll("img[src]")) {
        const src = beside(image.getAttribute("src"));
        if (src) image.setAttribute("src", src);
      }
      for (const option of content.querySelectorAll("img[srcset], source[srcset]"))
        option.setAttribute(
          "srcset",
          srcsetCandidates(option.getAttribute("srcset") ?? "")
            .map(([url, size]) => [beside(url) ?? url, size].filter(Boolean).join(" "))
            .join(", "),
        );
    }
    const fresh = [...content.childNodes];
    const markups = fresh.map(drawnMarkup);
    const drawn = this.preview;
    // Another file draws afresh, its folds as it writes them.
    if (
      !(drawn instanceof HTMLDivElement) ||
      !drawn.hasChildNodes() ||
      fileOf(this.previewed) !== file
    )
      return { nodes: fresh, markups };
    const standing = new Map<string, ChildNode[]>();
    for (const node of drawn.childNodes) {
      const markup = this.drawnFrom.get(node);
      if (markup === undefined) continue;
      const nodes = standing.get(markup);
      if (nodes) nodes.push(node);
      else standing.set(markup, [node]);
    }
    const taken = new Map<string, number>();
    const nodes = fresh.map((node, at) => {
      const markup = markups[at] ?? "";
      const count = taken.get(markup) ?? 0;
      taken.set(markup, count + 1);
      return standing.get(markup)?.[count]?.cloneNode(true) ?? node;
    });
    // A fold stays as the reader left it where the text changed inside it: it takes
    // the state of the fold drawn with the same summary, the first of them for the
    // first, since a block the text changed is drawn afresh.
    const shown = new Map<string, HTMLDetailsElement[]>();
    for (const fold of drawn.querySelectorAll("details")) {
      const summary = fold.querySelector(":scope > summary")?.textContent ?? "";
      const folds = shown.get(summary);
      if (folds) folds.push(fold);
      else shown.set(summary, [fold]);
    }
    for (const node of nodes)
      if (node instanceof Element)
        for (const fold of [
          ...(node.localName === "details" ? [node] : []),
          ...node.querySelectorAll("details"),
        ]) {
          const summary = fold.querySelector(":scope > summary")?.textContent ?? "";
          const was = shown.get(summary)?.shift();
          if (was) fold.toggleAttribute("open", was.open);
        }
    await Promise.all(
      nodes
        .filter((node, at) => node === fresh[at] && node instanceof Element)
        .map((node) => dressCode(node as Element)),
    );
    return rendering === this.rendering ? { nodes, markups } : null;
  }

  // Each draw of the root hands the Mount its args. A new value to draw starts `show`.
  // A new value the view names, which `show` sent (`Drew`), is being drawn in the draw
  // that hands it over, so the rows `show` prepared for it are written here, beside its
  // marks, the frame's wait for the text it now holds starts here (`followFrame`), and
  // `settle` runs once the draw has committed.
  follow(args: ReadingArgs) {
    const first = this.seen === null;
    const { value, drawn } = args;
    if (first || drawn !== this.named) {
      this.named = drawn;
      if (this.#waiting && this.#waiting.value === drawn)
        try {
          this.#waiting.write();
        } catch (error) {
          failSoft(this.host, error, textOf(drawn ?? null));
        }
      this.followFrame(drawn);
      if (!first) queueMicrotask(() => this.settle(drawn));
    }
    if (first || value !== this.seen?.value) void this.show(args);
    this.seen = args;
  }
  seen: ReadingArgs | null = null;

  // The view names the value `show` drew, in the task that drew it: Leaf stamps its
  // marks with that value's revision (`drawn`), in the turn its marks name it, and the
  // drawing is measured with its caption and count in place (`measure`). The `show`
  // waiting for that value is done.
  settle(value: DrawnValue) {
    if (value === undefined || this.signal.aborted) return;
    this.host.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
    this.measure();
    if (this.#waiting?.value === value) {
      this.#waiting.done();
      this.#waiting = null;
    }
  }

  // Measured once drawn, since until then the host wears the source face
  // (code-face.css), and before the dressing lands, in the task that drew the document,
  // so a reload on the Source tab moves nothing.
  measure() {
    if (this.listed) this.refit();
    this.holdSource(this.firstBox);
    this.firstBox = null;
    this.measureMore();
  }

  // The HTML preview's frame loads each text the view writes in its `srcdoc`, in a task
  // after the draw that wrote it, so the wait for that load starts in the draw's task.
  followFrame(value: DrawnValue) {
    const frame = this.preview;
    const source = textOf(value ?? null);
    if (!(frame instanceof HTMLIFrameElement) || source === this.frameText) return;
    this.frameText = source;
    this.finishFrame?.();
    this.frameLoaded = new Promise((resolve) => {
      const finish = () => {
        frame.removeEventListener("load", finish);
        if (this.finishFrame === finish) this.finishFrame = null;
        resolve(undefined);
      };
      this.finishFrame = finish;
      frame.addEventListener("load", finish);
    });
  }

  // Draws `args` and returns once its drawing stands: the rows, the preview, and the
  // frame's load. `presented` says this draw waited for the page to present.
  async show(args: ReadingArgs, presented = false): Promise<void> {
    this.args = args;
    const rendering = this.rendering + 1;
    this.rendering = rendering;
    const { value, preview, language } = args;
    const { host } = this;
    const source = textOf(value);
    const file = fileOf(value);
    // The binding of a file the page binds, which a bound file's value and its
    // editor's name by `key`.
    const binding = typeof value === "string" ? null : (value?.key ?? null);
    try {
      if (language) await ensureSyntaxLanguage(language);
      if (preview === "markdown") {
        let failure;
        if (!(await loadMarkdown((error) => (failure = error)))) throw failure;
      }
      // A document the page shows draws at once; one it doesn't, as in a closed tab,
      // first draws once the page has presented (`drawLater`), and this draw completes
      // without it: the page counts the draws as an arrival. Drawn in page order, a
      // reload on the last of many tabs would show its document only after all the
      // documents before it. Drawn before presentation, they would hold it back, and
      // Firefox, which styles a closed tab's rows too, would restyle every one of them
      // as the page presented.
      if (!this.built) {
        this.listed = host.checkVisibility();
        if (!this.listed && !presented) return drawLater(this, args, rendering);
      }
      // The Markdown preview's next children, prepared before this draw writes
      // anything, so the source rows, the preview and the marks naming their revision
      // change together in one draw (`preparePreview`, `write`).
      const blocks =
        preview === "markdown"
          ? await this.preparePreview(source, file, binding, rendering)
          : null;
      if (rendering !== this.rendering) return;
      // The rows, the preview and the marks naming their value commit together, in the
      // draw `Drew` starts, which hands the value back to the readings (`follow`), so
      // nothing that reads the page between them sees words under another value's
      // marks. Where the view names this value already, as after a newer value gave way
      // to this one before it drew, no draw follows, and the rows are written at once.
      let dressed: Promise<void> | null = null;
      const write = () => {
        dressed = this.write(value, blocks, language);
      };
      if (value === this.named) {
        write();
        this.measure();
      } else {
        const named = new Promise<void>((done) => {
          this.#waiting?.done();
          this.#waiting = { value, write, done };
        });
        this.send(TextDocumentMessage.Drew({ value }));
        await named;
      }
      if (rendering !== this.rendering) return;
      await this.frameLoaded;
      await dressed;
    } catch (error) {
      if (rendering !== this.rendering) return;
      failSoft(host, error, source);
    } finally {
      if (rendering === this.rendering)
        this.send(TextDocumentMessage.Settled({ value }));
    }
  }

  // Writes `value`'s rows and its preview's `blocks`, which `show` prepared, and returns
  // the dressing of the preview's code.
  write(
    value: DocumentValue | null,
    blocks: Awaited<ReturnType<Readings["preparePreview"]>>,
    language: string | null,
  ) {
    const { host } = this;
    const next = lines(textOf(value));
    const { text } = next;
    if (this.colours?.lang !== language) {
      this.colours?.clear();
      this.colours = language
        ? new RunColours(language, (error) => {
            if (host.isConnected)
              host.dispatchEvent(
                new ErrorEvent("error", { error, bubbles: true, composed: true }),
              );
          })
        : null;
    }
    const previous = this.lines;
    this.lines = next;
    // The first line the new text changes, past the end where it changes none.
    let from = 0;
    if (!this.built) {
      this.starts = fill(this.code, next);
      this.built = true;
      this.sight.observe(this.code);
      this.sizes.observe(this.listing);
      this.sizes.observe(this.code);
      if (this.panels && this.preview) {
        this.sizes.observe(this.panels.preview);
        this.sizes.observe(this.panels.source);
        this.sizes.observe(this.preview);
      }
    } else {
      // The pre owns provenance and scroll; the code owns its native reach stop.
      // Rewrite only their source rows, leaving those independent owners in place
      // while unchanged lines keep their text nodes and selection.
      const found = changes(previous, next);
      if (found) from = found[0]?.to ?? Infinity;
      else
        while (
          from < text.length &&
          previous.text[from] === text[from] &&
          previous.endings[from] === next.endings[from]
        )
          from++;
      const { touched, starts } = found
        ? rewrite(this.code, found, next, this.shown, this.starts)
        : refill(this.code, next, this.shown, this.starts);
      this.starts = starts;
      if (this.lineLength)
        sizeRuns(this.code, text, starts, this.lineLength, this.drawn, touched);
    }
    for (const run of [...this.shown])
      if (run.parentElement !== this.code) this.shown.delete(run);
    if (this.colours) {
      this.colours.changed(text, this.code, from, this.starts);
      this.colourShown();
    }
    const shown = this.preview;
    if (shown instanceof HTMLDivElement && blocks) {
      setRenderedChildren(shown, blocks.nodes);
      shown.childNodes.forEach((node, at) =>
        this.drawnFrom.set(node, blocks.markups[at] ?? ""),
      );
      this.previewed = value;
    }
    // The preview's code is coloured and its formulas typeset, as a Markdown body's
    // are, once it stands in the page, whose face decides its colour.
    const dressed = shown instanceof HTMLDivElement ? dressCode(shown) : null;
    this.showLone();
    return dressed;
  }
}

// The drawn elements ReadingsMount and ShowWhole reach directly via Effect UI refs.
const ListingRef = Html.ref("TextDocument.listingBox", "div");
const ListingPre = Html.ref("TextDocument.listing", "pre");
const ListingCodeRef = Html.ref("TextDocument.code", "code");
const PreviewDivRef = Html.ref("TextDocument.previewDiv", "div");
const PreviewFrameRef = Html.ref("TextDocument.previewFrame", "iframe");
const PreviewTab = Renderer.ref<unknown>("TextDocument.preview");
const SourceTab = Renderer.ref<unknown>("TextDocument.source");
const TabBtnRef = Html.ref("TextDocument.tabBtn", "span");

// The drawing on the figure (`Readings`), which draws each change of its args and tells
// `update` what it measured and what the reader asked of the preview. Each draw it
// starts is said with a `pending-task`, which settles once that drawing stands.
export const ReadingsMount = Mount.makeStream(
  "Readings",
  { args: ReadingArgs.fields },
  (figure: HTMLElement, initial, changes) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const listing = Option.getOrNull(yield* refs.lookup(ListingRef));
        const pre = Option.getOrNull(yield* refs.lookup(ListingPre));
        const code = Option.getOrNull(yield* refs.lookup(ListingCodeRef));
        if (!listing || !pre || !code) return;
        const preview =
          Option.getOrNull(yield* refs.lookup(PreviewDivRef)) ??
          Option.getOrNull(yield* refs.lookup(PreviewFrameRef));
        const readings = new Readings(
          figure,
          { listing, pre, code, preview },
          (message) => Queue.offerUnsafe(queue, message),
          initial,
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => readings.close()));
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => readings.follow(args)),
        );
      }),
    ),
);

// Synchronizes the embedded Preview/Source `<lf-tabs>` with Leaf's view store (`viewsOf`)
// so reload persistence and fragment/comment reveal (`#id--preview`, `#id--source`) work
// cleanly without depending on a custom-element upgrade for `<lf-tabs>`.
const SyncPreviewTabs = Mount.makeStream(
  "SyncPreviewTabs",
  { args: { id: Schema.String, activeTab: TabKey } },
  (node: unknown, initial, changes) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        if (!(node instanceof HTMLElement)) return;
        const tabsHost = node;
        const refs = yield* Renderer.Refs;
        const rawPreview = Option.getOrNull(yield* refs.lookup(PreviewTab));
        const rawSource = Option.getOrNull(yield* refs.lookup(SourceTab));
        const previewPanel = rawPreview instanceof HTMLElement ? rawPreview : null;
        const sourcePanel = rawSource instanceof HTMLElement ? rawSource : null;
        const views = viewsOf(tabsHost);
        const panelFor = (tab: TabKey) =>
          tab === "preview" ? previewPanel : sourcePanel;
        let revealedTab: TabKey | null = null;
        const opening = views.opening();
        const initialTab: TabKey =
          opening && sourcePanel && opening === sourcePanel ? "source" : "preview";
        const panel = panelFor(initialTab);
        if (panel) views.show(panel);
        if (initialTab !== initial.activeTab) {
          revealedTab = initialTab;
          Queue.offerUnsafe(
            queue,
            TextDocumentMessage.RevealedTab({ tab: initialTab }),
          );
        }
        yield* Effect.forkScoped(
          Stream.runForEach(views.reveals, (member) =>
            Effect.sync(() => {
              const tab: TabKey = member === sourcePanel ? "source" : "preview";
              revealedTab = tab;
              Queue.offerUnsafe(queue, TextDocumentMessage.RevealedTab({ tab }));
            }),
          ),
        );
        yield* Stream.runForEach(Stream.drop(changes, 1), ({ activeTab }) =>
          Effect.sync(() => {
            if (revealedTab === activeTab) {
              revealedTab = null;
              return;
            }
            revealedTab = null;
            const panel = panelFor(activeTab);
            if (panel) views.show(panel);
          }),
        );
      }),
    ),
);

const FocusDocumentTab = Command.make(
  "FocusDocumentTab",
  { args: { tab: TabKey } },
  ({ tab }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const btn = Option.getOrNull(yield* refs.lookup(TabBtnRef.at(tab)));
      const first = Option.getOrNull(yield* refs.lookup(TabBtnRef.at("preview")));
      const last = Option.getOrNull(yield* refs.lookup(TabBtnRef.at("source")));
      if (btn) {
        focusDestination(btn, "move");
        btn.dispatchEvent(
          new CustomEvent(WALK, {
            bubbles: true,
            composed: true,
            detail: {
              noun: "Tab",
              position: tab === "preview" ? 1 : 2,
              total: 2,
              list: [first, last],
            },
          }),
        );
      }
      return Component.noop;
    }),
);

// Shows the whole document, which the press asked for, and takes the reader to the
// text they now read whole: the preview where its tab is open, else the listing.
export const ShowWhole = Command.make("ShowWholeDocument", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const rawPanel = Option.getOrNull(yield* refs.lookup(PreviewTab));
    const panel = rawPanel instanceof HTMLElement ? rawPanel : null;
    const text =
      panel && !panel.hidden ? panel : Option.getOrNull(yield* refs.lookup(ListingPre));
    if (text) focusDestination(text, "return");
    return Component.noop;
  }),
);

const previewTabKeys = (
  activeTab: TabKey,
  focusedTab: TabKey | null,
): DrawnKeys<Msg> => {
  const from = focusedTab ?? activeTab;
  const other: TabKey = from === "preview" ? "source" : "preview";
  return {
    title: "On a tab strip",
    rows: [
      {
        id: "tabs.step",
        keys: ["ArrowLeft", "ArrowRight"],
        title: "Switch tab",
        message: TextDocumentMessage.PickedTab({ tab: other, focus: true }),
      },
      {
        id: "tabs.first",
        keys: ["Home"],
        title: "First tab",
        message: TextDocumentMessage.PickedTab({ tab: "preview", focus: true }),
      },
      {
        id: "tabs.last",
        keys: ["End"],
        title: "Last tab",
        message: TextDocumentMessage.PickedTab({ tab: "source", focus: true }),
      },
      {
        id: "tabs.open",
        keys: [...PRESS],
        title: "Open tab",
        when: from !== activeTab,
        message: TextDocumentMessage.PickedTab({ tab: from, focus: false }),
      },
    ],
  };
};

export const TextDocument = Html.component({
  name: "TextDocument",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Schema.NullOr(Value)),
  }),
  model: Schema.Struct({
    drawn: Drawn,
    settled: Drawn,
    all: Schema.Boolean,
    overflows: Schema.Boolean,
    previewBlock: Schema.NullOr(Schema.String),
    activeTab: TabKey,
    focusedTab: Schema.NullOr(TabKey),
  }),
  message: TextDocumentMessage,
}).make({
  init: () => ({
    drawn: undefined,
    settled: undefined,
    all: false,
    overflows: false,
    previewBlock: null,
    activeTab: "preview",
    focusedTab: null,
  }),
  subscriptions: ({ props, model }) =>
    model.settled === (props.value ?? null) ? [] : [HoldPresentation("document")],
  update: {
    Drew: ($, { value }) => (value === $.model.drawn ? $ : $.evolve({ drawn: value })),
    Settled: ($, { value }) =>
      value === $.model.settled ? $ : $.evolve({ settled: value }),
    PressedMore: ($) => $.evolve({ all: true }).run(ShowWhole.make()),
    HeldSource: ($, { block }) =>
      block === $.model.previewBlock ? $ : $.evolve({ previewBlock: block }),
    Overflowed: ($, { overflows }) =>
      overflows === $.model.overflows ? $ : $.evolve({ overflows }),
    EditedAtLine: ($, { key, line, name }) =>
      $.run(
        Navigate.make({
          to: {
            reference: "for",
            datum: `${key}:${line}`,
            success: "",
            missing: `${name} is no longer available.`,
            focus: true,
          },
        }).pipe(Command.asNoop),
      ),
    PickedTab: ($, { tab, focus }) => {
      const next = $.evolve({ activeTab: tab, ...(focus ? { focusedTab: tab } : {}) });
      return focus ? next.run(FocusDocumentTab.make({ tab })) : next;
    },
    FocusedTab: ($, { tab }) =>
      $.model.focusedTab === tab ? $ : $.evolve({ focusedTab: tab }),
    RevealedTab: ($, { tab }) =>
      $.model.activeTab === tab ? $ : $.evolve({ activeTab: tab }),
  },
  // What the view says of the text, its caption, count, marks and frame, is of the
  // value the readings last drew (`drawn`), so it changes with the words it names; the
  // value to draw next goes to the readings.
  view: (h, { drawn, all, overflows, previewBlock, activeTab, focusedTab }) => {
    const id = h.props.id ?? "";
    const attrs = h.props.attrs ?? {};
    const label = attrs.label ?? null;
    const sourceAttr = attrs.source ?? null;
    const reference = attrs.for ?? null;
    const preview = attrs.preview ?? null;
    const namedLang = sourceCodeLanguage(attrs, h.props.children);
    const language = namedLang === undefined ? preview : namedLang;
    const bound = attrs["data-lf-bound"] ?? attrs["data-bound"] ?? "start";
    const value = h.props.value ?? null;
    const shownValue = drawn ?? null;
    const source = textOf(shownValue);
    const file = fileOf(shownValue);
    const named = label ?? nameOf(shownValue) ?? sourceAttr ?? reference ?? "";
    const count = lineCount(source);
    const listing = h.div
      .ref(ListingRef)
      .class("lf-text-document-listing lf-ring-frame")
      .attr("data-lf-scroll", "")
      .children(
        // A stop for the keyboard, whose words Leaf's Copy takes (records/code-copy.js).
        h.pre
          .ref(ListingPre)
          .style({ "--lf-number-digits": digits(count) })
          .attrs({
            tabindex: "0",
            "data-lf-copy": "code",
            ...(preview ? marks("source", file) : { "data-lf-bound-box": "" }),
          })
          .prop("lfCopy", () => source)
          .children(h.code.ref(ListingCodeRef)),
      );
    // The press under the readings, which shows the whole document in each and goes.
    const more = h.div
      .attrs(offerAttributes("div", "lf-text-document-foot"))
      .attr("hidden", all || !overflows ? "" : undefined)
      .children(
        h.button
          .attrs(pressAttributes("inline", "lf-text-document-more"))
          .on("click", TextDocumentMessage.PressedMore())
          .children(`Show all ${count} lines`),
      );
    const shown = marks("preview", file);
    const previewId = `${id}--preview`;
    const sourceId = `${id}--source`;
    const previewTabId = `lf-tab-${previewId}`;
    const sourceTabId = `lf-tab-${sourceId}`;
    const isPreview = activeTab === "preview";
    const readings = preview
      ? [
          h
            .el("lf-tabs")
            .attr("id", `${id}--views`)
            .attr("class", "lf-ring-frame")
            // Its members are this document's data readings, not authored page content.
            .attr("data-lf-gen", "1")
            .attr("data-lf-views", "")
            .attr("data-lf-rendered", "")
            .attr("data-lf-view-members", "lf-tab")
            .onMount(SyncPreviewTabs({ id, activeTab }))
            .children(
              h.div
                .attr("data-lf-gen", "1")
                .style({ display: "contents" })
                .children(
                  h.div
                    .attrs(offerAttributes("div", "lf-tabstrip"))
                    .attr("role", "tablist")
                    .attr("aria-label", named || undefined)
                    .attr("data-lf-scroll", "")
                    .onMount(
                      Contribute({ keys: previewTabKeys(activeTab, focusedTab) }),
                    )
                    .children(
                      (
                        [
                          ["preview", previewId, previewTabId, "Preview"],
                          ["source", sourceId, sourceTabId, "Source"],
                        ] as const
                      ).map(([tab, panelId, tabElId, tabLabel]) => {
                        const selected = activeTab === tab;
                        return h.span
                          .key(tab)
                          .ref(TabBtnRef.at(tab))
                          .attrs(selectableAttributes("lf-tab-btn"))
                          .attr("id", tabElId)
                          .attr("role", "tab")
                          .attr("aria-selected", selected ? "true" : "false")
                          .attr("aria-controls", panelId)
                          .attr("tabindex", selected ? "0" : "-1")
                          .on(
                            "click",
                            TextDocumentMessage.PickedTab({ tab, focus: false }),
                          )
                          .on("focus", TextDocumentMessage.FocusedTab({ tab }))
                          .children(
                            h.span
                              .class("lf-tab-name")
                              .attr("data-lf-authored", "")
                              .children(
                                tabLabel,
                                h.span.class("lf-tab-mark").attr("aria-hidden", "true"),
                              ),
                          );
                      }),
                      h.span.class("lf-tab-selection").attr("aria-hidden", "true"),
                    ),
                ),
              h
                .el("lf-tab")
                .ref(PreviewTab)
                .attr("id", previewId)
                .attr("label", "Preview")
                .attr("role", "tabpanel")
                .attr("aria-label", "Preview")
                .attr("aria-labelledby", previewTabId)
                .attr("data-lf-view", "")
                .attr("data-lf-scroll", "")
                .attr("data-lf-bound", bound)
                .attr("tabindex", isPreview ? "0" : "-1")
                .attr("hidden", isPreview ? undefined : "")
                .children(
                  preview === "html"
                    ? h.iframe
                        .ref(PreviewFrameRef)
                        .class("lf-text-document-preview")
                        .attrs(shown)
                        .attr("sandbox", "allow-scripts")
                        // Named by the same label, the file's name included.
                        .attr("title", named ? `${named} preview` : "Preview")
                        .attr("srcdoc", source)
                    : h.div
                        .ref(PreviewDivRef)
                        .class("lf-text-document-preview lf-markdown-body")
                        .attrs(shown),
                ),
              h
                .el("lf-tab")
                .ref(SourceTab)
                .attr("id", sourceId)
                .attr("label", "Source")
                .attr("role", "tabpanel")
                .attr("aria-label", "Source")
                .attr("aria-labelledby", sourceTabId)
                .attr("data-lf-view", "")
                .attr("data-lf-scroll", "")
                .attr("data-lf-bound", bound)
                .attr("tabindex", isPreview ? "-1" : "0")
                .attr("hidden", isPreview ? "" : undefined)
                .attr(
                  "style",
                  previewBlock ? `--lf-preview-block: ${previewBlock}` : undefined,
                )
                .children(listing),
            ),
        ]
      : [listing];
    const figure = h.figure
      .class("lf-text-document-view")
      .attr("hidden", drawn === undefined ? "" : undefined)
      .attr("data-lf-all", all ? "" : undefined)
      .attrs(preview ? {} : marks("document", file))
      .onMount(
        ReadingsMount({
          value,
          drawn,
          preview,
          language,
          id,
          follows: reference !== null,
        }),
      )
      .children(
        h.figcaption.children(
          shownValue === null ? (named ? `${named} · no data` : "No data") : named,
        ),
        readings,
        more,
      );
    return h.div
      .class("lf-text-document-host")
      .style({ display: "contents" })
      .children(
        figure,
        drawn === undefined && h.props.children?.length
          ? h.span
              .key("fallback")
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, h.props.children))
          : null,
      );
  },
});

export default defineWidget("lf-text-document", TextDocument);
