/* lf-dial: how much of the page to show, from the author's gists to every detail.
 *
 * Three depths, each showing all the one before it shows and more, so turning the
 * dial only ever adds or removes text and never swaps one wording for another:
 * Skim shows the lede, open awaiting questions, each block the author marked `.gist`
 * and the headings above them; Read shows the page as written; Everything also opens
 * every closed `details`. Skim shows nothing Read doesn't, so it keeps nothing inside
 * a closed `details`.
 *
 * A gist is whatever a reader needs to understand the page at a high level, of any
 * kind: a passage's conclusion, a figure with its caption, a chart, a video, a canvas
 * or a table. Which blocks those are is the author's judgment for this page and its
 * reader, so Skim keeps what the author marks plus any open awaiting widget (with its
 * enclosing group) and folds everything else (the maintainer's choice: Skim cuts by
 * its goal, not by a list).
 * Rejected: keeping every picture Leaf reads as one (`visualTags`) whether marked or
 * not. Its list of tags folded a video or a canvas a skimmer needed, kept pictures one
 * didn't, and grew an exception for each kind of picture that wasn't the page's, such
 * as decoration and the icons a widget draws. A widget holding the author's markup,
 * such as a tab, a question or an animation, stays whole at Skim when a gist stands
 * inside it.
 *
 * Which depth stands is this tab's view of the page, as a tab set's open panel is, so
 * the tab keeps it (lf-dial.js, `members`): no event records it, and a reload comes
 * back to it. Read is the default, so a page shows as authored until the reader turns
 * the dial.
 *
 * Skim folds the rest with `hidden="until-found"`, so find-in-page, a fragment, the On
 * walk and travel to a comment still reach folded text and open the run holding it
 * (`beforematch`). Folding walks the element the dial stands in, which is also the box
 * it sticks within, such as a column page's `main`, a sidebar page's body, a tab or a
 * message, so where the author writes the dial says what it governs. An `aside` there
 * folds like any block (the maintainer's request). Rejected: walking the view or
 * `main` holding the dial. On a sidebar page that walk takes the Layout's regions for
 * blocks, folding the sidebar's contents and setting a ⋯ in the Layout's row, and
 * sparing the sidebar takes a rule that never folds an `aside`, which keeps every
 * aside in the flow at Skim, gist or not. Rejected too: finding the dial's region from
 * the Layout's declarations, which couples the dial to the Layout's internals, and
 * which can't say what a dial in a header spanning both regions governs. The walk
 * descends only into plain structure that holds the lede,
 * a gist or a heading that stands. Everything else is folded or kept whole: a line of
 * text, one with words of its own or only inline children, which keeps a gist in its
 * line whole; a table, whose cells stand in its grid; a figure, whose caption labels
 * all it holds, so a gist inside one shows the rest of it too; a disclosure, whose
 * summary is its control; and a Leaf element, whose children are its own. Such a block
 * stays only for a gist or lede inside it, since a heading in it can't stand alone. A
 * heading stands at Skim when a lede or gist follows it in document order
 * before the next heading of its rank or above, so a section with nothing for a
 * skimmer folds whole, heading included. Keeping every heading was rejected: it made
 * Skim a fixed cut of every section, whether or not one had anything for a skimmer.
 *
 * Skim draws one quiet ⋯ for each gap in what it shows, and pressing it unfolds that
 * gap alone. A gap is every block between two kept ones in document order, whatever
 * structure holds them, so a section folded whole joins the folded rest of the section
 * before it, and nested sections fold as flat ones do. A ⋯ at a section's end and
 * another for the gist-less section after it was rejected: two marks stood for one
 * gap. The ⋯ stands after the gap's blocks in the box the gap starts in, so a gap that
 * runs to that box's end, as the rest of a section does, leaves its ⋯ as the box's
 * last child, and the section's box and every mark drawn on it hold the ⋯. After a
 * press the page shows more than Skim, so Skim's button wears its selection faded, and
 * pressing it folds the page to Skim again (the maintainer's request). A ⋯ whose gap
 * holds a heading previews the outermost headings in it (`lfPreview`), so a skimmer
 * can tell which sections lie behind it before pressing. Writing those names on the
 * page was rejected, since Skim shows only the passages the author chose. The dial
 * writes only what it folded: an element already hidden, such as an inactive tab, is
 * never touched, the margin is never folded, and leaving Skim takes back exactly the
 * folds and markers it made.
 *
 * Turning the dial keeps the reader's place. The block at the reading line, a quarter
 * of the way down the window, stays where it stood; when Skim folds that block, the
 * heading or gist it ran under takes its place on the line, so the reader lands on
 * what summarizes what they were reading. The blocks still shown then glide from where
 * they stood and the ones arriving fade in, so the eye can follow the page closing up
 * around the reader or opening out from them. Leaf's one hold keeps the place
 * (`holdPlace`), since the browser's scroll anchoring can't: Skim hides the block it
 * anchors.
 *
 * The dial is a radio group of the three depths (`radioGroup`), the control every
 * choice among a few views takes, as a recording's scopes and an image pair's views
 * do. Tab and the go-to key reach it, and inside it the arrow keys step one depth, as
 * in any radio group. It sticks at the window's top, at the column's end, so the
 * reader can turn it wherever they are reading rather than only at the top, which is
 * where keeping their place matters.
 *
 * Each depth's button says under its word how long that depth takes to read, so the
 * reader can weigh a depth before turning to it. The time is an estimate: the words a
 * depth shows at a silent reading rate, and a fixed time for each picture
 * (`WORDS_PER_SECOND`, `PICTURE_SECONDS`). Pointing at a depth, with a pointer, focus or
 * a finger's hold, hangs each depth's page under its own button as a sheet of its own,
 * drawn to one scale, so how far down a sheet runs shows how much of the page its depth
 * keeps. The page shows between the sheets, the pointed one stands in full ink, and a
 * frame in the accent rings the depth that stands. On the page, what turning to the
 * pointed depth would hide fades, and where it would open more wears a dashed ring. The
 * maintainer chose this from a playground that also tried minutes beside each word and
 * a gauge at rest, and bars, strips and a map of the page in Leaf's preview face, and
 * minutes on each ⋯.
 *
 * The sheets are the dial's preview: the dial draws them, and Leaf times them and puts
 * them away. The tag declares `draws-preview` (module-previews.md), so Leaf keeps its
 * own preview face unseen and hangs the sheets once the pointer has rested a short
 * while rather than after a tooltip's dwell, since the maintainer asked that what is
 * part of the dial answer the pointer at once. Leaf's preview stands clear of the
 * controls on the page, so where a link sat under the dial a chart in it stood beside
 * the dial, away from the buttons it compares; hanging each sheet under its own button
 * is an exception to one preview face the maintainer chose. Leaf still opens and ends
 * the preview on every route, makes it Escape's first step and gives a screen reader
 * each depth's description on focus. A plain click on the dial or an arrow key in its
 * depths, while the sheets hang, aims at the depth it reached, as a chart's key reaching
 * another point does (`lf-preview` with `aim`), so the sheets stay up and the frame
 * can be seen gliding to the depth turned to, the maintainer's choice. Otherwise they go
 * as Leaf's preview goes, a tap on touch included, since a finger that lifted reads no
 * preview. A sheet holds no control, since a preview reads and never
 * acts: pressing one only aims at the sheets again. Pointing marks the page only within
 * a window's height of what the window shows, so a reader who scrolls far while
 * pointing finds the rest unmarked; that keeps pointing the same cost on any page.
 *
 * The Mount indexes the authored nodes a preview can mark, so moving between sheets
 * touches only what stands near the reader. A turn or a gap press reads the page it
 * changes and keeps the reader's place in that same Command. The Mount and each
 * Command find the dial, and the element it folds, from the view's own node. */
