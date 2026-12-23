/* lf-dial: how much of the page to show, from the author's gists to every detail.
 *
 * Single-tree Effect UI:
 * - `<lf-dial id="...">` wraps its governed sections as authored children (`content: "markup"`).
 * - The view draws `<lf-dial>` itself (`drawRoot`): the sticky control bar
 *   (`.lf-dial-bar`, carrying `data-lf-root-header`) and hang preview panel, followed by
 *   all governed `Source` children drawn directly via `drawSource` (no wrapper).
 * - `planSkim` reads Skim's plan purely over `Source` and the open awaiting questions:
 *   the blocks the page breaks into, which of them Skim keeps, and the runs it folds.
 *   `DialReading` reads what in the dial asks the user something, and derives the plan
 *   for it as it stands (or for the questions snapshotted on turning to Skim, so a
 *   question answered at Skim stays in view until the reader turns the dial), with each
 *   depth's time from the words and pictures its blocks show.
 * - At Skim, folded blocks receive `data-lf-dial-folded` and `hidden="until-found"`, a
 *   `beforematch` on any of them opens its whole gap, and `.lf-dial-more` buttons render
 *   inline after each gap's last block in its box. At Everything (`all`),
 *   authored-closed `<details>` receive `open=""`. While the reader points at another
 *   depth, the view marks what turning to it would hide (`data-lf-dial-ghost="goes"`)
 *   and where it would open more (`"comes"`).
 * - The depth and the gaps opened at Skim persist via `Kept`. A turn or a gap's press is
 *   a target in the Model (`turn`) that `DialPage` follows: it reads the place being
 *   read and where each drawn block stands, and tells `update` to make the turn, which
 *   records it as `turned`. Once its args show the turn made, which the draw that commits
 *   it delivers, the Mount puts the place back (`holdPlace`) and glides the blocks.
 *
 * Rejected simpler alternatives (maintainer decision):
 * - Replacing the hanging miniature wireframe sheets with plain buttons, or dropping the
 *   FLIP `glide()`, was rejected: both are deliberate parts of the dial's UX (sheets
 *   align via CSS Anchor Positioning). Revisit `glide()` if CSS view-transitions or
 *   layout animations handle multi-block folds cleanly. */
