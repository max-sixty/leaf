import assert from "node:assert/strict";
import test from "node:test";
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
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
const { markdownSource } = await import("/runtime/records/page-markdown.js");
const { PendingTaskEvent } = await import("/runtime/lib/pending-task.js");
const { projectedDatum, resolveAnchor } =
  await import("/runtime/readings/anchor-resolution.js");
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

test("a value the widget holds keeps its source and revision however many newer ones arrive", async () => {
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
  // Whether the widget reports its draws, which the last poll below turns off, so only
  // a report of Leaf's own could restamp the row.
  let reporting = true;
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
                  if (reporting)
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
  // A row object for `lf-held`, another for its second input, and its revision as a
  // string for `lf-held-text`.
  const reading = (revision) => ({
    version: revision,
    sources: {
      rows: { contract: "rows", revision, value: { revision } },
      alt: { contract: "rows", revision, value: { alt: revision } },
      text: { contract: "rows", revision, value: revision },
    },
  });
  acceptData(reading("r0"), 1);
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  // Keyed as a package keys a fragment it renders (`markdownSource` with a key), so a
  // revision that rebinds `#held` keeps its element.
  const fragment = (heldSource) => {
    const template = document.createElement("template");
    template.innerHTML =
      `<lf-held id="held" source="${heldSource}"></lf-held>` +
      '<lf-held-text id="held-text" source="text"></lf-held-text>' +
      '<lf-held id="pair" source="rows" notes="alt"></lf-held>';
    return template.content;
  };
  const tree = mountTree(main, markdownSource(fragment("rows"), "held"));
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

    // A value another input supplied is one Leaf did not set under this one, so it
    // stamps nothing.
    const pair = main.querySelector("#pair");
    report = (record) => ({ value: record.notes });
    records.get(pair).redraw();
    await settle();
    assert.match(pair.querySelector(".lf-error")?.textContent ?? "", /did not set/);
    assert.equal(pair.querySelector("p").dataset.lfSourceRevision, "r0");
    report = (record) => ({ value: record.held });
    // A value equal to the one the widget holds, from a later revision, is no draw of
    // it: the row still names the revision the widget drew.
    reporting = false;
    acceptData(
      {
        version: "r13",
        sources: {
          rows: { contract: "rows", revision: "r13", value: { revision: "r0" } },
          alt: { contract: "rows", revision: "r13", value: { alt: "r13" } },
          text: { contract: "rows", revision: "r13", value: "r12" },
        },
      },
      1,
    );
    await notifyDataSubscribers();
    await settle();
    assert.equal(row.dataset.lfSourceRevision, "r0");
    reporting = true;

    // Rebound to another source, the element stays and is handed that source's value,
    // but still draws the rows it held, which came from `rows`.
    tree.revise(markdownSource(fragment("alt"), "held"));
    await settle();
    assert.equal(main.querySelector("#held"), widget);
    assert.deepEqual(widgetRec.value, { alt: "r13" });
    assert.deepEqual(
      [row.dataset.lfSource, row.dataset.lfSourceRevision],
      ["rows", "r0"],
    );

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

// ---------- A record a widget selects ----------

const { reviseSource } = await import("/runtime/records/source-revision.js");
const { WidgetOutput } = await import("/runtime/effect-widget.js");

// `lf-record` reads one record of a `records` value, from a source or from `lf-records`'
// output, at the place its module selects (`["records", key]`). It draws the record's
// label as a datum whose path runs within the record, the whole record as a datum with
// none, and a field the user types in, and it reports each record it draws. `lf-records` publishes
// whatever `published` holds each time its button is pressed.
let published = null;
const RecordsMessage = UiSchema.TaggedEnum({ Published: {} });
const ReportRecordDrawn = Mount.make(
  "ReportRecordDrawn",
  { args: { record: Schema.Any } },
  (node, _initial, changes) =>
    Stream.runForEach(changes, ({ record }) =>
      Effect.sync(() => {
        if (record !== null)
          node
            .closest("lf-record")
            ?.dispatchEvent(new CustomEvent("drawn", { detail: { record } }));
      }),
    ).pipe(Effect.as(Component.noop)),
);
let records = 0;
const adoptRecords = ({ delivered = true } = {}) => {
  adoptRegistry({
    $layer: { generation: `project-data-records-${++records}` },
    $modules: { "lf-record": true, "lf-records": true },
    "lf-record": {
      inputs: {
        records: {
          contract: "records",
          source: "source",
          reference: "for",
          ...(delivered && { property: "record" }),
        },
      },
    },
    "lf-records": { outputs: { records: { contract: "records" } } },
  });
  if (records > 1) return;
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
          .onMount(ReportRecordDrawn({ record: h.props.record ?? null }))
          .children(
            h.p
              .attrs({ "data-lf-datum": "label", "data-lf-origin-path": '["label"]' })
              .children(h.props.record?.label ?? ""),
            h.p.attr("data-lf-datum", "whole").children("whole"),
            h.textarea.key("words"),
          ),
    }),
    { select: { records: (attrs) => ["records", attrs.key ?? ""] } },
  );
  defineTestWidget(
    "lf-records",
    Html.component({
      name: "Records",
      props: Schema.Struct(widgetProps),
      model: Schema.Number,
      message: RecordsMessage,
      reads: {
        output: {
          provider: WidgetOutput,
          optional: true,
          report: () => ({ records: published }),
        },
      },
    }).make({
      init: () => 0,
      update: { Published: ($) => $.model + 1 },
      view: (h) =>
        h.button
          .class("publish")
          .on("click", RecordsMessage.Published())
          .children("Publish"),
    }),
  );
};
const recordPoll = (revision, beta) => ({
  version: revision,
  sources: {
    feed: {
      contract: "records",
      revision,
      value: { records: { alpha: { label: "Same" }, beta: { label: beta } } },
    },
  },
});
// Each datum's revision and path under `root`, in document order.
const origins = (root) =>
  [...root.querySelectorAll("[data-lf-datum]")].map((datum) => {
    const { revision, path } = JSON.parse(datum.dataset.lfOrigin ?? "{}");
    return [revision, path];
  });