import {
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
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, Members, widgetProps } from "/runtime/effect-widget.js";
import {
  focusDestination,
  holdPlace,
  motion,
  move,
  nameOf,
  onPress,
  phrasing,
  readAtom,
  readObligations,
  shownWindow,
} from "/runtime/widget-api.js";
import {
  offer,
  offerAction,
  offerAttributes,
  radioGroup,
} from "/runtime/lib/controls.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import { keeps, keepsOnEach } from "/runtime/lib/keeps.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { plainPress } from "/runtime/lib/keys.js";

const Depth = Schema.Literals(["skim", "read", "all"]);
type Depth = typeof Depth.Type;
const DEPTHS = Depth.literals;
const LABELS = { skim: "Skim", read: "Read", all: "Everything" };
const PREVIEWS = {
  skim: "The page's argument and what it asks of you",
  read: "The page as written",
  all: "With every closed detail open",
};

const RANKED = "h1, h2, h3, h4, h5, h6";
const HEADING = `${RANKED}, hgroup`;
// What Skim keeps for its own sake; a heading stands for the ones it heads.
const SUMMARY = ".lf-lede, .gist";
// Blocks the dial keeps whole whatever they hold: a table, whose cells stand in its
// grid, a figure, whose caption labels all it holds, and a disclosure, whose summary is
// its control.
const WHOLE = "table, figure, details";
// Never folded: what draws nothing, and words no author wrote, such as Leaf's labels.
const STANDS = "script, style, template, [data-lf-gen]";
const FOLDED = "data-lf-dial-folded";
// On the standing depth's button while the page shows a gap it folded: the word
// face's variant for a selection the page shows only in part (control-faces.js).
const PARTIAL = "data-lf-partial";
// Motion past this many blocks would cost more than the eye can follow.
const MOVING = 120;

const isLeafTag = (node: Element) => node.localName.startsWith("lf-");
const rank = (heading: Element) =>
  Number(
    (heading.matches(RANKED) ? heading : heading.querySelector(RANKED))?.localName[1] ??
      7,
  );
// Whether an element is a line of text: one with words of its own, or one whose
// children all stand in a line of words (`phrasing`), as an image beside a link and an
// `em` does. A block among its children makes it structure, whose stray inline
// children, such as a button, fold as blocks.
const isLine = (element: Element) => {
  if (
    [...element.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && /\S/.test(node.textContent ?? ""),
    )
  )
    return true;
  const children = [...element.children].filter((child) => !child.matches(STANDS));
  return children.length > 0 && children.every(phrasing);
};
// The headings in `blocks` that no earlier one among them outranks: the sections a run
// folds, rather than each of their subsections.
const outermost = (blocks: readonly Element[]) => {
  const found = [];
  let top = 7;
  for (const block of blocks)
    for (const heading of [block, ...block.querySelectorAll(RANKED)]) {
      if (!heading.matches(RANKED) || rank(heading) > top) continue;
      top = rank(heading);
      found.push(heading);
    }
  return found;
};
const shown = (node: Element) => node.isConnected && !node.closest(`[${FOLDED}]`);

// A depth's time is its words at a silent reading rate of 238 a minute, Brysbaert's
// (2019) mean for non-fiction, and 12 seconds for each picture.
const WORDS_PER_SECOND = 238 / 60;
const PICTURE_SECONDS = 12;
// What holds no words a reader reads: Leaf's chrome, a drawing, a widget's data.
const UNREAD = `${STANDS}, svg, [data-lf-content="data"]`;
// What the estimate times as a picture: what draws rather than says, apart from
// decoration, which no reader looks at for its own sake.
const PICTURE = 'img, svg, video, canvas, [data-lf-content="data"]';
const DECORATIVE =
  '[aria-hidden="true"], img[alt=""], [role="presentation"], [role="none"]';
