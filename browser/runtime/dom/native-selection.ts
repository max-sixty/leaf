/* Native selection endpoints and the provenance of programmatic writes. Passage
 * capture and control activation share one composed range (`pageRange`). Code that holds
 * the user's selection across a change to the page, or hands it back later, reads it
 * where the page draws it (`drawnEnds`). None reads Chromium's retargeted light-DOM
 * endpoints as the selected words. */
import { declaredRoot } from "./shadow.js";
import { focused } from "./focus.js";
import { invalidate, invalidation, type AtomRead } from "../base/state-atom.js";
import { Atom } from "/vendor/effect-ui.js";
import {
  composedParentNode,
  holdingElement,
  isElement,
  isText,
  renderedUnder,
} from "../shared/shadow-tree.js";
import { isShadowRoot } from "../shared/shadow-host.js";

export function composedRanges(
  selection: Selection,
  shadowRoots: ShadowRoot[],
): AbstractRange[] {
  if (!("getComposedRanges" in selection)) {
    const held = [selection, ...shadowRoots.map((root) => root.getSelection?.())];
    const range = held
      .findLast((own) => own?.rangeCount)
      ?.getRangeAt(0)
      .cloneRange();
    const host = range?.collapsed && edgeAt(range.endContainer, range.endOffset, false);
    if (host) range.setEndAfter(host);
    return range ? [range] : [];
  }
  return platformRanges(selection, shadowRoots).map(withinNodes);
}
function platformRanges(selection: Selection, shadowRoots: ShadowRoot[]) {
  try {
    return selection.getComposedRanges({ shadowRoots });
  } catch {
    const ranges: StaticRange[] = Reflect.apply(
      selection.getComposedRanges,
      selection,
      shadowRoots,
    );
    return ranges;
  }
}
// WebKit puts the caret of a focused field that is removed in the field's parent, and
// leaves it past the parent's end once the rest is removed too, where a Range throws.
const withinNodes = (range: StaticRange) =>
  new StaticRange({
    startContainer: range.startContainer,
    startOffset: Math.min(range.startOffset, nodeLength(range.startContainer)),
    endContainer: range.endContainer,
    endOffset: Math.min(range.endOffset, nodeLength(range.endContainer)),
  });
/** Whether `selection` holds anything, a caret included. WebKit counts no range in one that
 *  runs from the page into a shadow tree, or out of one (`rangeCount`). */
export const holdsRange = (selection: Selection | null): selection is Selection =>
  selection !== null && selection.type !== "None";
export const nodeLength = (node: Node) =>
  node instanceof CharacterData ? node.length : node.childNodes.length;

// The range the user actually drew. Chrome keeps the legacy Range in the light DOM: a
// drag wholly inside a widget's shadow tree comes back with `commonAncestorContainer` at
// BODY and its ends clamped to the host, so `sel.toString()` says the right words while
// every node the capture would index says the wrong place. That is the one failure mode
// worth naming twice — not a refusal, which the fence rule turns into a message to the
// author, but a quote anchored somewhere the user never pointed.
//
// `getComposedRanges` is the only thing that answers truthfully, and it answers only
// for the roots it is handed, which is why the declaration (`shadow`) and not a
// sweep decides what is passed. An end in any other root moves out to its host's edge,
// past the host where the selection ends, as the page's reading reads that host by its
// light children: a drag from prose into a typeset formula (readings/formulas.js) takes the
// whole formula. Firefox's legacy Range is wrong there: a drag across a formula came
// back holding only the words after it. A caret in such a root moves out as a range
// round its host, so it is collapsed again (`isCaret`): as a range it read as words the
// user had selected, and a click on a formula in a label opened a comment rather than
// pressing the label.
//
// A Range holds both its ends in one tree, so the one root handed over is a declared
// root both of the selection's ends stand in, which the platform names by the host it
// moves them out to when handed none (`declaredRootAt`). So the capture, which runs on
// every key, wheel step and press, costs at most two answers from the platform however
// many stages the page holds. Where the ends stand in two trees, as a drag from the
// page's prose into a `shadow` widget's words leaves them, the end in the widget's root
// moves out to its host's edge, and the range takes in the whole widget, as it does a
// whole formula. The legacy Range holds only one side of such a selection, or nothing.
export function pageRange(sel: Selection) {
  const [outer] = composedRanges(sel, []);
  if (!outer) throw new Error("pageRange reads a selection that holds a range");
  const root = declaredRootAt(outer.startContainer, outer.startOffset, false);
  const [ends = outer] =
    root && root === declaredRootAt(outer.endContainer, outer.endOffset, true)
      ? composedRanges(sel, [root])
      : [];
  const range = document.createRange();
  range.setStart(ends.startContainer, ends.startOffset);
  range.setEnd(ends.endContainer, ends.endOffset);
  // Words selected in a native field are the field's own, and Chromium reports them as a
  // range round the field: Tab into one selects all it holds.
  if (isCaret(sel, outer) || soleElement(ends)?.matches("input, textarea"))
    range.collapse(true);
  return range;
}