import {
  Atom,
  Command,
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  drawRoot,
  drawSource,
  Kept,
  type SourceElement,
  type SourceNode,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";
import {
  drawnFrom,
  focusDestination,
  holdPlace,
  motion,
  named,
  phrasing,
  type readAtom,
  readWork,
  shownWindow,
  sourceById,
} from "/runtime/widget-api.js";
import { actionPress, offerAttributes, radioGroup } from "/runtime/lib/controls.js";
import { drawInline, type Inline } from "/runtime/lib/inline.js";
import { motionTime } from "/runtime/lib/motion-timing.js";

const Depth = Schema.Literals(["skim", "read", "all"]);
type Depth = typeof Depth.Type;
const DEPTHS = Depth.literals;
const LABELS = { skim: "Skim", read: "Read", all: "Everything" };
const PREVIEWS = {
  skim: "The page's argument and what it asks of me",
  read: "The page as written",
  all: "With every closed detail open",
};

const FOLDED = "data-lf-dial-folded";
const PARTIAL = "data-lf-partial";
const MOVING = 120;
const EMPTY_CHILDREN: readonly SourceNode[] = Object.freeze([]);
const SOURCE_RANKED = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const SOURCE_WHOLE = new Set(["table", "figure", "details"]);
const SOURCE_PICTURES = new Set(["img", "svg", "video", "canvas"]);

// A depth's time is its words at a silent reading rate of 238 a minute, Brysbaert's
// (2019) mean for non-fiction, and 12 seconds for each picture.
const WORDS_PER_SECOND = 238 / 60;
const PICTURE_SECONDS = 12;
const GHOST = "data-lf-dial-ghost";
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

type BlockKind = "heading" | "picture" | "text";
type Sized = { kind: BlockKind; skim: boolean; read: number; all: number };
type Bar = Readonly<{ kind: BlockKind; rows: number }>;
type Sizes = Readonly<{
  skim: number;
  read: number;
  all: number;
  bars: Readonly<Record<Depth, readonly Bar[]>>;
}>;

// ---------------------------------------------------------------------------
// The dial's reading of the page: open questions, Skim's plan and each depth's time
// ---------------------------------------------------------------------------

type DialKey = Readonly<{
  id: string;
  scope: string;
  children: readonly SourceNode[];
  skimAwaiting: readonly string[] | null;
}>;

const dialKeyFor = (
  model: { readonly depth: Depth; readonly skimAwaiting: readonly string[] | null },
  props: typeof Props.Type,
): DialKey => ({
  id: props.id ?? props.attrs?.id ?? "",
  scope: props.scope ?? "",
  children: props.children ?? EMPTY_CHILDREN,
  skimAwaiting: model.depth === "skim" ? model.skimAwaiting : null,
});

const sameKeys = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

function collectAskingKeys(
  get: typeof readAtom,
  nodes: readonly SourceNode[],
): string[] {
  const found: string[] = [];
  const visit = (list: readonly SourceNode[]) => {
    for (const child of list) {
      if (typeof child === "string") continue;
      if (child.tag === "template" || child.opaque) continue;
      if (child.tag.startsWith("lf-") && readWork(get, child).asks) {
        found.push(child.attrs.id || child.key);
        continue;
      }
      visit(child.children);
    }
  };
  visit(nodes);
  return found;
}

// The ids of what in the dial asks the user something: its unanswered questions once
// the server's reading is ready, and before that each widget whose markup asks.
function awaitingIn(get: typeof readAtom, key: DialKey) {
  const page = readWork(get);
  const selfSource = key.id
    ? (sourceById(get, key.id, key.scope || undefined) as SourceElement | undefined)
    : undefined;
  const regional = selfSource ? readWork(get, selfSource) : null;
  const phase = regional?.phase ?? page.phase;
  if (phase !== "ready")
    return {
      phase,
      awaiting: regional?.asks ? collectAskingKeys(get, key.children) : [],
    };
  const awaiting = (regional?.unanswered ?? [])
    .map(({ source }) =>
      source.kind === "widget"
        ? source.id
        : "subject" in source && "id" in source.subject
          ? source.subject.id
          : "",
    )
    .filter(Boolean);
  return { phase, awaiting };
}

type DialReadingValue = Readonly<{
  phase: string;
  awaiting: readonly string[];
  plan: SkimPlan;
  sizes: Sizes;
}>;

export const DialReading = UiAtom.family(
  Atom.family((key: DialKey) =>
    Atom.make((get): DialReadingValue => {
      const { phase, awaiting } = awaitingIn(get, key);
      const standing = planSkim(key.children, new Set(awaiting), key.id, get);
      const plan =
        key.skimAwaiting && !sameKeys(key.skimAwaiting, awaiting)
          ? planSkim(key.children, new Set(key.skimAwaiting), key.id, get)
          : standing;
      return { phase, awaiting, plan, sizes: sizesOf(standing) };
    }),
  ),
  { name: "Dial.reading" },
);

// ---------------------------------------------------------------------------
// Skim's plan, purely over `Source`
// ---------------------------------------------------------------------------

const sourceHasClass = (node: SourceElement, name: string): boolean => {
  const cls = node.attrs.class;
  return Boolean(cls && cls.split(/\s+/).includes(name));
};

const isSourceStands = (node: SourceElement): boolean =>
  node.tag === "script" ||
  node.tag === "style" ||
  node.tag === "template" ||
  Object.hasOwn(node.attrs, "data-lf-gen");

const isSourceLeaf = (node: SourceElement): boolean => node.tag.startsWith("lf-");

const isSourceHeading = (node: SourceElement): boolean =>
  SOURCE_RANKED.has(node.tag) || node.tag === "hgroup";

const sourceRank = (node: SourceElement): number => {
  if (SOURCE_RANKED.has(node.tag)) return Number(node.tag[1]);
  if (node.tag === "hgroup") {
    for (const child of node.children) {
      if (typeof child !== "string" && SOURCE_RANKED.has(child.tag))
        return Number(child.tag[1]);
    }
  }
  return 7;
};

const isSourceClosedDetails = (node: SourceElement): boolean =>
  node.tag === "details" && !Object.hasOwn(node.attrs, "open");

const isSourceLine = (node: SourceElement): boolean => {
  for (const child of node.children) {
    if (typeof child === "string" && /\S/.test(child)) return true;
  }
  const elements = node.children.filter(
    (child): child is SourceElement =>
      typeof child !== "string" && !isSourceStands(child),
  );
  return elements.length > 0 && elements.every(phrasing);
};

const sourceEnters = (node: SourceElement): boolean =>
  !isSourceLeaf(node) &&
  !SOURCE_WHOLE.has(node.tag) &&
  (node.marks?.["data-lf-reading-role"] ?? node.attrs["data-lf-reading-role"]) !==
    "group" &&
  !isSourceLine(node);

const outermostSourceHeadingNames = (
  blocks: readonly SourceElement[],
  get: typeof readAtom,
): Inline[] => {
  const names: Inline[] = [];
  let top = 7;
  const visit = (node: SourceElement) => {
    if (SOURCE_RANKED.has(node.tag)) {
      const r = Number(node.tag[1]);
      if (r <= top) {
        top = r;
        const inline = named(get, node);
        if (inline) names.push(inline);
      }
      return;
    }
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children) {
      if (typeof child !== "string") visit(child);
    }
  };
  for (const block of blocks) visit(block);
  return names;
};

