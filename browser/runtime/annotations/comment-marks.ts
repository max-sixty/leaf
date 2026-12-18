/* The marks a comment makes on the page: the highlight over the words a thread is
 * about, the draft's over the words the comment box is about, the wash over the words
 * of the thread the pointer is on and of the thread the user is in, the contour an
 * element wears for a moment, and the hand over marked words a press opens a thread
 * from, which a plain press there opens (`CommentMarkSurface`).
 *
 * What is marked is a reading (`markReadingAtom`) of where placement stands each thread
 * and the comment box's anchor (records/thread/anchor-placement.js, `placedThread`,
 * `pendingPlacement`), the comment box's target, and whether the annotations are hidden,
 * all through `get`, so a thread placed again repaints as it is placed, with no pass of
 * the document behind it. `CommentMarks`, which the chrome draws (document-root.js),
 * paints it: each painting is a Subscription that stands while what it paints does,
 * keyed by it, so a thread's highlight is added as its Subscription starts and taken
 * off in its finalizer, and a thread placed over other words restarts only its own.
 * The marks are the page's words, which no node the chrome draws holds, so no Mount
 * stands for them; they reach the highlight registry, the page's elements and the
 * pointer through `CommentMarkSurface`, the service the application provides.
 *
 * The pointer finds a thread only where the page draws the thread's mark: on a
 * passage's inked words. A thread on an element draws nothing on the element at rest,
 * so the element takes no hand, preview or press for it. Its margin entry names and
 * opens the thread, and traces the element while pointed at (margin-projection.js,
 * `refreshHighlight`). The user asked for a smaller target than an element's box.
 * Rejected: an element's mark found anywhere inside the element, which previewed a
 * section's thread wherever the pointer rested in the section's band, as wide as the
 * window, where nothing was drawn to show the thread, and opened the thread at a press
 * on any of the section's words.
 *
 * A comment's marks on words are the annotation layer's, so hiding the layer (`g H`)
 * takes the durable highlight out of the registry, and the words wear whatever the page
 * and the highlights under them give them. Restyling them instead fails in Firefox and
 * WebKit, which read a highlight's `color: currentColor` as the element's colour and
 * paint it over a text document's syntax colours. The marks of a gesture (hover, the
 * thread the user is in, the draft) paint either way.
 */

import {
  Atom,
  AtomRegistry,
  Command,
  Context,
  Effect,
  Html,
  Layer,
  Schema,
  type Scope,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { ringBox } from "../dom/focus-box.js";
import { onCurrentLocation, onPressTurn, visibleFocus } from "../dom/focus.js";
import { onDocumentKeyboardFocus } from "../dom/focus-targets.js";
import { onPress } from "../dom/press.js";
import { overCharacter } from "../dom/geometry.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import {
  readingOrder,
  readingPlace,
  targetElement,
  targetParts,
  targetSegments,
  targetSurface,
} from "../readings/resolved-target.js";
import { resolveAnchor } from "../readings/anchor-resolution.js";
import {
  elementFromPointAcross,
  followDrawn,
  followId,
  pageWords,
  readingParent,
} from "../readings/passages.js";
import { WORKS } from "../dom/control-selectors.js";
import { pendingPlacement, placedThread } from "../records/thread/anchor-placement.js";
import { threadCollectionAtom } from "../records/thread/state.js";
import { pointedWords } from "./previews.js";
import { closestAcross, holdingElement, shadowHost } from "../lib/shadow-tree.js";
import { annotationsHiddenAtom } from "./annotation-layer.js";
import type { AtomRead } from "../base/state-atom.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { eventSource, pointerAt, pressIsKeyboardActivation } from "../base/pointer.js";
import { currentLocationThreadId } from "../records/thread/focus.js";
import { ThreadActions } from "../records/thread/actions.js";
import { stopGlide } from "../dom/scrolling.js";
import { carriersOf } from "../readings/scroll-containers.js";
import { createVisualMarkPaint } from "./visual-mark-paint.js";
import { objectIds } from "../base/ids.js";
import { aimableAt } from "../dom/widget-elements.js";
import {
  boxAnchor,
  anchoredCommentBoxDraft,
} from "./composing/anchored-comment-box.js";
import {
  contents,
  elementRef,
  listenEvents,
  strictRef,
} from "../lib/effect-helpers.js";
import type { Segment } from "../readings/passages.js";

const MARK = "lf-mark";
const PENDING = "lf-pending";
const HOVER = "lf-mark-hover";
const HERE = "lf-mark-here";
type MarkName = typeof MARK | typeof PENDING | typeof HOVER | typeof HERE;

