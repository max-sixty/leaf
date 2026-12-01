/* Compiled from panel-routes.ts by build/typescript.mjs; edit that file. */ /* Shared route types, opening-record state, and view constants for the floating panel
   and its controllers (`floating-panel.js`, `box-motion-controller.ts`,
   `menu-controller.ts`, `threads-controller.ts`, `queue-controller.ts`,
   `field-controller.ts`). */








// The menu's groups, each a list of the page's controls declaring it, in the menu's place.
export const GROUPS = Object.freeze([
  { name: "navigate", label: "Navigate" },
  { name: "annotate", label: "Annotations" },
]         );



// The On view's tabs, in their strip's order (`onTabs`), which ← and → turn (`turnTab`),
// and the Go-to door to each list (page-keys/go-to-sequence.js), which its tab names.
export const ON_TABS = Object.freeze(["menu", "you", "agent", "threads"]         );

export const ON_DOORS = Object.freeze({
  you: "navigation.panel.queue",
  agent: "navigation.panel.agent",
  threads: "navigation.panel.threads",
}         );

// Rows held elsewhere, so the menu and its groups leave them out: by the menu's foot.
export const FOLD = "panel.floating.fold";
export const HELD_ELSEWHERE                    = Object.freeze([
  "keyboard",
  `command:${FOLD}`,
]);














































// What one opening of the view over the row keeps, from the change that opens it to
// the one that puts it away, by its route's key (`transition`): a change of key,
// closing included, starts a fresh opening, so nothing one view held reaches the
// next, and a change that keeps the key keeps the opening. Within it, a field goes
// back only where what it holds lapses while the view stands: the user's turn, a
// tab, a list refitting. Each opening draws its view in a node of its own, so nothing
// the browser keeps on one view's node, such as how far it was scrolled, reaches the
// next.
























export function createOpeningFactory()                {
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
