/* Page search: `/` finds words anywhere on the page, from the page itself or over Select
 * mode's letters, which Escape then returns to. The floating panel's field takes the
 * words, `Tab` and `Shift+Tab` step through the matches, and Enter or a press on the
 * marked match selects it. An accepted search stays, so its place still shows and `n` and
 * `N` go on from it.
 *
 * `search` is the search's whole state, which `PageFinder` alone writes. One fiber finds
 * the matches (`seek`), a slice at a time with the page free between slices, since a query
 * can match a million times. The first slice comes in the keystroke's own task. New words,
 * or a change to the page, replace that fiber. After a change to the page the list, its
 * marks and the match the user stands on stay until that match is found again, so a match
 * in the list can have left the page, and whoever acts on one or reads it aloud asks
 * `matchIsRangeable` first.
 *
 * A step waits, in a fiber of its own, until it can be answered as it would be with every
 * match in. A newer press replaces a step that waits, and the count shows the wait.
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
  PubSub,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { unhandledRunner } from "../../base/effect-runtime.js";
import { objectIds } from "../../base/ids.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { sameFields } from "../../base/snapshot.js";
import {
  type AtomRead,
  createStateAtom,
  firstReading,
  readAtom,
} from "../../base/state-atom.js";
import { landAtReading } from "../../dom/focus-layers.js";
import type { Step } from "../../dom/keyboard/bindings.js";
import type { KeyAddress, KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { sayKeys } from "../../dom/keyboard/shown-keys.js";
import { closeNativeLayer } from "../../dom/layer-stack.js";
import { selectEnds, selectionAtom } from "../../dom/native-selection.js";
import {
  pageModeHandBack,
  PageModes,
  pageModeStands,
  type PageMode,
} from "../../dom/page-modes.js";
import { onUserInput } from "../../dom/user-inputs.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { AnchorTravel } from "../../features/anchor-travel.js";
import { contents, registered } from "../../lib/effect-helpers.js";
import { holdWords } from "../../lib/keeps.js";
import { holds } from "../../lib/rect.js";
import {
  isNativeLayer,
  renderedParent,
  renderedUnder,
  skipped,
} from "../../lib/shadow-tree.js";
import { anchoringIsReady } from "../../readings/anchor-resolution.js";
import { targetBoxes } from "../../readings/key-badges/target-boxes.js";
import {
  passageStart,
  rangeOf,
  segmentBounds,
  segmentPieces,
  segmentsBox,
} from "../../readings/passage-geometry.js";
import { contextAround, pageMatches } from "../../readings/passage-search.js";
import {
  PageWalk,
  quoteFrom,
  spanIn,
  wholePage,
  type PageReading,
  type Segment,
} from "../../readings/passages.js";
import { leaveCommand } from "../../records/dialog-opening.js";
import { CLICKABLE_PIPS_AT_MOST, type StopMark } from "../../records/walk-pips.js";
import { beginWalk, walkPositionLabel } from "../../records/walk-position.js";
import {
  EMPTY_PAGE_SEARCH,
  EMPTY_SEARCH_MATCHES,
  type PageSearchState,
} from "../../state/page-search.js";
import { Notifications, type FieldPress } from "../../transport/notifications.js";
import { raiseSelection } from "./page-selection.js";
import {
  pickerMeasureLayer,
  selectDoor,
  selectKeys,
  SelectMode,
} from "./select-mode.js";

const SEARCH_MATCH = "lf-search-match";
const SEARCH_ACTIVE = "lf-search-active";
// How long a slice finds matches before the page may draw.
const SLICE_MS = 8;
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
  /** The reading still being searched. */
  finding: PageReading | null;
  /** The press waiting for the search, if one is. */
  waits: object | null;
}>;
const NONE: Search = Object.freeze({
  query: "",
  reading: null,
  found: [],
  ranges: EMPTY_SEARCH_MATCHES,
  active: -1,
  finding: null,
  waits: null,
});
const search = createStateAtom<Search>(NONE);

