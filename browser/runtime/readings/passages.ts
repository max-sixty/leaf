/* The page's one DOM reading and quote resolver.

   Passages use one representation: ordered segments `{node, start, end}` over composed
   text. `textNodesUnder` produces the segments, and quote capture, quote resolution,
   reading position, element labels, and version-comparison readings all use them. Never
   introduce another text walk for one of those jobs: the page's words are `pageText()`
   (its `segments`, and its blocks `pageRuns()`), the part of them under one element is
   `pageText(el)`, and one element's own words are `elementReading(get, el, "says" |
   "wrote" | "named")`. Each segment also
   carries the `block` its words read in, their typographic `textBlock`, and the
   generated element (`gen`) they stand in, which the walk knew on its way down. A datum
   starts a reading block without inserting whitespace into inline text; a cut segment
   keeps these facts.

   The readings are intentionally different:

   - `says` is what the rendered page tells the user. It includes module-generated
     words declared as part of the page, and leaves out an authored popover's words,
     which stand apart until shown (`POPOVER`). A behavior module reads
     authored or user-facing words with `says`, never raw `textContent`.
   - `wrote` is what the author placed in the revision. It excludes generated runtime
     and widget words and is appropriate for version comparison.
   - `named` is `wrote` less a popover's words and a tag chip's (`.lf-tag`): the words
     that name an element, as a heading names its section.

   Both are bounded by the root they are handed. `.lf-ui` says the runtime built a node
   rather than the author, and a reading rooted at the document takes that straight.
   Rooted at an element it is a different sentence, and the difference is the whole of
   what a widget in a message needs: such a widget stands inside the floating panel, so
   the panel is `.lf-ui` over every word it says, and an unbounded reading has it saying
   nothing at all. Chrome above the root is not the root's apparatus; chrome inside it
   still is. A page-rooted walk does not move.

   Keep them as named readings. A boolean passed to one ambiguous reader makes callers
   choose semantics at each call site.

   The page's words are one walk (`PageWalk`), which a scoped Layer of the document's
   core services builds once per document and closes with it. It keeps the page's
   reading, the frame's walk with a mark where each part stands, where prose stands
   (`pageText()`), and what readings make of it as first asked: the runs of its blocks
   (`pageRuns`), the outline (`documentOutline`) with the walks of the parts the outline
   was asked about and the roots of its parts (`readingParts`), until it hears a change to
   what they are read from. A reading of one element, a part's included
   (`pageText(part)`, `elementReading`), walks that element as it is asked. The document reports its own changes, so anything else the reading is built
   out of has to say so here: `watchPassageRoot` for a declared shadow stage the walk
   crosses into, and the registry's layer identity and the settlements, which the walk asks
   for as it drains (`drainReading`). A mounted widget fences by its declaration
   (`opaque`), and the drawing that mounts it is a change to the document. A new input
   with no door is a reading that goes stale silently — the mark lands on the words the
   page used to say. The reverse holds too: a change lands where the walk reads or it is
   no change to the reading, by the walk's own rules (`contextAt`), so the runtime
   repainting its chrome does not cost the page a walk. A message's body is a document
   of its own (`authoredScope`), read as it is asked.

   Native editing hosts and readonly islands inside them are passage cells. Context
   outside a field never borrows its mutable value; an actual native selection inside
   remains readable. File and browser readings share these ownership fences.
   Native textarea children initialize its value; they are never visible document
   words or surrounding quote context, before or after that value is edited.

   The walk carries its context down (`enter`): each element states once whether it
   starts chrome, silence, generated words, a block or a passage cell, rather than each
   text node climbing to ask. `pageText` indexes back from its string by segment
   (`rawStart`), and `pointAt` (readings/segment-text.js) is the one way from a position
   in `raw` to a node and offset.

   `GENERATED` (base/ui-marks.js) marks words that are not authored.
   `data-lf-said` is nearer than `.lf-ui` and declares that a label inside
   chrome-looking structure is still one of the page's words. This lets a tab label or
   draft heading remain quotable while runtime controls stay outside the passage.
   A module writes the said marker on its words; `offerAttributes` writes the control
   marker.
   They are independent facts and neither clears the other.

   A label copied off another element on the page is a route to those words rather
   than a second place the page says them. Say it once: a contents link, a roster row
   naming a worker, any generated index entry stays chrome, and the passage lives where
   the page speaks it. Two copies of one label carry the same text and, being fenced,
   the same empty context, so neither can be told from the other and a drag across
   either detaches. (`data-lf-echo` is what such a route declares; base/ui-marks.js
   says how.)

   Use `inChrome` when the question is whether an element belongs to the runtime's
   document layer. Use `.lf-ui` when the question is whether words or styling are
   runtime apparatus. Use `data-lf-offer` when the question is whether something is an
   injected control. These markers are not interchangeable; `pageWords` excludes
   runtime-owned surfaces and widget apparatus, and its comment says which hole
   each half alone leaves.

   A quote's copies are found in the reading's letters (`spell`, `scan` in
   readings/quote-search.js), kept with the reading: a few quotes by the platform's
   string search, many by one automaton over every quote's spelling, in time with the
   page however long or many the quotes, so the stored quote is never truncated: it is
   the passage the user selected. The copies of the quotes anchor placement keeps are
   carried from one reading to the next through the span the two differ in (`carry` in
   readings/quote-search.js), so a change to the page is searched only around it. An
   anchor asked of a reading again has the answer it had (`findQuote`).

   Sibling modules under `readings/` own the pure sub-engines over these segments and
   readings: `segment-text.js` normalizes segments into prose or lines and maps raw
   coordinates and cached word windows; `quote-search.js` owns letter spelling, the
   Aho–Corasick automaton, incremental carry, and exact-context quote matching;
   `passage-geometry.js` maps segments to DOM Ranges and rendered line boxes; and
   `passage-search.js` owns live user search (`pageMatches`) and display context
   (`contextAround`).

   Shadow trees: only open roots declared through `shadow` join the page reading;
   any other root is opaque, and its host reads by its light children (`walk`).
   `shadowRootsIn` (dom/shadow.js) finds the declared ones. `textNodesUnder` crosses those roots,
   `pageRange` hands the ones a selection's ends stand in to `getComposedRanges`, and `upFrom`, `under` (lib/shadow-tree.js),
   and `closestAcross` cross back to the host.

   Identity crosses the same boundary. `elementById` searches the document and declared
   open roots. `pageQueryAll` clears or queries marks everywhere the runtime may write.
   `focused` (dom/focus.js) descends through retargeted `document.activeElement`
   until it finds the actual control.

   Hit testing asks two different questions. `elementFromPointAcross` and the marks'
   hit test (annotations/comment-marks.js, `markHit`) may descend into a declared shadow
   root when the exact marked text matters.
   `aimedTarget` (annotations/composing/aim.js) may keep document retargeting when the host is the
   addressable element. Choose the reading by the question, not by convenience.

   The page's widget inventory remains the document's declared inventory. Do not
   silently discover nested widget families inside shadow roots as new top-level
   content. */

import { Atom, Context, Effect, Layer, PubSub, Stream } from "/vendor/effect-ui.js";
import {
  alongClimb,
  closestAcross,
  composedParentNode,
  eachRenderedElement,
  isElement,
  isHTML,
  isNode,
  isShadowRoot,
  isText,
  renderedParent,
  shadowHost,
  skipper,
  treesUnder,
  under,
  upFrom,
} from "../lib/shadow-tree.js";
import {
  AUTHORED,
  drawnFrom,
  frameOf,
  GENERATED,
  generatedNode,
  generatedOver,
  isWidgetHost,
  MESSAGE_BODY,
  SAID,
  UI_MARKS,
  inUi,
  uiInside,
} from "../base/ui-marks.js";
import { authoredHolder, drawingWidget } from "../base/widget-roots.js";
import {
  eventInvalidation,
  followKeys,
  weakFamily,
  invalidateKeys,
  readAtom,
  type AtomRead,
} from "../base/state-atom.js";
import { LAYOUT } from "../lib/widget-events.js";
import { afterScript } from "../base/rendering.js";
import { objectIds } from "../base/ids.js";
import { liveStages, stageOf } from "../dom/arrivals.js";
import {
  declaredIn,
  declaredRoot,
  refuseShadowRoot,
  queryAllUnder,
} from "../dom/shadow.js";
import { emptied, registry, settlementIn, upgrades } from "../state/registry.js";
import { PAGE_PAINT_ATTRIBUTE, pageUpgraded } from "../base/page-paint.js";
import { ServerClient } from "../transport/server-client.js";
import { getService } from "../base/document-context.js";
import { readApplication, selectPart } from "../state/semantic-state.js";
import {
  CLOSING,
  CONTEXT,
  OPENING,
  PHRASING,
  TEXT_BLOCK,
} from "../state/kernel-facts.js";
import {
  EDGE,
  cut,
  firstPassing,
  linesFrom,
  neighbourhood,
  readSegments,
  shownApart,
  spacedFrom,
  spanOf,
} from "./segment-text.js";
import {
  INLINE_TAGS,
  SKIP_TAGS,
  inlineElement,
  inlineText,
  normalizeInline,
  safeInlineAttrs,
  type Inline,
  type InlineNode,
} from "../lib/inline.js";
import { hasFormulaClass, isFormula } from "../lib/formulas.js";
import {
  createQuoteIndex,
  eachPlace,
  spellingOf,
  type Around,
  type Landing,
} from "./quote-search.js";
import type {
  IndexedRawSegment,
  RawSegment,
  SearchableReading,
  TextUnit,
  Visit,
} from "./segment-text.js";
import type { SourceElement, SourceNode } from "../state/page-source.js";

type CellChain = { el: Element; editing: boolean; up: CellChain | null };
type ReadingContext = {
  chrome: boolean;
  silenced: boolean;
  markedGen: boolean;
  generated: boolean;
  popover: boolean;
  tag: boolean;
  gen: Element | null;
  host: Element | null;
  block: Element | null;
  textBlock: Element | null;
  words: Element | null;
  island: Element | null;
  cells: CellChain | null;
};
export type Segment = RawSegment & {
  lineBefore?: string;
  whiteSpace?: string;
  cut?: boolean;
};
type IndexedSegment = IndexedRawSegment<Segment>;
export type PageReading = SearchableReading<Segment>;
type Over = { container: Element; heading: Element | null; up: Over | null };
type OutlineReading = {
  outline: readonly Element[];
  at: Map<Element, number>;
  over: Pick<Map<Element, Over | null>, "get">;
  above: Pick<Map<Element, Element | null>, "get" | "has">;
};
type WalkedOutline = OutlineReading & {
  over: Map<Element, Over | null>;
  above: Map<Element, Element | null>;
};
type Reading = keyof typeof READINGS;

type Settlements = ReadonlyMap<string, { tag: string; retires: readonly string[] }>;

// ---------- passages ----------
// A passage is a list of {node, start, end} segments, and everything that reads the
// page's text speaks in them: the search for a quote, the capture of one, the landmark
// a revision change rides on, the version comparison's block keys. One shape means one
// answer to what the page says. A second answer can disagree with the first — what a
// selection rendered as versus what the document holds — so there is no room for one.
//
// Two skip lists, because two jobs genuinely differ, and the difference is the whole
// reason .lf-ui and data-lf-gen are two markers rather than one. Anchoring skips the
// runtime's own words, inline scripts, and the stylesheet a rendered diagram carries
// inside its <svg>: a quote holding text the search skips is a quote nothing can find
// again. The authored reading additionally skips content an upgrade generated, so it
// reads a live block as the block's source does: a version comparison paints a source's
// words onto the live block standing for it (features/version.js), and a module reads its own
// authored words. So generated text the page speaks, such as a widget's label drawn
// from its attribute, is quotable and outside the authored reading.
//
// A decided suggestion's retired slot goes with them. Its markup is still in the
// document — the honoring revision is what finally drops it — but the user has
// removed it, and the live view is the revision plus their decisions. Text nobody can
// see is text nobody can mean: without this a comment made on a passage then accepted
// away kept reading as attached in the panel and jumped nowhere, and a quote from
// elsewhere could match inside the invisible half of a replacement.
//
// Which slots retire is the registry's to say, so this and passages.py's reading of the
// same page follow one declaration: `retired-when` names the decision that removes
// the element, `owners` the wrapper the decision is recorded on. Composition
// stamps that relation, owner by owner, into `$decisions` (Python's
// `registry.contract.stamp_decisions`). Which outcome stands is the application's
// reading of the log and this tab's own gestures, so the readings take it from the
// publisher, as each widget's `Seat` does (host/widget-seat.js,
// `applyRetiredChildren`), and never back from the mark that paint leaves: a mark a
// module wrote where the log decided nothing silences no words.
//
// `settlementsOf` is that reading per holder id: its tag, and the tags its outcome in
// force retires, a fold of the application's reading. Readers follow it through one
// selection, compared by what it holds, so it moves only when a settlement does, and a
// paint that reads a passage's words repaints for a decision rather than for every
// widget's state; the page reading is forgotten exactly when it moves
// (`drainReading`).
function settlementsOf(root: ReturnType<typeof readApplication>) {
  const holders: Map<string, { tag: string; retires: readonly string[] }> = new Map();
  for (const [id, { state }] of root.effective.widgets) {
    const tag = root.document.authored.get(id)?.tag;
    const retires = tag === undefined ? null : settlementIn(tag, state)?.retires;
    if (tag !== undefined && retires?.length) holders.set(id, { tag, retires });
  }
  return holders;
}
const settled = selectPart(settlementsOf);
const settlementsWith = (get: AtomRead): Settlements => get(settled.atom);
/** Follows through `get` what the words the page draws under `node` are read from: the
 * nodes there, which the walk tells it of as it hears them change (`followDrawn`), and
 * the settlements, which take words off the page. Each reader of a drawn element's words
 * that takes `get` reads it (`saysWith`, `named`, `elementReading`), so it follows them
 * as a widget or a script redraws them. A reader of a Source element's words follows the
 * Source it holds and the settlements alone (`named`): what the author's markup settles
 * is read from the Source, and only what a widget or a script draws is read here. */
function followWords(get: AtomRead, node: Node) {
  followDrawn(get, node);
  settlementsWith(get);
}
const decisionHolderOf = (slot: Element): Element | null => {
  const parent = upFrom(slot);
  if (parent?.hasAttribute("data-lf-authored"))
    return drawingWidget(parent) ?? upFrom(parent);
  return parent;
};

// A slot its holder's decision took off the page: a child of the holder (or of its
// `[data-lf-authored]` container, or its shadow root) whose tag the outcome in force
// retires. Only this document's holders are settled; a parsed revision's elements share
// their ids.
function retiredSlot(el: Element, holders?: Settlements) {
  const holder = decisionHolderOf(el);
  if (!holder?.id || el.ownerDocument !== document) return false;
  // Read once by default, as the walk's drain reads it: the page's reading is forgotten
  // when a settlement moves.
  const settlement = (holders ?? settlementsWith(readAtom)).get(holder.id);
  return (
    settlement?.tag === holder.localName && settlement.retires.includes(el.localName)
  );
}

// An element the user's decision took off the page, asked of an element rather
// than of text: a retired slot (or anything inside one), or a decided element the
// retirement emptied — a deletion accepted, an insertion refused — whose every child
// is now a retired slot or the runtime's own chrome, with no text of its own. The
// same declaration the anchor pass skips text by answers both (a declared label
// counts as words still showing), and so an element anchor and a quote cannot
// disagree about what left the page.
//
// The chrome question is bounded at the element, because the answer is about what this
// element has left rather than about where it is standing. A suggestion an agent sent
// in a reply stands inside the panel, which is chrome, so asked the unbounded way its
// surviving half would count as apparatus too: one accepted slot would empty it,
// detaching the anchor a user put on it and taking the mark out from under a thread
// still open, where the same suggestion on the page keeps both.
//
// Asked of no element, it reads the settlements and answers false, so a reader that
// found nothing follows what would let it find something.
export function settledAway(get: AtomRead, el: Element | null | undefined) {
  // A reader outside the walk follows the settlements it answers from.
  const holders = settlementsWith(get);
  if (!el) return false;
  let at: Element | null = el;
  for (; at; at = upFrom(at)) if (retiredSlot(at, holders)) return true;
  // Only an element a settlement names holds retired slots (`retiredSlot`), so asked of
  // any other, as of a page's column, no child is read.
  if (holders.get(el.id)?.tag !== el.localName) return false;
  return emptied(authoredHolder(el).childNodes, (n) => {
    if (isElement(n))
      return retiredSlot(n, holders) ? "retired" : uiInside(n, el) ? "blank" : "stands";
    return isText(n) && n.data.trim() ? "stands" : "blank";
  });
}
// Every heading, which names the part of the page under it, and a heading's rank, 1 for
// an `h1`.
export const HEADING = "h1, h2, h3, h4, h5, h6";
export const headingRank = (heading: Element) => Number(heading.localName.slice(1));
// What a heading in it heads, as a page's title in its header heads the page (`headed`).
const HEADERS = "header, hgroup";
export const DATUM = "[data-lf-projection][data-lf-datum]";
// A part of the page's reading, read apart from the rest (`collect`): a datum whose words
// are parted from those around it, and which heads nothing outside it.
const PART = `${DATUM}:not(${HEADING}, ${HEADERS})`;
const isPart = (element: Element) => element.matches(PART) && !phrasing(element);
// The Leaf surface a node stands in, wherever it is seated: the chrome root, or a
// surface of the runtime's own that its owner seats inside page content — the response
// bar in a widget's outlet, a thread a widget places beside its lines. Each such surface
// marks itself `data-lf-runtime`, so the reading travels with the node rather than with
// the place it stands. Leaf's own code marks a surface before it joins the page, since
// the reading hears a surface arrive and leave, not a mark put on an element already
// there; the mark is no name of the package interface. A press mode that comments on or
// chooses the page leaves these working.
export const LEAF_SURFACE = ".lf-chrome, [data-lf-runtime]";
export const leafSurface = (node: EventTarget | null | undefined) =>
  isNode(node) ? closestAcross(node, LEAF_SURFACE) : null;
