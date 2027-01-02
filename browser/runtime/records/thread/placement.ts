/* Placement for threads: the page's order, which the walks and the marks share, and
   the part of the page a thing stands in (`partOver`).

   A question's line in Questions that would say nothing more names the part its question
   stands in (`partOver`), and a link's preview names a place by its own name, else by
   that part. */
import { drawnFrom, generatedOver } from "../../base/ui-marks.js";
import {
  addressableLabel,
  addressableLabelWith,
  ownName,
  titlingHeading,
  kindWord,
  ownNamingWith,
} from "../../readings/addressable-names.js";
import { inlineText } from "../../lib/inline.js";
import {
  elementOf,
  placeAmong,
  resolveAnchor,
} from "../../readings/anchor-resolution.js";
import {
  authoredScope,
  documentOutline,
  followFiling,
  headed,
  headingBefore,
  HEADING,
  headingRank,
  holder,
  inPage,
  leafSurface,
  pageDocument,
  settledAway,
} from "../../readings/passages.js";
import { Atom } from "/vendor/effect-ui.js";
import { agentAtom } from "../../state/semantic-state.js";
import { readPageSourceIndex } from "../../state/widget-output.js";
import type { SourceElement } from "../../state/page-source.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { readingRegionFor } from "../../readings/reading-regions.js";
import { queryAllUnder } from "../../dom/shadow.js";
import { under, upFrom } from "../../lib/composed-tree.js";
import { builtIn, composedParentNode } from "../../shared/shadow-tree.js";
import { focusElement, type FocusDestination } from "../../dom/focus-targets.js";
import { layoutWindow, placeBox } from "../../dom/geometry.js";
import { windowHoldsCard } from "../../readings/content-layout.js";
import {
  alreadyShown,
  fitsRun,
  fitsWhole,
  landsStill,
  runsPast,
} from "../../readings/landing-scroll.js";
import { offFlow } from "../../readings/off-flow.js";
import {
  targetElement,
  targetPlace,
  targetRange,
  targetSegments,
} from "../../readings/resolved-target.js";
import { passageStart, rangeOf } from "../../readings/passage-geometry.js";
import { livePoint } from "../../readings/anchor-line.js";
import {
  landingNode,
  type LandingTarget,
  type ScrollPlacement,
} from "../../dom/arrival-plan.js";
import {
  type ThreadCollection,
  threadCollectionAtom,
  threadsBySection,
} from "./state.js";
import { threadLeading } from "./workflow.js";
import type { ThreadPart } from "./destination.js";
import {
  placedThread,
  placesThread,
  savedDraftPlace,
  type Thread,
} from "./anchor-placement.js";
export type { Placement, Thread } from "./anchor-placement.js";
// ---------- where a thread stands in the page's order ----------
// The `t` walk steps through threads in the page's order, not the log's. A page is a
// document with a beginning and an end, and the user walks the threads the way they
// walk the prose they are about: the thread on the lede is the first one, the thread on
// the punch list is the last, and t/T and the marks out on the page say the same order.
// Threads, the panel's list, answers a different question, what changed last, and reads
// newest first (panel/threads.ts, `threadsListing`).
//
// Where a thread stands is where the anchor pass resolved its passage to (`placed`) — the
// same resolution the marks are drawn from, so the walk and the page cannot disagree
// about which of two threads comes first. A walk sorts by that placement
// (`byRenderedOrder`), which breaks ties by log order, so two threads on one paragraph
// read in the order they were opened.
//
// A passage this revision has rewritten falls back to the element the anchor names,
// which is the whole point of an anchor carrying one: an id survives a rewrite that
// takes the quote down with it, so a thread whose words are gone still belongs where it
// was about. It reads as detached and keeps its place in the page's order, which are
// two true things rather than one true and one lost.
//
// What is left resolves nowhere on the page: a general comment, which names nowhere; an
// anchor whose element this revision no longer holds either; and an anchor in another
// thread's message, such as a comment on a widget an agent's reply carries. Such a
// message is drawn in a Leaf surface only while something shows it, and the walk itself
// opens and closes those views, so a place there would move the thread up and down the
// walk between presses and `t` would visit it twice and skip its neighbor. They all go
// after every placed thread, in log order, rather than at some point in the middle.
// Where a thread stands, for every reading of the page's order of threads: both walks'
// steps (`resolveThreadPlace`) and the order of Threads' drafts. A passage a
// widget renders into a declared shadow root is placed inside that root, and the page's
// order is read across those trees (`renderedOrder`, shared/shadow-tree.js), so threads
// inside one widget keep their order among themselves. A place in no tree at all — an
// element a revision activation has replaced — is no place, which is the same answer an
// anchor that resolves nowhere gets.
// Each reader here takes `get` (`resolveThreadPlace`, `draftPlace`), and follows
// through it placement, which tells each thread a change to the page's words or to the
// section it names moved (records/thread/anchor-placement.js), and what settled away; a
// reading made once passes `readAtom`.
type Placeable = Pick<import("../../../types/domain.js").Thread, "id" | "anchor">;
// What settled away is read whether or not a place stands, since words a decision
// retired stand nowhere (`resolveAnchor`) until the decision is withdrawn.
const pagePlace = (
  get: AtomRead,
  place: Element | null | undefined,
): Element | null => {
  const away = settledAway(get, place);
  return place?.isConnected && !leafSurface(place) && !away ? place : null;
};