// The element a boundary point stands against, which is where the platform leaves a
// selection's end in a root it was not handed: a start just before the root's host, and
// an end just after it.
const edgeAt = (node: Node, offset: number, end: boolean) => {
  const edge = isText(node) ? null : node.childNodes[end ? offset - 1 : offset];
  return isElement(edge) ? edge : null;
};
// The declared root the platform moved such a point out of, or null.
const declaredRootAt = (node: Node, offset: number, end: boolean) => {
  const host = edgeAt(node, offset, end);
  return host && declaredRoot(host);
};
// Whether the selection is a caret, read from `range`, a composed range of it. A caret
// in a shadow root the platform was not handed comes back as a range round the root's
// host, so a caret reads as a range that is collapsed or that runs from just before one
// element to just after it. The platform's type alone can't say it: Firefox also reports
// "Caret" for a drag that runs from the page into a shadow tree, or over one.
function isCaret(selection: Selection, range: AbstractRange) {
  return selection.type === "Caret" && (range.collapsed || soleElement(range) !== null);
}
// The element `range` runs from just before to just after, or null.
function soleElement(range: AbstractRange) {
  const element = edgeAt(range.startContainer, range.startOffset, false);
  return element === edgeAt(range.endContainer, range.endOffset, true) ? element : null;
}

// Where the user's caret stands, or null with no selection. The caret is the
// selection's moving end, wherever a click, caret browsing or Shift and an arrow put it
// (`selectionBackward` says which end that is). The answer is its boundary point,
// `node` and `offset`, the element holding it, `element`, and the letter it stands
// before, `letter`. That element is the text's parent, a shadow root's host, or, for a
// point between an element's children, that element. The letter is the first one after
// the point in its text that draws (`UNDRAWN`), or the last one at the text's end, and
// null at a point between elements; a reader that keeps the caret in place, or asks
// whether the user sees it, reads that letter. Each reader of the caret decides for
// itself whether the caret counts where it stands, as inside what focus is on, in a
// thread or on screen. A reader of the selected words asks `pageRange` instead.
//
// The point is where the page draws the caret (`drawnRange`), so a caret in an age's
// words stands in the age's own text in every engine, where the selection's own
// `focusNode` names a node beside the age in Chromium. A caret inside a closed root
// stays at its host's edge, so its element is the host's container.
export function userCaret(): {
  node: Node;
  offset: number;
  element: Element | null;
  letter: Range | null;
} | null {
  const sel = getSelection();
  const range = holdsRange(sel) ? drawnRange(sel) : null;
  if (!sel || !range) return null;
  const forward = !selectionBackward(sel);
  const node = forward ? range.endContainer : range.startContainer;
  const offset = forward ? range.endOffset : range.startOffset;
  return {
    node,
    offset,
    element: holdingElement(node),
    letter: letterAt(node, offset),
  };
}
// The selection's ends where the page draws them, however deep in open shadow trees, as
// one composed range, or null. The platform names an end inside a shadow tree only once
// it is handed that tree's root (`getComposedRanges`). Otherwise it moves the start out
// before the host holding it and the end past that host, so a caret there comes back as
// a range round the host. So each host found at either end has its root handed over in
// turn, once for each level of nesting, and an end that stays at the edge once the
// host's root is handed over stands beside the host, not in it. Every open root counts,
// declared or not, since this asks where the selection is drawn, as a pointer's composed
// path does. A closed root can't be handed over, so a caret inside one comes back as a
// range round its host.
function drawnRange(sel: Selection) {
  const shadowRoots = new Set<ShadowRoot>();
  for (;;) {
    const [range] = composedRanges(sel, [...shadowRoots]);
    if (!range) return null;
    const roots = [
      edgeAt(range.startContainer, range.startOffset, false)?.shadowRoot,
      edgeAt(range.endContainer, range.endOffset, true)?.shadowRoot,
    ].filter((root): root is ShadowRoot => !!root && !shadowRoots.has(root));
    if (!roots.length) return range;
    for (const root of roots) shadowRoots.add(root);
  }
}
/** Whether the user has words selected in `node`, from it or into it, so they are reading
 *  there. A caret selects none, and a selection that only runs over `node`, as Select all
 *  makes, says nothing of where they are. */