/** Whether `record` only puts in or takes out Leaf's own surfaces. */
export const movesOnlyLeaf = (record: MutationRecord) =>
  record.type === "childList" &&
  [...record.addedNodes, ...record.removedNodes].every(
    (node) => isElement(node) && node.matches(LEAF_SURFACE),
  );
// The two together, which is what an affordance acting on where the pointer or the caret
// is actually needs: the page's own words, as against the layer over them and as against
// the apparatus inside them. Either half alone leaves a hole, and `.lf-ui` alone leaves
// this one — a declared label is nearer than the panel and answers for itself, so a
// drag across a question an agent asked in a reply would read as a passage of the page,
// raising the page's 💬 and writing an anchor onto a thread's own id, into an
// append-only log, naming a section no revision holds. `leaf thread create --element`
// refuses exactly that from the file side.
export const pageWords = (node: Node | null) => inPage(node) && !inUi(node);
// The two readings, each one predicate over a text node and named for the question it
// answers. Anchoring reads what the user can point at: not the runtime's own words —
// `inUi`, which a declared label answers for itself — and nothing behind a wall no label
// speaks through, so a pick mark inside a slot the user accepted away is gone with
// the slot, its marker notwithstanding. The authored reading keeps what a source holds,
// so everything an upgrade generated goes, a declared label included: no source has one.
//
// A text node's parent is an element, and every reading of these nodes says so: the
// walk asks it of a shadow root's own text and of a slotted node's place, and
// `authored` of a node it is handed. Written once per reading, it would be several
// answers to one question, one of them quietly admitting a node without a parent —
// which is a claim about the page nothing backs: what a widget stages into a shadow
// root is the only text these walks reach with no element over it, and a module staging
// a bare text node would be handing the page words no cell, no fence and no block. So
// the assertion is one function, and refusing is what it does.
//
// It refuses in the words of the mistake, which is the half that was missing. Throwing
// out of the pass the render check reads the console for is the loud direction, and the
// throw was `Cannot read properties of null (reading 'closest')` on a page showing
// nothing at all — naming neither the widget that staged the text nor what was wrong
// with it. A refusal whose message is a property name reaches its author as the runtime
// being broken, which is the one thing it isn't.
const bareTextRefusal = (n: Text) => {
  const host = shadowHost(n.getRootNode());
  const at = host
    ? `<${host.localName}${host.id ? ` id="${host.id}"` : ""}>`
    : "a module";
  return new Error(
    `${at} staged bare text into a shadow root: ` +
      `${JSON.stringify(n.data.trim().slice(0, 40).trim())} has no element over it, ` +
      `so the page holds no block, cell or fence for it. Give a module's rendered ` +
      `words an element to sit in.`,
  );
};
export const elementOver = (n: Node): Element => {
  if (n.parentElement) return n.parentElement;
  if (isText(n)) throw bareTextRefusal(n);
  throw new Error("A passage node has no element over it");
};
// The walk asks it of a declared root before crossing in, and the refusal is final: the
// root is refused for good (`refuseShadowRoot`, dom/shadow.js), and from then on every walk,
// this one included, reads its host as it reads a host whose root the registry does not
// declare, by the host's own children, which are the words the file holds. So the page
// refuses the text once, here, whichever reader reaches it first, and no reader meets it
// again. Thrown out of each reader instead, it would be refused again on every repaint
// frame, key and selection, each an uncaught error and each a report. The one refusal
// is reported to the agent here, and before the page upgrades it is also the page's
// startup failure, its own fault, which no server update fixes: it is declared
// (`lf-startup-failed`, `page`), so the readable fallback shows at once, the notice
// says the page has a problem, and the page never presents (leaf.js). A page already
// upgraded keeps running without those words, and without the root: a mark or a
// projection painted into it is never cleared, and an id inside it stops resolving,
// since every sweep of declared roots (`declaredRoot`) has dropped it. A module that
// stages the same words again in another root, as a plain custom element's does when it
// upgrades over the body as served and again over the body Leaf's root draws, makes the
// same mistake, which the page has already reported (the walk's `refuse`).
function refusesBareText(root: ShadowRoot) {
  const bare = [...root.childNodes].filter(isText).find((node) => node.data.trim());
  if (!bare) return false;
  refuseShadowRoot(root);
  pageWalk().refuse(bareTextRefusal(bare));
  return true;
}
// Startup asks every declared root the page reading would cross into before the page
// upgrades, so a page whose module staged bare text never presents even when nothing
// has read the page's words yet: a reading is taken only when something needs one, and
// a page with no comment to find again presents without one. Like the walk, it crosses
// into a root only once every root over it is admitted, outer first; a refused root's
// host reads by its light children, so the stages inside that root are never asked.
// One pass over the stages, each root's answer kept, so startup stays linear in them.
export function refuseBareText() {
  const admitted = new Map<Node, boolean>();
  const reached = (host: Element) => {
    const over = host.getRootNode();
    return over === document ? document.body.contains(host) : admits(over);
  };
  const admits = (tree: Node): boolean => {
    let answer = admitted.get(tree);
    if (answer === undefined) {
      const host = shadowHost(tree);
      answer =
        host !== null &&
        declaredRoot(host) === tree &&
        reached(host) &&
        !leafSurface(host) &&
        !refusesBareText(tree as ShadowRoot);
      admitted.set(tree, answer);
    }
    return answer;
  };
  for (const stage of liveStages()) admits(stage);
}
// What a reading carries down to the text under an element. Every question the walk
// asks of a text node is a question about the elements over it, and each is one rule
// read at one element (`enter`): whether it is chrome or a declared label, the nearer
// deciding (`uiInside`'s rule); whether it silences what it holds (`silences`); whether
// an upgrade generated it (`GENERATED`); which generated element and which text block
// the words stand in, and which element they are read in (`words`); and whether it is
// one of the passage cells `pageText` fences on.
// Carried down, each element answers once for everything under it; asked per text node,
// the same answers came from a climb apiece, most of them to the body.
//
// Chrome and the generated marks stop at a shadow boundary and the rest cross it,
// because that is how the readings they carry are defined: `closest` for chrome and the
// generated marks, the climb through hosts (`closestAcross`, `upFrom`) for silence,
// blocks, the element words are read in and cells. A declared root therefore starts its
// tree-local facts over (`crossed`).
//
// The same rules asked of one element are `contextAt`: the element's ancestors folded
// through `enter` from the top. A walk starts from it at its root, and `elementReading`
// and `readingElements` ask it whether the page reads an element (`readsIn`), so what
// they keep or find is what a walk reads.
const NO_CONTEXT: ReadingContext = Object.freeze({
  chrome: false,
  silenced: false,
  markedGen: false,
  generated: false,
  popover: false,
  tag: false,
  gen: null,
  host: null,
  block: null,
  textBlock: null,
  words: null,
  island: null,
  cells: null,
});
// The markers are the selectors the point readings climb with — `UI_MARKS` and `SAID`
// (base/ui-marks.js, `uiInside`), `GENERATED` (`authored`), `GEN`, `ISLAND`, `TEXT_BLOCK` — and
// the walk asks each of one element with `matches`, so a marker added to a selector
// reaches both. `MARKS` joins the attribute markers, so an element whose attributes are
// only a class or an id is settled by one match.
const GEN = "[data-lf-gen], [data-lf-projection]";
const ISLAND = "[data-lf-markdown-words]";
// An authored popover's words, such as a gloss's explanation, stand apart from the words
// around them until shown, so the page says none of them (`says`) and a quote runs
// across the popover, as Python's reading of the file does (passages.py), and they name
// nothing (`named`), though the author wrote them. A popover a module draws, as a side
// list's tab strip is, is its own apparatus, whose declared labels the page says
// wherever they show.
const POPOVER = "[popover]";
// A tag chip (`.lf-tag`), such as "new" beside a heading, labels the element it stands
// in. The page says its words (`says`), and they are no part of the element's name
// (`named`).
const TAG = ".lf-tag";
const OWN = `[${AUTHORED}]`;
const MARKS = [UI_MARKS, GENERATED, ISLAND, POPOVER, TAG, OWN].join(", ");
export const TEXT_BLOCK_TAGS = new Set(TEXT_BLOCK.split(","));
// A projected datum is independently addressable, even when its rows share one pre.
// A closer paragraph or other text block still supplies the datum's reading grain.
const BLOCKS = `${TEXT_BLOCK}, ${DATUM}`;
// `uiInside`'s rule at one element: true where it starts chrome, false where a declared
// label starts the page's words again inside chrome, null where it starts neither.
const chromeMark = (el: Element) => (el.matches(UI_MARKS) ? !el.matches(SAID) : null);
// What no label can speak through: script and style text, a slot the user's
// decision retired, a native field's default value and the no-script fallback. A
// widget's source the widget's own drawing takes over is gone with what that drawing
// leaves out; where its drawing shows it, it is the page's words.
const SILENT_TAGS = new Set(["script", "style", "textarea", "noscript"]);
const silences = (el: Element) => SILENT_TAGS.has(el.localName) || retiredSlot(el);
// Whether a passage holds words of a native editing host's value, which the user may
// change, so automatic control capture never quotes them. A user's actual Range there
// remains readable.
export const holdsEditedValue = (segments: readonly Segment[]) =>
  segments.some(({ node }) => isEditing(elementOver(node)));
// A cell candidate: an opaque widget or one of its authored children, which always
// fence, or a generated element, which fences once a word of the page's reading is its
// own (`indexed`). A module may rearrange its children and rewrite the words it
// generates, so a cell keeps a selection's quote and context off what the module
// draws next to it.
//
// An opaque widget is a mounted host whose module draws it (`upgrades`) and that does
// not keep its markup as the author wrote it (`verbatim`). Its authored children stand
// directly under it or in the `AUTHORED` container its view drew.
const opaqueHost = (el: Element | null): boolean =>
  el !== null &&
  isWidgetHost(el) &&
  upgrades(el.localName) &&
  !registry[el.localName]?.verbatim;
const opaque = (el: Element) => {
  if (opaqueHost(el)) return true;
  if (el.matches(GENERATED)) return false;
  const parent = upFrom(el);
  return opaqueHost(parent?.hasAttribute(AUTHORED) ? drawingWidget(parent) : parent);
};
// Editing values and readonly islands inside them are separate passage cells.
// Capture and resolution both stop context at those native ownership boundaries.
const editingBoundary = (el: Element) => isEditing(el) !== isEditing(el.parentElement);
const isEditing = (el: Element | null) =>
  el !== null && isHTML(el) && el.isContentEditable;
// Whether an element stands within a line of words: HTML's phrasing content
// (`$passages.phrasing`), or a widget declared to stand among the words around it
// (`inline`). Every other element, a widget included, starts a block of its own,
// its words parted from those around it (`enter`).
export const phrasing = (element: Element | SourceElement) => {
  const tag = "localName" in element ? element.localName : element.tag;
  return PHRASING.has(tag) || Boolean(registry[tag]?.inline);
};
// One element's rules applied to the context over it. `inFrame` is false only for a
// point query's ancestors above the reading's frame, where chrome and the generated
// marks are somebody else's (`frameOf`). An element that starts nothing — most spans,
// links and wrappers — hands its parent's context down unchanged.
//
// `words` is the element the words under it are read in: the nearest one whose words
// are not the words beside it, which every element is but those a line of words runs
// through (`phrasing`). Two runs of words read in
// different elements are parted by a space, so two widgets side by side read apart,
// whatever tree their words are drawn in. Two read in one meet at an edge, a place a
// word may end (`scan`): only the page's CSS says whether `<span>one</span><span>two</span>`
// shows one word or two, so a quote finds it either way.
function enter(
  ctx: ReadingContext,
  el: Element,
  inFrame: boolean = true,
): ReadingContext {
  const marked = el.hasAttributes() && el.matches(MARKS);
  const host = inFrame && isWidgetHost(el);
  const sourced = drawnFrom(el) !== null;
  const explicitOwn = marked && el.matches(OWN);
  const markedGen =
    (!explicitOwn && ctx.markedGen) || (marked && inFrame && el.matches(GENERATED));
  const hostGen = !markedGen && ctx.host !== null && !sourced && !explicitOwn;
  const textBlock = TEXT_BLOCK_TAGS.has(el.localName);
  const block = textBlock || el.matches(DATUM);
  const editing = editingBoundary(el);
  const cell = opaque(el) || editing || (marked && el.matches(GEN)) || hostGen;
  const silent = !ctx.silenced && silences(el);
  const apart = !phrasing(el);
  if (
    !marked &&
    !host &&
    !hostGen &&
    !(ctx.host !== null && sourced) &&
    !block &&
    !cell &&
    !silent &&
    !apart
  )
    return ctx;
  const chrome = (marked && inFrame ? chromeMark(el) : null) ?? ctx.chrome;
  // An outlet holding the author's nodes in a widget's generated box (`AUTHORED`) starts
  // the author's words again unless marked generated itself. Inside a mounted widget host,
  // any descendant neither drawn from Source (`drawnFrom`) nor under `AUTHORED` is widget-drawn,
  // matching `generatedOver` even when a widget omits `data-lf-gen`.
  const generated = markedGen || hostGen;
  const explicitGen = marked && el.matches(GEN);
  return {
    chrome,
    silenced: ctx.silenced || silent,
    markedGen,
    generated,
    popover: ctx.popover || (marked && inFrame && !generated && el.matches(POPOVER)),
    tag: ctx.tag || (marked && inFrame && !generated && el.matches(TAG)),
    gen: explicitGen
      ? el
      : explicitOwn
        ? null
        : hostGen
          ? ctx.generated && ctx.gen && !ctx.markedGen
            ? ctx.gen
            : el
          : markedGen
            ? ctx.gen
            : null,
    host: host ? el : explicitOwn || sourced ? null : ctx.host,
    block: block ? el : ctx.block,
    textBlock: textBlock ? el : ctx.textBlock,
    words: apart ? el : ctx.words,
    island: marked && el.matches(ISLAND) ? el : ctx.island,
    cells: cell ? { el, editing, up: ctx.cells } : ctx.cells,
  };
}
// The tree-local facts start over inside a declared shadow root, as `closest` does.
// Silence is not one of them: a slot the user's decision took off the page takes the
// trees of the widgets inside it along, as a settled group's label in its own root.
const crossed = (ctx: ReadingContext): ReadingContext => ({
  ...ctx,
  chrome: false,
  markedGen: false,
  generated: false,
  gen: null,
  host: null,
});
// Every fact at one element, climbing rather than carrying: its ancestors, host by host,
// folded through `enter` from the top, the tree-local facts starting over at each shadow
// root. Chrome and the generated marks count from `frame` down.
function contextAt(el: Element | null, frame: Element | null): ReadingContext {
  const over = [];
  for (let a = el; a; a = upFrom(a)) over.push(a);
  let ctx = NO_CONTEXT;
  let inFrame = !frame;
  for (const a of over.reverse()) {
    if (a === frame) inFrame = true;
    if (a.parentNode?.nodeType === Node.DOCUMENT_FRAGMENT_NODE) ctx = crossed(ctx);
    ctx = enter(ctx, a, inFrame);
  }
  return ctx;
}
// A whole text node as a segment of the context it stands in. Its block is `blockAt`'s
// answer, carried.
const segmentIn = (node: Text, ctx: ReadingContext, breakBefore: boolean): Segment => ({
  node,
  start: 0,
  end: node.data.length,
  block: ctx.block ?? (ctx.island ? upFrom(ctx.island) : null),
  textBlock: ctx.textBlock ?? (ctx.island ? upFrom(ctx.island) : null),
  words: ctx.words,
  gen: ctx.gen,
  breakBefore,
});
// Which text each named reading keeps. `says` skips the runtime's own words, whatever
// is silenced and an authored popover's words (`POPOVER`); `wrote` skips everything an
// upgrade generated, a declared label included; `named`, the words that name an element,
// is `wrote` less a popover's and a tag chip's (`TAG`), as Python's name text is
// (passages.py, `_text`).
// `unsilenced` skips only the runtime's own words, for the one reader asking whether words
// the page silences are still on screen (render-probes, `retiredSlots`). Like every
// reading its chrome is bounded at the root's frame, so chrome above that widget is not
// its apparatus: a settled slot under a bare `.lf-ui` ancestor still shows its words.
const READINGS = {
  says: (ctx) => !ctx.chrome && !ctx.silenced && !ctx.popover,
  wrote: (ctx) => !ctx.generated,
  named: (ctx) => !ctx.generated && !ctx.popover && !ctx.tag,
  unsilenced: (ctx) => !ctx.chrome,
} satisfies Record<string, (ctx: ReadingContext) => boolean>;
// The `wrote` reading asked of one node: whether it is authored, within the frame `root`
// stands in. Revision installs ask it of every node they place, so it climbs natively
// with the selector `enter`'s generated test is the element form of.
export const authored = (root: Node) => {
  const frame = frameOf(root);
  return (n: Node) => !generatedNode(n, frame);
};
// Words a widget's host holds straight under it, which its module drew, are generated
// and a cell of their own.
const textContext = (text: Text, ctx: ReadingContext): ReadingContext =>
  !ctx.generated &&
  ctx.host !== null &&
  text.parentElement === ctx.host &&
  /\S/.test(text.data)
    ? {
        ...ctx,
        generated: true,
        gen: ctx.host,
        cells: { el: ctx.host, editing: false, up: ctx.cells },
      }
    : ctx;
