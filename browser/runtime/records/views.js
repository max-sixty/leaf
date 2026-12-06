/* Compiled from views.ts by build/typescript.mjs; edit that file. */ /* Atom-backed view owner (`Views`): which member a widget (`views`) shows, its name
   in the URL fragment (`data-lf-page-views`), and the user's reading place per member.

   Replaces `prepaint.ts`'s `window.lfViews`. Registers its reveal handler with
   `base/view-reveals.js` so `dom/widget-elements.js` (`reveal`) opens hidden view
   members without depending on `records/views.js`. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { readAtom,               } from "../base/state-atom.js";
import {
  claimViewExit,
  emitViewReveal,
  finishViewExit,
  registerViewReveal,
  subscribeViewReveal,
} from "../base/view-reveals.js";
import { setScroll } from "../dom/arrivals.js";
import { visibleBand } from "../dom/geometry.js";
import { pageScroller } from "../dom/scrolling.js";
import { reveal } from "../dom/widget-elements.js";
import { keeps } from "../lib/keeps.js";
import { under } from "../lib/shadow-tree.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { afterDraw } from "../readings/effect-root.js";
import { capturePlace, restorePlace } from "../readings/reading-place.js";
import { preserveReadingRegions } from "../readings/reading-regions.js";
import { marks } from "../state/kernel-facts.js";
import { registry } from "../state/registry.js";
import { tabStore } from "../state/tab-store.js";
import { authoredHolder } from "../base/widget-roots.js";

import { pushEntry, replaceEntry } from "./history.js";

const PAGE_VIEWS = "data-lf-page-views";
const PLACE_KEY = "lf-view-place:";

// Active view member id per holder `id`, exposed reactively to `Seat` / widgets.
const activeViewAtom = Atom.family((_id        ) =>
  Atom.make                           (undefined).pipe(Atom.keepAlive),
);

/** Read the active member id stored for view holder `id` (or `undefined` before first
 *  selection). */
export const readActiveView = (get          , id        )                            =>
  id ? get(activeViewAtom(id)) : undefined;

const setActiveView = (id        , memberId               ) => {
  if (id) documentRuntime.registry.set(activeViewAtom(id), memberId);
};

// The live member each holder shows, or null where it shows none: what the next switch
// leaves. A holder absent from it has shown nothing through here yet.
const shown = new WeakMap                         ();
const viewStates = new WeakMap


 ();

const memberSelector = (holder         ) =>
  registry[holder.localName]?.views?.members ??
  holder.getAttribute(PAGE_PAINT_ATTRIBUTE.viewMembers) ??
  undefined;

const viewMembers = (holder         , selector = memberSelector(holder))            => {
  if (!selector) return [];
  return [...authoredHolder(holder).children].filter(
    (child) => !child.hasAttribute("data-lf-gen") && child.matches(selector),
  );
};

const decoded = (raw        ) => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const fragmentIds = ()           => {
  const raw = location.hash.slice(1);
  const at = raw.indexOf(":");
  return at > 0 ? [decoded(raw), decoded(raw.slice(0, at))] : [decoded(raw)];
};

const isReloadNavigation = () =>
  (
    performance.getEntriesByType("navigation")[0]


  )?.type === "reload";

const chooseView = (holder         , members           )                 => {
  const named                      = [
    fragmentIds(),
    [holder.id ? tabStore.get("lf-open:" + holder.id) : null],
  ];
  if (isReloadNavigation()) named.reverse();
  for (const ids of named) {
    if (!ids[0]) continue;
    const target = ids.map((id) => id && document.getElementById(id)).find(Boolean);
    const member = target && members.find((each) => each.contains(target));
    if (member) return member;
  }
  return null;
};

const viewState = (holder         , members           ) => {
  let state = viewStates.get(holder);
  if (!state || (state.selected && !members.includes(state.selected)))
    viewStates.set(holder, (state = { selected: undefined }));
  if (state.selected === undefined) state.selected = chooseView(holder, members);
  return state;
};

const openingView = (
  holder         ,
  fallback                             = undefined,
  selector         ,
)                 => {
  const members = viewMembers(holder, selector);
  const selected = viewState(holder, members).selected;
  return selected === false
    ? null
    : (selected ?? (fallback === undefined ? (members[0] ?? null) : fallback));
};

const showDomMembers = (
  holder         ,
  member                ,
  leaving                 = null,
) => {
  const members = viewMembers(holder);
  const memberSet = new Set(members);
  const parent = members[0]?.parentElement ?? holder;
  for (const each of parent.children) {
    const wasMember = each.hasAttribute("data-lf-view");
    const isMember = memberSet.has(each);
    if (wasMember !== isMember) each.toggleAttribute("data-lf-view", isMember);
    if (!wasMember && !isMember) continue;
    const hidden = isMember && each !== member && each !== leaving ? "" : null;
    if (each.getAttribute("hidden") === hidden) continue;
    if (hidden === null) each.removeAttribute("hidden");
    else each.setAttribute("hidden", hidden);
  }
};

const isSeatedView = (holder         )          =>
  holder.querySelector(":scope > [data-lf-seat]") !== null;

const keepView = (
  holder         ,
  member                ,
  leaving                 = null,
) => {
  viewStates.set(holder, { selected: member ?? false });
  // Single-tree seated widgets own member visibility declaratively via `activeViewAtom`;
  // keep imperative DOM toggling only for legacy unported holders without `[data-lf-seat]`.
  if (!isSeatedView(holder)) showDomMembers(holder, member, leaving);
  const memberId = member
    ? member.id || member.querySelector("[id]")?.id || null
    : null;
  if (holder.id) {
    setActiveView(holder.id, memberId);
    if (member) tabStore.set("lf-open:" + holder.id, memberId);
  }
};

