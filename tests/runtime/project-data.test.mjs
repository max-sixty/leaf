import assert from "node:assert/strict";
import test from "node:test";
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { widgetProps } from "/runtime/effect-widget.js";
import { defineTestWidget } from "./test-widgets.mjs";
import "./boot.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import { elementReading } from "/runtime/readings/passages.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";

const { acceptData, notifyDataSubscribers } = await import("/runtime/host/data.js");
const { adoptRegistry } = await import("/runtime/state/registry.js");
const { createDataProjection } = await import("/runtime/records/projection/data.js");
const { PendingTaskEvent } = await import("/runtime/lib/pending-task.js");
const { projectedDatum } = await import("/runtime/readings/anchor-resolution.js");
const { deferredArrival, whenArrived } =
  await import("/runtime/readings/presentation.js");

const parse = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return walkSource(tpl.content);
};

const settle = async () => {
  await whenApplicationPresented();
  await afterDraw(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  await afterDraw(() => {});
};

test("a widget's marks become its datums, and a nested widget keeps its own", () => {
  adoptRegistry({
    "lf-marked": {
      inputs: { rows: { contract: "rows", source: "source" } },
    },
    "lf-marked-inner": {
      inputs: { rows: { contract: "rows", source: "source" } },
    },
  });
  const { projectMarked } = createDataProjection({ invalidateDom() {} });
  document.body.innerHTML = `<main><lf-marked id="outer" source="rows">
      <p data-lf-datum="api" data-lf-identity="api" data-lf-datum-label="API"
        data-lf-origin-path='["rows",0]'>Ready</p>
      <lf-marked-inner id="inner" source="rows"><p data-lf-datum="api">Inner</p></lf-marked-inner>
    </lf-marked></main>`;
  const outer = document.querySelector("#outer");
  const [row, inner] = document.querySelectorAll("p");
  const snapshot = {
    source: "rows",
    revision: "r1",
    origin: { input: "rows" },
  };
  projectMarked(outer, snapshot);
  const stamp = (node) => ({
    ...node.dataset,
    description: node.getAttribute("aria-description"),
  });
  assert.deepEqual(stamp(row), {
    lfDatum: "api",
    lfIdentity: "api",
    lfDatumLabel: "API",
    lfOriginPath: '["rows",0]',
    lfProjection: "outer",
    lfSource: "rows",
    lfSourceRevision: "r1",
    lfOrigin: '{"input":"rows","path":["rows",0]}',
    description: "API",
  });
  // Projected datums stay in `says` and out of authored `wrote` without wearing widget
  // chrome (`data-lf-gen`), so theme styling still reaches them.
  assert.equal(elementReading(readAtom, row, "says"), "Ready");
  assert.equal(elementReading(readAtom, row, "wrote"), "");
  // The inner widget's mark is its own: the outer stamp leaves it unprojected.
  assert.equal(inner.dataset.lfProjection, undefined);

  // A new label replaces the one Leaf mirrored, and words no bound value supplied
  // carry no source or origin.
  row.dataset.lfDatumLabel = "API service";
  projectMarked(outer, null);
  assert.equal(row.getAttribute("aria-description"), "API service");
  assert.deepEqual(
    [row.dataset.lfProjection, row.dataset.lfSourceRevision, row.dataset.lfOrigin],
    ["outer", undefined, undefined],
  );
  // A widget's own `data-lf-gen` chrome marker survives when its datum mark retires.
  row.dataset.lfGen = "1";
  // A dropped mark retires the datum, leaving the widget's other marks to it.
  delete row.dataset.lfDatum;
  projectMarked(outer, snapshot);
  assert.deepEqual(stamp(row), {
    lfGen: "1",
    lfIdentity: "api",
    lfDatumLabel: "API service",
    lfOriginPath: '["rows",0]',
    description: null,
  });

  // A mark that couldn't anchor a comment to one datum is refused.
  row.dataset.lfDatum = "";
  assert.throws(() => projectMarked(outer, snapshot), /keys must be non-empty strings/);
  row.dataset.lfDatum = "api";
  row.dataset.lfOriginPath = "rows.0";
  assert.throws(() => projectMarked(outer, snapshot), /must be a JSON array/);
  row.dataset.lfOriginPath = '["rows",0]';
  const twin = row.cloneNode(true);
  delete twin.dataset.lfIdentity;
  row.after(twin);
  assert.throws(() => projectMarked(outer, snapshot), /duplicate key api/);
  document.body.replaceChildren();
});

test("a draw reported after a newer value arrived keeps the revision it drew", async () => {
  adoptRegistry({
    $layer: { generation: "project-data-valued" },
    $modules: { "lf-valued": true },
    "lf-valued": {
      inputs: {
        text: {
          contract: "text-document",
          source: "source",
          property: "value",
        },
      },
    },
  });
  const reading = (revision, value) => ({
    version: revision,
    sources: { note: { contract: "text-document", revision, value } },
  });
  acceptData(reading("first", "First"), 1);
  // A widget that receives `value` and draws each value when the test releases it, so
  // an older draw can finish after a newer one.
  const releases = new Map();
  const DrawValued = Mount.make(
    "DrawValued",
    { args: { value: Schema.Any } },
    (node, _initial, changes) =>
      Stream.runForEach(changes, ({ value: next }) =>
        Effect.sync(() => {
          const host = node.closest("lf-valued");
          if (!host) return;
          const release = Promise.withResolvers();
          releases.set(next, release.resolve);
          if (next === "First") release.resolve();
          const shown = release.promise.then(() => {
            const p =
              node.querySelector("p") ?? node.appendChild(document.createElement("p"));
            p.textContent = next;
            p.dataset.lfDatum = "text";
            host.dispatchEvent(new CustomEvent("drawn", { detail: { value: next } }));
          });
          host.dispatchEvent(new PendingTaskEvent(shown));
        }),
      ).pipe(Effect.as(Component.noop)),
  );
  defineTestWidget(
    "lf-valued",
    Html.component({
      name: "Valued",
      props: Schema.Struct({
        ...widgetProps,
        value: Schema.optional(Schema.Any),
      }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) => h.div.onMount(DrawValued({ value: h.props.value ?? null })),
    }),
  );
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(
    main,
    parse('<lf-valued id="note" source="note"></lf-valued>'),
  );
  try {
    await settle();
    const widget = main.querySelector("#note");
    await notifyDataSubscribers();
    while (!widget.querySelector("p"))
      await new Promise((resolve) => setTimeout(resolve, 0));
    const read = () => {
      const p = widget.querySelector("p");
      return [p.textContent, p.dataset.lfSourceRevision];
    };
    const first = read();

    acceptData(reading("older", "Older"), 1);
    const older = notifyDataSubscribers();
    while (!releases.has("Older"))
      await new Promise((resolve) => setTimeout(resolve, 0));
    acceptData(reading("newer", "Newer"), 1);
    const newer = notifyDataSubscribers();
    while (!releases.has("Newer"))
      await new Promise((resolve) => setTimeout(resolve, 0));
    // The data version waits on the widget's pending drawing.
    const held = document.body.dataset.lfDataVersion;
    releases.get("Older")();
    while (read()[0] !== "Older")
      await new Promise((resolve) => setTimeout(resolve, 0));
    const afterOlder = read();
    releases.get("Newer")();
    await Promise.all([older, newer]);
    assert.deepEqual(
      { first, held, afterOlder, afterNewer: read() },
      {
        first: ["First", "first"],
        held: "first",
        afterOlder: ["Older", "older"],
        afterNewer: ["Newer", "newer"],
      },
    );
  } finally {
    tree.close();
    document.body.replaceChildren();
  }
});

test("a value the widget holds keeps its revision however many newer ones arrive", async () => {
  adoptRegistry({
    $layer: { generation: "project-data-held" },
    $modules: { "lf-held": true, "lf-held-text": true },
    "lf-held": {
      inputs: {
        rows: { contract: "rows", source: "source", property: "value" },
        notes: { contract: "rows", source: "notes", property: "notes" },
      },
    },
    "lf-held-text": {
      inputs: {
        text: { contract: "rows", source: "source", property: "value" },
      },
    },
  });
  // A widget that keeps drawing the first rows it was handed, as a held reading does,
  // and reports what `report` says it drew.
  let report = (record) => ({ value: record.held });
  const records = new Map();
  const makeHeld = (tag) => {
    const TrackHeld = Mount.make(
      `TrackHeld:${tag}`,
      { args: { value: Schema.Any, notes: Schema.Any } },
      (node, _initial, changes) =>
        Stream.runForEach(changes, ({ value: next, notes }) =>
          Effect.sync(() => {
            const host = node.closest(tag);
            if (!host) return;
            let record = records.get(host);
            if (!record) {
              record = {
                held: undefined,
                value: undefined,
                notes: undefined,
                redraw() {
                  const p =
                    node.querySelector("p") ??
                    node.appendChild(document.createElement("p"));
                  if (p.dataset.lfDatum !== "row") p.dataset.lfDatum = "row";
                  host.dispatchEvent(
                    new CustomEvent("drawn", { detail: report(record) }),
                  );
                },
              };
              records.set(host, record);
            }
            record.value = next;
            record.notes = notes;
            record.held ??= next;
            record.redraw();
          }),
        ).pipe(Effect.as(Component.noop)),
    );
    defineTestWidget(
      tag,
      Html.component({
        name: tag,
        props: Schema.Struct({
          ...widgetProps,
          value: Schema.optional(Schema.Any),
          notes: Schema.optional(Schema.Any),
        }),
        model: Schema.Null,
        message: Schema.Never,
      }).make({
        init: () => null,
        update: {},
        view: (h) =>
          h.div.onMount(
            TrackHeld({
              value: h.props.value ?? null,
              notes: h.props.notes,
            }),
          ),
      }),
    );
  };
  makeHeld("lf-held");
  makeHeld("lf-held-text");
  // A row object for `lf-held`, and its revision as a string for `lf-held-text`.
  const reading = (revision) => ({
    version: revision,
    sources: {
      rows: { contract: "rows", revision, value: { revision } },
      text: { contract: "rows", revision, value: revision },
    },
  });
  acceptData(reading("r0"), 1);
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(
    main,
    parse(
      '<lf-held id="held" source="rows"></lf-held>' +
        '<lf-held-text id="held-text" source="text"></lf-held-text>',
    ),
  );
  try {
    await settle();
    const widget = main.querySelector("#held");
    const text = main.querySelector("#held-text");
    await notifyDataSubscribers();
    for (let n = 1; n <= 12; n += 1) {
      acceptData(reading(`r${n}`), 1);
      await notifyDataSubscribers();
    }
    const widgetRec = records.get(widget);
    const textRec = records.get(text);
    const row = widget.querySelector("p");
    assert.deepEqual(
      [widgetRec.value.revision, row.dataset.lfSourceRevision],
      ["r12", "r0"],
    );
    assert.deepEqual(
      [textRec.value, text.querySelector("p").dataset.lfSourceRevision],
      ["r12", "r0"],
    );
    for (const held of [widget, text])
      assert.equal(held.querySelector(".lf-error"), null);

    // The unbound input's words carry no source; Leaf leaves its property to the widget.
    report = () => ({ notes: "authored" });
    widgetRec.redraw();
    assert.deepEqual(
      [widgetRec.notes, row.dataset.lfProjection, row.dataset.lfSource],
      [undefined, "held", undefined],
    );

    // A seat carries one source, so a report naming two properties is refused, and so is
    // a value Leaf never set.
    for (const detail of [
      { value: widgetRec.held, notes: "authored" },
      { value: {} },
    ]) {
      report = () => detail;
      widgetRec.redraw();
      await settle();
      assert.match(widget.querySelector(".lf-error").textContent, /<lf-held/);
    }
  } finally {
    tree.close();
    document.body.replaceChildren();
  }
});

// Readers of a widget's data keep one search of it until something announces a change
// (readings/anchor-resolution.js, `drawnData`). A stamp is such an announcement, so a
// reader in the task that drew the data, as travel to a datum just drawn is, finds the
// widget's data as it now stands.
test("a datum a widget's draw stamps is found in the task that drew it", () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  const { projectMarked } = createDataProjection({ invalidateDom() {} });
  document.body.innerHTML = `<main><lf-marked id="drawn" source="rows">
      <p data-lf-datum="a">Row a</p><p data-lf-datum="b">Row b</p>
    </lf-marked></main>`;
  const widget = document.querySelector("#drawn");
  const [first, second] = widget.querySelectorAll("p");
  projectMarked(widget, null);
  assert.equal(projectedDatum(widget, "a"), first);
  assert.equal(projectedDatum(widget, "c"), null);

  // The widget swaps two rows' keys and draws a third, and reports the draw.
  first.dataset.lfDatum = "b";
  second.dataset.lfDatum = "a";
  const third = document.createElement("p");
  third.dataset.lfDatum = "c";
  widget.append(third);
  projectMarked(widget, null);
  assert.deepEqual(
    ["a", "b", "c"].map((key) => projectedDatum(widget, key)),
    [second, first, third],
  );

  // A draw with a duplicate key is refused partway through its stamp, after the rows
  // before the duplicate were stamped; a reader finds what the page now holds.
  first.dataset.lfDatum = "d";
  third.dataset.lfDatum = "a";
  assert.throws(() => projectMarked(widget, null), /duplicate key a/);
  assert.deepEqual(
    ["b", "d"].map((key) => projectedDatum(widget, key)),
    [null, first],
  );

  // A datum's own callback for an attribute the stamp writes reads the widget's data
  // with the stamp half made; a reader after the stamp finds every row.
  customElements.define(
    "lf-reads-itself",
    class extends HTMLElement {
      static observedAttributes = ["aria-description"];
      attributeChangedCallback() {
        projectedDatum(widget, this.dataset.lfDatum);
      }
    },
  );
  third.dataset.lfDatum = "c";
  const reader = document.createElement("lf-reads-itself");
  reader.dataset.lfDatum = "e";
  reader.dataset.lfDatumLabel = "Row e";
  const last = document.createElement("p");
  last.dataset.lfDatum = "f";
  widget.prepend(reader);
  widget.append(last);
  projectMarked(widget, null);
  assert.deepEqual(
    ["e", "f"].map((key) => projectedDatum(widget, key)),
    [reader, last],
  );
  document.body.replaceChildren();
});

