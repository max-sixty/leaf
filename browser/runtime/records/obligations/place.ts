/* The obligations the page holds or a region of it holds, the mechanical placement of an
   obligation in the current document, and the one rule for which obligations a region
   holds.

   The page's reading is the application publisher's. Python folds the page's and thread
   markup's obligation readings under the page transaction that answers each state read,
   and the publisher carries them; nothing here folds those declarations again, and
   placement never changes which obligations exist, whether they await the user, or their
   identities.

   A widget's source owns its answer; the context supplies its prompt. The context is
   the part of the page the author assigned to the question: the innermost named group
   round the widget, such as an `lf-group`, whose name words it (`prompt.target`,
   `obligation_sources.widget_groups` in Python), or else the widget itself. A unique context
   is also its current node, so `m` lands on the whole question, its premise and
   evidence included, and focus anywhere in it is being at the question, where digits
   answer it.
   When several obligations share that context each stands at its own source, so focus,
   rings, markers and arrival all name the same request.
   Thread sources may have no node until the thread owner materializes them.
   A question answered in words and an update stand nowhere on the page; their thread
   or widget owner draws them. Nor does anything whose subject is the page as a whole:
   the user chose to give a to-do on the page no place, over standing it at its first
   heading, which has nothing to do with it.

   A region's reading (`readObligations(get, region)`) keeps widget answer progress separate from
   actionable On Me items:
   - `all` and `unanswered` hold the region's live widget obligations — those whose widget
     source is the region or stands under it, shadow trees included, less withdrawn ones —
     so widget progress denominators (`"2 of 3 answered"`) never shift when a conversation
     opens or closes. `obligationsByRegion` files a caller-supplied list of widget
     obligations the same way.
   - `user` holds the leading obligations of the region's actionable On Me queue rows
     (`queuesAtom`'s `on_user`), filed once by each row's canonical place: its widget's
     Source for a page widget, its subject's Source for a page-widget resend, and its
     thread's resolved anchor (`resolveThreadPlace`, sharing `anchor-placement.js`'s
     quote index) for a row about an anchored thread; a widget an agent's message holds
     is matched where the page draws it in `userBy`, just as `heldBy` matches
     `inMessages`. Unanchored threads and page-wide to-dos stand in no region.
     `places` maps each obligation id in `user` or `all` to its resolved `Element` inside
     `region`, as the page stands when it is read. Because the queues' `on_user` already
     groups conversational questions onto their unanswered page widget via `also` while
     keeping independent thread widgets separate, regional counts (`lf-tally`, `lf-tabs`,
     `lf-deck`, `lf-toc`, and `Navigate`) agree with the panel badge and On Me list.
     `user` and `places` are among the names threads.ts's header keeps public for a
     package that draws its own markers.
   A region's reading also says whether its markup asks the user something (`asks`): it
   holds a widget declaring `awaits`, in the page or in a message's markup, whatever the
   inventory says of its obligation. Before the first reading the obligation isn't listed
   yet, and once withdrawn it stands in no region; a side list's row keeps room for the
   answer through both.
   Which part of the page holds a widget is what the author's markup settles, so the
   page's widgets, On Me rows and asking widgets are filed under each Source element
   above them, once for the page's Source, inventory, queue, captured widgets and, for a
   row about a thread, placement (`filedObligations`, `askingOnPage`). So a widget that
   reads every panel or card of its own pays one climb per item for the page, a region's
   reading costs a lookup, no region's elements are searched (a panel holding a
   96,000-line text document has about 97,000), and nothing is read back from the page:
   a script that moves a widget's element moves none of this. A region is read in these
   filings by the Source element it stands for, which a node of the page has where Leaf
   drew it from one (`regionKey`); a node no Source drew, as the page's body, is read
   where it stands, its items each climbing on every read. A message's markup is a
   document of its own, drawn and moved by Leaf's surfaces and package readers, so each
   widget in a message's markup is looked up where the page draws it and climbs on every
   read (`drawnInMessages`): reading every panel of a side list costs the panels times
   those widgets.
   Which obligation holds a node the user is in is the converse question, current location rather
   than membership (`obligationHolding`, records/current-target.js). It reads every placed
   obligation, and also falls back to an obligation's unique context. */
import { drawnFrom, MESSAGE_BODY } from "../../base/ui-marks.js";
import { elementById } from "../../readings/passages.js";
import { sourceParentsOf, type SourceElement } from "../../state/page-source.js";
import { queuesAtom, type CurrentQueueItem } from "../../state/queue-api.js";
import { documentChangesAtom, selectPart } from "../../state/semantic-state.js";
import type { AtomRead } from "../../base/state-atom.js";
import { Atom } from "/vendor/effect-ui.js";
import { readPageSourceIndex } from "../../state/widget-output.js";
import {
  filedAbove,
  filedForRegions,
  hasRegion,
  lookupRegion,
  nodeInRegion,
  type RegionFiling,
  resolveThreadPlace,
  type ThreadRegion,
} from "../thread/placement.js";
import { threadNamed, threadStateAtom } from "../thread/state.js";
import type { ObligationRecord } from "../../state/semantic-application.js";
import { live, type ObligationContexts } from "../../state/obligations/source.js";
import type { ServedSubject } from "../../../types/contract.js";

