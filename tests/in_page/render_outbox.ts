/* What the specs in tests/e2e/browser/outbox/ run inside the page: gestures a widget
   issues through Leaf (check-api.ts, `dispatchWidget`), and what the page reads as it
   applies their answers. */
import { dispatchWidget, readApplication, watchSemantic } from "/runtime/check-api.js";
import { applicationPresented } from "./widget_preparation.js";

type Presentation = { presented: boolean; shown: boolean };
let rejection: Presentation | null = null;

/** Record the page's presentation in the first task after the publication that takes
 *  the page's last thread away, as a refused first message does, as a reader outside
 *  the page first sees it, for `rejectionPresentation`: whether the page read as
 *  presented, and whether `thread`, a selector for the view of the thread the refusal
 *  took away, still matches. */
export function watchRejection(thread: string): void {
  const threads = () => readApplication().effective.thread.collection.threads.length;
  let previous = threads();
  watchSemantic((root) => {
    const count = root.effective.thread.collection.threads.length;
    if (previous > 0 && count === 0)
      setTimeout(() => {
        rejection = {
          presented: applicationPresented(),
          shown: document.querySelector(thread) !== null,
        };
      });
    previous = count;
  });
}

/** What `watchRejection` recorded, null until it has recorded one. */
export function rejectionPresentation(): Presentation | null {
  return rejection;
}

/** Have `board` move card `unit` to column `value`, as its own drag issues the move. */
export function move(board: Element, unit: string, value: string): void {
  dispatchWidget(board, {
    kind: "action",
    verb: "move",
    detail: { unit, value, rank: "0i" },
  });
}

/** The reading the page has accepted from its server, and the one its document says
 *  it has committed (`data-lf-reading`). */
export function readings(): { accepted: string; committed: string | null } {
  const accepted = readApplication().authoritative?.reading;
  if (accepted === undefined) throw new Error("the page has accepted no reading");
  return { accepted, committed: document.body.dataset.lfReading ?? null };
}

let chosen: unknown[] | null = null;

/** Record the options `options` reads as chosen at each publication of the page's
 *  state from now on, for `chosenSeen`. */
export function watchChosen(options: Element): void {
  const seen: unknown[] = (chosen = []);
  watchSemantic((root) => {
    seen.push(root.effective.widgets.get(options.id)?.state.choose?.value);
  });
}

/** Each set of chosen options `watchChosen` recorded, in order. */
export function chosenSeen(): unknown[] {
  if (!chosen) throw new Error("watch the options before reading what they chose");
  return chosen;
}
