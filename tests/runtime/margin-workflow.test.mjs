import assert from "node:assert/strict";
import test from "node:test";
import { contributionEntry } from "../../browser/runtime/base/contribution-model.js";
import {
  entryAttributes,
  receiptAttributes,
  syncAgentArrival,
} from "../../browser/runtime/features/contribution-controls.js";
import { servedState, servedWorkflow } from "../served.mjs";

// Where a workflow stands (`server/records/work-status.ts`), with the line the agent last
// wrote on it.
const RUNNING = { state: "running" };
const DELIVERED = { state: "waiting", delivered: true };
const workflow = (standing) =>
  servedWorkflow({
    id: `${standing.state}-${standing.reason}-${standing.delivered}-workflow`,
    ...standing,
    detail: "Preparing an update",
  });

const face = (receipt) => receiptAttributes(receipt)["data-lf-agent-workflow"];

test("margin workflow paint distinguishes live work from stalled work", () => {
  assert.equal(face(workflow(RUNNING)), "working");
  assert.equal(
    face(workflow({ state: "stalled", reason: "quiet", delivered: true })),
    undefined,
  );
  assert.equal(
    face(workflow({ state: "stalled", reason: "stopped", delivered: true })),
    undefined,
  );
});

test("a receipt paints its face and says its workflow's word with its line", () => {
  // Threads says the workflow's word (`workflowWord`); the margin and Page Map control
  // carrying it says the same, under the face that word's standing takes, after what
  // the entry itself says.
  assert.deepEqual(receiptAttributes(workflow(RUNNING)), {
    "data-lf-agent-workflow": "working",
    "data-lf-turn": undefined,
    "aria-description": "On it · Preparing an update",
  });
  const delivered = entryAttributes(
    contributionEntry({
      key: "ship",
      symbol: "check",
      label: "Ship",
      description: "Waits for the build",
    }),
    { receipt: workflow(DELIVERED) },
  );
  assert.equal(delivered["data-lf-agent-workflow"], "delivered");
  assert.equal(
    delivered["aria-description"],
    "Waits for the build · Delivered · Preparing an update",
  );
});

// The Margin and Page Map draw a claim's carriers apart and join its one arrival: a
// carrier drawn partway through takes the pulse from there, and one drawn after it
// ends takes none. Once no published workflow holds the claim, a claim that comes back
// arrives anew, on the carrier that drew it before too.
test("a claim's carriers share one arrival while a published workflow holds it", async (t) => {
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  document.body.dataset.lfPresented = "";
  t.after(() => delete document.body.dataset.lfPresented);
  document.documentElement.style.setProperty("--lf-motion-agent-arrival", "1000ms");
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const claimed = servedWorkflow({
    id: "claimed-workflow",
    state: "running",
    delivered: true,
  });
  let taken = 0;
  const publish = (workflows) =>
    assert.equal(
      applicationState.adopt(servedState({ taken: ++taken, workflows })),
      true,
    );
  // The delay a carrier's pulse starts at as it draws `receipt`, or null for none.
  const carry = (control, receipt = claimed) => {
    syncAgentArrival(control, receipt);
    return control.hasAttribute("data-lf-agent-arrival")
      ? control.style.getPropertyValue("--lf-agent-arrival-delay")
      : null;
  };
  const carrier = () => document.createElement("button");
  const margin = carrier();
  applicationState.identify(1);
  publish([claimed]);
  assert.equal(carry(margin), "0ms");
  now = 400;
  assert.equal(carry(carrier()), "-400ms");
  now = 1400;
  assert.equal(carry(carrier()), null);

  // The update settles, and its carrier draws it without the claim.
  publish([]);
  assert.equal(carry(margin, null), null);
  now = 2000;
  publish([claimed]);
  assert.equal(carry(margin), "0ms");
});
