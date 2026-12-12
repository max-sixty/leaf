/* The page's one DOM reading and quote resolver.

   Passages use one representation: ordered segments `{node, start, end}` over composed
   text. `textNodesUnder` produces the segments, and quote capture, quote resolution,
   reading position, element labels, and version-comparison readings all use them. Never
   introduce another text walk for one of those jobs: the page's words are `pageText()`
   (its `segments`, and its blocks `pageRuns()`), the part of them under one element is
   `pageText(el)`, and one element's own words are `elementReading(get, el, "says" |
   "wrote" | "named")`; each is kept until what it was read from changes. Each segment also
   carries the `block` its words read in, their typographic `textBlock`, and the
   generated element (`gen`) they stand in, which the walk knew on its way down. A datum
   starts a reading block without inserting whitespace into inline text; a cut segment
   keeps these facts.

   The readings are intentionally different:

   - `says` is what the rendered page tells the user. It includes module-generated
     words declared as part of the page, and leaves out an authored popover's words,
     which stand apart until shown (`POPOVER`). A behavior module reads
     authored or user-facing words with `says`, never raw `textContent`.
   - `wrote` is what the author placed in the version. It excludes generated runtime
     and widget words and is appropriate for version comparison.
   - `named` is `wrote` less a popover's words: the words that name an element, as a
     heading names its section.

   Both are bounded by the root they are handed. `.lf-ui` says the runtime built a node
   rather than the author, and a reading rooted at the document takes that straight.
   Rooted at an element it is a different sentence, and the difference is the whole of
   what a widget in a message needs: such a widget stands inside the floating panel, so
   the panel is `.lf-ui` over every word it says, and an unbounded reading has it saying
   nothing at all. Chrome above the root is not the root's apparatus; chrome inside it
   still is. A page-rooted walk does not move.

   Keep them as named readings. A boolean passed to one ambiguous reader makes callers
   choose semantics at each call site.

   The page's reading is kept in pieces, the frame, each datum that is a part and each
   widget a module draws, a stretch whose words the frame reads in place (`Piece`), and
   every caller shares each piece until it changes underneath, so a change walks again
   only the piece it lands in, and a reader reads only the pieces it needs: `pageText()`
   is the frame's, where prose stands, `pageText(part)` a part's, and the reading place
   reads the parts in view. The document reports its own changes, so
   anything else the reading is built out of has to say so here: `watchPassageRoot` for
   a declared shadow stage the walk crosses into, and the registry generation, which
   `pageText` reads each time. A mounted widget fences by its declaration (`opaque`),
   and the drawing that mounts it is a change to the document. A new input with no door is a reading that goes stale
   silently — the mark lands on the words the page used to say. The reverse holds too: a change lands where the walk
   reads or it is no change to the reading, by the walk's own rules (`contextAt`), so
   the runtime repainting its chrome does not cost the page a walk. A message's body is a
   document of its own (`authoredScope`) with a reading of its own, and a change, a
   fence or a stage registered there forgets that reading and leaves the page's.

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
   A module writes the said marker on its words; `offer` writes the control marker.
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

   Hit testing asks two different questions. `elementFromPointAcross` and `markAt`
   (anchor-resolution.js) may descend into a declared shadow root when the exact marked
   text matters.
   `aimedTarget` (annotations/composing/aim.js) may keep document retargeting when the host is the
   addressable element. Choose the reading by the question, not by convenience.

   The page's widget inventory remains the document's declared inventory. Do not
   silently discover nested widget families inside shadow roots as new top-level
   content. */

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
  frameOf,
  GENERATED,
  generatedNode,
  generatedOver,
  inChrome,
  isWidgetHost,
  MESSAGE_BODY,
  SAID,
  UI_MARKS,
  inUi,
  uiInside,
} from "../base/ui-marks.js";
import { authoredHolder, drawingWidget } from "../base/widget-roots.js";
import { keptEach, unkept, version } from "../state/kept.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { liveStages, stageOf } from "../dom/arrivals.js";
import {
  declaredIn,
  declaredRoot,
  refuseShadowRoot,
  queryAllUnder,
} from "../dom/shadow.js";
import { registry, upgrades } from "../state/registry.js";
import {
  PAGE_PAINT_ATTRIBUTE,
  pagePresented,
  pageUpgraded,
} from "../base/page-paint.js";
import { LayerClient } from "../transport/layer-client.js";
import { getService } from "../base/document-context.js";
import { drawsUnder } from "../dom/widget-elements.js";
import {
  applicationState,
  documentChangesAtom,
  presentDocument,
  presentDocumentReaders,
} from "../state/semantic-state.js";
import {
  CLOSING,
  CONTEXT,
  OPENING,
  PHRASING,
  TEXT_BLOCK,
  marks,
} from "../state/kernel-facts.js";
import { DATA_BODY } from "./syntax.js";
import {
  EDGE,
  cut,
  firstPassing,
  linesFrom,
  neighbourhood,
  readSegments,
  spacedFrom,
  spanOf,
} from "./segment-text.js";
import { createQuoteIndex, eachPlace } from "./quote-search.js";
import type {
  IndexedRawSegment,
  RawSegment,
  SearchableReading,
  TextUnit,
  Visit,
} from "./segment-text.js";
import type { SourceElement, SourceNode } from "../state/page-source.js";
import type { Decision } from "../state/registry.js";
import type { Version } from "../state/kept.js";

