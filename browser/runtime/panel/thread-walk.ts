/* The thread walk, `t` and Shift+`t`: every thread standing on the page and every draft
   that lights the icon's dot, in page order, those with no place on the page last. A
   reply or a rewrite is its thread's while that lives, whose stop opens the thread.

   A thread's stop opens the thread where it is read. A draft's opens where the draft is
   written, or its row in Threads where no box stands for it, with the user on that rather
   than in it, so the next `t` walks on and `c` or Enter acts on the draft. */
import { Atom, AtomRegistry, Context, Effect, Layer } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { byRenderedOrder } from "../shared/shadow-tree.js";
import { closeDraft, standsAtDraft } from "../records/draft-editors.js";
import { holdsDraft } from "../records/comment-field.js";
import { draftsAtom } from "../records/draft-editors.js";
import { draftAnchor, PAGE_DRAFT } from "../records/drafts.js";
import { NEXT_THREAD } from "../records/thread/folding.js";
import { standingRepliesAtom } from "../records/thread/focus.js";
import { threadName } from "../records/thread/messages.js";
import { draftPlace, resolveThreadPlace } from "../records/thread/placement.js";
import { standsOnPage } from "../records/thread/replies.js";
import {
  draftedThreads,
  draftThread,
  threadNamed,
  threadStateAtom,
  type ThreadState,
} from "../records/thread/state.js";
import { threadAtWork, threadTurn } from "../records/thread/workflow.js";
import type { StopMark } from "../records/walk-pips.js";
import type { Stop, Walk } from "../records/walks.js";
import { isNews } from "../shared/thread-readings.js";
import { PanelStore } from "./panel-state.js";
import {
  AnchorTravel,
  ThreadDestinations,
  WritingResume,
} from "../records/app-services.js";

type ThreadStop = Stop &
  Readonly<{ thread: ThreadState["collection"]["threads"][number] | null }>;

const DRAFT_MARK: StopMark = Object.freeze({
  mark: "draft",
  unread: false,
  working: false,
});

const draftStop = (key: string, place: Element | null): ThreadStop => ({
  key,
  thread: null,
  place,
  mark: DRAFT_MARK,
  name: () => "Draft",
});

/** The walk with its arrival. The page has one, which its keys step and a row of Threads
 *  begins, since a step tells an arrival under way as its own by its walk
 *  (records/walks.ts, `Flight`). */
export class ThreadWalk extends Context.Service<ThreadWalk, Walk<ThreadStop>>()(
  "leaf/ThreadWalk",
) {
  static readonly layer = Layer.effect(
    ThreadWalk,
    Effect.gen(function* () {
      const panel = yield* PanelStore;
      const registry = yield* AtomRegistry.AtomRegistry;
      const read: AtomRead = (atom) => registry.get(atom);
      const { openPageThread } = yield* AnchorTravel;
      const { threadAtCurrentLocation } = yield* ThreadDestinations;
      const { showDraft } = yield* WritingResume;

      // A thread's stop is keyed by its permanent key and a draft's by the draft's context.
      // Each mark says what the row in Threads does.
      const stopsAtom = Atom.make((get): readonly ThreadStop[] => {
        const state = get(threadStateAtom);
        const listed = get(draftsAtom);
        const replies = get(standingRepliesAtom);
        const drafted = draftedThreads(listed, state);
        const threads = state.collection.threads
          .filter((thread) => standsOnPage(thread, replies, drafted))
          .map((thread): ThreadStop => {
            const turn = threadTurn(thread);
            return {
              key: thread.id,
              thread,
              place: resolveThreadPlace(get, thread),
              mark: {
                mark: thread.resolved
                  ? "settled"
                  : turn?.turn === "user"
                    ? "user"
                    : "thread",
                unread: isNews(thread),
                working: threadAtWork(thread),
              },
              name: () => threadName(thread),
            };
          });
        const drafts = listed
          .filter((draft) => !draftThread(draft, state))
          .map((draft) => {
            const anchor = draftAnchor(draft);
            const { context } = draft;
            return draftStop(context, anchor && draftPlace(get, { context, anchor }));
          });
        // The panel shows the page's own draft unless it rests folded.
        if (holdsDraft(get, PAGE_DRAFT) && panel.row(get).restsFolded)
          drafts.push(draftStop(PAGE_DRAFT, null));
        return byRenderedOrder([...threads, ...drafts], ({ place }) => place);
      }).pipe(Atom.keepAlive);

      const draftStoodAt = (get: AtomRead) =>
        get(stopsAtom).find(({ key, thread }) => !thread && standsAtDraft(key, get))
          ?.key;
      const stopOf = (get: AtomRead, id: string | null | undefined) => {
        const key = id && threadNamed(id, get(threadStateAtom))?.id;
        return key && get(stopsAtom).some((stop) => stop.key === key) ? key : null;
      };

      return {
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
          draftStoodAt(get) ??
          (at?.kind === "current-location" ? stopOf(get, at.thread) : null),
        near: (at) =>
          at.kind === "enter"
            ? null
            : stopOf(read, at.thread ?? threadAtCurrentLocation(read, at.node)),
        arrive: ({ key, thread }) =>
          Effect.promise(async () =>
            Boolean(
              await (thread
                ? openPageThread(key, { part: "thread", intent: retainUserIntent() })
                : showDraft(key)),
            ),
          ),
        // The drafts the walk left go from view, their words kept, as the last thread's view
        // does. One it didn't stays, since closing a row in Threads closes Threads, which the
        // user may have opened.
        landed: ({ key }, left) => {
          for (const draft of left) if (draft && draft !== key) closeDraft(draft);
        },
      } satisfies Walk<ThreadStop>;
    }),
  );
}