// ---------- What is marked ----------

type Passage = Readonly<{
  id: string;
  // Its thread's place in the page's reading order, as the margin lists its entries,
  // which names the thread a press on overlapping passages opens and the order a mark's
  // preview lists them in (readings/resolved-target.js, `readingOrder`).
  order: number;
  // The live ranges placement keeps of the passage, the one record of where it is,
  // which a placement that moves nothing keeps, and its segments.
  ranges: readonly Range[];
  segments: readonly Segment[];
}>;
/** What the page marks: each unresolved thread's passage, by thread in reading order; the
 *  element parts each thread on an element stands on, which wear a contour only for a
 *  moment (the pointer on its row in Threads, the user in it); the surface each such
 *  element draws its contour on; the comment box's draft, as words or as an element,
 *  unless it draws; the comment box's target; and whether the annotations are hidden. */
type MarkReading = Readonly<{
  passages: ReadonlyMap<string, Passage>;
  parts: ReadonlyMap<string, readonly Element[]>;
  surfaces: ReadonlyMap<Element, Element>;
  pending: Readonly<{ ranges: readonly Range[]; parts: readonly Element[] }> | null;
  action: readonly Element[];
  hidden: boolean;
}>;

// The parts an element target shows. One that shows none now, as one on a tab not
// chosen, shows them once what hides it changes. The walk doesn't read every such
// change (a tab's `hidden` is not among the attributes it reads), and it tells each
// element holding a change it does read (`followDrawn`), so the reading follows every
// holder of the target while it shows nothing, and reads again on any change the page
// then makes.
const shownTargetParts = (
  get: AtomRead,
  resolved: Parameters<typeof targetParts>[0],
) => {
  const parts = targetParts(resolved);
  if (!parts.length)
    for (let at: Node | null = targetElement(resolved); at; at = readingParent(at))
      followDrawn(get, at);
  return parts;
};

const markReadingAtom = Atom.make((get): MarkReading => {
  const surfaces = new Map<Element, Element>();
  const remember = (resolved: Parameters<typeof targetElement>[0]) => {
    const element = targetElement(resolved);
    const surface = targetSurface(resolved);
    if (element && surface) surfaces.set(element, surface);
  };
  const placed = get(threadCollectionAtom).threads.flatMap((thread) => {
    const placement = placedThread(get, thread.id);
    return placement ? [{ thread, placement }] : [];
  });
  const inOrder = placed.sort((left, right) =>
    readingOrder(readingPlace(left.placement), readingPlace(right.placement)),
  );
  const passages = new Map<string, Passage>();
  const parts = new Map<string, readonly Element[]>();
  let order = 0;
  for (const { thread, placement } of inOrder) {
    if (placement.status === "outdated" || thread.resolved) continue;
    const at = order++;
    if (targetElement(placement)) {
      remember(placement);
      if (!thread.root.drawing) parts.set(thread.id, shownTargetParts(get, placement));
    } else if (!thread.root.drawing && placement.kind === "passage")
      passages.set(thread.id, {
        id: thread.id,
        order: at,
        ranges: placement.ranges ?? [],
        segments: targetSegments(placement),
      });
  }
  // The draft's marks: its passage's words, or the element it stands on, while it has
  // an anchor, unless the draft draws or its anchor stands on an outdated datum. The
  // draft says whether it stands, and placement where: placement reads it in a pass of
  // its own, so a draft the box let go of still has its last placement for a moment.
  const draft = anchoredCommentBoxDraft(get);
  const resolved = draft.anchor ? pendingPlacement(get) : null;
  if (resolved) remember(resolved);
  const drafted = Boolean(resolved && resolved.status !== "outdated") && !draft.drawing;
  const pending =
    drafted && resolved
      ? {
          ranges: resolved.kind === "passage" ? (resolved.ranges ?? []) : [],
          parts: targetElement(resolved) ? shownTargetParts(get, resolved) : [],
        }
      : null;
  // The comment box's target, while no box is open on it: an element it names, which
  // takes a press.
  const active = draft.open ? null : boxAnchor(get);
  if (active?.element) followId(get, active.element);
  const action = active && !active.quote ? resolveAnchor(active) : null;
  if (action) remember(action);
  return Object.freeze({
    passages,
    parts,
    surfaces,
    pending,
    action: targetElement(action) ? shownTargetParts(get, action) : [],
    hidden: get(annotationsHiddenAtom),
  });
});
const MarkReadingShare = UiAtom.share(markReadingAtom, { name: "CommentMarkReading" });

