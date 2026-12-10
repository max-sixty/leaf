/* Atom-backed view owner (`Views`): which member a widget (`views`) shows, its name
   in the URL fragment (`data-lf-page-views`), and the user's reading place per member.

   Replaces `prepaint.ts`'s `window.lfViews`. Registers its reveal handler with
   `base/view-reveals.js` so `dom/widget-elements.js` (`reveal`) opens hidden view
   members without depending on `records/views.js`. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import {
  claimViewExit,
  emitViewReveal,
  finishViewExit,
  registerViewReveal,
} from "../base/view-reveals.js";
import { setScroll } from "../dom/arrivals.js";
import { focused } from "../dom/focus.js";
import { visibleBand } from "../dom/geometry.js";
import { pageScroller } from "../dom/scrolling.js";
import { reveal } from "../dom/widget-elements.js";
import { keeps } from "../lib/keeps.js";
import { under } from "../lib/shadow-tree.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { afterDraw } from "../readings/effect-root.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { capturePlace, restorePlace } from "../readings/reading-place.js";
import { preserveReadingRegions } from "../readings/reading-regions.js";
import { marks } from "../state/kernel-facts.js";
import { registry } from "../state/registry.js";
import { tabStore } from "../state/tab-store.js";
import { authoredHolder } from "../base/widget-roots.js";
import { isWidgetHost } from "../base/ui-marks.js";
import {
  indexSourceById,
  type SourceElement,
  type SourceNode,
} from "../readings/authored-tree.js";
import { pushEntry, replaceEntry } from "./history.js";

const PAGE_VIEWS = "data-lf-page-views";
const PLACE_KEY = "lf-view-place:";

// Active view member id per holder `id`, exposed reactively to `Seat` / widgets.
const activeViewAtom = Atom.family((_id: string) =>
  Atom.make<string | null | undefined>(undefined).pipe(Atom.keepAlive),
);

/** Read the active member id stored for view holder `id` (or `undefined` before first
 *  selection). */
export const readActiveView = (get: AtomRead, id: string): string | null | undefined =>
  id ? get(activeViewAtom(id)) : undefined;

const setActiveView = (id: string, memberId: string | null) => {
  if (id) documentRuntime.registry.set(activeViewAtom(id), memberId);
};

// The live member each holder shows, or null where it shows none: what the next switch
// leaves. A holder absent from it has shown nothing through here yet.
const shown = new WeakMap<Element, Element | null>();
const viewStates = new WeakMap<
  Element,
  { selected: Element | null | false | undefined }
>();

const memberSelector = (holder: Element) =>
  registry[holder.localName]?.views?.members ??
  holder.getAttribute(PAGE_PAINT_ATTRIBUTE.viewMembers) ??
  undefined;

export const viewMembers = (holder: Element): Element[] => {
  const selector = memberSelector(holder);
  if (!selector) return [];
  return [...authoredHolder(holder).children].filter(
    (child) => !child.hasAttribute("data-lf-gen") && child.matches(selector),
  );
};

const decoded = (raw: string) => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const fragmentIds = (): string[] => {
  const raw = location.hash.slice(1);
  const at = raw.indexOf(":");
  return at > 0 ? [decoded(raw), decoded(raw.slice(0, at))] : [decoded(raw)];
};

const isReloadNavigation = () =>
  (
    performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined
  )?.type === "reload";