type CellChain = { el: Element; editing: boolean; up: CellChain | null };
type ReadingContext = {
  chrome: boolean;
  silenced: boolean;
  markedGen: boolean;
  generated: boolean;
  popover: boolean;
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
// A passage is a list of {node, start, end} segments, and everything that reads the page's
// text speaks in them: the search for a quote, the capture of one, the landmark a version
// change rides on, the version comparison's block keys. One shape means one answer to what the
// page says. A second answer can disagree with the first — what a selection rendered as
// versus what the document holds — so there is no room for one.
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
// document — the honoring version is what finally drops it — but the user has
// removed it, and the live view is the version plus their decisions. Text nobody can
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
// `settlements` is that reading per holder id: its tag, and the tags its outcome
// in force retires.
// It is a selection of the publication, one per registry, so it moves only when a
// settlement does, and a paint that reads a passage's words repaints for a decision
// rather than for every widget's state. `settledKey` names it, so the page reading is
// forgotten exactly when it changes (`catchUpReading`).
let settledSelection: ReturnType<typeof applicationState.select<Settlements>> | null =
  null;
let settledDecisions: Record<string, Decision> | undefined;
let settled: Settlements | null = null;
let settledKey = "[]";
export function settlementsWith(get: AtomRead) {
  if (settledDecisions !== registry.$decisions || !settledSelection) {
    const decisions = (settledDecisions = registry.$decisions);
    settledSelection = applicationState.select((root) => {
      const holders: Map<string, { tag: string; retires: readonly string[] }> =
        new Map();
      for (const [id, { state }] of root.effective.widgets) {
        const tag = root.document.authored.get(id)?.tag;
        const decision = tag === undefined ? undefined : decisions?.[tag];
        // A decision verb's state is an action value, which carries the detail.
        const outcome =
          decision &&
          (state[decision.verb] as { detail?: { outcome?: string } } | undefined)
            ?.detail?.outcome;
        const retires = outcome ? decision.retires[outcome] : null;
        if (tag !== undefined && retires?.length)
          holders.set(id, { tag, retires: [...retires] });
      }
      return holders;
    });
  }
  const next = get(settledSelection.atom);
  if (next !== settled) {
    settled = next;
    settledKey = JSON.stringify([...settled]);
  }
  return settled;
}
/** Follows through `get` what the page's words are read from besides its nodes, which
 * the walk reads untracked: the page as it is presented (`presentDocument`) and the
 * settlements, which take words off the page. Each reader of words that takes `get`
 * reads it (`saysWith`, `named`, `elementReading`), and so does a reader that hands an
 * element to code that reads its words without `get`, as an obligation's answer does
 * (records/obligations/answer.js, `answerWordsWith`). */
export function followWords(get: AtomRead) {
  get(documentChangesAtom);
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
  // Read once by default, as `drainReading` reads it: the piece this slot stands in is
  // forgotten when its holder's settlement moves.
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
  const nodes = [...authoredHolder(el).childNodes];
  return (
    nodes.some((n) => isElement(n) && retiredSlot(n, holders)) &&
    nodes.every((n) =>
      isElement(n)
        ? retiredSlot(n, holders) || uiInside(n, el)
        : !isText(n) || !n.data.trim(),
    )
  );
}
// Every heading, which names the part of the page under it, and a heading's rank, 1 for
// an `h1`.
export const HEADING = "h1, h2, h3, h4, h5, h6";
export const headingRank = (heading: Element) => Number(heading.localName.slice(1));
// What a heading in it heads, as a page's title in its header heads the page (`headed`).
const HEADERS = "header, hgroup";
export const DATUM = "[data-lf-projection][data-lf-datum]";
// A part of the page's reading, kept apart from the rest (`Piece`): a datum whose words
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
// The two together, which is what an affordance acting on where the pointer or the caret
// is actually needs: the page's own words, as against the layer over them and as against
// the apparatus inside them. Either half alone leaves a hole, and `.lf-ui` alone leaves
// this one — a declared label is nearer than the panel and answers for itself, so a
// drag across a question an agent asked in a reply would read as a passage of the page,
// raising the page's 💬 and writing an anchor onto a thread's own id, into an
// append-only log, naming a section no version holds. `leaf thread create --section`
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
// out of the pass the render gate reads the console for is the loud direction, and the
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
// same mistake, which the page has already reported (`refusals`).
const refusals = new Set<string>();
function refusesBareText(root: ShadowRoot) {
  const bare = [...root.childNodes].filter(isText).find((node) => node.data.trim());
  if (!bare) return false;
  refuseShadowRoot(root);
  // Which trees the walk enters is what the vocabulary declares less what is refused, so
  // a refusal forgets the whole reading as a new vocabulary does, at the next catch-up
  // (`drainReading`) rather than inside the walk that met the text.
  readingVocabulary = undefined;
  const refusal = bareTextRefusal(bare);
  if (refusals.has(refusal.message)) return true;
  refusals.add(refusal.message);
  getService(LayerClient).reportPageError(refusal);
  if (!pageUpgraded())
    window.dispatchEvent(
      new CustomEvent("lf-startup-failed", {
        detail: { reason: refusal.message, error: refusal, page: true },
      }),
    );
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
const OWN = `[${AUTHORED}]`;
const MARKS = [UI_MARKS, GENERATED, ISLAND, POPOVER, OWN].join(", ");
export const TEXT_BLOCK_TAGS = new Set(TEXT_BLOCK.split(","));
// A projected datum is independently addressable, even when its rows share one pre.
// A closer paragraph or other text block still supplies the datum's reading grain.
const BLOCKS = `${TEXT_BLOCK}, ${DATUM}`;
// `uiInside`'s rule at one element: true where it starts chrome, false where a declared
// label starts the page's words again inside chrome, null where it starts neither.
const chromeMark = (el: Element) => (el.matches(UI_MARKS) ? !el.matches(SAID) : null);
// What no label can speak through: script and style text, a slot the user's
// decision retired, a native field's default value, the no-script fallback, and
// a widget's source once its rendered view takes over. The source is still authored.
const SILENT_TAGS = new Set(["script", "style", "textarea", "noscript"]);
const RENDERED_ATTR = "data-lf-rendered";
const silences = (el: Element) =>
  SILENT_TAGS.has(el.localName) ||
  (el.localName === "pre" &&
    el.parentElement?.hasAttribute(RENDERED_ATTR) &&
    el.matches(DATA_BODY)) ||
  retiredSlot(el);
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
export const phrasing = (element: Element) =>
  PHRASING.has(element.localName) || Boolean(registry[element.localName]?.inline);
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
  const sourced = "lfSourceNode" in el;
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
  // any descendant neither carrying `lfSourceNode` nor under `AUTHORED` is widget-drawn,
  // matching `generatedOver` even when a widget omits `data-lf-gen`.
  const generated = markedGen || hostGen;
  const explicitGen = marked && el.matches(GEN);
  return {
    chrome,
    silenced: ctx.silenced || silent,
    markedGen,
    generated,
    popover: ctx.popover || (marked && inFrame && !generated && el.matches(POPOVER)),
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
// is `wrote` less a popover's, as Python's name text is (passages.py, `_text`).
// `unsilenced` skips only the runtime's own words, for the one reader asking whether words
// the page silences are still on screen (render-checks, `retiredSlots`). Like every
// reading its chrome is bounded at the root's frame, so chrome above that widget is not
// its apparatus: a settled slot under a bare `.lf-ui` ancestor still shows its words.
const READINGS = {
  says: (ctx) => !ctx.chrome && !ctx.silenced && !ctx.popover,
  wrote: (ctx) => !ctx.generated,
  named: (ctx) => !ctx.generated && !ctx.popover,
  unsilenced: (ctx) => !ctx.chrome,
} satisfies Record<string, (ctx: ReadingContext) => boolean>;
// The `wrote` reading asked of one node: whether it is authored, within the frame `root`
// stands in. Revision installs ask it of every node they place, so it climbs natively
// with the selector `enter`'s generated test is the element form of.
export const authored = (root: Node) => {
  const frame = frameOf(root);
  return (n: Node) => !generatedNode(n, frame);
};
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
// the walk that reached the root is what knows it, as a stretch's does (`collect`).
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
) {
  const passed = new Map<Element, ReadingContext>();
  const contextOver = (node: Node) => {
    const over = elementOver(node);
    return passed.get(over) ?? contextAt(over, frame);
  };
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
      for (const assigned of child.assignedNodes({ flatten: true }))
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
    for (let child = node.firstChild; child; child = child.nextSibling) {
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
  // with nothing over it. A popover counts from below the root, so a heading inside
  // one is still named by its words (`named`), as Python reads a name's own subtree,
  // and a gloss's card says its own words (`says`) where its preview reads them.
  const host = shadowHost(root);
  if (isElement(root))
    enterElement(root, entered ?? { ...contextAt(root, frame), popover: false });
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
  // A reading made of these words stands while every piece the walk enters stands
  // (`readsElement`), as the watcher's records say once they are taken (`resets`).
  resets.read();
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
    (child) => {
      const skipped =
        (ended ||= child === only.until) ||
        ((root === document || root === root.ownerDocument?.body) &&
          child.matches(LEAF_SURFACE)) ||
        (boundary?.(child, segments.length) ?? false);
      if (!skipped && (isStretch(child) || isPart(child))) pieceVersion(child).read();
      return skipped;
    },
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
// what an action rests on, which unit a fold paints, which obligation a key steps to. A widget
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
// as an obligation's widget in a thread no one has opened, costs the stages rather than
// a walk of the page on each paint that places it.
export const elementById = (
  id: string | null | undefined,
  root: Document | Element | null = document,
) => {
  pageVersion.read();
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
// page; the field Copy appends to the body stands on the body, and the chrome after it on
// `html`, so neither is.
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
// tree can outrank its host. Only a declared root is entered: another library's tree is
// its control's insides, whose ids (Web Awesome Copy's `#copy-button`) the page never
// authored, so the hit stays at the control.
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
  catchUpReading();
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
  if (head && head === tail) segments = clipped(partCollected(head).segments);
  else {
    const { segments: own, marks } = flatCollected();
    const lo = firstPassing(marks, ({ root }) => fromStart(root));
    const hi = firstPassing(marks, ({ root }) => fromEnd(root), lo);
    const [first, stop] = spanOf(own);
    const runs = [];
    let at = first;
    const from = marks[lo - 1]?.root === head ? lo - 1 : lo;
    for (const mark of marks.slice(from, marks[hi]?.root === tail ? hi + 1 : hi)) {
      runs.push(own.slice(at, mark.at), clipped(partCollected(mark.root).segments));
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
export const says = (el: Node, options: SaysOptions = {}) => saying(el, options);
/** What an element says, as a reader that takes `get` reads it (widget-api.js, `says`):
 * it follows the page as it is presented (`presentDocument`) and the settlements, which
 * take words off the page. */
export const saysWith = (get: AtomRead, el: Node, options: SaysOptions = {}) => {
  followWords(get);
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
const SKIP_NAMED_TAGS = new Set(["template", "script", "style", "noscript"]);
const CHROME_CLASS = /\b(?:lf-ui|lf-chrome)\b/;

// An element's edge outside any text block, where the page reading reads a space unless
// a closing or opening mark stands beside it (segment-text.js, `shownApart`), as a chip
// meets the title after it.
const EDGE_MARK = "\u0000";
const EDGES = new RegExp(`${EDGE_MARK}+`, "g");

// The same words of an element whose Source keeps its insides as markup, as a code block's
// does.
function markupNamedText(node: SourceElement): string {
  const scratch = document.createElement(node.tag);
  scratch.innerHTML = node.markup ?? "";
  return quoteFrom(textNodesUnder(scratch, "named"));
}

function sourceNamedText(node: SourceElement, settled: Settlements): string {
  if (node.markup !== undefined) return markupNamedText(node);
  const parts: string[] = [];
  const visit = (
    child: SourceNode,
    activeRetired: readonly string[] | null,
    inTextBlock: boolean,
  ) => {
    if (typeof child === "string") {
      parts.push(child);
      return;
    }
    if (
      SKIP_NAMED_TAGS.has(child.tag) ||
      Object.hasOwn(child.attrs, "popover") ||
      Object.hasOwn(child.attrs, "data-lf-gen") ||
      CHROME_CLASS.test(child.attrs.class ?? "") ||
      activeRetired?.includes(child.tag)
    )
      return;
    if (child.tag === "br") {
      parts.push(" ");
      return;
    }
    const block = !PHRASING.has(child.tag) && !registry[child.tag]?.inline;
    const edge = block ? " " : inTextBlock ? "" : EDGE_MARK;
    parts.push(edge);
    if (child.markup !== undefined) parts.push(markupNamedText(child));
    else {
      const own = child.attrs.id ? settled.get(child.attrs.id) : undefined;
      const nextRetired = own && own.tag === child.tag ? own.retires : activeRetired;
      const within = inTextBlock || TEXT_BLOCK_TAGS.has(child.tag);
      for (const grand of child.children) visit(grand, nextRetired, within);
    }
    parts.push(edge);
  };
  const own = node.attrs.id ? settled.get(node.attrs.id) : undefined;
  const startRetired = own && own.tag === node.tag ? own.retires : null;
  const inTextBlock = TEXT_BLOCK_TAGS.has(node.tag);
  for (const child of node.children) visit(child, startRetired, inTextBlock);
  return parts
    .join("")
    .replace(/\s+/g, " ")
    .replace(EDGES, (run, at: number, text: string) =>
      CLOSING.has(text[at + run.length] ?? "") || OPENING.has(text[at - 1] ?? "")
        ? ""
        : " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

// The words that name an element: what the author wrote there, less a popover's, such
// as a gloss's explanation. A widget asks it to name one of its own parts, where `says`
// would hand back the widget's own declared labels along with the words — a picked
// row's mark is the page speaking, so it is in the reading a user points at and out of
// the row's name. They are read through `get`, which follows what `saysWith` follows.
export const named = (get: AtomRead, el: Node | SourceElement) => {
  if (!("nodeType" in el)) return sourceNamedText(el, settlementsWith(get));
  followWords(get);
  return quoteFrom(textNodesUnder(el, "named"));
};

// The reading is a function of the document and the user's settlements, so those are
// what say when it may change. Everything it is built out of is here: the page's words
// and their shape, the markers those words are read through, the vocabulary the markers
// mean something against, and the slots the decisions in force retire (`settlements`).
// The first two a MutationObserver reports; the rest have one door each.
//
// Reported is not the same as read. The runtime's chrome lives in the same document —
// the floating panel, its views, the composer — and repaints on nearly
// every gesture: one drag-select release wrote 38 records, every one of them under
// `.lf-ui`, and each would have bought a walk the reading never needed. Each such surface
// is a Leaf surface (`LEAF_SURFACE`), in no document's reading (`readingDocument`), so its
// records are not read.
//
// `class` is in the filter for `.lf-ui` and for the `.lf-rendered` mark that silences a
// widget's source. `slot` and `name` are in it for slot
// assignment, and `name` assigns only on a `<slot>`: a chrome that rewrites the
// `name` of its `<details>` rows on every paint says nothing about any words. `id` says
// nothing about them either, but an anchor's section is found by it, so its changes
// are heard and reported apart from the reading (`hear`). The attributes a part of the
// page is named by (addressable-names.js, `ownNaming`) say nothing about the words
// either, and are heard only for which names the page bears (`names`).
//
// The pieces the page's reading is kept in (`Piece`) answer by one rule: a piece's own
// change forgets that piece, and a piece that arrives or leaves forgets the reading it
// stands in. So a record forgets the piece it lands in wherever it lands, chrome
// included (`hear`, `movesWalk`), since chrome can hold words the walk reads through a
// declared label, stage or slot, and what a walk read there before the change is gone
// by the time the record is read. A message is one piece: a record in it forgets its
// whole reading.
// What names an element by the authoring contract (addressable-names.js, `ownNaming`):
// a disclosure's summary, a figure's or table's caption, a control's <label>, and the
// attributes that name their own element. `for` and `type` name nothing themselves,
// but a change to either decides which <label> names a control.
export const SUMMARY = "summary";
export const CAPTIONS = "figcaption, caption";
const NAMED_BY = ["label", "aria-label", "alt"];
const NAMING_ATTRIBUTES = [...NAMED_BY, "for", "type"];
const NAMES = [SUMMARY, CAPTIONS, "label", ...NAMED_BY.map((name) => `[${name}]`)].join(
  ", ",
);
const READING_MARKERS = [
  "class",
  RENDERED_ATTR,
  marks.content.attribute,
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
];
const WATCH_READING = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeOldValue: true,
  attributeFilter: [...READING_MARKERS, ...DATA_MARKS],
};
let readingVocabulary: string | undefined;
let readingSettled: string | undefined;
// The settlements the reading was made under.
let readingHolders: Settlements | null = null;
// The holders whose settlement differs between `before` and `after`: every element of
// its tag that bears its id, in the document or a stage on the page however deep, since
// each one retires its slots (`retiredSlot`); or null where some settlement has none.
function movedHolders(before: Settlements, after: Settlements): Element[] | null {
  const moved: Element[] = [];
  const trees = [document, ...liveStages().filter((stage) => stage.host.isConnected)];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const [was, now] = [before.get(id), after.get(id)];
    if (JSON.stringify(was) === JSON.stringify(now)) continue;
    const named = `#${CSS.escape(id)}`;
    const tags = [was?.tag, now?.tag];
    const holders = trees.flatMap((tree) =>
      [...tree.querySelectorAll(named)].filter((element) =>
        tags.includes(element.localName),
      ),
    );
    if (!holders.length) return null;
    moved.push(...holders);
  }
  return moved;
}
let watcher: MutationObserver | null = null;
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
// Whether a record moves what a walk reads where it lands, whatever chrome that is
// (`hear`).
const movesWalk = (record: MutationRecord) =>
  record.type !== "attributes" ||
  namesSettlement(record) ||
  markerMoves(record) !== null;
// Whether a record changes only text that no reading reads, as a key badge's digit
// written into a widget's chrome is (key-badges/command-hints.js): its words change and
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
// A settlement is found by its holder's id (`retiredSlot`), so an id one names, coming or
// going, moves what the holder's slots say.
const namesSettlement = (record: MutationRecord) => {
  const { target } = record;
  if (record.attributeName !== "id" || !isElement(target)) return false;
  const named = [target.id, record.oldValue];
  return [settlementsWith(readAtom), readingHolders].some((settled) =>
    named.some((id) => id !== null && settled?.get(id)?.tag === target.localName),
  );
};
// How far an attribute record moves what the walk reads (`Reach`), wherever the target
// stands, or null where it moves nothing: a marker moved on `target` itself, so its own
// markers are what is changing and only its place and its labels answer, including a
// label it has just stopped being. A marker the walk reads at the element (`enter`)
// reaches at it. `lf-rendered` and the content mark are read only at the `pre` they
// silence (`silences`), by the walk under the element, so they reach under it, and the
// walk that reached the element, such as a tab list holding a document, still stands.
const markerMoves = (record: MutationRecord): Reach | null => {
  const { target } = record;
  if (
    !isElement(target) ||
    renames(record) ||
    DATA_MARKS.includes(record.attributeName ?? "")
  )
    return null;
  const holdsSource = () => target.querySelector(":scope > pre") !== null;
  if (record.attributeName === "class") {
    const was = (record.oldValue ?? "").split(/[\t\n\f\r ]+/);
    return was.includes("lf-ui") !== target.classList.contains("lf-ui") ? "at" : null;
  }
  if (record.attributeName === RENDERED_ATTR) {
    return holdsSource() ? "under" : null;
  }
  if (record.attributeName === marks.content.attribute)
    return target.hasAttribute(RENDERED_ATTR) && holdsSource() ? "under" : null;
  // A node's `slot` assigns it only among a declared host's children, and a `name` only
  // on a slot of a declared tree; either reaches under the host whose slots it moves
  // (`touch`).
  if (record.attributeName === "slot")
    return declaresHost(target.parentElement) ? "under" : null;
  if (record.attributeName === "name")
    return target.localName === "slot" && declaresHost(shadowHost(target.getRootNode()))
      ? "under"
      : null;
  return "at";
};
const declaresHost = (host: Element | null) =>
  host !== null && declaredRoot(host) !== null;
type DocumentReading = {
  outline: OutlineReading | null;
  within: WeakMap<Element, PageReading>;
};

// Each document's reading, kept until something it is built out of moves: the page's
// outline (`documentOutline`) and the readings of elements in its frame (`pageText`), or
// a message's outline.
// A record is replaced, never changed. A change forgets the reading of the document it
// lands in and that one alone (`forget`); a change no one document owns, the vocabulary
// or a settlement, forgets them all, and each moves the version a reading kept by the
// document reads (`readsDocument`), so an answer holding the document's nodes goes with
// the reading it was derived from.
let documents = new WeakMap<Element, DocumentReading>();
function documentReading(scope: Element) {
  let kept = documents.get(scope);
  if (!kept) documents.set(scope, (kept = { outline: null, within: new WeakMap() }));
  return kept;
}
const forget = (scope: Element | null) => {
  if (!scope) return;
  documents.delete(scope);
  pieceVersions.get(scope)?.move();
  if (scope === pageDocument()) pageVersion.move();
};
// The version of each piece of a reading: a part's or a stretch's, by its root, the
// frame's own walk's (`frameVersion`), or a document's, by its scope, moved as the piece
// is forgotten, and every piece's as the reading is (`resets`), so a reading derived
// from an element is kept while each piece its walk read stands (`readsElement`). Every
// reader of a piece's version reads `resets` first, whose catch-up takes the watcher's
// records once for the reading being made, however many pieces it then reads.
const pieceVersions = new WeakMap<Element, Version>();
function pieceVersion(slot: Element) {
  let counted = pieceVersions.get(slot);
  if (!counted) pieceVersions.set(slot, (counted = version()));
  return counted;
}
const frameVersion = version();
const resets = version(drainReading);
// Where a part stands in a reading's words.
export type PartMark = { root: Element; at: number };
// A piece a walk left out where it stands (`collect`): a part, or a stretch, with how far
// through the outline the walk had come, whether a line break the walk met before it was
// still waiting for the next word (`pending`), and the context it entered the piece in.
type Mark = PartMark & {
  heading: number;
  stretch: boolean;
  pending: boolean;
  entered: ReadingContext;
};
type Collected = {
  segments: Segment[];
  chains: (CellChain | null)[];
  marks: Mark[];
  outline: WalkedOutline;
  // Whether a line break the walk met after its last word waits for the next.
  trailing: boolean;
  // The context the walk started in at its root (`sameContext`).
  entered: ReadingContext | null;
};
export type BlockRun = { block: Element | null; segments: Segment[] };
type Piece = {
  collected: Collected | null;
  reading: PageReading | null;
  within: WeakMap<Element, PageReading>;
  runs: (BlockRun | PartMark)[] | null;
  headed: boolean | null;
  matched: Map<string, Element[]>;
};
// The frame's words as one walk of the page reads them: its own, with each stretch's put
// back where it stands (`flatCollected`), and the parts it leaves out marked there.
type Flat = {
  segments: Segment[];
  chains: (CellChain | null)[];
  marks: PartMark[];
  reading: PageReading | null;
  runs: (BlockRun | PartMark)[] | null;
};

// The page's reading is kept in pieces (`Piece`), each until a change lands in it, so a
// change re-reads only the piece it lands in. A part is a datum, the outermost on the
// climb the walk comes down (`readingPart`): a page grows large through its widgets'
// data, and a datum's words are read alone where a quote in it is found. On a page of
// large text documents, reading the whole page can take seconds, and one document a
// small part of that. The frame is the rest of the page,
// read with each part left out where it stands (`collect`), and nothing reads the two
// together (`pageText`). A heading, header or hgroup is never a part, since it heads
// what stands outside it (`outlineFold`).
//
// A stretch is an element a module draws (`isStretch`): a widget redraws on its own
// schedule, so its own walk reads it, the nearest on the climb (`readingStretch`), and a
// draw re-reads that widget alone. Unlike a part's, a stretch's words are the frame's:
// the frame's reading puts them back where they stand (`flatCollected`), carrying a line
// break waiting at its edges, so every reading of the frame is what one walk of the page
// reads. A stretch's walk starts in the context the walk holding it reached it in, which
// its mark keeps (`Mark`), as the slot showing an inline one decides the words it reads
// in, so the mark stands for as long as that context does. A stretch is never a heading,
// a header or an hgroup, since a module draws a custom element, so what its headings head
// stands in it.
//
// The owner of each change drops the pieces it touches, and nothing else does: the
// watcher for the page's own changes (`touch`), and the doors for the rest
// (`changedAt`). Each piece's version moves as it is dropped, and a reading of an
// element's words reads the version of each piece its walk reads (`readsElement`,
// `textNodesUnder`), so it stands while only other pieces change. A piece a change
// carries in or out is dropped wherever it goes (`carried`), since a reading that read
// it there may read it nowhere else.
let frame: Piece | null = null;
let parts = new Map<Element, Piece>();
let stretches = new Map<Element, Piece>();
// Kept until the frame or any stretch changes, as the parts' roots in reading order are
// (`readingParts`).
let flat: Flat | null = null;
let partRoots: readonly Element[] | null = null;
const isStretch = (element: Element) => upgrades(element.localName);
const freshPiece = (): Piece => ({
  collected: null,
  reading: null,
  within: new WeakMap(),
  runs: null,
  headed: null,
  matched: new Map(),
});
const framePiece = () => (frame ??= freshPiece());
function partPiece(root: Element) {
  let piece = parts.get(root);
  if (!piece) parts.set(root, (piece = freshPiece()));
  return piece;
}
function stretchPiece(root: Element) {
  let piece = stretches.get(root);
  if (!piece) stretches.set(root, (piece = freshPiece()));
  return piece;
}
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
// The stretch a node outside every part stands in: the nearest over it, or itself, as
// the walk comes down; null for a node the frame's own walk reads. `stretchOver` is the
// one whose walk reads a stretch's root, the nearest strictly over it.
function readingStretch(node: Node | null): Element | null {
  for (let at = node; at; at = readingParent(at))
    if (isElement(at) && isStretch(at)) return at;
  return null;
}
const stretchOver = (node: Node) => readingStretch(readingParent(node));
// How far a change at a node reaches: into the piece the node stands in alone (`in`), as
// text edited or a child put in or taken out does; under the node too (`under`), as a
// change to which slot shows which of a host's children, to what a settlement retires,
// or to a marker only the walk under the node reads (`markerMoves`) does; or to the
// markers the walk reads at the node itself (`at`), which reach under it as well.
type Reach = "in" | "under" | "at";
// Forgets the piece `node` stands in. A change that reaches under `node` takes the parts
// and stretches under it as well, since each one's context or words come down through it
// and a part under a new part is one no longer: `node` joins `beneath`, which a batch of
// changes reads once (`forgetPartsBeneath`). A change at `node` takes the piece whose
// walk reads `node` too, where `node` is a part's or a stretch's root, since that walk
// reads where each stands, the context it enters each in and whether it is one; and the
// piece its parent stands in, since a reading of the parent's children reads it there,
// where a slot shows it in another piece.
function forgetPiece(node: Node, reach: Reach, beneath: Set<Node>) {
  const part = readingPart(node);
  const stretch = part ? null : readingStretch(node);
  if (part) forgetPart(part);
  else forgetStretch(stretch);
  if (reach === "in") return;
  beneath.add(node);
  if (reach !== "at") return;
  if ((part ?? stretch) === node) forgetStretch(stretchOver(node));
  if (node.parentNode) forgetPiece(node.parentNode, "in", beneath);
}
function forgetPart(part: Element) {
  parts.delete(part);
  pieceVersions.get(part)?.move();
}
// Forgets the stretch rooted at `root`, or the frame's own walk for null, and with
// either the frame's words where they hold it: they hold only stretches kept.
function forgetStretch(root: Element | null) {
  if (root) {
    pieceVersions.get(root)?.move();
    if (!stretches.delete(root)) return;
  } else {
    frame = null;
    frameVersion.move();
  }
  flat = null;
  partRoots = null;
}
// Forgets each part and stretch that stands under any of `nodes` as the walk comes
// down (`readingChildren`), under one in its own tree or in a declared tree under it,
// and each element there that was one, whatever its markers say now, since losing one
// may be the change. A node that holds a slot of the declared tree it stands in stands
// over what the slot shows, which is its host's children, so the pieces go from that
// host down instead, and from that host's host where the host holds a slot in turn, as
// slots pass on what they show. What stands under the nodes is found from the highest of
// them down, so a batch costs the nodes it changed and what they hold, however many
// pieces are kept.
function forgetPartsBeneath(nodes: ReadonlySet<Node>) {
  const forgetRoot = (node: Node) => {
    if (!isElement(node)) return;
    forgetPart(node);
    if (isStretch(node)) forgetStretch(node);
  };
  nodes.forEach(forgetRoot);
  // Those of `set` the walk down from no other of them reaches.
  const highest = (set: ReadonlySet<Node>) => {
    const reached = overOneOf(set, (at) => {
      const host = shadowHost(at);
      return host ? (declaredRoot(host) === at ? host : null) : at.parentNode;
    });
    return [...set].filter((node) => !reached(node));
  };
  // The host `node`'s slots show the children of, and that host's where it holds a slot
  // in turn, each node answered once for the batch.
  const widened = new Map<Node, Node>();
  const widen = (node: Node) => {
    const climbed: Node[] = [];
    let at = node;
    let top = widened.get(at);
    while (top === undefined) {
      climbed.push(at);
      const root = at.getRootNode();
      const host = shadowHost(root);
      // Only across a declared tree, the one kind the walk down from the host enters.
      if (!host || declaredRoot(host) !== root || !holdsSlot(at)) top = at;
      else {
        forgetRoot(host);
        at = host;
        top = widened.get(at);
      }
    }
    for (const step of climbed) widened.set(step, top);
    return top;
  };
  for (const top of highest(new Set(highest(nodes).map(widen)))) {
    if (!isElement(top) && !isShadowRoot(top)) continue;
    if (isElement(top) && !top.firstElementChild && !declaredRoot(top)) continue;
    // `treesUnder` asks each element under `top`, in its tree and each declared tree
    // under it, for the root it holds, so each is forgotten as it is asked.
    treesUnder(top, (element) => {
      forgetRoot(element);
      return declaredRoot(element);
    });
  }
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
// The pieces a record of the page's changes touches where it lands: the one its target
// stands in; for a marker on an element, everything under it, and the walk that reads
// the element too where the walk reads the marker there (`markerMoves`); and for
// anything that changes which slot shows which of a host's children, everything under
// that host: its children, a slot put into or taken out of its tree, a node's `slot` and
// a slot's `name`. An id a settlement names reaches at its holder (`namesSettlement`).
function touch(record: MutationRecord, beneath: Set<Node>) {
  const { target } = record;
  if (record.type === "characterData") return void forgetPiece(target, "in", beneath);
  if (record.type === "childList") {
    const nodes = [...record.addedNodes, ...record.removedNodes];
    const root = target.getRootNode();
    const host = shadowHost(root);
    if (
      host &&
      declaredRoot(host) === root &&
      nodes.some((node) => holdsSlot(node) || (isElement(node) && overSlots.has(node)))
    )
      forgetPiece(host, "under", beneath);
    const assigns = isElement(target) && declaredRoot(target) !== null;
    return void forgetPiece(target, assigns ? "under" : "in", beneath);
  }
  const assigns =
    record.attributeName === "slot"
      ? target.parentElement
      : record.attributeName === "name"
        ? shadowHost(target.getRootNode())
        : null;
  forgetPiece(assigns ?? target, markerMoves(record) ?? "at", beneath);
}
// The pieces the nodes a record puts in or takes out hold, which have moved, wherever
// the record lands: in the frame, in a part, in a message, in a Leaf surface, or in what
// has since left the page. A reading that read one where it stood (`readsElement`)
// reads it there no longer.
function carried(record: MutationRecord, beneath: Set<Node>) {
  for (const node of [...record.addedNodes, ...record.removedNodes])
    if (isElement(node)) beneath.add(node);
}
const holdsSlot = (node: Node) =>
  isHTML(node, "slot") ||
  ((isElement(node) || isShadowRoot(node)) && node.querySelector("slot") !== null);
// Each element that has held a slot of a shadow tree the watcher hears since it heard the
// slot arrive (`markSlots`), whatever tree or document that was in then, which may be
// emptied by the time a record of its leaving is read: a slot shows what no other slot
// of its name before it shows, so taking one out changes what the others show.
const overSlots = new WeakSet<Element>();
// Marks each element over a slot at or under `nodes`, up to the root of its tree: each
// slot is found from the highest of `nodes` over it, and each element marked once.
function markSlots(nodes: ReadonlySet<Node>) {
  const marked = new Set<Element>();
  const reached = overOneOf(nodes, (at) => at.parentNode);
  for (const node of nodes) {
    if ((!isElement(node) && !isShadowRoot(node)) || reached(node)) continue;
    const slots = node.querySelectorAll("slot");
    for (const slot of isHTML(node, "slot") ? [node, ...slots] : slots)
      for (let at = slot.parentElement; at && !marked.has(at); at = at.parentElement) {
        marked.add(at);
        overSlots.add(at);
      }
  }
}
// Whether a record changes an element's id or an attribute a part is named by.
const renames = (record: MutationRecord) =>
  record.attributeName === "id" ||
  NAMING_ATTRIBUTES.includes(record.attributeName ?? "");
// Which reading of the page stands, moved as the page's watcher catches up
// (`catchUpReading`): each time the page's reading is forgotten (`forget`), or an
// element's id, or an attribute a part of the page is named by (addressable-names.js,
// `ownNaming`), changes outside Leaf's surfaces, or an element bearing an id comes or
// goes. None of these last moves the reading of the words, and a reading of the page's
// nodes may read any of them, so the version moves with them. `type` is among the
// attributes because it decides whether a control takes a `<label>`'s name (`labels`).
const pageVersion = version(catchUpReading);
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
// Which reading of the page's data items stands, moved as the watcher hears one change
// (`hear`), in the light tree or a declared shadow stage.
const dataVersion = version(drainReading);
/** Says that the reading being made (state/kept.js) is derived from widgets' data items:
 *  their keys, identities, labels and the values they came from. It is kept until an
 *  item changes, and a reader in the task that changed one reads after it, since the
 *  watcher's changes are taken first (`drainReading`). */
export const readsData = () => void dataVersion.read();
/** Which reading of the page stands: a new count each time the page's is forgotten, or
 * an id or a part's name changes. A reader of the page as a whole reads it (state/kept.js,
 * `version`) as it catches up (`catchUpReading`), as `pageText`, `readingParts` and
 * `documentOutline` do, and so does `elementById`, so a reading derived from the page,
 * as On Me's places are, is kept while this stands (state/kept.js, `kept`); a reading of one
 * element's words or children stands while its piece does (`readsElement`). Work that
 * spans tasks, as a search does, compares it to hear that the page changed under it. It
 * holds nothing of the reading itself. */
export function pageReadingVersion(): number {
  catchUpReading();
  return pageVersion.read();
}
// What the watcher heard: each document a record changes the reading of forgets it, and
// where the page's is among them, or an id moved where `elementById` looks, whoever keeps
// a record of the page's words hears what changed (`hearPageWords`). The page's records
// are each read for that; another document's stop being read once it has moved.
function hear(records: readonly MutationRecord[]) {
  // Every reader catches up first, so most hear nothing.
  if (!records.length) return;
  const moved = new Set<Element>();
  const page = pageDocument();
  const keeping = hearers.size > 0 || quoteIndex.hasPieces();
  const written = new Set<Node>();
  const ids = new Set<string>();
  const renamed = new Set<Element>();
  const addedIds = new Set<Element>();
  const removedIds = new Set<Element>();
  const beneath = new Set<Node>();
  // What arrived in a shadow tree, wherever that tree stands now (`markSlots`).
  const arrived = new Set<Node>();
  // The ids an element and what it holds bear, where an id is looked for
  // (`elementById`), scanning only outermost roots per batch.
  const idsUnder = (node: Element) => {
    if (node.id) ids.add(node.id);
    for (const named of queryAllUnder(node, "[id]")) ids.add(named.id);
  };
  let renaming = false;
  // Whether the page changed what its filings read (`refiles`).
  let refiled = false;
  // Where a widget's data items changed, the items whose marks changed, and the
  // elements that came or went with each place they came or went, a move both, which
  // may hold some (`dataUnder`).
  const data = new Set<Node>();
  const marked = new Set<Node>();
  const cameOrWent = new Map<Element, Node[]>();
  for (const record of records) {
    const { target } = record;
    const at = isShadowRoot(target) ? target.host : target;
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
    if (renames(record) && !leafSurface(target)) renaming = true;
    if (
      renames(record) &&
      isElement(target) &&
      target.isConnected &&
      !leafSurface(target) &&
      authorsHere(target)
    )
      refiled = true;
    if (hearers.size && !leafSurface(target)) {
      if (record.attributeName === "id" && isElement(target)) {
        if (record.oldValue) ids.add(record.oldValue);
        if (target.id) ids.add(target.id);
        renamed.add(target);
      }
      if (record.type === "childList") {
        for (const node of record.addedNodes) if (isElement(node)) addedIds.add(node);
        for (const node of record.removedNodes)
          if (isElement(node)) removedIds.add(node);
      }
    }
    if (record.type === "childList") {
      carried(record, beneath);
      if (isShadowRoot(target.getRootNode()))
        record.addedNodes.forEach((node) => arrived.add(node));
    }
    const scope = readingDocument(target);
    // Every record of the page's is read for the pieces it touches.
    if (!scope || (moved.has(scope) && scope !== page)) continue;
    // A piece's own change forgets it wherever it lands in the piece.
    if (!movesWalk(record) || textNoneRead(record)) continue;
    // A message's reading is kept by the message, wherever its card stands.
    if (scope !== page) {
      moved.add(scope);
      continue;
    }
    // A record in what has since left the page forgets no piece where it lands but those
    // it carried: the record of its leaving, in this batch or an earlier one, forgets
    // where it stood. The hearers still hear the text it took out, which may stand
    // elsewhere in the page now (`written`).
    if (target.isConnected) {
      moved.add(page);
      touch(record, beneath);
      if (
        record.type === "childList" &&
        authorsHere(target) &&
        (some(record.addedNodes, refiles) || some(record.removedNodes, refiles))
      )
        refiled = true;
    }
    if (!keeping) continue;
    if (record.type === "characterData") written.add(target);
    if (record.type !== "childList") continue;
    // The text the reading's own walk finds in what was taken out, where the page's
    // passages can have stood: the declared shadow trees it holds included, its own
    // where it is a declared host, which a walk handed the host would pass by.
    for (const node of record.removedNodes)
      if (isText(node)) written.add(node);
      else if (isElement(node))
        walk(declaredRoot(node) ?? node, (text) => written.add(text));
  }
  markSlots(arrived);
  // Looked under from the highest of them, across the stages the walk enters, so a
  // batch of nodes put one inside another costs what it holds rather than its square.
  // The widgets under the highest, and the places what it covers came or went, changed
  // too.
  const within = overOneOf(new Set(cameOrWent.keys()), dataParent);
  for (const node of cameOrWent.keys()) {
    const places = within(node) ? null : dataUnder(node, cameOrWent, marked);
    for (const place of places ?? []) data.add(place);
  }
  for (const batch of [addedIds, removedIds]) {
    if (!batch.size) continue;
    const covered = overOneOf(batch, (at) => {
      const host = shadowHost(at);
      return host ? (declaredRoot(host) === at ? host : null) : at.parentNode;
    });
    for (const node of batch) if (!covered(node)) idsUnder(node);
  }
  forgetPartsBeneath(beneath);
  for (const scope of moved) forget(scope);
  if (renaming || ids.size) pageVersion.move();
  if (data.size) dataVersion.move();
  if (moved.has(page) || ids.size || data.size)
    tellHearers({ written, ids, renamed, data });
  // The page changed what its filings read: every reader of the document reads it again
  // in the next pass, once however many changes that pass takes, a presentation already
  // claimed included. The claim writes nothing a reading reads until the pass paints, so
  // a reading that takes the changes itself (`drainReading`) may make it. Before the page
  // first presents, its first presentation reads it all.
  if (refiled && pagePresented()) void presentDocumentReaders();
}
// What the page's filings read of its elements (records/thread/placement.js,
// `pageFiling`): the ids threads, obligations and widgets are found by, whose places
// give their page order, and the outline's parts, its headings and what names a
// container (`NAMES`). A place found by its quote moves for those who read it as
// placement places it again, which it does once the words it holds are written anew or
// their element moves, whose live ranges the browser collapses as it leaves
// (records/thread/anchor-placement.js, `liveRanges`).
const FILED = `[id], ${HEADING}, ${HEADERS}, ${NAMES}`;
// Whether `node`, come or gone, changes what a filing reads: an element that is or
// holds one of those, none of it what Leaf generated, whose ids and names are Leaf's.
const refiles = (node: Node) =>
  isElement(node) &&
  !node.matches(GENERATED) &&
  (node.matches(FILED) ||
    [...node.querySelectorAll(FILED)].some((held) => !generatedOver(held, node)));
// Whether what changes under `element` is the author's: neither what Leaf generated nor
// what a widget that draws its content drew (dom/widget-elements.js, `drawsUnder`),
// whose draws reach the page's readers through the presentation that follows them.
const authorsHere = (element: Node) =>
  isElement(element) && !generatedOver(element, null) && !drawsUnder(element);
const some = (nodes: NodeList, test: (node: Node) => boolean) =>
  Array.prototype.some.call(nodes, test);
// A change no record reports, to what the walk reads under each of `nodes`, or at each as
// well (`reach`): the reading of the document it stands in is forgotten, and where that
// is the page's, so are the pieces it touches (`forgetPiece`), and its hearers hear it.
function changedAt(reach: Reach, ...nodes: Element[]) {
  const page = pageDocument();
  const beneath = new Set<Node>();
  let paged = false;
  for (const node of nodes) {
    const scope = readingDocument(node);
    forget(scope);
    if (!scope || scope !== page) continue;
    forgetPiece(node, reach, beneath);
    paged = true;
  }
  if (!paged) return;
  forgetPartsBeneath(beneath);
  tellHearers(NOTHING_CHANGED);
}
function watchReading() {
  if (watcher) return watcher;
  watcher = new MutationObserver(hear);
  watcher.observe(document, WATCH_READING);
  return watcher;
}
type WordsChange = {
  written: ReadonlySet<Node>;
  ids: ReadonlySet<string>;
  renamed: ReadonlySet<Element>;
  data: ReadonlySet<Node>;
};

// What keeps a record of where things stand in the page's words, as anchor placement
// keeps where each anchor stands (records/thread/anchor-placement.js), hears that the page's reading
// changed, as it happens (`hearPageWords`, `hear`), and reads what changed off the two readings
// (`quotesChanged`), by the reading's own rules: its text, its edges and fences, and the
// order its walk puts the page's trees in. It hears what no reading shows besides: the
// text nodes a change wrote or took out (`written`), found in what it took out by the
// reading's own walk, the declared shadow trees there included, whose passages' live
// ranges the DOM moved or left in a tree no longer the page's, and which may have moved
// into or out of a section, even where the page then says just what it said before;
// and the ids the page's elements gained or lost (`ids`), with the elements whose own
// id changed (`renamed`), since an anchor's section is found by its id; and where a
// widget's data items changed (`data`): an item's marks, or an item coming or going. Ids are read
// where `elementById` looks for one, the light tree and the declared stages on it
// (`shadowRootsIn`), which is not the walk's reach: the walk passes over a declared
// host's light children no slot shows, and an id among them is still found. A reader
// that must not read older than the DOM takes the changes not yet heard first
// (`drainReading`).
const hearers: Set<(change: WordsChange) => void> = new Set();
const NOTHING_CHANGED: WordsChange = Object.freeze({
  written: new Set<Node>(),
  ids: new Set<string>(),
  renamed: new Set<Element>(),
  data: new Set<Node>(),
});
function tellHearers(change: WordsChange) {
  quoteIndex.markRewritten(change.written);
  for (const hear of hearers) hear(change);
}
export function hearPageWords(hear: (change: WordsChange) => void) {
  watchReading();
  hearers.add(hear);
  return () => void hearers.delete(hear);
}
// A declared shadow stage is part of its document's words — `textNodesUnder` walks into
// one at its host's place in the string — and no observer crosses the boundary on its
// own. dom/shadow-stage.js, which is the only door a `shadow` root is built through,
// hands each one here as it fills it, and again each time it adopts it. The first time
// forgets the reading of the document the root stands in, which was read without it;
// from then on the watcher reports the root's changes itself. The words it fills with
// may be ones the page already marked, which moving collapses each live range of the
// marks onto the host, so a page that has presented is presented again, which paints
// once the fill has moved them, and its marks resolve in the stage; before then, its
// first presentation reads them there.
const watchedRoots = new WeakSet<ShadowRoot>();
export function watchPassageRoot(root: ShadowRoot) {
  if (watchedRoots.has(root)) return;
  watchedRoots.add(root);
  watchReading().observe(root, WATCH_READING);
  markSlots(new Set([root]));
  changedAt("under", root.host);
  if (readingDocument(root) === pageDocument() && pagePresented())
    void presentDocument();
}
// What the page says, once, as one string with a way back to the nodes it came from. Built
// per document state rather than per caller: every anchor a pass places is asking about the
// same document, and resolving each against its own fresh reading would let two marks in
// one pass answer for two different pages, since a widget can upgrade between them. Read
// per caller, it would also be built once for each thread a pass places, besides a tree
// walk feeding each, against the one read that replaces them.
//
// A pass is not the bound, though, because the passes are frequent and the walk grows with
// the page: the painter, the capture, the target picker and the selection surface each
// take one, and a drag-select takes one per pointer move. At a few thousand elements that
// is the better part of a second apiece, which is a page that stutters while it is only
// being read. So the reading stands until something it is built out of moves.
//
// `takeRecords` is what makes that exact rather than a frame late. An observer's callback
// runs in a microtask, so a caller that changed the page and read it back in the same task
// would be handed the reading from before its own edit. Draining the queue at the read asks
// the observer what it has seen instead of waiting to be told.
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
// what the datum holds. A part's own reading is kept as its piece is, and another
// element's with the piece it stands in. `within` is an element the page reading
// reaches, as a datum is: under a shadow root the page doesn't read, its reading would
// hold words the page skips, whose changes no watcher reports.
export function pageText(within: Element | null = null) {
  catchUpReading();
  if (!within) {
    const words = flatCollected();
    if (!words.reading) {
      words.reading = indexed(words.segments, words.chains, words.marks);
      readingPieces.set(words.reading, pageDocument());
    }
    return words.reading;
  }
  const part = inPage(within) ? readingPart(within) : null;
  if (part && part === within) {
    const piece = partPiece(part);
    if (!piece.reading) {
      const { segments, chains } = partCollected(part);
      readingPieces.set((piece.reading = indexed(segments, chains)), part);
    }
    return piece.reading;
  }
  const kept = part ? partPiece(part).within : documentReading(pageDocument()).within;
  let reading = kept.get(within);
  if (!reading) {
    const { segments, chains } = collect(within, false);
    kept.set(within, (reading = indexed(segments, chains)));
    readingPieces.set(reading, within);
  }
  return reading;
}
// The element each kept reading is the reading of, which keys its quote index (`index`):
// a part's root, another element read alone, or the page's body for the frame.
const readingPieces = new WeakMap<PageReading, Element>();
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
  catchUpReading();
  const partsIn = ({ marks }: Collected): Element[] =>
    marks.flatMap((mark) =>
      mark.stretch ? partsIn(stretchCollected(mark)) : [mark.root],
    );
  return (partRoots ??= Object.freeze(partsIn(frameCollected())));
}
// Takes the changes the watcher holds, and forgets the whole reading where the
// vocabulary moved. A settlement that moved is a change under each holder whose outcome
// it moved, to the slots it retires (`changedAt`), so only the pieces those holders
// stand in are read again; a holder this document doesn't hold forgets the whole
// reading. Every reading of the page's words takes its changes here, so a reader in the
// task that made one reads after it.
export function drainReading() {
  hear(watchReading().takeRecords());
  const vocabulary = registry.$layer?.generation;
  const before = readingHolders;
  // Read once: a kept reading (`state/kept.js`) depends on the pieces it read, which
  // a moved settlement forgets below, not on every settlement on the page.
  const holders = settlementsWith(readAtom);
  const moved =
    vocabulary === readingVocabulary && before && settledKey !== readingSettled
      ? movedHolders(before, holders)
      : null;
  if (moved) {
    readingSettled = settledKey;
    readingHolders = holders;
    changedAt("under", ...moved);
    return;
  }
  readingHolders = holders;
  if (vocabulary !== readingVocabulary || settledKey !== readingSettled) {
    documents = new WeakMap();
    frame = null;
    parts = new Map();
    stretches = new Map();
    flat = null;
    partRoots = null;
    pageVersion.move();
    resets.move();
    tellHearers(NOTHING_CHANGED);
  }
  readingVocabulary = vocabulary;
  readingSettled = settledKey;
}
function catchUpReading() {
  drainReading();
  pageVersion.read();
}
/** Says that the reading being made (state/kept.js) is derived from `element`'s own children
 * and words, so it is kept while the piece of its document's reading the element stands
 * in stands (`readingDocument`, `readingPart`, `readingStretch`), and made afresh each
 * time where no document reads the element: chrome, a node since detached, a node of a
 * parsed revision, a node in a shadow tree no document's walk enters (`declaredRoot`),
 * whose slots the watcher doesn't follow. A reading of the words under it reads them by
 * walking down from it
 * (`textNodesUnder`), which reads the version of each piece it enters, so it stands
 * while those pieces stand too. A kept reading is answered before asking where the
 * element stands: it was kept only while its document read the element, and anything
 * that moves the element out of that, its removal or chrome arriving over it, is a
 * change that forgets a piece it read. */
export function readsElement(element: Element) {
  drainReading();
  resets.read();
  const scope =
    element.isConnected && element.ownerDocument === document
      ? readingDocument(element)
      : null;
  if (!scope || !inDeclaredTrees(element) || !readsIn(scope)(element)) return unkept();
  if (scope !== pageDocument()) return void pieceVersion(scope).read();
  const piece = readingPart(element) ?? readingStretch(element);
  (piece ? pieceVersion(piece) : frameVersion).read();
}
// Whether every shadow tree `node` stands in is one the walk enters.
function inDeclaredTrees(node: Node) {
  for (
    let root = node.getRootNode();
    isShadowRoot(root);
    root = root.host.getRootNode()
  )
    if (declaredRoot(root.host) !== root) return false;
  return true;
}
/** Says that the reading being made (state/kept.js) is derived from the reading of the
 * document `scope` (`authoredScope`), so it is kept while that reading stands and an
 * answer holding the document's nodes keeps none past a change that removes them. It
 * lasts as long as the reading of the words, as the layout of the words on screen does
 * (reading-place.js), so it outlives an id or a part's name changing, where a reading
 * of the page (`pageReadingVersion`) moves with those too. A document the watcher
 * doesn't hear, such as a message body no longer in this document, detached or in
 * another, is read afresh each time. */
export function readsDocument(scope: Element) {
  drainReading();
  resets.read();
  if (!scope.isConnected || scope.ownerDocument !== document) return unkept();
  pieceVersion(scope).read();
}
// A reading of one element's words, kept as long as each piece of its document's
// reading its walk reads (`readsElement`): the watcher above is what says one has moved.
// Margin rows, the Page Map and every label ask the same elements for their words on
// every pass, and each walk asks every text node under the element where it stands,
// which on a long page costs more than the pass it serves.
const wordsRead = Object.fromEntries(
  Object.keys(READINGS).map((reading) => [
    reading,
    keptEach((element: Element) => {
      readsElement(element);
      return quoteFrom(textNodesUnder(element, reading as Reading));
    }),
  ]),
) as Record<Reading, (element: Element) => string>;
/** One element's words in `reading`, read through `get`, which follows what they are read
 * from besides the element's nodes (`followWords`); code that reads once passes
 * `readAtom`. Leaf's own surfaces, which no document reads, are read afresh without a
 * kept reading to make and drop on every pass. */
export const elementReading = (
  get: AtomRead,
  element: Element,
  reading: Reading = "says",
) => {
  followWords(get);
  return inChrome(element)
    ? quoteFrom(textNodesUnder(element, reading))
    : wordsRead[reading](element);
};
// The walk itself, over the page's words under `root`, by the page's rules for any root
// the page reading reaches (`walk`, `frame`): each word's segment, with its cell chain and
// whether a break stood before it, and the outline the walk records. A root outside the
// page, such as a widget in a message the panel shows, holds none of the page's words.
// With `marksPieces`, as the frame and each stretch are read, each part and stretch is
// left out where it stands, marked with how far through the words and the outline the
// walk had come, and a line break waiting there for a word waits past a stretch for the
// frame's reading to carry (`flatCollected`). A stretch's walk starts in `entered`, the
// context the walk holding it reached it in (`Mark`), which the page reads; another root's
// starts in the context the page reads it in, a popover over it included, so a part read
// alone says what the whole says there.
function collect(
  root: Element,
  marksPieces: boolean,
  entered: ReadingContext | null = null,
): Collected {
  const segments: Segment[] = [];
  const chains: (CellChain | null)[] = []; // the cell candidates over each segment, nearest first
  const marks: Mark[] = [];
  const keeps = READINGS.says;
  let breakBefore = false;
  const outline = outlineFold();
  const start = entered ?? (inPage(root) ? contextAt(root, null) : null);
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
        if (!marksPieces) return false;
        const stretch = !isPart(child);
        if (stretch && !isStretch(child)) return false;
        const inner = enter(ctx, child);
        // A piece reached in another context than its kept walk began in is read again.
        const kept = (stretch ? stretches : parts).get(child)?.collected;
        if (kept?.entered && !sameContext(kept.entered, inner))
          if (stretch) forgetStretch(child);
          else forgetPart(child);
        outline.enter(child, inner, true);
        marks.push({
          root: child,
          at: segments.length,
          heading: outline.count(),
          stretch,
          pending: breakBefore,
          entered: inner,
        });
        if (stretch) breakBefore = false;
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
  return {
    segments,
    chains,
    marks,
    outline: outline.read(),
    trailing: breakBefore,
    entered: start,
  };
}
// Whether two contexts open the same walk of `says` below them.
const sameContext = (a: ReadingContext, b: ReadingContext) => {
  if (
    a.chrome !== b.chrome ||
    a.silenced !== b.silenced ||
    a.popover !== b.popover ||
    a.generated !== b.generated ||
    a.gen !== b.gen ||
    a.block !== b.block ||
    a.textBlock !== b.textBlock ||
    a.words !== b.words ||
    a.island !== b.island
  )
    return false;
  let x = a.cells;
  let y = b.cells;
  for (; x && y; x = x.up, y = y.up)
    if (x.el !== y.el || x.editing !== y.editing) return false;
  return x === y;
};
const partCollected = (root: Element) =>
  (partPiece(root).collected ??= collect(root, false));
const stretchCollected = ({ root, entered }: Mark) =>
  (stretchPiece(root).collected ??= collect(root, true, entered));
// The frame's own walk: the page less its parts and its stretches.
const frameCollected = () => (framePiece().collected ??= collect(pageDocument(), true));
// The frame's words, each stretch's put back where it stands, as one walk of the page
// reads them: a line break waiting at a stretch's edge goes to the next word, wherever it
// stands, and each part's mark counts the words before it. Each segment is this
// reading's own, since a reading writes where its segments stand (`indexed`) and the
// next is told apart from it by comparing the two (quote-search.js, `changedSpan`); a frame holding no
// stretch is its own walk's.
function flatCollected(): Flat {
  if (flat) return flat;
  const top = frameCollected();
  if (!top.marks.some(({ stretch }) => stretch))
    return (flat = { ...top, reading: null, runs: null });
  const segments: Segment[] = [];
  const chains: (CellChain | null)[] = [];
  const marks: PartMark[] = [];
  let waiting = false;
  const put = (piece: Collected) => {
    let k = 0;
    const take = (until: number) => {
      for (; k < until; k++) {
        const segment = piece.segments[k] as Segment;
        segments.push({ ...segment, breakBefore: segment.breakBefore || waiting });
        chains.push(piece.chains[k] ?? null);
        waiting = false;
      }
    };
    for (const mark of piece.marks) {
      take(mark.at);
      if (!mark.stretch) {
        marks.push({ root: mark.root, at: segments.length });
        continue;
      }
      waiting ||= mark.pending;
      put(stretchCollected(mark));
    }
    take(piece.segments.length);
    waiting ||= piece.trailing;
  };
  put(top);
  return (flat = { segments, chains, marks, reading: null, runs: null });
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
 * the walks that read its pieces (`wholeOutline`), or a message's, walked as the page's
 * is; each kept as long as its document's reading stands. */
export function documentOutline(scope: Element): OutlineReading {
  if (scope === pageDocument(scope.ownerDocument)) {
    catchUpReading();
    return (documentReading(pageDocument()).outline ??= wholeOutline());
  }
  if (!scope.isConnected) return outlineReading(scope);
  catchUpReading();
  const kept = documentReading(scope);
  return (kept.outline ??= outlineReading(scope));
}
function outlineReading(root: Element): OutlineReading {
  const outline = outlineFold();
  walk(root, () => {}, null, null, outline.enter);
  return outline.read();
}
// The page's outline, put together from its pieces: the frame's, with the headings of
// each stretch, and of each part holding one, spliced in at its mark. What stood over an
// element in a part or a stretch is that piece's own record of it under what stood over
// the piece's root in the walk that reached it (`joined`), so a part is read for its
// outline only where it holds a heading or someone asks what stands over an element in
// it. A piece's headings head nothing outside it, since no part or stretch is a heading
// or a header (`PART`, `isStretch`), and none outside it stands in a container inside
// it, so each walk records what one walk of the page would.
function wholeOutline(): OutlineReading {
  const top = frameCollected();
  const outline: Element[] = [];
  // The outline each stretch's walk recorded, as this outline was put together from them.
  const walked = new Map<Element, WalkedOutline>();
  const put = ({ outline: own, marks }: Collected) => {
    let from = 0;
    for (const mark of marks) {
      const { root, heading, stretch } = mark;
      if (!stretch && !partHeaded(root)) continue;
      outline.push(...own.outline.slice(from, heading));
      from = heading;
      if (!stretch) outline.push(...partCollected(root).outline.outline);
      else {
        const piece = stretchCollected(mark);
        walked.set(root, piece.outline);
        put(piece);
      }
    }
    outline.push(...own.outline.slice(from));
  };
  put(top);
  const spliced = outline.length > top.outline.outline.length;
  // The outline of the walk that reads an element outside every part, the frame's or a
  // stretch's, and that stretch; none under a stretch no walk reaches, which one walk of
  // the page never enters either.
  const holding = (element: Element) => {
    const root = stretchOver(element);
    return { root, own: root ? walked.get(root) : top.outline };
  };
  // What stood over an element outside every part as one walk of the page reached it.
  const overOut = (element: Element): Over | null | undefined => {
    const { root, own } = holding(element);
    const state = own?.over.get(element);
    return root ? joined(state, root, overOut(root) ?? null) : state;
  };
  const overIn = (element: Element): Over | null | undefined => {
    const part = readingPart(element);
    if (!part || part === element) return overOut(element);
    return joined(
      partCollected(part).outline.over.get(element),
      part,
      overOut(part) ?? null,
    );
  };
  const aboveIn = (heading: Element) => {
    const part = readingPart(heading);
    if (part) return partCollected(part).outline.above;
    return holding(heading).own?.above ?? NOTHING_ABOVE;
  };
  return {
    outline: spliced ? Object.freeze(outline) : top.outline.outline,
    at: spliced
      ? new Map(outline.map((heading, index) => [heading, index]))
      : top.outline.at,
    over: { get: overIn },
    above: {
      has: (heading) => aboveIn(heading).has(heading),
      get: (heading) => aboveIn(heading).get(heading),
    },
  };
}
const NOTHING_ABOVE: ReadonlyMap<Element, Element | null> = new Map();
// A record a part's or a stretch's own walk made, which started at its root with nothing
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
// Whether a part holds a heading of the page's outline: not where no heading stands in it,
// in a declared shadow tree under it, or among what a slot in either shows, as in most
// parts of data, which then need no walk for the outline; otherwise as its walk recorded.
function partHeaded(root: Element) {
  const piece = partPiece(root);
  const heading = (element: Element) =>
    element.matches(HEADING) || element.querySelector(HEADING);
  const holds = (scope: Element | ShadowRoot) =>
    scope.querySelector(HEADING) !== null ||
    [...scope.querySelectorAll("slot")].some((slot) =>
      slot.assignedElements({ flatten: true }).some(heading),
    );
  piece.headed ??=
    partScopes(root).some(holds) && partCollected(root).outline.outline.length > 0;
  return piece.headed;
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
/** The elements with one of `tags` that stand where the page reading reads its words,
 * in reading order. Each piece's are kept until that piece changes, so after a change
 * only the piece it landed in is searched again. The frame's and each stretch's are
 * among the elements its own walk entered, which its outline records in the walk's
 * order, each part's and stretch's root where it stands (`over`). A part's are found
 * natively in its trees (`partScopes`) and among what their slots show, keeping those
 * the walk reaches. Only the watcher says a piece changed, and it hears an element
 * arrive or leave wherever the reading reads. An element's tag never changes, while a
 * marker it bears, such as its `id` or `class`, can change without the watcher hearing
 * it. */
export function readingElements(tags: readonly string[]): Element[] {
  catchUpReading();
  const names = new Set(tags);
  const key = tags.join(",");
  const reads = readsIn(pageDocument());
  const elementsOf = (piece: Piece, { outline, marks }: Collected): Element[] => {
    const left = new Map(marks.map((mark) => [mark.root, mark]));
    let own = piece.matched.get(key);
    if (!own)
      piece.matched.set(
        key,
        (own = [...outline.over.keys()].filter(
          (element) =>
            left.has(element) || (names.has(element.localName) && reads(element)),
        )),
      );
    return own.flatMap((element) => {
      const mark = left.get(element);
      if (!mark) return [element];
      if (!mark.stretch) return partElements(element, names, key);
      const walked = stretchCollected(mark);
      return elementsOf(stretchPiece(element), walked);
    });
  };
  return elementsOf(framePiece(), frameCollected());
}
function partElements(
  root: Element,
  names: ReadonlySet<string>,
  key: string,
): Element[] {
  const piece = partPiece(root);
  const kept = piece.matched.get(key);
  if (kept) return kept;
  const scopes = partScopes(root);
  const query = [...names, "slot"].join(", ");
  const found = new Set<Element>();
  const search = (scope: Element | ShadowRoot) => {
    if (isElement(scope) && names.has(scope.localName)) found.add(scope);
    for (const element of scope.querySelectorAll(query)) {
      if (names.has(element.localName)) found.add(element);
      if (!isHTML(element, "slot")) continue;
      for (const shown of element.assignedElements({ flatten: true }))
        if (!scopes.some((within) => within.contains(shown))) search(shown);
    }
  };
  scopes.forEach(search);
  const reads = readsIn(pageDocument());
  const matched = [...found]
    .filter((element) => walkedTo(element, root) && reads(element))
    .sort(readingOrder);
  piece.matched.set(key, matched);
  return matched;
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
// a block can hold a run on each side of one. Kept on the piece each run came from, so
// it moves exactly when its words do.
export function pageRuns(reads: (part: Element) => boolean): BlockRun[] {
  catchUpReading();
  const words = flatCollected();
  const own = (words.runs ??= runsOf(words.segments, words.marks));
  return own.flatMap((run) =>
    !("root" in run) ? [run] : reads(run.root) ? partRuns(run.root) : [],
  );
}
function partRuns(root: Element): BlockRun[] {
  const piece = partPiece(root);
  piece.runs ??= runsOf(partCollected(root).segments, []);
  return piece.runs as BlockRun[];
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
export const framePartMarks = (): readonly PartMark[] => flatCollected().marks;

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

// The reading the element keyed `key` has now, read again where it changed: the frame's
// for the page's body, else the element's own words; null where the page reads it no
// longer.
function pieceReading(key: Element) {
  if (key === pageDocument()) return pageText();
  return inPage(key) ? pageText(key) : null;
}

const quoteIndex = createQuoteIndex<Segment>({
  pieceKey: (text) => readingPieces.get(text),
  pieceReading,
  catchUp: catchUpReading,
  holdsSlot,
});
export const { trackQuotes, quotesChanged, quoteCopies, findQuote } = quoteIndex;
