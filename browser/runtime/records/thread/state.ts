/* Thread readers select the application root, independent of panel rendering. A reader
   reads the threads through `get`, or once with `readAtom`. */
import { Atom, Equal, Option } from "/vendor/effect-ui.js";
import { selectPart } from "../../state/semantic-state.js";
import { threadIndex } from "../../state/semantic-application.js";
import { replyContext } from "../drafts.js";
import { engagedAtom } from "../editor-sessions.js";
import type { AtomRead } from "../../base/state-atom.js";
import type { ListedDraft } from "../drafts.js";

const threadPart = selectPart((root) => root.effective.thread);
export type ThreadState = Atom.Type<typeof threadPart.atom>;
/** The threads as the log and this tab's gestures leave them. One the log no longer holds,
 *  as an undo from another device takes its comment back, stays while the user is writing
 *  a reply in it, so the letters they type next don't run as keys. */
export const threadStateAtom: Atom.Atom<ThreadState> = Atom.make((get) => {
  const now = get(threadPart.atom);
  const before = Option.getOrUndefined(get.self<ThreadState>());
  const writing = get(engagedAtom);
  const gone = (before?.collection.threads ?? []).filter(
    ({ id, key }) => writing.has(replyContext(key)) && !now.named.has(id),
  );
  if (!gone.length) return now;
  const threads = [...now.collection.threads, ...gone];
  return {
    ...now,
    named: threadIndex(threads),
    collection: { ...now.collection, threads },
  };
}).pipe(Atom.keepAlive);
export const threadCollectionAtom = Atom.make(
  (get) => get(threadStateAtom).collection,
).pipe(Atom.withEquality(Equal.equals), Atom.keepAlive);
export type ThreadCollection = Atom.Type<typeof threadCollectionAtom>;
export const threadList = (get: AtomRead) => get(threadCollectionAtom).threads;
// The threads whose anchor names each section, filed from the threads alone, so a
// reader asking for a section's threads reads no placement and nothing of the page,
// and a change to the page leaves the lists standing. Filed again only as the threads
// move.
export const threadsBySection = Atom.make((get) => {
  const filed = new Map<string, ThreadCollection["threads"][number][]>();
  for (const held of threadList(get)) {
    const section = held.anchor?.element;
    if (!section) continue;
    const list = filed.get(section);
    if (list) list.push(held);
    else filed.set(section, [held]);
  }
  return filed;
}).pipe(Atom.withEquality(Equal.equals));
// Whether any thread stands open, which a Resolve's next step asks
// (records/thread/folding.js): the open threads' order is the walk's business, and
// sorting them for a count cost a sort of every thread per input.
export const anyOpenThread = (get: AtomRead) =>
  get(threadCollectionAtom).threads.some((thread) => !thread.resolved);
// What the open threads' list says while it holds none: that there are none once the
// server's reading is in, or that they couldn't be loaded.
// Threads' empty text and the `t` walk both say them.
export const NO_OPEN_THREADS = "No open threads";
export const THREADS_OFFLINE = "Threads couldn't be loaded";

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
