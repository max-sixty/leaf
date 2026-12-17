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
     opens or closes.
   - `user` holds the leading obligations of the region's actionable On Me rows
     (`onListsAtom`'s `on_user`), filed once by each row's canonical place: its widget's
     Source for a page widget, its subject's Source for a page-widget resend, and its
     thread's resolved anchor (`resolveThreadPlace`, sharing `anchor-placement.js`'s
     quote index) for a row about an anchored thread; a widget an agent's message holds
     is matched where the page draws it in `userBy`, just as `heldBy` matches
     `inMessages`. Page comments and page-wide to-dos stand in no region.
     `places` maps each obligation id in `user` or `all` to its resolved `Element` inside
     `region`, as the page stands when it is read. Because the On lists' `on_user` already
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
   above them, once for the page's Source, inventory, On lists, captured widgets and, for a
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
import { questionFor, workGroups, workResult, workStatus } from "./work.js";
import { drawnFrom, MESSAGE_BODY } from "../../base/ui-marks.js";
import { elementById, elementByIdWith } from "../../readings/passages.js";
import {
  PAGE_OUTPUT_SCOPE,
  sourceKeysOf,
  sourceParentsOf,
  type SourceElement,
} from "../../state/page-source.js";
import {
  planAtom,
  onListsAtom,
  type CurrentOnListItem,
} from "../../state/on-list-api.js";
import { agentAtom, selectPart } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import { seatedThreadsAtom } from "../thread/outlets.js";
import type { AtomRead } from "../../base/state-atom.js";
import { Atom } from "/vendor/effect-ui.js";
import { readPageSourceIndex, readSourceIndex } from "../../state/widget-output.js";
import {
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
import type { ObligationContexts } from "../../state/obligations/source.js";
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

// Lists group related prompts at the same destination and place current work
// first. Readers of counts and locations need neither the plan nor reply text.
const workAtom = Atom.make((get) => {
  const { on_user, on_agent, done } = get(onListsAtom);
  const { byId } = get(obligationsAtom);
  const agent = get(agentAtom);
  const describe = (row: CurrentOnListItem) => ({
    obligation: row.obligation,
    question: questionFor(get, row.id) ?? null,
    status: workStatus(row, agent),
    detail:
      row.obligation.state === "running"
        ? (row.obligation.start?.text ?? row.workflow?.detail)
        : workResult(get, row) || null,
  });
  return {
    plan: get(planAtom),
    on_user: on_user.map(({ obligation, also }) => [
      obligation,
      ...also.map((id) => byId.get(id)!),
    ]),
    on_agent: workGroups(on_agent).flatMap((group) => group.items.map(describe)),
    answered: done.filter((row) => row.owner === "user").map((row) => row.obligation),
    finished: done.filter((row) => row.owner === "agent").map(describe),
  };
});
type PageReading = PageObligations & { readonly work: Atom.Type<typeof workAtom> };

export function readObligations(get: AtomRead, region: ThreadRegion): RegionObligations;
export function readObligations(get: AtomRead): PageReading;
/** The page's obligations, or those `region` holds, read through `get`. Accepts a
 *  `SourceElement`, a region id string, or a live DOM `Node`. A region its author's
 *  Source names, as each of the three does on a page Leaf draws, is looked up in the
 *  filings built once per reading; a node no Source drew, such as the page's body, is
 *  read where it stands (`regionKey`). */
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
  const key = regionKey(get, region);
  const all = heldBy(get, region, key, page);
  const { items: user, inMessages } = userBy(get, region, key);
  let places: ReadonlyMap<string, Element> | null = null;
  return {
    phase: page.phase,
    all,
    user,
    unanswered: all.filter((item) => item.state !== "ended"),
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
          (inMessages.includes(item) && item.source.kind === "widget"
            ? messageElementIn(item.source.id, region)
            : null);
        if (at) scoped.set(item.id, at);
      }
      for (const item of all) {
        if (scoped.has(item.id)) continue;
        const at =
          item.thread !== null
            ? messageElementIn(item.source.id, region)
            : obligationSource(item);
        if (at) scoped.set(item.id, at);
      }
      return (places = scoped);
    },
    // Read when asked, so a widget that doesn't ask doesn't draw again as the captured
    // widgets change.
    get asks() {
      return asks(get, region, key);
    },
  };
}

const NOWHERE = Object.freeze({ source: null, context: null, node: null });

