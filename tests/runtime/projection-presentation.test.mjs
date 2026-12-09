/* The projection region claims what a publication owes it before the publication seals.

   Read as the publication returns, the region owes the paint it claimed, and once the
   page is presented it owes nothing. Were the region to claim after the seal, a reader
   of the coordinator would see the page presented with nothing owed for an instant,
   and a reader waiting on the region would go ahead before the marks it paints are on
   the page. The page's coverage stamp can't tell: it counts events, and a mark can
   change while the count stands. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { Atom } from "/vendor/effect-ui.js";
import {
  applicationRegionsPresented,
  applicationState,
  attachApplicationPresentation,
  presentDocument,
  readApplicationPresentation,
  watchPresentation,
  whenApplicationPresented,
  whenDocumentPresented,
} from "/runtime/state/semantic-state.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { createProjectionPresentation } from "/runtime/records/projection/presentation.js";
import { servedState } from "../served.mjs";

const REGION = "projection:chrome";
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
// The log so far. A reading never holds fewer events than the last one adopted, which
// the page would refuse as overtaken.
let log = [action(1)];
const grow = () => [...log, action(log.length + 1)];
let taken = 0;
// A reading whose log holds `events`, each in force (unless `stands` is false),
// restating `restated` since.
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
});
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

// Start a test from a fresh widget, painted from a reading of the log that restates
// `restated`.
async function start(restated = []) {
  document.body.innerHTML = '<lf-choice id="choice"></lf-choice>';
  applicationState.adopt(reading(log, restated));
  await presentDocument();
  await whenApplicationPresented();
  return document.getElementById("choice");
}

// Whether the current publication is sealed, and whether the projection region is
// owed a paint.
const presented = () => {
  const { sealed, pending } = readApplicationPresentation();
  return { sealed, owed: pending.includes(REGION) };
};
// Where the page stands as `run` returns and once it has caught up, each change once.
async function observe(run) {
  run();
  const seen = [presented()];
  await whenApplicationPresented();
  const step = presented();
  const last = seen.at(-1);
  if (last.sealed !== step.sealed || last.owed !== step.owed) seen.push(step);
  return seen;
}
const SEALED_OWING = { sealed: true, owed: true };
const PRESENTED = { sealed: true, owed: false };

test("a publication an unrelated atom's listener makes is claimed and sealed before the setter returns", async () => {
  await start();
  const other = createStateAtom(0);
  const stop = documentRuntime.registry.subscribe(other.atom, (value) => {
    if (value === 1) applicationState.adopt(reading(grow(), ["choice"]));
  });
  let returned;
  const seen = await observe(() => {
    other.set(1);
    returned = presented();
  });
  stop();
  assert.deepEqual(returned, SEALED_OWING);
  assert.deepEqual(seen, [SEALED_OWING, PRESENTED]);
});

test("a publication inside an outer Atom batch is claimed and sealed before the batch returns", async () => {
  await start();
  let returned;
  const seen = await observe(() => {
    Atom.batch(() => applicationState.adopt(reading(grow(), ["choice"])));
    returned = presented();
  });
  assert.deepEqual(returned, SEALED_OWING);
  assert.deepEqual(seen, [SEALED_OWING, PRESENTED]);
});

test("inside an outer Atom batch, the publication stays unsealed until the batch drains", async () => {
  await start();
  let inside;
  Atom.batch(() => {
    applicationState.adopt(reading(log, ["choice"]));
    // While the outer batch is still collecting, the publication is open so no reader
    // can mistake the page for presented before dirty stages claim at batch commit.
    inside = {
      ...presented(),
      presented: applicationRegionsPresented([REGION]),
    };
  });
  assert.deepEqual(inside, { sealed: false, owed: false, presented: false });
  assert.deepEqual(presented(), SEALED_OWING);
  await whenApplicationPresented();
});

test("a publication that changes nothing, made in an unrelated atom's listener, opens no presentation", async () => {
  await start();
  const other = createStateAtom(0);
  const stop = documentRuntime.registry.subscribe(other.atom, (value) => {
    if (value === 1)
      applicationState.setHostAvailable(applicationState.peek().hostAvailable);
  });
  // A pass's subscribers hear nothing of it.
  const heard = [];
  const stopHeard = watchPresentation(() => heard.push(presented()));
  heard.length = 0;
  other.set(1);
  const returned = presented();
  await setImmediate();
  stop();
  stopHeard();
  assert.deepEqual(returned, PRESENTED);
  assert.deepEqual(heard, []);
});

// A renderer's own region, as a page root's, that an atom's listener claims as an outer
// batch around the publication drains joins the publication's pass, which its
// subscribers hear once, after the renderer commits.
test("a region claimed as an outer batch drains joins the publication's pass", async () => {
  await start();
  const heard = [];
  const stopHeard = watchPresentation(() => heard.push(presented()));
  heard.length = 0;
  const other = createStateAtom(0);
  let root;
  let commit;
  const stop = documentRuntime.registry.subscribe(other.atom, (value) => {
    if (value !== 1) return;
    root = attachApplicationPresentation("page:root");
    commit = root.present();
  });
  try {
    Atom.batch(() => {
      applicationState.setHostAvailable(!applicationState.peek().hostAvailable);
      other.set(1);
    });
    await setImmediate();
    assert.deepEqual(heard, [], "the page root has not committed");
    commit.resolve();
    await whenApplicationPresented();
    await setImmediate();
    assert.deepEqual(heard, [PRESENTED]);
  } finally {
    stop();
    stopHeard();
    root?.disconnect();
  }
});

test("the document waiter waits for the paint of a publication inside an outer Atom batch", async () => {
  const choice = await start();
  let painted;
  Atom.batch(() => {
    applicationState.adopt(reading(log, ["choice"]));
    // Waiting from inside the batch, as an async caller the batch runs would.
    painted = whenDocumentPresented().then(() => choice.getAttribute(RESTATED));
  });
  assert.equal(await painted, "1");
});

test("a mark that changes while the event count stands is claimed before the seal", async () => {
  const choice = await start();
  const stamp = document.body.getAttribute("data-lf-applied");
  assert.equal(stamp, String(log.length));
  assert.equal(choice.hasAttribute(RESTATED), false);
  const seen = await observe(() => applicationState.adopt(reading(log, ["choice"])));
  assert.deepEqual(seen, [SEALED_OWING, PRESENTED]);
  assert.equal(choice.getAttribute(RESTATED), "1");
  assert.equal(document.body.getAttribute("data-lf-applied"), stamp);
});

test("a reading that stops restating a widget takes off its mark and its word", async () => {
  const { Html, Schema } = await import("/vendor/effect-ui.js");
  const { widgetProps } = await import("/runtime/effect-widget.js");
  const { defineTestWidget } = await import("./test-widgets.mjs");
  await import("./boot.mjs");
  const { mountTree, walkSource } = await import("/runtime/readings/authored-tree.js");
  const { afterDraw } = await import("/runtime/readings/effect-root.js");

  adoptRegistry({
    $layer: { generation: "projection-presentation-seated" },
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
      view: (h) => h.span.children("Choice"),
    }),
  );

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
    assert.equal(choice.getAttribute(RESTATED), "1");
    assert.match(choice.textContent, /rewritten since the decision/);
    applicationState.adopt(reading(log, []));
    await whenApplicationPresented();
    await afterDraw(() => {});
    assert.equal(choice.hasAttribute(RESTATED), false);
    assert.doesNotMatch(choice.textContent, /rewritten since the decision/);
  } finally {
    tree.close();
    adoptRegistry({
      $layer: { generation: "projection-presentation" },
      $decisions: {},
    });
  }
});

test("presenting the document claims the region with a reading that has not changed", async () => {
  const choice = await start(["choice"]);
  // Taken off behind the region's back, so only a paint puts it back.
  choice.removeAttribute(RESTATED);
  const seen = await observe(() => void presentDocument());
  assert.deepEqual(seen, [SEALED_OWING, PRESENTED]);
  assert.equal(choice.getAttribute(RESTATED), "1");
});

test("a publication that moves nothing the region paints owes it no paint", async () => {
  await start();
  // The Atom registry drops a node nothing holds in a task it queues, under Node with
  // `setImmediate`; a turn of that queue lets it run.
  await setImmediate();
  const unread = await observe(() =>
    applicationState.setHostAvailable(!applicationState.peek().hostAvailable),
  );
  assert.deepEqual(unread, [PRESENTED]);
  // The reading reads the phase, but going offline leaves everything it holds as it was.
  const unchanged = await observe(() => applicationState.setPhase("offline"));
  assert.deepEqual(unchanged, [PRESENTED]);
});

test("Page Map's provenance rows and reported mark follow restating and reporting, and leave with them", async () => {
  const { createAnnotationInventory, inventoryReading } =
    await import("/runtime/features/annotation-inventory.js");
  const choice = await start();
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

  applicationState.adopt(reading(log, ["choice"]));
  await whenApplicationPresented();
  assert.ok(originIds().includes("state-origin:restated:choice"));

  applicationState.adopt(reading(log, []));
  await whenApplicationPresented();
  assert.equal(originIds().includes("state-origin:restated:choice"), false);

  const reported = {
    ...action(log.length + 1),
    kind: "report",
    id: `r${log.length + 1}`,
  };
  const withReport = [...log, reported];
  applicationState.adopt(reading(withReport));
  await whenApplicationPresented();
  assert.equal(choice.getAttribute("data-lf-reported"), "1");
  assert.ok(originIds().includes("state-origin:reported:choice"));

  applicationState.adopt(reading(withReport, [], { stands: false }));
  await whenApplicationPresented();
  assert.equal(choice.hasAttribute("data-lf-reported"), false);
  assert.equal(originIds().includes("state-origin:reported:choice"), false);
});