const GHOST = "data-lf-dial-ghost";
// How tall Everything's sheet stands, the tallest, since each depth shows all the one
// before it does. A sheet is drawn in rows of one line of text and its gap.
const TALL = 112;
const ROW = 3;

const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
const secondsAt = (block: Sized, depth: Depth) =>
  depth === "skim"
    ? block.skim
      ? block.read
      : 0
    : depth === "read"
      ? block.read
      : block.all;

// A depth's blocks as the bars its sheet draws, `scale` rows' worth of pixels to the
// second: each block as many rows as its place on the sheet rounds to, and a heading or
// a picture a row at least, where that leaves the sheet no more than a row past its
// length. A block with no row of its own is drawn with the bar after it, so a sheet
// draws at most a bar a row however long the page.
const barsAt = (blocks: Sized[], depth: Depth, scale: number) => {
  const bars: Bar[] = [];
  let length = 0;
  let rows = 0;
  for (const block of blocks) {
    const seconds = secondsAt(block, depth);
    if (!seconds) continue;
    length += seconds * scale;
    const due = Math.round(length / ROW);
    const to = block.kind === "text" ? due : Math.max(due, Math.min(rows + 1, due + 1));
    if (to > rows) bars.push({ kind: block.kind, rows: to - rows });
    rows = Math.max(rows, to);
  }
  return bars;
};
const rowsOf = (bars: readonly Bar[]) => bars.reduce((sum, bar) => sum + bar.rows, 0);

// The nodes among `nodes`, in document order down the page, that stand within a
// window's height of what the window shows, found by halving, so pointing marks the
// same few blocks on a page of any length.
const nearWindow = <T extends Element>(nodes: readonly T[]) => {
  const window = shownWindow();
  const reach = window.bottom - window.top;
  let low = 0;
  let high = nodes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const node = nodes[middle];
    if (!node) break;
    if (node.getBoundingClientRect().bottom < window.top - reach) low = middle + 1;
    else high = middle;
  }
  const near = [];
  for (let i = low; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node || node.getBoundingClientRect().top > window.bottom + reach) break;
    near.push(node);
  }
  return near;
};

const BlockKind = Schema.Literals(["heading", "picture", "text"]);
type Sized = {
  kind: typeof BlockKind.Type;
  skim: boolean;
  read: number;
  all: number;
};
const Bar = Schema.Struct({ kind: BlockKind, rows: Schema.Number });
type Bar = typeof Bar.Type;

type FoldRun = { after: Element | null; blocks: Element[] };
const Bars = Schema.Array(Bar);
const SizesRead = Schema.Struct({
  skim: Schema.Number,
  read: Schema.Number,
  all: Schema.Number,
  bars: Schema.Struct({ skim: Bars, read: Bars, all: Bars }),
});
type Sizes = typeof SizesRead.Type;

const OPENED = "data-lf-dial-opened";
const MORE = ".lf-dial-more";

// Open awaiting widgets in `scope` that Skim keeps automatically, read through Leaf's
// canonical obligation reading rather than tag names: each unanswered widget obligation
// once the server's reading is in, or every widget whose markup declares `awaits`
// (`asks`) while waiting or offline so initial Skim never folds an unanswered question.
function openAwaiting(scope: Element): ReadonlySet<Element> {
  const obligations = readObligations(readAtom, scope);
  if (obligations.phase === "ready") {
    const open = new Set<Element>();
    for (const item of obligations.unanswered) {
      const place = obligations.places.get(item.id);
      if (place) open.add(place);
    }
    return open;
  }
  if (!obligations.asks) return new Set();
  const asking = [...scope.querySelectorAll("*")].filter(
    (node) => isLeafTag(node) && readObligations(readAtom, node).asks,
  );
  return new Set(
    asking.filter(
      (node) => !asking.some((other) => other !== node && node.contains(other)),
    ),
  );
}

class Reading {
  readonly host: HTMLElement;
  readonly scope: Element;
  readonly #openAwaiting: ReadonlySet<Element>;
  readonly #awaitingHolders: ReadonlySet<Element>;

  constructor(host: HTMLElement, scope: Element) {
    this.host = host;
    this.scope = scope;
    this.#openAwaiting = openAwaiting(scope);
    // Ancestors of each open awaiting widget up to `scope`, stopping at any closed
    // disclosure so `#summarizes` is an O(1) lookup and respects closed `<details>`.
    const holders = new Set<Element>();
    for (const node of this.#openAwaiting) {
      for (let at = node.parentElement; at && at !== scope; at = at.parentElement) {
        if (this.#closed(at)) break;
        holders.add(at);
      }
    }
    this.#awaitingHolders = holders;
  }

  // Words in the block as Read or Everything shows it.
  #wordsIn(block: Element, all: boolean) {
    let words = 0;
    if (!block.matches(UNREAD)) {
      const walker = block.ownerDocument.createTreeWalker(
        block,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        (node) =>
          node instanceof Element &&
          (node.matches(UNREAD) ||
            (!all &&
              node.parentElement !== null &&
              this.#closed(node.parentElement) &&
              node.localName !== "summary"))
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode())
        if (node.nodeType === Node.TEXT_NODE)
          words += node.textContent?.match(/\S+/g)?.length ?? 0;
    }
    return words;
  }