/** A run is named by the first authored `id` among its blocks, so that the gap a reader
 *  opened is known again on a reload; its place among the runs names one with none. */
type SourceFoldRun = Readonly<{
  token: string;
  after: SourceElement | null;
  lastInFirstBox: SourceElement;
  blocks: readonly SourceElement[];
  previewItems: readonly Inline[];
}>;

const gapPrefixOf = (dialId: string) => `${encodeURIComponent(dialId)}:`;

const DialRun = Schema.Struct({
  token: Schema.String,
  after: Schema.NullOr(Schema.String),
  first: Schema.String,
});
const DialLayout = Schema.Struct({
  blocks: Schema.Array(Schema.String),
  entered: Schema.Array(Schema.String),
  runs: Schema.Array(DialRun),
});
type DialLayout = typeof DialLayout.Type;

/** Skim's plan of the governed children: the blocks they break into, in order, which of
 *  them Skim keeps (`kept`), the boxes laid out in place to reach them (`entered`), the
 *  runs it folds, the authored-closed disclosures Everything opens, and the plain key
 *  layout `DialPage` matches against drawn nodes. */
export type SkimPlan = Readonly<{
  blocks: readonly SourceElement[];
  kept: ReadonlySet<SourceElement>;
  entered: ReadonlySet<SourceElement>;
  runs: readonly SourceFoldRun[];
  closedDetails: readonly SourceElement[];
  parentOf: ReadonlyMap<SourceElement, SourceElement | null>;
  layout: DialLayout;
}>;

export function planSkim(
  children: readonly SourceNode[],
  awaitingKeys: ReadonlySet<string>,
  dialId: string,
  get: typeof readAtom,
): SkimPlan {
  const parentOf = new Map<SourceElement, SourceElement | null>();
  const closedDetails: SourceElement[] = [];
  const openSummary = new Set<SourceElement>();
  const summarizes = new Set<SourceElement>();
  const preorderOpen: SourceElement[] = [];
  const endIndex = new Map<SourceElement, number>();

  const isAwaiting = (node: SourceElement) =>
    awaitingKeys.has(node.attrs.id ?? "") || awaitingKeys.has(node.key);

  const isSummaryOwn = (node: SourceElement) =>
    sourceHasClass(node, "lf-lede") || sourceHasClass(node, "gist") || isAwaiting(node);

  const markAncestors = (node: SourceElement, target: Set<SourceElement>) => {
    for (let at = parentOf.get(node) ?? null; at; at = parentOf.get(at) ?? null) {
      if (isSourceClosedDetails(at)) break;
      target.add(at);
    }
  };

  const walkOpen = (
    nodes: readonly SourceNode[],
    parent: SourceElement | null,
    insideClosed: boolean,
  ) => {
    for (const child of nodes) {
      if (typeof child === "string") continue;
      parentOf.set(child, parent);
      if (isSourceStands(child)) continue;
      if (isSourceClosedDetails(child) && !child.opaque) closedDetails.push(child);
      if (!insideClosed) {
        preorderOpen.push(child);
        if (isSummaryOwn(child)) {
          openSummary.add(child);
          markAncestors(child, summarizes);
        }
      }
      const nextClosed = insideClosed || isSourceClosedDetails(child);
      if (child.tag !== "template" && !child.opaque) {
        walkOpen(child.children, child, nextClosed);
      }
      if (!insideClosed) {
        endIndex.set(child, preorderOpen.length);
      }
    }
  };
  walkOpen(children, null, false);

  const heads = new Set<SourceElement>();
  const holds = new Set<SourceElement>(summarizes);

  for (let i = 0; i < preorderOpen.length; i++) {
    const node = preorderOpen[i]!;
    if (!isSourceHeading(node)) continue;
    const own = sourceRank(node);
    const startAfter = endIndex.get(node) ?? i + 1;
    let foundSummary = false;
    for (let j = startAfter; j < preorderOpen.length; j++) {
      const candidate = preorderOpen[j]!;
      const summary = openSummary.has(candidate);
      const within = preorderOpen.slice(j, summary ? endIndex.get(candidate) : j + 1);
      if (within.some((at) => SOURCE_RANKED.has(at.tag) && sourceRank(at) <= own)) {
        break;
      }
      if (summary) {
        foundSummary = true;
        break;
      }
    }
    if (foundSummary) {
      heads.add(node);
      markAncestors(node, holds);
    }
  }

  const kept = (node: SourceElement): boolean =>
    openSummary.has(node) ||
    (isSourceHeading(node) && heads.has(node)) ||
    (!sourceEnters(node) && summarizes.has(node));

  const blocks: SourceElement[] = [];
  const entered = new Set<SourceElement>();
  const collectBlocks = (nodes: readonly SourceNode[]) => {
    for (const child of nodes) {
      if (typeof child === "string") continue;
      if (isSourceStands(child)) continue;
      if (Object.hasOwn(child.attrs, "hidden")) continue;
      if (!kept(child) && sourceEnters(child) && holds.has(child)) {
        entered.add(child);
        collectBlocks(child.children);
      } else {
        blocks.push(child);
      }
    }
  };
  collectBlocks(children);

  const prefix = gapPrefixOf(dialId);
  const runs: SourceFoldRun[] = [];
  let current: { after: SourceElement | null; blocks: SourceElement[] } = {
    after: null,
    blocks: [],
  };
  const flush = () => {
    if (!current.blocks.length) return;
    const firstBox = parentOf.get(current.blocks[0]!) ?? null;
    const lastInFirstBox =
      current.blocks.findLast((b) => (parentOf.get(b) ?? null) === firstBox) ??
      current.blocks[0]!;
    const id = current.blocks.find((block) => block.attrs.id)?.attrs.id;
    runs.push({
      token: `${prefix}${id ?? runs.length}`,
      after: current.after,
      lastInFirstBox,
      blocks: current.blocks,
      previewItems: outermostSourceHeadingNames(current.blocks, get),
    });
  };
  for (const block of blocks) {
    if (kept(block)) {
      flush();
      current = { after: block, blocks: [] };
    } else {
      current.blocks.push(block);
    }
  }
  flush();

  return {
    blocks,
    kept: new Set(blocks.filter(kept)),
    entered,
    runs,
    closedDetails,
    parentOf,
    layout: {
      blocks: blocks.map((block) => block.key),
      entered: [...entered].map((node) => node.key),
      runs: runs.map((run) => ({
        token: run.token,
        after: run.after?.key ?? null,
        first: run.blocks[0]!.key,
      })),
    },
  };
}

