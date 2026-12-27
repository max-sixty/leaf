/* Seated widgets draw projection origin marks (`data-lf-restated`,
   `data-lf-user-override`, `data-lf-reported`) and quiet spoken words reactively from
   `unitOriginsAtom` alongside Page Map rows, and `projectionStamp` stamps
   `data-lf-applied` once affected widget regions settle. */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Html, Layer, Schema, Scope } from "/vendor/effect-ui.js";
import {
  applicationState,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { projectionStamp } from "/runtime/records/projection/presentation.js";
import { drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { createAnnotationInventory } from "/runtime/features/annotation-inventory.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "./chrome-root.mjs";
import "./boot.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { servedState } from "../served.mjs";

const RESTATED = "data-lf-restated";
const spec = { unit: "widget" };
const action = (seq) => ({
  kind: "action",
  widget: "choice",
  verb: "decide",
  detail: {},
  revision: 1,
  attempt: `attempt-${seq}`,
  id: `e${seq}`,
  seq,
});
let log = [action(1)];
let taken = 0;
const reading = (events, restated = [], { inForce = true } = {}) => {
  log = events;
  const current = inForce ? events : [];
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
                in_force: inForce,
              })),
              actions: current.filter((e) => e.kind === "action").map((e) => e.id),
              desired: current.slice(-1).map((e) => e.id),
            },
          },
        },
      },
    },
  });
};

adoptRegistry({
  $layer: { identity: "projection-presentation" },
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
Effect.runSync(Layer.buildWithScope(projectionStamp, Scope.makeUnsafe()));

test("a seated widget draws and clears restated, user-override, and reported marks alongside quiet words, Page Map rows, and data-lf-applied", async () => {
  const inventory = createAnnotationInventory();
  const originIds = () =>
    readAtom(inventory.atom)
      .entries.flatMap((entry) => entry.items)
      .filter((item) => item.id.startsWith("state-origin:"))
      .map((item) => item.id);

  const template = document.createElement("template");
  template.innerHTML = '<lf-choice id="choice"></lf-choice>';
  const tree = mountTree(document.body, walkSource(template.content));
  try {
    applicationState.adopt(reading(log, ["choice"]));
    await whenApplicationPresented();
    await afterDraw(() => {});
    const choice = document.getElementById("choice");
    assert.ok(choice);
    assert.equal(document.body.getAttribute("data-lf-applied"), String(log.length));
    assert.equal(choice.getAttribute(RESTATED), "1");
    assert.equal(choice.getAttribute("data-lf-user-override"), "1");
    assert.match(choice.textContent, /rewritten since the decision/);
    assert.doesNotMatch(choice.textContent, /my change/);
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
    assert.doesNotMatch(choice.textContent, /agent's change/);
    assert.ok(originIds().includes("state-origin:reported:choice"));

    applicationState.adopt(reading(withReport, [], { inForce: false }));
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(choice.hasAttribute("data-lf-reported"), false);
    assert.equal(originIds().includes("state-origin:reported:choice"), false);
  } finally {
    tree.close();
  }
});

test("data-lf-applied names a coverage only once the widgets it covers have drawn it", async () => {
  const template = document.createElement("template");
  template.innerHTML = '<lf-choice id="choice"></lf-choice>';
  const tree = mountTree(document.body, walkSource(template.content));
  // What the widget shows at the moment the page writes each coverage.
  const stamped = [];
  const { body } = document;
  body.setAttribute = function (name, value) {
    if (name === "data-lf-applied")
      stamped.push([value, document.getElementById("choice")?.getAttribute(RESTATED)]);
    return Element.prototype.setAttribute.call(this, name, value);
  };
  try {
    await whenApplicationPresented();
    const restated = [...log, action(log.length + 1)];
    applicationState.adopt(reading(restated, ["choice"]));
    await whenApplicationPresented();
    const plain = [...restated, action(restated.length + 1)];
    applicationState.adopt(reading(plain, []));
    await whenApplicationPresented();
    assert.deepEqual(stamped, [
      [String(restated.length), "1"],
      [String(plain.length), null],
    ]);
  } finally {
    delete body.setAttribute;
    tree.close();
  }
});
