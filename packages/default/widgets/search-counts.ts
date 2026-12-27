/* How many of the page search's matches lie in each slot of a widget that maps the page
 * (`lf-toc`'s sections, `lf-tabs`' panels), and which slot holds the active one.
 *
 * Stepping through the matches moves the search's `active` alone, so the slots are read
 * once per set of matches. A widget with no match in it reads `EMPTY_SEARCH_COUNTS`
 * throughout, and isn't drawn again as the search changes. */
import { Atom, Equal, Schema, UiAtom } from "/vendor/effect-ui.js";
import { PageSearch } from "/runtime/effect-widget.js";

export const SearchCountsSchema = Schema.Struct({
  counts: Schema.Array(Schema.Number),
  active: Schema.Number,
});
type SearchCounts = typeof SearchCountsSchema.Type;

export const EMPTY_SEARCH_COUNTS: SearchCounts = { counts: [], active: -1 };

const NO_MATCHES: readonly StaticRange[] = [];
const matchesAtom = Atom.make((get) => {
  const { open, matches } = get(PageSearch.atom);
  return open ? matches : NO_MATCHES;
});

// An element-offset range, as round an opaque shadow host, starts at its child.
const startOf = ({ startContainer: node, startOffset }: StaticRange): Node =>
  node.nodeType === Node.ELEMENT_NODE ? (node.childNodes[startOffset] ?? node) : node;

/** Each scope's counts, where `slots` says how many slots the scope has and which of
 *  them holds a node, -1 for none. */
export const searchCounts = <Name extends string, Scope extends object>(
  name: Name,
  slots: (
    scope: Scope,
    get: <A>(atom: Atom.Atom<A>) => A,
  ) => { size: number; slotOf: (node: Node) => number },
) =>
  UiAtom.family(
    Atom.family((scope: Scope) => {
      const found = Atom.make((get) => {
        const matches = get(matchesAtom);
        if (!matches.length) return null;
        const { size, slotOf } = slots(scope, get);
        const at = matches.map((match) => slotOf(startOf(match)));
        const counts = new Array<number>(size).fill(0);
        for (const slot of at) if (slot >= 0) counts[slot]! += 1;
        return counts.some(Boolean) ? { at, counts } : null;
      });
      return Atom.make((get): SearchCounts => {
        const held = get(found);
        if (!held) return EMPTY_SEARCH_COUNTS;
        const active = held.at[get(PageSearch.atom).active] ?? -1;
        return { counts: held.counts, active };
      }).pipe(Atom.withEquality(Equal.equals));
    }),
    { name },
  );
