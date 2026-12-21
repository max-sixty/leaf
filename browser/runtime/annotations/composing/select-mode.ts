/* This module owns Select mode and whole-page text search. Its transient hints
 * are the hint session's chips (readings/key-badges/hints.js). The search's state is
 * its list of matches, the match it stands on and whether it stands open: its marks
 * follow that state (`searchMarks`), and so does its walk's place, and widgets read it
 * as the search's reading (`PageSearch`, in the shape state/page-search.js gives it). */
import { selectEnds, selectionAtom } from "../../dom/native-selection.js";
import { anchoringIsReady, captured } from "../../readings/anchor-resolution.js";
import {
  bindingEnabledFor,
  quickShortcutsAtom,
  spell,
} from "../../dom/keyboard/bindings.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { sayKeys } from "../../dom/keyboard/shown-keys.js";
import type { KeyAddress, KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import {
  Atom,
  AtomRegistry,
  Command,
  Context,
  Effect,
  Equal,
  Html,
  Layer,
  ListNavigation,
  PubSub,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents } from "../../lib/effect-helpers.js";
import { counted } from "../../lib/words.js";
import { holdWords } from "../../lib/keeps.js";
import { LAYOUT } from "../../lib/widget-events.js";
import {
  type AtomRead,
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
} from "../../base/state-atom.js";
import {
  PageWalk,
  pageText,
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
import {
  isNativeLayer,
  renderedParent,
  renderedUnder,
  skipped,
} from "../../lib/shadow-tree.js";
import { closeNativeLayer } from "../../dom/layer-stack.js";
import { hearScrollsAround } from "../../dom/arrivals.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { holds, union } from "../../lib/rect.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { releaseFocus, openLayer, openerOf } from "../../dom/focus-layers.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { leaveCommand, type Leaving } from "../../records/dialog-opening.js";
import { sameFields } from "../../base/snapshot.js";
import {
  createHintSession,
  HINT_KEYS,
  codedHints,
  hintChips,
  hintState,
  hintWalkRows,
} from "../../readings/key-badges/hints.js";
import { objectIds } from "../../base/ids.js";
import { keyBadgePlacement } from "../../readings/key-badges/key-badge-placement.js";
import { getService } from "../../base/document-context.js";
import {
  Notifications,
  type FieldPress,
  type NotificationsService,
} from "../../transport/notifications.js";
import {
  beginWalk,
  CLICKABLE_PIPS_AT_MOST,
  walkPosition,
  walkPositionLabel,
  type StopMark,
} from "../../records/walk-position.js";
import { enterPageMode, leavePageMode, pageModeStands } from "../../dom/page-modes.js";
import { inChrome } from "../../base/ui-marks.js";
import { scrollToPassage } from "../../features/anchor-travel.js";
import {
  EMPTY_PAGE_SEARCH,
  EMPTY_SEARCH_MATCHES,
  freezeSearchMatches,
  type PageSearchState,
} from "../../state/page-search.js";
import type { PageReading, Segment } from "../../readings/passages.js";
import type { AimTarget } from "../../readings/anchor-resolution.js";
import type { Box } from "../../base/box.js";
import type { Step } from "../../dom/keyboard/bindings.js";
import type {
  HintMeasure,
  HintSessionOptions,
} from "../../readings/key-badges/hints.js";

// Hints are paint only; page search highlights paint through the CSS Custom Highlight
// Registry (`marks.css`). The floating panel draws the field and match controls in its main row.
const SEARCH_MATCH = "lf-search-match";
const SEARCH_ACTIVE = "lf-search-active";
const SEARCH_WORDS = RUNTIME_PAINT_ATTRIBUTE.searchWords;
const NEXT_MATCH = Object.freeze({
  action: "next-match",
  command: "page.search.next",
});
// Target choosing and whole-page text search. `s` opens a viewport-local map of
// the same stable addressables and visual parts Alt-click reaches, then opens Comment on the
// chosen target; `/` opens the page's text search directly or from that map. The Leaf icon
// menu's Annotations → Select mode opens this same picker. A choice
// in Design mode keeps that mode's design intent; Draw reserves the page for ink and
// offers no picker. Capture area also claims the page until it ends. While the picker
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
type SelectModeOptions = {
  commentOnTarget: (target: PickerTarget) => unknown;
  updateBox: () => unknown;
  readTargets: () => PickerTarget[];
  armChanged: () => unknown;
};
// A letter or digit, which a word runs on through.
const WORD = /[\p{L}\p{N}]/u;
// Words ended as a sentence, where they don't end in a stop or an ellipsis of their own.
const sentence = (words: string) => (/[.!?…]$/u.test(words) ? words : `${words}.`);

// Whether Select mode stands, which the page's modes say (dom/page-modes.js), and what it
// shows while it stands: its hints, or its search; and, once its way out has closed it,
// where that hands the user back to the control they stood on as it opened, else onto
// the page (records/dialog-opening.js, `Leaving`), which every showing clears. Mode
// predicates feed tracked keyboard controls, the shared panel and Design mode's legend,
// so mode changes publish themselves even when accepting a match retains its list.
const selectModeOpen = (get: AtomRead) => pageModeStands(get, "select-mode");
const pickerMode = createStateAtom<{
  readonly shows: "hints" | "search";
  readonly leaving: Leaving | null;
}>({ shows: "hints", leaving: null }, { equals: sameFields });
const pickerShows = (get: AtomRead) =>
  selectModeOpen(get) ? get(pickerMode.atom).shows : null;
// Whether the picker's map stands: a direct slash opens the mode for search alone, and
// the map stands while the mode shows the hints. The aim reads it to arm the page and
// hand the map a press (aim.js).
export const choosingTarget = (get: AtomRead) => pickerShows(get) === "hints";
// A member of the picker's map: a target, the box it shows, and its code.
type PickerCandidate = PickerTarget & {
  code: string;
  rect: Box & { width: number; height: number };
};
// The map the picker's keys and chips read (readings/key-badges/hints.js, `hintState`).
const pickerHints = hintState<PickerCandidate>({
  id: "select.mode.hint",
  choose: { title: "choose target" },
});
/** The measuring of the picker's map's scene, which the picker's session does
 *  (`createSelectMode`) and the application provides (`pickerLayer`). */
class PickerMeasure extends Context.Service<PickerMeasure, HintMeasure>()(
  "leaf/PickerMeasure",
) {}
/** The picker's chips, which the chrome draws (document-root.js), and none while page
 *  search stands over the picker, which hides them. */
export const PickerHints = hintChips(
  "PickerHints",
  pickerHints,
  "lf-ui lf-key-chips lf-select-mode-hints",
  PickerMeasure,
  (get) => pageSearchOpen(get),
);

const canChoose = (get: AtomRead) => anchoringIsReady(get);

/** Whether the page's search stands, which takes the floating panel's field
 *  (panel/panel-view.js). */
export const pageSearchOpen = (get: AtomRead) => pickerShows(get) === "search";
/** The page's search asked for, each time, standing already or not, which the floating
 *  panel's view hears while it stands to take its field afresh, its words cleared, and
 *  land the user in it once the page's name and prompt are drawn, so a reader hearing
 *  the focus event learns which search opened (panel/panel-view.js, `SearchAsked`).
 *  The panel's Layer holds it and hands it to Select mode to tell (`tellsAsks`). */
export class PageSearchAsks extends Context.Service<
  PageSearchAsks,
  PubSub.PubSub<void>
>()("leaf/PageSearchAsks") {}
// The search's matches are a state atom because the walk's rows read them through `get`
// for the arrows' availability: a query that arrives with no key, as a paste does,
// offers the arrows all the same.
const matches = createStateAtom<Match[]>([]);
// A search's matches arrive a slice at a time (readings/passage-search.js, `pageMatches`): the first
// slice in the task the query changed in, each later one in a task of its own, so no
// search holds the page while it reads documents the page hasn't read or checks a
// million matches. `matches` holds what has arrived, in reading order. Its state atom
// changes as the first match arrives, and the array grows in place after. `pending`
// finds the rest, a state atom as it starts and ends: with the first match, all the arrows'
// availability reads (`searchStands`). A step or a choice takes matches at once until
// it can be answered as it would be with every match in (`settle`).
const pending = createStateAtom<Iterator<Match | null> | null>(null);
// Moves as a slice adds matches to the array `matches` holds, which grows in place, so
// a reading that counts them, as the marks do, follows each slice.
const matchesGrew = invalidation();
// The match the search stands on, by its index in `matches`, or -1 where it stands on
// none, which the marks follow.
const activeMatch = createStateAtom(-1);
// The words the matches match.
const searchedFor = createStateAtom("");
// Whether a match's segments still stand where the search found them.
const matchIsRangeable = (segments: Match) =>
  segments.length > 0 &&
  segments.every(
    ({ node, start, end }) =>
      node.isConnected && start >= 0 && start <= end && end <= node.length,
  );
// A match's words, a range for each of its segments' runs of text.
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
// A match's words, from its first segment's start to its last's end.
function matchRange(segments: Match): StaticRange {
  const [startContainer, startOffset] = segmentBounds(segments[0]!);
  const [, , endContainer, endOffset] = segmentBounds(segments.at(-1)!);
  return new StaticRange({ startContainer, startOffset, endContainer, endOffset });
}
// Each list of matches as ranges, made once for each match as the list grows, which the
// search's reading hands on whole while it holds as many (`PageSearch`).
const rangesFor = new WeakMap<
  readonly Match[],
  { taken: number; ranges: StaticRange[]; shown: readonly StaticRange[] }
>();
function matchRangesOf(found: readonly Match[]): readonly StaticRange[] {
  let made = rangesFor.get(found);
  if (!made)
    rangesFor.set(
      found,
      (made = { taken: 0, ranges: [], shown: EMPTY_SEARCH_MATCHES }),
    );
  if (found.length > made.taken) {
    for (const segments of found.slice(made.taken))
      if (segments.length) made.ranges.push(matchRange(segments));
    made.taken = found.length;
    made.shown = freezeSearchMatches(made.ranges);
  }
  return made.shown;
}
const sameSearch = (a: PageSearchState, b: PageSearchState) =>
  a.open === b.open &&
  a.query === b.query &&
  a.finding === b.finding &&
  a.active === b.active &&
  a.matches === b.matches;
/** The page's search as widgets read it: whether it stands, the words its matches
 *  match, whether it still finds more, the match it stands on, and each match's words
 *  as a range, in reading order. Stepping between matches keeps `matches` the same
 *  list, and each slice found grows it. */
export const PageSearch: UiAtom.Shared<"PageSearch", PageSearchState> = UiAtom.share(
  Atom.make((get): PageSearchState => {
    if (!pageSearchOpen(get)) return EMPTY_PAGE_SEARCH;
    get(matchesGrew);
    return {
      open: true,
      query: get(searchedFor.atom),
      finding: get(pending.atom) !== null,
      active: get(activeMatch.atom),
      matches: matchRangesOf(get(matches.atom)),
    };
  }).pipe(Atom.withEquality(sameSearch)),
  { name: "PageSearch" },
);
// The search's marks while page search stands: the list as it has arrived, how many of
// it have, and the match the search stands on.
type SearchMarks = { found: readonly Match[]; count: number; active: number } | null;
const searchMarksReading = Atom.make((get): SearchMarks => {
  if (!pageSearchOpen(get)) return null;
  get(matchesGrew);
  const found = get(matches.atom);
  return { found, count: found.length, active: get(activeMatch.atom) };
});
/** The marks of an open page search, for as long as the document's root stands: every
 *  match in `lf-search-match` (priority 4), the match the search stands on above them in
 *  `lf-search-active` (priority 5), and `SEARCH_WORDS` on the elements holding them
 *  (marks.css). They follow the search (`searchMarksReading`) as it opens and closes,
 *  as a slice adds matches and as the active match moves, and mark each match's
 *  segments, so a match never marks words it skips. A slice adds its matches to the
 *  marks already standing, so stepping through matches or streaming a large document
 *  never rebuilds the whole set; a search starting afresh, which `matches` holds in a
 *  new array, rebuilds them, and `replace` keeps `SEARCH_WORDS` on elements that still
 *  match without taking it off and putting it back. */
const searchMarks = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const heldSearchWords = holdWords(SEARCH_WORDS);
    let painted: {
      found: readonly Match[];
      count: number;
      all: Highlight;
      active: Match | null;
    } | null = null;
    const clear = () => {
      if (!painted) return;
      CSS.highlights.delete(SEARCH_MATCH);
      CSS.highlights.delete(SEARCH_ACTIVE);
      heldSearchWords.clear();
      painted = null;
    };
    // Marks the matches `found` holds from `from` up to `count` in `all`.
    const mark = (
      all: Highlight,
      found: readonly Match[],
      from: number,
      count: number,
    ) => {
      for (let i = from; i < count; i++) {
        const segments = found[i];
        if (!segments || !matchIsRangeable(segments)) continue;
        const ranges = matchRanges(segments);
        heldSearchWords.add(ranges);
        for (const range of ranges) all.add(range);
      }
    };
    const paint = (marks: SearchMarks) => {
      if (!marks?.count) return clear();
      const { found, count, active } = marks;
      let at = painted;
      const fresh = at?.found !== found;
      if (!at || fresh) {
        const all = Object.assign(new Highlight(), { priority: 4 });
        CSS.highlights.set(SEARCH_MATCH, all);
        heldSearchWords.replace(() => mark(all, found, 0, count));
        at = painted = { found, count, all, active: null };
      } else if (count > at.count) {
        mark(at.all, found, at.count, count);
        at.count = count;
      }
      const current = found[active] ?? null;
      if (!fresh && current === at.active) return;
      at.active = current;
      if (current && matchIsRangeable(current))
        CSS.highlights.set(
          SEARCH_ACTIVE,
          Object.assign(new Highlight(...matchRanges(current)), { priority: 5 }),
        );
      else CSS.highlights.delete(SEARCH_ACTIVE);
    };
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        registry.subscribe(searchMarksReading, paint, { immediate: true }),
      ),
      (stop) =>
        Effect.sync(() => {
          stop();
          clear();
        }),
    );
  }),
);
// Whether a step or a choice has a search to answer it: one with matches in, or one
// still finding them, which `settle` finishes. A change to the page starts the search
// again with none in (`restart`), so the matches alone don't say.
const searchStands = (get: AtomRead) =>
  get(matches.atom).length > 0 || get(pending.atom) !== null;
