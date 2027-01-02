/* The pages served on this machine now (`LivePages`).

   The list is the machine's, not the page's, so it travels apart from the page's
   state, and nothing this page reads waits for it or agrees with it. While a reactive
   reader holds `watched`, the page's freshness stream asks for the list too
   (host/state-feed.js), and its server sends the list as it stands and again whenever
   another page's server writes its listing or a page leaves (server/serving/sse.ts). So
   another page's change reaches this list without this page reading its own state
   again. The stream is the page's own, so the list follows it: a hidden tab, a sample,
   a page whose session isn't active and an export follow none, and the list stands
   while the stream reconnects. Without a reactive reader the stream stops asking and
   the list is dropped. Until the list has been heard, a reader gets `null` rather than
   an empty list, so it can say the pages are loading rather than that none are live.

   An alternative is for a framed page to send its new counts to the page framing it,
   over the same frame bridge that returns focus to the framing page when the user
   presses Escape (base/embed-host.js; Fleet's side is
   packages/fleet/widgets/stage.js). That route is more direct, since the framed page
   tells the framing page itself and no server stands between them. But the count
   would then have two sources, this list and the framed page, and the framing page
   would need ordered updates to tell which is newer. If this list proves slow in use,
   that route is worth trying. */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import {
  type AtomRead,
  createStateAtom,
  invalidate,
  invalidation,
} from "../base/state-atom.js";
import type { ServedLivePage, ServedPagesEvent } from "../../types/contract.js";

// The list held, in title order (server/agents/presence.ts), with the reading that
// names it, so a stream that connects again and sends the list unchanged publishes
// nothing.
type Held = Readonly<{
  reading: string;
  pages: readonly ServedLivePage[] | null;
  offline: number;
}>;
const UNREAD: Held = Object.freeze({ reading: "", pages: null, offline: 0 });
const held = createStateAtom<Held>(UNREAD, {
  equals: (before, after) => before.reading === after.reading,
});
const followMoved = invalidation();

// Mounted only while a reactive reader follows it; Effect deletes the node before its
// finalizer runs on the next task after the last reader unsubscribes.
const watched = Atom.make((get) => {
  invalidate(followMoved);
  get.addFinalizer(() => {
    invalidate(followMoved);
    held.set(UNREAD);
  });
});

/** The machine's other live pages, read through `get`, or null until the list has been
 *  heard. One-shot reads (`readAtom`, lacking `addFinalizer` as in `followKeys`) return
 *  the list already held without asking for it. */
export const readLivePages = (get: AtomRead) => {
  if ("addFinalizer" in get) get(watched);
  return get(held.atom).pages;
};

/** Shared `UiAtom` of this machine's other live pages (`/runtime/leaf.js`, `LivePages`),
 *  or null until the list has been heard. Subscribing asks the freshness stream for it. */
export const LivePages = UiAtom.share(
  Atom.make((get) => readLivePages(get)),
  { name: "leaf/LivePages" },
);

/** How many other pages this machine has that no server has up, so `LivePages` leaves them
 *  out, or 0 until the list has been heard. Subscribing asks the freshness stream for it. */
export const OfflinePages = UiAtom.share(
  Atom.make((get) => {
    get(watched);
    return get(held.atom).offline;
  }),
  { name: "leaf/OfflinePages" },
);

/** Whether a reactive reader follows the list, so the freshness stream asks for it. */
export const pagesFollowedAtom = Atom.make((get) => {
  get(followMoved);
  return documentRuntime.registry.getNodes().has(watched);
});

/** Hold the list a `pages` event of the freshness stream brings. */
export function receiveLivePages({ reading, pages, offline }: ServedPagesEvent) {
  held.set(Object.freeze({ reading, pages: Object.freeze(pages), offline }));
}
