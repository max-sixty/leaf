/* Which layer a node stands in: Leaf's chrome, a label a widget declared as the page
   speaking, or the document. Every reading that climbs out of a widget asks it, so it is
   answered here, from the marks Leaf's chrome wears, where dom/geometry.js and the passage
   readings both ask it and neither imports the other for it. The climb itself is the
   shared shadow-tree module (shared/shadow-tree.js). */
import { upFrom } from "../lib/composed-tree.js";
import {
  closestAcross,
  holdingElement,
  isElement,
  overIn,
} from "../shared/shadow-tree.js";

/** What the authored rendering boundary says of an element it drew: the `Source`
 *  element it was drawn from, and for a widget's `<tag>`, the data the widget draws from
 *  and what its module says that data holds for a key it hasn't drawn
 *  (readings/authored-tree.js, `withSource`). */
export type RenderedOccurrence = NonNullable<Element["lfDrawn"]>;

/** The authored `Source` element `node` was drawn from, or null for a node no Source
 *  drew: Leaf's chrome, words or boxes a widget drew, text. The authored rendering
 *  boundary associates each element it draws with its Source in the commit that draws
 *  it, an ordinary element as `drawPlainElement` draws it (readings/authored-tree.js)
 *  and a widget's `<tag>` from what its seat computes for it
 *  (readings/widget-primitives.js, `renderHost`), in each of its views: loading, drawn and
 *  failed. A revision associates the element it keeps
 *  with the new Source, and a message drawn twice draws two elements for each of its
 *  Source elements, each associated with it. */
export const drawnFrom = (node: Node) =>
  (node as Partial<Element>).lfDrawn?.source ?? null;

/** Whether `element` is a widget's `<tag>`, as its views draw it (`renderHost`). */
export const isWidgetTag = (element: Element) => element.lfDrawn?.widget !== undefined;

/** The data the widget whose `<tag>` is `element` draws from, as its props carry it. */
export const widgetDataOf = (element: Element) => element.lfDrawn?.widget?.data ?? {};

/** Where the module of the widget `element` is the `<tag>` of says `key`, which it
 *  hasn't drawn, stands (state/widget-output.js, `StandIn`); undefined where it says
 *  nothing. */
export const standInsFor = (element: Element, key: string) => {
  const widget = element.lfDrawn?.widget;
  return widget?.standIn?.(key, widget.data);
};

/** Whether the widget `element` is the `<tag>` of answers `Leaf`'s `Show`. */
export const answersShows = (element: Element) =>
  Boolean(element.lfDrawn?.widget?.shows);

// Which document an element is in is not a question about looks at all, so the class
// `.lf-ui` doesn't answer it. The runtime's layer is one container, so a
// widget inside a reply — markup the log carries, and no revision — is exactly
// what that container holds, and the reading position is a place in the page rather than
// in the panel over it. `.lf-ui` reaches those elements and a widget's own controls out
// on the page besides, which would make the look stand in for the place.
// Across the boundary as closestAcross does: the marker lives out in
// the document, so a node inside a widget's shadow tree can only reach it by leaving the
// tree, and a widget staged inside a reply would otherwise read as page content.
export const inChrome = (node: Node | null) =>
  Boolean(node && closestAcross(node, ".lf-chrome"));

