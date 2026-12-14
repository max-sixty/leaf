/* Atom-backed view owner (`Views`): which member a widget (`views`) shows, its name
   in the URL fragment (`data-lf-page-views`), and the user's reading place per member.

   A views widget opens on the member it last showed on this page, or the first that
   followed it there where a revision took it away, else the one the URL fragment or the
   tab's saved member names (a reload counts the saved member first), else its first:
   the seat passes the named member as `activeView` (`activeViewId`),
   null where nothing names one, and `viewsOf(holder).opening()` gives it as an element
   (`openingView`), both by one order (`openingOf`). A widget a revision keeps drawn
   follows `activeView` through it where `activeView` named the member it showed, to that
   member's new place or the one after it, and elsewhere keeps the member's place.
   The member each holder last showed
   is held twice, in `lastShownAtom` for the seat and in `lastShownIds` for the DOM's
   reading, written together by `keepView`, until item 13 moves views onto Effect state
   and the DOM copy goes. Registers its reveal handler with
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
} from "../state/page-source.js";
import { readNavigationKind } from "./document-arrival.js";
import { pushEntry, replaceEntry } from "./history.js";

const PAGE_VIEWS = "data-lf-page-views";
const PLACE_KEY = "lf-view-place:";

// The member each holder, by its `id`, last showed on this page, by its id, with the ids
// of the members that followed it then (`after`): null before it showed one, or where
// that member has no id. Unlike `shown`, it outlasts a revision that draws the holder
// anew, and `after` names where a revision that removes the member leaves the reader.
type LastShown = { readonly id: string; readonly after: readonly string[] };
const lastShownAtom = Atom.family((_id: string) =>
  Atom.make<LastShown | null>(null).pipe(Atom.keepAlive),
);
const lastShownIds = new Map<string, LastShown | null>();

// The live member each holder shows, or null where it shows none: what the next switch
// leaves. A holder absent from it has shown nothing through here yet.
const shown = new WeakMap<Element, Element | null>();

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

// The ids that may name the member a holder opens on, in the order they count: the URL
// fragment (whole, then its part before a `:`), then the member the tab saved for the
// holder, which a reload counts first.
const namingIds = (holderId: string): string[] => {
  const raw = location.hash.slice(1);
  const at = raw.indexOf(":");
  const fragment = !raw
    ? []
    : at > 0
      ? [decoded(raw), decoded(raw.slice(0, at))]
      : [decoded(raw)];
  const saved = holderId ? tabStore.get("lf-open:" + holderId) : null;
  if (!saved) return fragment;
  return readNavigationKind() === "reload"
    ? [saved, ...fragment]
    : [...fragment, saved];
};

// The member a holder opens on, of `members`: the one it shows while that is still a
// member, else the first one an id names in this order: the member the holder last
// showed on this page (`last`), then, where a revision took that one away, the members
// that followed it then, the URL fragment, the tab's saved member (`namingIds`). Null
// where none does, and the widget opens its first member. `holds` says whether a member
// holds an id, as itself or a descendant.
function openingOf<M>(
  last: LastShown | null,
  holderId: string,
  members: readonly M[],
  holds: (member: M, id: string) => boolean,
  live: M | null = null,
): M | null {
  if (live !== null && members.includes(live)) return live;
  const named = namingIds(holderId);
  for (const id of last ? [last.id, ...last.after, ...named] : named) {
    const member = members.find((each) => holds(each, id));
    if (member) return member;
  }
  return null;
}

/** The member `holder` opens on, as `viewsOf(holder).opening()` gives it (`openingOf`). */
export const openingView = (holder: Element): Element | null =>
  openingOf(
    lastShownIds.get(holder.id) ?? null,
    holder.id,
    viewMembers(holder),
    (member, id) =>
      member.id === id || member.querySelector(`[id="${CSS.escape(id)}"]`) !== null,
    shown.get(holder) ?? null,
  );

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
  // A widget draws its members' `hidden` itself.
  if (!isWidgetHost(holder)) showDomMembers(holder, member, leaving);
  if (!member || !holder.id) return;
  const idOf = (each: Element) => each.id || each.querySelector("[id]")?.id || null;
  const memberId = idOf(member);
  const members = viewMembers(holder);
  const last = memberId
    ? {
        id: memberId,
        after: members
          .slice(members.indexOf(member) + 1)
          .map(idOf)
          .filter((id) => id !== null),
      }
    : null;
  documentRuntime.registry.set(lastShownAtom(holder.id), last);
  lastShownIds.set(holder.id, last);
  tabStore.set("lf-open:" + holder.id, memberId);
};

/** Show `member` of `holder` as a widget's `viewsOf(holder).show` asks (effect-widget.js). */
export const showView = (
  holder: Element,
  member: Element | null,
  leaving: Element | null,
) => show(holder, member, leaving, false);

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
 *  descendant `id` inside its subtree (as `keepView` saves it). */
export const sourceViewMemberId = (node: SourceElement): string | null =>
  node.attrs.id || firstSourceId(indexSourceById([node]));

/** The member id a views widget opens on, which its seat passes as `activeView` before
 *  the widget mounts (`openingOf`), each direct child matched against the declared
 *  `views.members` selector over `Source` alone. */
export function activeViewId(
  get: AtomRead,
  holderId: string,
  children: readonly SourceNode[],
  selector: string,
): string | null {
  const members = children
    .filter(
      (child): child is SourceElement =>
        typeof child !== "string" && matchesSourceSelector(child, selector),
    )
    .map((entry) => indexSourceById([entry]));
  const last = holderId ? get(lastShownAtom(holderId)) : null;
  const member = openingOf(last, holderId, members, (ids, id) => ids.has(id));
  return member && firstSourceId(member);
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
