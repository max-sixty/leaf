/* A document owns one text and its source/preview readings. The text is its `value`,
 * which Leaf sets from a bound source or widget output, or from the `<pre>` the page
 * wrote when the markup binds neither (host/widget-seat.js). A value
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
 * The source reading is a numbered listing of plain rows, one a line, so every
 * document's whole text stands in the page for find-in-page, selection, copy and
 * comments, in a tab nobody has opened too; held back until its tab opened, a
 * document's text would be out of Find's reach. Line numbers are generated content
 * (text-document.css), so selecting or copying the source never includes them. The
 * rows stand in runs that the browser draws only in view (`RunView`), each sized ahead
 * of drawing by the lines its rows fill, and syntax colour is painted on the runs in
 * view alone, as highlights over their text (`RunColours`). Built whole, with a span
 * for each token and a gutter cell for each number, a page of large documents would
 * take seconds and gigabytes to show the one in view. The Markdown preview renders a
 * file, whose soft line breaks are spaces, so a paragraph wraps to the preview's width.
 * A new text keeps the row of each line it leaves, keyed across texts (`relist`), and
 * changes only the preview's text it changes, so code and formulas it leaves stay as
 * drawn (`preparePreview`). Each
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
 * frame so its styles and scripts cannot access Leaf’s document. Each reading's datum
 * marks name the value's origin with its text, before awaiting the frame's
 * presentation.
 *
 * How it is drawn. An Effect UI component (runtime/effect-widget.js) draws the frame in
 * defineWidget's box, before the `<pre>` the page wrote, which the stylesheet hides
 * once the document has drawn: the figure and its caption, the lf-tabs set and its two
 * panels, the listing's `pre`, `code` and rows, an HTML preview's frame and the text it
 * loads, and the press under the readings with its count, from the Model. The Model
 * holds the input's reading the readings last drew (`drawn`), its value and where the
 * value came from, and the listing of its rows (`listing`), what the reader did and
 * what the page measured of what they see: whether they asked for the whole document
 * (`all`), whether the reading shown runs past its bound (`overflows`), the height the
 * Source tab keeps (`previewBlock`), and how long a line of the listing is
 * (`lineLength`). Leaf requires the words a widget shows and the marks naming their
 * value to change together (records/projection/data.js), and a new value's rows are
 * ready only once the readings have loaded its grammar and rendered its preview. So
 * the caption, the count, the marks and the origin they name, the rows and the frame's
 * text are the drawn reading's: once its preview is ready, the readings say the
 * reading (`Drew`), whose update lists its rows against the rows drawn (`relist`), and
 * the view draws them in the draw that names it, before the browser paints. Two Mounts
 * do what the renderer can't draw:
 *
 * - On the figure (`Readings`), the Markdown preview's blocks, in the preview's box,
 *   which the view gives no children: the file's HTML as the dialect renders it, whose
 *   unchanged blocks stay as drawn and dressed, a selection in them included
 *   (`setRenderedChildren`), written in the draw that names their value (`follow`). It
 *   also measures each drawing once the view names it (`settle`), waits for the frame
 *   to load each text (`followFrame`), and draws the address of each place in the file
 *   a link reaches (`addressPlaces`).
 * - On the listing's `code` (`ListingDrawing`), the browser's work on the rows the
 *   view draws: the runs it draws, their colour, the drawn heights a new size leaves
 *   out of date, and the line length it measures for `update`.
 *
 * `Seat` marks `data-lf-rendered` on the element the view draws once the first drawing
 * stands. */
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
  asReadingRegion,
  Busy,
  type DataOrigin,
  datumMarks,
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  InputReading,
  Navigate,
  ReadingRegions,
  ShowFailure,
  viewsOf,
  WalkStop,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  setRenderedChildren,
  focusDestination,
  afterPresentation,
  pageLinks,
  dressCode,
  aimedAt,
  boundFile,
  readAtom,
} from "/runtime/widget-api.js";
import {
  actionPress,
  offerAttributes,
  selectableAttributes,
} from "/runtime/lib/controls.js";
import { sizeObserver, nextFrame } from "/runtime/lib/frame-pass.js";
import { plainPress, PRESS } from "/runtime/lib/keys.js";
import { markdownSourceOffset } from "/runtime/lib/markdown.js";
import { markdownFileFragment } from "./markdown-file.js";
import { MAX_EDIT_LENGTH } from "/runtime/lib/text-alignment.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import {
  ensureSyntaxLanguage,
  sourceCodeLanguage,
  syntax,
  tokenHighlight,
} from "/runtime/lib/syntax-tokens.js";
import { textWidth } from "/runtime/lib/text-width.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { diffArrays } from "/vendor/array-diff.esm.js";
import { copyMark, PressCopy } from "./copy-mark.js";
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

// What a place of the Markdown preview's address takes before its name, so that a
// heading's address never takes a datum's key.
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
// marked while they still stand, and stays with the file it was made on. The marks name
// where the text came from (`origin`).
const marks = (key: string, file: string | null, origin: DataOrigin | null) =>
  datumMarks(key, origin, { identity: file ? `${key}:${file}` : key });

