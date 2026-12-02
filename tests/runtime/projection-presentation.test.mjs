/* The projection region claims what a publication owes it before the publication seals.

   A synchronous observer of the presentation coordinator (`watchPresentation`) sees
   each step: a publication opens unsealed, the region claims a paint, the publication
   seals, and the region paints. Were the region to claim after the seal, the observer
   would see the page presented with nothing owed for an instant, and a reader waiting
   on the region, as a widget's report does (host/reports.js), would go ahead before
   the marks it paints are on the page. The page's coverage stamp can't tell: it counts
   events, and a mark can change while the count stands. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  applicationState,
  presentDocument,
  readApplicationPresentation,
  watchPresentation,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { createProjectionPresentation } from "/runtime/records/projection/presentation.js";
import { servedState } from "../served.mjs";

const REGION = "projection:chrome";
const RESTATED = "data-lf-restated";
const spec = { unit: "widget" };
const action = (id, seq) => ({
  kind: "action",
  widget: "choice",
  action: "decide",
  detail: {},
  revision: 1,
  attempt: `attempt-${id}`,
  id,
  seq,
});
let taken = 0;
// A reading whose log holds `events`, each in force, restating `restated` since.
const reading = (events, restated = []) =>
  servedState({
    taken: ++taken,
    events,
    browser: {
      basis: { through_seq: events.length },
      views: {
        1: {
          basis: { through_seq: events.length },
          undo: [],
          document: {
            projection: {
              entries: events.map((event) => ({
                event,
                coordinate: ["choice", "choice", "decide"],
                spec,
                scope: "page",
                value: "decide",
                restated,
                absorbed: false,
                stands: true,
              })),
              actions: events.map((event) => event.id),
              desired: events.slice(-1).map((event) => event.id),
            },
          },
        },
      },
    },
  });

adoptRegistry({ $layer: { generation: "projection-presentation" }, $decisions: {} });
document.body.innerHTML = '<lf-choice id="choice"></lf-choice>';
const choice = document.getElementById("choice");
applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.read().document,
  registry: {
    "lf-choice": { verbs: { decide: { ...spec, writer: "user" } } },
    $states: { "lf-choice": { decide: { writer: "user", definition: {} } } },
  },
  authored: new Map([
    [
      "choice",
      {
        tag: "lf-choice",
        specs: new Map([["decide", spec]]),
        positions: {},
        state: { decide: { action: null, value: null, detail: {} } },
      },
    ],
  ]),
  descriptors: new Map(),
});
createProjectionPresentation();
applicationState.adopt(reading([action("e1", 1)]));

// What a synchronous observer of the coordinator sees from `run` until the page has
// caught up: whether the current publication is sealed, and whether the projection
// region is owed a paint, each change once.
async function observe(run) {
  await whenApplicationPresented();
  const seen = [];
  const stop = watchPresentation(() => {
    const { sealed, pending } = readApplicationPresentation();
    const step = { sealed, owed: pending.includes(REGION) };
    const last = seen.at(-1);
    if (!last || last.sealed !== step.sealed || last.owed !== step.owed)
      seen.push(step);
  });
  seen.length = 0;
  run();
  await whenApplicationPresented();
  stop();
  return seen;
}
const OPENED = { sealed: false, owed: false };
const CLAIMED = { sealed: false, owed: true };
const SEALED_OWING = { sealed: true, owed: true };
const PRESENTED = { sealed: true, owed: false };

test("a publication an unrelated atom's listener makes seals after the region claims", async () => {
  const other = createStateAtom(0);
  const stop = documentRuntime.registry.subscribe(other.atom, (value) => {
    if (value === 1)
      applicationState.adopt(reading([action("e1", 1), action("e2", 2)]));
  });
  const seen = await observe(() => other.set(1));
  stop();
  assert.deepEqual(seen, [OPENED, CLAIMED, SEALED_OWING, PRESENTED]);
});

test("a mark that changes while the event count stands is claimed before the seal", async () => {
  const events = applicationState.read().authoritative.events;
  const stamp = document.body.getAttribute("data-lf-applied");
  assert.equal(stamp, String(events.length));
  assert.equal(choice.hasAttribute(RESTATED), false);
  const seen = await observe(() => applicationState.adopt(reading(events, ["choice"])));
  assert.deepEqual(seen, [OPENED, CLAIMED, SEALED_OWING, PRESENTED]);
  assert.equal(choice.getAttribute(RESTATED), "1");
  assert.equal(document.body.getAttribute("data-lf-applied"), stamp);
});

test("presenting the document claims the region with a reading that has not changed", async () => {
  // Taken off behind the region's back, so only a paint puts it back.
  choice.removeAttribute(RESTATED);
  const seen = await observe(() => void presentDocument());
  assert.deepEqual(seen, [SEALED_OWING, PRESENTED]);
  assert.equal(choice.getAttribute(RESTATED), "1");
});

test("a publication that moves nothing the region paints owes it no paint", async () => {
  const unread = await observe(() =>
    applicationState.setHostAvailable(!applicationState.read().hostAvailable),
  );
  assert.deepEqual(unread, [OPENED, PRESENTED]);
  // The reading reads the phase, but going offline leaves everything it holds as it was.
  const unchanged = await observe(() => applicationState.setPhase("offline"));
  assert.deepEqual(unchanged, [OPENED, PRESENTED]);
});