// ---------------------------------------------------------------------------
// Each depth's time, from the words and pictures the author wrote
// ---------------------------------------------------------------------------

// What a node's declaration says its content is (`content` in its registry entry).
const contentOf = (node: SourceElement) => node.marks?.["data-lf-content"];

// Content no reader reads as words: Leaf's own and the page's scripts and styles, a
// drawing, and a body of data a widget draws from.
const isUnread = (node: SourceElement) =>
  isSourceStands(node) || node.tag === "svg" || contentOf(node) === "data";

const isPicture = (node: SourceElement) =>
  SOURCE_PICTURES.has(node.tag) || contentOf(node) === "data";

const isDecorative = (node: SourceElement) =>
  node.attrs["aria-hidden"] === "true" ||
  (node.tag === "img" && node.attrs.alt === "") ||
  node.attrs.role === "presentation" ||
  node.attrs.role === "none";

const wordCount = (text: string) => text.match(/\S+/g)?.length ?? 0;

// The words `block` shows, with a closed disclosure's summary and, at `all`, its body.
function wordsIn(block: SourceElement, all: boolean): number {
  let words = 0;
  const visit = (node: SourceElement) => {
    if (isUnread(node) || node.tag === "template" || node.opaque) return;
    if (node.markup !== undefined) {
      words += wordCount(sourceText(node));
      return;
    }
    const closed = !all && isSourceClosedDetails(node);
    for (const child of node.children) {
      if (typeof child === "string") words += closed ? 0 : wordCount(child);
      else if (!closed || child.tag === "summary") visit(child);
    }
  };
  visit(block);
  return words;
}

// The pictures `block` shows: each picture outside another, none a widget draws inside
// itself without declaring its content, and at `all` those in closed disclosures too.
function picturesIn(block: SourceElement, all: boolean): number {
  let pictures = 0;
  const visit = (node: SourceElement) => {
    if (isDecorative(node)) return;
    if (isPicture(node)) {
      pictures++;
      return;
    }
    if (isSourceStands(node) || node.tag === "template" || node.opaque) return;
    if (isSourceLeaf(node) && contentOf(node) === undefined) return;
    if (!all && isSourceClosedDetails(node)) return;
    for (const child of node.children) if (typeof child !== "string") visit(child);
  };
  visit(block);
  return pictures;
}

