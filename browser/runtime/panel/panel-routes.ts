/* Shared route types, opening-record state, and view constants for the floating panel
   and its controllers (`floating-panel.js`, `box-motion-controller.ts`,
   `menu-controller.ts`, `threads-controller.ts`, `queue-controller.ts`,
   `field-controller.ts`). */
import type { Command } from "../dom/keyboard/bindings.js";
import type {
  NominationParts,
  PrimaryCollection,
} from "../records/thread/primary-reader.js";
import type { RaisedError } from "../transport/errors.js";
import type { MenuRowItem } from "./menu-view.js";

// The menu's groups, each a list of the page's controls declaring it, in the menu's place.
export const GROUPS = Object.freeze([
  { name: "navigate", label: "Navigate" },
  { name: "annotate", label: "Annotations" },
] as const);

export type MenuGroup = (typeof GROUPS)[number];

// The On view's tabs, in their strip's order (`onTabs`), which ← and → turn (`turnTab`),
// and the Go-to door to each list (page-keys/go-to-sequence.js), which its tab names.
export const ON_TABS = Object.freeze(["menu", "you", "agent", "threads"] as const);

export const ON_DOORS = Object.freeze({
  you: "navigation.panel.queue",
  agent: "navigation.panel.agent",
  threads: "navigation.panel.threads",
} as const);

// Rows held elsewhere, so the menu and its groups leave them out: by the menu's foot.
export const FOLD = "panel.floating.fold";
export const HELD_ELSEWHERE: readonly string[] = Object.freeze([
  "keyboard",
  `command:${FOLD}`,
]);

export type PanelRoute = (
  | { view: "thread"; thread: string }
  | { view: "group"; group: MenuGroup }
  | { view: "errors"; errors: readonly RaisedError[] }
  | { view: "menu" }
  | { view: "threads" }
  | { view: "queue" }
  | { view: "leaves" }
  | { view: "versions" }
) & {
  thread?: string;
  group?: MenuGroup;
  errors?: readonly RaisedError[];
};

export type RouteFor<K extends PanelRoute["view"]> = Extract<PanelRoute, { view: K }>;

export interface PanelView<R extends PanelRoute> {
  title: (route: R) => string;
  key?: (route: R) => string;
  quiet?: (route: R) => boolean;
  nominate?: (
    route: R,
    collection: PrimaryCollection,
    parts: NominationParts,
  ) => unknown;
  over?: readonly ("threads" | "queue" | "menu")[];
  rows?: string;
  at?: string;
  row?: PanelRoute;
  launcher?: boolean;
  keys?: readonly Command[];
  claims?: (binding: string) => boolean;
}

export type PanelViews = { [K in PanelRoute["view"]]: PanelView<RouteFor<K>> };

export interface PressedViewControl {
  node: Element;
  at: number;
  height: number | null;
  holds: number;
  keep: () => void;
}

// What one opening of the view over the row keeps, from the change that opens it to
// the one that puts it away, by its route's key (`transition`): a change of key,
// closing included, starts a fresh opening, so nothing one view held reaches the
// next, and a change that keeps the key keeps the opening. Within it, a field goes
// back only where what it holds lapses while the view stands: the user's turn, a
// tab, a list refitting. Each opening draws its view in a node of its own, so nothing
// the browser keeps on one view's node, such as how far it was scrolled, reaches the
// next.
export interface Opening {
  id: number;
  drawn: boolean;
  resolved: boolean | null;
  // The height the open view holds, a list's or a thread's, or null where it fits what
  // it holds, and whether the caret in a rewrite holds it (`rewriting`).
  room: number | null;
  rewriting: boolean;
  pressed: PressedViewControl | null;
  // Each row standing Threads draws, by its thread's key, with its section and the
  // change it is placed by (`drawnRows`), and each draft's row by its key
  // (`drawnDrafts`); null while no list stands, so the next paint draws every row where
  // it now belongs.
  drawnRows: Map<string, { section: string; at: number }> | null;
  drawnDrafts: Set<string> | null;
  // Whether this opening of a thread has shown Show on page, whose seat then stands
  // while the view does, so a revision detaching the thread moves nothing beside it.
  onPageSeat: boolean;
  openItem: string | null;
  seatHeights: Map<string, number>;
  menuSeats: MenuRowItem[] | null;
  menuLines: { summary: number; explain: number } | null;
}

export function createOpeningFactory(): () => Opening {
  let openingSeq = 0;
  return () => ({
    id: ++openingSeq,
    drawn: false,
    resolved: null,
    room: null,
    rewriting: false,
    pressed: null,
    drawnRows: null,
    drawnDrafts: null,
    onPageSeat: false,
    openItem: null,
    seatHeights: new Map(),
    menuSeats: null,
    menuLines: null,
  });
}
