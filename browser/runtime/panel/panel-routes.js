/* Compiled from panel-routes.ts by build/typescript.mjs; edit that file. */ /* Shared route types, opening-record state, view constants, and thread lookup helpers
   for the floating panel and its controllers (`floating-panel.ts`,
   `box-motion-controller.ts`, `menu-controller.ts`, `threads-controller.ts`,
   `queue-controller.ts`, `field-controller.ts`, `panel-thread-controller.ts`,
   `panel-keyboard-controller.ts`). */

import { inlineText } from "../lib/inline.js";
import { threadName } from "../records/thread/messages.js";
import { threadNamed,                  } from "../records/thread/state.js";


// The menu's groups, each a list of the page's controls declaring it, in the menu's place.
export const GROUPS = Object.freeze([
  { name: "navigate", label: "Navigate" },
  { name: "annotate", label: "Annotations" },
]         );



// The On view's tabs, in their strip's order (`onTabsProps`), which ← and → turn
// (`SteppedTab`/`TurnedTab`, `panel-view.ts`), and the Go-to door to each list
// (page-keys/go-to-sequence.js), which its tab names.
export const ON_TABS = Object.freeze(["menu", "you", "agent", "threads"]         );



export const ON_DOORS = Object.freeze({
  you: "navigation.panel.queue",
  agent: "navigation.panel.agent",
  threads: "navigation.panel.threads",
}         );

// The On view's tabs, each a view of its own, which the leaf opens and puts away.
export const ON_VIEW                                  = new Set([
  "menu",
  "queue",
  "threads",
]);

// What a press on the leaf opens (`leafOpens`), by the name its label and tooltip give it.
export const LEAF_PRESSES = Object.freeze({
  menu: "Page menu",
  you: "On Me",
  threads: "Threads",
}         );

// Rows held elsewhere, so the menu and its groups leave them out: by the menu's foot.
export const FOLD = "panel.floating.fold";
// The leaf's press by key (`pressLeaf`), which the leaf itself is the finger's route to.
export const LEAF = "panel.floating.leaf";
// Versions' own `l` and `v`: the live latest version, and the comparison with the
// version the user is on.
export const LATEST_VERSION_COMMAND = "panel.floating.versions.latest";
export const VERSIONS_COMPARE_COMMAND = "panel.floating.versions.compare";
export const HELD_ELSEWHERE                    = Object.freeze([
  "keyboard",
  `command:${FOLD}`,
]);



// What a door of the panel opens (`openDoor`): one of its views, or one of On's lists.























// A route's key is also the `data-lf-row` of the menu's row that opens it, which going
// back stands on, and determines whether a route transition starts a fresh `Opening`.
export function panelRouteKey(route            )         {
  if (route.view === "thread") return `thread:${route.thread}`;
  if (route.view === "group") return `group:${route.group.name}`;
  return route.view;
}

const ROUTE_OVER

  = Object.freeze({
  thread: ["threads", "queue", "menu"],
  versions: ["menu"],
  errors: ["menu"],
  group: ["menu"],
});

export function panelRouteOver(
  route            ,
)                                                        {
  return ROUTE_OVER[route.view];
}

// The trail a route opens at from anywhere other than a list it opens over.
export function pathToRoute(route            )                        {
  const [over] = panelRouteOver(route) ?? [];
  return over ? [{ view: over }, route] : [route];
}















export const threadByKey = (key                           , state             ) =>
  key ? threadNamed(key, state) : null;

// The thread a route shows, where it shows one the reading holds.
export const threadOf = (route                               , state             ) =>
  route?.thread ? threadByKey(route.thread, state) : null;

export const threadTitle = (key        , state             ) => {
  const thread = threadByKey(key, state);
  return thread ? inlineText(threadName(thread)) : "this thread";
};

// What one opening of the view over the row keeps, from the change that opens it to
// the one that puts it away, by its route's key (`transition`): a change of key,
// closing included, starts a fresh opening, so nothing one view held reaches the
// next, and a change that keeps the key keeps the opening. Within it, a field goes
// back only where what it holds lapses while the view stands: the user's turn, a
// tab, a list refitting. Each opening draws its view in a node of its own, so nothing
// the browser keeps on one view's node, such as how far it was scrolled, reaches the
// next.




















export function createOpening(id        )          {
  let markShown = () => {};
  const shown = new Promise      ((resolve) => (markShown = resolve));
  return {
    shown,
    markShown,
    id,
    drawn: false,
    arrived: false,
    landed: false,
    room: null,
    rewriting: false,
  };
}
