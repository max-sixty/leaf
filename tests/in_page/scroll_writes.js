/* Compiled from scroll_writes.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_scroll_writes.py runs inside the page: the runtime's own
   scroll write (dom/arrivals.ts, `setScroll`) beside the browser's range. */
import { setScroll } from "/runtime/check-api.js";

/** For each box, each write `setScroll` placed somewhere other than where the browser's
 *  own range lets a write from zero past either side go, by the box's id (or tag), the
 *  axis and the write: where it landed and where it should have. Empty where every
 *  write landed as the browser allows. */
export function misplaced(
  boxes           ,
)                                                       {
  const result                                                       = {};
  for (const box of boxes) {
    const name = box.id || box.localName;
    for (const axis of ["top", "left"]         ) {
      const read = () => (axis === "top" ? box.scrollTop : box.scrollLeft);
      box.scrollTo({ [axis]: -1e6, behavior: "instant" });
      const low = read();
      box.scrollTo({ [axis]: 1e6, behavior: "instant" });
      const high = read();
      for (const to of [-50, 50]) {
        box.scrollTo({ [axis]: 0, behavior: "instant" });
        setScroll(box, axis === "top" ? { top: to } : { left: to });
        const expected = Math.min(Math.max(to, low), high);
        if (read() !== expected)
          result[`${name} ${axis} ${to}`] = { landed: read(), expected };
      }
    }
  }
  return result;
}
