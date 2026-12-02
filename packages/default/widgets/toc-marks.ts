/* Where the page's On Me items, its other open threads, its search matches and, while
 * the changes view is on, its changes stand along the contents: how many of each the
 * section each row leads holds.
 *
 * A row's section is its stretch of the page, as the map draws it: from its destination
 * (lf-toc.js), the element its heading titles or an identified one inside that
 * (`titledElement`), to the next row's. An item counts in the row whose stretch holds
 * its first word, so a thread about a whole question or the section around it counts
 * in the question's row, as does a paragraph after the question before the next
 * heading, which the map marks as part of that row while the reader is on it. A heading
 * the outline leaves out, past `max-level`, starts no stretch, so what stands under it
 * counts in the row above. Anything before the first section's destination belongs to
 * the start row. Items outside the document the outline covers count nowhere, and one
 * inside a widget's shadow tree stands where its host does.
 *
 * On Me is a higher level than threads. On Me items are the actionable On Me queue rows
 * that the outline's document holds (`readObligations(scope)`), each placed at the
 * element the runtime already resolved in `places`, matching the panel badge and On Me
 * walk (including quote-only and broader-section quoted threads). Remaining open
 * anchored threads from `readThreads(scope)` (those whose `attention?.next_actor` is
 * not `"user"`) count as threads at their resolved `places` element; once an On Me
 * thread is answered while staying open, it leaves `onMe` and counts as a thread in the
 * same section. A change counts
 * once in each section its blocks stand in, and a removal in the section it was taken from,
 * by where its gap stands: a paragraph taken from a section's end, whose gap stands
 * before the next section's heading, counts in the section that held it. Search matches
 * (`createSectionSearchMatcher`) count each `StaticRange` in the stretch holding its
 * start node, so bare text after a nested heading counts in that heading's row and a
 * match inside a shadow tree counts at its host.
 *
 * Rejected: counting each item under the first row met climbing the parts over it
 * (`partOver`), the rule On Me groups by, which puts a question in the part around it,
 * so a thread about a whole question counted in the row above, and a paragraph after a
 * question in a different row from the map's.
 *
 * Each item costs a binary search over the rows, comparing positions in the document. */
import { hostIn, under } from "/runtime/lib/shadow-tree.js";
import { counted } from "/runtime/lib/words.js";

type SectionMarks = {
  threads: number;
  onMe: number;
  changes: number;
  matches?: number;
};
type MarkedSection = { heading: Element | null; destination: Element };
type MarkedReadings = {
  threads: {
    readonly threads: readonly {
      id?: string;
      resolved?: unknown;
      attention?: { id?: string; next_actor?: string | null } | null;
    }[];
    readonly places: ReadonlyMap<string, Element>;
  };
  onMe: {
    readonly user: readonly { id?: string }[];
    readonly places: ReadonlyMap<string, Element>;
  };
  changes: readonly {
    blocks: readonly Element[];
    at: Element;
    gap: "before" | "after" | "in" | null;
  }[];
};

function createSectionIndex(scope: Element, sections: readonly MarkedSection[]) {
  // Each row's stretch starts at its destination's first word, in the page's order,
  // which the outline's order keeps: a heading's destination never holds an earlier one.
  const starts = sections
    .slice(1)
    .map((row, offset) => ({ index: offset + 1, row, at: firstWord(row.destination) }));
  // The row index whose stretch holds `node`: the last starting at it or before it, or
  // with `strictly`, before it.
  const indexAt = (node: Node, strictly = false): number => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const at = starts[middle]?.at as Node;
      if (at === node ? !strictly : follows(at, node)) low = middle + 1;
      else high = middle;
    }
    return starts[low - 1]?.index ?? 0;
  };
  const nodeIndex = (node: Node): number => {
    const target = hostIn(node, scope.getRootNode()) ?? node;
    return indexAt(target instanceof Element ? firstWord(target) : target);
  };
  return { indexAt, nodeIndex };
}

export type SectionSearchMatcher = {
  count(matches: readonly StaticRange[]): readonly number[];
  countFrom(
    matches: readonly StaticRange[],
    previous: readonly number[],
    from: number,
  ): readonly number[];
  sectionOf(match: StaticRange): number;
};

