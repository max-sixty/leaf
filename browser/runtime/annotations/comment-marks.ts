/* The marks a comment makes on the page: the highlight over the words a thread is
 * about, the draft's over the words the comment box is about, the wash over the words
 * of the thread the pointer is on and of the thread the user is in, the contour an
 * element wears for a moment, and the hand over marked words a press opens a thread
 * from, which a plain press there opens (`commentMarksLayer`).
 *
 * What is marked is two readings: where placement stands each thread and whether the
 * annotations are hidden (`threadMarksAtom`), and where it stands the comment box's
 * anchor, with the comment box's target (`draftMarksAtom`), all through `get`
 * (records/thread/anchor-placement.js, `placedThread`, `pendingPlacement`), so a thread
 * placed again repaints as it is placed, with no pass of the document behind it, and a
 * draft that moves reads no thread. Where the pointer rests and where the user is are a
 * second reading (`Pointing`), read in the frame an input asks for. The marks are the
 * page's words, which no node the chrome draws holds, so one host service, which the
 * application provides on every page, paints both on the highlight registry and the
 * page's elements, writing only what changes, and hears the pointer.
 *
 * The pointer finds a thread only where the page draws the thread's mark: on a
 * passage's inked words. A thread on an element draws nothing on the element at rest,
 * so the element takes no hand, preview or press for it. Its margin entry names and
 * opens the thread, and traces the element while pointed at (margin-projection.js,
 * `trace`). The user asked for a smaller target than an element's box.
 * Rejected: an element's mark found anywhere inside the element, which previewed a
 * section's thread wherever the pointer rested in the section's band, as wide as the
 * window, where nothing was drawn to show the thread, and opened the thread at a press
 * on any of the section's words.
 *
 * A comment's marks on words are the annotation layer's, so hiding the layer (`g H`)
 * takes the durable highlight out of the registry, and the words wear whatever the page
 * and the highlights under them give them. Restyling them instead fails in Firefox and
 * WebKit, which read a highlight's `color: currentColor` as the element's color and
 * paint it over a text document's syntax colors. The marks of a gesture (hover, the
 * thread the user is in, the draft) paint either way.
 */

import {
  Atom,
  AtomRegistry,
  Effect,
  Equal,
  Layer,
  Scheduler,
  Stream,
} from "/vendor/effect.js";
import { syncScheduler } from "../base/effect-runtime.js";
import { darkPreference, otherGround } from "../base/color-scheme.js";
import { ringBox } from "../dom/focus-box.js";
import {
  focused,
  documentHoldsKeysAtom,
  onLocationChange,
  shownFocusAtom,
  visibleFocus,
} from "../dom/focus.js";
import { onPress } from "../dom/press.js";
import { markedParts, overCharacter, readMarkRoom } from "../dom/geometry.js";
import { isFormula, overFormula } from "../shared/formulas.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { syncAttrMap, trackSingleAttr } from "../shared/dom-diff.js";
import {
  readingOrder,
  readingPlace,
  targetElement,
  targetParts,
  targetSegments,
  targetSurface,
} from "../readings/resolved-target.js";
import { resolveAnchor } from "../readings/anchor-resolution.js";
import { drawnByHost } from "../readings/passage-geometry.js";
import {
  elementFromPointAcross,
  followDrawn,
  followId,
  pageWords,
  readingParent,
  textNodesUnder,
} from "../readings/passages.js";
import { CONTROLS } from "../dom/control-selectors.js";
import { pendingPlacement, placedThread } from "../records/thread/anchor-placement.js";
import { THREAD_ROW } from "../records/thread/selectors.js";
import {
  threadCollectionAtom,
  threadNamed,
  threadStateAtom,
} from "../records/thread/state.js";
import { pointedWords } from "./previews.js";
import { shadowHost } from "../shared/shadow-host.js";
import {
  closestAcross,
  holdingElement,
  renderedOrdering,
} from "../shared/shadow-tree.js";
import { annotationsHiddenAtom } from "./annotation-layer.js";
import { pageSourceDrawn } from "../state/page-source.js";
import { hasUnread } from "../state/thread/model.js";
import { afterScript } from "../base/rendering.js";
import {
  type AtomRead,
  invalidate,
  invalidation,
  readAtom,
} from "../base/state-atom.js";
import { LAYOUT } from "../shared/widget-events.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { eventSource, pointerAt, pressIsKeyboardActivation } from "../base/pointer.js";
import { currentLocationThreadId } from "../records/thread/focus.js";
import { ThreadActions } from "../records/thread/actions.js";
import { aimableAt } from "../dom/widget-elements.js";
import { boxDraftOnPage, CommentBox } from "./composing/box.js";
import { inkStands } from "./composing/drawing-ink.js";
import { standingReactions } from "./margin-reactions.js";
import { Margin } from "./overlay.js";
import { clicksPage } from "./composing/page-selection.js";
import { isDesignModeActive, designTarget } from "./design-mode.js";
import { registered } from "../lib/effect-helpers.js";
import type { Segment } from "../readings/passages.js";