const chooseView = (holder: Element, members: Element[]): Element | null => {
  const named: (string | null)[][] = [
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

const viewState = (holder: Element, members: Element[]) => {
  let state = viewStates.get(holder);
  if (!state || (state.selected && !members.includes(state.selected)))
    viewStates.set(holder, (state = { selected: undefined }));
  if (state.selected === undefined) state.selected = chooseView(holder, members);
  return state;
};

export const openingView = (
  holder: Element,
  fallback: Element | null | undefined = undefined,
): Element | null => {
  const members = viewMembers(holder);
  const selected = viewState(holder, members).selected;
  return selected === false
    ? null
    : (selected ?? (fallback === undefined ? (members[0] ?? null) : fallback));
};

const showDomMembers = (
  holder: Element,
  member: Element | null,
  leaving: Element | null = null,
) => {
  const members = viewMembers(holder);
  const memberSet = new Set(members);
  const parent = members[0]?.parentElement ?? holder;
  for (const each of parent.children) {
    const wasMember = each.hasAttribute(PAGE_PAINT_ATTRIBUTE.viewMember);
    const isMember = memberSet.has(each);
    if (wasMember !== isMember)
      each.toggleAttribute(PAGE_PAINT_ATTRIBUTE.viewMember, isMember);
    if (!wasMember && !isMember) continue;
    const hidden = isMember && each !== member && each !== leaving ? "" : null;
    if (each.getAttribute("hidden") === hidden) continue;
    if (hidden === null) each.removeAttribute("hidden");
    else each.setAttribute("hidden", hidden);
  }
};

const keepView = (
  holder: Element,
  member: Element | null,
  leaving: Element | null = null,
) => {
  viewStates.set(holder, { selected: member ?? false });
  // Mounted seated widgets own member visibility declaratively via `activeViewAtom`;
  // keep imperative DOM toggling only for holders without a mounted Seat.
  if (!isWidgetHost(holder)) showDomMembers(holder, member, leaving);
  const memberId = member
    ? member.id || member.querySelector("[id]")?.id || null
    : null;
  if (holder.id) {
    setActiveView(holder.id, memberId);
    if (member) tabStore.set("lf-open:" + holder.id, memberId);
  }
};

function markViews(holder: Element) {
  const declaration = registry[holder.localName]?.views;
  if (!declaration) return;
  keeps(holder, marks.views.attribute, "");
  keeps(holder, PAGE_PAINT_ATTRIBUTE.viewMembers, declaration.members);
}

/** Show `member` of `holder` as a widget's `viewsOf(holder).show` asks, marking the
 *  holder's declared views first (effect-widget.js). */
export const showView = (
  holder: Element,
  member: Element | null,
  leaving: Element | null,
) => {
  markViews(holder);
  return show(holder, member, leaving, false);
};

const matchesSimpleSelector = (child: SourceElement, raw: string): boolean => {
  const sel = raw.trim();
  if (!sel || sel === "*") return true;
  if (sel.startsWith(":not(") && sel.endsWith(")")) {
    return !sel
      .slice(5, -1)
      .split(",")
      .some((part) => matchesSimpleSelector(child, part));
  }
  let rest = sel;
  const tagMatch = /^[a-z][a-z0-9-]*/i.exec(rest);
  if (tagMatch) {
    if (child.tag !== tagMatch[0].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  if (!rest) return true;
  const tokens = rest.match(/#[a-z0-9_-]+|\.[a-z0-9_-]+|\[[^\]]+\]|:not\([^)]+\)/gi);
  if (!tokens || tokens.join("") !== rest) return false;
  const classes = (child.attrs.class ?? "").split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (token.startsWith("#")) {
      if (child.attrs.id !== token.slice(1)) return false;
    } else if (token.startsWith(".")) {
      if (!classes.includes(token.slice(1))) return false;
    } else if (token.startsWith(":not(")) {
      if (!matchesSimpleSelector(child, token)) return false;
    } else if (token.startsWith("[")) {
      const m =
        /^\[\s*([^\s=~|^$*\]]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\s*\]$/.exec(
          token,
        );
      if (!m) return false;
      const attr = m[1]!.toLowerCase();
      if (!Object.hasOwn(child.attrs, attr) && !Object.hasOwn(child.marks ?? {}, attr))
        return false;
      const expected = m[2] ?? m[3] ?? m[4]?.trim();
      if (expected !== undefined) {
        const actual = child.attrs[attr] ?? child.marks?.[attr];
        if (actual !== expected) return false;
      }
    }
  }
  return true;
};

export const matchesSourceSelector = (
  child: SourceElement,
  selector: string,
): boolean => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(selector.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(selector.slice(start));
  return parts.some((part) => matchesSimpleSelector(child, part));
};

const firstSourceId = (ids: ReadonlyMap<string, SourceElement>): string | null =>
  ids.keys().next().value ?? null;

/** The canonical id of a `SourceElement` view member: its own `id`, else the first
 *  descendant `id` inside its subtree (matching `initialViewId` and `keepView`). */
export const sourceViewMemberId = (node: SourceElement): string | null =>
  node.attrs.id || firstSourceId(indexSourceById([node]));

/** Resolve initial opening member id for a `SourceElement` view holder (before DOM
 *  mounts), matching each direct child against the declared `views.members` CSS selector
 *  purely over `Source` (never constructing custom elements) and checking fragments
 *  against a member's own id or any descendant inside its subtree. */
export function initialViewId(
  holderId: string,
  children: readonly SourceNode[],
  selector: string,
  fallback?: string | null,
): string | null {
  const members = children
    .filter(
      (child): child is SourceElement =>
        typeof child !== "string" && matchesSourceSelector(child, selector),
    )
    .map((entry) => ({ entry, ids: indexSourceById([entry]) }));
  const named: (string | null)[][] = [
    fragmentIds(),
    [holderId ? tabStore.get("lf-open:" + holderId) : null],
  ];
  if (isReloadNavigation()) named.reverse();
  for (const ids of named) {
    for (const target of ids) {
      if (!target) continue;
      for (const member of members) {
        if (member.ids.has(target)) return firstSourceId(member.ids);
      }
    }
  }
  const first = members[0];
  return fallback !== undefined ? fallback : first ? firstSourceId(first.ids) : null;
}

registerViewReveal((holder, member) => {
  if (shown.get(holder) === member) return;
  show(holder, member, null, true);
  emitViewReveal(holder, member);
});

const isPageViews = (holder: Element): boolean =>
  holder.hasAttribute(PAGE_VIEWS) ||
  holder.querySelector(`:scope > [${PAGE_VIEWS}]`) !== null;

function show(
  holder: Element,
  member: Element | null,
  leaving: Element | null,
  revealed: boolean,
): () => void {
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
      if (isWidgetHost(holder) && member.hasAttribute("hidden")) {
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

function name(member: Element, stepped: boolean, revealed: boolean) {
  if (!member.id) return;
  const url = new URL(location.href);
  url.hash = member.id;
  if (stepped) {
    if (location.hash !== `#${member.id}`) pushEntry(url);
  } else if (!location.hash || (revealed && !holds(member, location.hash)))
    replaceEntry(url);
}

const holds = (member: Element, fragment: string) => {
  const target = elementNamed(readAtom, fragment);
  return Boolean(target) && under(target, member);
};

const inPageFlow = (holder: Element) =>
  holder.hasAttribute(marks.flow.attribute) ||
  (holder.parentElement?.getAttribute(PAGE_PAINT_ATTRIBUTE.layoutShell) === "views" &&
    isPageViews(holder));

const placeKey = (holder: Element, member: Element) =>
  `${PLACE_KEY}${holder.id}:${member.id}`;

const pastStart = (member: Element) =>
  (visibleBand(pageScroller, member)?.top ?? 0) - member.getBoundingClientRect().top;

function leave(holder: Element, member: Element) {
  tabStore.set(
    placeKey(holder, member),
    pastStart(member) > 0.5 ? JSON.stringify(capturePlace()) : null,
  );
}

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
  if (place) {
    restorePlace(place);
  } else {
    // On short windows (< 30rem) where the page header isn't sticky, resetting scroll to
    // 0 can leave the window-tall side rail hanging past the foot so its focused tab falls
    // below the viewport; bring it back without disturbing a restored reading place.
    const active = focused(readAtom);
    if (
      active instanceof HTMLElement &&
      under(active, holder) &&
      !under(active, member)
    )
      scrollIntoView(active, { block: "nearest" });
  }
}

export function entryView(url: URL, mayReveal: () => boolean) {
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
