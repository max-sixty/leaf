/* Selection capture, snapping and the last passage the user selected.
 *
 * The selection gesture (page-selection.js) calls `rememberPassage` only at genuine selection gestures, refining
 * a completed pointer selection after snapping. One semantic anchor and direction survive same-page revisions;
 * neither editor selections nor programmatic restoration choose that passage.
 * Restore selection, a row of the page's reached through Go-to (`g v`) and by a finger
 * from the menu, resolves current words through shared travel, refusing a missing or
 * ambiguous passage rather than choosing another occurrence. */
import {
  holdsRange,
  pageRange,
  selectEnds,
  selectionBackward,
  wordsInTree,
} from "../../dom/native-selection.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { COLLAPSE } from "../../state/kernel-facts.js";
import {
  drawnSegments,
  pageWords,
  quoteFrom,
  segmentBlock,
  segmentsIn,
  spanIn,
  wholePage,
} from "../../readings/passages.js";
import { pointAt } from "../../readings/segment-text.js";
import { sentenceUnits, textUnits } from "../../shared/text-alignment.js";
import { anchorForRange, anchoringIsReady } from "../../readings/anchor-resolution.js";
import { takesLetters } from "../../dom/focus-targets.js";
import { focused } from "../../dom/focus.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { selectionAtom } from "../../dom/native-selection.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { Errors, type ErrorsService } from "../../transport/errors.js";
import { closestAcross } from "../../shared/shadow-tree.js";
import { PageNavigation } from "../../records/app-services.js";
import type { Anchor, CapturedAnchor } from "../../readings/anchor-resolution.js";
import { GO_TO_OPEN, runsIf } from "../../dom/keyboard/key-reading.js";
import { pageCommand } from "../../dom/keyboard/key-scopes.js";
import { Command, type Context, Effect } from "/vendor/effect-ui.js";
import type { PageReading } from "../../readings/passages.js";

// Selection and control-context capture use the same durable passage producer. A quote is
// one run of the page's words, so it can hold more than the user selected: the rest of a
// typeset formula, or the rows a filter hides between two they dragged across. The anchor
// then also shows the words they selected (`shown`, server/records/events.md).
export const selectionAnchor = (sel: Selection): CapturedAnchor | null => {
  const range = pageRange(sel);
  const anchor = anchorForRange(range);
  if (!anchor?.quote) return anchor;
  const excerpt = wordsInTree(sel) || quoteFrom(drawnSegments(segmentsIn(range)));
  return excerpt && excerpt !== anchor.quote
    ? { ...anchor, shown: { excerpt } }
    : anchor;
};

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
export type Quoted = Anchor & { quote: string };
/** Whether a selection stores page words: even a one-character quote carries its section
 *  and exact context, so the resolver finds its occurrence without guessing from length. */
export const hasQuote = (anchor: Anchor | CapturedAnchor | null): anchor is Quoted =>
  Boolean(anchor?.quote?.trim());
/** Whether two selections are of the same words, down to the term of a formula they both
 *  quote. */
export const sameWords = (a: Anchor | null, b: Anchor | null) =>
  sameAnchor(a, b) && a?.shown?.excerpt === b?.shown?.excerpt;
/** The words selected on the page, as the passage a comment on them quotes, or null while
 *  none are or anchoring can't quote them yet. */
export const selectedWords = (get: AtomRead) => {
  get(selectionAtom);
  const selection = anchoringIsReady(get) ? pageSelection() : null;
  const anchor = selection && selectionAnchor(selection);
  return hasQuote(anchor) ? anchor : null;
};
// Whether the page holds a selection of its words, as the browser has it now; a reading
// through `get` reads it again as the selection moves (dom/native-selection.js,
// `selectionAtom`).
export const selectsPageWords = (get: AtomRead) => {
  get(selectionAtom);
  return pageSelection() !== null;
};

// The passage last selected, which Restore selection's row reads through `get`, so it
// runs once a passage is remembered.
const previous = createStateAtom<{ anchor: Anchor; backward: boolean } | null>(null);
/** Keeps the passage a genuine selection gesture leaves selected. */
export const rememberPassage = (selection = pageSelection()) => {
  if (!anchoringIsReady() || !selection || takesLetters(focused(readAtom))) return;
  const anchor = selectionAnchor(selection);
  if (anchor?.quote) previous.set({ anchor, backward: selectionBackward(selection) });
};
async function restoreSelection(
  restore: Context.Service.Shape<typeof PageNavigation>["restoreSelection"],
  errors: ErrorsService,
) {
  const saved = previous.peek();
  if (!saved) return;
  const intent = retainUserIntent();
  const restored = await restore(saved.anchor, {
    backward: saved.backward,
    intent,
  });
  if (!restored && intent())
    errors.raiseError("The selected passage is unavailable on this version");
}
class RestoreSelection extends Command.Service<RestoreSelection>()(
  "leaf/RestoreSelection",
  { args: {} },
) {}
export const restoreSelectionCommand = RestoreSelection.toLayer(
  Effect.gen(function* () {
    const { restoreSelection: restore } = yield* PageNavigation;
    const errors = yield* Errors;
    return () => Effect.sync(() => void restoreSelection(restore, errors));
  }),
);
export const RestoreSelectionKeys = pageCommand(
  "RestoreSelectionKeys",
  (get) => {
    const held = get(previous.atom) !== null;
    return {
      command: "selection.restore",
      title: "Restore selection",
      keys: [],
      through: { command: GO_TO_OPEN, binding: "v" },
      does: runsIf(held),
      ...(held && { touch: { words: "Restore selection" } }),
    };
  },
  () => RestoreSelection.make({}),
);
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
// (page-selection.js, where a drag that left the document is put back to what it had
// inside it).
export const leftThePage = (sel = getSelection()) =>
  drawn(sel) && !endsInPage(sel, sel.focusNode);