// The highlights a comment's marked words paint in, and the draft's.
export const MARK = "lf-mark";
export const PENDING = "lf-pending";
const LIT = "lf-mark-lit";
type MarkName = typeof MARK | typeof PENDING | typeof LIT;

// ---------- What is marked ----------

type Passage = Readonly<{
  id: string;
  // The live ranges placement keeps of the passage, the one record of where it is,
  // which a placement that moves nothing keeps, and its segments.
  ranges: readonly Range[];
  segments: readonly Segment[];
}> &
  Marked;
/** What wears a passage's mark: the ranges of its words, in the highlights, and the
 *  formulas that draw the rest, themselves (shared/formulas.ts). */
type Marked = Readonly<{ words: readonly Range[]; formulas: readonly Element[] }>;
const formulaOf = (segment: Segment) => {
  const host = drawnByHost(segment);
  return host?.parentElement && isFormula(host.parentElement) ? host : null;
};
const markedOf = (ranges: readonly Range[], segments: readonly Segment[]): Marked => {
  const formulas = segments.map(formulaOf);
  return {
    words: ranges.filter((_, at) => !formulas[at]),
    formulas: [...new Set(formulas.filter((host) => host !== null))],
  };
};
/** What the page marks of its threads: each unresolved thread's passage, by thread in
 *  reading order (readings/resolved-target.js, `readingOrder`), in which a mark's
 *  preview lists them; the element parts each thread on an element stands on, which
 *  wear a contour only for a moment (the pointer on its row in Threads, the user in
 *  it); the surface each such element draws its contour on; and whether the annotations
 *  are hidden. */
type ThreadMarks = Readonly<{
  passages: ReadonlyMap<string, Passage>;
  parts: ReadonlyMap<string, readonly Element[]>;
  surfaces: ReadonlyMap<Element, Element>;
  hidden: boolean;
}>;
/** What the page marks besides: the comment box's draft, as words or as an element,
 *  unless it draws; the comment box's target; and the surfaces they draw contours on.
 *  It is a reading of its own, so a draft that moves, as a selection does at each step,
 *  reads no thread. */
type DraftMarks = Readonly<{
  pending: (Marked & Readonly<{ parts: readonly Element[] }>) | null;
  action: readonly Element[];
  surfaces: ReadonlyMap<Element, Element>;
}>;
type MarkReading = Readonly<{ threads: ThreadMarks; draft: DraftMarks }>;

// The parts an element target shows. One that shows none now, as one on a tab not
// chosen, shows them once what hides it changes. A widget says its layout changed before
// its new view has drawn, so the reading asks again as that script ends (`laidOut`). The
// walk tells each element holding a change it reads (`followDrawn`), so the reading
// follows every holder of the target too while it shows nothing.
const laidOut = invalidation();
const shownTargetParts = (
  get: AtomRead,
  resolved: Parameters<typeof targetParts>[0],
) => {
  const parts = targetParts(resolved);
  if (!parts.length) {
    get(laidOut);
    for (let at: Node | null = targetElement(resolved); at; at = readingParent(at))
      followDrawn(get, at);
  }
  return parts;
};

// Where `resolved` contours its element: on its surface, filed in `surfaces`.
const remember = (
  surfaces: Map<Element, Element>,
  resolved: Parameters<typeof targetElement>[0],
) => {
  const element = targetElement(resolved);
  const surface = targetSurface(resolved);
  if (element && surface) surfaces.set(element, surface);
};

const threadMarksAtom = Atom.make((get): ThreadMarks => {
  const surfaces = new Map<Element, Element>();
  // Each place read once for the sort, and each node's climb once in it.
  const order = renderedOrdering();
  const inOrder = get(threadCollectionAtom)
    .threads.flatMap((thread) => {
      const placement = placedThread(get, thread.id);
      return placement ? [{ thread, placement, place: readingPlace(placement) }] : [];
    })
    .sort((left, right) => readingOrder(left.place, right.place, order));
  const passages = new Map<string, Passage>();
  const parts = new Map<string, readonly Element[]>();
  for (const { thread, placement } of inOrder) {
    if (placement.status === "outdated" || thread.resolved) continue;
    if (targetElement(placement)) {
      remember(surfaces, placement);
      if (!inkStands(get, thread))
        parts.set(thread.id, shownTargetParts(get, placement));
    } else if (!inkStands(get, thread) && placement.kind === "passage") {
      const segments = targetSegments(placement);
      const ranges = placement.ranges ?? [];
      passages.set(thread.id, {
        id: thread.id,
        ranges,
        segments,
        ...markedOf(ranges, segments),
      });
    }
  }
  return Object.freeze({
    passages,
    parts,
    surfaces,
    hidden: get(annotationsHiddenAtom),
  });
});