const publish = async (main, value) => {
  published = value;
  main.querySelector("lf-records .publish").click();
  await settle();
};
const ROOTS = { held: "", arriving: "" };
const record = (key, binding = 'source="feed"') =>
  `<lf-record id="rec-${key}" ${binding} key="${key}"></lf-record>`;

test("a selected record's datums name its place in the source, and a revision that selects another record stamps its revision", async () => {
  adoptRecords();
  acceptData(recordPoll("r1", "Old"), 1);
  await notifyDataSubscribers();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const markup = (key) => `<lf-record id="rec" source="feed" key="${key}"></lf-record>`;
  const before = parse(markup("alpha"));
  const tree = mountTree(main, before);
  try {
    await settle();
    assert.deepEqual(origins(main), [
      ["r1", ["records", "alpha", "label"]],
      ["r1", ["records", "alpha"]],
    ]);
    // A poll that leaves the selected record as it was leaves its datums' revision.
    acceptData(recordPoll("r2", "Same"), 2);
    await notifyDataSubscribers();
    await settle();
    assert.deepEqual(origins(main)[0], ["r1", ["records", "alpha", "label"]]);
    // A revision selecting an equal record draws it from the revision it came from.
    tree.revise(reviseSource(before, parse(markup("beta")), ROOTS));
    await settle();
    assert.deepEqual(origins(main), [
      ["r2", ["records", "beta", "label"]],
      ["r2", ["records", "beta"]],
    ]);
  } finally {
    tree.close();
    main.remove();
  }
});

test("a revision that selects another place in a widget's output draws the element anew, naming that place", async () => {
  adoptRecords();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const markup = (key) =>
    `<lf-records id="labels"></lf-records><lf-record id="rec" for="labels" key="${key}"></lf-record>`;
  const before = parse(markup("alpha"));
  const tree = mountTree(main, before);
  try {
    await settle();
    await publish(main, {
      records: { alpha: { label: "Same" }, beta: { label: "Same" } },
    });
    assert.deepEqual(origins(main)[0], [undefined, ["records", "alpha", "label"]]);
    tree.revise(reviseSource(before, parse(markup("beta")), ROOTS));
    await settle();
    assert.deepEqual(origins(main)[0], [undefined, ["records", "beta", "label"]]);
  } finally {
    tree.close();
    main.remove();
  }
});

test("two places in an output that hold one object each name their own place", async () => {
  adoptRecords();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const producer = '<lf-records id="labels"></lf-records>';
  const tree = mountTree(main, parse(producer));
  try {
    await settle();
    const shared = { label: "Same" };
    await publish(main, { records: { alpha: shared, beta: shared } });
    // Both readers arrive together, so each reads its place before either draws.
    tree.revise(
      parse(
        producer + record("alpha", 'for="labels"') + record("beta", 'for="labels"'),
      ),
    );
    await settle();
    const labels = [...main.querySelectorAll("lf-record")].map(
      (rec) => JSON.parse(rec.querySelector("p").dataset.lfOrigin ?? "{}").path,
    );
    assert.deepEqual(labels, [
      ["records", "alpha", "label"],
      ["records", "beta", "label"],
    ]);
  } finally {
    tree.close();
    main.remove();
  }
});

