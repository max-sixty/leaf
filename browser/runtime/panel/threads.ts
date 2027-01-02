/* Threads and its drafts, as the floating panel lists them (threads-list.ts): the rows it
   draws, the rows it holds still while news arrives, behind a notice that says what
   joined, until a press releases them (`settle`), and what a press of a draft does. */
import { PanelNav } from "./panel-nav.js";
import { inPanel, panelNodes, shownView } from "./panel-nodes.js";
import { PanelStore } from "./panel-state.js";
import { threadByKey } from "./panel-routes.js";
import { Atom, AtomRegistry, Equal, Option, Effect } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { inlineText } from "../lib/inline.js";
import { byRenderedOrder } from "../shared/shadow-tree.js";
import { counted } from "../lib/text-format.js";
import { followFiling } from "../readings/passages.js";
import { draftAnchor, draftSends, widgetHome } from "../records/drafts.js";
import {
  listedDraftsAtom,
  registerListedDraftDestination,
  type EditorDestination,
} from "../records/draft-editors.js";
import { heldCount } from "../records/thread/deferred-updates.js";
import {
  anchorLabelWith,
  draftWords,
  messageText,
  threadRowWords,
  threadName,
  threadPassage,
} from "../records/thread/messages.js";
import { draftPlace, resolveThreadPlace } from "../records/thread/placement.js";
import {
  type ThreadCollection,
  draftThread,
  threadStateAtom,
} from "../records/thread/state.js";
import { threadLeading, threadWord } from "../records/thread/workflow.js";
import { shortAgo } from "../state/clock.js";
import { agentAtom } from "../state/semantic-state.js";
import { lastChange, newestFirst } from "../state/thread/model.js";
import { PageModes } from "../dom/page-modes.js";
import { WritingResume } from "../records/app-services.js";

type ThreadRecord = ThreadCollection["threads"][number];

type ThreadsBaseline = Readonly<{
  key: string;
  rows: ReadonlyMap<string, { section: string; at: number }>;
  drafts: ReadonlySet<string>;
}>;

/** Whether a search for `words` finds the thread, in Threads and in the menu: by its
 *  name, its messages and summaries as they read, and the words it is about, as its head
 *  quotes them (`threadPassage`). */
export const threadHolds = (get: AtomRead, thread: ThreadRecord, words: string) =>
  [
    inlineText(threadName(thread)),
    inlineText(anchorLabelWith(get, threadPassage(thread), thread.root.about)),
    ...thread.msgs.map(messageText),
    ...thread.summaries.map(messageText),
  ]
    .join(" ")
    .toLowerCase()
    .includes(words.toLowerCase());