const pageObligationsPart = selectPart((root) => root.effective.obligations);
export const obligationsAtom = pageObligationsPart.atom;
type PageObligations = Atom.Type<typeof obligationsAtom>;
/** The page's reading less its indexes, holding what one region holds, each placed
 * obligation's element inside the region, and whether the region's markup asks the user
 * something. */
type RegionObligations = Omit<
  PageObligations,
  "byId" | "placeNames" | "contexts" | "liveWidgets"
> & {
  readonly places: ReadonlyMap<string, Element>;
  asks: boolean;
};

export function readObligations(get: AtomRead): PageObligations;
export function readObligations(get: AtomRead, region: ThreadRegion): RegionObligations;
/** The page's obligations, or those `region` holds, read through `get`. Accepts a
 *  `SourceElement`, a region id string, or a live DOM `Node`. A region its author's
 *  Source names, as each of the three does on a page Leaf draws, is looked up in the
 *  filings built once per reading; a node no Source drew, such as the page's body, is
 *  read where it stands (`regionKey`). */
export function readObligations(
  get: AtomRead,
  region?: ThreadRegion,
): PageObligations | RegionObligations {
  const page = get(obligationsAtom);
  if (region === undefined) return page;
  const key = regionKey(region);
  const root = regionNode(region);
  const all = heldBy(get, region, key, page, root);
  const { items: user, livePlaces } = userBy(get, region, key, root);
  let places: ReadonlyMap<string, Element> | null = null;
  return {
    phase: page.phase,
    all,
    user,
    unanswered: all.filter((item) => item.state !== "done"),
    // Read when asked, so regional counters that don't need element positions allocate
    // no per-region map. Each is where the page stands now.
    get places() {
      if (places) return places;
      const { threadPlaces } = get(filedObligations);
      const scoped = new Map<string, Element>();
      for (const item of user) {
        const pageAt = threadPlaces.get(item.id) ?? onPagePlace(item);
        const at =
          (pageAt && nodeInRegion(pageAt, region) ? pageAt : null) ??
          livePlaces?.get(item.id);
        if (at) scoped.set(item.id, at);
      }
      for (const item of all) {
        if (scoped.has(item.id)) continue;
        const at =
          item.thread !== null
            ? messageElementIn(item.source.id, region, root)
            : obligationSource(item);
        if (at) scoped.set(item.id, at);
      }
      return (places = scoped);
    },
    // Read when asked, so a widget that doesn't ask doesn't draw again as the captured
    // widgets change.
    get asks() {
      return asks(get, region, key, root);
    },
  };
}

const NOWHERE = Object.freeze({ source: null, context: null, node: null });

// The element a widget's obligation answers at, whose commands answer it, and nothing
// for any other kind's. A page widget has one element in the document; a message widget
// can be drawn in several surfaces at once, so callers name the drawing (`scope`) and
// receive null without one.
export const obligationSource = (
  item: ObligationRecord | null | undefined,
  scope?: Element | null,
) => {
  if (item?.source.kind !== "widget") return null;
  if (item.thread === null) return elementById(item.source.id);
  return scope ? elementById(item.source.id, scope) : null;
};

// Where a widget's obligation stands: its source, the context its prompt names, and the
// node that stands for it, which is the context unless another obligation of the
// inventory shares that context (the inventory's `contexts`), where only the source
// can tell them apart.
export function obligationPlace(
  item: ObligationRecord | null | undefined,
  { contexts }: { contexts: ObligationContexts },
  scope?: Element | null,
) {
  if (item?.source.kind !== "widget") return NOWHERE;
  const source = obligationSource(item, scope);
  const context =
    item.thread === null
      ? elementById(item.prompt.target)
      : scope
        ? elementById(item.prompt.target, scope)
        : null;
  const sharing = contexts.get(item.prompt.target);
  const shared = Boolean(
    sharing && (sharing.size > 1 || (sharing.size === 1 && !sharing.has(item.id))),
  );
  return { source, context, node: shared ? source : context };
}

// Where a to-do's or an update's subject stands on the page: the element or widget it
// names, and nowhere for the page as a whole or a thread.
export const subjectPlace = (subject: ServedSubject) =>
  subject.kind === "page" || subject.kind === "thread" ? null : elementById(subject.id);

