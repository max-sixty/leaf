/* The page's first state answer, which every view draws from (`StateFeed.startFeed`), for
   a test that draws one: a page whose log is empty. */
import assert from "node:assert/strict";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";

if (applicationState.peek().document.revision === null) applicationState.identify(1);
assert.ok(applicationState.adopt(servedState({ taken: 0 })));