function sizesOf({ blocks, kept }: SkimPlan): Sizes {
  const sized: Sized[] = blocks.map((block) => {
    const pictures = picturesIn(block, false);
    return {
      kind: isSourceHeading(block) ? "heading" : pictures ? "picture" : "text",
      skim: kept.has(block),
      read: wordsIn(block, false) / WORDS_PER_SECOND + pictures * PICTURE_SECONDS,
      all:
        wordsIn(block, true) / WORDS_PER_SECOND +
        picturesIn(block, true) * PICTURE_SECONDS,
    };
  });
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

// ---------------------------------------------------------------------------
// Reading-place hold & FLIP glide across declarative depth / gap transitions
// ---------------------------------------------------------------------------

// A block a fold hides takes no part in a glide; the blocks Skim folds are its runs'
// own blocks, never a box around a kept one.
const shown = (block: Element) => block.isConnected && !block.hasAttribute(FOLDED);

type BlockSpan = Readonly<{ top: number; bottom: number }>;

function positions(blocks: readonly Element[]) {
  const { top, bottom } = shownWindow();
  const span = bottom - top;
  const at = new Map<Element, BlockSpan>();
  for (const block of blocks) {
    if (at.size >= MOVING) break;
    if (!shown(block)) continue;
    const box = block.getBoundingClientRect();
    if (box.bottom > top - span && box.top < bottom + span)
      at.set(block, { top: box.top, bottom: box.bottom });
  }
  return at;
}

function glide(blocks: readonly Element[], before: ReadonlyMap<Element, BlockSpan>) {
  const duration = motionTime("--lf-motion-fold");
  const window = shownWindow();
  for (const [node, box] of positions(blocks)) {
    if (box.bottom < window.top || box.top > window.bottom) continue;
    const was = before.get(node)?.top;
    if (was === undefined) motion(node, [{ opacity: 0 }, { opacity: 1 }], duration);
    else if (Math.abs(was - box.top) >= 1)
      motion(
        node,
        [
          { translate: `0 ${was - box.top}px`, overflowAnchor: "none" },
          { translate: "0 0", overflowAnchor: "none" },
        ],
        duration,
      );
  }
}

// The drawn element of each block in `layout`, by the Source key it was drawn from,
// found through the boxes the plan enters.
function drawnBlocks(host: Element, layout: DialLayout): Map<string, Element> {
  const drawn = new Map<string, Element>();
  const blocks = new Set(layout.blocks);
  const entered = new Set(layout.entered);
  const visit = (box: Element) => {
    for (const child of box.children) {
      const source = drawnFrom(child);
      if (!source) continue;
      if (blocks.has(source.key)) drawn.set(source.key, child);
      else if (entered.has(source.key)) visit(child);
    }
  };
  visit(host);
  return drawn;
}

// Reads what a turn moves while the page still stands as it was, and returns what puts
// it back once the turn has drawn: the place being read, held with each folded block's
// run standing for it (the kept block before the run, else the dial) and a `<details>`
// that began above the window for the words it closes over, and each block gliding from
// where it stood. A gap's press moves focus to the gap's first block.
function prepareTurn(host: HTMLElement, layout: DialLayout, turn: Turn): () => void {
  const drawn = drawnBlocks(host, layout);
  const blocks = [...drawn.values()];
  const before = positions(blocks);
  if (turn._tag === "Gap") {
    const run = layout.runs.find(({ token }) => token === turn.gap);
    const first = run && drawn.get(run.first);
    return () => {
      if (first instanceof HTMLElement) focusDestination(first, "return");
      glide(blocks, before);
    };
  }
  const standIns = new Map<string, Element>();
  for (const run of layout.runs)
    standIns.set(run.token, (run.after && drawn.get(run.after)) || host);
  const { top } = shownWindow();
  const cut = [...host.querySelectorAll("details")].filter(
    (details) => details.getBoundingClientRect().top < top,
  );
  const hold = holdPlace(host, (node) => {
    const token = node.closest(`[${FOLDED}]`)?.getAttribute(FOLDED);
    return token
      ? standIns.get(token)
      : cut.find((details) => !details.open && details.contains(node));
  });
  return () => {
    hold();
    glide(blocks, before);
  };
}

// ---------------------------------------------------------------------------
// Messages & Commands
// ---------------------------------------------------------------------------

// A turn `DialPage` makes once it has read the page: to a depth, or opening a gap. Each
// new `seq` is a new turn; one the Mount hasn't reached gives way to a newer one.
const Turn = Schema.Union([
  Schema.TaggedStruct("Depth", { seq: Schema.Number, depth: Depth }),
  Schema.TaggedStruct("Gap", { seq: Schema.Number, gap: Schema.String }),
]);
type Turn = typeof Turn.Type;

const DialMessage = UiSchema.TaggedEnum({
  Revised: {},
  ReadingChanged: {},
  Chosen: { depth: Depth },
  Turned: { seq: Schema.Number, depth: Depth },
  GapPressed: { gap: Schema.String },
  GapFound: { gap: Schema.String },
  GapOpened: { seq: Schema.Number, gap: Schema.String },
  Pointed: { depth: Depth },
  PointedAtOnce: { depth: Depth },
  Hung: { depth: Depth },
  PointedAway: {},
  Pressed: {},
});
const Message = DialMessage;
type Msg = typeof Message.Type;

// How long a pointer holds still on a depth before its sheets hang, so one crossing the
// depths hangs none.
const SETTLE = 80;
// Waits `SETTLE` ms before hanging the sheets for `depth`.
const Hang = Command.make(
  "HangDialSheets",
  { args: { depth: Depth }, mode: "switch" },
  ({ depth }) => Effect.sleep(SETTLE).pipe(Effect.as(Message.Hung({ depth }))),
);

const isDepth = Schema.is(Depth);
const isGaps = Schema.is(Schema.Array(Schema.String));

const keep = (
  { id, attrs, scope }: typeof Props.Type,
  name: "depth" | "openGaps",
  value: unknown,
) => Kept.set({ id: id ?? attrs?.id ?? "", name, scope }, value);

// ---------------------------------------------------------------------------
// Mount: a turn's held place and glide, and a found fold opening its gap
// ---------------------------------------------------------------------------

const DialPage = Mount.makeStream(
  "PresentDialPage",
  { args: { turn: Turn, turned: Schema.Number, layout: DialLayout } },
  (host: HTMLElement, _first, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        // Find-in-page, a fragment or travel to a comment opening one folded block
        // opens the whole gap holding it.
        const found = (event: Event) => {
          const fold =
            event.target instanceof Element
              ? event.target.closest(`[${FOLDED}]`)
              : null;
          const gap = fold?.getAttribute(FOLDED);
          if (gap) send(Message.GapFound({ gap }));
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => host.addEventListener("beforematch", found)),
          () => Effect.sync(() => host.removeEventListener("beforematch", found)),
        );
        // The turn the Mount told `update` to make, and what puts the page back once
        // the args show it made.
        let told: { readonly seq: number; readonly finish: () => void } | null = null;
        yield* Stream.runForEach(changes, ({ turn, turned, layout }) =>
          Effect.sync(() => {
            if (told && turned === told.seq) {
              const { finish } = told;
              told = null;
              finish();
            }
            if (turn.seq === turned || turn.seq === told?.seq) return;
            told = { seq: turn.seq, finish: prepareTurn(host, layout, turn) };
            send(
              turn._tag === "Gap"
                ? Message.GapOpened({ seq: turn.seq, gap: turn.gap })
                : Message.Turned({ seq: turn.seq, depth: turn.depth }),
            );
          }),
        );
      }),
    ),
);

