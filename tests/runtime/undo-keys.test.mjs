/* Undo's key follows the state its row reads through `get`: it runs while there is a
   gesture to take back, leaves bare `z` alone, and its menu control follows the clock
   without polling `/api/state` (records/undo.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { Effect } from "/vendor/effect-ui.js";
import { pageControls } from "/runtime/base/page-controls.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { UndoKeys } from "/runtime/records/undo.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";
import { effectTest } from "./effect-test.mjs";
import { clearBrowserStorage, createPageServer, openTab } from "./in-process-page.mjs";
import { hostKeyboard } from "./keyboard-host.mjs";

test("Undo's key runs while there is a gesture to take back and ignores bare z", async (t) => {
  const event = {
    kind: "action",
    id: "e1",
    seq: 1,
    widget: "choice",
    verb: "decide",
    detail: {},
    revision: 1,
  };
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      events: [event],
      browser: {
        basis: { through_seq: 1 },
        views: { 1: { basis: { through_seq: 1 }, undo: [{ event, newest: true }] } },
      },
    }),
  );
  await hostKeyboard(t, UndoKeys);
  // What Undo's row says it does now, as its owner reports it to the keyboard.
  const undoes = async () => {
    await setImmediate();
    return keyReading(readAtom)
      .input.scopes.flatMap(({ rows }) => rows)
      .find(({ command }) => command === "history.undo")?.does;
  };
  try {
    assert.equal(await undoes(), "runs");
    // Bare `z` is not consumed by UndoKeys; Mod+z is.
    const bareZ = new KeyboardEvent("keydown", {
      key: "z",
      bubbles: true,
      cancelable: true,
    });
    assert.equal(document.body.dispatchEvent(bareZ), true);
    const pressed = new KeyboardEvent("keydown", {
      key: "z",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    assert.equal(document.body.dispatchEvent(pressed), false);
    // With nothing of Leaf's to take back, the key is the browser's.
    applicationState.adopt(
      servedState({
        taken: 1,
        browser: {
          basis: { through_seq: 2 },
          views: { 1: { basis: { through_seq: 2 }, undo: [] } },
        },
      }),
    );
    assert.equal(await undoes(), "unavailable");
  } finally {
    applicationState.adopt(servedState());
  }
});

effectTest(
  "the undo control's age follows ServerClock ticks with zero /api/state fetches",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: '<p id="p">Policy.</p>' });
      const root = server.append({ kind: "comment", text: "Check policy." }).id;
      server.append({
        kind: "reply",
        author: "agent",
        agent: "Agent",
        parent: root,
        text: "Done.",
        responds: root,
      });
      const resolvedAt = Date.parse("2026-09-19T12:00:00+00:00");
      server.append({
        kind: "resolve",
        author: "user",
        thread: root,
        ts: new Date(resolvedAt).toISOString(),
      });

      const tab = yield* openTab(server);
      tab.refuse("/api/state");
      const stateReqsBefore = tab.requests.filter(
        (r) => r.path === "/api/state",
      ).length;
      const undoControl = () =>
        pageControls(readAtom).find((c) => c.key === "command:history.undo");

      assert.equal(undoControl()?.value, "just now");
      // Advance Effect TestClock by 5 minutes in 5s steps while the live SSE stream
      // sends keepalive comments (`:` lines, as `server/serving/sse.ts` does every 2s);
      // ServerClock's periodic tick updates the undo control's age with zero /api/state fetches.
      for (let elapsed = 0; elapsed < 5 * 60_000; elapsed += 5000) {
        server.sendKeepalive();
        yield* tab.advance(5000);
      }
      assert.equal(undoControl()?.value, "5m ago");
      assert.equal(
        tab.requests.filter((r) => r.path === "/api/state").length,
        stateReqsBefore,
      );
    }),
);