// Each picture of the Markdown preview is a datum of its own, keyed by the path the
// file gives it, with a count after a path an earlier picture took. A picture has no
// words for a comment to quote, so a comment on the README's chart names the chart,
// and follows it by its path across new texts, where it would otherwise name the whole
// preview.
function markPictures(
  content: ParentNode,
  file: string | null,
  origin: DataOrigin | null,
) {
  const taken = new Map<string, number>();
  for (const picture of content.querySelectorAll("img[src]")) {
    const path = picture.getAttribute("src") ?? "";
    const count = (taken.get(path) ?? 0) + 1;
    taken.set(path, count);
    const key = `picture:${path}${count > 1 ? `#${count}` : ""}`;
    for (const [name, value] of Object.entries(marks(key, file, origin)))
      if (value !== undefined) picture.setAttribute(name, value);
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

// The address of each name a link in a rendered file can give a place of it, as GitHub's
// rendering answers it: each heading by its address (`headingSlugs`), and each element
// the file names by `id` or `name`, as `<a name="top">`, whose name a heading's address
// takes first. The preview draws each place's first name as its address
// (`data-lf-address`), so a heading the file also names by an `id` wears its own
// address, and a link to the `id` names that address (`preparePreview`). The file's own
// ids go, since the page's ids are the page's.
function addressPlaces(content: ParentNode) {
  const places = headingSlugs(content.querySelectorAll("h1, h2, h3, h4, h5, h6"));
  for (const element of content.querySelectorAll("[id], a[name]")) {
    const name = element.getAttribute("id") ?? element.getAttribute("name") ?? "";
    element.removeAttribute("id");
    element.removeAttribute("name");
    if (!places.has(name)) places.set(name, element);
  }
  const addresses = new Map<Element, string>();
  for (const [name, element] of places)
    if (!addresses.has(element)) {
      addresses.set(element, `${PLACE}${name}`);
      element.setAttribute("data-lf-address", `${PLACE}${name}`);
    }
  return new Map([...places].map(([name, element]) => [name, addresses.get(element)]));
}

// Rows per run: several times the lines a document's box shows, so the runs in view
// are cheap to draw and colour, and a megabyte of text makes about 150 runs. A run
// that grows past twice that splits (`relist`).
const RUN = 128;

// A text as the listing draws it, a row a line: each line without its ending (`text`),
// and the ending after it, empty after a last line that has none (`endings`). A row
// holds both, exactly as the source has them, so the listing's text is the source, a
// final newline (or its absence) included.
type Lines = { text: readonly string[]; endings: readonly string[] };
const lines = (source: string): Lines => {
  const text = source.split(/\r\n|\r|\n/);
  // A final newline belongs to the last row. It starts no further numbered row.
  if (/[\r\n]$/.test(source)) text.pop();
  const endings = source.match(/\r\n|\r|\n/g) ?? [];
  return { text, endings: text.map((_, at) => endings[at] ?? "") };
};

// What a new text changes in the rows of `before`, each change `{at, removed, to,
// added}`: the `removed` rows from row `at` give way to the `added` rows of `after` from
// row `to`, in order, from a walk over whole rows capped as the runtime's text alignment
// is; null where a rewrite runs past the cap (`relist`). Two rows are the same where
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

// The listing's rows, a line each, in runs of rows the browser draws only in view
// (`RunView`). A row's key is its line's identity across texts (`relist`), so a line a
// new text leaves keeps its row; `made` counts the keys handed out, so a new row or run
// takes one nothing else has held. Each run and row is never changed, and a new listing
// holds the very run or row a new text leaves, so the view describes again only the
// runs whose rows changed or whose first line moved (`h.lazy`): a line added above a run
// moves its first line, and every later run's rows are described again, linearly as the
// walk over the lines already is, though their nodes all stay.
type Row = { readonly key: string; readonly text: string; readonly end: string };
type Run = { readonly key: string; readonly rows: readonly Row[] };
export type Listing = { readonly runs: readonly Run[]; readonly made: number };
const isListing = (value: unknown): value is Listing =>
  typeof value === "object" && value !== null && "runs" in value && "made" in value;
const ListingValue = strictRef<Listing>(isListing);
const NO_LISTING: Listing = Object.freeze({ runs: [], made: 0 });

// The listing of `source` after `before`, the listing the view draws now. A line the new
// text leaves keeps its row, the same object, so the view leaves its node, and the
// selection and colour on it, as they were. A line the new text rewrites keeps its
// row's key with the new words, so its node stays and takes only the words that changed
// (Leaf's text write, build/vendor.mjs): a selection outside those words stays, and one
// inside them collapses to where they start. Lines pair as the walk over whole rows
// pairs them (`changes`), a removed row rewritten by the added row that takes its place;
// past the walk's cap, the whole text is one such change, so each row takes the line
// at its place. A line added stands in the run of the row before it, or in the first
// run where none comes before.
//
// A row stays in its run for its life: Effect UI matches keyed children within one
// parent, and a row moved to another run would be drawn anew. A run grown past twice
// `RUN` splits at the edges of the lines it gained: it keeps its longest stretch of the
// rows it held, and the rest stand in runs of `RUN` of their own. Lines added at a run's
// edge, as a log's are, so move no row; only lines added inside a run past twice `RUN`
// draw anew the shorter stretch of its rows. Rejected: runs that never split, where a
// long paste inside a run makes one run of every line, drawn and coloured whole whenever
// any of it shows. A run a new text empties goes, and runs never join, so a session's
// runs number no more than its text's rows.
export function relist(before: Listing, source: string): Listing {
  const after = lines(source);
  let { made } = before;
  const key = () => `${made++}`;
  // Line `at` of the new text, in `held`'s row where it takes its place.
  const row = (at: number, held?: Row): Row => {
    const text = after.text[at] ?? "";
    const end = after.endings[at] ?? "";
    return held?.text === text && held.end === end
      ? held
      : { key: held?.key ?? key(), text, end };
  };
  const runsOf = (rows: readonly Row[]) => {
    const runs: Run[] = [];
    for (let first = 0; first < rows.length; first += RUN)
      runs.push({ key: key(), rows: rows.slice(first, first + RUN) });
    return runs;
  };
  const held = before.runs.flatMap((run) => run.rows);
  if (!held.length) {
    const runs = runsOf(after.text.map((_, at) => row(at)));
    return { runs, made };
  }
  // Each run's rows in the new text, and whether the text added each.
  const owner = before.runs.flatMap((run, place) => run.rows.map(() => place));
  const placed = before.runs.map(() => ({ rows: [] as Row[], added: [] as boolean[] }));
  let last: number | undefined;
  const put = (place: number, row: Row, added: boolean) => {
    placed[place]!.rows.push(row);
    placed[place]!.added.push(added);
    last = place;
  };
  const found = changes(
    { text: held.map((row) => row.text), endings: held.map((row) => row.end) },
    after,
  ) ?? [{ at: 0, removed: held.length, to: 0, added: after.text.length }];
  let at = 0;
  let to = 0;
  const keep = (until: number) => {
    for (; at < until; at++, to++) put(owner[at]!, held[at]!, false);
  };
  for (const change of found) {
    keep(change.at);
    const rewritten = Math.min(change.removed, change.added);
    for (let line = 0; line < rewritten; line++, at++, to++)
      put(owner[at]!, row(to, held[at]), false);
    at += change.removed - rewritten;
    const place = last ?? 0;
    for (let line = rewritten; line < change.added; line++, to++)
      put(place, row(to), true);
  }
  keep(held.length);
  // The run `run` with `rows`, itself where it holds them already.
  const holding = (run: Run, rows: readonly Row[]): Run =>
    rows.length === run.rows.length && rows.every((row, at) => row === run.rows[at])
      ? run
      : { key: run.key, rows };
  const runs: Run[] = [];
  for (const [place, run] of before.runs.entries()) {
    const { rows, added } = placed[place]!;
    if (rows.length <= 2 * RUN) {
      if (rows.length) runs.push(holding(run, rows));
      continue;
    }
    // The longest stretch of rows the run held keeps it.
    let from = 0;
    let to = 0;
    for (let start = 0; start < rows.length;) {
      let end = start;
      while (end < rows.length && added[end] === added[start]) end++;
      if (!added[start] && end - start > to - from) [from, to] = [start, end];
      start = end;
    }
    runs.push(
      ...runsOf(rows.slice(0, from)),
      holding(run, rows.slice(from, to)),
      ...runsOf(rows.slice(to)),
    );
  }
  return { runs, made };
}

// Every number takes the width of the text's widest one, so every row's text starts at
// the same x.
const digits = (count: number) => `${String(count).length}`;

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

// A run of the listing's rows, one element a line keyed by its row (`relist`): a box the
// browser skips while it is out of view (`content-visibility: auto`, text-document.css).
// The browser styles and lays out a skipped run only when it comes into view, a search
// lands in it, or a script measures it, and its text stays in the DOM for find-in-page,
// selection, copy and comments. With every row styled on each change to the page, a few
// megabytes of text would take seconds and gigabytes of memory to draw. A lone run stays
// drawn (text-document.css): skipping it buys nothing, and its rows would stand undrawn
// for the frames after the document scrolls into view.
//
// Until the browser draws it, a run takes the height of the lines its rows fill in a
// line of `columns` characters (`rowLines`), a line a row until the listing has
// measured its line length (`columns` 0). That is exact for a monospaced face and close
// for any other. A run the browser has drawn keeps its drawn height (`auto`), which the
// listing forgets once the size changes (`forget`). Estimated a line a row, wrapped text
// was thousands of pixels short, and End, a drag to the bottom and travel to a line each
// stopped short as the runs they passed took their real heights.
//
// Its first row counts the numbers on from the lines before it (`first`,
// `--lf-lines-before`, text-document.css). Held by the run, the count would reach every
// row, and a line added at the top of a long text would have Firefox, which styles the
// rows of runs it skips, restyle all of them.
const RunView = (
  h: Html.H<Msg>,
  run: Run,
  first: number,
  columns: number,
  tab: number,
) => {
  let lines = 0;
  for (const row of run.rows) lines += columns ? rowLines(row.text, columns, tab) : 1;
  return h.div
    .key(run.key)
    .class("lf-text-document-run")
    .style({ containIntrinsicBlockSize: `auto ${lines}lh` })
    .children(
      run.rows.map((row, at) =>
        h.div
          .key(row.key)
          .style({ "--lf-lines-before": at ? undefined : `${first}` })
          .children(row.text + row.end),
      ),
    );
};

// Syntax colour for the runs the browser draws and their neighbours (`follow`), painted
// over their rows' text as highlights (`tokenHighlight` in lib/syntax-tokens.js, painted
// by text-document.css) rather than spans, so the rows
// stay one text each and colour costs nothing where the reader isn't looking. A run is
// tokenized from the grammar state the run before it ended in (`syntax`), so a run
// starting inside a block comment or a fenced code block is coloured as the whole text
// would be. Those states are kept, and a run far down whose state isn't known yet is
// painted at once from a fresh state, then again once `walk` has tokenized the runs
// before it, a slice of the main thread at a time: waiting for its state, End on a large
// text would stand uncoloured for seconds. Until then only a construct open across
// the run's first line, such as a docstring, reads wrong. A new listing keeps the
// states and the paint of the runs before the first run it changed.
type SyntaxState = Awaited<ReturnType<typeof syntax>>["state"];
type Paint = { exact: boolean; ranges: [Highlight, StaticRange][] };
class RunColours {
  /** The state each run starts in, as far down as it is known. */
  states: (SyntaxState | undefined)[] = [undefined];
  painted = new Map<Element, Paint>();
  /** The runs to paint (`follow`). */
  near = new Set<Element>();
  listing: Listing = NO_LISTING;
  version = 0;
  queue: Promise<void> = Promise.resolve();
  walking = false;
  readonly lang: string;
  readonly failed: (error: unknown) => void;

  constructor(lang: string, failed: (error: unknown) => void) {
    this.lang = lang;
    this.failed = failed;
  }

  // The listing is now `listing`, whose runs `code` draws. A state stands for its run
  // while every run before it is the one it was: the lines before it are the same, so
  // the tokenizer is in the same state there. So the states go from the first run the
  // new listing changed, or that a run before it moved, and the paint of the runs from
  // there on with them. A split run's later parts start mid-way through the old run,
  // where no state was kept.
  changed(listing: Listing, code: Element) {
    const before = this.listing.runs;
    const { runs } = listing;
    this.listing = listing;
    this.version++;
    let cut = 0;
    while (cut < runs.length && runs[cut] === before[cut]) cut++;
    this.states.length = Math.max(1, Math.min(this.states.length, cut + 1));
    const drawn = [...code.children];
    this.unpaint(
      [...this.painted.keys()].filter((painted) => {
        const place = drawn.indexOf(painted);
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
    const lengths = (this.listing.runs[at]?.rows ?? []).map((row) => row.text.length);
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

  // The lines of the run at `at`, as the tokenizer reads them.
  lines(at: number) {
    return (this.listing.runs[at]?.rows ?? []).map((row) => row.text).join("\n");
  }

  // Takes the paint off `runs`, rebuilding each touched highlight once rather than
  // deleting range by range: Firefox locates a deleted range linearly in the highlight's
  // list. The `lf-token-*` highlights hold only the ranges of windowed text-document runs
  // in view and beside them (plain code blocks use separate `lf-syntax-*` highlights),
  // and a fold takes a closed tab's out (`fold`), so the rebuild costs what the window
  // shows.
  unpaint(runs: Iterable<Element>) {
    const gone = new Map<Highlight, Set<StaticRange>>();
    for (const run of runs) {
      const painted = this.painted.get(run);
      if (!painted) continue;
      for (const [highlight, range] of painted.ranges) {
        let ranges = gone.get(highlight);
        if (!ranges) gone.set(highlight, (ranges = new Set()));
        ranges.add(range);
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

// What the drawing reads: the input's reading to draw, its value and where the value
// came from, compared as itself; the reading the view names now, which the Model holds,
// undefined until the first draw (`Drew`); the preview's kind; the language the source
// is coloured in; the element's id, which the preview's links to its places name; and
// whether `for` names a widget whose file the preview may edit.
const Value = InputReading<DocumentValue>();
type Shown = InputReading<DocumentValue>;
// The reading of a document no source supplies.
const NO_VALUE: Shown = Object.freeze({ value: null, origin: null });
const Drawn = Schema.UndefinedOr(Value);
const ReadingArgs = Schema.Struct({
  value: Value,
  drawn: Drawn,
  preview: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  id: Schema.String,
  follows: Schema.Boolean,
});
type ReadingArgs = typeof ReadingArgs.Type;
type DrawnValue = typeof Drawn.Type;
// What the listing's drawing follows: the listing the view draws, the line length that
// sizes its runs, 0 columns until measured, and the language its rows are coloured in.
const ListingArgs = Schema.Struct({
  listing: ListingValue,
  columns: Schema.Number,
  tab: Schema.Number,
  language: Schema.NullOr(Schema.String),
});
type ListingArgs = typeof ListingArgs.Type;

const TabKey = Schema.Literals(["preview", "source"]);
type TabKey = typeof TabKey.Type;

export const TextDocumentMessage = UiSchema.TaggedEnum({
  Drew: { value: Value },
  Settled: { value: Value },
  // Drawing `value` threw `reason`.
  Failed: { value: Value, reason: Schema.Defect() },
  PressedMore: {},
  PressedCopy: {},
  HeldSource: { block: Schema.String },
  // The listing's lines hold `columns` characters, a tab `tab` of them.
  MeasuredLines: { columns: Schema.Number, tab: Schema.Number },
  Overflowed: { overflows: Schema.Boolean },
  EditedAtLine: { key: Schema.String, line: Schema.Number, name: Schema.String },
  PickedTab: { tab: TabKey, focus: Schema.Boolean },
  FocusedTab: { tab: TabKey },
  RevealedTab: { tab: TabKey },
  Revised: {},
});
type Msg = typeof TextDocumentMessage.Type;

// The browser's work on the listing's rows, on the `code` the view draws them in
// (`ListingMount`): which runs the browser draws, the syntax colour painted on them
// (`RunColours`), the line length `update` sizes the runs by (`refit`), and the drawn
// heights a new size leaves out of date (`forget`). It stands for the Mount's lifetime,
// and `close` releases what it holds.
class ListingDrawing {
  readonly code: HTMLElement;
  readonly send: (message: Msg) => void;
  readonly signal: AbortSignal;
  #controller = new AbortController();
  /** The listing `code` draws. */
  listing: Listing = NO_LISTING;
  // The runs the browser has drawn since they last forgot a height (`forget`), and the
  // size each run was drawn with when last followed.
  drawn = new WeakSet<Element>();
  sized = new WeakMap<Element, string>();
  // The runs the browser draws now, which syntax colour paints (`RunColours`), while
  // the listing has a box (`listed`), so a document in a tab closed since the page
  // loaded takes no colour.
  shown = new Set<Element>();
  listed = false;
  colours: RunColours | null = null;
  // A new width gives the listing's lines another length, and its runs another height.
  // So can a new face, which shows where a drawn run changes height. The line length is
  // measured again in the next frame, outside the observer's delivery: measured in it
  // as Firefox's face arrives, the runs it resizes would resize the code it watches,
  // and Firefox can report the notification it couldn't deliver as an error. A hidden
  // listing is measured once it has a box: measured as each document drew, every closed
  // tab's listing would be a read of the page's layout, and Chromium's answer can take
  // longer for each document drawn before it.
  sizes = sizeObserver((entries) => {
    for (const { target, contentRect } of entries)
      if (target === this.code) this.list(contentRect.width > 0);
    nextFrame(() => {
      if (!this.signal.aborted && this.listed) this.refit();
    });
  });
  // The rows meet the `pre` while it shows them, and stop as a fold closes over them
  // (`fold`), or as the document leaves the page.
  sight: IntersectionObserver;

  constructor(code: HTMLElement, send: (message: Msg) => void) {
    this.code = code;
    this.send = send;
    this.signal = this.#controller.signal;
    this.sight = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting === false) this.fold();
      },
      { root: code.parentElement },
    );
    code.addEventListener(
      "contentvisibilityautostatechange",
      (event) => {
        const { skipped, target } = event as ContentVisibilityAutoStateChangeEvent;
        if (!(target instanceof Element)) return;
        if (!skipped) this.drawn.add(target);
        if (target.parentElement !== code) return;
        // A run reported skipped while it stands in view stays shown, read off the
        // boxes as `list` reads them. As a tab opens again, Chromium reports the runs
        // in view skipped before it draws them, and its report that they draw can
        // come after the frame that does.
        if (skipped) {
          if (runsInView(code).includes(target)) return;
          this.shown.delete(target);
        } else this.shown.add(target);
        this.colourShown();
      },
      { capture: true, signal: this.signal },
    );
  }

  close() {
    this.#controller.abort();
    this.sizes.disconnect();
    this.sight.disconnect();
    this.colours?.clear();
    this.shown.clear();
  }

  // Each draw that changes the listing, its language or its line length hands the
  // Mount its args, once the rows stand in `code`. The listing's first rows start the
  // observers, and the runs a new listing took away leave what the browser shows. A
  // listing the page shows is measured as its first rows draw, so the observer's first
  // delivery already sees its runs at their lines' heights; left to the next frame,
  // Firefox can report a loop of undelivered notifications for a long document.
  follow({ listing, language }: ListingArgs) {
    const { code } = this;
    if (this.colours?.lang !== language) {
      this.colours?.clear();
      this.colours = language
        ? new RunColours(language, (error) => {
            if (code.isConnected)
              code.dispatchEvent(
                new ErrorEvent("error", { error, bubbles: true, composed: true }),
              );
          })
        : null;
    }
    const first = !this.listing.runs.length && listing.runs.length > 0;
    if (listing !== this.listing)
      for (const run of [...this.shown])
        if (run.parentElement !== code) this.shown.delete(run);
    this.listing = listing;
    if (this.colours && this.colours.listing !== listing)
      this.colours.changed(listing, code);
    if (first) {
      this.sight.observe(code);
      this.sizes.observe(code);
      this.list(code.checkVisibility());
    }
    this.forget();
    if (this.listed) this.refit();
    this.showLone();
    this.colourShown();
  }

  // A skipped run keeps the height it was last drawn at, whatever its size says, until
  // its style resolves with neither `auto` nor `content-visibility: auto`. Chromium,
  // Firefox and WebKit all do so, though css-sizing-4 says otherwise
  // (browser/browser-support.md). Narrowed after its last runs were drawn, or rewritten
  // where it isn't shown, a long text can leave End short. So each run the browser has
  // `drawn` that is skipped now and whose size the view changed resolves its style once
  // as `hidden` without `auto`, and takes both back before anything is drawn. Only
  // those runs, since resolving every resized run costs Firefox far more on a large
  // text.
  forget() {
    const forgetting: [HTMLElement, string][] = [];
    for (const run of this.code.children) {
      if (!(run instanceof HTMLElement)) continue;
      const size = run.style.containIntrinsicBlockSize;
      const was = this.sized.get(run);
      this.sized.set(run, size);
      if (
        was !== undefined &&
        was !== size &&
        this.drawn.has(run) &&
        run.firstElementChild?.checkVisibility({ contentVisibilityAuto: true }) ===
          false
      )
        forgetting.push([run, size]);
    }
    for (const [run, size] of forgetting) {
      this.drawn.delete(run);
      run.style.contentVisibility = "hidden";
      run.style.containIntrinsicBlockSize = size.replace(/^auto\s+/, "");
    }
    for (const [run] of forgetting) getComputedStyle(run).contentVisibility;
    for (const [run, size] of forgetting) {
      run.style.removeProperty("content-visibility");
      run.style.containIntrinsicBlockSize = size;
    }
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
    if (listed) for (const run of runsInView(this.code)) this.shown.add(run);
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
    this.sizes.unobserve(this.code);
    this.sizes.observe(this.code);
  }

  colourShown() {
    if (this.listing.runs.length)
      this.colours?.follow(this.code, this.listed ? this.shown : new Set());
  }

  // Tells `update` the line length the drawn rows hold, which sizes the runs.
  refit() {
    const length = this.listing.runs.length ? lineColumns(this.code) : null;
    if (length) this.send(TextDocumentMessage.MeasuredLines(length));
  }

  // A lone run is never skipped (`RunView`), so no change of state says it shows.
  showLone() {
    const run = this.code.childElementCount === 1 ? this.code.firstElementChild : null;
    if (run) this.shown.add(run);
  }
}

// The drawing of one root, on the figure its view drew: when a value's rows may draw
// (`show`), and the preview's blocks or frame and the measures of each reading (the
// header's "How it is drawn"). It stands for the Mount's lifetime, and `close` releases
// what it holds.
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
  // Whether the first value has drawn: a document the page doesn't show draws it later
  // (`drawLater`).
  built = false;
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
    value: Shown;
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
  // The readings are measured again in the next frame after a resize, outside the
  // observer's delivery, as the listing's line length is (`ListingDrawing`).
  sizes = sizeObserver(() =>
    nextFrame(() => {
      if (this.signal.aborted) return;
      this.holdSource();
      this.measureMore();
    }),
  );
  readonly figure: HTMLElement;
  readonly send: (message: Msg) => void;
  args: ReadingArgs;

  constructor(
    figure: HTMLElement,
    parts: {
      host: HTMLElement;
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
    this.host = parts.host;
    this.listing = parts.listing;
    this.pre = parts.pre;
    this.code = parts.code;
    this.preview = parts.preview;
    const source = this.listing.parentElement;
    const shown = this.preview?.parentElement;
    this.panels =
      shown && source && source !== figure ? { preview: shown, source } : null;
    if (this.panels) this.firstBox = this.host.getBoundingClientRect().height;
    const { signal } = this;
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
  }

  close() {
    this.rendering++;
    this.#controller.abort();
    this.#waiting?.done();
    this.#waiting = null;
    this.finishFrame?.();
    this.sizes.disconnect();
    this.undress?.();
    this.undress = null;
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
  // as the file editor does for a link to that line (lf-file-editor.js, `Asked`),
  // which `update` asks of Leaf. The widget is assumed to answer such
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
  // (`addressPlaces`), and a picture or a file it names by a path is the one beside the
  // file, where the page binds the file (`boundFile`). A link to another file opens
  // it in a new tab, as a link that leaves the page does (`pageLinks`). Any other
  // fragment names the page's own place. A fold the text changed inside stays as the
  // reader left it.
  async preparePreview(
    source: string,
    file: string | null,
    origin: DataOrigin | null,
    binding: string | null,
    rendering: number,
  ) {
    const content = markdownFileFragment(source, pageLinks);
    for (const block of content.querySelectorAll(BLOCKS))
      block.setAttribute("data-lf-passage", "");
    markPictures(content, file, origin);
    const places = addressPlaces(content);
    const { id } = this.args;
    for (const link of content.querySelectorAll('a[href^="#"]')) {
      const name = (link.getAttribute("href") ?? "").slice(1);
      const address = name ? places.get(slugWords(name)) : undefined;
      // Spelled as a widget's fragment is (`fragmentUrl`): each `%` kept.
      if (id && address)
        link.setAttribute("href", `#${id}:${address.replaceAll("%", "%25")}`);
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
  // A new value the view names, which `show` sent (`Drew`), reaches `follow` in the task
  // that committed its marks and drew its rows: the preview's blocks `show` prepared are
  // written here, `followFrame` starts the frame's load wait, and `settle` measures the
  // drawing.
  follow(args: ReadingArgs) {
    const first = this.seen === null;
    const { value, drawn } = args;
    if (first || drawn !== this.named) {
      this.named = drawn;
      if (this.#waiting && this.#waiting.value === drawn)
        try {
          this.#waiting.write();
        } catch (error) {
          this.send(
            TextDocumentMessage.Failed({ value: this.#waiting.value, reason: error }),
          );
        }
      this.followFrame(drawn);
      if (!first) this.settle(drawn);
    }
    if (first || value !== this.seen?.value) void this.show(args);
    this.seen = args;
  }
  seen: ReadingArgs | null = null;

  // The view names the reading `show` drew, in the task that drew it, with its marks
  // and the origin they name, and the drawing is measured with its caption and count
  // in place (`measure`). The `show` waiting for that reading is done.
  settle(value: DrawnValue) {
    if (value === undefined || this.signal.aborted) return;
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
    this.holdSource(this.firstBox);
    this.firstBox = null;
    this.measureMore();
  }

  // The HTML preview's frame loads each text the view writes in its `srcdoc`, in a task
  // after the draw that wrote it, so the wait for that load starts in the draw's task.
  followFrame(value: DrawnValue) {
    const frame = this.preview;
    const source = textOf(value?.value ?? null);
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
    const { value: shown, preview, language } = args;
    const { value, origin } = shown;
    const { host } = this;
    const source = textOf(value);
    const file = fileOf(value);
    // The binding of a file the page binds, which a bound file's value and its
    // editor's name by `key`.
    const binding = typeof value === "string" ? null : (value?.key ?? null);
    try {
      if (language) await ensureSyntaxLanguage(language);
      // A document the page shows draws at once; one it doesn't, as in a closed tab,
      // first draws once the page has presented (`drawLater`), and this draw completes
      // without it: the page counts the draws as an arrival. Drawn in page order, a
      // reload on the last of many tabs would show its document only after all the
      // documents before it. Drawn before presentation, they would hold it back, and
      // Firefox, which styles a closed tab's rows too, would restyle every one of them
      // as the page presented.
      if (!this.built && !presented && !host.checkVisibility())
        return drawLater(this, args, rendering);
      // The Markdown preview's next children, prepared before this draw writes
      // anything, so the source rows, the preview and the marks naming their revision
      // change together in one draw (`preparePreview`, `write`): the view draws the
      // rows of the value it names (`relist`), and `follow` writes the preview's.
      const blocks =
        preview === "markdown"
          ? await this.preparePreview(source, file, origin, binding, rendering)
          : null;
      if (rendering !== this.rendering) return;
      // The rows, the preview and the marks naming their value commit together, in the
      // draw `Drew` starts, which hands the value back to the readings (`follow`), so
      // nothing that reads the page between them sees words under another value's
      // marks. Where the view names this value already, as after a newer value gave way
      // to this one before it drew, no draw follows, and its rows stand already.
      let dressed: Promise<void> | null = null;
      const write = () => {
        dressed = this.write(value, blocks);
      };
      if (shown === this.named) {
        write();
        this.measure();
      } else {
        const named = new Promise<void>((done) => {
          this.#waiting?.done();
          this.#waiting = { value: shown, write, done };
        });
        this.send(TextDocumentMessage.Drew({ value: shown }));
        await named;
      }
      if (rendering !== this.rendering) return;
      await this.frameLoaded;
      await dressed;
    } catch (error) {
      if (rendering !== this.rendering) return;
      this.send(TextDocumentMessage.Failed({ value: shown, reason: error }));
    } finally {
      if (rendering === this.rendering)
        this.send(TextDocumentMessage.Settled({ value: shown }));
    }
  }

  // Writes the preview's `blocks` for `value`, which `show` prepared, as the view draws
  // its rows, and returns the dressing of the preview's code. The first draw starts the
  // readings' measures.
  write(
    value: DocumentValue | null,
    blocks: Awaited<ReturnType<Readings["preparePreview"]>>,
  ) {
    if (!this.built) {
      this.built = true;
      this.sizes.observe(this.listing);
      this.sizes.observe(this.code);
      if (this.panels && this.preview) {
        this.sizes.observe(this.panels.preview);
        this.sizes.observe(this.panels.source);
        this.sizes.observe(this.preview);
      }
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
    // are, once it stands in the page, whose face decides its colour. The colouring is
    // taken off as the drawing closes (`undress`).
    const dressed =
      shown instanceof HTMLDivElement
        ? dressCode(shown).then((release) => {
            if (this.signal.aborted) release();
            else this.undress = release;
          })
        : null;
    return dressed;
  }
  // Takes off the colouring the preview's dressing painted.
  undress: (() => void) | null = null;
}

// The drawn elements ReadingsMount and ShowWhole reach directly via Effect UI refs.
const DocumentRoot = Renderer.ref<HTMLElement>("TextDocument.root");
const ListingRef = Html.ref("TextDocument.listingBox", "div");
const ListingPre = Html.ref("TextDocument.listing", "pre");
const ListingCopy = Html.ref("TextDocument.copy", "button");
const ListingCodeRef = Html.ref("TextDocument.code", "code");
const PreviewDivRef = Html.ref("TextDocument.previewDiv", "div");
const PreviewFrameRef = Html.ref("TextDocument.previewFrame", "iframe");
const PreviewTab = Renderer.ref<unknown>("TextDocument.preview");
const SourceTab = Renderer.ref<unknown>("TextDocument.source");
const TabBtnRef = Html.ref("TextDocument.tabBtn", "span");

// The drawing on the figure (`Readings`), which draws each change of its args and tells
// `update` what it measured and what the reader asked of the preview while
// a `Busy` holds readiness until that drawing stands.
export const ReadingsMount = Mount.makeStream(
  "Readings",
  { args: ReadingArgs.fields },
  (figure: HTMLElement, initial, changes) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const host = Option.getOrNull(yield* refs.lookup(DocumentRoot));
        const listing = Option.getOrNull(yield* refs.lookup(ListingRef));
        const pre = Option.getOrNull(yield* refs.lookup(ListingPre));
        const code = Option.getOrNull(yield* refs.lookup(ListingCodeRef));
        if (!host || !listing || !pre || !code) return;
        const preview =
          Option.getOrNull(yield* refs.lookup(PreviewDivRef)) ??
          Option.getOrNull(yield* refs.lookup(PreviewFrameRef));
        const readings = new Readings(
          figure,
          { host, listing, pre, code, preview },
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

// The browser's work on the listing's rows the view draws in `code` (`ListingDrawing`),
// which follows each listing, line length and language the view draws, and tells
// `update` the line length it measures.
const ListingMount = Mount.makeStream(
  "Listing",
  { args: ListingArgs.fields },
  (code: HTMLElement, _initial, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const drawing = new ListingDrawing(code, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => drawing.close()));
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => drawing.follow(args)),
        );
      }),
    ),
);

// Synchronizes the embedded Preview/Source `<lf-tabs>` with Leaf's view store (`viewsOf`)
// so reload persistence and fragment/comment reveal (`#id--preview`, `#id--source`) work
// cleanly without depending on a custom-element upgrade for `<lf-tabs>`. The holder is
// no widget host, so `views.show` writes each panel's `hidden` and the view draws none.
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
      if (btn) focusDestination(btn, "move");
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
    value: Schema.optional(Value),
  }),
  model: Schema.Struct({
    drawn: Drawn,
    // The rows the view draws, of the value it names (`relist`).
    listing: ListingValue,
    // How many characters a line of the listing holds, which sizes its runs.
    lineLength: Schema.NullOr(
      Schema.Struct({ columns: Schema.Number, tab: Schema.Number }),
    ),
    settled: Drawn,
    failed: Schema.NullOr(TextDocumentMessage.cases.Failed),
    all: Schema.Boolean,
    overflows: Schema.Boolean,
    previewBlock: Schema.NullOr(Schema.String),
    activeTab: TabKey,
    focusedTab: Schema.NullOr(TabKey),
    // The tab a key's step last landed on, while the reader stands there, and the
    // count of steps that names each (`WalkStop`).
    walked: Schema.NullOr(Schema.Struct({ tab: TabKey, step: Schema.Number })),
  }),
  message: TextDocumentMessage,
}).make({
  init: () => ({
    drawn: undefined,
    listing: NO_LISTING,
    lineLength: null,
    settled: undefined,
    failed: null,
    all: false,
    overflows: false,
    previewBlock: null,
    activeTab: "preview",
    focusedTab: null,
    walked: null,
  }),
  // A revision that takes the preview away takes the tabs the walk stands on.
  onPropsChange: (props, previous) =>
    previous.attrs?.preview && !props.attrs?.preview
      ? TextDocumentMessage.Revised()
      : undefined,
  update: {
    Drew: ($, { value }) =>
      value === $.model.drawn
        ? $
        : $.evolve({
            drawn: value,
            listing: relist($.model.listing, textOf(value.value)),
          }),
    MeasuredLines: ($, { columns, tab }) =>
      $.model.lineLength?.columns === columns && $.model.lineLength.tab === tab
        ? $
        : $.evolve({ lineLength: { columns, tab } }),
    Settled: ($, { value }) =>
      value === $.model.settled ? $ : $.evolve({ settled: value }),
    Failed: ($, failed) => $.evolve({ failed: () => failed }),
    PressedMore: ($) => $.evolve({ all: true }).run(ShowWhole.make()),
    PressedCopy: ($) => $.run(PressCopy.make({ ref: ListingCopy })),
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
    // A pick with focus is a key's step, which stands on the tab it lands on; any
    // other pick leaves the place the last step said.
    PickedTab: ($, { tab, focus }) => {
      const step = ($.model.walked?.step ?? 0) + 1;
      const next = $.evolve({
        activeTab: tab,
        walked: focus ? { tab, step } : null,
        ...(focus ? { focusedTab: tab } : {}),
      });
      return focus ? next.run(FocusDocumentTab.make({ tab })) : next;
    },
    FocusedTab: ($, { tab }) =>
      $.model.focusedTab === tab ? $ : $.evolve({ focusedTab: tab }),
    RevealedTab: ($, { tab }) =>
      $.model.activeTab === tab ? $ : $.evolve({ activeTab: tab }),
    // Tabs drawn again for a preview a revision brings back are no new step.
    Revised: ($) => ($.model.walked ? $.evolve({ walked: null }) : $),
  },
  // What the view says of the text, its caption, count, marks and frame, is of the
  // value the readings last drew (`drawn`), so it changes with the words it names; the
  // value to draw next goes to the readings.
  view: (
    h,
    {
      drawn,
      listing,
      lineLength,
      settled,
      failed,
      all,
      overflows,
      previewBlock,
      activeTab,
      focusedTab,
      walked,
    },
  ) => {
    const id = h.props.id ?? "";
    const attrs = h.props.attrs ?? {};
    const label = attrs.label ?? null;
    const sourceAttr = attrs.source ?? null;
    const reference = attrs.for ?? null;
    const preview = attrs.preview ?? null;
    const namedLang = sourceCodeLanguage(attrs, h.props.children);
    const language = namedLang === undefined ? preview : namedLang;
    const bound = attrs["data-lf-bound"] ?? attrs["data-bound"] ?? "start";
    const value = h.props.value ?? NO_VALUE;
    const shownValue = drawn?.value ?? null;
    const origin = drawn?.origin ?? null;
    const source = textOf(shownValue);
    const file = fileOf(shownValue);
    const named = label ?? nameOf(shownValue) ?? sourceAttr ?? reference ?? "";
    const columns = lineLength?.columns ?? 0;
    const tab = lineLength?.tab ?? 0;
    // The lines the listing holds, counted as its runs are drawn.
    let count = 0;
    const runs = listing.runs.map((run) => {
      const drawn = h.lazy(RunView, run, count, columns, tab);
      count += run.rows.length;
      return drawn;
    });
    // The listing's Copy stands in a toolbar of its own at its corner, and Enter on the
    // listing, a stop for the keyboard, presses it.
    const rows = withKeys(
      h,
      {
        title: "On a code block",
        rows: [
          {
            id: "code.copy",
            keys: ["Enter"],
            title: "copy code",
            message: TextDocumentMessage.PressedCopy(),
          },
        ],
      },
      (keys) =>
        h.div
          .ref(ListingRef)
          .class("lf-text-document-listing lf-ring-frame")
          .children(
            keys
              .control(keys.scope(h.pre), "code.copy")
              .ref(ListingPre)
              .style({ "--lf-number-digits": digits(count) })
              .attrs({
                tabindex: "0",
                ...(preview
                  ? marks("source", file, origin)
                  : { "data-lf-bound-box": "" }),
              })
              .pipe(asReadingRegion({ name: "" }))
              .children(
                h.code
                  .ref(ListingCodeRef)
                  .onMount(ListingMount({ listing, columns, tab, language }))
                  .children(runs),
              ),
            h.div
              .attrs(offerAttributes("div", "lf-text-document-bar lf-mark-bar"))
              .attr("data-lf-joined", "")
              .children(copyMark(h, { noun: "code", value: source, ref: ListingCopy })),
          ),
    );
    // The press under the readings, which shows the whole document in each and goes.
    const more = h.div
      .attrs(offerAttributes("div", "lf-text-document-foot"))
      .attr("hidden", all || !overflows ? "" : undefined)
      .children(
        actionPress(
          h,
          "inline",
          "lf-text-document-more",
          undefined,
          { key: "lf-text-document-more" },
          (press) =>
            press
              .on("click", TextDocumentMessage.PressedMore())
              .children(`Show all ${count} lines`),
        ),
      );
    const shown = marks("preview", file, origin);
    const previewId = `${id}--preview`;
    const sourceId = `${id}--source`;
    const previewTabId = `lf-tab-${previewId}`;
    const sourceTabId = `lf-tab-${sourceId}`;
    const isPreview = activeTab === "preview";
    const readings = preview
      ? [
          h
            .el("lf-tabs")
            // Its `lf-` id keeps the generated holder out of commentable targets while
            // still keying reload persistence in `viewsOf`.
            .attr("id", `lf-views-${id}`)
            // Its members are this document's data readings, not authored page content.
            // Preview comes first so quotes naming no datum resolve there rather than in Source.
            .attr("data-lf-gen", "1")
            .attr("data-lf-views", "")
            .attr("data-lf-rendered", "")
            .attr("data-lf-view-members", "lf-tab")
            .onMount(SyncPreviewTabs({ id, activeTab }))
            .children(
              // The keys work on the strip, which scrolls from a part's layer beside it.
              withKeys(h, previewTabKeys(activeTab, focusedTab), (keys) =>
                ReadingRegions(h, {
                  key: "strip",
                  view: (regions) =>
                    keys
                      .control(keys.scope(regions.region(h.div, { name: "" })))
                      .attrs(offerAttributes("div", "lf-tabstrip"))
                      .attr("role", "tablist")
                      .attr("aria-label", named || undefined)
                      .children(
                        (
                          [
                            ["preview", previewId, previewTabId, "Preview"],
                            ["source", sourceId, sourceTabId, "Source"],
                          ] as const
                        ).map(([tab, panelId, tabElId, tabLabel]) => {
                          const selected = activeTab === tab;
                          const stop =
                            walked?.tab === tab
                              ? WalkStop({
                                  noun: "Tab",
                                  position: tab === "preview" ? 1 : 2,
                                  total: 2,
                                  step: walked.step,
                                  list: [previewTabId, sourceTabId],
                                })
                              : null;
                          const button = h.span
                            .key(tab)
                            .ref(TabBtnRef.at(tab))
                            .attrs(selectableAttributes("tab", "lf-tab-btn"))
                            .attr("id", tabElId)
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
                                .children(
                                  tabLabel,
                                  h.span
                                    .class("lf-tab-mark")
                                    .attr("aria-hidden", "true"),
                                ),
                            );
                          return stop ? button.onMount(stop) : button;
                        }),
                        h.span.class("lf-tab-selection").attr("aria-hidden", "true"),
                      ),
                }),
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
                .pipe(asReadingRegion({ name: "", bound }))
                .attr("tabindex", isPreview ? "0" : "-1")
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
                .pipe(asReadingRegion({ name: "", bound }))
                .attr("tabindex", isPreview ? "-1" : "0")
                .attr(
                  "style",
                  previewBlock ? `--lf-preview-block: ${previewBlock}` : undefined,
                )
                .children(rows),
            ),
        ]
      : [rows];
    const figure = h.figure
      .class("lf-text-document-view")
      .attr("data-lf-gen", "1")
      .attr("hidden", drawn === undefined ? "" : undefined)
      .attr("data-lf-all", all ? "" : undefined)
      .attrs(preview ? {} : marks("document", file, origin))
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
    return drawRoot(h, (root) =>
      root.ref(DocumentRoot).children(
        settled !== value && Busy(h, {}),
        // A drawing that failed shows why until there is another value to draw.
        failed?.value === value &&
          ShowFailure(h, {
            props: { reason: failed.reason, source: textOf(value.value) },
          }),
        figure,
        // Until the first value draws, the written children stand in its place, which the
        // first drawing's measure keeps the box of (`firstBox`).
        drawn === undefined && h.props.children?.length
          ? drawSource(h, h.props.children)
          : null,
      ),
    );
  },
});

export default defineWidget("lf-text-document", TextDocument);
