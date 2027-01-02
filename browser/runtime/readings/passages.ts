/* The page's one DOM reading and quote resolver.

   Passages use one representation: ordered segments `{node, start, end}` over composed
   text. `textNodesUnder` produces the segments, and quote capture, quote resolution,
   reading position, element labels, and version-comparison readings all use them. Never
   introduce another text walk for one of those jobs: the page's words are `wholePage()`
   and its prose `pageText()` (each with its `segments`), its blocks `pageRuns()`, those
   under one element `pageText(el)`, and one element's own words are `says(el)`
   (`passageText`) or `textNodesUnder(el, reading)`. Each segment also carries the
   `block` its words read in, their typographic `textBlock`, and the generated element
   (`gen`) they stand in, which the walk knew on its way down. A datum starts a reading
   block without inserting whitespace into inline text; a cut segment keeps these facts.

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
   core services builds once per document and closes with it. It keeps what one walk of
   the page found, until it hears a change to it, and what readings make of that as first
   asked: the page's prose (`pageText()`), all its words (`wholePage()`), the runs of its
   blocks (`pageRuns`) and its outline (`documentOutline`). Each segment carries the
   datum it stands apart from the prose in (`part`). A reading of one element in the page
   (`pageText(element)`) is kept with the walk until the page changes; `passageText` walks
   it as it is asked. The
   document reports its own changes, so anything else the reading is built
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
   A module writes the said marker on its words; `controlAttributes` writes the control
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

   A quote's copies are found by a search of the reading asked. As the page changes, the
   walk reads the words around each change and names the quotes anchor placement keeps
   that it can have moved (readings/quote-search.js, `keptQuotes`).

   Sibling modules under `readings/` own the pure sub-engines over these segments and
   readings: `segment-text.js` normalizes segments into prose or lines and maps raw
   coordinates; `quote-search.js` owns letter spelling and exact-context quote matching;
   `passage-geometry.js` maps segments to DOM Ranges and rendered line boxes; and
   `passage-search.js` owns live user search (`pageMatches`) and display context
   (`contextAround`).

   Shadow trees: only open roots declared through `shadow` join the page reading;
   any other root is opaque, and its host reads by its light children (`walk`).
   `shadowRootsIn` (dom/shadow.js) finds the declared ones. `textNodesUnder` crosses
   those roots, `pageRange` hands the ones a selection's ends stand in to
   `getComposedRanges`, and `upFrom`, `isWithin` (lib/composed-tree.js), and `closestAcross`
   cross back to the host.

   Identity crosses the same boundary. `elementById` searches the document and declared
   open roots. `pageQueryAll` clears or queries marks everywhere the runtime may write.
   `focused` (dom/focus.js) descends through retargeted `document.activeElement`
   until it finds the actual control.

   Hit testing asks two different questions. Where the exact element matters,
   `elementFromPointAcross` and the marks' hit test (annotations/comment-marks.js,
   `markHit`) descend into a declared shadow root, as the aim does to place its hand and
   crosshair (annotations/composing/aim.js). Where the widget is enough,
   `document.elementFromPoint` names the host. Choose the reading by the question, not by
   convenience.

   The page's widget inventory remains the document's declared inventory. Do not
   silently discover nested widget families inside shadow roots as new top-level
   content. */

