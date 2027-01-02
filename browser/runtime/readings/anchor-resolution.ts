/* Durable anchor interpretation.
 *
 * This module reads authored markup and resolves semantic coordinates into the current
 * document. It owns no controls, travel, paint, thread state, or command path.
 * `resolveAnchor` is the only reader of a stored quote's words: selection capture
 * stores a quote with the context that tells its occurrence apart, and an agent's
 * capture stores the context of the one copy the page's files hold, or none where they
 * hold the words zero or several times (server/source/anchor-capture.ts). Words it
 * can't place once, repeated text whose context identifies no one occurrence included,
 * stand on their element as a fallback, or nowhere without one.
 */

import { excerptWords, labelWords, lastWords } from "../shared/text-format.js";
import { anchorKey, fragmentId, fragmentKey } from "../base/anchor-coordinate.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { PAGE_OUTPUT_SCOPE, pageScriptsRan } from "../state/page-source.js";
import { sourceNodeById, widgetMetaAtom } from "../state/widget-output.js";
import {
  resolvedElement,
  resolvedPassage,
  targetElement,
  passageGeometry,
  targetSegments,
} from "./resolved-target.js";
import { overlaps } from "../shared/rect.js";
import { DRAWING } from "../shared/shown-box.js";
import { pressedPlace } from "../shared/thread-readings.js";
import { holdRendering } from "../base/rendering.js";
import { elementFrame } from "../dom/element-frame.js";
import { clippedContents, showsContents } from "../dom/geometry.js";
import { declaredRoot, queryAllUnder } from "../dom/shadow.js";
import { isWithin, upFrom } from "../lib/composed-tree.js";
import { shadowHost } from "../shared/shadow-host.js";
import {
  builtIn,
  closedOver,
  closestAcross,
  labelledBy,
  isElement,
  renderedOrdering,
  viewHolder,
} from "../shared/shadow-tree.js";
import {
  ADDRESS,
  generatedOver,
  inUi,
  inChrome,
  answersShows,
  isWidgetTag,
  standInsFor,
  widgetDataOf,
} from "../base/ui-marks.js";
import {
  admitsVisualPart,
  drawsAbsentParts,
  focusedVisualPart,
  revealVisualPart,
  visualPart,
  visualPartAt,
  visualPartFocus,
  visualPartLabel,
  visualParts,
} from "../state/visual-parts.js";
import {
  blockAt,
  pageText,
  passageContext,
  readingFrom,
  runReading,
  wholePage,
  segmentsIn,
  textNodesUnder,
  quoteFrom,
  DATUM,
  elementById,
  excerpt,
  drawnRuns,
  findQuote,
  followDrawn,
  followLayout,
  followId,
  quoteCopies,
  readingParts,
  holdsEditedValue,
  leafOwn,
  leafSurface,
  pageDocument,
  pageQueryAll,
  settledAway,
  widgetData,
} from "./passages.js";
import { rangeOf } from "./passage-geometry.js";
import { AROUND, contextAround } from "./passage-search.js";
import { SHOWN_WORDS } from "../state/kernel-facts.js";
import { applicationState } from "../state/semantic-state.js";
import { pointerAt } from "../base/pointer.js";
import { registry, tagsDeclaring } from "../state/registry.js";
import { authoredElement } from "./references.js";
import { askWidget, type Shown, type TraveledWidget } from "./widget-reveals.js";
import { drawingWidget } from "../base/widget-roots.js";
import { PRESSABLE, reveal } from "../dom/widget-elements.js";
import { PRESSES, TEXT_BOX, WORKS } from "../dom/control-selectors.js";
import {
  accessibleName,
  addressableLabel,
  kindWord,
  LABEL_WORDS,
  ownName,
} from "./addressable-names.js";
import { inlineText } from "../lib/inline.js";
import type { Anchor } from "../../types/domain.js";
import type {
  ElementTarget,
  PassageTarget,
  ResolvedTarget,
} from "./resolved-target.js";
import type { PageReading, Segment } from "./passages.js";
import type { VisualPart } from "../state/visual-parts.js";
export type { Anchor };

export type AimTarget = {
  element: Element;
  anchor: Anchor;
  label: string;
  /** The revision the anchor names it in, where that isn't the one shown. */
  revision?: number;
  surface?: Element | null;
  controlElement?: Element;
  controlFaces?: Element[];
  capture?: () => AimTarget;
};
export type AimOptions = {
  design?: boolean;
  marginTargetAt?: (element: Element) => Element | null;
};

// Every act on the page's words, such as a comment, a reaction or a chosen match, starts once the shown document's words
// are its author's: Leaf has drawn the page and the page's scripts have run over it
// (state/page-source.js, `pageScriptsRan`). Private history can still be loading: the
// gesture names the revision and coordinate the user actually saw. A key that waits on
// it reads it through `get`, so the key follows it, and so does placement, which places
// every anchor as it opens (records/thread/anchor-placement.js).
export const anchoringIsReady = (get: AtomRead = readAtom) => get(pageScriptsRan.atom);

// Which element an anchor names, asked in one place: the element a quoteless anchor
// resolves to and the subtree a quoted candidate must occupy.
export const elementOf = (anchor: { element?: string | null } | null | undefined) =>
  anchor?.element ? elementById(anchor.element) : null;

/** What one pass over many anchors reads once for all of them, as placement places
 *  every thread (records/thread/anchor-placement.js): each datum's words, as the page
 *  stands while the pass runs, read as first asked and gone with the pass. A reader of
 *  one anchor takes a pass of its own. */
export type ReadingPass = {
  readonly words: (item: Element) => PageReading;
};
export function readingPass(): ReadingPass {
  const words = new Map<Element, PageReading>();
  return {
    words: (datum) => {
      let read = words.get(datum);
      if (!read) words.set(datum, (read = pageText(datum)));
      return read;
    },
  };
}

/** What is wrong with the data `source` draws, as placement groups it: data drawn by a
 *  widget with no id, which a comment names a datum by, a key or an identity it draws
 *  twice, or an empty one; null where nothing is
 *  (records/projection/data.js says what Leaf does with it). Rows that share a key but
 *  bear distinct identities are still distinct datums, each a comment stays on
 *  (`anchorForDatum`). */
export function dataRefusal(source: Element) {
  const who = `<${source.localName} id=${source.id}>`;
  const { byKey, byIdentity } = widgetData(source);
  if (!source.id && byKey.size)
    return `<${source.localName}> needs an id to name its drawn data`;
  for (const [name, index] of [
    ["key", byKey],
    ["identity", byIdentity],
  ] as const)
    for (const [value, datums] of index) {
      if (!value)
        return `${who} ${name === "key" ? "keys" : "identities"} must be non-empty strings`;
      if (datums.length > 1) {
        const from = datums[0]!.getAttribute("data-lf-source");
        return `${who} received duplicate ${name} ${value}${from ? ` from source ${from}` : ""}`;
      }
    }
  return null;
}

// The data a widget drew for `key`, or for `identity` where one is given.
function currentDatums(
  source: Element | null,
  key: string,
  identity: string | null = null,
  dataSource: string | null = null,
) {
  if (!source?.id) return [];
  const { byKey, byIdentity } = widgetData(source);
  const drawn = (identity === null ? byKey.get(key) : byIdentity.get(identity)) ?? [];
  return dataSource === null
    ? drawn
    : drawn.filter((datum) => datum.getAttribute("data-lf-source") === dataSource);
}

// Where the module of the widget `source` says a key it hasn't drawn stands
// (base/ui-marks.js, `standInsFor`): on the first place it names that the widget has
// drawn, as a diff's file head for a line of a folded file, or on the widget, and
// whether its data still holds the key; undefined where its module says nothing.
function standingIn(source: Element | null, key: string) {
  const keys = source ? standInsFor(source, key) : undefined;
  if (!source || !keys) return undefined;
  const [drawn = source] = keys.flatMap((stand) => projectedDatum(source, stand) ?? []);
  return { at: drawn, held: keys.includes(key) };
}

export const projectedDatum = (source: Element | null, key: string) => {
  const matches = currentDatums(source, key);
  return matches.length === 1 ? (matches[0] ?? null) : null;
};

