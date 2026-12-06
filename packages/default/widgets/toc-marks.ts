/* Where the page's On Me items, its other open threads, its search matches and, while
 * the changes view is on, its changes stand along the contents: how many of each the
 * section each row leads holds.
 *
 * A row's section is its stretch of the page, as the map draws it: from its destination
 * (lf-toc.js), the element its heading titles or an identified one inside that, to the
 * next row's. An item counts in the row whose stretch holds its start, so a thread about
 * a whole question or the section around it counts in the question's row, as does a
 * paragraph after the question before the next heading. A heading the outline leaves out,
 * past `max-level`, starts no stretch, so what stands under it counts in the row above.
 * Anything before the first section's destination belongs to the start row.
 *
 * Single-tree Effect UI:
 * - `sourceSectionMarks` computes per-section `onMe`, `threads`, and `changes` purely
 *   over `Source` (`SourceElement` preorder indexing) without touching the DOM or writing
 *   heading `id`s.
 * - `sectionMarks` remains exported for DOM-based callers and tests.
 * - `createSectionSearchMatcher` maps live `PageSearch` `StaticRange`s to section indices. */
import { hostIn, under } from "/runtime/lib/shadow-tree.js";
import { counted } from "/runtime/lib/words.js";
import type { SourceElement } from "/runtime/effect-widget.js";
import { makeSearchIndex, rangeStartNode, type SearchIndex } from "./search-counts.js";

export type SectionMarks = {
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

export type SourceMarkedSection = Readonly<{
  heading: SourceElement | null;
  destination: SourceElement;
}>;

export type SourceMarkedReadings = Readonly<{
  threads: {
    readonly threads: readonly {
      readonly id?: string;
      readonly resolved?: unknown;
      readonly anchor?: {
        readonly section?: string | null;
        readonly quote?: string | null;
      } | null;
      readonly attention?: {
        readonly id?: string;
        readonly next_actor?: string | null;
      } | null;
    }[];
  };
  onMe: {
    readonly user: readonly {
      readonly id?: string;
      readonly source?:
        | { readonly kind: "widget"; readonly id: string }
        | {
            readonly kind: "update" | "todo";
            readonly id: string;
            readonly subject?: { readonly kind: string; readonly id?: string } | null;
          }
        | { readonly kind: string; readonly id?: string }
        | null;
      readonly thread?: string | null;
    }[];
  };
  changes: readonly {
    readonly blocks: readonly Element[];
    readonly at: Element;
    readonly gap: "before" | "after" | "in" | null;
  }[];
}>;

function createSectionIndex(scope: Element, sections: readonly MarkedSection[]) {
  const starts = sections
    .slice(1)
    .map((row, offset) => ({ index: offset + 1, row, at: firstWord(row.destination) }));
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

export type SectionSearchMatcher = SearchIndex & {
  sectionOf(match: StaticRange): number;
};

/** Build a reusable O(log S) section matcher for page search `StaticRange`s in `scope`. */
export function createSectionSearchMatcher(
  scope: Element,
  sections: readonly MarkedSection[],
): SectionSearchMatcher {
  if (!sections.length) {
    return {
      ...makeSearchIndex(0, () => -1),
      sectionOf: () => -1,
    };
  }
  const { nodeIndex } = createSectionIndex(scope, sections);
  const sectionOf = (match: StaticRange): number => {
    const node = rangeStartNode(match);
    return under(node, scope) ? nodeIndex(node) : -1;
  };
  return {
    ...makeSearchIndex(sections.length, sectionOf),
    sectionOf,
  };
}

/** Pure `Source`-tree section mark computation: maps every `SourceElement` and authored
 *  `id` inside `scope` to its section index in one preorder pass, then tallies `onMe`,
 *  `threads`, and `changes` per section index without touching the DOM. */
export function sourceSectionMarks(
  scope: SourceElement,
  sections: readonly SourceMarkedSection[],
  { threads, onMe, changes }: SourceMarkedReadings,
): readonly { threads: number; onMe: number; changes: number }[] {
  const counts = sections.map(() => ({ threads: 0, onMe: 0, changes: 0 }));
  if (!sections.length) return counts;

  const destinationIndex = new Map<SourceElement, number>();
  for (let i = 1; i < sections.length; i++) {
    destinationIndex.set(sections[i]!.destination, i);
  }

  const nodeSection = new Map<SourceElement, number>();
  const nodeBeforeSection = new Map<SourceElement, number>();
  const nodeEndSection = new Map<SourceElement, number>();
  const idSection = new Map<string, number>();

  let current = 0;
  const visit = (node: SourceElement) => {
    const before = current;
    const starts = destinationIndex.get(node);
    if (starts !== undefined) current = starts;
    nodeBeforeSection.set(node, before);
    nodeSection.set(node, current);
    if (node.attrs.id) idSection.set(node.attrs.id, current);
    if (node.tag !== "template" && !node.opaque) {
      for (const child of node.children) {
        if (typeof child !== "string") visit(child);
      }
    }
    nodeEndSection.set(node, current);
  };
  visit(scope);

  for (const thread of threads.threads) {
    if (thread.resolved || thread.attention?.next_actor === "user") continue;
    const sectionId = thread.anchor?.section;
    const idx = sectionId ? idSection.get(sectionId) : undefined;
    if (idx !== undefined) counts[idx]!.threads += 1;
  }

  const threadsById = new Map(
    threads.threads
      .filter((thread) => Boolean(thread.id))
      .map((thread) => [thread.id!, thread] as const),
  );
  for (const item of onMe.user) {
    const src = item.source;
    const targetId =
      src?.kind === "widget"
        ? src.id
        : src && "subject" in src && src.subject?.id
          ? src.subject.id
          : item.thread
            ? (threadsById.get(item.thread)?.anchor?.section ?? undefined)
            : undefined;
    const idx = targetId ? idSection.get(targetId) : undefined;
    if (idx !== undefined) counts[idx]!.onMe += 1;
  }

  const sourceOfElement = (element: Element | null): SourceElement | undefined => {
    for (let at: Element | null = element; at; at = at.parentElement) {
      const src = (at as Element & { lfSourceNode?: SourceElement }).lfSourceNode;
      if (src && nodeSection.has(src)) return src;
    }
    return undefined;
  };

  for (const change of changes) {
    const touched = new Set<number>();
    if (change.blocks.length) {
      for (const block of change.blocks) {
        const src = sourceOfElement(block);
        const idx = src
          ? nodeSection.get(src)
          : block.id
            ? idSection.get(block.id)
            : undefined;
        if (idx !== undefined) touched.add(idx);
      }
    } else {
      const src = sourceOfElement(change.at);
      const idx = src
        ? change.gap === "before"
          ? nodeBeforeSection.get(src)
          : nodeEndSection.get(src)
        : change.at.id
          ? idSection.get(change.at.id)
          : undefined;
      if (idx !== undefined) touched.add(idx);
    }
    for (const idx of touched) counts[idx]!.changes += 1;
  }

  return counts;
}

/** DOM-based section marks (retained for DOM callers and `toc-marks.test.mjs`). */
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

const follows = (at: Node, node: Node) =>
  Boolean(at.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);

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