/** Whether a step through the page search's matches has a search to answer it, as the
 *  panel's steps say (panel/panel-view.js, `PageMatchSteps`). */
export const SearchSteps = UiAtom.share(Atom.make(searchStands), {
  name: "SearchSteps",
});
// Whether search was opened from the hints, so its way out goes back to them, which the
// way out's title reads through `get`.
const searchReturnsToHints = createStateAtom(false);
const pickerWalkRows = hintWalkRows(pickerHints);
// The keys of the picker and of search. While either stands it claims every key but
// `?` from the page (key-reading.ts, `claims`), and keeps search's `/` among its own,
// since the page owns search even with the hints over it. Each way out goes back where
// it came from: search to the hints it opened from, the picker to the page.
//
// Escape takes back a typed hint letter, one at a time, before it closes the picker, as
// a step of its own (`targeting.letter.back`), so the way out's words, key and press
// always end what they name.
const lettersTyped = (get: AtomRead) =>
  !pageSearchOpen(get) && Boolean(get(pickerHints.typed.atom));
const backTitle = (get: AtomRead) =>
  pageSearchOpen(get)
    ? get(searchReturnsToHints.atom)
      ? "back to hints"
      : "close search"
    : "close picker";
const runsIf = (live: boolean) => (live ? ("runs" as const) : ("unavailable" as const));
const searchDoor = (get: AtomRead): KeyRow => ({
  command: "page.search.open",
  title: "search page",
  keys: ["/"],
  does: runsIf(anchoringIsReady(get) && !pageSearchOpen(get)),
});
const wayOut = (get: AtomRead): KeyRow => ({
  command: "targeting.back",
  title: backTitle(get),
  keys: lettersTyped(get) ? [] : ["Escape"],
  does: "runs",
});
const searchWalk = (get: AtomRead, direction: "next" | "previous"): KeyRow => ({
  command: `page.search.match.${direction}`,
  title: `Go to the ${direction} search match`,
  keys: [direction === "next" ? "Tab" : "Shift+Tab"],
  repeat: true,
  travels: true,
  does: runsIf(searchStands(get)),
});
const repeatRow = (direction: "next" | "previous"): KeyRow => ({
  command: `page.search.${direction}`,
  title: `${direction} match`,
  description: `Go to the ${direction} match for the last page search`,
  keys: [direction === "next" ? "n" : "Shift+n"],
  repeat: true,
  travels: true,
  // With no search to repeat, the press says so, as every walk with nothing to step
  // through does (dom/keyboard/AGENTS.md, "Page grammar").
  does: "runs",
});
const pickerScopes = Atom.make((get): readonly KeyScope[] => {
  const mode = pickerShows(get);
  const choosable = canChoose(get);
  // The page itself is already a Comment target; `s` plus a hint names a more
  // particular one. Either route opens Comment, while reactions wait for a target. The
  // Leaf menu's Annotations lists it for every pointer. The user chose this over
  // listing it only where no keyboard is there to press `s`: a mouse user who never
  // learns `s` has no visible way to comment on a whole widget or picture, since
  // selecting words picks neither. They set aside a row at the menu's top level for
  // Annotations. It is named Select mode beside Draw and Design mode, as the user chose
  // over Comment on an element.
  const typesHints = HINT_KEYS.some((key) =>
    bindingEnabledFor(key, get(quickShortcutsAtom)),
  );
  const page: KeyScope = {
    scope: "page",
    stands: "page",
    title: null,
    rows: [
      {
        command: "select.mode.open",
        title: "select mode",
        description: typesHints
          ? "Choose an element by pressing it or typing its hint, then comment"
          : "Choose an element by pressing it or browsing targets with Tab and Enter, then comment",
        keys: ["s"],
        touch: { words: "Select mode", group: "annotate" },
        does: runsIf(choosable),
      },
      // A finger can select words it can see, but not find them elsewhere on a long page.
      { ...searchDoor(get), touch: { words: "Search page", group: "navigate" } },
      repeatRow("next"),
      repeatRow("previous"),
    ],
  };
  if (mode === "hints")
    return [
      page,
      {
        scope: "select-mode",
        stands: "over",
        title: "In Select mode",
        claims: "all",
        mode: { says: "Select", exit: "targeting.back" },
        rows: [
          {
            command: "select.mode.hint.type",
            title: "type hint",
            keys: HINT_KEYS,
            label: "a–z",
            travels: true,
            listed: "keys",
            does: runsIf(get(pickerHints.offered)),
          },
          // The walk over the hints, as the hint session offers it to both of its
          // vocabularies (readings/key-badges/hints.ts, `hintWalkRows`).
          ...pickerWalkRows(get),
          {
            command: "targeting.letter.back",
            title: "back one letter",
            keys: ["Escape"],
            does: runsIf(lettersTyped(get)),
          },
          wayOut(get),
          searchDoor(get),
          // A printed key no hint begins with says so, any other key the picker has no
          // use for does only what the browser does with it, and the hints stay.
          {
            command: "select.mode.hint.miss",
            title: "say no hint begins with the key",
            keys: [],
            misses: true,
            listed: "never",
            does: "runs",
          },
        ],
      },
    ];
  if (mode === "search")
    return [
      page,
      {
        scope: "page-search",
        stands: "over",
        title: "In page search",
        claims: "all",
        mode: { says: "In page search", exit: "targeting.back" },
        rows: [
          {
            command: "page.search.match.select",
            title: "select match",
            keys: ["Enter"],
            travels: true,
            does: runsIf(searchStands(get)),
          },
          searchWalk(get, "next"),
          searchWalk(get, "previous"),
          wayOut(get),
        ],
      },
    ];
  return [page];
}).pipe(Atom.withEquality(Equal.equals));

