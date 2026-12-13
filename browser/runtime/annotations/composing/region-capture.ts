/* Area capture is a bounded targeting mode; the selector and rasterizer load on demand.
 * Its own pointer/touch listeners claim page input, while the shared page-mode slot
 * (`dom/page-modes.js`) keeps it exclusive with other modes. The passive overlay leaves
 * current target hit tests intact. Captures enter the same anchored draft and media
 * admission path as other attached images.
 */
import { describeFailure } from "../../lib/exception.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { enterPageMode, leavePageMode } from "../../dom/page-modes.js";
import { anchoringIsReady } from "../../readings/anchor-resolution.js";
import { offlineInteractive } from "../../state/context.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { repaint } from "../../dom/repaint.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { leafSurface, elementFromPointAcross } from "../../readings/passages.js";
import { pressIsKeyboardActivation } from "../../base/pointer.js";
import { onCurrentLocation } from "../../dom/focus.js";
import { pressHolds, pressRecords } from "../../dom/press.js";
import { Errors } from "../../transport/errors.js";
import { getService } from "../../base/document-context.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import type { RegionSelectorOptions, createRegionSelector } from "./region-selector.js";
import type { PressRecords } from "../../dom/press.js";

export function createRegionCapture({
  refreshCrosshair,
  visibleTargets,
  openComposerWithMedia,
}: Omit<RegionSelectorOptions, "returnTo"> & {
  refreshCrosshair: () => void;
}) {
  // Whether a capture is under way, from the press that opens it until it ends, which its
  // door and its scope read through `get`, so their keys follow it.
  const opening = createStateAtom(false);
  // The selector standing, once its module has loaded, whose keys its scope reads.
  const standing = createStateAtom<ReturnType<typeof createRegionSelector> | null>(
    null,
  );
  // A claimed drag owns its compatibility mouse events, even after release, for as long
  // as the press lasts (dom/press.js, `pressRecords`), and the next primary press starts a
  // new gesture, including on a chrome control. A timer cannot delimit that ownership:
  // its work may outlive the next tap.
  const claimed: PressRecords<true> = pressRecords();
  const active = (get: AtomRead = readAtom) => get(opening.atom);
  const claim = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // Preventing pointer defaults and touch-action stop page input, but Chromium can
  // still recognize a fling that consumes the next tap. Consume the native touch
  // gesture at its start; Leaf's controls keep their own native activation.
  const claimTouch = (event: TouchEvent) => {
    if (!leafSurface(event.composedPath()[0])) claim(event);
  };
  // Register before Drawing and Aim mount. Paint is pointer-transparent, so selection
  // never occludes the actual page targets that anchor confirmation reads.
  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
  ] as const)
    document.addEventListener(
      type,
      (event) => {
        const held = Boolean(claimed.kept()) && pressHolds(event);
        const selector = standing.peek();
        if (!held && (!selector || leafSurface(event.composedPath()[0]))) return;
        if (type === "pointerdown") {
          if (!event.isPrimary || event.button !== 0) return;
          claimed.keep(event, true);
          // The browser shows the cursor of the element holding the pointer, so the
          // drag goes to the one wearing the crosshair (annotations/composing/aim.js), which stays
          // where the press landed until the release.
          (
            elementFromPointAcross(event.clientX, event.clientY) ??
            document.documentElement
          ).setPointerCapture(event.pointerId);
        }
        claim(event);
        selector?.pointer(event);
        // The claim keeps a move from the aim, which moves the crosshair.
        if (type === "pointermove" && !held) refreshCrosshair();
      },
      { capture: true },
    );
  const mouseEvents: readonly (
    | "mousedown"
    | "mouseup"
    | "click"
    | "dblclick"
    | "auxclick"
  )[] = ["mousedown", "mouseup", "click", "dblclick", "auxclick"];
  for (const type of mouseEvents)
    document.addEventListener(
      type,
      (event) => {
        if (
          !pressIsKeyboardActivation(event) &&
          (claimed.kept() || (standing.peek() && !leafSurface(event.composedPath()[0])))
        )
          claim(event);
      },
      { capture: true },
    );

  // Native editing elsewhere is a new task. Keep the focus the user just chose.
  onCurrentLocation((node: Element | null) => {
    const selector = standing.peek();
    if (
      selector &&
      node &&
      node !== document.body &&
      !closestAcross(
        node,
        ".lf-floating-panel, .lf-command-reference, .lf-region-capture",
      )
    )
      selector.cancel({ restore: false });
  });

  // Capture opens from the page, and while it stands its scope claims every key but `?`:
  // a capture stands over whatever the user is in until it attaches or is put away.
  const open = async () => {
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      standing.peek()?.cancel({ restore: false });
    };
    // Claim the page-mode slot before retaining intent so closing any open panel view
    // or standing down a background composer does not supersede this capture's intent.
    // Nest inside Design mode so capture keeps Design mode's target set and design intent.
    enterPageMode("region-capture", cancel, { nestIn: "design" });
    const intent = retainUserIntent();
    opening.set(true);
    repaint();
    try {
      const { createRegionSelector } = await import("./region-selector.js");
      if (cancelled || !intent()) return;
      const selector = createRegionSelector({
        visibleTargets,
        openComposerWithMedia,
      });
      standing.set(selector);
      document.addEventListener("touchstart", claimTouch, {
        capture: true,
        passive: false,
      });
      document.documentElement.setAttribute("data-lf-region-capture", "");
      refreshCrosshair();
      await selector.done;
    } catch (error) {
      standing.peek()?.cancel();
      getService(Errors).raiseError(
        `Could not open area capture — ${describeFailure(error)}`,
      );
    } finally {
      leavePageMode("region-capture");
      document.removeEventListener("touchstart", claimTouch, true);
      standing.set(null);
      opening.set(false);
      document.documentElement.removeAttribute("data-lf-region-capture");
      refreshCrosshair();
      repaint();
    }
  };
  declareKeys(
    Atom.make((get): readonly KeyScope[] => {
      const selector = get(standing.atom);
      const door: KeyScope = {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          {
            command: "capture.region.open",
            title: "Capture area",
            keys: [],
            touch: { words: "Capture area", group: "annotate", retains: true },
            does:
              anchoringIsReady(get) && !offlineInteractive && !active(get)
                ? "runs"
                : "unavailable",
          },
        ],
      };
      return selector
        ? [
            door,
            {
              scope: "region capture",
              stands: "over",
              title: "Drag an area to capture",
              claims: "all",
              stance: { says: "Capture", exit: "capture.region.cancel" },
              rows: selector.keys(get),
            },
          ]
        : [door];
    }).pipe(Atom.withEquality(Equal.equals)),
    (row, _scope, binding) => {
      if (row.does !== "runs") return;
      if (row.command === "capture.region.open") void open();
      else standing.peek()?.press(row.command, binding ?? row.keys[0] ?? "");
      sayRan(row, binding);
    },
  );
  return { active };
}
