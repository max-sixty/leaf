/* The margin the annotation overlay draws (annotation-overlay/margin-projection.js), as
   the page's other owners act through it. The overlay loads apart from the runtime, so
   nothing imports it (`.config/dependency-cruiser.mjs`, `core-independent-of-overlay`):
   the application provides the overlay's margin as `Margin`, and a page that draws its
   own annotations reads the default, a margin with nothing in it. */
import { Context } from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import type { InventoryRow } from "../features/annotation-inventory.js";
import type { BoxPlacement } from "./composing/box.js";

/** What the page asks of its margin: the target a control in it stands for and whether a
 *  target's row holds a node, the entries it shows, what each says and its press, the
 *  choices it shows for a target, and the thread a control opens; to put its card away,
 *  open a widget's thread, let go of an entry the Page Map acts on and say where the user
 *  lands for it, and lay itself out now; and the floating comment box's placement beside
 *  its target. */
export type MarginService = Readonly<{
  closeCard: () => void;
  pressMark: (widget: string) => boolean;
  marginEntryChoices: (target: Element | null) => HTMLElement[];
  marginEntryContextContains: (target: Element | null, node: Element | null) => boolean;
  marginTargetAt: (node: Element | null) => Element | null;
  marginThread: (node: Element | null) => string | null;
  visibleMarginEntries: () => HTMLElement[];
  marginEntryKind: (control: Element) => string | null;
  activateMarginEntry: (control: HTMLElement) => unknown;
  reactionsShown: () => boolean;
  releaseForMap: (entry: InventoryRow) => void;
  mapFocusTarget: (entry: InventoryRow) => Element | null;
  flushLayout: () => void;
  placeComment: (box: HTMLElement) => FloatingPlacement;
}>;
/** The floating box's placement as the box's view holds it (box-view.js,
 *  `FloatingPlace`): what the box's acts ask of it, and its view's own starting afresh,
 *  letting go of where the box stood, and letting go of the box. */
export type FloatingPlacement = BoxPlacement &
  Readonly<{ restart: () => void; clear: () => void; letGo: () => void }>;

const nothing = () => {};
export const Margin = Context.Reference<MarginService>("leaf/Margin", {
  defaultValue: () => ({
    closeCard: nothing,
    pressMark: () => false,
    marginEntryChoices: () => [],
    marginEntryContextContains: () => false,
    marginTargetAt: () => null,
    marginThread: () => null,
    visibleMarginEntries: () => [],
    marginEntryKind: () => null,
    activateMarginEntry: nothing,
    reactionsShown: () => false,
    releaseForMap: nothing,
    mapFocusTarget: () => null,
    flushLayout: nothing,
    placeComment: () => ({
      place: nothing,
      frame: () => null,
      ready: () => false,
      placed: createStateAtom<string | null>(null),
      restart: nothing,
      clear: nothing,
      letGo: nothing,
    }),
  }),
});
