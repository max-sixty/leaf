/* The annotation overlay (annotation-overlay/index.js) as the annotations' other owners
   act through it, or null on a page that draws its own annotations. The overlay loads
   apart from the runtime, so nothing imports it
   (`.config/dependency-cruiser.mjs`, `core-independent-of-overlay`): the application
   stands it here once it has loaded, before any owner acts. */
import type { createMarginProjection } from "./annotation-overlay/margin-projection.js";
import type { placeComment } from "./annotation-overlay/composing/floating-response.js";

export type Overlay = Readonly<{
  /** What the annotations ask of the margin: the target a control in it stands for and
   *  whether it holds one, the choices it shows for a target, the thread a control opens,
   *  and to put its card away, place it again, or hand back the control reactions
   *  covered. */
  margin: Pick<
    ReturnType<typeof createMarginProjection>,
    | "closeCard"
    | "marginEntryChoices"
    | "marginEntryContextContains"
    | "marginTargetAt"
    | "marginThread"
    | "reactionsShown"
    | "returnToCovered"
    | "scheduleMarginCardPosition"
  >;
  /** Places the floating comment box it is given beside its target. */
  placeComment: typeof placeComment;
}>;
export let overlay: Overlay | null = null;
export const standOverlay = (loaded: Overlay | null) => {
  overlay = loaded;
};
