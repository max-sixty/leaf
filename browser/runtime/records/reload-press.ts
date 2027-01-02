/* A press made while Leaf reloads the page (transport/server-client.js, `reloadDocument`).
   The old page stays on screen until the new one draws, and the new one's controls work
   only a moment after that, so neither document has a control that could hear the press.
   So the old document leaves a map of what it shows (`leaveWindow`), and prepaint.js
   keeps the presses the new document hears (`lfEarlyPresses`). Once the page stands,
   `deliverEarlyPress` clicks what the map names at the last one, wherever it now stands.

   The press does nothing where that could be other than what the user saw: the new
   revision dropped what they pressed, it has no name that holds across revisions
   (form-preservation.js, `focusKey`), or the new page had painted and shows it elsewhere.
   Two presses stay lost: one a browser gives to neither document, as Chromium does
   between the two, and any in Firefox before the new page paints. */
import { PRESSES } from "../dom/control-selectors.js";
import { typesText } from "../dom/focus-targets.js";
import { presented, seenRect } from "../dom/geometry.js";
import { draggedFrom, pressing, type PressPoint } from "../dom/press.js";
import {
  closestAcross,
  innermostAt,
  renderedUnder,
  treesUnder,
} from "../shared/shadow-tree.js";
import { focusedBy, focusKey, type FocusKey } from "./form-preservation.js";

/** What stood in the window, and the name of what a press there worked, if it has one. */
type ShownTarget = Readonly<{
  box: readonly [left: number, top: number, right: number, bottom: number];
  key: FocusKey | null;
}>;

/** What the document being reloaded showed, and where a press it heard start, and not
 *  end, began. */
export type LeftWindow = Readonly<{
  targets: readonly ShownTarget[];
  began: PressPoint | null;
}>;

/** The window as Leaf's reload leaves it. */
export const leaveWindow = (): LeftWindow => {
  const press = pressing();
  const held = press && !press.released ? press.start : null;
  return {
    targets: shownTargets(),
    began: held && {
      clientX: held.clientX,
      clientY: held.clientY,
      pointerType: held.pointerType,
    },
  };
};

// What the page shows that a press could work: each control and each named element, except
// one that something else, such as a menu, stands over.
function shownTargets(): ShownTarget[] {
  const clips = new Map();
  return treesUnder(document.body)
    .flatMap((tree) => [...tree.querySelectorAll(`[id],${PRESSES}`)])
    .flatMap((element) => {
      const box = seenRect(element, clips);
      if (!box || !presented(element)) return [];
      const { left, top, right, bottom } = box;
      const [x, y] = [(left + right) / 2, (top + bottom) / 2];
      const hit = innermostAt(document.elementFromPoint(x, y), x, y);
      if (!hit || !renderedUnder(hit, element)) return [];
      return [{ box: [left, top, right, bottom] as const, key: focusKey(element) }];
    });
}

const size = ({ box: [left, top, right, bottom] }: ShownTarget) =>
  (right - left) * (bottom - top);

// The release of the user's last press, if it was a plain one, no drag, and no control here
// heard it. A press that began in the old document began at `began`.
function earlyRelease(began: PressPoint | null): PointerEvent | null {
  const [down, up] = (window.lfEarlyPresses?.() ?? []).slice(-2);
  const release = (up ?? down)?.event;
  if (release?.type !== "pointerup" || !release.isPrimary || release.button !== 0)
    return null;
  if (release.ctrlKey || release.metaKey || release.shiftKey || release.altKey)
    return null;
  const here = up && down?.event.type === "pointerdown" ? down : null;
  const start = here?.event ?? began;
  if (start && draggedFrom(start, release)) return null;
  return here && closestAcross(here.on, PRESSES) ? null : release;
}

const holds = (
  [left, top, right, bottom]: ShownTarget["box"],
  { clientX, clientY }: PointerEvent,
) => clientX >= left && clientX < right && clientY >= top && clientY < bottom;

/** Click what the user pressed of the window `departed` showed, unless the press reached a
 *  control here. */
export function deliverEarlyPress(
  departed: LeftWindow | undefined,
  drawing: (thread: string) => Element | null,
) {
  const release = earlyRelease(departed?.began ?? null);
  if (!departed || !release) return;
  const [aimed] = departed.targets
    .filter(({ box }) => holds(box, release))
    .sort((a, b) => size(a) - size(b));
  const target = aimed?.key && focusedBy(aimed.key, drawing);
  if (!target || !presented(target) || typesText(target)) return;
  const { left, top, right, bottom } = target.getBoundingClientRect();
  const painted = performance.getEntriesByName("first-contentful-paint")[0];
  if (
    painted &&
    release.timeStamp > painted.startTime &&
    !holds([left, top, right, bottom], release)
  )
    return;
  target.dispatchEvent(
    new PointerEvent("click", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      detail: 1,
      pointerType: release.pointerType,
      clientX: (left + right) / 2,
      clientY: (top + bottom) / 2,
    }),
  );
}
