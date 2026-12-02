/* This module owns the target picker and whole-page text search. Its transient hints
 * are the hint session's chips (readings/key-badges/hints.js), and its search marks and
 * count status are synchronous projections over native controller state. */
import { selectEnds } from "../../dom/native-selection.js";
import { anchoringIsReady, captured } from "../../readings/anchor-resolution.js";
import { bindings, cycledRow, hasRows } from "../../dom/keyboard/bindings.js";
import { saying } from "../../dom/keyboard/control-keys.js";
import { counted } from "../../lib/words.js";
import { searchField } from "../../dom/widget-elements.js";
import { el } from "../../lib/elements.js";
import { offerAction } from "../../lib/controls.js";
import { holdWords, keeps, keepsText } from "../../lib/keeps.js";
import { LAYOUT } from "../../lib/widget-events.js";
import { signal } from "/vendor/signals-core.js";

import {
  pageReadingVersion,
  readingHolding,
  quoteFrom,
} from "../../readings/passages.js";
import {
  passageStart,
  rangeOf,
  segmentBounds,
  segmentPieces,
  segmentsBox,
} from "../../readings/passage-geometry.js";
import { contextAround, pageMatches } from "../../readings/passage-search.js";
import { skipped } from "../../lib/shadow-tree.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { repaint } from "../../dom/repaint.js";
import { holds, union } from "../../dom/rect.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import {
  handBack,
  releaseFocus,
  closeLayer,
  openLayer,
  openerOf,
} from "../../dom/focus-layers.js";
import { focusDestination } from "../../dom/focus.js";
import {
  createHintSession,
  HINT_KEYS,
  codedHints,
} from "../../readings/key-badges/hints.js";
import { objectIds } from "../../base/ids.js";
import { keyBadgePlacement } from "../../readings/key-badges/key-badge-placement.js";
import { announce, notice } from "../../transport/notifications.js";
import {
  beginWalk,
  walkPosition,
  walkPositionLabel,
} from "../../records/walk-position.js";

import {
  ELEMENTS,
  allButCommandReference,
  pageCommand,
  pageScope,
  pageScopes,
} from "../../dom/keyboard/register.js";
import { enterPageMode, leavePageMode } from "../../dom/page-modes.js";
import { inChrome } from "../../base/ui-marks.js";
import { scrollToPassage } from "../../features/anchor-travel.js";
import {
  EMPTY_PAGE_SEARCH,
  EMPTY_SEARCH_MATCHES,
  freezeSearchMatches,
  publishPageSearch,
} from "../../state/page-search.js";
import type { Segment } from "../../readings/passages.js";
import type { AimTarget } from "../../readings/anchor-resolution.js";
import type { Signal } from "@preact/signals-core";
import type { Box } from "../../base/box.js";
import type { Command, Scope, Step } from "../../dom/keyboard/bindings.js";
import type { HintSessionOptions } from "../../readings/key-badges/hints.js";

// Hints are paint only; page search highlights paint through the CSS Custom Highlight
// Registry (`marks.css`). The floating panel seats the search's own native field and
// match controls in its main row, keeping the comment editor intact while search owns
// the field.
export const targetPickerHintLayer = el("div", "lf-ui lf-target-picker-hints");
targetPickerHintLayer.setAttribute("aria-hidden", "true");
const hintRoot = el("div", "lf-key-chips");
targetPickerHintLayer.append(hintRoot);
const SEARCH_MATCH = "lf-search-match";
const SEARCH_ACTIVE = "lf-search-active";
const SEARCH_WORDS = RUNTIME_PAINT_ATTRIBUTE.searchWords;
const pageSearchInput = searchField("lf-page-search-box", {
  name: "page-search",
  label: "Search page text",
  placeholder: "Find text…",
});
pageSearchInput.maxLength = 160;
// The box the search's count draws in, which lends the count to the panel's row
// (chrome.css).
const pageSearchCount = el("span", "lf-page-search-count");
// The box walks its own matches, as a browser's find bar does: up and down beside the
// count they move, the walk's one control for a finger and a mouse. A press leaves focus
// in the field, so a phone's keyboard stays up and the next letter still edits the query.
// Tab is their key, so they are no stop of its own.
const matchStep = (action: "previous-match" | "next-match") => {
  const control = offerAction("symbol", "lf-page-search-step", undefined, { action });
  control.tabIndex = -1;
  control.addEventListener("mousedown", (event) => event.preventDefault());
  return control;
};
const previousMatchControl = matchStep("previous-match");
const nextMatchControl = matchStep("next-match");
const pageSearchControls = [pageSearchCount, previousMatchControl, nextMatchControl];
const noMatches = "No matches";
const searching = "Searching";
// Where the user stands among the matches, as every walk says it.
const searchCount = (position: number, total: number) => `${position} of ${total}`;

// The search's count: where the user stands among the matches, on screen and to a
// listener, from whether the field holds a query, how many matches have arrived, the
// one the search stands on (-1 before it lands) and whether it is still finding more.
// While the search runs the count grows where it stands, and before it lands the slot,
// as wide as "99 of 99", shows an ellipsis. The count is busy meanwhile, so a screen
// reader says it once the search ends rather than at each slice.
export type SearchCountReading = {
  text: string;
  label: string | null;
  busy: boolean;
};
export function searchCountReading({
  query,
  total,
  active,
  finding,
}: {
  query: boolean;
  total: number;
  active: number;
  finding: boolean;
}): SearchCountReading {
  const landing = finding && active < 0;
  return {
    text: !query ? "" : landing ? "…" : searchCount(total ? active + 1 : 0, total),
    label: !query
      ? null
      : landing
        ? searching
        : total
          ? `Match ${active + 1} of ${total}${finding ? " so far" : ""}`
          : noMatches,
    busy: query && finding,
  };
}
const pageSearchStatus = el("span", "lf-page-search-status");
pageSearchStatus.setAttribute("role", "status");
pageSearchCount.append(pageSearchStatus);

