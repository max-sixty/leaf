/* A thread's address: the `thread` query parameter (`?thread=<message-id>`,
   skills/leaf/references/threads.md) or fragment (`#thread=<message-id>`) of an entry's
   URL, the one record of which thread an entry shows. It names the thread whose view
   stands open on the entry, the floating panel's or a margin card's, so a reload, a
   copied link, Back and Forward each reach the thread view the entry showed, and an
   embedding host can switch threads in an iframe via `#thread=<id>` without reloading.

   One composition writes the address (`name`): every entry history writes, a
   route's step, a widget's or a rename, names the thread that stands open as it is
   written, keeping every other parameter, the page key above all, and any non-thread
   fragment when no thread needs the fragment. In an embedded frame
   (`window.parent !== window`), `name` clears any `?thread=` parameter without touching
   other query parameters and writes `#thread=` in the fragment so parent `#thread=`
   switches stay same-document. Top-level pages write `?thread=` and strip any stale
   `#thread=`. As a
   view opens, closes or turns to another thread where the user stands, the entry the
   user is on is renamed (`followOpenThread`), never added. Escape and the back
   gesture put a view away by its close request (dom/keyboard/keyboard.ts), so they
   rename the entry and never traverse. A route that travels to a thread names the entry
   it adds the same way: the step is written once the view stands open, and the entry
   left keeps the name it had (records/history.js, `prepareEntry`). A seat's thread stands in
   its widget rather than in a view, so its entry names no thread. The composition
   compares threads rather than spellings, so a link naming one of a thread's replies
   stands. The entry is renamed as the change happens, so a press that closes a card as
   it takes focus renames the entry it is on before the link it lands on adds the next
   one; records/history.js says when a rename waits (`replaceEntry`).

   A traversal shows the thread its entry names (`claim`): it opens that thread where
   the user stands, or puts the open thread away where the entry names none, beside any
   fragment the entry carries, and resolves to false, leaving the page and the user's
   place in it to the entry's record (records/history.js). The record holds the reader the
   entry's view was, the route's `reader` request for it, which the claim passes on, so
   a thread about a passage the user read in the floating panel opens there again, and
   one they read in its card opens in its card, or where Leaf places it when no card can
   stand by then (records/thread/destination.js, `reader: "card"`). The user's choice of where
   threads open (threads-in-panel.js) says where routes open a thread from now on, not
   which view the user stood in, so Back after Show on page returns them to the panel's
   view they read the thread in, though Show on page chose cards, and Back after Open in
   panel to the card, though Open in panel chose the panel. Rejected: opening the
   entry's thread by the choice alone, under which that Back no longer returned the
   user to the view they had left. Where the record says
   the floating panel showed a list, the list comes back as the user left it: On on
   its tab, read to where they had read it, standing on the row the record names, the
   one the user left by, else the row of the thread put away (panel/panel.js,
   `putThreadAway`), so Back from a thread opened from Threads returns to Threads on
   its row though a reload has forgotten the panel's views since, or Escape put the
   thread away first.

   A URL naming a thread on arrival (`arrive`) travels to it as a thread link does, with
   focus, and where it names one of the thread's replies, lands on that reply rather
   than where opening the thread lands. Where the browser restored the page's place,
   as on a reload, the arrival is a return, which moves the page no further than the
   browser put it, as a fragment's return doesn't (records/document-arrival.js):
   the thread opens where the page stands, with the user in it, so the next `t` goes
   on from it. Where the URL also names an
   element, which places the page, the thread opens beside it without focus. So a widget
   that names the view it opens in the fragment, as a view holder names the panel the
   thread's passage stands in, leaves an address a reload or a copied link still reaches
   the thread by. An entry naming a thread the page doesn't hold stops naming it once
   the user has been told.

   A message's Copy link (messages.js) copies `messageLink`: the page's address naming
   the message, with no fragment, since a fragment left from an earlier step in the page
   would land the reader there and open the thread beside it. Like a section's link
   (records/block-controls.js), it keeps the address's other parameters, so it reaches
   the page wherever the address it was copied from does. Rejected: the share address
   (panel/page-about.js), whose key grants access to every page on the machine, which
   the menu's row says and a link handed around shouldn't carry unannounced. */
import type { Atom, AtomRegistry } from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { replaceEntry } from "../history.js";
import { getService } from "../../base/document-context.js";
import { Errors } from "../../transport/errors.js";
import { Notifications } from "../../transport/notifications.js";
import { THREADS_OFFLINE, threadNamed, threadStateAtom } from "./state.js";
import { PENDING } from "../../state/thread/identity.js";
import type { ThreadArrival } from "../document-arrival.js";
import type { RecordList, ThreadClaim } from "../history.js";
import { retainUserIntent, type UserIntent } from "../../dom/user-intent.js";
import { afterPresentation } from "../../readings/presentation.js";
import type { OpenThread as ThreadRoute } from "./destination.js";
import { readAtom } from "../../base/state-atom.js";
import {
  RESUME_WRITING,
  currentWritingPlace,
  draftAtom,
  draftHoldsWork,
  threadDraft,
} from "../drafts.js";

// The query parameter and hash prefix that name the thread an entry shows.
const THREAD_PARAM = "thread";
const THREAD_HASH_PREFIX = `#${THREAD_PARAM}=`;

