/* lf-dial: how much of the page to show, from the author's gists to every detail.
 *
 * Three depths, each showing all the one before it shows and more, so turning the
 * dial only ever adds or removes text and never swaps one wording for another:
 * Skim shows the lede, each block the author marked `.gist` and the headings above
 * them; Read shows the page as written; Everything also opens every closed `details`.
 * Skim shows nothing Read doesn't, so it keeps nothing inside a closed `details`.
 *
 * A gist is whatever a reader needs to understand the page at a high level, of any
 * kind: a passage's conclusion, a figure with its caption, a chart, a video, a canvas,
 * a table or a question they owe an answer. Which blocks those are is the author's
 * judgment for this page and its reader, so Skim keeps what the author marks and folds
 * everything else (the maintainer's choice: Skim cuts by its goal, not by a list).
 * Rejected: keeping every picture Leaf reads as one (`visualTags`) whether marked or
 * not. Its list of tags folded a video or a canvas a skimmer needed, kept pictures one
 * didn't, and grew an exception for each kind of picture that wasn't the page's, such
 * as decoration and the icons a widget draws. A widget holding the author's markup,
 * such as a tab, a question or an animation, stays whole at Skim when a gist stands
 * inside it.
 *
 * Which depth stands is this tab's view of the page, as a tab set's open panel is
 * (`tabStore`): no event records it, and a reload comes back to it. Read is the
 * default, so a page shows as authored until the reader turns the dial.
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
 * The dial is a radio group of the three depths, Web Awesome's, the control every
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
 * The sheets are the dial's preview, drawn by the dial while Leaf keeps its own preview
 * face unseen (`unseen`, module-previews.md). Leaf's preview stands clear of the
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
 * pointing finds the rest unmarked; that keeps pointing the same cost on any page. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare } from "/runtime/effect-widget.js";
import {
  focusDestination,
  holdPlace,
  motion,
  nameOf,
  onPress,
  phrasing,
  shownWindow,
  tabStore,
} from "/runtime/widget-api.js";
import { actionClass } from "/runtime/lib/control-faces.js";
import { offer, offerAction, offerAttributes } from "/runtime/lib/controls.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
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

const isLeafElement = (node: Element) => node.localName.startsWith("lf-");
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
const ElementNode = Schema.instanceOf(Element);
const Host = Schema.instanceOf(HTMLElement);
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

class Reading {
  readonly host: HTMLElement;
  readonly scope: Element;

  constructor(host: HTMLElement, scope: Element) {
    this.host = host;
    this.scope = scope;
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
    const blocks: Sized[] = [];
    const folds: Element[] = [];
    for (const block of this.blocks(this.scope)) {
      if (block === this.host) continue;
      const skim = this.#kept(block);
      if (!skim) folds.push(block);
      const pictures = this.#picturesIn(block, false);
      blocks.push({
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
      blocks.reduce((sum, block) => sum + secondsAt(block, depth), 0);
    const all = total("all");
    const scale = TALL / Math.max(all, 1);
    return {
      folds,
      sizes: {
        skim: total("skim"),
        read: total("read"),
        all,
        bars: {
          skim: barsAt(blocks, "skim", scale),
          read: barsAt(blocks, "read", scale),
          all: barsAt(blocks, "all", scale),
        },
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
          (isLeafElement(at) && !at.hasAttribute("data-lf-content")) ||
          (!all && this.#closed(at))
        )
          return false;
      return true;
    }).length;
  }
  // Whether a child is kept whole at Skim: what Skim shows, or a block holding some of
  // it that the dial doesn't enter.
  #kept(child: Element) {
    return (
      child === this.host ||
      child.matches(SUMMARY) ||
      (child.matches(HEADING) && this.#heads(child)) ||
      (!this.#enters(child) && this.#summarizes(child))
    );
  }
  // Whether the dial may lay out a child's children in its place: plain structure
  // that is no line of text and no block it keeps whole.
  #enters(child: Element) {
    return !isLeafElement(child) && !child.matches(WHOLE) && !isLine(child);
  }
  // Whether Read shows `node` inside `child`: no closed disclosure between them.
  #open(node: Element, child: Element) {
    if (this.#closed(child)) return false;
    for (let at = node.parentElement; at && at !== child; at = at.parentElement)
      if (this.#closed(at)) return false;
    return true;
  }
  // Whether a child holds the dial, a lede or a gist.
  #summarizes(child: Element) {
    return (
      (child.contains(this.host) && !this.#closed(child)) ||
      [...child.querySelectorAll(SUMMARY)].some((node) => this.#open(node, child))
    );
  }
  // Whether a child holds anything Skim shows: the dial, a lede, a gist or a heading
  // that stands.
  #holds(child: Element) {
    return (
      this.#summarizes(child) ||
      [...child.querySelectorAll(HEADING)].some(
        (heading) => this.#open(heading, child) && this.#heads(heading),
      )
    );
  }
  // Whether a lede or gist follows a heading in `scope`, in document order,
  // before the next heading of its rank or above. Reading past the heading's parent
  // lets a heading inside a `header` or other wrapper head the section it opens.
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
      if (element.matches(SUMMARY)) return true;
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

// The marks in the authored DOM record what the dial changed. The owner lets a
// nested dial undo its own marks and keeps generated controls out of the content walk.
const owners = new WeakMap<Element, HTMLElement>();
const ownedBy = (node: Element, host: HTMLElement) => owners.get(node) === host;
const lastInFirstBox = ({ blocks }: FoldRun) =>
  blocks.findLast((block) => block.parentElement === blocks[0]?.parentElement);
const gapMarker = (run: FoldRun, host: HTMLElement) => {
  const next = lastInFirstBox(run)?.nextElementSibling;
  return next?.matches(MORE) && ownedBy(next, host) ? next : null;
};

function restoreBlock(block: Element) {
  block.removeAttribute(FOLDED);
  if (block.getAttribute("hidden") === "until-found") block.removeAttribute("hidden");
}

// Effect UI has no portal into the author's sections. These buttons must occupy
// the gap's own flow position, including when a run crosses section boundaries.
function fold(run: FoldRun, host: HTMLElement) {
  const last = lastInFirstBox(run);
  if (!last || gapMarker(run, host)) return;
  const marker = offer("div", "lf-dial-more");
  const button = offerAction("symbol", "lf-dial-unfold", "Show the rest", {
    action: "more",
  });
  button.lfPreview = () => {
    const items = outermost(run.blocks).map(nameOf).filter(Boolean);
    return items.length
      ? { list: { items, more: (count: number) => `and ${count} more` } }
      : null;
  };
  marker.append(button);
  last.after(marker);
  owners.set(marker, host);
  for (const block of run.blocks) {
    if (block.hasAttribute("hidden") || block.hasAttribute(FOLDED)) continue;
    owners.set(block, host);
    block.setAttribute(FOLDED, "");
    block.setAttribute("hidden", "until-found");
  }
}

function restore(host: HTMLElement, scope: Element) {
  for (const node of scope.querySelectorAll(`[${FOLDED}], [${OPENED}], ${MORE}`)) {
    if (!ownedBy(node, host)) continue;
    if (node.matches(MORE)) node.remove();
    else if (node instanceof HTMLDetailsElement && node.hasAttribute(OPENED)) {
      node.removeAttribute(OPENED);
      if (node.open) node.open = false;
    } else restoreBlock(node);
    owners.delete(node);
  }
}

function applyDepth(
  host: HTMLElement,
  scope: Element,
  depth: Depth,
  runs: readonly FoldRun[],
) {
  if (depth === "skim") for (const run of runs) fold(run, host);
  if (depth === "all")
    for (const details of scope.querySelectorAll<HTMLDetailsElement>(
      "details:not([open])",
    )) {
      if (details.closest(STANDS)) continue;
      owners.set(details, host);
      details.setAttribute(OPENED, "");
      details.open = true;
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

const Nodes = { host: Host, scope: ElementNode };
type Nodes = { host: HTMLElement; scope: Element };
const nodesAt = ({ host, scope }: Nodes) => ({
  host,
  scope: host.parentElement ?? scope,
});

// Preview targets index the authored DOM measured at each revision, so aiming
// marks only the nodes near the viewport. The component's Model holds the numbers
// it draws and the preview the reader is using.
type Targets = {
  scope: Element;
  folds: Element[];
  details: HTMLDetailsElement[];
  gaps: Element[];
  marked: Map<Element, string>;
};
const targetsByHost = new WeakMap<HTMLElement, Targets>();
function mark(host: HTMLElement, depth?: Depth, point?: Depth | null, partial = false) {
  const targets = targetsByHost.get(host);
  if (!targets) return;
  const next = new Map<Element, string>();
  if (point && (point !== depth || partial)) {
    if (point === "skim")
      for (const block of nearWindow(targets.folds))
        if (shown(block)) next.set(block, "goes");
    if (depth === "all")
      for (const details of nearWindow(targets.details))
        if (ownedBy(details, host) && details.hasAttribute(OPENED) && shown(details))
          for (const child of details.children)
            if (child.localName !== "summary") next.set(child, "goes");
    if (depth === "skim" && point !== "skim")
      for (const gap of nearWindow(targets.gaps)) next.set(gap, "comes");
    if (point === "all")
      for (const details of nearWindow(targets.details))
        if (!details.open && shown(details)) next.set(details, "comes");
  }
  for (const node of targets.marked.keys())
    if (!next.has(node)) node.removeAttribute(GHOST);
  for (const [node, value] of next)
    if (targets.marked.get(node) !== value) node.setAttribute(GHOST, value);
  targets.marked = next;
}
const refreshGaps = (host: HTMLElement, scope: Element) => {
  const targets = targetsByHost.get(host);
  if (targets)
    targets.gaps = [...scope.querySelectorAll(MORE)].filter((node) =>
      ownedBy(node, host),
    );
};
function clean(host: HTMLElement, scope: Element) {
  mark(host);
  restore(host, targetsByHost.get(host)?.scope ?? scope);
  targetsByHost.delete(host);
}

const Column = Schema.Struct({ left: Schema.Number, width: Schema.Number });
const Preview = Schema.Struct({
  serial: Schema.Number,
  depth: Depth,
  columns: Schema.Array(Column),
});
const Message = UiSchema.TaggedEnum({
  Read: { attached: Schema.Boolean },
  Measured: { sizes: SizesRead },
  Chosen: { depth: Schema.NullOr(Depth), at: ElementNode },
  OpenGap: { target: ElementNode, pressed: Schema.Boolean },
  PreviewRead: { preview: Preview },
  Pointed: { depth: Depth },
  PreviewEnded: { serial: Schema.Number },
  Pressed: {},
  Released: {},
});
type Msg = typeof Message.Type;

const ReadPage = Command.make(
  "MeasureDialPage",
  { args: { ...Nodes, depth: Depth, attached: Schema.Boolean } },
  ({ host, scope, depth, attached }) =>
    Effect.sync(() => {
      if (attached) host.toggleAttribute("data-lf-root-header", true);
      clean(host, scope);
      const read = new Reading(host, scope);
      const { sizes, folds } = read.measure();
      const details = [...scope.querySelectorAll("details")].filter(
        (node) => !node.closest(STANDS),
      );
      targetsByHost.set(host, { scope, folds, details, gaps: [], marked: new Map() });
      applyDepth(
        host,
        scope,
        depth,
        depth === "skim" ? read.runs([...read.blocks(scope)]) : [],
      );
      refreshGaps(host, scope);
      return Message.Measured({ sizes });
    }),
);

const aim = (at: Element) =>
  at.dispatchEvent(
    new CustomEvent("lf-preview", {
      bubbles: true,
      composed: true,
      detail: { aim: true },
    }),
  );

const AimPreview = Command.make(
  "AimDialPreview",
  { args: { at: ElementNode } },
  ({ at }) =>
    Effect.sync(() => {
      aim(at);
      return Component.noop;
    }),
);

const TurnPage = Command.make(
  "TurnDialPage",
  {
    args: {
      ...Nodes,
      depth: Depth,
      refold: Schema.Boolean,
      aimAt: Schema.NullOr(ElementNode),
      storageKey: Schema.String,
    },
  },
  ({ host, scope, depth, refold, aimAt, storageKey }) =>
    Effect.sync(() => {
      const read = new Reading(host, scope);
      const blocks = [...read.blocks(scope)];
      const before = positions(blocks);
      const runs = read.runs(blocks);
      const standIns = new Map<Element, Element>();
      for (const run of runs) {
        for (const block of run.blocks) standIns.set(block, run.after ?? scope);
        const marker = gapMarker(run, host);
        if (marker && run.after) standIns.set(marker, run.after);
      }
      const hold = holdPlace(scope, (node) => {
        const folded = node.closest(`[${FOLDED}], ${MORE}`);
        return folded && standIns.get(folded);
      });
      mark(host);
      if (!refold) {
        restore(host, scope);
        tabStore.set(storageKey, depth === "read" ? null : depth);
      }
      applyDepth(host, scope, depth, runs);
      refreshGaps(host, scope);
      hold();
      glide(blocks, before);
      if (aimAt) aim(aimAt);
      return Component.noop;
    }),
);

const Unfold = Command.make(
  "UnfoldDialGap",
  { args: { ...Nodes, target: ElementNode, pressed: Schema.Boolean } },
  ({ host, scope, target, pressed }) =>
    Effect.sync(() => {
      const read = new Reading(host, scope);
      const blocks = [...read.blocks(scope)];
      const run = read
        .runs(blocks)
        .find((gap) =>
          pressed ? gapMarker(gap, host) === target : gap.blocks.includes(target),
        );
      if (!run) return Component.noop;
      const before = pressed ? positions(blocks) : null;
      const marker = gapMarker(run, host);
      marker?.remove();
      for (const block of run.blocks)
        if (ownedBy(block, host) && block.hasAttribute(FOLDED)) {
          restoreBlock(block);
          owners.delete(block);
        }
      refreshGaps(host, scope);
      if (before) {
        const [first] = run.blocks;
        if (first) focusDestination(first, "return");
        glide(blocks, before);
      }
      return Component.noop;
    }),
);

const MarkPage = Command.make(
  "MarkDialPreview",
  {
    args: {
      host: Host,
      depth: Depth,
      point: Schema.NullOr(Depth),
      partial: Schema.Boolean,
    },
  },
  ({ host, depth, point, partial }) =>
    Effect.sync(() => {
      mark(host, depth, point, partial);
      return Component.noop;
    }),
);

const isDepth = Schema.is(Depth);
const checkedDepth = (value: unknown) => (isDepth(value) ? value : null);
const radioSelector = ".lf-dial-depth";

// The declaration returns synchronously to Leaf and sends the reading to the
// component. Its serial distinguishes an ending from a later reading.
let nextPreview = 0;
const previewReaders = new WeakMap<
  HTMLElement,
  (depth: Depth, serial: number) => void
>();
const readPreview = (host: HTMLElement, depth: Depth) => {
  const serial = ++nextPreview;
  previewReaders.get(host)?.(depth, serial);
  return { name: PREVIEWS[depth], unseen: true, at: host, serial };
};

const DialListeners = Mount.makeStream(
  "ListenToDial",
  { args: Nodes },
  (group: HTMLElement, { host, scope }) =>
    Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const { signal } = controller;
          const listen = (at: EventTarget, event: string, callback: EventListener) =>
            at.addEventListener(event, callback, { signal });
          const send = (message: Msg) => Queue.offerUnsafe(queue, message);
          const later = (message: Msg) =>
            nextRender(() => {
              if (!signal.aborted) send(message);
            });
          const radios = [...group.querySelectorAll(radioSelector)];
          const radioAt = (depth: Depth) =>
            radios.find((radio) => radio.getAttribute("value") === depth);

          listen(host.ownerDocument, "lf-page-interface", () =>
            send(Message.Read({ attached: false })),
          );
          // Delegate from the authored tree so replacing a gap requires no listener of its own.
          const tree = host.getRootNode();
          listen(tree, "beforematch", ({ target }) => {
            if (
              target instanceof Element &&
              ownedBy(target, host) &&
              target.hasAttribute(FOLDED)
            )
              send(Message.OpenGap({ target, pressed: false }));
          });
          listen(tree, "click", ({ target }) => {
            const marker =
              target instanceof Element
                ? target.closest(".lf-dial-unfold")?.parentElement
                : null;
            if (marker && ownedBy(marker, host))
              send(Message.OpenGap({ target: marker, pressed: true }));
          });
          previewReaders.set(host, (depth, serial) => {
            const from = host.getBoundingClientRect().left;
            const columns = radios.map((radio) => {
              const box = radio.getBoundingClientRect();
              return { left: box.left - from, width: box.width };
            });
            send(Message.PreviewRead({ preview: { serial, depth, columns } }));
          });
          for (const target of [host, ...radios])
            listen(target, "lf-preview-ended", (event) => {
              if (!(event instanceof CustomEvent)) return;
              const detail: unknown = event.detail;
              if (!detail || typeof detail !== "object" || !("declared" in detail))
                return;
              const { declared } = detail;
              if (
                declared &&
                typeof declared === "object" &&
                "serial" in declared &&
                typeof declared.serial === "number"
              )
                later(Message.PreviewEnded({ serial: declared.serial }));
            });

          const stopPress = onPress((down, path) => {
            if (
              !path.includes(host) ||
              !plainPress(down) ||
              down.pointerType === "touch"
            )
              return;
            send(Message.Pressed());
            return () => () => later(Message.Released());
          });
          signal.addEventListener("abort", stopPress);
          // A preview sheet takes the pointer without taking keyboard focus.
          listen(host, "mousedown", (event) => {
            if (
              event.target instanceof Element &&
              event.target.closest(".lf-dial-hang-panel")
            )
              event.preventDefault();
          });
          listen(host, "click", (event) => {
            if (!(event instanceof MouseEvent) || !plainPress(event)) return;
            const radio =
              event.target instanceof Element
                ? event.target.closest(radioSelector)
                : null;
            send(
              Message.Chosen({
                depth: checkedDepth(radio?.getAttribute("value")),
                at: radio ?? host,
              }),
            );
          });
          listen(group, "change", () => {
            const depth = "value" in group ? checkedDepth(group.value) : null;
            if (depth) send(Message.Chosen({ depth, at: radioAt(depth) ?? host }));
          });
          send(Message.Read({ attached: true }));
          return controller;
        }),
        (controller) =>
          Effect.sync(() => {
            controller.abort();
            previewReaders.delete(host);
            clean(host, scope);
          }),
      ),
    ),
);

const DialDeclaration = Mount.make(
  "DeclareDialPreview",
  { args: { host: Host, depth: Schema.NullOr(Depth) } },
  (root: HTMLElement, args, changes) => {
    const set = ({ host, depth }: typeof args) =>
      declare(root, { lfPreview: () => (depth ? readPreview(host, depth) : null) });
    return Effect.sync(() => set(args)).pipe(
      Effect.andThen(
        Stream.runForEach(changes, (next) => Effect.sync(() => set(next))),
      ),
      Effect.as(Component.noop),
    );
  },
);

const WAGroup = Html.customElement({
  tag: "wa-radio-group",
  properties: { value: Depth },
});
const WARadio = Html.customElement({
  tag: "wa-radio",
  properties: {
    lfPreview: Schema.declare(
      (value): value is NonNullable<HTMLElement["lfPreview"]> =>
        typeof value === "function",
    ),
  },
});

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
  ...Nodes,
  stored: Depth,
  storageKey: Schema.String,
  groupName: Schema.String,
});
const turn = (
  props: typeof Props.Type,
  depth: Depth,
  refold: boolean,
  aimAt: Element | null,
) =>
  TurnPage.make({
    ...nodesAt(props),
    depth,
    refold,
    aimAt,
    storageKey: props.storageKey,
  });
const marks = (host: HTMLElement, depth: Depth, point: Depth | null, partial = false) =>
  MarkPage.make({ host, depth, point, partial });

const Dial = Html.component({
  name: "Dial",
  props: Props,
  model: Schema.Struct({
    depth: Depth,
    sizes: Schema.NullOr(SizesRead),
    partial: Schema.Boolean,
    preview: Schema.NullOr(Preview),
    pressing: Schema.Boolean,
    ending: Schema.Boolean,
  }),
  message: Message,
}).make({
  init: ({ props }) => ({
    depth: props.stored,
    sizes: null,
    partial: false,
    preview: null,
    pressing: false,
    ending: false,
  }),
  update: {
    Read: ($, { attached }) =>
      $.evolve({ partial: false }).run(
        ReadPage.make({ ...nodesAt($.props), depth: $.model.depth, attached }),
      ),
    Measured: ($, { sizes }) => $.evolve({ sizes }),
    Chosen: ($, { depth, at }) => {
      const same = depth === $.model.depth;
      if (depth && (!same || $.model.partial))
        return $.evolve({ depth, partial: false }).run(
          turn($.props, depth, same, $.model.preview ? at : null),
        );
      return $.model.preview ? $.run(AimPreview.make({ at })) : $;
    },
    OpenGap: ($, { target, pressed }) =>
      $.evolve({ partial: true }).run(
        Unfold.make({ ...nodesAt($.props), target, pressed }),
      ),
    PreviewRead: ($, { preview }) =>
      $.evolve({ preview, ending: false }).run(
        marks($.props.host, $.model.depth, preview.depth, $.model.partial),
      ),
    Pointed: ($, { depth }) => {
      const { preview, partial } = $.model;
      if (!preview || depth === preview.depth) return $;
      return $.evolve({ preview: { ...preview, depth } }).run(
        marks($.props.host, $.model.depth, depth, partial),
      );
    },
    PreviewEnded: ($, { serial }) => {
      if ($.model.preview?.serial !== serial) return $;
      if ($.model.pressing) return $.evolve({ ending: true });
      return $.evolve({ preview: null }).run(marks($.props.host, $.model.depth, null));
    },
    Pressed: ($) => $.evolve({ pressing: true }),
    Released: ($) => {
      const next = $.evolve({ pressing: false, ending: false });
      return $.model.ending
        ? next.evolve({ preview: null }).run(marks($.props.host, $.model.depth, null))
        : next;
    },
  },
  view: (h, { depth, sizes, partial, preview }) =>
    h.div.style({ display: "contents" }).children(
      WAGroup(h)
        .onMount(DialListeners(h.props))
        .attrs(offerAttributes("wa-radio-group", "lf-dial-depths lf-label-hidden"))
        .attr("label", "How much to show")
        .attr("name", h.props.groupName)
        .attr("size", "s")
        .attr("orientation", "horizontal")
        .prop("value", depth)
        .children(
          DEPTHS.map((name) =>
            WARadio(h)
              .key(name)
              .attrs(
                offerAttributes("wa-radio", actionClass("word", "lf-dial-depth"), {
                  pressable: true,
                }),
              )
              .attr("appearance", "button")
              .attr("value", name)
              .attr(PARTIAL, name === depth && partial ? "" : undefined)
              .prop("lfPreview", () => readPreview(h.props.host, name))
              .children(
                LABELS[name],
                h.span
                  .class("lf-dial-time")
                  .children(sizes ? ` ${minutes(sizes[name])}` : ""),
              ),
          ),
        ),
      h.div
        .attrs(offerAttributes("div", "lf-dial-hang-panel"))
        .attr("aria-hidden", "true")
        .attr("data-lf-open", preview ? "" : undefined)
        .onMount(DialDeclaration({ host: h.props.host, depth: preview?.depth ?? null }))
        .children(preview && sizes ? sizeHang(h, sizes, depth, preview) : null),
    ),
});

export { Dial, checkedDepth };
