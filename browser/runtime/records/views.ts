/* The members a widget shows one at a time (`views`), and what Leaf keeps of the one
 * it shows: which it is, its name in the address, and the user's place in it.
 *
 * A tag declares which of its direct children are its members. Delivery carries that
 * selector to the prepaint, which shows the opening member before the first paint and
 * hears each member the browser reveals (prepaint.js, `lfViews`). A holder a module
 * creates, or one in a message, is marked from the registry's same declaration as its
 * module first shows a view (`markViews`). The prepaint keeps the member's `hidden`
 * and remembers the member last shown for this tab, so a reload opens on it.
 *
 * A module reaches a holder's views through `viewsOf(holder)` (`effect-widget.js`):
 * `members`, `opening(fallback?)`, `show(member, leaving?)` (which commits synchronously
 * and returns an idempotent cleanup finishing that exit only), and `reveals` (an Effect
 * stream of the owning direct member emitted only after Leaf's authoritative capture
 * listener accepts an external reveal). Each switch therefore passes through here before
 * the member it leaves is hidden, which is the last moment the page can say where the
 * user was in it. From that reading Leaf keeps two things a module would otherwise keep
 * itself.
 *
 * The address. A holder that says its views are the page's (`data-lf-page-views`, as
 * the first tab set in `main` says) has its open member named in the address, by the
 * member's id. A switch the element makes itself, a `show` of a member other than
 * the one showing, is the user's step, as a followed link is. It adds an entry, which
 * history writes with where the user was in the view they leave (history.js,
 * `pushEntry`); a module has no way to switch such a view without one. A reveal adds
 * none: the route that revealed the member owns its own entry, so the entry the user
 * is on is renamed, unless its fragment already names a place inside the member. An arrival at an address with no fragment renames its entry
 * too. Back or Forward to an entry whose fragment names a place in another of these
 * views reveals that view (`entryView`), and the entry's record returns the user to
 * where they were in it.
 *
 * The place. Where the members stand in the page's flow, since the holder draws no box
 * of its own (`flow`) or is the page's parts, each member with an id is a view with a
 * place of its own. As the element switches from one that the user has read past its
 * start, Leaf keeps that place as a landmark in the page's words (readings/reading-place.js),
 * per tab, as the open member is kept, so it survives a resize, a revision and a
 * reload. The member opened returns to its place. One without a place leaves the page
 * where it stands, unless the page is scrolled past the member's start, and then it
 * opens at its start: flush under the headers stuck over it (dom/geometry.js,
 * `visibleBand`), so a strip stuck over the views stays stuck. A reveal places nothing,
 * since whoever revealed the member lands the user in it, as the entry's record does
 * on Back and Forward. A member of any other holder is a box in the page, and a switch
 * leaves the page where it stands.
 *
 * Rejected: learning of a switch by watching `hidden` on the members, so that a module
 * states the open member only by showing it. A watcher hears the switch once the member
 * left is hidden. Neither the user's place in that member nor the record of the entry
 * they leave can be read then, so the address and the place would stay each module's to
 * keep, behind history and reading-place functions of the package API. */
import { setScroll } from "../dom/arrivals.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { visibleBand } from "../dom/geometry.js";
import { pushEntry, replaceEntry } from "./history.js";
import { marks } from "../state/kernel-facts.js";
import { keeps } from "../lib/keeps.js";
import { under } from "../lib/shadow-tree.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { capturePlace, restorePlace } from "../readings/reading-place.js";
import { preserveReadingRegions } from "../readings/reading-regions.js";
import { registry } from "../state/registry.js";
import { pageScroller } from "../dom/scrolling.js";
import { tabStore } from "../state/tab-store.js";
import { reveal } from "../dom/widget-elements.js";

const PAGE_VIEWS = "data-lf-page-views";
const PLACE_KEY = "lf-view-place:";

// The member each holder shows, or null where it shows none: what the next switch
// leaves. A holder absent from it has shown nothing through here, so its first member
// is an arrival rather than a switch.
const shown = new WeakMap<Element, Element | null>();
// Active exit transition token per holder: bumped or cleared on every `show` or
// accepted reveal so a superseded exit cleanup never overwrites a newer active view.
const activeExit = new WeakMap<Element, symbol>();
// Listeners subscribed through `viewsOf(holder).reveals`.
const revealListeners = new WeakMap<Element, Set<(member: Element) => void>>();

// Reading members or the opening choice changes no DOM.
const memberSelector = (holder: Element) => registry[holder.localName]?.views?.members;
const viewMembers = (holder: Element) =>
  window.lfViews.members(holder, memberSelector(holder));
const openingView = (
  holder: Element,
  fallback: Element | null | undefined = undefined,
) => window.lfViews.opening(holder, fallback, memberSelector(holder)) ?? null;

export function markViews(holder: Element) {
  const declaration = registry[holder.localName]?.views;
  if (!declaration) return;
  keeps(holder, marks.views.attribute, declaration.parts ? "parts" : "");
  keeps(holder, PAGE_PAINT_ATTRIBUTE.viewMembers, declaration.members);
}

export type ViewsHost = {
  members(holder: Element): Element[];
  opening(holder: Element, fallback?: Element | null): Element | null;
  show(holder: Element, member: Element | null, leaving?: Element | null): () => void;
  onReveal(holder: Element, listener: (member: Element) => void): () => void;
};

