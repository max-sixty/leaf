/* Threads and Drafts list controller for the floating panel (`floating-panel.js`):
   builds declarative props for `threads-list.ts` and `panel-view.ts` (`joinedNoticeProps`),
   tracks standing rows so arriving news holds still behind the notice, and handles
   emitted thread/draft/fold events. */
import type { Route } from "../base/preview-declaration.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { type Words, wordsText } from "../base/voice.js";
import { focused } from "../dom/focus.js";
import { leavePageModes } from "../dom/page-modes.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { byRenderedOrder } from "../lib/shadow-tree.js";
import { counted, excerptWords } from "../lib/words.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { draftAnchor, draftSends, draftsAtom } from "../records/drafts.js";
import type { createWritingResume } from "../records/draft-resume.js";
import { newsCount } from "../records/thread/held-news.js";
import {
  anchorLabelWith,
  draftPreview,
  draftWords,
  messageText,
  PREVIEWED_LINE,
  threadHeadingWordsWith,
  threadName,
  threadPassage,
  threadPreview,
} from "../records/thread/messages.js";
import {
  resolveThreadPlaceWith,
  savedDraftPlaceWith,
  threadPlaceWith,
} from "../records/thread/placement.js";
import { type readThreads, threadStateAtom } from "../records/thread/state.js";
import { RESOLVED, threadAttention } from "../records/thread/workflow.js";
import { clockTime, shortAgoWith } from "../state/presence.js";
import { agentAtom, agentName } from "../state/semantic-state.js";
import {
  isNews,
  lastChange,
  newestFirst,
  threadCounts,
} from "../state/thread/model.js";
import { type Opening, threadByKey } from "./panel-routes.js";
import type { JoinedNoticeProps } from "./panel-view.js";
import type {
  ThreadsListCallbacks,
  ThreadsListEvents,
  ThreadsListProps,
} from "./threads-list.js";

type ThreadRecord = ReturnType<typeof readThreads>["threads"][number];

// What a row whose face ends in a word and an age adds to its preview: the word and
// the clock time behind the age, as "Resolved Sat, Nov 21, 2026, 9:05 AM PT", since
// the face says only how long ago (browser/AGENTS.md, "A preview says what its target
// doesn't"). The keyboard reads it at the row, where it can't point at the age.
const ageLine = (word: Words, ts: string) => [word, ` ${clockTime(ts)}`];

export interface ThreadsControllerOptions {
  getQuery: () => string;
  getOpening: () => Opening;
  showingThreads: () => boolean;
  getUnfolded: () => ReadonlySet<string>;
  toggleFoldGroup: (key: string) => void;
  unfoldGroup: (key: string) => void;
  resumeDraft: ReturnType<typeof createWritingResume>["resumeDraft"];
  refit: () => void;
  paint: () => Promise<void>;
  openRow: (key: string) => unknown;
  putAwayThen: (run: () => unknown) => void;
  inList: () => boolean;
  landJoined: (row: HTMLElement) => void;
  threadRows: () => HTMLElement[];
}

