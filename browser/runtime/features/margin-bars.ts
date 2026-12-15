/* Bars in the margin beside a block: where the agent is at work, and what changed since
   the version the page is compared with; and the comparison's other paint, the outline
   round the change the user points at and the open change's card.

   The server says what the agent has in hand: each workflow running on an update the
   user handed over, and each to-do with a start running on it. The annotation
   inventory places that work on the page, where the update or to-do
   is about (a thread's passage, the widget a user's action was on, the element a to-do
   names), and says of each target whether the agent is at work there and not stalled
   (its entry's `atWork`: `progressFace` reads "working", or a to-do's start runs). This
   owner draws that reading as an accent bar beside the target, so "on it" reads as a
   place on the page, as a collaborator's cursor does. It claims no more than the server
   knows. The agent is at work on what the user said about this place, which is often a
   rewrite of it and sometimes only an answer; the bar says where the work is, not that
   the words beside it are changing. Work with no place on the page, such as a to-do on
   the whole page or a turn the agent spends on its own, draws nothing here and stays in
   the floating panel's status. The bar leaves once the work is answered or stalls.

   The version comparison (version.js, `comparisonChanges`) names the changes since its
   base, each a hunk of the block diff, and this owner draws each changed block as a bar
   in the change's muted ink beside it. Both kinds of bar stand in one lane, clear of the
   ring and reference contours Leaf draws round the block and round the boxes about it
   (`barLeft`), so none of the user's marks there touches a bar; where the agent works on a block that has already changed, its bar
   covers the change's until the work ends, and the Change entry still names the
   change. The user chose the lane over bars nearer the block, which ran into the user's
   marks and read as one thick line beside them. A change that only took blocks out has
   no block to stand beside, and its bar is the same bar at zero blocks' length: a short
   one in the gap the blocks left, which the user asked for so that nothing breaks where
   a change's new side reaches zero. A change's mark is an annotation, so hiding
   annotations (`g H`) hides its bar. The bar marks the block, not its words: its change's
   Change entry opens which words went and came. The user chose the bar
   over a wash of the block's own background, which hid whatever the block shades
   itself, an option's card and the chosen option's tint among them, and over leaving
   the Change entry in the right margin as the only mark, which is hard to pick out at a
   glance. A widget names only which of its parts changed (its registry's `record`); how
   the change looks is this owner's, as it is for every annotation, so no widget
   describes its own.

   The change the user points at with its Change entry, under the pointer or focus
   (margin-projection.js, `refreshHighlight`), wears the trace a comment's entry draws
   round its passage (`[data-lf-traced]`, element-marks.css), as 1.5px open brackets round
   all its blocks, or round its gap and clear of the words either side (`outlineChange`), which
   says how far the change reaches before the press. The user chose the trace over an
   outline of its own, a whole rounded ring further out, so both kinds of entry point
   at what they concern in one face.
   The open change's card (version.js, `changeRedline`) stands over the change, the
   width of its blocks, and reads the change in order: what it took out struck, the words
   a block that kept its id lost and gained, and a new block as inserted. It covers what
   follows the change while it stands, and the page under it never moves; a redline
   longer than the window scrolls inside it. Escape or the entry's press again closes it.
   It is read, so assistive technology reaches it as the entry's disclosure, where the
   bars and the outline are empty boxes it passes over.

   A change with blocks puts the keys on its first block (panel/change-walk.js), but a gap
   holds no element to stand on, and the block beside it is unchanged, so each gap has a
   stand-in (control-faces.js, `proxy`) on the details shelf, named by what the change
   did, whose press opens the change's card as its entry's does. The walk lands on it
   (`removalProxy`), and the user's place while on it is the element the gap stands by
   (details-shelf.js). Its focus opens what folds the gap away, brings the gap into view
   and rings it, as a block's focus rings the block, rather than that element, which
   didn't change and may be a `details` the gap stands outside.

   Each box is paint over the page (readings/target-paint-geometry.js, `paintSet`), standing in
   the planes that carry its target, so a scroll moves it without a write and the
   target's own borders, shadows and display are left as authored. A widget drawn
   through `display: contents` stands where its parts do, a list item's paint stands
   round the marker the browser draws in its list's inset, and a table cell's bar
   stands at its table's edge rather than in the cell before it. Layout, resize and a
   change in the target's size place it again. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { readAtom } from "../base/state-atom.js";
import { sameFields } from "../base/snapshot.js";
import {
  CHANGE_CARD,
  changeRedline,
  changeSince,
  closeChangeCard,
  comparingWith,
  comparisonChangesAtom,
  openedChangeAtom,
  toggleChangeCard,
} from "./version.js";
import { gapHolder } from "./version-comparison.js";
import { paintSet } from "../readings/target-paint-geometry.js";
import { reveal } from "../dom/widget-elements.js";
import { el } from "../lib/elements.js";
import { offerAction } from "../lib/controls.js";
import { shelve, unshelve } from "./details-shelf.js";
import { onCurrentLocation } from "../dom/focus.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { leafSurface } from "../readings/passages.js";
import { inkedBox, markedBox, scrollContainer } from "../dom/geometry.js";
import { markRoom } from "../readings/mark-room.js";
import { union } from "../lib/rect.js";
import { scrollBehavior } from "../dom/motion.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { LAYOUT } from "../lib/widget-events.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { keeps, layoutPx } from "../lib/keeps.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import type { Change, Comparing } from "./version.js";
import type { Placement } from "../readings/target-paint-geometry.js";
import type { Box } from "../base/box.js";
import type { Inventory } from "./annotation-inventory.js";

// The bar's width, and how far every bar stands clear of the marks Leaf draws round its
// target, in CSS pixels: one lane for both kinds, so no ring or bracket touches a bar.
const BAR = 3;
const CLEAR = 6;
const KINDS = {
  change: "lf-change-bar",
  work: "lf-at-work-bar",
} as const;
type Kind = keyof typeof KINDS;
// A gap's bar is as tall as the gap it stands in, within these bounds, so it shows
// between blocks set close and stays a mark between blocks set far apart.
const GAP_BAR = { min: 8, max: 20 };
// How far the card's words stand in from its edge.
const CARD_INSET = 13;

/** What the chrome mounts: the stands the bars stand in. */
export const marginBarLayer = el("div", "lf-ui lf-margin-bars");

