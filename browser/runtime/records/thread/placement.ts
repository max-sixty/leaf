/* Placement for threads: the page's order, which the walks and the marks share, and
   the part of the page a thing stands in (`partOver`).

   On Me groups every item under the part its subject stands in (`partOver` of the
   element it is about): questions, conversations and to-dos alike. A link's preview
   names a place by its own name, else by the part it stands in. So for a thread on a
   whole section, the preview names the section and On Me says where that section
   stands: the preview says what a place is, On Me where it is, and they agree wherever
   a place has no name of its own. */
import { generatedOver } from "../../base/ui-marks.js";
import {
  addressableLabel,
  ownNamingWith,
  titlingHeading,
} from "../../readings/addressable-names.js";
import { addressableWord } from "../../lib/element-word.js";
import { resolveAnchor, sectionOf } from "../../readings/anchor-resolution.js";
import {
  authoredScope,
  documentOutline,
  followWords,
  headed,
  HEADING,
  headingRank,
  inPage,
  leafSurface,
  pageDocument,
  settledAway,
} from "../../readings/passages.js";
import { Atom } from "/vendor/effect-ui.js";
import { agentAtom, documentChangesAtom } from "../../state/semantic-state.js";
import { readPageSourceIndex } from "../../state/widget-output.js";
import { sourceParentsOf, type SourceElement } from "../../readings/authored-tree.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { readingRegionFor } from "../../readings/reading-regions.js";
import { composedParentNode, under, upFrom } from "../../lib/shadow-tree.js";
import { focusElement, type FocusDestination } from "../../dom/focus-targets.js";
import { alreadyShown, fitsWhole } from "../../readings/landing-scroll.js";
import {
  targetElement,
  targetPlace,
  targetSegments,
} from "../../readings/resolved-target.js";
import { passageStart, rangeOf } from "../../readings/passage-geometry.js";
import { livePoint } from "../../readings/pointed-place.js";
import type { ScrollPlacement } from "../../dom/arrival-plan.js";
import {
  type ThreadCollection,
  threadCollectionAtom,
  threadsBySection,
} from "./state.js";
import { threadAttention } from "./workflow.js";
import { anchorPlacement, type Thread } from "./anchor-placement.js";
export type {
  Placement,
  ResolvedTarget,
  Thread,
  ThreadPlacements,
} from "./anchor-placement.js";
// ---------- where a thread stands in the page's order ----------
// The `t` walk steps through threads in the page's order, not the log's. A page is a
// document with a beginning and an end, and the user walks the threads the way they
// walk the prose they are about: the thread on the lede is the first one, the thread on
// the punch list is the last, and t/T and the marks out on the page say the same order.
// Threads, the panel's list, answers a different question, what changed last, and reads
// newest first (panel/threads-controller.ts, `threadsListing`).
//
// Where a thread stands is where the anchor pass resolved its passage to (`placed`) — the
// same resolution the marks are drawn from, so the walk and the page cannot disagree
// about which of two threads comes first. A walk sorts by that placement
// (`byRenderedOrder`), which breaks ties by log order, so two threads on one paragraph
// read in the order they were opened.
//
// A passage this version has rewritten falls back to the element the anchor names, which
// is the whole point of an anchor carrying one: an id survives a rewrite that takes the
// quote down with it, so a thread whose words are gone still belongs where it was about.
// It reads as detached and keeps its place in the page's order, which are two true
// things rather than one true and one lost.
//
// What is left resolves nowhere on the page: a general comment, which names nowhere; an
// anchor whose element this version no longer holds either; and an anchor in another
// thread's message, such as a comment on a widget an agent's reply carries. Such a
// message is drawn in a Leaf surface only while something shows it, and the walk itself
// opens and closes those views, so a place there would move the thread up and down the
// walk between presses and `t` would visit it twice and skip its neighbour. They all go
// after every placed thread, in log order, rather than at some point in the middle.
// Where a thread stands, for every reading of the page's order of threads: both walks'
// steps (`resolveThreadPlace`) and the order of Threads' drafts. A passage a
// widget renders into a declared shadow root is placed inside that root, and the page's
// order is read across those trees (`renderedOrder`, lib/shadow-tree.js), so threads
// inside one widget keep their order among themselves. A place in no tree at all — an
// element a version activation has replaced — is no place, which is the same answer an
// anchor that resolves nowhere gets.
// Each reader here takes `get` (`resolveThreadPlace`, `draftPlace`), and follows
// through it the page as it is presented (`presentDocument`), placement, and what
// settled away; a reading made once passes `readAtom`.
type Placeable = Pick<import("../../../types/domain.js").Thread, "id" | "anchor">;
// What settled away is read whether or not a place stands, since words a decision
// retired stand nowhere (`resolveAnchor`) until the decision is undone.
const pagePlace = (
  get: AtomRead,
  place: Element | null | undefined,
): Element | null => {
  const away = settledAway(get, place);
  return place?.isConnected && !leafSurface(place) && !away ? place : null;
};