// ---------------------------------------------------------------------------
// View helpers
// ---------------------------------------------------------------------------

const plainClick = ({ button, alt, ctrl, meta, shift }: Html.PointerPayload) =>
  button === 0 && !alt && !ctrl && !meta && !shift;
const sizeHang = (h: Html.H<Msg>, sizes: Sizes, depth: Depth, preview: Depth) => {
  const sheet = rowsOf(sizes.bars[depth]) * ROW + 10;
  return h.span
    .class("lf-dial-hang")
    .style({ "--tall": `${rowsOf(sizes.bars.all) * ROW}px` })
    .children(
      DEPTHS.map((name) =>
        h.span
          .class("lf-dial-hang-column")
          .key(name)
          .attr("data-lf-dial", name)
          .attr("data-lf-pointed", name === preview ? "" : undefined)
          .on("pointermove", () =>
            name === preview ? undefined : Message.PointedAtOnce({ depth: name }),
          )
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
          ),
      ),
      h.span
        .class("lf-dial-hang-frame")
        .attr("data-lf-dial", depth)
        .style({ "--sheet": `${sheet}px` }),
    );
};

// The headings and blocks a gap's tooltip lists before it counts the rest.
const LISTED = 6;
const drawGapMarker = (
  h: Html.H<Msg>,
  run: SourceFoldRun,
  ghost: Ghost | undefined,
) => {
  const listed = run.previewItems.slice(0, LISTED);
  const rest = run.previewItems.length - listed.length;
  return h.div
    .key(`gap:${run.token}`)
    .attrs(offerAttributes("div", "lf-dial-more"))
    .attr(FOLDED, run.token)
    .attr(GHOST, ghost)
    .children(
      actionPress(
        h,
        "symbol",
        "lf-dial-unfold",
        "Show the rest",
        {
          key: `gap:${run.token}`,
          action: "more",
          detail: [
            ...listed.map((item) => drawInline(h, item)),
            rest > 0 && `and ${rest} more`,
          ],
        },
        (press) => press.on("click", () => Message.GapPressed({ gap: run.token })),
      ),
    );
};

type Ghost = "goes" | "comes";