export const createThreads = Effect.gen(function* () {
  const panel = yield* PanelStore;
  const nav = yield* PanelNav;
  const registry = yield* AtomRegistry.AtomRegistry;
  const modes = yield* PageModes;
  const { resumeDraft } = yield* WritingResume;
  // The words Threads' search holds, and what of its list a hold lasts for: the opening,
  // its search and its fold.
  const words = (get: AtomRead) => get(panel.atom).query.trim().toLowerCase();
  const settleKeyAtom = Atom.make((get) => {
    const { openingId, searching, query, unfolded } = get(panel.atom);
    return panel.shows("threads", get)
      ? [openingId, searching, query, unfolded.has("resolved")].join("\0")
      : null;
  });
  // The open threads, then the resolved ones folded under Resolved,
  // as what left Questions stands under Done, each unread row marked. The user chose this,
  // with Threads as the tabbed view's tab, over Open, Unread, Drafts and Resolved filters,
  // which a second row of tabs would have to hold. Each group reads newest first
  // (`threadsListing`). A search lists its matches (`threadHolds`) as one list. The
  // threads come in the log's order.
  function shownThreads(get: AtomRead) {
    const sought = words(get);
    const list = get(threadStateAtom).collection.threads;
    return sought ? list.filter((thread) => threadHolds(get, thread, sought)) : list;
  }

  // A row joining Threads while the list stands, a thread the agent starts, or a row
  // changing section or place, one a reply reopens or moves up, or one resolved
  // elsewhere, would move the rows the user reads there (`browser/AGENTS.md`, "Incoming
  // thread updates move visible content only in the thread the user is in"). So the
  // standing list
  // draws each row in the section and the place it drew it in, and a thread new to it
  // not at all, and says what joined or changed section in the notice a thread's held
  // news uses (records/thread/deferred-updates.js, `HeldNotice`) until the user presses it,
  // which lets the list settle and lands on the first row it names (panel-view.ts,
  // `PressedJoined`). The notice stands
  // over the list, in the view's head, which grows the panel upward by its line so no
  // row moves, as a feed says "2 new posts" over its top. The user chose that over the
  // notice in the controls after the tabs, which fill the start where a thread's held
  // news stands and leave it "1 …+1" at a phone's width, and over the notice in the held
  // row's own place, which a long list scrolls out of sight. The browser reads nothing
  // ahead of the server: a held row draws the thread as the server now reads it, in its
  // old place. A row the user's own gesture moves, as their reply, their resolve or its
  // Undo, moves at once (`threadStateAtom`'s `gestured`), and a press that changes what the list shows, a
  // tab, a search, a fold, or the next opening, draws it whole (`baselineAtom`, `settle`). A row
  // news moves up within its section stays where it stood until then, and the notice
  // doesn't count it: no row joined or left a section. Rejected: holding only rows that
  // would land among the rows in sight, by their geometry, which a list whose rows
  // change section rather than join would hold none of.
  // The rows the list draws, each in its section with the change it is placed by (`at`),
  // and the threads joining or changing section that it holds: `was` the section a
  // moving row still stands in, null for one the list didn't draw. The rows read newest
  // first, by each thread's last change (`lastChange`), so a resolved row's place agrees
  // with the age it says, as Done's do in the work lists. The user chose that over the page's
  // order, the one the `t` walk steps through (records/thread/placement.js), down which
  // Resolved's ages read out of order.
  const threadSection = (thread: ThreadRecord, searched: boolean) =>
    searched ? "found" : thread.resolved ? "resolved" : "open";

  function threadsListing(get: AtomRead) {
    const searched = Boolean(words(get));
    const drawn = get(baselineAtom)?.rows ?? null;
    const gestured = get(threadStateAtom).gestured;
    const rows: { thread: ThreadRecord; section: string; at: number }[] = [];
    const joined: { thread: ThreadRecord; was: string | null; now: string }[] = [];
    for (const thread of shownThreads(get)) {
      const now = threadSection(thread, searched);
      const held = drawn?.get(thread.id);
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
  // of it, and its tooltip reads both whole. The rows read in the page's order, each
  // where the thread it starts or joins stands, and a search reads their subjects and
  // words.
  // The list reads the drafts list (records/draft-editors.js, `listedDraftsAtom`), which
  // repaints it when a draft starts or stops holding words, not per keystroke. While the list
  // stands, a draft that joins it, as one another tab writes or a refusal hands back,
  // waits behind the notice that holds new threads (`notice`), and its press
  // draws it. The user asked for Drafts, in place of unsent words following the next
  // Comment to another target, and for its rows to hold still as Threads' do; Drafts as
  // a filter was rejected with the other filters, which a second row of tabs would have
  // to hold.
  function listedDrafts(get: AtomRead) {
    const sought = words(get);
    const saved = get(listedDraftsAtom);
    const state = saved.length ? get(threadStateAtom) : null;
    const rows = saved.map((draft) => {
      const inThread = draft.part === "reply" || draft.part === "rewrite";
      const thread = state ? draftThread(draft, state) : null;
      const about = draft.part === "comment" ? (draft.payload?.about ?? null) : null;
      const left = draft.part === "widget" && !widgetHome(get, draft.widget);
      const anchor =
        draft.part === "widget" && !left
          ? { element: draft.widget }
          : draftAnchor(draft);
      return {
        context: draft.context,
        // A row's key among Threads' rows, which hold focus and land a notice's press
        // by it, apart from any thread's.
        key: `draft:${draft.context}`,
        // A reply or rewrite whose thread the log no longer holds, as an undo takes
        // one back, or a widget's words while the page lacks it, says so in Leaf's
        // voice. A press on it, or on the words of a widget with no box for them, moves
        // the words to the page.
        gone: left || (inThread && !thread),
        about: thread
          ? threadName(thread)
          : inThread
            ? "Thread gone"
            : left
              ? "Not on the page"
              : anchorLabelWith(get, anchor, about) || "The page",
        kind: draftSends(draft),
        said: draftWords(draft, get),
        listed: draft,
        thread,
        anchor,
      };
    });
    // The page's order of the places they stand, which moves as an element bearing an
    // id, as each place does, comes or goes (passages.js, `followFiling`).
    followFiling(get);
    return byRenderedOrder(
      sought
        ? rows.filter((row) =>
            `${inlineText(row.about)} ${inlineText(row.said)}`
              .toLowerCase()
              .includes(sought),
          )
        : rows,
      (row) =>
        row.thread ? resolveThreadPlace(get, row.thread) : draftPlace(get, row),
    );
  }

  function draftsListing(get: AtomRead) {
    const listed = listedDrafts(get);
    const drawn = get(baselineAtom)?.drafts ?? null;
    return {
      rows: drawn ? listed.filter(({ key }) => drawn.has(key)) : listed,
      joined: drawn ? listed.filter(({ key }) => !drawn.has(key)) : [],
    };
  }

  // The rows and drafts the list draws as they stand when the list is drawn whole.
  const captured = (key: string, read: AtomRead): ThreadsBaseline => {
    const searched = Boolean(words(read));
    return {
      key,
      rows: new Map(
        shownThreads(read).map((thread) => [
          thread.id,
          { section: threadSection(thread, searched), at: lastChange(thread) },
        ]),
      ),
      drafts: new Set(listedDrafts(read).map(({ key: draftKey }) => draftKey)),
    };
  };
  // Baseline snapshot of rows and drafts captured when Threads opens or its view changes
  // (opening, inventory ready, search, Resolved fold), or captured again as a press
  // releases what it holds (`settle`); updated in place when the user's own gesture
  // moves a thread (`gestured`) or a draft leaves, and otherwise held by reference so
  // server news waits behind the notice.
  const baselineAtom: Atom.Writable<ThreadsBaseline | null, void> = Atom.writable(
    (get): ThreadsBaseline | null => {
      const key = get(settleKeyAtom);
      if (key === null) return null;
      const { collection, gestured } = get(threadStateAtom);
      const saved = get(listedDraftsAtom);
      if (collection.phase !== "ready") return null;
      const prev = Option.getOrUndefined(get.self<ThreadsBaseline | null>());
      const readOnce: AtomRead = (atom) => get.once(atom);
      if (!prev || prev.key !== key) return captured(key, readOnce);
      const searched = Boolean(words(readOnce));
      let nextRows: Map<string, { section: string; at: number }> | null = null;
      if (gestured.length) {
        for (const thread of shownThreads(readOnce)) {
          if (!gestured.includes(thread.id)) continue;
          const entry = {
            section: threadSection(thread, searched),
            at: lastChange(thread),
          };
          const held = prev.rows.get(thread.id);
          if (held?.section !== entry.section || held?.at !== entry.at)
            (nextRows ??= new Map(prev.rows)).set(thread.id, entry);
        }
      }
      const live = new Set(saved.map((draft) => `draft:${draft.context}`));
      const kept = new Set([...prev.drafts].filter((draftKey) => live.has(draftKey)));
      const nextDrafts = kept.size < prev.drafts.size ? kept : null;
      if (!nextRows && !nextDrafts) return prev;
      return { key, rows: nextRows ?? prev.rows, drafts: nextDrafts ?? prev.drafts };
    },
    (ctx) => {
      const key = ctx.get(settleKeyAtom);
      ctx.setSelf(
        key !== null && ctx.get(threadStateAtom).collection.phase === "ready"
          ? captured(key, (atom) => ctx.get(atom))
          : null,
      );
    },
  );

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

  // The list drawn whole, the rows it held released, as the notice's press and a tab
  // press ask (panel-view.ts, `SettleThreads`). Where every row the notice held joined
  // Resolved (`inResolved`) while Resolved stands folded, Resolved unfolds to show them,
  // which draws the list whole as every fold does. A press settles only the list Threads
  // shows. A list that opens later captures its own baseline as it opens, and a baseline
  // written while nothing reads it would keep the written rows and stop following the
  // threads.
  const settle = (inResolved: boolean) => {
    if (!panel.shows("threads")) return;
    if (inResolved && !panel.peek().unfolded.has("resolved"))
      panel.toggleUnfolded("resolved");
    else registry.set(baselineAtom, undefined);
  };

  // The notice props while the list holds a row, else null (`HeldNotice`, panel-view.ts):
  // what it says, the rows it holds (`keys`), and whether every one of them joined
  // Resolved (`inResolved`), which its press unfolds to show them (`settle`).
  function notice(get: AtomRead) {
    if (!panel.shows("threads", get)) return null;
    const { joined } = threadsListing(get);
    const drafts = draftsListing(get).joined;
    const facts = [
      ...(drafts.length ? [counted(drafts.length, "new draft")] : []),
      ...joinedFacts(joined),
    ];
    if (!facts.length) return null;
    return {
      text: heldCount(joined.length + drafts.length),
      label: facts.join(" · "),
      keys: [...drafts.map(({ key }) => key), ...joined.map(({ thread }) => thread.id)],
      inResolved: !drafts.length && joined.every(({ now }) => now === "resolved"),
    };
  }

  // A thread's row as Threads reads it, the same value until what it says changes, so a
  // draw of the panel draws again only the rows that changed.
  const rowAtom = Atom.family((key: string) =>
    Atom.make((get) => {
      const thread = threadByKey(key, get(threadStateAtom));
      if (!thread) return null;
      const agent = get(agentAtom);
      const leading = threadLeading(thread, agent);
      const dated = thread.resolved?.ts ?? leading?.since ?? null;
      return {
        ...threadRowWords(get, thread),
        resolved: Boolean(thread.resolved),
        status: threadWord(thread, agent),
        age: dated ? { datetime: dated, text: shortAgo(get, dated) } : null,
      };
    }).pipe(Atom.withEquality(Equal.equals)),
  );
  function list(get: AtomRead) {
    const { rows, joined, searched } = threadsListing(get);
    const drafts = draftsListing(get);
    const { threads, phase } = get(threadStateAtom).collection;
    const inSection = (resolved: boolean) =>
      rows
        .filter(({ section }) => (section === "resolved") === resolved)
        .flatMap(({ thread }) => get(rowAtom(thread.id)) ?? []);
    const open = inSection(false);
    const resolved = inSection(true);
    const resolvedOpen = get(panel.atom).unfolded.has("resolved");
    return {
      drafts: drafts.rows,
      // Rows the notice over the list holds, so a list drawing none isn't called empty.
      held: joined.length + drafts.joined.length > 0,
      open,
      resolved: resolvedOpen ? resolved : [],
      hasResolved: resolved.length > 0,
      resolvedCount: threads.filter((thread) => thread.resolved).length,
      resolvedOpen,
      searched,
      phase,
    };
  }

  // A draft's row writes on in it, where its words stand.
  const resume = (context: string) =>
    nav.putAwayThen(() => {
      modes.leaveAll();
      void resumeDraft(context);
    });

  // Destination for listed drafts that have no box on the page (orphaned reply/rewrite,
  // displaced widget, or saved page comment): opens Threads with search cleared and held
  // drafts settled so `showDraft` focuses the row without moving or mutating its words.
  const bind = () =>
    registerListedDraftDestination((context): EditorDestination | null => {
      const host = panelNodes()?.host;
      if (
        !host ||
        !registry.get(listedDraftsAtom).some((draft) => draft.context === context)
      )
        return null;
      const row = () =>
        panel.shows("threads")
          ? (shownView()?.querySelector<HTMLElement>(
              `[data-lf-draft="${CSS.escape(context)}"]`,
            ) ?? null)
          : null;
      let opening: Promise<boolean> | null = null;
      return {
        where: row() ?? host,
        input: () => null,
        frame: row,
        close: () => {
          if (panel.shows("threads") && !inPanel((atom) => registry.get(atom)))
            nav.closePanel();
        },
        open: () => {
          Atom.batch(() => {
            panel.closeThreadsSearch();
            settle(false);
            opening = nav.openPanel(
              { view: "threads" },
              { reopen: true, focus: false },
            );
          });
        },
        present: () => opening,
      };
    });

  return { list, notice, settle, resume, bind };
});
