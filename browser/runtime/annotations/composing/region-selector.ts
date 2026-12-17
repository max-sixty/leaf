/* A bounded area-selection interaction over the current viewport.
 *
 * The page command owner supplies input and registers this controller's rows with the
 * shared keyboard and the floating panel's controls. The overlay only paints: it never intercepts
 * hit testing or introduces a modal. Its outline leaves the selected content clear;
 * instructions and errors belong to the shared controls and notice line.
 *
 * A pointer drag draws a rectangle, and lifting the drag attaches it: the drag is a
 * pointer's whole gesture, so the panel's row offers no Attach step, and the
 * attachment's ✕ in the anchored comment box takes back a bad one, as a drawing's does. The user
 * chose this over drawing the area and then pressing Attach, which made one intent two
 * gestures; the cost is that neither a finger nor a mouse can adjust the area before it
 * attaches, only drag it again. A press that travels less than `MIN_SIZE` along both
 * axes is a tap, not a drag. A tap, or a pointer the browser cancels, attaches nothing
 * and puts back whatever rectangle stood before the press, with capture still standing
 * so the user can drag again or leave by its ✕.
 *
 * Capture opens on the dimmed page with no rectangle, and the field says "Drag an area
 * to capture". The first arrow key draws a preset rectangle in the middle of the
 * window; then arrows move it, Shift+arrows resize it and Enter attaches it, so
 * capturing never requires a drag. The user chose this over drawing the preset at open,
 * which read as a selection waiting for a press inside it, where a press did nothing.
 *
 * The selected pixels stay in viewport coordinates until confirmation, when
 * `pageImage` draws that document-coordinate crop, excluding the selector and the
 * floating panel. The crop is approximate browser rendering, not privileged access to
 * screen pixels. The closest containing semantic target at the rectangle's center
 * anchors its comment. A canceled or superseded capture cannot create an attachment.
 * Failed rasterization keeps capture standing over the same rectangle: Enter retries
 * it, and a pointer drags again. A part that could not be drawn attaches the image
 * anyway, with a notice naming what may be missing. Image upload and draft ownership
 * remain the composition input's, including its protection against a draft changing
 * mid-upload.
 */
import { describeFailure } from "../../lib/exception.js";
import { el } from "../../lib/elements.js";
import { chromeForeground } from "../../base/chrome.js";
import { repaint } from "../../dom/repaint.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { handBack, closeLayer } from "../../dom/focus-layers.js";
import { keeps, keepsHidden, keepsText } from "../../lib/keeps.js";
import { runtime } from "../../state/context.js";
import { nextRender } from "../../lib/frame-pass.js";
import { clamp } from "../../lib/rect.js";
import { layoutWindow } from "../../dom/geometry.js";
import { Notifications } from "../../transport/notifications.js";
import { pageImage } from "../../host/page-image.js";
import { Errors } from "../../transport/errors.js";
import { getService } from "../../base/document-context.js";
import { captured } from "../../readings/anchor-resolution.js";
import type { EventMap } from "../../../types/contract.js";
import type { createSelectMode } from "./select-mode.js";
import type { KeyRow } from "../../dom/keyboard/key-reading.js";

const MIN_SIZE = 8;
const STEP = 10;

