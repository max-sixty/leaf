/* Compiled from thread_reading.ts by build/typescript.mjs; edit that file. */ /* The page's own reading of its threads (threads.ts, `readThreads`). */
import { readAtom } from "/runtime/check-api.js";
import { threadCounts } from "/runtime/lib/thread-readings.js";
import { readThreads } from "/runtime/threads.js";
import { reading,                    } from "./anchors.js";

/** How many open threads the page's reading holds, the number the Threads tab says
 *  (lib/thread-readings.ts, `threadCounts`): those not resolved; null until the saved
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

const thread = (id        ) => {
  const found = readThreads(readAtom).threads.find((one) => one.id === id);
  if (!found) throw new Error(`the page's reading holds no thread ${id}`);
  return found;
};

/** The version of the words of the first message of the thread `id`
 *  (`content_version`), which an edit of it names as its base. */
export function rootVersion(id        )         {
  return thread(id).root.content_version;
}

/** The words of the first message of the thread `id`, as the page reads them. */
export function rootWords(id        )         {
  return thread(id).root.body.text.trim();
}

/** Each message of the thread `id` the user has yet to read, with the version of its
 *  words they have yet to read. */
export function unread(id        )                                         {
  return thread(id).unread.map(({ message, version }) => ({ message, version }));
}

/** What the comment the user is writing is about, as its anchor names it, or null while
 *  they write none or one about the whole page. */
export function composingAbout()                       {
  const anchor = readThreads(readAtom).composing?.anchor;
  return anchor ? reading(anchor) : null;
}

/** Each thread the page's reading holds in the region `region` (a section or a widget
 *  by its id): its id, and the id of the element its anchor names, or null for one about
 *  the whole page. */
export function threadsIn(region        )                                           {
  return readThreads(readAtom, region).threads.map((one) => ({
    id: one.id,
    element: one.anchor?.element ?? null,
  }));
}