export function selectsIn(node: Node | null) {
  const selection = getSelection();
  const range = node && holdsRange(selection) ? drawnRange(selection) : null;
  if (!node || !selection || !range || isCaret(selection, range)) return false;
  return (
    !range.collapsed &&
    (renderedUnder(range.startContainer, node) ||
      renderedUnder(range.endContainer, node))
  );
}
/** The words selected inside one shadow tree whose ends `pageRange` moves out to the
 *  host's edges, such as a term of a typeset formula, or "" where the selection holds all
 *  the tree's words or stands anywhere else. */
export function wordsInTree(sel: Selection) {
  const range = drawnRange(sel);
  const root = range?.startContainer.getRootNode();
  if (
    !range ||
    !isShadowRoot(root) ||
    root !== range.endContainer.getRootNode() ||
    declaredRoot(root.host)
  )
    return "";
  const words = document.createRange();
  words.setStart(range.startContainer, range.startOffset);
  words.setEnd(range.endContainer, range.endOffset);
  const some = words.toString().trim();
  return some === root.textContent.trim() ? "" : some;
}
// The selection's anchor and focus where the page draws them (`drawnRange`), or null,
// for code that holds the user's selection across a change to the page or hands it back
// later. Chromium's own anchor and focus name an end inside an open shadow tree by a
// point beside the outermost host, so putting them back leaves a caret beside the host
// rather than the selected words. A caret inside a closed shadow tree is put back as a
// caret before its host (`closedCaret`). On macOS, Chromium and WebKit report no
// direction for a mouse's selection inside a shadow tree and put both of their own ends
// at one point there, so such a selection is put back forward.
export function drawnEnds(selection: Selection) {
  const range = holdsRange(selection) ? drawnRange(selection) : null;
  return range && directedEnds(selection, range);
}
// `range`'s ends as the selection's anchor and focus.
function directedEnds(
  selection: Selection,
  range: AbstractRange,
): [anchor: SelectionEnd, focus: SelectionEnd] {
  const start: SelectionEnd = [range.startContainer, range.startOffset];
  if (closedCaret(selection, range)) return [start, start];
  const end: SelectionEnd = [range.endContainer, range.endOffset];
  return selectionBackward(selection) ? [end, start] : [start, end];
}
// Whether the selection is a caret inside a closed shadow tree. `drawnRange` hands over
// every open root, so a caret it still reads as a range stands in a closed one.
const closedCaret = (selection: Selection, range: AbstractRange) =>
  !range.collapsed && isCaret(selection, range);
// Characters that draw nothing, so a letter made of one has no box to measure or keep:
// the zero-width space, the joiners, the word joiner and the zero-width no-break space
// that leads an age's words (age.js).
const UNDRAWN = /[\u200b-\u200d\u2060\ufeff]/;
function letterAt(node: Node, offset: number) {
  if (!isText(node) || !node.length) return null;
  let from = Math.min(offset, node.length - 1);
  while (from < node.length - 1 && UNDRAWN.test(node.data.charAt(from))) from += 1;
  const letter = document.createRange();
  letter.setStart(node, from);
  letter.setEnd(node, from + 1);
  return letter;
}