// The composed tree, not the light one: a widget that renders the page's words into an
// open shadow root (`shadow`) shows the user what its shadow tree holds, and a
// host's own children stop rendering the moment it has one. A TreeWalker sees none of
// that — it stops dead at the boundary — so the walk is written out, and it is the same
// walk in both directions: a host's shadow root stands in for its children, a <slot> in
// a shadow tree stands for what was assigned to it, and everything else is the light
// DOM it always was. Nothing here asks which widget it is looking at; a document with
// no shadow roots in it walks as plain light DOM.
//
// The order is what earns the recursion. `pageText` builds one string in reading order
// and indexes every position into it, so shadow text has to arrive at the host's own
// place in that string — not appended from a second walk, which would put a diff's lines
// after the page's last paragraph and every neighbour of theirs a lie.
//
// A slotted node reads in its light context, which is its host's: the hosts and slots the
// walk passed keep the context they carried, and a node assigned from anywhere else (a
// flattened fallback, a host above the root) is asked where it stands.
// A visible <br> contributes a separator even though it has no text node of its own.
//
// `readingParent`, below, climbs the tree this walk comes down, so a root or a slot this
// walk treats differently changes there too.
//
// `skip` answering true leaves an element out. It is handed the context the element
// stands in, so a reader that leaves an element out by what the reading counts there
// asks the walk's own answer, the context the element opens (`enter`).
//
// `frame` is where chrome and the generated marks start counting (`frameOf`). The page
// reading counts them from the top whatever root it reads, so a part of it read alone
// says what the whole says there. `entered` is the context an element root opens, where
// the walk that reached the root is what knows it, as the context the page reads a root
// in does (`collect`). `backwards` takes each node's children last first, for a reader of
// the words before a place (`around`).
function walk(
  root: Node,
  onText: (node: Text, ctx: ReadingContext) => void,
  skip: ((element: Element, ctx: ReadingContext) => boolean) | null = null,
  onBreak: ((ctx: ReadingContext, br: Element) => void) | null = null,
  onElement:
    | ((element: Element, ctx: ReadingContext, entering: boolean) => void)
    | null = null,
  frame: Element | null = frameOf(root),
  entered: ReadingContext | null = null,
  backwards = false,
) {
  const passed = new Map<Element, ReadingContext>();
  const contextOver = (node: Node) => {
    const over = elementOver(node);
    return passed.get(over) ?? contextAt(over, frame);
  };
  const visitElement = (child: Element, ctx: ReadingContext) => {
    if (!skip?.(child, ctx)) enterElement(child, enter(ctx, child));
  };
  // An element entered with the context it opens. A root handed in is entered exactly
  // as a descendant is, so a slot reads what is assigned to it, not its fallback, and a
  // host its declared tree.
  const enterElement = (child: Element, inner: ReadingContext) => {
    if (child.localName === "br") {
      onBreak?.(inner, child);
    } else if (isHTML(child, "slot") && shadowHost(child.getRootNode())) {
      // A slot draws what is assigned to it only in a shadow tree; anywhere else it is
      // an ordinary element, and its children are what it draws.
      passed.set(child, inner);
      onElement?.(child, inner, true);
      // In its light context, but read among the words where the slot draws it.
      const drawn = (node: Node) => ({ ...contextOver(node), words: inner.words });
      const assignedNodes = child.assignedNodes({ flatten: true });
      if (backwards) assignedNodes.reverse();
      for (const assigned of assignedNodes)
        isText(assigned)
          ? onText(assigned, textContext(assigned, drawn(assigned)))
          : isElement(assigned) && visitElement(assigned, drawn(assigned));
      onElement?.(child, inner, false);
    } else {
      // Assigned elements enter their own declared root exactly as ordinary
      // children do. An undeclared root remains opaque to the page reading.
      const declared = declaredRoot(child);
      if (declared && !refusesBareText(declared)) {
        passed.set(child, inner);
        visit(declared, crossed(inner), child);
      } else visit(child, inner);
    }
  };
  const visit = (node: Node, ctx: ReadingContext, host: Element | null = null) => {
    const element = host ?? (isElement(node) ? node : null);
    if (element) onElement?.(element, ctx, true);
    for (
      let child = backwards ? node.lastChild : node.firstChild;
      child;
      child = backwards ? child.previousSibling : child.nextSibling
    ) {
      if (isText(child)) {
        if (node.nodeType !== Node.ELEMENT_NODE && !child.data.trim()) continue;
        // A shadow root's own text has no element over it, which elementOver refuses:
        // a root the walk crosses into was asked first, so this is a root handed in.
        if (node.nodeType !== Node.ELEMENT_NODE) elementOver(child);
        onText(child, textContext(child, ctx));
      } else if (isElement(child)) visitElement(child, ctx);
    }
    if (element) onElement?.(element, ctx, false);
  };
  // A declared tree handed in as the root reads where its host stands, its tree-local
  // facts starting over as they do when the walk crosses into it; the document starts
  // with nothing over it. A popover or tag chip counts from below the root, as Python
  // reads a name's own subtree: a heading inside a popover is still named by its words
  // (`named`), and a gloss's card says its own words (`says`) where a preview of its place
  // reads them.
  const host = shadowHost(root);
  if (isElement(root))
    enterElement(
      root,
      entered ?? { ...contextAt(root, frame), popover: false, tag: false },
    );
  else visit(root, host ? crossed(contextAt(host, frame)) : NO_CONTEXT);
}
// The step up the tree `walk` comes down, from any node, read or not. A slot is that step
// only in a declared root, the one kind of root `walk` crosses into. Another root's slots
// can show its host's children out of their light order, and `walk` and a native Range
// both still take them in light order, so the reading's segments are in `readingOrder`
// where they need not be in `renderedOrder`. A boundary point inside such a root, where
// Firefox puts a selection of words only that root shows, comes before all its host's
// children (`alongClimb`), so a range with both ends in it covers none of them.
export const readingParent = (node: Node): Node | null => {
  const slot = isElement(node) || isText(node) ? node.assignedSlot : null;
  const host = slot && shadowHost(slot.getRootNode());
  return host && declaredRoot(host) ? slot : composedParentNode(node);
};
// The same step down, element by element, through the trees `walk` reads: a slot's
// assigned elements where it stands in a shadow tree, a slot forwarded into it among
// them, which `walk` passes through to what it is assigned, a host's declared tree in
// place of its children, and an element's own (`eachRenderedElement`).
export const readingChildren = (element: Element): Element[] => {
  const children: Element[] = [];
  eachRenderedElement(element, (child) => void children.push(child), declaredRoot);
  return children;
};
const { order: readingOrder, under: readingUnder } = alongClimb(readingParent);
// Whether a node is inside another, or is it, in the tree the walk reads: a slot holds
// what is assigned to it, and a declared root's host what the root holds. Native
// `contains` stops at the first and is wrong for the second.
export { readingUnder };
// The values of `white-space-collapse` under which a newline in the text breaks the line.
const BREAKS_KEPT = ["preserve", "break-spaces", "preserve-breaks"];
// One named reading's segments under `root`, carrying their reading block (`blockAt`),
// typographic text block and generated element (`gen`, the nearest `[data-lf-gen]` or
// `[data-lf-projection]` in their tree).
// `boundary(element, segmentsSoFar)` answering true leaves that element's words out of
// the walk, for a reader that reads that element apart, as a version comparison leaves
// an opaque child's rendered data to the child's own key (features/version.js). The
// lines format also carries computed block boundaries and whitespace; ordinary passage
// readings never ask the browser for these styles.
// `drawn` keeps only the words the page draws now (`drawsWithin`), asked of each word and
// break as the walk meets it, so a break before a word left out still stands before the
// next; `until` ends the reading where that element starts. A reader that shows no more
// than the start of what it reads bounds it (`excerpt`): `upTo` characters other than
// whitespace, and in the lines format `lines` line breaks. The reading ends where either is
// met, cutting the text it ends in there, so a long block costs what the reader shows
// rather than what the block holds; and where a word still follows, the segment it ended
// in says so (`cut`), found by reading on to that one word.
export function textNodesUnder(
  root: Node,
  reading: Reading = "says",
  boundary: ((element: Element, count: number) => boolean) | null = null,
  format: "prose" | "lines" = "prose",
  only: { drawn?: boolean; until?: Element | null; upTo?: number; lines?: number } = {},
): Segment[] {
  const keeps = READINGS[reading];
  const draws = only.drawn ? drawnHere() : null;
  let ended = false;
  // What the reader's bounds still allow: characters other than whitespace, and line
  // breaks; and whether one was met, after which the next word says the reading was cut.
  let wanted = only.upTo ?? Infinity;
  let breaks = format === "lines" ? (only.lines ?? Infinity) : Infinity;
  let met = false;
  const segments: Segment[] = [];
  // A word after `from` in `text`, which says a bound met there cut the reading short.
  const wordAfter = (text: string, from: number) => {
    const word = /\S/gu;
    word.lastIndex = from;
    return word.test(text);
  };
  const cutShort = () => {
    const last = segments.at(-1);
    if (last) last.cut = true;
    ended = true;
  };
  let breakBefore = false;
  let lineBefore = "";
  // Whether the words read so far end on a line break their own text draws, as a boxed
  // code line's do (code-lines.js): a block's edge there starts no further line.
  const lineEnded = () => {
    const last = segments.at(-1);
    return (
      last?.node.data[last.end - 1] === "\n" &&
      BREAKS_KEPT.includes(last.whiteSpace ?? "")
    );
  };
  const styles = new Map();
  const style = (element: Element) => {
    let value = styles.get(element);
    if (!value) styles.set(element, (value = getComputedStyle(element)));
    return value;
  };
  walk(
    root,
    (node, ctx) => {
      if (ended || !keeps(ctx) || (draws && !draws(node))) return;
      // Read once: an engine may copy a long node's text on every read of `data`.
      const text = node.data;
      if (met) {
        if (wordAfter(text, 0)) cutShort();
        return;
      }
      const whiteSpace =
        format === "lines"
          ? style(node.assignedSlot ?? elementOver(node)).whiteSpaceCollapse
          : "";
      let end = text.length;
      if (
        breaks !== Infinity &&
        lineBefore === "\n" &&
        segments.length &&
        --breaks === 0
      ) {
        met = true;
        if (wordAfter(text, 0)) cutShort();
        return;
      }
      const newlines = breaks !== Infinity && BREAKS_KEPT.includes(whiteSpace);
      if (wanted !== Infinity || newlines) {
        const marks = newlines ? /\S|\n/gu : /\S/gu;
        for (let mark; (mark = marks.exec(text));) {
          const line = mark[0] === "\n";
          if (line ? --breaks > 0 : --wanted > 0) continue;
          end = line ? mark.index : marks.lastIndex;
          met = true;
          break;
        }
      }
      segments.push({
        ...segmentIn(node, ctx, breakBefore),
        end,
        ...(format === "lines" && { lineBefore, whiteSpace }),
      });
      breakBefore = false;
      lineBefore = "";
      if (met && wordAfter(text, end)) cutShort();
    },
    (child) =>
      (ended ||= child === only.until) ||
      ((root === document || root === root.ownerDocument?.body) &&
        child.matches(LEAF_SURFACE)) ||
      (boundary?.(child, segments.length) ?? false),
    (ctx, br) => {
      if (!ended && keeps(ctx) && (!draws || draws(br))) {
        breakBefore = true;
        lineBefore = "\n";
      }
    },
    format === "lines"
      ? (element, ctx, entering) => {
          if (!keeps(ctx)) return;
          const display = style(element).display;
          if (display === "table-cell") {
            if (!entering && lineBefore !== "\n") lineBefore = "\t";
          } else if (
            /^(block|flow-root|list-item|flex|grid|table|-webkit-box)/.test(display) &&
            !lineEnded()
          ) {
            lineBefore = "\n";
          }
        }
      : null,
  );
  return segments;
}

// getElementById searches the document tree alone, which is the same boundary again and
// the one every question the runtime asks by id runs into: which element an anchor names,
// what an action rests on, which unit a fold paints, which question a key steps to. A widget
// that stages its authored children into a shadow tree takes their ids in there with it,
// and each of those answers would come back null and quietly do nothing — the anchor
// captured, the mark never painted, no error anywhere. The document first, because that
// is where everything but a staged widget's own parts lives, and only the roots the
// registry declares after it, so the walk sees what the capture saw.
//
// `root` narrows the search to one authored document (`authoredScope`), with the roots
// declared inside it. The first element with the id in `root`'s tree answers where it
// stands under `root` and is accepted, so a lookup costs a walk of `root`'s elements
// only where another element with the id stands before the answer, as a message's copy
// of a page id can. Past the document, each stage is asked for the id and kept only
// where it is a root declared in `root`'s tree (`declaredIn`), so an id no tree holds,
// as a question's widget in a thread no one has opened, costs the stages rather than
// a walk of the page on each paint that places it.
export const elementById = (
  id: string | null | undefined,
  root: Document | Element | null = document,
) => {
  if (id == null || root === null) return null;
  const page = root === root.ownerDocument?.body;
  const accepts = (node: Element | null | undefined) =>
    node && (!page || (!leafSurface(node) && authoredScope(node) === root));
  const tree = root.getRootNode() as Document | DocumentFragment | Element;
  const first = "getElementById" in tree ? tree.getElementById(id) : undefined;
  const found =
    root === document ||
    first === null ||
    (first && root.contains(first) && accepts(first))
      ? first
      : [...root.querySelectorAll(`[id="${CSS.escape(id)}"]`)].find(accepts);
  if (found && accepts(found)) return found;
  for (const stage of liveStages()) {
    const inside = stage.getElementById(id);
    if (inside && declaredIn(root, stage) && accepts(inside)) return inside;
  }
  return null;
};

// The root of the authored document a node stands in. A message's widget markup is a
// document of its own, placed in that message's body; the page owns the authored body.
// Runtime surfaces share that body, so page-scoped identity and membership exclude
// LEAF_SURFACE. Geometry separately reads `layoutBox`, the semantic main's Layout.
// `doc` may be a parsed revision whose body holds its authored source.
export const pageDocument = (doc = document) => doc.body;
export const inPage = (node: Node | null | undefined) =>
  under(node, pageDocument()) && !leafSurface(node);
// Whether focus, standing at `at`, names the page: only on something in it. The body is
// in the page, yet it is where a click on words and a let-go leave focus, which leaves
// the answer to the place the user last acted in. A Leaf surface stands where its owner
// seated it: a comment editor in a widget's outlet stands in the widget, so it is in the
// page; the field Copy appends to the body and the chrome stand on the body, so neither
// is.
export const focusInPage = (at: Element | null) => {
  let seat: Node | null = at;
  for (let surface = leafSurface(seat); surface; surface = leafSurface(seat))
    seat = composedParentNode(surface);
  return seat !== document.body && inPage(seat);
};
// The shown page Layout box (`readings/declared-marks.ts`). The
// margin, the rail and the Layout's regions read this box; authored content stays
// `pageDocument`.
const isLayoutBox = (box: Element) => box.hasAttribute(PAGE_PAINT_ATTRIBUTE.layoutBox);
// Read off `main`'s children rather than by `:scope >`, which walks every element under
// `main` to find one of its children, several times for each keystroke.
const layoutBoxesIn = (shell: Element): Element[] => {
  const boxes: Element[] = [];
  for (const child of shell.children) {
    if (isLayoutBox(child)) boxes.push(child);
    else if (child.hasAttribute("data-lf-views")) {
      for (const view of authoredHolder(child).children) {
        if (!view.hasAttribute(PAGE_PAINT_ATTRIBUTE.layoutShell)) continue;
        for (const box of view.children) {
          if (isLayoutBox(box)) boxes.push(box);
        }
      }
    }
  }
  return boxes;
};
export const layoutBox = () => {
  const main = document.querySelector("body > main");
  if (!main || isLayoutBox(main)) return main;
  if (!main.hasAttribute(PAGE_PAINT_ATTRIBUTE.layoutShell)) return main;
  return layoutBoxesIn(main).find((box) => box.checkVisibility()) ?? main;
};

// A caller may name no node, as one given a query that missed: its scope is the page.
export const authoredScope = (node: Node | null) =>
  closestAcross(node, MESSAGE_BODY) ?? pageDocument(node?.ownerDocument ?? document);