export function createThreadsController({
  getQuery,
  getOpening,
  showingThreads,
  getUnfolded,
  toggleFoldGroup,
  unfoldGroup,
  resumeDraft,
  refit,
  paint,
  openRow,
  putAwayThen,
  inList,
  landJoined,
  threadRows,
}: ThreadsControllerOptions) {
  // The keys of the rows a notice's press lands on, while its paint draws them
  // (`showJoined`).
  let pendingLandingKeys: Set<string> | null = null;
  const landingKeys = (): ReadonlySet<string> | null => pendingLandingKeys;
  const clearLandingKeys = () => {
    pendingLandingKeys = null;
  };
  const threads = (get: AtomRead = readAtom) => get(threadStateAtom).collection.threads;
  const inventoried = (get: AtomRead = readAtom) =>
    get(threadStateAtom).collection.phase === "ready";

  function clearDrawn() {
    const opening = getOpening();
    opening.drawnRows = null;
    opening.drawnDrafts = null;
  }

  // The open threads, then the resolved ones folded under Resolved (`settledHeading`),
  // as what left On Me stands under Done, each unread row marked. The user chose this,
  // with Threads as the On view's tab, over Open, Unread, Drafts and Resolved filters,
  // which a second row of tabs would have to hold. Each group reads newest first
  // (`threadsListing`). A search reads every thread's name, its messages and summaries
  // as they read, and the words it is about, as its head quotes them (`threadPassage`),
  // and lists matches as one list. The threads come in the log's order.
  function shownThreads(get: AtomRead) {
    const words = getQuery().trim().toLowerCase();
    const list = threads(get);
    return words
      ? list.filter((thread) =>
          [
            threadName(thread),
            anchorLabelWith(get, threadPassage(thread), thread.root.about),
            ...thread.msgs.map(messageText),
            ...thread.summaries.map(messageText),
          ]
            .join(" ")
            .toLowerCase()
            .includes(words),
        )
      : list;
  }

  // A row joining Threads while the list stands, a thread the agent starts, or a row
  // changing section or place, one a reply reopens or moves up, or one resolved
  // elsewhere, would move the rows the user reads there (`browser/AGENTS.md`, "News
  // moves what the reader reads only in the thread they are in"). So the standing list
  // draws each row in the section and the place it drew it in, and a thread new to it
  // not at all, and says what joined or changed section in the notice a thread's held
  // news uses (records/thread/held-news.js, `NewsNotice`) until the user presses it,
  // which lets the list settle and lands on the first row it names. The notice stands
  // over the list, in the view's head, which grows the panel upward by its line so no
  // row moves, as a feed says "2 new posts" over its top. The user chose that over the
  // notice in the controls after the tabs, which fill the start where a thread's held
  // news stands and leave it "1 …+1" at a phone's width, and over the notice in the held
  // row's own place, which a long list scrolls out of sight. The browser reads nothing
  // ahead of the server: a held row draws the thread as the server now reads it, in its
  // old place. A row the user's own gesture moves, as their reply, their resolve or its
  // Undo, moves at once (`threadStateAtom`'s `gestured`), and a press that changes what the list shows, a
  // tab or a search, or the next opening, draws it whole (`refit`, `transition`). A row
  // news moves up within its section stays where it stood until then, and the notice
  // doesn't count it: no row joined or left a section. Rejected: holding only rows that
  // would land among the rows in sight, by their geometry, which a list whose rows
  // change section rather than join would hold none of.
  // The rows the list draws, each in its section with the change it is placed by (`at`),
  // and the threads joining or changing section that it holds: `was` the section a
  // moving row still stands in, null for one the list didn't draw. The rows read newest
  // first, by each thread's last change (`lastChange`), so a resolved row's place agrees
  // with the age it says, as Done's do in On Me. The user chose that over the page's
  // order, the one the `t` walk steps through (records/thread/placement.js), down which
  // Resolved's ages read out of order.
  function threadsListing(get: AtomRead = readAtom) {
    const searched = Boolean(getQuery().trim());
    const drawn = getOpening().drawnRows;
    const gestured = get(threadStateAtom).gestured;
    const rows: { thread: ThreadRecord; section: string; at: number }[] = [];
    const joined: { thread: ThreadRecord; was: string | null; now: string }[] = [];
    for (const thread of shownThreads(get)) {
      const now = searched ? "found" : thread.resolved ? "resolved" : "open";
      const held = drawn?.get(thread.key);
      const was = drawn ? (held?.section ?? null) : now;
      const acted = gestured.includes(thread.id);
      const at = held && !acted ? held.at : lastChange(thread);
      if (was === now || acted) rows.push({ thread, section: now, at });
      else {
        joined.push({ thread, was, now });
        if (held) rows.push({ thread, section: held.section, at });
      }
    }
    return { rows: newestFirst(rows, (row) => row.at), joined, searched };
  }

  // Every message the user has started and not sent stands under Drafts, over the
  // threads, but the page's own, which the field under the list holds. A draft stays
  // with what it is about (records/drafts.js, `draftSubject`), so this is where the user
  // finds one whose box is out of sight, and a press resumes it in that box: its
  // passage's comment box, or its thread's reply or rewrite. A row reads the draft's
  // words, then what it is about, dim, as a menu row's note: the passage or element a
  // comment is on, or the thread a reply or rewrite is in. Its end says what Send makes
  // of it, and its preview reads both whole. The rows read in the page's order, each
  // where the thread it starts or joins stands, and a search reads their subjects and
  // words.
  // The list reads the drafts list (records/drafts.js, `draftsAtom`), which repaints
  // it when a draft starts or stops holding words, not per keystroke. While the list
  // stands, a draft that joins it, as one another tab writes or a refusal hands back,
  // waits behind the notice that holds new threads (`joinedNoticeProps`), and its press
  // draws it. The user asked for Drafts, in place of unsent words following the next
  // Comment to another target, and for its rows to hold still as Threads' do; Drafts as
  // a filter was rejected with the other filters, which a second row of tabs would have
  // to hold.
  function draftsListing(get: AtomRead = readAtom) {
    const words = getQuery().trim().toLowerCase();
    const saved = get(draftsAtom);
    const state = saved.length ? get(threadStateAtom) : null;
    const rows = saved.map((draft) => {
      const inThread = draft.part === "reply" || draft.part === "rewrite";
      const thread = inThread && state ? threadByKey(draft.name, state) : null;
      const about = draft.part === "comment" ? (draft.payload?.about ?? null) : null;
      const anchor = draftAnchor(draft);
      return {
        context: draft.context,
        // A row's key among Threads' rows, which hold focus and land a notice's press
        // by it, apart from any thread's.
        key: `draft:${draft.context}`,
        // A reply or rewrite whose thread the log no longer holds, as an undo takes
        // one back, says so in Leaf's voice; a press moves its words to the page.
        gone: inThread && !thread,
        about: thread
          ? threadName(thread)
          : inThread
            ? "Thread gone"
            : anchorLabelWith(get, anchor, about) || "The page",
        kind: draftSends(draft),
        said: draftWords(draft),
        listed: draft,
        thread,
        anchor,
      };
    });
    const listed = byRenderedOrder(
      words
        ? rows.filter((row) => `${row.about} ${row.said}`.toLowerCase().includes(words))
        : rows,
      (row) =>
        row.thread
          ? resolveThreadPlaceWith(get, row.thread)
          : threadPlaceWith(get, { id: row.context, anchor: row.anchor }, (context) =>
              savedDraftPlaceWith(get, context),
            ),
    );
    const drawn = getOpening().drawnDrafts;
    return {
      rows: drawn ? listed.filter(({ key }) => drawn.has(key)) : listed,
      joined: drawn ? listed.filter(({ key }) => !drawn.has(key)) : [],
    };
  }

  // After a paint: what the standing list drew, which the next paint holds to.
  function noteDrawnRows() {
    const stands = showingThreads() && inventoried();
    const opening = getOpening();
    opening.drawnRows = stands
      ? new Map(
          threadsListing().rows.map(({ thread, section, at }) => [
            thread.key,
            { section, at },
          ]),
        )
      : null;
    opening.drawnDrafts = stands
      ? new Set(draftsListing().rows.map(({ key }) => key))
      : null;
  }

  // What the notice says, a fact for each way a row joined.
  function joinedFacts(joined: ReturnType<typeof threadsListing>["joined"]) {
    const fact = (kind: string, one: string, many: string) => {
      const count = joined.filter(
        ({ was, now }) => (was === null && now !== "found" ? "new" : now) === kind,
      ).length;
      return count ? counted(count, one, many) : null;
    };
    return [
      fact("new", "new thread", "new threads"),
      fact("open", "thread reopened", "threads reopened"),
      fact("resolved", "thread resolved", "threads resolved"),
      fact("found", "new match", "new matches"),
    ].filter((said) => said !== null);
  }

  // The notice's press: the list settles, and the first row it named, in the list's
  // order, comes into sight with the walk standing on it, and focus too where the
  // notice, the view or a row of its list held it, since the arrows walk from focus
  // there (`inList`). A press from elsewhere, such as a pointer's while the caret is
  // in the field, leaves focus where it is.
  function showJoined() {
    const { joined } = threadsListing();
    const drafts = draftsListing().joined;
    const keys = new Set([
      ...drafts.map(({ key }) => key),
      ...joined.map(({ thread }) => thread.key),
    ]);
    const carried = Boolean(focused(readAtom)?.closest(".lf-fp-joined")) || inList();
    // Where only resolved threads joined, the row it lands on stands under Resolved,
    // which unfolds to show it (`settledHeading`).
    if (
      !drafts.length &&
      joined.every(({ now }) => now === "resolved") &&
      !getUnfolded().has("resolved")
    ) {
      unfoldGroup("resolved");
      refit();
    }
    clearDrawn();
    // The paint stands the list's walk on the row it lands on: a rove after it would
    // take back the stop the paint first gave another row, a write that changes nothing.
    pendingLandingKeys = keys;
    const targetOpening = getOpening();
    const intent = retainUserIntent();
    void paint().then(() => {
      if (getOpening() !== targetOpening || !intent()) return;
      const row = threadRows().find((candidate) => {
        const key = candidate.getAttribute("data-lf-key");
        return key !== null && keys.has(key);
      });
      if (!row) return;
      scrollIntoView(row, { block: "nearest" });
      if (carried) landJoined(row);
    });
    return null;
  }

  // The notice props while the list holds a row, else null (`NewsNotice`, panel-view.ts).
  function joinedNoticeProps(get: AtomRead = readAtom): JoinedNoticeProps | null {
    if (!showingThreads()) return null;
    const { joined } = threadsListing(get);
    const drafts = draftsListing(get).joined.length;
    const facts = [
      ...(drafts ? [counted(drafts, "new draft")] : []),
      ...joinedFacts(joined),
    ];
    if (!facts.length) return null;
    return {
      text: newsCount(joined.length + drafts),
      label: facts.join(" · "),
      open: showJoined,
    };
  }

  const threadsCallbacks: ThreadsListCallbacks = {
    previewDraft: (context: string, about: string) => {
      const draft = readAtom(draftsAtom).find((entry) => entry.context === context);
      return draft ? draftPreview([draft], excerptWords(about, PREVIEWED_LINE)) : null;
    },
    previewThread: (key: string, route: Route) => {
      const thread = threadByKey(key);
      if (!thread) return null;
      const attention = threadAttention(thread, agentName());
      const resolved = thread.resolved?.ts;
      const read = threadPreview(
        [thread],
        route === "focus" && attention ? wordsText(attention.word) : null,
      );
      return read && resolved
        ? { ...read, detail: [...(read.detail ?? []), ageLine(RESOLVED, resolved)] }
        : read;
    },
  };

  function threadsProps(get: AtomRead = readAtom): ThreadsListProps {
    const { rows, searched } = threadsListing(get);
    const drafts = draftsListing(get).rows.map((draft) => ({
      key: draft.key,
      context: draft.context,
      said: draft.said,
      about: draft.about,
      gone: draft.gone,
      kind: draft.kind,
    }));
    const agent = get(agentAtom);
    const threadRow = (thread: ThreadRecord) => {
      const attention = threadAttention(thread, agent);
      const word = thread.resolved ? RESOLVED : (attention?.word ?? null);
      const resolvedTs = thread.resolved?.ts ?? null;
      return {
        key: thread.key,
        heading: threadHeadingWordsWith(get, thread),
        unread: isNews(thread),
        resolved: Boolean(thread.resolved),
        userTurn: attention?.turn === "user",
        status: word,
        resolvedAge: resolvedTs
          ? { datetime: resolvedTs, text: shortAgoWith(get, resolvedTs) }
          : null,
      };
    };
    const open = rows
      .filter(({ section }) => section !== "resolved")
      .map(({ thread }) => threadRow(thread));
    const resolvedOpen = getUnfolded().has("resolved");
    const resolvedRows = rows.filter(({ section }) => section === "resolved");
    const resolved = resolvedOpen
      ? resolvedRows.map(({ thread }) => threadRow(thread))
      : [];
    const collection = get(threadStateAtom).collection;
    const phase = collection.phase;
    return {
      drafts,
      open,
      openCount: searched ? open.length : threadCounts(collection.threads).open,
      resolved,
      hasResolved: resolvedRows.length > 0,
      resolvedCount: collection.threads.filter((thread) => thread.resolved).length,
      resolvedOpen,
      searched,
      phase: phase === "ready" ? "ready" : phase === "offline" ? "offline" : "loading",
      callbacks: threadsCallbacks,
    };
  }

  function heardThreads(event: ThreadsListEvents) {
    if (event._tag === "PressedDraft") {
      putAwayThen(() => {
        leavePageModes();
        void resumeDraft(event.context);
      });
      return;
    }
    if (event._tag === "PressedThread") {
      openRow(event.key);
      return;
    }
    toggleFoldGroup(event.key);
  }

  return {
    clearDrawn,
    noteDrawnRows,
    landingKeys,
    clearLandingKeys,
    joinedNoticeProps,
    threadsProps,
    heardThreads,
  };
}
