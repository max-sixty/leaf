/* This module owns Select mode and whole-page text search. Its transient hints
 * are the hint session's chips (readings/key-badges/hints.js), and its search marks and
 * count status are synchronous projections over native controller state. */
import { selectEnds } from "../../dom/native-selection.js";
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
  Command,
  Component,
  Effect,
  Equal,
  Html,
  ListNavigation,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents } from "../../lib/effect-helpers.js";
import { counted } from "../../lib/words.js";
import { holdWords, keeps } from "../../lib/keeps.js";
import { LAYOUT } from "../../lib/widget-events.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";

import { pageText, readingHolding, quoteFrom } from "../../readings/passages.js";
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
import { repaint } from "../../dom/repaint.js";
import { holds, union } from "../../lib/rect.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { handBack, releaseFocus, openLayer, openerOf } from "../../dom/focus-layers.js";
import { retainUserIntent, type UserIntent } from "../../dom/user-intent.js";
import { handOn } from "../../records/dialog-opening.js";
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
  publishPageSearch,
} from "../../state/page-search.js";
import type { PageReading, Segment } from "../../readings/passages.js";
import type { AimTarget } from "../../readings/anchor-resolution.js";
import type { Box } from "../../base/box.js";
import type { Step } from "../../dom/keyboard/bindings.js";
import type { HintSessionOptions } from "../../readings/key-badges/hints.js";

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
// chosen target; `/` opens the page's text search directly or from that map. The leaf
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
  searchPanel: {
    previous: HTMLElement;
    next: HTMLElement;
    present: () => unknown;
  };
};
// A letter or digit, which a word runs on through.
const WORD = /[\p{L}\p{N}]/u;
// Words ended as a sentence, where they don't end in a stop or an ellipsis of their own.
const sentence = (words: string) => (/[.!?…]$/u.test(words) ? words : `${words}.`);

/** Where Select mode's way out hands the user back (`setSelectMode`), once the draw
 *  that took the mode away has committed: to the control they stood on as it opened,
 *  else onto the page, while the gesture that closed it is still their latest
 *  (`intent`). */
type PickerLanding = { readonly opener: Element | null; readonly intent: UserIntent };
const PickerLandingSchema = Schema.declare(
  (value): value is PickerLanding => typeof value === "object" && value !== null,
);
// Whether Select mode stands, which the page's modes say (dom/page-modes.js), and what it
// shows while it stands: its hints, or its search; and, once its way out has closed it,
// where that hands the user back (`PickerLanding`), which every showing clears. Mode
// predicates feed tracked keyboard controls, the shared panel and Design mode's legend,
// so mode changes publish themselves even when accepting a match retains its list.
const selectModeOpen = (get: AtomRead) => pageModeStands(get, "select-mode");
const pickerMode = createStateAtom<{
  readonly shows: "hints" | "search";
  readonly leaving: PickerLanding | null;
}>({ shows: "hints", leaving: null }, { equals: sameFields });
const pickerShows = (get: AtomRead) =>
  selectModeOpen(get) ? get(pickerMode.atom).shows : null;
// Whether the picker's map stands: a direct slash opens the mode for search alone, and
// the map stands while the mode shows the hints.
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
/** The picker's chips, which the chrome draws (document-root.js), and none while page
 *  search stands over the picker, which hides them. */
export const PickerHints = hintChips(
  "PickerHints",
  pickerHints,
  "lf-ui lf-key-chips lf-select-mode-hints",
  (get) => pageSearchOpen(get),
);

const canChoose = (get: AtomRead) => anchoringIsReady(get);

const pageSearchOpen = (get: AtomRead) => pickerShows(get) === "search";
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
// Whether a step or a choice has a search to answer it: one with matches in, or one
// still finding them, which `settle` finishes. A change to the page starts the search
// again with none in (`restart`), so the matches alone don't say.
const searchStands = (get: AtomRead) =>
  get(matches.atom).length > 0 || get(pending.atom) !== null;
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
  // leaf menu's Annotations lists it for every pointer. The user chose this over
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
/** A press of one of the picker's rows, with the key that pressed it. */
class PressPicker extends Command.Service<PressPicker>()("leaf/PressPicker", {
  args: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
}) {}
/** The picker's Command, which the application provides. The picker is the chrome's
 *  (`createSelectMode`), which the application makes once the document's root has
 *  mounted, so the Command asks for it at the press. */
