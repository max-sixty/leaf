/* leaf.page answers a page with no private copy at the edge, and one whose container has
   stopped from its saved record, so the page's next write waits while its agent's
   container launches. The tab reads which from the answer it last admitted. */
import assert from "node:assert/strict";
import { Effect } from "/vendor/effect-ui.js";
import { coreServicesLayer } from "/runtime/document-root.js";
import { ServerClient } from "/runtime/transport/server-client.js";
import { effectTest } from "./effect-test.mjs";

effectTest(
  "a write launches the agent after a passive or saved answer, not a live one",
  () =>
    Effect.gen(function* () {
      const serverClient = yield* ServerClient;
      /** @param {Record<string, string>} headers */
      const answer = (headers) => serverClient.admitResponse({ status: 200, headers });
      assert.equal(serverClient.writeLaunchesAgent(), false);
      answer({ "leaf-session": "passive" });
      assert.equal(serverClient.writeLaunchesAgent(), true);
      answer({ "leaf-session": "active" });
      assert.equal(serverClient.writeLaunchesAgent(), false);
      answer({ "leaf-session": "active", "leaf-state-source": "durable" });
      assert.equal(serverClient.writeLaunchesAgent(), true);
    }),
  { layer: coreServicesLayer },
);