import { Atom, Context, Effect, Layer, PubSub, Stream } from "/vendor/effect-ui.js";
import { isWithin, upFrom } from "../lib/composed-tree.js";
import { isShadowRoot, shadowHost } from "../shared/shadow-host.js";
import {
  alongClimb,
  builtIn,
  closestAcross,
  composedParentNode,
  eachRenderedElement,
  holdingElement,
  isElement,
  isHTML,
  isNode,
  isSVG,
  isText,
  renderedParent,
  closedIn,
  treesUnder,
} from "../shared/shadow-tree.js";
import {
  AUTHORED,
  drawnFrom,
  frameOf,
  GENERATED,
  generatedNode,
  generatedOver,
  isWidgetTag,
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
import { LAYOUT } from "../shared/widget-events.js";
import { afterScript } from "../base/rendering.js";
import { objectIds } from "../base/ids.js";
import { elementsIn } from "../base/elements-in.js";
import { liveStages, stageOf } from "../dom/arrivals.js";
import {
  declaredIn,
  declaredRoot,
  refuseShadowRoot,
  queryAllUnder,
} from "../dom/shadow.js";
import { holdsRange, pageRange } from "../dom/native-selection.js";
import { emptied, registry, settlementIn, upgrades } from "../state/registry.js";
import { SUGGESTION } from "../shared/suggestion.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { pageUpgraded } from "../base/page-readiness.js";
import { ServerClient } from "../transport/server-client.js";
import { documentCapability } from "../base/document-context.js";
import { readApplication, selectPart } from "../state/semantic-state.js";
import { CONTEXT, PHRASING, SILENT, TEXT_BLOCK } from "../state/kernel-facts.js";
import {
  EDGE,
  cut,
  firstPassing,
  linesFrom,
  neighborhood,
  readSegments,
  shownApart,
  spacedFrom,
} from "./segment-text.js";
import {
  INLINE_TAGS,
  inlineElement,
  inlineText,
  normalizeInline,
  safeInlineAttrs,
  type Inline,
  type InlineNode,
} from "../shared/inline.js";
import { isFormula } from "../lib/formulas.js";
import { keptQuotes, spellingOf, type Landing } from "./quote-search.js";
import type {
  IndexedRawSegment,
  RawSegment,
  SearchableReading,
  TextUnit,
  Visit,
} from "./segment-text.js";
import {
  sourceElements,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";

type CellChain = { el: Element; fences: boolean; up: CellChain | null };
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
  cells: CellChain | null;
  field: Element | null;
  part: Element | null;
};
export type Segment = RawSegment & {
  lineBefore?: string;
  whiteSpace?: string;
  cut?: boolean;
  /** The passage cell candidates over it, nearest first. */
  cells: CellChain | null;
  /** The editing host, or the readonly island in one, it stands in. */
  field: Element | null;
  /** The datum its words are read apart from the prose in (`isPart`). */
  part: Element | null;
  /** Whether a part starts between it and the words before it. */
  partBefore?: boolean;
};
type IndexedSegment = IndexedRawSegment<Segment>;
export type PageReading = SearchableReading<Segment>;
/** A document's headings, each in the order the walk reads them. */
export type Outline = {
  readonly headings: readonly Element[];
  readonly at: ReadonlyMap<Element, number>;
  /** The headings that head each container (`headed`). */
  readonly heads: ReadonlyMap<Element | null, readonly Element[]>;
  /** The nearest heading of a higher rank before each in its container, as a reader
   * takes a flow of h2s to stand under the h1 over them. */
  readonly above: ReadonlyMap<Element, Element | null>;
};
type Reading = keyof typeof READINGS;

type Settlements = ReadonlyMap<string, { tag: string; retires: string }>;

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
// Which slot an outcome retires is one rule this and the server's reading
// (server/source/passages.ts) share (shared/suggestion.js). Which outcome stands is the
// application's reading of the log and this tab's own gestures, so the readings take it
// from the publisher, as each widget's `WidgetHost` does (host/widget-host.js,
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
  const holders: Map<string, { tag: string; retires: string }> = new Map();
  for (const [id, { state }] of root.effective.widgets) {
    const tag = root.document.authored.get(id)?.tag;
    const retires = tag === undefined ? null : settlementIn(tag, state)?.retires;
    if (tag !== undefined && retires) holders.set(id, { tag, retires });
  }
  return holders;
}
const settled = selectPart(settlementsOf);
const settlementsWith = (get: AtomRead): Settlements => get(settled.atom);
/** Follows through `get` what the words the page draws under `node` are read from: the
 * nodes there, which the walk tells it of as it hears them change (`followDrawn`), and
 * the settlements, which take words off the page. Each reader of a drawn element's words
 * that takes `get` reads it (`passageText`, `saysInlineWith`, `contentLabel`), so it follows them
 * as a widget or a script redraws them. A reader of a Source element's words follows the
 * Source it holds and the settlements alone (`contentLabel`): what the author's markup settles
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
  const id = holder && builtIn(holder, "id");
  if (!id || el.ownerDocument !== document) return false;
  // Read once by default, as the walk's drain reads it: the page's reading is forgotten
  // when a settlement moves.
  const settlement = (holders ?? settlementsWith(readAtom)).get(id);
  return settlement?.tag === holder.localName && settlement.retires === el.localName;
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
  if (holders.get(builtIn(el, "id"))?.tag !== el.localName) return false;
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
export const DATUM = "[data-lf-projection][data-lf-item]";
// A part of the page's words, which its prose leaves out: a datum whose words are parted
// from those around it, and which heads nothing outside it.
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
// A selection of the page's own words, as against none, a bare caret, or one made inside
// the runtime's own layer. That is the line between a user reaching for a passage and
// one working the chrome, and it is the question every caller here is really asking.
//
// Whether anything is selected is asked of the range the user drew (`pageRange`), not
// of `isCollapsed`. A drag wholly inside a `shadow` widget comes back from Chrome
// with both ends clamped to the host's one place in the light DOM, so the selection
// reports itself collapsed while it paints and copies the words: code dragged across in
// a rendered diff raised no Comment field, and `c` opened a comment on the page with no
// passage at all. The anchor's side is still read off the clamped node, which is the
// host's place, and so answers for the widget the words are in.
//
// Firefox names an end of a drag that passes over a shadow root by the root's near side,
// which can be Leaf's own, as in a thread or a question's Done, so an end also counts as
// the page's where the range runs from page words to page words.
const drawn = (sel: Selection | null): sel is Selection =>
  holdsRange(sel) && !pageRange(sel).collapsed;
const endsInPage = (sel: Selection, end: Node | null) => {
  if (pageWords(end)) return true;
  const { startContainer, endContainer } = pageRange(sel);
  return pageWords(startContainer) && pageWords(endContainer);
};
export const pageSelection = () => {
  const sel = getSelection();
  return drawn(sel) && endsInPage(sel, sel.anchorNode) ? sel : null;
};
// Where a selection ends, as against where it began: the near end is what `pageSelection`
// asks about, and the far end is the one a drag can throw. The layer stands after and to
// the right of the document, so a hand that overshoots it puts the browser's own extension
// through everything in between — a passage five words long, a pointer 40px past the panel
// edge, and the capture came back holding 14,387 characters, a mark over 22,140 of them,
// and a field whose accessible name read the whole document out.
//
// Not a question `pageSelection` may fold in, and ⌘A is why: select-all means the document
// and lands its far end past the page's last words by definition, so a rule over every
// selection would refuse the one gesture that legitimately covers everything. Which
// gesture made it is what tells the two apart, and only the pointer release knows
// (annotations/composing/page-selection.js, where a drag that left the document is put
// back to what it had inside it).
export const leftThePage = (sel = getSelection()) =>
  drawn(sel) && !endsInPage(sel, sel.focusNode);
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
// Startup reads a page that stages trees before the page upgrades, so a page whose module
// staged bare text never presents even when nothing else has read its words yet.
export function refuseBareText() {
  if (liveStages().length) pageWalk().page();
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
// through `enter` from the top. A walk starts from it at its root, and `readingElements`
// asks it whether the page reads an element (`readsIn`), so what it finds is what a walk
// reads.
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
  cells: null,
  field: null,
  part: null,
});
// The markers are the selectors the point readings climb with — `UI_MARKS` and `SAID`
// (base/ui-marks.js, `uiInside`), `GENERATED` (`authored`), `GEN`, `TEXT_BLOCK` — and
// the walk asks each of one element with `matches`, so a marker added to a selector
// reaches both. `MARKS` joins the attribute markers, so an element whose attributes are
// only a class or an id is settled by one match.
const GEN = "[data-lf-gen], [data-lf-projection]";
// An authored popover's words, such as a gloss's explanation, stand apart from the words
// around them until shown, so the page says none of them (`says`) and a quote runs
// across the popover, as the server's reading of the file does
// (server/source/passages.ts), and they name nothing (`named`), though the author wrote
// them. A popover a module draws, as a side list's tab strip is, is its own apparatus,
// whose declared labels the page says wherever they show.
const POPOVER = "[popover]";
// A tag chip (`.lf-tag`), such as "new" beside a heading, labels the element it stands
// in. The page says its words (`says`), and they are no part of the element's name
// (`named`).
const TAG = ".lf-tag";
const OWN = `[${AUTHORED}]`;
const MARKS = [UI_MARKS, GENERATED, POPOVER, TAG, OWN].join(", ");
export const TEXT_BLOCK_TAGS = new Set(TEXT_BLOCK.split(","));
// A projected datum is independently addressable, even when its rows share one pre.
// A closer paragraph or other text block still supplies the datum's reading grain.
const BLOCKS = `${TEXT_BLOCK}, ${DATUM}`;
// `uiInside`'s rule at one element: true where it starts chrome, false where a declared
// label starts the page's words again inside chrome, null where it starts neither.
const chromeMark = (el: Element) => (el.matches(UI_MARKS) ? !el.matches(SAID) : null);
// What no label can speak through: an element whose text is none of the page's words
// (`$passages.silent`) and a slot the user's decision retired. A widget's source the widget's own drawing takes over is gone with what that drawing
// leaves out; where its drawing shows it, it is the page's words.
const silences = (el: Element) => SILENT.has(el.localName) || retiredSlot(el);
// Whether a passage holds words of a native editing host's value, which the user may
// change, so automatic control capture never quotes them. A user's actual Range there
// remains readable.
export const holdsEditedValue = (segments: readonly Segment[]) =>
  segments.some(({ node }) => isEditing(elementOver(node)));
// A cell candidate: an opaque widget or one of its authored children, which always
// fence, or a generated element, which fences once a word of the page's reading is its
// own (`indexed`). A module may rearrange its children and rewrite the words it
// generates, so a cell keeps a selection's context off what the module draws next to
// it, and a snapped end in the cell it was put in, as in one side of a suggestion. A
// quote runs on from one authored child into the next (`indexed`, `walls`).
//
// An opaque widget is a mounted host whose module draws it (`upgrades`) and that does
// not keep its markup as the author wrote it (`verbatim`). Its authored children stand
// directly under it or in the `AUTHORED` container its view drew.
const opaqueHost = (el: Element | null): boolean =>
  el !== null &&
  isWidgetTag(el) &&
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
// marks are somebody else's (`frameOf`).
//
// `words` is the element the words under it are read in: the nearest one whose words
// are not the words beside it, which every element is but those a line of words runs
// through (`phrasing`). Two runs of words read in
// different elements are parted by a space, so two widgets side by side read apart,
// whatever tree their words are drawn in. Two read in one meet at an edge, a place a
// word may end (quote-search.js): only the page's CSS says whether
// `<span>one</span><span>two</span>` shows one word or two, so a quote finds it either way.
function enter(
  ctx: ReadingContext,
  el: Element,
  inFrame: boolean = true,
): ReadingContext {
  const marked = el.hasAttributes() && el.matches(MARKS);
  const host = inFrame && isWidgetTag(el);
  const sourced = drawnFrom(el) !== null;
  const explicitOwn = marked && el.matches(OWN);
  const markedGen =
    (!explicitOwn && ctx.markedGen) || (marked && inFrame && el.matches(GENERATED));
  const hostGen = !markedGen && ctx.host !== null && !sourced && !explicitOwn;
  const textBlock = TEXT_BLOCK_TAGS.has(el.localName);
  const block = textBlock || el.matches(DATUM);
  const editing = editingBoundary(el);
  const fences = opaque(el) || editing;
  const cell = fences || (marked && el.matches(GEN)) || hostGen;
  const silent = !ctx.silenced && silences(el);
  const apart = !phrasing(el);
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
    cells: cell ? { el, fences, up: ctx.cells } : ctx.cells,
    field: editing ? el : ctx.field,
    part: ctx.part ?? (block && isPart(el) ? el : null),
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
const segmentIn = (
  node: Text,
  ctx: ReadingContext,
  breakBefore: boolean,
  partBefore = false,
): Segment => ({
  node,
  start: 0,
  end: node.data.length,
  block: ctx.block,
  textBlock: ctx.textBlock,
  words: ctx.words,
  gen: ctx.gen,
  cells: ctx.cells,
  field: ctx.field,
  part: ctx.part,
  breakBefore,
  partBefore,
});
// Which text each named reading keeps. `says` skips the runtime's own words, whatever
// is silenced and an authored popover's words (`POPOVER`); `wrote` skips everything an
// upgrade generated, a declared label included; `named`, the words that name an element,
// is `wrote` less what is silenced, a popover's and a tag chip's (`TAG`), as the server's name text is
// (`elementName` in server/source/passages.ts).
// Like every reading its chrome is bounded at the root's frame, so chrome above that
// widget is not its apparatus.
const READINGS = {
  says: (ctx) => !ctx.chrome && !ctx.silenced && !ctx.popover,
  wrote: (ctx) => !ctx.generated,
  named: (ctx) => !ctx.generated && !ctx.silenced && !ctx.popover && !ctx.tag,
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
        cells: { el: ctx.host, fences: opaque(ctx.host), up: ctx.cells },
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
// after the page's last paragraph and every neighbor of theirs a lie.
//
// A slotted node reads in its light context, which is its host's: the hosts and slots the
// walk passed keep the context they carried, what the root starts over included, and a
// node assigned from anywhere else (a flattened fallback, a host above the root) is asked
// where it stands.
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
// the words before a place (`wordsBeside`).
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
      // In its light context, but read among the words, and in the part, where the slot
      // draws it.
      const drawn = (node: Node) => ({
        ...contextOver(node),
        words: inner.words,
        part: inner.part,
      });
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
  // with nothing over it. A popover or tag chip counts from below the root, as the
  // server reads a name's own subtree: a heading inside a popover is still named by its
  // words (`named`), and a gloss's card says its own words (`says`) where a preview of
  // its place reads them.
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
// next; `until` ends the reading where that element starts; and `upTo` ends it at that many
// characters other than whitespace, so a long block costs what its reader shows
// (`excerpt`). Where a word still follows, the last segment says so (`cut`).
export function textNodesUnder(
  root: Node,
  reading: Reading = "says",
  boundary: ((element: Element, count: number) => boolean) | null = null,
  format: "prose" | "lines" = "prose",
  only: { drawn?: boolean; until?: Element | null; upTo?: number } = {},
): Segment[] {
  const keeps = READINGS[reading];
  const draws = only.drawn ? drawnHere() : null;
  let ended = false;
  let wanted = only.upTo ?? Infinity;
  const segments: Segment[] = [];
  const wordsPast = (text: string) => {
    const last = segments.at(-1);
    if (!last || !/\S/.test(text)) return;
    last.cut = true;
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
      if (wanted <= 0) return wordsPast(text);
      const whiteSpace =
        format === "lines"
          ? style(node.assignedSlot ?? elementOver(node)).whiteSpaceCollapse
          : "";
      let end = text.length;
      if (wanted !== Infinity)
        for (const { 0: letter, index } of text.matchAll(/\S/gu))
          if (--wanted === 0) {
            end = index + letter.length;
            break;
          }
      segments.push({
        ...segmentIn(node, ctx, breakBefore),
        end,
        ...(format === "lines" && { lineBefore, whiteSpace }),
      });
      breakBefore = false;
      lineBefore = "";
      if (wanted === 0) wordsPast(text.slice(end));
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
export const pageDocument = (doc = document) => doc.body;
export const inPage = (node: Node | null | undefined) =>
  isWithin(node, pageDocument()) && !leafSurface(node);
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

// The page's segments a range covers, in reading order, clipped to where it starts and
// ends: from the first that is not before its start up to the first that is not before
// its end, and that one too where it is the end's own text node. A walk from the range's
// own root would read whatever that root holds: select-all beside a `shadow` widget
// composes a range over <html>, and the reading has no position for its <title>.
export function segmentsIn(range: AbstractRange) {
  const { startContainer, startOffset, endContainer, endOffset } = range;
  const { segments } = pageWalk().page();
  const first = firstPassing(
    segments,
    ({ node }) => !beforePoint(node, startContainer, startOffset),
  );
  const stop = firstPassing(
    segments,
    ({ node }) => !beforePoint(node, endContainer, endOffset),
    first,
  );
  const past = segments[stop]?.node === endContainer ? stop + 1 : stop;
  const covered = [];
  for (const segment of segments.slice(first, past)) {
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
export const blockAt = (node: Node | null) => closestAcross(node, BLOCKS);
// The unit a segment's words are read as part of: its block as the walk carried it,
// else the element holding the text (the walk refuses text with none).
export const segmentBlock = (segment: RawSegment) =>
  segment.block ?? segment.node.parentElement;

export const quoteFrom = (segments: readonly Segment[], visit?: Visit) =>
  readSegments(segments, false, visit);
export const readingFrom = (segments: readonly Segment[]) =>
  readSegments(segments, true);

// What an element says, read the way this file reads the page everywhere else. A widget
// wanting the words in one of its own slots asks for them here rather than through
// `textContent`, because the two differ: the paint pass writes a hidden line into any text
// block that carries a comment, including blocks inside a widget, and `textContent` returns
// it. A suggestion labeled that way offered to accept “Retry three times. 1 comment”.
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
/** The words of an element as the page tells them, without Leaf's own controls or an
 *  authored popover's words. The reading refreshes through `get` as the words change or a
 *  decision takes some off the page. It includes words the page hides, such as a closed
 *  `<details>`'s. `drawn: true` keeps only the words drawn at the moment of the reading,
 *  but a `<details>` that later opens or closes still doesn't refresh it.
 *  `format: "lines"` keeps line breaks, and `until` stops at an element. */