// Where anchor placement puts a thread, saved comment draft, or pending anchored comment box on the
// page (records/thread/anchor-placement.js), read through `get`.
export { pendingPlacement, placedThread, savedDraftPlace } from "./anchor-placement.js";

function threadSubject(id: string) {
  const placement = placedThread(readAtom, id);
  const passage = targetRange(placement);
  return {
    placement,
    passage: passage && !passage.collapsed ? passage : null,
    holder: targetElement(placement) ?? targetPlace(placement),
  };
}

/** The thread's unclipped page subject for panel placement (panel/thread-place.ts),
 *  independent of the panel's own cover. */
export const threadAnchorTarget = (id: string) =>
  threadSubject(id).passage ?? threadDestination(id);

// Travel reads the passage or semantic element from canonical placement, independently of
// whether the selected presentation paints a mark. A thread pointed into its target is
// traveled to at the row its own margin row stands by (readings/anchor-line.js), which a
// target taller than the window would otherwise leave off screen. A landing takes all of a
// passage where its height and width both fit, and otherwise its first line, as it does for
// a passage running into a shadow tree, whose range is collapsed.
export function threadDestination(id: string) {
  const { placement, passage, holder } = threadSubject(id);
  const start = passageStart(targetSegments(placement));
  const where =
    passage && fitsWhole(passage) ? passage : start.length ? rangeOf(start) : holder;
  return livePoint(holder, placement?.point) ?? where;
}

/** Fraction of a phone window's height that a thread's subject must leave clear at one
 *  end before the thread opens without shifting the subject to the window's top. */
const PHONE_ROOM_SHARE = 0.56;

/** Whether a box spanning `top..bottom` sits in a phone window's mid-window band,
 *  leaving neither end `share` of `height` clear from `start`. */
export const phoneCramped = (
  top: number,
  bottom: number,
  start: number,
  height: number,
  share = PHONE_ROOM_SHARE,
) => Math.max(top - start, start + height - bottom) < height * share;

/** Whether `where` sits in a phone window's mid-window band and scrolling it to `start`
 *  would move it there. */
function phoneNeedsStart(where: Element | Range | null) {
  if (!where || windowHoldsCard()) return false;
  const box = placeBox(where);
  return (
    phoneCramped(box.top, box.bottom, 0, layoutWindow().bottom) &&
    !landsStill(where, "start")
  );
}

/** Whether a thread's place `where` already stands where a `block` landing would keep
 *  it: shown in view, and on a phone not trapped in the mid-window band that a `start`
 *  landing shifts up. */
export function threadPlaceShown(
  where: Element | Range | null,
  block: "center" | "nearest" | "start" = "nearest",
) {
  return (
    where !== null &&
    alreadyShown(where, { block }) &&
    !(block === "start" && phoneNeedsStart(where))
  );
}

