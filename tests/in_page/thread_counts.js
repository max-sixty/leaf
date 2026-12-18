/* Compiled from thread_counts.ts by build/typescript.mjs; edit that file. */ /* The page's own reading of its threads (threads.ts, `readThreads`). */
import { readAtom, threadCounts } from "/runtime/check-api.js";
import { readThreads } from "/runtime/threads.js";

/** How many open threads the page's reading holds, the number the Threads tab says
 *  (state/thread/model.ts, `threadCounts`): those not resolved; null until the saved
 *  inventory has arrived. */
export function openThreadCount()                {
  const reading = readThreads(readAtom);
  return reading.phase === "ready" ? threadCounts(reading.threads).open : null;
}

/** Whether the page's reading holds `count` open threads. */
export function holdsOpenThreads(count        )          {
  return openThreadCount() === count;
}
