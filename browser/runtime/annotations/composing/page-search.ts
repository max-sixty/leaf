/* Page search: `/` finds words anywhere on the page, from the page itself or over Select
 * mode's letters, which Escape then returns to. The floating panel's field takes the
 * words, `Tab` and `Shift+Tab` step through the matches, and Enter or a press on the
 * marked match selects it. An accepted search stays, so its place still shows and `n` and
 * `N` go on from it. Escape gives back the words the user had selected.
 *
 * The first match that opens another of the page's tabs adds an entry to the history,
 * and later matches rename it, so one Back returns the user to where they opened the
 * search, or pressed `n` (records/history.js). Back while the box is open closes it, and
 * `n` goes on with its words.
 *
 * The search opens as soon as Leaf hears keys, while the page's scripts may still be
 * loading, and finds again as they draw. Until they have run, a comment can't quote the
 * page's words, so Enter and a press on the marked match do nothing: the box stays and
 * takes what the user types next.
 *
 * `search` is the search's whole state, which `PageFinder` alone writes, and every match
 * comes from one reading of the page, in the task that asks. A change to the page's words
 * is answered a task later, so several changes find once. Until then a match in the list
 * can have left the page: a press that steps or selects finds again first (`refresh`), and
 * the walk and a press on the marked match ask `segmentsStand` (readings/resolved-target.js).
 *
 * The marks, the count, the walk's pips and what widgets read (`PageSearch`) all derive
 * from that one state. */
