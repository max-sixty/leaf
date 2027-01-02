/* The current annotation inventory, independent of its page presentation.

   The inventory is a reading, one atom (`annotationInventory.atom`) that its readers
   take through `get`: the margin's pass, which paints it (application.js), and the
   Page Map, which lists it (panel/page-map-dialog.js). The margin keeps the entries it
   last painted, which its card reads (margin-projection.js), until its rail is a view
   of its own. The inventory folds the application's published Threads, work lists,
   provenance and workflows together with producer-declared contributions into entries,
   each with the element it is about and where it stands on the page (`Inventory`). No
   renderer folds events or owns a second target inventory.

   A collection draws on one reading of what it collects from of Leaf's
   (`inventoryReading`), read through `get`, and follows what it looks up of the page
   the same way: where placement stands each thread and saved draft (`placedThread`),
   each element it finds by id (`elementByIdWith`), the page's filings, by which a
   target that leaves the page and comes back stands again (`followFiling`), the words
   that name each target (`addressableLabelWith`), and the contributions published
   (features/contributions.js, `followContributions`). So words a revision or a script
   writes into a target rename its entry, though they move none of its threads.

   An item says what a press on it does as data (`ItemAct`), beside what it is: the
   thread it opens, the draft it resumes and the contributed reading it runs are its own,
   and the act adds the question it walks to or what to say as it reveals its target.
   `makeItemActs` runs an act through the owners that do it, so the margin and the Page
   Map run every press the same way.

   Each collection reads the whole page's records, and the words of each target its
   threads quote a passage of (`passageRows`). An entry stays the same object from one
   collection to the next for as long as what it is made from holds still
   (`keptEntry`), so a reader learns whether an entry changed by comparing the two. */
import { Atom, Context, Equal, Option, Effect } from "/vendor/effect-ui.js";
import { standingRepliesAtom } from "../records/thread/focus.js";
import { standsOnPage } from "../records/thread/replies.js";
import { KINDS } from "../base/contribution-model.js";
import { drawingWidget } from "../base/widget-roots.js";
import { inlineText, joinInline, quotedInline, type Inline } from "../lib/inline.js";
import { labelWords } from "../lib/text-format.js";
import { contributionEntries, followContributions } from "./contributions.js";
import { marginRow, threadMarks } from "./margin-model.js";
import { agentAtom, selectPart } from "../state/semantic-state.js";
import { livePoint } from "../readings/anchor-line.js";
import { runtimeAtoms } from "../state/context.js";
import {
  DATUM,
  elementByIdWith,
  followFiling,
  inlineOfSegments,
  quoteFrom,
  textNodesUnder,
} from "../readings/passages.js";
import { addressableLabelWith, kindWord } from "../readings/addressable-names.js";
import { eachPlace } from "../readings/quote-search.js";
import { draftedThreads, threadStateAtom } from "../records/thread/state.js";
import {
  readingOrder,
  readingPlace,
  targetElement,
  targetSegments,
  targetSurface,
} from "../readings/resolved-target.js";
import { focusedVisualPart } from "../state/visual-parts.js";
import { draftAnchor, draftSends, draftsAtom } from "../records/drafts.js";
import { putAwayDraftsAtom } from "../records/draft-editors.js";
import { projectionOriginsAtom } from "../records/projection/authored.js";
import { currentProjectionAtom } from "../records/projection/state.js";
import { answers } from "../state/projection/model.js";
import { declarationFor } from "../state/registry.js";
import { Notifications } from "../transport/notifications.js";
import {
  markedDraftsAtom,
  markedThreadsAtom,
  outletThreadsAtom,
} from "../records/thread/outlets.js";
import { threadName } from "../records/thread/messages.js";
import { outlineContexts } from "../records/thread/placement.js";
import {
  isPageWidgetWorkflow,
  isWorkflowProgress,
  progressFace,
  strongestWorkflow,
  ownTaskWord,
  workflowWord,
} from "../records/thread/workflow.js";
import { agentText, inlineWords, leafText } from "../base/voice.js";
import { under } from "../lib/composed-tree.js";
import { shadowHost } from "../shared/shadow-host.js";
import {
  builtIn,
  composedParentNode,
  isElement,
  renderedOrdering,
} from "../shared/shadow-tree.js";
import { placeOf, questionBound } from "../records/current-target.js";
import { questionPlace, workAtom } from "../records/work/place.js";
import { hasSource } from "../state/work/source.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import {
  changeAccount,
  changeCard,
  changeSince,
  comparisonAtom,
  comparisonChangesAtom,
  openedChangeAtom,
  toggleChangeCard,
} from "./version.js";
import { GENERATED, inChrome } from "../base/ui-marks.js";
import { standsIn } from "../readings/anchor-resolution.js";
import { scrollToElement } from "./anchor-travel.js";
import type {
  AnnotationItem,
  ItemAct,
  MarginRow,
  MarginGroup,
} from "./margin-model.js";
import type { ContributionOffer, ContributionSource } from "./contributions.js";
import type { Anchor, Workflow } from "../../types/domain.js";
import type { ThreadRecord } from "../records/thread/workflow.js";
import {
  placedThread,
  savedDraftPlace,
  type Placement,
} from "../records/thread/placement.js";
import type { Segment } from "../readings/passages.js";
import type { Change } from "./version.js";
import type { Said, Words } from "../base/voice.js";
import type { ListedDraft } from "../records/drafts.js";
import { PageModes } from "../dom/page-modes.js";
import {
  AnchorTravel,
  PageNavigation,
  WritingResume,
} from "../records/app-services.js";
export type { AnnotationItem };

// The words of every question's row, one reading for all of them, so a collection
// finds each row's words unchanged by identity rather than by reading them
// (`captureItem`).
const WAITING_ON_ME = leafText("Waiting on me");
// Where each published workflow still in progress stands in the published order, by
// its id.
const inProgressAtom = selectPart(
  (root) =>
    new Map(
      root.effective.workflows.flatMap((workflow, at) =>
        isWorkflowProgress(workflow) ? [[workflow.id, at]] : [],
      ),
    ),
).atom;
export type InventoryRow = MarginRow<ContributionOffer>;
type EntryGroup = MarginGroup<ContributionOffer>;
/** A collection: its entries, in the page's reading order, the comparison's changes it
 *  read, which a change's item names by place (`ItemAct`), and, by each entry's key,
 *  the element it is about (`targets`), the row inside it a pointed entry stands by
 *  (`points`), the surface of the part of a picture an entry is about (`parts`), and the
 *  passage a quoting entry stands by (`passages`), with the group each entry was made
 *  from, which the next collection keeps the entry by (`keptEntry`). */