function markViews(holder         ) {
  const declaration = registry[holder.localName]?.views;
  if (!declaration) return;
  keeps(holder, marks.views.attribute, declaration.parts ? "parts" : "");
  keeps(holder, PAGE_PAINT_ATTRIBUTE.viewMembers, declaration.members);
}








/** Runtime host backing `viewsOf(holder)` and `Seat` views props. */
export const viewsHost            = {
  members(holder) {
    return viewMembers(holder);
  },
  opening(holder, fallback = undefined) {
    return openingView(holder, fallback);
  },
  show(holder, member, leaving = null) {
    markViews(holder);
    return show(holder, member, leaving, false);
  },
  onReveal(holder, listener) {
    return subscribeViewReveal(holder, listener);
  },
};

const sourceContainsId = (node               , targetId        )          => {
  if (node.attrs.id === targetId) return true;
  if (node.tag === "template" || node.opaque) return false;
  for (const child of node.children)
    if (typeof child !== "string" && sourceContainsId(child, targetId)) return true;
  return false;
};

const firstSourceId = (node               )                => {
  if (node.attrs.id) return node.attrs.id;
  if (node.tag === "template" || node.opaque) return null;
  for (const child of node.children) {
    if (typeof child === "string") continue;
    const hit = firstSourceId(child);
    if (hit) return hit;
  }
  return null;
};

const matchesSourceSelector = (child               , selector        )          => {
  const probe = document.createElement(child.tag);
  for (const [name, value] of Object.entries(child.attrs))
    probe.setAttribute(name, value);
  return probe.matches(selector);
};

/** Resolve initial opening member id for a `SourceElement` view holder (before DOM
 *  mounts), matching each direct child against the declared `views.members` CSS selector
 *  and checking fragments against a member's own id or any descendant inside its subtree. */
export function initialViewId(
  holderId        ,
  children                       ,
  selector        ,
  fallback                ,
)                {
  const members = children.filter(
    (child)                         =>
      typeof child !== "string" && matchesSourceSelector(child, selector),
  );
  const named                      = [
    fragmentIds(),
    [holderId ? tabStore.get("lf-open:" + holderId) : null],
  ];
  if (isReloadNavigation()) named.reverse();
  for (const ids of named) {
    for (const target of ids) {
      if (!target) continue;
      for (const entry of members) {
        if (sourceContainsId(entry, target)) return firstSourceId(entry);
      }
    }
  }
  const first = members[0];
  return fallback !== undefined ? fallback : first ? firstSourceId(first) : null;
}

registerViewReveal((holder, member) => {
  if (shown.get(holder) === member) return;
  show(holder, member, null, true);
  emitViewReveal(holder, member);
});

const isPageViews = (holder         )          =>
  holder.hasAttribute(PAGE_VIEWS) ||
  holder.querySelector(`:scope > [data-lf-seat] > [${PAGE_VIEWS}]`) !== null;

function show(
  holder         ,
  member                ,
  leaving                ,
  revealed         ,
)             {
  const previous = shown.get(holder);
  const switched = member !== null && previous !== undefined && member !== previous;
  const finish = claimViewExit(holder, leaving, member, () => {
    shown.set(
      holder,
      finishViewExit(holder, member, {
        members: viewMembers,
        opening: openingView,
        keep: keepView,
      }),
    );
  });
  if (member && isPageViews(holder)) name(member, switched && !revealed, revealed);
  const left =
    switched && previous?.id && member.id && inPageFlow(holder) ? previous : null;
  const swap = () => {
    const from = left ? pageScroller.scrollTop : 0;
    if (left) leave(holder, left);
    keepView(holder, member, leaving);
    shown.set(holder, member);
    if (left && member && !revealed) {
      if (isSeatedView(holder) && member.hasAttribute("hidden")) {
        return afterDraw(() => {
          if (shown.get(holder) === member) open(holder, member, from);
        });
      }
      open(holder, member, from);
    }
  };
  if (left) void preserveReadingRegions(holder, swap);
  else swap();
  return finish;
}

function name(member         , stepped         , revealed         ) {
  if (!member.id) return;
  const url = new URL(location.href);
  url.hash = member.id;
  if (stepped) {
    if (location.hash !== `#${member.id}`) pushEntry(url);
  } else if (!location.hash || (revealed && !holds(member, location.hash)))
    replaceEntry(url);
}

const holds = (member         , fragment        ) => {
  const target = elementNamed(readAtom, fragment);
  return Boolean(target) && under(target, member);
};

const inPageFlow = (holder         ) =>
  holder.hasAttribute(marks.flow.attribute) ||
  (holder.getAttribute(marks.views.attribute) === "parts" && isPageViews(holder));

const placeKey = (holder         , member         ) =>
  `${PLACE_KEY}${holder.id}:${member.id}`;

const pastStart = (member         ) =>
  (visibleBand(pageScroller, member)?.top ?? 0) - member.getBoundingClientRect().top;

function leave(holder         , member         ) {
  tabStore.set(
    placeKey(holder, member),
    pastStart(member) > 0.5 ? JSON.stringify(capturePlace()) : null,
  );
}

function open(holder         , member         , from        ) {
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

export function entryView(url     , mayReveal               ) {
  const marked = document.querySelector(`[${PAGE_VIEWS}]`);
  const holder = marked?.closest("[data-lf-views]") ?? marked;
  const target = holder && elementNamed(readAtom, url.hash);
  const member =
    holder && target && viewMembers(holder).find((each) => under(target, each));
  if (!holder || !member || member === shown.get(holder)) return null;
  return async () => {
    await reveal(member, mayReveal).ready;
    return false;
  };
}