// What the view draws over the governed children: Skim's folds and the ⋯ after each
// folded run's last block in its first box, Everything's opened disclosures, and, while
// the reader points at another depth, what turning there would hide (`goes`) and where
// it would open more (`comes`). `dirty` holds every box around a node drawn otherwise,
// which the view draws anew to reach it.
function governed(
  plan: SkimPlan,
  depth: Depth,
  openGaps: readonly string[],
  pointed: Depth | null,
) {
  const attrs = new Map<SourceElement, Record<string, string>>();
  const markers = new Map<SourceElement, SourceFoldRun>();
  const mark = (node: SourceElement, name: string, value: string) =>
    attrs.set(node, { ...attrs.get(node), [name]: value });
  const open = new Set(openGaps);
  const folded = new Set<SourceElement>();
  if (depth === "skim")
    for (const run of plan.runs) {
      if (open.has(run.token)) continue;
      for (const block of run.blocks) {
        folded.add(block);
        mark(block, FOLDED, run.token);
        mark(block, "hidden", "until-found");
      }
      markers.set(run.lastInFirstBox, run);
    }
  if (depth === "all")
    for (const details of plan.closedDetails) mark(details, "open", "");
  const ghosts = pointed !== null && (pointed !== depth || open.size > 0);
  const inFold = (node: SourceElement) => {
    for (let at: SourceElement | null = node; at; at = plan.parentOf.get(at) ?? null)
      if (folded.has(at)) return true;
    return false;
  };
  if (ghosts && pointed === "skim")
    for (const run of plan.runs)
      for (const block of run.blocks)
        if (!folded.has(block)) mark(block, GHOST, "goes");
  if (ghosts && depth === "all")
    for (const details of plan.closedDetails)
      for (const child of details.children)
        if (typeof child !== "string" && child.tag !== "summary")
          mark(child, GHOST, "goes");
  if (ghosts && pointed === "all" && depth !== "all")
    for (const details of plan.closedDetails)
      if (!inFold(details)) mark(details, GHOST, "comes");
  // Each ⋯ follows a folded block, whose box is already drawn anew.
  const dirty = new Set<SourceElement>();
  for (const node of attrs.keys())
    for (
      let at = plan.parentOf.get(node) ?? null;
      at;
      at = plan.parentOf.get(at) ?? null
    )
      dirty.add(at);
  const gapGhost: Ghost | undefined =
    ghosts && depth === "skim" && pointed !== "skim" ? "comes" : undefined;
  return { attrs, markers, dirty, gapGhost };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const Props = Schema.Struct({
  ...widgetProps,
});

const Dial = Html.component({
  name: "Dial",
  props: Props,
  model: Schema.Struct({
    depth: Depth,
    openGaps: Schema.Array(Schema.String),
    // Snapshotted open-awaiting widget ids when Skim was settled, so answering a
    // question while already at Skim keeps it visible until the reader turns the dial.
    skimAwaiting: Schema.NullOr(Schema.Array(Schema.String)),
    settledReady: Schema.Boolean,
    turn: Turn,
    // The `seq` of the last turn `update` made.
    turned: Schema.Number,
    preview: Schema.NullOr(Depth),
  }),
  message: Message,
  reads: {
    reading: {
      provider: DialReading,
      select: (model, props) => dialKeyFor(model, props),
      onChange: () => Message.ReadingChanged(),
    },
  },
}).make({
  init: ($) => {
    const { kept } = $.props;
    const depth = isDepth(kept?.depth) ? kept.depth : "read";
    return {
      depth,
      openGaps: isGaps(kept?.openGaps) ? kept.openGaps : [],
      skimAwaiting: null,
      settledReady: false,
      turn: { _tag: "Depth", seq: 0, depth },
      turned: 0,
      preview: null,
    };
  },
  // A revision may renumber the gaps, so it closes the ones the reader opened.
  onPropsChange: (props, previous) =>
    props.children === previous.children ? undefined : Message.Revised(),
  subscriptions: ({ model }) => [
    model.preview &&
      HtmlSubscription.shortcuts([
        { key: "Escape", message: Message.PointedAway(), whileTyping: true },
      ]),
  ],
  update: {
    Revised: ($) =>
      $.evolve({
        openGaps: [],
        skimAwaiting: null,
        settledReady: $.reads.reading.phase === "ready",
      }).run(keep($.props, "openGaps", [])),
    ReadingChanged: ($) => {
      const reading = $.reads.reading;
      // When the first server reading arrives on a page restored at Skim, settle folds
      // against the now-known open questions; later answers while at Skim keep their
      // snapshotted awaiting set until the reader turns the dial again.
      if ($.model.settledReady || reading.phase !== "ready") return $;
      return $.evolve({
        settledReady: true,
        skimAwaiting: $.model.depth === "skim" ? [...reading.awaiting] : null,
      });
    },
    Chosen: ($, { depth }) =>
      depth === $.model.depth && $.model.openGaps.length === 0
        ? $
        : $.evolve({ turn: { _tag: "Depth", seq: $.model.turn.seq + 1, depth } }),
    Turned: ($, { seq, depth }) => {
      const reading = $.reads.reading;
      const { preview } = $.model;
      // The sheets follow the choice while they hang, as an arrow key moves it.
      return $.evolve({
        depth,
        openGaps: [],
        skimAwaiting: depth === "skim" ? [...reading.awaiting] : null,
        settledReady: reading.phase === "ready",
        turned: seq,
        preview: preview ? depth : null,
      }).run(keep($.props, "depth", depth), keep($.props, "openGaps", []));
    },
    GapPressed: ($, { gap }) =>
      $.evolve({ turn: { _tag: "Gap", seq: $.model.turn.seq + 1, gap } }),
    GapFound: ($, { gap }) => {
      if ($.model.openGaps.includes(gap)) return $;
      const openGaps = [...$.model.openGaps, gap];
      return $.evolve({ openGaps }).run(keep($.props, "openGaps", openGaps));
    },
    GapOpened: ($, { seq, gap }) => {
      const openGaps = [...new Set([...$.model.openGaps, gap])];
      return $.evolve({ turned: seq, openGaps }).run(
        keep($.props, "openGaps", openGaps),
      );
    },
    // Once the sheets hang, the next depth's hang at once.
    Pointed: ($, { depth }) =>
      depth === $.model.preview
        ? $
        : $.model.preview
          ? $.evolve({ preview: depth }).run(Command.interrupt(Hang))
          : $.run(Hang.make({ depth })),
    PointedAtOnce: ($, { depth }) =>
      $.evolve({ preview: depth }).run(Command.interrupt(Hang)),
    Hung: ($, { depth }) => $.evolve({ preview: depth }),
    PointedAway: ($) => $.evolve({ preview: null }).run(Command.interrupt(Hang)),
    // A press stops the sheets the pointer was waiting for, and keeps those that hang.
    Pressed: ($) => $.run(Command.interrupt(Hang)),
  },
  view: (h, model) => {
    const { depth, openGaps, turn, turned, preview } = model;
    const children = h.props.children ?? EMPTY_CHILDREN;
    const { plan, sizes } = h.reads.reading;
    const partial = openGaps.length > 0;
    const drawing = governed(plan, depth, openGaps, preview);

    type GovernedChild =
      | ReturnType<typeof drawGapMarker>
      | ReturnType<typeof drawSource<Msg>>;
    const drawGoverned = (nodes: readonly SourceNode[]): GovernedChild[] => {
      const out: GovernedChild[] = [];
      for (const child of nodes) {
        if (typeof child === "string") {
          out.push(drawSource(h, child));
          continue;
        }
        const attrs = drawing.attrs.get(child);
        const nested = drawing.dirty.has(child);
        out.push(
          attrs || nested
            ? drawSource(h, child, {
                ...(attrs && { attrs }),
                ...(nested && { children: drawGoverned(child.children) }),
              })
            : drawSource(h, child),
        );
        const run = drawing.markers.get(child);
        if (run) out.push(drawGapMarker(h, run, drawing.gapGhost));
      }
      return out;
    };

    const bar = h.div
      .class("lf-dial-bar")
      .attr("data-lf-gen", "1")
      .attr("data-lf-root-header", "")
      // The sheets hang from the bar, so the pointer is on them while it is in it.
      .on("pointerleave", Message.PointedAway())
      .children(
        radioGroup(h, {
          className: "lf-dial-depths",
          label: "How much to show",
          items: DEPTHS,
          optionClass: "lf-dial-depth",
          value: (name) => name,
          checked: (name) => name === depth,
          onPick: (name) => Message.Chosen({ depth: name }),
          render: (button, name, { checked }) =>
            button
              .attr("data-lf-dial", name)
              .attr(PARTIAL, checked && partial ? "" : undefined)
              .attr("aria-description", PREVIEWS[name])
              .on("pointermove", ({ pointerType }) =>
                pointerType === "touch" ? undefined : Message.Pointed({ depth: name }),
              )
              .on("pointerdown", ({ pointerType }) =>
                pointerType === "touch" ? undefined : Message.Pressed(),
              )
              .on("focus", ({ focusVisible }) =>
                focusVisible ? Message.PointedAtOnce({ depth: name }) : undefined,
              )
              .on("blur", Message.PointedAway())
              .on("click", (press) =>
                checked && plainClick(press)
                  ? Message.Chosen({ depth: name })
                  : undefined,
              )
              .children(
                LABELS[name],
                h.span.class("lf-dial-time").children(` ${minutes(sizes[name])}`),
              ),
        }),
        h.div
          .attrs(offerAttributes("div", "lf-dial-hang-panel"))
          .attr("aria-hidden", "true")
          .attr("data-lf-open", preview ? "" : undefined)
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .children(preview ? sizeHang(h, sizes, depth, preview) : null),
      );

    return drawRoot(h, (root) =>
      root
        .onMount(DialPage({ turn, turned, layout: plan.layout }))
        .children(bar, drawGoverned(children)),
    );
  },
});

export { Dial };