function paintSearchStatus(reading: SearchCountReading) {
  keeps(pageSearchStatus, "aria-label", reading.label);
  keeps(pageSearchStatus, "aria-busy", reading.busy ? "true" : null);
  keepsText(pageSearchStatus, reading.text);
}

// Target choosing and whole-page text search. `s` opens a viewport-local map of
// the same stable addressables and visual parts Alt-click reaches, then opens Comment on the
// chosen target; `/` opens the page's text search directly or from that map. The leaf
// menu's Annotations → Select mode opens this same picker. A choice
// in Design mode keeps that mode's design intent; Draw reserves the page for ink and
// offers no picker. Area capture also claims the page until it ends. While the picker
// stands, the page is armed as it is under a held Alt (aim.js): a mouse shows the target
// under it, and a press, by finger or mouse, chooses that target without activating
// authored controls. The key and the modifier are two ways into one gesture, so a press
// means the same under either.
//
// `readings/key-badges/hints.js` owns the map itself: arming, codes, the typed prefix, the audible
// walk, the scroll freeze, and the paint. What this module declares is which members the
// map holds and where each chip sits among them. An ancestor and descendant painting the
// same visible box name one target, and the innermost remains, matching direct aim. A
// target's chip sits outside its own box, keeping controls and their labels readable.
// Shared hint seating separates those faces without moving page content, and steps
// each chip before a nest of targets out by its level in that nest, so a group's chip
// and its members' chips read as an outline (`nestOutsets`, hints.js).
// Admission and clipping stay with key-badge-placement.js.
//
// `/` opens a real search input over the whole page reading, either directly from the
// page or from the visible target hints. Tab walks repeated occurrences, as the box's
// arrows do, and Enter or a press on the active match makes a native browser Selection
// from it. Accepting a match keeps its live position after the prompt closes; n repeats
// that accepted search and N reverses it. Starting or canceling a search, or entering
// another page mode, retires that position without forgetting the accepted query.
// Escape returns to the surface that opened search:
// the page after a direct `/`, or the visible hints after `s` then `/`. The interaction keeps
// `?` available and claims the rest of the page's keyboard while it stands.

type Match = Segment[];
type PlacementReading = ReturnType<typeof keyBadgePlacement>;
type PickerTarget = AimTarget;
export type TargetPickerOptions = {
  commentOnTarget: (target: PickerTarget) => unknown;
  updateFab: () => unknown;
  readTargets: () => PickerTarget[];
  armChanged: () => unknown;
  searchInPanel: (reading: {
    input: typeof pageSearchInput;
    controls: readonly HTMLElement[];
    open: boolean;
  }) => unknown;
};
// A letter or digit, which a word runs on through.
const WORD = /[\p{L}\p{N}]/u;
// Words ended as a sentence, where they don't end in a stop or an ellipsis of their own.
const sentence = (words: string) => (/[.!?…]$/u.test(words) ? words : `${words}.`);