  measure() {
    const sized: Sized[] = [];
    for (const block of this.blocks(this.scope)) {
      if (block === this.host) continue;
      const skim = this.#kept(block);
      const pictures = this.#picturesIn(block, false);
      sized.push({
        kind: block.matches(HEADING) ? "heading" : pictures ? "picture" : "text",
        skim,
        read:
          this.#wordsIn(block, false) / WORDS_PER_SECOND + pictures * PICTURE_SECONDS,
        all:
          this.#wordsIn(block, true) / WORDS_PER_SECOND +
          this.#picturesIn(block, true) * PICTURE_SECONDS,
      });
    }
    const total = (depth: Depth) =>
      sized.reduce((sum, block) => sum + secondsAt(block, depth), 0);
    const all = total("all");
    const scale = TALL / Math.max(all, 1);
    return {
      skim: total("skim"),
      read: total("read"),
      all,
      bars: {
        skim: barsAt(sized, "skim", scale),
        read: barsAt(sized, "read", scale),
        all: barsAt(sized, "all", scale),
      },
    };
  }

  // Whether `node` is a disclosure whose body Read shows none of, so Skim keeps
  // nothing inside it, counting those Everything opened as closed.
  #closed(node: Element) {
    return (
      node instanceof HTMLDetailsElement && (!node.open || node.hasAttribute(OPENED))
    );
  }
  // How many pictures in `block` the estimate times: each outermost one in the
  // author's markup in `scope`, so not decoration, Leaf's chrome or a widget's own
  // icons, and with `all` false, not inside a closed disclosure.
  #picturesIn(block: Element, all: boolean) {
    return [block, ...block.querySelectorAll(PICTURE)].filter((node) => {
      if (!node.matches(PICTURE) || node.matches(DECORATIVE)) return false;
      for (let at = node.parentElement; at && at !== this.scope; at = at.parentElement)
        if (
          at.matches(`${PICTURE}, ${STANDS}, ${DECORATIVE}`) ||
          (isLeafTag(at) && !at.hasAttribute("data-lf-content")) ||
          (!all && this.#closed(at))
        )
          return false;
      return true;
    }).length;
  }
  // Whether a node is kept for its own sake at Skim: a lede, a gist, or an open
  // awaiting widget.
  #isSummary(node: Element) {
    return node.matches(SUMMARY) || this.#openAwaiting.has(node);
  }
  // Whether a child is kept whole at Skim: what Skim shows, or a block holding some of
  // it that the dial doesn't enter.
  #kept(child: Element) {
    return (
      child === this.host ||
      this.#isSummary(child) ||
      (child.matches(HEADING) && this.#heads(child)) ||
      (!this.#enters(child) && this.#summarizes(child))
    );
  }
  // Whether the dial may lay out a child's children in its place: plain structure
  // that is no line of text, no reading group and no block it keeps whole.
  #enters(child: Element) {
    return (
      !isLeafTag(child) &&
      !child.matches(WHOLE) &&
      child.getAttribute("data-lf-reading-role") !== "group" &&
      !isLine(child)
    );
  }
  // Whether Read shows `node` inside `child`: no closed disclosure between them.
  #open(node: Element, child: Element) {
    if (this.#closed(child)) return false;
    for (let at = node.parentElement; at && at !== child; at = at.parentElement)
      if (this.#closed(at)) return false;
    return true;
  }
  // Whether a child holds the dial, a lede, a gist or an open awaiting widget.
  #summarizes(child: Element) {
    return (
      (child.contains(this.host) && !this.#closed(child)) ||
      this.#awaitingHolders.has(child) ||
      [...child.querySelectorAll(SUMMARY)].some((node) => this.#open(node, child))
    );
  }
  // Whether a child holds anything Skim shows: the dial, a lede, a gist, an open
  // awaiting widget or a heading that stands.
  #holds(child: Element) {
    return (
      this.#summarizes(child) ||
      [...child.querySelectorAll(HEADING)].some(
        (heading) => this.#open(heading, child) && this.#heads(heading),
      )
    );
  }
  // Whether a lede, gist or open awaiting widget follows a heading in `scope`, in
  // document order, before the next heading of its rank or above. Reading past the
  // heading's parent lets a heading inside a `header` or other wrapper head the
  // section it opens.
  #heads(heading: Element) {
    const own = rank(heading);
    const walker = heading.ownerDocument.createTreeWalker(
      this.scope,
      NodeFilter.SHOW_ELEMENT,
      (node) =>
        node instanceof Element && (node.matches(STANDS) || this.#closed(node))
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    );
    walker.currentNode = heading;
    // Step past the heading's own content.
    while (!walker.nextSibling()) if (!walker.parentNode()) return false;
    let node: Node | null = walker.currentNode;
    for (; node; node = walker.nextNode()) {
      if (!(node instanceof Element)) continue;
      const element = node;
      if (this.#isSummary(element)) return true;
      if (element.matches(RANKED) && rank(element) <= own) return false;
    }
    return false;
  }

  // The blocks the dial lays out, in document order: each child of the document, and
  // the children of the plain structure it descends into in place of that structure,
  // leaving out an element already hidden. A snapshot of each container's children,
  // since folding puts its markers among them as the walk goes.
  *blocks(container: Element): Generator<Element> {
    for (const child of [...container.children]) {
      if (child.matches(STANDS)) continue;
      if (
        child !== this.host &&
        child.hasAttribute("hidden") &&
        !child.hasAttribute(FOLDED)
      )
        continue;
      if (!this.#kept(child) && this.#enters(child) && this.#holds(child))
        yield* this.blocks(child);
      else yield child;
    }
  }

  // The runs Skim folds in `scope`: each the blocks between two it keeps, and the kept
  // block they follow, or null where nothing kept precedes them.
  runs(blocks: readonly Element[]) {
    const runs: FoldRun[] = [];
    let run: FoldRun = { after: null, blocks: [] };
    for (const block of blocks) {
      if (this.#kept(block)) {
        if (run.blocks.length) runs.push(run);
        run = { after: block, blocks: [] };
      } else run.blocks.push(block);
    }
    if (run.blocks.length) runs.push(run);
    return runs;
  }
}

// A gap keeps the membership it had when folded, even if a gist later closes.
const gapPrefix = (host: HTMLElement) => `${encodeURIComponent(host.id)}:`;
const gapOf = (host: HTMLElement, node: Element) => {
  const token = node.getAttribute(FOLDED);
  return token?.startsWith(gapPrefix(host)) ? token : null;
};

function restoreBlock(block: Element) {
  block.removeAttribute(FOLDED);
  if (block.getAttribute("hidden") === "until-found") block.removeAttribute("hidden");
}

// Effect UI has no portal into the author's sections. The button belongs in
// the box the gap starts in, even when the gap crosses section boundaries.
function makeGapMarker(token: string) {
  const marker = offer("div", "lf-dial-more");
  marker.setAttribute(FOLDED, token);
  marker.append(
    offerAction("symbol", "lf-dial-unfold", "Show the rest", { action: "more" }),
  );
  return marker;
}

function applyDepth(
  host: HTMLElement,
  scope: Element,
  depth: Depth,
  runs: readonly FoldRun[],
) {
  const prefix = gapPrefix(host);
  const old = scope.querySelectorAll(`[${FOLDED}^="${CSS.escape(prefix)}"]`);
  const markers = new Map<string, Element>();
  for (const node of old) {
    const token = node.getAttribute(FOLDED);
    if (token && node.matches(MORE)) markers.set(token, node);
  }

  // Refolding opens and hides only what changed. The buttons for standing gaps
  // remain in place, so a repeated Skim does not rewrite their parents' children.
  const kept = new Set<Element>();
  if (depth === "skim")
    runs.forEach(({ blocks }, i) => {
      const folded = blocks.filter(
        (block) =>
          !block.hasAttribute("hidden") ||
          (block.getAttribute("hidden") === "until-found" && gapOf(host, block)),
      );
      const firstBox = folded[0]?.parentElement;
      const last = folded.findLast((block) => block.parentElement === firstBox);
      if (!firstBox || !last) return;
      const token = `${prefix}${i}`;
      const marker = markers.get(token) ?? makeGapMarker(token);
      const button = marker.firstElementChild;
      if (button instanceof HTMLElement)
        button.lfPreview = () => {
          const items = outermost(folded)
            .map((block) => nameOf(readAtom, block))
            .filter(Boolean);
          return items.length
            ? { list: { items, more: (count: number) => `and ${count} more` } }
            : null;
        };
      if (last.nextElementSibling !== marker) move(firstBox, marker, last.nextSibling);
      kept.add(marker);
      for (const block of folded) {
        keeps(block, FOLDED, token);
        keeps(block, "hidden", "until-found");
        kept.add(block);
      }
    });

  for (const node of old) {
    if (kept.has(node)) continue;
    if (node.matches(MORE)) node.remove();
    else restoreBlock(node);
  }

  if (depth === "all") {
    for (const details of scope.querySelectorAll<HTMLDetailsElement>(
      "details:not([open])",
    )) {
      if (details.closest(STANDS)) continue;
      keeps(details, OPENED, host.id);
      details.open = true;
    }
  } else
    for (const details of scope.querySelectorAll<HTMLDetailsElement>(
      `details[${OPENED}="${CSS.escape(host.id)}"]`,
    )) {
      details.removeAttribute(OPENED);
      if (details.open) details.open = false;
    }
}

function positions(blocks: readonly Element[]) {
  const { top, bottom } = shownWindow();
  const span = bottom - top;
  const at = new Map<Element, number>();
  for (const block of blocks) {
    if (at.size >= MOVING) break;
    if (!shown(block)) continue;
    const box = block.getBoundingClientRect();
    if (box.bottom > top - span && box.top < bottom + span) at.set(block, box.top);
  }
  return at;
}

function glide(blocks: readonly Element[], before: Map<Element, number>) {
  const duration = motionTime("--lf-motion-fold");
  const window = shownWindow();
  for (const [node, top] of positions(blocks)) {
    const box = node.getBoundingClientRect();
    if (box.bottom < window.top || box.top > window.bottom) continue;
    const was = before.get(node);
    if (was === undefined) motion(node, [{ opacity: 0 }, { opacity: 1 }], duration);
    // A gliding block must not become Firefox's scroll anchor.
    else if (Math.abs(was - top) >= 1)
      motion(
        node,
        [
          { translate: `0 ${was - top}px`, overflowAnchor: "none" },
          { translate: "0 0", overflowAnchor: "none" },
        ],
        duration,
      );
  }
}

// The dial whose view drew `node`, and the element it stands in, whose blocks it folds.
const dialOf = (node: Element) => {
  const host = node.closest<HTMLElement>("lf-dial")!;
  return { host, scope: host.parentElement ?? host };
};

// The view's own node, from which a Command finds its dial (`dialOf`).
const RootRef = Html.ref("Dial.root", "div");
const findDial = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  const root = Option.getOrNull(yield* refs.lookup(RootRef));
  return root && dialOf(root);
});