test("an output that recovers from a value it couldn't copy shows its newest value, even in the producer's first object", async () => {
  adoptRecords();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(
    main,
    parse('<lf-records id="labels"></lf-records>' + record("alpha", 'for="labels"')),
  );
  const label = () => main.querySelector("lf-record p")?.textContent;
  try {
    await settle();
    const first = { records: { alpha: { label: "first" } } };
    await publish(main, first);
    assert.equal(label(), "first");
    await publish(main, { records: { alpha: { label: "broken", copy: () => {} } } });
    assert.equal(label(), "");
    first.records.alpha.label = "changed";
    await publish(main, first);
    assert.equal(label(), "changed");
  } finally {
    tree.close();
    main.remove();
  }
});

test("a revision that changes the place an unbound input would select keeps the words typed in its widget", async () => {
  adoptRecords();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const markup = (key) => `<lf-record id="rec" key="${key}"></lf-record>`;
  const before = parse(markup("alpha"));
  const tree = mountTree(main, before);
  try {
    await settle();
    const field = main.querySelector("textarea");
    field.value = "half a thought";
    tree.revise(reviseSource(before, parse(markup("beta")), ROOTS));
    await settle();
    assert.equal(main.querySelector("textarea"), field);
    assert.equal(field.value, "half a thought");
  } finally {
    tree.close();
    main.remove();
  }
});

test("a Markdown reading that moves a widget to an equal record stamps the record it now shows", async () => {
  adoptRecords();
  acceptData(recordPoll("r3", "Same"), 3);
  await notifyDataSubscribers();
  const fragment = (key) => {
    const template = document.createElement("template");
    template.innerHTML = `<p>Shown:</p><lf-record id="rec" source="feed" key="${key}"></lf-record>`;
    return template.content;
  };
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const before = markdownSource(fragment("alpha"), "md");
  const tree = mountTree(main, before);
  try {
    await settle();
    assert.deepEqual(origins(main)[0], ["r3", ["records", "alpha", "label"]]);
    tree.revise(markdownSource(fragment("beta"), before));
    await settle();
    assert.deepEqual(origins(main)[0], ["r3", ["records", "beta", "label"]]);
  } finally {
    tree.close();
    main.remove();
  }
});

test("a revision that changes the place an input Leaf delivers no prop for would select keeps the words typed in its widget", async () => {
  adoptRecords({ delivered: false });
  acceptData(recordPoll("r4", "Same"), 4);
  await notifyDataSubscribers();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const markup = (key) => `<lf-record id="rec" source="feed" key="${key}"></lf-record>`;
  const before = parse(markup("alpha"));
  const tree = mountTree(main, before);
  try {
    await settle();
    const field = main.querySelector("textarea");
    field.value = "half a thought";
    tree.revise(reviseSource(before, parse(markup("beta")), ROOTS));
    await settle();
    assert.equal(main.querySelector("textarea"), field);
    assert.equal(field.value, "half a thought");
  } finally {
    tree.close();
    main.remove();
  }
});

// A comment on a datum names the source revision its widget drew the datum from, and
// placement finds it exact while the datum still names that revision.
test("a comment on a selected record stays exact after a poll that changes only another record", async () => {
  adoptRecords();
  acceptData(recordPoll("r5", "Old"), 5);
  await notifyDataSubscribers();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(main, parse(record("alpha") + record("beta")));
  try {
    await settle();
    const anchor = {
      section: "rec-alpha",
      datum: "whole",
      source: "feed",
      source_revision: "r5",
    };
    assert.equal(resolveAnchor(anchor)?.status, "exact");
    acceptData(recordPoll("r6", "New"), 6);
    await notifyDataSubscribers();
    await settle();
    assert.equal(main.querySelector("#rec-beta p").textContent, "New");
    assert.equal(resolveAnchor(anchor)?.status, "exact");
  } finally {
    tree.close();
    main.remove();
  }
});

// ---------- Rows a widget draws, by key ----------