export function createTargetPicker({
  commentOnTarget,
  updateFab,
  readTargets,
  armChanged,
  searchInPanel,
}: TargetPickerOptions) {
  const searchQuery = () => pageSearchInput.value?.trim() ?? "";
  const canChoose = () => anchoringIsReady();

  // Mode predicates feed tracked keyboard controls and the shared panel, so mode
  // changes publish themselves even when accepting a match retains its list.
  const pickerMode = signal("closed");
  const targetPickerOpen = () => pickerMode.value !== "closed";
  const pageSearchOpen = () => pickerMode.value === "search";
  // The search's matches are a signal because the walk's rows read them for the arrows'
  // availability, which follows the signals it reads (dom/keyboard/scopes.js): a query
  // that arrives with no key, as a paste does, offers the arrows all the same.
  const matches: Signal<Match[]> = signal([]);
  let matchesIn: number | null = null; // the page reading `matches` were found in (`pageReadingVersion`)
  let matchesFor = ""; // the query they match
  let active = -1;
  // A search's matches arrive a slice at a time (readings/passage-search.js, `pageMatches`): the first
  // slice in the task the query changed in, each later one in a task of its own, so no
  // search holds the page while it reads documents the page hasn't read or checks a
  // million matches. `matches` holds what has arrived, in reading order. Its signal
  // changes as the first match arrives, and the array grows in place after. `pending`
  // finds the rest, a signal as it starts and ends: with the first match, all the arrows'
  // availability reads (`searchStands`). A step or a choice takes matches at once until
  // it can be answered as it would be with every match in (`settle`).
  const pending: Signal<Iterator<Match | null> | null> = signal(null);
  // Whether a step or a choice has a search to answer it: one with matches in, or one
  // still finding them, which `settle` finishes. A change to the page starts the search
  // again with none in (`restart`), so the matches alone don't say.
  const searchStands = () => matches.value.length > 0 || pending.value !== null;
  // Where the search lands once it can tell: the match the search stood on before the
  // page changed, found again, else the match at its index; for a new query, the first
  // match at or below the top of the window, else the first. `show` brings it into view.
  let landing: { was: Match | null; index: number; show: boolean } | null = null;
  // How long a slice searches before the page may draw.
  const SLICE_MS = 8;
  let searchReturnsToHints = false;
  let repeatedSearch: { query: string; index: number } | null = null;
  const matchNodeId = objectIds();

  // Each target's chip keeps its seat from one paint to the next by an opaque number for
  // the target's element.
  const hintRenderKey = objectIds();
  // Search highlights paint every found match in `lf-search-match` (priority 4) and the
  // active match above it in `lf-search-active` (priority 5), incrementally as slices
  // arrive so stepping through matches or streaming a large document never rebuilds the
  // whole set. `searchRun` moves each time `matches` starts fresh or clears.
  let searchRun = 0;
  let paintedRun = -1;
  let paintedCount = 0;
  let paintedMatch: Highlight | null = null;
  let paintedActive: Match | null = null;
  const heldSearchWords = holdWords(SEARCH_WORDS);
  let refreshScheduled = false;
  let publishedRun = -1;
  let publishedRanges: StaticRange[] = [];
  let publishedSnapshot: readonly StaticRange[] = EMPTY_SEARCH_MATCHES;

  // One reading of the room the user has, shared by every member of a pass: the clips
  // over their common ancestors are walked once, and admission, exposure, and paint read
  // the same boxes.
  const room = keyBadgePlacement;
  // Chromium retains geometry for descendants suppressed by a closed disclosure. Ask
  // visibility before geometry so those descendants cost no box reads. A display: contents
  // addressable has no box of its own and stays eligible through a visible child.
  const hintElement = (target: PickerTarget) => target.controlElement ?? target.element;
  const targetBounds = (target: PickerTarget, reading: PlacementReading) =>
    union(
      (target.controlFaces ?? [hintElement(target)])
        .map((face) => ({ face, rect: reading.visibleBounds(face) }))
        .flatMap(({ face, rect }) =>
          rect && reading.exposes(face, rect) ? [rect] : [],
        ),
    );
  const targetShown = (target: PickerTarget) => {
    const element = hintElement(target);
    return visibleTargetParts(element).length > 0;
  };

  // The first part of a match's lines the user can see, each piece clipped by what
  // clips its own block.
  function firstShown(segments: Match, reading: PlacementReading) {
    for (const { segment, block, lines } of segmentPieces(segments)) {
      const holder = segment.node.parentElement;
      if (!block || (holder && skipped(holder))) continue;
      const clip = reading.clipOver(block);
      const part =
        clip &&
        lines
          .map((box) => reading.clearPart(box, clip, block))
          .find((shown) => reading.exposes(null, shown));
      if (part) return part;
    }
    return null;
  }

  const sameVisibleBox = (a: Box, b: Box) =>
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.right - b.right) < 0.5 &&
    Math.abs(a.bottom - b.bottom) < 0.5;

  function visibleTargets() {
    const reading = room();
    const targets = readTargets()
      .filter((target) => !inChrome(hintElement(target)))
      .filter(targetShown)
      .map((target) => ({
        ...target,
        rect: targetBounds(target, reading),
      }))
      .filter(
        (
          target,
        ): target is PickerTarget & {
          rect: NonNullable<ReturnType<typeof targetBounds>>;
        } => target.rect !== null,
      )
      .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    // Direct aiming chooses the innermost stable addressable under the pointer. When an
    // ancestor and descendant paint the same visible box, naming both would offer two
    // keys for that one choice. Keep distinct nested extents and unrelated overlaps.
    const unique = targets.filter(
      (outer) =>
        !targets.some(
          (inner) =>
            inner !== outer &&
            hintElement(outer) !== hintElement(inner) &&
            hintElement(outer).contains(hintElement(inner)) &&
            sameVisibleBox(outer.rect, inner.rect),
        ),
    );
    return codedHints(unique);
  }

  // A direct slash opens the shared mode in page search, without a target map: search
  // covers the whole document, and reading a viewport-local map it would then hide is
  // work for nobody. It opens straight into search, so the panel is handed the one mode
  // it shows: handed the hints and then search in one task, it would draw the press the
  // hints' field offers and take it away again.
  // The picker's opener is the control the user was on as it opened (dom/focus-layers.js,
  // `openLayer`); a close that restores hands them back to it as it closes.
  // The picker stands after the modes it replaces exit and before the page yields to it
  // (`enterPageMode`, `stand`). A panel view the yield puts away is drawn away in a paint
  // that already shows the picker's stance, rather than in one that draws the row
  // without it for the picker's own paint to put back; and the picker's paint reads the
  // aim with Draw mode already gone, rather than painting Draw mode's crosshair for its
  // exit to take off again.
  function setTargetPicker(
    on: boolean,
    restore: boolean = false,
    mode: "hints" | "search" = "hints",
  ) {
    if (on && (!anchoringIsReady() || (mode === "hints" && !canChoose()))) return;
    if (on) {
      openLayer(pageSearchInput);
      enterPageMode("target-picker", () => closeTargetPicker(), {
        nestIn: "design",
        keepsView: mode === "search",
        stand: () => paintTargetPicker(on, mode),
      });
      return;
    }
    leavePageMode("target-picker");
    // An opener of nowhere hands back nothing, and `handBack` lets the user go.
    const landing = restore && targetPickerOpen();
    const opener = openerOf(pageSearchInput);
    closeLayer(() => paintTargetPicker(on, mode), landing && (() => handBack(opener)));
  }
  function paintTargetPicker(on: boolean, mode: "hints" | "search") {
    if (on) clearMatches();
    searchReturnsToHints = false;
    pageSearchInput.value = "";
    if (on && mode === "search") {
      hints.disarm();
      setPageSearch(true);
      return;
    }
    pickerMode.value = on ? "hints" : "closed";
    presentSearchField();
    if (on) {
      hints.arm((found) =>
        announce(
          () =>
            `${found.length ? `Choose a target — press an element; ${counted(found.length, "visible target")}.` : "There is no visible target to choose."} ${choosingKeys()}`,
        ),
      );
    } else {
      clearSearchPaint();
      publishSearch();
      hints.disarm();
    }
    armChanged();
    repaint();
  }

  function presentSearchField() {
    searchInPanel({
      input: pageSearchInput,
      controls: pageSearchControls,
      open: pageSearchOpen(),
    });
  }
  function clearMatches() {
    searchRun++;
    matches.value = [];
    matchesIn = null;
    matchesFor = "";
    active = -1;
    pending.value = null;
    landing = null;
  }
  // Whether a step from match `at` goes back past the first while the search runs.
  const stillFinding = (at: number, direction: Step) =>
    pending.value !== null && direction < 0 && at === 0;
  function setPageSearch(on: boolean) {
    pickerMode.value = on ? "search" : "hints";
    presentSearchField();
    if (on) {
      focusDestination(pageSearchInput, "move");
      presentSearchStatus();
      publishSearch();
      announce("Search the page.");
    } else {
      pageSearchInput.value = "";
      clearMatches();
      clearSearchPaint();
      publishSearch();
      releaseFocus();
      // Search may have travelled to a match, so the map the user comes back to is read
      // again rather than being the one search covered.
      hints.invalidate();
      announce(() => `Choose a target — press an element. ${choosingKeys()}`);
    }
    armChanged();
    repaint();
  }

  function openPageSearch() {
    const fromHints = targetPickerOpen();
    if (fromHints) setPageSearch(true);
    else setTargetPicker(true, false, "search");
    searchReturnsToHints = fromHints;
  }

  function matchRect(segments: Match, reading: PlacementReading = room()) {
    return firstShown(segments, reading);
  }

  function presentSearchStatus() {
    paintSearchStatus(
      searchCountReading({
        query: searchQuery() !== "",
        total: matches.value.length,
        active,
        finding: pending.value !== null,
      }),
    );
  }

  function sameMatch(left: Match, right: Match) {
    return (
      left.length === right.length &&
      left.every(
        (segment, index) =>
          segment.node === right[index]?.node &&
          segment.start === right[index].start &&
          segment.end === right[index].end,
      )
    );
  }

  function matchIdentity(query: string, segments: Match) {
    const parts = segments.map(
      ({ node, start, end }) => `${matchNodeId(node)}:${start}:${end}`,
    );
    return `${query}\u0000${parts.join(",")}`;
  }

  function matchIsRangeable(segments: Match) {
    return (
      segments.length > 0 &&
      segments.every(
        ({ node, start, end }) =>
          node.isConnected && start >= 0 && start <= end && end <= node.length,
      )
    );
  }

  function selectionIs(segments: Match) {
    const selection = getSelection();
    if (
      !selection ||
      selection.rangeCount !== 1 ||
      selection.isCollapsed ||
      !matchIsRangeable(segments)
    )
      return false;
    const selected = selection.getRangeAt(0);
    const match = rangeOf(segments);
    return (
      selected.startContainer === match.startContainer &&
      selected.startOffset === match.startOffset &&
      selected.endContainer === match.endContainer &&
      selected.endOffset === match.endOffset
    );
  }

  function matchWalkPosition(query: string) {
    const selected = matches.value[active];
    if (!query || !selected || !matchIsRangeable(selected)) return null;
    // An open search owns its highlighted match. An accepted search owns a native
    // selection instead; leaving that selection retires both its readout and refresh.
    if (!pageSearchOpen() && !selectionIs(selected)) return null;
    return {
      target: matchIdentity(query, selected),
      position: active + 1,
      total: matches.value.length,
      qualifier: "",
    };
  }

  // Starts a search for `query`, landing as `to` says, or nowhere without it, and takes
  // its first slice.
  function find(
    query: string,
    to: { was: Match | null; index: number; show: boolean } | null,
  ): void {
    searchRun++;
    matchesIn = pageReadingVersion();
    matchesFor = query;
    pending.value = query ? pageMatches(query) : null;
    landing = query ? to : null;
    matches.value = [];
    active = -1;
    findMore(true);
  }

  // The search again, standing where it stood, after the page changed under it.
  function restart() {
    find(
      matchesFor,
      landing ?? {
        was: matches.value[active] ?? null,
        index: Math.max(active, 0),
        show: false,
      },
    );
  }

  // One slice of the standing search, and the next asked for while it stands. The count
  // is drawn each slice, and the page repaints on the first slice, when matches arrive,
  // when the search lands and when it ends.
  function findMore(first: boolean = false): void {
    const search = pending.value;
    if (search && pageReadingVersion() !== matchesIn) {
      // A search the field no longer shows, as after Enter, stops where the page
      // changed; `n` searches again (`repeatSearch`).
      if (!pageSearchOpen()) {
        pending.value = null;
        return;
      }
      return restart();
    }
    const before = matches.value.length;
    const landed = search !== null && take(() => false, performance.now() + SLICE_MS);
    presentSearchStatus();
    publishSearch();
    if (landed || !pending.value || first || matches.value.length > before) repaint();
    if (pending.value) setTimeout(() => pending.value === search && findMore());
  }

  // Takes the standing search's matches until `enough` holds of them or the clock passes
  // `until`, landing it as soon as a match tells where; whether it landed.
  function take(enough: (found: Match[]) => boolean, until: number) {
    const search = pending.value as Iterator<Match | null>;
    const found = matches.value;
    const from = found.length;
    for (let next = search.next(); ; next = search.next()) {
      if (next.done) {
        pending.value = null;
        break;
      }
      if (next.value) {
        found.push(next.value);
        if (active < 0 && landing && landsOn(next.value, landing.was))
          active = found.length - 1;
      }
      if (enough(found) || performance.now() >= until) break;
    }
    if (found.length && !from) matches.value = [...found];
    if (!landing) return false;
    if (active < 0 && !pending.value && found.length)
      active = landing.was ? Math.min(landing.index, found.length - 1) : 0;
    if (active < 0 && pending.value) return false;
    const { show } = landing;
    landing = null;
    if (repeatedSearch && !pageSearchOpen() && active >= 0)
      repeatedSearch.index = active;
    if (show) showMatch();
    return true;
  }
  // Whether the search lands on `match`: the match it stood on, found again, or for a
  // new query the first at or below the top of the window.
  const landsOn = (match: Match, was: Match | null) =>
    was ? sameMatch(match, was) : segmentsBox(match).bottom > 0;

  // Takes matches at once until a step or a choice can be answered as it would be with
  // every match in: the search has landed, where it lands, and `more` holds of what has
  // arrived, or it has ended. The page changing under the search starts it again, so a
  // step after a match revealed a closed tab waits for the match it stood on. A step
  // back past the first match is the one step whose match comes last, so while the
  // search runs it stays put (`stillFinding`) rather than wait for all of it.
  function settle(more: (found: Match[]) => boolean = () => true) {
    if (pending.value && pageReadingVersion() !== matchesIn) restart();
    else refreshMatches();
    const enough = (found: Match[]) => (active >= 0 || !landing) && more(found);
    if (!pending.value || enough(matches.value)) return;
    take(enough, Infinity);
  }

  // A match is a run of one reading's segments, placed in the reading it came from. A
  // change to the page's words, such as a revision landing while the search stands open,
  // makes a new reading with no position for the old nodes. So each reader of the open
  // search finds the matches again first, keeping the active one where it still stands.
  // Once the field has closed, only `n` searches again (`repeatSearch`), so a page an
  // agent keeps revising runs no search the user has finished with.
  function refreshMatches() {
    const query = searchQuery();
    if (!pageSearchOpen() || !query || pageReadingVersion() === matchesIn) return false;
    const current = matches.value[active] ?? null;
    find(query, { was: current, index: Math.max(active, 0), show: false });
    return true;
  }

  function scheduleSearchRefresh() {
    if (refreshScheduled) return;
    refreshScheduled = true;
    setTimeout(() => {
      refreshScheduled = false;
      if (pageSearchOpen() && !pending.value && pageReadingVersion() !== matchesIn)
        refreshMatches();
    });
  }

  // Layout invalidation refreshes an active search walk's reading when the page changed
  // under it. The read handed to the shared walk remains a cheap cached lookup.
  function refreshMatchWalk() {
    if (walkPosition()?.kind !== "page-search") return;
    if (refreshMatches() && pageSearchOpen()) presentSearchStatus();
    repaint();
  }

  function search() {
    find(searchQuery(), { was: null, index: 0, show: true });
  }

  // A match out of sight is brought into it where its words start (features/anchor-travel.js,
  // `scrollToPassage`).
  function showMatch() {
    const segments = matches.value[active];
    if (!segments || matchRect(passageStart(segments))) return;
    scrollToPassage(segments, "instant");
  }

  function moveMatch(direction: Step) {
    settle((found) => direction < 0 || active + 1 < found.length);
    const found = matches.value;
    if (!hasRows(found)) {
      presentSearchStatus();
      publishSearch();
      return;
    }
    if (stillFinding(active, direction)) {
      presentSearchStatus();
      publishSearch();
      return notice(searching);
    }
    const selected = cycledRow(found, found[active], direction);
    active = found.indexOf(selected);
    presentSearchStatus();
    publishSearch();
    showMatch();
    const query = searchQuery();
    const said =
      beginWalk("page-search", "Match", () => matchWalkPosition(query)) ?? matchPlace();
    announce(`${said}: ${sentence(matchDescription(selected))}`);
    repaint();
  }

  // The match in the words around it. A match inside a word, as "the" in "rather",
  // joins its neighbours with no space put between, so it reads back as the word; one
  // at a text node's edge is parted by a space, as words in separate nodes most often
  // are.
  function matchDescription(segments: Match) {
    const { before, after } = contextAround(
      readingHolding(segments[0]?.node ?? document.body),
      segments,
    );
    const first = segments[0];
    const last = segments.at(-1);
    const inWord = (a: string | undefined, b: string | undefined) =>
      Boolean(a && b && WORD.test(a) && WORD.test(b));
    const joinsBefore =
      first && inWord(first.node.data[first.start - 1], first.node.data[first.start]);
    const joinsAfter =
      last && inWord(last.node.data[last.end - 1], last.node.data[last.end]);
    const phrase = quoteFrom(segments);
    return `${before ? `…${before}${joinsBefore ? "" : " "}` : ""}${phrase}${after ? `${joinsAfter ? "" : " "}${after}…` : ""}`;
  }

  function chooseTarget(candidate: PickerTarget) {
    const target = captured(candidate);
    closeTargetPicker();
    releaseFocus();
    commentOnTarget(target);
    announce(`Chosen ${target.label}.`);
  }

  function chooseMatch() {
    settle();
    const segments = matches.value[active];
    if (!segments) return;
    repeatedSearch = { query: searchQuery(), index: active };
    // Closing the prompt transfers the match to a native selection. Its position stays
    // live until that selection is left, just as a subsequent n/N landing does.
    setTargetPicker(false);
    const said = landOnMatch(segments, repeatedSearch.query);
    const match = `${said}: ${sentence(matchDescription(segments))} Selected.`;
    announce(() => `${match} ${saying([REPEAT_PAGE_SEARCH, ...commentRows()])}`);
  }

  function landOnMatch(segments: Match, query: string) {
    releaseFocus();
    const first = segments[0];
    const last = segments.at(-1);
    if (first && last) selectEnds([first.node, first.start], [last.node, last.end]);
    updateFab();
    return (
      beginWalk("page-search", "Match", () => matchWalkPosition(query)) ?? matchPlace()
    );
  }
  // The active match's place, for a listener where the walk can't place the match it
  // landed on, as where the selection that should hold it holds other words.
  const matchPlace = () => walkPositionLabel("Match", active + 1, matches.value.length);

  function repeatSearch(direction: Step) {
    const repetition = repeatedSearch;
    if (!repetition) return;
    const { index } = repetition;
    // It steps from where it stood, so the search it starts again lands nowhere.
    if (matchesFor !== repetition.query || pageReadingVersion() !== matchesIn)
      find(repetition.query, null);
    settle((found) => found.length > index + (direction > 0 ? 1 : 0));
    const found = matches.value;
    if (!hasRows(found)) {
      repeatedSearch = null;
      active = -1;
      notice(`No matches left for “${repetition.query}”`);
      return repaint();
    }
    const from = Math.min(index, found.length - 1);
    if (stillFinding(from, direction)) return notice(searching);
    const selected = cycledRow(found, found[from], direction);
    active = found.indexOf(selected);
    repetition.index = active;
    showMatch();
    const said = landOnMatch(selected, repetition.query);
    announce(`${said}: ${sentence(matchDescription(selected))}`);
  }

  function back() {
    if (pageSearchOpen()) {
      if (searchReturnsToHints) return setPageSearch(false);
      closeTargetPicker(true);
      announce("Page search closed.");
      return;
    }
    closeTargetPicker(true);
    announce("Target picker closed.");
  }

  // The picker's hints stand in `hintRoot`; page search hides them while open.
  const hintOptions: HintSessionOptions<ReturnType<typeof visibleTargets>[number]> = {
    layer: hintRoot,
    read: visibleTargets,
    identity: hintElement,
    layout: (candidates) =>
      candidates.map((target) => {
        const { rect } = target;
        return {
          candidate: target,
          face: {
            key: hintRenderKey(hintElement(target)),
            className: "lf-target-picker-hint",
            inside: rect.top < 0,
          },
          target: rect,
          placement: target.controlElement ? "above" : "before",
          // A control's key tries just above its upper-left corner, then before it;
          // an owner's tries before it, then above; failing both, it stands on the
          // corner `left` and `top` name (readings/key-badges/hints.js, `seatHints`).
          left: rect.left,
          top: Math.max(0, rect.top),
        };
      }),
    take: chooseTarget,
    words: {
      describe: (target) => captured(target).label,
      all: "All target hints.",
    },
  };
  const hints = createHintSession(hintOptions);

  function matchRange(segments: Match): StaticRange {
    const first = segments[0]!;
    const last = segments.at(-1)!;
    const [startContainer, startOffset] = segmentBounds(first);
    const [, , endContainer, endOffset] = segmentBounds(last);
    return new StaticRange({ startContainer, startOffset, endContainer, endOffset });
  }

  function publishSearch() {
    if (!pageSearchOpen()) {
      publishedRun = -1;
      publishedRanges = [];
      publishedSnapshot = EMPTY_SEARCH_MATCHES;
      publishPageSearch(EMPTY_PAGE_SEARCH);
      return;
    }
    const found = matches.value;
    if (publishedRun !== searchRun || found.length < publishedRanges.length) {
      publishedRun = searchRun;
      publishedRanges = [];
      publishedSnapshot = EMPTY_SEARCH_MATCHES;
    }
    if (found.length > publishedRanges.length) {
      for (let i = publishedRanges.length; i < found.length; i++) {
        const segments = found[i];
        if (segments?.length) publishedRanges.push(matchRange(segments));
      }
      publishedSnapshot = freezeSearchMatches(publishedRanges);
    }
    publishPageSearch({
      open: true,
      query: matchesFor,
      finding: pending.value !== null,
      active,
      matches: publishedSnapshot,
    });
  }

  function matchRanges(segments: Match): StaticRange[] {
    const ranges: StaticRange[] = [];
    for (const segment of segments) {
      if (segment.end <= segment.start) continue;
      const [startContainer, startOffset, endContainer, endOffset] =
        segmentBounds(segment);
      ranges.push(
        new StaticRange({ startContainer, startOffset, endContainer, endOffset }),
      );
    }
    return ranges;
  }

  function clearSearchPaint() {
    if (paintedMatch) CSS.highlights.delete(SEARCH_MATCH);
    if (paintedActive) CSS.highlights.delete(SEARCH_ACTIVE);
    heldSearchWords.clear();
    paintedMatch = null;
    paintedActive = null;
    paintedRun = -1;
    paintedCount = 0;
  }

  // StaticRanges avoid live DOM mutation overhead across thousands of matches, and
  // `heldSearchWords.replace` keeps `SEARCH_WORDS` on elements that still match across
  // edits without remove-and-readd churn. A page mutation under an open search schedules
  // a fresh pass outside the render frame so `searchableWords()` reads styles outside
  // paint.
  function paintSearchMatches() {
    if (matchesFor && !pending.value && pageReadingVersion() !== matchesIn) {
      scheduleSearchRefresh();
      return;
    }
    const found = matches.value;
    if (!found.length) return clearSearchPaint();
    const reset = paintedRun !== searchRun || found.length < paintedCount;
    const addNew = () => {
      for (let i = paintedCount; i < found.length; i++) {
        const segments = found[i];
        if (!segments || !matchIsRangeable(segments)) continue;
        const ranges = matchRanges(segments);
        heldSearchWords.add(ranges);
        for (const range of ranges) paintedMatch?.add(range);
      }
      paintedCount = found.length;
    };
    if (reset) {
      paintedMatch = Object.assign(new Highlight(), { priority: 4 });
      paintedCount = 0;
      paintedRun = searchRun;
      CSS.highlights.set(SEARCH_MATCH, paintedMatch);
      heldSearchWords.replace(addNew);
    } else {
      addNew();
    }
    const current = found[active] ?? null;
    if (current !== paintedActive || reset) {
      paintedActive = current;
      if (current && matchIsRangeable(current)) {
        CSS.highlights.set(
          SEARCH_ACTIVE,
          Object.assign(new Highlight(...matchRanges(current)), { priority: 5 }),
        );
      } else {
        CSS.highlights.delete(SEARCH_ACTIVE);
      }
    }
  }

  function paintTargetPickerHints() {
    if (pageSearchOpen()) return paintSearchMatches();
    clearSearchPaint();
    hints.paint();
  }

  const PAGE_SEARCH: Command = {
    id: "page.search.open",
    // A finger can select words it can see, but not find them elsewhere on a long page.
    touch: "Search page",
    menu: "navigate",
    keys: ["/"],
    title: "search page",
    when: () => anchoringIsReady() && !pageSearchOpen(),
    run: openPageSearch,
  };

  const REPEAT_PAGE_SEARCH: Command = {
    id: "page.search.repeat",
    touch: false,
    keys: ["n", "Shift+n"],
    routes: [
      {
        id: "page.search.next",
        binding: "n",
        title: "Go to the next match for the last page search",
      },
      {
        id: "page.search.previous",
        binding: "Shift+n",
        title: "Go to the previous match for the last page search",
      },
    ],
    // Its two keys' directions in the order they are said, as `top / bottom` is.
    title: "next / previous match",
    repeat: true,
    travels: true,
    // With no search to repeat, the press says so, as every walk with nothing to step
    // through does (dom/keyboard/AGENTS.md, "Page grammar").
    runKey: (binding) =>
      repeatedSearch
        ? repeatSearch(binding === "n" ? 1 : -1)
        : notice("No search to repeat"),
  };

  // Escape takes back a typed hint letter, one at a time, before it closes the picker,
  // as a step of its own (`TARGETING_LETTER`), so the way out's words, key and press
  // always end what they name.
  const lettersTyped = () => !pageSearchOpen() && Boolean(hints.prefix());
  const TARGETING_LETTER: Command = {
    id: "targeting.letter.back",
    keys: ["Escape"],
    title: "back one letter",
    touch: false,
    when: lettersTyped,
    run: () => hints.backOneLetter(),
  };
  const TARGETING_BACK: Command = {
    id: "targeting.back",
    keys: () => (lettersTyped() ? [] : ["Escape"]),
    title: () =>
      pageSearchOpen()
        ? searchReturnsToHints
          ? "back to hints"
          : "close search"
        : "close picker",
    // The way out of both stances, which the panel offers (dom/keyboard/AGENTS.md, "Touch
    // routes"). Its press closes the picker, typed letters and all.
    exit: true,
    run: back,
  };

  const targetingClaims = (binding: string) =>
    allButCommandReference(binding) && !bindings(PAGE_SEARCH).includes(binding);

  const TARGET_HINT_TYPE: Command = {
    id: "target.picker.hint.type",
    touch: false,
    keys: HINT_KEYS,
    label: "a–z",
    title: "type hint",
    travels: true,
    when: hints.offered,
    runKey: hints.type,
  };

  const TARGET_PICKER_SCOPE: Scope = {
    title: "In the target picker",
    says: "Select",
    escape: "inner",
    at: () => pickerMode.value === "hints",
    // The page owns search, even when target hints are standing over it. Exempt the
    // binding read from that row so one declaration drives both entry routes and every
    // keyboard projection.
    claims: targetingClaims,
    rows: [
      TARGET_HINT_TYPE,
      ...hints.walkRows({
        id: "target.picker.hint",
        choose: {
          title: "choose target",
        },
      }),
      TARGETING_LETTER,
      TARGETING_BACK,
    ],
  };

  // What Select mode says beside its words as it stands up: its own keys and search's,
  // which the page still answers over the hints, read off their rows (`saying`).
  const choosingKeys = () => saying([...TARGET_PICKER_SCOPE.rows, PAGE_SEARCH]);
  // The page's `c`, declared where commenting is (surface.js), which a chosen match is
  // selected for.
  const commentRows = () =>
    pageScopes().flatMap((scope) =>
      scope === ELEMENTS ? [] : scope.rows.filter((row) => row.id === "comment.create"),
    );

  const PAGE_SEARCH_SCOPE: Scope = {
    title: "In page search",
    escape: "inner",
    at: () => pageSearchOpen(),
    claims: targetingClaims,
    rows: [
      {
        id: "page.search.match.select",
        keys: ["Enter"],
        title: "select match",
        travels: true,
        // A finger presses the marked match itself (`pressMatch`).
        touch: false,
        when: searchStands,
        run: chooseMatch,
      },
      {
        id: "page.search.match.walk",
        keys: ["Tab", "Shift+Tab"],
        touch: false,
        routes: [
          {
            id: "page.search.match.previous",
            binding: "Shift+Tab",
            title: "Go to the previous search match",
            control: previousMatchControl,
          },
          {
            id: "page.search.match.next",
            binding: "Tab",
            title: "Go to the next search match",
            control: nextMatchControl,
          },
        ],
        title: "matches",
        repeat: true,
        travels: true,
        when: searchStands,
        runKey: (binding) => moveMatch(binding === "Tab" ? 1 : -1),
      },
      TARGETING_BACK,
    ],
  };

  const openTargetPicker = () => setTargetPicker(true);
  const closeTargetPicker = (restore = false) => {
    clearMatches();
    setTargetPicker(false, restore);
  };

  // A press on the marked match selects it, as Enter does: the match is what the user is
  // looking at, and a phone's keyboard may offer no Enter. The press's mouse events are
  // the match's alone, claimed at its mousedown and taken at capture to its click: the
  // browser starts no selection from it, the page's selection gesture (surface.js) does
  // not snap it on mouseup, and no link the words stand in is followed. Its pointer
  // events pass, so whatever reads input still hears the press. A press lands on the
  // match only through the block holding its words, so a control painted over them
  // keeps its own.
  let pressOnMatch = false;
  function onMarkedMatch(ev: MouseEvent) {
    if (!pageSearchOpen() || ev.button !== 0) return false;
    refreshMatches();
    const segments = matches.value[active];
    if (!segments) return false;
    const path = ev.composedPath();
    const { clientX: x, clientY: y } = ev;
    return segmentPieces(segments).some(
      ({ block, lines }) =>
        block && path.includes(block) && lines.some((rect) => holds(rect, x, y)),
    );
  }
  function pressMatch(ev: MouseEvent) {
    if (ev.type === "mousedown") pressOnMatch = onMarkedMatch(ev);
    if (!pressOnMatch) return;
    if (ev.type !== "mouseup") ev.preventDefault();
    ev.stopPropagation();
    if (ev.type !== "click") return;
    pressOnMatch = false;
    chooseMatch();
  }

  function mount() {
    paintSearchStatus(
      searchCountReading({ query: false, total: 0, active: -1, finding: false }),
    );
    // Connect the native input at startup, hidden in the panel, so its first shadow
    // render is ready before a search gesture asks for focus (including on a phone).
    presentSearchField();
    pageSearchInput.addEventListener("input", search);
    const mouseEvents: readonly ("mousedown" | "mouseup" | "click")[] = [
      "mousedown",
      "mouseup",
      "click",
    ];
    for (const type of mouseEvents) document.addEventListener(type, pressMatch, true);
    hints.mount();
    document.addEventListener(LAYOUT, refreshMatchWalk);
  }
  pageScope("page search", PAGE_SEARCH_SCOPE);
  pageScope("target picker", TARGET_PICKER_SCOPE);
  // The page itself is already a Comment target; `s` plus a hint names a more particular
  // one. Either route opens Comment, while reactions wait for a target. The leaf menu's
  // Annotations lists it for every pointer. The user chose this over
  // listing it only where no keyboard is there to press `s`: a mouse user who never
  // learns `s` has no visible way to comment on a whole widget or picture, since
  // selecting words picks neither. They set aside a row at the menu's top level for
  // Annotations. It is named Select mode beside Draw and Design mode, as the
  // user chose over Comment on an element.
  pageCommand({
    id: "target.picker.open",
    keys: ["s"],
    description: () =>
      bindings(TARGET_HINT_TYPE).length
        ? "Choose an element by pressing it or typing its hint, then comment"
        : "Choose an element by pressing it or browsing targets with Tab and Enter, then comment",
    title: "select mode",
    touch: "Select mode",
    menu: "annotate",
    when: canChoose,
    run: openTargetPicker,
  });
  pageCommand(PAGE_SEARCH);
  pageCommand(REPEAT_PAGE_SEARCH);

  return {
    visibleTargets,
    chooseTarget,
    // The map, not the mode: a direct slash opens the mode for search alone.
    choosing: () => hints.armed() && !pageSearchOpen(),
    paintTargetPickerHints,
    targetPickerOpen,
    closeTargetPicker,
    mount,
  };
}