/** Where anchor placement puts a thread, saved comment draft, or pending composer on the
 *  page (`records/thread/anchor-placement.js`), read through `get`. */
export const placedThread = anchorPlacement.placedAt;
export const savedDraftPlace = anchorPlacement.savedAt;
export const pendingPlacement = anchorPlacement.pendingAt;
export const followPlacements = anchorPlacement.followPlacements;

// Travel reads the first passage segment or semantic element from canonical placement,
// independently of whether the selected presentation paints a mark. A thread pointed
// into its target is travelled to at the row its own margin row stands by
// (readings/pointed-place.js), which a target taller than the window would otherwise
// leave off screen.
export function threadDestination(id: string) {
  const placement = placedThread(readAtom, id);
  const start = passageStart(targetSegments(placement));
  const where = start.length
    ? rangeOf(start)
    : (targetElement(placement) ?? targetPlace(placement));
  return (
    livePoint(targetElement(placement) ?? targetPlace(placement), placement?.point) ??
    where
  );
}

// Where an arrival at a thread lands: on `target`, a node of the thread's or in its
// card, at the nearest edge, then at the thread's place unless that already shows,
// centred, or by `block`, as `nearest` for a reader beside the page that moves the
// page only as far as the place needs (records/thread/destination.js).
// A part inside a place taller than its room, as a seat's thread can be inside its
// element, skips the second landing, since landing the place would scroll the part
// back out of view. A card stands fixed over the page by its thread's place, so an
// arrival in it, as `m` reaching a question in an agent's answer, lands here too.
export function threadLanding(
  id: string,
  target: FocusDestination | null,
  block: "center" | "nearest" = "center",
) {
  const where = threadDestination(id);
  if (!where) return null;
  const at = target && focusElement(target);
  const scroll: ScrollPlacement[] = [];
  if (at) scroll.push({ at, block: "nearest" });
  const inside =
    at !== null && at !== where && where instanceof Element && under(at, where);
  scroll.push({
    at: where,
    block,
    when: () => !alreadyShown(where, { block }) && !(inside && !fitsWhole(where)),
  });
  return { where, focus: target, scroll };
}

/** Where a thread stands on the authored page: the incremental anchor-placement owner's
 *  resolved element once tracked (falling back to `sectionOf` for detached quotes without
 *  re-resolving), or `resolveAnchor` + `sectionOf` before `anchorPlacement.read()` has
 *  indexed the thread, excluding Leaf's own surfaces and settled-away suggestion slots. */
export function resolveThreadPlace(
  get: AtomRead,
  thread: Placeable | null | undefined,
): Element | null {
  get(documentChangesAtom);
  if (!thread) return null;
  const placed = anchorPlacement.placedAt(get, thread.id);
  if (placed?.place) return pagePlace(get, placed.place);
  if (!thread.anchor) return null;
  if (anchorPlacement.tracks(thread.id))
    return pagePlace(get, sectionOf(thread.anchor));
  return pagePlace(
    get,
    resolveAnchor(thread.anchor)?.place ?? sectionOf(thread.anchor),
  );
}

/** Where a saved comment draft stands on the authored page: anchor placement's resolved
 *  element, falling back to `sectionOf` for detached quotes, excluding Leaf's own
 *  surfaces and settled-away suggestion slots. */
export const draftPlace = (
  get: AtomRead,
  draft: { readonly context: string; readonly anchor: Placeable["anchor"] },
): Element | null => {
  get(documentChangesAtom);
  return pagePlace(
    get,
    savedDraftPlace(get, draft.context)?.place ??
      (draft.anchor ? sectionOf(draft.anchor) : null),
  );
};

export type RegionFiling<T> = Readonly<{
  byNode: ReadonlyMap<Node, readonly T[]>;
  bySource: ReadonlyMap<SourceElement, readonly T[]>;
  byId: ReadonlyMap<string, readonly T[]>;
}>;