const draftMarksAtom = Atom.make((get): DraftMarks => {
  const surfaces = new Map<Element, Element>();
  // The draft's marks: its passage's words, or the element it stands on, while it has
  // an anchor, unless the draft draws or its anchor stands on an outdated datum. The
  // draft says whether it stands, and placement where: placement reads it in a pass of
  // its own, so a draft the box let go of still has its last placement for a moment.
  const draft = boxDraftOnPage(get);
  const resolved = draft?.anchor ? pendingPlacement(get) : null;
  if (resolved) remember(surfaces, resolved);
  const drafted =
    Boolean(resolved && resolved.status !== "outdated") && !draft?.drawing;
  const pending =
    drafted && resolved
      ? {
          ...markedOf(
            resolved.kind === "passage" ? (resolved.ranges ?? []) : [],
            targetSegments(resolved),
          ),
          parts: targetElement(resolved) ? shownTargetParts(get, resolved) : [],
        }
      : null;
  // The target `e`'s reactions stand on: an element it names, which takes a press.
  const active = get(standingReactions)?.anchor;
  if (active?.element) followId(get, active.element);
  const action = active && !active.quote ? resolveAnchor(active) : null;
  if (action) remember(surfaces, action);
  return Object.freeze({
    pending,
    action: targetElement(action) ? shownTargetParts(get, action) : [],
    surfaces,
  });
});

// Both readings, which the surface paints together once a task's writes are done.
const markReadingAtom = Atom.make((get): MarkReading => ({
  threads: get(threadMarksAtom),
  draft: get(draftMarksAtom),
}));

/** A thread's marks: its passage's ranges, or the element parts it stands on. */
const marksOf = (reading: ThreadMarks, id: string): readonly (Element | Range)[] =>
  reading.passages.get(id)?.ranges ?? reading.parts.get(id) ?? [];
/** The same, read through `get`, which follows the marks only for a thread. */
export const marksFor = (get: AtomRead, id: string | null) =>
  id === null ? [] : marksOf(get(threadMarksAtom), id);

// ---------- Where the pointer finds a mark ----------

type Piece = { id: string; where: Range; start: number; end: number };
type Hit = { id: string; where: Range; alike: readonly Piece[] };
// Where the hit test finds each passage's mark: for each text node a passage's segments
// stand in, or the formula drawing it, the pieces they cover there, in reading order, and
// the shadow trees holding a passage's text, every level of them, which the caret lookup
// must look into to land inside them. Built once for each reading, as the hit test first
// asks: the atom is lazy, and kept while the page lives, so a pointer frame reads the one
// built.
type MarkIndex = {
  hidden: boolean;
  inText: Map<Node, Piece[]>;
  roots: ShadowRoot[];
};
const markIndexAtom = Atom.make((get): MarkIndex => {
  const reading = get(threadMarksAtom);
  const inText: MarkIndex["inText"] = new Map();
  const roots = new Set<ShadowRoot>();
  for (const { id, segments, ranges } of reading.passages.values())
    segments.forEach((segment, at) => {
      const where = ranges[at];
      if (!where || segment.end <= segment.start) return;
      const node = formulaOf(segment) ?? segment.node;
      const pieces = inText.get(node) ?? [];
      pieces.push({ id, where, start: segment.start, end: segment.end });
      inText.set(node, pieces);
      for (let root = segment.node.getRootNode(); root instanceof ShadowRoot;) {
        roots.add(root);
        root = shadowHost(root)?.getRootNode() ?? document;
      }
    });
  return { hidden: reading.hidden, inText, roots: [...roots] };
}).pipe(Atom.keepAlive);

/** Whether a tap on some word `element` draws opens nothing else, as a link or a thread,
 *  or `element` draws no word. */
export const wordsFree = (get: AtomRead, element: Element) => {
  const { hidden, inText } = get(markIndexAtom);
  const words = textNodesUnder(element, "says", null, "prose", { drawn: true }).filter(
    ({ node, start, end }) => node.data.slice(start, end).trim(),
  );
  return (
    !words.length ||
    words.some(({ node, start, end }) => {
      if (closestAcross(node.parentElement, CONTROLS)) return false;
      const pieces = (!hidden && inText.get(node)) || [];
      for (let at = start; at < end; at += 1)
        if (node.data[at]!.trim() && !pieces.some((p) => p.start <= at && at < p.end))
          return true;
      return false;
    })
  );
};

