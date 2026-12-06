/* The current annotation inventory, independent of its page presentation.

   This owner projects the application's published Threads, On lists, provenance and
   workflows together with producer-declared contributions. Frozen readings contain
   no browser capability. Current target/point nodes and generated action capabilities
   stay in this directory; contributed actions resolve through their registration.
   No renderer folds events or owns a second target inventory. The Thread coordinator
   refreshes after current widget claims and required conversation commits. Mechanical
   paints and the annotations presenter's paint, which a contribution's change claims,
   refresh this same directory.

   A collection draws on one reading of what it collects from of Leaf's
   (`inventoryReading`), read through `get`, which the annotations presenter derives and
   follows (application.js), so a change to any of it claims the margin. What isn't
   Leaf's, the page's elements and the readings contributions publish, it looks up as it
   collects; a caller that changes the page presents it (`presentDocument`), and a
   contribution's change claims the margin itself (features/contributions.js).

   Each collection reads the whole page's records, and the words of a target only where
   they changed (`passageRows`). An entry stays the same object from one collection to
   the next for as long as what it is made from holds still (`keptEntry`), so a reader
   learns whether an entry changed by comparing the two. */
import { share } from "../base/snapshot.js";
import { leavePageModes } from "../dom/page-modes.js";
import { repliesTo, replySessionsAtom } from "../records/thread/replies.js";
import { KINDS } from "../base/contribution-model.js";
import { excerptWords, labelWords } from "../lib/words.js";
import { contributionEntries } from "./contributions.js";
import { marginEntry, threadMarks } from "./margin-model.js";
import {
  agentAtom,
  foldOf,
  selectEffective,
  stateOriginsAtom,
} from "../state/semantic-state.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { livePoint } from "../readings/pointed-place.js";
import { agoAt, namesMoment } from "../state/presence.js";
import { runtimeAtoms } from "../state/context.js";
import {
  elementById,
  findEach,
  quoteFrom,
  readsElement,
  textNodesUnder,
} from "../readings/passages.js";
import { keptEach } from "../state/kept.js";
import { addressableLabel } from "../readings/addressable-names.js";
import { addressableWord } from "../lib/element-word.js";
import {
  threadCollectionAtom,
  threadNamed,
  threadStateAtom,
} from "../records/thread/state.js";
import { threadKey } from "../state/thread/model.js";
import {
  readingOrder,
  readingPlace,
  targetElement,
  targetSegments,
  targetSurface,
} from "../readings/resolved-target.js";
import { focusedVisualPart } from "../state/visual-parts.js";
import { draftAnchor, draftSends, draftsAtom } from "../records/drafts.js";
import { notice } from "../transport/notifications.js";
import { claimedThreadsAtom } from "../records/thread/surfaces.js";
import { threadName } from "../records/thread/messages.js";
import { outlineContexts, pageFiling } from "../records/thread/placement.js";
import {
  isPageWidgetWorkflow,
  isWorkflowProgress,
  progressFace,
  strongestWorkflow,
  todoWord,
  workflowWord,
} from "../records/thread/workflow.js";
import { agentSays, leafSays } from "../base/voice.js";
import {
  composedParentNode,
  isElement,
  renderedOrdering,
  shadowHost,
  under,
} from "../lib/shadow-tree.js";
import { placeOf } from "../records/current-target.js";
import {
  obligationPlace,
  obligationsAtom,
  readObligations,
} from "../records/obligations/place.js";
import { hasObligationSource } from "../state/obligations/source.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { scrollBehavior } from "../dom/motion.js";
import {
  changeAccount,
  changeCard,
  changeSince,
  comparingWith,
  comparisonBaseAtom,
  comparisonChangesAtom,
  openedChangeAtom,
  toggleChangeCard,
} from "./version.js";
import { GENERATED, inChrome } from "../base/ui-marks.js";
import { scrollToElement } from "./anchor-travel.js";
import type { AnnotationItem, MarginEntry, MarginGroup } from "./margin-model.js";
import type { ContributionOffer, ContributionSource } from "./contributions.js";
import type { Anchor, ProjectionEntry, Workflow } from "../../types/domain.js";
import type { ThreadRecord } from "../records/thread/workflow.js";
import {
  placedThread,
  followPlacements,
  savedDraftPlace,
  type Placement,
} from "../records/thread/placement.js";
import type { Segment } from "../readings/passages.js";
import type { Change } from "./version.js";
import type { createThreadDestinations } from "../records/thread/destination.js";
import type { AnswerableObligation } from "../state/obligations/source.js";
import type { Said, Words } from "../base/voice.js";
import type { ListedDraft } from "../records/drafts.js";
export type { AnnotationItem };