// elementFromPoint retargets to the host for a point over a shadow tree, so it names the
// widget rather than the thing in it, and each root answers for its own. Mark hit testing
// and item aim both use this exact reading, so a projected datum inside a declared shadow
// tree can outrank its host. Only a declared root is entered: a component library's root
// holds its control's insides, whose ids the page never authored, so the hit stays at
// the control.
export const elementFromPointAcross = (x: number, y: number) => {
  let el = document.elementFromPoint(x, y);
  for (let root; el && (root = declaredRoot(el));) {
    const inner = root.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
};

// A pass that clears its own marks before repainting has to sweep everywhere it can
// write, and `elementById` above is what widened that: a mark placed on a staged
// element sits in a tree `document.querySelectorAll` never enters, so the clear would
// miss it and the mark outlive the reason for it. The runtime's own marks are read back
// this way, and so is a control the user can focus, for the same reason: both are
// wherever the markup ended up. Which widgets the page holds is a different question
// and still the document's: a widget staged inside another's tree is a nesting the
// registry's `owners` contract does not model, and answering it here would be
// inventing that contract in a sweep.
export const pageQueryAll = <E extends Element = Element>(selector: string): E[] =>
  queryAllUnder(document, selector) as E[];

// A native Range compares one DOM tree. Its light-DOM endpoints can sit inside a declared
// root's slots, where retargeting every shadow word to its host also selects the host's
// unrelated header. Compare boundary points in the reading's order instead, the order
// `segmentsIn` searches.
const beforePoint = (node: Node, container: Node, offset: number) => {
  if (node === container) return false;
  if (container.nodeType === Node.TEXT_NODE || offset === 0)
    return readingOrder(node, container) < 0;
  const next = container.childNodes[offset];
  return next
    ? readingOrder(node, next) < 0
    : readingUnder(node, container) || readingOrder(node, container) < 0;
};

// The page reading's segments a range covers, in reading order, clipped to where it
// starts and ends: in each piece it touches, from the first segment that is not before
// its start up to the first that is not before its end, and that one too where it is
// the end's own text node. A range with both ends in one part touches that part alone,
// as a passage in a datum is captured in its datum's words (anchor-resolution.js), so
// selecting a line of one document reads that document. Any other touches the frame and
// the parts it covers, with the parts its start and end stand in. The frame's marks are
// in reading order, so the parts it covers run from the first mark not before its start
// to the first not before its end. The start's part is the mark just before them. The
// end's part is the mark they stop at where the range ends at an offset of that part's
// own root, as a range over a whole part does. Finding them costs a binary search
// however many parts the page holds. A walk from the range's
// own root reads whatever that root holds: select-all beside a `shadow` widget
// composes a range over <html>, and the reading has no position for its <title>.
export function segmentsIn(range: AbstractRange) {
  const { startContainer, startOffset, endContainer, endOffset } = range;
  const fromStart = (node: Node) => !beforePoint(node, startContainer, startOffset);
  const fromEnd = (node: Node) => !beforePoint(node, endContainer, endOffset);
  const spanOf = (segments: readonly Segment[]): [number, number] => {
    const first = firstPassing(segments, ({ node }) => fromStart(node));
    const stop = firstPassing(segments, ({ node }) => fromEnd(node), first);
    return [first, segments[stop]?.node === endContainer ? stop + 1 : stop];
  };
  const clipped = (segments: readonly Segment[]) => segments.slice(...spanOf(segments));
  const head = inPage(startContainer) ? readingPart(startContainer) : null;
  const tail = inPage(endContainer) ? readingPart(endContainer) : null;
  let segments: Segment[];
  if (head && head === tail) segments = clipped(collect(head, false).segments);
  else {
    const { segments: own, marks } = pageWalk().page().frame;
    const lo = firstPassing(marks, ({ root }) => fromStart(root));
    const hi = firstPassing(marks, ({ root }) => fromEnd(root), lo);
    const [first, stop] = spanOf(own);
    const runs = [];
    let at = first;
    const from = marks[lo - 1]?.root === head ? lo - 1 : lo;
    for (const mark of marks.slice(from, marks[hi]?.root === tail ? hi + 1 : hi)) {
      runs.push(own.slice(at, mark.at), clipped(collect(mark.root, false).segments));
      at = Math.max(at, mark.at);
    }
    runs.push(own.slice(at, stop));
    segments = runs.flat();
  }
  const covered = [];
  for (const segment of segments) {
    const { node } = segment;
    const start = node === startContainer ? startOffset : 0;
    const end = node === endContainer ? endOffset : segment.end;
    if (end > start) covered.push({ ...segment, start, end });
  }
  return covered;
}

// Segments as prose — what a comment stores as its quote, and what a reading position
// remembers. A space goes in wherever a block boundary falls between two segments, so a
// passage crossing two paragraphs doesn't read as one run-on word. Whitespace collapses,
// since the same passage carries the author's line wraps in the source and the rendering's
// on screen. Sliced by code point, because half a surrogate pair is a character no UTF-8
// file can hold. Where the spaces landed is cosmetic to the search: a quote's own
// whitespace is elastic to findQuote, so nothing downstream depends on this.
// The block a node reads as part of, and null where it belongs to no block of its own —
// which is a different answer from "its parent", and the two callers want different ones.
export const blockAt = (node: Node | null) => {
  const block = closestAcross(node, BLOCKS);
  if (block) return block;
  // A parsed Markdown island stands where one direct source text node stood.
  // Its nested emphasis and links must inherit that text node's parent, while
  // authored sibling elements keep their own boundaries.
  const island = closestAcross(node, ISLAND);
  return island ? upFrom(island) : null;
};
// The unit a segment's words are read as part of: its block as the walk carried it,
// else the element holding the text (the walk refuses text with none).
export const segmentBlock = (segment: Segment) =>
  segment.block ?? segment.node.parentElement;

export const quoteFrom = (segments: readonly Segment[], visit?: Visit) =>
  readSegments(segments, false, visit);
export const readingFrom = (segments: readonly Segment[]) =>
  readSegments(segments, true);

// What an element says, read the way this file reads the page everywhere else. A widget
// wanting the words in one of its own slots asks for them here rather than through
// `textContent`, because the two differ: the paint pass writes a hidden line into any text
// block that carries a comment, including blocks inside a widget, and `textContent` returns
// it. A suggestion labelled that way offered to accept “Retry three times. 1 comment”.
// The lines format takes block boundaries and preserved whitespace from computed
// styles while the same composed walk determines which words belong to the page.
// `drawn` keeps only the words the page draws now, for a reader that shows them
// somewhere else, as a link's preview does, and `until` stops at an element
// (`textNodesUnder`).
type SaysOptions = {
  format?: "prose" | "lines";
  drawn?: boolean;
  until?: Element | null;
};
const saying = (el: Node, options: SaysOptions) => {
  const segments = textNodesUnder(el, "says", null, options.format, options);
  return options.format === "lines" ? linesFrom(segments) : quoteFrom(segments);
};
/** Recover echoed `Inline` markup from `segments` produced by `textNodesUnder` (or
 *  resolved passage anchors), sharing `quoteFrom`'s spacing (`shownApart`) and
 *  shadow-tree climbs (`readingParent`). */
export function inlineOfSegments(
  segments: readonly RawSegment[],
  root: Node | null = null,
): Inline {
  if (segments.length === 0) return "";
  const ancestorsOf = (text: Text): Element[] => {
    const chain: Element[] = [];
    for (let at = readingParent(text); at && at !== root; at = readingParent(at)) {
      if (at.nodeType !== Node.ELEMENT_NODE) continue;
      const el = at as Element;
      if (INLINE_TAGS.has(el.localName)) chain.push(el);
    }
    chain.reverse();
    return chain;
  };

  const rootList: InlineNode[] = [];
  const openEls: Element[] = [];
  const openLists: InlineNode[][] = [rootList];

  const closeDownTo = (keep: number) => {
    while (openEls.length > keep) {
      const el = openEls.pop()!;
      const children = openLists.pop()!;
      if (children.length > 0) {
        const tag = el.localName;
        const formula = isFormula(el);
        const raw = formula ? inlineText(children) : "";
        // Retain `language-math` only when the formula's entire source was captured; a
        // partial passage or truncated excerpt degrades cleanly to ordinary `<code>`.
        const wholeFormula = formula && raw === (el.textContent ?? "");
        const attrs = safeInlineAttrs(
          [...el.attributes].map((a) => [a.name, a.value]),
          formula && !wholeFormula ? undefined : tag,
        );
        openLists
          .at(-1)!
          .push(inlineElement(tag, wholeFormula ? [raw] : children, attrs));
      }
    }
  };

  let previous: RawSegment | undefined;
  for (const seg of segments) {
    const inline = ancestorsOf(seg.node);
    let common = 0;
    while (
      common < openEls.length &&
      common < inline.length &&
      openEls[common] === inline[common]
    )
      common += 1;

    closeDownTo(common);
    if (previous && shownApart(seg, previous)) openLists.at(-1)!.push(" ");

    for (let i = common; i < inline.length; i += 1) {
      openEls.push(inline[i]!);
      openLists.push([]);
    }

    const slice = seg.node.data.slice(seg.start, seg.end);
    if (slice) openLists.at(-1)!.push(slice);
    previous = seg;
  }

  closeDownTo(0);
  return normalizeInline(rootList);
}

export const says = (el: Node, options: SaysOptions = {}) => saying(el, options);
/** What an element says, preserving safe inline markup (`lib/inline.js`). */
export const saysInline = (el: Node, options: SaysOptions = {}): Inline =>
  inlineOfSegments(textNodesUnder(el, "says", null, options.format, options), el);
/** What an element says, as a reader that takes `get` reads it (widget-api.js, `says`):
 * it follows the words the page draws there and the settlements, which take words off
 * the page (`followWords`). */
export const saysWith = (get: AtomRead, el: Node, options: SaysOptions = {}) => {
  followWords(get, el);
  return saying(el, options);
};
/** The start of what an element says, as `says` reads it, for a reader that shows no
 * more than that: read no further than `upTo` characters other than whitespace and, in
 * the lines format, `lines` line breaks (`textNodesUnder`). `cut` is whether a bound ended
 * it with words still to follow, so the reader can say the place runs on. */
export function excerpt(
  el: Node,
  options: {
    format?: "prose" | "lines";
    drawn?: boolean;
    until?: Element | null;
    upTo?: number;
    lines?: number;
  },
): { text: string; cut: boolean } {
  const segments = textNodesUnder(el, "says", null, options.format, options);
  return {
    text: options.format === "lines" ? linesFrom(segments) : quoteFrom(segments),
    cut: segments.at(-1)?.cut === true,
  };
}
/** Nearest `<code class="language-math">` ancestor of `node` strictly below `root`. */
export const formulaAncestor = (node: Node, root: Node): Element | null => {
  for (let at = readingParent(node); at && at !== root; at = readingParent(at))
    if (at.nodeType === Node.ELEMENT_NODE && isFormula(at as Element))
      return at as Element;
  return null;
};

/** Bounded prose excerpt of `el`, preserving safe inline markup (`lib/inline.js`).
 *  When `after` is passed, segments up through that descendant (such as a leading title
 *  already echoed above the excerpt) are excluded structurally. */
export function excerptInlineOf(
  el: Node,
  options: {
    drawn?: boolean;
    until?: Element | null;
    upTo?: number;
    after?: Element | null;
  },
): { inline: Inline; cut: boolean } {
  const segments = textNodesUnder(el, "says", null, "prose", options);
  let kept: readonly RawSegment[] = segments;
  if (options.after) {
    let last = -1;
    for (let i = 0; i < segments.length; i += 1)
      if (readingUnder(segments[i]!.node, options.after)) last = i;
    if (last >= 0) kept = segments.slice(last + 1);
  }
  const cut = segments.at(-1)?.cut === true;
  if (cut && kept.length > 0) {
    const tail = kept.at(-1)!;
    const formula = formulaAncestor(tail.node, el);
    if (formula && tail.end < tail.node.data.length) {
      const before = kept.filter((seg) => !readingUnder(seg.node, formula));
      if (before.length > 0) kept = before;
    }
  }
  return {
    inline: inlineOfSegments(kept, el),
    cut,
  };
}
// What the page draws now, by what the browser computes for the element each word is
// drawn in (its slot, its parent, or a shadow root's host), and for each break, the
// `<br>` itself, which `hidden` or `display: none` takes off the line while its parent
// stands; not by pruning the elements over it, since a word can be drawn where its
// parent is not. A closed
// disclosure's own words beside its summary are drawn in a tree the page can't see,
// which draws only the summary, so the disclosure answers for them. No primitive gives
// this reading: in Chromium and Firefox `innerText` keeps Leaf's own controls, reads a
// host's light children in their light order rather than its declared tree, and reads an
// unchosen tab's panel as nothing rather than whole; a Range's text keeps everything.
// Each element is asked once a reading.
const drawnHere = () => {
  const asked = new Map<Element, boolean>();
  return (node: Node) => {
    const holder = isElement(node) ? node : renderedParent(node);
    if (!holder) return false;
    let drawn = asked.get(holder);
    if (drawn === undefined)
      asked.set(
        holder,
        (drawn = !(isHTML(holder, "details") && !holder.open) && drawsWithin(holder)),
      );
    return drawn;
  };
};
/** Whether the page draws what `element` holds now, by what the browser computes: the
 * nearest box at or over it (`display: contents` makes none) is drawn
 * (`checkVisibility`) and shows what it holds rather than skipping it
 * (`content-visibility: hidden`, as a `hidden="until-found"` fold and a closed
 * disclosure's body are), and, with `visibility`, `element` inherits
 * `visibility: visible`. What a `content-visibility: auto` box skips off screen is drawn
 * once scrolled to, by the same rules, so it is asked as it is, which styles what is
 * asked; what `hidden` skips is answered without styling it (lib/shadow-tree.js, `skipper`). */
export function drawsWithin(element: Element, visibility: boolean = true) {
  for (let box = element as Element | null; box; box = renderedParent(box)) {
    if (box.checkVisibility())
      return (
        getComputedStyle(box).contentVisibility !== "hidden" &&
        (!visibility ||
          !/^(hidden|collapse)$/.test(getComputedStyle(element).visibility))
      );
    const skipping = skipper(box);
    if (skipping && getComputedStyle(skipping).contentVisibility !== "auto")
      return false;
    if (getComputedStyle(box).display !== "contents") return false;
  }
  return false;
}
const CHROME_CLASS = /\b(?:lf-ui|lf-chrome)\b/;

// An element's edge outside any text block, where the page reading reads a space unless
// a closing or opening mark stands beside it (segment-text.js, `shownApart`), as a chip
// meets the title after it.
type RawEdge = { readonly kind: "edge"; readonly depth: number; keep: boolean };
type RawElement = {
  readonly kind: "el";
  readonly tag: string;
  readonly children: readonly RawNode[];
  readonly attrs?: Readonly<Record<string, string>> | undefined;
};
type RawNode = string | RawEdge | RawElement;

function markupInline(node: SourceElement): Inline {
  const scratch = document.createElement(node.tag);
  scratch.innerHTML = node.markup ?? "";
  return inlineOfSegments(textNodesUnder(scratch, "named"), scratch);
}

// Resolve every contiguous run of element-edge markers against the surrounding text
// characters across tree boundaries: insert a single space at the shallowest edge in the
// run unless whitespace, an opening mark before it, or a closing mark after it already
// governs the boundary.
function resolveEdges(raw: readonly RawNode[]): Inline {
  type Event =
    | { readonly kind: "text"; readonly first: string; readonly last: string }
    | RawEdge;
  const events: Event[] = [];
  const collect = (nodes: readonly RawNode[]) => {
    for (const node of nodes) {
      if (typeof node === "string") {
        const collapsed = node.replace(/\s+/g, " ");
        if (collapsed)
          events.push({
            kind: "text",
            first: collapsed[0]!,
            last: collapsed.at(-1)!,
          });
      } else if (node.kind === "edge") {
        events.push(node);
      } else {
        collect(node.children);
      }
    }
  };
  collect(raw);

  for (let i = 0; i < events.length;) {
    if (events[i]!.kind !== "edge") {
      i += 1;
      continue;
    }
    let j = i;
    while (j < events.length && events[j]!.kind === "edge") j += 1;
    const prev = i > 0 ? (events[i - 1]! as { last: string }).last : "";
    const next = j < events.length ? (events[j]! as { first: string }).first : "";
    if (
      prev &&
      next &&
      prev !== " " &&
      next !== " " &&
      !OPENING.has(prev) &&
      !CLOSING.has(next)
    ) {
      let best = events[i]! as RawEdge;
      for (let k = i + 1; k < j; k += 1) {
        const candidate = events[k]! as RawEdge;
        if (candidate.depth < best.depth) best = candidate;
      }
      best.keep = true;
    }
    i = j;
  }

  const material = (nodes: readonly RawNode[]): InlineNode[] => {
    const out: InlineNode[] = [];
    for (const node of nodes) {
      if (typeof node === "string") out.push(node);
      else if (node.kind === "edge") {
        if (node.keep) out.push(" ");
      } else {
        const children = material(node.children);
        if (children.length > 0)
          out.push(inlineElement(node.tag, children, node.attrs));
      }
    }
    return out;
  };
  return normalizeInline(material(raw));
}

// The single Source walker for both `named` (following settlements, dropping `.lf-tag`
// chips, and spacing abutting labels outside text blocks) and `sourceInline` (pure
// authored prose fragments, preserving inline phrasing adjacency while separating
// blocks).
function sourceInlineOf(
  target: SourceNode | readonly SourceNode[],
  settled: Settlements | null,
  dropTagChips: boolean,
  applyEdges: boolean,
): Inline {
  if (typeof target === "string") return normalizeInline([target]);
  if (!Array.isArray(target) && (target as SourceElement).markup !== undefined)
    return markupInline(target as SourceElement);

  const visit = (
    child: SourceNode,
    activeRetired: readonly string[] | null,
    inTextBlock: boolean,
    depth: number,
  ): RawNode[] => {
    if (typeof child === "string") return child ? [child] : [];
    const { tag, attrs } = child;
    if (
      SKIP_TAGS.has(tag) ||
      Object.hasOwn(attrs, "popover") ||
      (dropTagChips && (attrs.class ?? "").split(/\s+/).includes("lf-tag")) ||
      Object.hasOwn(attrs, "data-lf-gen") ||
      CHROME_CLASS.test(attrs.class ?? "") ||
      activeRetired?.includes(tag)
    )
      return [];
    if (tag === "br" || tag === "hr") return [" "];
    const block = !phrasing(child);
    const edge = (): RawNode | null =>
      block ? " " : inTextBlock ? null : { kind: "edge", depth, keep: false };
    const inlineTag = INLINE_TAGS.has(tag);
    const childDepth = inlineTag ? depth + 1 : depth;
    let inner: RawNode[];
    if (child.markup !== undefined) {
      if (tag === "code" && hasFormulaClass(attrs.class)) {
        const scratch = document.createElement("code");
        scratch.innerHTML = child.markup;
        const latex = scratch.textContent ?? "";
        inner = latex.trim() ? [latex] : [];
      } else {
        const parsed = markupInline(child);
        const wrapInline = (node: InlineNode): RawNode =>
          typeof node === "string"
            ? node
            : {
                kind: "el",
                tag: node.tag,
                children: node.children.map(wrapInline),
                attrs: node.attrs,
              };
        inner = !parsed
          ? []
          : typeof parsed === "string"
            ? [parsed]
            : parsed.map(wrapInline);
      }
    } else {
      const own = settled && attrs.id ? settled.get(attrs.id) : undefined;
      const nextRetired = own && own.tag === tag ? own.retires : activeRetired;
      const within = inTextBlock || TEXT_BLOCK_TAGS.has(tag);
      inner = [];
      for (const grand of child.children)
        inner.push(...visit(grand, nextRetired, within, childDepth));
    }
    if (inner.length === 0) return [];
    const out: RawNode[] = [];
    const before = edge();
    if (before !== null) out.push(before);
    if (inlineTag) {
      out.push({
        kind: "el",
        tag,
        children: inner,
        attrs: safeInlineAttrs(Object.entries(attrs), tag),
      });
    } else {
      out.push(...inner);
    }
    const after = edge();
    if (after !== null) out.push(after);
    return out;
  };

  const raw: RawNode[] = [];
  if (Array.isArray(target)) {
    for (const child of target as readonly SourceNode[])
      raw.push(...visit(child, null, !applyEdges, 0));
  } else {
    const node = target as SourceElement;
    const own = settled && node.attrs.id ? settled.get(node.attrs.id) : undefined;
    const startRetired = own && own.tag === node.tag ? own.retires : null;
    const inTextBlock = !applyEdges || TEXT_BLOCK_TAGS.has(node.tag);
    for (const child of node.children)
      raw.push(...visit(child, startRetired, inTextBlock, 0));
  }
  return resolveEdges(raw);
}

/** Pure inline reading of authored `Source` prose (for a widget echoing its own
 *  `children`, such as a gloss's phrase/card or an option's description), preserving
 *  phrasing adjacency while separating blocks and skipping popovers/chrome. */
export const sourceInline = (target: SourceNode | readonly SourceNode[]): Inline =>
  sourceInlineOf(target, null, false, false);

// The words that name an element, preserving safe inline markup: what the author wrote
// there, less a popover's, such as a gloss's explanation, and a tag chip's. A widget
// asks it to name one of its own parts, where `says` would hand back the widget's own
// declared labels along with the words — a picked row's mark is the page speaking, so
// it is in the reading a user points at and out of the row's name. They are read
// through `get`: a Source element's follow the settlements, and a drawn element's what
// `saysWith` follows.
export const named = (get: AtomRead, el: Node | SourceElement): Inline => {
  if (!("nodeType" in el)) return sourceInlineOf(el, settlementsWith(get), true, true);
  followWords(get, el);
  return inlineOfSegments(textNodesUnder(el, "named"), el);
};

// The page's reading is a function of its document and the user's settlements, so those
// say when it may change. Everything it is built out of is here: the page's words and
// their shape, the markers those words are read through, the vocabulary the markers mean
// something against, and the slots the decisions in force retire (`settlementsWith`).
// The walk's MutationObserver reports the first two, and the walk asks for the rest as it
// drains (`PageWalk`).
//
// Reported is not the same as read. The runtime's chrome lives in the same document —
// the floating panel, its views, the anchored comment box — and repaints on nearly
// every gesture: one drag-select release wrote 38 records, every one of them under
// `.lf-ui`, and each would have bought a walk the reading never needed. Each such surface
// is a Leaf surface (`LEAF_SURFACE`), in no document's reading (`readingDocument`), so its
// records are not read.
//
// `class` is in the filter for `.lf-ui`. `slot` and `name` are in it for slot
// assignment, and `name` assigns only on a `<slot>`: a chrome that rewrites the
// `name` of its `<details>` rows on every paint says nothing about any words. `id` says
// nothing about them either, but an anchor's section is found by it, so its changes
// are heard and reported apart from the reading (`hear`). The attributes a part of the
// page is named by (addressable-names.js, `ownNaming`) say nothing about the words
// either, and are heard only for what the page's filings read (`refiles`).
//
// What names an element by the authoring contract (addressable-names.js, `ownNaming`):
// a disclosure's summary, a figure's, table's or fieldset's caption, a control's
// <label>, and the attributes that name their own element. `for` and `type` name nothing
// themselves, but a change to either decides which <label> names a control.
export const SUMMARY = "summary";
export const CAPTIONS = "figcaption, caption, legend";
const NAMED_BY = ["label", "aria-label", "alt"];
const NAMING_ATTRIBUTES = [...NAMED_BY, "for", "type"];
const NAMES = [SUMMARY, CAPTIONS, "label", ...NAMED_BY.map((name) => `[${name}]`)].join(
  ", ",
);
const READING_MARKERS = [
  "class",
  "data-lf-said",
  "data-lf-gen",
  "data-lf-markdown-words",
  AUTHORED,
  "data-lf-projection",
  "data-lf-datum",
  "popover",
  "slot",
  "name",
  "contenteditable",
  "id",
  ...NAMING_ATTRIBUTES,
];
// The marks a widget draws on an item of its data besides its key, which name the item
// and where its value came from rather than move its words (records/projection/data.js,
// `datumMarks`).
const DATA_MARKS = [
  "data-lf-identity",
  "data-lf-datum-label",
  "data-lf-source",
  "data-lf-source-revision",
  "data-lf-value",
];
const WATCH_READING = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: [...READING_MARKERS, ...DATA_MARKS],
};
// The document whose reading a node stands in: a message's body, which is a document of
// its own (`authoredScope`), or the page's. A node in a Leaf surface outside any message
// is in none, since no document reads its words, and so is a node of the page's document
// outside its body, as the <head> Leaf writes a tab's title into. A node since taken off
// the page stood in the page's.
const DOCUMENTS = `${MESSAGE_BODY}, ${LEAF_SURFACE}`;
const readingDocument = (node: Node): Element | null => {
  const at = closestAcross(node, DOCUMENTS);
  if (at) return at.matches(MESSAGE_BODY) ? at : null;
  return node.isConnected && !under(node, pageDocument()) ? null : pageDocument();
};
// Whether text standing directly under `element` is in the reading of the document
// `scope`, with chrome counted from where that document's own walk frames it
// (`frameOf`): from the top for the page, from the body for a message.
const readsIn = (scope: Element): ((element: Element) => boolean) => {
  const frame = frameOf(scope);
  return (element) => READINGS.says(contextAt(element, frame));
};
// Whether a record moves what a walk reads where it lands (`hear`), given the
// settlements the reading was made under (`held`).
const movesWalk = (record: MutationRecord, held: Settlements | null) =>
  record.type !== "attributes" || namesSettlement(record, held) || markerMoves(record);
