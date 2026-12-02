/* Compiled from state.ts by build/typescript.mjs; edit that file. */ /* Thread readers select the application root, independent of panel rendering. */
import { readPart, selectPart } from "../../state/semantic-state.js";

const threadPart = selectPart((root) => root.effective.thread);
export const threadStateAtom = threadPart.atom;
export const threadState = threadPart.read;
export const readThreads = readPart((root) => root.effective.thread.collection);
export const threadList = () => readThreads().threads;
// Whether any thread stands open, which the `t` walk's readiness and a Resolve's next
// step ask (records/thread/folding.js): the open threads' order is the walk's business, and
// sorting them for a count cost a sort of every thread per input.
export const anyOpenThread = (state = threadState()) =>
  state.collection.threads.some((thread) => !thread.resolved);
// What the open threads' list says while it holds none: that there are none once the
// server's reading is in, or that they can't be had while the server is offline.
// Threads' empty text and the `t` walk both say them.
export const NO_OPEN_THREADS = "No open threads";
export const THREADS_OFFLINE =
  "Current threads are unavailable while the server is offline";

// The thread a name names: its key, its id, one of its messages' ids, or this tab's
// attempt at one (`threadNames`), as the publisher indexed them when the threads
// arrived.
export function threadNamed(name        , state = threadState()) {
  const { collection, named } = state;
  const at = named.get(name);
  return at === undefined ? null : (collection.threads[at] ?? null);
}
// The logged id of the thread `name` names, else the name as given.
export const threadIdNamed = (name        ) => threadNamed(name)?.id ?? name;
