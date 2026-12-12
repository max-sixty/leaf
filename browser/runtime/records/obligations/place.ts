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
     (`queuesAtom`'s `on_user`), filed once by each row's canonical page place (`queueItemPagePlace`):
     its widget source for a page widget or seated inline-message widget, its thread's
     resolved anchor (`resolveThreadPlace`, sharing `anchor-placement.js`'s quote index)
     for an anchored thread, or its subject element for a page-widget resend; live message
     widgets mounted inside a Leaf surface are matched in `userBy` just as `heldBy`
     matches `inMessages`. Unanchored threads and page-wide to-dos stand in no region.
     `places` maps each obligation id in `user` or `all` to its resolved `Element` inside
     `region`, so `lf-toc` and any other regional consumer reuse the same placement without
     re-resolving anchors. Because the queues' `on_user` already groups conversational
     questions onto their unanswered page widget via `also` while keeping independent
     thread widgets separate, regional counts (`lf-tally`, `lf-tabs`,
     `lf-deck`, `lf-toc`, and `Navigate`) agree with the panel badge and On Me list.
     `user` and `places` are among the names threads.ts's header keeps public for a
     package that draws its own markers.
   A region's reading also says whether its markup asks the user something (`asks`): it
   holds a widget declaring `awaits`, in the page or in a message's markup, whatever the
   inventory says of its obligation. Before the first reading the obligation isn't listed
   yet, and once withdrawn it stands in no region; a side list's row keeps room for the
   answer through both.
   Every obligation, On Me row, and asking widget of the page's markup is filed under each
   node above it once for the inventory, queue and captured widgets: the obligations for
   the inventory and the page's reading (state/kept.js), and the On Me rows and asking
   widgets as the page is presented (records/thread/placement.js, `pageFiling`). So a
   widget that reads every panel or card of its own pays one climb per item for the
   page, a region's reading costs a lookup, and no region's elements are searched: a
   panel holding a 96,000-line text document has about 97,000. A
   message's markup is a document of its own, drawn and moved by Leaf's surfaces and
   package readers, and nothing versions where it stands (readings/passages.js,
   `pageReadingVersion`, versions only the page's), so each widget in a message's
   markup is looked up and climbs on every read: reading every panel of a side list
   costs the panels times those widgets. Keeping that too would take a version every
   drawing of a message moves.
   Which obligation holds a node the user is in is the converse question, current location rather
   than membership (`obligationHolding`, records/current-target.js). It reads every placed
   obligation, and also falls back to an obligation's unique context. */
import { questionFor, workGroups, workResult, workStatus } from "./work.js";
import { MESSAGE_BODY } from "../../base/ui-marks.js";
import { elementById, leafSurface, pageDocument } from "../../readings/passages.js";
import { sourceParentsOf, type SourceElement } from "../../state/page-source.js";
import { planAtom, queuesAtom, type CurrentQueueItem } from "../../state/queue-api.js";
import {
  agentAtom,
  documentChangesAtom,
  selectPart,
} from "../../state/semantic-state.js";
import type { AtomRead } from "../../base/state-atom.js";
import { Atom } from "/vendor/effect-ui.js";
import { keptEach } from "../../state/kept.js";
import { readPageSourceIndex } from "../../state/widget-output.js";
import {
  filedAbove,
  filedForRegions,
  hasRegion,
  lookupRegion,
  nodeInRegion,
  pageFiling,
  resolveThreadPlace,
  type ThreadRegion,
} from "../thread/placement.js";
import { threadNamed, threadStateAtom } from "../thread/state.js";
import type { ObligationRecord } from "../../state/semantic-application.js";
import type { ObligationContexts } from "../../state/obligations/source.js";
import type { ServedSubject } from "../../../types/contract.js";

const pageObligationsPart = selectPart((root) => root.effective.obligations);
export const obligationsAtom = pageObligationsPart.atom;
type PageObligations = Atom.Type<typeof obligationsAtom>;
/** The page's reading less its indexes, holding what one region holds, each placed
 * obligation's element inside the region, and whether the region's markup asks the user
 * something. */
type RegionObligations = Omit<PageObligations, "byId" | "placeNames" | "contexts"> & {
  readonly places: ReadonlyMap<string, Element>;
  asks: boolean;
};

// Lists group related prompts at the same destination and place current work
// first. Readers of counts and locations need neither the plan nor reply text.
const workAtom = Atom.make((get) => {
  const { on_user, on_agent, done } = get(queuesAtom);
  const { byId } = get(obligationsAtom);
  const agent = get(agentAtom);
  const describe = (row: CurrentQueueItem) => ({
    obligation: row.obligation,
    question: questionFor(get, row.id) ?? null,
    status: workStatus(row, agent),
    detail:
      row.obligation.state === "running"
        ? (row.obligation.start?.text ?? row.workflow?.detail)
        : workResult(get, row),
  });
  return {
    plan: get(planAtom),
    questions: on_user.map(({ obligation, also }) => [
      obligation,
      ...also.map((id) => byId.get(id)!),
    ]),
    agent: workGroups(on_agent).flatMap((group) => group.items.map(describe)),
    answered: done.filter((row) => row.owner === "user").map((row) => row.obligation),
    finished: done.filter((row) => row.owner === "agent").map(describe),
  };
});
type PageReading = PageObligations & { readonly work: Atom.Type<typeof workAtom> };

export function readObligations(get: AtomRead, region: ThreadRegion): RegionObligations;
export function readObligations(get: AtomRead): PageReading;
/** The page's obligations, or those `region` holds, read through `get`. Accepts a live
 *  DOM `Node`, a `SourceElement`, or a region id string; all three read the same O(1)
 *  regional filing built once per reading. */
export function readObligations(
  get: AtomRead,
  region?: ThreadRegion,
): PageReading | RegionObligations {
  const page = get(obligationsAtom);
  if (region === undefined)
    return {
      ...page,
      get work() {
        return get(workAtom);
      },
    };
  get(documentChangesAtom);
  const root = regionNode(region);
  const all = heldBy(get, region, page, root);
  const { items: user, pagePlaces, livePlaces } = userBy(get, region, root);
  let places: ReadonlyMap<string, Element> | null = null;
  return {
    phase: page.phase,
    all,
    user,
    unanswered: all.filter((item) => item.state !== "done"),
    // Read when asked, so regional counters that don't need element positions allocate
    // no per-region map.
    get places() {
      if (places) return places;
      const scoped = new Map<string, Element>();
      for (const item of user) {
        const pageAt = pagePlaces.get(item.id);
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
      return asks(get, region, root);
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

// Whether an obligation still asks anything: a withdrawn one stands in no region.
const live = (item: ObligationRecord) => item.outcome !== "dropped";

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

// The inventory's live widget obligations, those of the page's markup and those of a
// message's, read once per inventory.
const placed = keptEach((all: readonly ObligationRecord[]) => {
  const widgets = all.filter((item) => item.source.kind === "widget" && live(item));
  return {
    onPage: widgets.filter((item) => item.thread === null),
    inMessages: widgets.filter((item) => item.thread !== null),
  };
});
// Where an actionable On Me queue row stands on the authored page (excluding Leaf's own
// surfaces): page widgets, page-widget resends, seated inline-message widgets, and
// anchored threads. Message widgets mounted inside a Leaf surface are matched live in
// `userBy` (just as `heldBy` matches `inMessages` live), so mounting or removing a
// message surface updates `.user` without stale caching.
function queueItemPagePlace(get: AtomRead, item: CurrentQueueItem): Element | null {
  const record = item.obligation;
  if (item.thread === null) {
    if (item.kind === "widget") return obligationSource(record);
    if (item.kind === "update") {
      const at = subjectPlace(item.subject);
      return at?.isConnected && !leafSurface(at) ? at : null;
    }
    return null;
  }
  if (item.kind === "widget") {
    const page = pageDocument();
    const mounted = messageElementIn(record.source.id, page, page);
    if (mounted?.isConnected && !leafSurface(mounted)) return mounted;
  }
  return resolveThreadPlace(get, threadNamed(item.thread, get(threadStateAtom)));
}

// Each region's live page-widget list is handed to every reader of the region, frozen,
// filed once per inventory + page source across DOM Nodes, SourceElements, and ids.
const filedOnPage = keptEach(
  (all: readonly ObligationRecord[], sourceIndex: ReadonlyMap<string, unknown>) =>
    filedForRegions(
      placed(all).onPage,
      obligationSource,
      (item) =>
        item.source.kind === "widget"
          ? ((sourceIndex.get(item.source.id) as SourceElement | undefined) ?? null)
          : null,
      sourceParentsOf(sourceIndex),
    ),
);
const NONE: readonly ObligationRecord[] = Object.freeze([]);

// Each region's authored-page actionable On Me obligations and one page-wide `places`
// map (O(items) map entries), derived from the queue's `on_user` once per reading.
const filedOnUser = pageFiling((get) => {
  const sourceIndex = readPageSourceIndex(get);
  const places = new Map<string, Element>();
  const sourceIds = new Map<string, string>();
  const placedItems: ObligationRecord[] = [];
  for (const item of get(queuesAtom).on_user) {
    const place = queueItemPagePlace(get, item);
    if (place) {
      places.set(item.obligation.id, place);
      placedItems.push(item.obligation);
      continue;
    }
    if (item.thread !== null) continue;
    const unmountedId =
      item.kind === "widget" && item.obligation.source.kind === "widget"
        ? item.obligation.source.id
        : item.kind === "update" &&
            item.subject.kind !== "page" &&
            item.subject.kind !== "thread" &&
            !subjectPlace(item.subject)
          ? item.subject.id
          : null;
    if (unmountedId && sourceIndex.has(unmountedId)) {
      sourceIds.set(item.obligation.id, unmountedId);
      placedItems.push(item.obligation);
    }
  }
  const regions = filedForRegions(
    placedItems,
    (item) => places.get(item.id) ?? null,
    (item) => {
      const id = sourceIds.get(item.id);
      return id ? ((sourceIndex.get(id) as SourceElement | undefined) ?? null) : null;
    },
    sourceParentsOf(sourceIndex),
  );
  return { regions, places };
});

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

// Actionable On Me obligations held by `region` in the queue's `on_user` order, with
// page-wide authored places plus any live mounted message widgets inside `region`,
// deduplicated by obligation identity (preferring the authored-page anchor where both sit
// under `region`).
function userBy(
  get: AtomRead,
  region: ThreadRegion,
  root: Element | Document | null,
): {
  readonly items: readonly ObligationRecord[];
  readonly pagePlaces: ReadonlyMap<string, Element>;
  readonly livePlaces: ReadonlyMap<string, Element> | null;
} {
  const { regions, places: pagePlaces } = get(filedOnUser);
  const onPage = lookupRegion(regions, region, NONE);
  const queue = get(queuesAtom).on_user;
  const inMessages: { obligation: ObligationRecord; place: Element }[] = [];
  for (const item of queue) {
    if (item.kind !== "widget" || item.thread === null) continue;
    const mounted = messageElementIn(item.obligation.source.id, region, root);
    if (mounted) inMessages.push({ obligation: item.obligation, place: mounted });
  }
  if (!inMessages.length) return { items: onPage, pagePlaces, livePlaces: null };
  const held = new Set<ObligationRecord>(onPage);
  const livePlaces = new Map<string, Element>();
  for (const { obligation, place } of inMessages) {
    held.add(obligation);
    livePlaces.set(obligation.id, place);
  }
  return {
    items: queue
      .map(({ obligation }) => obligation)
      .filter((obligation) => held.has(obligation)),
    pagePlaces,
    livePlaces,
  };
}

// The live widget obligations of `page.all` that `region` holds, in its order.
function heldBy(
  get: AtomRead,
  region: ThreadRegion,
  page: PageObligations,
  root: Element | Document | null,
) {
  const { all } = page;
  const onPage = lookupRegion(filedOnPage(all, readPageSourceIndex(get)), region, NONE);
  const inMessages = placed(all).inMessages.filter((item) =>
    Boolean(messageElementIn(item.source.id, region, root)),
  );
  if (!inMessages.length) return onPage;
  const held = new Set([...onPage, ...inMessages]);
  return all.filter((item) => held.has(item));
}

// The ids of the captured widgets that declare `awaits`, of the page's markup and of
// messages', as the fold reads them once for every region (state/semantic-application.js,
// `askingWidgets`).
const askingAtom = selectPart((root) => root.effective.asking).atom;
const askingOnPage = pageFiling((get) => {
  const sourceIndex = readPageSourceIndex(get);
  return filedForRegions(
    get(askingAtom).onPage,
    elementById,
    (id) => (sourceIndex.get(id) as SourceElement | undefined) ?? null,
    sourceParentsOf(sourceIndex),
  );
});

// Whether `region`'s markup holds a widget that asks the user something.
const asks = (get: AtomRead, region: ThreadRegion, root: Element | Document | null) =>
  hasRegion(get(askingOnPage), region) ||
  get(askingAtom).inMessages.some((id) => Boolean(messageElementIn(id, region, root)));