// What an anchor's datum is called: the label its projection gave the element drawn for
// it, found as resolution finds it, as the page stands; else, as for a line of a closed
// file, what its widget's module calls the item its key names (`itemLabel`, a named
// export of its widget module), from the key and the widget's data. A passage across data is
// named by its first datum and its last. Where either has no name now, the anchor goes
// by the label it was made with (`shown`). Read through `get`, it follows the page's
// Source, the module's exports and the widget: each draw, and each layout it tells of
// where the module names items, as where a change to its data moves one undrawn.
export function itemLabel(get: AtomRead, anchor: Anchor | null | undefined) {
  if (!anchor?.item) return "";
  const widget = anchor.element ? sourceNodeById(get, anchor.element) : undefined;
  const named = widget && get(widgetMetaAtom(widget.tag))?.itemLabel;
  if (anchor.element) followId(get, anchor.element);
  const source = elementOf(anchor);
  if (source) followDrawn(get, source);
  if (source && named) followLayout(get, source);
  const drawnLabel = (key: string, identity: string | null) => {
    const datums = currentDatums(source, key, identity, anchor.source ?? null);
    return datums.length === 1 ? datums[0]?.getAttribute("data-lf-item-label") : null;
  };
  const labelOf = (key: string, identity: string | null) =>
    (
      drawnLabel(key, identity) ??
      named?.(key, source ? widgetDataOf(source) : {}) ??
      ""
    ).trim();
  const last = labelOf(anchor.item, anchor.identity ?? null);
  const first = anchor.from ? labelOf(anchor.from, null) : "";
  const kept = anchor.shown?.label;
  if (kept && (!last || (anchor.from && !first))) return kept;
  return first && last ? `${first} – ${last}` : last;
}

// The picture `node` is on, which an icon of Leaf's is not.
const pictureAt = (node: Node | null) => {
  const picture = visualAt(node, { unclaimed: false })?.element;
  return picture && !inUi(picture) ? picture : null;
};

/** `anchor` with the name of the picture that a press or a stroke landed on at `hit`,
 *  where nothing else there has one: the caption the user sees, then the picture's own
 *  name where the caption is over several, else its own name alone. */
export function withPicture(anchor: Anchor, hit: Node | null): Anchor {
  if (anchor.quote || anchor.item || anchor.part || anchor.shown?.label) return anchor;
  const picture = pictureAt(hit);
  const element = elementOf(anchor);
  // A shape its author gave an id and a name is already what the comment is on.
  if (
    !picture ||
    (element !== picture && isWithin(element, picture) && calledBy(element!))
  )
    return anchor;
  const figure = closestAcross(picture, "figure");
  const words = figure?.querySelector("figcaption");
  const caption = words ? excerptWords(wordsIn(words), LABEL_WORDS) : "";
  const several =
    new Set(
      [...(figure?.querySelectorAll(DRAWING) ?? [])].flatMap(
        (at) => pictureAt(at) ?? [],
      ),
    ).size > 1;
  const own = (!caption || several) && excerptWords(calledBy(picture), LABEL_WORDS);
  const label = [caption, own].filter(Boolean).join(" · ");
  return label ? { ...anchor, shown: { ...anchor.shown, label } } : anchor;
}

/** `target` as a press at the pointer on the element `hit` takes it. A photo, a canvas
 *  or a video holds things the page can't name, so what the anchor shows ends with which
 *  of its pixels was pressed, and on which revision, since a later one may hold another
 *  picture. Words an anchor quotes already say the place. */
export function pressedAt(
  get: AtomRead,
  { anchor, ...rest }: AimTarget,
  hit: Node | null,
): AimTarget {
  const target = { ...rest, anchor: withPicture(anchor, hit) };
  if (
    target.anchor.quote ||
    !isElement(hit) ||
    !hit.matches("img, canvas, video") ||
    !isWithin(hit, target.element)
  )
    return target;
  const frame = elementFrame(hit);
  if (!frame) return target;
  const { width, height } = frame;
  const at = frame.matrix.inverse().transformPoint(pointerAt());
  const [x, y] = [Math.floor(at.x), Math.floor(at.y)];
  if (x < 0 || y < 0 || x >= width || y >= height) return target;
  const { revision } = get(applicationState.atom).document;
  const place = pressedPlace([x, y], frame, revision);
  const shows = withShown(get, target.anchor);
  const says = excerptWords(shows.shown?.excerpt, SHOWN_WORDS - place.length - 1);
  const excerpt = says ? `${says}\n${place}` : place;
  return { ...target, anchor: { ...shows, shown: { ...shows.shown, excerpt } } };
}

/** `anchor` with what only the page can tell the agent about the item or part it names,
 *  read as the user presses it, since the page may draw others before the agent reads the
 *  comment: the name the page draws there, and an item's words. They leave out hidden
 *  words, those the user may be typing, and what a widget inside draws, which can be a
 *  draft the user hasn't sent. An anchor that has them keeps them. */
export function withShown(get: AtomRead, anchor: Anchor): Anchor {
  const { item: datum, part, quote } = anchor;
  const widget = elementOf(anchor);
  const at = datum && !quote ? resolveAnchor(anchor) : null;
  const said =
    at?.kind === "element" && at.status === "exact"
      ? textNodesUnder(at.element, "says", isWidgetTag, "prose", {
          drawn: true,
          upTo: SHOWN_WORDS + 1,
        })
      : [];
  const label = excerptWords(
    part ? visualPartLabel(widget, part) : itemLabel(get, anchor),
    SHOWN_WORDS,
  );
  const says = holdsEditedValue(said) ? "" : excerptWords(quoteFrom(said), SHOWN_WORDS);
  const shown = {
    ...(label && { label }),
    ...(says && { excerpt: says }),
    ...anchor.shown,
  };
  return label || says ? { ...anchor, shown } : anchor;
}

// The element a widget draws for a key, in the one key space travel, a link and every
// `refers` verb read: a visual part by its id, a place the widget marks with the address
// (`data-lf-address`), such as a heading of a document or a file around its lines, or
// else the one row it draws for the datum. It is found in the widget's own drawing, so
// no nested widget's place answers for it.
const drawnFor = (source: Element, key: string): Element | null =>
  visualPart(source, key)?.element ??
  queryAllUnder(source, `[${ADDRESS}="${CSS.escape(key)}"]`).find(
    (element) => drawingWidget(element) === source,
  ) ??
  projectedDatum(source, key);
// The address each widget last answered a trip to a key with (`revealAddressed`), which
// can differ from the key: a link names a diff's line by its number, and the diff draws
// it under its words. Without it, Back to such a link would take the line for hidden.
const answers = new WeakMap<Element, Map<string, Shown>>();
export const addressedElement = (source: Element, key: string): Element | null => {
  const answer = answers.get(source)?.get(key);
  return drawnFor(source, key) ?? (answer ? drawnFor(source, answer) : null);
};

// The element a widget draws for the member an action names (`unit`): what the member's
// key addresses, or the member's own element by its id, else the whole widget.
export const memberElement = (source: Element, unit: string | undefined): Element =>
  (unit ? (addressedElement(source, unit) ?? elementById(unit, source)) : null) ??
  source;

// Where focus goes for what a key addresses under a widget: a visual part's destination
// (`visualPartFocus`), which a chart settles on its point only as focus is placed, else
// the element the key addresses. Naming it changes nothing.
export const addressedFocus = (source: Element, key: string) =>
  visualPartFocus(source, key) ?? addressedElement(source, key);

// Travel's half of that key space: ask the widget to draw what a key addresses before
// anything reads it. An Effect widget reporting `shown` on `Leaf` is asked through
// `askWidget` even when the part is already drawn (for instance to pause playback); a
// plain-HTML visual draws its part synchronously through `lfParts.reveal`. Any other
// place is asked of the widget, and the trip is awaited (readings/widget-reveals.js),
// after which `addressedElement` finds the place under the address the widget drew it
// under.
// Every travel to a part of a widget asks this, for a thread's anchor (`revealAnchor`)
// and a module's `Navigate` alike, so neither route reaches a part the other
// cannot. It opens what hides the widget first (dom/widget-elements.js, `reveal`): a
// widget in a view its holder doesn't show, or in a shut disclosure, has no box, and one
// that draws a part only into its box, as a recording draws a capture, would never
// answer. The widget's drawing is finite preparation the asking gesture began
// (base/rendering.js, `holdRendering`), so the page reads unsettled until it lands and
// the travel that follows it is that gesture's, as a recording drawing a capture only
// once its pixels commit.
export function revealAddressed(
  source: Element,
  widget: TraveledWidget,
  key: string,
  mayReveal: () => boolean,
): Promise<void> | null {
  reveal(source, mayReveal);
  if (!answersShows(source) && revealVisualPart(source, key)) return null;
  const release = holdRendering();
  return askWidget(widget, key).then((at) => {
    release();
    // A press overtaken by a newer one brings no answer, and an earlier one stands.
    if (at !== undefined)
      answers.set(source, (answers.get(source) ?? new Map()).set(key, at));
  });
}