// Which thread's passage mark lies under a point, and the piece of it there: of those
// the point lies in, the one a press opens, which is the first in reading order with
// something `unread`, else the one after the thread the user is in, so a press
// repeated goes round them, else the first; and every thread marking the character under
// the point, in reading order, which the mark previews. The element under the point is the
// platform's hit test (`elementFromPointAcross`), so the chrome over the page's words
// holds no mark. A passage's piece is found by the character under the point: the caret
// lookup names a text node and an offset, one or two characters' boxes say whether the
// point is over the one before or after it, and that text node's pieces say which cover
// that character, so a point past the end of a line's words is on none of them. So a pointer
// move reads no mark's geometry, and what it reads besides grows only with the marks in
// that one text node (root AGENTS.md, "Responsiveness"), where the platform's own
// `highlightsFromPoint` walks every range a highlight holds (browser/browser-support.md,
// "Highlight hit testing"). With the annotation layer hidden there is no mark to be
// under: an unseen passage shows no hand and opens nothing.
function markHit(
  { hidden, inText, roots }: MarkIndex,
  unread: (id: string) => boolean,
  x: number,
  y: number,
  under: Element | null = elementFromPointAcross(x, y),
): Hit | null {
  if (hidden || !under || !pageWords(under) || !inText.size) return null;
  const hit = (alike: readonly Piece[]): Hit | null => {
    const here = currentLocationThreadId();
    const next = alike.findIndex(({ id }) => id === here) + 1;
    const opens = alike.find(({ id }) => unread(id)) ?? alike[next] ?? alike[0];
    return opens ? { id: opens.id, where: opens.where, alike } : null;
  };
  const drawn = inText.get(under);
  if (drawn) return overFormula(under, x, y) ? hit(drawn) : null;
  const caret = document.caretPositionFromPoint?.(x, y, { shadowRoots: roots });
  // Beside a display formula, the caret can name its host.
  if (!(caret?.offsetNode instanceof Text)) return null;
  const pieces = inText.get(caret.offsetNode);
  if (!pieces) return null;
  for (const at of [caret.offset, caret.offset - 1])
    if (at >= 0 && overCharacter(caret.offsetNode, at, x, y))
      return hit(pieces.filter(({ start, end }) => start <= at && at < end));
  return null;
}

// ---------- The surface ----------

/** Where the pointer rests: the thread it marks there, and whether it points from a
 *  handle, the thread's row in Threads or its margin entry, rather than its words; and
 *  the element whose hand a press on the mark takes there (`paintHand`). */
type Aim = Readonly<{
  hover: Readonly<{ id: string; handle: boolean }> | null;
  hand: Element | null;
}>;
const NO_AIM: Aim = { hover: null, hand: null };
/** The thread the user is in; the element whose focus the marks draw: one whose focus
 *  the page shows on its own box, among the page's words or on an element the marks
 *  stand on; and the thread the handle the keys are on opens, its row in Threads or
 *  its margin entry, other than the one the user is in (`rowThread`, `marginThread`). */
type Located = Readonly<{
  here: string | null;
  ring: Element | null;
  pointed: string | null;
}>;
/** Where the pointer rests and where the user is, as the last frame that asked read
 *  them, and which last turned to another thread (`pointedAt`). */
type Pointing = Readonly<{ aim: Aim; located: Located; latest: "aim" | "located" }>;
const NOWHERE: Pointing = {
  aim: NO_AIM,
  located: { here: null, ring: null, pointed: null },
  latest: "aim",
};

// The elements holding a comment's or the draft's words: the words' parent in their
// own tree at each end of each range (`holdingElement`).
const holding = (ranges: readonly Range[]) => [
  ...new Set(
    ranges
      .flatMap((range) => [range.startContainer, range.endContainer])
      .flatMap((node) => holdingElement(node) ?? []),
  ),
];
const passageRanges = (threads: ThreadMarks) =>
  [...threads.passages.values()].flatMap(({ words }) => words);
const sameElements = (left: readonly Element[], right: readonly Element[]) =>
  left.length === right.length && left.every((element, at) => element === right[at]);

// The thread pointed at, and whether from a handle, its row in Threads or its margin
// entry, rather than its words: by the input that last turned to another thread, the
// pointer (`Aim`) or the keys (`Located`), else by the other, so a parked pointer
// neither hides nor outlasts where the keys went.
const pointedAt = ({ aim: { hover }, located: { pointed }, latest }: Pointing) => {
  const byKeys = pointed === null ? null : { id: pointed, handle: true };
  return latest === "located" ? (byKeys ?? hover) : (hover ?? byKeys);
};