/** File `items` once under every ancestor DOM `Node`, `SourceElement`, and `id` above
 *  each item's resolved place (climbing `composedParentNode` and any unmounted `Source`
 *  parents), so regional queries by `Node`, `SourceElement`, or id are O(1). */
export function filedForRegions<T>(
  items: readonly T[],
  atDom: (item: T) => Node | null,
  atSource?: (item: T) => SourceElement | null,
  sourceParents?: ReadonlyMap<SourceElement, SourceElement>,
): RegionFiling<T> {
  const byNode = new Map<Node, T[]>();
  const bySource = new Map<SourceElement, T[]>();
  const byId = new Map<string, T[]>();
  const push = <K>(map: Map<K, T[]>, key: K, item: T) => {
    const held = map.get(key);
    if (held) held.push(item);
    else map.set(key, [item]);
  };
  for (const item of items) {
    const seenSource = new Set<SourceElement>();
    const seenId = new Set<string>();
    const climbSource = (start: SourceElement | null | undefined) => {
      for (
        let cur: SourceElement | undefined = start ?? undefined;
        cur && !seenSource.has(cur);
        cur = sourceParents?.get(cur)
      ) {
        seenSource.add(cur);
        push(bySource, cur, item);
        const id = cur.attrs.id;
        if (id && !seenId.has(id)) {
          seenId.add(id);
          push(byId, id, item);
        }
      }
    };
    const dom = atDom(item);
    if (dom) {
      for (let node: Node | null = dom; node; node = composedParentNode(node)) {
        push(byNode, node, item);
        if (node instanceof Element) {
          const src = node.lfSourceNode as SourceElement | undefined;
          if (src && !seenSource.has(src)) {
            seenSource.add(src);
            push(bySource, src, item);
          }
          if (node.id && !seenId.has(node.id)) {
            seenId.add(node.id);
            push(byId, node.id, item);
          }
        }
      }
      if (sourceParents) {
        for (const src of [...seenSource]) {
          const parent = sourceParents.get(src);
          if (parent && !seenSource.has(parent)) climbSource(parent);
        }
      }
    } else if (atSource) {
      climbSource(atSource(item));
    }
  }
  for (const list of byNode.values()) Object.freeze(list);
  for (const list of bySource.values()) Object.freeze(list);
  for (const list of byId.values()) Object.freeze(list);
  return { byNode, bySource, byId };
}

export function lookupRegion<T>(
  filing: RegionFiling<T>,
  region: ThreadRegion,
  empty: readonly T[],
): readonly T[] {
  if (typeof region === "string") return filing.byId.get(region) ?? empty;
  if ("tag" in region) return filing.bySource.get(region) ?? empty;
  return filing.byNode.get(region) ?? empty;
}

export function hasRegion<T>(filing: RegionFiling<T>, region: ThreadRegion): boolean {
  if (typeof region === "string") return filing.byId.has(region);
  if ("tag" in region) return filing.bySource.has(region);
  return filing.byNode.has(region);
}

export function nodeInRegion(node: Node | null, region: ThreadRegion): boolean {
  if (!node) return false;
  if (typeof region !== "string" && !("tag" in region)) return under(node, region);
  for (let cur: Node | null = node; cur; cur = composedParentNode(cur)) {
    if (!(cur instanceof Element)) continue;
    if (typeof region === "string" ? cur.id === region : cur.lfSourceNode === region)
      return true;
  }
  return false;
}

// `items` filed under each node above where each stands (`at`), in their order: each
// climbs once to the top of the page, shadow trees included.
export function filedAbove<T>(items: readonly T[], at: (item: T) => Node | null) {
  const filed = new Map<Node, T[]>();
  for (const item of items)
    for (let node = at(item); node; node = composedParentNode(node)) {
      const held = filed.get(node);
      if (held) held.push(item);
      else filed.set(node, [item]);
    }
  return filed;
}

/** A filing of the page that every region's reading reads through `get`, made once for
 * all of them by `file`: an atom, which follows the page as it is presented
 * (`presentDocument`) and what `file` reads through it. It stays alive once read, since
 * a reading made once, as a press or a preview makes, would otherwise file the whole
 * page again at each read; it files again only once something it read moves. */
export const pageFiling = <T>(file: (get: AtomRead) => T): Atom.Atom<T> =>
  Atom.make((get) => {
    get(documentChangesAtom);
    return file(get);
  }).pipe(Atom.keepAlive);

