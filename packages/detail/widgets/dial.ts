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
  BrowserHost,
  Command,
  Component,
  Effect,
  Exit,
  Html,
  Mount,
  Queue,
  Schema,
  Scope,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare } from "/runtime/effect-widget.js";
import {
  AimPreview,
  FocusAuthored,
  HoldReadingPlace,
  KeepInTab,
  PlayMotion,
} from "/runtime/widget-services.js";
import { nameOf, onPress, phrasing, shownWindow } from "/runtime/widget-api.js";
import { actionClass } from "/runtime/lib/control-faces.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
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
const boxOf = (node: Element) => node.getBoundingClientRect();
const nearWindow = <T>(nodes: readonly T[], box: (node: T) => DOMRect) => {
  const window = shownWindow();
  const reach = window.bottom - window.top;
  let low = 0;
  let high = nodes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const node = nodes[middle];
    if (!node) break;
    if (box(node).bottom < window.top - reach) low = middle + 1;
    else high = middle;
  }
  const near = [];
  for (let i = low; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node || box(node).top > window.bottom + reach) break;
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

class FoldRun {
  readonly blocks: Element[] = [];
  readonly after: Element | null;

  constructor(after: Element | null) {
    this.after = after;
  }
}

type Gap = { box: () => DOMRect; mark: (marked: boolean) => void; close: () => void };

// The dial's ⋯ belongs inside the section whose text it shows. Effect UI has no
// portal, and delegated controls must stay in their render root. The dial places an
// empty outlet at the gap and scopes this view to that outlet for as long as it folds.
const ElementNode = Schema.instanceOf(Element);
const Host = Schema.instanceOf(HTMLElement);
const Bars = Schema.Array(Bar);
const SizesRead = Schema.Struct({
  skim: Schema.Number,
  read: Schema.Number,
  all: Schema.Number,
  bars: Schema.Struct({ skim: Bars, read: Bars, all: Bars }),
  folds: Schema.Array(ElementNode),
  closed: Schema.Array(Schema.instanceOf(HTMLDetailsElement)),
});
type Sizes = typeof SizesRead.Type;

const GapMarker = Html.component({
  name: "DialGap",
  props: Schema.Struct({ blocks: Schema.Array(ElementNode) }),
  model: Schema.Boolean,
  message: UiSchema.TaggedEnum({ Pressed: {}, Marked: { marked: Schema.Boolean } }),
  events: Schema.Literal("unfold"),
}).make({
  init: () => false,
  update: {
    Pressed: ($) => $.emit("unfold"),
    Marked: ($, { marked }) => $.set(marked),
  },
  view: (h, marked) =>
    h.div
      .attrs(offerAttributes("div", "lf-dial-more"))
      .attr(GHOST, marked ? "comes" : undefined)
      .children(
        actionPress(h, "symbol", "lf-dial-unfold", "Show the rest", { action: "more" })
          .prop("lfPreview", () => {
            const items = outermost(h.props.blocks).map(nameOf).filter(Boolean);
            return items.length
              ? { list: { items, more: (count: number) => `and ${count} more` } }
              : null;
          })
          .on("click", () => ({ _tag: "Pressed" })),
      ),
});

class GapOpened extends Event {
  readonly run: FoldRun;
  readonly pressed: boolean;

  constructor(run: FoldRun, pressed: boolean) {
    super("dial-gap-opened");
    this.run = run;
    this.pressed = pressed;
  }
}

class DialPage {
  #gaps = new Map<FoldRun, Gap>();
  #opened = new Set<HTMLDetailsElement>();
  #standIns = new WeakMap<Element, Element>();
  #sizes: Sizes | null = null;
  #unghost: (() => void) | null = null;

  readonly host: HTMLElement;

  constructor(host: HTMLElement) {
    this.host = host;
  }

  get scope() {
    return this.host.parentElement ?? this.host;
  }