/** A thread's marks: its passage's ranges, or the element parts it stands on. */
const marksOf = (
  reading: MarkReading,
  id: string | null,
): readonly (Element | Range)[] =>
  id === null ? [] : (reading.passages.get(id)?.ranges ?? reading.parts.get(id) ?? []);

// ---------- Where the pointer finds a mark ----------

// A text node's pieces as a centred interval tree: each node holds the pieces covering
// its centre character, sorted by start and by end, with those wholly before and after
// it below. `piecesAt` finds every piece covering a character by one walk down, reading
// only the pieces it finds beside the tree's depth, which grows with the logarithm of
// the pieces the node holds; it is built in the order of the pieces times that.
type Span = { start: number; end: number };
type PieceTree<P extends Span> = {
  centre: number;
  byStart: P[];
  byEnd: P[];
  before: PieceTree<P> | null;
  after: PieceTree<P> | null;
};
/** @param pieces sorted by start, none empty */
function treeOf<P extends Span>(pieces: readonly P[]): PieceTree<P> | null {
  const middle = pieces[pieces.length >> 1];
  if (!middle) return null;
  const centre = middle.start;
  const before: P[] = [];
  const after: P[] = [];
  const here: P[] = [];
  for (const piece of pieces)
    (piece.end <= centre ? before : piece.start > centre ? after : here).push(piece);
  return {
    centre,
    byStart: here,
    byEnd: [...here].sort((a, b) => b.end - a.end),
    before: treeOf(before),
    after: treeOf(after),
  };
}
function piecesAt<P extends Span>(tree: PieceTree<P> | null, at: number) {
  const found: P[] = [];
  for (let node = tree; node;) {
    if (at < node.centre) {
      for (const piece of node.byStart) {
        if (piece.start > at) break;
        found.push(piece);
      }
      node = node.before;
    } else {
      for (const piece of node.byEnd) {
        if (piece.end <= at) break;
        found.push(piece);
      }
      node = node.after;
    }
  }
  return found;
}

type Findable = { id: string; where: Range; order: number };
type Piece = Findable & Span;
type Hit = { id: string; where: Range; alike: readonly Findable[] };
// Where the hit test finds each passage's mark: for each text node a passage's segments
// stand in, the pieces they cover there and their tree, and the shadow trees holding a
// passage's text, every level of them, which the caret lookup must look into to land
// inside them. Built once for each reading, as the hit test first asks: the atom is
// lazy, and kept while the page lives, so a pointer frame reads the one built.
type MarkIndex = {
  hidden: boolean;
  inText: Map<Node, { pieces: Piece[]; tree: PieceTree<Piece> | null }>;
  roots: ShadowRoot[];
};
const markIndexAtom = Atom.make((get): MarkIndex => {
  const reading = get(markReadingAtom);
  const inText: MarkIndex["inText"] = new Map();
  const roots = new Set<ShadowRoot>();
  for (const { id, order, segments, ranges } of reading.passages.values())
    segments.forEach((segment, at) => {
      const where = ranges[at];
      if (!where || segment.end <= segment.start) return;
      const text = inText.get(segment.node) ?? { pieces: [], tree: null };
      text.pieces.push({ id, where, order, start: segment.start, end: segment.end });
      inText.set(segment.node, text);
      for (let root = segment.node.getRootNode(); root instanceof ShadowRoot;) {
        roots.add(root);
        root = shadowHost(root)?.getRootNode() ?? document;
      }
    });
  return { hidden: reading.hidden, inText, roots: [...roots] };
}).pipe(Atom.keepAlive);

// Which thread's passage mark lies under a point, and the piece of it there: of those
// the point lies in, the first thread's in reading order, which a press opens; and
// every thread marking the character under the point, in reading order, which the mark
// previews. The element under the point is the platform's hit test
// (`elementFromPointAcross`), so the chrome over the page's words holds no mark. A
// passage's piece is found by the character under the point: the caret lookup names a
// text node and an offset, one or two characters' boxes say whether the point is over
// the one before or after it, and that text node's tree names the pieces covering that
// character, so a point past the end of a line's words is on none of them. So a pointer
// move reads no mark's geometry, and what it reads besides grows only with the threads
// it finds and the logarithm of the marks the page, a paragraph or one run of words
// holds (root AGENTS.md, "Responsiveness"): reading the rects of the marks in the
// element pointed at cost 512 reads at the last of 512 marks in one paragraph, and the
// platform's own `highlightsFromPoint` walks every range a highlight holds
// (browser/browser-support.md, "Highlight hit testing"). With the annotation layer
// hidden there is no mark to be under: an unseen passage shows no hand and opens
// nothing.
function markHit(
  { hidden, inText, roots }: MarkIndex,
  x: number,
  y: number,
  under: Element | null = elementFromPointAcross(x, y),
): Hit | null {
  if (hidden || !under || !pageWords(under) || !inText.size) return null;
  const caret = document.caretPositionFromPoint(x, y, { shadowRoots: roots });
  const text = caret && inText.get(caret.offsetNode);
  if (!caret || !text) return null;
  text.tree ??= treeOf([...text.pieces].sort((a, b) => a.start - b.start));
  for (const at of [caret.offset, caret.offset - 1]) {
    if (at < 0 || !overCharacter(caret.offsetNode, at, x, y)) continue;
    const alike = piecesAt(text.tree, at);
    const hit = alike.reduce(
      (least: Findable | null, mark) =>
        !least || mark.order < least.order ? mark : least,
      null,
    );
    return hit && { id: hit.id, where: hit.where, alike };
  }
  return null;
}

