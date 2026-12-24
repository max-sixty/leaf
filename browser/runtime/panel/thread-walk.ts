/* The thread walk, `t` and Shift+`t`: every thread standing on the page and every comment
   the user began and hasn't sent, in page order, those with no place on the page last. A
   reply or a rewrite is its thread's, whose stop opens the thread.

   A thread's stop opens the thread where it is read. A draft's opens its box with the
   user on the box rather than in it, so the next `t` walks on and `c` puts the caret in
   the words. */
import { Atom, Effect, ListNavigation } from "/vendor/effect-ui.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { byRenderedOrder } from "../lib/shadow-tree.js";
import { closeDraft, standsOnDraft } from "../records/draft-editors.js";
import type { createWritingResume } from "../records/draft-resume.js";
import { draftAnchor, draftsAtom } from "../records/drafts.js";
import { engagedAtom } from "../records/editor-sessions.js";
import type {
  createThreadDestinations,
  OpenThread,
} from "../records/thread/destination.js";
import { threadName } from "../records/thread/messages.js";
import { draftPlace, resolveThreadPlace } from "../records/thread/placement.js";
import { standsOnPage } from "../records/thread/replies.js";
import {
  draftedThreads,
  threadNamed,
  threadStateAtom,
  type ThreadState,
} from "../records/thread/state.js";
import { threadTurn } from "../records/thread/workflow.js";
import type { StopMark } from "../records/walk-pips.js";
import type { Stop, Walk } from "../records/walks.js";
import { isNews } from "../state/thread/model.js";

type ThreadStop = Stop &
  Readonly<{ thread: ThreadState["collection"]["threads"][number] | null }>;

const DRAFT_MARK: StopMark = Object.freeze({
  mark: "draft",
  unread: false,
  working: false,
});

// A thread's stop is keyed by its permanent key and a draft's by the draft's context.
// Each mark says what the row in Threads does.
const stopsAtom = Atom.make((get): readonly ThreadStop[] => {
  const state = get(threadStateAtom);
  const listed = get(draftsAtom);
  const replies = get(engagedAtom);
  const drafted = draftedThreads(listed, state);
  const threads = state.collection.threads
    .filter((thread) => standsOnPage(thread, replies, drafted))
    .map((thread): ThreadStop => {
      const turn = threadTurn(thread);
      return {
        key: thread.key,
        thread,
        place: resolveThreadPlace(get, thread),
        mark: {
          mark: thread.resolved ? "settled" : turn?.turn === "user" ? "user" : "thread",
          unread: isNews(thread),
          working: turn?.turn === "agent" && turn.record.state === "running",
        },
        name: () => threadName(thread),
      };
    });
  const drafts = listed.flatMap((draft): ThreadStop[] => {
    const anchor = draftAnchor(draft);
    if (!anchor) return [];
    const { context } = draft;
    return [
      {
        key: context,
        thread: null,
        place: draftPlace(get, { context, anchor }),
        mark: DRAFT_MARK,
        name: () => "Draft",
      },
    ];
  });
  return byRenderedOrder([...threads, ...drafts], ({ place }) => place);
}).pipe(Atom.keepAlive);

const stopOf = (get: AtomRead, id: string | null | undefined) => {
  const key = id && threadNamed(id, get(threadStateAtom))?.key;
  return key && get(stopsAtom).some((stop) => stop.key === key) ? key : null;
};

export const NEXT_THREAD = Object.freeze({
  action: "next-thread",
  command: "thread.next",
  tone: "thread" as const,
});

/** The thread walk but for its arrival, which readers of where it stands need not have. */
export const THREAD_WALK = {
  id: "thread",
  keys: ["t", "Shift+t"],
  press: NEXT_THREAD,
  stops: stopsAtom,
  names(get) {
    const stops = get(stopsAtom);
    const drafts = stops.filter(({ thread }) => !thread).length;
    return drafts && drafts < stops.length
      ? { noun: null, qualifier: "threads and drafts" }
      : { noun: drafts ? "Draft" : "Thread", qualifier: "" };
  },
  // A thread's target, with the thread's card beside it, is at the thread, not on it.
  on: (get, at) =>
    get(stopsAtom).find(({ key, thread }) => !thread && standsOnDraft(key, get))?.key ??
    (at?.kind === "current-location" ? stopOf(get, at.thread) : null),
} satisfies Omit<Walk<ThreadStop>, "arrive">;

/** The open thread `t` comes to next from the thread `key`, past any draft or resolved
 *  thread between, or null with no other thread open. */
export function nextOpenThread(key: string) {
  const open = readAtom(stopsAtom).filter(
    (stop) => stop.key === key || (stop.thread && !stop.thread.resolved),
  );
  const from = open.findIndex((stop) => stop.key === key);
  const next = open[ListNavigation.step(from, open.length - 1, 1)];
  return !next || next.key === key ? null : next.key;
}

export const createThreadWalk = ({
  openPageThread,
  threadAtCurrentLocation,
  showDraft,
}: {
  openPageThread: OpenThread;
  threadAtCurrentLocation: ReturnType<
    typeof createThreadDestinations
  >["threadAtCurrentLocation"];
  showDraft: ReturnType<typeof createWritingResume>["showDraft"];
}): Walk<ThreadStop> => ({
  ...THREAD_WALK,
  near: (at) =>
    at.kind === "enter"
      ? null
      : stopOf(readAtom, at.thread ?? threadAtCurrentLocation(readAtom, at.node)),
  arrive: ({ key, thread }) =>
    Effect.promise(async () =>
      Boolean(
        await (thread
          ? openPageThread(key, { part: "thread", intent: retainUserIntent() })
          : showDraft(key)),
      ),
    ),
  // Every other draft's box goes, its words kept, as the last thread's view does.
  landed(stop) {
    for (const { key, thread } of readAtom(stopsAtom))
      if (!thread && key !== stop.key) closeDraft(key);
  },
});