const PickerScopes = UiAtom.share(pickerScopes, { name: "PickerScopes" });
/** A press of one of the picker's rows, with the key that pressed it, as the panel's
 *  steps through the page search's matches press theirs (panel/panel-view.js,
 *  `PageMatchSteps`). */
export class PressPicker extends Command.Service<PressPicker>()("leaf/PressPicker", {
  args: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
}) {}
/** The words the page's search finds, as the panel's field takes them while the search
 *  stands (panel/panel-view.js). */
export class SearchPage extends Command.Service<SearchPage>()("leaf/SearchPage", {
  args: { value: Schema.String },
}) {}
/** Select mode and the page search, as the application makes them with the chrome's
 *  other controllers, which the Layers that reach them require. */
export class SelectMode extends Context.Service<
  SelectMode,
  ReturnType<typeof createSelectMode>
>()("leaf/SelectMode") {}
/** The picker's Command and the measuring of its map's scene, from Select mode
 *  (`SelectMode`). */
export const pickerLayer = Layer.mergeAll(
  Layer.effect(
    PickerMeasure,
    Effect.map(SelectMode, (picker) => PickerMeasure.of(picker.measureHints)),
  ),
  PressPicker.toLayer(
    Effect.gen(function* () {
      const picker = yield* SelectMode;
      const say = yield* Notifications;
      return ({ command, binding }) =>
        Effect.sync(() => picker.pressRow(command, binding, say));
    }),
  ),
  SearchPage.toLayer(
    Effect.map(
      SelectMode,
      (picker) =>
        ({ value }: { value: string }) =>
          Effect.sync(() => picker.search(value)),
    ),
  ),
);
/** The search's marks (`searchMarks`), and the open search finding its matches again as
 *  the walk hears the page's words change (readings/passages.js, `PageWalk`), which can
 *  take its matches' words away. */