// The same for each part of a page widget an anchor names: its visual part, or each
// datum, the one a passage across data starts in (`from`) and then `datum`, one trip
// after the other, since a newer trip to a widget ends the one under way.
export function revealAnchor(
  source: Element,
  anchor: Anchor,
  mayReveal: () => boolean,
): Promise<unknown> | null {
  const keys = [anchor.part, anchor.from, anchor.item].filter(
    (key) => key !== undefined,
  );
  const widget = { id: anchor.element ?? "", scope: PAGE_OUTPUT_SCOPE };
  const from = (at: number): Promise<unknown> | null => {
    for (const [i, key] of [...keys.entries()].slice(at)) {
      const trip = revealAddressed(source, widget, key, mayReveal);
      if (trip) return trip.then(() => (mayReveal() ? from(i + 1) : null));
    }
    return null;
  };
  return from(0);
}

// Whether a thread stands on what its widget gives in place of a part it hasn't drawn,
// such as a closed diff file's row for a line in it, or for a line of earlier data
// (`resolveAnchor`'s `fallback` and `outdated` with no drawn datum).
export const standsIn = (
  anchor: Anchor | null | undefined,
  placement: ResolvedTarget | null | undefined,
) =>
  Boolean(
    (anchor?.item || anchor?.part) &&
    placement &&
    placement.status !== "exact" &&
    !placement.datumElement,
  );

// Whether the page shows a quote's words more than once where its anchor looks for
// them, so where no context picks a copy, the words are on the page but no passage of
// them is the thread's (`resolveAnchor`).
export function quoteRepeats(anchor: Anchor | null | undefined) {
  if (!anchor?.quote || anchor.item || anchor.part) return false;
  const section = elementOf(anchor);
  if (anchor.element && !section) return false;
  return quoteCopies(pageText(), anchor.quote, section) > 1;
}

// Whether the part a thread stands in for is yet to be drawn, so drawing it moves the
// thread there, or gives it a seat beside it. A thread on earlier data stays on the
// place its widget gives it.
export const awaitsDrawing = (
  anchor: Anchor | null | undefined,
  placement: ResolvedTarget | null | undefined,
) => standsIn(anchor, placement) && placement?.status === "fallback";

const wholeVisualSurface = (element: Element | null) =>
  element && registry[element.localName]?.visual ? element : null;

const declaredVisualTags = () => tagsDeclaring((entry) => entry.visual);
const declaredVisualSelector = () => declaredVisualTags().join(",");

// The selector of the elements that may be pictures: a widget that declares `visual`, or
// a native drawing (shared/shown-box.js, `DRAWING`). A `figure` frames whatever it holds, a
// table as readily as a drawing, so the drawing inside it is the picture. It leaves out
// what `visualAt` gives to an element around it in the same tree: anything inside a
// declared widget, which owns every hit inside it, and a drawing inside another drawing.
// `visualAt` still decides, since it also climbs out of shadow trees.
export const visualCandidates = () => {
  const declared = declaredVisualSelector();
  if (!declared) return `:is(${DRAWING}):not(:is(${DRAWING}) *)`;
  return (
    `:is(${declared}):not(:is(${declared}) *), ` +
    `:is(${DRAWING}):not(:is(${declared}, ${DRAWING}) *)`
  );
};

const outermostAcross = (element: Element, selector: string) => {
  for (let parent = upFrom(element); parent;) {
    const outer = closestAcross(parent, selector);
    if (!outer) break;
    element = outer;
    parent = upFrom(element);
  }
  return element;
};

// A picture inside a press is that control's rendering, so the control keeps the
// gesture and no visual reading is offered for it. A region that holds content — a tab
// panel, a scroll region, a stage that takes keys, a grid — leaves its pictures
// pictures (dom/widget-elements.js, PRESSES). What makes a press, such as a role, is
// read as it stands.
const claimsVisualGesture = (element: Element) =>
  element.matches(`${PRESSES},${PRESSABLE}`);

export const unclaimedVisualGesture = (target: Node | null) => {
  if (inChrome(target) || inUi(target)) return false;
  for (
    let element = target instanceof Element ? target : target?.parentElement;
    element;
    element = upFrom(element)
  )
    if (claimsVisualGesture(element)) return false;
  return true;
};

// A declared provider owns every hit inside it. Outside one, the outermost native
// drawing is the visual reading. The nearest authored id remains the durable seat.
// Which picture owns `target`, without the part it hits (`visualAt`).
export function visualOwner(
  target: Node | null,
  { unclaimed = true }: { unclaimed?: boolean } = {},
) {
  if (unclaimed && !unclaimedVisualGesture(target)) return null;
  const declared = declaredVisualSelector();
  let element = declared ? closestAcross(target, declared) : null;
  if (element) element = outermostAcross(element, declared);
  else {
    element = closestAcross(target, DRAWING);
    if (element) element = outermostAcross(element, DRAWING);
  }
  if (!element) return null;
  const seat = closestAcross(element, ADDRESSABLE);
  return seat ? { element, seat, id: seat.id } : null;
}
// The picture that owns `target` and the part of it the hit lands on.
export function visualAt(target: Node | null, options: { unclaimed?: boolean } = {}) {
  const owner = visualOwner(target, options);
  return owner ? { ...owner, part: visualPartAt(owner.element, target) } : null;
}

// One candidate reading serves Design interception, direct aim and the picker.
// A press keeps its picture; content-holding regions leave pictures independent.
// The visual reader already gives generated drawings back to their declared provider.
const designCandidates = () =>
  [...tagsDeclaring(() => true), WORKS, "[data-lf-offer]", DRAWING].join(",");
export function designPressAt(target: Node | null) {
  const at = target instanceof Element ? target : target?.parentElement;
  const hit = at && closestAcross(at, designCandidates());
  if (!hit || !hit.matches(DRAWING)) return hit;
  return (
    closestAcross(hit, `${PRESSES},${PRESSABLE}`) ||
    visualAt(at, { unclaimed: false })?.element ||
    hit
  );
}

export const ADDRESSABLE = '[id]:not(.lf-ui):not([id^="lf-"])';

// Generated visual descendants are not authored addressables even when their renderer minted
// ids. Only the registered visual-part route may turn them into durable coordinates.
export function isAddressable(at: Element) {
  if (!at.matches(ADDRESSABLE) || inChrome(at) || inUi(at) || settledAway(readAtom, at))
    return false;
  const visual = declaredVisualSelector();
  return !(visual && at.parentElement && closestAcross(at.parentElement, visual));
}

export function addressableAt(node: Node | null): Element | null {
  let at = node instanceof Element ? node : node?.parentElement;
  for (; at; at = upFrom(at)) if (isAddressable(at)) return at;
  return null;
}

// The seat of a node: the element its margin row, comment box, note and reaction
// receipt stand at. Markdown block structure is reading geometry, not authored
// annotation identity. A whole-body formatter replaces one authored data record with
// paragraphs/lists; its declared host remains the seat that comments and reactions can
// name durably. A resolved passage's `place` is its first segment's seat; a passage in
// a datum falls back to the datum, where other text falls back to the nearest
// addressable element.
export function annotationAt(
  node: Node,
  fallback: (node: Node) => Element | null = addressableAt,
) {
  const formatted = tagsDeclaring((entry) => entry.content === "markdown").join(",");
  return (
    (formatted && closestAcross(node, formatted)) || blockAt(node) || fallback(node)
  );
}

// A seat inside a shadow root stands at its host, where light-DOM chrome can sit.
export const lightSeat = (seat: Element | null) =>
  (seat && shadowHost(seat.getRootNode())) ?? seat;

