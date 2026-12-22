/* Roving tab stop, row visibility and reveal, cluster focus arrival, and arrow walking
   for the margin rail.

   One tab stop lets Tab enter the rail at the highest marker shown whole (with none
   shown, the marker nearest the window; a status passes it to the nearest marker that
   offers a press), while Left/Right walk a cluster's
   visible entries and Up/Down walk the visible markers. An IntersectionObserver keeps
   the near-viewport band so scrolls measure only rows near the window. Keyboard
   arrival unfolds a compact or folded cluster and leaving folds it again unless focus
   entered a retained context; explicit navigation reveals a hidden pin until focus
   moves off its host and target. */

import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { standsWithheld } from "./margin-layout.js";
import { foldedRowsAtom, standsFolded } from "./pin-seating.js";
import { contributionEntryRecord } from "../../features/contribution-controls.js";
import {
  canFold,
  choosePrimary,
  entryEngaged,
  optionsOffered,
} from "../../features/margin-model.js";
import {
  focusDestination,
  focused,
  onCurrentLocation,
  pressLed,
} from "../../dom/focus.js";
import { focusElement } from "../../dom/focus-targets.js";
import { rove } from "../../lib/roving.js";
import { stepFocus } from "../../dom/keyboard/bindings.js";
import { rowWalk } from "../../records/walk-position.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { keyLocation } from "../../dom/keyboard/key-location.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { Atom, AtomRegistry, Effect, Equal, Layer } from "/vendor/effect-ui.js";
import { registered } from "../../lib/effect-helpers.js";
import { closestAcross, renderedOrder, under } from "../../lib/shadow-tree.js";
import { annotationsHidden } from "../annotation-layer.js";
import {
  type ClipCache,
  outOfWindow,
  seenRect,
  shownWindow,
  watchRoom,
} from "../../dom/geometry.js";
import { alreadyShown, scrollIntoView } from "../../readings/landing-scroll.js";
import { capitalized } from "../../lib/words.js";
import type { InventoryRow as Entry } from "../../features/annotation-inventory.js";
import type { CurrentLocationCause } from "../../dom/focus.js";
import type { RailRow } from "./margin-rail.js";

// A row of the rail, with the entry it stands for and that entry's target.
type MarginRow = RailRow & { readonly entry: Entry; readonly target: Element | null };

// The key scopes the margin's elements carry, which the rail draws (margin-rail.js).
const MARGIN_SCOPE = "margin";
const MARKER_SCOPE = "margin.marker";

export function clusterMarginEntries(host: Element | null | undefined) {
  if (!host) return [];
  const controls = host.querySelectorAll<HTMLElement>(".lf-margin-entry");
  return [...controls].filter(
    (button) =>
      !button.matches(":disabled") &&
      button.getAttribute("aria-disabled") !== "true" &&
      button.checkVisibility(),
  );
}