const gapMarkers = (host: HTMLElement, scope: Element) => [
  ...scope.querySelectorAll(`${MORE}[${FOLDED}^="${CSS.escape(gapPrefix(host))}"]`),
];

function previewTargets(host: HTMLElement, scope: Element, runs: readonly FoldRun[]) {
  return {
    folds: runs.flatMap(({ blocks }) => blocks),
    details: [...scope.querySelectorAll("details")].filter(
      (node) => !node.closest(STANDS),
    ),
    gaps: gapMarkers(host, scope),
  };
}

function previewMarks(
  host: HTMLElement,
  { folds, details, gaps }: ReturnType<typeof previewTargets>,
  depth: Depth,
  pointed: Depth | null,
  partial: boolean,
) {
  const marks = new Map<Element, string>();
  if (!pointed || (pointed === depth && !partial)) return marks;
  if (pointed === "skim")
    for (const block of nearWindow(folds)) if (shown(block)) marks.set(block, "goes");
  if (depth === "all")
    for (const detail of nearWindow(details))
      if (detail.getAttribute(OPENED) === host.id && shown(detail))
        for (const child of detail.children)
          if (child.localName !== "summary") marks.set(child, "goes");
  if (depth === "skim" && pointed !== "skim")
    for (const gap of nearWindow(gaps)) marks.set(gap, "comes");
  if (pointed === "all")
    for (const detail of nearWindow(details))
      if (!detail.open && shown(detail)) marks.set(detail, "comes");
  return marks;
}