import {
  Atom,
  AtomRegistry,
  Command,
  Context,
  Effect,
  Equal,
  FiberHandle,
  Html,
  Layer,
  ListNavigation,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect.js";
import { sameSegments } from "../../readings/resolved-target.js";
import { unhandledRunner } from "../../base/effect-runtime.js";
import { objectIds } from "../../base/ids.js";
import { coarsePointer } from "../../base/pointer.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { sameFields } from "../../base/snapshot.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { closeNativeLayer, landAtReading } from "../../readings/focus-return.js";
import type { NavigationStep } from "../../dom/arrival-plan.js";
import { nearObserver } from "../../dom/geometry.js";
import type { Step } from "../../dom/keyboard/bindings.js";
import { keyLocation } from "../../dom/keyboard/key-location.js";
import {
  runsIf,
  type KeyAddress,
  type KeyRow,
  type KeyScope,
} from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { sayKeys } from "../../dom/keyboard/shown-keys.js";
import {
  holdsRange,
  pageRange,
  selectEnds,
  selectionAtom,
} from "../../dom/native-selection.js";
import {
  pageModeHandBack,
  PageModes,
  isPageModeActive,
  takeHandBack,
  type PageMode,
} from "../../dom/page-modes.js";
import { inputCount } from "../../dom/user-inputs.js";
import { contents, registered } from "../../lib/effect-helpers.js";
import { syncAttrMap } from "../../shared/dom-diff.js";
import { type ClipCache, inFront, shownRect } from "../../dom/geometry.js";
import { hasArea } from "../../lib/rect.js";
import { holds, intersect } from "../../shared/rect.js";
import {
  closestAcross,
  closings,
  drawn,
  holdingElement,
  isNativeLayer,
  renderedParent,
  renderedUnder,
  skipped,
  skipper,
} from "../../shared/shadow-tree.js";
import { drawingWidget } from "../../base/widget-roots.js";
import { isWidgetTag, widgetDataOf } from "../../base/ui-marks.js";
import {
  addressedElement,
  anchoringIsReady,
  revealAddressed,
} from "../../readings/anchor-resolution.js";
import { PAGE_OUTPUT_SCOPE } from "../../state/page-source.js";
import { widgetMetaAtom } from "../../state/widget-output.js";
import { exposes } from "../../readings/key-badges/exposes.js";
import { segmentsStand } from "../../readings/resolved-target.js";
import {
  passageStart,
  rangeOf,
  segmentBounds,
  segmentPieces,
  segmentsBox,
} from "../../readings/passage-geometry.js";
import { contextAround, pageMatches } from "../../readings/passage-search.js";
import {
  DATUM,
  PageWalk,
  quoteFrom,
  wholePage,
  type PageReading,
  type Segment,
} from "../../readings/passages.js";
import { leaveCommand, placeHere } from "../../records/dialog-opening.js";
import { History } from "../../records/history.js";
import {
  CLICKABLE_PIPS_AT_MOST,
  PLAIN,
  type StopMark,
} from "../../records/walk-pips.js";
import { beginWalk, walkPositionLabel } from "../../records/walk-position.js";
import {
  EMPTY_PAGE_SEARCH,
  EMPTY_SEARCH_MATCHES,
  type PageSearchState,
} from "../../state/page-search.js";
import { Notifications, type FieldPress } from "../../transport/notifications.js";
import { CommentBox } from "./box.js";
import { raiseSelection } from "./page-selection.js";
import {
  pickerMeasureLayer,
  selectDoor,
  selectKeys,
  SelectMode,
} from "./select-mode.js";
import { AnchorTravel } from "../../records/app-services.js";

const SEARCH_MATCH = "lf-search-match";
const SEARCH_ACTIVE = "lf-search-active";
const NEXT_MATCH: FieldPress = Object.freeze({
  action: "next-match",
  command: "page.search.next",
});

// ---------- the search ----------

type Match = readonly Segment[];
type Search = Readonly<{
  query: string;
  /** The reading of the page `found` is from. */
  reading: PageReading | null;
  /** The matches in reading order, and each one's words as a range. */
  found: readonly Match[];
  ranges: readonly StaticRange[];
  /** The match the user stands on, or -1. */
  active: number;
}>;
const NONE: Search = Object.freeze({
  query: "",
  reading: null,
  found: [],
  ranges: EMPTY_SEARCH_MATCHES,
  active: -1,
});
const search = createStateAtom<Search>(NONE);

/** The key scope the search's field names. */
export const PAGE_SEARCH = "page-search";
/** Whether page search stands, which takes the floating panel's field. */
export const pageSearchOpen = (get: AtomRead) => isPageModeActive(get, "page-search");
/** The search as widgets read it. Stepping keeps `matches` the same list. */
export const PageSearch: UiAtom.Shared<"PageSearch", PageSearchState> = UiAtom.share(
  Atom.make((get): PageSearchState => {
    if (!pageSearchOpen(get)) return EMPTY_PAGE_SEARCH;
    const { query, active, ranges } = get(search.atom);
    return { open: true, query, active, matches: ranges };
  }).pipe(Atom.withEquality<PageSearchState>(sameFields)),
  { name: "PageSearch" },
);
const searchStands = (get: AtomRead) => get(search.atom).found.length > 0;
/** Whether a step has a match to go to. */
export const SearchSteps = UiAtom.share(Atom.make(searchStands), {
  name: "SearchSteps",
});

// ---------- a match ----------

const staticRange = (from: Segment, to: Segment) => {
  const [startContainer, startOffset] = segmentBounds(from);
  const [, , endContainer, endOffset] = segmentBounds(to);
  return new StaticRange({ startContainer, startOffset, endContainer, endOffset });
};
const matchRange = (segments: Match) => staticRange(segments[0]!, segments.at(-1)!);
// A range for each segment, so a mark never covers words the match skips.
const matchRanges = (segments: Match) =>
  segments
    .filter(({ start, end }) => end > start)
    .map((segment) => staticRange(segment, segment));

// Whether any of a match's lines shows, clipped by what clips its own block.
function matchShows(segments: Match) {
  const clips: ClipCache = new Map();
  return segmentPieces(segments).some(({ segment, block, lines }) => {
    const holder = segment.node.parentElement;
    const clip = block && !(holder && skipped(holder)) && shownRect(block, clips);
    return (
      clip &&
      lines.some((box) => {
        const seen = inFront(intersect(box, clip), block);
        return seen && hasArea(seen) && exposes(null, seen);
      })
    );
  });
}
function selectionIs(segments: Match) {
  const selection = getSelection();
  if (!holdsRange(selection)) return false;
  const selected = pageRange(selection);
  const match = rangeOf(segments);
  return (
    selected.startContainer === match.startContainer &&
    selected.startOffset === match.startOffset &&
    selected.endContainer === match.endContainer &&
    selected.endOffset === match.endOffset
  );
}

const WORD = /[\p{L}\p{N}]/u;
// The match in the words around it. One inside a word, as "the" in "rather", reads back
// as the word; one at a text node's edge is parted by a space.
function describe(segments: Match, reading: PageReading) {
  const { before, after } = contextAround(reading, segments);
  const first = segments[0]!;
  const last = segments.at(-1)!;
  const inWord = (data: string, at: number) =>
    at > 0 && at < data.length && WORD.test(data[at - 1]!) && WORD.test(data[at]!);
  const lead = before && `…${before}${inWord(first.node.data, first.start) ? "" : " "}`;
  const tail = after && `${inWord(last.node.data, last.end) ? "" : " "}${after}…`;
  return `${lead}${quoteFrom(segments)}${tail}`;
}
const sentence = (words: string) => (/[.!?…]$/u.test(words) ? words : `${words}.`);

// ---------- what follows the search ----------

// WebKit walks a highlight's ranges for each one added, so a letter found 90,000 times held
// the page for ten seconds. It takes them all at once, where Chromium, which adds quickly,
// refuses a call of so many arguments.
function highlightOf(ranges: readonly AbstractRange[]) {
  try {
    return new Highlight(...ranges);
  } catch {
    const all = new Highlight();
    for (const range of ranges) all.add(range);
    return all;
  }
}

type Marks = Pick<Search, "found" | "active">;
/** Marks an open search's matches, for as long as the document's root stands. */
export const searchMarksLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const holders = syncAttrMap(RUNTIME_PAINT_ATTRIBUTE.searchWords);
    let painted: Marks = NONE;
    let all = new Highlight();
    const holding = new Map<Element, string>();
    // The matches in words the browser doesn't draw, each marked once a box holding it
    // that isn't drawn either nears the window (browser/browser-support.md, "A highlight
    // over words WebKit doesn't draw"). Two boxes are watched for each: the outermost,
    // and the one holding the words, since an element that is `display: contents` never
    // has a box.
    const undrawn = new Map<Element, StaticRange[]>();
    const near = nearObserver((entries) => {
      const due = new Set<StaticRange>();
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        near.unobserve(target);
        for (const range of undrawn.get(target) ?? []) due.add(range);
        undrawn.delete(target);
      }
      if (!due.size) return;
      for (const range of due) if (marksNow(range)) all.add(range);
      holders(new Map(holding));
    });
    // Whether the browser draws the words of `range`, which otherwise waits.
    const marksNow = (range: StaticRange) => {
      const element = holdingElement(range.startContainer);
      if (!element) return true;
      if (!skipped(element)) {
        holding.set(element, "");
        return true;
      }
      let outermost = element;
      for (let at = renderedParent(element); at && !drawn(at); at = renderedParent(at))
        outermost = at;
      for (const box of new Set([outermost, element])) {
        if (undrawn.has(box)) undrawn.get(box)!.push(range);
        else {
          undrawn.set(box, [range]);
          near.observe(box);
        }
      }
      return false;
    };
    const paint = ({ found, active }: Marks) => {
      if (found !== painted.found) {
        near.disconnect();
        undrawn.clear();
        holding.clear();
        const ranges = found.flatMap(matchRanges).filter(marksNow);
        all = Object.assign(highlightOf(ranges), { priority: 4 });
        holders(new Map(holding));
        if (found.length) CSS.highlights.set(SEARCH_MATCH, all);
        else CSS.highlights.delete(SEARCH_MATCH);
      }
      const current = found[active];
      if (current && current !== painted.found[painted.active]) {
        const ranges = matchRanges(current);
        // The step draws these words, so they don't wait to come near.
        const unheld = ranges
          .map(({ startContainer }) => holdingElement(startContainer))
          .filter((element) => element && !holding.has(element));
        for (const element of unheld) holding.set(element!, "");
        if (unheld.length) holders(new Map(holding));
        CSS.highlights.set(
          SEARCH_ACTIVE,
          Object.assign(new Highlight(...ranges), { priority: 5 }),
        );
      } else if (!current) CSS.highlights.delete(SEARCH_ACTIVE);
      painted = { found, active };
    };
    yield* registered(() =>
      registry.subscribe(
        Atom.make((get): Marks => (pageSearchOpen(get) ? get(search.atom) : NONE)),
        paint,
        { immediate: true },
      ),
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => paint(NONE)));
  }),
);