export function createMarginRoving({
  nav,
  drawn,
  rows,
  row: rowNamed,
  rowOf,
  entryPlace,
  optionsOpen,
  expandedOptions,
  hasEntries,
  setOptionsOpen,
  inRetainedContext,
  onEnterCluster,
}: {
  // The rail's nav, once drawn.
  nav: () => HTMLElement | null;
  // The rows the rail drew, by their entry's key, as their Mounts add and take them away
  // (margin-projection.js, `follow`); the rail's rows in the inventory's order, one by
  // its entry's key, and the one a node stands in.
  drawn: Atom.Atom<ReadonlyMap<string, MarginRow>>;
  rows: () => readonly MarginRow[];
  row: (key: string) => MarginRow | undefined;
  rowOf: (node: Node | null) => MarginRow | null;
  entryPlace: (entry: Entry) => Element | null;
  // The entry whose options stand open (margin-projection.js, `openOptions`), through
  // `get` or as it stands.
  optionsOpen: Atom.Atom<{ key: string | null; owner: string | null }>;
  expandedOptions: () => { key: string | null; owner: string | null };
  // Whether the margin holds entries, which its keys stand on.
  hasEntries: (get: AtomRead) => boolean;
  setOptionsOpen: (
    entry: Entry,
    open: boolean,
    options?: { focusOption?: "first" | "last" | null },
  ) => void;
  inRetainedContext: (node: EventTarget | null) => boolean;
  onEnterCluster: () => void;
}) {
  const markerRows = () => rows().map((row) => row.marker);

  let rovingFrame = 0;

  // A row hidden with the annotation layer is not one the keyboard can land on either.
  const available = (row: HTMLElement, clips?: ClipCache) =>
    !row.hidden &&
    !standsWithheld(row, clips) &&
    row.checkVisibility({ visibilityProperty: true });
  function availableRows() {
    const clips: ClipCache = new Map();
    return markerRows().filter((row) => available(row, clips));
  }

  // The rows within a window's height of the window. An IntersectionObserver adds and
  // removes them as a scroll or a layout carries rows across that band's edge, so a
  // reading of the rows in view measures these, and a scroll costs what the window shows
  // rather than every row the margin holds. The observer reports after the frame that
  // moved a row, so a band no wider than the window left a row a scroll brought into
  // view out of that frame's reading, and the rail's stop stood below it for a frame or
  // two; with a window's height either side, the frame that draws a scroll of up to a
  // window already holds every row it shows. A row crossing the band's edge can change
  // the rail's way in (`syncRoving`). The observer's root is this document's window,
  // which `seenRect` cuts by, rather than the top window a framed page stands in.
  // The walk reads these rows as its key is pressed (`visibleRows`).
  // The observer stands in the margin's layer, which follows the rows the rail draws
  // (`layer`), and each marker joins the rail out of the Tab order until the rail's stop
  // reaches it (`holdTabStop`).
  const nearRows = createStateAtom<ReadonlySet<HTMLElement>>(new Set());
  const watchNear = Effect.flatMap(AtomRegistry.AtomRegistry, (registry) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const observer = new IntersectionObserver(
          (entries) => {
            const near = new Set(nearRows.peek());
            for (const { target, isIntersecting } of entries) {
              const row = target as HTMLElement;
              if (isIntersecting) near.add(row);
              else near.delete(row);
            }
            nearRows.set(near);
            scheduleRoving();
          },
          { root: document, rootMargin: "100% 0px" },
        );
        let watched = new Set<HTMLElement>();
        const stop = registry.subscribe(
          drawn,
          (now) => {
            const markers = new Set([...now.values()].map((row) => row.marker));
            for (const marker of markers)
              if (!watched.has(marker)) {
                marker.tabIndex = -1;
                observer.observe(marker);
              }
            const gone = [...watched].filter((marker) => !markers.has(marker));
            for (const marker of gone) observer.unobserve(marker);
            if (gone.length) {
              const near = new Set(nearRows.peek());
              for (const marker of gone) near.delete(marker);
              nearRows.set(near);
              scheduleRoving();
            }
            watched = markers;
          },
          { immediate: true },
        );
        return () => {
          stop();
          observer.disconnect();
          nearRows.set(new Set());
        };
      }),
      (release) => Effect.sync(release),
    ),
  );

  // Of `rows`, those shown whole in front of the user, the rows the walk and the rail's
  // way in may land on: none under the floating panel or scrolled out of a pane
  // (`seenRect`), and none half past an edge, which a landing would move
  // (readings/landing-scroll.js, `alreadyShown`, measured out to the ring's room the row wears
  // once focused). The walk lands without moving the page, so on a cut row it left the
  // ring off screen; and Tab onto one moved the page, since the browser reveals a
  // focused box it counts out of view by centring it, 400 px in a 900 px window.
  function seenRows(rows: Iterable<HTMLElement>) {
    const clips: ClipCache = new Map();
    return [...rows].filter(
      (row) =>
        available(row, clips) &&
        seenRect(row, clips) &&
        alreadyShown(row, { ringed: true }),
    );
  }
  // The rows in view, in the margin's order.
  const visibleRows = () =>
    seenRows(markerRows().filter((row) => nearRows.peek().has(row)));

  // Left and Right step through the entries the cluster named `of` shows, as the user
  // stands on one of them.
  function stepClusterMarginEntries(row: MarginRow | undefined, binding: string) {
    const active = focused(readAtom);
    const buttons = clusterMarginEntries(row?.element);
    // The cluster's entries stand side by side, so the step says no position.
    if (buttons.length > 1 && buttons.some((button) => button === active))
      stepFocus(buttons, binding);
  }

  // The rail holds one tab stop: the way in from the page, not the reading position,
  // which the walk, generated go-to hints, and the pointer all reach without it. A
  // status reports a move already made, so the stop passes to the nearest marker that
  // still offers a press. A row joins the rail out of the Tab order (`watchNear`), so
  // moving the stop rewrites the row it leaves and the row it reaches, and no other.
  const tabStop = createStateAtom<HTMLElement | null>(null);
  function holdTabStop(next: HTMLElement | null | undefined) {
    const acts = (row: HTMLElement) =>
      contributionEntryRecord(row).behavior !== "status";
    let stop = next ?? null;
    if (stop && !acts(stop)) {
      const rows = availableRows();
      const at = rows.indexOf(stop);
      const nearestActive = (
        nearest: { row: HTMLElement; distance: number } | null,
        row: HTMLElement,
        index: number,
      ): { row: HTMLElement; distance: number } | null => {
        if (!acts(row)) return nearest;
        if (!nearest) return { row, distance: Math.abs(index - at) };
        const distance = Math.abs(index - at);
        return distance < nearest.distance ? { row, distance } : nearest;
      };
      stop = rows.reduce(nearestActive, null)?.row ?? null;
    }
    rove(
      [tabStop.peek(), stop].filter((row) => row !== null),
      stop,
    );
    tabStop.set(stop);
  }

  // The row focus stands on, which the stop stays on while it does (`syncRoving`).
  const focusedRow = (get: AtomRead = readAtom) => {
    const at = focused(get);
    return at instanceof HTMLElement && at.matches(".lf-margin-marker") ? at : null;
  };
  // The marker focus stood on as the stop was last read, which a move of focus onto
  // another marker reads the stop again for (`followStop`).
  const rovedRow = createStateAtom<HTMLElement | null>(null);
  function syncRoving() {
    const roved = focusedRow();
    rovedRow.set(roved);
    if (roved && available(roved)) {
      holdTabStop(roved);
      return;
    }
    // The stop is the highest row shown whole (`seenRows`), or with none the row nearest
    // the window, whatever held it before, so the way in follows from the page as it
    // stands rather than from the widths and scrolls it passed through. A stop kept
    // where it stood while in view moved for good once a narrower width had shown
    // another row first. Only a row near the window can be in view, so while one is, a
    // scroll measures the rows near it (`nearRows`); while none is, every row.
    const visible = seenRows(nearRows.peek());
    const candidates = visible.length ? visible : availableRows();
    if (!candidates.length) {
      holdTabStop(null);
      return;
    }
    const room = shownWindow();
    const place = (row: HTMLElement): [number, number, number] => {
      const box = row.getBoundingClientRect();
      const away =
        box.bottom < room.top
          ? room.top - box.bottom
          : box.top > room.bottom
            ? box.top - room.bottom
            : 0;
      return [away, box.top, box.left];
    };
    const before = (a: [number, number, number], b: [number, number, number]) =>
      a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    holdTabStop(
      candidates
        .map((row) => ({ row, at: place(row) }))
        .reduce((best, next) => (before(next.at, best.at) < 0 ? next : best)).row,
    );
  }

  function scheduleRoving() {
    cancelRender(rovingFrame);
    rovingFrame = nextRender(() => {
      rovingFrame = 0;
      syncRoving();
    });
  }

  // `g H`: the annotation layer (annotations/annotation-layer.js). Hiding it takes off what it hides
  // that the user could be in: the card closes through its ordinary close, an
  // unfolded cluster folds, and focus held by a pin goes to the pin's target, since the
  // browser would otherwise put it on body. An explicit request still shows what it asks
  // for without bringing the layer back: `t`, a Threads row and a Page Map pick open the
  // card at their target, and an arrival that walks to a target or to one of its row's
  // controls (`m`, `focusForNavigation`) shows that one row, so what decides the target
  // is in reach, until the user is somewhere else. Tabbing or pressing onto a target
  // reveals nothing: the layer stays as the user left it.
  const revealed = createStateAtom<Element | null>(null);
  function revealHost(host: Element | null) {
    const shows =
      annotationsHidden() && host?.getAttribute("data-lf-place") === "pin"
        ? host
        : null;
    const was = revealed.peek();
    if (shows === was) return;
    was?.removeAttribute("data-lf-revealed");
    revealed.set(shows);
    shows?.setAttribute("data-lf-revealed", "");
    noteRowsChanged();
  }
  // The row a node stands in, or the row of the innermost target holding it.
  function currentLocationHost(node: Element | null) {
    const own = closestAcross(node, ".lf-margin-cluster");
    if (own) return own;
    let found: { element: Element; target: Element } | null = null;
    for (const row of rows()) {
      const { target } = row;
      if (target && under(node, target) && (!found || under(target, found.target)))
        found = { element: row.element, target };
    }
    return found?.element ?? null;
  }
  const revealedTarget = () => {
    const shown = revealed.peek();
    return (shown && rowOf(shown)?.target) ?? null;
  };
  const reveal = (node: Element | null) =>
    revealHost(annotationsHidden() ? currentLocationHost(node) : null);

  // A placement on a margin control, revealing its row first where annotations are
  // hidden: `focusDestination`'s call, with its cause.
  function focusForNavigation(
    control: Parameters<typeof focusDestination>[0],
    cause: Parameters<typeof focusDestination>[1],
    options?: Parameters<typeof focusDestination>[2],
  ) {
    reveal(focusElement(control));
    return focusDestination(control, cause, options);
  }

  // A row revealed for the user is hidden again once they leave it.
  const leaveRevealed = () =>
    onCurrentLocation((node) => {
      const shown = revealed.peek();
      if (node && shown && !shown.contains(node) && !under(node, revealedTarget()))
        revealHost(null);
    });

  // A cluster the user enters. Any arrival there outranks a pointer parked on
  // the previous target, which real pointer movement can take back without a press. The
  // keyboard arriving on one of its controls, a step or a route a key began, also opens
  // what it offers; a press opens it at its click, and a return opens nothing. A folded
  // cluster's toggle is its only control and stands after the actions it unfolds, so
  // Tab arriving on it lands on the first of them, and Shift+Tab on the last.
  function arriveAtCluster(
    row: MarginRow,
    node: Element,
    cause: CurrentLocationCause,
    left: Element | null,
  ) {
    onEnterCluster();
    // With no row in view, Tab reaches the nearest one. Firefox doesn't reveal
    // a control in a fixed carrier anchored to the page, so bring in its subject.
    if (cause === "step" && outOfWindow(node.getBoundingClientRect()))
      scrollIntoView(entryPlace(row.entry), { block: "center" });
    const control = node.closest(".lf-margin-entry");
    if (
      !(cause === "step" || (cause === "move" && !pressLed())) ||
      !control ||
      !row.element.contains(control)
    )
      return;
    const current = row.entry;
    const primary = choosePrimary(current);
    const { key: expandedKey, owner: expandedOwner } = expandedOptions();
    const standsFoldedNow =
      standsFolded(row.element) &&
      canFold(current, {
        expandedKey,
        expandedOwner,
      });
    if (!(standsFoldedNow || optionsOffered(current, primary))) return;
    if (expandedKey === current.key && expandedOwner) return;
    if (entryEngaged(current)) return;
    // The node the user left may have left the page, and stands in no order then.
    const back = Boolean(left?.isConnected && renderedOrder(row.element, left) < 0);
    setOptionsOpen(current, true, {
      focusOption:
        control === row.more ? (standsFoldedNow && !back ? "first" : "last") : null,
    });
  }
  const enterCluster = () =>
    onCurrentLocation((node, cause, left) => {
      if (!node) return;
      const row = rowOf(node);
      if (row) arriveAtCluster(row, node, cause, left);
    });
  // Leaving the rail reads its stop again at once. While focus stood on a row the stop
  // stayed there (`syncRoving`), and a scroll may have carried that row half past an
  // edge since, where a Shift+Tab straight back would land on it. Focus coming to
  // another marker than the one the stop holds moves the stop to it.
  const followStop = () =>
    onCurrentLocation((node, _cause, left) => {
      const rail = nav();
      if (left && under(left, rail) && !(node && under(node, rail))) syncRoving();
      else if (focusedRow() !== rovedRow.peek()) scheduleRoving();
    });
  // Leaving a cluster folds what it unfolded, unless the user went into a surface that
  // keeps its context (`inRetainedContext`). A node hidden under the user leaves it too,
  // as its blur did. A node removed from under them is in no cluster any more, and the
  // render that removed it hands them on to its replacement, often a frame later, so it
  // folds nothing. A window losing focus moves no one.
  const leaveCluster = () =>
    onCurrentLocation((node, _cause, left) => {
      if (!left) return;
      const row = rowOf(left);
      if (!row || (node && under(node, row.element))) return;
      if (!inRetainedContext(node)) setOptionsOpen(row.entry, false);
    });

  // The margin's keys, as the keyboard reads where the user is (key-location.ts): the
  // rail carries the margin's scope, each row one of its own (margin-rail.js,
  // `rowScope`), and each marker the walk's.
  // The cluster the user is in, while they are in the margin.
  const clusterHere = (get: AtomRead) => {
    const { on, around } = get(keyLocation);
    const inMargin =
      on.includes(MARGIN_SCOPE) ||
      around.some((at) => "scope" in at && at.scope === MARGIN_SCOPE);
    return inMargin ? rowOf(focused(get)) : null;
  };
  // The walk answers from a marker, not from the entries beside it, which Left and
  // Right move between. It walks the markers in view as the key goes down, which stand
  // whole on screen, so a step says no position.
  const walk = rowWalk({
    id: "margin",
    noun: "Marker",
    rows: visibleRows,
    landed: holdTabStop,
    scroll: false,
  });
  const WALK = [
    ["ArrowUp", "previous"],
    ["ArrowDown", "next"],
    ["Home", "first"],
    ["End", "last"],
  ] as const;
  const scopes = Atom.make((get): readonly KeyScope[] => {
    // The margin's keys have the map's existence as their capability; each row already
    // asks the narrower question of whether its press works from the current focus.
    if (!hasEntries(get)) return [];
    const row = clusterHere(get);
    // A folded cluster shows its toggle alone until its options open.
    const steps =
      row !== null &&
      !(get(foldedRowsAtom).has(row.element) && get(optionsOpen).key !== row.entry.key);
    return [
      {
        scope: MARGIN_SCOPE,
        ...(row && { of: row.entry.key }),
        stands: "around",
        title: "In the margin",
        rows: [
          {
            command: "margin.controls",
            keys: ["ArrowLeft", "ArrowRight"],
            title: "move through margin entries",
            repeat: true,
            does: steps ? "runs" : "unavailable",
          },
        ],
      },
      {
        scope: MARKER_SCOPE,
        stands: "around",
        title: "In the margin",
        rows: WALK.map(([key, step]) => ({
          command: `margin.${step}`,
          keys: [key],
          title: `${capitalized(step)} marker`,
          ...(key.startsWith("Arrow") && { repeat: true }),
          does: "runs",
        })),
      },
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  const declareMarginKeys = () =>
    declareKeys(scopes, (row, { scope, of }, binding) => {
      if (row.does !== "runs") return;
      const key = binding ?? row.keys[0] ?? "";
      if (scope === MARKER_SCOPE) walk(key);
      else stepClusterMarginEntries(of === undefined ? undefined : rowNamed(of), key);
      sayRan(row, binding);
    });

  // A row drawn, taken away, its face's controls changed, moved by a layout pass, or
  // shown or hidden with the annotation layer: the rail's tab stop reads the rows again
  // (`syncRoving`), once, in the next frame. The room moving or a row coming near the
  // window or leaving reads them again by itself (`watchRoom`, `watchNear`). The
  // margin's keys read only where the user is, the folds, the open options and the
  // rail's entries, and the walk reads its rows as its key is pressed, so neither
  // follows the rows themselves.
  function noteRowsChanged() {
    scheduleRoving();
  }

  function clearReveal() {
    revealHost(null);
  }

  // Where the user is, and the margin's keys, followed for as long as the document's
  // root stands.
  const layer = Layer.effectDiscard(
    Effect.gen(function* () {
      yield* watchNear;
      for (const follow of [leaveRevealed, enterCluster, followStop, leaveCluster])
        yield* registered(follow);
      yield* registered(declareMarginKeys);
    }),
  );
  // The room moving reads the rows again, for as long as a live page's root stands.
  const watching = Layer.effectDiscard(
    registered(() => watchRoom(() => scheduleRoving())),
  );

  return {
    focusedRow,
    noteRowsChanged,
    clearReveal,
    focusForNavigation,
    layer,
    watching,
  };
}