function revealGap(scope: Element, gap: string) {
  let first: Element | undefined;
  for (const node of scope.querySelectorAll(`[${FOLDED}="${CSS.escape(gap)}"]`)) {
    if (node.matches(MORE)) node.remove();
    else {
      first ??= node;
      restoreBlock(node);
    }
  }
  return first;
}

const Column = Schema.Struct({ left: Schema.Number, width: Schema.Number });
const Preview = Schema.Struct({
  serial: Schema.Number,
  depth: Depth,
  columns: Schema.Array(Column),
});
const Message = UiSchema.TaggedEnum({
  Revised: {},
  Measured: { sizes: SizesRead },
  Chosen: { depth: Depth },
  Turned: { depth: Depth },
  Reaimed: {},
  GapPressed: { gap: Schema.String },
  GapFound: { gap: Schema.String },
  GapOpened: { gap: Schema.String },
  PreviewRead: { preview: Preview },
  Pointed: { depth: Depth },
  PreviewEnded: { serial: Schema.Number },
  Pressed: {},
  Released: {},
});
type Msg = typeof Message.Type;

const ReadPage = Command.make("MeasureDialPage", {}, () =>
  Effect.gen(function* () {
    const dial = yield* findDial;
    if (!dial) return Component.noop;
    return Message.Measured({ sizes: new Reading(dial.host, dial.scope).measure() });
  }),
);

const DepthRadioRef = Html.ref("Dial.depth-radio", "button");

const AimPreview = Command.make(
  "AimDialPreview",
  { args: { depth: Schema.NullOr(Depth) } },
  ({ depth }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const radio = depth
        ? Option.getOrNull(yield* refs.lookup(DepthRadioRef.at(depth)))
        : null;
      const target = radio ?? (yield* findDial)?.host;
      target?.dispatchEvent(
        new CustomEvent("lf-preview", {
          bubbles: true,
          composed: true,
          detail: { aim: true },
        }),
      );
      return Component.noop;
    }),
);

const TurnPage = Command.make("TurnDialPage", { args: { depth: Depth } }, ({ depth }) =>
  Effect.gen(function* () {
    const dial = yield* findDial;
    if (!dial) return Component.noop;
    const { host, scope } = dial;
    const read = new Reading(host, scope);
    const blocks = [...read.blocks(scope)];
    const before = positions(blocks);
    const runs = read.runs(blocks);
    const standIns = new Map<Element, Element>();
    for (const run of runs)
      for (const block of run.blocks) standIns.set(block, run.after ?? scope);
    // A departing gap stands for the same heading or gist as its folded words.
    for (const marker of gapMarkers(host, scope)) {
      const block = marker.previousElementSibling;
      const substitute = block && standIns.get(block);
      if (substitute) standIns.set(marker, substitute);
    }
    const hold = holdPlace(scope, (node) => {
      const folded = node.closest(`[${FOLDED}]`);
      return folded && standIns.get(folded);
    });
    applyDepth(host, scope, depth, runs);
    hold();
    glide(blocks, before);
    return Message.Turned({ depth });
  }),
);

const FoundGap = Command.make(
  "RevealDialGap",
  { args: { gap: Schema.String } },
  ({ gap }) =>
    Effect.gen(function* () {
      const dial = yield* findDial;
      return dial && revealGap(dial.scope, gap)
        ? Message.GapOpened({ gap })
        : Component.noop;
    }),
);

const PressedGap = Command.make(
  "OpenDialGap",
  { args: { gap: Schema.String } },
  ({ gap }) =>
    Effect.gen(function* () {
      const dial = yield* findDial;
      if (!dial) return Component.noop;
      const { host, scope } = dial;
      const blocks = [...new Reading(host, scope).blocks(scope)];
      const before = positions(blocks);
      const first = revealGap(scope, gap);
      if (!first) return Component.noop;
      // The press's own control is gone, so land on what it opened.
      focusDestination(first, "return");
      glide(blocks, before);
      return Message.GapOpened({ gap });
    }),
);

const isDepth = Schema.is(Depth);

const ended = Schema.is(
  Schema.Struct({ declared: Schema.Struct({ serial: Schema.Number }) }),
);