// ---------- The surface ----------

/** Where the pointer rests: the thread it marks there, and whether it points from the
 *  thread's row in Threads rather than its words; and the element whose hand a press
 *  on the mark takes there (`CommentMarkSurface.hand`). */
const AimSchema = Schema.Struct({
  hover: Schema.NullOr(Schema.Struct({ id: Schema.String, fromRow: Schema.Boolean })),
  hand: Schema.NullOr(elementRef()),
});
type Aim = typeof AimSchema.Type;
const NO_AIM: Aim = { hover: null, hand: null };
/** The thread the user is in; the element whose focus the marks draw: one whose focus
 *  the page shows on its own box, among the page's words or on an element the marks
 *  stand on; and the thread a handle points at other than the pointer's: the margin's,
 *  under the pointer or the keys (`marginThread`), else the Threads row the keys are on
 *  (`rowThread`). */
const LocatedSchema = Schema.Struct({
  here: Schema.NullOr(Schema.String),
  ring: Schema.NullOr(elementRef()),
  pointed: Schema.NullOr(Schema.String),
});
type Located = typeof LocatedSchema.Type;

type Surface = {
  /** The page's marks as they stand. */
  readonly reading: () => MarkReading;
  /** Stand `ranges` in the highlight `name` for as long as the scope does. */
  readonly stand: (
    name: MarkName,
    ranges: readonly Range[],
  ) => Effect.Effect<void, never, Scope.Scope>;
  /** The element holding a comment's or the draft's words named by the highlights'
   *  rules (`MARKED_WORDS`) for as long as the scope does. */
  readonly holds: (element: Element) => Effect.Effect<void, never, Scope.Scope>;
  /** The durable highlight stands in the registry for as long as the scope does. */
  readonly shown: Effect.Effect<void, never, Scope.Scope>;
  /** An element's contour, drawn in `states` (space-separated), and the element
   *  wearing `data-lf-projected-mark`, for as long as the scope does
   *  (`createVisualMarkPaint`). */
  readonly mark: (
    element: Element,
    states: string,
  ) => Effect.Effect<void, never, Scope.Scope>;
  readonly project: (element: Element) => Effect.Effect<void, never, Scope.Scope>;
  /** The hand on the element the pointer stands on, for as long as the scope does. */
  readonly hand: (element: Element) => Effect.Effect<void, never, Scope.Scope>;
  /** The thread's row in Threads marked for as long as the scope does. */
  readonly row: (id: string) => Effect.Effect<void, never, Scope.Scope>;
  /** Where the pointer rests on the marks, each frame the user's aim, a scroll or a
   *  change to the marks moves it (`reread`). */
  readonly aims: Stream.Stream<Aim>;
  /** Have the aims and the location read again, the marks having moved under a still
   *  pointer, or onto or off the element the user's focus is on, or the margin having
   *  turned to another thread (`marginThread`). */
  readonly reread: () => void;
  /** Where the user is, each frame a move, a key, a press's turn or end, or a change to
   *  the marks asks for (`reread`). */
  readonly located: Stream.Stream<Located>;
  /** A thread's marks, its passage's ranges or its element's parts. */
  readonly marksFor: (id: string | null) => readonly (Element | Range)[];
};

/** The marks' reach into the page, the highlight registry and the pointer, which the
 *  application provides (`commentMarksLayer`). */
export class CommentMarkSurface extends Context.Service<CommentMarkSurface, Surface>()(
  "leaf/CommentMarkSurface",
) {}

const HOVER_ROW = "lf-mark-hover";
const { markedWords: MARKED_WORDS, overMark: OVER_MARK } = RUNTIME_PAINT_ATTRIBUTE;