// The page's selection is the browser's, so a reading asks the browser each time, and a
// reading through `get` follows `selectionAtom`, which moves at each `selectionchange`.
// The browser fires it a task after the change, and hands over the keys pressed while
// the page was busy first, so those would run what the old selection offered. So the
// atom moves too at a key that finds other ends than the last move did, held weakly so
// that words a version removed aren't kept, and as the changes Leaf knows of happen:
// Leaf's own writes (`selectEnds`, `clearSelection`), as Restore selection and putting
// the comment box away make, and each focus move, which takes the selection into the box
// focus lands in (focus.ts, `focused`, the one reader of where the user is).
const selectionChanges = Atom.make((get) => {
  const ends = () => {
    const held = getSelection();
    return held ? selectionEnds(held) : [];
  };
  const weakly = (now: ReturnType<typeof ends>) =>
    now.map((end) => (end instanceof Node ? new WeakRef(end) : end));
  let moves = 0;
  let last = weakly(ends());
  const moved = ({ type }: Event) => {
    const now = ends();
    const stands = (end: (typeof now)[number], i: number) => {
      const was = last[i];
      return end === (was instanceof WeakRef ? was.deref() : was);
    };
    if (type === "keydown" && now.every(stands)) return;
    last = weakly(now);
    Atom.batch(() => get.setSelf(++moves));
  };
  document.addEventListener("selectionchange", moved);
  document.addEventListener("keydown", moved, { capture: true });
  get.addFinalizer(() => {
    document.removeEventListener("selectionchange", moved);
    document.removeEventListener("keydown", moved, { capture: true });
  });
  return moves;
});
const written = invalidation();
export const selectionAtom = Atom.make((get) => [
  get(selectionChanges),
  get(written),
  focused(get),
]);
// Whether the page holds a selection that selects nothing, a caret.
export const selectionCollapsed = (get: AtomRead) => {
  get(selectionAtom);
  return Boolean(getSelection()?.isCollapsed);
};

// Whether `holdSelection` found no selection earlier in the script running now
// (`holdSelection` says why it keeps this).
let unselected = false;

// Native page selections share one endpoint writer, including their provenance.
// Native selectionchange arrives asynchronously, so its endpoints say whether it is
// still the programmatic write or a later user adjustment (including touch handles).
let writtenSelection: ReturnType<typeof selectionEnds> | null = null;
let writtenBackward = false;
// Each end is a boundary point, `[node, offset]`.
export type SelectionEnd = [node: Node, offset: number];
// Its ends may stand in different trees, as a passage's run from the page into a
// shadow stage, which the selection holds as one composed range and the platform orders
// (`direction`), where comparing them as two ranges' bounds throws.
export function selectEnds(anchor: SelectionEnd, focus: SelectionEnd) {
  const selection = getSelection();
  if (!selection) return;
  selection.setBaseAndExtent(...anchor, ...focus);
  unselected = false;
  writtenBackward = selection.direction === "backward";
  writtenSelection = selectionEnds(selection);
  invalidate(written);
}
// Take `selection`'s words off, as Leaf's own write, which a reading follows at once.
export function clearSelection(selection: Selection | null) {
  if (!selection) return;
  selection.removeAllRanges();
  invalidate(written);
}
// The selection's ends as the platform holds them and as the composed range reads them,
// so two selections compare equal only where they hold the same words.
export const selectionEnds = (selection: Selection) => {
  const range = holdsRange(selection) ? pageRange(selection) : null;
  return [
    selection.anchorNode,
    selection.anchorOffset,
    selection.focusNode,
    selection.focusOffset,
    range?.startContainer,
    range?.startOffset,
    range?.endContainer,
    range?.endOffset,
  ];
};