// The page presents a draw it shows at once. Draws in boxes the reader hasn't opened,
// such as the documents in a page's closed tabs, which draw one a task once the page has
// presented, are presented together once the page's arrivals land, and the page reads
// as arrived only after that presentation.
test("draws in closed boxes are presented once, after the page's arrivals", async () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  const presented = [];
  let finishPresenting = () => {};
  const { projectMarked } = createDataProjection({
    invalidateDom() {
      presented.push(presented.length);
      return new Promise((resolve) => (finishPresenting = resolve));
    },
  });
  document.body.innerHTML = `<main>
      <details><summary>One</summary><lf-marked id="one"><p data-lf-datum="a">A</p></lf-marked></details>
      <details><summary>Two</summary><lf-marked id="two"><p data-lf-datum="a">A</p></lf-marked></details>
      <lf-marked id="shown"><p data-lf-datum="a">A</p></lf-marked>
    </main>`;
  const tick = () => new Promise((resolve) => setTimeout(resolve));
  let arrive = () => {};
  deferredArrival(new Promise((resolve) => (arrive = resolve)));

  projectMarked(document.querySelector("#one"), null);
  await tick();
  projectMarked(document.querySelector("#two"), null);
  await tick();
  assert.equal(presented.length, 0);

  let arrived = false;
  void whenArrived().then(() => (arrived = true));
  arrive();
  await tick();
  assert.equal(presented.length, 1);
  assert.equal(arrived, false);
  finishPresenting();
  await tick();
  assert.equal(arrived, true);

  // With nothing arriving, a closed draw is presented as soon as it is reported, and a
  // shown one always is.
  projectMarked(document.querySelector("#one"), null);
  await tick();
  assert.equal(presented.length, 2);
  finishPresenting();
  deferredArrival(new Promise((resolve) => (arrive = resolve)));
  projectMarked(document.querySelector("#shown"), null);
  await tick();
  assert.equal(presented.length, 3);
  arrive();
  await whenArrived();
  document.body.replaceChildren();
});