// Whether a record changes only text that no reading reads, as the key a text box's
// frame is lent at its corner is (records/field-frame.js, `.lf-compose-key`): its words change and
// no element comes or goes. Asked within the nearest frame over the text, which counts
// the fewest marks, so where that frame's readings all leave the text out, so does every
// reading framed further out. Only chrome (`.lf-ui`) leaves text out of the `unsilenced`
// reading, so text with none over it in its own tree is read without the climb. Text
// coming or going among a declared host's children can change what its slots draw, as
// the first assigned text takes the place of a slot's fallback, so that is a change too.
function textNoneRead(record: MutationRecord) {
  if (record.type === "attributes") return false;
  if (
    record.type === "childList" &&
    (declaresHost(isElement(record.target) ? record.target : null) ||
      ![...record.addedNodes, ...record.removedNodes].every(isText))
  )
    return false;
  const holder = isElement(record.target) ? record.target : record.target.parentElement;
  if (!holder?.closest(".lf-ui")) return false;
  const ctx = contextAt(holder, frameOf(holder));
  return !Object.values(READINGS).some((reads) => reads(ctx));
}
// Whether a record only puts in or takes out Leaf's own surfaces, as a widget seating a
// thread beside its lines does, which no walk reads (`LEAF_SURFACE`, `collect`), so it
// moves no reading: outside a declared host, where a child coming takes the place of a
// slot's fallback.
const surfacesOnly = (record: MutationRecord) =>
  movesOnlyLeaf(record) &&
  !declaresHost(isElement(record.target) ? record.target : null);
// A settlement is found by its holder's id (`retiredSlot`), so an id one names, coming or
// going, moves what the holder's slots say: one in force now, or one the reading was made
// under (`held`).
const namesSettlement = (record: MutationRecord, held: Settlements | null) => {
  const { target } = record;
  if (record.attributeName !== "id" || !isElement(target)) return false;
  const named = [target.id, record.oldValue];
  return [settlementsWith(readAtom), held].some((settled) =>
    named.some((id) => id !== null && settled?.get(id)?.tag === target.localName),
  );
};
// Whether an attribute record moves what the walk reads, wherever the target stands. A
// marker the walk reads at the element moves it (`enter`); a node's `slot` only among a
// declared host's children, and a `name` only on a slot of a declared tree, where each
// moves which slot shows which of the host's children. An id and the attributes a part
// is named by move none of its words (`renames`), nor do the marks naming a datum
// (`DATA_MARKS`).
const markerMoves = (record: MutationRecord) => {
  const { target } = record;
  if (
    !isElement(target) ||
    renames(record) ||
    DATA_MARKS.includes(record.attributeName ?? "")
  )
    return false;
  switch (record.attributeName) {
    case "class": {
      const was = (record.oldValue ?? "").split(/[\t\n\f\r ]+/);
      return was.includes("lf-ui") !== target.classList.contains("lf-ui");
    }
    case "slot":
      return declaresHost(target.parentElement);
    case "name":
      return (
        target.localName === "slot" && declaresHost(shadowHost(target.getRootNode()))
      );
    default:
      return true;
  }
};
const declaresHost = (host: Element | null) =>
  host !== null && declaredRoot(host) !== null;

// Where a part stands in a reading's words.
export type PartMark = { root: Element; at: number };
// A part a walk left out where it stands (`collect`), with how far through the outline
// the walk had come.
type Mark = PartMark & { heading: number };
type Collected = {
  segments: Segment[];
  chains: (CellChain | null)[];
  marks: Mark[];
  outline: WalkedOutline;
};
export type BlockRun = { block: Element | null; segments: Segment[] };
// The part a node stands in: the outermost part over it, or itself, climbing as the walk
// comes down (`readingParent`), so words a slot shows stand in the part the slot does.
// Null for a node in the frame.
export function readingPart(node: Node): Element | null {
  let part: Element | null = null;
  for (let at = node as Node | null; at; at = readingParent(at))
    if (isElement(at) && isPart(at)) part = at;
  return part;
}
// The parts under `element`, each once and in document order: the outermost part over
// each datum the element holds, so it costs what the element holds.
export function partsUnder(element: Element) {
  const found = new Set<Element>();
  for (const datum of queryAllUnder(element, PART)) {
    const part = readingPart(datum);
    if (part && part !== element && under(part, element)) found.add(part);
  }
  return found;
}
// Asks whether one of `nodes` stands over a node, climbing by `up`: each node a climb
// passes is answered once for all the asks, so asking it of a batch costs the batch.
function overOneOf(nodes: ReadonlySet<Node>, up: (node: Node) => Node | null) {
  const answered = new Map<Node, boolean>();
  return (node: Node) => {
    const climbed: Node[] = [];
    let over = false;
    for (let at = up(node); at; at = up(at)) {
      const known = answered.get(at);
      if (known !== undefined) {
        over = known;
        break;
      }
      climbed.push(at);
      if ((over = nodes.has(at))) break;
    }
    for (const at of climbed) answered.set(at, over);
    return over;
  };
}
const holdsSlot = (node: Node) =>
  isHTML(node, "slot") ||
  ((isElement(node) || isShadowRoot(node)) && node.querySelector("slot") !== null);
// Whether a record changes an element's id or an attribute a part is named by.
const renames = (record: MutationRecord) =>
  record.attributeName === "id" ||
  NAMING_ATTRIBUTES.includes(record.attributeName ?? "");
// A widget's data items change where one of an item's marks does, or where an item
// comes or goes, as itself or among what came or went, the declared shadow stages
// there included (`dataUnder`).
const DATA_ATTRIBUTES = ["data-lf-datum", "data-lf-projection", ...DATA_MARKS];
// Where `node`, come or gone, changed a widget's data, found in one visit of its tree
// and the declared stages under it: the widgets under it, itself included, whose tags
// declare bound data, every place it came or went, and every place anything under it
// came from (`moved`), since where that now stands the visit covers; null where it
// holds no item and nothing under it was one as the batch began, as an item whose
// marks the batch changed (`marked`) may have been.
function dataUnder(
  node: Element,
  moved: ReadonlyMap<Element, readonly Node[]>,
  marked: ReadonlySet<Node>,
) {
  let holds = false;
  const places: Node[] = [];
  treesUnder(node, (element) => {
    holds ||=
      marked.has(element) ||
      (element.hasAttribute("data-lf-datum") &&
        element.hasAttribute("data-lf-projection"));
    if (registry[element.localName]?.inputs) places.push(element);
    const { parentNode } = element;
    const here =
      element === node
        ? null
        : parentNode && isShadowRoot(parentNode)
          ? parentNode.host
          : parentNode;
    for (const place of moved.get(element) ?? [])
      if (place !== here) places.push(place);
    return stageOf(element);
  });
  return holds ? places : null;
}
// What holds `node` in the trees the data walk enters: its parent, or the host of the
// declared stage it tops.
const dataParent = (node: Node) =>
  isShadowRoot(node)
    ? stageOf(node.host) === node
      ? node.host
      : null
    : node.parentNode;
// What the readers that follow the page's filings (`followFiling`) read of its
// elements: the ids things are found by, and the outline's parts, its headings and what
// names a container (`NAMES`). A place found by
// its quote moves for those who read it as placement places it again, which it does
// once the words it holds are written anew or their element moves, whose live ranges
// the browser collapses as it leaves (records/thread/anchor-placement.js, `liveRanges`).
const FILED = `[id], ${HEADING}, ${HEADERS}, ${NAMES}`;
// Whether `node`, come or gone, changes what a filing reads: an element that is or
// holds one of those, none of it what Leaf generated, whose ids and names are Leaf's.
const refiles = (node: Node) =>
  isElement(node) &&
  !node.matches(GENERATED) &&
  (node.matches(FILED) ||
    [...node.querySelectorAll(FILED)].some((held) => !generatedOver(held, node)));
// Whether what changes under `element` is the page's, the author's or what a widget or a
// script draws, rather than what Leaf generated there, whose ids and names are Leaf's.
const filedHere = (element: Node) =>
  isElement(element) && !generatedOver(element, null);
const some = (nodes: NodeList, test: (node: Node) => boolean) =>
  Array.prototype.some.call(nodes, test);

/** The widget whose data `node` is part of: the nearest element up the composed tree,
 *  `node` aside, whose tag declares bound data (records/projection/data.js). */
export const dataOwner = (node: Element) => {
  for (let at = composedParentNode(node); at; at = composedParentNode(at))
    if (isElement(at) && registry[at.localName]?.inputs) return at;
  return null;
};
/** The data a widget drew, by key and by identity. */
export type DrawnData = {
  byKey: Map<string, Element[]>;
  byIdentity: Map<string, Element[]>;
};
// The data `source` draws as it stands, found in one search of the widget.
function drawnData(source: Element): DrawnData {
  const byKey = new Map<string, Element[]>();
  const byIdentity = new Map<string, Element[]>();
  const file = (
    index: Map<string, Element[]>,
    value: string | null,
    datum: Element,
  ) => {
    if (value === null) return;
    const filed = index.get(value);
    if (filed) filed.push(datum);
    else index.set(value, [datum]);
  };
  for (const datum of queryAllUnder(source, DATUM))
    if (dataOwner(datum) === source) {
      file(byKey, datum.getAttribute("data-lf-datum"), datum);
      file(byIdentity, datum.getAttribute("data-lf-identity"), datum);
    }
  return { byKey, byIdentity };
}

