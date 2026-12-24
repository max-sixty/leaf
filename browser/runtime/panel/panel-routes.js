/* Compiled from panel-routes.ts by build/typescript.mjs; edit that file. */ /* The floating panel's routes, the record of the view it has open, and thread lookup,
   which its state and every part of it share (`panel.ts`). */

import { inlineText } from "../lib/inline.js";
import { workList } from "../state/work-lists.js";
import { threadName } from "../records/thread/messages.js";
import { threadNamed,                  } from "../records/thread/state.js";


// The menu's groups, each a list of the page's controls declaring it, in the menu's place.
export const GROUPS = Object.freeze([
  { name: "navigate", label: "Navigate" },
  { name: "annotate", label: "Annotations" },
]         );



// The tabbed view's tabs, in their strip's order (`tabsProps`), which ← and → turn
// (`SteppedTab`/`TurnedTab`, `panel-view.ts`), and the Go-to door to each list
// (page-keys/go-to-sequence.js), which its tab names.
export const PANEL_TABS = Object.freeze(["menu", "user", "agent", "threads"]         );



export const TAB_DOORS = Object.freeze({
  user: "navigation.panel.user",
  agent: "navigation.panel.agent",
  threads: "navigation.panel.threads",
}         );

// The tabbed view's tabs, each a view of its own, which the Leaf icon opens and puts away.
export const TABBED_VIEWS                                  = new Set([
  "menu",
  "work-list",
  "threads",
]);

// What a press on the Leaf icon opens (leaf-press.js, `opens`), by the name its label and tooltip give it.
export const LEAF_PRESSES = Object.freeze({
  menu: "Menu",
  user: "Questions",
  threads: "Threads",
}         );

// Rows held elsewhere, so the menu and its groups leave them out: by the menu's foot.
export const FOLD = "panel.floating.fold";
// The Leaf icon's press by key (leaf-press.js, `press`); the icon itself is the finger's route to it.
export const LEAF = "panel.floating.leaf";
// Versions' own `l` and `v`: the live latest revision, and the comparison with the
// version the user is on.
export const LATEST_VERSION_COMMAND = "panel.floating.versions.latest";
export const VERSIONS_COMPARE_COMMAND = "panel.floating.versions.compare";
export const HELD_ELSEWHERE                    = Object.freeze([
  "keyboard",
  `command:${FOLD}`,
]);


/** The name of a work list's tab, for the page's `agent`. */
export const tabLabel = (tab             , agent        ) =>
  workList(tab === "agent" ? agent : "me");

// What a door of the panel opens (`openDoor`): one of its views, or one of the work lists.


















// A route's key is also the `data-lf-row` of the menu's row that opens it, which going
// back stands on. A change of the top route's key, closing included, starts a fresh
// opening of the view (panel-state.js, `openingId`), so nothing one view held reaches the
// next, and a change that keeps the key keeps the opening. Each opening draws its view
// in a node of its own, so nothing the browser keeps on one view's node, such as how
// far it was scrolled, reaches the next.
export function panelRouteKey(route            )         {
  if (route.view === "thread") return `thread:${route.thread}`;
  if (route.view === "group") return `group:${route.group.name}`;
  return route.view;
}

const ROUTE_OVER

  = Object.freeze({
  thread: ["threads", "work-list", "menu"],
  versions: ["menu"],
  errors: ["menu"],
  group: ["menu"],
});

export function panelRouteOver(
  route            ,
)                                                            {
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