/** The surface, over Threads' rows (`rowThread` names the thread whose row holds the
 *  element under the pointer, `threadRow` is the row Threads draws for a thread) and the
 *  margin (`marginThread` names the thread a margin control under the pointer or the
 *  keys opens, other than the one the user is in), each
 *  null where there is none; and over what a click on the page means (`pageClick`,
 *  composing/surface.js), which answers Design mode's click itself and says whether the
 *  click is a plain press on the page's words, which a mark under it answers. */
type Readers = {
  rowThread: (under: Element | null) => string | null;
  threadRow: (id: string) => Element | null;
  marginThread: () => string | null;
  pageClick: (event: MouseEvent) => boolean;
};
export const commentMarksLayer = (readers: Readers) =>
  Reread.toLayer(
    Effect.gen(function* () {
      const surface = yield* CommentMarkSurface;
      return () => Effect.sync(() => surface.reread());
    }),
  ).pipe(Layer.provideMerge(surfaceLayer(readers)));

const surfaceLayer = ({ rowThread, threadRow, marginThread, pageClick }: Readers) =>
  Layer.effect(
    CommentMarkSurface,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const reading = () => registry.get(markReadingAtom);
      // The marks' highlights, under the syntax colours a token wears (-1) where a mark
      // only washes, and over them where it inks (lib/syntax-tokens.js).
      const highlights: Record<MarkName, Highlight> = {
        [MARK]: new Highlight(),
        [PENDING]: Object.assign(new Highlight(), { priority: 3 }),
        [HOVER]: Object.assign(new Highlight(), { priority: -3 }),
        [HERE]: Object.assign(new Highlight(), { priority: -2 }),
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          for (const name of [PENDING, HOVER, HERE] as const)
            CSS.highlights.set(name, highlights[name]);
        }),
        () =>
          Effect.sync(() => {
            for (const name of [MARK, PENDING, HOVER, HERE] as const)
              CSS.highlights.delete(name);
          }),
      );
      const stand: Surface["stand"] = (name, ranges) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            for (const range of ranges) highlights[name].add(range);
          }),
          () =>
            Effect.sync(() => {
              for (const range of ranges) highlights[name].delete(range);
            }),
        );
      // The highlights' rules name the elements whose words they paint (marks.css), so
      // each such element carries MARKED_WORDS while it holds a comment's or the draft's
      // words, hidden or shown. A mark then takes its colours from its own element's
      // tokens and `color-scheme` in every engine, with or without highlight
      // inheritance (browser/browser-support.md, "Highlight style inheritance"). The
      // element is the words' parent in their own tree, the light parent of slotted
      // words, which is the one element whose rule paints them in Firefox, or the host
      // of a shadow tree holding them directly (`holdersOf`).
      const holds: Surface["holds"] = (element) =>
        Effect.acquireRelease(
          Effect.sync(() => element.toggleAttribute(MARKED_WORDS, true)),
          () => Effect.sync(() => element.removeAttribute(MARKED_WORDS)),
        );

      // An element's moments draw its contour: a draft, an action, the pointer on the
      // thread's row in Threads, the thread the user is in, and the focus the page shows
      // on a page control or on an element one of these marks. A declared visual
      // substitutes its registered surface so compound pictures keep their contour.
      const targetPaint = createVisualMarkPaint();
      const mark: Surface["mark"] = (element, states) =>
        Effect.acquireRelease(
          Effect.sync(() =>
            targetPaint.stand(reading().surfaces.get(element) ?? element, states),
          ),
          (release) => Effect.sync(release),
        ).pipe(Effect.asVoid);
      const project: Surface["project"] = (element) =>
        Effect.acquireRelease(
          Effect.sync(() => targetPaint.project(element)),
          (release) => Effect.sync(release),
        ).pipe(Effect.asVoid);

      // The hand over a mark is a paint on the document's element under the pointer (a
      // shadow tree's host, whose cursor its tree inherits), which the margin's page
      // observer does not hear (base/page-paint.js) and whose cursor reaches only what it
      // holds. A class on `body` ran a margin pass at each change and restyled the whole
      // body. It stands only where a press opens the thread: a control or editing region
      // keeps its own press there (composing/surface.js, the page's click), and so its
      // own cursor.
      const hand: Surface["hand"] = (element) =>
        Effect.acquireRelease(
          Effect.sync(() => element.toggleAttribute(OVER_MARK, true)),
          () => Effect.sync(() => element.removeAttribute(OVER_MARK)),
        );

      // The other half of the link: the row of the thread pointed at (`pointedAt`), on
      // its words, its margin entry or the row itself, is marked in Threads while
      // Threads is open.
      const row: Surface["row"] = (id) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const marked = threadRow(id);
            marked?.classList.add(HOVER_ROW);
            return marked;
          }),
          (marked) => Effect.sync(() => marked?.classList.remove(HOVER_ROW)),
        ).pipe(Effect.asVoid);

      // The aims read the pointer, and the Threads rows it is on, inside the scheduled
      // frame. Capturing a node at event time would leave reconciliation able
      // to replace it before paint.
      const rereads = new Set<() => void>();
      const aims = listenEvents<Aim>((send, signal) => {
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
            threads: [...hit.alike]
              .sort((a, b) => a.order - b.order)
              .map((mark) => mark.id),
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
        const read = () => {
          frame = 0;
          const userAimed = aimed;
          const userScrolled = scrolled;
          aimed = false;
          scrolled = false;
          const marks = reading();
          if (!marks.passages.size && !marks.parts.size && last === NO_AIM && !told)
            return;
          const at = pointerAt();
          const under = elementFromPointAcross(at.x, at.y);
          const hit = markHit(registry.get(markIndexAtom), at.x, at.y, under);
          // Words a control or a titled element holds are that element's to read.
          if (userAimed) pointMark(aimableAt(under) ? null : hit, at);
          else if (userScrolled) carryMark(aimableAt(under) ? null : hit, at);
          const presses = hit && !closestAcross(under, WORKS);
          const handOn = presses ? document.elementFromPoint(at.x, at.y) : null;
          const fromRow = rowThread(under);
          const id = fromRow ?? hit?.id ?? null;
          const aim: Aim = {
            hover: id === null ? null : { id, fromRow: fromRow !== null },
            hand: handOn,
          };
          if (
            aim.hand === last.hand &&
            aim.hover?.id === last.hover?.id &&
            aim.hover?.fromRow === last.hover?.fromRow
          )
            return;
          last = aim.hover || aim.hand !== null ? aim : NO_AIM;
          send(aim);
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
        rereads.add(ask);
        return () => {
          rereads.delete(ask);
          if (frame) cancelRender(frame);
          if (told) pointedWords(null);
        };
      });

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
        const marks = reading();
        const marked =
          marks.action.includes(active) ||
          Boolean(marks.pending?.parts.includes(active)) ||
          [...marks.parts.values()].some((parts) => parts.includes(active));
        const words = active.getRootNode() === document && pageWords(active);
        return (marked || words) && ringBox(active) === active ? active : null;
      };
      const located = listenEvents<Located>((send) => {
        let frame = 0;
        const read = () => {
          frame = 0;
          const here = currentLocationThreadId();
          const row = rowThread(visibleFocus());
          send({
            here,
            ring: ring(),
            pointed: marginThread() ?? (row === here ? null : row),
          });
        };
        const ask = () => {
          frame ||= nextRender(read);
        };
        const stops = [
          onCurrentLocation(ask),
          onDocumentKeyboardFocus(ask),
          onPressTurn(ask),
          onPress(() => () => () => ask()),
        ];
        rereads.add(ask);
        ask();
        return () => {
          for (const stop of stops) stop();
          rereads.delete(ask);
          if (frame) cancelRender(frame);
        };
      });

      // The page's click, which means what it lands on (`pageClick`, which answers
      // Design mode's itself): a plain press on marked words opens their thread, the
      // first of them in reading order (`markHit`), where the user is, without travel.
      // Marked words may stand in a working control or editing region, whose native
      // click keeps its meaning over the mark. So does a click a widget took, which it
      // says by preventing the click's default (extending-leaf.md, "Focus, step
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
      //
      // The press picked words where they stood, and the thread opens without travel, so
      // a glide under way that carries them stops there, as a spatial command stops one
      // (dom/scrolling.js, `stopGlide`): the card the thread opens moves no scroller of
      // its own (readings/scroll-containers.js, `scrollersOf`), so its landing would
      // leave a walk's glide carrying the clicked words out of the window.
      const { threadActions } = yield* ThreadActions;
      const click = (event: MouseEvent) => {
        if (!pageClick(event)) return;
        const target = eventSource(event);
        if (event.defaultPrevented || closestAcross(target, WORKS)) return;
        const at = pressIsKeyboardActivation(event)
          ? { x: event.clientX, y: event.clientY }
          : pointerAt();
        const hit = markHit(registry.get(markIndexAtom), at.x, at.y);
        if (!hit) return;
        const clicked =
          target instanceof Element ? target : (target?.parentElement ?? null);
        for (const box of carriersOf(clicked)) stopGlide(box);
        void threadActions.open(hit.id, { travel: false });
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => document.addEventListener("click", click)),
        () => Effect.sync(() => document.removeEventListener("click", click)),
      );

      return CommentMarkSurface.of({
        reading,
        stand,
        shown: Effect.acquireRelease(
          Effect.sync(() => CSS.highlights.set(MARK, highlights[MARK])),
          () => Effect.sync(() => CSS.highlights.delete(MARK)),
        ).pipe(Effect.asVoid),
        holds,
        mark,
        project,
        hand,
        row,
        aims,
        reread: () => {
          for (const ask of rereads) ask();
        },
        located,
        marksFor: (id) => marksOf(reading(), id),
      });
    }),
  );

