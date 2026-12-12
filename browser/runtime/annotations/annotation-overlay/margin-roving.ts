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

import {
  type AtomRead,
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
} from "../../base/state-atom.js";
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
import { cycledRow } from "../../dom/keyboard/bindings.js";
import { rowWalk } from "../../records/walk-position.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { KEY_SCOPE, keyLocation } from "../../dom/keyboard/key-location.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { closestAcross, renderedOrder, under } from "../../lib/shadow-tree.js";
import { annotationsHidden } from "../annotation-layer.js";
import {
  type ClipCache,
  seenRect,
  shownWindow,
  watchRoom,
} from "../../dom/geometry.js";
import { alreadyShown } from "../../readings/landing-scroll.js";
import { rowArrows } from "../../lib/keys.js";
import { capitalized } from "../../lib/words.js";
import type { InventoryEntry as Entry } from "../../features/annotation-inventory.js";
import type { CurrentLocationCause } from "../../dom/focus.js";
import type { createMarginClusterViews } from "./margin-cluster-view.js";

export type MarginHost = ReturnType<ReturnType<typeof createMarginClusterViews>>;

// The key scopes the margin's elements carry (`createMarginRoving`).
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
  hosts,
  opener,
  optionsOpen,
  expandedOptions,
  setOptionsOpen,
  inRetainedContext,
  onEnterCluster,
  onLeaveCluster,
}: {
  nav: HTMLElement;
  hosts: ReadonlyMap<string, MarginHost>;
  // The entry's half of the open card's Tab order (thread-preview.js, `openerRows`).
  opener: {
    rows: (get: AtomRead) => KeyRow[];
    press: (command: string) => void;
  };
  // The entry whose options stand open, as `expandedOptions` reads it, through `get`.
  optionsOpen: Atom.Atom<{ key: string | null }>;
  expandedOptions: () => { key: string | null; owner: string | null };
  setOptionsOpen: (
    entry: Entry,
    open: boolean,
    options?: { focusOption?: "first" | "last" | null },
  ) => void;
  inRetainedContext: (node: EventTarget | null) => boolean;
  onEnterCluster: () => void;
  onLeaveCluster: () => void;
}) {
  function* markerRows() {
    for (const host of hosts.values()) yield host.marker;
  }

  // Whether a row has changed since a render last asked: drawn, taken away, moved by a
  // layout pass, or shown or hidden with the annotation layer. What reads the rows as a
  // whole reads them again only then (`reconcile`).
  let rowsChanged = true;
  let rovingFrame = 0;

  // A row hidden with the annotation layer is not one the keyboard can land on either.
  const available = (row: HTMLElement, clips?: ClipCache) =>
    !row.hidden &&
    !standsWithheld(row, clips) &&
    row.checkVisibility({ visibilityProperty: true });
  function availableRows() {
    const clips: ClipCache = new Map();
    return [...markerRows()].filter((row) => available(row, clips));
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
  // The walk's keys read these rows (`visibleRows`), so a report moves the invalidation
  // their reflection reads (`drawnMargin`): a row scrolled near and focused in one task joins
  // the rows only once the observer reports, after the focus move read its keys.
  const nearRows: Set<HTMLElement> = new Set();
  const drawnMargin = invalidation();
  const watchNear = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const row = target as HTMLElement;
        if (isIntersecting) nearRows.add(row);
        else nearRows.delete(row);
      }
      invalidate(drawnMargin);
      scheduleRoving();
    },
    { root: document, rootMargin: "100% 0px" },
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
    seenRows([...markerRows()].filter((row) => nearRows.has(row)));

  // Left and Right step through the entries the cluster named `of` shows, as the user
  // stands on one of them.
  function stepClusterMarginEntries(host: MarginHost | undefined, binding: string) {
    const active = focused(readAtom);
    const buttons = clusterMarginEntries(host);
    const current = buttons.find((button) => button === active);
    const [first, ...rest] = buttons;
    if (!current || !first || !rest.length) return;
    const direction = binding === rowArrows(current)[1] ? 1 : -1;
    // The cluster's entries stand side by side, so the step says no position.
    focusDestination(cycledRow([first, ...rest], current, direction), "move");
  }

  // The rail holds one tab stop: the way in from the page, not the reading position,
  // which the walk, generated go-to hints, and the pointer all reach without it. A
  // status reports a move already made, so the stop passes to the nearest marker that
  // still offers a press. A row joins the rail out of the Tab order (`observeMarker`), so
  // moving the stop rewrites the row it leaves and the row it reaches, and no other.
  let tabStop: HTMLElement | null = null;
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
      [tabStop, stop].filter((row) => row !== null),
      stop,
    );
    tabStop = stop;
  }

  // The row focus stands on, which the stop stays on while it does (`syncRoving`).
  const focusedRow = (get: AtomRead = readAtom) => {
    const at = focused(get);
    return at instanceof HTMLElement && at.matches(".lf-margin-marker") ? at : null;
  };
  let rovedRow: HTMLElement | null = null;
  function syncRoving() {
    rovedRow = focusedRow();
    if (rovedRow && available(rovedRow)) {
      holdTabStop(rovedRow);
      return;
    }
    // The stop is the highest row shown whole (`seenRows`), or with none the row nearest
    // the window, whatever held it before, so the way in follows from the page as it
    // stands rather than from the widths and scrolls it passed through. A stop kept
    // where it stood while in view moved for good once a narrower width had shown
    // another row first. Only a row near the window can be in view, so while one is, a
    // scroll measures the rows near it (`nearRows`); while none is, every row.
    const visible = seenRows(nearRows);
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
  let revealed: Element | null = null;
  function revealHost(host: Element | null) {
    const shows =
      annotationsHidden() && host?.getAttribute("data-lf-place") === "pin"
        ? host
        : null;
    if (shows === revealed) return;
    revealed?.removeAttribute("data-lf-revealed");
    revealed = shows;
    revealed?.setAttribute("data-lf-revealed", "");
    rowsChanged = true;
  }
  // The row a node stands in, or the row of the innermost target holding it.
  function currentLocationHost(node: Element | null) {
    const own = closestAcross(node, ".lf-margin-cluster");
    if (own) return own;
    let found = null;
    for (const host of hosts.values())
      if (
        host.lfTarget &&
        under(node, host.lfTarget) &&
        (!found || under(host.lfTarget, found.lfTarget))
      )
        found = host;
    return found;
  }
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

  onCurrentLocation((node) => {
    if (
      node &&
      revealed &&
      !revealed.contains(node) &&
      !(revealed.lfTarget && under(node, revealed.lfTarget))
    )
      revealHost(null);
  });

  // A cluster the user enters. Any arrival there outranks a pointer parked on
  // the previous target, which real pointer movement can take back without a press. The
  // keyboard arriving on one of its controls, a step or a route a key began, also opens
  // what it offers; a press opens it at its click, and a return opens nothing. A folded
  // cluster's toggle is its only control and stands after the actions it unfolds, so
  // Tab arriving on it lands on the first of them, and Shift+Tab on the last.
  function arriveAtCluster(
    host: MarginHost,
    node: Element,
    cause: CurrentLocationCause,
    left: Element | null,
  ) {
    onEnterCluster();
    const control = node.closest(".lf-margin-entry");
    if (
      !(cause === "step" || (cause === "move" && !pressLed())) ||
      !control ||
      !host.contains(control)
    )
      return;
    const current = host.lfEntry;
    const primary = choosePrimary(current);
    const { key: expandedKey, owner: expandedOwner } = expandedOptions();
    const standsFoldedNow =
      standsFolded(host) &&
      canFold(current, {
        expandedKey,
        expandedOwner,
      });
    if (!(standsFoldedNow || optionsOffered(current, primary))) return;
    if (expandedKey === current.key && expandedOwner) return;
    if (entryEngaged(current)) return;
    // The node the user left may have left the page, and stands in no order then.
    const back = Boolean(left?.isConnected && renderedOrder(host, left) < 0);
    setOptionsOpen(current, true, {
      focusOption:
        control === host.more ? (standsFoldedNow && !back ? "first" : "last") : null,
    });
  }
  onCurrentLocation((node, cause, left) => {
    if (!node) return;
    for (const host of hosts.values())
      if (host.contains(node)) return arriveAtCluster(host, node, cause, left);
  });
  // Leaving the rail reads its stop again at once. While focus stood on a row the stop
  // stayed there (`syncRoving`), and a scroll may have carried that row half past an
  // edge since, where a Shift+Tab straight back would land on it.
  onCurrentLocation((node, _cause, left) => {
    if (left && under(left, nav) && !(node && under(node, nav))) syncRoving();
  });
  // Leaving a cluster folds what it unfolded, unless the user went into a surface that
  // keeps its context (`inRetainedContext`). A node hidden under the user leaves it too,
  // as its blur did. A node removed from under them is in no cluster any more, and the
  // render that removed it hands them on to its replacement, often a frame later, so it
  // folds nothing. A window losing focus moves no one.
  onCurrentLocation((node, _cause, left) => {
    if (!left) return;
    for (const host of hosts.values()) {
      if (!under(left, host) || (node && under(node, host))) continue;
      onLeaveCluster();
      const current = host.lfEntry;
      if (expandedOptions().key === current.key && !inRetainedContext(node))
        setOptionsOpen(current, false);
    }
  });

  // Whether the margin holds entries, which its keys stand on.
  const marginKeysAvailable = createStateAtom(false);
  // The margin's keys, as the keyboard reads where the user is (key-location.ts): the
  // projection carries the margin's scope, each cluster one of its own
  // (margin-cluster-view.js, `keyScope`), and each marker the walk's.
  nav.setAttribute(KEY_SCOPE, MARGIN_SCOPE);
  // The cluster the user is in, by the name it carries.
  const clusterHere = (get: AtomRead) => {
    const { on, around } = get(keyLocation);
    const names = new Set([
      ...on,
      ...around.flatMap((at) => ("scope" in at ? [at.scope] : [])),
    ]);
    if (!names.has(MARGIN_SCOPE)) return null;
    for (const host of hosts.values()) if (names.has(host.keyScope)) return host;
    return null;
  };
  // The walk answers from a marker, not from the entries beside it, which Left and
  // Right move between. It walks the markers in view as the key goes down, which stand
  // whole on screen, so a step says no position.
  const [walk] = rowWalk({
    id: "margin",
    noun: "Marker",
    plural: "visible markers",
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
    if (!get(marginKeysAvailable.atom)) return [];
    get(drawnMargin);
    const host = clusterHere(get);
    // A folded cluster shows its toggle alone until its options open.
    const steps =
      host !== null &&
      !(get(foldedRowsAtom).has(host) && get(optionsOpen).key !== host.lfEntry.key);
    return [
      {
        scope: MARGIN_SCOPE,
        ...(host && { of: host.lfEntry.key }),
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
          ...opener.rows(get),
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
  declareKeys(scopes, (row, { scope, of }, binding) => {
    if (row.does !== "runs") return;
    const key = binding ?? row.keys[0] ?? "";
    if (scope === MARKER_SCOPE) walk?.runKey(key);
    else if (row.command === "margin.controls")
      stepClusterMarginEntries(of === undefined ? undefined : hosts.get(of), key);
    else opener.press(row.command);
    sayRan(row, binding);
  });

  function observeMarker(marker: HTMLElement) {
    // Out of the Tab order until the rail's stop reaches it (`holdTabStop`).
    marker.tabIndex = -1;
    marker.setAttribute(KEY_SCOPE, MARKER_SCOPE);
    watchNear.observe(marker);
  }

  function unobserveMarker(marker: HTMLElement) {
    watchNear.unobserve(marker);
    nearRows.delete(marker);
    rowsChanged = true;
  }

  function noteRowsChanged() {
    rowsChanged = true;
  }

  function clearReveal() {
    revealHost(null);
  }

  // The layout runs a pass where a render changed what a seat reads: a row registered
  // for another target, or a face drawn at another size (margin-layout.js,
  // `registerMarginRow`, `faces`). The rail's tab stop reads the rows, so a render
  // that changed none, with focus still on the same row, leaves it where it stands; the
  // room moving or a row coming near the window or leaving reads it again by itself
  // (`watchRoom`, `watchNear`).
  function reconcile(hasEntries: boolean) {
    if (rowsChanged || focusedRow() !== rovedRow) {
      rowsChanged = false;
      invalidate(drawnMargin);
      scheduleRoving();
    }
    // The margin's keys have the map's existence as their capability; each row already
    // asks the narrower question of whether its press works from the current focus.
    // Repeating live geometry in the scope's `when` forced a layout per location when
    // paintKeys reflected it.
    marginKeysAvailable.set(hasEntries);
  }

  function mount() {
    watchRoom(() => scheduleRoving());
  }

  return {
    availableRows,
    visibleRows,
    focusedRow,
    observeMarker,
    unobserveMarker,
    noteRowsChanged,
    clearReveal,
    focusForNavigation,
    reconcile,
    mount,
  };
}