// The words of every obligation's row, one reading for all of them, so a collection
// finds each row's words unchanged by identity rather than by reading them
// (`captureItem`).
const WAITING_ON_ME = leafSays("Waiting on me");
// Where each published workflow still in progress stands in the published order, by
// its id.
const inProgressAtom = selectEffective(
  (effective) =>
    new Map(
      effective.workflows.flatMap((workflow, at) =>
        isWorkflowProgress(workflow) ? [[workflow.id, at]] : [],
      ),
    ),
).atom;
export type InventoryEntry = MarginEntry<ContributionOffer>;
type EntryGroup = MarginGroup<ContributionOffer>;
type ItemSource = {
  activate: (route?: { travel?: boolean }) => unknown;
  discloses?: () => ReturnType<typeof changeCard>;
  change?: Change;
  // The item's line at `now`, where it says how long ago something was, which its
  // preview words as it reads it (margin-projection.js); its `context` holds the rest.
  says?: (now: number) => Words;
};
type LiveItem = AnnotationItem & ItemSource;
type Pointed = {
  key: string | null;
  element?: Element | null;
  passage?: Placement | null;
  name: string | null;
  surface?: Element | null;
};
type Group = {
  key: string;
  target: Element;
  point: Element | null;
  passage: Placement | null;
  name: string | null;
  surface: Element | null;
  word: string;
  subject: string | null;
  title: string | null;
  items: LiveItem[];
  offers: ContributionSource[];
};
type Groups = Map<string | Element, Group>;
/** The page map's commands (panel/page-map-dialog.js), as the margin and the host are
 * handed them. */
export type PageMapCommands = {
  leavePageMap: () => unknown;
  openPageMap: (
    entry?: InventoryEntry | null,
    options?: { invoker?: Element | null; focusSpill?: boolean },
  ) => unknown;
  pageMapDialogContains: (candidate: Element | null, node: Node | null) => boolean;
  renderPageMapDialog: (entries: readonly InventoryEntry[]) => unknown;
};

// The user's action in force at each widget workflow's coordinate, by that coordinate,
// read from the workflow's widget's fold alone, which the workflow's row acknowledges
// (`collectEntries`).
const servedActionsAtom = Atom.make((get) => {
  const served: Map<string, ProjectionEntry> = new Map();
  for (const workflow of get(runtimeAtoms.workflows)) {
    if (workflow.subject.kind !== "widget") continue;
    const coordinate = JSON.stringify(workflow.coordinate);
    const entry = get(foldOf(workflow.subject.id)).projection.desired.get(coordinate);
    if (entry?.e.kind === "action") served.set(coordinate, entry);
  }
  return served;
}).pipe(Atom.withEquality((a, b) => Equal.equals(a, b)));

/** What a collection draws on of Leaf's, read through `get`, each field one value, so a
 * reading whose fields hold what the last one's held is that one (semantic-state.js,
 * `regionPresenter`): the threads, the replies being written in them, by which a
 * resolved one keeps its row, and those a widget seats; where placement puts each thread
 * and saved draft, which the thread pass decides (`placed`); the drafts; the
 * obligations, the to-dos among them; the origin of each unit in force, and the action
 * in force each widget's workflow serves; the workflows, those in progress, and the
 * revision shown; what the page calls its agent; and the comparison's changes, the
 * version they are against, the one whose card stands open and the stamp of the version
 * shown, which a change's row says (features/version.js, `Comparing`). A row's line
 * that says how long ago something was is worded as its preview reads it (`says`), so
 * the clock moves none of this. */
export const inventoryReading = (get: AtomRead) => ({
  threads: get(threadStateAtom),
  replies: get(replySessionsAtom),
  claimed: get(claimedThreadsAtom),
  placed: followPlacements(get),
  drafts: get(draftsAtom),
  obligations: get(obligationsAtom),
  origins: get(stateOriginsAtom),
  served: get(servedActionsAtom),
  workflows: get(runtimeAtoms.workflows),
  inProgress: get(inProgressAtom),
  revision: get(runtimeAtoms.revision),
  agent: get(agentAtom),
  changes: get(comparisonChangesAtom),
  comparedTo: get(comparisonBaseAtom),
  openedChange: get(openedChangeAtom),
  currentStamp: get(runtimeAtoms.currentStamp),
});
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

// A resolved thread leaves the margin, unless a reply is being written in it: saved
// words and an editing session are distinct, and only an active session keeps it.
// A thread with a discussion, filed under the element placement put it at, and its
// placement (`threadsByPlace`).
type Filed = {
  thread: ThreadRecord;
  placement: NonNullable<ReturnType<typeof placedThread>>;
};
const hasDiscussion = (replies: ReadonlySet<string>, thread: ThreadRecord) =>
  !thread.resolved || repliesTo(replies, threadKey(thread));

