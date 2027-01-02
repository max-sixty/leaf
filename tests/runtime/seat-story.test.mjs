/* `WidgetHostInner` and `widgetHostPhase` state-machine invariants (`Story.explore`,
   browser/runtime/host/widget-host.ts): failure retry gating, attempt monotonicity,
   subscription holds, and presentation-phase rules. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import {
  WidgetHostInner,
  WidgetHostInnerMsg,
  widgetHostPhase,
} from "/runtime/host/widget-host.js";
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
    exported: false,
    records: true,
    notLive: false,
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
  notLive: false,
});

test("Story.explore: WidgetHostInner retry gating, attempt monotonicity, and hold subscriptions", () => {
  const ext = makeExt("idle");
  const currentWidgetProps = {
    attrs: ext.node.attrs,
    children: ext.authoredChildren,
    readonly: false,
    exported: false,
    surface: "page",
    state: ext.state,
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
    holds: ["alpha", "beta"],
  };

  const explored = Story.explore(WidgetHostInner, props, {
    messages: [
      WidgetHostInnerMsg.Failed({ props: currentWidgetProps }),
      WidgetHostInnerMsg.Failed({ props: staleWidgetProps }),
      WidgetHostInnerMsg.Changed(),
    ],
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
    },
    invariant: ({ subscriptions }) => {
      const subs = subscriptions();
      assert.ok(
        subs.includes("leaf/WidgetHostDrawing"),
        "drawing holds WidgetHostDrawing",
      );
      assert.ok(
        subs.some((s) => s.includes("leaf/WidgetHostHold") && s.includes("alpha")),
        "hold alpha is subscribed",
      );
      assert.ok(
        subs.some((s) => s.includes("leaf/WidgetHostHold") && s.includes("beta")),
        "hold beta is subscribed",
      );
    },
    depth: 4,
  });
  assert.ok(explored.states > 6, `explored ${explored.states} WidgetHostInner states`);
});

test("widgetHostPhase enforces loading, rendered, failed, busy, and owes invariants across all combinations", () => {
  const extOk = makeExt("idle", false);
  const extInputFailed = makeExt("idle", true);
  const reportCases = [
    ["empty", []],
    ["loading", [{ drew: extOk }, "loading"]],
    ["drawn", [{ drew: extOk }, "root"]],
    ["failure-view", [{ drew: extOk }, { failed: { attempt: 0, reason: "boom" } }]],
  ];

  let checked = 0;
  for (const rendered of [false, true]) {
    for (const unnamed of [false, true]) {
      for (const ext of [extOk, extInputFailed]) {
        for (const [label, reports] of reportCases) {
          for (const holds of [[], ["widget"]]) {
            for (const hostFailure of [null, { reason: "widget error" }]) {
              for (const refused of [null, "rows unnamed"]) {
                const phase = widgetHostPhase(
                  {
                    rendered,
                    committed: null,
                    told: null,
                    unnamed,
                    host: { holds, failure: hostFailure, keyScope: null },
                  },
                  ext,
                  reports,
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
                } else if (label === "drawn") {
                  assert.equal(phase.box, "settled");
                  assert.equal(phase.drawing, false);
                } else {
                  assert.equal(phase.box, "loading");
                  assert.equal(phase.drawing, !expectFailed);
                }

                // A failed host without active Tell busy holds never owes presentation.
                if (expectFailed && holds.length === 0) {
                  assert.equal(phase.owes, false);
                }
                // Any active Tell busy hold always keeps owes true.
                if (holds.length > 0) {
                  assert.deepEqual(phase.holds, holds);
                  assert.equal(phase.owes, true);
                }
                // A healthy drawn widget not yet marked rendered still owes presentation.
                if (label === "drawn" && !expectFailed && !rendered) {
                  assert.equal(phase.owes, true);
                }
                // A healthy drawn widget marked rendered with no busy holds owes nothing.
                if (
                  label === "drawn" &&
                  !expectFailed &&
                  rendered &&
                  holds.length === 0
                ) {
                  assert.equal(phase.status, "rendered");
                  assert.equal(phase.owes, false);
                }
              }
            }
          }
        }
      }
    }
  }
  assert.equal(checked, 256);
});