export type Inventory = Readonly<{
  entries: readonly InventoryRow[];
  changes: readonly Change[];
  targets: ReadonlyMap<string, Element>;
  points: ReadonlyMap<string, Element>;
  parts: ReadonlyMap<string, Element>;
  passages: ReadonlyMap<string, Placement>;
  made: Made;
}>;
type Made = ReadonlyMap<string, { group: EntryGroup; entry: InventoryRow }>;
type Pointed = {
  key: string | null;
  element?: Element | null;
  passage?: Placement | null;
  name: Inline | null;
  surface?: Element | null;
};
type Group = {
  key: string;
  target: Element;
  point: Element | null;
  passage: Placement | null;
  name: Inline | null;
  surface: Element | null;
  word: string;
  subject: string | null;
  items: AnnotationItem[];
  offers: ContributionSource[];
};
// The groups a collection makes, and what it calls each target's kind, which it reads
// once for each target through the collection's `get`.
type Collecting = {
  groups: Map<string | Element, Group>;
  kindOf: (target: Element) => string;
};
/** The first option a margin cluster's spill holds, which the Page Map opens on: a
 *  contribution's entry by its key and owner, or a reading by its items' keys
 *  (base/contribution-model.js, `contributionItemKey`). */
export type SpilledOption =
  | { readonly kind: "contribution"; readonly key: string; readonly owner: string }
  | { readonly kind: "reading"; readonly items: readonly string[] };
/** The page map's door (panel/page-map-dialog.js), as the margin and Go-to reach it. */
export class PageMapDoor extends Context.Service<
  PageMapDoor,
  Readonly<{
    /** Opens the map, on `entry` and the option of it a cluster spilled if any, handing
     *  the user back to `invoker`, else to where they stand. One that names no entry
     *  starts on the words a move took from the last one's search, which could hide the
     *  group another names. */
    open: (
      entry?: InventoryRow | null,
      options?: { invoker?: Element | null; spilled?: SpilledOption | null },
    ) => unknown;
    /** Whether `node` stands in the map, opened on the entry about `candidate`. */
    contains: (candidate: Element | null, node: Node | null) => boolean;
  }>
>()("leaf/PageMapDoor") {}

/** What a collection draws on of Leaf's state, read through `get`: the threads, the
 * replies a resolved one keeps its row for (`standingRepliesAtom`), and those a
 * widget seats; the drafts, and those the user put away, which the margin marks; the
 * questions and tasks; the projection and its derived provenance
 * origins; the workflows, those in progress, and the revision shown; what the page
 * calls its agent; and the comparison's changes, the version they are against, the one
 * whose card stands open and the stamp of the revision shown, which a change's row says
 * (features/version.js, `Comparing`). */
export const inventoryReading = (get: AtomRead) => {
  const threads = get(threadStateAtom);
  const putAway = get(putAwayDraftsAtom);
  return {
    threads,
    replies: get(standingRepliesAtom),
    seated: get(outletThreadsAtom),
    marked: get(markedThreadsAtom),
    markedDrafts: get(markedDraftsAtom),
    drafts: get(draftsAtom),
    putAway,
    work: get(workAtom),
    projection: get(currentProjectionAtom),
    origins: get(projectionOriginsAtom),
    workflows: get(runtimeAtoms.workflows),
    inProgress: get(inProgressAtom),
    revision: get(runtimeAtoms.revision),
    agent: get(agentAtom),
    changes: get(comparisonChangesAtom),
    comparison: get(comparisonAtom),
    openedChange: get(openedChangeAtom),
    currentStamp: get(runtimeAtoms.currentStamp),
  };
};
export type InventoryReading = ReturnType<typeof inventoryReading>;

// The receipt a group of items carries: the strongest of the workflows they name still
// in progress, as published rather than as each item holds it, so the strongest is the
// server's. A receipt is looked up by its id among those in progress, so each item costs
// what it holds rather than every workflow on the page.
function receiptOf(
  { workflows, inProgress }: Pick<InventoryReading, "workflows" | "inProgress">,
  items: readonly AnnotationItem[],
) {
  const receipts = new Set<number>();
  for (const { workflowReceipt } of items) {
    const index = workflowReceipt ? inProgress.get(workflowReceipt.id) : undefined;
    if (index !== undefined) receipts.add(index);
  }
  return strongestWorkflow(
    [...receipts].sort((a, b) => a - b).flatMap((index) => workflows[index] ?? []),
  );
}

// A thread standing on the page (`standsOnPage`), filed under the element placement put
// it at, and its placement (`threadsByPlace`).
type Filed = {
  thread: ThreadRecord;
  placement: NonNullable<ReturnType<typeof placedThread>>;
};

/** The inventory's atom and its readers. Where placement stands a thread or a saved draft
 *  (`placedAt`, `savedAt`) and what it reads of Leaf's state (`reading`) are what a test
 *  hands in; the page's inventory is `annotationInventory`. */
