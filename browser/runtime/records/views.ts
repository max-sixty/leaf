/* Atom-backed view owner (`Views`, base/views.js): which member a widget (`views`)
   shows, its name in the URL fragment (`data-lf-top-level-views`), and the user's reading
   place per member.

   A views widget opens on the member it last showed on this page, else the one the URL
   fragment or the tab's saved member names (a reload counts the saved member first),
   else its first: the seat passes the named member as `activeView` (`activeViewId`),
   null where nothing names one, and `viewsOf(holder).opening()` gives it as an element,
   both by one order (`openingOf`) over one store, `lastShownAtom`.

   The widget's Model holds the member it shows. It tells Leaf with
   `viewsOf(holder).show(member)`, run in a Command or Mount of its own, for the member
   it opens on and at each switch, which leaves the member `lastShownAtom` names. On a
   page-flow holder (`inPageFlow`) a switch saves the reader's place in the member it
   leaves at once, while it is still drawn, and restores their place in `member` once a
   flush of the widget's tree draws it (Effect UI's `Renderer.onFlush`): the flush Leaf's
   own write sets going, since such a widget draws the member its `activeView` names.

   Travel to a place inside a hidden member asks `Views.reveal`: Leaf shows the member
   and publishes it to the holder's widget (`reveals`), and the reveal waits for the
   holder's draw of the member, the same wait the restore takes (`drawing`), from the
   stream the widget follows, inside its tree. */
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
import { decoded } from "../base/anchor-coordinate.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { readAtom, stateOf, type AtomRead } from "../base/state-atom.js";
import { Views } from "../base/views.js";
import { setScroll } from "../dom/arrivals.js";
import { chosenSince, scrollChoices } from "../dom/scrolling.js";
import { focused } from "../dom/focus.js";
import { visibleBand } from "../dom/geometry.js";
import { under } from "../lib/composed-tree.js";
import { viewChildren } from "../lib/source-nodes.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import {
  capturePlace,
  restorePlace,
  type ReadingPlace,
} from "../readings/reading-place.js";
import {
  preserveReadingRegions,
  readingRegionOfBody,
  scrollerFor,
} from "../readings/reading-regions.js";
import { marks } from "../state/kernel-facts.js";
import { registry } from "../state/registry.js";
import { tabValue } from "../state/storage.js";
import { authoredHolder } from "../base/widget-roots.js";
import { isWidgetTag } from "../base/ui-marks.js";
import {
  indexSource,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { readNavigationKind } from "./document-arrival.js";
import { History, type HistoryService } from "./history.js";

const PAGE_VIEWS = "data-lf-top-level-views";

// What the tab keeps of each holder by its `id`: the member it showed, and where in each
// member the reader was. This module writes both and reads them with `peek`, as the
// seat reads the first through `get` (`activeViewId`).
const openedIn = (holderId: string) => tabValue(`lf-open:${holderId}`);
const placeIn = (holder: Element, member: Element) =>
  stateOf(tabValue(`lf-view-place:${holder.id}:${member.id}`));

// The id of the member each holder, by its `id`, last showed on this page: null before it
// showed one, or where that member has no id. It outlasts a revision that draws the
// holder anew.
const lastShownAtom = Atom.family((_id: string) =>
  Atom.make<string | null>(null).pipe(Atom.keepAlive),
);

// The id the store keeps for a member: its own, else the first one inside it.
const memberIdOf = (member: Element) =>
  member.id || member.querySelector("[id]")?.id || null;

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

// The ids that may name the member a holder opens on, in the order they count: the URL
// fragment (whole, then its part before a `:`), then the member the tab saved for the
// holder (`openedIn`), which a reload counts first.
const namingIds = (saved: unknown): string[] => {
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
function openingOf<M>(
  last: string | null,
  saved: unknown,
  members: readonly M[],
  holds: (member: M, id: string) => boolean,
): M | null {
  const ids = namingIds(saved);
  for (const id of last ? [last, ...ids] : ids) {
    const member = members.find((each) => holds(each, id));
    if (member) return member;
  }
  return null;
}

// The member of `holder` drawn now, other than `member`.
const drawnBeside = (holder: Element, member: Element): Element | null =>
  viewMembers(holder).find((each) => each !== member && !each.hasAttribute("hidden")) ??
  null;

const showDomMembers = (holder: Element, member: Element | null) => {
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

const firstSourceId = (ids: ReadonlyMap<string, SourceElement>): string | null =>
  ids.keys().next().value ?? null;

/** The canonical id of a `SourceElement` view member: its own `id`, else the first
 *  descendant `id` inside its subtree, as the store keeps it (`memberIdOf`). */
export const sourceViewMemberId = (node: SourceElement): string | null =>
  node.attrs.id || firstSourceId(indexSource([node]).byId);

/** The member id a views widget opens on, of its `children`, which its seat passes as
 *  `activeView` before the widget mounts (`openingOf`). */
export function activeViewId(
  get: AtomRead,
  holderId: string,
  children: readonly SourceNode[],
): string | null {
  const members = viewChildren(children).map((entry) => indexSource([entry]).byId);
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
    const history = yield* History;
    // The document's scope, which owns each wait for a widget to draw a member.
    const owner = yield* Scope.Scope;
    // Each reveal travel asks for, with the end of its wait for the holder's draw.
    const hub = yield* PubSub.unbounded<{
      holder: Element;
      member: Element;
      drawn: PromiseWithResolvers<void>;
    }>();
    yield* Effect.addFinalizer(() => PubSub.shutdown(hub));
    // How many widgets follow each holder's reveals (`reveals`). Only a follower can wait
    // for the holder's draw of a member, since `Renderer.onFlush` reaches the widget's
    // tree only from inside it, so a reveal waits for that draw only where a widget
    // follows the holder. Where none does yet, as while the holder's widget loads, the
    // reveal waits on the holder's region instead (dom/widget-elements.js, `reveal`).
    // Nothing else says whether a widget follows: the hub doesn't say who subscribes, a
    // widget with no `id` has no region a reveal can name, and a loaded widget that
    // follows no reveals has already presented its region.
    const following = new WeakMap<Element, number>();
    // The reveal each holder's followers were last told of, and its wait for their draw.
    const revealing = new WeakMap<Element, { member: Element; drawn: Promise<void> }>();

    // Waits for the holder's draw of `member`: a flush of the widget's tree that shows
    // it, or that ends the wait without it, as the holder keeps another member or
    // `member` leaves the document. A holder with no id keeps nothing, so its wait ends
    // once `member` is drawn. In that flush it calls `shown` where `member` shows, then
    // resolves `drawn`. Run from inside the widget's tree, in a Command, Mount or stream
    // of the widget's own, as `Renderer.onFlush` needs; the wait belongs to the
    // document, beside the widget's own work, which goes on, and its scope ends the
    // flush's registration.
    const drawing = (
      holder: Element,
      member: Element,
      drawn: PromiseWithResolvers<void>,
      shown: () => void = () => {},
    ) => {
      // A member already drawn, as by a holder Leaf shows members of, needs no wait.
      if (member.isConnected && !member.hasAttribute("hidden")) {
        shown();
        drawn.resolve();
        return Effect.void;
      }
      return Effect.scoped(
        Effect.gen(function* () {
          // WebKit lays a size container out empty before it draws what it holds, so a
          // member that holds or is one leaves the page short for that layout, and the
          // browser scrolls it up (browser-support.md, "A size container's first layout
          // in WebKit"). The page goes back where it stood.
          const scroller = scrollerFor(holder);
          let top = 0;
          let choices = 0;
          yield* Renderer.onFlush({
            before: () => {
              top = scroller.scrollTop;
              choices = scrollChoices();
            },
            after: () => {
              if (!chosenSince(scroller, choices)) setScroll(scroller, { top });
              const superseded =
                (holder.id !== "" &&
                  registry.get(lastShownAtom(holder.id)) !== memberIdOf(member)) ||
                !member.isConnected;
              if (!superseded && member.hasAttribute("hidden")) return;
              if (!superseded) shown();
              drawn.resolve();
            },
          });
          yield* Effect.promise(() => drawn.promise);
        }),
      ).pipe(Effect.forkIn(owner, { startImmediately: true }), Effect.asVoid);
    };

    const keep = (holder: Element, member: Element | null) => {
      // A widget draws its members' `hidden` itself.
      if (!isWidgetTag(holder)) showDomMembers(holder, member);
      if (!member || !holder.id) return;
      const memberId = memberIdOf(member);
      registry.set(lastShownAtom(holder.id), memberId);
      stateOf(openedIn(holder.id)).set(memberId ?? undefined);
    };

    // Whether showing `member` changes the member `holder` shows, whether that moves the
    // holder off another, and the member whose place the reader leaves, on a page-flow
    // holder. Where a revision took away the member last shown, the holder moves off the
    // one drawn in its place.
    const plan = (holder: Element, member: Element | null) => {
      // A store that names no member, as for members with no id, says nothing of which
      // one shows.
      const shown = holder.id ? registry.get(lastShownAtom(holder.id)) : null;
      const changes =
        member !== null && (shown === null || shown !== memberIdOf(member));
      const from =
        changes && shown !== null
          ? (viewMembers(holder).find((each) => memberIdOf(each) === shown) ??
            drawnBeside(holder, member))
          : null;
      const left = from?.id && member?.id && inPageFlow(holder) ? from : null;
      return { changes, switched: from !== null, left };
    };

    // Name `member` in the address and keep it as the member last shown. A switch that
    // leaves a place saves the reader's place in the member it leaves, which is still
    // drawn, and holds the holder's reading regions until `restored` settles.
    const begin = (
      holder: Element,
      member: Element | null,
      { switched, left }: ReturnType<typeof plan>,
      revealed: boolean,
      restored?: Promise<void>,
    ) => {
      if (member && isPageViews(holder))
        name(history, member, switched && !revealed, revealed);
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
      show: (holder, member) =>
        Effect.gen(function* () {
          const switching = plan(holder, member);
          if (!switching.left || !member) {
            if (switching.switched && member)
              yield* drawing(holder, member, Promise.withResolvers<void>());
            return begin(holder, member, switching, false);
          }
          const top = scrollerFor(holder).scrollTop;
          const restore = () => {
            if (
              holder.isConnected &&
              member.isConnected &&
              !member.hasAttribute("hidden")
            )
              open(holder, member, top);
          };
          if (!isWidgetTag(holder) || !member.hasAttribute("hidden")) {
            begin(holder, member, switching, false);
            return restore();
          }
          // The widget draws `member` in a flush of its tree that this write sets
          // going, as its `activeView` changes: the place in it is restored once that
          // flush commits, after what the widget's Command does next, such as focusing
          // a tab. A later switch before that flush supersedes this one, and the wait
          // ends without restoring.
          const restored = Promise.withResolvers<void>();
          yield* drawing(holder, member, restored, restore);
          begin(holder, member, switching, false, restored.promise);
        }),
      reveal: (holder, member) => {
        const from = drawnBeside(holder, member);
        if (!from && !member.hasAttribute("hidden")) return Promise.resolve();
        const switching = plan(holder, member);
        // A reveal of the member the holder already keeps, which its widget hasn't
        // drawn yet while another still shows, as one link's travel asks twice for its
        // destination and its focus, waits for the draw the first asked for.
        if (from && !switching.changes) {
          const asked = revealing.get(holder);
          return asked?.member === member ? asked.drawn : Promise.resolve();
        }
        begin(holder, member, switching, true);
        const drawn = Promise.withResolvers<void>();
        PubSub.publishUnsafe(hub, { holder, member, drawn });
        if (!following.get(holder)) return Promise.resolve();
        revealing.set(holder, { member, drawn: drawn.promise });
        return drawn.promise;
      },
      reveals: (holder) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const revealed = yield* PubSub.subscribe(hub);
            yield* Effect.acquireRelease(
              Effect.sync(() =>
                following.set(holder, (following.get(holder) ?? 0) + 1),
              ),
              () =>
                Effect.sync(() =>
                  following.set(holder, (following.get(holder) ?? 1) - 1),
                ),
            );
            return Stream.fromSubscription(revealed).pipe(
              Stream.filter((reveal) => reveal.holder === holder),
              Stream.tap(({ member, drawn }) => drawing(holder, member, drawn)),
              Stream.map(({ member }) => member),
            );
          }),
        ),
    });
  }),
);