type PageThreads = ThreadCollection;
type RegionThreads = PageThreads & {
  readonly places: ReadonlyMap<string, Element>;
};
export type ThreadRegion = Node | string | SourceElement;
const NO_THREADS: readonly Thread[] = Object.freeze([]);
const NO_PLACES: ReadonlyMap<string, Element> = new Map();

// Every placed thread filed once under each ancestor of its resolved element (by DOM
// Node, SourceElement, and id), with one page-wide `places` map (O(items) entries).
const filedThreads = pageFiling((get) => {
  const places = new Map<string, Element>();
  const placed: Thread[] = [];
  for (const thread of get(threadCollectionAtom).threads) {
    const place = resolveThreadPlace(get, thread);
    if (!place) continue;
    places.set(thread.id, place);
    placed.push(thread);
  }
  const sourceParents = sourceParentsOf(readPageSourceIndex(get));
  const regions = filedForRegions(
    placed,
    (thread) => places.get(thread.id) ?? null,
    undefined,
    sourceParents,
  );
  return { regions, places };
});

/** Threads whose anchor names `section` (even when currently unplaced, as in a collapsed
 *  diff gap or inside a message surface), as `threadsBySection` files them, read through
 *  `get`. */
export const threadsInSection = (get: AtomRead, section: string): readonly Thread[] =>
  section ? (get(threadsBySection.atom).get(section) ?? NO_THREADS) : NO_THREADS;

export function readThreads(get: AtomRead): PageThreads;
export function readThreads(get: AtomRead, region: ThreadRegion): RegionThreads;
/** The page's threads, or those whose resolved anchor stands inside `region`, with each
 *  thread's resolved element in `places`, read through `get`. Accepts a live DOM `Node`,
 *  a `SourceElement`, or a region id string; all three read the same filed placement. */
export function readThreads(
  get: AtomRead,
  region?: ThreadRegion,
): PageThreads | RegionThreads {
  const page = get(threadCollectionAtom);
  if (region === undefined) return page;
  const { regions, places: pagePlaces } = get(filedThreads);
  const threads = lookupRegion(regions, region, NO_THREADS);
  let places: ReadonlyMap<string, Element> | null = null;
  return {
    phase: page.phase,
    threads,
    get places() {
      if (places) return places;
      if (!threads.length) return (places = NO_PLACES);
      const scoped = new Map<string, Element>();
      for (const thread of threads) {
        const at = pagePlaces.get(thread.id);
        if (at) scoped.set(thread.id, at);
      }
      return (places = scoped);
    },
  };
}

// A document's own outline: the page's, or a message's markup, which is outlined as the
// page is. Read off the headings the author wrote rather than off <section> nesting,
// because both shapes are in the corpus and a heading is the thing a user navigates by in
// either — a page written as one flow of h2s has an outline just as much as one written
// as nested sections. It is recorded by the walk that reads the document's words
// (readings/passages.js, `outlineFold`), so it holds what that reading holds, in its order:
// declared shadow trees as they draw, a slot's assignment and not its fallback, and none
// of Leaf's chrome. Each stands as long as its document's reading does
// (`documentOutline`).
const outlineOf = (node: Node) => documentOutline(authoredScope(node));
/** The heading after `heading` in its document's outline, or null. */
export function headingAfter(heading: Element) {
  const { outline, at } = outlineOf(heading);
  const index = at.get(heading);
  return index === undefined ? null : (outline[index + 1] ?? null);
}