// A drag stops where the hand stopped, not where the user aimed: a release two glyphs
// short of a word's end meant the word, and the capture would store the fragment as if
// the fragment were the point. The pointer path therefore grows outward to word
// boundaries. When those words are also the opening and closing words of a sentence,
// the same pass includes its surrounding punctuation. A shorter phrase remains a
// phrase. Keyboard selections never come here: shift-arrow is the user being precise.
//
// One end, because the two are the same question asked at two places, and the words are
// read in the indexed text every other reading of the page uses. That is what keeps a
// snap from claiming what the capture would refuse: a word never continues across a
// fence, and never across a block seam, which is where the collapse writes the space the
// markup doesn't hold. One seam is snapping's own, past what the collapse knows: where
// machine-placed words (data-lf-gen) stand flush against the author's — a chip row is
// written with no space after the title it follows — the two runs read as one word, and
// growing across that seam would hand a selection of the chip the title too.
//
// Asked of two points of the page reading (`pointAt`), by the block and the generated
// element (`gen`) their segments carry.
const sameRun = (left: ReturnType<typeof pointAt>, right: ReturnType<typeof pointAt>) =>
  left !== null &&
  right !== null &&
  segmentBlock(left.segment) === segmentBlock(right.segment) &&
  left.segment.gen === right.segment.gen;

// An EDGE in the reading: a position inside it that holds no character.
const edgeAt = (reading: PageReading, i: number) =>
  i >= 0 && i < reading.raw.length && pointAt(reading, i) === null;

/** A segmentation result must map to the exact reading it was segmented from. */
function rawOffset(positions: readonly number[], at: number) {
  const offset = positions[at];
  if (offset === undefined)
    throw new Error("A snapped passage boundary left its source reading");
  return offset;
}

// A word taken out (`<del>`) stands flush against the one put in its place (`<ins>`), so a
// word ends where an edit does. A sentence runs through its edits.
const editAround = (part: ReturnType<typeof pointAt>) =>
  part?.node.parentElement?.closest("del, ins");

function snapOut(reading: PageReading, at: number, back: boolean) {
  const { raw, fences } = reading;
  const behind = fences.filter((f) => f <= at).at(-1) ?? 0;
  const ahead = fences.find((f) => f >= at) ?? raw.length;
  // An EDGE's neighbors are the nearest characters, not the nearest cells: an empty
  // text node is an empty segment, which puts two EDGEs flush, and every reader of the
  // reading's points steps over its edges.
  const joined = (i: number) => {
    if (!edgeAt(reading, i)) return true;
    let a = i - 1;
    while (edgeAt(reading, a)) a--;
    let b = i + 1;
    while (edgeAt(reading, b)) b++;
    const [left, right] = [pointAt(reading, a), pointAt(reading, b)];
    return sameRun(left, right) && editAround(left) === editAround(right);
  };
  const inRun = (i: number) => !/\s/.test(raw.charAt(i)) && joined(i);
  let lo = at;
  while (lo > behind && inRun(lo - 1)) lo--;
  let hi = at;
  while (hi < ahead && inRun(hi)) hi++;
  let run = "";
  let boundary = 0; // the end's own index within `run`
  const from = []; // from[i] = the raw index run[i] came from; an EDGE holds no character
  for (let i = lo; i < hi; i++) {
    if (edgeAt(reading, i)) continue;
    if (i < at) boundary++;
    from.push(i);
    run += raw[i];
  }
  const word = textUnits.segment(run).containing(boundary);
  if (!word || word.index >= boundary || !word.isWordLike) return at;
  return back
    ? rawOffset(from, word.index)
    : rawOffset(from, word.index + word.segment.length - 1) + 1;
}