// ---------- keys ----------

const searchDoor = (get: AtomRead): KeyRow => ({
  command: "page.search.open",
  title: "search page",
  keys: ["/"],
  does: runsIf(!pageSearchOpen(get)),
});
const stepRow = (get: AtomRead, direction: "next" | "previous"): KeyRow => ({
  command: `page.search.match.${direction}`,
  title: `Go to the ${direction} search match`,
  keys: [direction === "next" ? "Tab" : "Shift+Tab"],
  repeat: true,
  travels: true,
  does: runsIf(searchStands(get)),
});
// With no search to repeat, the press says so (dom/keyboard/AGENTS.md, "Page grammar").
const repeatRow = (get: AtomRead, direction: "next" | "previous"): KeyRow => ({
  command: `page.search.${direction}`,
  title: `${direction} match`,
  keys: [direction === "next" ? "n" : "Shift+n"],
  repeat: true,
  travels: true,
  does: runsIf(!pageSearchOpen(get)),
});
const scopes = Atom.make((get): readonly KeyScope[] => {
  const page: KeyScope = {
    scope: "page",
    stands: "page",
    title: null,
    rows: [
      selectDoor(get),
      // A finger can select words it sees, but not find them on a long page.
      {
        ...searchDoor(get),
        touch: { words: "Search page", retains: true },
      },
      repeatRow(get, "next"),
      repeatRow(get, "previous"),
    ],
  };
  const selecting = isPageModeActive(get, "select-mode");
  if (pageSearchOpen(get))
    return [
      page,
      {
        scope: PAGE_SEARCH,
        // Every key is the search's while the user is in its field. Once they step out,
        // the page's keys work, and a box they write in keeps its Enter and Escape.
        ...(get(keyLocation).on.includes(PAGE_SEARCH)
          ? { stands: "over", claims: "all" }
          : { stands: "page" }),
        title: "In page search",
        mode: { says: "In page search", exit: "targeting.back" },
        rows: [
          {
            command: "page.search.match.select",
            title: "select match",
            keys: ["Enter"],
            travels: true,
            does:
              !anchoringIsReady(get) && searchStands(get)
                ? "pending"
                : runsIf(searchStands(get)),
          },
          stepRow(get, "next"),
          stepRow(get, "previous"),
          {
            command: "targeting.back",
            title: selecting ? "back to hints" : "close search",
            keys: ["Escape"],
            does: "runs",
          },
        ],
      },
    ];
  return selecting ? [page, selectKeys(get, searchDoor(get))] : [page];
}).pipe(Atom.withEquality(Equal.equals));