/** Runtime host backing `viewsOf(holder)` (`effect-widget.js`). */
export const viewsHost: ViewsHost = {
  members: viewMembers,
  opening: openingView,
  show(holder, member, leaving = null) {
    markViews(holder);
    return show(holder, member, leaving, false);
  },
  onReveal(holder, listener) {
    let listeners = revealListeners.get(holder);
    if (!listeners) revealListeners.set(holder, (listeners = new Set()));
    listeners.add(listener);
    return () => {
      const current = revealListeners.get(holder);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) revealListeners.delete(holder);
    };
  },
};

// The prepaint hands each member the browser or Leaf reveals to this module as the
// member's `beforematch` reaches the document, before any bubble listener hears it.
// Capture the outgoing reading place, commit visibility, invalidate any pending exit
// cleanup, and then emit the owning direct member to `viewsOf(holder).reveals`.
window.lfViews.reveal = (holder, member) => {
  show(holder, member, null, true);
  const listeners = revealListeners.get(holder);
  if (!listeners) return;
  for (const listener of [...listeners]) listener(member);
};

function show(
  holder: Element,
  member: Element | null,
  leaving: Element | null,
  revealed: boolean,
): () => void {
  const previous = shown.get(holder);
  const switched = member !== null && previous !== undefined && member !== previous;
  const token = leaving !== null && leaving !== member ? Symbol("view-exit") : null;
  if (token) activeExit.set(holder, token);
  else activeExit.delete(holder);
  if (member && holder.hasAttribute(PAGE_VIEWS))
    name(member, switched && !revealed, revealed);
  // The member left, where it and the one shown are views with places, each kept by
  // its id.
  const left =
    switched && previous?.id && member.id && inPageFlow(holder) ? previous : null;
  const swap = () => {
    const from = pageScroller.scrollTop;
    if (left) leave(holder, left);
    window.lfViews.keep(holder, member, leaving);
    shown.set(holder, member);
    if (left && member && !revealed) open(holder, member, from);
  };
  // The switch hides and shows the reading regions the members hold.
  if (left) void preserveReadingRegions(holder, swap);
  else swap();
  if (!token) return () => {};
  return () => {
    if (activeExit.get(holder) !== token) return;
    activeExit.delete(holder);
    window.lfViews.keep(holder, member, null);
  };
}

// Name `member` in the address (the header): a new entry for the user's step to it,
// and otherwise a rename of the entry they are on, where that entry names no place, or
// a reveal took them out of the view its fragment names.
function name(member: Element, stepped: boolean, revealed: boolean) {
  if (!member.id) return;
  const url = new URL(location.href);
  url.hash = member.id;
  if (stepped) {
    if (location.hash !== `#${member.id}`) pushEntry(url);
  } else if (!location.hash || (revealed && !holds(member, location.hash)))
    replaceEntry(url);
}

// Whether `member` holds the place a fragment names, which reaches inside a widget's
// shadow tree as Leaf's own arrival does.
const holds = (member: Element, fragment: string) => {
  const target = elementNamed(fragment);
  return Boolean(target) && under(target, member);
};

// Whether the holder's members stand in the page's flow, each a view with a place of
// its own (the header).
const inPageFlow = (holder: Element) =>
  holder.hasAttribute(marks.flow.attribute) ||
  (holder.getAttribute(marks.views.attribute) === "parts" &&
    holder.hasAttribute(PAGE_VIEWS));

const placeKey = (holder: Element, member: Element) =>
  `${PLACE_KEY}${holder.id}:${member.id}`;

// How far the page is scrolled past `member`'s start (the header), negative short of
// it: how far the member's top stands above the band the headers over it leave.
const pastStart = (member: Element) =>
  (visibleBand(pageScroller, member)?.top ?? 0) - member.getBoundingClientRect().top;

// A member read past its start keeps that place; one left at its start keeps none.
function leave(holder: Element, member: Element) {
  tabStore.set(
    placeKey(holder, member),
    pastStart(member) > 0.5 ? JSON.stringify(capturePlace()) : null,
  );
}

// `from` is where the page stood before the switch, which hiding the member left can
// clamp.
function open(holder: Element, member: Element, from: number) {
  let place = null;
  try {
    const stored = tabStore.get(placeKey(holder, member));
    if (stored !== null) place = JSON.parse(stored);
  } catch {
    // An unreadable place is no place.
  }
  const start = pageScroller.scrollTop - pastStart(member);
  setScroll(pageScroller, {
    top: place ? start : Math.min(from, start),
    behavior: "instant",
  });
  if (place) restorePlace(place);
}

// Back or Forward to an entry whose fragment names a place inside another of the
// page's views: the handler that reveals that view, as travel reveals one, and leaves
// the page to the entry's record (history.js, `mountHistory`). Nothing where the entry
// names no such place, or the view already shows.
export function entryView(url: URL, mayReveal: () => boolean) {
  const holder = document.querySelector(`[${PAGE_VIEWS}]`);
  const target = holder && elementNamed(url.hash);
  const member =
    holder && target && viewMembers(holder).find((each) => under(target, each));
  if (!holder || !member || member === shown.get(holder)) return null;
  return async () => {
    await reveal(member, mayReveal).ready;
    return false;
  };
}
