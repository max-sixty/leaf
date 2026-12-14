/* Compiled from views.ts by build/typescript.mjs; edit that file. */ /* Atom-backed view owner (`Views`, base/views.js): which member a widget (`views`)
   shows, its name in the URL fragment (`data-lf-page-views`), and the user's reading
   place per member.

   A views widget opens on the member it last showed on this page, else the one the URL
   fragment or the tab's saved member names (a reload counts the saved member first),
   else its first: the seat passes the named member as `activeView` (`activeViewId`),
   null where nothing names one, and `viewsOf(holder).opening()` gives it as an element,
   both by one order (`openingOf`) over one store, `lastShownAtom`.

   The widget's Model holds the member it shows. It tells Leaf with
   `viewsOf(holder).show(member, from)`, run in a Command or Mount of its own, `from`
   being the member it moved off, so Leaf holds no copy of the live member. On a
   page-flow holder (`inPageFlow`) a switch saves the reader's place in `from` at once,
   while it is still drawn, and restores their place in `member` once a flush of the
   widget's tree draws it (Effect UI's `Renderer.onFlush`): the flush Leaf's own write
   sets going, since such a widget draws the member its `activeView` names.

   Travel to a place inside a hidden member asks `Views.reveal`: Leaf shows the member
   and publishes it to the holder's widget (`reveals`). */
import {
  Atom,
  AtomRegistry,
  Effect,
  Layer,
  PubSub,
  Renderer,
  Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { readAtom, stateOf,               } from "../base/state-atom.js";
import { Views } from "../base/views.js";
import { setScroll } from "../dom/arrivals.js";
import { focused } from "../dom/focus.js";
import { visibleBand } from "../dom/geometry.js";
import { pageScroller } from "../dom/scrolling.js";
import { reveal } from "../dom/widget-elements.js";
import { under } from "../lib/shadow-tree.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import {
  capturePlace,
  restorePlace,

} from "../readings/reading-place.js";
import { preserveReadingRegions } from "../readings/reading-regions.js";
import { marks } from "../state/kernel-facts.js";
import { registry } from "../state/registry.js";
import { tabValue } from "../state/storage.js";
import { authoredHolder } from "../base/widget-roots.js";
import { isWidgetHost } from "../base/ui-marks.js";
import {
  indexSourceById,


} from "../state/page-source.js";
import { readNavigationKind } from "./document-arrival.js";
import { pushEntry, replaceEntry } from "./history.js";

const PAGE_VIEWS = "data-lf-page-views";

// What the tab keeps of each holder by its `id`: the member it showed, and where in each
// member the reader was. This module writes both and reads them with `peek`, as the
// seat reads the first through `get` (`activeViewId`).
const openedIn = (holderId        ) => tabValue(`lf-open:${holderId}`);
const placeIn = (holder         , member         ) =>
  stateOf(tabValue(`lf-view-place:${holder.id}:${member.id}`));

// The id of the member each holder, by its `id`, last showed on this page: null before it
// showed one, or where that member has no id. It outlasts a revision that draws the
// holder anew.
const lastShownAtom = Atom.family((_id        ) =>
  Atom.make               (null).pipe(Atom.keepAlive),
);

// The id the store keeps for a member: its own, else the first one inside it.
const memberIdOf = (member         ) =>
  member.id || member.querySelector("[id]")?.id || null;

const memberSelector = (holder         ) =>
  registry[holder.localName]?.views?.members ??
  holder.getAttribute(PAGE_PAINT_ATTRIBUTE.viewMembers) ??
  undefined;