// The element a widget's obligation answers at, whose commands answer it, and nothing
// for any other kind's. A page widget has one element in the document; a message widget
// can be drawn in several surfaces at once, so callers name the drawing (`scope`) and
// receive null without one. Read through a `get` handed it, it follows the element its id
// finds.
export const obligationSource = (
  item: ObligationRecord | null | undefined,
  scope?: Element | null,
  get?: AtomRead,
) => {
  if (item?.source.kind !== "widget") return null;
  if (item.thread === null) return elementByIdWith(get, item.source.id);
  return scope ? elementByIdWith(get, item.source.id, scope) : null;
};

// Where a widget's obligation stands: its source, the context its prompt names, and the
// node that stands for it, which is the context unless another obligation of the
// inventory shares that context (the inventory's `contexts`), where only the source
// can tell them apart.
export function obligationPlace(
  item: ObligationRecord | null | undefined,
  { contexts }: { contexts: ObligationContexts },
  scope?: Element | null,
  get?: AtomRead,
) {
  if (item?.source.kind !== "widget") return NOWHERE;
  const source = obligationSource(item, scope, get);
  const target = item.prompt.target;
  const context = !target
    ? null
    : item.thread === null
      ? elementByIdWith(get, target)
      : scope
        ? elementByIdWith(get, target, scope)
        : null;
  const sharing = contexts.get(item.prompt.target);
  const shared = Boolean(
    sharing && (sharing.size > 1 || (sharing.size === 1 && !sharing.has(item.id))),
  );
  return { source, context, node: shared ? source : context };
}

// Where a to-do's or an update's subject stands on the page: the element or widget it
// names, and nowhere for the page as a whole or a thread. Read through a `get` handed it,
// it follows the element its id finds.
export const subjectPlace = (subject: ServedSubject, get?: AtomRead) =>
  subject.kind === "page" || subject.kind === "thread"
    ? null
    : elementByIdWith(get, subject.id);

// The page's filing of its obligations, once for every region: the inventory's live page
// widgets (`widgets`), filed under the Source elements and ids over each widget's own
// Source, and the actionable On Me obligations of the authored page (`regions`), filed
// by the canonical place of each row: its widget's or its subject's Source for a page
// widget or a page-widget resend, and where placement stands its thread
// (`resolveThreadPlace`) for a row about an anchored thread, with each such place
// (`threadPlaces`). So it follows the page's Source, the inventory, the On lists and
// placement, and reads nothing of the page but where placement stands a thread.
// Unanchored threads and page-wide to-dos stand in no region, and a widget an agent's
// message holds stands where the page draws it (`drawnInMessages`). The one walk of On
// Me here also keeps its rows' obligations in order (`rows`) and those a message's
// widget stands for (`inMessages`), so a region's reading walks On Me no further.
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
  const rows: ObligationRecord[] = [];
  const inMessages: ObligationRecord[] = [];
  for (const item of get(onListsAtom).on_user) {
    const { obligation } = item;
    rows.push(obligation);
    if (item.thread !== null) {
      if (item.kind === "widget") inMessages.push(obligation);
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
  return { widgets, regions, threadPlaces, rows, inMessages };
}).pipe(Atom.keepAlive);