// What names the part of the page, or of a message's markup, a node stands in: the
// heading over it, else the nearest element holding it that the authoring contract
// names (readings/addressable-names.js, `ownNaming`), or null where none does. On Me's bands
// and a link's preview read it as the header says, and an obligation's arrival
// (records/obligations/view.js, `arrivalRegion`) lands on it.
//
// From the node's innermost container out, the nearest part wins: in each, the last
// heading the reading met before the node that heads that container (readings/passages.js,
// `headed`), else the container's own name by the contract: its declared name, its
// leading heading or disclosure's summary, its caption, or the `aria-label` or <label>
// its author gave it. So a <section> the author wrote names what stands in it before
// its heading, a sub-heading inside it heads what follows the sub-heading, a captioned
// figure or table names what it holds, a region the author labelled is a part, and so is
// a widget its `label` names, such as an option card or a tab. A <strong> names nothing,
// so it makes no part. The contract stops
// short of the document the node stands in and the page's column, whose leading heading
// titles the page, and passes a slot, whose own children are the fallback its
// assignment replaces, and what Leaf generates in the document, whose labels are
// Leaf's. A heading in a `header` or `hgroup` heads what holds that, so a page's title
// in its header heads the page's sections. The container is what "the heading over
// this" means: a question's own heading stands inside the question, so it heads neither
// the question, which it follows, nor the next question, which its container does not
// hold. The question stands in the part around it, which is where On Me groups it; what
// a heading counts as its own also takes in the element it titles
// (`conversationsAbout`). A heading the reader cannot see, as in a tab not selected,
// still heads its part, so a part's name does not change as the page shows or hides it;
// an arrival measures what it lands on and passes one that shows nothing. On the corpus
// page, whose pages stand in tabs with their titles in headers and their last sections
// untitled, the container alone would send every item to the corpus's own title.
//
// Rejected: only a declared name or a leading heading naming a container, while the
// preview names a place by its nearest named holder first (`holderNaming`). The two
// rules disagree under a sub-heading inside a titled section, the preview saying the
// section and On Me the sub-heading; one rule says the sub-heading for both.
//
// The reading records what stood over each element as its walk reached it, so a call
// costs the node's depth: On Me asks it of every item it lists. A node the reading never
// reached, as one the page does not draw, stands as the nearest element it reached does.
//
// The parts are read from the page's reading and the words that name them, which the
// settlements change as well as the page's nodes, so a reader that takes `get` follows
// both (readings/passages.js, `followWords`).
export function partOver(get: AtomRead, node: Element) {
  followWords(get);
  const { over } = outlineOf(node);
  let state = over.get(node);
  for (let at = upFrom(node); state === undefined && at; at = upFrom(at)) {
    const outer = over.get(at);
    if (outer !== undefined) state = { container: at, heading: null, up: outer };
  }
  const scope = authoredScope(node);
  for (let at = state ?? null; at; at = at.up) {
    if (at.heading) return at.heading;
    const { container } = at;
    if (!namesWhatItHolds(container, scope)) continue;
    const naming = ownNamingWith(get, container);
    if (!naming) continue;
    // A heading that titles its container heads what the container holds, and any other
    // name makes the container the part.
    if (!("by" in naming)) return container;
    if (naming.by === node) continue;
    return naming.by.matches(HEADING) ? naming.by : container;
  }
  return null;
}
// Whether the contract's name for `container` names what it holds: short of the document
// it stands in and the page's column, never a slot, and never what Leaf generated there.
const namesWhatItHolds = (container: Element, scope: Element) =>
  container !== scope &&
  container.localName !== "slot" &&
  !(container.localName === "main" && container.parentElement === scope) &&
  !generatedOver(container, scope);

// Every part of the page a node stands in, outermost first: the part over it
// (`partOver`), then the heading of a higher rank over each heading (the outline's
// `above`), else the part over its container, as a reader of the page passes through
// them to reach the node. A heading's own trail leaves it out. Each step costs what
// `partOver` does, so a trail costs its length times that. It is read through `get`, as
// `partOver` reads each part.
export function partTrail(get: AtomRead, node: Element): Element[] {
  followWords(get);
  const over = (at: Element): Element | null => {
    const { above } = outlineOf(at);
    if (!above.has(at)) return partOver(get, at);
    const container = headed(at);
    return above.get(at) ?? (container ? partOver(get, container) : null);
  };
  const trail: Element[] = [];
  for (let part = over(node); part; part = over(part)) trail.unshift(part);
  return trail;
}

type Conversations = {
  threads: number;
  turn: NonNullable<ReturnType<typeof threadAttention>> | null;
};

