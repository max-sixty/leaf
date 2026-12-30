/* `SeatInner` and `seatPhase` state-machine invariants (`Story.explore`,
   browser/runtime/host/widget-seat.ts): failure retry gating, attempt monotonicity,
   output publication, subscription holds, and presentation-phase rules. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component } from "/vendor/effect-ui.js";
import "./boot.mjs";
import {
  PublishOutputs,
  SeatInner,
  SeatInnerMsg,
  SeatKeptFamily,
  seatPhase,
} from "/runtime/host/widget-seat.js";
import { PAGE_OUTPUT_SCOPE } from "/runtime/state/page-source.js";

const makeExt = (stateValue = "idle", inputFailed = false) =>
  Object.freeze({
    node: Object.freeze({
      tag: "lf-local",
      key: "local-1",
      attrs: Object.freeze({ id: "local-1" }),
      children: Object.freeze([]),
      inReadonly: false,
      scope: PAGE_OUTPUT_SCOPE,
    }),
    scope: PAGE_OUTPUT_SCOPE,
    scopeKey: "page",
    authoredChildren: Object.freeze([]),
    state: Object.freeze({
      choose: Object.freeze({ available: true, value: stateValue }),
    }),
    recorded: null,
    settlement: null,
    activeView: undefined,
    data: Object.freeze({ id: "local-1", scope: "page" }),
    standIn: undefined,
    inputFailed,
    quietWords: "",
    originMarks: Object.freeze({}),
  });

const makeRoot = (ext) => ({
  attrs: ext.node.attrs,
  source: ext.node,
  widget: { data: ext.data, standIn: undefined, refusal: null },
  quiet: "",
  failure: null,
});

test("Story.explore: SeatInner retry gating, attempt monotonicity, outputs, and hold subscriptions", () => {
  const ext = makeExt("idle");
  const currentWidgetProps = {
    attrs: ext.node.attrs,
    children: ext.authoredChildren,
    readonly: false,
    surface: "page",
    state: ext.state,
    kept: { open: true },
    ...ext.data,
  };
  const staleWidgetProps = {
    ...currentWidgetProps,
    state: { choose: { available: true, value: "stale" } },
  };
  const props = {
    ext,
    root: makeRoot(ext),
    told: null,
    drawing: true,
    holds: [1, 2],
  };

  const explored = Story.explore(SeatInner, props, {
    shared: [[SeatKeptFamily, { open: true }]],
    messages: [
      SeatInnerMsg.Failed({ props: currentWidgetProps }),
      SeatInnerMsg.Failed({ props: staleWidgetProps }),
      SeatInnerMsg.Changed(),
      SeatInnerMsg.Outputs({ reports: [{ count: 1 }] }),
    ],
    commands: [[PublishOutputs, { success: () => [Component.noop] }]],
    transition: ({ before, message, after }) => {
      assert.ok(after.attempt >= before.attempt, "attempt key is monotonic");
      // Failing on the exact props currently drawn stays failed on the same attempt
      // rather than looping endlessly.
      if (message._tag === "Failed" && message.props === currentWidgetProps) {
        assert.equal(after.attempt, before.attempt);
        assert.deepEqual(after.failedProps, currentWidgetProps);
      }
      // Failing on props that already moved on immediately retries under a new attempt.
      if (message._tag === "Failed" && message.props === staleWidgetProps) {
        assert.equal(after.attempt, before.attempt + 1);
        assert.equal(after.failedProps, null);
      }
      // Changed never bumps attempt when healthy or when current props still match failedProps.
      if (message._tag === "Changed" && before.failedProps === null) {
        assert.equal(after.attempt, before.attempt);
        assert.equal(after.failedProps, null);
      }
      if (message._tag === "Outputs") {
        assert.deepEqual(after, before);
      }
    },
    invariant: ({ model, pending, subscriptions }) => {
      assert.ok(model.attempt >= 0);
      const subs = subscriptions();
      assert.ok(subs.includes("leaf/SeatDrawing"), "drawing holds SeatDrawing");
      assert.ok(
        subs.some((s) => s.includes("leaf/SeatHold") && s.includes("1")),
        "hold 1 is subscribed",
      );
      assert.ok(
        subs.some((s) => s.includes("leaf/SeatHold") && s.includes("2")),
        "hold 2 is subscribed",
      );
      for (const { command } of pending) {
        assert.equal(command.name, PublishOutputs.key);
      }
    },
    depth: 4,
  });
  assert.ok(explored.states > 10, `explored ${explored.states} SeatInner states`);
});

test("seatPhase enforces loading, rendered, failed, busy, and owes invariants across all combinations", () => {
  const extOk = makeExt("idle", false);
  const extInputFailed = makeExt("idle", true);
  const reportCases = [
    ["empty", []],
    ["loading", [{ drew: extOk }, "loading"]],
    ["drawn", [{ drew: extOk }, "root"]],
    ["busy", [{ drew: extOk }, "root", { busy: 7 }]],
    ["failure-view", [{ drew: extOk }, { failed: { attempt: 0, reason: "boom" } }]],
  ];

  let checked = 0;
  for (const rendered of [false, true]) {
    for (const unnamed of [false, true]) {
      for (const ext of [extOk, extInputFailed]) {
        for (const [label, reports] of reportCases) {
          for (const hostFailure of [null, { reason: "widget error" }]) {
            for (const refused of [null, "rows unnamed"]) {
              const phase = seatPhase(
                { rendered, committed: null, told: null, unnamed },
                ext,
                reports,
                { failure: hostFailure },
                refused,
              );
              checked += 1;

              const expectFailureView = label === "failure-view";
              const expectBeside =
                hostFailure !== null || refused !== null || unnamed;
              const expectFailed =
                expectFailureView || expectBeside || ext.inputFailed;

              assert.equal(phase.failed, expectFailed);
              assert.equal(phase.status === "failed", expectFailed);
              assert.equal(phase.beside !== null, expectBeside);

              if (expectFailureView) {
                assert.equal(phase.box, "failed");
                assert.equal(phase.drawing, false);
              } else if (label === "drawn" || label === "busy") {
                assert.equal(phase.box, "settled");
                assert.equal(phase.drawing, false);
              } else {
                assert.equal(phase.box, "loading");
                assert.equal(phase.drawing, !expectFailed);
              }

              // A failed seat without active Busy holds never owes presentation.
              if (expectFailed && phase.holds.length === 0) {
                assert.equal(phase.owes, false);
              }
              // Any active Busy hold always keeps owes true.
              if (label === "busy") {
                assert.deepEqual(phase.holds, [7]);
                assert.equal(phase.owes, true);
              }
              // A healthy drawn widget not yet marked rendered still owes presentation.
              if (label === "drawn" && !expectFailed && !rendered) {
                assert.equal(phase.owes, true);
              }
              // A healthy drawn widget marked rendered with no Busy holds owes nothing.
              if (label === "drawn" && !expectFailed && rendered) {
                assert.equal(phase.status, "rendered");
                assert.equal(phase.owes, false);
              }
            }
          }
        }
      }
    }
  }
  assert.equal(checked, 160);
});