export const passageText = (get: AtomRead, el: Node, options: SaysOptions = {}) => {
  followWords(get, el);
  return saying(el, options);
};
/** `saysInline`, read through `get` as `passageText` reads `says`. */
export const saysInlineWith = (get: AtomRead, el: Element): Inline => {
  followWords(get, el);
  return saysInline(el);
};
/** The start of what an element says, as `says` reads it, for a reader that shows no
 * more than that: read no further than `upTo` characters other than whitespace. `cut` is
 * whether words still follow, so the reader can say the place runs on. */
export function excerpt(
  el: Node,
  options: SaysOptions & { upTo?: number },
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
/** What the page draws now of a selection's segments, as the runs the selection paints.
 *  Hidden words break it, as a filter's hidden rows break a drag down its list, and the
 *  elements beside the hidden one, such as the other rows, each hold a run of their own
 *  (`piece`), so each run stays one passage however the page sorts them. */
export function drawnRuns(segments: readonly Segment[]) {
  const draws = drawnHere();
  const hidden = new Set(segments.filter(({ node }) => !draws(node)));
  if (!hidden.size) return [{ piece: null, segments: [...segments] }];
  const broken = new Set<Element | null>();
  for (const { node } of hidden) {
    let box = upFrom(node);
    while (box && !draws(box)) box = upFrom(box);
    broken.add(box);
  }
  const pieceOf = (node: Node) => {
    let piece: Node | null = node;
    while (piece && !broken.has(upFrom(piece))) piece = upFrom(piece);
    return piece;
  };
  const runs: { piece: Element | null; segments: Segment[] }[] = [];
  let last: Node | null | undefined;
  for (const segment of segments) {
    const piece = hidden.has(segment) ? undefined : pieceOf(segment.node);
    if (piece !== undefined && piece === last) runs.at(-1)!.segments.push(segment);
    else if (piece !== undefined)
      runs.push({ piece: isElement(piece) ? piece : null, segments: [segment] });
    last = piece;
  }
  return runs;
}
/** Whether the page draws what `element` holds now, by what the browser computes: the
 * nearest box at or over it (`display: contents` makes none) is drawn
 * (`checkVisibility`) and shows what it holds rather than skipping it
 * (`content-visibility: hidden`, as a `hidden="until-found"` fold and a closed
 * disclosure's body are), and, with `visibility`, `element` inherits
 * `visibility: visible`. What a `content-visibility: auto` box skips off screen is drawn
 * once scrolled to, by the same rules, so it is asked as it is, which styles what is
 * asked; what `hidden` skips is answered without styling it (shared/shadow-tree.js, `closedIn`). */
export function drawsWithin(element: Element, visibility: boolean = true) {
  for (let box = element as Element | null; box; box = renderedParent(box)) {
    if (box.checkVisibility())
      return (
        getComputedStyle(box).contentVisibility !== "hidden" &&
        (!visibility ||
          !/^(hidden|collapse)$/.test(getComputedStyle(element).visibility))
      );
    if (closedIn(box)) return false;
    if (getComputedStyle(box).display !== "contents") return false;
  }
  return false;
}
// `Source` as inert elements under `parent`, which the walk reads as it reads a drawn
// one, less the slots a decision retired (`settled`).
function sourceElement(
  source: SourceElement,
  settled: Settlements | null,
  parent: Node,
): Element {
  sourceElements([source], parent, {
    omit: (node, holder) => {
      if (!holder) return false;
      const own = holder.attrs.id ? settled?.get(holder.attrs.id) : undefined;
      return (
        SILENT.has(node.tag) || (own?.tag === holder.tag && own.retires === node.tag)
      );
    },
  });
  return parent.lastChild as Element;
}
const inert = document.implementation.createHTMLDocument("");

/** Pure inline reading of authored `Source` prose (for a widget echoing its own
 *  `children`, such as a gloss's phrase/card or an option's description), read as one
 *  text block, so phrasing keeps its adjacency. */
export const sourceInline = (target: SourceNode | readonly SourceNode[]): Inline => {
  const nodes = typeof target === "string" ? [target] : target;
  const element = sourceElement(
    "tag" in nodes ? nodes : { tag: "span", key: "", attrs: {}, children: nodes },
    null,
    inert.createElement("p"),
  );
  return inlineOfSegments(textNodesUnder(element), element);
};

/** What the author wrote in an element, as the label of a widget's own part, preserving
 *  safe inline markup (`lib/inline.js`). It leaves out an authored popover's words, a tag
 *  chip's, and the words a widget adds, such as the mark on a picked row, which
 *  `passageText` reads. `nameOf` gives the name Leaf calls the element by, which an
 *  attribute or a caption can set: for `<button aria-label="Delete draft">Delete</button>`
 *  it says "Delete draft", and `contentLabel` says "Delete". */
// It is read through `get`: a Source element's words follow the settlements, and a drawn
// element's what `passageText` follows.
export const contentLabel = (get: AtomRead, el: Node | SourceElement): Inline => {
  const drawn = "nodeType" in el;
  if (drawn) followWords(get, el);
  const node = drawn
    ? el
    : sourceElement(el, settlementsWith(get), inert.createDocumentFragment());
  return inlineOfSegments(textNodesUnder(node, "named"), node);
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
// every gesture. Each such surface is a Leaf surface (`LEAF_SURFACE`), in no document's
// reading (`readingDocument`), so its records are not read.
//
// `class` is in the filter for `.lf-ui`. `slot` and `name` are in it for slot
// assignment, though `name` assigns only on a `<slot>`. `id` says
// nothing about them either, but an anchor's section is found by it, so its changes
// are heard and reported apart from the reading (`hear`). The attributes a part of the
// page is named by (addressable-names.js, `ownNaming`) say nothing about the words
// either, and are heard only for what the page's filings read (`refiles`).
//
// What names an element by the authoring contract (addressable-names.js, `ownNaming`):
// a disclosure's summary, a figure's, table's or fieldset's caption, a control's
// <label>, and the attributes that name their own element. `for` and `type` name nothing
// themselves, but a change to either decides which <label> names a control.
const SUMMARY = "summary";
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
  AUTHORED,
  "data-lf-projection",
  "data-lf-item",
  "popover",
  "slot",
  "name",
  "contenteditable",
  "id",
  ...NAMING_ATTRIBUTES,
];
// The marks a widget draws on an item of its data besides its key, which name the item
// and where its value came from rather than move its words (records/projection/data.js,
// `itemMarks`).
const DATA_MARKS = [
  "data-lf-identity",
  "data-lf-item-label",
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
/** Whether `node` is Leaf's own, rather than the page's or what a message's writer put
 *  in it. */
export const leafOwn = (node: Node) =>
  Boolean(closestAcross(node, DOCUMENTS)?.matches(LEAF_SURFACE));
const readingDocument = (node: Node): Element | null => {
  const at = closestAcross(node, DOCUMENTS);
  if (at) return at.matches(MESSAGE_BODY) ? at : null;
  return node.isConnected && !isWithin(node, pageDocument()) ? null : pageDocument();
};
// Whether text standing directly under `element` is in the reading of the document
// `scope`, with chrome counted from where that document's own walk frames it
// (`frameOf`): from the top for the page, from the body for a message.
const readsIn = (scope: Element): ((element: Element) => boolean) => {
  const frame = frameOf(scope);
  return (element) => READINGS.says(contextAt(element, frame));
};
// Whether a record moves what a walk reads where it lands (`hear`).
const movesWalk = (record: MutationRecord) =>
  record.type !== "attributes" || namesDecided(record) || markerMoves(record);
// Whether a record changes only what no reading reads, as a key badge's digit written
// into a widget's chrome is (key-badges/hints.ts), or the words a box's
// placeholder fills its chrome with as the box takes focus and empties as it leaves
// (records/field-frame.js, `BoxHint`): the text it writes, each node it puts in or
// takes out and the element whose slot it assigns stand where no reading reads them,
// and so does every word and break under them. Asked within the nearest frame over the
// change, which counts the fewest marks, so where that frame's readings all leave it
// out, so does every reading framed further out. Chrome put among the page's words, as a
// diff seats a thread under a line, is asked the same. Chrome taken from among them
// counts as a change, since it may have been emptied of a declared label first. Any other
// change with no chrome (`.lf-ui`) over it in its own tree is read without the climb,
// which covers nearly every record.
// A slot, a declared host's children and the slots they are assigned decide what the
// host's slots draw, as the first assigned text takes the place of a slot's fallback, so
// changing any of them is a change too.
function noneRead(record: MutationRecord) {
  const { type, target, addedNodes, removedNodes } = record;
  if (type === "attributes" && record.attributeName !== "slot") return false;
  const holder = isElement(target) ? target : target.parentElement;
  if (!holder) return false;
  const putsChrome =
    type === "childList" &&
    !removedNodes.length &&
    [...addedNodes].every((node) => isElement(node) && node.matches(".lf-ui"));
  if (!putsChrome && !holder.closest(".lf-ui")) return false;
  const frame = frameOf(holder);
  const ctx = contextAt(holder, frame);
  if (type === "attributes")
    return (
      !holdsSlot(holder) &&
      !declaresHost(holder.parentElement) &&
      unreadUnder(holder, ctx, frame)
    );
  if (!putsChrome && readsAny(ctx)) return false;
  if (type !== "childList") return true;
  if (declaresHost(holder)) return false;
  return [...addedNodes, ...removedNodes].every(
    (node) =>
      isText(node) ||
      (isElement(node) &&
        !holdsSlot(node) &&
        unreadUnder(node, enter(ctx, node), frame)),
  );
}
const readsAny = (ctx: ReadingContext) =>
  Object.values(READINGS).some((reads) => reads(ctx));
// Whether no reading reads `element`, opening `entered`, nor any word or break under it.
function unreadUnder(element: Element, entered: ReadingContext, frame: Element | null) {
  if (readsAny(entered)) return false;
  let read = false;
  const note = (ctx: ReadingContext) => void (read ||= readsAny(ctx));
  walk(element, (_, ctx) => note(ctx), null, note, null, frame, entered);
  return !read;
}
// Whether a record only puts in or takes out Leaf's own surfaces, as a widget seating a
// thread beside its lines does, which no walk reads (`LEAF_SURFACE`, `collect`), so it
// moves no reading: outside a declared host, where a child coming takes the place of a
// slot's fallback.
const surfacesOnly = (record: MutationRecord) =>
  movesOnlyLeaf(record) &&
  !declaresHost(isElement(record.target) ? record.target : null);
// Whether a record only puts in or takes out shapes of an SVG that hold no words, name or
// id, as a script that redraws its marks each frame does.
const shapesOnly = ({ type, target, addedNodes, removedNodes }: MutationRecord) =>
  type === "childList" &&
  isSVG(target) &&
  [...addedNodes, ...removedNodes].every((node) =>
    isElement(node)
      ? isSVG(node) && !node.textContent.trim() && !refiles(node) && !holdsSlot(node)
      : !isText(node) || !node.data.trim(),
  );
// A settlement is found by its holder's id (`retiredSlot`), so an id coming or going on an
// element whose slots a decision can retire can move what they say.
const namesDecided = ({ attributeName, target }: MutationRecord) =>
  attributeName === "id" && isElement(target) && target.localName === SUGGESTION;
// Whether an attribute record moves what the walk reads: a class only where it puts
// `.lf-ui` on or takes it off, a `name` only on a slot, any other marker the walk reads
// always, and an id, the attributes a part is named by (`renames`) or the marks naming a datum (`DATA_MARKS`)
// never.
function markerMoves(record: MutationRecord) {
  const { target, attributeName, oldValue } = record;
  if (!isElement(target) || renames(record) || DATA_MARKS.includes(attributeName ?? ""))
    return false;
  if (attributeName === "name") return isHTML(target, "slot");
  const was = (oldValue ?? "").split(/[\t\n\f\r ]+/);
  return (
    attributeName !== "class" ||
    was.includes("lf-ui") !== target.classList.contains("lf-ui")
  );
}
const declaresHost = (host: Element | null) =>
  host !== null && declaredRoot(host) !== null;

// What one walk of the page's words records (`collect`).
type Collected = { segments: Segment[]; parts: Element[]; headings: Element[] };
export type BlockRun = {
  block: Element | null;
  part: Element | null;
  segments: Segment[];
};
// The part a node stands in: the outermost part over it, or itself, climbing as the walk
// comes down (`readingParent`), so words a slot shows stand in the part the slot does.
// Null for a node in the prose.
function readingPart(node: Node): Element | null {
  let part: Element | null = null;
  for (let at = node as Node | null; at; at = readingParent(at))
    if (isElement(at) && isPart(at)) part = at;
  return part;
}
const holdsSlot = (node: Node) =>
  isHTML(node, "slot") || (isElement(node) && node.querySelector("slot") !== null);
// Whether a record changes an element's id or an attribute a part is named by.
const renames = (record: MutationRecord) =>
  record.attributeName === "id" ||
  NAMING_ATTRIBUTES.includes(record.attributeName ?? "");
const DATA_ATTRIBUTES = ["data-lf-item", "data-lf-projection", ...DATA_MARKS];
// What the readers that follow the page's filings (`followFiling`) read of its
// elements: the ids things are found by, and the outline's parts, its headings and what
// names a container (`NAMES`). A place found by its quote moves for those who read it
// as placement places it again, which it does once the words it holds are written anew
// or their element moves, whose live ranges the browser collapses as it leaves
// (records/thread/anchor-placement.js, `liveRanges`).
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

/** The data a widget drew, by key and by identity. */
type DrawnData = {
  byKey: Map<string, Element[]>;
  byIdentity: Map<string, Element[]>;
};
// The data `source` draws as it stands, found in one search of the widget.
function drawnData(source: Element): DrawnData {
  const datums = queryAllUnder(source, DATUM).filter(
    (datum) => drawingWidget(datum) === source,
  );
  const by = (mark: string) =>
    Map.groupBy(
      datums.filter((datum) => datum.hasAttribute(mark)),
      (datum) => datum.getAttribute(mark)!,
    );
  return { byKey: by("data-lf-item"), byIdentity: by("data-lf-identity") };
}

/** What one batch of the page's changes changed, as the walk tells whoever keeps a
 * record of where things stand in the page's words (`PageWalk`, `changes`), as anchor
 * placement keeps where each anchor stands (records/thread/anchor-placement.js): what
 * no reading shows besides the words themselves. `quotes` holds the quotes anchor
 * placement keeps that the batch can have moved (readings/quote-search.js, `moved`),
 * even where the page then says just what it said before, as where a text node is
 * replaced by one holding the same words. `ids` holds the ids the page's elements gained
 * or lost, since an anchor's section is found by its id; they are read where
 * `elementById` looks for one, the light tree and the declared stages on it, which is
 * not the walk's reach: the walk passes over a declared host's light children no slot
 * shows, and an id among them is still found. `data` holds where a widget's data items
 * changed: an item's marks, or an item coming or going. `drawn` holds the nodes that
 * came into the page's words or changed in them. */
export type WordsChange = {
  readonly quotes: ReadonlySet<string>;
  readonly ids: ReadonlySet<string>;
  readonly data: ReadonlySet<Node>;
  readonly drawn: ReadonlySet<Node>;
};
const NONE: ReadonlySet<never> = new Set();
// What the walk keeps of the page's words until it hears the page change (`Walk`): what
// one walk of the page recorded (`collect`), and what readings made of it, each made as
// first asked.
type PageState = Collected & {
  prose?: PageReading;
  whole?: PageReading;
  runs?: BlockRun[];
  blocks?: PageBlocks;
  outline?: Outline;
};
// One walk of the document, which its Layer holds (`PageWalk`): the observer of the
// page's words, the page's reading while it stands (`page`), the data each widget drew
// while no item of any changes (`data`), the vocabulary and
// settlements the reading was made under, the declared roots it watches, the refusals it
// has reported, and the quotes anchor placement keeps (`quotes`).
type Walk = {
  readonly observer: MutationObserver;
  readonly changes: PubSub.PubSub<WordsChange>;
  page: PageState | null;
  readonly within: Map<Element, PageReading>;
  readonly data: Map<Element, DrawnData>;
  vocabulary: string | undefined;
  holders: Settlements | null;
  readonly watched: WeakSet<ShadowRoot>;
  readonly refusals: Set<string>;
  readonly quotes: ReturnType<typeof keptQuotes>;
  // The keys a batch touched that the walk has yet to invalidate (`tellReaders`).
  readonly told: Set<unknown>;
  readonly tellTold: () => void;
};
// What the walk tells the readings that follow the page through `get`, by key in the
// document's keyed invalidation (base/state-atom.js, `followKeys`): each element over
// a change, up the tree the walk reads, so a slot's words reach the elements around
// the slot (`readingParent`); the element a change lands on itself, its own children,
// text or attributes rather than anything below it (`ownKey`); each id an element came
// or went with (`idKey`); and the page's filings where the batch changed what they
// read (`FILING`). The readings hear it after the script that heard the batch, so a
// reading that drains the walk inside another reading's computation invalidates
// nothing while it computes.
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
  walker.within.clear();
  walker.data.clear();
}
// What the walk heard in a batch of the page's records: the page's reading forgotten
// where a record moves what it reads, and what changed told to whoever keeps a record of
// the page's words (`WordsChange`). A record in a message's body, a Leaf
// surface or what has since left the page forgets nothing where it lands: no reading of
// a message is kept, chrome is in no document's reading, and the record of what left
// the page forgets where it stood.
function hear(walker: Walk, records: readonly MutationRecord[]) {
  if (!records.length) return;
  const page = pageDocument();
  let moved = false;
  const ids = new Set<string>();
  // The text the batch took out of its place or gave another section, and where it
  // changed what the walk reads.
  const left = new Set<Node>();
  const regions: Region[] = [];
  // Whether it changed which slot shows a node, which the words around it don't show.
  let unseen = false;
  // Whether the page changed what its filings read (`refiles`).
  let refiled = false;
  // Where a widget's data items changed, and the items whose marks changed.
  const marked = new Set(
    records
      .filter(({ attributeName }) => DATA_ATTRIBUTES.includes(attributeName ?? ""))
      .map(({ target }) => target),
  );
  const data = new Set(marked);
  // What `node` brought to `at` or took from it: its ids, where an id is looked for
  // (`elementById`), and its data, told at the widget it came or went with, else at `at`.
  const take = (node: Element, at: Node) => {
    const trees = treesUnder(node, stageOf);
    if (!leafSurface(at))
      for (const tree of trees)
        for (const named of elementsIn(tree, "[id]")) ids.add(builtIn(named, "id"));
    if (marked.has(node)) data.add(at);
    for (const tree of trees)
      for (const datum of elementsIn(tree, DATUM)) {
        const owner = drawingWidget(datum);
        data.add(owner && isWithin(owner, node) ? owner : at);
      }
  };
  // A node put inside one the batch has already taken is taken with it.
  const taken = new Set<Node>();
  const takenOver = (node: Node) => {
    for (let at = composedParentNode(node); at; at = composedParentNode(at))
      if (taken.has(at)) return true;
    return false;
  };
  // Where the batch changed what a reading of an element reads, in any document: its
  // words and their shape, the attributes that name it, or its data's marks.
  const touched: Node[] = [];
  for (const record of records) {
    const { target } = record;
    const at = isShadowRoot(target) ? target.host : target;
    const reading = readingDocument(target);
    const moves = movesWalk(record);
    const reads =
      reading !== null &&
      (moves ||
        renames(record) ||
        DATA_ATTRIBUTES.includes(record.attributeName ?? "")) &&
      !noneRead(record) &&
      !surfacesOnly(record) &&
      !shapesOnly(record);
    if (reads) touched.push(at);
    for (const node of record.addedNodes)
      if (isElement(node) && !takenOver(node)) {
        taken.add(node);
        take(node, at);
      }
    for (const node of record.removedNodes) if (isElement(node)) take(node, at);
    if (
      renames(record) &&
      isElement(target) &&
      target.isConnected &&
      !leafSurface(target) &&
      filedHere(target)
    )
      refiled = true;
    if (record.attributeName === "id" && isElement(target) && !leafSurface(target)) {
      const id = builtIn(target, "id");
      if (record.oldValue) ids.add(record.oldValue);
      if (id) ids.add(id);
      walk(declaredRoot(target) ?? target, (text) => void left.add(text));
    }
    if (reading !== page || !moves) continue;
    // The text taken out, or whose element's reading an attribute changed, in the
    // declared shadow trees it holds too, even where the page no longer reads the place
    // it left (`noneRead`), as an element emptied and made chrome in one task.
    const parted =
      record.type === "attributes" && target.isConnected
        ? [target]
        : record.removedNodes;
    for (const node of parted)
      if (isText(node)) left.add(node);
      else if (isElement(node))
        walk(declaredRoot(node) ?? node, (text) => void left.add(text));
    if (!reads || !target.isConnected) continue;
    moved = true;
    if (
      record.attributeName === "slot" ||
      record.attributeName === "name" ||
      (record.type === "childList" &&
        (declaresHost(isElement(target) ? target : null) ||
          some(record.addedNodes, holdsSlot) ||
          some(record.removedNodes, holdsSlot)))
    )
      unseen = true;
    regions.push(regionsOf(record));
    if (
      record.type === "childList" &&
      filedHere(at) &&
      (some(record.addedNodes, refiles) || some(record.removedNodes, refiles))
    )
      refiled = true;
  }
  if (moved) forgetPage(walker);
  else if (data.size) walker.data.clear();
  tellReaders(walker, touched, ids, refiled);
  if (!moved && !ids.size && !data.size) return;
  const { quotes } = walker;
  tell(walker, {
    quotes: unseen
      ? quotes.all()
      : quotes.moved(left, (reach) => landingsOf(regions, reach)),
    ids,
    data,
    drawn: new Set(regions.flatMap(({ nodes }) => nodes)),
  });
}
// Tells whoever keeps a record of the page's words what changed (`changes`). A
// subscriber waiting on the Stream hears it before the publication returns, so one that
// drains the walk in the task that made a change has heard it by the time the drain
// returns.
const tell = (walker: Walk, change: WordsChange) =>
  void PubSub.publishUnsafe(walker.changes, change);
// Where a change landed in the order the walk reads (`readingParent`): the nodes it put
// in, wrote or marked, first to last among one parent's children, or none where it only
// took nodes out after `after`, or first where that is null.
type Region = {
  readonly parent: Node;
  readonly nodes: readonly Node[];
  readonly after: Node | null;
};
const regionOf = (node: Node): Region => ({
  parent: readingParent(node) ?? node,
  nodes: [node],
  after: null,
});
// Where one record changed what the walk reads: the nodes it put in, where they still
// stand together; the place it took nodes out of; or, where what it put in has moved
// on or the place it took them from is gone, its target whole.
function regionsOf(record: MutationRecord): Region {
  const { target, previousSibling: after } = record;
  const whole = regionOf(isShadowRoot(target) ? target.host : target);
  if (record.type !== "childList") return whole;
  const nodes = [...record.addedNodes];
  const [first] = nodes;
  if (!first)
    return !after || after.parentNode === target
      ? { parent: target, nodes, after }
      : whole;
  const parent = readingParent(first);
  return parent &&
    nodes.every((node) => node.parentNode === target && readingParent(node) === parent)
    ? { parent, nodes, after: null }
    : whole;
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
// Hands `take` each text node the page reads in `node`, in its order or `backwards`,
// leaving out the parts it holds where `proseOnly`.
function readWords(
  node: Node,
  take: (text: Text) => void,
  proseOnly: boolean,
  backwards = false,
) {
  const heard = (text: Text, ctx: ReadingContext) => {
    if (READINGS.says(ctx)) take(text);
  };
  const left = (element: Element) =>
    element.matches(LEAF_SURFACE) || (proseOnly && isPart(element));
  const over = upFrom(node);
  if (isText(node)) {
    if (over) heard(node, textContext(node, contextAt(over, null)));
  } else if (isElement(node) && !left(node))
    walk(node, heard, left, null, null, null, contextAt(node, null), backwards);
}
// The words a region put in or wrote, those of a part among them, which are searched
// both alone and where a datum's words are the page's.
function wordsIn({ nodes }: Region) {
  const words: Text[] = [];
  for (const node of nodes) readWords(node, (text) => void words.push(text), false);
  return words;
}
// Thrown out of a walk once a reading beside a change holds as many letters as it needs.
const ENOUGH = Symbol("enough");
// The words on one side of a region, nearest first, out to the edge of the part or the
// page it stands in: those `landed` holds that stand next to it, then `reach` letters. A
// `wordless` region next to one of them is part of its landing, and reads no further.
function wordsBeside(
  { parent, nodes, after }: Region,
  backwards: boolean,
  reach: number,
  landed: ReadonlySet<Node>,
  wordless: boolean,
) {
  const part = readingPart(parent);
  const root = part ?? pageDocument();
  const joined: Text[] = [];
  const words: Text[] = [];
  let letters = 0;
  const take = (text: Text) => {
    if (!words.length && landed.has(text)) {
      joined.push(text);
      if (wordless) throw ENOUGH;
      return;
    }
    words.push(text);
    letters += spellingOf(text.data).length;
    if (letters >= reach) throw ENOUGH;
  };
  const edge = (backwards ? nodes[0] : nodes.at(-1)) ?? null;
  let at = edge
    ? besideOf(edge, backwards)
    : backwards
      ? after
      : after
        ? besideOf(after, false)
        : parent.firstChild;
  try {
    for (let over: Node | null = parent; over;) {
      for (; at; at = besideOf(at, backwards)) readWords(at, take, !part, backwards);
      const up: Node = isShadowRoot(over) ? over.host : over;
      if (up === root) break;
      at = besideOf(up, backwards);
      over = readingParent(up);
    }
  } catch (stop) {
    if (stop !== ENOUGH) throw stop;
  }
  return { joined, words };
}
// The generated boxes a change may have made passage cells, or stopped being cells
// (`indexed`): those holding the author's words, with no words of their own but `wrote`.
function* cellsChanged(regions: readonly Region[], wrote: ReadonlySet<Node>) {
  const boxes = new Set(
    regions.map(({ parent }) => contextAt(holdingElement(parent), null).gen),
  );
  for (const box of boxes) {
    if (!box?.querySelector(OWN)) continue;
    let stands = false;
    walk(
      box,
      (text, own) => {
        if (own.gen === box && READINGS.says(own) && !wrote.has(text)) stands = true;
      },
      () => stands,
      null,
      null,
      null,
      contextAt(box, null),
    );
    if (!stands) yield regionOf(box);
  }
}
// The words where each region stands and those beside it. Regions with no other words
// between them make one landing, so a batch of them costs what it holds.
function landingsOf(changed: readonly Region[], reach: number): Landing[] {
  const withWords = (region: Region) => ({ region, within: wordsIn(region) });
  const put = changed.map(withWords);
  const wrote = new Set<Node>(put.flatMap(({ within }) => within));
  put.push(...[...cellsChanged(changed, wrote)].map(withWords));
  const landed = new Set<Node>(put.flatMap(({ within }) => within));
  const reached = new Map<Element | null, Set<Node>>();
  const landings: Landing[] = [];
  for (const { region, within } of put) {
    const wordless = !within.length;
    const part = readingPart(region.parent);
    const read = reached.get(part) ?? new Set();
    reached.set(part, read);
    if (!wordless && within.every((text) => read.has(text))) continue;
    const beside = (backwards: boolean) =>
      wordsBeside(region, backwards, reach, landed, wordless);
    const before = beside(true);
    if (wordless && before.joined.length) continue;
    const after = beside(false);
    if (wordless && after.joined.length) continue;
    const run = [...before.joined.reverse(), ...within, ...after.joined];
    for (const text of run) read.add(text);
    landings.push({ before: before.words, within: run, after: after.words });
  }
  return landings;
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
  tell(walker, { quotes: walker.quotes.all(), ids: NONE, data: NONE, drawn: NONE });
}
// The page's reading as it stands, the changes not yet reported taken first: kept, or
// made by one walk of the page where a change forgot it.
function pageState(walker: Walk): PageState {
  drain(walker);
  return (walker.page ??= collect(pageDocument()));
}
// The words under `within`, the page's prose where none is named, as one reading with a
// way back to the nodes it came from (`indexed`).
function textOf(walker: Walk, within: Element | null): PageReading {
  if (!within) {
    const page = pageState(walker);
    return (page.prose ??= indexed(page.segments, "prose"));
  }
  if (within !== pageDocument()) {
    if (!inPage(within)) return indexed([], "cells");
    drain(walker);
    let reading = walker.within.get(within);
    if (!reading)
      walker.within.set(within, (reading = indexed(collect(within).segments, "cells")));
    return reading;
  }
  const page = pageState(walker);
  return (page.whole ??= indexed(page.segments, "cells"));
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
  /** The page's prose, all its words where `within` is its document, or the words under
   * any other `within` in the page, each kept until the page changes. */
  readonly text: (within: Element | null) => PageReading;
  /** The data `source` draws, kept until the page's words or any widget's data change. */
  readonly data: (source: Element) => DrawnData;
  /** Watches a declared shadow root the walk crosses into, as its document's words; true
   * where it wasn't yet watched. */
  readonly watchRoot: (root: ShadowRoot) => boolean;
  /** Reports a declared root's refusal once, and forgets the reading that crossed it. */
  readonly refuse: (refusal: Error) => void;
  /** The quotes anchor placement keeps (readings/quote-search.js, `keptQuotes`). */
  readonly quotes: Pick<
    ReturnType<typeof keptQuotes>,
    "trackQuotes" | "quoteCopies" | "findQuote"
  >;
};

/** The walk of the page's words, one for each document, which a scoped Layer of the
 * document's core services builds (document-root.js, `coreServicesLayer`) and closes
 * with the document's scope. It holds the MutationObserver over the body and each
 * declared shadow root the walk crosses into, the page's reading while no change has
 * moved it, with what readings make of it as each is first asked (`PageState`), and
 * tells what changed on `changes`. A reading of one element walks that element whenever
 * it is asked (`textNodesUnder`, `collect`). What it keeps goes when the walk hears a
 * change to the page's words or what they are read through. Code outside Effect reaches
 * it through passages' functions, which look it up in the document's
 * boundary (`pageWalk`).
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
        within: new Map(),
        data: new Map(),
        vocabulary: undefined,
        holders: null,
        watched: new WeakSet(),
        refusals: new Set(),
        quotes: keptQuotes(),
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
          for (const named of root.querySelectorAll("[id]"))
            ids.add(builtIn(named, "id"));
          tell(walker, {
            quotes: walker.quotes.all(),
            ids,
            data: NONE,
            drawn: new Set([root.host]),
          });
          // The root's words were filled before the walk watched it.
          tellReaders(walker, [root.host], [], true);
          return true;
        },
        refuse: (refusal) => {
          // Which trees the walk enters is what the vocabulary declares less what is
          // refused, so a refusal forgets the reading that crossed the root.
          forgetPage(walker);
          tell(walker, {
            quotes: walker.quotes.all(),
            ids: NONE,
            data: NONE,
            drawn: NONE,
          });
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
        quotes: walker.quotes,
      });
    }),
  );
}
declare module "../base/document-context.js" {
  interface DocumentBoundary {
    readonly pageWalk: PageWalkService;
  }
}

// The document's walk, for code outside Effect: the one lookup of it in the document's
// sync boundary. Readers still outside Effect UI reach the walk only through the
// functions below; a Command, Layer or Mount takes it with `yield* PageWalk`.
const pageWalk = () => documentCapability("pageWalk");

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
// A widget's word that what it holds moved (`lf-layout`, shared/widget-events.js), heard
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
 * reading of its words follows all of them (`passageText`). */
export const followOwn = (get: AtomRead, element: Element) =>
  followKeys(get, [ownKey(element)]);
/** Follows through `get` which element the page holds by `id`, which the walk tells as
 * an element bearing it comes or goes (`tellReaders`). */
export const followId = (get: AtomRead, id: string) => followKeys(get, [idKey(id)]);
/** The element `elementById` finds by `id`, read through a `get` handed it, which
 * follows an element bearing the id coming or going (`followId`). Within `scope` it
 * follows what is drawn under `scope` too (`followDrawn`): the walk tells no ids inside
 * Leaf's surfaces, where a thread's view draws a message's widgets, and a widget's place
 * there draws its `<tag>` anew as it switches views. */
export const elementByIdWith = (
  get: AtomRead | undefined,
  id: string,
  scope?: Element | null,
) => {
  if (get) {
    followId(get, id);
    if (scope) followDrawn(get, scope);
  }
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
// own. shadow-root.js, which is the only door a `shadow` root is built through, hands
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
// What the page says, once, as one string with a way back to the nodes it came from. Every
// anchor a pass places is asking about the same document, and resolving each against its
// own fresh reading would let two marks in one pass answer for two different pages, since
// a widget can upgrade between them. The painter, the capture, Select mode and the
// selection surface each read it, a drag-select once per pointer move, and the walk grows
// with the page, so the walk keeps the reading until something it is built out of moves.
//
// `pageText()` is the page's prose: its words outside its parts, with a fence where words
// of a part stand. A quote in prose never stands in a part, since every part is a datum,
// which the projection stamps a passage cell of its own (records/projection/data.js), and
// a selection whose words all lie in one datum is captured on that datum, and one that
// runs from one datum into another of the same drawing on the two
// (anchor-resolution.js, `anchorForPassage`). So a comment on prose keeps to its one copy
// there though data repeats its words.
//
// `within` asks for the words under one element, read alone with its edges as the
// reading's ends, so a neighborhood read inside it stops there. A quote anchored in a
// datum is captured and found again in its datum's words alone, so finding one costs
// what the datum holds, read as it is asked. `within` is an element the page reading
// reaches, as a datum is: under a shadow root the page doesn't read, its reading would
// hold words the page skips, whose changes the walk doesn't hear.
export const pageText = (within: Element | null = null) => pageWalk().text(within);
/** All the page's words, its data's among them, each datum a passage cell of its own, for
 * a reader that already holds the segments it asks about. */
export const wholePage = () => pageText(pageDocument());
// The words from datum `first` through `last`, a later datum its widget drew from the
// same value, read as one passage cell: a passage across a widget's data, as a drag
// across lines of a diff holds, is captured and found again in these words
// (anchor-resolution.js, `anchorForPassage`). The page's reading fences every datum as
// a cell of its own, since each is a fact its widget may redraw or reorder, and fences
// fields and generated words inside a datum the same way. This reading has no fence at
// all: the run is read only to find again a passage a selection over the same words
// made. It is read afresh each time it is asked.
export function runReading(first: Element, last: Element): PageReading {
  const segments = segmentsIn(
    new StaticRange({
      startContainer: first,
      startOffset: 0,
      endContainer: last,
      endOffset: last.childNodes.length,
    }),
  );
  return indexed(segments, "one cell");
}
// The words on each side of the passage `segments` that tell it apart in `reading`:
// the context a short unique quote keeps, widened until `find`, given it, finds this
// very passage, or until the reading's edges are reached, where the passage is
// `detached`. Both sides are written, an empty one where the passage meets a fence,
// since an absent side says nothing of the neighbors (`findQuote`). The quote
// discards boundary whitespace, so the passage found is this one
// where its first character is the passage's first (`units`, `readingFrom`) and its
// last the passage's last, whatever cosmetic spaces the selection held. Anchor capture
// asks it of the page's reading (anchor-resolution.js, `anchorForPassage`).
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
    const prefix = cut(neighborhood(reading, start, width, true), -width, Infinity);
    const suffix = cut(neighborhood(reading, stop, width, false), 0, width);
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
// The roots of the page's parts, in reading order.
export const readingParts = (): readonly Element[] => pageWalk().page().parts;
// The walk itself, over the words of a document or an element of one: each word's
// segment, the parts, and the headings of the outline, of which Leaf's chrome holds none.
// An element of the page starts in the context the page reads it in, a popover over it
// included, so read alone it says what the page says there.
function collect(root: Element): Collected {
  const segments: Segment[] = [];
  const parts: Element[] = [];
  const headings: Element[] = [];
  const ofPage = inPage(root);
  let breakBefore = false;
  let partBefore = false;
  const keeps = READINGS.says;
  walk(
    root,
    (node, ctx) => {
      if (!keeps(ctx)) return;
      segments.push(segmentIn(node, ctx, breakBefore, partBefore));
      breakBefore = partBefore = false;
    },
    (child) => child.matches(LEAF_SURFACE),
    (ctx) => {
      if (keeps(ctx)) breakBefore = true;
    },
    (element, ctx, entering) => {
      if (!entering) return;
      if (ctx.part === element) {
        parts.push(element);
        partBefore = true;
      }
      if (element.matches(HEADING) && !ctx.chrome) headings.push(element);
    },
    ofPage ? null : undefined,
    ofPage ? contextAt(root, null) : null,
  );
  return { segments, parts, headings };
}
// A segment's cell: the nearest candidate over it that fences. Generated page-words are
// their own cells: the generated element a word of the reading stands in (`own`), since
// its module may rewrite them (`opaque`). The chain crosses the shadow boundary (upFrom),
// which keeps a `shadow` widget fenced, whose lines would else read as page prose.
const cellOf = ({ cells }: Segment, own: ReadonlySet<Element | null>) => {
  for (let at = cells; at; at = at.up) if (at.fences || own.has(at.el)) return at.el;
  return null;
};
// Words in reading order as one string with a way back to the nodes they came from: a
// space or an edge between each two (`spacedFrom`), and a fence wherever the passage
// cell or the part they stand in changes. A fence is a wall, which no quote crosses,
// where the words start or stop being a part's, a module's or a field's. The page's
// `prose` leaves out the words of its parts, with a fence where they stood, and a run
// read only to find a selection of it again is `one cell`.
function indexed(
  segments: readonly Segment[],
  read: "cells" | "prose" | "one cell",
): PageReading {
  const own = new Set(segments.map(({ gen }) => gen));
  const texts: string[] = [];
  const placed: IndexedSegment[] = [];
  const positions = new WeakMap<Text, number>(); // text node -> its offset-zero position in raw
  const fences: number[] = [];
  const walls: number[] = [];
  let length = 0;
  let previousCell: Element | null = null;
  let previousPart: Element | null = null;
  for (const segment of segments) {
    const part = read === "one cell" ? null : segment.part;
    if (read === "prose" && part) {
      previousPart = part;
      continue;
    }
    const cell = read === "one cell" ? null : cellOf(segment, own);
    const previous = placed.at(-1);
    const parted = part !== previousPart || (read !== "one cell" && segment.partBefore);
    if (cell !== previousCell || parted) {
      fences.push(length);
      if (parted || segment.gen !== previous?.gen || segment.field !== previous?.field)
        walls.push(length);
    }
    if (previous) {
      texts.push(spacedFrom(segment, previous) ? " " : EDGE);
      length += 1;
    }
    placed.push({ ...segment, rawStart: length });
    positions.set(segment.node, length - segment.start);
    texts.push(segment.node.data);
    length += segment.end - segment.start;
    previousCell = cell;
    previousPart = part;
  }
  if (previousCell || previousPart) fences.push(length);
  return { raw: texts.join(""), positions, fences, walls, segments: placed };
}
/** The outline of the document `scope` (`authoredScope`): the page's, kept with its
 * words, or a message's, walked as it is asked. */
export function documentOutline(scope: Element): Outline {
  if (scope === pageDocument(scope.ownerDocument)) {
    const page = pageWalk().page();
    return (page.outline ??= outlineFrom(page.headings));
  }
  return outlineFrom(collect(scope).headings);
}
function outlineFrom(headings: readonly Element[]): Outline {
  const heads = new Map<Element | null, Element[]>();
  const above = new Map<Element, Element | null>();
  for (const heading of headings) {
    const container = headed(heading);
    const before = heads.get(container);
    let over = before?.at(-1) ?? null;
    while (over && headingRank(over) >= headingRank(heading))
      over = above.get(over) ?? null;
    above.set(heading, over);
    if (before) before.push(heading);
    else heads.set(container, [heading]);
  }
  const at = new Map(headings.map((heading, index) => [heading, index]));
  return { headings, at, heads, above };
}
/** The last heading the page reads before `node` that heads `container`, or null. */
export function headingBefore({ heads }: Outline, container: Element, node: Node) {
  const headings = heads.get(container) ?? [];
  const stop = firstPassing(headings, (heading) => readingOrder(heading, node) >= 0);
  return headings[stop - 1] ?? null;
}
/** The elements `selector` names in the page's trees, in reading order.
 * A climb from each element keeps it only where the page reading reaches it and reads
 * its words there (`walkedTo`, `readsIn`), so an element in a Leaf surface is left out.
 * Each call queries the page afresh. */
export function readingElements(selector: string): Element[] {
  const root = pageDocument();
  const reads = readsIn(root);
  const stages = liveStages().filter(
    (stage) => declaredRoot(stage.host) === stage && readingUnder(stage.host, root),
  );
  return [root, ...stages]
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
// title in its header heading the page's sections. What holds it is what the walk that
// records the outline came down from (`readingParent`): a slot for a heading assigned
// to one, so a heading a widget's tree draws in its slot heads what is drawn after it
// there, and a declared root's host for a heading at the top of that root.
export const holder = (node: Node): Element | null => {
  const at = readingParent(node);
  return shadowHost(at) ?? (isElement(at) ? at : null);
};
export const headed = (heading: Element) => {
  let at = holder(heading);
  while (at?.matches(HEADERS)) at = holder(at);
  return at;
};
// The page's text blocks in reading order, each with the run of segments it holds there. A
// datum splits its parent's words, so a block can hold a run on each side of one.
export function pageRuns(): BlockRun[] {
  const page = pageWalk().page();
  return (page.runs ??= runsOf(page.segments));
}
// Where each text block's runs stand among the page's (`pageRuns`), and every element that
// holds a block.
type PageBlocks = {
  runsAt: ReadonlyMap<Element, readonly number[]>;
  holding: ReadonlySet<Node>;
};
export function pageBlocks(): PageBlocks {
  const page = pageWalk().page();
  return (page.blocks ??= blocksOf(pageRuns()));
}
function blocksOf(runs: readonly BlockRun[]) {
  const runsAt = new Map<Element, number[]>();
  const holding = new Set<Node>();
  for (const [i, { block }] of runs.entries()) {
    if (!block) continue;
    const at = runsAt.get(block);
    if (at) at.push(i);
    else runsAt.set(block, [i]);
    for (
      let over: Node | null = block;
      over && !holding.has(over);
      over = composedParentNode(over)
    )
      holding.add(over);
  }
  return { runsAt, holding };
}
function runsOf(segments: readonly Segment[]) {
  const runs: BlockRun[] = [];
  for (const segment of segments) {
    const { block, part } = segment;
    const run = runs.at(-1);
    if (run && run.block === block && run.part === part && !segment.partBefore)
      run.segments.push(segment);
    else runs.push({ block, part, segments: [segment] });
  }
  return runs;
}

// Where a passage's segments start and stop in that reading, as [start, stop). A passage
// is `{node, start, end}` segments and every question about the region it covers is asked
// in the reading's own coordinates, so the join between the two is one function — the
// capture writing an anchor's neighbors and the snap widening a drag both ask it. No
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

// A quote's copies in a reading, and the one an anchor names, asked through the walk
// (readings/quote-search.js).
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
