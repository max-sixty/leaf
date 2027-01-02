/* The margin the annotation overlay draws (annotation-overlay/margin-projection.js), as
   the page's other owners act through it. The overlay loads apart from the runtime, so
   nothing imports it (`.config/dependency-cruiser.mjs`, `core-independent-of-overlay`):
   the application provides the overlay's margin as `Margin`, and a page that draws its
   own annotations reads the default, a margin with nothing in it. */
import { type AtomRegistry, Context, Effect, type Scope } from "/vendor/effect-ui.js";
import type { InventoryRow } from "../features/annotation-inventory.js";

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
  /** Shows the controls of the change `node` is in, where its words open them. */
  openChange: (node: Node | null) => void;
  marginThread: (node: Element | null) => string | null;
  visibleMarginEntries: () => HTMLElement[];
  marginEntryKind: (control: Element) => string | null;
  activateMarginEntry: (control: HTMLElement) => unknown;
  reactionsShown: () => boolean;
  releaseForMap: (entry: InventoryRow) => void;
  mapFocusTarget: (entry: InventoryRow) => Element | null;
  flushLayout: () => void;
  /** Places the floating comment box (composing/floating-response.js). */
  placeComment: (
    box: HTMLElement,
  ) => Effect.Effect<
    (subject: string | null) => void,
    never,
    AtomRegistry.AtomRegistry | Scope.Scope
  >;
}>;
const nothing = () => {};
export const Margin = Context.Reference<MarginService>("leaf/Margin", {
  defaultValue: () => ({
    closeCard: nothing,
    pressMark: () => false,
    marginEntryChoices: () => [],
    marginEntryContextContains: () => false,
    marginTargetAt: () => null,
    openChange: nothing,
    marginThread: () => null,
    visibleMarginEntries: () => [],
    marginEntryKind: () => null,
    activateMarginEntry: nothing,
    reactionsShown: () => false,
    releaseForMap: nothing,
    mapFocusTarget: () => null,
    flushLayout: nothing,
    placeComment: () => Effect.succeed(nothing),
  }),
});