// The page selection where moving `placed` would reset it, and what puts it back.
// Moving a node resets any live range with an end inside it, `moveBefore` included,
// as the DOM's move algorithm runs the live range pre-remove steps, and Chromium also
// drops a selection inside the shadow tree of a host it moves. So a selection with an
// end inside one of the nodes about to move, or inside an open shadow tree whose host
// one of them holds, is read where the page draws it before they move, and its ends go
// back through `selectEnds` once both stand again. A node placed inside a shadow stage
// can hold an end, as a light-DOM node can. A caret inside a closed shadow tree, as in
// `leaf-text`, is left to its element, which keeps it through `connectedMoveCallback`
// (`closedCaret`). Words selected inside such a tree are read as a range round its host,
// so a move that shifts the host among its siblings puts back stale offsets.
// Only a connected node can hold an end.
//
// Where the page holds no selection, Chromium recalculates style and lays the page out
// for any read of it (`type`, its ends, `getComposedRanges`). As a page starts,
// its widgets paint in one run of script, and each first paint places the author's
// children, which already stand in the document, so a read at every placement would
// lay the page out once per widget. A read that finds no selection therefore answers
// until a microtask it queues runs, after the rest of the script running now and the
// microtasks already queued. Only script runs in that span, so only script can make a
// selection there. The user's input, and the selection its default action makes, come
// between runs of script. Leaf's own write (`selectEnds`) clears the answer, and a
// selection another call makes in the span, as `addRange` or focusing an editable box
// does, is not held.
export function holdSelection(placed: Iterable<Node>): (() => void) | null {
  const moving = new Set([...placed].filter((node) => node.isConnected));
  if (!moving.size || unselected) return null;
  const selection = getSelection();
  if (!holdsRange(selection)) {
    unselected = true;
    queueMicrotask(() => (unselected = false));
    return null;
  }
  const range = drawnRange(selection);
  if (!range || closedCaret(selection, range)) return null;
  const { startContainer, startOffset, endContainer, endOffset } = range;
  const inside = (node: Node) => {
    for (let at: Node | null = node; at; at = composedParentNode(at))
      if (moving.has(at)) return true;
    return false;
  };
  if (!inside(startContainer) && !inside(endContainer)) return null;
  // Which end is the anchor is read only now, since reading the direction lays out the
  // page in Chromium.
  const [anchor, focus] = directedEnds(selection, range);
  const stands = ([node, offset]: SelectionEnd) =>
    node.isConnected && offset <= nodeLength(node);
  return () => {
    const now = holdsRange(selection) ? drawnRange(selection) : null;
    const kept =
      now?.startContainer === startContainer &&
      now.startOffset === startOffset &&
      now.endContainer === endContainer &&
      now.endOffset === endOffset;
    if (kept || !stands(anchor) || !stands(focus)) return;
    selectEnds(anchor, focus);
  };
}

export function programmaticSelection(selection: Selection | null) {
  if (!selection) {
    writtenSelection = null;
    return false;
  }
  const written = writtenSelection;
  if (!written) return false;
  if (selectionEnds(selection).every((end, i) => end === written[i])) return true;
  writtenSelection = null;
  return false;
}

// Whether the selection's moving end is its start. Where the platform reports a
// direction, as every engine does for a selection the keyboard or setBaseAndExtent
// made, the direction answers, since the legacy anchor can stand at the wrong end: a
// selection from inside an age to the words after it can report its anchor at the far
// end, in Chromium and Firefox alike. Where the platform reports "none", as Chromium and WebKit
// do on macOS for every selection a mouse makes, the anchor's place against the
// composed range's start answers, and an anchor in another tree than the range keeps
// the direction Leaf's own write recorded.
export function selectionBackward(
  selection: Selection,
  range: Range = pageRange(selection),
) {
  const direction = selection.direction ?? "none";
  if (direction !== "none") return direction === "backward";
  const anchor = selection.anchorNode;
  if (!anchor || range.collapsed) return false;
  if (anchor.getRootNode() !== range.commonAncestorContainer.getRootNode())
    return programmaticSelection(selection) && writtenBackward;
  const probe = document.createRange();
  probe.setStart(anchor, selection.anchorOffset);
  return probe.compareBoundaryPoints(Range.START_TO_START, range) > 0;
}