export const viewMembers = (holder         )            => {
  const selector = memberSelector(holder);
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

// The ids that may name the member a holder opens on, in the order they count: the URL
// fragment (whole, then its part before a `:`), then the member the tab saved for the
// holder (`openedIn`), which a reload counts first.
const namingIds = (saved         )           => {
  const raw = location.hash.slice(1);
  const at = raw.indexOf(":");
  const fragment = !raw
    ? []
    : at > 0
      ? [decoded(raw), decoded(raw.slice(0, at))]
      : [decoded(raw)];
  if (typeof saved !== "string") return fragment;
  return readNavigationKind() === "reload"
    ? [saved, ...fragment]
    : [...fragment, saved];
};

// The member a holder opens on, of `members`: the first one an id names in this order:
// the member the holder last showed on this page (`last`), the URL fragment, the tab's
// saved member (`namingIds`). Null where none does, and the widget opens its first
// member. `holds` says whether a member holds an id, as itself or a descendant.
function openingOf   (
  last               ,
  saved         ,
  members              ,
  holds                                    ,
)           {
  const ids = namingIds(saved);
  for (const id of last ? [last, ...ids] : ids) {
    const member = members.find((each) => holds(each, id));
    if (member) return member;
  }
  return null;
}

const showDomMembers = (holder         , member                ) => {
  const members = viewMembers(holder);
  const memberSet = new Set(members);
  const parent = members[0]?.parentElement ?? holder;
  for (const each of parent.children) {
    const wasMember = each.hasAttribute(PAGE_PAINT_ATTRIBUTE.viewMember);
    const isMember = memberSet.has(each);
    if (wasMember !== isMember)
      each.toggleAttribute(PAGE_PAINT_ATTRIBUTE.viewMember, isMember);
    if (!wasMember && !isMember) continue;
    const hidden = isMember && each !== member ? "" : null;
    if (each.getAttribute("hidden") === hidden) continue;
    if (hidden === null) each.removeAttribute("hidden");
    else each.setAttribute("hidden", hidden);
  }
};

const matchesSimpleSelector = (child               , raw        )          => {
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
      const attr = m[1] .toLowerCase();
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
  child               ,
  selector        ,
)          => {
  const parts           = [];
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

const firstSourceId = (ids                                    )                =>
  ids.keys().next().value ?? null;

/** The canonical id of a `SourceElement` view member: its own `id`, else the first
 *  descendant `id` inside its subtree, as the store keeps it (`memberIdOf`). */
export const sourceViewMemberId = (node               )                =>
  node.attrs.id || firstSourceId(indexSourceById([node]));

/** The member id a views widget opens on, which its seat passes as `activeView` before
 *  the widget mounts (`openingOf`), each direct child matched against the declared
 *  `views.members` selector over `Source` alone. */
export function activeViewId(
  get          ,
  holderId        ,
  children                       ,
  selector        ,
)                {
  const members = children
    .filter(
      (child)                         =>
        typeof child !== "string" && matchesSourceSelector(child, selector),
    )
    .map((entry) => indexSourceById([entry]));
  const last = holderId ? get(lastShownAtom(holderId)) : null;
  const saved = holderId ? get(openedIn(holderId)) : undefined;
  const member = openingOf(last, saved, members, (ids, id) => ids.has(id));
  return member && firstSourceId(member);
}

/** The document's views (`Views`), over its atom registry: the member each holder opens
 *  on, Leaf's half of each switch a widget makes, and the reveals travel asks for. */
export const viewsLayer = Layer.effect(
  Views,
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    // The document's scope, which owns each wait for a widget to draw a member.
    const owner = yield* Scope.Scope;
    const hub = yield* PubSub.unbounded                                      ();
    yield* Effect.addFinalizer(() => PubSub.shutdown(hub));

    const keep = (holder         , member                ) => {
      // A widget draws its members' `hidden` itself.
      if (!isWidgetHost(holder)) showDomMembers(holder, member);
      if (!member || !holder.id) return;
      const memberId = memberIdOf(member);
      registry.set(lastShownAtom(holder.id), memberId);
      stateOf(openedIn(holder.id)).set(memberId ?? undefined);
    };

    // Whether showing `member` changes the member `holder` shows, whether that moves
    // the holder off `from`, and the member whose place the reader leaves, on a
    // page-flow holder.
    const plan = (holder         , member                , from                ) => {
      // A store that names no member, as for members with no id, says nothing of which
      // one shows.
      const shown = holder.id ? registry.get(lastShownAtom(holder.id)) : null;
      const changes =
        member !== null && (shown === null || shown !== memberIdOf(member));
      const switched = changes && from !== null && member !== from;
      const left = switched && from.id && member.id && inPageFlow(holder) ? from : null;
      return { changes, switched, left };
    };

    // Name `member` in the address and keep it as the member last shown. A switch that
    // leaves a place saves the reader's place in the member it leaves, which is still
    // drawn, and holds the holder's reading regions until `restored` settles.
    const begin = (
      holder         ,
      member                ,
      { switched, left }                         ,
      revealed         ,
      restored                ,
    ) => {
      if (member && isPageViews(holder)) name(member, switched && !revealed, revealed);
      if (!left) return keep(holder, member);
      void preserveReadingRegions(holder, () => {
        leave(holder, left);
        keep(holder, member);
        return restored;
      });
    };

    return Views.of({
      opening: (holder) =>
        openingOf(
          holder.id ? registry.get(lastShownAtom(holder.id)) : null,
          holder.id ? registry.get(openedIn(holder.id)) : undefined,
          viewMembers(holder),
          (member, id) =>
            member.id === id ||
            member.querySelector(`[id="${CSS.escape(id)}"]`) !== null,
        ),
      show: (holder, member, from) =>
        Effect.gen(function* () {
          const switching = plan(holder, member, from);
          if (!switching.left || !member)
            return begin(holder, member, switching, false);
          const top = pageScroller.scrollTop;
          const restore = () => {
            if (
              holder.isConnected &&
              member.isConnected &&
              !member.hasAttribute("hidden")
            )
              open(holder, member, top);
          };
          if (!isWidgetHost(holder) || !member.hasAttribute("hidden")) {
            begin(holder, member, switching, false);
            return restore();
          }
          // The widget draws `member` in a flush of its tree that this write sets
          // going, as its `activeView` changes: the place in it is restored once that
          // flush commits. The wait belongs to the document, beside the widget's
          // Command, which goes on, so what it does next, such as focusing a tab, comes
          // before the restore; its scope ends the flush's registration.
          // A later switch before that flush supersedes this one: once the holder no
          // longer keeps `member`, the wait ends without restoring. A holder with no
          // id keeps nothing, so its wait ends once `member` is drawn.
          const restored = Promise.withResolvers      ();
          let waiting = true;
          const stands = () =>
            !holder.id || registry.get(lastShownAtom(holder.id)) === memberIdOf(member);
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* Renderer.onFlush({
                after: () => {
                  if (!waiting) return;
                  const superseded = !stands();
                  if (
                    !superseded &&
                    member.hasAttribute("hidden") &&
                    member.isConnected
                  )
                    return;
                  waiting = false;
                  if (!superseded) restore();
                  restored.resolve();
                },
              });
              yield* Effect.promise(() => restored.promise);
            }),
          ).pipe(Effect.forkIn(owner, { startImmediately: true }));
          begin(holder, member, switching, false, restored.promise);
        }),
      reveal: (holder, member) => {
        const from =
          viewMembers(holder).find(
            (each) => each !== member && !each.hasAttribute("hidden"),
          ) ?? null;
        if (!from && !member.hasAttribute("hidden")) return;
        const switching = plan(holder, member, from);
        // A reveal of the member the holder already keeps, which its widget hasn't
        // drawn yet while another still shows, as one link's travel asks twice.
        if (from && !switching.changes) return;
        begin(holder, member, switching, true);
        PubSub.publishUnsafe(hub, { holder, member });
      },
      reveals: (holder) =>
        Stream.fromPubSub(hub).pipe(
          Stream.filter((revealed) => revealed.holder === holder),
          Stream.map(({ member }) => member),
        ),
    });
  }),
);

const isPageViews = (holder         )          =>
  holder.hasAttribute(PAGE_VIEWS) ||
  holder.querySelector(`:scope > [${PAGE_VIEWS}]`) !== null;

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
  (holder.parentElement?.getAttribute(PAGE_PAINT_ATTRIBUTE.layoutShell) === "views" &&
    isPageViews(holder));

const pastStart = (member         ) =>
  (visibleBand(pageScroller, member)?.top ?? 0) - member.getBoundingClientRect().top;

function leave(holder         , member         ) {
  placeIn(holder, member).set(pastStart(member) > 0.5 ? capturePlace() : undefined);
}

function open(holder         , member         , from        ) {
  const place = placeIn(holder, member).peek()                            ;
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

export function entryView(url     , mayReveal               ) {
  const marked = document.querySelector(`[${PAGE_VIEWS}]`);
  const holder = marked?.closest("[data-lf-views]") ?? marked;
  const target = holder && elementNamed(readAtom, url.hash);
  const member =
    holder && target && viewMembers(holder).find((each) => under(target, each));
  if (!holder || !member || !member.hasAttribute("hidden")) return null;
  return async () => {
    await reveal(member, mayReveal).ready;
    return false;
  };
}