// The thread or message id named by a `#thread=<id>` hash, or null.
function hashThreadId(hash: string): string | null {
  if (!hash.startsWith(THREAD_HASH_PREFIX)) return null;
  const raw = hash.slice(THREAD_HASH_PREFIX.length);
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** The thread or message id named by `url`, with `#thread=` taking precedence over `?thread=`. */
export function urlThreadId(url: URL): string | null {
  return hashThreadId(url.hash) ?? (url.searchParams.get(THREAD_PARAM) || null);
}

// The link to the message `id` (the header): this page's address naming it, without
// a fragment.
export function messageLink(id: string) {
  const url = new URL(location.href);
  url.searchParams.set(THREAD_PARAM, id);
  url.hash = "";
  return url.href;
}

export type OpenThread = { id: string; reader: "primary" | "card" };

export function createThreadAddress({
  shown,
  registry = documentRuntime.registry,
  putAway,
  openPageThread,
}: {
  shown: Atom.Atom<OpenThread | null>;
  registry?: AtomRegistry.AtomRegistry;
  putAway: (
    list: RecordList | null,
    from: string | null,
    intent: UserIntent,
  ) => unknown;
  openPageThread: ThreadRoute;
}) {
  // The thread an entry's URL names, by its id, or null.
  const named = (url: URL) => {
    const name = urlThreadId(url);
    return name ? (threadNamed(name, readAtom(threadStateAtom))?.id ?? name) : null;
  };

  // `url` naming the thread that stands open now, or none: the one composition of the
  // address, which every entry history writes takes (records/history.js, `nameThread`).
  function name(url: URL) {
    const open = registry.get(shown)?.id ?? null;
    if (named(url) === open) return url;
    const renamed = new URL(url);
    if (hashThreadId(renamed.hash) !== null) renamed.hash = "";
    if (window.parent !== window) {
      renamed.searchParams.delete(THREAD_PARAM);
      if (open) renamed.hash = `${THREAD_HASH_PREFIX}${encodeURIComponent(open)}`;
    } else if (open) renamed.searchParams.set(THREAD_PARAM, open);
    else renamed.searchParams.delete(THREAD_PARAM);
    return renamed;
  }
  // Each change of the thread that stands open renames the entry the user is on.
  function followOpenThread() {
    let last: string | null | undefined;
    return registry.subscribe(
      shown,
      (next) => {
        const open = next?.id ?? null;
        const changed = last !== undefined && open !== last;
        last = open;
        if (changed) replaceEntry();
      },
      { immediate: true },
    );
  }

  function threadHere(id: string) {
    const state = readAtom(threadStateAtom);
    const thread = threadNamed(id, state);
    if (thread) return thread;
    if (state.collection.phase === "offline") {
      getService(Errors).raiseError(THREADS_OFFLINE);
      return null;
    }
    // Resume writing puts an unsent reply to a thread gone in the page's comment box.
    const { context = "" } = currentWritingPlace() ?? {};
    const reply = draftHoldsWork(context) && threadDraft(context);
    const kept = reply && !threadNamed(reply.name, state);
    // Only the page that sent a pending thread knew it by that id, and its comment may be
    // on its way still, or back unsent, which a notice says (records/drafts.js,
    // `tellUnsent`).
    if (!kept && id.startsWith(PENDING)) return null;
    getService(Notifications).notice(kept ? "Draft kept" : "Thread gone", {
      background: true,
      holds: true,
      press: kept ? RESUME_WRITING : null,
      stands: (get) => !kept || get(draftAtom(context)) !== null,
    });
    replaceEntry();
    return null;
  }

  const claim: ThreadClaim = (url, record, intent) => {
    const id = named(url);
    const open = registry.get(shown);
    const kept = record?.thread ?? null;
    const list = record?.list ?? null;
    if (!id)
      return open || list
        ? async () => {
            await putAway(list, open?.id ?? null, intent);
            return false;
          }
        : null;
    if (open?.id === id && (!kept || open.reader === kept.reader)) return null;
    // Under the intent of the restoration that asks (records/history.js), which a newer
    // navigation or the user's own input ends.
    return async () => {
      if (!intent()) return false;
      if (!threadHere(id)) return false;
      // Where the user stands, moving no scroller: a passage the page no longer shows
      // there, as one a revision moved into a closed tab, leaves the thread to the
      // floating panel rather than reveal it under the user.
      await openPageThread(id, {
        part: "thread",
        focus: false,
        travel: false,
        scroll: false,
        intent,
        reader: kept?.reader ?? null,
      });
      return false;
    };
  };

  // The arrival's route to the thread `plan` names, under the arrival's intent
  // (records/history.js, `beginRestoration`), or null where document-arrival precedence
  // assigns no thread arrival (records/document-arrival.js).
  function arrive(intent: UserIntent, plan: ThreadArrival) {
    if (plan.kind === "none") return null;
    const { id } = plan;
    const restored = plan.kind === "restored";
    const beside = plan.kind === "fresh" && plan.besideFragment;
    return async () => {
      if (!intent()) return null;
      const thread = threadHere(id);
      if (!thread) return null;
      const reply =
        id !== thread.root.id && thread.msgs.some((message) => message.id === id);
      return openPageThread(id, {
        part: reply ? "message" : "thread",
        focus: !beside,
        travel: !restored && !beside,
        ...(restored && { scroll: false }),
        history: false,
        intent,
      });
    };
  }

  let followTurn = 0;
  // A same-document `#thread=<id>` navigation, such as an embedding host switching an
  // iframe's hash without reloading it (records/history.js).
  function follow(url: URL) {
    const turn = ++followTurn;
    const id = hashThreadId(url.hash);
    if (!id) return null;
    const open = arrive(retainUserIntent({ available: () => turn === followTurn }), {
      kind: "fresh",
      id,
      besideFragment: false,
    })!;
    return async () => {
      await afterPresentation(open);
    };
  }

  return { followOpenThread, claim, arrive, follow, name };
}
