/* Page modes: the one provider of how the user moves between the kinds of surface they
 * work in, each giving way to the next as this module says:
 *
 * 1. View state (annotations hidden, pinned version, panel folded) persists across
 *    transitions and has no part here.
 * 2. Page modes (persistent: Draw, Design, Changes; one-shot: Select mode, page search,
 *    Capture area) share one slot. Entering a mode exits any incompatible mode standing,
 *    and open views and floating comment boxes give way to it, keeping every draft and
 *    stroke. Targeting modes (`select-mode`, `capture-area`) may nest inside Design mode
 *    (`nestIn`), so they keep Design mode's target set and design intent. Page search
 *    keeps an open view (`keepsView`), so searching from an open panel thread or margin
 *    card keeps that view and its reply editor intact.
 * 3. Reading and writing surfaces (a thread, the On lists, the Comment field, Resume writing, First
 *    unread) leave page modes as they open (`leavePageModes`), which exits every mode
 *    standing, and floating comment boxes and their reaction strip give way to them,
 *    keeping drafts and ink, whether or not a mode stood.
 * 4. Interrupts (Command reference, Page Map, Preview, Reactions, Response options, and
 *    the Leaf menu) stack above whatever is open and restore it on Escape.
 *
 * The panel's Threads stands between the two (panel/panel-nav.js, `keepsMode`): it opens
 * over the mode standing, so the Leaf icon's press, which always opens it, never costs
 * the user a mode, and floating comment boxes give way to it as to any reading surface.
 *
 * Every transition is this module's: entering, nesting, replacing (`enterPageMode`),
 * a mode ending on its own (`leavePageMode`), and leaving for a reading or writing
 * surface (`leavePageModes`). What stands is a reading of it (`pageModeStands`), which
 * is each mode's answer to whether it is on. The surfaces that give way are fixed
 * collaborators, which the application supplies as one document service
 * (`PageModeSurfaces`, application.js) from the surfaces it makes: this module asks
 * them to give way as part of each transition, in the caller's task and batch, and
 * each gives way by its own close. No surface registers with this module.
 *
 * Calling the surfaces through a service is the form Leaf takes for now, and it may not
 * be the most idiomatic Effect form. The alternatives: the surfaces reading a value each
 * mode's start writes, which would run them at the commit of an enclosing `Atom.batch`,
 * after the caller's later steps, where a focus move draws a surface half put away; or
 * each surface deriving whether it stands open from the modes, which would move its
 * close and its focus landing into its view.
 *
 * A transition keeps this order, which fixes rest on:
 * - Incompatible modes exit innermost first. Each leaves the reading before its `exit`
 *   runs, so an exit that leaves again (`leavePageMode`) finds nothing to do.
 * - A replaced mode exits silently: its `exit` says nothing (`{ spoken: false }`), so
 *   announcements don't collide.
 * - The entering mode stands, and draws its stance (`stand`), after the modes it
 *   replaces have exited and before open surfaces give way to it (#7813). A surface
 *   giving way draws a row that already shows the mode, and the mode's own paint reads
 *   the aim with the mode it replaced already gone.
 * - Open views give way before floating comment boxes stand down.
 * - A mode stands as `enterPageMode` returns, so area capture holds the slot before its
 *   view draws its keyboard scope.
 *
 * Each mode's `exit` is its own way out, run here rather than through its key row's
 * exit (its `mode`'s `exit`, dom/keyboard/key-reading.ts): a replaced mode exits
 * silently, and Select mode's way out for the user steps back from search to hints with
 * focus restoration rather than closing the picker outright. */
import { Context } from "/vendor/effect-ui.js";
import { getService } from "../base/document-context.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";

export type PageModeId = "draw" | "design" | "changes" | "select-mode" | "capture-area";

export type PageModeOptions = {
  /** The mode this one nests in, which stands on underneath it. */
  nestIn?: PageModeId;
  /** True when the mode borrows the panel's row over an open panel view or margin card
   * (page search) instead of closing the view. */
  keepsView?: boolean;
  /** Draws the mode's stance, such as its chip in the panel's row, once the modes it
   * replaces have exited and before open surfaces give way to it. */
  stand?: () => void;
};

/** The surfaces that give way to page modes, each by its own close: the floating
 *  panel's views and the margin's thread card (`putViewsAway`), and floating comment
 *  boxes with their reaction strip (`standDownCommentBoxes`). */
export class PageModeSurfaces extends Context.Service<
  PageModeSurfaces,
  Readonly<{ putViewsAway: () => void; standDownCommentBoxes: () => void }>
>()("leaf/PageModeSurfaces") {}

type Standing = Readonly<{ id: PageModeId; exit: () => void }>;

// The modes standing, outermost first.
const standing = createStateAtom<readonly Standing[]>([]);

/** Whether mode `id` stands. */
export const pageModeStands = (get: AtomRead, id: PageModeId) =>
  get(standing.atom).some((mode) => mode.id === id);

/** Whether any page mode stands. */
export const pageModesStand = (get: AtomRead) => get(standing.atom).length > 0;

/** Stand mode `id`, exiting each incompatible mode standing first, innermost first,
 *  then drawing the mode's stance (`stand`), and then having open surfaces give way
 *  to it. Passing `nestIn` keeps that mode standing underneath `id`. Entering the mode
 *  that stands innermost draws its stance again and asks nothing of the surfaces. */
export function enterPageMode(
  id: PageModeId,
  exit: () => void,
  { nestIn, keepsView = false, stand }: PageModeOptions = {},
): void {
  if (standing.peek().at(-1)?.id === id) {
    stand?.();
    return;
  }
  for (;;) {
    const modes = standing.peek();
    const index = modes.findLastIndex((mode) => mode.id !== nestIn && mode.id !== id);
    if (index < 0) break;
    standing.set(modes.toSpliced(index, 1));
    modes[index]!.exit();
  }
  const modes = standing.peek();
  if (!modes.some((mode) => mode.id === id)) standing.set([...modes, { id, exit }]);
  stand?.();
  const surfaces = getService(PageModeSurfaces);
  if (!keepsView) surfaces.putViewsAway();
  surfaces.standDownCommentBoxes();
}

/** Release mode `id` from the slot when it exits on its own. */
export function leavePageMode(id: PageModeId): void {
  const modes = standing.peek();
  if (modes.some((mode) => mode.id === id))
    standing.set(modes.filter((mode) => mode.id !== id));
}

/** Exit every mode standing, innermost first, for a reading or writing surface (a
 *  thread, an On list, the Comment field, Resume writing, or First unread), and stand floating
 *  comment boxes down, keeping every draft and stroke. */
export function leavePageModes(): void {
  for (let mode = standing.peek().at(-1); mode; mode = standing.peek().at(-1)) {
    standing.set(standing.peek().slice(0, -1));
    mode.exit();
  }
  getService(PageModeSurfaces).standDownCommentBoxes();
}