/** What one batch of the page's changes changed, as the walk tells whoever keeps a
 * record of where things stand in the page's words (`PageWalk`, `changes`), as anchor
 * placement keeps where each anchor stands (records/thread/anchor-placement.js): what
 * no reading shows besides the words themselves. `quotes` holds the quotes the index of
 * quotes keeps that the batch moved (readings/quote-search.js, `told`): whose copies, or
 * the words a resolution read beside one, it changed, even where the page then says
 * just what it said before, as where a text node is replaced by one holding the same
 * words, whose live ranges the DOM left in a tree no longer the page's; and those with
 * a copy under an element whose own id changed, which may now stand in another
 * section. `ids` holds the ids the page's elements gained or lost, since an anchor's
 * section is found by its id; they are read where `elementById` looks for one, the
 * light tree and the declared stages on it, which is not the walk's reach: the walk
 * passes over a declared host's light children no slot shows, and an id among them is
 * still found. `data` holds where a widget's data items changed: an item's marks, or an
 * item coming or going. A batch with all three empty says the page's words changed in
 * some other way, as a settlement does, or where no kept quote stands. */
export type WordsChange = {
  readonly quotes: ReadonlySet<string>;
  readonly ids: ReadonlySet<string>;
  readonly data: ReadonlySet<Node>;
};
// A change to how the whole page reads, as the vocabulary's, landed everywhere.
const EVERYWHERE: Landing<Region> = Object.freeze({
  written: new Set<Node>(),
  left: new Set<Node>(),
  regions: null,
  renamed: new Set<Element>(),
});

// What the walk keeps of the page's reading until it hears the page change (`Walk`):
// the frame's walk, which is the page's words outside its parts with a mark where each
// part stands (`collect`), and what readings made of it, each made as first asked.
type PageState = {
  frame: Collected;
  reading: PageReading | null;
  runs: (BlockRun | PartMark)[] | null;
  outline: OutlineReading | null;
  parts: readonly Element[] | null;
};
// One walk of the document, which its Layer holds (`PageWalk`): the observer of the
// page's words, the page's reading while it stands (`page`), the data each widget drew
// while no item of any changes (`data`), the vocabulary and
// settlements the reading was made under, the declared roots it watches, the refusals it
// has reported, the element each reading it made is of (`pieces`), and the quotes anchor
// placement keeps (`quotes`).
type Walk = {
  readonly observer: MutationObserver;
  readonly changes: PubSub.PubSub<WordsChange>;
  page: PageState | null;
  readonly data: Map<Element, DrawnData>;
  vocabulary: string | undefined;
  holders: Settlements | null;
  readonly watched: WeakSet<ShadowRoot>;
  readonly refusals: Set<string>;
  readonly pieces: WeakMap<PageReading, Element>;
  quotes: ReturnType<typeof createQuoteIndex<Segment, Region>> | null;
  // The keys a batch touched that the walk has yet to invalidate (`tellReaders`).
  readonly told: Set<unknown>;
  readonly tellTold: () => void;
};
// What the walk tells the readings that follow the page through `get`, by key in the
// document's keyed invalidation (base/state-atom.js, `followKeys`): each element over
// a change, up the tree the walk reads, so a slot's words reach the elements around
// the slot (`readingParent`); the element a change lands on itself, its own children,
// text or attributes rather than anything below it (`ownKey`); each id an element came
// or went with (`idKey`), in the page or inside Leaf's surfaces, where a scoped lookup
// finds a message's widget (`elementByIdWith`); and the page's filings where the batch
// changed what they read (`FILING`). The readings hear it after the script that heard
// the batch, so a reading that drains the walk inside another reading's computation
// invalidates nothing while it computes.
const idKey = (id: string) => `id:${id}`;
const ownIds = objectIds();
const ownKey = (element: Element) => `own:${ownIds(element)}`;
const FILING = "filing";
function tellReaders(
  walker: Walk,
  nodes: Iterable<Node>,
  ids: Iterable<string>,
  refiled: boolean,
) {
  const { told } = walker;
  const seen = new Set<Node>();
  for (const node of nodes) {
    let own: Node | null = node;
    while (own && !isElement(own)) own = readingParent(own);
    if (own) told.add(ownKey(own));
    for (let at: Node | null = node; at && !seen.has(at); at = readingParent(at)) {
      seen.add(at);
      if (isElement(at)) told.add(at);
    }
  }
  for (const id of ids) told.add(idKey(id));
  if (refiled) told.add(FILING);
  if (told.size) afterScript(walker.tellTold);
}

// Forgets the page's reading, what readings made of it and the data widgets drew.
function forgetPage(walker: Walk) {
  walker.page = null;
  walker.data.clear();
}
// What the walk heard in a batch of the page's records: the page's reading forgotten
// where a record moves what it reads, and what changed told to whoever keeps a record of
// the page's words (`WordsChange`). A record in a message's body, a Leaf
// surface or what has since left the page forgets nothing where it lands: no reading of
// a message is kept, chrome is in no document's reading, and the record of what left
// the page forgets where it stood. The changes still hear the text such a record took
// out, which may stand elsewhere in the page now (`written`). Text a record took out,
// or whose element's reading an attribute changed, as one a popover takes out of the
// reading or a slot moves, may have left the place it was read in (`left`).
function hear(walker: Walk, records: readonly MutationRecord[]) {
  if (!records.length) return;
  const page = pageDocument();
  let moved = false;
  const written = new Set<Node>();
  const left = new Set<Node>();
  const leaving = (text: Text) => {
    written.add(text);
    left.add(text);
  };
  const ids = new Set<string>();
  const renamed = new Set<Element>();
  const addedIds = new Set<Element>();
  const removedIds = new Set<Element>();
  // The ids that came, went or moved inside Leaf's surfaces, as a thread card's message
  // widget's `<tag>` is replaced when its place switches views, and the elements that
  // came or went there. A surface is in no document's reading, so only the readings that
  // follow an id hear these (`followId`), and nothing that keeps a record of the page's
  // words (`tell`).
  const surfaceIds = new Set<string>();
  const surfaceAdded = new Set<Element>();
  const surfaceRemoved = new Set<Element>();
  // The ids an element and what it holds bear, where an id is looked for
  // (`elementById`), scanning only outermost roots per batch.
  const idsUnder = (node: Element, into: Set<string>) => {
    if (node.id) into.add(node.id);
    for (const named of queryAllUnder(node, "[id]")) into.add(named.id);
  };
  // Whether the page changed what its filings read (`refiles`).
  let refiled = false;
  // Where a widget's data items changed, the items whose marks changed, and the
  // elements that came or went with each place they came or went, a move both, which
  // may hold some (`dataUnder`).
  const data = new Set<Node>();
  const marked = new Set<Node>();
  const cameOrWent = new Map<Element, Node[]>();
  // Where the batch changed what the walk reads (quote-search.js, `Landing`).
  const regions: Region[] = [];
  // Where the batch changed what a reading of an element reads, in any document: its
  // words and their shape, the attributes that name it, or its data's marks.
  const touched: Node[] = [];
  for (const record of records) {
    const { target } = record;
    const at = isShadowRoot(target) ? target.host : target;
    const reading = readingDocument(target);
    const moves = movesWalk(record, walker.holders);
    const reads =
      reading !== null &&
      (moves ||
        renames(record) ||
        DATA_ATTRIBUTES.includes(record.attributeName ?? "")) &&
      !textNoneRead(record) &&
      !surfacesOnly(record);
    if (reads) touched.push(at);
    if (
      record.type === "attributes" &&
      DATA_ATTRIBUTES.includes(record.attributeName ?? "")
    ) {
      data.add(at);
      marked.add(at);
    }
    if (record.type === "childList")
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (!isElement(node)) continue;
        const places = cameOrWent.get(node);
        if (places) places.push(at);
        else cameOrWent.set(node, [at]);
      }
    if (
      renames(record) &&
      isElement(target) &&
      target.isConnected &&
      !leafSurface(target) &&
      filedHere(target)
    )
      refiled = true;
    const surface = leafSurface(target);
    if (record.attributeName === "id" && isElement(target)) {
      const named = surface ? surfaceIds : ids;
      if (record.oldValue) named.add(record.oldValue);
      if (target.id) named.add(target.id);
      if (!surface) renamed.add(target);
    }
    if (record.type === "childList") {
      const added = surface ? surfaceAdded : addedIds;
      const removed = surface ? surfaceRemoved : removedIds;
      for (const node of record.addedNodes) if (isElement(node)) added.add(node);
      for (const node of record.removedNodes) if (isElement(node)) removed.add(node);
    }
    if (reading !== page || !moves || !reads) continue;
    if (target.isConnected) {
      moved = true;
      const region = regionsOf(record);
      if (region) regions.push(region);
      if (
        record.type === "childList" &&
        filedHere(at) &&
        (some(record.addedNodes, refiles) || some(record.removedNodes, refiles))
      )
        refiled = true;
    }
    if (record.type === "characterData") written.add(target);
    // The text the reading's own walk finds in what was taken out, or in an element whose
    // reading an attribute changed, where the page's passages can have stood: the
    // declared shadow trees it holds included, its own where it is a declared host,
    // which a walk handed the host would pass by.
    const departed =
      record.type === "childList"
        ? [...record.removedNodes]
        : record.type === "attributes" && target.isConnected
          ? [target]
          : [];
    for (const node of departed)
      if (isText(node)) leaving(node);
      else if (isElement(node)) walk(declaredRoot(node) ?? node, leaving);
  }
  // Looked under from the highest of them, across the stages the walk enters, so a
  // batch of nodes put one inside another costs what it holds rather than its square.
  // The widgets under the highest, and the places what it covers came or went, changed
  // too.
  const within = overOneOf(new Set(cameOrWent.keys()), dataParent);
  for (const node of cameOrWent.keys()) {
    const places = within(node) ? null : dataUnder(node, cameOrWent, marked);
    for (const place of places ?? []) data.add(place);
  }
  for (const [batch, into] of [
    [addedIds, ids],
    [removedIds, ids],
    [surfaceAdded, surfaceIds],
    [surfaceRemoved, surfaceIds],
  ] as const) {
    if (!batch.size) continue;
    const covered = overOneOf(batch, (at) => {
      const host = shadowHost(at);
      return host ? (declaredRoot(host) === at ? host : null) : at.parentNode;
    });
    for (const node of batch) if (!covered(node)) idsUnder(node, into);
  }
  if (moved) forgetPage(walker);
  else if (data.size) walker.data.clear();
  tellReaders(walker, touched, [...ids, ...surfaceIds], refiled);
  if (!moved && !ids.size && !data.size) return;
  tell(walker, { ids, data }, { written, left, regions, renamed });
}
const UNNAMED = Object.freeze({ ids: new Set<string>(), data: new Set<Node>() });
// Tells whoever keeps a record of the page's words what changed (`changes`): first the
// index of quotes, where the change landed, which answers with the kept quotes it moved
// (readings/quote-search.js, `told`). A subscriber waiting on the Stream hears it
// before the publication returns, so one that drains the walk in the task that made a
// change has heard it by the time the drain returns.
function tell(
  walker: Walk,
  { ids, data }: Pick<WordsChange, "ids" | "data">,
  landing: Landing<Region>,
) {
  const quotes = walker.quotes?.told(landing) ?? new Set<string>();
  PubSub.publishUnsafe(walker.changes, { quotes, ids, data });
}
// Where a change landed in the order the walk reads (`readingParent`), as the index of
// quotes is told it (quote-search.js, `Landing`): the nodes it put in, wrote or marked,
// first to last among one parent's children, or the place among a parent's children
// where it only took nodes out, after `after`, or first where that is null.
type Region =
  | { readonly parent: Node; readonly first: Node; readonly last: Node }
  | { readonly parent: Node; readonly after: Node | null; readonly first?: undefined };
// A region of one node: the node itself, as a text node written or an element marked.
const regionOf = (node: Node): Region | null => {
  const parent = readingParent(node);
  return parent ? { parent, first: node, last: node } : null;
};
// Where one record changed what the walk reads: the nodes it put in, where they still
// stand together; the place it took nodes out of; or, where what it put in has moved
// on or the place it took them from is gone, its target whole.
function regionsOf(record: MutationRecord): Region | null {
  const { target } = record;
  if (record.type !== "childList") return regionOf(target);
  const added = [...record.addedNodes].filter((node) => node.parentNode === target);
  const [first] = added;
  const last = added.at(-1);
  if (first && last && added.length === record.addedNodes.length) {
    const parent = readingParent(first);
    if (parent && readingParent(last) === parent) return { parent, first, last };
  } else if (!record.addedNodes.length) {
    const after = record.previousSibling;
    if (!after) return { parent: target, after: null };
    if (after.parentNode === target) return { parent: target, after };
  }
  return isShadowRoot(target) ? regionOf(target.host) : regionOf(target);
}
// The pieces of the page's reading `region` stands in, among those `kept` names
// (quote-search.js, `piecesOver`): each element over it, and the frame where no part
// stands over it.
function* piecesOver(region: Region, kept: (key: Element) => boolean) {
  const frame = pageDocument();
  let inPart = false;
  for (
    let at: Node | null = region.first ?? region.parent;
    at;
    at = readingParent(at)
  ) {
    if (!isElement(at)) continue;
    if (at === frame) {
      if (!inPart && kept(frame)) yield frame;
      return;
    }
    if (isPart(at)) inPart = true;
    if (kept(at)) yield at;
  }
}
// The node beside `node` among the children its reading parent reads: a slot's assigned
// nodes where it stands in a declared tree, else its light siblings.
function besideOf(node: Node, backwards: boolean): Node | null {
  const parent = readingParent(node);
  if (parent && isHTML(parent, "slot") && parent !== node.parentNode) {
    const assigned = parent.assignedNodes({ flatten: true });
    return assigned[assigned.indexOf(node) + (backwards ? -1 : 1)] ?? null;
  }
  return backwards ? node.previousSibling : node.nextSibling;
}
// The first or last of a parent's children the walk reads.
const endChild = (parent: Node, backwards: boolean): Node | null => {
  if (isHTML(parent, "slot") && shadowHost(parent.getRootNode())) {
    const assigned = parent.assignedNodes({ flatten: true });
    return (backwards ? assigned.at(-1) : assigned[0]) ?? null;
  }
  return backwards ? parent.lastChild : parent.firstChild;
};
// Thrown out of a walk once a reading beside a change holds as many letters as it needs.
const ENOUGH = Symbol("enough");
type Beside = {
  segments: Segment[];
  chains: (CellChain | null)[];
  // How many segments stood where each part the frame leaves out was met (`collect`).
  parts: number[];
  letters: number;
};
// The words around `region` in piece `key`'s reading, read in its order by the walk that
// reads the piece (`walk`, from `around` out), out to `reach` letters on each side or to
// the piece's own edge, with the words of the region itself: one reading of them, and the
// raw span of the region's words in it, empty where it only took words out. The frame
// leaves the parts out with a fence where each stands, as its own reading does
// (`collect`), and a piece of a part or datum reads them. So what a change costs to read
// is its own words and those of the widest quote on each side, however long the page is.
function around(region: Region, key: Element, reach: number): Around<Segment> {
  const frame = frameOf(key);
  const marksParts = key === pageDocument();
  const keeps = READINGS.says;
  // Reads `node` whole into `into`, last word first where `backwards`, or until it holds
  // `reach` letters where `bounded`.
  const read = (node: Node, into: Beside, backwards: boolean, bounded: boolean) => {
    let breakBefore = false;
    const take = (text: Text, ctx: ReadingContext) => {
      if (!keeps(ctx)) return;
      into.segments.push(segmentIn(text, ctx, !backwards && breakBefore));
      into.chains.push(ctx.cells);
      breakBefore = false;
      into.letters += spellingOf(text.data).length;
      if (bounded && into.letters >= reach) throw ENOUGH;
    };
    const broken = (ctx: ReadingContext) => {
      if (!keeps(ctx)) return;
      if (!backwards) breakBefore = true;
      else {
        const later = into.segments.at(-1);
        if (later) later.breakBefore = true;
      }
    };
    const left = (element: Element) => {
      if (element.matches(LEAF_SURFACE)) return true;
      if (!marksParts || !isPart(element)) return false;
      into.parts.push(into.segments.length);
      return true;
    };
    if (isText(node)) {
      const over = upFrom(node);
      if (over) take(node, textContext(node, contextAt(over, frame)));
    } else if (isElement(node) && !left(node))
      walk(node, take, left, broken, null, frame, contextAt(node, frame), backwards);
  };
  // The words on one side of the region, from `start` outward among its siblings and
  // then those of each node over it, up to the piece.
  const side = (start: Node | null, backwards: boolean): Beside => {
    const into: Beside = { segments: [], chains: [], parts: [], letters: 0 };
    try {
      for (let at = start; at; at = besideOf(at, backwards))
        read(at, into, backwards, true);
      for (let node: Node = region.parent; node !== key;) {
        const up = isShadowRoot(node) ? node.host : node;
        if (up === key || !readingParent(up)) break;
        for (let at = besideOf(up, backwards); at; at = besideOf(at, backwards))
          read(at, into, backwards, true);
        node = readingParent(up) as Node;
      }
    } catch (stop) {
      if (stop !== ENOUGH) throw stop;
    }
    return into;
  };
  // A region that is the piece itself has nothing of the piece beside it.
  const none = (): Beside => ({ segments: [], chains: [], parts: [], letters: 0 });
  const whole = region.first === key;
  const before = whole
    ? none()
    : region.first
      ? side(besideOf(region.first, true), true)
      : side(region.after, true);
  const after = whole
    ? none()
    : region.first
      ? side(besideOf(region.last, false), false)
      : side(
          region.after ? besideOf(region.after, false) : endChild(region.parent, false),
          false,
        );
  const within = none();
  if (region.first)
    for (let at: Node | null = region.first; at; at = besideOf(at, false)) {
      read(at, within, false, false);
      if (at === region.last) break;
    }
  // The words before are read last first, so they and where parts stood turn around.
  const count = before.segments.length;
  const segments = [
    ...before.segments.reverse(),
    ...within.segments,
    ...after.segments,
  ];
  const chains = [...before.chains.reverse(), ...within.chains, ...after.chains];
  const marks = [
    ...before.parts.map((at) => count - at),
    ...within.parts.map((at) => count + at),
    ...after.parts.map((at) => count + within.segments.length + at),
  ].map((at) => ({ root: key, at }));
  const reading = indexed(segments, chains, marks);
  const from = reading.segments[count]?.rawStart ?? reading.raw.length;
  const end = reading.segments[count + within.segments.length - 1];
  const to = within.segments.length && end ? end.rawStart + end.end - end.start : from;
  return { reading, from, to };
}
// Takes the changes the browser holds unreported, and forgets the page's reading where
// the vocabulary or a settlement moved since it was made, for a reading in the task
// that made a change, before the browser reports it.
function drain(walker: Walk) {
  hear(walker, walker.observer.takeRecords());
  const vocabulary = registry.$layer?.identity;
  // Read once: the reading depends on the settlements in force as it was made, which a
  // moved settlement forgets, not on every settlement on the page.
  const holders = settlementsWith(readAtom);
  if (vocabulary === walker.vocabulary && holders === walker.holders) return;
  // A new vocabulary can change what any element's markers mean, and the filing with
  // it; a reading of an element follows the redraw the new vocabulary brings.
  if (vocabulary !== walker.vocabulary) tellReaders(walker, [], [], true);
  walker.vocabulary = vocabulary;
  walker.holders = holders;
  forgetPage(walker);
  tell(walker, UNNAMED, EVERYWHERE);
}
// The page's reading as it stands, the changes not yet reported taken first: kept, or
// made by one walk of the page where a change forgot it.
function pageState(walker: Walk): PageState {
  drain(walker);
  return (walker.page ??= {
    frame: collect(pageDocument(), true),
    reading: null,
    runs: null,
    outline: null,
    parts: null,
  });
}
// The words under `within`, the frame's where none is named, as one reading with a way
// back to the nodes it came from (`indexed`), and the element it is of (`pieces`).
function textOf(walker: Walk, within: Element | null): PageReading {
  if (!within) {
    const page = pageState(walker);
    if (!page.reading) {
      page.reading = indexed(page.frame.segments, page.frame.chains, page.frame.marks);
      walker.pieces.set(page.reading, pageDocument());
    }
    return page.reading;
  }
  const { segments, chains } = collect(within, false);
  const reading = indexed(segments, chains);
  walker.pieces.set(reading, within);
  return reading;
}

