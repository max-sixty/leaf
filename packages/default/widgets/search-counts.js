/* Compiled from search-counts.ts by build/typescript.mjs; edit that file. */ /* Shared package-internal derived page-search counter for navigation widgets (`lf-toc`,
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
  if (!size) {
    return {
      indexOf: () => -1,
      count: () => [],
      countFrom: () => [],
    };
  }
  const countFrom = (
    matches                        ,
    previous                   ,
    from        ,
  )                    => {
    let counts                  = null;
    for (let i = from; i < matches.length; i++) {
      const idx = indexOf(matches[i] );
      if (idx < 0) continue;
      counts ??= previous.slice();
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
    return counts ?? previous;
  };
  return {
    indexOf,
    count(matches                        )                    {
      return countFrom(matches, new Array        (size).fill(0), 0);
    },
    countFrom,
  };
}










/** Derive a `UiAtom.family` mapping each stable widget scope handle to its per-slot
 *  page search match counts and active-match slot index. */
export function createSearchCountsFamily                                           ({
  name,
  ready,
  build,
  revision,
}




 )                                                {
  const atoms = new WeakMap                                     ();
  return UiAtom.family(
    (scope       )                               => {
      if (!ready(scope)) return EMPTY_SEARCH_COUNTS_ATOM;
      let atom = atoms.get(scope);
      if (!atom) {
        const matchesAtom = Atom.make((get) => {
          const search = get(PageSearch.atom);
          return search.open ? search.matches : EMPTY_SEARCH_RANGES;
        });
        const indexedAtom = Atom.make((get)                       => {
          const rev = revision?.(get);
          const matches = get(matchesAtom);
          if (!matches.length) return null;
          const previous = Option.getOrUndefined(get.self                      ());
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
            first: matches[0] ,
            rev,
          };
        });
        atom = Atom.make((get)                    => {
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