// `lf-rows` draws each row of the `rows` value it reads as a datum keyed by the row's
// `id`, with the row's `text` as its words, and reports each value it draws.
const ReportRowsDrawn = Mount.make(
  "ReportRowsDrawn",
  { args: { value: Schema.Any } },
  (node, _initial, changes) =>
    Stream.runForEach(changes, ({ value }) =>
      Effect.sync(() => {
        node
          .closest("lf-rows")
          ?.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
      }),
    ).pipe(Effect.as(Component.noop)),
);
let rowsRegistered = false;
const adoptRows = () => {
  adoptRegistry({
    $layer: { generation: "project-data-rows" },
    $modules: { "lf-rows": true },
    "lf-rows": {
      inputs: { rows: { contract: "rows", source: "source", property: "value" } },
    },
  });
  if (rowsRegistered) return;
  rowsRegistered = true;
  defineTestWidget(
    "lf-rows",
    Html.component({
      name: "Rows",
      props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Any) }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        h.div.onMount(ReportRowsDrawn({ value: h.props.value ?? null })).children(
          // Keyed by place, so two rows may carry one datum key.
          (h.props.value?.rows ?? []).map((row, at) =>
            h.p
              .key(String(at))
              .attrs({
                "data-lf-datum": row.id,
                "data-lf-origin-path": JSON.stringify(["rows", at]),
              })
              .children(row.text),
          ),
        ),
    }),
  );
};
const rowsSource = (revision, rows) => ({ contract: "rows", revision, value: { rows } });
const deliverRows = async (sources, taken) => {
  acceptData({ version: `rows-${taken}`, sources }, taken);
  await notifyDataSubscribers();
  await settle();
};

test("a datum drawn from data names the snapshot it shows across a keyed revision", async () => {
  adoptRows();
  await deliverRows(
    {
      "feed-a": rowsSource("a1", [{ id: "x", text: "From a" }]),
      "feed-b": rowsSource("b1", [{ id: "x", text: "From b" }]),
    },
    101,
  );
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const markup = (source, label) =>
    `<lf-rows id="list" source="${source}" label="${label}"></lf-rows>`;
  const before = parse(markup("feed-a", "one"));
  const tree = mountTree(main, before);
  const shown = () => {
    const row = main.querySelector("#list p");
    return [row?.textContent, row?.dataset.lfSource, row?.dataset.lfSourceRevision];
  };
  try {
    await settle();
    const widget = main.querySelector("#list");
    assert.deepEqual(shown(), ["From a", "feed-a", "a1"]);
    // A revision that keeps the element and its binding keeps what its datum names.
    const relabelled = reviseSource(before, parse(markup("feed-a", "two")), ROOTS);
    tree.revise(relabelled);
    await settle();
    assert.equal(main.querySelector("#list"), widget);
    assert.deepEqual(shown(), ["From a", "feed-a", "a1"]);
    // One that binds it to another source, which draws the element anew, names that
    // source's.
    tree.revise(reviseSource(relabelled, parse(markup("feed-b", "two")), ROOTS));
    await settle();
    assert.deepEqual(shown(), ["From b", "feed-b", "b1"]);
  } finally {
    tree.close();
    main.remove();
  }
});

test("a comment on a datum whose key a new value reuses or makes ambiguous stays off the data", async () => {
  adoptRows();
  const rows = (revision, ...texts) => ({
    "feed-c": rowsSource(
      revision,
      texts.map(([id, text]) => ({ id, text })),
    ),
  });
  await deliverRows(rows("c1", ["a", "Alpha"], ["b", "Beta"]), 201);
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(main, parse('<lf-rows id="keys" source="feed-c"></lf-rows>'));
  const comment = (revision) => ({
    section: "keys",
    datum: "a",
    source: "feed-c",
    source_revision: revision,
  });
  const placed = (revision) => {
    const target = resolveAnchor(comment(revision));
    return target && [target.status, target.datumElement?.textContent ?? null];
  };
  try {
    await settle();
    assert.deepEqual(placed("c1"), ["exact", "Alpha"]);
    // The next value gives key `a` to another row: the comment made on Alpha stays off it.
    await deliverRows(rows("c2", ["a", "Another"]), 202);
    assert.deepEqual(placed("c1"), ["outdated", null]);
    assert.deepEqual(placed("c2"), ["exact", "Another"]);
    // A value that draws key `a` twice is refused, and names neither copy to a comment
    // on either value.
    await deliverRows(rows("c3", ["a", "One"], ["a", "Two"]), 203);
    const widget = main.querySelector("#keys");
    assert.match(widget.querySelector(".lf-error")?.textContent ?? "", /duplicate key a/);
    assert.deepEqual(
      ["c2", "c3"].map((revision) => placed(revision)?.[1] ?? null),
      [null, null],
    );
  } finally {
    tree.close();
    main.remove();
  }
});