const outlined = Atom.make<Change | null>(null).pipe(Atom.keepAlive);
// Each gap's stand-in, by its change, and the change each stands in for.
const proxies = new Map<Change, HTMLElement>();
const proxied = new WeakMap<Element, Change>();
/** Where the keys stand for a change that only took blocks out: its gap's stand-in. */
export const removalProxy = (change: Change) => proxies.get(change) ?? null;
/** Outline the change the user points at, or nothing. */
export function outlineChange(change: Change | null) {
  documentRuntime.registry.set(outlined, change);
}

// What a block draws (dom/geometry.js, `inkedBox`), reaching over a list marker beside it,
// as the marks it draws round itself do, so the paint beside an item stands clear of
// its marker; or `rect`, its placement's reading, where no part of it shows.
const inked = (target: Element, rect: Box): Box => inkedBox(target) ?? rect;
// Where a bar stands: `CLEAR` outside the marks round what the target draws and round
// each box about it whose marks reach the lane (readings/mark-room.js, `markRoom`), on its start
// edge, which is its right in right-to-left text, and outside its table's marks for a
// cell, so the bar stands in the margin rather than in the cell before it. A target
// with no room before it, such as a site header standing at the window's edge beside
// `main`, keeps its bar inside the window, over its own edge.
function barLeft(target: Element, rect: Box) {
  const box = inked(target, rect);
  const room = markRoom(target, box, CLEAR + BAR);
  const table = target.closest("table");
  const edge = (table && markedBox(table)) ?? { left: Infinity, right: -Infinity };
  return target.matches(":dir(rtl)")
    ? Math.min(
        Math.max(box.right + room.right, edge.right) + CLEAR,
        document.documentElement.clientWidth - BAR,
      )
    : Math.max(Math.min(box.left - room.left, edge.left) - CLEAR - BAR, 0);
}
// The gap a change that only took blocks out stands in: from the element it stands by to
// the nearest box across the gap, the next shown sibling, else its parent's own edge
// where the parent leaves room, as at the foot of a `details`, else the parent's own
// sibling and so up; no further than a bar's length from a parent's edge. A gap in an
// element is that element's box.
function gapOf({ at, gap }: Change, rect: Box) {
  if (gap === "in")
    return { top: rect.top, bottom: Math.max(rect.bottom, rect.top + GAP_BAR.min) };
  const after = gap === "after";
  const reach = after ? rect.bottom + GAP_BAR.max : rect.top - GAP_BAR.max;
  const across = (edge: number) => (after ? edge > rect.bottom : edge < rect.top);
  let far = reach;
  for (let box = at; box.parentElement && box !== document.body;) {
    let sibling = after ? box.nextElementSibling : box.previousElementSibling;
    while (sibling && (leafSurface(sibling) || !sibling.getClientRects().length))
      sibling = after ? sibling.nextElementSibling : sibling.previousElementSibling;
    if (sibling) {
      const edge = sibling.getBoundingClientRect()[after ? "top" : "bottom"];
      if (across(edge)) far = edge;
      break;
    }
    box = box.parentElement;
    const own = box.getBoundingClientRect()[after ? "bottom" : "top"];
    if (across(own)) {
      far = after ? Math.min(own, reach) : Math.max(own, reach);
      break;
    }
  }
  return after ? { top: rect.bottom, bottom: far } : { top: far, bottom: rect.top };
}
// Where a scroll finds a gap: from the last words before it to the first after it, so
// the gap shows with a line either side, and within the scroller holding it, so that
// scroller is the one that moves; or the element a gap is in.
function gapRange(change: Change): Element | Range {
  const { at, gap } = change;
  if (gap === "in") return at;
  let within = gapHolder(change);
  while (within !== document.body && !scrollContainer(within) && within.parentElement)
    within = within.parentElement;
  const words = document.createTreeWalker(within, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      /\S/.test(node.nodeValue ?? "") && !leafSurface(node)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
  });
  // Where the gap meets `at`: `at` itself for a gap before it, and its last descendant
  // for a gap after it, from which the words either side are found.
  let edge = at as Node;
  if (gap === "after") while (edge.lastChild) edge = edge.lastChild;
  words.currentNode = edge;
  const before =
    gap === "after" && edge instanceof Text && /\S/.test(edge.data)
      ? edge
      : words.previousNode();
  words.currentNode = edge;
  const after = words.nextNode();
  const range = document.createRange();
  if (before instanceof Text) range.setStart(before, before.length);
  else range.setStartBefore(at);
  if (after instanceof Text) range.setEnd(after, 0);
  else range.setEndAfter(at);
  return range;
}
// What a change covers on the page: what its blocks draw together, or its gap the width
// of what the block it stands by draws. `rect` is that block's box, as its placement
// read it.
function extentOf(change: Change, rect: Box): Box {
  if (!change.blocks.length) {
    const { left, right } = inked(change.at, rect);
    return { left, right, ...gapOf(change, rect) };
  }
  return union(change.blocks.flatMap((block) => inkedBox(block) ?? [])) ?? rect;
}