export function createAnnotationInventory({
  placedAt = placedThread,
  savedAt = savedDraftPlace,
  reading = inventoryReading,
}: {
  placedAt?: typeof placedThread;
  savedAt?: typeof savedDraftPlace;
  reading?: (get: AtomRead) => InventoryReading;
} = {}) {
  const humanized = (value: string | null | undefined) =>
    String(value ?? "")
      .replace(/[-_]+/g, " ")
      .trim();

  // A target is named from the nearest element with an id, itself or one around it, and
  // below that by each element's place among its authored siblings. A name reads only
  // the siblings between the target and that element, so naming every target costs the
  // page once rather than its square, and a name survives content added above the id.
  function targetPath(target: Element): string {
    const host = shadowHost(target.getRootNode());
    // IDs and sibling paths are scoped to a shadow root. Prefix them with the host's
    // own stable path so two instances of the same shadow template stay distinct,
    // while a live-revision replacement at the same authored coordinate can still
    // retain its marker and preview focus.
    const prefix = host ? `${targetPath(host)}/shadow/` : "";
    const own = builtIn(target, "id");
    if (own) return `${prefix}id:${own}`;
    const steps = [];
    let from = "path:";
    for (let node = target; ;) {
      // A projected datum's node is generated, so it stands at no authored position
      // among its siblings; it is named by its widget and key, which also survive a
      // renderer replacing it (records/projection/data.js).
      const projection = node.matches(DATUM) ? drawingWidget(node)?.id : undefined;
      if (projection) {
        from = `item:${projection}/${node.getAttribute("data-lf-item")}:`;
        break;
      }
      const id = builtIn(node, "id");
      if (id) {
        from = `id:${id}/`;
        break;
      }
      const parent =
        node.parentElement ??
        (node.parentNode instanceof ShadowRoot ? node.parentNode : null);
      if (!parent) break;
      const siblings = [...builtIn(parent, "children")].filter(
        (candidate) => !candidate.matches(GENERATED),
      );
      steps.push(`${node.localName}:${siblings.indexOf(node)}`);
      if (node.localName === "body" || parent instanceof ShadowRoot) break;
      node = parent;
    }
    return `${prefix}${from}${steps.reverse().join("/")}`;
  }

  // Where a group stands in the page's reading order (readings/resolved-target.js,
  // `readingOrder`): the row it points into, else its passage, else its target.
  const placeIn = (group: Group) => {
    const place = readingPlace(group.passage, group.point);
    return place.node ? place : { ...place, node: group.target };
  };

  // A pointed row is named by its words as the page reads them, cells and blocks apart.
  const pointName = (words: Inline | null | undefined): Inline | null =>
    words && inlineText(words) ? quotedInline(words, 32) : null;
  // A part of a picture threads are about is named by the label its visual registers,
  // as the comment box names it (records/thread/messages.js, `anchorPlaceWith`), which
  // its anchor resolved with it, and stands by the part where the picture draws it, at
  // the picture's top where it draws none yet.
  const partRow = (target: Element, placement: Placement, id: string): Pointed => {
    const element = targetElement(placement);
    const drawn = element && element !== target ? element : null;
    return {
      key: `visual:${id}`,
      element: drawn,
      name: (placement.kind === "element" && placement.label) || id,
      surface: drawn && (targetSurface(placement) ?? drawn),
    };
  };
  // An item equal to the one last at its place comes back as that object (`Equal.equals`).
  function captureItem(
    reading: InventoryReading,
    item: AnnotationItem,
    last: AnnotationItem | undefined,
  ) {
    const candidate = {
      ...item,
      carriesWorkflow: Boolean(receiptOf(reading, [item])),
    };
    return last && Equal.equals(last, candidate) ? last : Object.freeze(candidate);
  }

  // The receipt `items` carry (`receiptOf`), as a reader through `get` reads it, as the
  // margin does for a choice among an entry's items.
  const workflowReceipt = (get: AtomRead, items: readonly AnnotationItem[]) =>
    receiptOf(
      { workflows: get(runtimeAtoms.workflows), inProgress: get(inProgressAtom) },
      items,
    );
  // One group per target, one more for each row inside it that pointing gestures stood
  // threads at (readings/anchor-line.js), one more for each passage threads quote, with
  // those that overlap it (`passageOwners`), and one more for each part of a picture
  // threads are about (state/visual-parts.js): those threads stand there together, by
  // what they are about, and everything else about the target (its other threads, a
  // question's marker, a widget's actions) keeps the target's own row. `pointed` is `{ key, element, passage, name, surface }`: the row's key (a pointed
  // row's its first comment gave it, a passage's from its words, `passageRows`, a part's
  // its id), the element it stands by or the passage (a resolved anchor), the words
  // that name it, and, where that element is the part the row is about, the part's
  // surface.
  function groupFor(
    { groups, kindOf }: Collecting,
    target: Element,
    pointed: Pointed | null = null,
  ) {
    const key = pointed ? `${targetPath(target)}@${pointed.key}` : targetPath(target);
    const slot = pointed ? `point:${key}` : target;
    let group = groups.get(slot);
    if (!group) {
      group = {
        key,
        target,
        point: pointed?.element ?? null,
        passage: pointed?.passage ?? null,
        name: pointed?.name ?? null,
        surface: pointed?.surface ?? null,
        word: kindOf(target),
        subject: null,
        items: [],
        offers: [],
      };
      groups.set(slot, group);
    }
    return group;
  }

  // The row key a passage of `target` gives: its words as the page reads them, and which
  // occurrence of those words in the target's reading it is, counting the copies that
  // stand wholly before it, one after another. Threads quoting the same words give the
  // same key, and none of them settling or arriving changes it, so the row and a card
  // open on it outlive them. A re-render that removes an earlier occurrence renumbers it
  // and builds the row again, as a shifted path does an id-less target's.
  //
  // Every passage threads quote in a target is keyed from one reading of it: where each
  // passage starts among the target's words, heard as they are read, and every place its
  // words stand in them before that.
  function passageRows(
    target: Element,
    quoted: readonly (readonly [Segment, ...Segment[]])[],
  ): string[] {
    const segments = textNodesUnder(target);
    // How many of the target's words stand before each passage's first character, as
    // reading the target only up to there would say: all of them where the passage
    // starts in none of its text nodes.
    const starts = new Map<Text, Map<number, number | undefined>>();
    for (const [{ node, start }] of quoted)
      starts.set(node, (starts.get(node) ?? new Map()).set(start, undefined));
    const text = quoteFrom(segments, (node, offset, length) => {
      const at = starts.get(node);
      if (at?.has(offset)) at.set(offset, length);
    });
    const before = ({ node, start }: Segment) =>
      starts.get(node)?.get(start) ?? text.length;
    return quoted.map((passage) => {
      const said = quoteFrom(passage);
      const ahead = before(passage[0]);
      // No words split a reading between every character.
      let count = said ? 0 : ahead - 1;
      let end = 0;
      for (const place of eachPlace(text, said)) {
        if (place < end) continue;
        if (place + said.length > ahead) break;
        count += 1;
        end = place + said.length;
      }
      return JSON.stringify([said, count]);
    });
  }
  // Which passages stand in one row: those that share a character, whatever targets they
  // are in, and those that share one with a passage in it, since a press on shared words
  // can name only one of their threads and the row's Previous and Next reach the rest.
  // Each passage's row is named by the first of `passages` in it.
  function passageOwners(passages: readonly (readonly Segment[] | null)[]): number[] {
    const owners = passages.map((_, at) => at);
    const ownerOf = (at: number): number =>
      owners[at] === at ? at : (owners[at] = ownerOf(owners[at] as number));
    const inText = new Map<Text, { at: number; start: number; end: number }[]>();
    passages.forEach((segments, at) => {
      for (const { node, start, end } of segments ?? []) {
        if (end <= start) continue;
        const pieces = inText.get(node) ?? [];
        pieces.push({ at, start, end });
        inText.set(node, pieces);
      }
    });
    for (const pieces of inText.values()) {
      pieces.sort((left, right) => left.start - right.start);
      // The piece reaching furthest of those before.
      let reach: (typeof pieces)[number] | null = null;
      for (const piece of pieces) {
        if (reach && piece.start < reach.end) {
          const [one, other] = [ownerOf(piece.at), ownerOf(reach.at)];
          owners[Math.max(one, other)] = Math.min(one, other);
        }
        if (!reach || piece.end > reach.end) reach = piece;
      }
    }
    return owners.map((_, at) => ownerOf(at));
  }
  // A reading of each target made once a pass, however many of its groups ask.
  const perTarget = <T>(read: (target: Element) => T) => {
    const kept = new Map<Element, T>();
    return (target: Element) => {
      if (!kept.has(target)) kept.set(target, read(target));
      return kept.get(target) as T;
    };
  };

  function add(
    collecting: Collecting,
    target: Element | null | undefined,
    item: AnnotationItem,
    pointed: Pointed | null = null,
  ) {
    if (!target?.isConnected || inChrome(target)) return;
    groupFor(collecting, target, pointed).items.push(item);
  }

  // A receipt's face is its category's symbol and rank under the receipt's own word,
  // so one reading of a receipt never names a different stage than its text does. Its
  // context is what the agent said of it.
  function agentWorkflowFace(
    { agent }: InventoryReading,
    receipt: Workflow | null | undefined,
  ): {
    kind: "waiting" | "activity" | "delivery" | "sent";
    word: Said;
    context: Words | null;
  } | null {
    if (!receipt) return null;
    const word = workflowWord(receipt, agent);
    if (!word) return null;
    const said = receipt.detail ? [agentText(receipt.detail)] : [];
    return {
      kind:
        // A stalled receipt, a terminal dialog, or a handed-back failure waits.
        receipt.state === "stalled" || receipt.reason !== null
          ? "waiting"
          : receipt.state === "running"
            ? "activity"
            : receipt.delivered
              ? "delivery"
              : "sent",
      word,
      context: said.length ? said : null,
    };
  }

  const marginThreadItem = (thread: ThreadRecord): string => `comment:${thread.id}`;

  // An entry is a function of its group (`marginRow`). Array fields hold items
  // retained by identity (items via `captureItem`, offers that carry controls), while
  // its title and scalar/record fields (such as `workflowReceipt`) compare structurally
  // via `Equal.equals`.
  // A group holding what the last collection's entry under its key was made from keeps
  // that entry.
  function keptEntry(group: EntryGroup, previous: Made): InventoryRow {
    const last = previous.get(group.key);
    if (!last) return marginRow(group);
    const held = (field: keyof EntryGroup) => {
      const [was, now] = [last.group[field], group[field]];
      return field !== "title" && Array.isArray(now) && Array.isArray(was)
        ? was.length === now.length && now.every((thing, at) => thing === was[at])
        : Equal.equals(was, now);
    };
    return (Object.keys(group) as (keyof EntryGroup)[]).every(held)
      ? last.entry
      : marginRow(group);
  }

  // A command's subject does not depend on whether an overlay or exact widget seat
  // has realized its discussion. Attachment place and pointed row share the same
  // resolved record as collection, navigation and paint. A thread on a part of a
  // picture, which stands at the picture, is about that part alone: it is at a node
  // inside the part, or at the picture itself where focus there stands on that part,
  // as a chart's keys stand on a point (`focusedVisualPart`), and at no other place in
  // the picture. There it outranks a thread on the whole picture, as a pointed row
  // does, since it is about where the user stands.
  //
  // The threads standing on the page (`standsOnPage`) are filed under the element
  // placement put each at, which is Leaf's own state: filed once for every reader, read
  // through `get`, which follows the threads, the replies one stands for, the drafts and
  // placement. It stays alive once read, since a reading made once, as a press makes,
  // would otherwise file every thread again at each read. A reading of the threads at a
  // node climbs from the place it stands for through the page as it stands now, so a
  // node moved while focus stays on it is read where it is, and takes the threads filed
  // under the nearest element that holds one about where it stands.
  const threadsByPlace = Atom.make((get) => {
    const byPlace = new Map<Element, Filed[]>();
    const state = get(threadStateAtom);
    const replies = get(standingRepliesAtom);
    const drafted = draftedThreads(get(draftsAtom), state);
    for (const thread of state.collection.threads) {
      if (!standsOnPage(thread, replies, drafted)) continue;
      const placement = placedAt(get, thread.id);
      const target = placement?.place;
      if (!target) continue;
      const filed = byPlace.get(target);
      if (filed) filed.push({ thread, placement });
      else byPlace.set(target, [{ thread, placement }]);
    }
    return byPlace;
  }).pipe(Atom.keepAlive);
  // `chrome` is whether the reader is Leaf's own, as a node of its chrome is, or the card
  // asking what else stands on the target it hangs from. Stops at `questionBound`
  // (records/current-target.js).
  function threadIdsAt(get: AtomRead, node: Node | null, chrome = inChrome(node)) {
    const place = placeOf(get, node);
    // A node at no place on the page, as a field in the chrome, has no thread there.
    if (!place) return [];
    const bound = questionBound(get, place);
    const byPlace = get(threadsByPlace);
    for (let at: Node | null = place; at; at = composedParentNode(at)) {
      if (!isElement(at)) continue;
      const filed = byPlace.get(at);
      const ids = filed ? threadsAt(place, at, filed, chrome) : [];
      if (ids.length) return ids;
      if (at === bound) break;
    }
    return [];
  }
  // Which of the threads filed under `target`, an element holding `place`, are at the
  // place, read off where each stands now: its pointed row's box and the part of a
  // picture focus stands on. A thread that stands in for something its widget hasn't
  // drawn (`standsIn`) is about nothing drawn there, so only Leaf's own mark or view of
  // the target (`chrome`) is at it. One on the row its anchor names is about that row
  // still, as a passage is whose first row is the one not drawn.
  function threadsAt(
    place: Element,
    target: Element,
    filed: readonly Filed[],
    chrome: boolean,
  ) {
    let standsOn: string | null | undefined;
    // How a thread on part `element` of picture `target` stands at the place: 3 where
    // it is about where the user stands, null where it is about another part, and
    // undefined for any other thread.
    const partRank = ({ anchor }: ThreadRecord, element: Element) => {
      if (!anchor?.part || element === target) return undefined;
      if (under(place, element)) return 3;
      if (place !== target) return null;
      if (standsOn === undefined) standsOn = focusedVisualPart(target)?.id ?? null;
      return standsOn === anchor.part ? 3 : null;
    };
    let best = null;
    for (const { thread, placement } of filed) {
      const onItsRow =
        placement.element?.getAttribute("data-lf-item") === thread.anchor?.item;
      if (!chrome && !onItsRow && standsIn(thread.anchor, placement)) continue;
      const part =
        placement.kind === "element" ? partRank(thread, placement.element) : undefined;
      if (part === null) continue;
      const point = livePoint(target, placement.point);
      const rank = part ?? (!point ? 1 : under(place, point) ? 2 : 0);
      if (best && point === best.point && rank === best.rank) {
        best.ids.push(thread.id);
        continue;
      }
      if (!best || rank >= best.rank) best = { point, rank, ids: [thread.id] };
    }
    return best?.ids ?? [];
  }

  // Each collection builds every group on the page again from every record, and sorts
  // them all, though a gesture changes few of them, a cost that grows with the page
  // (`leaf-dev bench` measures it), and sending a comment runs two. Not
  // yet built: keep each group between collections while its records are the same
  // objects and the page's reading stands (readings/passages.js, `PageWalk`), build
  // again only the groups that changed, and sort again only when that reading moves,
  // placing a new group into the kept order. A collection would then cost what the
  // gesture changed.
  //
  // A collection follows, through `get`, what it reads of Leaf's state (`reading`),
  // where placement stands each thread and saved draft, the page's filings (the
  // elements it finds by id and heading, which say whether a target stands on the
  // page), the words that name each target, and the contributions published, and keeps
  // each entry the last collection made from what it is made from now (`previous`).
  function collect(get: AtomRead, reading: InventoryReading, previous: Made) {
    followContributions(get);
    followFiling(get);
    const byId = (id: string | null | undefined) =>
      id ? elementByIdWith(get, id) : null;
    const labelInlineOf = perTarget((target) => addressableLabelWith(get, target));
    const labelOf = perTarget((target) => inlineText(labelInlineOf(target)));
    const kindOf = perTarget(kindWord);
    const collecting: Collecting = { groups: new Map(), kindOf };
    const receiptByCoordinate = new Map<string, Workflow>();
    for (const receipt of reading.workflows) {
      if (!isPageWidgetWorkflow(receipt, reading.revision)) continue;
      // A widget's workflow names its owner, unit and verb.
      const coordinate = receipt.coordinate;
      receiptByCoordinate.set(JSON.stringify(coordinate), receipt);
    }
    // Each new comment the user put away stands as its own entry where it is about. A
    // press resumes it, and its title names what it is about.
    const draftItem = (draft: ListedDraft): AnnotationItem => ({
      kind: "draft",
      id: `draft:${draft.context}`,
      draft: draft.context,
      // What the draft is, not its words, which a view reads where it draws them: the
      // drafts list publishes no keystroke, so words copied here would go stale.
      text: `${draftSends(draft)} draft`,
      context: leafText(draftSends(draft)),
      act: { kind: "draft" },
    });
    const drafted = draftedThreads(reading.drafts, reading.threads);
    const marked = draftedThreads(reading.putAway, reading.threads);
    // What stands on the page, each where anchor placement placed it: a standing thread
    // (open, being replied to, or holding an unsent reply or rewrite draft), marked
    // Draft while one of those drafts is put away, and a put-away new comment's draft
    // (`savedAt`). Each takes the row its passage, pointed row or part gives it, so a
    // comment draft about the passage a thread quotes joins that thread's row, and
    // drafts about two passages of one paragraph, or two points of one chart, stand
    // apart.
    type StandingSubject =
      | { thread: ThreadRecord; draft?: never }
      | { draft: ListedDraft; thread?: never };
    type Standing = StandingSubject & {
      placement: Placement;
      target: Element;
      point: Element | null;
      passage: readonly [Segment, ...Segment[]] | null;
      anchor: Anchor;
    };
    const standing: Standing[] = [];
    const quotedIn = new Map<Element, (readonly [Segment, ...Segment[]])[]>();
    const stand = (
      subject: StandingSubject,
      placement: Placement | null | undefined,
      anchor: Anchor,
    ) => {
      const target = placement?.place;
      if (!target) return;
      const [first, ...rest] = targetSegments(placement);
      const point = livePoint(target, placement.point);
      const passage: readonly [Segment, ...Segment[]] | null =
        !point && first ? [first, ...rest] : null;
      if (passage) quotedIn.set(target, [...(quotedIn.get(target) ?? []), passage]);
      standing.push({ ...subject, placement, target, point, passage, anchor });
    };
    // Where placement puts each, as it stands now, which the collection follows.
    for (const thread of reading.threads.collection.threads) {
      if (
        !thread.anchor ||
        reading.seated.has(thread.id) ||
        !standsOnPage(thread, reading.replies, drafted)
      )
        continue;
      stand({ thread }, placedAt(get, thread.id), thread.anchor);
    }
    for (const draft of reading.putAway) {
      const anchor = draftAnchor(draft);
      if (anchor) stand({ draft }, savedAt(get, draft.context), anchor);
    }
    const rows: Map<Element, string[]> = new Map(
      [...quotedIn].map(([target, quoted]) => [target, passageRows(target, quoted)]),
    );
    const passageKeys = standing.map(({ target, passage }) =>
      passage ? (rows.get(target)?.shift() as string) : null,
    );
    const owners = passageOwners(standing.map(({ passage }) => passage));
    standing.forEach((item, at) => {
      const { placement, point, passage, anchor } = item;
      const owner = owners[at] as number;
      const { target } = standing[owner] as Standing;
      const pointed: Pointed | null = point
        ? {
            key: placement.pointRow,
            element: point,
            name: pointName(placement.pointWords),
          }
        : anchor.part
          ? partRow(target, placement, anchor.part)
          : passage
            ? {
                key: passageKeys[owner] as string,
                passage: placement,
                name:
                  pointName(inlineOfSegments(passage, item.target)) ??
                  pointName(anchor.quote),
              }
            : null;
      if (item.thread) {
        const { thread } = item;
        const id = thread.id;
        const hasDraft = marked.has(id);
        const markOutlet = reading.marked.get(id)?.outlet;
        add(
          collecting,
          target,
          {
            kind: "comment",
            // One row per thread; its attempt-derived id stays constant across admission,
            // so the row and its reply box stay mounted when the log answers.
            id: marginThreadItem(thread),
            text: inlineText(threadName(thread)),
            thread,
            ...(hasDraft ? { drafted: true as const } : {}),
            ...(markOutlet ? { markOutlet } : {}),
            // The Thread record already combines server attention with the local
            // workflow overlay. Margin and Page Map carry that reading rather than
            // deriving another answer from raw turn or workflow fields. Work decorates
            // the thread control; it never replaces the control's comment face or its
            // disclosure action.
            ...threadMarks(thread, reading.agent, hasDraft),
            act: { kind: "thread" },
          },
          pointed,
        );
      } else {
        const markOutlet = reading.markedDrafts.get(item.draft.context)?.outlet;
        add(
          collecting,
          target,
          markOutlet ? { ...draftItem(item.draft), markOutlet } : draftItem(item.draft),
          pointed,
        );
      }
    });
    // A widget's question has a place on the page (records/work/place.js); the rest
    // have no node.
    for (const item of reading.work.user) {
      const id = item.id;
      const target = questionPlace(item, reading.work, null, get).node;
      if (!target) continue;
      add(collecting, target, {
        kind: "question",
        id: `question:${id}`,
        // The group this row stands in already names the question; the row says why it is
        // there, since these are the questions the user owes.
        text: "Waiting on me",
        words: WAITING_ON_ME,
        // The marker's own label is the question, which says more than the kind its
        // glyph already shows: the widget's name.
        label: labelOf(target) || null,
        act: { kind: "question", id },
      });
    }

    const contributedTarget = new Map<Element, Element>();
    for (const offered of contributionEntries()) {
      const node = offered.target();
      if (!node?.isConnected || inChrome(node)) continue;
      const source = offered.source();
      if (source) contributedTarget.set(source, node);
      if (!contributedTarget.has(node)) contributedTarget.set(node, node);
    }
    const { projection } = reading;
    const activityAlreadyShown = new Set();
    const acknowledged = new Set();
    for (const [coordinate, entry] of projection.desired) {
      if (entry.e.kind !== "action") continue;
      const widgetTarget = byId(entry.unit) ?? byId(entry.e.widget);
      const question = entry.unit
        ? reading.work.byId.get(`widget:${entry.unit}`)
        : null;
      const target =
        (widgetTarget ? contributedTarget.get(widgetTarget) : null) ??
        (question ? questionPlace(question, reading.work, null, get).node : null) ??
        widgetTarget;
      if (!target) continue;
      const receipt = receiptByCoordinate.get(coordinate);
      if (!receipt) continue;
      const subjectTarget = widgetTarget ?? target;
      const account = [kindOf(subjectTarget), humanized(entry.e.verb), labelOf(target)]
        .filter(Boolean)
        .join(" · ");
      const accountInline = joinInline(
        [kindOf(subjectTarget), humanized(entry.e.verb), labelInlineOf(target)],
        " · ",
      );
      const face = agentWorkflowFace(reading, receipt);
      if (!face) continue;
      if (face.kind === "activity")
        activityAlreadyShown.add(`widget:${receipt.subject.id}`);
      acknowledged.add(target);
      if (widgetTarget) acknowledged.add(widgetTarget);
      // The margin leaves an answer's Queued and Delivered to the widget that asked
      // (`delivered`).
      const drawn =
        ["sent", "delivery"].includes(face.kind) &&
        !receipt.unclaimed &&
        declarationFor(byId(entry.e.widget))?.question === entry.e.verb &&
        answers(entry);
      add(collecting, target, {
        kind: face.kind,
        id: `acknowledgment:${receipt.id}`,
        ...(drawn && { marker: false }),
        text: labelWords(`${face.word.text} · ${account}`),
        // The same name as its rows show it, the receipt's word in its speaker's face.
        words: [face.word, " · ", inlineWords(accountInline)],
        // What the receipt is about, which its marker names after the receipt's word
        // (margin-rail.js, `markerName`).
        subject: labelWords(account),
        workflowFace: Object.freeze({
          ...KINDS[face.kind],
          label: face.word.text,
          voice: face.word.voice,
        }),
        workflowReceipt: receipt,
        ...(face.context ? { context: face.context } : {}),
        act: { kind: "reveal", account: `${face.word.text}: ${account}` },
      });
    }

    for (const origin of reading.origins) {
      const target = byId(origin.unit);
      if (!target) continue;
      // A gesture the agent still owes an answer to stands under its workflow row, which
      // says the change is the user's and where it has got to; its provenance row would
      // say the first half again.
      if (origin.origin === "user" && acknowledged.has(target)) continue;
      const face = KINDS[origin.origin];
      add(collecting, target, {
        kind: origin.origin,
        id: `state-origin:${origin.origin}:${origin.unit}`,
        // Durable provenance belongs in Page Map rather than another target margin entry:
        // it remains explicit without changing the page's action density or geometry.
        marker: false,
        text: labelWords(
          [face.label, kindOf(target), labelOf(target)].filter(Boolean).join(" · "),
        ),
        words: [
          inlineWords(
            joinInline([face.label, kindOf(target), labelInlineOf(target)], " · "),
          ),
        ],
        act: {
          kind: "reveal",
          account: `${face.label}: ${labelOf(target) || kindOf(target)}`,
        },
      });
    }

    // One entry per change (version-comparison.js, `changeRuns`), beside the block the
    // change starts with, or the block beside its gap where it only took blocks out, so
    // a section rewritten whole gets one entry rather than one per paragraph. It says
    // what the change did in blocks (`changeAccount`): "2 paragraphs replaced by 3".
    // Its words and card read the comparison the reading holds (`changes`,
    // `comparison`, `openedChange`, `currentStamp`).
    const comparing = {
      comparison: reading.comparison,
      opened: reading.openedChange,
      stamp: reading.currentStamp,
    };
    reading.changes.forEach((change, index) => {
      const target = change.at;
      const did = changeAccount(change, comparing);
      const account = changeSince(change, comparing);
      const card = changeCard(change, comparing);
      const mapAccount = card ? did : account;
      add(collecting, target, {
        kind: "change",
        id: `change:${targetPath(target)}:${index}`,
        text: labelWords([mapAccount, labelOf(target)].filter(Boolean).join(" · ")),
        words: [
          leafText(mapAccount),
          ...(labelOf(target) ? [" · ", inlineWords(labelInlineOf(target))] : []),
        ],
        // A disclosure has to say what it holds, or its one word reports a fact and
        // promises nothing. The margin entry's quieter line carries what the change did,
        // and the Page Map row the revisions its card compares; a change the comparison
        // holds nothing for has neither, so no margin entry offers a press it has not
        // got.
        // The entry's relation says whether the card stands open, so opening it changes
        // the entry (`keptEntry`).
        ...(card
          ? { context: [account], mapContext: card.offer, cardOpen: card.open }
          : {}),
        // What a Change reading holds, where the comparison kept the words the change
        // replaced or edited: pressing it opens the change's card over the change, so
        // the user learns what changed without traveling to the other version and back
        // and without the page moving. Where it kept none, the press is the travel it
        // always was, and the change's card answering null is what says so
        // (`changeCard`) — to the margin entry's relation, to the hint's word for the
        // press, and to the reference. Hovering or focusing the entry outlines the
        // whole change (margin-projection.js, `trace`).
        act: { kind: "change", index, account: did },
      });
    });

    // A task the agent opened on a page widget or element stands beside it, as Working
    // with the line of the start running on it, or as an open task under its title.
    // A thread's task is its thread's attention (above); the page's is the floating
    // panel's.
    for (const task of reading.work.all) {
      if (!hasSource(task, "task")) continue;
      if (task.state === "ended") continue;
      const { subject } = task.source;
      if (
        (subject.kind !== "widget" && subject.kind !== "element") ||
        Number(task.revision) > Number(reading.revision)
      )
        continue;
      if (activityAlreadyShown.has(`widget:${subject.id}`)) continue;
      const subjectTarget = byId(subject.id);
      const target =
        (subjectTarget ? contributedTarget.get(subjectTarget) : null) ?? subjectTarget;
      // The start on it, standing or stopped.
      const lineText = task.start?.text ?? null;
      const title = task.prompt.text ?? "";
      const word = ownTaskWord(task, reading.agent);
      const account = [task.agent, lineText ?? title].filter(Boolean).join(" · ");
      add(collecting, target, {
        kind: "activity",
        id: `task:${task.id}`,
        // A start running on it is the agent at work there (margin-bars.js); a turn
        // waiting on a terminal dialog pauses the work bar, as a workflow does.
        atWork: task.state === "running" && task.reason === null,
        text: labelWords(account),
        subject: labelWords(account),
        words: [
          ...(task.agent ? [`${task.agent} · `] : []),
          agentText(labelWords(lineText ?? title)),
        ],
        workflowFace: Object.freeze({
          ...KINDS.activity,
          label: word.text,
          voice: word.voice,
        }),
        context: lineText ? agentText(title) : null,
        act: { kind: "reveal", account },
      });
    }

    for (const offered of contributionEntries()) {
      const target = offered.target();
      if (!target?.isConnected || inChrome(target)) continue;
      const group = groupFor(collecting, target);
      if (group.offers.some((candidate) => candidate.key === offered.key))
        throw new TypeError(
          `Duplicate margin contribution key for ${target.id || targetPath(target)}: ${offered.key}`,
        );
      group.offers.push(offered);
      const subject = offered.reading.subject;
      if (String(subject ?? "").trim()) {
        if (group.subject && group.subject !== String(subject).trim())
          throw new TypeError(
            `Conflicting margin contribution subjects for ${target.id || targetPath(target)}`,
          );
        group.subject = String(subject).trim();
      }
      for (const item of offered.reading.readings) {
        const kind = item.kind ?? "action";
        if (!KINDS[kind]) throw new TypeError(`Unknown margin reading kind: ${kind}`);
        // A contributed reading is never a marker, so never a thread, whatever else it
        // carries.
        group.items.push({
          ...item,
          marker: false,
          owner: offered.key,
          kind,
          act: { kind: "reading" },
        });
      }
    }

    const collected = [...collecting.groups.values()];
    const subjects = collected
      .filter((group) => !group.subject)
      .map((group) => group.target);
    const targets = new Map<string, Element>();
    const points = new Map<string, Element>();
    const parts = new Map<string, Element>();
    const passages = new Map<string, Placement>();
    const made = new Map<string, { group: EntryGroup; entry: InventoryRow }>();
    const contextOf = perTarget(outlineContexts(subjects));
    // Each group's place read once for the sort, and each node's climb once in it.
    const places = new Map(collected.map((group) => [group, placeIn(group)]));
    const order = renderedOrdering();
    const placeOfGroup = (group: Group) =>
      places.get(group) as ReturnType<typeof placeIn>;
    const entries = Object.freeze(
      collected
        .sort((left, right) =>
          readingOrder(placeOfGroup(left), placeOfGroup(right), order),
        )
        .map((group) => {
          targets.set(group.key, group.target);
          if (group.point) points.set(group.key, group.point);
          if (group.surface) parts.set(group.key, group.surface);
          if (group.passage) passages.set(group.key, group.passage);
          const lastItems = previous.get(group.key)?.group.items;
          const receipt = receiptOf(reading, group.items);
          const title = joinInline(
            [
              group.subject ? null : contextOf(group.target),
              group.word,
              group.subject ?? labelInlineOf(group.target),
              // A pointed row is named by the words it stands by, and a part's row
              // by its part, so neither reads like the target's own row.
              group.name,
            ],
            " · ",
          );
          const kept: EntryGroup = Object.freeze({
            key: group.key,
            targetId: builtIn(group.target, "id"),
            title,
            offers: Object.freeze(group.offers.map((offered) => offered.model)),
            items: Object.freeze(
              group.items.map((item, at) =>
                captureItem(reading, item, lastItems?.[at]),
              ),
            ),
            workflowReceipt: receipt,
            // Whether the agent is at work on this target, and not stalled: an update
            // here it is working on, or a task with a start running.
            atWork:
              progressFace(receipt) === "working" ||
              group.items.some((item) => item.atWork),
          });
          const entry = keptEntry(kept, previous);
          made.set(group.key, { group: kept, entry });
          return entry;
        }),
    );
    return Object.freeze({
      entries,
      changes: reading.changes,
      targets,
      points,
      parts,
      passages,
      made,
    });
  }

  // The inventory as the page stands, read through `get` by a view or reading, or once by
  // the margin's imperative code (`read`); kept alive once read, since a reading made
  // once, as a press makes, would otherwise collect the whole page again at each read.
  const atom = Atom.make((get): Inventory =>
    collect(
      get,
      reading(get),
      Option.match(get.self<Inventory>(), {
        onNone: () => new Map(),
        onSome: ({ made }) => made,
      }),
    ),
  ).pipe(Atom.keepAlive);
  const read = () => readAtom(atom);
  type Keyed = Pick<InventoryRow, "key"> | null | undefined;
  const targetFor = (entry: Keyed) =>
    entry ? (read().targets.get(entry.key) ?? null) : null;
  // The row a pointed entry stands by (groupFor), as anchor-placement last placed it,
  // while it still stands inside its target. Where the entry stands (`entryPlace`) is
  // that row, else the target: every reading of where an entry is on the page, as
  // against what it is about, asks this.
  const entryPoint = (entry: Keyed) =>
    entry ? livePoint(targetFor(entry), read().points.get(entry.key)) : null;
  const entryPlace = (entry: Keyed) => entryPoint(entry) ?? targetFor(entry);
  // The surface of each entry about a part of a picture (groupFor). Such an entry is
  // about the part alone, where a pointed row's comment is about its whole target, so
  // `entryPart` gives the part and the surface its anchor resolved to, which pointing
  // at the entry marks. It gives none while the picture draws no part, and pointing at
  // the entry then marks the picture.
  const entryPart = (entry: Keyed) => {
    const element = entryPoint(entry);
    const surface = element && entry ? read().parts.get(entry.key) : undefined;
    return element && surface ? { element, surface } : null;
  };
  // The passage a quoting entry stands by (groupFor), as anchor-placement last resolved
  // it (readings/resolved-target.js).
  const entryPassage = (entry: Keyed) =>
    entry ? (read().passages.get(entry.key) ?? null) : null;
  // The change a change's item names, as the comparison holds it now.
  const changeFor = (item: AnnotationItem) =>
    item.act.kind === "change" ? (read().changes[item.act.index] ?? null) : null;

  return Object.freeze({
    atom,
    read: () => read().entries,
    targetFor,
    entryPoint,
    entryPlace,
    entryPart,
    entryPassage,
    changeFor,
    workflowReceipt,
    targetPath,
    threadIdsAt,
  });
}