const DialPage = Mount.makeStream(
  "PresentDialPage",
  {
    args: {
      depth: Depth,
      pointed: Schema.NullOr(Depth),
      lastGap: Schema.NullOr(Schema.String),
      revision: Schema.Number,
      obligations: Schema.NullOr(Schema.String),
    },
  },
  (root: HTMLElement, first, changes) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const { host } = dialOf(root);
        const refs = yield* Renderer.Refs;
        const radios: [Depth, HTMLButtonElement][] = [];
        for (const depth of DEPTHS) {
          const radio = Option.getOrNull(yield* refs.lookup(DepthRadioRef.at(depth)));
          if (radio) radios.push([depth, radio]);
        }
        if (!radios.length) return;
        const controller = new AbortController();
        const { signal } = controller;
        const listen = (at: EventTarget, event: string, callback: EventListener) =>
          at.addEventListener(event, callback, { signal });
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const later = (message: Msg) =>
          nextRender(() => {
            if (!signal.aborted) send(message);
          });
        let nextSerial = 0;
        const read = (depth: Depth) => {
          const serial = ++nextSerial;
          const from = host.getBoundingClientRect().left;
          const columns = radios.map(([, radio]) => {
            const box = radio.getBoundingClientRect();
            return { left: box.left - from, width: box.width };
          });
          send(Message.PreviewRead({ preview: { serial, depth, columns } }));
          return { name: PREVIEWS[depth], at: host, serial };
        };
        for (const [depth, radio] of radios) radio.lfPreview = () => read(depth);
        for (const target of [host, ...radios.map(([, radio]) => radio)])
          listen(target, "lf-preview-ended", (event) => {
            // Leaf's preview hears the press go down before the dial does.
            if (event instanceof CustomEvent && ended(event.detail))
              later(Message.PreviewEnded({ serial: event.detail.declared.serial }));
          });

        const tree = host.getRootNode();
        listen(tree, "beforematch", ({ target }) => {
          const gap = target instanceof Element && gapOf(host, target);
          if (gap) send(Message.GapFound({ gap }));
        });
        listen(tree, "click", ({ target }) => {
          const marker =
            target instanceof Element &&
            target.closest(".lf-dial-unfold")?.parentElement;
          const gap = marker && gapOf(host, marker);
          if (gap) send(Message.GapPressed({ gap }));
        });

        // A pointer click may aim again when it lifts. A touch tap leaves no aim.
        const stopPress = onPress((down, path) => {
          if (!path.includes(host) || !plainPress(down) || down.pointerType === "touch")
            return;
          send(Message.Pressed());
          return () => () => later(Message.Released());
        });
        signal.addEventListener("abort", stopPress);

        // The dial sticks to the top, so landings arrive below it.
        host.toggleAttribute("data-lf-root-header", true);
        const writeGhosts = keepsOnEach(GHOST);
        // The latest args, with the element the dial stood in as they arrived.
        let previous: (typeof first & { scope: Element }) | undefined;
        let targets: ReturnType<typeof previewTargets> | undefined;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            controller.abort();
            host.removeAttribute("data-lf-root-header");
            writeGhosts(new Map());
            applyDepth(host, previous?.scope ?? dialOf(root).scope, "read", []);
          }),
        );
        yield* Effect.forkScoped(
          Stream.runForEach(changes, (args) =>
            Effect.sync(() => {
              const { scope } = dialOf(root);
              const next = { ...args, scope };
              const { depth, pointed, lastGap, revision, obligations } = next;
              const revised =
                scope !== previous?.scope || revision !== previous?.revision;
              const obligationsChanged =
                previous !== undefined && obligations !== previous.obligations;
              if (previous && previous.scope !== scope)
                applyDepth(host, previous.scope, "read", []);
              if (revised) {
                const read = new Reading(host, scope);
                const runs = read.runs([...read.blocks(scope)]);
                // Initial presentation and revisions have no turn gesture to apply them.
                applyDepth(host, scope, depth, runs);
                targets = previewTargets(host, scope, runs);
              } else if (obligationsChanged) {
                const read = new Reading(host, scope);
                const runs = read.runs([...read.blocks(scope)]);
                // When the first server reading arrives on a page restored at Skim,
                // settle folds against the now-known open obligations; later answers
                // while at Skim stay visible until the reader turns the dial again.
                if (
                  (previous?.obligations === "waiting" ||
                    previous?.obligations === "offline") &&
                  depth === "skim"
                )
                  applyDepth(host, scope, depth, runs);
                targets = previewTargets(host, scope, runs);
                send(Message.Measured({ sizes: read.measure() }));
              } else if (
                targets &&
                (depth !== previous?.depth || lastGap !== previous?.lastGap)
              ) {
                // The turn and gap Commands report after writing the markers.
                targets.gaps = lastGap
                  ? targets.gaps.filter((gap) => gap.isConnected)
                  : gapMarkers(host, scope);
              }
              // Between radios and on the sheets, the host reads the last pointed depth,
              // and before one is pointed a search outward from there ends at the dial
              // with nothing, so nothing around the dial previews either.
              if (pointed !== previous?.pointed)
                declare(root, { lfPreview: () => (pointed ? read(pointed) : false) });
              if (targets)
                writeGhosts(previewMarks(host, targets, depth, pointed, !!lastGap));
              previous = next;
            }),
          ),
        );
      }),
    ),
);

const plainClick = ({ button, alt, ctrl, meta, shift }: Html.PointerPayload) =>
  button === 0 && !alt && !ctrl && !meta && !shift;
const reaim = (press: Html.PointerPayload) =>
  plainClick(press) ? Message.Reaimed() : undefined;

