/* Thread readers select the application root, independent of panel rendering. A reader
   reads the threads through `get`, or once with `readAtom`. */
import { applicationState, selectPart } from "../../state/semantic-state.js";
import type { Atom } from "/vendor/effect-ui.js";
import type { Immutable, SnapshotReading } from "../../base/snapshot.js";
import type { AtomRead } from "../../base/state-atom.js";
import type { ThreadRecord } from "../../state/thread/model.js";
import type { ListedDraft } from "../drafts.js";

export type ThreadCollection = Immutable<{
  phase: string;
  threads: readonly ThreadRecord[];
}>;
export type ThreadState = Immutable<{
  named: ReadonlyMap<string, number>;
  collection: ThreadCollection;
  gestured: readonly string[];
}>;
const threadPart = selectPart((root) => root.effective.thread);
export const threadStateAtom: Atom.Atom<ThreadState> = threadPart.atom;
const collectionPart = selectPart((root) => root.effective.thread.collection);
export const threadCollectionAtom: Atom.Atom<ThreadCollection> = collectionPart.atom;
export const threadList = (get: AtomRead) => get(threadCollectionAtom).threads;
// The threads whose anchor names each section, filed from the threads alone, so a
// reader asking for a section's threads reads no placement and nothing of the page,
// and a change to the page leaves the lists standing. Filed again only as the threads
// move (`select`).
export const threadsBySection: SnapshotReading<
  ReadonlyMap<string, readonly Immutable<ThreadRecord>[]>
> = applicationState.select((thread) => {
  const filed = new Map<string, (typeof thread.collection.threads)[number][]>();
  for (const held of thread.collection.threads) {
    const section = held.anchor?.element;
    if (!section) continue;
    const list = filed.get(section);
    if (list) list.push(held);
    else filed.set(section, [held]);
  }
  return filed;
}, threadPart);
// Whether any thread stands open, which a Resolve's next step asks
// (records/thread/folding.js): the open threads' order is the walk's business, and
// sorting them for a count cost a sort of every thread per input.
export const anyOpenThread = (get: AtomRead) =>
  get(threadCollectionAtom).threads.some((thread) => !thread.resolved);
// What the open threads' list says while it holds none: that there are none once the
// server's reading is in, or that they couldn't be loaded.
// Threads' empty text and the `t` walk both say them.
export const NO_OPEN_THREADS = "No open threads";
export const THREADS_OFFLINE = "Threads couldn’t be loaded";

// The thread a name names in `state`: its key, its id, one of its messages' ids, or this
// tab's attempt at one (`threadNames`), as the publisher indexed them when the threads
// arrived.
export function threadNamed(name: string, state: ThreadState) {
  const { collection, named } = state;
  const at = named.get(name);
  return at === undefined ? null : (collection.threads[at] ?? null);
}
// The logged id of the thread `name` names, else the name as given.
export const threadIdNamed = (name: string, state: ThreadState) =>
  threadNamed(name, state)?.id ?? name;
// The thread a reply or rewrite draft belongs to, or null for a comment or page draft
// or one whose thread has left the log.
export const draftThread = (
  draft: Pick<ListedDraft, "part" | "name">,
  state: ThreadState,
) =>
  draft.part === "reply" || draft.part === "rewrite"
    ? threadNamed(draft.name, state)
    : null;
// The threads holding an unsent reply or rewrite draft, by id.
export function draftedThreads(
  drafts: readonly ListedDraft[],
  state: ThreadState,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const draft of drafts) {
    const thread = draftThread(draft, state);
    if (thread) ids.add(thread.id);
  }
  return ids;
}
