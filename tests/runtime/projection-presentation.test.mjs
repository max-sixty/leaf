/* Seated widgets draw projection origin marks (`data-lf-restated`,
   `data-lf-user-override`, `data-lf-reported`) and quiet spoken words reactively from
   `unitOriginsAtom` alongside Page Map rows, and `createProjectionPresentation` stamps
   `data-lf-applied` once affected widget regions settle. */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  applicationState,
  presentDocument,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { createProjectionPresentation } from "/runtime/records/projection/presentation.js";
import { drawRoot, widgetProps } from "/runtime/effect-widget.js";
import {
  createAnnotationInventory,
  inventoryReading,
} from "/runtime/features/annotation-inventory.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import "./boot.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { servedState } from "../served.mjs";

const RESTATED = "data-lf-restated";
const spec = { unit: "widget" };
const action = (seq) => ({
  kind: "action",
  widget: "choice",
  action: "decide",
  detail: {},
  revision: 1,
  attempt: `attempt-${seq}`,
  id: `e${seq}`,
  seq,
});
let log = [action(1)];
let taken = 0;
const reading = (events, restated = [], { stands = true } = {}) => {
  log = events;
  const inForce = stands ? events : [];
  return servedState({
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
                rank: null,
                stands,
              })),
              actions: inForce.filter((e) => e.kind === "action").map((e) => e.id),
              desired: inForce.slice(-1).map((e) => e.id),
            },
          },
        },
      },
    },
  });
};

adoptRegistry({
  $layer: { generation: "projection-presentation" },
  $decisions: {},
  $modules: { "lf-choice": "widgets/lf-choice.js" },
  "lf-choice": {
    verbs: { decide: { ...spec, writer: "user" } },
  },
});
defineTestWidget(
  "lf-choice",
  Html.component({
    name: "TestChoice",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => drawRoot(h, (root) => root.children(h.span.children("Choice"))),
  }),
);
applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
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

test("a seated widget draws and clears restated, user-override, and reported marks alongside quiet words, Page Map rows, and data-lf-applied", async () => {
  const inventory = createAnnotationInventory({
    openThread() {},
    goToObligation() {},
  });
  const originIds = () =>
    inventory
      .collect(inventoryReading(readAtom))
      .flatMap((entry) => entry.items)
      .filter((item) => item.id.startsWith("state-origin:"))
      .map((item) => item.id);

  const template = document.createElement("template");
  template.innerHTML = '<lf-choice id="choice"></lf-choice>';
  const tree = mountTree(document.body, walkSource(template.content));
  try {
    applicationState.adopt(reading(log, ["choice"]));
    await presentDocument();
    await whenApplicationPresented();
    await afterDraw(() => {});
    const choice = document.getElementById("choice");
    assert.ok(choice);
    assert.equal(document.body.getAttribute("data-lf-applied"), String(log.length));
    assert.equal(choice.getAttribute(RESTATED), "1");
    assert.equal(choice.getAttribute("data-lf-user-override"), "1");
    assert.match(choice.textContent, /rewritten since the decision/);
    assert.ok(originIds().includes("state-origin:restated:choice"));

    applicationState.adopt(reading(log, []));
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(choice.hasAttribute(RESTATED), false);
    assert.doesNotMatch(choice.textContent, /rewritten since the decision/);
    assert.equal(originIds().includes("state-origin:restated:choice"), false);

    const reported = {
      ...action(log.length + 1),
      kind: "report",
      id: `r${log.length + 1}`,
    };
    const withReport = [...log, reported];
    applicationState.adopt(reading(withReport));
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(
      document.body.getAttribute("data-lf-applied"),
      String(withReport.length),
    );
    assert.equal(choice.getAttribute("data-lf-reported"), "1");
    assert.ok(originIds().includes("state-origin:reported:choice"));

    applicationState.adopt(reading(withReport, [], { stands: false }));
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(choice.hasAttribute("data-lf-reported"), false);
    assert.equal(originIds().includes("state-origin:reported:choice"), false);
  } finally {
    tree.close();
  }
});