// ---------- The painting ----------

const ReadingSchema = strictRef<MarkReading>(
  (value): value is MarkReading => typeof value === "object" && value !== null,
);
const tokenOf = objectIds();
const rangesKey = (ranges: readonly Range[] | undefined) =>
  ranges?.length ? tokenOf(ranges) : null;

// A painting that stands while its Subscription does: it starts once the Subscription
// starts and ends in its finalizer, the stream's scope closing.
const standing = (
  paint: (surface: Surface) => Effect.Effect<unknown, never, Scope.Scope>,
) => Stream.unwrap(Effect.as(Effect.flatMap(CommentMarkSurface, paint), Stream.never));

// A painting on one of the page's elements is keyed by the element (`tokenOf`) and by
// what it writes there, and its build holds the element its key names. A key that
// stays keeps its painting, so an element whose mark stays is never written. Effect UI
// closes a key that leaves before it starts one that comes, so a mark that changes,
// as `focus` becoming `action focus`, is taken off and drawn anew in one script, and a
// painting keyed by anything broader would take off and put back marks that stay.

// The elements holding a comment's or the draft's words: the words' parent in their
// own tree at each end of each range (`holdingElement`).
const holding = (reading: MarkReading) => [
  ...new Set(
    [
      ...[...reading.passages.values()].flatMap(({ ranges }) => ranges),
      ...(reading.pending?.ranges ?? []),
    ]
      .flatMap((range) => [range.startContainer, range.endContainer])
      .flatMap((node) => holdingElement(node) ?? []),
  ),
];

