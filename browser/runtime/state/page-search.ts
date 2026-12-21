/* The shape of the page search's reading, which widgets and chrome views read as
 * `PageSearch`: a reading of the search's own state, which Select mode owns
 * (annotations/composing/select-mode.js). Widgets read it through Effect UI `reads`
 * (directly or through a derived `Atom` / `UiAtom.family`) so views stay pure and
 * Story/Scene tests can supply fake search state with `.shared(PageSearch, ...)`.
 *
 * Each entry in `matches` is one `StaticRange` per match in
 * reading order (from the first segment's start to the last segment's end, 1:1
 * with `active`). A match crossing a declared shadow root boundary produces a
 * cross-tree `StaticRange`, so consumers locating its section should read
 * `startContainer` rather than converting it to a live `Range`. `matches` is
 * frozen, and stepping through matches (`Tab` / `Shift+Tab`) reuses the same
 * `matches` reference and moves only `active`. */

export type PageSearchState = {
  readonly open: boolean;
  readonly query: string;
  readonly finding: boolean;
  readonly active: number;
  readonly matches: readonly StaticRange[];
};

export const EMPTY_SEARCH_MATCHES: readonly StaticRange[] = Object.freeze([]);

export const EMPTY_PAGE_SEARCH: PageSearchState = Object.freeze({
  open: false,
  query: "",
  finding: false,
  active: -1,
  matches: EMPTY_SEARCH_MATCHES,
});

/** Freeze a match list so shared reads stay immutable across steps. */
export function freezeSearchMatches(
  ranges: readonly StaticRange[],
): readonly StaticRange[] {
  if (!ranges.length) return EMPTY_SEARCH_MATCHES;
  return Object.freeze(ranges.slice());
}