const aimLabel = (
  addressable: Element,
  says: string = inlineText(addressableLabel(addressable)),
) => [kindWord(addressable), says].filter(Boolean).join(": ");

const addressableAimTarget = (addressable: Element): AimTarget => ({
  anchor: { element: builtIn(addressable, "id") },
  element: addressable,
  label: aimLabel(addressable),
  surface: wholeVisualSurface(addressable),
});

// The one coordinate minted from a projected datum. Pointer aim, passage capture, and
// widget-local comment affordances all pass through this function so source provenance
// cannot disappear merely because the gesture began in generated UI rather than text.
// A datum whose key its widget draws twice names neither copy unless the rows'
// identities tell them apart, so a comment on it keeps its words and stands detached
// from the start, as a selection in it does. An empty key is no coordinate at all, so a
// comment on its row keeps only its element and words.
const anchorForDatum = (
  datum: Element,
  fields: { quote?: string; from?: string } = {},
): Anchor | null => {
  const owner = drawingWidget(datum);
  const section = owner?.id;
  const key = datum.getAttribute("data-lf-item");
  if (!section || key === null || !datum.hasAttribute("data-lf-projection"))
    return null;
  const source = datum.getAttribute("data-lf-source");
  const revision = datum.getAttribute("data-lf-source-revision");
  const value = datum.getAttribute("data-lf-value");
  // An empty identity names no subject, so the row is told apart by its key alone.
  const identity = datum.getAttribute("data-lf-identity") || null;
  const anchor = {
    element: section,
    item: key,
    ...fields,
    ...(source && {
      source,
      ...(revision && { source_revision: revision }),
      ...(value && { value }),
    }),
    ...(identity ? { identity } : {}),
  };
  if (key && currentDatums(owner, key, identity).length <= 1) return anchor;
  const quote = anchor.quote ?? pageText(datum).raw.trim();
  return quote
    ? { ...(key ? anchor : { element: section }), quote, detached: true }
    : { element: section };
};

// Whether a widget drew two datums from one source, as both ends of a passage across
// its data are: the passage's own words say whether what stands between them still holds.
const drawnTogether = (a: Element, b: Element) =>
  drawingWidget(a) === drawingWidget(b) &&
  a.getAttribute("data-lf-source") === b.getAttribute("data-lf-source");

export function datumAimTarget(datum: Node | null): AimTarget | null {
  if (!(datum instanceof Element) || !datum.matches(DATUM)) return null;
  const anchor = anchorForDatum(datum);
  if (!anchor) return null;
  return {
    anchor,
    element: datum,
    label: datum.getAttribute("data-lf-item-label")?.trim() || aimLabel(datum),
  };
}

// An element a widget marks `data-lf-passage` inside one of its data is a target of its
// own, as a block with an id is in authored content: pointing at it names its words,
// as a selection of exactly those words would, so the comment stands on them while they
// stand, and the target is called by them. A widget marks the units a reader names in
// a datum that holds several, such as a rendered document's paragraphs and tables,
// which have no identity of their own across the datum's replacements but their words.
// A marked element without words, as a picture, leaves the pointer on the datum. As a
// Design mode control part does, the target gives the box a pointer paints and the
// inventory lists from the element alone, and reads its words and the context that
// tells them apart only when a gesture commits it (`captured`).
const PASSAGE = "[data-lf-passage]";

function passageAimTarget(passage: Element, datum: Element): AimTarget | null {
  const anchor = anchorForDatum(datum);
  if (!anchor || !/\S/.test(passage.textContent)) return null;
  const target = { anchor, element: passage, label: kindWord(passage) };
  return {
    ...target,
    capture() {
      const range = document.createRange();
      range.selectNodeContents(passage);
      const words = rangeHoldsWords(range) ? anchorForRange(range) : null;
      return words?.quote
        ? {
            ...target,
            anchor: words,
            label: aimLabel(passage, excerptWords(words.quote, LABEL_WORDS)),
          }
        : (datumAimTarget(datum) ?? target);
    },
  };
}

// The element its widget marks around a passage in a datum whose words are all of the
// element's, as a pointed block's are: the passage stands at that element, as a comment
// on an element does (resolved-target.js, `passageBlock`), so its comment box keeps
// clear of the whole table it names rather than of its first cell, stays in the window
// while any of a table taller than it shows, and a drawing on a picture in it finds its
// frame there.
// The passage's first and last words are the element's, and so are all its words.
function wholePassage(segments: Segment[], datum: Element) {
  const [first] = segments;
  const last = segments.at(-1);
  if (!first || !last) return null;
  const quote = quoteFrom(segments);
  let marked = closestAcross(first.node, PASSAGE);
  while (marked && isWithin(marked, datum)) {
    const range = document.createRange();
    range.selectNodeContents(marked);
    const all = segmentsIn(range);
    const own = all.slice(all.findIndex(says), all.findLastIndex(says) + 1);
    if (
      own[0]?.node === first.node &&
      own.at(-1)?.node === last.node &&
      quoteFrom(own) === quote
    )
      return marked;
    const up = upFrom(marked);
    marked = up && closestAcross(up, PASSAGE);
  }
  return null;
}

export type CapturedAnchor = Anchor;

// Capture enough context to identify the selected span, stopping at the reading’s
// semantic fences. A short unique quote keeps the initial context (`$passages.context`);
// repeated words grow their context until the shared resolver finds this exact span
// or the real boundary is exhausted. An unresolved passage remains unresolved.
// `anchorForPassage` captures segments already taken from the page reading, under
// `node`, without walking the reading again to find them.
export const anchorForRange = (range: Range) =>
  anchorForPassage(segmentsIn(range), range.commonAncestorContainer);
/** The anchor of what a selection paints. Where hidden words stand among its own, as the
 *  rows a filter hides do, no one passage of the page holds the words selected, so the
 *  quote is those words alone and `passages` anchors each run of them (`drawnRuns`). */
export function anchorForSelection(range: Range): CapturedAnchor | null {
  const node = range.commonAncestorContainer;
  const runs = drawnRuns(segmentsIn(range)).filter((run) => run.some(says));
  if (runs.length < 2) return anchorForPassage(runs[0] ?? [], node);
  const selected = spokenOf(runs.flat());
  const passages = runs.flatMap((segments) => {
    const passage = anchorForPassage(segments, node);
    return passage?.quote ? [{ ...passage, quote: passage.quote }] : [];
  });
  return { element: sectionOf(selected, node), quote: quoteFrom(selected), passages };
}
// The passage is the selection's words: a drag from a paragraph's end into a
// document's first line holds the newline between them, which is neither's word.
const says = ({ node: text, start, end }: Segment) =>
  /\S/.test(text.data.slice(start, end));