/** The page's annotation inventory (`createAnnotationInventory`). */
export const annotationInventory = createAnnotationInventory();

/** Whether an act goes somewhere and lands the user there itself (`makeItemActs`). */
export const actGoes = ({ kind }: ItemAct) =>
  kind === "thread" || kind === "draft" || kind === "question";

/** Runs a press on an item as its act says (`ItemAct`), through the owners that do each:
 *  open its thread, resume its draft, walk to its question, run its contributed reading,
 *  or bring the entry's target into view with what to say there, a change's toggling
 *  its card first. A draft resumes by `route`: the margin resumes it where the user
 *  stands (`travel: false`), so its press adds no Back step. */
export const makeItemActs = Effect.gen(function* () {
  const modes = yield* PageModes;
  const { openPageThread } = yield* AnchorTravel;
  const { goTo } = yield* PageNavigation;
  const { resumeDraft } = yield* WritingResume;
  const notifications = yield* Notifications;
  function reveal(entry: InventoryRow, account: string) {
    const target = annotationInventory.targetFor(entry);
    if (!target?.isConnected) return;
    scrollToElement(target, "nearest");
    // The account goes to the bottom notice rather than to the live region alone:
    // a Change margin entry's target is usually already on screen, so the scroll moves
    // nothing and a press that only announced was, to a sighted user, a press that did
    // nothing.
    notifications.notice(account);
  }
  return (
    item: AnnotationItem,
    entry: InventoryRow,
    route: { travel?: boolean } = {},
  ): unknown => {
    const { act } = item;
    switch (act.kind) {
      case "thread":
        return item.thread && openPageThread(item.thread.id);
      case "draft": {
        const context = item.kind === "draft" ? item.draft : undefined;
        if (!context) return undefined;
        modes.leaveAll();
        return resumeDraft(context, route);
      }
      case "question":
        return goTo(act.id);
      case "reading":
        return entry.offers
          .find((offered) => offered.key === item.owner)
          ?.source()
          .registration.activateReading(item.id);
      case "change": {
        const change = annotationInventory.changeFor(item);
        const said = change && toggleChangeCard(change);
        // Short enough for a phone's bar to say whole: the card's head says the rest, and
        // without a card, the comparison's own words say since when.
        return reveal(entry, said ?? act.account);
      }
      case "reveal":
        return reveal(entry, act.account);
    }
  };
});