/** A press of one of Select mode's or page search's rows, with the key that pressed it. */
export class PressPicker extends Command.Service<PressPicker>()("leaf/PressPicker", {
  args: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
}) {}
/** The words the page's search finds, as the panel's field takes them. */
export class SearchPage extends Command.Service<SearchPage>()("leaf/SearchPage", {
  args: { value: Schema.String },
}) {}
const ReturnFocus = leaveCommand("PickerKeys.returnFocus", () => {
  const owed = takeHandBack();
  return owed && { places: [owed.opener], from: null, ...owed };
});
const PickerKeysMessage = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
  Left: {},
});
/** Select mode's and page search's keys, and the user's return to the control they entered
 *  a mode from, once its way out has drawn. */
export const PickerKeys = Html.component({
  name: "PickerKeys",
  model: Schema.Null,
  message: PickerKeysMessage,
  reads: {
    scopes: UiAtom.share(scopes, { name: "PickerScopes" }),
    left: {
      provider: UiAtom.share(
        Atom.make((get) => get(pageModeHandBack) !== null),
        { name: "PageModeLeft", schema: Schema.Boolean },
      ),
      onChange: (left) => (left ? PickerKeysMessage.Left() : undefined),
    },
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { command, binding }) => $.run(PressPicker.make({ command, binding })),
    Left: ($) => $.run(ReturnFocus.make({})),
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

// ---------- the finder ----------

type PageFinderService = Readonly<{
  open: () => void;
  back: () => void;
  find: (query: string) => void;
  step: (direction: Step) => void;
  /** Selects the match the user stands on, and closes the search. */
  choose: () => void;
  /** Steps from the last match chosen, in a search open or closed since. */
  repeat: (direction: Step) => void;
  /** Takes the search off the page, which `n` can still repeat. */
  clear: () => void;
}>;
export class PageFinder extends Context.Service<PageFinder, PageFinderService>()(
  "leaf/PageFinder",
) {
  static readonly layer = Layer.effect(
    PageFinder,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const read: AtomRead = (atom) => registry.get(atom);
      const walk = yield* PageWalk;
      const modes = yield* PageModes;
      const selectMode = yield* SelectMode;
      const comment = yield* CommentBox;
      const travel = yield* AnchorTravel;
      const history = yield* History;
      const say = yield* Notifications;
      // The travel to a match, which running `Effect.void` there stops.
      const showing = yield* FiberHandle.make<void>();
      const runShowing = yield* FiberHandle.runtime(showing)<never>().pipe(
        Effect.map(unhandledRunner),
      );
      // The last match chosen, which `n` goes on from even after a later search was
      // canceled.
      let accepted: Readonly<{ query: string; index: number }> | null = null;
      // Whether the search closing now stays, as its match is chosen.
      let keeps = false;
      // The popover a step opened to show its match, such as a side list's drawer. It
      // stands over the page's words, so it closes as a later step goes elsewhere or the
      // search is canceled. The maintainer may reverse this call.
      let openedPopover: Element | null = null;
      // What selects the words the user had selected as the search opened, whose field
      // takes the browser's one selection.
      let reselect: (() => void) | null = null;
      // Where the user stood as the open search began, and the history entry they were on.
      let departure: Readonly<{ at: string | null; step: NavigationStep }> | null =
        null;
      // The history entry a match in another tab added, which later matches rename.
      let added: string | null = null;

      const closePopover = (keep: Node | null = null) => {
        const popover = openedPopover;
        if (!popover || (keep && renderedUnder(keep, popover))) return;
        openedPopover = null;
        if (isNativeLayer(popover)) closeNativeLayer(popover as HTMLElement);
      };
      const layersOver = (node: Node) => {
        const layers: Element[] = [];
        for (let at = renderedParent(node); at; at = renderedParent(at))
          if (isNativeLayer(at)) layers.push(at);
        return layers;
      };
      // Shows a match, and says whether it stands drawn. One in the words a widget keeps for
      // a place it hasn't drawn has the widget draw that place first, is found again on the
      // line the widget drew for it, and is handed to `arrive` there.
      const show = (shown: Match, arrive: (match: Match) => void = () => {}) => {
        const kept = keptLine(shown);
        runShowing(
          Effect.gen(function* () {
            closePopover(shown[0]!.node);
            if (!kept && matchShows(passageStart(shown))) return;
            const before = new Set(layersOver(shown[0]!.node));
            const from = placeHere();
            const { hash } = location;
            const leaving =
              from === added
                ? null
                : departure?.at === from
                  ? departure.step
                  : history.prepareNavigationStep();
            const inputs = inputCount(read);
            const stands = () => inputCount(read) === inputs;
            const segments = kept
              ? yield* Effect.promise(() => drawnMatch(kept, stands))
              : shown;
            // Read again once shown, since opening one box can make another a closed
            // popover, as a tab does the drawer in it.
            const record = () => {
              openedPopover =
                layersOver((segments ?? shown)[0]!.node).findLast(
                  (layer) => !before.has(layer),
                ) ?? openedPopover;
              if (!leaving || location.hash === hash || placeHere() !== from) return;
              leaving.plan(null);
              leaving.commit();
              added = placeHere();
            };
            if (!segments) return;
            const traveled = travel.showMatch(segments);
            record();
            if (kept) arrive(segments);
            yield* Effect.ignore(Effect.tryPromise(() => traveled));
            record();
          }),
        );
        return !kept;
      };

      const look = (query: string): Search => {
        const reading = wholePage();
        const found = pageMatches(query);
        const ranges = Object.freeze(found.map(matchRange));
        return { query, reading, found, ranges, active: -1 };
      };
      // What tells of a widget, where it has one, which row an offset in the words it keeps
      // for rows not drawn is on.
      const addressIn = (at: Element) =>
        isWidgetTag(at) ? read(widgetMetaAtom(at.localName))?.addressAt : undefined;
      // Whether such a widget has closed the place a match stands in, as a diff closes a
      // file, rather than the author's tab or disclosure around the widget. Travel opens
      // it, for the file's name too, so typing leaves it to a step.
      const waiting = () => {
        const known = new Map<Element, boolean>();
        return (match: Match) => {
          const parent = match[0]!.node.parentElement!;
          let waits = known.get(parent);
          if (waits !== undefined) return waits;
          let closed = false;
          let at: Element | null = parent;
          for (; at && !addressIn(at); at = renderedParent(at))
            closed ||= closings(at).length > 0;
          waits = closed && at !== null;
          known.set(parent, waits);
          return waits;
        };
      };
      // How far down the window a match ends. Words that wait for the window or for a step
      // to be drawn end with the drawn box around them, since asking theirs lays them out.
      const bottomOf = (match: Match, waits: boolean) => {
        let box = skipper(match[0]!.node.parentElement!);
        if (!box || (getComputedStyle(box).contentVisibility !== "auto" && !waits))
          return segmentsBox(match).bottom;
        while (!drawn(box)) box = renderedParent(box) ?? document.body;
        return box.getBoundingClientRect().bottom;
      };
      // Words land on the first match from the top of the window down, else the first on the
      // page, passing over a widget's closed places, which a step opens and typing doesn't.
      const firstOf = (found: readonly Match[]) => {
        const waits = waiting();
        const below = found.findIndex(
          (match) => !waits(match) && bottomOf(match, false) > 0,
        );
        return below < 0 ? found.findIndex((match) => !waits(match)) : below;
      };
      // The match a step goes to from none: on from the top of the window, or back from it.
      const fromHere = (found: readonly Match[], direction: Step) => {
        const waits = waiting();
        const below = found.findIndex((match) => bottomOf(match, waits(match)) > 0);
        if (direction > 0) return Math.max(below, 0);
        return (below > 0 ? below : found.length) - 1;
      };
      // Finds the matches again where the page's words have changed, with the user on the
      // match they stood on, or where that has gone, on the one at its place.
      const refreshed = (): Search => {
        const stood = read(search.atom);
        const { query, reading, found, active } = stood;
        if (!query || !pageSearchOpen(read) || reading === wholePage()) return stood;
        const now = look(query);
        const was = found[active];
        const at = was ? now.found.findIndex((match) => sameSegments(match, was)) : -1;
        const beside = was
          ? Math.min(active, now.found.length - 1)
          : firstOf(now.found);
        return { ...now, active: at < 0 ? beside : at };
      };
      const refresh = () => search.set(refreshed());
      // Each change is heard in the task that made it, and answered in a later one, when
      // the first of them finds again and the rest find nothing stale.
      yield* Stream.runForEach(walk.changes, () =>
        pageSearchOpen(read)
          ? Effect.andThen(Effect.yieldNow, Effect.sync(refresh))
          : Effect.void,
      ).pipe(Effect.forkScoped({ startImmediately: true }));

      // The line of a widget's place not yet drawn that a match stands on: the key the widget
      // will draw it under (`WidgetMeta["addressAt"]`), and how many matches it holds
      // before this one.
      const keptLine = (match: Match) => {
        const { node, start } = match[0]!;
        const item = closestAcross(node, DATUM);
        const widget = item && drawingWidget(item);
        const line =
          widget &&
          addressIn(widget)?.(
            item.getAttribute("data-lf-item")!,
            start,
            widgetDataOf(widget),
          );
        if (!line) return null;
        const along = read(search.atom).found.filter(
          ([first]) =>
            first!.node === node && first!.start >= line.start && first!.start < start,
        ).length;
        return { widget, key: line.key, along };
      };
      // Has the widget draw that line, and finds the match there again. None where the user
      // has acted since.
      const drawnMatch = async (
        { widget, key, along }: NonNullable<ReturnType<typeof keptLine>>,
        stands: () => boolean,
      ) => {
        const { query } = read(search.atom);
        const named = { id: widget.id, scope: PAGE_OUTPUT_SCOPE };
        await revealAddressed(widget, named, key, stands);
        const line = stands() && addressedElement(widget, key);
        if (!line) return null;
        const now = look(query);
        const on = now.found.flatMap(([first], index) =>
          renderedUnder(first!.node, line) ? [index] : [],
        );
        const active = on[along] ?? on[0];
        if (active === undefined) return null;
        search.set({ ...now, active });
        if (accepted?.query === query) accepted = { query, index: active };
        return now.found[active]!;
      };

      const matchId = objectIds();
      // Where the search's walk stands. An open search owns its marked match; an accepted one
      // owns the selection made from it, and leaving that ends the walk.
      const walkStands = (get: AtomRead) => {
        const { found, active, reading } = get(search.atom);
        const segments = found[active];
        if (!segments || !segmentsStand(segments)) return null;
        if (!pageSearchOpen(get)) {
          get(selectionAtom);
          if (!selectionIs(segments)) return null;
        }
        return {
          target: matchId(segments),
          destination: (index: number) => matchId(found[index]!),
          position: active + 1,
          total: found.length,
          noun: "Match",
          qualifier: "",
          marks:
            found.length > CLICKABLE_PIPS_AT_MOST
              ? undefined
              : found.map((match): StopMark => ({
                  ...PLAIN,
                  ...(segmentsStand(match) && { label: describe(match, reading!) }),
                })),
        };
      };
      const beginMatchWalk = (press: FieldPress | null = null) => {
        const { query, active, found } = read(search.atom);
        return (
          beginWalk("page-search", walkStands, {
            press,
            jump: (index) => jump(query, index),
          }) ?? walkPositionLabel("Match", active + 1, found.length)
        );
      };
      const land = (segments: Match) => {
        const first = segments[0]!;
        const last = segments.at(-1)!;
        // A selection alone says where Tab starts in Firefox only, and until Escape
        // clears it.
        landAtReading(renderedParent(first.node));
        selectEnds([first.node, first.start], [last.node, last.end]);
        raiseSelection(comment);
        return beginMatchWalk(NEXT_MATCH);
      };
      // Stands the search on the match at `index`, with the user on it where it `lands`.
      const goTo = (index: number, lands: boolean) => {
        const segments = read(search.atom).found[index]!;
        search.set({ ...read(search.atom), active: index });
        const arrive = (match: Match) => {
          const said = lands ? land(match) : beginMatchWalk();
          say.announce(
            `${said}: ${sentence(describe(match, read(search.atom).reading!))}`,
          );
        };
        if (show(segments, arrive)) arrive(segments);
      };
      const jump = (query: string, index: number) => {
        const now = read(search.atom);
        if (now.query !== query || now.reading !== wholePage()) return;
        if (!now.found[index]) return;
        if (accepted?.query === query) accepted = { query, index };
        goTo(index, true);
      };

      const clear = () => {
        runShowing(Effect.void);
        closePopover();
        search.set(NONE);
      };
      const mode: PageMode = {
        id: "page-search",
        nestsIn: ["design", "select-mode"],
        keepsView: true,
        ended: () => {
          departure = null;
          reselect = null;
          if (keeps) return;
          added = null;
          clear();
        },
      };
      window.navigation?.addEventListener(
        "currententrychange",
        ({ navigationType }) => {
          if (navigationType !== "traverse" || !pageSearchOpen(read)) return;
          const { query, active } = read(search.atom);
          if (query) accepted = { query, index: Math.max(active, 0) };
          modes.leave("page-search");
          modes.leave("select-mode");
        },
        { signal: yield* Effect.abortSignal },
      );

      const accept = (now: Search) => {
        const { query, active, found } = now;
        const standing = found[active]!;
        const arrive = (match: Match) => {
          const described = sentence(describe(match, read(search.atom).reading!));
          const said = `${land(match)}: ${described} Selected.`;
          say.announce((get) => `${said} ${sayKeys(get, SELECTED_SAID)}`);
        };
        accepted = { query, index: active };
        keeps = true;
        let here = false;
        Atom.batch(() => {
          search.set(now);
          // A match the page drew since the words were typed hasn't been shown.
          here = show(standing, arrive);
          modes.leave("page-search");
          modes.leave("select-mode");
        });
        keeps = false;
        if (here) arrive(standing);
      };

      return PageFinder.of({
        clear,
        open: () => {
          clear();
          reselect = history.keepSelectionAcross();
          departure = { at: placeHere(), step: history.prepareNavigationStep() };
          added = null;
          modes.enter(mode);
          say.announce("Search the page.");
        },
        back: () => {
          const over = isPageModeActive(read, "select-mode");
          const after = reselect;
          modes.leave("page-search", { back: !over, after });
          if (over) {
            selectMode.resume();
            after?.();
          } else say.announce("Page search closed.");
        },
        find: (query) => {
          if (!query) return clear();
          const now = look(query);
          const active = firstOf(now.found);
          search.set({ ...now, active });
          if (now.found[active]) show(now.found[active]);
        },
        step: (direction) => {
          refresh();
          const { found, active } = read(search.atom);
          if (!found.length) return;
          const next =
            active < 0
              ? fromHere(found, direction)
              : ListNavigation.step(active, found.length - 1, direction);
          goTo(next, false);
        },
        // Where the page no longer has the match, it selects none in its place, and the
        // count says where the user stands instead.
        choose: () => {
          if (!anchoringIsReady(read)) return;
          const was = read(search.atom);
          const now = refreshed();
          if (now.active < 0 && now.found.length)
            return accept({ ...now, active: fromHere(now.found, 1) });
          const stood = was.found[was.active];
          const standing = now.found[now.active];
          if (stood && standing && sameSegments(standing, stood)) accept(now);
          else search.set(now);
        },
        repeat: (direction) => {
          if (!accepted) {
            say.notice("No search to repeat");
            return;
          }
          const { query, index } = accepted;
          const now = read(search.atom);
          if (now.query !== query || now.reading !== wholePage())
            search.set(look(query));
          const last = read(search.atom).found.length - 1;
          if (last < 0) {
            accepted = null;
            say.notice(`No matches left for “${query}”`);
            return;
          }
          const next = ListNavigation.step(Math.min(index, last), last, direction);
          accepted = { query, index: next };
          goTo(next, true);
        },
      });
    }),
  );
}
// What a chosen match says the user can do next.
const SELECTED_SAID = ({ scope, command }: KeyAddress) =>
  scope === "page" &&
  ["page.search.next", "page.search.previous", "comment.create"].includes(command);