const emptyColumn = { left: 0, width: 0 };
const sizeHang = (
  h: Html.H<Msg>,
  sizes: Sizes,
  depth: Depth,
  preview: typeof Preview.Type,
) => {
  const frame = preview.columns[DEPTHS.indexOf(depth)] ?? emptyColumn;
  const sheet = rowsOf(sizes.bars[depth]) * ROW + 10;
  return h.span
    .class("lf-dial-hang")
    .style({ "--tall": `${rowsOf(sizes.bars.all) * ROW}px` })
    .children(
      DEPTHS.map((name, i) => {
        const { left, width } = preview.columns[i] ?? emptyColumn;
        return h.span
          .class("lf-dial-hang-column")
          .key(name)
          .attr("data-lf-pointed", name === preview.depth ? "" : undefined)
          .style({ insetInlineStart: `${left}px`, inlineSize: `${width}px` })
          .on("pointermove", () => Message.Pointed({ depth: name }))
          .children(
            h.span
              .class("lf-dial-hang-page")
              .children(
                h.span
                  .class("lf-dial-hang-bars")
                  .children(
                    sizes.bars[name].map(({ kind, rows }) =>
                      h.span
                        .class(`lf-dial-hang-${kind}`)
                        .style({ blockSize: `${rows * ROW}px` }),
                    ),
                  ),
              ),
          );
      }),
      h.span.class("lf-dial-hang-frame").style({
        insetInlineStart: `${frame.left}px`,
        inlineSize: `${frame.width}px`,
        "--sheet": `${sheet}px`,
      }),
    );
};

const Props = Schema.Struct({
  kept: widgetProps.kept,
  obligations: Schema.optional(Schema.String),
});

const Dial = Html.component({
  name: "Dial",
  props: Props,
  model: Schema.Struct({
    depth: Depth,
    sizes: Schema.NullOr(SizesRead),
    lastGap: Schema.NullOr(Schema.String),
    revision: Schema.Number,
    preview: Schema.NullOr(Preview),
    pressing: Schema.Boolean,
    ending: Schema.Boolean,
  }),
  message: Message,
  // The depth that stands, which the tab keeps.
  reads: {
    members: { owner: Members, optional: true, report: ({ depth }) => ({ depth }) },
  },
}).make({
  init: ($) =>
    $.set({
      depth: isDepth($.props.kept?.depth) ? $.props.kept.depth : "read",
      sizes: null,
      lastGap: null,
      revision: 0,
      preview: null,
      pressing: false,
      ending: false,
    }).run(ReadPage.make()),
  subscriptions: () => [
    HtmlSubscription.onCustomEvent("lf-page-interface", () => Message.Revised()),
  ],
  update: {
    Revised: ($) =>
      $.evolve({ lastGap: null, revision: $.model.revision + 1 }).run(ReadPage.make()),
    Measured: ($, { sizes }) => $.evolve({ sizes }),
    Chosen: ($, { depth }) => {
      if (depth === $.model.depth && !$.model.lastGap)
        return $.model.preview ? $.run(AimPreview.make({ depth })) : $;
      return $.run(TurnPage.make({ depth }));
    },
    Turned: ($, { depth }) => {
      const turn = $.evolve({ depth, lastGap: null });
      return $.model.preview ? turn.run(AimPreview.make({ depth })) : turn;
    },
    Reaimed: ($) => ($.model.preview ? $.run(AimPreview.make({ depth: null })) : $),
    GapPressed: ($, { gap }) => $.run(PressedGap.make({ gap })),
    GapFound: ($, { gap }) => $.run(FoundGap.make({ gap })),
    GapOpened: ($, { gap }) => $.evolve({ lastGap: gap }),
    PreviewRead: ($, { preview }) => $.evolve({ preview, ending: false }),
    Pointed: ($, { depth }) => {
      const { preview } = $.model;
      return preview && depth !== preview.depth
        ? $.evolve({ preview: { ...preview, depth } })
        : $;
    },
    PreviewEnded: ($, { serial }) => {
      if ($.model.preview?.serial !== serial) return $;
      if ($.model.pressing) return $.evolve({ ending: true });
      return $.evolve({ preview: null });
    },
    Pressed: ($) => $.evolve({ pressing: true }),
    Released: ($) => {
      const next = $.evolve({ pressing: false, ending: false });
      return $.model.ending ? next.evolve({ preview: null }) : next;
    },
  },
  view: (h, { depth, sizes, lastGap, revision, preview }) =>
    h.div
      .ref(RootRef)
      .style({ display: "contents" })
      .onMount(
        DialPage({
          depth,
          pointed: preview?.depth ?? null,
          lastGap,
          revision,
          obligations: h.props.obligations ?? null,
        }),
      )
      .children(
        radioGroup(h, {
          className: "lf-dial-depths",
          label: "How much to show",
          items: DEPTHS,
          optionClass: "lf-dial-depth",
          value: (name) => name,
          checked: (name) => name === depth,
          onPick: (name) => Message.Chosen({ depth: name }),
          // The gaps between the radios also belong to the dial's preview.
          root: (group) => group.on("click", reaim),
          render: (button, name, { checked }) =>
            button
              .ref(DepthRadioRef.at(name))
              .attr(PARTIAL, checked && lastGap ? "" : undefined)
              // Re-pressing the checked depth folds partial Skim back to Skim and
              // keeps an open hang preview aimed at that depth.
              .on("click", (press) =>
                checked && plainClick(press)
                  ? Message.Chosen({ depth: name })
                  : undefined,
              )
              .children(
                LABELS[name],
                h.span
                  .class("lf-dial-time")
                  .children(sizes ? ` ${minutes(sizes[name])}` : ""),
              ),
        }),
        h.div
          .attrs(offerAttributes("div", "lf-dial-hang-panel"))
          .attr("aria-hidden", "true")
          .attr("data-lf-open", preview ? "" : undefined)
          // A sheet takes the pointer without taking keyboard focus.
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .on("click", reaim)
          .children(preview && sizes ? sizeHang(h, sizes, depth, preview) : null),
      ),
});

export { Dial, Reading };