// The obligations each of `regions` holds, in the order `items` lists them, filed in
// one pass over the list rather than one per region.
export function obligationsByRegion(
  regions: readonly Node[],
  items: readonly ObligationRecord[],
) {
  const liveItems = items.filter(live);
  const filed = filedAbove(
    liveItems.filter((item) => item.thread === null),
    obligationSource,
  );
  const inMessages = liveItems.filter((item) => item.thread !== null);
  return new Map(
    regions.map((region) => {
      const onPage = filed.get(region) ?? [];
      if (!inMessages.length) return [region, onPage];
      const root = regionNode(region);
      const msgs = inMessages.filter((item) =>
        Boolean(messageElementIn(item.source.id, region, root)),
      );
      if (!msgs.length) return [region, onPage];
      const held = new Set([...onPage, ...msgs]);
      return [region, liveItems.filter((item) => held.has(item))];
    }),
  );
}

// The page's filing of its obligations, once for every region: the inventory's live page
// widgets (`widgets`), filed under the Source elements and ids over each widget's own
// Source, and the actionable On Me obligations of the authored page (`regions`), filed
// by the canonical place of each row: its widget's or its subject's Source for a page
// widget or a page-widget resend, and where placement stands its thread
// (`resolveThreadPlace`) for a row about an anchored thread, with each such place
// (`threadPlaces`). So it follows the page's Source, the inventory, the queues and
// placement, and reads nothing of the page but where placement stands a thread.
// Unanchored threads and page-wide to-dos stand in no region, and a widget an agent's
// message holds stands where the page draws it (`drawnInMessages`).
const filedObligations = Atom.make((get) => {
  const sourceIndex = readPageSourceIndex(get);
  const sourceParents = sourceParentsOf(sourceIndex);
  const sourceOf = (id: string) =>
    (sourceIndex.get(id) as SourceElement | undefined) ?? null;
  const widgets = filedForRegions(
    get(obligationsAtom).liveWidgets.onPage,
    () => null,
    (item) => (item.source.kind === "widget" ? sourceOf(item.source.id) : null),
    sourceParents,
  );
  const threadPlaces = new Map<string, Element>();
  const sources = new Map<string, SourceElement>();
  const placedItems: ObligationRecord[] = [];
  for (const item of get(queuesAtom).on_user) {
    const { obligation } = item;
    if (item.thread !== null) {
      const place = resolveThreadPlace(
        get,
        threadNamed(item.thread, get(threadStateAtom)),
      );
      if (place) {
        threadPlaces.set(obligation.id, place);
        placedItems.push(obligation);
      }
      continue;
    }
    const source = sourceOf(rowSubject(item) ?? "");
    if (source) {
      sources.set(obligation.id, source);
      placedItems.push(obligation);
    }
  }
  const regions = filedForRegions(
    placedItems,
    (item) => threadPlaces.get(item.id) ?? null,
    (item) => sources.get(item.id) ?? null,
    sourceParents,
  );
  return { widgets, regions, threadPlaces };
}).pipe(Atom.keepAlive);

// The id of what an On Me row of the authored page is about, where an element of the
// page stands for it: its widget, or a resend's widget or element; null for a row about
// the page, a thread or nothing.
const rowSubject = (item: CurrentQueueItem) => {
  if (item.kind === "widget" && item.obligation.source.kind === "widget")
    return item.obligation.source.id;
  if (item.kind !== "update") return null;
  const { subject } = item;
  return subject.kind === "page" || subject.kind === "thread" ? null : subject.id;
};
// Where a row of the authored page filed by its Source stands on the page now.
const onPagePlace = (item: ObligationRecord) =>
  item.source.kind === "update"
    ? subjectPlace(item.source.subject)
    : obligationSource(item);

// Where a region is read: the key its filings hold it under, which is the Source
// element it stands for (a node's is the element it was drawn from, `drawnFrom`) or an
// id, or null for a node no Source drew, such as the page's body or what a widget
// draws, which is read where the page stands now.
const regionKey = (region: ThreadRegion): SourceElement | string | null =>
  typeof region === "string" || "tag" in region
    ? region
    : region instanceof Element
      ? drawnFrom(region)
      : null;

// Which of `items` a region holds: those its filing holds under the region's key, or,
// for a region read where it stands, those whose place, found by `at`, stands under it.
function heldUnder<T>(
  region: ThreadRegion,
  key: SourceElement | string | null,
  filing: RegionFiling<T>,
  items: readonly T[],
  at: (item: T) => Node | null,
): readonly T[] {
  if (key !== null) return lookupRegion(filing, key, []);
  return items.filter((item) => nodeInRegion(at(item), region));
}