// A widget that reads one record of a source (`select`) and draws its label as a datum
// with a path within the record, and the whole record as a datum with none.
test("a selected record's datums name its place in the source, and a revision that selects another record stamps its revision", async () => {
  const { reviseSource } = await import("/runtime/records/source-revision.js");
  adoptRegistry({
    $layer: { generation: "project-data-selected" },
    $modules: { "lf-record": true },
    "lf-record": {
      inputs: {
        records: { contract: "records", source: "source", property: "record" },
      },
    },
  });
  const poll = (revision, beta) => ({
    version: revision,
    sources: {
      feed: {
        contract: "records",
        revision,
        value: { records: { alpha: { label: "Same" }, beta: { label: beta } } },
      },
    },
  });
  acceptData(poll("r1", "Old"), 1);
  await notifyDataSubscribers();
  const ReportDrawn = Mount.make(
    "ReportRecordDrawn",
    { args: { record: Schema.Any } },
    (node, _initial, changes) =>
      Stream.runForEach(changes, ({ record }) =>
        Effect.sync(() =>
          node
            .closest("lf-record")
            ?.dispatchEvent(new CustomEvent("drawn", { detail: { record } })),
        ),
      ).pipe(Effect.as(Component.noop)),
  );
  defineTestWidget(
    "lf-record",
    Html.component({
      name: "Record",
      props: Schema.Struct({ ...widgetProps, record: Schema.optional(Schema.Any) }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        h.div
          .onMount(ReportDrawn({ record: h.props.record ?? null }))
          .children(
            h.p
              .attrs({ "data-lf-datum": "label", "data-lf-origin-path": '["label"]' })
              .children(h.props.record?.label ?? ""),
            h.p.attr("data-lf-datum", "whole").children("whole"),
          ),
    }),
    { select: { records: (attrs) => ["records", attrs.key ?? ""] } },
  );
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const markup = (key) => `<lf-record id="rec" source="feed" key="${key}"></lf-record>`;
  const before = parse(markup("alpha"));
  const tree = mountTree(main, before);
  const origins = () =>
    [...main.querySelectorAll("[data-lf-datum]")].map((datum) => {
      const { revision, path } = JSON.parse(datum.dataset.lfOrigin ?? "{}");
      return [revision, path];
    });
  try {
    await settle();
    assert.deepEqual(origins(), [
      ["r1", ["records", "alpha", "label"]],
      ["r1", ["records", "alpha"]],
    ]);
    // A poll that leaves the selected record as it was leaves its datums' revision.
    acceptData(poll("r2", "Same"), 2);
    await notifyDataSubscribers();
    await settle();
    assert.deepEqual(origins()[0], ["r1", ["records", "alpha", "label"]]);
    // A revision selecting an equal record draws it from the revision it came from.
    // As a page revision does, the match reads the modules' selections.
    const roots = { held: "", arriving: "" };
    tree.revise(reviseSource(before, parse(markup("beta")), roots, true, readAtom));
    await settle();
    assert.deepEqual(origins(), [
      ["r2", ["records", "beta", "label"]],
      ["r2", ["records", "beta"]],
    ]);
  } finally {
    tree.close();
    main.remove();
  }
});

// A widget that draws its first value and holds that view, as a paused viewer does,
// reporting only that draw.
test("a datum keeps the revision its widget drew while later values arrive, even one equal to it", async () => {
  adoptRegistry({
    $layer: { generation: "project-data-held" },
    $modules: { "lf-held-view": true },
    "lf-held-view": {
      inputs: { count: { contract: "count", source: "source", property: "count" } },
    },
  });
  const poll = (revision, num) => ({
    version: revision,
    sources: { counts: { contract: "count", revision, value: { num } } },
  });
  let polls = 10;
  const deliver = async (revision, num) => {
    acceptData(poll(revision, num), ++polls);
    await notifyDataSubscribers();
    await settle();
  };
  acceptData(poll("r1", 1), ++polls);
  await notifyDataSubscribers();
  const DrawOnce = Mount.make(
    "DrawHeldOnce",
    { args: { count: Schema.Any } },
    (node, initial) =>
      Effect.sync(() => {
        const p = node.appendChild(document.createElement("p"));
        p.dataset.lfDatum = "count";
        p.textContent = String(initial.count?.num);
        node
          .closest("lf-held-view")
          ?.dispatchEvent(
            new CustomEvent("drawn", { detail: { count: initial.count } }),
          );
        return Component.noop;
      }),
  );
  defineTestWidget(
    "lf-held-view",
    Html.component({
      name: "HeldView",
      props: Schema.Struct({ ...widgetProps, count: Schema.optional(Schema.Any) }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) => h.div.onMount(DrawOnce({ count: h.props.count ?? null })),
    }),
  );
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(
    main,
    parse('<lf-held-view id="held" source="counts"></lf-held-view>'),
  );
  const stamp = () => main.querySelector("p")?.dataset.lfSourceRevision;
  try {
    await settle();
    assert.equal(stamp(), "r1");
    await deliver("r2", 2);
    await deliver("r3", 1);
    assert.deepEqual([main.querySelector("p").textContent, stamp()], ["1", "r1"]);
  } finally {
    tree.close();
    main.remove();
  }
});

// A widget that reads one place in another widget's output (`select`) and draws it as
// a datum.
test("a revision that selects another place in a widget's output draws the element anew, naming that place", async () => {
  const { reviseSource } = await import("/runtime/records/source-revision.js");
  const { WidgetOutput } = await import("/runtime/effect-widget.js");
  adoptRegistry({
    $layer: { generation: "project-data-output-place" },
    $modules: { "lf-labels": true, "lf-label": true },
    "lf-labels": { outputs: { labels: { contract: "labels" } } },
    "lf-label": {
      inputs: { labels: { contract: "labels", reference: "for", property: "label" } },
    },
  });
  defineTestWidget(
    "lf-labels",
    Html.component({
      name: "Labels",
      props: Schema.Struct(widgetProps),
      model: Schema.Null,
      message: Schema.Never,
      reads: {
        output: {
          provider: WidgetOutput,
          optional: true,
          report: () => ({ labels: { a: "Same", b: "Same" } }),
        },
      },
    }).make({ init: () => null, update: {}, view: (h) => h.span.children("labels") }),
  );
  const ReportDrawn = Mount.make(
    "ReportLabelDrawn",
    { args: { label: Schema.Any } },
    (node, _initial, changes) =>
      Stream.runForEach(changes, ({ label }) =>
        Effect.sync(() =>
          node
            .closest("lf-label")
            ?.dispatchEvent(new CustomEvent("drawn", { detail: { label } })),
        ),
      ).pipe(Effect.as(Component.noop)),
  );
  defineTestWidget(
    "lf-label",
    Html.component({
      name: "Label",
      props: Schema.Struct({ ...widgetProps, label: Schema.optional(Schema.Any) }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        h.p
          .attr("data-lf-datum", "label")
          .onMount(ReportDrawn({ label: h.props.label ?? null }))
          .children(String(h.props.label ?? "")),
    }),
    { select: { labels: (attrs) => [attrs.key ?? ""] } },
  );
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const markup = (key) =>
    `<lf-labels id="labels"></lf-labels><lf-label id="label" for="labels" key="${key}"></lf-label>`;
  const before = parse(markup("a"));
  const tree = mountTree(main, before);
  const origin = () =>
    JSON.parse(main.querySelector("#label p")?.dataset.lfOrigin ?? "{}").path;
  try {
    await settle();
    assert.deepEqual(origin(), ["a"]);
    const roots = { held: "", arriving: "" };
    tree.revise(reviseSource(before, parse(markup("b")), roots, true, readAtom));
    await settle();
    assert.deepEqual(origin(), ["b"]);
  } finally {
    tree.close();
    main.remove();
  }
});