type Region = { x: number; y: number; width: number; height: number };
// What the open selector's rows read, which it says as each of them moves (`moved`), so
// their keys follow it through `get`: whether it stands, whether the area takes a key,
// and whether there is an area to attach. One selector stands at a time
// (capture-area.js).
type SelectorKeys = { stands: boolean; steers: boolean; boxed: boolean };
const selectorKeys = createStateAtom<SelectorKeys>(
  { stands: false, steers: false, boxed: false },
  {
    equals: (a, b) =>
      a.stands === b.stands && a.steers === b.steers && a.boxed === b.boxed,
  },
);
type Anchor = NonNullable<EventMap["comment"]["anchor"]>;
export type RegionSelectorOptions = {
  visibleTargets: ReturnType<typeof createSelectMode>["visibleTargets"];
  openAnchoredCommentBoxWithMedia: (anchor: Anchor | null, images: Blob[]) => unknown;
  returnTo?: Element | null;
};
export function createRegionSelector({
  visibleTargets,
  openAnchoredCommentBoxWithMedia,
  returnTo = null,
}: RegionSelectorOptions) {
  const { promise: done, resolve: settled }: PromiseWithResolvers<void> =
    Promise.withResolvers();
  const currentLocation = focused(readAtom);
  const origin = currentLocation === document.body ? returnTo : currentLocation;
  const overlay = el("div", "lf-ui lf-capture-area");
  overlay.setAttribute("role", "region");
  overlay.setAttribute("aria-label", "Capture area");
  overlay.tabIndex = -1;
  const selection = el("div", "lf-region-selection");
  selection.setAttribute("aria-hidden", "true");
  const status = el("p", "lf-live lf-region-status");
  status.setAttribute("role", "status");
  overlay.append(selection, status);
  // No area until a drag draws one or an arrow key asks for the preset.
  let box: Region | null = null;
  let drag: { id: number; x: number; y: number; from: Region | null } | null = null;
  let busy = false;
  let attempt = 0;
  let ended = false;
  const moved = () => {
    selectorKeys.set({
      stands: !ended,
      steers: !ended && !busy && !drag,
      boxed: Boolean(box),
    });
    repaint();
  };
  moved();

  function paint() {
    keepsHidden(selection, !box);
    if (!box) {
      keepsText(status, "");
      moved();
      return;
    }
    selection.style.left = `${box.x}px`;
    selection.style.top = `${box.y}px`;
    selection.style.width = `${box.width}px`;
    selection.style.height = `${box.height}px`;
    keepsText(status, `${box.width} × ${box.height} pixels`);
    moved();
  }

  function fit() {
    if (ended) return;
    if (!box) return paint();
    const { right, bottom } = layoutWindow();
    box.width = clamp(box.width, MIN_SIZE, right);
    box.height = clamp(box.height, MIN_SIZE, bottom);
    box.x = clamp(box.x, 0, right - box.width);
    box.y = clamp(box.y, 0, bottom - box.height);
    paint();
  }

  function finish(land: (() => void) | null = null) {
    if (ended) return;
    ended = true;
    ++attempt;
    window.removeEventListener("resize", resize);
    closeLayer(() => overlay.remove(), land ?? (() => handBack(origin)));
    moved();
    settled();
  }

  function resize() {
    ++attempt;
    busy = false;
    drag = null;
    keeps(overlay, "aria-busy", null);
    fit();
  }

  function move(binding: string) {
    if (!box) {
      const { right: width, bottom: height } = layoutWindow();
      box = {
        x: Math.round(width * 0.2),
        y: Math.round(height * 0.2),
        width: Math.round(width * 0.6),
        height: Math.round(height * 0.5),
      };
      return fit();
    }
    const resizing = binding.startsWith("Shift+");
    const key = binding.split("+").at(-1);
    const dx = key === "ArrowLeft" ? -STEP : key === "ArrowRight" ? STEP : 0;
    const dy = key === "ArrowUp" ? -STEP : key === "ArrowDown" ? STEP : 0;
    if (resizing) {
      const { right, bottom } = layoutWindow();
      box.width = clamp(box.width + dx, MIN_SIZE, right - box.x);
      box.height = clamp(box.height + dy, MIN_SIZE, bottom - box.y);
    } else {
      box.x += dx;
      box.y += dy;
    }
    fit();
  }

  function anchorForBox(selected: Region) {
    // The passive paint leaves targets exposed to the ordinary visibility reading,
    // including revisions, widget updates and reflow made while the user selected.
    const x = selected.x + selected.width / 2;
    const y = selected.y + selected.height / 2;
    const winner = visibleTargets()
      .filter(({ rect }) => rect.width && rect.height)
      .map((target) => ({
        ...target,
        distance: Math.hypot(
          Math.max(target.rect.left - x, 0, x - target.rect.right),
          Math.max(target.rect.top - y, 0, y - target.rect.bottom),
        ),
      }))
      .sort(
        (a, b) =>
          a.distance - b.distance ||
          a.rect.width * a.rect.height - b.rect.width * b.rect.height,
      )[0];
    return captured(winner)?.anchor ?? null;
  }

  async function capture() {
    if (ended || busy || drag || !box) return;
    const ticket = ++attempt;
    const revision = runtime.currentRevision;
    const anchor = anchorForBox(box);
    const clip = { ...box, x: box.x + scrollX, y: box.y + scrollY };
    busy = true;
    keeps(overlay, "aria-busy", "true");
    keepsText(status, "Capturing…");
    moved();
    try {
      // The photo leaves out Leaf's chrome, the capture's own overlay and the panel
      // included, so it holds what the region shows of the page, threads drawn inline
      // in it included.
      const { blob, warnings } = await pageImage(clip);
      if (ticket !== attempt) return;
      if (revision !== runtime.currentRevision)
        throw new Error("The page changed. Select the area again.");
      let adding;
      finish(() => {
        adding = openAnchoredCommentBoxWithMedia(anchor, [blob]);
      });
      await adding;
      // The attachment stands; the notice says what it may be missing.
      if (warnings.length)
        getService(Notifications).notice(`Captured — ${warnings.join(" ")}`);
    } catch (error) {
      if (ticket !== attempt) return;
      busy = false;
      keeps(overlay, "aria-busy", null);
      const message = `Not captured — ${describeFailure(error)}`;
      keepsText(status, message);
      getService(Errors).raiseError(message);
      moved();
    }
  }

  function dragTo(event: PointerEvent, origin: { x: number; y: number }) {
    box = {
      x: Math.round(Math.min(origin.x, event.clientX)),
      y: Math.round(Math.min(origin.y, event.clientY)),
      width: Math.max(MIN_SIZE, Math.round(Math.abs(event.clientX - origin.x))),
      height: Math.max(MIN_SIZE, Math.round(Math.abs(event.clientY - origin.y))),
    };
    fit();
  }

  // The command owner filters chrome and suppresses claimed events before authored
  // controls see them. Pointer capture, if needed, belongs to that input owner too.
  function pointer(event: PointerEvent) {
    if (ended) return false;
    if (event.type === "pointerdown") {
      if (busy || drag || !event.isPrimary || event.button !== 0) return false;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, from: box };
      box = { x: drag.x, y: drag.y, width: MIN_SIZE, height: MIN_SIZE };
      fit();
      return true;
    }
    if (!drag || drag.id !== event.pointerId) return false;
    if (event.type === "pointermove") dragTo(event, drag);
    else if (event.type === "pointerup" || event.type === "pointercancel") {
      const drew =
        event.type === "pointerup" &&
        (Math.abs(event.clientX - drag.x) >= MIN_SIZE ||
          Math.abs(event.clientY - drag.y) >= MIN_SIZE);
      if (drew) dragTo(event, drag);
      else box = drag.from;
      drag = null;
      if (drew) capture();
      else fit();
    } else return false;
    return true;
  }

  // A native editor taking focus ends selection without taking that focus back.
  const cancel = ({ restore = true } = {}) => finish(restore ? null : () => {});
  const MOVES = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
  // The selector's commands as the keyboard reads them, from what they read of it
  // (`selectorKeys`), and the press of one, by the key that pressed it or else its first.
  const keys = (get: AtomRead): KeyRow[] => {
    const { stands, steers, boxed } = get(selectorKeys.atom);
    const whileSteering = steers ? "runs" : "unavailable";
    return [
      {
        command: "capture.area.attach",
        keys: ["Enter"],
        title: "Attach capture",
        does: steers && boxed ? "runs" : "unavailable",
      },
      // A pointer drags the area it wants instead.
      {
        command: "capture.area.move",
        keys: MOVES,
        title: "move area",
        repeat: true,
        does: whileSteering,
      },
      {
        command: "capture.area.resize",
        keys: MOVES.map((key) => `Shift+${key}`),
        title: "resize area",
        repeat: true,
        does: whileSteering,
      },
      {
        command: "capture.area.cancel",
        keys: ["Escape"],
        title: "Cancel capture",
        does: stands ? "runs" : "unavailable",
      },
    ];
  };
  const press = (command: string, binding: string) => {
    if (command === "capture.area.attach") void capture();
    else if (command === "capture.area.move" || command === "capture.area.resize")
      move(binding);
    else if (command === "capture.area.cancel") cancel();
  };
  chromeForeground.append(overlay);
  focusDestination(overlay, "move");
  window.addEventListener("resize", resize);
  nextRender(fit);
  return { keys, press, pointer, cancel, done };
}