/** Whether what a thread is about is taller than a landing can show at once. */
export function threadRunsPast(id: string) {
  const { passage, holder } = threadSubject(id);
  const whole = passage ?? holder;
  return whole !== null && runsPast(whole);
}

/** How an arrival brings `at`, a `part` of a thread, into its view: at the nearest edge,
 *  or a message too tall to show whole at its start, unless the user is reading it. */
export const partLanding = (at: LandingTarget, part: ThreadPart) => {
  const node = landingNode(at);
  return part === "message" && runsPast(node)
    ? { at, block: "start" as const, when: () => !alreadyShown(node) }
    : { at, block: "nearest" as const };
};

// Where an arrival at a thread lands: on `target`, a node of the thread's or in its
// card (`partLanding`), then at the thread's place unless that already shows,
// centered, or by `block`, as `nearest` for a reader beside the page that moves the
// page only as far as the place needs (records/thread/destination.js).
// A message or reply in the page's flow, as under a line of a diff, skips the second
// landing where the place and it don't fit the room together, and so does any part
// inside a place taller than its room, as in a seat inside its element, since
// landing the place would scroll the part back out of view. The code round such a message
// or reply still scrolls across to the place, so the reader who scrolls up finds it. A
// card stands fixed over the page by its thread's place, so an arrival in it, as `q`
// reaching a question in an agent's answer, lands here too.
export function threadLanding(
  id: string,
  target: FocusDestination | null,
  block: "center" | "nearest" | "start" = "center",
  part: ThreadPart = null,
) {
  const where = threadDestination(id);
  if (!where) return null;
  const at = target && focusElement(target);
  const scroll: ScrollPlacement[] = [];
  if (at) scroll.push(partLanding(at, part));
  const inside =
    at !== null && at !== where && where instanceof Element && under(at, where);
  const late =
    !inside && (part === "message" || part === "reply") && at !== null && !offFlow(at);
  const beside = late ? "nearest" : block;
  if (late) scroll.push({ at: where, block: null });
  scroll.push({
    at: where,
    block: beside,
    when: () =>
      !threadPlaceShown(where, beside) &&
      !(inside && !fitsWhole(where)) &&
      !(late && !fitsRun(where, at)),
  });
  return { where, focus: target, scroll };
}

/** Where a thread stands on the authored page: the incremental anchor-placement owner's
 *  resolved element once tracked (falling back to `elementOf` for detached quotes without
 *  re-resolving), or `resolveAnchor` + `elementOf` before placement has
 *  indexed the thread, excluding Leaf's own surfaces and settled-away suggestion slots. */
export function resolveThreadPlace(
  get: AtomRead,
  thread: Placeable | null | undefined,
): Element | null {
  if (!thread) return null;
  const placed = placedThread(get, thread.id);
  if (placed?.place) return pagePlace(get, placed.place);
  if (!thread.anchor) return null;
  if (placesThread(get, thread.id)) return pagePlace(get, elementOf(thread.anchor));
  return pagePlace(
    get,
    resolveAnchor(thread.anchor)?.place ?? elementOf(thread.anchor),
  );
}

/** Where a saved comment draft stands on the authored page: anchor placement's resolved
 *  element, falling back to `elementOf` for detached quotes, excluding Leaf's own
 *  surfaces and settled-away suggestion slots. */
