/* What tests/e2e/browser/margin/rail.spec.ts does inside the page: where the margin would
   stand a row, whether the window holds a thread's card, and the contributions its
   rows hold (contributions.ts, `stand`). */
import { stand } from "../../dev/in_page/contributions.js";
import { marginSpot } from "/runtime/annotations/annotation-overlay/check-api.js";
import { windowHoldsCard } from "/runtime/check-api.js";

/** Whether the window is wide enough to hold a thread's card beside the words rather
 *  than open the thread in the floating panel (readings/content-layout.ts). */
export function holdsCard(): boolean {
  return windowHoldsCard();
}

/** Where the margin would stand a new row for the element `id`, by its left and right
 *  edges in the window (margin-layout.ts, `marginSpot`), and how many writes to the
 *  page's tree measuring it made. */
export function spot(id: string): {
  left: number;
  right: number;
  writes: number;
} {
  const target = document.getElementById(id);
  if (!target) throw new Error(`no element #${id}`);
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { childList: true, subtree: true });
  const spot = marginSpot(target);
  const writes = observer.takeRecords().length;
  observer.disconnect();
  if (!spot) throw new Error(`the margin has no spot beside #${id}`);
  return { ...spot, writes };
}

/** A disclosure on `#subject`, ranked with its row's readings, so a row holding it
 *  beside a thread's marker unfolds its peers. */
export function offerDetails(): void {
  stand("rail-details", "subject", {
    entries: [
      {
        key: "details",
        symbol: "comment",
        label: "Rail details",
        behavior: "disclosure",
        rank: "reading",
      },
    ],
  });
}

/** An action named "Activate <id>" on `#<id>-target`, standing under the key `id`. */
export function offerActivation(id: string): void {
  stand(id, `${id}-target`, {
    entries: [{ key: "activate", glyph: "R", label: `Activate ${id}` }],
  });
}

/** Three actions on `#<id>-target` under the key `id`, "Choose <id>" and, behind its
 *  row's More, "Edit <id>" and "Skip <id>", in a contribution whose interaction is in
 *  `state`. */
export function offerChoices(id: string, state: "idle" | "engaged"): void {
  stand(id, `${id}-target`, {
    state,
    entries: [
      { key: "choose", glyph: "C", label: `Choose ${id}` },
      { key: "edit", glyph: "E", label: `Edit ${id}`, rank: "secondary" },
      { key: "skip", glyph: "S", label: `Skip ${id}`, rank: "secondary" },
      { key: "later", glyph: "L", label: `Leave ${id}`, rank: "secondary" },
    ],
  });
}