// Each element's moments, the states its contour is drawn in: the draft, an action,
// its thread pointed at from a handle (on the page an element's thread takes no
// pointer, header), the thread the user is in, and the focus the marks draw.
const moments = ({ threads, draft }: MarkReading, model: Pointing) => {
  const { here, ring } = model.located;
  const pointed = pointedAt(model);
  const states = new Map<Element, Set<string>>();
  const on = (elements: readonly Element[], state: string) => {
    for (const element of elements)
      states.set(element, new Set([...(states.get(element) ?? []), state]));
  };
  on(draft.pending?.parts ?? [], "pending");
  on(draft.action, "action");
  on(pointed?.handle ? (threads.parts.get(pointed.id) ?? []) : [], "hover");
  on(here === null ? [] : (threads.parts.get(here) ?? []), "here");
  on(ring ? [ring] : [], "focus");
  return states;
};

const HOVER_ROW = "lf-mark-hover";
const {
  markedWords: MARKED_WORDS,
  markedDrawing: MARKED_DRAWING,
  overMark: OVER_MARK,
  elementMark: ELEMENT_MARK,
  projectedMark: PROJECTED_MARK,
} = RUNTIME_PAINT_ATTRIBUTE;

// The thread whose row in Threads holds `under`, and the row Threads draws for the thread
// `id`, through which hover links a row and its passage both ways. Each asks the rows' own
// markup, so a pointer move costs the same however many threads Threads lists.
const rowThread = (under: Element | null) => {
  const key = closestAcross(under, THREAD_ROW)?.getAttribute("data-lf-key");
  return key ? (threadNamed(key, readAtom(threadStateAtom))?.id ?? null) : null;
};
const threadRow = (id: string) => {
  const key = threadNamed(id, readAtom(threadStateAtom))?.id;
  return key
    ? document.querySelector(`${THREAD_ROW}[data-lf-key="${CSS.escape(key)}"]`)
    : null;
};
/** The page's marks, as its highlights, paint and pointer have them. */
export const commentMarksLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const unread = (id: string) =>
      hasUnread(threadNamed(id, registry.get(threadStateAtom)));
    const margin = yield* Margin;
    const reading = () => registry.get(markReadingAtom);
    // The thread the row or the margin control holding an element opens.
    const handleThread = (under: Element | null) =>
      rowThread(under) ?? margin.marginThread(under);
    // The marks' highlights, under the syntax colors a token wears (-1) where a mark
    // only washes, and over them where it inks (lib/syntax-tokens.js).
    const highlights: Record<MarkName, Highlight> = {
      [MARK]: new Highlight(),
      [PENDING]: Object.assign(new Highlight(), { priority: 3 }),
      [LIT]: Object.assign(new Highlight(), { priority: -2 }),
    };
    for (const name of [PENDING, LIT] as const)
      CSS.highlights.set(name, highlights[name]);
    // Stands `ranges` in the highlight `name`, touching only those that come or go.
    const stand = (name: MarkName, ranges: Iterable<Range>) => {
      const next = new Set<AbstractRange>(ranges);
      for (const range of [...highlights[name]])
        if (!next.has(range)) highlights[name].delete(range);
      for (const range of next) highlights[name].add(range);
    };
    // The highlights' rules name the elements whose words they paint (marks.css), so
    // each such element carries MARKED_WORDS while it holds a comment's or the draft's
    // words, hidden or shown. A mark then takes its colors from its own element's
    // tokens and `color-scheme` in every engine, with or without highlight
    // inheritance (browser/browser-support.md, "Highlight style inheritance"). The
    // element is the words' parent in their own tree, the light parent of slotted
    // words, which is the one element whose rule paints them in Firefox, or the host
    // of a shadow tree holding them directly (`holdingElement`). Its ground is read again as
    // each revision is drawn, since one that keeps the element may recolor what it
    // stands on.
    const paintHolders = syncAttrMap(MARKED_WORDS);
    let grounds: ReadonlyMap<Element, string> = new Map();
    // The page's marks: its commented words, the draft's, and what holds them. Each
    // half is painted again only as its own reading changes, so a draft that moves, as
    // a selection does, touches no thread's words, and what holds the marks is written
    // again only where the draft's holders changed.
    let painted: MarkReading | null = null;
    let threadHolders: readonly Element[] = [];
    let threadFormulas: readonly Element[] = [];
    let draftFormulas: readonly Element[] = [];
    let draftHolders: readonly Element[] = [];
    const paintMarks = (again = false) => {
      const marks = reading();
      const threadsMoved = again || marks.threads !== painted?.threads;
      const draftMoved = again || marks.draft !== painted?.draft;
      painted = marks;
      let held = threadsMoved;
      if (threadsMoved) {
        const { hidden } = marks.threads;
        if (hidden) CSS.highlights.delete(MARK);
        else if (!CSS.highlights.has(MARK)) CSS.highlights.set(MARK, highlights[MARK]);
        const ranges = passageRanges(marks.threads);
        stand(MARK, ranges);
        threadHolders = holding(ranges);
        threadFormulas = [...marks.threads.passages.values()].flatMap(
          ({ formulas }) => formulas,
        );
      }
      if (draftMoved) {
        const { words = [], formulas = [] } = marks.draft.pending ?? {};
        stand(PENDING, words);
        const holders = holding(words);
        held ||=
          !sameElements(holders, draftHolders) ||
          !sameElements(formulas, draftFormulas);
        draftHolders = holders;
        draftFormulas = formulas;
      }
      if (!held) return;
      const holders = new Set([...threadHolders, ...draftHolders]);
      grounds = new Map(
        [...new Set([...holders, ...threadFormulas, ...draftFormulas])].map(
          (element) => [element, grounds.get(element) ?? otherGround(element) ?? ""],
        ),
      );
      paintHolders(new Map([...grounds].filter(([element]) => holders.has(element))));
    };
    // The grounds are read once the script drawing the revision ends, by when placement
    // has placed the threads on it again: before then the marks stand on the old words.
    const repaintMarks = () => {
      paintMarks(true);
      paintFormulas();
    };
    const readGrounds = () => {
      grounds = new Map();
      afterScript(repaintMarks);
    };
    yield* registered(() => registry.subscribe(pageSourceDrawn.atom, readGrounds));
    const signal = yield* Effect.abortSignal;
    darkPreference.addEventListener("change", readGrounds, { signal });

    // Each element's moments draw its contour. A declared visual substitutes its
    // registered surface so compound pictures keep their contour. The element wears
    // PROJECTED_MARK, so the focus floor leaves the mark to say where focus is.
    const paintContours = syncAttrMap(ELEMENT_MARK);
    const paintProjected = syncAttrMap(PROJECTED_MARK);
    const paintMarkedDrawing = syncAttrMap(MARKED_DRAWING);
    // The formulas under a mark, each by its ground, and `strong` where a highlight would
    // be lit or the draft's.
    const paintFormulas = () => {
      const { threads, draft } = reading();
      const lit = [pointedAt(now)?.id, now.located.here].flatMap(
        (id) => (id && threads.passages.get(id)?.formulas) || [],
      );
      const strong = new Set([...lit, ...(draft.pending?.formulas ?? [])]);
      paintMarkedDrawing(
        new Map(
          [...new Set([...(threads.hidden ? [] : threadFormulas), ...strong])].map(
            (host) => [
              host,
              [strong.has(host) ? "strong" : "", grounds.get(host)]
                .filter(Boolean)
                .join(" "),
            ],
          ),
        ),
      );
    };
    // The hand over a mark is a paint on the document's element under the pointer (a
    // shadow tree's host, whose cursor its tree inherits), which the margin's page
    // observer does not hear (base/page-paint.js) and whose cursor reaches only what it
    // holds. A class on `body` ran a margin pass at each change and restyled the whole
    // body. It stands only where a press opens the thread: a control or editing region
    // keeps its own press there (composing/box.js, the page's click), and so its
    // own cursor.
    const paintHand = trackSingleAttr(OVER_MARK);
    // The other half of the link: the row of the thread pointed at (`pointedAt`), on
    // its words, its margin entry or the row itself, is marked in Threads while
    // Threads is open. A thread with nothing lit on the page marks no row.
    let marked: Element | null = null;
    const paintRow = (row: Element | null) => {
      if (row === marked) return;
      marked?.classList.remove(HOVER_ROW);
      row?.classList.add(HOVER_ROW);
      marked = row;
    };
    let now = NOWHERE;
    // What the pointer and the user's place light: the words of the thread pointed at
    // and of the one the user is in, each element's contour, the hand and the row.
    const paintMoments = () => {
      const marks = reading();
      const { threads } = marks;
      const pointed = pointedAt(now)?.id ?? null;
      const { here } = now.located;
      stand(
        LIT,
        [pointed, here].flatMap((id) =>
          id === null ? [] : (threads.passages.get(id)?.words ?? []),
        ),
      );
      paintFormulas();
      const drawn = moments(marks, now);
      const boxes = new Map<Element, Set<string>>();
      for (const [element, states] of drawn)
        for (const box of markedParts(
          marks.draft.surfaces.get(element) ?? threads.surfaces.get(element) ?? element,
        ))
          boxes.set(box, new Set([...(boxes.get(box) ?? []), ...states]));
      const room = readMarkRoom([...boxes.keys()]);
      paintContours(
        new Map([...boxes].map(([box, states]) => [box, [...states].sort().join(" ")])),
      );
      room();
      paintProjected(new Map([...drawn.keys()].map((element) => [element, ""])));
      paintHand(now.aim.hand);
      paintRow(
        pointed !== null && marksOf(threads, pointed).length
          ? threadRow(pointed)
          : null,
      );
    };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const name of [MARK, PENDING, LIT]) CSS.highlights.delete(name);
        for (const paint of [
          paintHolders,
          paintContours,
          paintProjected,
          paintMarkedDrawing,
        ])
          paint(new Map());
        paintHand(null);
        paintRow(null);
      }),
    );
    // A gesture can change the marks in several steps, as a send does the draft and then
    // its thread, so they are painted once the task's writes are done.
    yield* Atom.toStream(markReadingAtom).pipe(
      Stream.runForEach(() =>
        Effect.sync(() => {
          paintMarks();
          paintMoments();
        }),
      ),
      Effect.provideService(Scheduler.Scheduler, syncScheduler),
      Effect.forkScoped({ startImmediately: true }),
    );

    // Current location follows focus, rather than the last travel
    // (records/thread/focus.js, `currentLocationThreadId`), and stays on a thread held
    // across a press until the press ends. Every route into a thread then paints the
    // same fact and leaving it clears the mark without another command path.
    // The element whose focus the marks draw: focus the page shows on its own box,
    // among the page's words or on an element the marks stand on. Read focus itself,
    // not attributes a later paint reflects, and its ring only for focus the marks can
    // draw, since reading it styles the page.
    const ring = () => {
      const active = visibleFocus();
      if (!active) return null;
      const { threads, draft } = reading();
      const marked =
        draft.action.includes(active) ||
        Boolean(draft.pending?.parts.includes(active)) ||
        [...threads.parts.values()].some((parts) => parts.includes(active));
      const words = active.getRootNode() === document && pageWords(active);
      return (marked || words) && ringBox(active) === active ? active : null;
    };
    // Each frame an input asks for reads, in one pass, where the pointer rests and
    // where the user is, so the marks paint the frame's whole reading rather than half
    // of it. It reads inside the scheduled frame, since reconciliation could replace a
    // node captured at event time before paint.
    yield* registered(() => {
      // Whether the frame reads the pointer where the user's own input put it, and
      // whether it rests there rather than carrying a press, as selecting words
      // does, or being a finger, which rests on nothing.
      let aimed = false;
      let resting = false;
      let scrolled = false;
      let frame = 0;
      let last: Aim = NO_AIM;
      // A passage's mark previews its threads, from the one hit a press reads too
      // (`markHit`), wherever the hand stands. The preview hears only where the
      // user's own input put the pointer, so a mark a scroll or a repaint carries
      // under a still pointer shows nothing. It is told again only when the threads
      // under the pointer change, so it stands once, by the line first pointed at,
      // as the pointer crosses the pieces an inline element or a shadow root splits
      // a passage into.
      let told: Set<string> | null = null;
      const tells = (hit: Hit | null): hit is Hit =>
        told?.size === hit?.alike.length &&
        Boolean(hit?.alike.every((mark) => told?.has(mark.id)));
      const pointAt = (hit: Hit, at: { x: number; y: number }) => {
        const lines = [...hit.where.getClientRects()];
        const line =
          lines.find((box) => at.y >= box.top && at.y <= box.bottom) ?? lines[0];
        if (!line) return;
        told = new Set(hit.alike.map((mark) => mark.id));
        pointedWords({
          threads: hit.alike.map((mark) => mark.id),
          at: { x: line.x, y: line.y, width: line.width, height: line.height },
        });
      };
      const pointMark = (hit: Hit | null, at: { x: number; y: number }) => {
        if (!resting || !hit) {
          if (told) pointedWords(null);
          told = null;
        } else if (!tells(hit)) pointAt(hit, at);
      };
      // A scroll under the still pointer: the words told of stay told, by their
      // line, while they stay under it, and are let go once the scroll carries them
      // away. No other mark opens under the pointer until it moves.
      const carryMark = (hit: Hit | null, at: { x: number; y: number }) => {
        if (!told) return;
        if (tells(hit)) return pointAt(hit, at);
        told = null;
        pointedWords(null, { carried: true });
      };
      const aimNow = (): Aim => {
        const userAimed = aimed;
        const userScrolled = scrolled;
        aimed = false;
        scrolled = false;
        const marks = reading().threads;
        if (!marks.passages.size && !marks.parts.size && last === NO_AIM && !told)
          return last;
        const at = pointerAt();
        const under = elementFromPointAcross(at.x, at.y);
        const hit = markHit(registry.get(markIndexAtom), unread, at.x, at.y, under);
        // Words a control or a titled element holds are that element's to read.
        if (userAimed) pointMark(aimableAt(under) ? null : hit, at);
        else if (userScrolled) carryMark(aimableAt(under) ? null : hit, at);
        const presses = hit && !closestAcross(under, CONTROLS);
        const handOn = presses ? document.elementFromPoint(at.x, at.y) : null;
        const handle = handleThread(under);
        const id = handle ?? hit?.id ?? null;
        const aim: Aim = {
          hover: id === null ? null : { id, handle: handle !== null },
          hand: handOn,
        };
        last = aim.hover || aim.hand !== null ? aim : NO_AIM;
        return last;
      };
      const read = () => {
        frame = 0;
        const aim = aimNow();
        const here = currentLocationThreadId();
        const handle = handleThread(focused((atom) => registry.get(atom)));
        const located = {
          here,
          ring: ring(),
          pointed: handle === here ? null : handle,
        };
        // The keys turning to another thread take the lead (`pointedAt`), else the
        // pointer turning to one does.
        const next: Pointing = {
          aim,
          located,
          latest:
            located.pointed !== now.located.pointed
              ? "located"
              : aim.hover?.id !== now.aim.hover?.id
                ? "aim"
                : now.latest,
        };
        if (Equal.equals(next, now)) return;
        now = next;
        paintMoments();
      };
      const ask = () => {
        frame ||= nextRender(read);
      };
      // The user moved the pointer, or pressed it, which may rest on a mark.
      const pointer = (event: PointerEvent) => {
        aimed = true;
        resting = event.pointerType !== "touch" && !event.buttons;
        ask();
      };
      // A scroll moves what stands under the pointer.
      const scroll = () => {
        if (told) scrolled = true;
        ask();
      };
      document.addEventListener("pointermove", pointer, { signal });
      document.addEventListener("pointerdown", pointer, { signal });
      document.addEventListener("scroll", scroll, {
        capture: true,
        passive: true,
        signal,
      });
      document.addEventListener(LAYOUT, () => afterScript(() => invalidate(laidOut)), {
        signal,
      });
      const stops = [
        onLocationChange(ask),
        registry.subscribe(shownFocusAtom, ask),
        registry.subscribe(documentHoldsKeysAtom, ask),
        registry.subscribe(markReadingAtom, ask),
        onPress(() => () => () => ask()),
      ];
      ask();
      return () => {
        for (const stop of stops) stop();
        if (frame) cancelRender(frame);
        if (told) pointedWords(null);
      };
    });

    // The page's click, which means what it lands on (`click`, which answers Design
    // mode's itself): a plain press on marked words opens their thread, the
    // one of several that `markHit` picks, where the user is, without travel.
    // Marked words may stand in a working control or editing region, whose native
    // click keeps its meaning over the mark. A plain tab stop, such as a code pane or a
    // scrolling box, has no such click (`CONTROLS`). A click a widget took is the widget's,
    // which it says by preventing the click's default (extending-leaf.md, "Focus, step
    // landings, and popovers"), as the keyboard reads a key (dom/keyboard/keyboard.js):
    // a press on an option card's marked words picks the option and opens no thread.
    // The hit is read at the pointer's record rather than the click's own coordinates,
    // for the reason the record is kept from a pointer event at all (base/pointer.js):
    // `click` is a legacy mouse event and carries the pointer's place rounded to a
    // whole pixel, while the hit test measures against `getClientRects`, whose edges
    // are floats. Asked at the rounded point, it can answer a different thread than the
    // marks' aim just promised at the true one: a quote lit up under the hand and a
    // press on it opening nothing. A click with no press behind it carries 0,0 rather
    // than a position (a key's press calls click(), supplying the keys a span doesn't
    // come with), and the record would answer for wherever the pointer is parked, so that
    // one reads the event.
    const { threadActions } = yield* ThreadActions;
    const comment = yield* CommentBox;
    const click = (event: MouseEvent) => {
      if (!clicksPage(event)) return;
      if (isDesignModeActive()) {
        const target = designTarget(eventSource(event), margin);
        if (target) comment.commentOn(target);
        return;
      }
      const target = eventSource(event);
      if (event.defaultPrevented || closestAcross(target, CONTROLS)) return;
      const at = pressIsKeyboardActivation(event)
        ? { x: event.clientX, y: event.clientY }
        : pointerAt();
      const hit = markHit(registry.get(markIndexAtom), unread, at.x, at.y);
      if (hit) void threadActions.open(hit.id, { travel: false });
      else margin.openChange(target);
    };
    document.addEventListener("click", click, { signal });
  }),
);