export function createAnnotationInventory({
  placedAt = placedThread,
  savedAt = savedDraftPlace,
  openThread,
  goToObligation,
  resumeDraft,
}: {
  placedAt?: typeof placedThread;
  savedAt?: typeof savedDraftPlace;
  openThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  goToObligation: (record: AnswerableObligation) => Promise<boolean>;
  resumeDraft: (context: string, route?: { travel?: boolean }) => Promise<void>;
}) {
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
    // while a live-version replacement at the same authored coordinate can still
    // retain its marker and preview focus.
    const prefix = host ? `${targetPath(host)}/shadow/` : "";
    if (target.id) return `${prefix}id:${target.id}`;
    const steps = [];
    let from = "path:";
    for (let node = target; ;) {
      // A projected datum's node is generated, so it stands at no authored position
      // among its siblings; it is named by its projection and key, which also survive a
      // renderer replacing it (records/projection/data.js).
      const projection = node.getAttribute("data-lf-projection");
      if (projection && node.hasAttribute("data-lf-datum")) {
        from = `datum:${projection}/${node.getAttribute("data-lf-datum")}:`;
        break;
      }
      if (node.id) {
        from = `id:${node.id}/`;
        break;
      }
      const parent =
        node.parentElement ??
        (node.parentNode instanceof ShadowRoot ? node.parentNode : null);
      if (!parent) break;
      const siblings = [...parent.children].filter(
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

  // Targets and generated-reading callbacks stay outside the model. Registered
  // contributions already publish their own immutable model readings.
  const targets = new Map<string, Element>();
  const itemSources = new WeakMap<AnnotationItem, ItemSource>();
  const targetFor = (entry: Pick<InventoryEntry, "key"> | null | undefined) =>
    entry ? (targets.get(entry.key) ?? null) : null;
  // The row a pointed entry stands by (groupFor), as anchor-placement last placed it, while
  // it still stands inside its target. Where the entry stands (`entryPlace`) is that
  // row, else the target: every reading of where an entry is on the page, as against
  // what it is about, asks this.
  const points = new Map<string, Element>();
  const entryPoint = (entry: Pick<InventoryEntry, "key"> | null | undefined) =>
    entry ? livePoint(targetFor(entry), points.get(entry.key)) : null;
  const entryPlace = (entry: Pick<InventoryEntry, "key"> | null | undefined) =>
    entryPoint(entry) ?? targetFor(entry);
  // The surface of each entry about a part of a picture (groupFor), by the entry's key.
  // Such an entry is about the part alone, where a pointed row's comment is about its
  // whole target, so `entryPart` gives the part and the surface its anchor resolved to,
  // which pointing at the entry marks. It gives none while the picture draws no part,
  // and pointing at the entry then marks the picture.
  const parts = new Map<string, Element>();
  const entryPart = (entry: Pick<InventoryEntry, "key"> | null | undefined) => {
    const element = entryPoint(entry);
    const surface = element && entry ? parts.get(entry.key) : undefined;
    return element && surface ? { element, surface } : null;
  };
  // The passage a quoting entry stands by (groupFor), as anchor-placement last resolved
  // it (readings/resolved-target.js).
  const passages = new Map<string, Placement>();
  const entryPassage = (entry: Pick<InventoryEntry, "key"> | null | undefined) =>
    entry ? (passages.get(entry.key) ?? null) : null;
  // A pointed row is named by its words as the page reads them, cells and blocks apart.
  const pointName = (words: string | null | undefined) => {
    const excerpt = words && excerptWords(words, 32);
    return excerpt ? `“${excerpt}”` : null;
  };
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
  const sourceItem = (item: AnnotationItem) => itemSources.get(item);
  // An item equal to the one last at its place comes back as that object (`share`), and
  // takes this reading's capabilities, which close over the live target.
  function captureItem(
    reading: InventoryReading,
    item: LiveItem,
    last: AnnotationItem | undefined,
  ) {
    const { activate, discloses, change, says, ...data } = item;
    const snapshot = Object.freeze(
      share(last, {
        ...data,
        carriesWorkflow: Boolean(receiptOf(reading, [item])),
      }),
    );
    itemSources.set(snapshot, {
      activate,
      ...(discloses ? { discloses } : {}),
      ...(change ? { change } : {}),
      ...(says ? { says } : {}),
    });
    return snapshot;
  }

  // The receipt `items` carry (`receiptOf`), as a reader through `get` reads it, as the
  // margin does for a choice among an entry's items.
  const workflowReceipt = (get: AtomRead, items: readonly AnnotationItem[]) =>
    receiptOf(
      { workflows: get(runtimeAtoms.workflows), inProgress: get(inProgressAtom) },
      items,
    );
  // One group per target, one more for each row inside it that pointing gestures stood
  // threads at (readings/pointed-place.js), one more for each passage threads quote, and one more
  // for each part of a picture threads are about (state/visual-parts.js): those threads stand
  // there together, by what they are about, and everything else about the target (its
  // other threads, an obligation's marker, a widget's actions) keeps the target's own
  // row. `pointed` is `{ key, element, passage, name, surface }`: the row's key (a pointed
  // row's its first comment gave it, a passage's from its words, `passageRows`, a part's
  // its id), the element it stands by or the passage (a resolved anchor), the words
  // that name it, and, where that element is the part the row is about, the part's
  // surface.
  function groupFor(groups: Groups, target: Element, pointed: Pointed | null = null) {
    const key = pointed ? `${targetPath(target)}@${pointed.key}` : targetPath(target);
    const slot = pointed ? `point:${key}` : target;
    let group = groups.get(slot);
    if (!group) {
      const word = addressableWord(target);
      group = {
        key,
        target,
        point: pointed?.element ?? null,
        passage: pointed?.passage ?? null,
        name: pointed?.name ?? null,
        surface: pointed?.surface ?? null,
        word,
        subject: null,
        title: null,
        items: [],
        offers: [],
      };
      groups.set(slot, group);
    }
    return group;
  }

  // The row key for threads quoting a passage of `target`: its words as the page reads
  // them, and which occurrence of those words in the target's reading it is, counting
  // the copies that stand wholly before it, one after another. Threads quoting the same
  // words share it, and none settling or arriving changes it, so the row and a card
  // open on it outlive them. A re-render that removes an earlier occurrence renumbers it
  // and builds the row again, as a shifted path does an id-less target's.
  //
  // Every passage threads quote in a target is keyed from one reading of it: where each
  // passage starts among the target's words, heard as they are read, and every place each
  // passage's words stand in them, found by one pass for all of them. So a paragraph
  // holding many quoted passages costs its words and its passages, not their product.
  //
  // The target's words, and each passage's key under where it starts and what it says,
  // kept for as long as those words are unchanged (readings/passages.js, `readsElement`).
  // So a collection reads a target again only where its words changed, and keys a
  // passage only where it is new. Every change to the page starts a collection, a closed
  // tab's document drawing included, and a change to one part of the page leaves a datum
  // in another unchanged. Keyed afresh on every collection, one comment on a large text
  // document would read that document again each time another document drew.
  const targetWords = keptEach((target: Element) => {
    readsElement(target);
    return {
      segments: textNodesUnder(target),
      keys: new Map<Text, Map<string, string>>(),
    };
  });
  function passageRows(
    target: Element,
    quoted: readonly (readonly [Segment, ...Segment[]])[],
  ): string[] {
    // Each key by the passage's first text node, then by where it starts there and what
    // it says.
    const { segments, keys: kept } = targetWords(target);
    const asked = quoted.map((passage) => ({
      passage,
      node: passage[0].node,
      key: `${passage[0].start} ${quoteFrom(passage)}`,
    }));
    const unkeyed = asked.filter(({ node, key }) => !kept.get(node)?.has(key));
    if (unkeyed.length) {
      const read = readPassageRows(
        segments,
        unkeyed.map(({ passage }) => passage),
      );
      unkeyed.forEach(({ node, key }, at) =>
        kept.set(node, (kept.get(node) ?? new Map()).set(key, read[at] as string)),
      );
    }
    return asked.map(({ node, key }) => kept.get(node)?.get(key) as string);
  }
  function readPassageRows(
    segments: readonly Segment[],
    quoted: readonly (readonly [Segment, ...Segment[]])[],
  ): string[] {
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
    const words = quoted.map((passage) => quoteFrom(passage));
    const places = findEach(text, words);
    return quoted.map(([first], at) => {
      const said = words[at] as string;
      const ahead = before(first);
      // No words split a reading between every character.
      let count = said ? 0 : ahead - 1;
      let end = 0;
      for (const place of said ? (places.get(said) ?? []) : []) {
        if (place < end) continue;
        if (place + said.length > ahead) break;
        count += 1;
        end = place + said.length;
      }
      return JSON.stringify([said, count]);
    });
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
    groups: Groups,
    target: Element | null | undefined,
    item: LiveItem,
    pointed: Pointed | null = null,
  ) {
    if (!target?.isConnected || inChrome(target)) return;
    const group = groupFor(groups, target, pointed);
    group.items.push(item);
  }

  // A receipt's face is its category's icon and rank under the receipt's own word,
  // so one reading of a receipt never names a different stage than its text does. Its
  // line says when, in the interface's words, and what the agent said of it; its context
  // is what the agent said.
  function agentWorkflowFace(
    { agent }: InventoryReading,
    receipt: Workflow | null | undefined,
  ): {
    kind: "waiting" | "activity" | "pickup" | "sent";
    word: Said;
    context: Words | null;
    says: ((now: number) => Words) | null;
  } | null {
    if (!receipt) return null;
    const word = workflowWord(receipt, agent);
    if (!word) return null;
    const { ts } = receipt;
    const said = receipt.detail ? [agentSays(receipt.detail)] : [];
    return {
      kind:
        // A stalled receipt, a terminal dialog, or a handed-back failure waits.
        receipt.state === "stalled" || receipt.reason !== null
          ? "waiting"
          : receipt.state === "running"
            ? "activity"
            : receipt.seen
              ? "pickup"
              : "sent",
      word,
      context: said.length ? said : null,
      says: namesMoment(ts)
        ? (now) => [agoAt(ts, now), ...(said.length ? [" · ", ...said] : [])]
        : null,
    };
  }

  function marginThreadItem(thread: ThreadRecord): string;
  function marginThreadItem(thread: ThreadRecord | null | undefined): string | null;
  function marginThreadItem(thread: ThreadRecord | null | undefined) {
    return thread ? `comment:${threadKey(thread)}` : null;
  }

  let entries: readonly InventoryEntry[] = Object.freeze([]);
  // Each entry by its key, with the group it was made from.
  let lastEntries: Map<string, { group: EntryGroup; entry: InventoryEntry }> =
    new Map();
  // An entry is a function of its group (`marginEntry`), and each thing a group holds is
  // the same object while it holds still: a published record is shared across
  // publications, an item through `captureItem`, and a contribution's model is new only
  // when its producer publishes. So a group holding what the last under its key held
  // keeps that entry.
  function keptEntry(group: EntryGroup): InventoryEntry {
    const last = lastEntries.get(group.key);
    if (!last) return marginEntry(group);
    const held = (field: keyof EntryGroup) => {
      const [was, now] = [last.group[field], group[field]];
      return Array.isArray(now) && Array.isArray(was)
        ? was.length === now.length && now.every((thing, at) => thing === was[at])
        : was === now;
    };
    return (Object.keys(group) as (keyof EntryGroup)[]).every(held)
      ? last.entry
      : marginEntry(group);
  }
  const watchers: Set<(entries: readonly InventoryEntry[]) => void> = new Set();

  // A command's subject does not depend on whether an overlay or exact widget seat
  // has realized its discussion. Attachment place and pointed row share the same
  // resolved record as collection, navigation and paint. A thread on a part of a
  // picture, which stands at the picture, is about that part alone: it is at a node
  // inside the part, or at the picture itself where focus there stands on that part,
  // as a chart's keys stand on a point (`focusedVisualPart`), and at no other place in
  // the picture. There it outranks a thread on the whole picture, as a pointed row
  // does, since it is about where the user stands.
  //
  // The threads with a discussion are filed under the element placement put each at,
  // which is Leaf's own state: filed once for every reader, read through `get`, which
  // follows the threads, the replies being written and placement. A reading of the
  // threads at a node climbs from the place it stands for through the page as it stands
  // now, so a node moved while focus stays on it is read where it is, and takes the
  // threads filed under the nearest element that holds one about where it stands.
  const threadsByPlace = pageFiling((get) => {
    const byPlace = new Map<Element, Filed[]>();
    const replies = get(replySessionsAtom);
    for (const thread of get(threadCollectionAtom).threads) {
      if (!hasDiscussion(replies, thread)) continue;
      const placement = placedAt(get, thread.id);
      const target = placement?.place;
      if (!target) continue;
      const filed = byPlace.get(target);
      if (filed) filed.push({ thread, placement });
      else byPlace.set(target, [{ thread, placement }]);
    }
    return byPlace;
  });
  function threadIdsAt(get: AtomRead, node: Node | null) {
    const place = placeOf(get, node);
    // A node at no place on the page, as a field in the chrome, has no thread there.
    if (!place) return [];
    const byPlace = get(threadsByPlace);
    for (let at: Node | null = place; at; at = composedParentNode(at)) {
      if (!isElement(at)) continue;
      const filed = byPlace.get(at);
      const ids = filed ? threadsAt(place, at, filed) : [];
      if (ids.length) return ids;
    }
    return [];
  }
  // Which of the threads filed under `target`, an element holding `place`, are at the
  // place, read off where each stands now: its pointed row's box and the part of a
  // picture focus stands on.
  function threadsAt(place: Element, target: Element, filed: readonly Filed[]) {
    let standsOn: string | null | undefined;
    // How a thread on part `element` of picture `target` stands at the place: 3 where
    // it is about where the user stands, null where it is about another part, and
    // undefined for any other thread.
    const partRank = ({ anchor }: ThreadRecord, element: Element) => {
      if (!anchor?.visual || element === target) return undefined;
      if (under(place, element)) return 3;
      if (place !== target) return null;
      if (standsOn === undefined) standsOn = focusedVisualPart(target)?.id ?? null;
      return standsOn === anchor.visual ? 3 : null;
    };
    let best = null;
    for (const { thread, placement } of filed) {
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
  // objects and the page's reading stands (state/kept.js, `kept`), build
  // again only the groups that changed, and sort again only when that reading moves,
  // placing a new group into the kept order. A collection would then cost what the
  // gesture changed.
  function collectEntries(reading: InventoryReading) {
    const groups: Groups = new Map();
    const labelOf = perTarget(addressableLabel);
    const receiptByCoordinate = new Map<string, Workflow>();
    for (const receipt of reading.workflows) {
      if (!isPageWidgetWorkflow(receipt, reading.revision)) continue;
      // A widget's workflow names its owner, unit and verb.
      const coordinate = receipt.coordinate;
      receiptByCoordinate.set(JSON.stringify(coordinate), receipt);
    }
    // Each draft the user wrote and hasn't sent (records/drafts.js, the drafts list) stands as
    // an entry where it is about: a reply or a rewrite in its thread's row, and a
    // comment at its passage or element. A press takes the user back to writing it
    // (`resumeDraft`), and its preview reads its words as they now stand.
    const draftItem = (draft: ListedDraft): LiveItem => ({
      kind: "draft",
      id: `draft:${draft.context}`,
      draft: draft.context,
      // What the draft is, not its words, which a view reads where it draws them: the
      // drafts list publishes no keystroke, so words copied here would go stale.
      text: `${draftSends(draft)} draft`,
      context: leafSays(draftSends(draft)),
      activate: (route) => {
        leavePageModes();
        return resumeDraft(draft.context, route);
      },
    });
    const threadDrafts = new Map<string, LiveItem[]>();
    const placedDrafts = [];
    for (const draft of reading.drafts) {
      if (draft.part === "reply" || draft.part === "rewrite") {
        const thread = threadNamed(draft.name, reading.threads);
        if (thread)
          threadDrafts.set(thread.id, [
            ...(threadDrafts.get(thread.id) ?? []),
            draftItem(draft),
          ]);
      } else placedDrafts.push(draft);
    }
    // What stands on the page, each where anchor placement placed it: a thread with the
    // drafts written in it, a thread's drafts alone where the thread shows no entry of
    // its own, as a resolved one doesn't, and a comment's draft (`savedAt`). Each takes
    // the row its passage, pointed row or part gives it, so a draft about the passage a
    // thread quotes joins that thread's row, and drafts about two passages of one
    // paragraph, or two points of one chart, stand apart.
    const standing: {
      thread: ThreadRecord | null;
      drafts: LiveItem[];
      placement: Placement;
      target: Element;
      point: Element | null;
      passage: readonly [Segment, ...Segment[]] | null;
      anchor: Anchor;
    }[] = [];
    const quotedIn = new Map<Element, (readonly [Segment, ...Segment[]])[]>();
    const stand = (
      thread: ThreadRecord | null,
      drafts: LiveItem[],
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
      standing.push({ thread, drafts, placement, target, point, passage, anchor });
    };
    // Where placement puts each, as it stands now: the reading follows it (`placed`).
    for (const thread of reading.threads.collection.threads) {
      if (!thread.anchor || reading.claimed.has(thread.id)) continue;
      const drafts = threadDrafts.get(thread.id) ?? [];
      const shown = hasDiscussion(reading.replies, thread);
      if (shown || drafts.length)
        stand(
          shown ? thread : null,
          drafts,
          placedAt(readAtom, thread.id),
          thread.anchor,
        );
    }
    for (const draft of placedDrafts) {
      const anchor = draftAnchor(draft);
      if (anchor)
        stand(null, [draftItem(draft)], savedAt(readAtom, draft.context), anchor);
    }
    const rows: Map<Element, string[]> = new Map(
      [...quotedIn].map(([target, quoted]) => [target, passageRows(target, quoted)]),
    );
    for (const {
      thread,
      drafts,
      placement,
      target,
      point,
      passage,
      anchor,
    } of standing) {
      const pointed: Pointed | null = point
        ? {
            key: placement.pointRow,
            element: point,
            name: pointName(placement.pointWords),
          }
        : anchor.visual
          ? partRow(target, placement, anchor.visual)
          : passage
            ? {
                key: rows.get(target)?.shift() as string,
                passage: placement,
                name: pointName(anchor.quote),
              }
            : null;
      if (thread) {
        const id = thread.id;
        add(
          groups,
          target,
          {
            kind: "comment",
            // One row for one thread, across the log answering for it. A thread the
            // user just opened is known by its attempt until the log names it, and a
            // row whose identity changed there would be rebuilt — taking with it the
            // reply box the send had just put them in.
            id: marginThreadItem(thread),
            text: threadName(thread),
            thread,
            // The Thread record already combines server attention with the local
            // workflow overlay. Margin and Page Map carry that reading rather than
            // deriving another answer from raw turn or workflow fields. Work decorates
            // the thread control; it never replaces the control's comment face or its
            // disclosure action.
            ...threadMarks(thread, reading.agent),
            activate: () => openThread(id),
          },
          pointed,
        );
      }
      for (const item of drafts) add(groups, target, item, pointed);
    }
    // A widget's obligation has a place on the page (records/obligations/place.js); the rest
    // have no node.
    for (const item of reading.obligations.user) {
      const id = item.id;
      const target = obligationPlace(item, reading.obligations).node;
      if (!target) continue;
      add(groups, target, {
        kind: "on-me",
        id: `on-me:${id}`,
        // The group this row stands in already names the obligation; the row says why it is
        // there, since these are the obligations the user owes.
        text: "Waiting on me",
        words: WAITING_ON_ME,
        // The marker's own label is the question, which says more than the kind its
        // glyph already shows: the widget's name.
        label: labelOf(target) || null,
        activate: () => {
          const next = readObligations(readAtom).byId.get(id);
          if (hasObligationSource(next, "widget")) goToObligation(next);
        },
      });
    }

    const activityAlreadyShown = new Set();
    const acknowledged = new Set();
    for (const [coordinate, receipt] of receiptByCoordinate) {
      const entry = reading.served.get(coordinate);
      if (!entry) continue;
      const target = elementById(entry.unit) ?? elementById(entry.e.widget);
      if (!target) continue;
      const account = [
        addressableWord(target),
        humanized(entry.e.action),
        addressableLabel(target),
      ]
        .filter(Boolean)
        .join(" · ");
      const face = agentWorkflowFace(reading, receipt);
      if (!face) continue;
      if (face.kind === "activity")
        activityAlreadyShown.add(`widget:${receipt.subject.id}`);
      acknowledged.add(target);
      add(groups, target, {
        kind: face.kind,
        id: `acknowledgment:${receipt.id}`,
        text: labelWords(`${face.word.text} · ${account}`),
        // The same name as its rows show it, the receipt's word in its speaker's face.
        words: [face.word, ` · ${labelWords(account)}`],
        // What the receipt is about, which its marker names after the receipt's word
        // (margin-projection.js, `markerName`).
        subject: labelWords(account),
        workflowFace: Object.freeze({
          ...KINDS[face.kind],
          label: face.word.text,
          voice: face.word.voice,
        }),
        workflowReceipt: receipt,
        ...(face.context ? { context: face.context } : {}),
        ...(face.says ? { says: face.says } : {}),
        activate: () => revealTarget(target, `${face.word.text}: ${account}`),
      });
    }

    for (const origin of reading.origins) {
      const target = elementById(origin.unit);
      if (!target) continue;
      // A gesture the agent still owes an answer to stands under its workflow row, which
      // says the change is the user's and where it has got to; its provenance row would
      // say the first half again.
      if (origin.origin === "user" && acknowledged.has(target)) continue;
      const face = KINDS[origin.origin];
      add(groups, target, {
        kind: origin.origin,
        id: `state-origin:${origin.origin}:${origin.unit}`,
        // Durable provenance belongs in Page Map rather than another target margin entry:
        // it remains explicit without changing the page's action density or geometry.
        marker: false,
        text: labelWords(
          [face.label, addressableWord(target), addressableLabel(target)]
            .filter(Boolean)
            .join(" · "),
        ),
        activate: () =>
          revealTarget(
            target,
            `${face.label}: ${addressableLabel(target) || addressableWord(target)}`,
          ),
      });
    }

    // One entry per change (version.js, `changeRuns`), beside the block the change starts
    // with, or the block beside its gap where it only took blocks out, so a section
    // rewritten whole gets one entry rather than one per paragraph. It says what the
    // change did in blocks (`changeAccount`): "2 paragraphs replaced by 3". Its words
    // and card read the comparison the reading holds (`changes`, `comparedTo`,
    // `openedChange`, `currentStamp`).
    const comparing = {
      base: reading.comparedTo,
      opened: reading.openedChange,
      stamp: reading.currentStamp,
    };
    reading.changes.forEach((change, index) => {
      const target = change.at;
      const did = changeAccount(change);
      const account = changeSince(change, comparing);
      const card = changeCard(change, comparing);
      const mapAccount = card ? did : account;
      add(groups, target, {
        kind: "change",
        id: `change:${targetPath(target)}:${index}`,
        text: labelWords(
          [mapAccount, addressableLabel(target)].filter(Boolean).join(" · "),
        ),
        words: [
          leafSays(mapAccount),
          ...(addressableLabel(target) ? [` · ${addressableLabel(target)}`] : []),
        ],
        // A disclosure has to say what it holds, or its one word reports a fact and
        // promises nothing. The margin entry's quieter line carries what the change did,
        // and the Page Map row the versions its card compares; a change the comparison
        // holds nothing for has neither, so no margin entry offers a press it has not
        // got.
        // The entry's relation says whether the card stands open, so opening it changes
        // the entry (`keptEntry`).
        ...(card
          ? { context: [account], mapContext: card.offer, cardOpen: card.open }
          : {}),
        // What a Change reading holds, where the comparison kept the words the change
        // replaced or edited: pressing it opens the change's card over the change, so
        // the user learns what changed without travelling to the other version and back
        // and without the page moving. Where it kept none, the press is the travel it
        // always was, and `discloses` answering null is what says so — to the margin
        // entry's relation, to the hint's word for the press, and to the reference.
        discloses: () => changeCard(change, comparingWith(readAtom)),
        // Hovering or focusing the entry outlines the whole change
        // (margin-projection.js, `refreshHighlight`).
        change,
        activate: () => {
          const said = toggleChangeCard(change);
          revealTarget(target, said ? `${account} · ${said}` : account);
        },
      });
    });

    // A to-do the agent opened on a page widget or element stands beside it, as Working
    // with the line of the start running on it, or as an open to-do under its title.
    // A thread's to-do is its thread's attention (above); the page's is the floating
    // panel's.
    for (const todo of reading.obligations.all) {
      if (todo.source.kind !== "todo" || todo.state === "done") continue;
      const { subject } = todo.source;
      if (
        (subject.kind !== "widget" && subject.kind !== "element") ||
        Number(todo.revision) > Number(reading.revision)
      )
        continue;
      if (activityAlreadyShown.has(`widget:${subject.id}`)) continue;
      const target = elementById(subject.id);
      // The start on it, standing or stopped.
      const line = todo.start ?? null;
      const title = todo.prompt.text ?? "";
      const word = todoWord(todo);
      const account = [todo.agent, line?.text ?? title].filter(Boolean).join(" · ");
      add(groups, target, {
        kind: "activity",
        id: `todo:${todo.id}`,
        // A start running on it is the agent at work there (margin-bars.js); a turn
        // waiting on a terminal dialog pauses the work bar, as a workflow does.
        atWork: todo.state === "running" && todo.reason === null,
        text: labelWords(account),
        subject: labelWords(account),
        words: [
          ...(todo.agent ? [`${todo.agent} · `] : []),
          agentSays(labelWords(line?.text ?? title)),
        ],
        workflowFace: Object.freeze({
          ...KINDS.activity,
          label: word.text,
          voice: word.voice,
        }),
        context: line ? agentSays(title) : null,
        ...(line
          ? {
              says: (now: number) => [
                leafSays(`Checked in ${agoAt(line.ts, now)} · `),
                agentSays(title),
              ],
            }
          : {}),
        activate: () => revealTarget(target, account),
      });
    }

    for (const offered of contributionEntries()) {
      const target = offered.target();
      if (!target?.isConnected || inChrome(target)) continue;
      const group = groupFor(groups, target);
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
        // A package's reading is never a marker, so never a thread, whatever else it
        // carries.
        group.items.push({
          ...item,
          marker: false,
          owner: offered.key,
          kind,
          activate: () => offered.registration.activateReading(item.id),
        });
      }
    }

    const collected = [...groups.values()];
    const subjects = collected
      .filter((group) => !group.subject)
      .map((group) => group.target);
    targets.clear();
    points.clear();
    parts.clear();
    passages.clear();
    const nextEntries: typeof lastEntries = new Map();
    const contextOf = perTarget(outlineContexts(subjects));
    // Each group's place read once for the sort, and each node's climb once in it.
    const places = new Map(collected.map((group) => [group, placeIn(group)]));
    const order = renderedOrdering();
    const placeOfGroup = (group: Group) =>
      places.get(group) as ReturnType<typeof placeIn>;
    entries = Object.freeze(
      collected
        .sort((left, right) =>
          readingOrder(placeOfGroup(left), placeOfGroup(right), order),
        )
        .map((group) => {
          targets.set(group.key, group.target);
          if (group.point) points.set(group.key, group.point);
          if (group.surface) parts.set(group.key, group.surface);
          if (group.passage) passages.set(group.key, group.passage);
          const lastItems = lastEntries.get(group.key)?.group.items;
          const made: EntryGroup = Object.freeze({
            key: group.key,
            targetId: group.target.id,
            title: labelWords(
              [
                group.subject ? null : contextOf(group.target),
                group.word,
                group.subject ?? labelOf(group.target),
                // A pointed row is named by the words it stands by, and a part's row
                // by its part, so neither reads like the target's own row.
                group.name,
              ]
                .filter(Boolean)
                .join(" · "),
            ),
            offers: Object.freeze(group.offers.map((offered) => offered.model)),
            items: Object.freeze(
              group.items.map((item, at) =>
                captureItem(reading, item, lastItems?.[at]),
              ),
            ),
            workflowReceipt: receiptOf(reading, group.items),
            // Whether the agent is at work on this target, and not stalled: an update
            // here it is working on, or a to-do with a start running.
            atWork:
              progressFace(receiptOf(reading, group.items)) === "working" ||
              group.items.some((item) => item.atWork),
          });
          const entry = keptEntry(made);
          nextEntries.set(group.key, { group: made, entry });
          return entry;
        }),
    );
    lastEntries = nextEntries;
    for (const watcher of watchers) watcher(entries);
    return entries;
  }

  function revealTarget(target: Element | null, account: string) {
    if (!target?.isConnected) return;
    scrollToElement(target, scrollBehavior(), "nearest");
    // The account goes to the bottom notice rather than to the live region alone:
    // a Change margin entry's target is usually already on screen, so the scroll moves nothing
    // and a press that only announced was, to a sighted user, a press that did nothing.
    notice(account);
  }

  return Object.freeze({
    collect: collectEntries,
    read: () => entries,
    watch(watcher: (entries: readonly InventoryEntry[]) => void) {
      watchers.add(watcher);
      try {
        watcher(entries);
      } catch (error) {
        watchers.delete(watcher);
        throw error;
      }
      return () => watchers.delete(watcher);
    },
    targetFor,
    entryPoint,
    entryPlace,
    entryPart,
    entryPassage,
    sourceItem,
    workflowReceipt,
    targetPath,
    threadItem: marginThreadItem,
    threadIdsAt,
    activate: (item: AnnotationItem, route?: { travel?: boolean }) =>
      sourceItem(item)?.activate(route),
  });
}
