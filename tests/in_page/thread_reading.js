/* Compiled from thread_reading.ts by build/typescript.mjs; edit that file. */ /* The page's own reading of its threads (threads.ts, `readThreads`). */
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

/** The thread whose id or key is `id` as Threads lists it: the key its row goes by,
 *  which for a thread this tab started is the attempt that sent it
 *  (state/thread/model.ts, `threadKey`), whether it is resolved, and whether it is
 *  about a passage rather than the whole page. Null while the reading holds no such
 *  thread, as before the server's reading of a send has arrived. */
export function threadRow(
  id        ,
)                                                               {
  const thread = readThreads(readAtom).threads.find(
    (one) => one.id === id || one.key === id,
  );
  return thread
    ? {
        key: thread.key,
        resolved: Boolean(thread.resolved),
        anchored: Boolean(thread.anchor),
      }
    : null;
}

/** Whether the page's reading holds the thread `id`, resolved. */
export function threadResolved(id        )          {
  return threadRow(id)?.resolved ?? false;
}

/** The id of each thread the page's reading holds. */
export function threadIds()           {
  return readThreads(readAtom).threads.map((thread) => thread.id);
}

/** The anchor of the comment the user is writing, in the form the log records it, or
 *  null while they write none or one about the whole page. */
export function composingAnchor()                {
  return readThreads(readAtom).composing?.anchor ?? null;
}

/** Each thread the page's reading holds in the region `region` (a section or a widget
 *  by its id): its id, and the id of the element its anchor names, or null for one about
 *  the whole page. */
export function threadsIn(region        )                                           {
  return readThreads(readAtom, region).threads.map((thread) => ({
    id: thread.id,
    element: thread.anchor?.element ?? null,
  }));
}
