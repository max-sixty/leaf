/* Shared package-internal derived page-search counter for navigation widgets (`lf-toc`,
 * `lf-tabs` / `lf-parts`).
 *
 * Wraps `PageSearch` (`/runtime/effect-widget.js`) in a pure 3-atom `UiAtom.family`
 * graph per scope handle:
 * - `matchesAtom` projects `search.matches` while open (unchanged by `Object.is` when
 *   `Tab` / `Shift+Tab` moves `active` alone).
 * - `indexedAtom` builds the scope's index once per search run, counts newly streamed
 *   slices incrementally via `countFrom`, and returns `null` when search closes so DOM
 *   and `StaticRange` references drop immediately.
 * - The family's output atom returns `EMPTY_SEARCH_COUNTS` whenever the scope holds zero
 *   matches (avoiding re-renders on unrelated widgets) and reuses its prior reference via
 *   `get.self()` when stepping stays within the same slot. */
import { Atom, Option, UiAtom } from "/vendor/effect-ui.js";
import { PageSearch } from "/runtime/effect-widget.js";

export type SearchCountsState = {
  readonly open: boolean;
  readonly counts: readonly number[];
  readonly active: number;
};

export const EMPTY_SEARCH_COUNTS: SearchCountsState = Object.freeze({
  open: false,
  counts: Object.freeze([]),
  active: -1,
});

const EMPTY_SEARCH_COUNTS_ATOM: Atom.Atom<SearchCountsState> = Atom.make(
  EMPTY_SEARCH_COUNTS,
).pipe(Atom.keepAlive);

const EMPTY_SEARCH_RANGES: readonly StaticRange[] = Object.freeze([]);

export type SearchIndex = {
  readonly indexOf: (match: StaticRange) => number;
  readonly count: (matches: readonly StaticRange[]) => readonly number[];
  readonly countFrom: (
    matches: readonly StaticRange[],
    previous: readonly number[],
    from: number,
  ) => readonly number[];
};

/** The DOM node at the start of a search `StaticRange`: for an element-offset range
 *  (such as an opaque shadow host from `segmentBounds`), the child at `startOffset` or
 *  the element itself; otherwise `startContainer`. */
export function rangeStartNode(range: StaticRange): Node {
  const { startContainer, startOffset } = range;
  if (startContainer.nodeType === Node.ELEMENT_NODE)
    return startContainer.childNodes[startOffset] ?? startContainer;
  return startContainer;
}

/** Build a `SearchIndex` around a slot-lookup function `indexOf` over `size` slots. */
export function makeSearchIndex(
  size: number,
  indexOf: (match: StaticRange) => number,
): SearchIndex {
  if (!size) {
    return {
      indexOf: () => -1,
      count: () => [],
      countFrom: () => [],
    };
  }
  const countFrom = (
    matches: readonly StaticRange[],
    previous: readonly number[],
    from: number,
  ): readonly number[] => {
    let counts: number[] | null = null;
    for (let i = from; i < matches.length; i++) {
      const idx = indexOf(matches[i]!);
      if (idx < 0) continue;
      counts ??= previous.slice();
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
    return counts ?? previous;
  };
  return {
    indexOf,
    count(matches: readonly StaticRange[]): readonly number[] {
      return countFrom(matches, new Array<number>(size).fill(0), 0);
    },
    countFrom,
  };
}

type IndexedSearch = {
  readonly index: SearchIndex;
  readonly counts: readonly number[];
  readonly hasAny: boolean;
  readonly counted: number;
  readonly first: StaticRange;
  readonly rev: unknown;
};

/** Derive a `UiAtom.family` mapping each stable widget scope handle to its per-slot
 *  page search match counts and active-match slot index. */
export function createSearchCountsFamily<Name extends string, Scope extends object>({
  name,
  ready,
  build,
  revision,
}: {
  readonly name: Name;
  readonly ready: (scope: Scope) => boolean;
  readonly build: (scope: Scope) => SearchIndex;
  readonly revision?: (get: <A>(atom: Atom.Atom<A>) => A) => unknown;
}): UiAtom.Family<Name, Scope, SearchCountsState> {
  const atoms = new WeakMap<Scope, Atom.Atom<SearchCountsState>>();
  return UiAtom.family(
    (scope: Scope): Atom.Atom<SearchCountsState> => {
      if (!ready(scope)) return EMPTY_SEARCH_COUNTS_ATOM;
      let atom = atoms.get(scope);
      if (!atom) {
        const matchesAtom = Atom.make((get) => {
          const search = get(PageSearch.atom);
          return search.open ? search.matches : EMPTY_SEARCH_RANGES;
        });
        const indexedAtom = Atom.make((get): IndexedSearch | null => {
          const rev = revision?.(get);
          const matches = get(matchesAtom);
          if (!matches.length) return null;
          const previous = Option.getOrUndefined(get.self<IndexedSearch | null>());
          if (
            previous &&
            Object.is(previous.rev, rev) &&
            matches.length >= previous.counted &&
            matches[0] === previous.first
          ) {
            if (matches.length === previous.counted) return previous;
            const counts = previous.index.countFrom(
              matches,
              previous.counts,
              previous.counted,
            );
            return {
              index: previous.index,
              counts,
              hasAny: previous.hasAny || counts !== previous.counts,
              counted: matches.length,
              first: previous.first,
              rev,
            };
          }
          const index = build(scope);
          const counts = index.count(matches);
          return {
            index,
            counts,
            hasAny: counts.some((n) => n > 0),
            counted: matches.length,
            first: matches[0]!,
            rev,
          };
        });
        atom = Atom.make((get): SearchCountsState => {
          const indexed = get(indexedAtom);
          if (!indexed || !indexed.hasAny) return EMPTY_SEARCH_COUNTS;
          const search = get(PageSearch.atom);
          if (!search.open) return EMPTY_SEARCH_COUNTS;
          const activeRange =
            search.active >= 0 ? (search.matches[search.active] ?? null) : null;
          const active = activeRange ? indexed.index.indexOf(activeRange) : -1;
          const previous = Option.getOrUndefined(get.self<SearchCountsState>());
          if (
            previous &&
            previous.open &&
            previous.counts === indexed.counts &&
            previous.active === active
          )
            return previous;
          return { open: true, counts: indexed.counts, active };
        });
        atoms.set(scope, atom);
      }
      return atom;
    },
    { name },
  );
}