// The members of `items` that a widget an agent's message holds stands for, each with
// the element of it the page draws in `region`. Which drawing of a message stands where
// is read from the page, which announces it as it presents a draw
// (`documentChangesAtom`), until where a thread is drawn is state one owner holds
// (notes/effect-ui-transition.md, item 5).
function drawnInMessages<T>(
  get: AtomRead,
  items: readonly T[],
  idOf: (item: T) => string,
  region: ThreadRegion,
  root: Element | Document | null,
): [T, Element][] {
  if (!items.length) return [];
  get(documentChangesAtom);
  const drawn: [T, Element][] = [];
  for (const item of items) {
    const at = messageElementIn(idOf(item), region, root);
    if (at) drawn.push([item, at]);
  }
  return drawn;
}

const regionNode = (region: ThreadRegion): Element | Document | null => {
  if (typeof region === "string") return elementById(region);
  if ("tag" in region) return region.attrs.id ? elementById(region.attrs.id) : null;
  return region instanceof Element || region instanceof Document ? region : null;
};

const messageElementIn = (
  id: string,
  region: ThreadRegion,
  root: Element | Document | null,
) => {
  const first = elementById(id);
  if (!first) return null;
  if (nodeInRegion(first, region)) return first;
  if (root instanceof Element && root.closest(MESSAGE_BODY)) {
    const found = elementById(id, root);
    return found && nodeInRegion(found, region) ? found : null;
  }
  const bodies = (root ?? document).getElementsByClassName(MESSAGE_BODY.slice(1));
  for (const body of bodies) {
    const found = body.querySelector(`[id="${CSS.escape(id)}"]`);
    if (found && nodeInRegion(found, region)) return found;
  }
  return null;
};

// Actionable On Me obligations held by `region` in the queue's `on_user` order: the
// rows of the authored page it holds, and any widget an agent's message holds that the
// page draws inside it, each once (preferring the authored-page place where both stand
// under `region`), with where the page draws each such widget (`livePlaces`).
function userBy(
  get: AtomRead,
  region: ThreadRegion,
  key: SourceElement | string | null,
  root: Element | Document | null,
): {
  readonly items: readonly ObligationRecord[];
  readonly livePlaces: ReadonlyMap<string, Element> | null;
} {
  const { regions, threadPlaces } = get(filedObligations);
  const queue = get(queuesAtom).on_user;
  const onPage = heldUnder(
    region,
    key,
    regions,
    queue.map(({ obligation }) => obligation),
    (item) => threadPlaces.get(item.id) ?? onPagePlace(item),
  );
  const inMessages = drawnInMessages(
    get,
    queue.filter((item) => item.kind === "widget" && item.thread !== null),
    (item) => item.obligation.source.id,
    region,
    root,
  );
  if (!inMessages.length) return { items: onPage, livePlaces: null };
  const held = new Set<ObligationRecord>(onPage);
  const livePlaces = new Map<string, Element>();
  for (const [{ obligation }, place] of inMessages) {
    held.add(obligation);
    livePlaces.set(obligation.id, place);
  }
  return {
    items: queue
      .map(({ obligation }) => obligation)
      .filter((obligation) => held.has(obligation)),
    livePlaces,
  };
}

// The live widget obligations of `page.all` that `region` holds, in its order.
function heldBy(
  get: AtomRead,
  region: ThreadRegion,
  key: SourceElement | string | null,
  page: PageObligations,
  root: Element | Document | null,
) {
  const { all, liveWidgets } = page;
  const onPage = heldUnder(
    region,
    key,
    get(filedObligations).widgets,
    liveWidgets.onPage,
    obligationSource,
  );
  const inMessages = drawnInMessages(
    get,
    liveWidgets.inMessages,
    (item) => item.source.id,
    region,
    root,
  );
  if (!inMessages.length) return onPage;
  const held = new Set([...onPage, ...inMessages.map(([item]) => item)]);
  return all.filter((item) => held.has(item));
}

// The ids of the captured widgets that declare `awaits`, of the page's markup and of
// messages', as the fold reads them once for every region (state/semantic-application.js,
// `askingWidgets`).
const askingAtom = selectPart((root) => root.effective.asking).atom;
const askingOnPage = Atom.make((get) => {
  const sourceIndex = readPageSourceIndex(get);
  return filedForRegions(
    get(askingAtom).onPage,
    () => null,
    (id) => (sourceIndex.get(id) as SourceElement | undefined) ?? null,
    sourceParentsOf(sourceIndex),
  );
}).pipe(Atom.keepAlive);

// Whether `region`'s markup holds a widget that asks the user something.
const asks = (
  get: AtomRead,
  region: ThreadRegion,
  key: SourceElement | string | null,
  root: Element | Document | null,
) => {
  const { onPage, inMessages } = get(askingAtom);
  const held =
    key !== null
      ? hasRegion(get(askingOnPage), key)
      : onPage.some((id) => nodeInRegion(elementById(id), region));
  return held || drawnInMessages(get, inMessages, (id) => id, region, root).length > 0;
};