// Whether a capture of the range quotes words, answered without reading the context
// a capture reads around them.
export const rangeHoldsWords = (range: Range) => segmentsIn(range).some(says);
const spokenOf = (selected: Segment[]) => {
  const from = selected.findIndex(says);
  return from < 0 ? [] : selected.slice(from, selected.findLastIndex(says) + 1);
};
// The id of the element that holds a passage, or null under none.
function sectionOf(segments: readonly Segment[], node: Node) {
  // The words, not the range, say which element holds the passage: a triple-click in
  // Chromium, or a drag past an item's last word, ends the range at the next item's
  // start, whose common ancestor is the list. Named by the list, a passage a revision
  // rewrites falls back to the whole list rather than the item that still stands.
  const firstText = segments[0]?.node;
  const lastText = segments.at(-1)?.node;
  let holder = firstText
    ? upFrom(firstText)
    : node.nodeType === Node.ELEMENT_NODE
      ? node
      : upFrom(node);
  while (holder && lastText && !isWithin(lastText, holder)) holder = upFrom(holder);
  const addressable = closestAcross(holder, ADDRESSABLE);
  return addressable && builtIn(addressable, "id");
}
export function anchorForPassage(
  selected: Segment[],
  node: Node,
): CapturedAnchor | null {
  const segments = spokenOf(selected);
  // The neighbors come from the same indexed reading the search uses and stop at its
  // fences, so a selection's context holds none of the words a module draws beside it,
  // which the module may rewrite or rearrange.
  const { text: quote, units } = readingFrom(segments);
  const datumOf = (seg: Segment | undefined) =>
    seg ? closestAcross(seg.node, DATUM) : null;
  const first = datumOf(segments[0]);
  const last = datumOf(segments.at(-1));
  const datum =
    first && first === last && segments.every((seg) => datumOf(seg) === first)
      ? first
      : null;
  // Words that start in one datum and end in a later one its widget drew from the same
  // value, as a drag across two lines of a diff holds, name both: `datum` the last, which
  // the thread stands beside as it would for a comment on that datum alone, and `from`
  // the first. Each end needs a key that names it, or the words stand detached.
  const firstKey = first?.getAttribute("data-lf-item");
  const projected = datum
    ? anchorForDatum(datum)
    : first &&
        last &&
        first !== last &&
        firstKey &&
        last.getAttribute("data-lf-item") &&
        drawnTogether(first, last)
      ? anchorForDatum(last, { from: firstKey })
      : null;
  if (projected && !quote) return projected;
  const section = sectionOf(segments, node);
  if (!quote) return section === null ? null : { element: section };
  // Other words on both sides of a part's edge stand in no one reading, and no copy of
  // them is found again, since every part is a passage cell of its own (passages.js,
  // `pageText`).
  if (!projected && segments.some(({ part }) => part))
    return { element: section, quote, detached: true };
  // Identity is the context for projected data: the display values beside a datum may
  // reorder or repeat, so their words would make incidental layout a second,
  // conflicting answer to which datum the user selected. Its own words still tell
  // repeats within it apart, as the lines around each copy tell apart a line a text
  // document holds twice, so a datum's context is read from its words alone, and a
  // run's from the words of the data it runs across (`runReading`): the reading
  // `resolveAnchor` searches.
  const reading = datum
    ? pageText(datum)
    : projected && first && last
      ? runReading(first, last)
      : pageText();
  const base = projected || { element: section };
  const context = passageContext(reading, segments, units, (context) => {
    return targetSegments(resolveAnchor({ ...base, quote, ...context }));
  });
  return { ...base, quote, ...context };
}

// Design names the authored interface, including an agent-authored widget in a Leaf
// surface or the item a margin entry represents. Content aim names semantic data and
// visual parts instead. Both direct presses and the picker use this one target reading;
// choosing a route must never change a control's part coordinate.
// Press faces may name themselves by visible words; content-holding regions use
// their declared names. A native editor never derives identity from its mutable value.
const controlName = (control: Element) =>
  control instanceof HTMLElement && control.isContentEditable
    ? accessibleName(control)
    : ownName(control) ||
      (control.matches(PRESSES)
        ? labelWords(control instanceof HTMLElement ? control.innerText : "") ||
          kindWord(control)
        : "");
const controlFaces = (control: Element & Partial<Pick<HTMLInputElement, "labels">>) => [
  control,
  ...(control.labels ?? []),
];
// A native label is a route into its control, not a second control identity.
const controlIdentity = (control: Element) =>
  (control instanceof HTMLLabelElement ? control.control : null) ?? control;
// The owner's parts named `name`: the controls whose nearest addressable is `owner`.
// The walk comes down the trees `upFrom` climbs back out of, `owner`'s own and the
// declared roots in it, and steps over each addressable it meets with all that one
// holds, whose controls are that addressable's own parts. So naming a part costs what
// its owner holds as its own, not what its members hold: a side tab's owner, the tabs
// widget, holds every tab's document, which a query of the owner read in full on each
// press on a tab and each picker hint that announced one (#4781).
function namedParts(owner: Element, name: string) {
  const controls = new Set<Element>();
  const visit = (element: Element) => {
    const root = declaredRoot(element);
    for (const scope of root ? [element, root] : [element])
      for (let child = scope.firstElementChild; child; child = child.nextElementSibling)
        if (!isAddressable(child)) {
          if (child.matches(WORKS)) controls.add(controlIdentity(child));
          visit(child);
        }
  };
  visit(owner);
  return [...controls].filter(
    (control) =>
      control !== owner &&
      isWithin(control, owner) &&
      addressableAt(control) === owner &&
      controlName(control) === name,
  );
}
// What a press in Design mode can take as a part: a control, or a picture.
const DESIGN_PARTS = `${WORKS},${DRAWING}`;
type BlockWords = { segments: Segment[]; at: Map<Element, number> };
// A control's spoken words: its block's words on each side of it, at most `AROUND`
// characters a side as every description of what stands around something reads them
// (`contextAround`), with its own between. Every part's words are left out of its
// block's, so a neighbor's label never names this one, and a picture says none of its
// own, since its name describes it. Other controls say their own words as a label does
// (`LABEL_WORDS`), less the `part` name the spoken name says before them, as a tab
// whose words start with its name and go on to a count. A block is read
// once per inventory, noting where each part stands in it; chosen capture stays lazy.
function controlContext(
  control: Element,
  contexts: Map<Element, BlockWords>,
  part: string,
) {
  const said = control.matches(DRAWING)
    ? ""
    : excerptWords(excerpt(control, { upTo: LABEL_WORDS + 1 }).text, LABEL_WORDS);
  const own = said.startsWith(`${part} `) ? said.slice(part.length + 1) : said;
  const block = blockAt(control);
  if (!block || block === control || closestAcross(block, WORKS)) return own;
  let words = contexts.get(block);
  if (!words) {
    const at = new Map<Element, number>();
    const segments = textNodesUnder(block, "says", (element, count) => {
      if (!element.matches(DESIGN_PARTS)) return false;
      at.set(element, count);
      return true;
    });
    contexts.set(block, (words = { segments, at }));
  }
  const split = words.at.get(control);
  if (split === undefined) return own;
  return [
    lastWords(quoteFrom(words.segments.slice(0, split)), AROUND),
    own,
    excerptWords(quoteFrom(words.segments.slice(split)), AROUND),
  ]
    .filter(Boolean)
    .join(" ");
}
// Keep inline emphasis in one label passage, but never cross the nested field's
// words or native box to pretend its options are part of the visible label.
function controlPassages(face: Element, control: Element) {
  const words = textNodesUnder(face);
  const barriers = face === control ? queryAllUnder(face, WORKS) : [control];
  const passages: Segment[][] = [];
  let run: Segment[] = [];
  const finish = () => {
    if (run.length) passages.push(run);
    run = [];
  };
  for (const word of words) {
    if (
      face === control
        ? closestAcross(word.node, WORKS) !== control
        : isWithin(word.node, control)
    ) {
      finish();
      continue;
    }
    if (
      run.length &&
      barriers.some((barrier) => rangeOf([...run, word]).intersectsNode(barrier))
    )
      finish();
    run.push(word);
  }
  finish();
  return passages;
}

function visiblePassage(segments: Segment[]) {
  const clips = new Map();
  return segments.every((segment) => {
    const holder = segment.node.parentElement;
    if (
      !holder ||
      !holder.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      })
    )
      return false;
    return [...rangeOf([segment]).getClientRects()].some(
      (rect) =>
        rect.width > 0 && rect.height > 0 && clippedContents(rect, holder, clips),
    );
  });
}