/** Whether page search stands, which takes the floating panel's field. */
export const pageSearchOpen = (get: AtomRead) => pageModeStands(get, "page-search");
/** The search as widgets read it. Stepping keeps `matches` the same list. */
export const PageSearch: UiAtom.Shared<"PageSearch", PageSearchState> = UiAtom.share(
  Atom.make((get): PageSearchState => {
    if (!pageSearchOpen(get)) return EMPTY_PAGE_SEARCH;
    const { query, finding, active, ranges } = get(search.atom);
    return { open: true, query, finding: finding !== null, active, matches: ranges };
  }).pipe(Atom.withEquality<PageSearchState>(sameFields)),
  { name: "PageSearch" },
);
const searchStands = (get: AtomRead) => {
  const { found, finding } = get(search.atom);
  return found.length > 0 || finding !== null;
};
/** Whether a step has a search to answer it. */
export const SearchSteps = UiAtom.share(Atom.make(searchStands), {
  name: "SearchSteps",
});
/** Whether a press waits for the search. */
export const SearchWaits = UiAtom.share(
  Atom.make((get) => get(search.atom).waits !== null),
  { name: "SearchWaits" },
);
/** The page's search asked for, standing already or not, which the floating panel's view
 *  hears to clear its field and land the user in it. */
export class PageSearchAsks extends Context.Service<
  PageSearchAsks,
  PubSub.PubSub<void>
>()("leaf/PageSearchAsks") {}

// ---------- a match ----------

// Whether a match's segments still stand where the search found them.
const matchIsRangeable = (segments: Match) =>
  segments.length > 0 &&
  segments.every(
    ({ node, start, end }) =>
      node.isConnected && start >= 0 && start <= end && end <= node.length,
  );
// Whether the page still says a match's words where `reading` had them.
const stillSaid = (segments: Match, reading: PageReading) => {
  const now = wholePage();
  const said = (page: PageReading) => page.raw.slice(...spanIn(page, segments));
  return (
    segments.every(({ node }) => now.positions.has(node)) && said(now) === said(reading)
  );
};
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
const sameMatch = (left: Match, right: Match) =>
  left.length === right.length &&
  left.every(
    ({ node, start, end }, index) =>
      node === right[index]!.node &&
      start === right[index]!.start &&
      end === right[index]!.end,
  );
const matchId = objectIds();

// Whether any of a match's lines shows, clipped by what clips its own block.
function matchShows(segments: Match) {
  const reading = targetBoxes();
  return segmentPieces(segments).some(({ segment, block, lines }) => {
    const holder = segment.node.parentElement;
    const clip = block && !(holder && skipped(holder)) && reading.clipOver(block);
    return (
      clip &&
      lines.some((box) => reading.exposes(null, reading.clearPart(box, clip, block)))
    );
  });
}
function selectionIs(segments: Match) {
  const selection = getSelection();
  if (selection?.rangeCount !== 1 || selection.isCollapsed) return false;
  const selected = selection.getRangeAt(0);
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

type Marks = Pick<Search, "found" | "active">;
/** Marks an open search's matches, for as long as the document's root stands. A longer
 *  list adds its own matches to the marks that stand. */
export const searchMarksLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const words = holdWords(RUNTIME_PAINT_ATTRIBUTE.searchWords);
    let painted: (Marks & { all: Highlight }) | null = null;
    const clear = () => {
      if (!painted) return;
      CSS.highlights.delete(SEARCH_MATCH);
      CSS.highlights.delete(SEARCH_ACTIVE);
      words.clear();
      painted = null;
    };
    const mark = (all: Highlight, matches: readonly Match[]) => {
      for (const segments of matches) {
        if (!matchIsRangeable(segments)) continue;
        const ranges = matchRanges(segments);
        words.add(ranges);
        for (const range of ranges) all.add(range);
      }
    };
    const paint = ({ found, active }: Marks) => {
      if (!found.length) return clear();
      const was = painted;
      const from = was?.found.length ?? 0;
      const extended = was && found[0] === was.found[0] && found.length >= from;
      const all = extended ? was.all : Object.assign(new Highlight(), { priority: 4 });
      if (extended) mark(all, found.slice(from));
      else {
        CSS.highlights.set(SEARCH_MATCH, all);
        words.replace(() => mark(all, found));
      }
      painted = { found, active, all };
      const current = found[active];
      if (extended && current === was.found[was.active]) return;
      if (current && matchIsRangeable(current))
        CSS.highlights.set(
          SEARCH_ACTIVE,
          Object.assign(new Highlight(...matchRanges(current)), { priority: 5 }),
        );
      else CSS.highlights.delete(SEARCH_ACTIVE);
    };
    yield* registered(() =>
      registry.subscribe(
        Atom.make((get): Marks => (pageSearchOpen(get) ? get(search.atom) : NONE)),
        paint,
        { immediate: true },
      ),
    );
    yield* Effect.addFinalizer(() => Effect.sync(clear));
  }),
);

