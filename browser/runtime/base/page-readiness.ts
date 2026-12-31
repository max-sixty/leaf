/* Readers of the body readiness stamps (`data-lf-presented`, `data-lf-upgraded`), split
   from `base/page-paint.ts` so server code can import the paint vocabulary without a DOM
   lib. */
import { PAGE_PAINT_ATTRIBUTE } from "./page-paint.js";

// Whether the page has presented: the stamp readings/presentation.js writes once on `body` and
// never takes back.
export const pagePresented = () =>
  document.body.hasAttribute(PAGE_PAINT_ATTRIBUTE.presented);

// Whether widgets and anchor preparation have finished, independently of state.
export const pageUpgraded = () =>
  document.body.hasAttribute(PAGE_PAINT_ATTRIBUTE.upgraded);