function designTargetAt(
  node: Node | null,
  marginTargetAt: AimOptions["marginTargetAt"],
  reading: { owners: Map<Element, AimTarget>; contexts: Map<Element, BlockWords> } = {
    owners: new Map(),
    contexts: new Map(),
  },
): AimTarget | null {
  const { owners, contexts } = reading;
  let at = node instanceof Element ? node : node?.parentElement;
  if (!at) return null;
  const pressed = designPressAt(at);
  const control = pressed?.matches(DESIGN_PARTS) ? controlIdentity(pressed) : null;
  const visual = visualAt(at, { unclaimed: false });
  const declared = declaredVisualSelector();
  if (declared && visual?.element.matches(declared)) at = visual.element;
  else if (
    control &&
    ((pressed instanceof HTMLLabelElement && pressed.control) ||
      (visual && control.matches(PRESSES) && isWithin(visual.element, control)))
  )
    at = control;
  const surface = leafSurface(at);
  const margin = closestAcross(at, ".lf-margin-entry, [data-lf-margin-for]");
  const marginTarget = marginTargetAt?.(at);
  const standsFor = margin && (!surface || isWithin(margin, surface)) && marginTarget;
  const authored = surface && closestAcross(at, '[id]:not([id^="lf-"])');
  const element =
    standsFor ||
    (surface
      ? authored && isWithin(authored, surface) && !leafOwn(authored) && authored
      : addressableAt(at));
  if (!element) return null;
  const partElement =
    control &&
    control !== element &&
    (marginTarget === element || isWithin(control, element))
      ? control
      : null;
  const part = partElement && controlName(partElement);
  let target = owners.get(element);
  if (!target) {
    target = addressableAimTarget(element);
    owners.set(element, target);
  }
  if (!partElement || !part)
    return control === element
      ? {
          ...target,
          controlElement: control,
          controlFaces: controlFaces(control),
        }
      : target;
  const faces = controlFaces(partElement);
  const detail = [
    ...new Set([
      controlContext(partElement, contexts, part),
      ...faces
        .filter((face) => face !== partElement)
        .map((label) =>
          quoteFrom(
            textNodesUnder(label).filter(({ node }) => !isWithin(node, partElement)),
          ),
        ),
    ]),
  ]
    .filter((text) => text && text !== part)
    .join(" · ");
  const named = {
    ...target,
    anchor: { ...target.anchor, name: part },
    label: `${part}${detail ? ` · ${detail}` : ""} · ${target.label}`,
    controlElement: partElement,
    controlFaces: faces,
  };
  // A picture's name describes a face; it is not a quotation of its pixels.
  if (partElement.matches(DRAWING) && !claimsVisualGesture(partElement)) return named;
  // Inventory reads names and faces only, which is all the box and name a hovering
  // pointer paints need. The control's passage is captured once, when a press or a
  // picker choice commits the target and needs its durable coordinate (`captured`).
  return {
    ...named,
    capture() {
      const repeatedName = namedParts(element, part).length > 1;
      // Native associated labels are physical faces of the same control. Try the
      // visible words on each face without inventing quote text from an ARIA name.
      for (const face of faces) {
        for (const passage of controlPassages(face, partElement)) {
          if (!passage.length || holdsEditedValue(passage)) continue;
          const captured = anchorForRange(rangeOf(passage));
          if (!captured) continue;
          const resolved = captured.quote
            ? resolveAnchor({ ...captured, quote: captured.quote })
            : null;
          const attachment =
            resolved?.kind === "passage" && passageGeometry(resolved)?.attachment;
          // Hidden option words and repeated passages cannot establish an exact face.
          if (
            resolved?.kind === "passage" &&
            attachment &&
            resolved.segments.every(({ node }) => isWithin(node, face)) &&
            overlaps(attachment, face.getBoundingClientRect()) &&
            visiblePassage(resolved.segments)
          ) {
            // A repeated control’s announcement and its durable anchor share the same
            // distinguishing context, including neighboring table cells.
            const context = contextAround(wholePage(), resolved.segments, {
              before: [...(captured.prefix ?? "")].length,
              after: [...(captured.suffix ?? "")].length,
            });
            const phrase = [
              part === captured.quote ? part : `${part} · “${captured.quote}”`,
              context.before && `after …${context.before}`,
              context.after && `before ${context.after}…`,
              target.label,
            ]
              .filter(Boolean)
              .join(" · ");
            return {
              ...named,
              anchor: { ...target.anchor, ...captured, name: part },
              label: repeatedName ? phrase : named.label,
            };
          }
        }
      }
      return named;
    },
  };
}

// The returned element is the coordinate's durable owner. A named control part also
// supplies its own hint seat, so several controls in one owner keep separate identities.
// A Design mode target is its inventory reading, as `aimTargets` gives the picker: a
// control part's quoted passage waits for whoever commits it (`captured`).
export function aimTargetAt(
  node: Node | null,
  { design = false, marginTargetAt }: AimOptions = {},
): AimTarget | null {
  if (design) return designTargetAt(node, marginTargetAt);
  const visual = visualAt(node, { unclaimed: false });
  if (visual?.part) return partTarget(visual, visual.part);
  const datum = closestAcross(node, DATUM);
  if (datum) {
    const passage = closestAcross(node, PASSAGE);
    return (
      (passage && isWithin(passage, datum) && passageAimTarget(passage, datum)) ||
      datumAimTarget(datum)
    );
  }
  const addressable = addressableAt(node);
  if (!addressable) return null;
  const target = addressableAimTarget(addressable);
  if (!(node instanceof Element)) return target;
  const drew = pressedIn(node, addressable);
  if (drew)
    return {
      ...target,
      capture() {
        const label = markName(drew, addressable);
        return { ...target, anchor: { ...target.anchor, shown: { label } } };
      },
    };
  return isMark(node, addressable)
    ? {
        ...target,
        capture() {
          const name = markName(node, addressable);
          return name
            ? {
                ...target,
                anchor: { ...target.anchor, name },
                label: `${name} · ${target.label}`,
              }
            : target;
        },
      }
    : target;
}

// The control, cell or words pressed in what a widget drew and declared no item or part
// of. The comment takes what it says as `shown`, which a draft isn't keyed by, since the
// widget can redraw it in other words.
function pressedIn(node: Element, owner: Element) {
  if (drawingWidget(node) !== owner || !generatedOver(node, owner)) return null;
  const press = closestAcross(node, `${PRESSES}, td, th`);
  const held = press && press !== owner && isWithin(press, owner);
  const said = [...node.childNodes].some(
    (child) => child instanceof Text && child.data.trim(),
  );
  const named = (at: Element | false | null) => (at && markSays(at) ? at : null);
  return named(held && controlIdentity(press)) ?? named(said && node);
}

const isMark = (node: Element, owner: Element) => {
  if (node === owner || inUi(node)) return false;
  if (owner.matches("svg *") && accessibleName(owner)) return false;
  const declared = declaredVisualSelector();
  if (declared && closestAcross(node, declared)) return false;
  return node.matches("svg *") || !excerpt(node, { upTo: 1 }).text;
};

// Words the user can edit, and a select's whole list, name nothing.
const UNSAID = `select, ${TEXT_BOX}, [contenteditable]:not([contenteditable="false"])`;
const wordsIn = (element: Element) =>
  closestAcross(element, UNSAID) || element.querySelector(UNSAID)
    ? ""
    : ((element as HTMLElement).innerText ?? element.textContent).trim();
// What an element is named beside its words.
const calledBy = (element: Element) =>
  accessibleName(element) ||
  labelledBy(element).map(wordsIn).join(" ") ||
  (element.querySelector(":scope > title")?.textContent ?? "").trim() ||
  // A widget that draws a picture can take its name as an `img` does.
  (element.getAttribute("alt") ?? "");
const markSays = (mark: Element) =>
  excerptWords(
    calledBy(mark) ||
      wordsIn(mark) ||
      [...mark.querySelectorAll("img, svg")].map(calledBy).join(" ").trim() ||
      mark.getAttribute("title") ||
      [...mark.attributes]
        .filter(({ name }) => /^data-(?!lf-)/.test(name))
        .map(({ value }) => value)
        .join(" · "),
    LABEL_WORDS,
  );

function markName(mark: Element, owner: Element) {
  const said = markSays(mark);
  const like = queryAllUnder(owner, mark.localName);
  if (
    !like.some(
      (other) =>
        !isWithin(other, mark) && !isWithin(mark, other) && markSays(other) === said,
    )
  )
    return said;
  const place = `${mark.localName} ${like.indexOf(mark) + 1} of ${like.length}`;
  return said ? `${said} · ${place}` : place;
}

const partTarget = (
  visual: NonNullable<ReturnType<typeof visualOwner>>,
  part: VisualPart,
): AimTarget => ({
  anchor: { element: visual.id, part: part.id },
  element: part.element,
  label: aimLabel(visual.seat, part.label),
  surface: part.surface ?? null,
});

// The target a widget names by the key of something it drew: a part of its picture,
// else its one row for a datum (`addressedElement`).
export function keyedTarget(widget: Element, key: string): AimTarget | null {
  const part = visualPart(widget, key);
  return part
    ? partTarget({ element: widget, seat: widget, id: widget.id }, part)
    : datumAimTarget(projectedDatum(widget, key));
}

/** The items of its data a widget has drawn, by the keys that name them alone, each with
 *  the anchor a comment on it takes. A key that names a part of its picture is left out. */