/** Build a reusable O(log S) section matcher for page search `StaticRange`s in `scope`. */
export function createSectionSearchMatcher(
  scope: Element,
  sections: readonly MarkedSection[],
): SectionSearchMatcher {
  if (!sections.length) {
    return {
      sectionOf: () => -1,
      count: () => [],
      countFrom: () => [],
    };
  }
  const { nodeIndex } = createSectionIndex(scope, sections);
  const sectionOf = (match: StaticRange): number => {
    const node = rangeStartNode(match);
    return under(node, scope) ? nodeIndex(node) : -1;
  };
  const countFrom = (
    matches: readonly StaticRange[],
    previous: readonly number[],
    from: number,
  ): readonly number[] => {
    const counts = previous.slice();
    for (let i = from; i < matches.length; i++) {
      const index = sectionOf(matches[i]!);
      if (index >= 0) counts[index] = (counts[index] ?? 0) + 1;
    }
    return counts;
  };
  return {
    sectionOf,
    count(matches: readonly StaticRange[]): readonly number[] {
      return countFrom(matches, new Array<number>(sections.length).fill(0), 0);
    },
    countFrom,
  };
}

/** Each section's marks, by its heading (the start row's may be null), for those that
 *  hold any: from the document's threads (`readThreads(scope)`), the obligations waiting
 *  on the user its document holds (`readObligations(scope)`), and
 *  the comparison's changes in it (`comparisonChanges(scope)`).
 * @param scope the document the outline covers
 * @param sections the outline's rows, the start row first */
export function sectionMarks(
  scope: Element,
  sections: readonly MarkedSection[],
  { threads, onMe, changes }: MarkedReadings,
): Map<Element | null, { threads: number; onMe: number; changes: number }> {
  const [start] = sections;
  const marks = new Map<
    Element | null,
    { threads: number; onMe: number; changes: number }
  >();
  if (!start) return marks;
  const { indexAt, nodeIndex } = createSectionIndex(scope, sections);
  const rowFor = (element: Element) => sections[nodeIndex(element)] ?? start;
  // The row a removal was taken from: the one holding the last word its gap stands after
  // or in, and for a gap before an element, the one holding what stands before that
  // element's first word, which is not the row an element opens.
  const removedFrom = ({ at, gap }: MarkedReadings["changes"][number]) => {
    const element = (hostIn(at, scope.getRootNode()) ?? at) as Element;
    const index =
      gap === "before" ? indexAt(firstWord(element), true) : indexAt(lastWord(element));
    return sections[index] ?? start;
  };
  const count = (row: MarkedSection, kind: "threads" | "onMe" | "changes") => {
    const held = marks.get(row.heading) ?? { threads: 0, onMe: 0, changes: 0 };
    held[kind] += 1;
    marks.set(row.heading, held);
  };

  for (const thread of threads.threads) {
    if (thread.resolved || thread.attention?.next_actor === "user") continue;
    const element = thread.id ? threads.places.get(thread.id) : null;
    if (element && under(element, scope)) count(rowFor(element), "threads");
  }
  for (const item of onMe.user) {
    const element = item.id ? onMe.places.get(item.id) : null;
    if (element && under(element, scope)) count(rowFor(element), "onMe");
  }
  for (const change of changes) {
    const touched = new Set(
      change.blocks.length ? change.blocks.map(rowFor) : [removedFrom(change)],
    );
    for (const row of touched) count(row, "changes");
  }
  return marks;
}

/** What a section's marks say, in the words its link's preview shows them in, or ""
 *  for none: "3 matches · 1 waiting on me · 2 threads · 1 change". */
export function marksWords(marks: SectionMarks | undefined) {
  if (!marks) return "";
  return [
    marks.matches ? counted(marks.matches, "match", "matches") : "",
    marks.onMe ? `${marks.onMe} waiting on me` : "",
    marks.threads ? counted(marks.threads, "thread") : "",
    marks.changes ? counted(marks.changes, "change") : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function rangeStartNode(range: StaticRange): Node {
  const { startContainer, startOffset } = range;
  if (startContainer.nodeType === Node.ELEMENT_NODE)
    return startContainer.childNodes[startOffset] ?? startContainer;
  return startContainer;
}

// Whether `node` stands after `at` in the page, inside it included.
const follows = (at: Node, node: Node) =>
  Boolean(at.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
// The element's first and last words, or the element where it has none.
function firstWord(element: Element): Node {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (node.textContent?.trim()) return node;
  return element;
}
function lastWord(element: Element): Node {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.lastChild(); node; node = walker.previousNode())
    if (node.textContent?.trim()) return node;
  return element;
}
