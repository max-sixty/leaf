/* Compiled from dial.ts by build/typescript.mjs; edit that file. */ /* lf-dial: how much of the page to show, from the author's gists to every detail.
 *
 * Single-tree Effect UI (W2):
 * - `<lf-dial id="...">` wraps its governed sections as authored children (`content: "markup"`).
 * - The sticky control bar (`.lf-dial-bar`, carrying `data-lf-root-header`) and hang
 *   preview panel render above `<div class="lf-dial-content" data-lf-authored>`, which
 *   draws all governed `Source` children declaratively via `drawSource`.
 * - At Skim, `planSkim` computes folded runs and gap markers (`⋯`) purely over `Source`
 *   and the snapshotted open awaiting obligations; folded blocks receive
 *   `data-lf-dial-folded` and `hidden="until-found"`, a `beforematch` on any of them
 *   opens its whole gap, and `.lf-dial-more` buttons render inline after each gap's
 *   last block in its box.
 * - At Everything (`all`), authored-closed `<details>` receive `open=""` and
 *   `data-lf-dial-opened` via `drawSource`.
 * - Depth persists via `Kept` (`kept: ["depth"]`), and reading-place preservation
 *   (`holdPlace`) + FLIP `glide` bracket turns and gap opens cleanly. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlSubscription,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  drawSource,
  Kept,
  sourceText,
  widgetProps,


} from "/runtime/effect-widget.js";
import {
  focusDestination,
  holdPlace,
  motion,
  onPress,
  phrasing,
  readAtom,
  readObligations,
  shownWindow,
  sourceById,
} from "/runtime/widget-api.js";
import { actionPress, offerAttributes, radioGroup } from "/runtime/lib/controls.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import { keepsOnEach } from "/runtime/lib/keeps.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { plainPress } from "/runtime/lib/keys.js";
import { labelWords } from "/runtime/lib/words.js";

const Depth = Schema.Literals(["skim", "read", "all"]);

const DEPTHS = Depth.literals;
const LABELS = { skim: "Skim", read: "Read", all: "Everything" };
const PREVIEWS = {
  skim: "The page's argument and what it asks of you",
  read: "The page as written",
  all: "With every closed detail open",
};

const RANKED = "h1, h2, h3, h4, h5, h6";
const HEADING = `${RANKED}, hgroup`;
const SUMMARY = ".lf-lede, .gist";
const WHOLE = "table, figure, details";
const STANDS = "script, style, template, [data-lf-gen]:not([data-lf-seat])";
const FOLDED = "data-lf-dial-folded";
const OPENED = "data-lf-dial-opened";
const PARTIAL = "data-lf-partial";
const MORE = ".lf-dial-more";
const MOVING = 120;
const EMPTY_CHILDREN                        = Object.freeze([]);
const SOURCE_RANKED = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const SOURCE_WHOLE = new Set(["table", "figure", "details"]);

const isLeafTag = (node         ) => node.localName.startsWith("lf-");
const rank = (heading         ) =>
  Number(
    (heading.matches(RANKED) ? heading : heading.querySelector(RANKED))?.localName[1] ??
      7,
  );
const isLine = (element         ) => {
  if (
    [...element.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && /\S/.test(node.textContent ?? ""),
    )
  )
    return true;
  const children = [...element.children].filter((child) => !child.matches(STANDS));
  return children.length > 0 && children.every(phrasing);
};
const shown = (node         ) => node.isConnected && !node.closest(`[${FOLDED}]`);

// A depth's time is its words at a silent reading rate of 238 a minute, Brysbaert's
// (2019) mean for non-fiction, and 12 seconds for each picture.
const WORDS_PER_SECOND = 238 / 60;
const PICTURE_SECONDS = 12;
const UNREAD = `${STANDS}, svg, [data-lf-content="data"]`;
const PICTURE = 'img, svg, video, canvas, [data-lf-content="data"]';
const DECORATIVE =
  '[aria-hidden="true"], img[alt=""], [role="presentation"], [role="none"]';
const GHOST = "data-lf-dial-ghost";
const TALL = 112;
const ROW = 3;

const minutes = (seconds        ) => `${Math.max(1, Math.round(seconds / 60))} min`;
const secondsAt = (block       , depth       ) =>
  depth === "skim"
    ? block.skim
      ? block.read
      : 0
    : depth === "read"
      ? block.read
      : block.all;

const barsAt = (blocks         , depth       , scale        ) => {
  const bars        = [];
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
const rowsOf = (bars                ) => bars.reduce((sum, bar) => sum + bar.rows, 0);

const nearWindow =                    (nodes              ) => {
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






const Bar = Schema.Struct({ kind: BlockKind, rows: Schema.Number });



const Bars = Schema.Array(Bar);
const SizesRead = Schema.Struct({
  skim: Schema.Number,
  read: Schema.Number,
  all: Schema.Number,
  bars: Schema.Struct({ skim: Bars, read: Bars, all: Bars }),
});


// ---------------------------------------------------------------------------
// Reactive obligations atom for `<lf-dial>` over `Source`
// ---------------------------------------------------------------------------














const obligationsKeyCache = new WeakMap


 ();

function dialObligationsKeyFor(props                   )                     {
  const children = props.children ?? EMPTY_CHILDREN;
  const id = props.id ?? props.attrs?.id ?? "";
  const scope = props.scope ?? "";
  const sig = `${id}\0${scope}`;
  let bySig = obligationsKeyCache.get(children);
  if (!bySig) {
    bySig = new Map();
    obligationsKeyCache.set(children, bySig);
  }
  let key = bySig.get(sig);
  if (!key) {
    key = Equal.byReferenceUnsafe({ id, scope, children });
    bySig.set(sig, key);
  }
  return key;
}

function collectAskingKeys(
  get                 ,
  nodes                       ,
)           {
  const found           = [];
  const visit = (list                       ) => {
    for (const child of list) {
      if (typeof child === "string") continue;
      if (child.tag === "template" || child.opaque) continue;
      if (child.tag.startsWith("lf-") && readObligations(get, child).asks) {
        found.push(child.attrs.id || child.key);
        continue;
      }
      visit(child.children);
    }
  };
  visit(nodes);
  return found;
}

export const DialObligations = UiAtom.family(
  (key                    ) =>
    Atom.make((get)                       => {
      const page = readObligations(get);
      const selfSource = key.id
        ? (sourceById(get, key.id, key.scope || undefined)                             )
        : undefined;
      const regional = selfSource ? readObligations(get, selfSource) : null;
      const phase = regional?.phase ?? page.phase;
      if (phase === "ready") {
        const unanswered = regional ? regional.unanswered : [];
        const openAwaitingIds = unanswered
          .map((item) => {
            const src = item.source;
            if (src.kind === "widget") return src.id;
            if ("subject" in src && "id" in src.subject) return src.subject.id;
            return "";
          })
          .filter(Boolean);
        return {
          phase,
          signature: unanswered.map((item) => item.id).join("\0"),
          openAwaitingIds,
          openAwaitingKeys: openAwaitingIds,
        };
      }
      const asks = regional ? regional.asks : false;
      const openAwaitingKeys = asks ? collectAskingKeys(get, key.children) : [];
      return {
        phase,
        signature: phase,
        openAwaitingIds: [],
        openAwaitingKeys,
      };
    }),
  { name: "Dial.obligations" },
);

// ---------------------------------------------------------------------------
// Pure Source Skim Planner (mirrors `Reading` exactly without DOM mutation)
// ---------------------------------------------------------------------------

const sourceHasClass = (node               , name        )          => {
  const cls = node.attrs.class;
  return Boolean(cls && cls.split(/\s+/).includes(name));
};

const isSourceStands = (node               )          =>
  node.tag === "script" ||
  node.tag === "style" ||
  node.tag === "template" ||
  Object.hasOwn(node.attrs, "data-lf-gen");

const isSourceLeaf = (node               )          => node.tag.startsWith("lf-");

const isSourceHeading = (node               )          =>
  SOURCE_RANKED.has(node.tag) || node.tag === "hgroup";

const sourceRank = (node               )         => {
  if (SOURCE_RANKED.has(node.tag)) return Number(node.tag[1]);
  if (node.tag === "hgroup") {
    for (const child of node.children) {
      if (typeof child !== "string" && SOURCE_RANKED.has(child.tag))
        return Number(child.tag[1]);
    }
  }
  return 7;
};

const isSourceClosedDetails = (node               )          =>
  node.tag === "details" && !Object.hasOwn(node.attrs, "open");

const isSourcePhrasing = (node               )          =>
  phrasing({ localName: node.tag }           );

const isSourceLine = (node               )          => {
  for (const child of node.children) {
    if (typeof child === "string" && /\S/.test(child)) return true;
  }
  const elements = node.children.filter(
    (child)                         =>
      typeof child !== "string" && !isSourceStands(child),
  );
  return elements.length > 0 && elements.every(isSourcePhrasing);
};

const sourceEnters = (node               )          =>
  !isSourceLeaf(node) &&
  !SOURCE_WHOLE.has(node.tag) &&
  (node.marks?.["data-lf-reading-role"] ?? node.attrs["data-lf-reading-role"]) !==
    "group" &&
  !isSourceLine(node);

const outermostSourceHeadingNames = (blocks                          )           => {
  const names           = [];
  let top = 7;
  const visit = (node               ) => {
    if (SOURCE_RANKED.has(node.tag)) {
      const r = Number(node.tag[1]);
      if (r <= top) {
        top = r;
        const text = labelWords(sourceText(node));
        if (text) names.push(text);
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










const gapPrefixOf = (dialId        ) => `${encodeURIComponent(dialId)}:`;

function planSkim(
  children                       ,
  awaitingKeys                     ,
  dialId        ,
)                                                                       {
  const parentOf = new Map                                     ();
  const openSummary = new Set               ();
  const summarizes = new Set               ();
  const preorderOpen                  = [];
  const endIndex = new Map                       ();

  const isAwaiting = (node               ) =>
    awaitingKeys.has(node.attrs.id ?? "") || awaitingKeys.has(node.key);

  const isSummaryOwn = (node               ) =>
    sourceHasClass(node, "lf-lede") || sourceHasClass(node, "gist") || isAwaiting(node);

  const markAncestors = (node               , target                    ) => {
    for (let at = parentOf.get(node) ?? null; at; at = parentOf.get(at) ?? null) {
      if (isSourceClosedDetails(at)) break;
      target.add(at);
    }
  };

  const walkOpen = (
    nodes                       ,
    parent                      ,
    insideClosed         ,
  ) => {
    for (const child of nodes) {
      if (typeof child === "string") continue;
      parentOf.set(child, parent);
      if (isSourceStands(child)) continue;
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

  const heads = new Set               ();
  const holds = new Set               (summarizes);

  for (let i = 0; i < preorderOpen.length; i++) {
    const node = preorderOpen[i] ;
    if (!isSourceHeading(node)) continue;
    const own = sourceRank(node);
    const startAfter = endIndex.get(node) ?? i + 1;
    let foundSummary = false;
    for (let j = startAfter; j < preorderOpen.length; j++) {
      const candidate = preorderOpen[j] ;
      if (openSummary.has(candidate)) {
        foundSummary = true;
        break;
      }
      if (SOURCE_RANKED.has(candidate.tag) && sourceRank(candidate) <= own) {
        break;
      }
    }
    if (foundSummary) {
      heads.add(node);
      markAncestors(node, holds);
    }
  }

  const kept = (node               )          =>
    openSummary.has(node) ||
    (isSourceHeading(node) && heads.has(node)) ||
    (!sourceEnters(node) && summarizes.has(node));

  const blocks                  = [];
  const collectBlocks = (nodes                       ) => {
    for (const child of nodes) {
      if (typeof child === "string") continue;
      if (isSourceStands(child)) continue;
      if (Object.hasOwn(child.attrs, "hidden")) continue;
      if (!kept(child) && sourceEnters(child) && holds.has(child)) {
        collectBlocks(child.children);
      } else {
        blocks.push(child);
      }
    }
  };
  collectBlocks(children);

  const prefix = gapPrefixOf(dialId);
  const runs                  = [];
  let current                                                           = {
    after: null,
    blocks: [],
  };
  const flush = () => {
    if (!current.blocks.length) return;
    const firstBox = parentOf.get(current.blocks[0] ) ?? null;
    const lastInFirstBox =
      current.blocks.findLast((b) => (parentOf.get(b) ?? null) === firstBox) ??
      current.blocks[0] ;
    runs.push({
      token: `${prefix}${runs.length}`,
      after: current.after,
      firstBox,
      lastInFirstBox,
      blocks: current.blocks,
      previewItems: outermostSourceHeadingNames(current.blocks),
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

  return { blocks, runs };
}

function collectClosedDetails(
  nodes                       ,
  out                    ,
  ancestors                    ,
  stack                 ,
) {
  for (const child of nodes) {
    if (typeof child === "string") continue;
    if (isSourceStands(child) || child.opaque) continue;
    if (isSourceClosedDetails(child)) {
      out.add(child);
      for (const and of stack) ancestors.add(and);
    }
    stack.push(child);
    collectClosedDetails(child.children, out, ancestors, stack);
    stack.pop();
  }
}

// ---------------------------------------------------------------------------
// DOM Reading (measure reading times & preview targets inside `<lf-dial>`)
// ---------------------------------------------------------------------------

function openAwaitingDom(host             , scope         )                       {
  const obligations = readObligations(readAtom, host);
  if (obligations.phase === "ready") {
    const open = new Set         ();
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
           host             ;
           scope         ;
           #openAwaiting                      ;
           #awaitingHolders                      ;

  constructor(host             , scope         ) {
    this.host = host;
    this.scope = scope;
    this.#openAwaiting = openAwaitingDom(host, scope);
    const holders = new Set         ();
    for (const node of this.#openAwaiting) {
      for (let at = node.parentElement; at && at !== scope; at = at.parentElement) {
        if (this.#closed(at)) break;
        holders.add(at);
      }
    }
    this.#awaitingHolders = holders;
  }

  #wordsIn(block         , all         ) {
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
    const sized          = [];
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
    const total = (depth       ) =>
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

  #closed(node         ) {
    return (
      node instanceof HTMLDetailsElement && (!node.open || node.hasAttribute(OPENED))
    );
  }
  #picturesIn(block         , all         ) {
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
  #isSummary(node         ) {
    return node.matches(SUMMARY) || this.#openAwaiting.has(node);
  }
  #kept(child         ) {
    return (
      child === this.host ||
      this.#isSummary(child) ||
      (child.matches(HEADING) && this.#heads(child)) ||
      (!this.#enters(child) && this.#summarizes(child))
    );
  }
  #enters(child         ) {
    return (
      !isLeafTag(child) &&
      !child.matches(WHOLE) &&
      child.getAttribute("data-lf-reading-role") !== "group" &&
      !isLine(child)
    );
  }
  #open(node         , child         ) {
    if (this.#closed(child)) return false;
    for (let at = node.parentElement; at && at !== child; at = at.parentElement)
      if (this.#closed(at)) return false;
    return true;
  }
  #summarizes(child         ) {
    return (
      this.#awaitingHolders.has(child) ||
      [...child.querySelectorAll(SUMMARY)].some((node) => this.#open(node, child))
    );
  }
  #holds(child         ) {
    return (
      this.#summarizes(child) ||
      [...child.querySelectorAll(HEADING)].some(
        (heading) => this.#open(heading, child) && this.#heads(heading),
      )
    );
  }
  #heads(heading         ) {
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
    while (!walker.nextSibling()) if (!walker.parentNode()) return false;
    let node              = walker.currentNode;
    for (; node; node = walker.nextNode()) {
      if (!(node instanceof Element)) continue;
      if (this.#isSummary(node)) return true;
      if (node.matches(RANKED) && rank(node) <= own) return false;
    }
    return false;
  }

  *blocks(container         )                     {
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

  runs(blocks                    ) {
    const runs            = [];
    let run          = { after: null, blocks: [] };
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

// ---------------------------------------------------------------------------
// Reading-place hold & FLIP glide across declarative depth / gap transitions
// ---------------------------------------------------------------------------

function positions(blocks                    ) {
  const { top, bottom } = shownWindow();
  const span = bottom - top;
  const at = new Map                 ();
  for (const block of blocks) {
    if (at.size >= MOVING) break;
    if (!shown(block)) continue;
    const box = block.getBoundingClientRect();
    if (box.bottom > top - span && box.top < bottom + span) at.set(block, box.top);
  }
  return at;
}

function glide(blocks                    , before                      ) {
  const duration = motionTime("--lf-motion-fold");
  const window = shownWindow();
  for (const [node, top] of positions(blocks)) {
    const box = node.getBoundingClientRect();
    if (box.bottom < window.top || box.top > window.bottom) continue;
    const was = before.get(node);
    if (was === undefined) motion(node, [{ opacity: 0 }, { opacity: 1 }], duration);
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







const pendingTransitions = new WeakMap                                ();

const RootRef = Html.ref("Dial.root", "div");
const BarRef = Html.ref("Dial.bar", "div");
const ContentRef = Html.ref("Dial.content", "div");
const DepthRadioRef = Html.ref("Dial.depth-radio", "button");

const dialOf = (node         ) => {
  const host = node.closest             ("lf-dial") ;
  const content =
    host.querySelector             (":scope > [data-lf-seat] .lf-dial-content") ?? host;
  const bar =
    host.querySelector             (":scope > [data-lf-seat] .lf-dial-bar") ?? host;
  return { host, bar, scope: content };
};

const findDial = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  const root = Option.getOrNull(yield* refs.lookup(RootRef));
  return root && dialOf(root);
});

const gapMarkers = (host             , scope         ) => [
  ...scope.querySelectorAll(
    `${MORE}[${FOLDED}^="${CSS.escape(gapPrefixOf(host.id))}"]`,
  ),
];

function previewTargets(host             , scope         , runs                    ) {
  return {
    folds: runs.flatMap(({ blocks }) => blocks),
    details: [...scope.querySelectorAll("details")].filter(
      (node) => !node.closest(STANDS),
    ),
    gaps: gapMarkers(host, scope),
  };
}

function previewMarks(
  host             ,
  { folds, details, gaps }                                   ,
  depth       ,
  pointed              ,
  partial         ,
) {
  const marks = new Map                 ();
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

// ---------------------------------------------------------------------------
// Messages & Commands
// ---------------------------------------------------------------------------

const Column = Schema.Struct({ left: Schema.Number, width: Schema.Number });
const Preview = Schema.Struct({
  serial: Schema.Number,
  depth: Depth,
  columns: Schema.Array(Column),
});

const DialMessage = UiSchema.TaggedEnum({
  Revised: {},
  ObligationsChanged: {},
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
const Message = DialMessage;


const ReadPage = Command.make("MeasureDialPage", {}, () =>
  Effect.gen(function* () {
    const dial = yield* findDial;
    if (!dial) return Component.noop;
    return Message.Measured({ sizes: new Reading(dial.host, dial.scope).measure() });
  }),
);

const AimPreview = Command.make(
  "AimDialPreview",
  { args: { depth: Schema.NullOr(Depth) } },
  ({ depth }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const radio = depth
        ? Option.getOrNull(yield* refs.lookup(DepthRadioRef.at(depth)))
        : null;
      const bar = Option.getOrNull(yield* refs.lookup(BarRef));
      const target = radio ?? bar;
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

// Captures pre-turn block positions and reading place before Effect UI commits the
// declarative depth change; `DialPage` finishes `hold()` + `glide()` right after commit.
const PrepareTurn = Command.make(
  "PrepareDialTurn",
  { args: { depth: Depth } },
  ({ depth }) =>
    Effect.gen(function* () {
      const dial = yield* findDial;
      if (!dial) return Message.Turned({ depth });
      const { host, scope } = dial;
      const read = new Reading(host, scope);
      const blocks = [...read.blocks(scope)];
      const before = positions(blocks);
      const runs = read.runs(blocks);
      const standIns = new Map                  ();
      for (const run of runs)
        for (const block of run.blocks) standIns.set(block, run.after ?? host);
      for (const marker of gapMarkers(host, scope)) {
        const block = marker.previousElementSibling;
        const substitute = block && standIns.get(block);
        if (substitute) standIns.set(marker, substitute);
      }
      const hold = holdPlace(host, (node) => {
        const folded = node.closest(`[${FOLDED}]`);
        return folded && standIns.get(folded);
      });
      pendingTransitions.set(host, { hold, blocks, before });
      return Message.Turned({ depth });
    }),
);

// Captures pre-open block positions and the gap's first block before Effect UI reveals it.
const PrepareGapOpen = Command.make(
  "PrepareDialGapOpen",
  { args: { gap: Schema.String } },
  ({ gap }) =>
    Effect.gen(function* () {
      const dial = yield* findDial;
      if (!dial) return Message.GapOpened({ gap });
      const { host, scope } = dial;
      const blocks = [...new Reading(host, scope).blocks(scope)];
      const before = positions(blocks);
      const first = [
        ...scope.querySelectorAll(`[${FOLDED}="${CSS.escape(gap)}"]`),
      ].find((node) => !node.matches(MORE));
      pendingTransitions.set(host, { blocks, before, focusFirst: first });
      return Message.GapOpened({ gap });
    }),
);

const isDepth = Schema.is(Depth);

const ended = Schema.is(
  Schema.Struct({ declared: Schema.Struct({ serial: Schema.Number }) }),
);

// ---------------------------------------------------------------------------
// Mount: post-commit FLIP glide, preview geometry, ghost marks
// ---------------------------------------------------------------------------

const DialPage = Mount.makeStream(
  "PresentDialPage",
  {
    args: {
      depth: Depth,
      pointed: Schema.NullOr(Depth),
      partial: Schema.Boolean,
      turnSeq: Schema.Number,
      revision: Schema.Number,
      obligations: Schema.String,
    },
  },
  (root             , _first, changes) =>
    Stream.callback                           ((queue) =>
      Effect.gen(function* () {
        const { host, bar } = dialOf(root);
        const refs = yield* Renderer.Refs;
        const radios                               = [];
        for (const depth of DEPTHS) {
          const radio = Option.getOrNull(yield* refs.lookup(DepthRadioRef.at(depth)));
          if (radio) radios.push([depth, radio]);
        }
        if (!radios.length) return;
        const controller = new AbortController();
        const { signal } = controller;
        const listen = (at             , event        , callback               ) =>
          at.addEventListener(event, callback, { signal });
        const send = (message     ) => Queue.offerUnsafe(queue, message);
        const later = (message     ) =>
          nextRender(() => {
            if (!signal.aborted) send(message);
          });
        let nextSerial = 0;
        const read = (depth       ) => {
          const serial = ++nextSerial;
          const from = bar.getBoundingClientRect().left;
          const columns = radios.map(([, radio]) => {
            const box = radio.getBoundingClientRect();
            return { left: box.left - from, width: box.width };
          });
          send(Message.PreviewRead({ preview: { serial, depth, columns } }));
          return { name: PREVIEWS[depth], at: bar, serial };
        };
        for (const [depth, radio] of radios) radio.lfPreview = () => read(depth);
        // Find-in-page, a fragment or travel to a comment opening one folded block
        // opens the whole gap holding it.
        listen(root, "beforematch", (event) => {
          const fold =
            event.target instanceof Element
              ? event.target.closest(`[${FOLDED}]`)
              : null;
          const gap = fold?.getAttribute(FOLDED);
          if (gap) send(Message.GapFound({ gap }));
        });
        for (const target of [bar, ...radios.map(([, radio]) => radio)])
          listen(target, "lf-preview-ended", (event) => {
            if (event instanceof CustomEvent && ended(event.detail))
              later(Message.PreviewEnded({ serial: event.detail.declared.serial }));
          });

        // A pointer click on the bar may aim again when it lifts. A touch tap leaves no aim.
        const stopPress = onPress((down, path) => {
          if (!path.includes(bar) || !plainPress(down) || down.pointerType === "touch")
            return;
          send(Message.Pressed());
          return () => () => later(Message.Released());
        });
        signal.addEventListener("abort", stopPress);

        const writeGhosts = keepsOnEach(GHOST);
        let previous                           ;
        let targets                                               ;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            controller.abort();
            delete bar.lfPreview;
            writeGhosts(new Map());
            pendingTransitions.delete(host);
          }),
        );
        yield* Effect.forkScoped(
          Stream.runForEach(changes, (args) =>
            Effect.sync(() => {
              const { scope } = dialOf(root);
              const { depth, pointed, partial, turnSeq, revision, obligations } = args;

              // Complete any pending reading-place hold & FLIP glide now that Effect UI
              // has committed the new depth or gap visibility to DOM.
              if (turnSeq !== previous?.turnSeq) {
                const pending = pendingTransitions.get(host);
                if (pending) {
                  pendingTransitions.delete(host);
                  pending.hold?.();
                  if (pending.focusFirst instanceof HTMLElement) {
                    focusDestination(pending.focusFirst, "return");
                  }
                  glide(pending.blocks, pending.before);
                }
              }

              const needsRebuild =
                previous === undefined ||
                revision !== previous.revision ||
                obligations !== previous.obligations;
              if (needsRebuild) {
                const read = new Reading(host, scope);
                const runs = read.runs([...read.blocks(scope)]);
                targets = previewTargets(host, scope, runs);
              } else if (
                targets &&
                (depth !== previous?.depth ||
                  partial !== previous?.partial ||
                  turnSeq !== previous?.turnSeq)
              ) {
                targets.gaps = gapMarkers(host, scope);
              }

              if (pointed !== previous?.pointed) {
                bar.lfPreview = () => (pointed ? read(pointed) : false);
              }
              if (targets) {
                writeGhosts(previewMarks(host, targets, depth, pointed, partial));
              }
              previous = args;
            }),
          ),
        );
      }),
    ),
);

// ---------------------------------------------------------------------------
// View helpers
// ---------------------------------------------------------------------------

const plainClick = ({ button, alt, ctrl, meta, shift }                     ) =>
  button === 0 && !alt && !ctrl && !meta && !shift;
const reaim = (press                     ) =>
  plainClick(press) ? Message.Reaimed() : undefined;

const emptyColumn = { left: 0, width: 0 };
const sizeHang = (
  h             ,
  sizes       ,
  depth       ,
  preview                     ,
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

const drawGapMarker = (h             , run               ) => {
  const previewFn = () =>
    run.previewItems.length
      ? {
          list: {
            items: [...run.previewItems],
            more: (count        ) => `and ${count} more`,
          },
        }
      : null;
  return h.div
    .key(`gap:${run.token}`)
    .attrs(offerAttributes("div", "lf-dial-more"))
    .attr(FOLDED, run.token)
    .children(
      actionPress(h, "symbol", "lf-dial-unfold", "Show the rest", { action: "more" })
        .prop("lfPreview", previewFn)
        .on("click", () => Message.GapPressed({ gap: run.token })),
    );
};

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
    sizes: Schema.NullOr(SizesRead),
    openGaps: Schema.Array(Schema.String),
    // Snapshotted open-awaiting widget ids when Skim was settled, so answering a
    // question while already at Skim keeps it visible until the reader turns the dial.
    skimAwaiting: Schema.NullOr(Schema.Array(Schema.String)),
    settledReady: Schema.Boolean,
    turnSeq: Schema.Number,
    revision: Schema.Number,
    preview: Schema.NullOr(Preview),
    pressing: Schema.Boolean,
    ending: Schema.Boolean,
  }),
  message: Message,
  reads: {
    obligations: {
      owner: DialObligations,
      select: (_model, props) => dialObligationsKeyFor(props),
      onChange: () => Message.ObligationsChanged(),
    },
  },
}).make({
  init: ($) =>
    $.set({
      depth: isDepth($.props.kept?.depth) ? $.props.kept.depth : "read",
      sizes: null,
      openGaps: [],
      skimAwaiting: null,
      settledReady: false,
      turnSeq: 0,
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
      $.evolve({
        openGaps: [],
        skimAwaiting: null,
        settledReady: $.reads.obligations.phase === "ready",
        revision: $.model.revision + 1,
      }).run(ReadPage.make()),
    ObligationsChanged: ($) => {
      const obs = $.reads.obligations;
      const nowReady = obs.phase === "ready";
      // When the first server reading arrives on a page restored at Skim, settle folds
      // against the now-known open obligations; later answers while at Skim keep their
      // snapshotted awaiting set until the reader turns the dial again.
      if (!$.model.settledReady && nowReady) {
        return $.evolve({
          settledReady: true,
          skimAwaiting: $.model.depth === "skim" ? [...obs.openAwaitingKeys] : null,
          openGaps: [],
        }).run(ReadPage.make());
      }
      return $.run(ReadPage.make());
    },
    Measured: ($, { sizes }) => {
      const obs = $.reads.obligations;
      const nowReady = obs.phase === "ready";
      if (!$.model.settledReady && nowReady) {
        return $.evolve({
          sizes,
          settledReady: true,
          ...($.model.depth === "skim" && $.model.skimAwaiting === null
            ? { skimAwaiting: [...obs.openAwaitingKeys] }
            : {}),
        });
      }
      return $.evolve({ sizes });
    },
    Chosen: ($, { depth }) => {
      if (depth === $.model.depth && $.model.openGaps.length === 0)
        return $.model.preview ? $.run(AimPreview.make({ depth })) : $;
      return $.run(PrepareTurn.make({ depth }));
    },
    Turned: ($, { depth }) => {
      const obs = $.reads.obligations;
      const id = $.props.id ?? $.props.attrs?.id ?? "";
      const next = $.evolve({
        depth,
        openGaps: [],
        skimAwaiting: depth === "skim" ? [...obs.openAwaitingKeys] : null,
        settledReady: obs.phase === "ready",
        turnSeq: $.model.turnSeq + 1,
      });
      const commands = [
        ...(id
          ? [
              Kept.set(
                { tag: "lf-dial", id, name: "depth", scope: $.props.scope },
                depth,
              ),
            ]
          : []),
        ...($.model.preview ? [AimPreview.make({ depth })] : []),
      ];
      return commands.length ? next.run(...commands) : next;
    },
    Reaimed: ($) => ($.model.preview ? $.run(AimPreview.make({ depth: null })) : $),
    GapPressed: ($, { gap }) => $.run(PrepareGapOpen.make({ gap })),
    GapFound: ($, { gap }) =>
      $.model.openGaps.includes(gap)
        ? $
        : $.evolve({
            openGaps: [...$.model.openGaps, gap],
            turnSeq: $.model.turnSeq + 1,
          }),
    GapOpened: ($, { gap }) =>
      $.model.openGaps.includes(gap)
        ? $
        : $.evolve({
            openGaps: [...$.model.openGaps, gap],
            turnSeq: $.model.turnSeq + 1,
          }),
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
  view: (h, model) => {
    const { depth, sizes, openGaps, skimAwaiting, turnSeq, revision, preview } = model;
    const dialId = h.props.id ?? h.props.attrs?.id ?? "";
    const children = h.props.children ?? EMPTY_CHILDREN;
    const obs = h.reads.obligations;
    const partial = openGaps.length > 0;

    // Build declarative overrides for governed authored children.
    const foldedTokenByNode = new Map                       ();
    const markerAfterNode = new Map                              ();
    const openDetailsNodes = new Set               ();
    const dirtyAncestors = new Set               ();

    if (depth === "skim" && children.length) {
      const awaitingKeys = new Set(skimAwaiting ?? obs.openAwaitingKeys);
      const { runs } = planSkim(children, awaitingKeys, dialId);
      const openSet = new Set(openGaps);

      // Track parent map for dirtyAncestors propagation.
      const parentOf = new Map                                     ();
      const indexParents = (
        nodes                       ,
        parent                      ,
      ) => {
        for (const n of nodes) {
          if (typeof n === "string") continue;
          parentOf.set(n, parent);
          if (n.tag !== "template" && !n.opaque) indexParents(n.children, n);
        }
      };
      indexParents(children, null);
      const markDirty = (node               ) => {
        for (let at = parentOf.get(node) ?? null; at; at = parentOf.get(at) ?? null)
          dirtyAncestors.add(at);
      };

      for (const run of runs) {
        if (openSet.has(run.token)) continue;
        for (const block of run.blocks) {
          foldedTokenByNode.set(block, run.token);
          markDirty(block);
        }
        markerAfterNode.set(run.lastInFirstBox, run);
        markDirty(run.lastInFirstBox);
      }
    } else if (depth === "all" && children.length) {
      collectClosedDetails(children, openDetailsNodes, dirtyAncestors, []);
    }


    const drawGoverned = (nodes                       )                  => {
      const out                  = [];
      for (const child of nodes) {
        if (typeof child === "string") {
          out.push(child);
          continue;
        }
        const token = foldedTokenByNode.get(child);
        const openDetail = openDetailsNodes.has(child);
        const hasNested = dirtyAncestors.has(child);
        if (token === undefined && !openDetail && !hasNested) {
          out.push(drawSource(h, child));
        } else {
          const attrs                                     = {};
          if (token !== undefined) {
            attrs[FOLDED] = token;
            attrs.hidden = "until-found";
          }
          if (openDetail) {
            attrs.open = "";
            attrs[OPENED] = dialId;
          }
          out.push(
            drawSource(h, child, {
              ...(Object.keys(attrs).length > 0 && { attrs }),
              ...(hasNested && { children: drawGoverned(child.children) }),
            }),
          );
        }
        const markerRun = markerAfterNode.get(child);
        if (markerRun) out.push(drawGapMarker(h, markerRun));
      }
      return out;
    };

    const bar = h.div
      .ref(BarRef)
      .class("lf-dial-bar")
      .attr("data-lf-gen", "1")
      .attr("data-lf-root-header", "")
      .children(
        radioGroup(h, {
          className: "lf-dial-depths",
          label: "How much to show",
          items: DEPTHS,
          optionClass: "lf-dial-depth",
          value: (name) => name,
          checked: (name) => name === depth,
          onPick: (name) => Message.Chosen({ depth: name }),
          root: (group) => group.on("click", reaim),
          render: (button, name, { checked }) =>
            button
              .ref(DepthRadioRef.at(name))
              .attr(PARTIAL, checked && partial ? "" : undefined)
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
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .on("click", reaim)
          .children(preview && sizes ? sizeHang(h, sizes, depth, preview) : null),
      );

    const content = h.div
      .ref(ContentRef)
      .class("lf-dial-content")
      .attr("data-lf-authored", "")
      .attr("data-lf-flow", "")
      .style({ display: "contents" })
      .children(drawGoverned(children));

    return h.div
      .ref(RootRef)
      .class("lf-dial-root")
      .attr("data-lf-flow", "")
      .style({ display: "contents" })
      .onMount(
        DialPage({
          depth,
          pointed: preview?.depth ?? null,
          partial,
          turnSeq,
          revision,
          obligations: obs.signature,
        }),
      )
      .children(bar, content);
  },
});

export { Dial, Reading };