// Sentence segmentation reads one passage cell inside one rendered block. Authored line
// wraps collapse to spaces, and edges between inline text nodes disappear. `from` keeps
// the path back to the DOM reading. A declared generated label is a separate speaking run
// even when it sits flush inside the same block.
function snapSentence(reading: PageReading, lo: number, hi: number): [number, number] {
  const { raw, fences } = reading;
  const point = (i: number) => pointAt(reading, i);
  const first = point(lo);
  const last = point(hi - 1);
  if (!first || !last) return [lo, hi];
  // Sentence punctuation is prose structure. In code, the same glyphs are syntax:
  // the closing brace and quote after a selected interpolation are not part of the
  // expression the user selected. Token highlighting makes that boundary especially
  // visible by putting the delimiters in their own text nodes, but the semantic answer
  // is the same for plain and highlighted code.
  if (closestAcross(first.node, "pre,code")) return [lo, hi];

  const belongs = (part: ReturnType<typeof pointAt>) => sameRun(first, part);
  if (!belongs(last) || fences.some((f) => f > lo && f < hi)) return [lo, hi];
  for (let at = lo; at < hi; at++) {
    const part = point(at);
    if (part && !belongs(part)) return [lo, hi];
  }

  const behind = fences.filter((f) => f <= lo).at(-1) ?? 0;
  const ahead = fences.find((f) => f >= hi) ?? raw.length;
  const inScope = (at: number) => {
    const part = point(at);
    if (part) return belongs(part);
    let before = at - 1;
    while (before >= behind && edgeAt(reading, before)) before--;
    let after = at + 1;
    while (after < ahead && edgeAt(reading, after)) after++;
    return belongs(point(before)) && belongs(point(after));
  };

  let start = lo;
  while (start > behind && inScope(start - 1)) start--;
  let stop = hi;
  while (stop < ahead && inScope(stop)) stop++;

  let text = "";
  let selectedStart = 0;
  let selectedStop = 0;
  const from = [];
  let inWhitespace = false;
  for (let at = start; at < stop; at++) {
    if (edgeAt(reading, at)) continue;
    const character = raw.charAt(at).replace(COLLAPSE, " ");
    const whitespace = character === " ";
    if (whitespace && inWhitespace) continue;
    inWhitespace = whitespace;
    if (at < lo) selectedStart++;
    if (at < hi) selectedStop++;
    from.push(at);
    text += character;
  }

  const sentences = [...sentenceUnits.segment(text)];
  const atStart = sentences.find(
    (sentence) =>
      sentence.index <= selectedStart &&
      selectedStart < sentence.index + sentence.segment.length,
  );
  const atStop = sentences.find(
    (sentence) =>
      sentence.index < selectedStop &&
      selectedStop <= sentence.index + sentence.segment.length,
  );
  const edges = (sentence: Intl.SegmentData | undefined) => {
    if (!sentence) return null;
    const words = [...textUnits.segment(sentence.segment)].filter(
      (part) => part.isWordLike,
    );
    const [first, ...rest] = words;
    if (!first) return null;
    const last = rest.reduce((_, word) => word, first);
    const firstWord = first.index;
    const lastWord = last.index + last.segment.length;
    const leading = sentence.segment.slice(0, firstWord).match(/\p{P}+$/u)?.[0] ?? "";
    const trailing = sentence.segment.slice(lastWord).match(/^\p{P}+/u)?.[0] ?? "";
    return {
      contentStart: sentence.index + firstWord - leading.length,
      contentStop: sentence.index + lastWord + trailing.length,
      firstWord: sentence.index + firstWord,
      lastWord: sentence.index + lastWord,
    };
  };

  let snappedStart = selectedStart;
  const startEdges = edges(atStart);
  if (
    startEdges &&
    selectedStart >= startEdges.contentStart &&
    selectedStart <= startEdges.firstWord
  )
    snappedStart = startEdges.contentStart;

  let snappedStop = selectedStop;
  const stopEdges = edges(atStop);
  if (
    stopEdges &&
    selectedStop >= stopEdges.lastWord &&
    selectedStop <= stopEdges.contentStop
  )
    snappedStop = stopEdges.contentStop;

  return [
    snappedStart === selectedStart ? lo : rawOffset(from, snappedStart),
    snappedStop === selectedStop ? hi : rawOffset(from, snappedStop - 1) + 1,
  ];
}
// An end the snap didn't move keeps the boundary the browser gave it: a drag out into
// chrome ends past the last quotable character, and rewriting that end from the reading
// would pull the visible selection off words the user chose to cover. The gesture's
// direction survives too, or the shift-click that next extends the selection would
// extend it from the wrong end.
export function snapSelection() {
  if (!anchoringIsReady()) return;
  const sel = pageSelection();
  if (!sel) return;
  const range = pageRange(sel);
  const segments = segmentsIn(range);
  if (!segments.length) return;
  const reading = wholePage();
  const [start, stop] = spanIn(reading, segments);
  const [lo, hi] = snapSentence(
    reading,
    snapOut(reading, start, true),
    snapOut(reading, stop, false),
  );
  if (lo === start && hi === stop) return;
  const boundary = (offset: number, end: boolean): [Node, number] => {
    const point = pointAt(reading, offset);
    if (!point) throw new Error("A snapped passage boundary no longer names page text");
    return [point.node, point.offset + Number(end)];
  };
  const from: [Node, number] =
    lo === start ? [range.startContainer, range.startOffset] : boundary(lo, false);
  const to: [Node, number] =
    hi === stop ? [range.endContainer, range.endOffset] : boundary(hi - 1, true);
  if (selectionBackward(sel, range)) selectEnds(to, from);
  else selectEnds(from, to);
}