export type PageWalkService = {
  /** Each batch of changes the walk hears to the page's words, its ids and its widgets'
   * data, in the order it heard them (`WordsChange`). A component hears them with a
   * Subscription, a Layer or Mount with the Stream itself. */
  readonly changes: Stream.Stream<WordsChange>;
  /** Takes the changes the browser holds unreported, for a reader in the task that made
   * them, and tells each on `changes` before it returns. */
  readonly drain: () => void;
  /** The page's reading as it stands, the changes not yet reported taken first. */
  readonly page: () => PageState;
  /** The words under `within`, read now, or the frame's, kept with the page's reading. */
  readonly text: (within: Element | null) => PageReading;
  /** The data `source` draws, kept until the page's words or any widget's data change. */
  readonly data: (source: Element) => DrawnData;
  /** Watches a declared shadow root the walk crosses into, as its document's words; true
   * where it wasn't yet watched. */
  readonly watchRoot: (root: ShadowRoot) => boolean;
  /** Reports a declared root's refusal once, and forgets the reading that crossed it. */
  readonly refuse: (refusal: Error) => void;
  /** The index of the quotes anchor placement keeps (readings/quote-search.js). */
  readonly quotes: Pick<
    ReturnType<typeof createQuoteIndex<Segment, Region>>,
    "trackQuotes" | "quoteCopies" | "findQuote"
  >;
};

/** The walk of the page's words, one for each document, which a scoped Layer of the
 * document's core services builds (document-root.js, `coreServicesLayer`) and closes
 * with the document's scope. It holds the MutationObserver over the body and each
 * declared shadow root the walk crosses into, the page's reading while no change has
 * moved it, with the runs of its blocks, its outline and the walks of the parts the
 * outline was asked about and the roots of its parts as each is first asked
 * (`PageState`), and tells what changed on `changes`. A reading of one
 * element walks that element whenever it is asked (`textNodesUnder`, `collect`). What
 * it keeps goes when the walk hears a change to the page's words or what they are read
 * through. Code outside Effect reaches it through
 * passages' functions, which look it up in the document's context (`pageWalk`).
 *
 * The browser tells the walk of a change a microtask late, so a reading in the task that
 * made one takes the records first (`drain`), in the one place every reading of the page
 * takes them (`pageState`); a reading of one element reads the elements as they stand
 * and needs none. */
export class PageWalk extends Context.Service<PageWalk, PageWalkService>()(
  "leaf/PageWalk",
) {
  static readonly layer = Layer.effect(
    PageWalk,
    Effect.gen(function* () {
      const serverClient = yield* ServerClient;
      const changes = yield* PubSub.unbounded<WordsChange>();
      yield* Effect.addFinalizer(() => PubSub.shutdown(changes));
      const walker: Walk = {
        observer: new MutationObserver((records) => void hear(walker, records)),
        changes,
        page: null,
        data: new Map(),
        vocabulary: undefined,
        holders: null,
        watched: new WeakSet(),
        refusals: new Set(),
        pieces: new WeakMap(),
        quotes: null,
        told: new Set(),
        tellTold: () => {
          const keys = [...walker.told];
          walker.told.clear();
          invalidateKeys(keys);
        },
      };
      walker.observer.observe(document.body, WATCH_READING);
      yield* Effect.addFinalizer(() => Effect.sync(() => walker.observer.disconnect()));
      // The settlements take words off the page or put them back, so the walk hears them
      // move as it hears the page's nodes, and tells what that moved (`drain`).
      yield* Stream.runForEach(Atom.toStream(settled.atom), () =>
        Effect.sync(() => drain(walker)),
      ).pipe(Effect.forkScoped({ startImmediately: true }));
      const quotes = createQuoteIndex<Segment, Region>({
        pieceKey: (text) => walker.pieces.get(text),
        // The reading its element has now: the frame's for the page's body, else the
        // element's own words; null where the page reads it no longer.
        pieceReading: (key) =>
          key === pageDocument()
            ? textOf(walker, null)
            : inPage(key)
              ? textOf(walker, key)
              : null,
        // Whether `text` is its element's reading as the page stands: the page's
        // reading the walk keeps, or the reading of an element in the page, which is
        // read as it is asked.
        current: (text, key) =>
          key === pageDocument() ? walker.page?.reading === text : inPage(key),
        stands: (key) => key === pageDocument() || inPage(key),
        piecesOver,
        place: regionOf,
        around,
        holdsSlot,
      });
      walker.quotes = quotes;
      return PageWalk.of({
        changes: Stream.fromPubSub(changes),
        drain: () => drain(walker),
        page: () => pageState(walker),
        text: (within) => textOf(walker, within),
        data: (source) => {
          drain(walker);
          let drawn = walker.data.get(source);
          if (!drawn) walker.data.set(source, (drawn = drawnData(source)));
          return drawn;
        },
        watchRoot: (root) => {
          if (walker.watched.has(root)) return false;
          walker.watched.add(root);
          walker.observer.observe(root, WATCH_READING);
          forgetPage(walker);
          // The root's words and ids join the page's reading.
          const ids = new Set<string>();
          for (const named of root.querySelectorAll("[id]")) ids.add(named.id);
          tell(walker, { ids, data: UNNAMED.data }, EVERYWHERE);
          // The root's words were filled before the walk watched it.
          tellReaders(walker, [root.host], [], true);
          return true;
        },
        refuse: (refusal) => {
          // Which trees the walk enters is what the vocabulary declares less what is
          // refused, so a refusal forgets the reading that crossed the root.
          forgetPage(walker);
          if (walker.refusals.has(refusal.message)) return;
          walker.refusals.add(refusal.message);
          serverClient.reportPageError(refusal);
          if (!pageUpgraded())
            window.dispatchEvent(
              new CustomEvent("lf-startup-failed", {
                detail: { reason: refusal.message, error: refusal, page: true },
              }),
            );
        },
        quotes,
      });
    }),
  );
}
// The document's walk, for code outside Effect: the one lookup of it in the document's
// context. Readers still outside Effect UI reach the walk only through the functions
// below; a Command, Layer or Mount takes it with `yield* PageWalk`.
const pageWalk = () => getService(PageWalk);

/** Takes the changes the browser holds unreported, for a reader in the task that made
 * them (`PageWalk`, `drain`). */
export const drainReading = () => pageWalk().drain();
/** Follows through `get` what the page draws at and under `node`, which the walk tells
 * as it hears a change land there (`tellReaders`): a reading of an element's words, its
 * data or what names it, as a widget or a script draws them. */
export const followDrawn = (get: AtomRead, node: Node) => {
  let at: Node | null = node;
  while (at && !isElement(at)) at = readingParent(at);
  if (at) followKeys(get, [at]);
};
// A widget's word that what it holds moved (`lf-layout`, lib/widget-events.js), heard
// at the element it bubbles to.
const laidOut = weakFamily((target: EventTarget) => eventInvalidation(target, LAYOUT));
/** Follows through `get` each time a widget at or under `target` says what it holds
 * moved (`LAYOUT`), as one that keeps its parts' labels in properties, or stages them in
 * its shadow tree, says where the walk hears nothing (`followDrawn`). */
export const followLayout = (get: AtomRead, target: EventTarget) =>
  void get(laidOut(target));
const laidOutAt = weakFamily((element: Element) =>
  eventInvalidation(element, LAYOUT, true),
);
/** Follows through `get` each time a widget says `element` itself moved (`LAYOUT`
 * dispatched at it), as one that changes an element's role says there, rather than a
 * word from below it. */
export const followLayoutAt = (get: AtomRead, element: Element) =>
  void get(laidOutAt(element));
/** Follows through `get` how `element` is put together: what it holds directly, text
 * among it, and its attributes, which the walk tells as a change lands on the element
 * itself rather than below it (`tellReaders`). A reading of whether an element holds
 * words of its own, or of the heading or caption it opens with, follows this; a
 * reading of its words follows all of them (`elementReading`). */
export const followOwn = (get: AtomRead, element: Element) =>
  followKeys(get, [ownKey(element)]);
/** Follows through `get` which element the page holds by `id`, which the walk tells as
 * an element bearing it comes or goes, in the page or inside Leaf's surfaces
 * (`tellReaders`). */
export const followId = (get: AtomRead, id: string) => followKeys(get, [idKey(id)]);
/** The element `elementById` finds by `id`, read through a `get` handed it, which
 * follows an element bearing the id coming or going (`followId`). Within `scope`, it
 * follows one there too where `scope` stands in Leaf's surfaces, as a thread card's
 * message does, whose widget's `<tag>` its place replaces as it switches views. */
export const elementByIdWith = (
  get: AtomRead | undefined,
  id: string,
  scope?: Element | null,
) => {
  if (get) followId(get, id);
  return elementById(id, scope);
};
/** Follows through `get` what the page's filings read, its ids, headings and what names
 * a part, which the walk tells as a change moves them (`tellReaders`), and the
 * settlements, which take some off the page: a reading of the page's outline, or of the
 * part of the page a node stands in. */
export const followFiling = (get: AtomRead) => {
  followKeys(get, [FILING]);
  settlementsWith(get);
};
/** The data a widget drew, by key and by identity, which every reader shares while no
 * item of any widget's data and none of the page's words changes (`PageWalk`, `data`),
 * the changes in the task that drew it taken first. */
export const widgetData = (source: Element) => pageWalk().data(source);

// A declared shadow stage is part of its document's words — `textNodesUnder` walks into
// one at its host's place in the string — and no observer crosses the boundary on its
// own. shadow-stage.js, which is the only door a `shadow` root is built through, hands
// each one here each time it stages it. The first time forgets the reading of the
// document the root stands in, which was read without it, and tells what the root
// brought as a change everywhere, its ids included (`watchRoot`); from then on the
// walk's observer reports the root's changes itself. The words it fills with may be ones
// the page already marked, which moving collapses each live range of the marks onto the
// host, so placement places them again in the stage as it hears the change
// (records/thread/anchor-placement.js, `hear`).
export function watchPassageRoot(root: ShadowRoot) {
  pageWalk().watchRoot(root);
}
// What the page says, once, as one string with a way back to the nodes it came from. Built
// per document state rather than per caller: every anchor a pass places is asking about the
// same document, and resolving each against its own fresh reading would let two marks in
// one pass answer for two different pages, since a widget can upgrade between them. Read
// per caller, it would also be built once for each thread a pass places, besides a tree
// walk feeding each, against the one read that replaces them.
//
// A pass is not the bound, though, because the passes are frequent and the walk grows with
// the page: the painter, the capture, Select mode and the selection surface each
// take one, and a drag-select takes one per pointer move. At a few thousand elements that
// is the better part of a second apiece, which is a page that stutters while it is only
// being read. So the walk keeps the reading until something it is built out of moves.
//
// `pageText()` is the frame's reading: the page's words outside its parts, with a fence
// where each part stands. A quote in prose never stands in a part, since every part is a
// datum, which the projection stamps a passage cell of its own (records/projection/data.js), and
// a selection whose words all lie in one datum is captured on that datum, and one that
// runs from one datum into another of the same drawing on the two
// (anchor-resolution.js, `anchorForPassage`). So prose is searched, captured and snapped
// in the frame alone. Only a passage across data reads parts' words together, with the
// frame's words between them (`runReading`).
//
// `within` asks for the words under one element, read alone with its edges as the
// reading's ends, so a neighbourhood read inside it stops there. A quote anchored in a
// datum is captured and found again in its datum's words alone, so finding one costs
// what the datum holds, read as it is asked. `within` is an element the page reading
// reaches, as a datum is: under a shadow root the page doesn't read, its reading would
// hold words the page skips, whose changes the walk doesn't hear.
export const pageText = (within: Element | null = null) => pageWalk().text(within);
// The reading of the piece a node stands in: its part's, or the frame's.
export const readingHolding = (node: Node) =>
  pageText(inPage(node) ? readingPart(node) : null);
// The words from datum `first` through `last`, a later datum its widget drew from the
// same value, read as one passage cell: a passage across a widget's data, as a drag
// across lines of a diff holds, is captured and found again in these words
// (anchor-resolution.js, `anchorForPassage`). The page's reading fences every datum as
// a cell of its own, since each is a fact its widget may redraw or reorder, and fences
// fields and generated words inside a datum the same way. This reading has no fence at
// all: the run is read only to find again a passage a selection over the same words
// made. It reads the parts it covers and the frame's words
// between them (`segmentsIn`), and is read afresh each time it is asked.
export function runReading(first: Element, last: Element): PageReading {
  const segments = segmentsIn(
    new StaticRange({
      startContainer: first,
      startOffset: 0,
      endContainer: last,
      endOffset: last.childNodes.length,
    }),
  );
  return indexed(
    segments,
    segments.map(() => null),
  );
}
// The words of a message's body (`authoredScope`), a document of its own, read by the
// page's rules for words (`textNodesUnder`) as one passage cell: the reading a passage
// in the message is told apart from its other copies in (`passageIn`, `findQuote`). It
// is read afresh each time it is asked.
export function messageReading(body: Element): PageReading {
  const segments = textNodesUnder(body);
  return indexed(
    segments,
    segments.map(() => null),
  );
}
// The words on each side of the passage `segments` that tell it apart in `reading`:
// the context a short unique quote keeps, widened until `find`, given it, finds this
// very passage, or until the reading's edges are reached, where the passage is
// `detached`. Both sides are written, an empty one where the passage meets a fence,
// since an absent side says nothing of the neighbours (`findQuote`). The quote
// discards boundary whitespace, so the passage found is this one
// where its first character is the passage's first (`units`, `readingFrom`) and its
// last the passage's last, whatever cosmetic spaces the selection held. Anchor capture
// asks it of the page's reading (anchor-resolution.js, `anchorForPassage`), and a
// selection in a message of the message's (`passageIn`).
export function passageContext(
  reading: PageReading,
  segments: readonly Segment[],
  units: readonly TextUnit[],
  find: (context: { prefix?: string; suffix?: string }) => readonly Segment[],
): { prefix: string; suffix: string; detached?: true } {
  const [start, stop] = spanIn(reading, segments);
  const from = units[0]?.start;
  const to = units.at(-1)?.end;
  for (let width = CONTEXT; ; width *= 2) {
    const prefix = cut(neighbourhood(reading, start, width, true), -width, Infinity);
    const suffix = cut(neighbourhood(reading, stop, width, false), 0, width);
    const context = { prefix, suffix };
    const found = find(context);
    const first = found[0];
    const last = found.at(-1);
    if (
      first &&
      last &&
      from &&
      to &&
      first.node === from.node &&
      first.start === from.offset &&
      last.node === to.node &&
      last.end === to.offset
    )
      return context;
    if ([...prefix].length < width && [...suffix].length < width)
      return { ...context, detached: true };
  }
}
// The words from `from` to `to` in `reading` as a passage no anchor names, as words
// selected in a message: their quote, with the context that tells them apart there
// (`passageContext`), and where the quote starts (`at`); null where none does, so the
// passage is found again by the quote rules alone (`findQuote`), never by an offset
// among copies.
export function passageIn(reading: PageReading, from: number, to: number) {
  const segments = spanOf(reading, from, to);
  const { text: quote, units } = readingFrom(segments);
  if (!quote) return null;
  const find = (context: { prefix?: string; suffix?: string }) =>
    findQuote(reading, quote, context);
  const { detached, ...context } = passageContext(reading, segments, units, find);
  return detached ? null : { quote, ...context, at: spanIn(reading, find(context))[0] };
}
// The roots of the page's parts, in reading order.
export function readingParts() {
  const page = pageWalk().page();
  return (page.parts ??= Object.freeze(page.frame.marks.map(({ root }) => root)));
}
/** One element's words in `reading`, read through `get`, which follows what they are read
 * from besides the element's nodes (`followWords`); code that reads once passes
 * `readAtom`. Each read walks the element. */