// ---------- where the open conversations stand ----------
// Gathered once for each reading of the threads and the page, so asking about a place
// costs a lookup, whatever the page holds: under each element, the conversations about
// it or anything it holds; under each heading, those about what it heads, as `partOver`
// reads ownership, its own part and those of the headings below its level; each with
// the turn one owes the user (`threadAttention`), the first found. A heading heads
// itself and the element it titles (readings/addressable-names.js, `titledElement`), so a
// conversation about a heading, or about the whole question or section it titles, is
// its part's, not the part before it.
//
// Rejected: a heading counting only what `partOver` puts under it, which places a
// question in the part around it, so a thread about a whole question counts under the
// heading before the question, and the question's own heading previews none.
//
// One filing of the page (`pageFiling`), which follows the threads, a new value
// whenever any thread's contents change, its turns included; the agent's name the
// turns are said in; and where each stands.
const gatheredConversations = pageFiling((get) => {
  const { threads } = get(threadCollectionAtom);
  const agent = get(agentAtom);
  const inside = new Map<Element, Conversations>();
  const headed = new Map<Element, Conversations>();
  const parents = new Map<Element, Element | null>();
  const add = (map: Map<Element, Conversations>, at: Element, these: Conversations) => {
    const held = map.get(at);
    map.set(
      at,
      held
        ? { threads: held.threads + these.threads, turn: held.turn ?? these.turn }
        : these,
    );
  };
  for (const thread of threads) {
    if (thread.resolved) continue;
    const element = resolveThreadPlace(get, thread);
    if (!element || !inPage(element)) continue;
    const attention = threadAttention(thread, agent);
    const these = {
      threads: 1,
      turn: attention?.turn === "user" ? attention : null,
    };
    for (let at = element as Element | null; at; at = upFrom(at))
      add(inside, at, these);
    for (let at = headingOf(get, element); at; at = parentHeading(get, at, parents))
      add(headed, at, these);
  }
  return { inside, headed };
});
/** The open conversations about `place`: for a heading, about the part it heads; for
 * any other element, about it or anything it holds. Null where there are none. */
export function conversationsAbout(get: AtomRead, place: Element) {
  const { inside, headed } = get(gatheredConversations);
  return (place.matches(HEADING) ? headed : inside).get(place) ?? null;
}
// The heading that heads `element`, the later in the page of two: the first heading met
// climbing the parts over it (`partOver`), and the heading titling the nearest element
// around it that a heading titles (`titlingHeading`). So a thread about a question is
// its heading's, though `partOver` puts the question in the part around it, and a
// sub-heading inside a titled section still heads what follows it there.
function headingOf(get: AtomRead, element: Element): Element | null {
  let over = element.matches(HEADING) ? element : partOver(get, element);
  while (over && !over.matches(HEADING)) over = partOver(get, over);
  let titled: Element | null = null;
  for (let at = element as Element | null; at && !titled; at = upFrom(at))
    titled = at.matches(HEADING) ? at : titlingHeading(at);
  if (!over || !titled) return over ?? titled;
  return over.compareDocumentPosition(titled) & Node.DOCUMENT_POSITION_FOLLOWING
    ? titled
    : over;
}
// The heading whose part holds `heading`'s: the first heading over it at a higher level.
function parentHeading(
  get: AtomRead,
  heading: Element,
  parents: Map<Element, Element | null>,
): Element | null {
  const known = parents.get(heading);
  if (known !== undefined) return known;
  let at = partOver(get, heading);
  while (at && !at.matches(HEADING)) at = partOver(get, at);
  while (at && headingRank(at) >= headingRank(heading))
    at = parentHeading(get, at, parents);
  parents.set(heading, at);
  return at;
}

const subjectLabel = (target: Element) =>
  addressableLabel(target) || addressableWord(target);

// A repeated outline subject needs the nearest named reading region to remain
// distinguishable after a route leaves the page: the name of that region, its context.
// Unique subjects keep the author's own concise name, and take none. Page Map consumes
// this reading so navigation cannot add context that its destination drops. A subject
// is repeated where another of `peers` in the page's outline has its label; the peers
// are counted by label once, so each target's context costs one lookup rather than a
// walk of the others, and a target outside the outline reads no label at all.
export function outlineContexts(
  peers: readonly Element[],
): (target: Element) => string {
  const { at } = documentOutline(pageDocument());
  const labels = new Map<Element, string>();
  const labelOf = (target: Element) => {
    const kept = labels.get(target);
    if (kept !== undefined) return kept;
    const label = subjectLabel(target);
    labels.set(target, label);
    return label;
  };
  const named = new Set(peers.filter((peer) => at.has(peer)));
  const counted = new Map<string, number>();
  for (const peer of named)
    counted.set(labelOf(peer), (counted.get(labelOf(peer)) ?? 0) + 1);
  return (target) => {
    if (!at.has(target)) return "";
    const others = (counted.get(labelOf(target)) ?? 0) - (named.has(target) ? 1 : 0);
    return others > 0 ? regionLabel(target) : "";
  };
}

// The name of the nearest region around a node that has one: a bounded block inside a
// labelled pane is read as part of that pane.
function regionLabel(node: Element) {
  for (
    let region = readingRegionFor(node);
    region;
    region = readingRegionFor(upFrom(region.host))
  ) {
    const label = region.host.getAttribute("aria-label")?.trim();
    if (label) return label;
  }
  return "";
}