// The thread pointed at, and whether from a handle, its row in Threads or the margin,
// rather than its words: by the input that last turned to another thread, the pointer
// (`Aim`) or the margin and the keys (`Located`), else by the other, so a parked
// pointer neither hides nor outlasts where the keys went.
const pointedAt = ({ aim: { hover }, located: { pointed }, latest }: MarkModel) => {
  const byPointer = hover && { id: hover.id, handle: hover.fromRow };
  const byHandle = pointed === null ? null : { id: pointed, handle: true };
  return latest === "located" ? (byHandle ?? byPointer) : (byPointer ?? byHandle);
};

// Each element's moments, the states its contour is drawn in: the draft, an action,
// its thread pointed at from a handle (on the page an element's thread takes no
// pointer, header), the thread the user is in, and the focus the marks draw.
const moments = (reading: MarkReading, model: MarkModel) => {
  const { here, ring } = model.located;
  const pointed = pointedAt(model);
  const states = new Map<Element, Set<string>>();
  const on = (elements: readonly Element[], state: string) => {
    for (const element of elements)
      states.set(element, new Set([...(states.get(element) ?? []), state]));
  };
  on(reading.pending?.parts ?? [], "pending");
  on(reading.action, "action");
  on(pointed?.handle ? (reading.parts.get(pointed.id) ?? []) : [], "hover");
  on(here === null ? [] : (reading.parts.get(here) ?? []), "here");
  on(ring ? [ring] : [], "focus");
  return new Map(
    [...states].map(([element, held]) => [element, [...held].sort().join(" ")]),
  );
};

const MarkModelSchema = Schema.Struct({
  aim: AimSchema,
  located: LocatedSchema,
  latest: Schema.Literals(["aim", "located"]),
});
type MarkModel = typeof MarkModelSchema.Type;

const MarkPaintMessage = UiSchema.TaggedEnum({
  Aimed: { aim: AimSchema },
  Located: { located: LocatedSchema },
  // The marks moved, which may move them under a still pointer.
  Read: {},
});

/** Have the aims and the location read again (`CommentMarkSurface`, `reread`). */
class Reread extends Command.Service<Reread>()("CommentMarks.reread", { args: {} }) {}