// Where the search's walk stands. An open search owns its marked match; an accepted one
// owns the selection made from it, and leaving that ends the walk.
function walkStands(get: AtomRead) {
  const { found, active, reading } = get(search.atom);
  const segments = found[active];
  if (!segments || !matchIsRangeable(segments)) return null;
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
            mark: "plain",
            unread: false,
            working: false,
            ...(matchIsRangeable(match) && { label: describe(match, reading!) }),
          })),
  };
}

// ---------- keys ----------

const runsIf = (live: boolean) => (live ? ("runs" as const) : ("unavailable" as const));
const searchDoor = (get: AtomRead): KeyRow => ({
  command: "page.search.open",
  title: "search page",
  keys: ["/"],
  does: runsIf(anchoringIsReady(get) && !pageSearchOpen(get)),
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
const repeatRow = (direction: "next" | "previous"): KeyRow => ({
  command: `page.search.${direction}`,
  title: `${direction} match`,
  keys: [direction === "next" ? "n" : "Shift+n"],
  repeat: true,
  travels: true,
  does: "runs",
});
const scopes = Atom.make((get): readonly KeyScope[] => {
  const page: KeyScope = {
    scope: "page",
    stands: "page",
    title: null,
    rows: [
      selectDoor(get),
      // A finger can select words it sees, but not find them on a long page.
      { ...searchDoor(get), touch: { words: "Search page", group: "navigate" } },
      repeatRow("next"),
      repeatRow("previous"),
    ],
  };
  const selecting = pageModeStands(get, "select-mode");
  if (pageSearchOpen(get))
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
const HandBack = leaveCommand("PickerKeys.handBack", () => {
  const owed = readAtom(pageModeHandBack);
  return owed && { places: [owed.opener], from: null, intent: owed.intent };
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
    Left: ($) => $.run(HandBack.make({})),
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

// Where a search lands: on the match the user stood on, found again, else on the one at
// its index; or, for new words, on the first match from the top of the window down, else
// the first. `show` brings it into view.
type Landing = Readonly<{ was: Match | null; index: number; show: boolean }>;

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
      const walk = yield* PageWalk;
      const modes = yield* PageModes;
      const selectMode = yield* SelectMode;
      const travel = yield* AnchorTravel;
      const say = yield* Notifications;
      const asks = yield* PageSearchAsks;
      // Each holds one piece of work, and running `Effect.void` there stops it.
      const finding = yield* FiberHandle.make<void>();
      const stepping = yield* FiberHandle.make<void>();
      const showing = yield* FiberHandle.make<void>();
      const runFinding = yield* FiberHandle.runtime(finding)<never>().pipe(
        Effect.map(unhandledRunner),
      );
      const runStep = yield* FiberHandle.runtime(stepping)<never>().pipe(
        Effect.map(unhandledRunner),
      );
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

      const change = (next: Partial<Search>) =>
        search.set({ ...search.peek(), ...next });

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
      const show = (segments: Match) =>
        runShowing(
          Effect.gen(function* () {
            const start = segments[0]!.node;
            closePopover(start);
            if (matchShows(passageStart(segments))) return;
            const before = new Set(layersOver(start));
            // Read again once shown, since opening one box can make another a closed
            // popover, as a tab does the drawer in it.
            const record = () => {
              openedPopover =
                layersOver(start).findLast((layer) => !before.has(layer)) ??
                openedPopover;
            };
            const shown = travel.showMatch(segments);
            record();
            yield* Effect.ignore(Effect.tryPromise(() => shown));
            record();
          }),
        );

      const seek = Effect.fnUntraced(function* (query: string, lands: Landing | null) {
        const reading = wholePage();
        const matches = pageMatches(query);
        let found: readonly Match[] = [];
        let ranges: readonly StaticRange[] = EMPTY_SEARCH_MATCHES;
        let landed = !lands;
        // The match to land on.
        let at = -1;
        if (lands?.was) change({ finding: reading });
        for (let first = true, ended = false; ; first = false) {
          const slice: Match[] = [];
          const until = performance.now() + SLICE_MS;
          do {
            const { done, value } = matches.next();
            if (done) ended = true;
            else if (value?.length) {
              if (
                !landed &&
                at < 0 &&
                (lands!.was
                  ? sameMatch(value, lands!.was)
                  : segmentsBox(value).bottom > 0)
              )
                at = found.length + slice.length;
              slice.push(value);
            }
          } while (!ended && performance.now() < until);
          if (slice.length) {
            found = [...found, ...slice];
            ranges = Object.freeze([...ranges, ...slice.map(matchRange)]);
          }
          if (ended && !landed && at < 0)
            at = lands!.was
              ? Math.min(lands!.index, found.length - 1)
              : found.length && 0;
          const landing = !landed && (at >= 0 || ended);
          if (landed || landing || !lands!.was)
            change({
              query,
              reading,
              found,
              ranges,
              finding: ended ? null : reading,
              ...((first || !landed) && { active: found.length ? at : -1 }),
            });
          if (landing) {
            landed = true;
            if (accepted?.query === query && found[at] && !pageSearchOpen(readAtom))
              accepted = { query, index: at };
            const match = found[at];
            if (lands!.show && match) show(match);
          }
          if (ended) return;
          yield* Effect.yieldNow;
          // The change's own task finds again (`refresh`).
          if (wholePage() !== reading) return;
        }
      });
      // Finds the matches again where the page's words have changed, with the user left
      // where they stand. A search the field no longer shows stops instead, unless `n`
      // waits for it, and the next `n` starts it again.
      const refresh = () => {
        const { query, reading, found, active, finding, waits } = search.peek();
        const open = pageSearchOpen(readAtom);
        if (!query || !(open || finding) || (finding ?? reading) === wholePage())
          return;
        if (!open && !waits) {
          runFinding(Effect.void);
          return change({ finding: null });
        }
        const was = found[active] ?? null;
        runFinding(
          seek(
            query,
            open || was
              ? { was, index: Math.max(active, 0), show: open && !was && !!finding }
              : null,
          ),
        );
      };
      // Each change is heard in the task that made it, and answered in a later one, when
      // the first of them finds again and the rest find nothing stale.
      yield* Stream.runForEach(walk.changes, () =>
        search.peek().query
          ? Effect.andThen(Effect.yieldNow, Effect.sync(refresh))
          : Effect.void,
      ).pipe(Effect.forkScoped({ startImmediately: true }));

      const nextInput = Effect.callback<null>((resume) => {
        const stop = onUserInput(() => resume(Effect.succeed(null)));
        return Effect.sync(stop);
      });
      // Waits until `enough` holds of the search in the page as it is now, or it has every
      // match, and answers whether the press is still the user's latest act. Their next
      // act ends the wait.
      const settled = Effect.fnUntraced(function* (enough: (now: Search) => boolean) {
        const intent = retainUserIntent();
        const answers = (now: Search) =>
          now.finding === null || (now.reading === now.finding && enough(now));
        if (!answers(search.peek())) {
          const waits = {};
          change({ waits });
          yield* Effect.raceFirst(
            firstReading((get) => answers(get(search.atom)) || null),
            nextInput,
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                if (search.peek().waits === waits) change({ waits: null });
              }),
            ),
          );
        }
        return intent();
      });

      const beginMatchWalk = (press: FieldPress | null = null) => {
        const { query, active, found } = search.peek();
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
        raiseSelection();
        return beginMatchWalk(NEXT_MATCH);
      };
      // Stands the search on the match at `index`, with the user on it where it `lands`.
      const goTo = (index: number, lands: boolean) => {
        const { found, reading } = search.peek();
        const segments = found[index]!;
        change({ active: index });
        show(segments);
        const said = lands ? land(segments) : beginMatchWalk();
        say.announce(`${said}: ${sentence(describe(segments, reading!))}`);
      };
      const jump = (query: string, index: number) => {
        const now = search.peek();
        const segments = now.found[index];
        if (now.query !== query || now.reading !== wholePage()) return;
        if (!segments || !matchIsRangeable(segments)) return;
        if (accepted?.query === query) accepted = { query, index };
        goTo(index, true);
      };

      const clear = () => {
        runStep(Effect.void);
        runFinding(Effect.void);
        runShowing(Effect.void);
        closePopover();
        search.set(NONE);
      };
      const mode: PageMode = {
        id: "page-search",
        nestsIn: ["design", "select-mode"],
        keepsView: true,
        stand: registered(() => () => {
          if (!keeps) clear();
        }),
      };

      const accept = (standing: Match) => {
        const { query, active, reading } = search.peek();
        accepted = { query, index: active };
        keeps = true;
        Atom.batch(() => {
          modes.leave("page-search");
          modes.leave("select-mode");
        });
        keeps = false;
        const said = `${land(standing)}: ${sentence(describe(standing, reading!))} Selected.`;
        say.announce((get) => `${said} ${sayKeys(get, SELECTED_SAID)}`);
      };

      return PageFinder.of({
        clear,
        open: () => {
          if (!anchoringIsReady(readAtom)) return;
          clear();
          modes.enter(mode);
          PubSub.publishUnsafe(asks, undefined);
          say.announce("Search the page.");
        },
        back: () => {
          const over = pageModeStands(readAtom, "select-mode");
          modes.leave("page-search", { back: !over });
          if (over) selectMode.resume();
          else say.announce("Page search closed.");
        },
        find: (query) => {
          runStep(Effect.void);
          if (query) runFinding(seek(query, { was: null, index: 0, show: true }));
          else {
            runFinding(Effect.void);
            search.set(NONE);
          }
        },
        step: (direction) =>
          void runStep(
            Effect.gen(function* () {
              refresh();
              const moves = yield* settled(({ found, active }) =>
                direction > 0 ? active >= 0 && active + 1 < found.length : active > 0,
              );
              const { found, active } = search.peek();
              if (moves && found.length)
                goTo(ListNavigation.step(active, found.length - 1, direction), false);
            }),
          ),
        // Where the page no longer has the match, it selects none in its place, and waits
        // for the search to say where the user stands instead.
        choose: () => {
          const { found, active, reading } = search.peek();
          const was = found[active];
          runStep(Effect.void);
          if (was && stillSaid(was, reading!)) return accept(was);
          runStep(
            Effect.gen(function* () {
              refresh();
              if (!(yield* settled((now) => now.active >= 0)) || was) return;
              const now = search.peek();
              const standing = now.found[now.active];
              if (standing) accept(standing);
            }),
          );
        },
        repeat: (direction) => {
          if (!accepted) return say.notice("No search to repeat");
          const { query } = accepted;
          runStep(
            Effect.gen(function* () {
              const now = search.peek();
              if (now.query !== query || (now.finding ?? now.reading) !== wholePage())
                runFinding(seek(query, null));
              const moves = yield* settled(({ found }) => {
                const { index } = accepted!;
                return direction > 0
                  ? found.length > index + 1
                  : index > 0 && found.length > index;
              });
              if (!moves) return;
              const { index } = accepted!;
              const last = search.peek().found.length - 1;
              if (last < 0) {
                accepted = null;
                say.notice(`No matches left for “${query}”`);
                return;
              }
              const next = ListNavigation.step(Math.min(index, last), last, direction);
              accepted = { query, index: next };
              goTo(next, true);
            }),
          );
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
            return selectMode.open();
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

// A press on the marked match selects it, as Enter does, since a phone's keyboard may
// offer no Enter. Its mouse events are the match's alone, from its mousedown to its click,
// so it starts no selection and follows no link. It lands only through the block that
// holds the words, so a control painted over them keeps its own presses.
const onMarkedMatch = (event: MouseEvent) => {
  const { found, active } = search.peek();
  const segments = found[active];
  if (!pageSearchOpen(readAtom) || event.button !== 0) return false;
  if (!segments || !matchIsRangeable(segments)) return false;
  const path = event.composedPath();
  return segmentPieces(segments).some(
    ({ block, lines }) =>
      block &&
      path.includes(block) &&
      lines.some((line) => holds(line, event.clientX, event.clientY)),
  );
};
/** Hears presses on the marked match, for as long as a live page's root stands. */
export const matchPressLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { choose } = yield* PageFinder;
    const signal = yield* Effect.abortSignal;
    let onMatch = false;
    const hear = (event: MouseEvent) => {
      if (event.type === "mousedown") onMatch = onMarkedMatch(event);
      if (!onMatch) return;
      if (event.type !== "mouseup") event.preventDefault();
      event.stopPropagation();
      if (event.type !== "click") return;
      onMatch = false;
      choose();
    };
    for (const type of ["mousedown", "mouseup", "click"] as const)
      document.addEventListener(type, hear, { capture: true, signal });
  }),
);
