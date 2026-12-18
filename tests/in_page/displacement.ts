/* Whether the controls around a gesture hold still: the controls a test watches, held
   by identity from the call that picks them to the calls that measure them again, so
   the news can rewrite their words without changing who they are. */
import { named } from "../../dev/leaf_dev/in_page/control_name.js";

/** A watched control's screen edges and its words, or null once it isn't rendered. */
type Box = [number, number, number, number, string] | null;
type Watch = { names: string[]; boxes: Box[] };

// The controls the last `watchNeighbours` or `watchChrome` picked.
let watched: Element[] = [];

// Being rendered is the load-bearing half of what is watched. A control inside a fold the
// press opens was nowhere the user could aim, and one the press puts away — a
// suggestion's ✗ Reject, once ✓ Accept has settled the pair — is not a control that
// moved. Both are the press doing what it was pressed for. `[hidden]` is asked
// separately because hidden="until-found", which is what a fold wears, measures zero and
// still reports itself visible.
const rendered = (n: Element) =>
  n.checkVisibility() &&
  !n.closest("[hidden]") &&
  n instanceof HTMLElement &&
  n.offsetWidth > 0;

const watch = (controls: Element[]): Watch => {
  watched = controls;
  return { names: watched.map((n) => named(n)), boxes: boxes() };
};

/** Watch the controls a press on `el` is aimed *past*, of those `sel` matches: the ones
 *  sharing its row, standing on the same line, and rendered at both ends of the
 *  gesture. A target margin entry's row is its cluster; contribution and options
 *  wrappers do not split the visible row. The playground's action group can wrap in a
 *  narrow rail, but its controls still share that group. Other controls use their
 *  parent. Identity holds across the press and the measure is on the screen: moving
 *  the containing row carries every neighbour out from under the user's aim too. */
export function watchNeighbours(el: Element, sel: string): Watch {
  const band = el.getBoundingClientRect();
  const sameLine = (n: Element) => {
    const r = n.getBoundingClientRect();
    return Math.min(r.bottom, band.bottom) - Math.max(r.top, band.top) > 1;
  };
  const cluster = el.closest(
    ".lf-margin-cluster, .lf-diff-file, .lf-playground-actions",
  );
  const candidates = cluster
    ? [...cluster.querySelectorAll(sel)]
    : [...el.parentElement!.children]
        .filter((n) => n !== el && !n.contains(el))
        .flatMap((n) => (n.matches(sel) ? [n] : [...n.querySelectorAll(sel)]));
  return watch(
    candidates
      .filter((n) => n !== el && !n.contains(el) && !el.contains(n))
      .filter(
        (n) =>
          rendered(n) && (cluster?.matches(".lf-playground-actions") || sameLine(n)),
      ),
  );
}

/** Watch every control of those `sel` matches that the floating panel is showing. */
export function watchChrome(sel: string): Watch {
  return watch(
    [...document.querySelector(".lf-floating-panel")!.querySelectorAll(sel)].filter(
      rendered,
    ),
  );
}

/** Where each watched control is now. One reading, named once, so the rendered-frame
 *  wait and the assertion cannot measure differently. The words ride along so
 *  `displaced` can tell a box whose own content changed from one that was pushed. The
 *  edges stay fractional, so an edge that holds still reads equal and one that moves by
 *  any amount reads moved. Every edge is read from the screen rectangle; ancestor
 *  movement and transforms are part of what the user sees, not an origin to subtract.
 *  A rendered control carried beyond the viewport still moved. */
export function boxes(): Box[] {
  return watched.map((n) => {
    if (!rendered(n)) return null;
    const box = n.getBoundingClientRect();
    return [box.left, box.top, box.right, box.bottom, (n.textContent || "").trim()];
  });
}