export const elementReading = (
  get: AtomRead,
  element: Element,
  reading: Reading = "says",
) => {
  followWords(get, element);
  return quoteFrom(textNodesUnder(element, reading));
};
export const elementInlineReading = (
  get: AtomRead,
  element: Element,
  reading: Reading = "says",
): Inline => {
  followWords(get, element);
  return inlineOfSegments(textNodesUnder(element, reading), element);
};
// The walk itself, over the page's words under `root`, by the page's rules for any root
// the page reading reaches (`walk`, `frame`): each word's segment, with its cell chain and
// whether a break stood before it, and the outline the walk records. A root outside the
// page, such as a widget in a message the panel shows, holds none of the page's words.
// With `marksParts`, as the frame is read, each part is left out where it stands, marked
// with how far through the words and the outline the walk had come. A root starts in the
// context the page reads it in, a popover over it included, so a part read alone says
// what the whole says there.
function collect(root: Element, marksParts: boolean): Collected {
  const segments: Segment[] = [];
  const chains: (CellChain | null)[] = []; // the cell candidates over each segment, nearest first
  const marks: Mark[] = [];
  const keeps = READINGS.says;
  let breakBefore = false;
  const outline = outlineFold();
  const start = inPage(root) ? contextAt(root, null) : null;
  if (start)
    walk(
      root,
      (node, ctx) => {
        if (!keeps(ctx)) return;
        segments.push(segmentIn(node, ctx, breakBefore));
        breakBefore = false;
        chains.push(ctx.cells);
      },
      (child, ctx) => {
        if (child.matches(LEAF_SURFACE)) return true;
        if (!marksParts || !isPart(child)) return false;
        const inner = enter(ctx, child);
        outline.enter(child, inner, true);
        marks.push({ root: child, at: segments.length, heading: outline.count() });
        outline.enter(child, inner, false);
        return true;
      },
      (ctx) => {
        if (keeps(ctx)) breakBefore = true;
      },
      outline.enter,
      null,
      start,
    );
  return { segments, chains, marks, outline: outline.read() };
}
// Words in reading order as one string with a way back to the nodes they came from: a
// space or an edge between each two (`spacedFrom`), and a fence wherever the passage cell
// they stand in changes, and where a part the frame leaves out stands (`marks`).
function indexed(
  segments: readonly Segment[],
  chains: readonly (CellChain | null)[],
  marks: readonly PartMark[] = [],
): PageReading {
  // Generated page-words are their own passage cells: the generated element a word of
  // the reading stands in, since its module may rewrite them (`opaque`).
  const dynamicWords = new Set();
  for (const { gen } of segments) if (gen) dynamicWords.add(gen);
  // A segment's cell is the nearest candidate over it that fences. The chain crosses
  // the shadow boundary (upFrom), and that is what keeps a `shadow` widget fenced.
  // The parts were remembered off the light DOM before any module ran, so nothing
  // inside a shadow tree is among them; a chain that stopped at the root would put a
  // diff's lines in no cell at all, which reads as ordinary page prose and lets a quote
  // run from the paragraph above straight into the first changed line. One move further
  // up finds the host, which is the opaque root it always was.
  const cellOf = (chain: CellChain | null | undefined) => {
    for (let at = chain; at; at = at.up)
      if (opaque(at.el) || at.editing || dynamicWords.has(at.el)) return at.el;
    return null;
  };

  const texts: string[] = [];
  const indexed: IndexedSegment[] = [];
  const positions = new WeakMap(); // text node -> its offset-zero position in raw
  const fences = new Set<number>();
  let length = 0;
  let previousCell: Element | null = null;
  const parted = new Set(marks.map(({ at }) => at));
  for (const [k, seg] of segments.entries()) {
    const cell = cellOf(chains[k]);
    if (k === 0) {
      if (cell || parted.has(0)) fences.add(0);
    } else {
      if ((cell !== previousCell && (cell || previousCell)) || parted.has(k))
        fences.add(length);
      // A space where the reading reads one (`readSegments`), else an edge.
      const previous = segments[k - 1] as Segment;
      const spaced = spacedFrom(seg, previous);
      texts.push(spaced ? " " : EDGE);
      length += 1;
    }
    // The walk's segment takes its place in `raw` itself, so a reading holds one object
    // for each of its text nodes rather than two: Chromium's heap held 5 MB less for
    // each 4.6 MB text document opened.
    const placed = seg as IndexedSegment;
    placed.rawStart = length;
    indexed.push(placed);
    positions.set(seg.node, length - seg.start);
    texts.push(seg.node.data);
    length += seg.end - seg.start;
    previousCell = cell;
  }
  if (previousCell || parted.has(segments.length)) fences.add(length);
  return {
    raw: texts.join(""),
    positions,
    fences: [...fences].sort((a, b) => a - b),
    segments: indexed,
  };
}
// A document's outline, recorded by the walk that reads it, in composed reading order:
// its headings, Leaf's chrome aside, so a slot's fallback replaced by what is assigned
// to it is none; and, for each element the walk enters, what stood over it as the walk
// reached it (`Over`): for each container out from it, the last heading met so far that
// heads that container (`headed`). Each container's record is replaced, never changed,
// when a heading arrives in it, and so is the record of each container still open inside
// it, as a header is around the title that heads what holds the header, so what an
// element was given stays as it was and what comes after stands under the heading. And for
// each heading, the nearest heading of a higher rank before it in the same container
// (`above`), as a reader takes a flow of h2s to stand under the h1 over them.
// records/thread/placement.js reads names and parts from it (`partOver`, `partTrail`).
const outlineFold = () => {
  const outline: Element[] = [];
  const at = new Map<Element, number>();
  const over = new Map<Element, Over | null>();
  const above = new Map<Element, Element | null>();
  // Each container's headings still open to a later one of a lower rank, highest first.
  const ranks = new Map<Element | null, Element[]>();
  const open: { element: Element; state: Over }[] = [];
  return {
    enter(element: Element, ctx: ReadingContext, entering: boolean) {
      if (!entering) {
        open.pop();
        return;
      }
      over.set(element, open.at(-1)?.state ?? null);
      if (element.matches(HEADING) && !ctx.chrome) {
        at.set(element, outline.length);
        outline.push(element);
        const container = headed(element);
        const holder = open.findLastIndex((frame) => frame.element === container);
        for (let depth = holder; depth >= 0 && depth < open.length; depth++) {
          const frame = open[depth] as { element: Element; state: Over };
          frame.state =
            depth === holder
              ? { ...frame.state, heading: element }
              : { ...frame.state, up: open[depth - 1]?.state ?? null };
        }
        const higher = ranks.get(container) ?? [];
        while (
          higher.length &&
          headingRank(higher.at(-1) as Element) >= headingRank(element)
        )
          higher.pop();
        above.set(element, higher.at(-1) ?? null);
        higher.push(element);
        ranks.set(container, higher);
      }
      const up = open.at(-1)?.state ?? null;
      open.push({ element, state: { container: element, heading: null, up } });
    },
    read: (): WalkedOutline => ({ outline: Object.freeze(outline), at, over, above }),
    // How many headings the walk has recorded so far.
    count: () => outline.length,
  };
};
/** The outline of the document `scope` (`authoredScope`): the page's, put together from
 * the frame's walk and its parts' (`wholeOutline`) and kept with the page's reading, or
 * a message's, walked as it is asked. */
export function documentOutline(scope: Element): OutlineReading {
  if (scope !== pageDocument(scope.ownerDocument)) return outlineReading(scope);
  const page = pageWalk().page();
  return (page.outline ??= wholeOutline(page.frame));
}
function outlineReading(root: Element): OutlineReading {
  const outline = outlineFold();
  walk(root, () => {}, null, null, outline.enter);
  return outline.read();
}
// The page's outline, put together from the frame's walk and its parts': the frame's,
// with the headings of each part holding one spliced in at its mark. What stood over an
// element in a part is the part's own walk's record of it under what stood over the
// part's root in the frame (`joined`), so a part is walked for its outline only where it
// holds a heading or someone asks what stands over an element in it, and at most once
// for the outline, which keeps each part's walk with it (`walked`). A part's headings
// head nothing outside it, since no part is a heading or a header (`PART`), and none
// outside it stands in a container inside it, so the walks record what one walk of the
// page would.
function wholeOutline(frame: Collected): OutlineReading {
  const walked = new Map<Element, Collected>();
  const partWalk = (root: Element) => {
    let part = walked.get(root);
    if (!part) walked.set(root, (part = collect(root, false)));
    return part;
  };
  const outline: Element[] = [];
  let from = 0;
  for (const { root, heading } of frame.marks) {
    if (!holdsHeading(root)) continue;
    const headings = partWalk(root).outline.outline;
    if (!headings.length) continue;
    outline.push(...frame.outline.outline.slice(from, heading));
    from = heading;
    outline.push(...headings);
  }
  outline.push(...frame.outline.outline.slice(from));
  const spliced = outline.length > frame.outline.outline.length;
  const overIn = (element: Element): Over | null | undefined => {
    const part = readingPart(element);
    if (!part || part === element) return frame.outline.over.get(element);
    return joined(
      partWalk(part).outline.over.get(element),
      part,
      frame.outline.over.get(part) ?? null,
    );
  };
  const aboveIn = (heading: Element) => {
    const part = readingPart(heading);
    return part ? partWalk(part).outline.above : frame.outline.above;
  };
  return {
    outline: spliced ? Object.freeze(outline) : frame.outline.outline,
    at: spliced
      ? new Map(outline.map((heading, index) => [heading, index]))
      : frame.outline.at,
    over: { get: overIn },
    above: {
      has: (heading) => aboveIn(heading).has(heading),
      get: (heading) => aboveIn(heading).get(heading),
    },
  };
}
// A record a part's own walk made, which started at its root with nothing
// over it, standing under what stood over the root in the walk that reached it (`top`).
const joined = (
  state: Over | null | undefined,
  root: Element,
  top: Over | null,
): Over | null | undefined =>
  state && {
    ...state,
    up: state.container === root ? top : (joined(state.up, root, top) ?? null),
  };
// Whether a heading stands in a part, in a declared shadow tree under it, or among what a
// slot in either shows, found natively: most parts of data hold none, and need no walk
// for the outline. One that does holds a heading of the outline as its walk records.
function holdsHeading(root: Element) {
  const heading = (element: Element) =>
    element.matches(HEADING) || element.querySelector(HEADING);
  const holds = (scope: Element | ShadowRoot) =>
    scope.querySelector(HEADING) !== null ||
    [...scope.querySelectorAll("slot")].some((slot) =>
      slot.assignedElements({ flatten: true }).some(heading),
    );
  return partScopes(root).some(holds);
}
// The trees a part's words stand in, found natively rather than walked: the part's own
// and each declared shadow tree under it. What a slot in either shows belongs to the part
// too, wherever that node sits in the light tree.
const partScopes = (root: Element): (Element | ShadowRoot)[] => [
  root,
  ...liveStages().filter(
    (stage) => declaredRoot(stage.host) === stage && readingUnder(stage.host, root),
  ),
];
/** The elements `selector` names in the page's trees (`partScopes`), in reading order.
 * A climb from each element keeps it only where the page reading reaches it and reads
 * its words there (`walkedTo`, `readsIn`), so an element in a Leaf surface is left out.
 * Each call queries the page afresh. */
export function readingElements(selector: string): Element[] {
  const root = pageDocument();
  const reads = readsIn(root);
  return partScopes(root)
    .flatMap((scope) => [...scope.querySelectorAll(selector)])
    .filter(
      (element) => !leafSurface(element) && walkedTo(element, root) && reads(element),
    )
    .sort(readingOrder);
}
// Whether the walk down from `root` reaches `node` (`readingChildren`): not where a light
// child of a host stands whose declared tree the walk reads in their place.
const walkedTo = (node: Node, root: Element) => {
  for (let at = node; at !== root;) {
    const up = readingParent(at);
    if (!up) return true;
    if (isElement(up) && declaredRoot(up) && at.parentNode === up) return false;
    at = up;
  }
  return true;
};
// The container a heading heads, from where it stands on: what holds it, or what holds
// the `header` or `hgroup` it stands in, an `hgroup` in a `header` included, as naming's
// leading title reads them (addressable-names.js) and as HTML's outline reads a page's
// title in its header heading the page's sections. What holds it is what the walk that records the
// outline came down from (`readingParent`): a slot for a heading assigned to one, so a
// heading a widget's tree draws in its slot heads what is drawn after it there, and a
// declared root's host for a heading at the top of that root.
const holder = (node: Element): Element | null => {
  const at = readingParent(node);
  return shadowHost(at) ?? (isElement(at) ? at : null);
};
export const headed = (heading: Element) => {
  let at = holder(heading);
  while (at?.matches(HEADERS)) at = holder(at);
  return at;
};
// The page's text blocks in reading order, each with the run of the reading's segments it
// holds there, from the frame and from each part `reads` answers true for: a reader of
// what the user sees reads no part they can't see. A datum splits its parent's words, so
// a block can hold a run on each side of one. The frame's are kept with the page's
// reading, and each part's are read as they are asked.
export function pageRuns(reads: (part: Element) => boolean): BlockRun[] {
  const page = pageWalk().page();
  const own = (page.runs ??= runsOf(page.frame.segments, page.frame.marks));
  return own.flatMap((run) =>
    !("root" in run)
      ? [run]
      : reads(run.root)
        ? (runsOf(collect(run.root, false).segments, []) as BlockRun[])
        : [],
  );
}
function runsOf(segments: readonly Segment[], marks: readonly PartMark[]) {
  const runs: (BlockRun | PartMark)[] = [];
  let run: BlockRun | null = null;
  let m = 0;
  segments.forEach((segment, at) => {
    for (let mark = marks[m]; mark && mark.at <= at; mark = marks[++m]) {
      runs.push(mark);
      run = null;
    }
    if (!run || run.block !== segment.block)
      runs.push((run = { block: segment.block, segments: [] }));
    run.segments.push(segment);
  });
  runs.push(...marks.slice(m));
  return runs;
}
// The frame's part marks in reading order, for readers that interleave parts with the
// frame's words (`pageMatches` in passage-search.js).
export const framePartMarks = (): readonly PartMark[] => pageWalk().page().frame.marks;

// Where a passage's segments start and stop in that reading, as [start, stop). A passage
// is `{node, start, end}` segments and every question about the region it covers is asked
// in the reading's own coordinates, so the join between the two is one function — the
// capture writing an anchor's neighbours and the snap widening a drag both ask it. No
// segments is the document's own start: a selection that covers no quotable character has
// a position and no extent.
export function spanIn(
  reading: PageReading,
  segments: readonly Segment[],
): [number, number] {
  const first = segments[0];
  const last = segments.at(-1);
  const position = (node: Text) => {
    const offset = reading.positions.get(node);
    if (offset === undefined)
      throw new RangeError("A passage must belong to the page reading it is placed in");
    return offset;
  };
  const start = first ? position(first.node) + first.start : 0;
  return [start, last ? position(last.node) + last.end : start];
}

export function findEach(
  text: string,
  strings: Iterable<string>,
): Map<string, number[]> {
  const found = new Map<string, number[]>();
  for (const string of strings) found.set(string, []);
  eachPlace(
    text,
    [...found.keys()].filter(Boolean).map((string) => [string, string] as const),
    (string, start) => found.get(string)?.push(start),
  );
  return found;
}

// A quote's copies in a reading, and the one an anchor names, asked of the walk's index
// of quotes (readings/quote-search.js, `createQuoteIndex`).
export const quoteCopies = (
  text: PageReading,
  quote: string,
  within?: Element | null,
) => pageWalk().quotes.quoteCopies(text, quote, within);
export const findQuote = (
  text: PageReading,
  quote: string,
  anchor: { prefix?: string; suffix?: string },
  within?: Element | null,
) => pageWalk().quotes.findQuote(text, quote, anchor, within);