export const pickerLayer = (
  picker: () => Pick<ReturnType<typeof createSelectMode>, "pressRow">,
) =>
  PressPicker.toLayer(
    Effect.gen(function* () {
      const say = yield* Notifications;
      return ({ command, binding }) =>
        Effect.sync(() => picker().pressRow(command, binding, say));
    }),
  );
// Where the way out that last closed Select mode hands the user back.
const PickerLeaving = UiAtom.share(
  Atom.make((get) => get(pickerMode.atom).leaving),
  { name: "PickerLeaving", schema: Schema.NullOr(PickerLandingSchema) },
);
// Hands the user back as `landing` says, once the draw that took Select mode away has
// committed (records/dialog-opening.js, `handOn`), unless a newer gesture has placed
// them. Its hints hold no focus and its search field is the panel's, so it names no
// layer to blur.
const Leave = Command.make(
  "PickerKeys.leave",
  { args: { landing: PickerLandingSchema } },
  ({ landing }) =>
    Effect.gen(function* () {
      if (landing.intent())
        yield* handOn(readAtom, null, () => handBack(landing.opener));
      return Component.noop;
    }),
);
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
    leaving: {
      provider: PickerLeaving,
      onChange: (landing) => (landing ? PickerKeysMessage.Left() : undefined),
    },
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { command, binding }) => $.run(PressPicker.make({ command, binding })),
    Left: ($) =>
      $.reads.leaving ? $.run(Leave.make({ landing: $.reads.leaving })) : $.model,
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
  searchPanel,
}: SelectModeOptions) {
  // The page's reading `matches` were found in, which a change to the page's words
  // replaces (`pageText`).
  let matchesIn: PageReading | null = null;
  let matchesFor = ""; // the query they match
  let active = -1;
  // Where the search lands once it can tell: the match the search stood on before the
  // page changed, found again, else the match at its index; for a new query, the first
  // match at or below the top of the window, else the first. `show` brings it into view.
  let landing: { was: Match | null; index: number; show: boolean } | null = null;
  // How long a slice searches before the page may draw.
  const SLICE_MS = 8;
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
        leaving: { opener: openerOf(pickerMode), intent: retainUserIntent() },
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
    if (on) pickerMode.set({ shows: "hints", leaving: null });
    searchPanel.present();
    if (on) {
      hints.arm((found) =>
        getService(Notifications).announce(
          (get) =>
            `${found.length ? `Choose a target — press an element; ${counted(found.length, "visible target")}.` : "There is no visible target to choose."} ${choosingKeys(get)}`,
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

  function clearMatches() {
    closeOpenedPopover();
    searchRun++;
    matches.set([]);
    matchesIn = null;
    matchesFor = "";
    active = -1;
    pending.set(null);
    landing = null;
  }
  // Whether a step from match `at` goes back past the first while the search runs.
  const stillFinding = (at: number, direction: Step) =>
    pending.peek() !== null && direction < 0 && at === 0;
  function setPageSearch(on: boolean) {
    pickerMode.set({ shows: on ? "search" : "hints", leaving: null });
    searchPanel.present();
    if (on) {
      publishSearch();
      getService(Notifications).announce("Search the page.");
    } else {
      clearMatches();
      clearSearchPaint();
      publishSearch();
      releaseFocus();
      // Search may have travelled to a match, so the map the user comes back to is read
      // again rather than being the one search covered.
      hints.invalidate();
      getService(Notifications).announce(
        (get) => `Choose a target — press an element. ${choosingKeys(get)}`,
      );
    }
    armChanged();
    repaint();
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

  function matchWalkPosition(query: string) {
    const found = matches.peek();
    const selected = found[active];
    if (!query || !selected || !matchIsRangeable(selected)) return null;
    // An open search owns its highlighted match. An accepted search owns a native
    // selection instead; leaving that selection retires both its readout and refresh.
    if (!pageSearchOpen(readAtom) && !selectionIs(selected)) return null;
    return {
      target: matchIdentity(query, selected),
      position: active + 1,
      total: found.length,
      noun: "Match",
      qualifier: "",
      marks: matchMarks(found),
    };
  }

  const beginMatchWalk = (query: string, press: FieldPress | null = null) =>
    beginWalk("page-search", () => matchWalkPosition(query), {
      press,
      jump: (next) => jumpToMatch(query, next),
    }) ?? matchPlace();

  function jumpToMatch(query: string, index: number) {
    if (matchesFor !== query || pageText() !== matchesIn) find(query, null);
    settle((found) => index < found.length);
    const found = matches.peek();
    const selected = found[index];
    if (!selected) return;
    active = index;
    if (repeatedSearch) repeatedSearch.index = active;
    showMatch();
    const said = landOnMatch(selected, query);
    getService(Notifications).announce(
      `${said}: ${sentence(matchDescription(selected))}`,
    );
    repaint();
  }

  // Starts a search for `query`, landing as `to` says, or nowhere without it, and takes
  // its first slice.
  function find(
    query: string,
    to: { was: Match | null; index: number; show: boolean } | null,
  ): void {
    searchRun++;
    matchesIn = pageText();
    matchesFor = query;
    pending.set(query ? pageMatches(query) : null);
    landing = query ? to : null;
    matches.set([]);
    active = -1;
    findMore(true);
  }

  // The search again, standing where it stood, after the page changed under it.
  function restart() {
    find(
      matchesFor,
      landing ?? {
        was: matches.peek()[active] ?? null,
        index: Math.max(active, 0),
        show: false,
      },
    );
  }

  // One slice of the standing search, and the next asked for while it stands. The count
  // is drawn each slice, and the page repaints on the first slice, when matches arrive,
  // when the search lands and when it ends.
  function findMore(first: boolean = false): void {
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
    const before = matches.peek().length;
    const landed = search !== null && take(() => false, performance.now() + SLICE_MS);
    publishSearch();
    if (landed || !pending.peek() || first || matches.peek().length > before) repaint();
    if (pending.peek()) setTimeout(() => pending.peek() === search && findMore());
  }

  // Takes the standing search's matches until `enough` holds of them or the clock passes
  // `until`, landing it as soon as a match tells where; whether it landed.
  function take(enough: (found: Match[]) => boolean, until: number) {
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
        if (active < 0 && landing && landsOn(next.value, landing.was))
          active = found.length - 1;
      }
      if (enough(found) || performance.now() >= until) break;
    }
    if (found.length && !from) matches.set([...found]);
    if (!landing) return false;
    if (active < 0 && !pending.peek() && found.length)
      active = landing.was ? Math.min(landing.index, found.length - 1) : 0;
    if (active < 0 && pending.peek()) return false;
    const { show } = landing;
    landing = null;
    if (repeatedSearch && !pageSearchOpen(readAtom) && active >= 0)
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
    if (pending.peek() && pageText() !== matchesIn) restart();
    else refreshMatches();
    const enough = (found: Match[]) => (active >= 0 || !landing) && more(found);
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
    const query = matchesFor;
    if (!pageSearchOpen(readAtom) || !query || pageText() === matchesIn) return;
    const current = matches.peek()[active] ?? null;
    find(query, { was: current, index: Math.max(active, 0), show: false });
  }

  function scheduleSearchRefresh() {
    if (refreshScheduled) return;
    refreshScheduled = true;
    setTimeout(() => {
      refreshScheduled = false;
      if (pageSearchOpen(readAtom) && !pending.peek() && pageText() !== matchesIn)
        refreshMatches();
    });
  }

  // Layout invalidation refreshes an active search walk's reading when the page changed
  // under it. The read handed to the shared walk remains a cheap cached lookup.
  function refreshMatchWalk() {
    if (walkPosition()?.kind !== "page-search") return;
    refreshMatches();
    repaint();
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
    const segments = matches.peek()[active];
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
    const exposed = scrollToPassage(segments, "instant");
    record();
    void exposed?.then(record, () => {});
  }

  function moveMatch(direction: Step) {
    settle((found) => direction < 0 || active + 1 < found.length);
    const found = matches.peek();
    if (!found.length) {
      publishSearch();
      return;
    }
    if (stillFinding(active, direction)) {
      publishSearch();
      return getService(Notifications).notice("Searching");
    }
    active = ListNavigation.step(active, found.length - 1, direction);
    const selected = found[active]!;
    publishSearch();
    showMatch();
    const said = beginMatchWalk(matchesFor);
    getService(Notifications).announce(
      `${said}: ${sentence(matchDescription(selected))}`,
    );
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
    closeSelectMode();
    releaseFocus();
    commentOnTarget(target);
    getService(Notifications).announce(`Chosen ${target.label}.`);
  }

  function chooseMatch() {
    settle();
    const segments = matches.peek()[active];
    if (!segments) return;
    repeatedSearch = { query: matchesFor, index: active };
    // Closing the prompt transfers the match to a native selection. Its position stays
    // live until that selection is left, just as a subsequent n/N landing does.
    setSelectMode(false);
    const said = landOnMatch(segments, repeatedSearch.query);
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
    walkPositionLabel("Match", active + 1, matches.peek().length);

  function repeatSearch(direction: Step) {
    const repetition = repeatedSearch;
    if (!repetition) return;
    const { index } = repetition;
    // It steps from where it stood, so the search it starts again lands nowhere.
    if (matchesFor !== repetition.query || pageText() !== matchesIn)
      find(repetition.query, null);
    settle((found) => found.length > index + (direction > 0 ? 1 : 0));
    const found = matches.peek();
    if (!found.length) {
      repeatedSearch = null;
      active = -1;
      getService(Notifications).notice(`No matches left for “${repetition.query}”`);
      return repaint();
    }
    const from = Math.min(index, found.length - 1);
    if (stillFinding(from, direction))
      return getService(Notifications).notice("Searching");
    active = ListNavigation.step(from, found.length - 1, direction);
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

  function matchRange(segments: Match): StaticRange {
    const first = segments[0]!;
    const last = segments.at(-1)!;
    const [startContainer, startOffset] = segmentBounds(first);
    const [, , endContainer, endOffset] = segmentBounds(last);
    return new StaticRange({ startContainer, startOffset, endContainer, endOffset });
  }

  const syncSearchControls = () => {
    const disabled = searchStands(readAtom) ? null : "true";
    keeps(searchPanel.previous, "aria-disabled", disabled);
    keeps(searchPanel.next, "aria-disabled", disabled);
  };

  function publishSearch() {
    syncSearchControls();
    if (!pageSearchOpen(readAtom)) {
      publishedRun = -1;
      publishedRanges = [];
      publishedSnapshot = EMPTY_SEARCH_MATCHES;
      publishPageSearch(EMPTY_PAGE_SEARCH);
      return;
    }
    const found = matches.peek();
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
      finding: pending.peek() !== null,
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
    if (matchesFor && !pending.peek() && pageText() !== matchesIn) {
      scheduleSearchRefresh();
      return;
    }
    const found = matches.peek();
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

  function paintSelectModeHints() {
    if (pageSearchOpen(readAtom)) return paintSearchMatches();
    clearSearchPaint();
    hints.paint();
  }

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
    const segments = matches.peek()[active];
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
    const mouseEvents: readonly ("mousedown" | "mouseup" | "click")[] = [
      "mousedown",
      "mouseup",
      "click",
    ];
    for (const type of mouseEvents) document.addEventListener(type, pressMatch, true);
    searchPanel.previous.addEventListener("click", () => {
      if (searchStands(readAtom)) moveMatch(-1);
    });
    searchPanel.next.addEventListener("click", () => {
      if (searchStands(readAtom)) moveMatch(1);
    });
    syncSearchControls();
    hints.mount();
    document.addEventListener(LAYOUT, refreshMatchWalk);
  }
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
    choosing: choosingTarget,
    paintSelectModeHints,
    selectModeOpen,
    pageSearchOpen,
    search,
    closeSelectMode,
    mount,
    pressRow,
  };
}