const isPageViews = (holder: Element): boolean =>
  holder.hasAttribute(PAGE_VIEWS) ||
  holder.querySelector(`:scope > [${PAGE_VIEWS}]`) !== null;

function name(
  history: HistoryService,
  member: Element,
  stepped: boolean,
  revealed: boolean,
) {
  if (!member.id) return;
  const url = new URL(location.href);
  url.hash = member.id;
  if (stepped) {
    if (location.hash !== `#${member.id}`) history.pushEntry(url);
  } else if (!location.hash || (revealed && !holds(member, location.hash)))
    history.replaceEntry(url);
}

const holds = (member: Element, fragment: string) => {
  const target = elementNamed(readAtom, fragment);
  return Boolean(target) && under(target, member);
};

const inPageFlow = (holder: Element) =>
  holder.hasAttribute(marks.flow.attribute) ||
  (holder.parentElement?.getAttribute(PAGE_PAINT_ATTRIBUTE.layoutShell) === "views" &&
    isPageViews(holder));

const pastStart = (scroller: Element, member: Element) =>
  (visibleBand(scroller, member)?.top ?? 0) - member.getBoundingClientRect().top;

function leave(holder: Element, member: Element) {
  const scroller = scrollerFor(holder);
  placeIn(holder, member).set(
    pastStart(scroller, member) > 0.5
      ? capturePlace(readingRegionOfBody(scroller))
      : undefined,
  );
}

function open(holder: Element, member: Element, from: number) {
  const scroller = scrollerFor(holder);
  const place = placeIn(holder, member).peek() as ReadingPlace | undefined;
  const start = scroller.scrollTop - pastStart(scroller, member);
  setScroll(scroller, {
    top: place ? start : Math.min(from, start),
  });
  if (place) {
    restorePlace(place, readingRegionOfBody(scroller));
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
