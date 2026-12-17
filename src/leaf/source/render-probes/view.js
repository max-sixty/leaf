/* Passive observations of the page the user currently sees.
 *
 * The caller owns presentation readiness and the revision and viewport that identify
 * this reading. This synchronous reader never resizes, scrolls, writes markup, or
 * exercises a widget. It selects the render check's read-only probes, leaving its
 * temporary experiments and exhaustive reachability walks to the authoring gate.
 * Arrangement is context; checks report measurements, with the label heuristic's
 * threshold attached, and prescribe no composition or remedy. */
import {
  arrangedBoxes,
  heldPanes,
  overflowingRegions,
  rootOverflow,
} from "./layout.js";
import { drawnPage } from "./open-roots.js";
import { shrunkLabelReading } from "./words.js";
import { scrollbarClearance } from "./scrollbars.js";

/** @param {string[]} open */
export function readViewChecks(open) {
  const drawn = drawnPage();
  return {
    layout: {
      arrangement: arrangedBoxes(open, { shown: true }),
      panes: heldPanes(),
    },
    checks: {
      horizontal_overflow_px: rootOverflow(),
      scrollbar_clearance: scrollbarClearance(drawn),
      overflowing_regions: overflowingRegions(),
      shrunk_labels: shrunkLabelReading(drawn),
    },
  };
}