/** Paints the reading it is handed, and hears where the pointer rests and where the
 *  user is, which its own paintings follow. */
const MarkPaint = Html.component({
  name: "leaf/CommentMarkPaint",
  props: Schema.Struct({ reading: ReadingSchema }),
  model: MarkModelSchema,
  message: MarkPaintMessage,
}).make({
  init: () => ({
    aim: NO_AIM,
    located: { here: null, ring: null, pointed: null },
    latest: "aim" as const,
  }),
  onPropsChange: (props, previous) =>
    props.reading === previous.reading ? undefined : MarkPaintMessage.Read(),
  update: {
    Aimed: ($, { aim }) =>
      $.evolve({
        aim,
        ...(aim.hover?.id === $.model.aim.hover?.id ? {} : { latest: "aim" as const }),
      }),
    Located: ($, { located }) =>
      located.here === $.model.located.here &&
      located.ring === $.model.located.ring &&
      located.pointed === $.model.located.pointed
        ? $.model
        : $.evolve({
            located,
            ...(located.pointed === $.model.located.pointed
              ? {}
              : { latest: "located" as const }),
          }),
    Read: ($) => $.run(Reread.make()),
  },
  subscriptions: ({ props: { reading }, model }) => {
    const { hand } = model.aim;
    const { here } = model.located;
    const pointed = pointedAt(model);
    // The passage of a thread among the marks, which its words' Subscriptions read
    // again as they start.
    const passage = (thread: string | null) =>
      (thread === null ? undefined : reading.passages.get(thread)) ?? null;
    const words = (name: MarkName, thread: string | null) => {
      const marked = passage(thread);
      return (
        marked &&
        Subscription.make(name, [marked.id, rangesKey(marked.ranges)], ([id]) =>
          standing((s) => s.stand(name, s.reading().passages.get(id)?.ranges ?? [])),
        )
      );
    };
    return [
      Subscription.make(
        "aims",
        Stream.unwrap(
          Effect.map(CommentMarkSurface, ({ aims }) =>
            aims.pipe(Stream.map((next) => MarkPaintMessage.Aimed({ aim: next }))),
          ),
        ),
      ),
      Subscription.make(
        "located",
        Stream.unwrap(
          Effect.map(CommentMarkSurface, ({ located: places }) =>
            places.pipe(
              Stream.map((next) => MarkPaintMessage.Located({ located: next })),
            ),
          ),
        ),
      ),
      // While the layer shows, the durable highlight stands in the registry.
      !reading.hidden &&
        Subscription.make(
          "shown",
          standing((s) => s.shown),
        ),
      // Each thread's passage, while it stands on these ranges.
      ...[...reading.passages.keys()].map((thread) => words(MARK, thread)),
      Boolean(reading.pending?.ranges.length) &&
        Subscription.make("pending", rangesKey(reading.pending?.ranges), () =>
          standing((s) => s.stand(PENDING, s.reading().pending?.ranges ?? [])),
        ),
      // The thread pointed at lights its words (`pointedAt`); the thread the user is in
      // lights them too.
      words(HOVER, pointed?.id ?? null),
      words(HERE, here),
      // Each element holding a comment's or the draft's words, hidden or shown.
      ...holding(reading).map((element) =>
        Subscription.make("holds", tokenOf(element), () =>
          standing((s) => s.holds(element)),
        ),
      ),
      // Each element's contour, in the states its moments name, and its projection.
      ...[...moments(reading, model)].flatMap(([element, states]) => [
        Subscription.make("mark", [tokenOf(element), states], ([, named]) =>
          standing((s) => s.mark(element, named)),
        ),
        Subscription.make("projected", tokenOf(element), () =>
          standing((s) => s.project(element)),
        ),
      ]),
      hand !== null &&
        Subscription.make("hand", tokenOf(hand), () => standing((s) => s.hand(hand))),
      // A thread with nothing lit on the page marks no row, so a marked row always has
      // its passage lit.
      pointed !== null &&
        marksOf(reading, pointed.id).length > 0 &&
        Subscription.make("row", pointed.id, (id) => standing((s) => s.row(id))),
    ];
  },
  view: (h) => contents(h, []),
});

/** The page's comment marks, which the chrome draws for as long as it stands
 *  (document-root.js). */
export const CommentMarks = Html.component({
  name: "leaf/CommentMarks",
  model: Schema.Null,
  message: Schema.Never,
  reads: { reading: MarkReadingShare },
}).make({
  init: () => null,
  update: {},
  view: (h) => MarkPaint(h, { props: { reading: h.reads.reading } }),
});
