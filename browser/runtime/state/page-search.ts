/* Live page search state shared with Effect UI widgets and chrome views.
 *
 * `annotations/composing/target-picker.ts` is the sole writer, publishing each
 * open search's query, streaming progress, active match index, and matched
 * `StaticRange`s into the document's shared `AtomRegistry`
 * (`base/effect-runtime.js`). Widgets read `PageSearch` through Effect UI
 * `reads` (directly or through a derived `Atom` / `UiAtom.family`) so views
 * stay pure and Story/Scene tests can supply fake search state with
 * `.shared(PageSearch, ...)`.
 *
 * `PageSearch` wraps a derived read-only `Atom` so consumers cannot mutate
 * search state. Each entry in `matches` is one `StaticRange` per match in
 * reading order (from the first segment's start to the last segment's end, 1:1
 * with `active`). A match crossing a declared shadow root boundary produces a
 * cross-tree `StaticRange`, so consumers locating its section should read
 * `startContainer` rather than converting it to a live `Range`. `matches` is
 * frozen and marked `Equal.byReferenceUnsafe` so `effect/ui`'s `sharedEqual`
 * compares match lists by reference in O(1) instead of walking DOM node
 * properties inside `StaticRange`s. Stepping through matches (`Tab` /
 * `Shift+Tab`) reuses the same `matches` reference and moves only `active`. */
import { Atom, Equal, UiAtom } from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";

export type PageSearchState = {
  readonly open: boolean;
  readonly query: string;
  readonly finding: boolean;
  readonly active: number;
  readonly matches: readonly StaticRange[];
};

// Works around Effect: `Equal.equals` walks a DOM node through all its getters.
// Each match list compares as itself (above), since in Effect 4.2.0 comparing two
// lists by value throws on the nodes their ranges hold. Removed by upgrading to
// Effect 4.2.1, which compares ranges and nodes as themselves (Effect-TS/effect#11445).
export const EMPTY_SEARCH_MATCHES: readonly StaticRange[] = Equal.byReferenceUnsafe(
  Object.freeze([]),
);

export const EMPTY_PAGE_SEARCH: PageSearchState = Object.freeze({
  open: false,
  query: "",
  finding: false,
  active: -1,
  matches: EMPTY_SEARCH_MATCHES,
});

const writablePageSearchAtom = Atom.make<PageSearchState>(EMPTY_PAGE_SEARCH).pipe(
  Atom.keepAlive,
);

// Read-only projection so `UiAtom.share` exposes no `.set()` writer to packages.
// `writablePageSearchAtom` keeps the state alive across mounts, so this
// pass-through needs no `Atom.keepAlive` of its own.
const readonlyPageSearchAtom: Atom.Atom<PageSearchState> = Atom.make((get) =>
  get(writablePageSearchAtom),
);

/** The document's live page search state as a read-only Effect UI shared Atom.
 *  Widgets list it in `reads` (or derive a scoped `UiAtom.family` from
 *  `PageSearch.atom`) to react to open page searches without DOM coupling. */
export const PageSearch: UiAtom.Shared<"PageSearch", PageSearchState> = UiAtom.share(
  readonlyPageSearchAtom,
  { name: "PageSearch" },
);

/** Freeze a match list and mark it for O(1) reference comparison in Effect UI. */
export function freezeSearchMatches(
  ranges: readonly StaticRange[],
): readonly StaticRange[] {
  if (!ranges.length) return EMPTY_SEARCH_MATCHES;
  return Equal.byReferenceUnsafe(Object.freeze(ranges.slice()));
}

/** Publish the current page search state into `doc`'s shared `AtomRegistry`.
 *  Only `target-picker.ts` writes this atom in production. */
export function publishPageSearch(
  state: PageSearchState,
  doc: Document = document,
): void {
  const matches =
    state.matches === EMPTY_SEARCH_MATCHES || Object.isFrozen(state.matches)
      ? state.matches
      : freezeSearchMatches(state.matches);
  Equal.byReferenceUnsafe(matches as object);
  const next: PageSearchState =
    matches === state.matches ? state : { ...state, matches };
  const { registry } = documentRuntimeFor(doc);
  const current = registry.get(writablePageSearchAtom);
  if (
    current.open === next.open &&
    current.query === next.query &&
    current.finding === next.finding &&
    current.active === next.active &&
    current.matches === next.matches
  )
    return;
  Atom.batch(() => registry.set(writablePageSearchAtom, next));
}