export const draftPlace = (
  get: AtomRead,
  draft: { readonly context: string; readonly anchor: Placeable["anchor"] },
): Element | null =>
  pagePlace(
    get,
    savedDraftPlace(get, draft.context)?.place ??
      (draft.anchor ? elementOf(draft.anchor) : null),
  );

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
          const src = drawnFrom(node);
          if (src && !seenSource.has(src)) {
            seenSource.add(src);
            push(bySource, src, item);
          }
          const id = builtIn(node, "id");
          if (id && !seenId.has(id)) {
            seenId.add(id);
            push(byId, id, item);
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

export function nodeInRegion(node: Node | null, region: ThreadRegion): boolean {
  if (!node) return false;
  if (typeof region !== "string" && !("tag" in region)) return under(node, region);
  for (let cur: Node | null = node; cur; cur = composedParentNode(cur)) {
    if (!(cur instanceof Element)) continue;
    if (
      typeof region === "string"
        ? builtIn(cur, "id") === region
        : drawnFrom(cur) === region
    )
      return true;
  }
  return false;
}

type PageThreads = ThreadCollection;
type RegionThreads = PageThreads & {
  readonly places: ReadonlyMap<string, Element>;
};
export type ThreadRegion = Node | string | SourceElement;
const NO_THREADS: readonly Thread[] = Object.freeze([]);

// Every placed thread filed once under each ancestor of its resolved element (by DOM
// Node, SourceElement, and id), with one page-wide `places` map (O(items) entries). It
// follows the threads, placement, which tells each thread a change moved or whose
// section came, went or moved (records/thread/anchor-placement.js), and the page's
// Source, and stays alive once read, since a reading made once, as a press makes, would
// otherwise file every thread again at each read.
const filedThreads = Atom.make((get) => {
  const places = new Map<string, Element>();
  const placed: Thread[] = [];
  for (const thread of get(threadCollectionAtom).threads) {
    const place = resolveThreadPlace(get, thread);
    if (!place) continue;
    places.set(thread.id, place);
    placed.push(thread);
  }
  const regions = filedForRegions(
    placed,
    (thread) => places.get(thread.id) ?? null,
    undefined,
    readPageSourceIndex(get).parents,
  );
  return { regions, places };
}).pipe(Atom.keepAlive);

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
// (readings/passages.js, `collect`), so it holds what that reading holds, in its order:
// declared shadow trees as they draw, a slot's assignment and not its fallback, and none
// of Leaf's chrome. Each stands as long as its document's reading does
// (`documentOutline`).
const outlineOf = (node: Node) => documentOutline(authoredScope(node));
/** The heading after `heading` in its document's outline, or null. */
export function headingAfter(heading: Element) {
  const { headings, at } = outlineOf(heading);
  const index = at.get(heading);
  return index === undefined ? null : (headings[index + 1] ?? null);
}

// What names the part of the page, or of a message's markup, a node stands in: the
// heading over it, else the nearest element holding it that the authoring contract
// names (readings/addressable-names.js, `ownNaming`), or null where none does. Questions'
// lines and a link's preview read it as the header says, and a question's arrival
// (features/question-view.js, `arrivalRegion`) lands on it.
//
// From the node's innermost container out, the nearest part wins: in each, the last
// heading the reading met before the node that heads that container (readings/passages.js,
// `headed`), else the container's own name by the contract: its declared name, its
// leading heading or disclosure's summary, its caption, or the `aria-label` or <label>
// its author gave it. So a <section> the author wrote names what stands in it before
// its heading, a sub-heading inside it heads what follows the sub-heading, a captioned
// figure or table names what it holds, a region the author labeled is a part, and so is
// a widget its `label` names, such as an option card or a tab. A <strong> names nothing,
// so it makes no part. The contract stops
// short of the document the node stands in and the page's column, whose leading heading
// titles the page, and passes a slot, whose own children are the fallback its
// assignment replaces, and what Leaf generates in the document, whose labels are
// Leaf's. A heading in a `header` or `hgroup` heads what holds that, so a page's title
// in its header heads the page's sections. The container is what "the heading over
// this" means: a question's own heading stands inside the question, so it heads neither
// the question, which it follows, nor the next question, which its container does not
// hold. The question stands in the part around it, which its line in Questions names;
// what a heading counts as its own also takes in the element it titles
// (`conversationsAbout`). A heading the reader cannot see, as in a tab not selected,
// still heads its part, so a part's name does not change as the page shows or hides it;
// an arrival measures what it lands on and passes one that shows nothing. On the corpus
// page, whose pages stand in tabs with their titles in headers and their last sections
// untitled, the container alone would send every item to the corpus's own title.
//
// Rejected: only a declared name or a leading heading naming a container, while the
// preview names a place by its nearest named holder first (`holderNaming`). The two
// rules disagree under a sub-heading inside a titled section, the preview saying the
// section and Questions the sub-heading; one rule says the sub-heading for both.
//
// The outline is asked for the last heading before the node in each container it climbs,
// so a call costs the node's depth: Questions asks it of every item it lists.
//
// The parts are read from the page's outline, which a reader that takes `get` follows
// (readings/passages.js, `followFiling`), and the words that name them, which each
// naming it reads follows. Where the node stands follows what found it, as placement
// or the id it is found by.
export function partOver(get: AtomRead, node: Element) {
  followFiling(get);
  const outline = outlineOf(node);
  const scope = authoredScope(node);
  for (
    let container = node === scope ? null : holder(node);
    container;
    container = container === scope ? null : holder(container)
  ) {
    const heading = headingBefore(outline, container, node);
    if (heading) return heading;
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

/** What `picture` is called: its own name, else that of the part it stands in
 *  (`partOver`), as a figure's caption or the heading over it, with its place among that
 *  part's others of its tag. The <h1> a document opens with titles the page, which can
 *  name another picture, so it names none. Where `beside`, an element holding it, has
 *  words, they say more of it than a part around them does, and it goes unnamed. */
export function pictureName(
  get: AtomRead,
  picture: Element,
  beside: Element | null = null,
): string {
  const own = ownName(picture);
  if (own) return own;
  const part = partOver(get, picture);
  if (beside && !(part && under(part, beside))) return "";
  const headsPart = part?.matches(HEADING);
  const titlesPage = part?.matches("h1") && outlineOf(picture).headings[0] === part;
  const held = (headsPart ? headed(part!) : part) ?? authoredScope(picture);
  const like = queryAllUnder(held, picture.localName).filter((at) => !leafSurface(at));
  return [
    !titlesPage && inlineText(addressableLabelWith(get, part)),
    like.length > 1 && placeAmong(picture, like),
  ]
    .filter(Boolean)
    .join(" · ");
}

// Every part of the page a node stands in, outermost first: the part over it
// (`partOver`), then the heading of a higher rank over each heading (the outline's
// `above`), else the part over its container, as a reader of the page passes through
// them to reach the node. A heading's own trail leaves it out. Each step costs what
// `partOver` does, so a trail costs its length times that. Read through `get`, it
// follows the page's outline, though no step reads a part, as on a top-level heading.
export function partTrail(get: AtomRead, node: Element): Element[] {
  followFiling(get);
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
  turn: NonNullable<ReturnType<typeof threadLeading>> | null;
};

// ---------- where the open conversations stand ----------
// Gathered as a place is asked about, as a link's preview asks once as it opens: under
// each element, the conversations about it or anything it holds; under each heading,
// those about what it heads, as `partOver` reads ownership, its own part and those of
// the headings below its level; each with the turn one owes the user
// (`threadLeading`), the first found. A heading heads itself and the element it
// titles (readings/addressable-names.js, `titledElement`), so a conversation about a
// heading, or about the whole question or section it titles, is its part's, not the
// part before it. The headings are read as the page stands at the ask.
//
// Rejected: a heading counting only what `partOver` puts under it, which places a
// question in the part around it, so a thread about a whole question counts under the
// heading before the question, and the question's own heading previews none.
function gatheredConversations(get: AtomRead) {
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
    const leading = threadLeading(thread, agent);
    const these = {
      threads: 1,
      turn: leading?.turn === "user" ? leading : null,
    };
    for (let at = element as Element | null; at; at = upFrom(at))
      add(inside, at, these);
    for (let at = headingOf(get, element); at; at = parentHeading(get, at, parents))
      add(headed, at, these);
  }
  return { inside, headed };
}
/** The open conversations about `place`: for a heading, about the part it heads; for
 * any other element, about it or anything it holds. Null where there are none. */
export function conversationsAbout(get: AtomRead, place: Element) {
  const { inside, headed } = gatheredConversations(get);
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
  inlineText(addressableLabel(target)) || kindWord(target);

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

// The name of the nearest region around a node that has one: a scrollable block inside a
// labeled pane is read as part of that pane.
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
