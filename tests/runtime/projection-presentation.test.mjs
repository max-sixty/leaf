/* Seated widgets draw projection origin marks (`data-lf-invalidated`,
   `data-lf-user-override`, `data-lf-reported`) and quiet spoken words reactively from
   `unitOriginsAtom` alongside Page Map rows. */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  applicationState,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { renderHost, widgetProps } from "/runtime/effect-widget.js";
import { createAnnotationInventory } from "/runtime/features/annotation-inventory.js";
import { shallowSigs } from "/runtime/records/projection/presentation.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "./chrome-root.mjs";
import "./boot.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { servedGestureCases, servedState } from "../served.mjs";

const RESTATED = "data-lf-invalidated";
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
const reading = (events, invalidated = [], { inForce = true } = {}) => {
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
                invalidated,
                rank: null,
                in_force: inForce,
              })),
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
    view: (h) => renderHost(h, (root) => root.children(h.span.children("Choice"))),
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
test("a seated widget draws and clears invalidated, user-override, and reported marks alongside quiet words and Page Map rows", async () => {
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
    assert.equal(choice.getAttribute(RESTATED), "1");
    assert.equal(choice.getAttribute("data-lf-user-override"), "1");
    assert.match(choice.textContent, /rewritten since the decision/);
    assert.ok(originIds().includes("state-origin:invalidated:choice"));

    applicationState.adopt(reading(log, []));
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(choice.hasAttribute(RESTATED), false);
    assert.doesNotMatch(choice.textContent, /rewritten since the decision/);
    assert.equal(originIds().includes("state-origin:invalidated:choice"), false);

    const reported = {
      ...action(log.length + 1),
      kind: "report",
      id: `r${log.length + 1}`,
    };
    const withReport = [...log, reported];
    applicationState.adopt(reading(withReport));
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(choice.getAttribute("data-lf-reported"), "1");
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

test("replay signatures exclude settlement and runtime paint while detecting real element moves", () => {
  const { registry: defaultRegistry } = servedGestureCases();
  adoptRegistry({
    ...defaultRegistry,
    $layer: { identity: "projection-presentation-sigs" },
  });
  const host = document.createElement("div");
  host.innerHTML =
    '<lf-suggestion id="sug-refill" data-lf-state="accept">' +
    "<lf-old>Refill every feeder each morning.</lf-old>" +
    "<lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>" +
    "</lf-suggestion>";
  document.body.append(host);
  try {
    const widget = host.querySelector("#sug-refill");
    const sig = () => shallowSigs(document.body).get("sug-refill");
    const decided = sig();
    assert.equal(typeof decided, "string");
    widget.setAttribute("data-lf-user-override", "probe");
    assert.equal(sig(), decided);
    widget.setAttribute("data-lf-space", "wide");
    assert.equal(sig(), decided);
    widget.removeAttribute("data-lf-state");
    assert.equal(sig(), decided);
  } finally {
    host.remove();
  }

  const root = document.createElement("div");
  root.id = "signature-root";
  root.innerHTML =
    '<i></i><div id="first"><b id="nested"></b></div>' +
    '<div class="lf-ui" id="runtime-control"></div>' +
    '<div class="lf-ui" id="runtime-parent">' +
    '<lf-options id="thread-widget"></lf-options></div>' +
    '<i></i><div id="second"></div>';
  const snapshot = () => Object.fromEntries(shallowSigs(root));
  const before = snapshot();

  // Adding an unnamed sibling and replacing runtime `.lf-ui` chrome controls leaves signatures unchanged.
  root.insertBefore(document.createElement("i"), root.firstElementChild);
  root.querySelector("#runtime-parent").id = "replacement-runtime-parent";
  root.querySelector("#runtime-control").replaceWith(
    Object.assign(document.createElement("div"), {
      className: "lf-ui",
      id: "replacement-runtime-control",
    }),
  );
  const painted = snapshot();
  assert.deepEqual(painted, before);
  assert.deepEqual(
    new Set(Object.keys(before)),
    new Set(["signature-root", "first", "nested", "thread-widget", "second"]),
  );

  // Moving `#second` ahead of `#first` changes only `first` and `second`.
  root.prepend(root.lastElementChild);
  const moved = snapshot();
  const changed = new Set(
    Object.entries(before)
      .filter(([id, s]) => moved[id] !== s)
      .map(([id]) => id),
  );
  assert.deepEqual(changed, new Set(["first", "second"]));
  assert.equal(JSON.parse(before.nested).parent, "first");
  assert.equal(JSON.parse(before["thread-widget"]).parent, "");
});
