/* Compiled from toc-marks.ts by build/typescript.mjs; edit that file. */ /* Where the page's On Me items, its other open threads, its search matches and, while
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
 * - `sourceSectionMarks` computes per-section `onMe`, `threads`, and `changes` over
 *   `Source` (`SourceElement` preorder indexing) using canonical resolved placements
 *   without touching or mutating heading `id`s.
 * - `createSectionSearchMatcher` maps live `PageSearch` `StaticRange`s to section indices. */
import { hostIn, under } from "/runtime/lib/shadow-tree.js";
import { counted } from "/runtime/lib/words.js";

import { drawnFrom } from "/runtime/widget-api.js";
import { makeSearchIndex, rangeStartNode,                  } from "./search-counts.js";






















































function createSectionIndex(scope         , sections                          ) {
  const starts = sections
    .slice(1)
    .map((row, offset) => ({ index: offset + 1, row, at: firstWord(row.destination) }));
  const indexAt = (node      , strictly = false)         => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const at = starts[middle]?.at        ;
      if (at === node ? !strictly : follows(at, node)) low = middle + 1;
      else high = middle;
    }
    return starts[low - 1]?.index ?? 0;
  };
  const nodeIndex = (node      )         => {
    const target = hostIn(node, scope.getRootNode()) ?? node;
    return indexAt(target instanceof Element ? firstWord(target) : target);
  };
  return { indexAt, nodeIndex };
}





/** Build a reusable O(log S) section matcher for page search `StaticRange`s in `scope`. */
export function createSectionSearchMatcher(
  scope         ,
  sections                          ,
)                       {
  if (!sections.length) {
    return {
      ...makeSearchIndex(0, () => -1),
      sectionOf: () => -1,
    };
  }
  const { nodeIndex } = createSectionIndex(scope, sections);
  const sectionOf = (match             )         => {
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
  scope               ,
  sections                                ,
  { threads, onMe, changes }                      ,
)                                                                {
  const counts = sections.map(() => ({ threads: 0, onMe: 0, changes: 0 }));
  if (!sections.length) return counts;

  const destinationIndex = new Map                       ();
  for (let i = 1; i < sections.length; i++) {
    destinationIndex.set(sections[i] .destination, i);
  }

  const nodeSection = new Map                       ();
  const nodeBeforeSection = new Map                       ();
  const nodeEndSection = new Map                       ();
  const idSection = new Map                ();

  let current = 0;
  const visit = (node               ) => {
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

  const sourceOfElement = (element                )                            => {
    for (let at                 = element; at; at = at.parentElement) {
      const src = drawnFrom(at);
      if (src && nodeSection.has(src)) return src;
    }
    return undefined;
  };

  const sectionForElement = (
    element                            ,
  )                     => {
    if (!element) return undefined;
    const src = sourceOfElement(element);
    if (src) return nodeSection.get(src);
    for (let at                 = element; at; at = at.parentElement) {
      if (at.id && idSection.has(at.id)) return idSection.get(at.id);
    }
    return undefined;
  };

  for (const thread of threads.threads) {
    if (thread.resolved || thread.attention?.next_actor === "user") continue;
    const place = thread.id ? threads.places?.get(thread.id) : undefined;
    const idx =
      sectionForElement(place) ??
      (thread.anchor?.section ? idSection.get(thread.anchor.section) : undefined);
    if (idx !== undefined) counts[idx] .threads += 1;
  }

  const threadsById = new Map(
    threads.threads
      .filter((thread) => Boolean(thread.id))
      .map((thread) => [thread.id , thread]         ),
  );
  for (const item of onMe.user) {
    const place = item.id ? onMe.places?.get(item.id) : undefined;
    let idx = sectionForElement(place);
    if (idx === undefined) {
      const src = item.source;
      const targetId =
        src?.kind === "widget"
          ? src.id
          : src && "subject" in src && src.subject?.id
            ? src.subject.id
            : item.thread
              ? (threadsById.get(item.thread)?.anchor?.section ?? undefined)
              : undefined;
      if (targetId) idx = idSection.get(targetId);
    }
    if (idx !== undefined) counts[idx] .onMe += 1;
  }

  for (const change of changes) {
    const touched = new Set        ();
    if (change.blocks.length) {
      for (const block of change.blocks) {
        const idx = sectionForElement(block);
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
    for (const idx of touched) counts[idx] .changes += 1;
  }

  return counts;
}

/** What a section's marks say, in the words its link's tooltip shows them in, or ""
 *  for none: "3 matches · 1 waiting on me · 2 threads · 1 change". */
export function marksWords(marks                          ) {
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

const follows = (at      , node      ) =>
  Boolean(at.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);

function firstWord(element         )       {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (node.textContent?.trim()) return node;
  return element;
}
