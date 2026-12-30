/* CSS owns the document's flow and exhibit containment. This
 * document owner reads the sticky header height shared with landing geometry and
 * notifies annotation geometry after the document's native layout has changed. */
import { Context, Effect, Layer, type Scope } from "/vendor/effect-ui.js";
import { setRuntimeRootStyle, removeRuntimeRootStyle } from "../state/root-state.js";
import {
  cancelRender,
  nextFrame,
  nextRender,
  sizeObserver,
} from "../lib/frame-pass.js";
import { layoutChanged } from "../lib/widget-events.js";
import { layoutBox, pageDocument } from "./passages.js";
import { elementFrame } from "../dom/element-frame.js";
import { carriedBox } from "../dom/element-axes.js";
import { shellRight } from "../dom/geometry.js";
import { inChrome } from "../base/ui-marks.js";
import { type AtomRead, eventInvalidation } from "../base/state-atom.js";

export type DocumentLayoutService = Readonly<{
  /** Open document layout observation inside the caller's scope (`page-startup.ts`). */
  open: Effect.Effect<void, never, Scope.Scope>;
  /** Schedule a document-layout read on the next frame if observation is open. */
  schedule: () => void;
  /** Read document layout synchronously if observation is open. */
  settle: () => void;
}>;

export class DocumentLayout extends Context.Service<
  DocumentLayout,
  DocumentLayoutService
>()("leaf/DocumentLayout") {
  static readonly layer = Layer.sync(DocumentLayout, () => {
    let active: { schedule: () => void; settle: () => void } | null = null;
    const open: Effect.Effect<void, never, Scope.Scope> = Effect.gen(function* () {
      let pending = 0;
      let lastRead = -1;
      let watchedHead: Element | null = null;
      const readDocumentLayout = () => {
        const { changed } = readDocumentHeaders();
        const header = layoutHeader();
        if (header !== watchedHead) {
          if (watchedHead) headSizes.unobserve(watchedHead);
          if (header) headSizes.observe(header);
          watchedHead = header;
        }
        if (changed) layoutChanged(pageDocument());
      };
      const readFrame = (time: number) => {
        pending = 0;
        if (time === lastRead) {
          pending = nextFrame(readFrame);
          return;
        }
        lastRead = time;
        readDocumentLayout();
      };
      const schedule = () => {
        pending ||= nextRender(readFrame);
      };
      const headSizes = sizeObserver(schedule);
      const owner = { schedule, settle: readDocumentLayout };
      const signal = yield* Effect.abortSignal;
      active = owner;
      // A disclosure or popover the page opens can move its prose; one in Leaf's chrome,
      // such as a preview standing over the page, moves none of it.
      document.addEventListener(
        "toggle",
        (event) => {
          if (!inChrome(event.target as Node | null)) schedule();
        },
        { capture: true, signal },
      );
      window.addEventListener("resize", schedule, { signal });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          cancelRender(pending);
          pending = 0;
          headSizes.disconnect();
          watchedHead = null;
          if (active === owner) active = null;
        }),
      );
      readDocumentLayout();
    });
    return DocumentLayout.of({
      open,
      schedule: () => active?.schedule(),
      settle: () => active?.settle(),
    });
  });
}

// Annotations read the browser's resolved prose, never allocate it. The box that
// holds the prose declares its measure (`--lf-prose-measure`, layouts.css): the prose
// starts at that box's content edge and runs the measure, or the content box where it
// is narrower. `main` or a box directly in it may hold it; otherwise `main`'s own
// content box is its reading region, so `--lf-rail-hang` measures from the content
// edge. The declaration keeps this independent of Layout classes.
export const proseMeasure = (node: Element) =>
  parseFloat(getComputedStyle(node).getPropertyValue("--lf-prose-measure")) || 0;
type ProseBox = ReturnType<typeof carriedBox>;
export function proseRect(main: Element): ProseBox;
export function proseRect(main?: Element | null | undefined): ProseBox | null;
export function proseRect(
  main: Element | null | undefined = layoutBox(),
): ProseBox | null {
  if (!main) return null;
  const holder =
    [main, ...main.children].find((node) => proseMeasure(node) > 0) ?? main;
  const style = getComputedStyle(holder);
  const frame = elementFrame(holder);
  if (!frame) return holder.getBoundingClientRect();
  const edge = (side: "Left" | "Right") =>
    (parseFloat(style[`border${side}Width`]) || 0) +
    (parseFloat(style[`padding${side}`]) || 0);
  const content = Math.max(0, frame.width - edge("Left") - edge("Right"));
  const measure = proseMeasure(holder);
  const width = measure > 0 ? Math.min(measure, content) : content;
  const left =
    style.direction === "rtl" ? frame.width - edge("Right") - width : edge("Left");
  return carriedBox(frame.matrix, {
    left,
    top: 0,
    right: left + width,
    bottom: frame.height,
  });
}
export const railStands = (main: Element | null = layoutBox()) => {
  if (
    !main ||
    (document.body.dataset.annotations ?? "overlay") !== "overlay" ||
    document.body.dataset.rail === "none"
  )
    return false;
  const width = parseFloat(getComputedStyle(main).getPropertyValue("--lf-rail")) || 0;
  return shellRight() - proseRect(main).right >= width;
};
// Whether the window is wide enough for floating thread cards: wider than a phone's
// 40rem breakpoint (`base.css`, `@media screen and (width <= 40rem)`;
// `annotation-theme.css`, `@media screen and (width > 40rem)`). Above it, desktop
// sidecars, split windows and tablets keep margin cards beside or above/below their
// targets; at or below it, every thread opens in the floating panel.
const cardWindow = matchMedia("(width > 40rem)");
export const windowHoldsCard = () => cardWindow.matches;
const cardWindowMoved = eventInvalidation(cardWindow, "change");
/** The same, read through `get`, so a reading follows the window crossing it. */
export const windowHoldsCardWith = (get: AtomRead) => {
  get(cardWindowMoved);
  return cardWindow.matches;
};

// The header a Layout sticks over its body, as a workspace does where the window is
// too small to be its screen (layouts.css, "Workspace"): what the body stands under is
// the header's height, which no CSS can read, so it is written here for the body's
// sticky-header slot (`--lf-top`, tokens.css) to add. Which header sticks is the
// stylesheet's to say; this reads its computed position.
const HEAD = "--lf-layout-head-h";
// Read off the box's children rather than by `:scope >`, which walks every element under
// the box to find one of its children (passages.js, `layoutBoxesIn`).
const layoutHeader = () => {
  const viewsMain = pageDocument()?.querySelector("main[data-lf-layout-shell='views']");
  const viewsHead = viewsMain
    ? ([...viewsMain.children].find((child) => child.localName === "header") ?? null)
    : null;
  if (viewsHead && getComputedStyle(viewsHead).position === "sticky") return viewsHead;
  return (
    [...(layoutBox()?.children ?? [])].find((child) => child.localName === "header") ??
    null
  );
};
const head = () => {
  const root = document.documentElement;
  const header = layoutHeader();
  const value =
    header && getComputedStyle(header).position === "sticky"
      ? `${header.getBoundingClientRect().height}px`
      : "";
  if (root.style.getPropertyValue(HEAD) === value) return false;
  if (value) setRuntimeRootStyle(root, HEAD, value);
  else removeRuntimeRootStyle(root, HEAD);
  return true;
};
export const readDocumentHeaders = () => ({ changed: head() });