export const searchLayer = Layer.mergeAll(
  searchMarks,
  Layer.effectDiscard(
    Effect.gen(function* () {
      const picker = yield* SelectMode;
      const walk = yield* PageWalk;
      yield* Stream.runForEach(walk.changes, () =>
        Effect.sync(() => picker.pageChanged()),
      ).pipe(Effect.forkScoped({ startImmediately: true }));
    }),
  ),
);
// Whether Select mode stands, which `PickerKeys` reads to hear the mode close.
const PickerStands = UiAtom.share(Atom.make(selectModeOpen), {
  name: "PickerStands",
  schema: Schema.Boolean,
});
// Hands the user back as the way out that closed Select mode recorded (`pickerMode`).
// Its hints hold no focus and its search field is the panel's, so the landing names no
// layer to blur.
const LeavePicker = leaveCommand("PickerKeys.leave", () => pickerMode.peek().leaving);
const PickerKeysMessage = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
  Left: {},
});
/** The keys of the picker and of search, reported while the chrome draws them
 *  (document-root.js), and the user its way out hands back once its draw has committed. */
export const PickerKeys = Html.component({
  name: "PickerKeys",
  model: Schema.Null,
  message: PickerKeysMessage,
  reads: {
    scopes: PickerScopes,
    stands: {
      provider: PickerStands,
      onChange: (stands) => (stands ? undefined : PickerKeysMessage.Left()),
    },
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { command, binding }) => $.run(PressPicker.make({ command, binding })),
    Left: ($) => $.run(LeavePicker.make({})),
  },
  view: (h) =>
    contents(
      h,
      h.reads.scopes.map((scope) =>
        KeyScopeRows(h, {
          key: scope.scope,
          props: { scope },
          onEmit: {
            Pressed: ({ command, binding }) =>
              PickerKeysMessage.Pressed({ command, binding }),
          },
        }),
      ),
    ),
});