// A label a widget writes, and which kind of word it is. Most are things to do — "Save",
// "choose", a grip — and go with the rest of the UI on paper, out of reach of a
// quote. Some are the page speaking: a pick mark reading "selected" is the only place
// the page says which option it carries, and a tab's name is the panel's only name
// once the strip exists. One element wears both over its life, so its writer restates
// the kind on every write rather than settling it at birth.
//
// The page-speaking marker is data-lf-said. Anchoring takes it over the `.lf-ui` box
// around it — that box is a look, the chrome face, and would be standing in for a
// permission the user has no category for — and paper reads it beside data-lf-offer
// to keep a control whose label is one of the page's own words. data-lf-gen goes on
// either way, because no label is words the author wrote, which is what the `wrote`
// reading keeps (readings/passages.js).
//
// Those are two questions with one answer until a label is a copy of words the page
// says somewhere else — a generated index entry, any route built out of its target's own
// words — or of the user's own, as an answer they typed. Such a label must not anchor, because two passages carrying the same text and
// the same empty context cannot be told apart and both detach; and it must still print,
// because it is the only thing naming the row it stands in. data-lf-echo is that third answer: the label stays chrome, so no passage,
// and paper strikes the same bargain with it as with data-lf-said — the press goes,
// the words stay. Paper is the medium that bargain holds in. A press whose role is `row`
// needs no marker: paper keeps it by its role (control-faces.js).
//
// Neither marker touches data-lf-offer. That attribute is `offerAttributes`' mark: a
// control a widget injected, true for the mark's whole life however it is worded, and
// four passes ask it (print, the drag guard `reachedForWords` in dom/widget-elements.js,
// the render check, and the theme's one pressable rule, which reads the value to tell a
// press from the rest of what a widget builds). Clearing it with the label's kind would make "paper drops this" the
// meaning and leave the others unable to see a control — a drag across a picked card's
// mark would be a press again, and only lf-options' own guard on the card would stand
// between that and clearing the pick.
//
// A module writes these markers on its own nodes (extending-leaf.md, "Connection and Effect lifetimes"), and the runtime's views mark a box whose contents they write with
// `data-lf-gen`. Words a module writes unmarked are the
// page's: the version comparison reads sources (`features/version.js`), so they never read as
// a change, but `wrote` keeps them and a quote can run across them. One of the
// runtime's writers writes `data-lf-gen` itself: records/page-markdown.js serializes
// its media button as HTML.

// A label a widget declared as the page speaking, which the anchor pass reads over the
// chrome it sits in.
export const SAID = "[data-lf-said]";
// An outlet a widget's view drew for the author's nodes inside a generated box: what
// the outlet holds stays the author's for every reading, as a node of the page outside
// the box is, and the generated climb stops at it (`generatedOver`).
export const AUTHORED = "data-lf-authored";
// The pair `uiInside` weighs, the nearer deciding. The passage walk reads the same pair one
// element at a time on its way down (readings/passages.js, `chromeMark`).
export const UI_MARKS = `.lf-ui, ${SAID}`;
// The same question one node at a time: is this the runtime's own chrome rather than the
// document? Every affordance asks it before acting on where the pointer or the caret is.
// The nearest element that answers wins: a declared label is the page's words inside the
// control it labels, and a control nested inside one is chrome again. `.lf-ui` alone is
// no answer, since it is a look: taken as one, it leaves a user reading a heading they
// cannot point at.
//
// Bounded or not, by the second argument, and that is the whole difference between the
// two ways this gets asked. Unbounded — `inUi` — the answer is about the page: a
// control is the runtime's apparatus wherever it stands, which is what a pointer or a
// caret needs to know. Bounded at an element, the answer is about that element's own
// insides, which is what a reading of one widget needs: the panel holding a widget an
// agent sent in a reply is itself `.lf-ui`, so asked the unbounded way every child of
// such a widget answers yes, and the widget reads as having nothing of its own left.
// The text readings took the same seam (quotable, shownParts, settledAway, authored);
// it is stated once here so
// that what a mark may hang on, what a settlement has emptied, and what a quote may
// name cannot come apart.
export const uiInside = (
  el: Element | null | undefined,
  within: Element | null | undefined,
) => Boolean(markedOver(el, ".lf-ui", SAID, within));
// The nearest element at or over `el`, within `within`, that bears `mark`, unless one
// bearing `over` stands nearer: the nearer mark decides, and `over` wins on one element.
const markedOver = (
  el: Element | null | undefined,
  mark: string,
  over: string,
  within: Element | null | undefined,
) => {
  const near = el && overIn(el, `${mark}, ${over}`, within);
  return near && !near.matches(over) ? near : null;
};
export const inUi = (node: Node | null | undefined) => {
  const near = node ? closestAcross(node, UI_MARKS) : null;
  return near !== null && !near.matches(SAID);
};

