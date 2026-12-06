import assert from "node:assert/strict";
import test from "node:test";
import {
  presentContributionEntry,
  presentContributionReading,
  presentContributionReceipts,
} from "../../browser/runtime/features/contribution-controls.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { servedState, servedWorkflow } from "../served.mjs";

// Where a workflow stands (`standing.py`), with the line the agent last wrote on it.
const RUNNING = { state: "running" };
const DELIVERED = { state: "waiting", seen: true };
const workflow = (standing) =>
  servedWorkflow({
    id: `${standing.state}-${standing.reason}-${standing.seen}-workflow`,
    ...standing,
    detail: "Preparing an update",
  });

test("margin workflow paint distinguishes live work from stalled work", () => {
  const control = document.createElement("button");

  presentContributionReceipts(control, workflow(RUNNING), false);
  assert.equal(control.getAttribute("data-lf-agent-workflow"), "working");

  presentContributionReceipts(
    control,
    workflow({ state: "stalled", reason: "quiet", seen: true }),
    false,
  );
  assert.equal(control.hasAttribute("data-lf-agent-workflow"), false);

  presentContributionReceipts(
    control,
    workflow({ state: "stalled", reason: "stopped", seen: true }),
    false,
  );
  assert.equal(control.hasAttribute("data-lf-agent-workflow"), false);
});

test("a receipt paints its face and says its workflow's word with its line", () => {
  // Threads says the workflow's word (`workflowWord`); the margin and Page Map control
  // carrying it says the same, under the face that word's standing takes.
  const control = document.createElement("button");
  presentContributionReceipts(control, workflow(RUNNING), false);
  assert.equal(control.getAttribute("data-lf-agent-workflow"), "working");
  assert.equal(control.getAttribute("aria-description"), "On it · Preparing an update");
  presentContributionReceipts(control, workflow(DELIVERED), false);
  assert.equal(control.getAttribute("data-lf-agent-workflow"), "delivered");
  assert.equal(
    control.getAttribute("aria-description"),
    "Delivered · Preparing an update",
  );
});

test("an entry draws the receipts it is given and keeps those a seat painted", () => {
  const control = document.createElement("button");
  const entry = { key: "apply", icon: "check", label: "Apply" };
  presentContributionEntry(control, entry, {
    receipt: workflow(RUNNING),
    awaitsUser: true,
  });
  assert.equal(control.getAttribute("data-lf-agent-workflow"), "working");
  assert.equal(control.getAttribute("data-lf-turn"), "user");
  // A seat that paints the receipts on every pass redraws the entry without them
  // (`materializeContributionControls`).
  presentContributionEntry(control, entry);
  assert.equal(control.getAttribute("data-lf-agent-workflow"), "working");
  assert.equal(control.getAttribute("data-lf-turn"), "user");
  presentContributionEntry(control, entry, { receipt: null });
  assert.equal(control.hasAttribute("data-lf-agent-workflow"), false);
  assert.equal(control.getAttribute("data-lf-turn"), "user");
  presentContributionEntry(control, entry, { awaitsUser: false });
  assert.equal(control.hasAttribute("data-lf-turn"), false);
});

test("an entry's face shows its icon or glyph and its badges, and writes only what changed", async () => {
  const control = document.createElement("button");
  document.body.append(control);
  const face = () => ({
    icon:
      control.querySelector(":scope > svg.lf-margin-entry-icon")?.dataset.lfIcon ??
      null,
    glyph:
      control.querySelector(":scope > .lf-margin-entry-glyph")?.textContent ?? null,
    dot: Boolean(control.querySelector(":scope > .lf-badges > .lf-unread-dot")),
    count:
      control.querySelector(":scope > .lf-badges > .lf-badge-count")?.textContent ??
      null,
  });
  // What a caller put in the control stays, before the face.
  const own = document.createTextNode("Read");
  control.append(own);
  presentContributionEntry(control, { key: "q", icon: "comment", label: "Thread" });
  assert.deepEqual(face(), { icon: "comment", glyph: null, dot: false, count: null });
  // Another icon keeps its <svg>, which a press may have started on.
  const svg = control.querySelector("svg");
  presentContributionEntry(control, { key: "q", icon: "change", label: "Thread" });
  assert.deepEqual(face(), { icon: "change", glyph: null, dot: false, count: null });
  assert.equal(control.querySelector("svg"), svg);
  const thread = { key: "q", glyph: "🤔", label: "Thread", count: 3 };
  presentContributionEntry(control, thread, { unread: true });
  assert.deepEqual(face(), { icon: null, glyph: "🤔", dot: true, count: "3" });
  presentContributionEntry(control, thread);
  assert.deepEqual(face(), { icon: null, glyph: "🤔", dot: false, count: "3" });
  presentContributionEntry(control, { ...thread, count: 1 }, { unread: true });
  assert.deepEqual(face(), { icon: null, glyph: "🤔", dot: true, count: null });
  assert.equal(control.firstChild, own);

  // Each pass presents every entry, so one presented unchanged writes nothing.
  const writes = [];
  const watch = new MutationObserver((records) => writes.push(...records));
  watch.observe(control, { subtree: true, childList: true, characterData: true });
  presentContributionEntry(control, { ...thread, count: 1 }, { unread: true });
  await Promise.resolve();
  assert.deepEqual(writes, []);
  watch.disconnect();

  // Draft state paints the faint grey dot when nothing is unread (even on a user-turn
  // entry), and yields to unread news when unread is also true.
  const dot = () => control.querySelector(":scope > .lf-badges > .lf-unread-dot");
  presentContributionReading(control, thread, {
    awaitsUser: true,
    unread: false,
    unreadOnUser: false,
    draft: true,
  });
  assert.equal(dot()?.hasAttribute("data-lf-drafts"), true);
  assert.equal(dot()?.hasAttribute("data-lf-turn"), false);
  presentContributionReading(control, thread, {
    awaitsUser: true,
    unread: true,
    unreadOnUser: true,
    draft: true,
  });
  assert.equal(dot()?.hasAttribute("data-lf-drafts"), false);
  assert.equal(dot()?.getAttribute("data-lf-turn"), "user");
  presentContributionReading(control, thread, {
    awaitsUser: false,
    unread: false,
    draft: false,
  });
  assert.equal(dot(), null);
  control.remove();
});

test("a refused widget move without a projection coordinate does not break the annotation inventory", async () => {
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { createAnnotationInventory, inventoryReading } =
    await import("/runtime/features/annotation-inventory.js");
  applicationState.identify(1);
  const attempt = "margin-unprojected-move";
  applicationState.enqueue(
    {
      kind: "action",
      attempt,
      revision: 1,
      widget: "unprojected-widget",
      unit: "unprojected-widget",
      action: "move",
      detail: {},
    },
    "2026-10-31T12:00:00Z",
  );
  applicationState.refuse(attempt);
  const pending = applicationState
    .peek()
    .effective.workflows.find((item) => item.id === `rejected:${attempt}`);
  assert.equal(pending.coordinate, null);
  const inventory = createAnnotationInventory({
    openThread: () => {},
    goToObligation: () => {},
  });
  try {
    assert.doesNotThrow(() => inventory.collect(inventoryReading(readAtom)));
  } finally {
    applicationState.release(new Set([attempt]));
  }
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
    seen: true,
  });
  let taken = 0;
  const publish = (workflows) =>
    assert.equal(
      applicationState.adopt(servedState({ taken: ++taken, workflows })),
      true,
    );
  // The delay a carrier's pulse starts at as it draws `receipt`, or null for none.
  const carry = (control, receipt = claimed) => {
    presentContributionReceipts(control, receipt, false);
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