export function createSelectMode({
  commentOnTarget,
  updateBox,
  readTargets,
  armChanged,
}: SelectModeOptions) {
  // The page's reading `matches` were found in, which a change to the page's words
  // replaces (`pageText`).
  let matchesIn: PageReading | null = null;
  // Where the search lands once it can tell: the match the search stood on before the
  // page changed, found again, else the match at its index; for a new query, the first
  // match at or below the top of the window, else the first. `show` brings it into view.
  let landing: { was: Match | null; index: number; show: boolean } | null = null;
  // How long a slice searches before the page may draw.
  const SLICE_MS = 8;
  let repeatedSearch: { query: string; index: number } | null = null;
  // Slices append to the same matches. A new query or reading replaces them.
  const matchId = objectIds();

  // Each target's chip keeps its seat from one paint to the next by an opaque number for
  // the target's element.
  const hintRenderKey = objectIds();
  let refreshScheduled = false;

  // One reading of the room the user has, shared by every member of a pass: the clips
  // over their common ancestors are walked once, and admission, exposure, and paint read
  // the same boxes.
  const room = keyBadgePlacement;
  // Chromium retains geometry for descendants suppressed by a closed disclosure. Ask
  // visibility before geometry so those descendants cost no box reads. A display: contents
  // addressable has no box of its own and stays eligible through a visible child.
  const hintElement = (target: PickerTarget) => target.controlElement ?? target.element;
  // The elements a target shows through, as a control shows through its labels too.
  const facesOf = (target: PickerTarget) =>
    target.controlFaces ?? [hintElement(target)];
  const targetBounds = (target: PickerTarget, reading: PlacementReading) =>
    union(
      facesOf(target)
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
    const page = readTargets().filter((target) => !inChrome(hintElement(target)));
    // Every element the test of view reads, before it, so a target out of view is heard
    // too, through a label scrolled apart from its control as well (dom/arrivals.js,
    // `hearScrollsAround`).
    for (const target of page)
      for (const face of facesOf(target)) hearScrollsAround(face);
    const targets = page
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
  // `openLayer`); a close that restores hands them back to it once its draw has
  // committed (`PickerKeys`).
  // The picker stands after the modes it replaces exit and before the page yields to it
  // (`enterPageMode`, `stand`). A panel view the yield puts away is drawn away in a paint
  // that already shows the picker's mode, rather than in one that draws the row
  // without it for the picker's own paint to put back; and the picker's paint reads the
  // aim with Draw mode already gone, rather than painting Draw mode's crosshair for its
  // exit to take off again.
  function setSelectMode(
    on: boolean,
    restore: boolean = false,
    mode: "hints" | "search" = "hints",
  ) {
    if (on && !canChoose(readAtom)) return;
    if (on) {
      openLayer(pickerMode);
      enterPageMode("select-mode", () => closeSelectMode(), {
        nestIn: "design",
        keepsView: mode === "search",
        stand: () => paintSelectMode(on, mode),
      });
      return;
    }
    const back = restore && selectModeOpen(readAtom);
    leavePageMode("select-mode");
    paintSelectMode(on, mode);
    // The way out hands the user back once its draw has committed (`PickerKeys`).
    if (back)
      pickerMode.set({
        ...pickerMode.peek(),
        leaving: {
          places: [openerOf(pickerMode)],
          from: null,
          intent: retainUserIntent(),
        },
      });
  }
  function paintSelectMode(on: boolean, mode: "hints" | "search") {
    if (on) clearMatches();
    searchReturnsToHints.set(false);
    if (on && mode === "search") {
      hints.disarm();
      setPageSearch(true);
      return;
    }
    // A closed picker shows its hints when it next stands, so a search it closed on
    // shows nothing, its marks included, until an opening asks for search again.
    pickerMode.set(
      on ? { shows: "hints", leaving: null } : { ...pickerMode.peek(), shows: "hints" },
    );
    if (on) {
      hints.arm((found) =>
        getService(Notifications).announce(
          (get) =>
            `${found.length ? `Choose a target — press an element; ${counted(found.length, "visible target")}.` : "There is no visible target to choose."} ${choosingKeys(get)}`,
        ),
      );
    } else {
      hints.disarm();
    }
    armChanged();
  }

  function clearMatches() {
    closeOpenedPopover();
    matches.set([]);
    matchesIn = null;
    searchedFor.set("");
    activeMatch.set(-1);
    pending.set(null);
    landing = null;
  }
  // Whether a step from match `at` goes back past the first while the search runs.
  const stillFinding = (at: number, direction: Step) =>
    pending.peek() !== null && direction < 0 && at === 0;
  function setPageSearch(on: boolean) {
    pickerMode.set({ shows: on ? "search" : "hints", leaving: null });
    if (on) {
      if (asks) PubSub.publishUnsafe(asks, undefined);
      getService(Notifications).announce("Search the page.");
    } else {
      clearMatches();
      releaseFocus();
      // Search may have travelled to a match, so the map the user comes back to is read
      // again rather than being the one search covered.
      hints.invalidate();
      getService(Notifications).announce(
        (get) => `Choose a target — press an element. ${choosingKeys(get)}`,
      );
    }
    armChanged();
  }

  function openPageSearch() {
    const fromHints = selectModeOpen(readAtom);
    if (fromHints) setPageSearch(true);
    else setSelectMode(true, false, "search");
    searchReturnsToHints.set(fromHints);
  }

  function matchRect(segments: Match, reading: PlacementReading = room()) {
    return firstShown(segments, reading);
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

  // A match an edit took out of the page stays in the list until the search finds again,
  // so its pip goes unlabelled rather than read in words the page no longer holds.
  function matchMarks(found: readonly Match[]): StopMark[] | undefined {
    if (found.length > CLICKABLE_PIPS_AT_MOST) return undefined;
    return found.map((segments) => ({
      mark: "plain",
      unread: false,
      working: false,
      ...(matchIsRangeable(segments) ? { label: matchDescription(segments) } : {}),
    }));
  }

  // Where the search's walk stands, read through `get`: it follows the list as each
  // slice adds to it (`matchesGrew`), the match the search stands on, the search
  // opening and closing, and the selection an accepted search owns.
  function matchWalkPosition(get: AtomRead, query: string) {
    get(matchesGrew);
    const found = get(matches.atom);
    const active = get(activeMatch.atom);
    const selected = found[active];
    if (!query || !selected || !matchIsRangeable(selected)) return null;
    // An open search owns its highlighted match. An accepted search owns a native
    // selection instead; leaving that selection retires both its readout and refresh.
    if (!pageSearchOpen(get)) {
      get(selectionAtom);
      if (!selectionIs(selected)) return null;
    }
    return {
      target: matchId(selected),
      destination: (i: number) => matchId(found[i]!),
      position: active + 1,
      total: found.length,
      noun: "Match",
      qualifier: "",
      marks: matchMarks(found),
    };
  }

  const beginMatchWalk = (query: string, press: FieldPress | null = null) =>
    beginWalk("page-search", (get) => matchWalkPosition(get, query), {
      press,
      jump: (next) => jumpToMatch(query, next),
    }) ?? matchPlace();

  function jumpToMatch(query: string, index: number) {
    if (searchedFor.peek() !== query || pageText() !== matchesIn) return;
    const selected = matches.peek()[index];
    if (!selected || !matchIsRangeable(selected)) return;
    activeMatch.set(index);
    if (repeatedSearch) repeatedSearch.index = index;
    showMatch();
    const said = landOnMatch(selected, query);
    getService(Notifications).announce(
      `${said}: ${sentence(matchDescription(selected))}`,
    );
  }

  // Starts a search for `query`, landing as `to` says, or nowhere without it, and takes
  // its first slice. Its readers, the marks among them, hear the search as that slice
  // leaves it, so a mark standing on words the new search finds again stays.
  function find(
    query: string,
    to: { was: Match | null; index: number; show: boolean } | null,
  ): void {
    Atom.batch(() => {
      matchesIn = pageText();
      searchedFor.set(query);
      pending.set(query ? pageMatches(query) : null);
      landing = query ? to : null;
      matches.set([]);
      activeMatch.set(-1);
      findMore();
    });
  }

  // The search again, standing where it stood, after the page changed under it.
  function restart() {
    find(
      searchedFor.peek(),
      landing ?? {
        was: matches.peek()[activeMatch.peek()] ?? null,
        index: Math.max(activeMatch.peek(), 0),
        show: false,
      },
    );
  }

  // One slice of the standing search, and the next asked for while it stands. Each slice
  // publishes the count, and the marks and the walk follow the matches it adds.
  function findMore(): void {
    const search = pending.peek();
    if (search && pageText() !== matchesIn) {
      // A search the field no longer shows, as after Enter, stops where the page
      // changed; `n` searches again (`repeatSearch`).
      if (!pageSearchOpen(readAtom)) {
        pending.set(null);
        return;
      }
      return restart();
    }
    if (search) take(() => false, performance.now() + SLICE_MS);
    if (pending.peek()) setTimeout(() => pending.peek() === search && findMore());
  }

  // Takes the standing search's matches until `enough` holds of them or the clock passes
  // `until`, landing it as soon as a match tells where.
  function take(enough: (found: Match[]) => boolean, until: number): void {
    const search = pending.peek() as Iterator<Match | null>;
    const found = matches.peek();
    const from = found.length;
    for (let next = search.next(); ; next = search.next()) {
      if (next.done) {
        pending.set(null);
        break;
      }
      if (next.value) {
        found.push(next.value);
        if (activeMatch.peek() < 0 && landing && landsOn(next.value, landing.was))
          activeMatch.set(found.length - 1);
      }
      if (enough(found) || performance.now() >= until) break;
    }
    if (found.length && !from) matches.set([...found]);
    else if (found.length > from) invalidate(matchesGrew);
    if (!landing) return;
    if (activeMatch.peek() < 0 && !pending.peek() && found.length)
      activeMatch.set(landing.was ? Math.min(landing.index, found.length - 1) : 0);
    const active = activeMatch.peek();
    if (active < 0 && pending.peek()) return;
    const { show } = landing;
    landing = null;
    if (repeatedSearch && !pageSearchOpen(readAtom) && active >= 0)
      repeatedSearch.index = active;
    if (show) showMatch();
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
    if (pending.peek() && pageText() !== matchesIn) restart();
    else refreshMatches();
    const enough = (found: Match[]) =>
      (activeMatch.peek() >= 0 || !landing) && more(found);
    if (!pending.peek() || enough(matches.peek())) return;
    take(enough, Infinity);
  }

  // A match is a run of one reading's segments, placed in the reading it came from. A
  // change to the page's words, such as a revision landing while the search stands open,
  // makes a new reading with no position for the old nodes. So each reader of the open
  // search finds the matches again first, keeping the active one where it still stands.
  // Once the field has closed, only `n` searches again (`repeatSearch`), so a page an
  // agent keeps revising runs no search the user has finished with.
  function refreshMatches() {
    const query = searchedFor.peek();
    if (!pageSearchOpen(readAtom) || !query || pageText() === matchesIn) return;
    const active = activeMatch.peek();
    const current = matches.peek()[active] ?? null;
    find(query, { was: current, index: Math.max(active, 0), show: false });
  }

  // The page's words changed under the search, which, while it stands open, finds its
  // matches again once the script that changed them has ended, reading the page's
  // styles outside a draw, with the changes that script made taken as one. A search
  // still finding its matches starts again by itself (`findMore`), and one the field no
  // longer shows waits for `n` (`repeatSearch`).
  function pageChanged() {
    if (refreshScheduled || !pageSearchOpen(readAtom)) return;
    refreshScheduled = true;
    setTimeout(() => {
      refreshScheduled = false;
      if (!pending.peek()) refreshMatches();
    });
  }

  // A widget saying what it holds moved (`LAYOUT`) finds the matches of the search the
  // walk stands in again, where the page's words changed under it; the walk's reading
  // follows the matches it finds.
  function refreshMatchWalk() {
    if (walkPosition()?.kind === "page-search") refreshMatches();
  }

  function search(value: string) {
    find(value.trim(), { was: null, index: 0, show: true });
  }

  // A match out of sight is brought into it where its words start (features/anchor-travel.js,
  // `scrollToPassage`), which opens the boxes closed over it. A popover a step opened,
  // such as a side list's drawer, closes again as a later step goes elsewhere or the
  // search ends without choosing a match: it stands over the page's words, where a
  // disclosure left open only lengthens the page. A chosen match keeps its popover open
  // round the selection. The maintainer may reverse this call.
  let openedPopover: Element | null = null;
  // Moves with each step shown and each close, so a reveal that finishes late records
  // its popover only while its step still stands.
  let shownStep = 0;
  function closeOpenedPopover(keep: Node | null = null) {
    shownStep++;
    const popover = openedPopover;
    if (!popover || (keep && renderedUnder(keep, popover))) return;
    openedPopover = null;
    if (isNativeLayer(popover)) closeNativeLayer(popover as HTMLElement);
  }
  // The layers open over `node`, innermost first.
  const layersOver = (node: Node) => {
    const layers: Element[] = [];
    for (let at = renderedParent(node); at; at = renderedParent(at))
      if (isNativeLayer(at)) layers.push(at);
    return layers;
  };
  function showMatch() {
    const segments = matches.peek()[activeMatch.peek()];
    const start = segments?.[0]?.node ?? null;
    closeOpenedPopover(start);
    if (!segments || !start || matchRect(passageStart(segments))) return;
    // Read after the step has revealed what it opens, since opening one box can make
    // another a closed popover, as a side list's drawer becomes one once the tab holding
    // it opens and draws.
    const before = new Set(layersOver(start));
    const step = shownStep;
    // A step that opens nothing keeps the record: a landing again on a match in the
    // popover an earlier step opened, as a search that starts again lands, still holds it.
    const record = () => {
      if (step !== shownStep) return;
      const opened = layersOver(start).findLast((layer) => !before.has(layer));
      if (opened) openedPopover = opened;
    };
    const exposed = scrollToPassage(segments);
    record();
    void exposed?.then(record, () => {});
  }

  function moveMatch(direction: Step) {
    settle((found) => direction < 0 || activeMatch.peek() + 1 < found.length);
    const found = matches.peek();
    if (!found.length) {
      return;
    }
    const from = activeMatch.peek();
    if (stillFinding(from, direction)) {
      return getService(Notifications).notice("Searching");
    }
    const active = ListNavigation.step(from, found.length - 1, direction);
    activeMatch.set(active);
    const selected = found[active]!;
    showMatch();
    const said = beginMatchWalk(searchedFor.peek());
    getService(Notifications).announce(
      `${said}: ${sentence(matchDescription(selected))}`,
    );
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
    closeSelectMode();
    releaseFocus();
    commentOnTarget(target);
    getService(Notifications).announce(`Chosen ${target.label}.`);
  }

  function chooseMatch() {
    // The search settles and closes as one change, so the marks never mark matches the
    // settling finds for the closing to take away.
    const chosen: { segments?: Match; query?: string } = {};
    Atom.batch(() => {
      settle();
      const active = activeMatch.peek();
      const segments = matches.peek()[active];
      if (!segments) return;
      repeatedSearch = { query: searchedFor.peek(), index: active };
      Object.assign(chosen, { segments, query: searchedFor.peek() });
      // Closing the prompt transfers the match to a native selection. Its position
      // stays live until that selection is left, just as a subsequent n/N landing does.
      setSelectMode(false);
    });
    const { segments, query } = chosen;
    if (!segments || query === undefined) return;
    const said = landOnMatch(segments, query);
    const match = `${said}: ${sentence(matchDescription(segments))} Selected.`;
    getService(Notifications).announce(
      (get) => `${match} ${sayKeys(get, SELECTED_SAID)}`,
    );
  }

  function landOnMatch(segments: Match, query: string) {
    releaseFocus();
    const first = segments[0];
    const last = segments.at(-1);
    if (first && last) selectEnds([first.node, first.start], [last.node, last.end]);
    updateBox();
    return beginMatchWalk(query, NEXT_MATCH);
  }
  // The active match's place, for a listener where the walk can't place the match it
  // landed on, as where the selection that should hold it holds other words.
  const matchPlace = () =>
    walkPositionLabel("Match", activeMatch.peek() + 1, matches.peek().length);

  function repeatSearch(direction: Step) {
    const repetition = repeatedSearch;
    if (!repetition) return;
    const { index } = repetition;
    // It steps from where it stood, so the search it starts again lands nowhere.
    if (searchedFor.peek() !== repetition.query || pageText() !== matchesIn)
      find(repetition.query, null);
    settle((found) => found.length > index + (direction > 0 ? 1 : 0));
    const found = matches.peek();
    if (!found.length) {
      repeatedSearch = null;
      activeMatch.set(-1);
      getService(Notifications).notice(`No matches left for “${repetition.query}”`);
      return;
    }
    const from = Math.min(index, found.length - 1);
    if (stillFinding(from, direction))
      return getService(Notifications).notice("Searching");
    const active = ListNavigation.step(from, found.length - 1, direction);
    activeMatch.set(active);
    const selected = found[active]!;
    repetition.index = active;
    showMatch();
    const said = landOnMatch(selected, repetition.query);
    getService(Notifications).announce(
      `${said}: ${sentence(matchDescription(selected))}`,
    );
  }

  function back() {
    if (pageSearchOpen(readAtom)) {
      if (searchReturnsToHints.peek()) return setPageSearch(false);
      closeSelectMode(true);
      getService(Notifications).announce("Page search closed.");
      return;
    }
    closeSelectMode(true);
    getService(Notifications).announce("Select mode closed.");
  }

  // Page search hides the picker's hints while open.
  const hintOptions: HintSessionOptions<PickerCandidate> = {
    read: visibleTargets,
    identity: hintElement,
    layout: (candidates) =>
      candidates.map((target) => {
        const { rect } = target;
        return {
          candidate: target,
          face: {
            key: hintRenderKey(hintElement(target)),
            className: "lf-select-mode-hint",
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
  const hints = createHintSession(pickerHints, hintOptions);

  // What Select mode says beside its words as it stands up: its own keys and search's,
  // which the page still answers over the hints, read off the reading (`sayKeys`).
  const choosingKeys = (get: AtomRead) =>
    sayKeys(get, ({ scope }) => scope === "select-mode");
  // What a chosen match says it can do next: search again from it, or comment on it with
  // the page's `c`, declared where commenting is (surface.js).
  const SELECTED_SAID = ({ scope, command }: KeyAddress) =>
    scope === "page" &&
    ["page.search.next", "page.search.previous", "comment.create"].includes(command);

  const openSelectMode = () => setSelectMode(true);
  const closeSelectMode = (restore = false) => {
    clearMatches();
    setSelectMode(false, restore);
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
    if (!pageSearchOpen(readAtom) || ev.button !== 0) return false;
    refreshMatches();
    const segments = matches.peek()[activeMatch.peek()];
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

  // A press on a marked match chooses it, and the page saying what it holds moved finds
  // the open search's matches again, for as long as a live page's root stands.
  const layer = Layer.effectDiscard(
    Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      for (const type of ["mousedown", "mouseup", "click"] as const)
        document.addEventListener(type, pressMatch, { capture: true, signal });
      document.addEventListener(LAYOUT, refreshMatchWalk, { signal });
    }),
  );
  // Where the search's asks go, while the panel that hears them stands
  // (`PageSearchAsks`).
  let asks: PubSub.PubSub<void> | null = null;
  const tellsAsks = (held: PubSub.PubSub<void>) => {
    asks = held;
    return () => {
      if (asks === held) asks = null;
    };
  };
  // A press of one of the picker's rows (`PickerKeys`), with the key that pressed it.
  function pressRow(
    command: string,
    binding: string | null,
    say: NotificationsService,
  ) {
    const searchStep = (direction: Step) => {
      if (searchStands(readAtom)) moveMatch(direction);
    };
    switch (command) {
      case "select.mode.open":
        openSelectMode();
        break;
      case "page.search.open":
        openPageSearch();
        break;
      case "page.search.next":
      case "page.search.previous":
        if (repeatedSearch) repeatSearch(command === "page.search.next" ? 1 : -1);
        else say.notice("No search to repeat");
        break;
      case "select.mode.hint.type":
        if (binding === null) return;
        hints.type(binding, say);
        break;
      case "select.mode.hint.miss":
        if (binding === null) return;
        hints.reportMiss([...hints.prefix(), spell(binding)], say);
        break;
      case "targeting.letter.back":
        hints.backOneLetter(say);
        break;
      case "targeting.back":
        back();
        break;
      case "page.search.match.select":
        chooseMatch();
        break;
      case "page.search.match.next":
        searchStep(1);
        break;
      case "page.search.match.previous":
        searchStep(-1);
        break;
      default:
        hints.pressWalk(command, say);
    }
  }

  return {
    visibleTargets,
    chooseTarget,
    pageChanged,
    measureHints: hints.measure,
    selectModeOpen,
    search,
    closeSelectMode,
    layer,
    tellsAsks,
    pressRow,
  };
}
