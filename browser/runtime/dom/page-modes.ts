/* The page modes: Draw, Design and Changes, which last until the user leaves them, and
 * Select mode, page search and Capture area, which last for one choice. This module
 * decides how each gives way to the next, and to the surfaces the user reads and writes
 * in.
 *
 * - Entering a mode ends the modes standing that it doesn't nest in, has open views give
 *   way unless it keeps them, and has floating comment boxes stand down.
 * - Going to write, as the caret arrives in a box that takes words, whoever drew it,
 *   ends the modes that keep a press there from writing (application.ts): every mode for
 *   the panel's field, which any mode closes, and for any other box all but Changes, a way
 *   of reading that leaves the page's presses alone. The comment box is part of the mode it
 *   opens in, and a search of Leaf's own is no writing, so neither ends one.
 * - A panel view, Resume writing and First unread end every mode as they open, and
 *   floating comment boxes stand down for them, as for writing.
 * - Every draft and stroke is kept. View state, such as hidden annotations or a pinned
 *   version, and what stacks over the page, such as Page Map or the Leaf menu, have no
 *   part here.
 *
 * A mode is a value, and holds nothing of its own while it stands. What it leaves behind,
 * its `ended` clears, whoever ends it. A mode that another replaces ends without a word,
 * and what the user hears is said by the act they made.
 *
 * Every transition runs whole in its caller's task, in this order:
 * 1. The modes that give way end, innermost first, each out of the reading
 *    (`isPageModeActive`) before its `ended` runs.
 * 2. The new mode is in the reading, so a surface giving way draws a row that already
 *    shows it.
 * 3. Open views give way, then floating comment boxes, through the one listener the
 *    application registers (`onYield`). A mode starting is an event: a box opens over
 *    Draw mode with every stroke, so no surface can tell from the modes standing whether
 *    it is shut. */
import { Context, Layer } from "/vendor/effect-ui.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { focused } from "./focus.js";
import { retainUserIntent, type UserIntent } from "./user-intent.js";

type PageModeId =
  | "draw"
  | "design"
  | "changes"
  | "select-mode"
  | "page-search"
  | "capture-area";

export type PageMode = Readonly<{
  id: PageModeId;
  /** The modes that stand on underneath this one. */
  nestsIn?: readonly PageModeId[];
  /** Whether open views stay, as they do under page search and over Compare in Versions. */
  keepsView?: boolean;
  /** Clears what the mode leaves behind, in the task that ends it. */
  ended?: () => void;
}>;

type ActiveMode = Readonly<{
  mode: PageMode;
  // The control the user was on as the mode was asked for.
  opener: Element | null;
}>;

// Active page modes, outermost first.
const activeModes = createStateAtom<readonly ActiveMode[]>([]);
// Where the last mode the user backed out of hands them, until a view takes it, or a mode
// or another surface takes the user.
const owed = createStateAtom<Readonly<{
  opener: Element | null;
  intent: UserIntent;
  after: (() => void) | null;
}> | null>(null);

/** Whether mode `id` is active. */
export const isPageModeActive = (get: AtomRead, id: PageModeId) =>
  get(activeModes.atom).some(({ mode }) => mode.id === id);
/** Whether any page mode is active. */
export const hasActivePageModes = (get: AtomRead) => get(activeModes.atom).length > 0;
/** The hand-back a view owes the user once it has drawn the mode gone. */
export const pageModeHandBack = owed.atom;
/** Takes the hand-back, so that the next mode left, with others standing under it, is owed
 *  one of its own. */
export const takeHandBack = () => {
  const now = owed.peek();
  owed.set(null);
  return now;
};

export type PageModesService = Readonly<{
  /** Stands `mode`. Entering the innermost mode again does nothing. */
  enter: (mode: PageMode) => void;
  /** Ends mode `id` where it stands. With `back`, the user returns to the control they
   *  entered it from, and `after` runs once they are there. */
  leave: (
    id: PageModeId,
    options?: { back?: boolean; after?: (() => void) | null },
  ) => void;
  /** Ends every mode, for a surface the user reads or writes in. */
  leaveAll: () => void;
  /** Registers what gives way: open views, where `views` says so, then floating comment
   *  boxes. */
  onYield: (hear: (gives: { views: boolean }) => void) => () => void;
}>;
export class PageModes extends Context.Service<PageModes, PageModesService>()(
  "leaf/PageModes",
) {
  static readonly layer = Layer.sync(PageModes, () => {
    let yields: ((gives: { views: boolean }) => void) | null = null;
    const end = (ended: ActiveMode) => {
      activeModes.set(activeModes.peek().filter((one) => one !== ended));
      ended.mode.ended?.();
    };
    return PageModes.of({
      enter: (mode) => {
        if (activeModes.peek().at(-1)?.mode.id === mode.id) return;
        owed.set(null);
        const at = focused(readAtom);
        const givesWay = ({ mode: { id } }: ActiveMode) =>
          id !== mode.id && !mode.nestsIn?.includes(id);
        for (let last; (last = activeModes.peek().findLast(givesWay));) end(last);
        if (!isPageModeActive(readAtom, mode.id))
          activeModes.set([
            ...activeModes.peek(),
            { mode, opener: at === document.body ? null : at },
          ]);
        yields?.({ views: !mode.keepsView });
      },
      leave: (id, { back = false, after = null } = {}) => {
        const ended = activeModes.peek().find(({ mode }) => mode.id === id);
        if (!ended) return;
        end(ended);
        if (back) owed.set({ opener: ended.opener, intent: retainUserIntent(), after });
      },
      leaveAll: () => {
        owed.set(null);
        for (let last; (last = activeModes.peek().at(-1));) end(last);
        yields?.({ views: false });
      },
      onYield: (hear) => {
        yields = hear;
        return () => {
          if (yields === hear) yields = null;
        };
      },
    });
  });
}