// Where a change's trace stands: on the marks its blocks draw round themselves
// (dom/geometry.js, `markedBox`), as each block's own trace would, or round its gap.
const tracedExtent = (change: Change, rect: Box): Box =>
  (change.blocks.length && union(change.blocks.flatMap((b) => markedBox(b) ?? []))) ||
  extentOf(change, rect);

// The open change's card: a head saying what the change did between which versions,
// then one line a block.
function cardFor(change: Change, comparing: Comparing) {
  const redline = changeRedline(change, comparing);
  if (!redline) return null;
  const card = el("div", "lf-ui lf-change-card");
  card.id = CHANGE_CARD;
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", redline.account);
  card.append(
    el("p", "lf-change-card-head", `${redline.account} · ${redline.versions}`),
  );
  for (const block of redline.blocks) {
    const line = el("p", "lf-change-card-block");
    line.dataset.lfKind = block.kind;
    for (const run of block.runs)
      line.append(
        run.kind === "same"
          ? run.text
          : el(run.kind === "delete" ? "del" : "ins", "", run.text),
      );
    card.append(line);
  }
  return card;
}

export function createMarginBars() {
  const bars = paintSet(marginBarLayer);
  const drawn: Record<Kind, Map<Element, HTMLElement>> = {
    change: new Map(),
    work: new Map(),
  };
  // The gaps of the changes that only took blocks out, by the change.
  const gaps = new Map<Change, HTMLElement>();
  const outline = el("span", "lf-change-outline");
  keeps(outline, "data-lf-traced", "");
  const ring = el("span", "lf-change-outline lf-change-ring");
  let card: { change: Change; comparing: Comparing; node: HTMLElement } | null = null;
  let pointed: Change | null = null;
  // The change whose gap's stand-in holds focus.
  let ringed: Change | null = null;
  let frame = 0;

  function items(): {
    node: HTMLElement;
    target: Element;
    rect: (placed: Placement) => Box | { left: number; top: number };
  }[] {
    const barsOf = (kind: Kind) =>
      [...drawn[kind]].map(([target, node]) => ({
        node,
        target,
        rect: ({ rect }: Placement) => {
          const left = barLeft(target, rect);
          return { left, right: left + BAR, top: rect.top, bottom: rect.bottom };
        },
      }));
    const gapBars = [...gaps].map(([change, node]) => ({
      node,
      target: change.at,
      rect: ({ rect }: Placement) => {
        const { top, bottom } = gapOf(change, rect);
        const tall = Math.min(Math.max(bottom - top, GAP_BAR.min), GAP_BAR.max);
        const middle = (top + bottom) / 2;
        const left = barLeft(change.at, rect);
        return {
          left,
          right: left + BAR,
          top: middle - tall / 2,
          bottom: middle + tall / 2,
        };
      },
    }));
    // The ring gives way to its change's card, as the outline does (margin-projection.js).
    const rounds: [Change | null, HTMLElement, typeof extentOf][] = [
      [pointed, outline, tracedExtent],
      [ringed === card?.change ? null : ringed, ring, extentOf],
    ];
    const round = rounds.flatMap(([reach, node, extent]) =>
      reach
        ? [
            {
              node,
              target: reach.at,
              rect: ({ rect }: Placement) => extent(reach, rect),
            },
          ]
        : [],
    );
    const open = card;
    const over = open
      ? [
          {
            node: open.node,
            target: open.change.at,
            // A point: the card keeps the size its words give it, at its blocks' width,
            // over the change's blocks, or hung from its gap over what follows.
            rect: ({ rect }: Placement) => {
              const box = extentOf(open.change, rect);
              const top = open.change.blocks.length ? box.top - CARD_INSET : box.top;
              return { left: box.left - CARD_INSET, top };
            },
          },
        ]
      : [];
    // Later items paint over earlier ones: the work's bar over the change's in their
    // shared lane, and the card over every bar.
    return [...barsOf("change"), ...gapBars, ...barsOf("work"), ...round, ...over];
  }

  function place() {
    frame = 0;
    // The card's width is its blocks', read and written before the set reads its
    // boxes, so their reading meets no write.
    if (card) {
      const rect = card.change.at.getBoundingClientRect();
      const box = extentOf(card.change, rect);
      card.node.style.inlineSize = layoutPx(box.right - box.left + 2 * CARD_INSET);
    }
    // Outside its target, so no scroller around the target cuts it; it hides with its
    // target's anchor instead.
    bars.place(items().map((item) => ({ ...item, cut: false })));
  }
  const schedule = () => {
    if (!frame) frame = nextRender(place);
  };
  // A target whose size changes, as a revision rewording it does, is placed again.
  const sizes = sizeObserver(schedule, { counted: false });
  let observed = new Set<Element>();
  // Every target the boxes read, watched for its size; and nothing drawn clears the set.
  function redraw() {
    const targets = new Set(items().flatMap(({ target }) => target));
    for (const target of card?.change.blocks ?? []) targets.add(target);
    for (const target of pointed?.blocks ?? []) targets.add(target);
    if (ringed) targets.add(ringed.at);
    for (const target of observed) if (!targets.has(target)) sizes.unobserve(target);
    for (const target of targets) if (!observed.has(target)) sizes.observe(target);
    observed = targets;
    if (targets.size) schedule();
    else {
      cancelRender(frame);
      frame = 0;
      bars.clear();
    }
  }

  function show(kind: Kind, places: Set<Element>) {
    const targets = drawn[kind];
    let changed = false;
    for (const target of targets.keys())
      if (!places.has(target)) {
        targets.delete(target);
        changed = true;
      }
    for (const target of places)
      if (!targets.has(target)) {
        const node = el("span", KINDS[kind]);
        keeps(node, "data-lf-for", target.id || null);
        targets.set(target, node);
        changed = true;
      }
    if (changed) redraw();
  }

  // Where the agent is at work, as each paint of the margin's entries says
  // (application.js).
  function work({ entries, targets }: Inventory) {
    const places = new Set<Element>();
    for (const entry of entries) {
      const target = entry.atWork ? targets.get(entry.key) : null;
      if (target?.isConnected) places.add(target);
    }
    show("work", places);
  }
  documentRuntime.registry.subscribe(
    comparisonChangesAtom,
    (changes) => {
      show("change", new Set(changes.flatMap((change) => change.blocks)));
      const empty = new Set(changes.filter((change) => !change.blocks.length));
      let changed = false;
      for (const change of gaps.keys())
        if (!empty.has(change)) {
          gaps.delete(change);
          const proxy = proxies.get(change);
          if (proxy) unshelve(change.at, proxy);
          proxies.delete(change);
          changed = true;
        }
      for (const change of empty)
        if (!gaps.has(change)) {
          const node = el("span", "lf-change-bar");
          keeps(node, "data-lf-for", change.at.id || null);
          node.dataset.lfGap = change.gap ?? "";
          gaps.set(change, node);
          const proxy = offerAction(
            "proxy",
            "lf-change-gap",
            changeSince(change, comparingWith(readAtom)),
          );
          proxy.tabIndex = -1;
          keeps(proxy, "aria-controls", CHANGE_CARD);
          keeps(proxy, "aria-expanded", "false");
          proxy.addEventListener("click", () => toggleChangeCard(change));
          shelve(change.at, proxy, () => null, { presents: false });
          proxies.set(change, proxy);
          proxied.set(proxy, change);
          changed = true;
        }
      if (changed) redraw();
    },
    { immediate: true },
  );
  // Focus on a gap's stand-in opens what folds the gap away, brings the gap into view
  // and rings it.
  onCurrentLocation((node) => {
    const change = (node && proxied.get(node)) ?? null;
    if (change) {
      reveal(gapHolder(change), retainUserIntent());
      scrollIntoView(gapRange(change), {
        behavior: scrollBehavior(),
        block: "nearest",
      });
    }
    if (change === ringed) return;
    ringed = change;
    redraw();
  });
  documentRuntime.registry.subscribe(
    outlined,
    (next) => {
      pointed = next;
      keeps(outline, "data-lf-gap", pointed && !pointed.blocks.length ? "" : null);
      redraw();
    },
    { immediate: true },
  );
  // Clicking outside the open change card closes it, leaving presses on the card
  // itself or on a Change trigger to toggle normally.
  function dismissCardOnPointer(event: PointerEvent) {
    if (!card) return;
    const path = event.composedPath();
    if (
      path.some(
        (node) =>
          node === card?.node ||
          (node instanceof Element &&
            (proxied.has(node) || node.matches('[data-lf-kinds~="change"]'))),
      )
    )
      return;
    closeChangeCard();
  }
  // The open card says the change between the versions the comparison stands on, so it
  // is drawn again as the version shown is stamped, as the change's entry says it.
  const comparingAtom = Atom.make(comparingWith).pipe(Atom.withEquality(sameFields));
  documentRuntime.registry.subscribe(
    comparingAtom,
    (comparing) => {
      const change = comparing.opened;
      for (const [each, proxy] of proxies)
        keeps(proxy, "aria-expanded", String(each === change));
      if (card?.comparing === comparing) return;
      const had = Boolean(card);
      const node = change ? cardFor(change, comparing) : null;
      card = change && node ? { change, comparing, node } : null;
      if (Boolean(card) !== had) {
        if (card) document.addEventListener("pointerdown", dismissCardOnPointer, true);
        else document.removeEventListener("pointerdown", dismissCardOnPointer, true);
      }
      redraw();
    },
    { immediate: true },
  );
  // The card is a step Escape takes back (dom/keyboard/AGENTS.md, "Escape"), at its
  // place in the keyboard's one order of what closes next.
  declareKeys(
    Atom.make((get): readonly KeyScope[] =>
      get(openedChangeAtom)
        ? [
            {
              scope: "change card",
              stands: "page",
              title: null,
              rows: [
                {
                  command: "change.card.close",
                  keys: ["Escape"],
                  title: "close change details",
                  does: "runs",
                },
              ],
            },
          ]
        : [],
    ),
    (row, _scope, binding) => {
      if (row.does !== "runs") return;
      closeChangeCard();
      sayRan(row, binding);
    },
  );
  document.addEventListener(LAYOUT, schedule);
  addEventListener("resize", schedule, { passive: true });
  return { work };
}
