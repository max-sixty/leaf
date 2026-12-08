/* What Leaf's boot (`browser/leaf.ts`) has done before a widget draws, for a test that
   draws one: it has imported the seat that draws widgets and mounted the application
   (`mountApplication`). The application here holds what a widget drawn in these tests
   reaches, from the modules the application takes it from: the registers a margin
   entry and a widget's keys join, the hold a reading takes, the release of a failed
   widget's thread seats, and the page's threads as their placement reads them, with no
   comment box open and no server to comment through. A test of a route the application
   builds, such as recording a widget's action, mounts its own over this one.

   `dom.mjs` doesn't mount this for every test, since these modules read the document
   as they evaluate: a test that first declares its document, such as the canonical link
   a page's server adds, imports them only after. */
import "/runtime/host/widget-seat.js";
import { setMounted } from "/runtime/host/mounted.js";
import { registerContribution } from "/runtime/features/contributions.js";
import {
  refreshContributedCommands,
  setContributedCommands,
} from "/runtime/dom/keyboard/scopes.js";
import { releaseThreadSeats } from "/runtime/records/thread/surfaces.js";
import { createHeldReading } from "/runtime/records/thread/held-news.js";
import { readThreads } from "/runtime/records/thread/placement.js";

setMounted(
  /** @type {any} */ ({
    registerContribution,
    setContributedCommands,
    refreshContributedCommands,
    releaseThreadSeats,
    createHeldReading,
    readThreads: (get, region) =>
      Object.freeze({
        ...readThreads(get, region),
        outdated: new Set(),
        composing: null,
        commentable: false,
      }),
  }),
);