// The id of what an On Me row of the authored page is about, where an element of the
// page stands for it: its widget, or a resend's widget or element; null for a row about
// the page, a thread or nothing.
const rowSubject = (item: CurrentOnListItem) => {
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
// element it stands for or an id, or null for a node no Source drew, such as the
// page's body or what a widget draws, which is read where the page stands now. A live
// node's `drawnFrom` stays on the prior revision's Source until Effect UI's draw writes
// `lfDrawn`, so resolve it through its own scope's reactive index by Seat key first and
// then id, without crossing from a message scope into the page scope.
const regionKey = (
  get: AtomRead,
  region: ThreadRegion,
): SourceElement | string | null => {
  if (typeof region === "string" || "tag" in region) return region;
  if (!(region instanceof Element)) return null;
  const source = drawnFrom(region);
  if (!source) return null;
  const index = readSourceIndex(get, source.scope ?? PAGE_OUTPUT_SCOPE);
  return (
    sourceKeysOf(index).get(source.key) ??
    (source.attrs.id
      ? (index.get(source.attrs.id) as SourceElement | undefined)
      : undefined) ??
    source
  );
};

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

// The members of `items` whose widget an agent's message holds, in a message drawn
// inside `region`. A region of the message's own markup holds the widgets under it in
// that markup (`readSourceIndex`). A region of the page holds those of the threads an
// outlet of a widget under it seats, which draws their messages (records/thread/outlets.js,
// `seatedThreadsAtom`): which threads stand there is state, and where the page draws
// their widgets is read when asked (`messageElementIn`). A region read where it stands
// holds the widgets the page draws under it now.
function drawnInMessages<T>(
  get: AtomRead,
  items: readonly T[],
  ids: {
    widget: (item: T) => string;
    message: (item: T) => { thread: string; message: string } | null;
  },
  region: ThreadRegion,
  key: SourceElement | string | null,
): T[] {
  if (!items.length) return [];
  if (key === null)
    return items.filter((item) => messageElementIn(ids.widget(item), region));
  const inSource = (
    index: ReadonlyMap<string, unknown>,
    id: string | undefined,
  ): boolean => {
    const parents = sourceParentsOf(index);
    for (
      let at = id ? (index.get(id) as SourceElement | undefined) : undefined;
      at;
      at = parents.get(at)
    )
      if (typeof key === "string" ? at.attrs.id === key : at === key) return true;
    return false;
  };
  const scope = typeof key === "string" ? undefined : key.scope;
  if (scope?.kind === "message") {
    const index = readSourceIndex(get, scope);
    return items.filter(
      (item) =>
        ids.message(item)?.message === scope.message &&
        inSource(index, ids.widget(item)),
    );
  }
  const seated = get(seatedThreadsAtom);
  const threads = get(threadStateAtom);
  const page = readPageSourceIndex(get);
  return items.filter((item) => {
    const thread = threadNamed(ids.message(item)?.thread ?? "", threads);
    return Boolean(
      thread &&
      seated.has(thread.id) &&
      inSource(page, thread.anchor?.element ?? undefined),
    );
  });
}
const WIDGET = {
  widget: (item: ObligationRecord) => item.source.id,
  message: (item: ObligationRecord) =>
    item.thread !== null && item.message !== null
      ? { thread: item.thread, message: item.message }
      : null,
};

const regionNode = (region: ThreadRegion): Element | Document | null => {
  if (typeof region === "string") return elementById(region);
  if ("tag" in region) return region.attrs.id ? elementById(region.attrs.id) : null;
  return region instanceof Element || region instanceof Document ? region : null;
};

// The element a message's widget `id` the page draws in `region`: the first the page
// holds where it stands there, else the copy a drawing of the message inside the region
// holds.
const messageElementIn = (id: string, region: ThreadRegion) => {
  const first = elementById(id);
  if (!first) return null;
  if (nodeInRegion(first, region)) return first;
  const root = regionNode(region);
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

// Actionable On Me obligations held by `region` in `on_user`'s order: the
// rows of the authored page it holds, and any widget an agent's message holds that the
// page draws inside it (`inMessages`), each once.
function userBy(
  get: AtomRead,
  region: ThreadRegion,
  key: SourceElement | string | null,
): {
  readonly items: readonly ObligationRecord[];
  readonly inMessages: readonly ObligationRecord[];
} {
  const { regions, threadPlaces, rows, inMessages } = get(filedObligations);
  const onPage = heldUnder(
    region,
    key,
    regions,
    rows,
    (item) => threadPlaces.get(item.id) ?? onPagePlace(item),
  );
  const drawn = drawnInMessages(get, inMessages, WIDGET, region, key);
  if (!drawn.length) return { items: onPage, inMessages: NO_ITEMS };
  const held = new Set<ObligationRecord>([...onPage, ...drawn]);
  return {
    items: rows.filter((obligation) => held.has(obligation)),
    inMessages: drawn,
  };
}
const NO_ITEMS: readonly ObligationRecord[] = Object.freeze([]);

// The live widget obligations of `page.all` that `region` holds, in its order.
function heldBy(
  get: AtomRead,
  region: ThreadRegion,
  key: SourceElement | string | null,
  page: PageObligations,
) {
  const { all, liveWidgets } = page;
  const onPage = heldUnder(
    region,
    key,
    get(filedObligations).widgets,
    liveWidgets.onPage,
    obligationSource,
  );
  const inMessages = drawnInMessages(get, liveWidgets.inMessages, WIDGET, region, key);
  if (!inMessages.length) return onPage;
  const held = new Set([...onPage, ...inMessages]);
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
) => {
  const { onPage, inMessages } = get(askingAtom);
  const held =
    key !== null
      ? hasRegion(get(askingOnPage), key)
      : onPage.some((id) => nodeInRegion(elementById(id), region));
  if (held) return true;
  const { descriptors } = get(runtimeAtoms.document);
  const message = (id: string) => {
    const { document } = descriptors.get(id) ?? {};
    return document?.kind === "thread" && document.thread && document.message
      ? { thread: document.thread, message: document.message }
      : null;
  };
  return (
    drawnInMessages(get, inMessages, { widget: (id) => id, message }, region, key)
      .length > 0
  );
};