  restore() {
    this.clearMarks();
    for (const run of this.#gaps.keys()) this.unfold(run);
    for (const details of this.#opened) details.open = false;
    this.#opened.clear();
  }

  apply(depth: Depth, refold: boolean) {
    if (!refold) this.restore();
    if (depth === "skim") {
      // Refolding inserts into the same gaps. Keep the outlets of runs still folded.
      const folded = new Set([...this.#gaps.keys()].map(({ blocks }) => blocks[0]));
      for (const run of this.#runsIn(this.scope))
        if (!folded.has(run.blocks[0])) this.#fold(run);
    }
    if (depth === "all") {
      for (const details of this.scope.querySelectorAll("details")) {
        if (details.open || details.closest(STANDS)) continue;
        details.open = true;
        this.#opened.add(details);
      }
    }
  }

  revise(depth: Depth) {
    this.restore();
    this.#sizes = null;
    const sizes = this.measure();
    this.apply(depth, false);
    return sizes;
  }

  #fold(run: FoldRun) {
    const { after, blocks } = run;
    const parent = blocks[0]?.parentElement;
    const last = blocks.findLast((block) => block.parentElement === parent);
    if (!parent || !last) return;

    const outlet = last.ownerDocument.createElement("div");
    outlet.className = "lf-dial-gap";
    outlet.setAttribute("data-lf-gen", "");
    last.after(outlet);
    const opened = (pressed: boolean) =>
      this.host.dispatchEvent(new GapOpened(run, pressed));
    const scope = Scope.makeUnsafe();
    const root = Effect.runSync(
      BrowserHost.mountEffect(GapMarker, { blocks }, outlet, {
        head: false,
        onEmit: () => opened(true),
      }).pipe(Effect.provideService(Scope.Scope, scope)),
    );

    const controller = new AbortController();
    const standIn = after ?? this.scope;
    for (const block of blocks) {
      block.setAttribute(FOLDED, "");
      block.setAttribute("hidden", "until-found");
      block.addEventListener("beforematch", () => opened(false), {
        signal: controller.signal,
      });
      this.#standIns.set(block, standIn);
    }
    if (after) {
      this.#standIns.set(outlet, after);
      for (const drawn of outlet.querySelectorAll("*"))
        this.#standIns.set(drawn, after);
    }
    this.#gaps.set(run, {
      box: () => outlet.firstElementChild?.getBoundingClientRect() ?? new DOMRect(),
      mark: (marked) => {
        if (outlet.isConnected) root.send({ _tag: "Marked", marked });
      },
      close: () => {
        controller.abort();
        Effect.runSync(Scope.close(scope, Exit.void));
        outlet.remove();
      },
    });
  }

  unfold(run: FoldRun) {
    const gap = this.#gaps.get(run);
    if (!gap) return false;
    for (const block of run.blocks) this.#unfoldBlock(block);
    this.#gaps.delete(run);
    gap.close();
    return true;
  }

  standIn(node: Element) {
    const folded = node.closest(`[${FOLDED}]`);
    return this.#standIns.get(folded ?? node);
  }

  clearMarks() {
    this.#unghost?.();
    this.#unghost = null;
  }

  // Only mark the part the reader can see or scroll into view without aiming again.
  mark(depth: Depth, partial: boolean, pointed: Depth | null) {
    this.clearMarks();
    if (!pointed || (pointed === depth && !partial)) return;
    const sizes = this.measure();
    const goes: Element[] = [];
    const comes: Element[] = [];
    if (pointed === "skim")
      for (const block of nearWindow(sizes.folds, boxOf))
        if (shown(block)) goes.push(block);
    if (depth === "all")
      for (const details of nearWindow([...this.#opened], boxOf))
        if (shown(details))
          goes.push(
            ...[...details.children].filter((child) => child.localName !== "summary"),
          );
    const gaps =
      depth === "skim" && pointed !== "skim"
        ? nearWindow([...this.#gaps.values()], (gap) => gap.box())
        : [];
    for (const gap of gaps) gap.mark(true);
    if (pointed === "all")
      for (const details of nearWindow(sizes.closed, boxOf))
        if (!details.open && shown(details)) comes.push(details);
    for (const node of goes) node.setAttribute(GHOST, "goes");
    for (const node of comes) node.setAttribute(GHOST, "comes");
    this.#unghost = () => {
      for (const node of [...goes, ...comes]) node.removeAttribute(GHOST);
      for (const gap of gaps) gap.mark(false);
    };
  }

  // Seconds to read `block` as Read shows it, or with `all` as Everything does.
  #secondsIn(block: Element, scope: Element, all: boolean) {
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
    return (
      words / WORDS_PER_SECOND + this.#picturesIn(block, scope, all) * PICTURE_SECONDS
    );
  }

  // The page's reading time at each depth and the bars each sheet draws, with the
  // blocks Skim folds and the closed disclosures Everything opens, read once for each
  // presentation of the page.
  measure() {
    if (this.#sizes) return this.#sizes;
    const scope = this.scope;
    const blocks: Sized[] = [];
    const folds: Element[] = [];
    for (const block of this.#blocks(scope, scope)) {
      if (block === this.host) continue;
      const skim = this.#kept(block, scope);
      if (!skim) folds.push(block);
      blocks.push({
        kind: block.matches(HEADING)
          ? "heading"
          : this.#picturesIn(block, scope, false)
            ? "picture"
            : "text",
        skim,
        read: this.#secondsIn(block, scope, false),
        all: this.#secondsIn(block, scope, true),
      });
    }
    const total = (depth: Depth) =>
      blocks.reduce((sum, block) => sum + secondsAt(block, depth), 0);
    const all = total("all");
    const scale = TALL / Math.max(all, 1);
    return (this.#sizes = {
      skim: total("skim"),
      read: total("read"),
      all,
      bars: {
        skim: barsAt(blocks, "skim", scale),
        read: barsAt(blocks, "read", scale),
        all: barsAt(blocks, "all", scale),
      },
      folds,
      closed: [...scope.querySelectorAll("details")].filter(
        (details) =>
          (!details.open || this.#opened.has(details)) && !details.closest(STANDS),
      ),
    });
  }

  #unfoldBlock(block: Element) {
    if (!block.hasAttribute(FOLDED)) return;
    block.removeAttribute(FOLDED);
    if (block.getAttribute("hidden") === "until-found") block.removeAttribute("hidden");
  }

  // Whether `node` is a disclosure whose body Read shows none of, so Skim keeps
  // nothing inside it, counting those Everything opened as closed.
  #closed(node: Element) {
    return node instanceof HTMLDetailsElement && (!node.open || this.#opened.has(node));
  }
  // How many pictures in `block` the estimate times: each outermost one in the
  // author's markup in `scope`, so not decoration, Leaf's chrome or a widget's own
  // icons, and with `all` false, not inside a closed disclosure.
  #picturesIn(block: Element, scope: Element, all: boolean) {
    return [block, ...block.querySelectorAll(PICTURE)].filter((node) => {
      if (!node.matches(PICTURE) || node.matches(DECORATIVE)) return false;
      for (let at = node.parentElement; at && at !== scope; at = at.parentElement)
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
  #kept(child: Element, scope: Element) {
    return (
      child === this.host ||
      child.matches(SUMMARY) ||
      (child.matches(HEADING) && this.#heads(child, scope)) ||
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
  #holds(child: Element, scope: Element) {
    return (
      this.#summarizes(child) ||
      [...child.querySelectorAll(HEADING)].some(
        (heading) => this.#open(heading, child) && this.#heads(heading, scope),
      )
    );
  }
  // Whether a lede or gist follows a heading in `scope`, in document order,
  // before the next heading of its rank or above. Reading past the heading's parent
  // lets a heading inside a `header` or other wrapper head the section it opens.
  #heads(heading: Element, scope: Element) {
    const own = rank(heading);
    const walker = heading.ownerDocument.createTreeWalker(
      scope,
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
  *#blocks(container: Element, scope: Element): Generator<Element> {
    for (const child of [...container.children]) {
      if (child.matches(STANDS)) continue;
      if (
        child !== this.host &&
        child.hasAttribute("hidden") &&
        !child.hasAttribute(FOLDED)
      )
        continue;
      if (!this.#kept(child, scope) && this.#enters(child) && this.#holds(child, scope))
        yield* this.#blocks(child, scope);
      else yield child;
    }
  }

  // The runs Skim folds in `scope`: each the blocks between two it keeps, and the kept
  // block they follow, or null where nothing kept precedes them.
  *#runsIn(scope: Element): Generator<FoldRun> {
    let run = new FoldRun(null);
    for (const block of this.#blocks(scope, scope)) {
      if (this.#kept(block, scope)) {
        if (run.blocks.length) yield run;
        run = new FoldRun(block);
      } else run.blocks.push(block);
    }
    if (run.blocks.length) yield run;
  }

  // Where each block shown near the window stands in it now.
  positions(scope: Element) {
    const window = shownWindow();
    const span = window.bottom - window.top;
    const at = new Map<Element, number>();
    for (const block of this.#blocks(scope, scope)) {
      if (at.size >= MOVING) break;
      if (!shown(block)) continue;
      const box = block.getBoundingClientRect();
      if (box.bottom > window.top - span && box.top < window.bottom + span)
        at.set(block, box.top);
    }
    return at;
  }

  // Glide the blocks still shown from where they stood; fade in the ones arriving. A
  // gliding block is no scroll anchor while it glides: Firefox anchors on where a box
  // is drawn, so anchoring on one the glide carries scrolled the page by its glide,
  // frame by frame, and took the reader 360px off the line the hold had kept.
  motion(before: Map<Element, number>, scope: Element) {
    const window = shownWindow();
    const targets: (typeof Motion.Type.targets)[number][] = [];
    for (const [node, top] of this.positions(scope)) {
      const box = node.getBoundingClientRect();
      if (box.bottom < window.top || box.top > window.bottom) continue;
      const was = before.get(node);
      if (was === undefined) {
        targets.push({ node, frames: [{ opacity: 0 }, { opacity: 1 }] });
        continue;
      }
      const by = was - top;
      if (Math.abs(by) >= 1)
        targets.push({
          node,
          frames: [
            { translate: `0 ${by}px`, overflowAnchor: "none" },
            { translate: "0 0", overflowAnchor: "none" },
          ],
        });
    }
    return { duration: motionTime("--lf-motion-fold"), targets };
  }
}

const Restore = Schema.declare(
  (value): value is () => void => typeof value === "function",
);
const Run = Schema.instanceOf(FoldRun);
const Token = Schema.declare(
  (value): value is object => typeof value === "object" && value !== null,
);
const Column = Schema.Struct({ left: Schema.Number, width: Schema.Number });
const Preview = Schema.Struct({
  token: Token,
  depth: Depth,
  columns: Schema.Array(Column),
});
const Motion = PlayMotion.parameters;

const Turn = Schema.Struct({ depth: Depth, at: ElementNode });
const Message = UiSchema.TaggedEnum({
  Attached: {},
  Revised: {},
  Chosen: { choice: Turn },
  Clicked: { depth: Schema.NullOr(Depth), at: ElementNode },
  PlaceHeld: { choice: Turn, restore: Restore },
  Turned: { choice: Turn, motion: Motion },
  Measured: { sizes: SizesRead },
  OpenGap: { run: Run, pressed: Schema.Boolean },
  OpenedGap: { first: Schema.NullOr(ElementNode), motion: Schema.NullOr(Motion) },
  PreviewRead: { preview: Preview },
  Pointed: { depth: Depth },
  PreviewEnded: { token: Token },
  SheetPressed: {},
  Pressed: {},
  Released: {},
});
type Msg = typeof Message.Type;

const Page = Schema.instanceOf(DialPage);

const ReadPage = Command.make(
  "MeasureDialPage",
  { args: { page: Page, depth: Depth } },
  ({ page, depth }) =>
    Effect.sync(() => {
      page.host.toggleAttribute("data-lf-root-header", true);
      return Message.Measured({ sizes: page.revise(depth) });
    }),
);

const holdChoice = (page: DialPage, choice: typeof Turn.Type) =>
  HoldReadingPlace.make({
    column: page.scope,
    standIn: (node) => page.standIn(node),
  }).pipe(Command.map((restore) => Message.PlaceHeld({ choice, restore })));

const TurnPage = Command.make(
  "TurnDialPage",
  { args: { page: Page, choice: Turn, refold: Schema.Boolean, restore: Restore } },
  ({ page, choice, refold, restore }) =>
    Effect.sync(() => {
      const before = page.positions(page.scope);
      page.apply(choice.depth, refold);
      restore();
      return Message.Turned({ choice, motion: page.motion(before, page.scope) });
    }),
);

const Unfold = Command.make(
  "UnfoldDialGap",
  { args: { page: Page, run: Run, pressed: Schema.Boolean } },
  ({ page, run, pressed }) =>
    Effect.sync(() => {
      const before = pressed ? page.positions(page.scope) : null;
      if (!page.unfold(run)) return Component.noop;
      return Message.OpenedGap({
        first: pressed ? (run.blocks[0] ?? null) : null,
        motion: before ? page.motion(before, page.scope) : null,
      });
    }),
);

const MarkPage = Command.make(
  "MarkDialPreview",
  {
    args: {
      page: Page,
      depth: Depth,
      partial: Schema.Boolean,
      pointed: Schema.NullOr(Depth),
    },
  },
  ({ page, depth, partial, pointed }) =>
    Effect.sync(() => {
      page.mark(depth, partial, pointed);
      return Component.noop;
    }),
);

const isDepth = Schema.is(Depth);
const checkedDepth = (value: unknown) => (isDepth(value) ? value : null);

type RadioGroup =
  import("@awesome.me/webawesome/dist/components/radio-group/radio-group.js").default;
const groupSelector = ".lf-dial-depths";
const radioSelector = ".lf-dial-depth";

class ReadPreview extends Event {
  readonly depth: Depth;
  readonly token: object;

  constructor(depth: Depth, token: object) {
    super("dial-preview-read");
    this.depth = depth;
    this.token = token;
  }
}

// Leaf reads its accessible preview synchronously. The same request sends a message
// for the visible sheets and the marks they put on the page.
const readPreview = (host: HTMLElement, depth: Depth) => {
  const preview = { name: PREVIEWS[depth], unseen: true, at: host };
  host.dispatchEvent(new ReadPreview(depth, preview));
  return preview;
};

const DialListeners = Mount.makeStream(
  "ListenToDial",
  { args: { page: Page } },
  (root: HTMLElement, { page }) =>
    Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const { host } = page;
          const controller = new AbortController();
          const { signal } = controller;
          const send = (message: Msg) => Queue.offerUnsafe(queue, message);
          const later = (message: Msg) =>
            nextRender(() => {
              if (!signal.aborted) send(message);
            });
          const group = root.querySelector<RadioGroup>(groupSelector);
          const radios = [...root.querySelectorAll(radioSelector)];
          const panel = root.querySelector<HTMLElement>(".lf-dial-hang-panel");
          const radioAt = (depth: Depth) =>
            radios.find((radio) => radio.getAttribute("value") === depth);

          host.ownerDocument.addEventListener(
            "lf-page-interface",
            () => send(Message.Revised()),
            { signal },
          );
          host.addEventListener(
            "dial-gap-opened",
            (event) => {
              if (event instanceof GapOpened) send(Message.OpenGap(event));
            },
            { signal },
          );
          host.addEventListener(
            "dial-preview-read",
            (event) => {
              if (!(event instanceof ReadPreview)) return;
              const from = host.getBoundingClientRect().left + (panel?.clientLeft ?? 0);
              const columns = radios.map((radio) => {
                const box = radio.getBoundingClientRect();
                return { left: box.left - from, width: box.width };
              });
              send(
                Message.PreviewRead({
                  preview: { token: event.token, depth: event.depth, columns },
                }),
              );
            },
            { signal },
          );

          const ended = (event: Event) => {
            if (!(event instanceof CustomEvent)) return;
            const detail: unknown = event.detail;
            const token =
              detail && typeof detail === "object" && "declared" in detail
                ? detail.declared
                : null;
            if (typeof token === "object" && token !== null)
              later(Message.PreviewEnded({ token }));
          };
          for (const target of [host, ...radios])
            target.addEventListener("lf-preview-ended", ended, { signal });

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

          host.addEventListener(
            "click",
            (event) => {
              if (!plainPress(event)) return;
              const radio =
                event.target instanceof Element
                  ? event.target.closest(radioSelector)
                  : null;
              send(
                Message.Clicked({
                  depth: checkedDepth(radio?.getAttribute("value")),
                  at: radio ?? host,
                }),
              );
            },
            { signal },
          );
          group?.addEventListener(
            "change",
            () => {
              const depth = checkedDepth(group.value);
              if (depth)
                send(Message.Chosen({ choice: { depth, at: radioAt(depth) ?? host } }));
            },
            { signal },
          );
          send(Message.Attached());
          return controller;
        }),
        (controller) =>
          Effect.sync(() => {
            controller.abort();
            page.restore();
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

const props = Schema.Struct({
  host: Host,
  stored: Depth,
  storageKey: Schema.String,
  groupName: Schema.String,
});
const Dial = Html.component({
  name: "Dial",
  props,
  model: Schema.Struct({
    page: Page,
    depth: Depth,
    sizes: Schema.NullOr(SizesRead),
    partial: Schema.Boolean,
    preview: Schema.NullOr(Preview),
    pressing: Schema.Boolean,
    ending: Schema.NullOr(Token),
  }),
  message: Message,
}).make({
  init: ({ props }) => ({
    page: new DialPage(props.host),
    depth: props.stored,
    sizes: null,
    partial: false,
    preview: null,
    pressing: false,
    ending: null,
  }),
  update: {
    Attached: ($) => $.run(ReadPage.make({ page: $.model.page, depth: $.model.depth })),
    Revised: ($) =>
      $.evolve({ partial: false }).run(
        ReadPage.make({ page: $.model.page, depth: $.model.depth }),
      ),
    Measured: ($, { sizes }) => $.evolve({ sizes }),
    Chosen: ($, { choice }) =>
      choice.depth === $.model.depth ? $ : $.run(holdChoice($.model.page, choice)),
    Clicked: ($, { depth, at }) => {
      if (depth === $.model.depth && $.model.partial)
        return $.run(holdChoice($.model.page, { depth, at }));
      return $.model.preview ? $.run(AimPreview.make({ at })) : $;
    },
    PlaceHeld: ($, { choice, restore }) => {
      const refold = choice.depth === $.model.depth;
      const turn = $.run(
        TurnPage.make({ page: $.model.page, choice, refold, restore }),
      );
      return refold
        ? turn
        : turn.run(
            KeepInTab.make({
              key: $.props.storageKey,
              value: choice.depth === "read" ? null : choice.depth,
            }),
          );
    },
    Turned: ($, { choice, motion }) => {
      const next = $.evolve({ depth: choice.depth, partial: false }).run(
        PlayMotion.make(motion),
      );
      return $.model.preview ? next.run(AimPreview.make({ at: choice.at })) : next;
    },
    OpenGap: ($, { run, pressed }) =>
      $.run(Unfold.make({ page: $.model.page, run, pressed })),
    OpenedGap: ($, { first, motion }) => {
      const next = $.evolve({ partial: true });
      if (first && motion)
        return next.run(
          FocusAuthored.make({ node: first, cause: "return" }),
          PlayMotion.make(motion),
        );
      return next;
    },
    PreviewRead: ($, { preview }) =>
      $.evolve({ preview, ending: null }).run(
        MarkPage.make({
          page: $.model.page,
          depth: $.model.depth,
          partial: $.model.partial,
          pointed: preview.depth,
        }),
      ),
    Pointed: ($, { depth }) => {
      const { preview, page, partial } = $.model;
      if (!preview || depth === preview.depth) return $;
      return $.evolve({ preview: { ...preview, depth } }).run(
        MarkPage.make({
          page,
          depth: $.model.depth,
          partial,
          pointed: depth,
        }),
      );
    },
    PreviewEnded: ($, { token }) => {
      if ($.model.preview?.token !== token) return $;
      if ($.model.pressing) return $.evolve({ ending: token });
      return $.evolve({ preview: null, ending: null }).run(
        MarkPage.make({
          page: $.model.page,
          depth: $.model.depth,
          partial: false,
          pointed: null,
        }),
      );
    },
    SheetPressed: ($) => $,
    Pressed: ($) => $.evolve({ pressing: true }),
    Released: ($) => {
      const next = $.evolve({ pressing: false, ending: null });
      if ($.model.ending === null || $.model.preview?.token !== $.model.ending)
        return next;
      return next.evolve({ preview: null }).run(
        MarkPage.make({
          page: $.model.page,
          depth: $.model.depth,
          partial: false,
          pointed: null,
        }),
      );
    },
  },
  view: (h, { page, depth, sizes, partial, preview }) =>
    h.div
      .style({ display: "contents" })
      .onMount(DialListeners({ page }))
      .children(
        WAGroup(h)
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
          .onMount(
            DialDeclaration({ host: h.props.host, depth: preview?.depth ?? null }),
          )
          .on("mousedown", () => Message.SheetPressed(), { preventDefault: true })
          .children(preview && sizes ? sizeHang(h, sizes, depth, preview) : null),
      ),
});

export { Dial, checkedDepth };