/** What the keys, the panel's field and its steps ask of the two modes. */
export const pickerLayer = Layer.mergeAll(
  pickerMeasureLayer,
  PressPicker.toLayer(
    Effect.gen(function* () {
      const finder = yield* PageFinder;
      const selectMode = yield* SelectMode;
      const press = (command: string, binding: string | null) => {
        switch (command) {
          case "select.mode.open":
            finder.clear();
            return selectMode.open(binding === null && coarsePointer.matches);
          case "page.search.open":
            return finder.open();
          case "page.search.next":
            return finder.repeat(1);
          case "page.search.previous":
            return finder.repeat(-1);
          case "page.search.match.select":
            return finder.choose();
          case "page.search.match.next":
            return finder.step(1);
          case "page.search.match.previous":
            return finder.step(-1);
          case "targeting.back":
            return pageSearchOpen(readAtom) ? finder.back() : selectMode.back();
          default:
            return selectMode.press(command, binding);
        }
      };
      return ({ command, binding }) => Effect.sync(() => press(command, binding));
    }),
  ),
  SearchPage.toLayer(
    Effect.map(
      PageFinder,
      ({ find }) =>
        ({ value }) =>
          Effect.sync(() => find(value.trim())),
    ),
  ),
);

/** Whether a mouse press lands on the marked match, which it selects as Enter does, since a
 *  phone's keyboard may offer no Enter (pointer-claim.js). It lands only through the block
 *  that holds the words, so a control painted over them keeps its own presses. */
export const onMarkedMatch = (event: MouseEvent) => {
  const { found, active } = search.peek();
  const segments = found[active];
  if (!pageSearchOpen(readAtom) || event.button !== 0) return false;
  if (!segments || !segmentsStand(segments)) return false;
  const path = event.composedPath();
  return segmentPieces(segments).some(
    ({ block, lines }) =>
      block &&
      path.includes(block) &&
      lines.some((line) => holds(line, event.clientX, event.clientY)),
  );
};