export const drawnItems = (widget: Element) =>
  [...widgetData(widget).byKey.keys()].flatMap((id) => {
    const target = keyedTarget(widget, id);
    return target?.anchor.item
      ? [{ id, label: target.label, anchor: target.anchor }]
      : [];
  });

// The target focus on `node` names: the part a visual holding focus stands on, as a
// chart on the point its keys reached (`focusedVisualPart`), else the target a press
// on `node` takes. Only focus asks the visual itself, so a reading of the picture as
// a whole, as Select mode's, keeps it whole, as does focus on one the user has `pressedOff`
// that part of.
export function focusTargetAt(node: Element, pressedOff = false): AimTarget | null {
  const visual = visualAt(node, { unclaimed: false });
  const part = visual?.element === node && !pressedOff ? focusedVisualPart(node) : null;
  return visual && part ? partTarget(visual, part) : aimTargetAt(node);
}

// A target as a comment takes it: a Design mode control part with its passage
// captured (`designTargetAt`), a passage a widget marks with its context
// (`passageAimTarget`), a mark with its name (`markName`), and any other target as it
// is. What a caller added to the target, such as the point a press landed on
// (anchor-line.js), stays with it.
export const captured = <T extends AimTarget | null | undefined>(target: T): T => {
  if (!target?.capture) return target;
  const { capture, ...added } = target;
  return { ...added, ...capture() } as T;
};

