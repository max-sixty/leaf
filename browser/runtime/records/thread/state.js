/* Compiled from state.ts by build/typescript.mjs; edit that file. */ /* Thread readers select the application's thread reading, independent of panel
   rendering. A reader reads the threads through `get`, or once with `readAtom`. */
import { applicationState, selectPart } from "../../state/semantic-state.js";




const threadPart = selectPart((root) => root.effective.thread);
export const threadStateAtom = threadPart.atom;

const collectionPart = selectPart((root) => root.effective.thread.collection);
export const threadCollectionAtom = collectionPart.atom;

export const threadList = (get          ) => get(threadCollectionAtom).threads;
// The threads whose anchor names each section, filed from the threads alone, so a
// reader asking for a section's threads reads no placement and nothing of the page,
// and a change to the page leaves the lists standing. Filed again only as the threads
// move.
export const threadsBySection = applicationState.select((root) => {
  const { threads } = root.effective.thread.collection;
  const filed = new Map                                    ();
  for (const held of threads) {
    const section = held.anchor?.section;
    if (!section) continue;
    const list = filed.get(section);
    if (list) list.push(held);
    else filed.set(section, [held]);
  }
  return filed;
});
// Whether any thread stands open, which the `t` walk's readiness and a Resolve's next
// step ask (records/thread/folding.js): the open threads' order is the walk's business, and
// sorting them for a count cost a sort of every thread per input.
export const anyOpenThread = (get          ) =>
  get(threadCollectionAtom).threads.some((thread) => !thread.resolved);
// What the open threads' list says while it holds none: that there are none once the
// server's reading is in, or that they can't be had while the server is offline.
// Threads' empty text and the `t` walk both say them.
export const NO_OPEN_THREADS = "No open threads";
export const THREADS_OFFLINE =
  "Current threads are unavailable while the server is offline";

// The thread a name names in `state`: its key, its id, one of its messages' ids, or this
// tab's attempt at one (`threadNames`), as the thread reading indexes them.
export const threadNamed = (name        , state             ) =>
  state.named.get(name) ?? null;
// The logged id of the thread `name` names, else the name as given.
export const threadIdNamed = (name        , state             ) =>
  threadNamed(name, state)?.id ?? name;
// The thread a reply or rewrite draft belongs to, or null for a comment or page draft
// or one whose thread has left the log.
export const draftThread = (
  draft                                    ,
  state             ,
) =>
  draft.part === "reply" || draft.part === "rewrite"
    ? threadNamed(draft.name, state)
    : null;