// What Leaf draws: its chrome, and every node a widget or the runtime drew
// (`data-lf-gen`).
export const LEAF_DRAWN = ".lf-ui, [data-lf-gen]";
// What the author didn't write: what Leaf draws, and every datum projected from bound
// data (`data-lf-projection`).
export const GENERATED = `${LEAF_DRAWN}, [data-lf-projection]`;
// A message's body: what the runtime renders from its writer's Markdown, any HTML an
// agent wrote in it included.
export const MESSAGE_BODY = ".lf-msg-body";
// Names one drawing of the HTML an agent wrote in a message, on the element that holds
// it, since a message can stand in a card, the panel and a widget at once
// (readings/widget-primitives.js, `DrawingScope`).
export const MESSAGE_DRAWING = "data-lf-drawing";

// The key of a place a widget draws that isn't a datum's, on the element that shows it,
// where a link or another widget reaches it (readings/anchor-resolution.js,
// `addressedElement`).
export const ADDRESS = "data-lf-address";

// The widget a reading belongs to. `.lf-ui` says the runtime built this rather than the
// author, and a reading rooted at the document takes that straight: everything the layer
// holds is the layer's, which is the whole of what the anchor pass and the authored
// reading need. Inside a widget it is a different sentence, and the widget is where it changes.
//
// A widget riding a message stands inside the floating panel, so the panel is `.lf-ui`
// over every word it says — and read straight, a question an agent asked in a reply says
// nothing whatever. That silence does not read as one: it reads as an empty slot, so the
// group would name its options by their ids in the accessibility tree, Questions would
// name the question by its id, and every widget reading its own words in a message would
// get "" and fall back to something else.
//
// So chrome between the words and their widget is that widget's own apparatus, and chrome
// above the widget is somebody else's. Rooting the search at the element handed in says
// almost the same thing and is wrong in one case that matters: a reading can start
// *inside* generated chrome, and everything generated over it would read as authored.
//
// A message is the other frame. Its body, what the runtime renders from its writer's
// words, is a document of its own (`authoredScope`) standing
// inside the chrome that draws the message, so the body frames a reading there as a
// widget does, and the words read as their writer's: a heading in a reply names what
// follows it there. The version diff compares revisions' sources (features/version.js,
// `paintedSource`) and reads no message: reading every block on the live page, a
// conversation's paragraphs among them, it would take a reader's comments for the page's
// words.
export const frameOf = (node: Node | null) => {
  for (let a = isElement(node) ? node : upFrom(node); a; a = upFrom(a))
    if (a.localName.startsWith("lf-") || a.matches(MESSAGE_BODY)) return a;
  return null;
};
// The generated element `el` stands in, within `frame`: the nearest one marked
// generated (`GENERATED`), unless an outlet holding the author's nodes stands nearer
// (`AUTHORED`), which keeps the author's words what they are. Inside a mounted widget
// host (which draws directly into `<tag>` without a wrapper), any descendant neither
// under `[data-lf-authored]` nor drawn from authored `Source` (`drawnFrom`) is also
// widget-drawn, even when a widget omits `data-lf-gen`.
export const generatedOver = (el: Element, frame: Element | null | undefined) => {
  const marked = markedOver(el, GENERATED, `[${AUTHORED}]`, frame);
  if (marked) return marked;
  for (let a: Element | null = el; a; a = upFrom(a)) {
    if (a !== el && isWidgetTag(a)) return a;
    if (a.hasAttribute(AUTHORED) || drawnFrom(a)) return null;
    if (a === frame) return null;
  }
  return null;
};

// The generated element `node` stands in, within `frame` (`generatedOver` for elements,
// plus direct non-whitespace text children of a mounted widget host `<tag>`, since
// authored bare text placed via `renderSource` carries `<span data-lf-authored="text">`).
export const generatedNode = (
  node: Node,
  frame: Element | null | undefined,
): Element | null => {
  const el = holdingElement(node);
  if (!el) return null;
  const over = generatedOver(el, frame);
  if (over) return over;
  return node.nodeType === Node.TEXT_NODE &&
    isWidgetTag(el) &&
    /\S/.test((node as Text).data)
    ? el
    : null;
};

/** Whether the author wrote `node`, within the frame it stands in, rather than Leaf or
 *  a widget drawing it. Every widget draws in the page's document, beside what the
 *  author wrote, so a reader that takes the page's own blocks, headings or disclosures
 *  from the document asks this of each. */
export const isAuthoredNode = (node: Node) => {
  const el = holdingElement(node);
  return el !== null && !generatedNode(node, frameOf(el));
};