export function aimTargets({
  design = false,
}: Pick<AimOptions, "design"> = {}): AimTarget[] {
  const candidates = [
    ...pageQueryAll(ADDRESSABLE).filter(isAddressable),
    ...pageQueryAll(DATUM),
    ...pageQueryAll(PASSAGE),
    ...(design ? pageQueryAll(designCandidates()) : []),
    ...pageQueryAll(declaredVisualSelector()).flatMap((visual) =>
      visualParts(visual).map((part) => part.element),
    ),
  ];
  const reading = { owners: new Map(), contexts: new Map() };
  const targets = candidates
    .map((node) =>
      design ? designTargetAt(node, undefined, reading) : aimTargetAt(node),
    )
    .filter((target) => target !== null);
  if (design) {
    const seen = new Set();
    return targets.filter((target) => {
      const identity = target.controlElement ?? target.element;
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    });
  }
  // A target that captures its words when committed is one target per element: its
  // words alone may repeat in another.
  const keys = new Set();
  return targets.filter((target) => {
    const key = target.capture ? target.element : anchorKey(target.anchor);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

// The datum a passage across data starts in: the one drawn for `key` from the value
// `last` was drawn from, or null where none or several are.
function runStart(source: Element | null, key: string, last: Element) {
  const first = projectedDatum(source, key);
  return first && first !== last && drawnTogether(first, last) ? first : null;
}

// Whether `part` stands in a non-first view of a generated view switcher inside `section`.
function inSecondaryGeneratedView(part: Element, section: Element): boolean {
  const view = closestAcross(part, "[data-lf-view]");
  const holder = view && viewHolder(view);
  return Boolean(
    holder?.hasAttribute("data-lf-gen") &&
    isWithin(holder, section) &&
    holder.querySelector("[data-lf-view]") !== view,
  );
}

// A quote that names no datum and no words beside it, as an agent's does where the
// page's files don't hold its words (server/source/anchor-capture.ts), such as words a
// document's preview draws from its data: where `section`'s own words hold no copy, the
// one copy its data shows, found in that datum's words as a quote anchored there is. A
// selection, which stores its neighbors, names a copy outside the data. A widget's
// generated view switcher (`data-lf-gen`, such as a Markdown document's Preview and Source
// tabs) draws one text twice. A quote that names no datum is looked for only in the
// holder's first view (`inSecondaryGeneratedView`), so travel to it never opens Source; an
// anchor naming `item: "source"` still resolves there. Among the remaining datums, the
// copy the page shows open is the one the quote names, and a hidden copy only where none
// is open. Two copies either way are words the page shows more than once, so the quote
// stands on its section. Which datum that is gets asked of every datum in the section,
// as many as a long diff's lines, each time placement places the thread, so opening or
// closing a box moves the thread to the copy now open, and travel to it opens the box
// again.
const quotedDatum = (quote: string, section: Element, pass: ReadingPass) => {
  // The datum of each copy, by whether a closed box hides it.
  const open: Element[] = [];
  const closed: Element[] = [];
  for (const part of readingParts()) {
    if (part === section || !isWithin(part, section)) continue;
    const copies = quoteCopies(pass.words(part), quote);
    if (!copies || inSecondaryGeneratedView(part, section)) continue;
    (closedOver(part) ? closed : open).push(...Array(copies).fill(part));
  }
  const [datum, ...more] = open.length ? open : closed;
  return datum && !more.length ? datum : null;
};

function quoteInData(
  quote: string,
  anchor: Anchor,
  section: Element,
  pass: ReadingPass,
): PassageTarget | null {
  if (anchor.prefix !== undefined || anchor.suffix !== undefined) return null;
  if (quoteCopies(pageText(), quote, section)) return null;
  const datum = quotedDatum(quote, section, pass);
  if (!datum) return null;
  const segments = findQuote(pass.words(datum), quote, anchor, datum);
  const [first] = segments;
  return first
    ? {
        ...resolvedPassage({ place: annotationAt(first.node, () => datum), segments }),
        datumElement: datum,
      }
    : null;
}

// The segments of each passage a selection over hidden words names that the page still
// holds, in the order the page has them now, which a sort may have changed.
const standingPassages = (passages: readonly Anchor[], pass: ReadingPass) => {
  const order = renderedOrdering();
  return passages
    .map((passage) => targetSegments(resolveAnchor(passage, pass)))
    .filter((segments) => segments.length > 0)
    .sort(([a], [b]) => order(a!.node, b!.node))
    .flat();
};

/** Where `anchor` stands on the page now. `pass` shares what it reads with the other
 *  anchors a pass places (`readingPass`). */
export function resolveAnchor(
  anchor: Anchor,
  pass: ReadingPass = readingPass(),
): ElementTarget | PassageTarget | null {
  // Capture exhausted the selected occurrence's real fences without identifying it.
  // Later uniqueness cannot prove that the survivor was the user's occurrence.
  if (anchor.detached) return null;
  if (anchor.item) {
    const source = elementOf(anchor);
    // A key alone says what its item shows, whichever source supplies it.
    const held = Boolean(anchor.identity) || anchor.value !== undefined;
    const datums = currentDatums(
      source,
      anchor.item,
      anchor.identity ?? null,
      held ? (anchor.source ?? null) : null,
    );
    // The emitter's subject identity follows replacements. Other projected keys can
    // name a location within one value (such as a call in a tree), so those are held to
    // the value the user saw, where the anchor names it (records/projection/data.js).
    const anchoredToData = typeof anchor.source === "string";
    const [datum] = datums;
    const outdatedOn = (element: Element | null) =>
      element && {
        ...resolvedElement({ element }),
        status: "outdated" as const,
      };
    if (
      anchoredToData &&
      (anchor.identity
        ? !datum && currentDatums(source, anchor.item, null, anchor.source).length
        : datum &&
          anchor.value !== undefined &&
          datum.getAttribute("data-lf-value") !== anchor.value)
    )
      return outdatedOn(source);
    // A projection/key pair identifies exactly one current fact. Disappearance detaches
    // and duplicates refuse to guess. Changed text falls back to the same datum element
    // where the quote was all of the datum's words, so it named the datum, as a row's
    // label does. A quote with datum words around it named a passage in the datum, such
    // as a line of a text document, and once its words are gone it stands nowhere on the
    // page, rather than at the top of the datum. The quote is searched for in the datum's
    // words alone, the reading its context was captured from (`anchorForPassage`), so
    // finding it costs what the datum holds rather than what the page does.
    if (datums.length > 1) return null;
    // A datum the widget hasn't drawn stands where its module says (`standingIn`), as
    // outdated where its data no longer holds it, as a revision that removes a line
    // leaves it. Where the module says nothing, a datum from a source stands on the
    // widget, not on earlier data, as a closed tab's document does until it draws after
    // presentation (lf-text-document.js, `drawLater`).
    if (!datum) {
      const stand = standingIn(source, anchor.item);
      if (stand && !stand.held) return outdatedOn(stand.at);
      const virtual = stand?.at ?? (anchoredToData ? source : null);
      if (!virtual) return null;
      return {
        ...resolvedElement({ element: virtual }),
        status: "fallback",
      };
    }
    if (!anchor.quote)
      return {
        ...resolvedElement({ element: datum }),
        datumElement: datum,
      };
    // A passage across data is found in the words from the datum it starts in to this
    // one, the last, and stands on this one where they can't be found: as not all drawn
    // while its widget hasn't drawn its first datum, as in a file the user closed, and
    // as outdated once its data no longer holds that datum, or other words stand between
    // the two. Where the module says nothing of its data, the passage is gone.
    const start = anchor.from ? runStart(source, anchor.from, datum) : datum;
    const segments = !start
      ? []
      : start === datum
        ? findQuote(pass.words(datum), anchor.quote, anchor, datum)
        : findQuote(runReading(start, datum), anchor.quote, anchor);
    const [first] = segments;
    if (!first && anchor.from) {
      const began = standingIn(source, anchor.from);
      if (began && (start || !began.held)) return outdatedOn(datum);
      if (began)
        return {
          ...resolvedElement({ element: datum }),
          datumElement: null,
          status: "fallback",
        };
    }
    if (!first && (!start || anchor.prefix || anchor.suffix)) return null;
    const block = first && wholePassage(segments, datum);
    return first
      ? {
          ...resolvedPassage({
            place: block ?? annotationAt(first.node, () => datum),
            segments,
            whole: Boolean(block),
          }),
          datumElement: datum,
        }
      : {
          ...resolvedElement({ element: datum }),
          datumElement: datum,
          status: "fallback",
        };
  }

  if (anchor.part) {
    const section = elementOf(anchor);
    // A missing declaration or provider detaches instead of silently widening a visual
    // part coordinate to the containing widget.
    if (!section || settledAway(readAtom, section)) return null;
    const found = visualPart(section, anchor.part);
    if (found)
      return resolvedElement({
        element: found.element,
        place: section,
        surface: found.surface,
        label: found.label,
      });
    // A declared part the visual draws only in another state stands in for the whole
    // visual, as a lazy datum does, until travel reveals it or the visual draws it. It
    // keeps the name its visual gives it there, or else the one the comment was made
    // with.
    return admitsVisualPart(section, anchor.part) && drawsAbsentParts(section)
      ? {
          ...resolvedElement({
            element: section,
            surface: wholeVisualSurface(section),
            label: visualPartLabel(section, anchor.part) ?? anchor.shown?.label ?? null,
          }),
          status: "fallback",
        }
      : null;
  }

  if (!anchor.quote) {
    const section = elementOf(anchor);
    if (!section || settledAway(readAtom, section)) return null;
    const target = resolvedElement({
      element: section,
      surface: wholeVisualSurface(section),
    });
    // A named part describes a control, region or picture, not a durable id. Without
    // captured words, only its owner is known. A later revision leaving one control
    // never promotes an earlier ambiguous gesture into an exact one.
    return anchor.name ? { ...target, status: "fallback" } : target;
  }

  const section = elementOf(anchor);
  // An element the page doesn't hold, as one a revision dropped, leaves its words
  // nowhere to be looked for.
  if (anchor.element && !section) return null;
  const segments = anchor.passages
    ? standingPassages(anchor.passages, pass)
    : findQuote(pageText(), anchor.quote, anchor, section);
  const [first] = segments;
  // Words the page doesn't show once, and no context picks a copy of, stand on their
  // element, as a dropped part stands on its visual, until they stand there once
  // again: a revision rewrote them, or the agent quoted words the page draws twice or
  // not at all. A quote with no element has nowhere to stand.
  if (!first)
    return section && !settledAway(readAtom, section)
      ? (quoteInData(anchor.quote, anchor, section, pass) ?? {
          ...resolvedElement({
            element: section,
            surface: wholeVisualSurface(section),
          }),
          status: "fallback",
        })
      : null;
  // An exact named-control quote identifies its actual readable face, so both the
  // editor and sent thread clear that face. Ordinary prose still clears its block.
  const face = anchor.name && closestAcross(first.node, WORKS);
  const controlFace =
    face && segments.every(({ node }) => closestAcross(node, WORKS) === face);
  return resolvedPassage({
    place: controlFace ? face : annotationAt(first.node),
    segments,
  });
}

const pageElement = (id: string) => targetElement(resolveAnchor({ element: id }));

// What a fragment names (base/anchor-coordinate.js, `fragmentKey`): the element whose id it
// spells, as `named` finds one, which by default reads the id as the anchor `{element}`
// is, so content a revision settled away names nothing. Failing that, a widget and a
// key, whose `place` is the element the widget draws for the key (`addressedElement`),
// and null until it draws one. A fresh load's arrival, a followed link, Back and
// Forward, and a reply's reference all read their destination through this.
export function fragmentAddress(
  fragment: string | null | undefined,
  { named = pageElement }: { named?: (id: string) => Element | null } = {},
): { id: string; element: Element; key: string | null; place: Element | null } | null {
  if (!fragment) return null;
  const id = fragmentId(fragment);
  const whole = named(id);
  if (whole) return { id, element: whole, key: null, place: whole };
  const keyed = fragmentKey(fragment);
  const element = keyed && named(keyed.id);
  if (!keyed || !element) return null;
  return {
    id: keyed.id,
    element,
    key: keyed.key,
    place: addressedElement(element, keyed.key),
  };
}

/** Whether the page shows the place a fragment names. A widget's key names no shown place
 *  until the widget draws its part and shows it: a file view keeps an unselected file's
 *  node hidden until found, so a node existing is not the widget having drawn it. */
export const fragmentShown = (address: ReturnType<typeof fragmentAddress>) =>
  Boolean(
    address?.place &&
    showsContents(address.place) &&
    !address.place.matches("details:not([open])"),
  );

/** Shows the place a fragment names, asking its widget for a key's part, and answers what
 *  to wait for, or null for nothing. Moves no scroller. */
export function revealFragment(
  fragment: string,
  mayReveal: () => boolean,
): Promise<unknown> | null {
  const named = fragmentAddress(fragment);
  if (!named || fragmentShown(named)) return null;
  const { id, element, key } = named;
  return key === null
    ? reveal(element, mayReveal).ready
    : revealAddressed(element, { id, scope: PAGE_OUTPUT_SCOPE }, key, mayReveal);
}

// The page element a fragment names: for a widget's key, the part the widget has drawn
// for it, else the widget itself, so a reader that needs only an element lands on the
// widget.
export function fragmentTarget(fragment: string | null | undefined) {
  const address = fragmentAddress(fragment);
  return address ? (address.place ?? address.element) : null;
}

// The element an address a package module holds names (`/runtime/leaf.js`, `elementById`):
// an id, or a widget's id and key, spelled as a fragment (`#…`, encoded as a URL holds
// it) or bare, as `fragmentTarget` reads it. Each id is looked up as `from` gives it
// (references.js, `authoredElement`), in `from`'s own message first and then the page,
// so a copy of a page id that Leaf draws in a reply never answers for the page's own.
// An id neither holds names what the whole document holds, as a fragment's arrival
// reads it: a widget in a reply Leaf draws, which every count of a region's
// questions places where the reply stands (records/work/place.js). Content a
// revision settled away names nothing, as for a fragment.
function elementNamedBy(
  away: (element: Element) => boolean,
  address: string | null | undefined,
  from: Node | null,
) {
  if (!address) return null;
  // A bare address is read as the fragment that spells it, each `%` kept.
  const fragment = address.startsWith("#")
    ? address
    : `#${address.replaceAll("%", "%25")}`;
  const named = (id: string) => {
    const element = authoredElement(id, from ?? pageDocument()) ?? elementById(id);
    return element && !away(element) ? element : null;
  };
  const found = fragmentAddress(fragment, { named });
  return found ? (found.place ?? found.element) : null;
}
// The element an address names on the page as it stands, read through `get`, which
// follows what settled away of each element it finds; a reading made once passes
// `readAtom`. A reader that follows what holds an id reads the page's Source
// (state/widget-output.js, `sourceNodeById`).
export const elementNamed = (
  get: AtomRead,
  address: string | null | undefined,
  from: Node | null = null,
) => elementNamedBy((element) => settledAway(get, element), address, from);
