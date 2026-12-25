/* Compiled from search-counts.ts by build/typescript.mjs; edit that file. */ /* Shared package-internal derived page-search counter for navigation widgets (`lf-toc`,
 * `lf-tabs`).
 *
 * Wraps `PageSearch` (`/runtime/effect-widget.js`) in a pure 3-atom graph per scope, an
 * `Atom.family` member keyed by the scope's value:
 * - `matchesAtom` projects `search.matches` while open (unchanged by `Object.is` when
 *   `Tab` / `Shift+Tab` moves `active` alone).
 * - `indexedAtom` builds the scope's index and counts the matches in it, and returns
 *   `null` when search closes so DOM and `StaticRange` references drop immediately.
 * - The family's output atom returns `EMPTY_SEARCH_COUNTS` whenever the scope holds zero
 *   matches (avoiding re-renders on unrelated widgets) and reuses its prior reference via
 *   `get.self()` while the counts and the active slot are the same. */
import { Atom, Equal, Option, Schema, UiAtom } from "/vendor/effect-ui.js";
import { PageSearch } from "/runtime/effect-widget.js";

export const SearchCountsSchema = Schema.Struct({
  open: Schema.Boolean,
  counts: Schema.Array(Schema.Number),
  active: Schema.Number,
});


export const EMPTY_SEARCH_COUNTS                    = Object.freeze({
  open: false,
  counts: Object.freeze([]),
  active: -1,
});

const EMPTY_SEARCH_COUNTS_ATOM                               = Atom.make(
  EMPTY_SEARCH_COUNTS,
).pipe(Atom.keepAlive);

const EMPTY_SEARCH_RANGES                         = Object.freeze([]);






/** The DOM node at the start of a search `StaticRange`: for an element-offset range
 *  (such as an opaque shadow host from `segmentBounds`), the child at `startOffset` or
 *  the element itself; otherwise `startContainer`. */
export function rangeStartNode(range             )       {
  const { startContainer, startOffset } = range;
  if (startContainer.nodeType === Node.ELEMENT_NODE)
    return startContainer.childNodes[startOffset] ?? startContainer;
  return startContainer;
}

/** Build a `SearchIndex` around a slot-lookup function `indexOf` over `size` slots. */
export function makeSearchIndex(
  size        ,
  indexOf                                ,
)              {
  return {
    indexOf,
    count(matches) {
      const counts = new Array        (size).fill(0);
      for (const match of matches) {
        const at = indexOf(match);
        if (at >= 0) counts[at] ++;
      }
      return counts;
    },
  };
}







/** Derive a `UiAtom.family` mapping each widget's scope to its per-slot page search
 *  match counts and active-match slot index. */
export function createSearchCountsFamily                                           ({
  name,
  ready,
  build,
  revision,
}




 )                                                {
  const member = Atom.family((scope       )                               => {
    const matchesAtom = Atom.make((get) => {
      const search = get(PageSearch.atom);
      return search.open ? search.matches : EMPTY_SEARCH_RANGES;
    });
    const indexedAtom = Atom.make((get)                       => {
      revision?.(get);
      const matches = get(matchesAtom);
      if (!matches.length) return null;
      const index = build(scope, get);
      const counts = index.count(matches);
      return { index, counts, hasAny: counts.some((n) => n > 0) };
    });
    return Atom.make((get)                    => {
      const indexed = get(indexedAtom);
      if (!indexed || !indexed.hasAny) return EMPTY_SEARCH_COUNTS;
      const search = get(PageSearch.atom);
      if (!search.open) return EMPTY_SEARCH_COUNTS;
      const activeRange =
        search.active >= 0 ? (search.matches[search.active] ?? null) : null;
      const active = activeRange ? indexed.index.indexOf(activeRange) : -1;
      const previous = Option.getOrUndefined(get.self                   ());
      if (
        previous &&
        previous.open &&
        Equal.equals(previous.counts, indexed.counts) &&
        previous.active === active
      )
        return previous;
      return { open: true, counts: indexed.counts, active };
    });
  });
  return UiAtom.family(
    (scope       ) => (ready(scope) ? member(scope) : EMPTY_SEARCH_COUNTS_ATOM),
    { name },
  );
}
