import assert from "node:assert/strict";
import test from "node:test";
import {
  Component,
  Effect,
  Exit,
  Html,
  Layer,
  Mount,
  Schema,
  Scope,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { openLayer } from "./open-layer.mjs";
import { itemMarks, renderHost, InputReading, widgetProps } from "/runtime/leaf.js";
import { valueDigest } from "/runtime/lib/digest.js";
import { defineTestWidget, seatWidgets } from "./test-widgets.mjs";
import { useBoot } from "./boot.mjs";
import {
  drainReading,
  PageWalk,
  quoteFrom,
  says,
  textNodesUnder,
} from "/runtime/readings/passages.js";
import {
  drawNodes,
  renderSource,
  walkSource,
} from "/runtime/readings/authored-tree.js";
import { DrawingScope } from "/runtime/readings/widget-primitives.js";
import { widgetHostLayer } from "/runtime/host/widget-host.js";
import { drawSettled } from "./mount-tree.mjs";
import { settled } from "./timing.mjs";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";

const { acceptData } = await import("/runtime/host/data.js");
const { notifyDataSubscribers } = await import("./data-delivery.mjs");
const { adoptRegistry } = await import("/runtime/state/registry.js");
const { createDataProjection } = await import("/runtime/records/projection/data.js");
const { markdownSource } = await import("/runtime/records/page-markdown.js");
const { PendingTaskEvent } = await import("/runtime/lib/pending-task.js");
const { datumAimTarget, projectedDatum, resolveAnchor } =
  await import("/runtime/readings/anchor-resolution.js");
const boot = useBoot();
const { mountTree } = boot;

// A data projection hears the page's walk while its Layer stands, as the application's
// does (application.js).
const hearTheWalk = (/** @type {Layer.Layer<never, never, PageWalk>} */ layer) =>
  void openLayer(layer, boot.context);
const { mountShadowRoot } = await import("/runtime/shadow-root.js");
const { deferredArrival, markPagePresented, whenArrived } =
  await import("/runtime/readings/presentation.js");

const parse = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return walkSource(tpl.content);
};

const settle = async () => {
  await whenApplicationPresented();
  await drawSettled();
};

// The attributes `itemMarks` draws an element with.
const marked = (...item) => itemMarks(new Html.Element("p"), ...item).elementAttrs;
// Write `marks` on `node`, as a widget that commits its own nodes does.
const mark = (node, marks) => {
  for (const name of node.getAttributeNames())
    if (name.startsWith("data-lf-")) node.removeAttribute(name);
  for (const [name, value] of Object.entries(marks)) node.setAttribute(name, value);
};

test("a datum's marks name its key, its label and its source, with the revision of an identified one and the value of any other, and a nested widget's datums are its own", () => {
  adoptRegistry({
    "lf-marked": {
      inputs: { rows: { contract: "rows", source: "source" } },
    },
    "lf-marked-inner": {
      inputs: { rows: { contract: "rows", source: "source" } },
    },
  });
  const origin = { source: "rows", revision: "r1", value: "v1" };
  const marks = marked("api", origin, { label: "API" });
  assert.deepEqual(marks, {
    "data-lf-item": "api",
    "data-lf-projection": "",
    "data-lf-item-label": "API",
    "aria-description": "API",
    "data-lf-identity": "api",
    "data-lf-source": "rows",
    "data-lf-source-revision": "r1",
  });
  const provenance = (marks) =>
    ["data-lf-source", "data-lf-source-revision", "data-lf-value"].map(
      (name) => marks[name],
    );
  // A datum with no identity is held to the part of the value it shows, or to the whole.
  assert.deepEqual(provenance(marked("api", { source: "rows", value: "part" })), [
    "rows",
    undefined,
    "part",
  ]);
  assert.deepEqual(provenance(marked("api", origin, { identity: null })), [
    "rows",
    undefined,
    "v1",
  ]);
  // A source named alone gives no value to hold a comment to, so the key is the subject.
  assert.equal(marked("api", { source: "rows" })["data-lf-identity"], "api");
  // The widget's own key for the element stands, as on a card that shows each item in turn.
  const element = new Html.Element("p");
  assert.equal(itemMarks(element, "api", null).elementKey, "api");
  assert.equal(itemMarks(element.key("card"), "api", null).elementKey, "card");
  // Words no page source supplied carry no source.
  assert.deepEqual(provenance(marked("api", null)), [undefined, undefined, undefined]);

  document.body.innerHTML = `<main><lf-marked id="outer" source="rows"><p>Ready</p>
      <lf-marked-inner id="inner" source="rows"><p>Inner</p></lf-marked-inner>
    </lf-marked></main>`;
  seatWidgets(document.querySelectorAll("lf-marked-inner, lf-marked"));
  const [row, inner] = document.querySelectorAll("p");
  mark(row, marks);
  mark(inner, marked("api", origin));
  // Projected datums stay in `says` and out of authored `wrote` without wearing widget
  // chrome (`data-lf-gen`), so theme styling still reaches them.
  assert.equal(says(row), "Ready");
  assert.equal(quoteFrom(textNodesUnder(row, "wrote")), "");
  // Each widget's datum is its own, though both draw the key.
  assert.deepEqual(
    ["#outer", "#inner"].map((id) => projectedDatum(document.querySelector(id), "api")),
    [row, inner],
  );
  document.body.replaceChildren();
});

test("a value drawn after a newer one arrived names the value it shows", async () => {
  adoptRegistry({
    $layer: { identity: "project-data-valued" },
    $modules: { "lf-valued": "widgets/lf-valued.js" },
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
  // A widget that draws each reading it is handed when the test releases it, so an
  // older draw can finish after a newer one, and marks the words with the reading's
  // origin as it commits them.
  const releases = new Map();
  const DrawValued = Mount.make(
    "DrawValued",
    { args: { value: Schema.Any } },
    (node, _initial, changes) =>
      Stream.runForEach(changes, ({ value: handed }) =>
        Effect.sync(() => {
          if (handed.value === null) return;
          const release = Promise.withResolvers();
          releases.set(handed.value, release.resolve);
          if (handed.value === "First") release.resolve();
          const shown = release.promise.then(() => {
            const p =
              node.querySelector("p") ?? node.appendChild(document.createElement("p"));
            p.textContent = handed.value;
            mark(p, marked("text", handed.origin, { identity: null }));
          });
          node.dispatchEvent(new PendingTaskEvent(shown));
        }),
      ).pipe(Effect.as(Component.noop)),
  );
  defineTestWidget(
    "lf-valued",
    Html.component({
      name: "Valued",
      props: Schema.Struct({
        ...widgetProps,
        value: Schema.optional(InputReading()),
      }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        renderHost(h, (root) =>
          root.children(
            h.div.onMount(
              DrawValued({ value: h.props.value ?? { value: null, origin: null } }),
            ),
          ),
        ),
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
    // The widget draws its element anew once its code arrives.
    const widget = () => main.querySelector("#note");
    await notifyDataSubscribers();
    while (!widget().querySelector("p"))
      await new Promise((resolve) => setTimeout(resolve, 0));
    const read = () => {
      const p = widget().querySelector("p");
      return [p.textContent, p.dataset.lfValue];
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
    releases.get("Older")();
    while (read()[0] !== "Older")
      await new Promise((resolve) => setTimeout(resolve, 0));
    const afterOlder = read();
    releases.get("Newer")();
    await Promise.all([older, newer]);
    assert.deepEqual(
      { first, afterOlder, afterNewer: read() },
      {
        first: ["First", "first"],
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
    $layer: { identity: "project-data-held" },
    $modules: {
      "lf-held": "widgets/lf-held.js",
      "lf-held-text": "widgets/lf-held-text.js",
    },
    "lf-held": {
      inputs: { rows: { contract: "rows", source: "source", property: "value" } },
    },
    "lf-held-text": {
      inputs: { text: { contract: "rows", source: "source", property: "value" } },
    },
  });
  // A widget that keeps drawing the first reading it was handed, as a held reading
  // does, beside the value it is handed now.
  const HeldMessage = UiSchema.TaggedEnum({ Handed: {} });
  for (const tag of ["lf-held", "lf-held-text"])
    defineTestWidget(
      tag,
      Html.component({
        name: tag,
        props: Schema.Struct({
          ...widgetProps,
          value: Schema.optional(InputReading()),
        }),
        model: Schema.Struct({ held: Schema.Any }),
        message: HeldMessage,
      }).make({
        init: ({ props }) => ({ held: props.value ?? null }),
        onPropsChange: () => HeldMessage.Handed(),
        update: {
          Handed: ($) =>
            $.model.held?.value == null ? $.set({ held: $.props.value ?? null }) : $,
        },
        view: (h, { held }) =>
          renderHost(h, (root) =>
            root.children(
              h.div.children(
                itemMarks(h.p, "row", held?.origin ?? null, {
                  identity: null,
                }).children(JSON.stringify(held?.value ?? null)),
                h.span
                  .class("current")
                  .children(JSON.stringify(h.props.value?.value ?? null)),
              ),
            ),
          ),
      }),
    );
  // A row object for `lf-held`, another for `alt`, and its revision as a string for
  // `lf-held-text`.
  const reading = (revision, rows = revision) => ({
    version: revision,
    sources: {
      rows: { contract: "rows", revision, value: { revision: rows } },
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
      '<lf-held-text id="held-text" source="text"></lf-held-text>';
    return template.content;
  };
  const tree = mountTree(main, markdownSource(fragment("rows"), "held"));
  const shown = (widget) => {
    const row = widget.querySelector("p");
    return [
      widget.querySelector(".current")?.textContent,
      row?.dataset.lfSource,
      row?.dataset.lfValue,
    ];
  };
  try {
    await settle();
    const widget = main.querySelector("#held");
    const text = main.querySelector("#held-text");
    await notifyDataSubscribers();
    for (let n = 1; n <= 12; n += 1) {
      acceptData(reading(`r${n}`), 1);
      await notifyDataSubscribers();
    }
    await settle();
    assert.deepEqual(shown(widget), ['{"revision":"r12"}', "rows", "r0"]);
    assert.deepEqual(shown(text), ['"r12"', "text", "r0"]);

    // A value equal to the one the widget holds, read later, leaves the row naming the
    // value the widget drew.
    acceptData(reading("r13", "r0"), 1);
    await notifyDataSubscribers();
    await settle();
    assert.deepEqual(shown(widget), ['{"revision":"r0"}', "rows", "r0"]);

    // Rebound to another source, the element stays and is handed that source's value,
    // but still draws the rows it held, which came from `rows`.
    tree.revise(markdownSource(fragment("alt"), "held"));
    await settle();
    assert.equal(main.querySelector("#held"), widget);
    assert.deepEqual(shown(widget), ['{"alt":"r13"}', "rows", "r0"]);
  } finally {
    tree.close();
    document.body.replaceChildren();
  }
});

// Readers of a widget's data keep one search of it until one of its items changes
// (readings/passages.js, `drawnData`), which the page's reader hears and takes
// first, so a reader in the task that drew the data, as travel to a datum a widget has
// just revealed is, finds the widget's data as it now stands.
test("readers find a widget's data as it stands in the task that drew it", () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  document.body.innerHTML = `<main><lf-marked id="drawn" source="rows">
      <p>Row a</p><p>Row b</p>
    </lf-marked></main>`;
  seatWidgets(document.querySelectorAll("lf-marked"));
  const widget = document.querySelector("#drawn");
  const [first, second] = widget.querySelectorAll("p");
  mark(first, marked("a", null));
  mark(second, marked("b", null));
  assert.equal(projectedDatum(widget, "a"), first);
  assert.equal(projectedDatum(widget, "c"), null);

  // The widget swaps two rows' keys and draws a third.
  first.dataset.lfItem = "b";
  second.dataset.lfItem = "a";
  const third = document.createElement("p");
  mark(third, marked("c", null));
  widget.append(third);
  assert.deepEqual(
    ["a", "b", "c"].map((key) => projectedDatum(widget, key)),
    [second, first, third],
  );

  // A row rekeyed from one key to another is found by its new key alone.
  third.dataset.lfItem = "d";
  assert.deepEqual(
    ["c", "d"].map((key) => projectedDatum(widget, key)),
    [null, third],
  );

  document.body.replaceChildren();
});

// A comment on a whole datum its widget draws twice names neither copy, so it keeps the
// datum's words and stands detached from the start, as a selection in it does; a datum
// whose own identity tells its copies apart keeps its place, and a row with an empty
// key names no datum at all.
test("a comment on a whole datum drawn twice or with no key stands detached, and one an identity tells apart does not", () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  document.body.innerHTML = `<main><lf-marked id="twice" source="rows">
      <p>First</p><p>Second</p><p>Third</p>
    </lf-marked></main>`;
  seatWidgets(document.querySelectorAll("lf-marked"));
  const origin = { source: "rows", revision: "r1", value: "0123456789abcdef" };
  const [first, second, third] = document.querySelectorAll("p");
  mark(first, marked("same", origin, { identity: null }));
  mark(second, marked("same", origin, { identity: null }));
  mark(third, marked("other", origin, { identity: null }));
  assert.deepEqual(datumAimTarget(first)?.anchor, {
    element: "twice",
    item: "same",
    source: "rows",
    value: "0123456789abcdef",
    quote: "First",
    detached: true,
  });
  assert.equal(datumAimTarget(third)?.anchor.detached, undefined);
  mark(first, marked("same", origin, { identity: "first" }));
  mark(second, marked("same", origin, { identity: "second" }));
  assert.deepEqual(datumAimTarget(first)?.anchor, {
    element: "twice",
    item: "same",
    source: "rows",
    source_revision: "r1",
    identity: "first",
  });
  // An empty identity names no subject, so rows sharing a key stay told apart by
  // nothing, and a comment on one stands detached.
  mark(first, marked("same", origin, { identity: "" }));
  mark(second, marked("same", origin, { identity: "second" }));
  assert.equal(datumAimTarget(first)?.anchor.detached, true);
  // An empty key is no coordinate, so a comment on its row keeps its words alone.
  mark(third, marked("", origin, { identity: null }));
  assert.deepEqual(datumAimTarget(third)?.anchor, {
    element: "twice",
    quote: "Third",
    detached: true,
  });
  document.body.replaceChildren();
});

// A datum a widget hasn't drawn stands on the first drawn place its module's `standIn`
// names for it, else on the widget, and is outdated there once the data no longer holds
// it, which `standIn` says by leaving out the datum's own key.
test("an undrawn datum stands where its widget's data says, and is outdated once the data no longer holds it", () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  document.body.innerHTML = `<main><lf-marked id="partial" source="rows">
      <p>Other row</p><p>Head</p>
    </lf-marked></main>`;
  seatWidgets(document.querySelectorAll("lf-marked"));
  const widget = document.querySelector("#partial");
  const [other, head] = widget.querySelectorAll("p");
  mark(other, marked("other", null));
  mark(head, marked("head", null));
  const anchor = { element: "partial", item: "line" };
  const data = { rows: { value: "the rows", origin: null } };
  const asked = [];
  const stands = (keys) => {
    seatWidgets(
      [widget],
      (...args) => {
        asked.push(args);
        return keys;
      },
      data,
    );
    const { status, element } = resolveAnchor(anchor);
    return { status, element };
  };
  // The nearest place first: a line its file's head stands in for, the line itself not
  // drawn, as a diff's folded file shows its head alone.
  assert.deepEqual(stands(["line", "line-alias", "head"]), {
    status: "fallback",
    element: head,
  });
  assert.deepEqual(asked[0], ["line", data]);
  // A line the data holds but shows nothing for.
  assert.deepEqual(stands(["line"]), { status: "fallback", element: widget });
  // A line a revision removes from a file the data still holds, and one whose file went.
  assert.deepEqual(stands(["head"]), { status: "outdated", element: head });
  assert.deepEqual(stands([]), { status: "outdated", element: widget });
  document.body.replaceChildren();
});

// Whether the data holds the datum is its module's to say: what stands in for it was
// drawn from a later revision than the comment saw, and says nothing of the datum.
test("an undrawn datum its data still holds isn't outdated by a later revision", () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  document.body.innerHTML = `<main><lf-marked id="partial" source="rows">
      <p>Head</p>
    </lf-marked></main>`;
  seatWidgets(document.querySelectorAll("lf-marked"));
  const widget = document.querySelector("#partial");
  const head = widget.querySelector("p");
  mark(
    head,
    marked(
      "head",
      { source: "rows", revision: "r2", value: "bbbbbbbbbbbbbbbb" },
      { identity: null },
    ),
  );
  seatWidgets([widget], (key) => [key, "head"]);
  const folded = resolveAnchor({
    element: "partial",
    item: "line",
    source: "rows",
    value: "aaaaaaaaaaaaaaaa",
  });
  assert.equal(folded?.status, "fallback");
  assert.equal(folded?.element, head);
  document.body.replaceChildren();
});

// A widget that draws into a declared shadow stage has its data found there, and found
// again as it changes.
test("a widget drawing in a shadow stage has its data found as it changes", () => {
  adoptRegistry({
    "lf-shadowed": {
      shadow: true,
      inputs: { rows: { contract: "rows", source: "source" } },
    },
  });
  document.body.innerHTML = '<main><lf-shadowed id="staged"></lf-shadowed></main>';
  seatWidgets(document.querySelectorAll("lf-shadowed"));
  const widget = document.querySelector("#staged");
  const row = (key) => {
    const p = document.createElement("p");
    p.textContent = `Row ${key}`;
    mark(p, marked(key, null));
    return p;
  };
  mountShadowRoot(widget, [row("a")]);
  const root = widget.shadowRoot;
  assert.equal(projectedDatum(widget, "a"), root.querySelector("p"));
  root.querySelector("p").replaceWith(row("b"));
  assert.deepEqual(
    ["a", "b"].map((key) => projectedDatum(widget, key)),
    [null, root.querySelector("p")],
  );
  document.body.replaceChildren();
});

// A widget may swap one populated shadow stage for another. The rows inside the stage
// that leaves are no longer the widget's data, and those inside the one that arrives
// are, in the task that swapped them too.
test("rows in a shadow stage a widget swaps in replace those in the stage it swaps out", () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
    "lf-stage": { shadow: true },
  });
  document.body.innerHTML =
    '<main><lf-marked id="swapped" source="rows"></lf-marked></main>';
  seatWidgets(document.querySelectorAll("lf-marked"));
  const widget = document.querySelector("#swapped");
  // A stage whose row `a` shows `value`.
  const staged = (value) => {
    const host = document.createElement("lf-stage");
    const row = document.createElement("p");
    row.textContent = `Row a showing ${value}`;
    mark(row, marked("a", { source: "rows", value }));
    mountShadowRoot(host, [row]);
    return host;
  };
  // Both stages are filled before the widget reads its data.
  const [first, second] = [staged("r1"), staged("r2")];
  widget.append(first);
  const shown = () => projectedDatum(widget, "a")?.dataset.lfValue;
  assert.equal(shown(), "r1");
  first.replaceWith(second);
  assert.equal(shown(), "r2");
  document.body.replaceChildren();
});

// Why each widget's drawn data was last refused, as its seat is told.
const hearRefusals = () => {
  /** @type {Map<Element, string | null>} */
  const refused = new Map();
  hearTheWalk(
    createDataProjection({
      placeAgain: () => {},
      refuse: (widget, reason) => refused.set(widget, reason),
    }),
  );
  return refused;
};

// A widget that arrives and draws its rows in one task, as a widget mounting with its
// data does, has its rows heard as its own, so a key it draws twice fails it, though the
// change the page hears first is the widget's arrival.
test("a key drawn twice in rows drawn as their widget arrives fails the widget", async () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  const refused = hearRefusals();
  document.body.innerHTML = "<main></main>";
  const widget = document.createElement("lf-marked");
  widget.id = "arriving";
  seatWidgets([widget]);
  document.querySelector("main").append(widget);
  for (const words of ["One", "Two"]) {
    const row = document.createElement("p");
    row.textContent = words;
    mark(row, marked("same", { source: "feed", revision: "r1" }));
    widget.append(row);
  }
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(
    refused.get(widget),
    "<lf-marked id=arriving> received duplicate key same from source feed",
  );
  document.body.replaceChildren();
});

// A widget that draws rows from what its author wrote binds no data, so its tag declares
// no `inputs`, and its rows are its data all the same.
test("the rows of a widget whose tag declares no inputs are its own, beside a nested widget's and within a row", async () => {
  adoptRegistry({
    $layer: { identity: "project-data-written" },
    $modules: { "lf-written": "widgets/lf-written.js" },
    "lf-written": {},
  });
  // Draws its `rows` attribute, each row holding a part of its own, and then what the
  // author wrote inside it.
  defineTestWidget(
    "lf-written",
    Html.component({
      name: "Written",
      props: Schema.Struct(widgetProps),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        renderHost(h, (root) =>
          root.children(
            (h.props.attrs?.["data-rows"] ?? "").split(" ").map((key, at) =>
              itemMarks(h.div, key, null, { label: `Row ${key}` })
                .key(`${key}${at}`)
                .children(itemMarks(h.span, `${key}/count${at}`, null).children("3")),
            ),
            drawNodes(h, h.props.children ?? []),
          ),
        ),
    }),
  );
  const refused = hearRefusals();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(
    main,
    parse(
      '<lf-written id="outer" data-rows="a"><section data-lf-readonly>' +
        '<lf-written id="inner" data-rows="a"></lf-written></section></lf-written>' +
        '<lf-written id="twice" data-rows="b b"></lf-written>' +
        '<lf-written data-rows="c"></lf-written>',
    ),
  );
  try {
    await settle();
    const anchors = (id) =>
      ["a", "a/count0"].map(
        (key) =>
          datumAimTarget(projectedDatum(main.querySelector(id), key))?.anchor ?? null,
      );
    assert.deepEqual(anchors("#outer"), [
      { element: "outer", item: "a", identity: "a" },
      { element: "outer", item: "a/count0", identity: "a/count0" },
    ]);
    assert.deepEqual(anchors("#inner"), [
      { element: "inner", item: "a", identity: "a" },
      { element: "inner", item: "a/count0", identity: "a/count0" },
    ]);
    assert.deepEqual([...refused.values()].filter(Boolean).sort(), [
      "<lf-written id=twice> received duplicate key b",
      "<lf-written> needs an id to name its drawn data",
    ]);
  } finally {
    tree.close();
    document.body.replaceChildren();
  }
});

// The widget that drew a row owns it, whatever Leaf element stands between them and
// whichever of the widgets around it binds data, and hears of a change to it.
test("a row is its drawing widget's through an element Leaf declares, and inside a widget that binds data", async () => {
  adoptRegistry({
    $layer: { identity: "project-data-between" },
    $modules: {
      "lf-bound": "widgets/lf-bound.js",
      "lf-unbound": "widgets/lf-unbound.js",
    },
    "lf-bound": { inputs: { rows: { contract: "rows", source: "source" } } },
    "lf-unbound": {},
    "lf-between": {},
  });
  // Draws one row inside the `lf-between` its author wrote, and then a widget inside it.
  const draws = (name) =>
    Html.component({
      name,
      props: Schema.Struct(widgetProps),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        renderHost(h, (root) =>
          root.children(
            (h.props.children ?? []).map((child) =>
              child.tag === "lf-between"
                ? renderSource(h, child, {
                    children: [itemMarks(h.p, "a", null).key("row").children("A")],
                  })
                : renderSource(h, child),
            ),
          ),
        ),
    });
  defineTestWidget("lf-bound", draws("Bound"));
  defineTestWidget("lf-unbound", draws("Unbound"));
  const refused = new Map();
  let placed = 0;
  hearTheWalk(
    createDataProjection({
      placeAgain: () => void (placed += 1),
      refuse: (widget, reason) => refused.set(widget.id, reason),
    }),
  );
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(
    main,
    parse(
      '<lf-bound id="bound"><lf-between id="b1"></lf-between>' +
        '<lf-unbound id="unbound"><lf-between id="b2"></lf-between></lf-unbound></lf-bound>',
    ),
  );
  try {
    await settle();
    const rows = [...main.querySelectorAll("p")];
    assert.deepEqual(
      rows.map((row) => datumAimTarget(row)?.anchor),
      [
        { element: "bound", item: "a", identity: "a" },
        { element: "unbound", item: "a", identity: "a" },
      ],
    );
    document.body.setAttribute("data-lf-presented", "");
    refused.clear();
    placed = 0;
    // Drawn twice in the inner widget, the key fails that widget alone.
    rows[1].after(rows[1].cloneNode(true));
    await settled();
    assert.deepEqual(
      [...refused],
      [["unbound", "<lf-unbound id=unbound> received duplicate key a"]],
    );
    assert.equal(placed, 1);
  } finally {
    tree.close();
    document.body.removeAttribute("data-lf-presented");
    document.body.replaceChildren();
  }
});

// A comment names a datum by its widget's id, so a widget that draws data with no id
// fails where its author sees it rather than leaving comments on its rows unnamed.
test("a widget with no id that draws data fails", async () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  const refused = hearRefusals();
  document.body.innerHTML = "<main><lf-marked></lf-marked></main>";
  seatWidgets(document.querySelectorAll("lf-marked"));
  const widget = document.querySelector("lf-marked");
  const row = document.createElement("p");
  row.textContent = "Row a";
  mark(row, marked("a", null));
  widget.append(row);
  await new Promise((resolve) => setTimeout(resolve));
  assert.match(
    refused.get(widget) ?? "",
    /<lf-marked> needs an id to name its drawn data/,
  );
  document.body.replaceChildren();
});

// What came or went is looked in for data along with the declared stages under it
// alone, so drawing beside other widgets' stages costs what was drawn, however many
// stages the page holds.
test("rows drawn beside unrelated shadow stages look in none of them", () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
    "lf-stage": { shadow: true },
  });
  /** How many containment checks hearing `n` new paragraphs makes, on a page of `n`
   *  stages. @param {number} n */
  const checks = (n) => {
    document.body.innerHTML = '<main><lf-marked id="beside"></lf-marked></main>';
    seatWidgets(document.querySelectorAll("lf-marked"));
    const main = document.querySelector("main");
    const widget = document.querySelector("#beside");
    for (let at = 0; at < n; at += 1) {
      const host = document.createElement("lf-stage");
      main.append(host);
      const words = document.createElement("p");
      words.textContent = `Staged ${at}`;
      mountShadowRoot(host, [words]);
    }
    projectedDatum(widget, "a");
    const { contains } = Node.prototype;
    let count = 0;
    Node.prototype.contains = function (other) {
      count += 1;
      return contains.call(this, other);
    };
    try {
      for (let at = 0; at < n; at += 1) main.append(document.createElement("p"));
      projectedDatum(widget, "a");
    } finally {
      Node.prototype.contains = contains;
    }
    return count;
  };
  const [few, many] = [checks(8), checks(32)];
  assert.ok(many <= 4 * few + 8, `${few} checks for 8, ${many} for 32`);
  document.body.replaceChildren();
});

// A row moved out of its widget leaves the widget's data, so the page is presented
// again for it, though what the page hears last is the row arriving elsewhere.
test("a row moved out of its widget in one step presents the widget again", async () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  let presented = 0;
  hearTheWalk(
    createDataProjection({
      placeAgain() {
        presented += 1;
      },
      refuse: () => {},
    }),
  );
  document.body.innerHTML =
    '<main><lf-marked id="left"></lf-marked><div id="plain"></div></main>';
  seatWidgets(document.querySelectorAll("lf-marked"));
  const widget = document.querySelector("#left");
  const row = document.createElement("p");
  row.textContent = "Row a";
  mark(row, marked("a", null));
  widget.append(row);
  await settled();
  document.body.setAttribute("data-lf-presented", "");
  presented = 0;
  document.querySelector("#plain").append(row);
  await settled();
  assert.equal(projectedDatum(widget, "a"), null);
  assert.equal(presented, 1);
  document.body.removeAttribute("data-lf-presented");
  document.body.replaceChildren();
});

// Stages put one inside another in one task are looked in from the outermost, across
// the stages' own boundaries, so hearing them costs what they hold.
test("stages put one inside another in one task are looked in once", () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
    "lf-stage": { shadow: true },
  });
  // Where `of`'s `querySelectorAll` is defined.
  const holder = (/** @type {object} */ of) => {
    let proto = Object.getPrototypeOf(of);
    while (proto && !Object.hasOwn(proto, "querySelectorAll"))
      proto = Object.getPrototypeOf(proto);
    return proto;
  };
  /** How many elements hearing `n` nested stages arrive lists. @param {number} n */
  const listed = (n) => {
    document.body.innerHTML = '<main><lf-marked id="nest"></lf-marked></main>';
    seatWidgets(document.querySelectorAll("lf-marked"));
    const widget = document.querySelector("#nest");
    projectedDatum(widget, "a");
    const hosts = Array.from({ length: n }, () => document.createElement("lf-stage"));
    hosts.forEach((host, at) => {
      const words = document.createElement("p");
      words.textContent = `Stage ${at}`;
      mountShadowRoot(host, at + 1 < n ? [words, hosts[at + 1]] : [words]);
    });
    const protos = [...new Set([holder(widget), holder(hosts[0].shadowRoot)])];
    const natives = protos.map((proto) => proto.querySelectorAll);
    let count = 0;
    protos.forEach((proto, at) => {
      proto.querySelectorAll = function (selector) {
        const found = natives[at].call(this, selector);
        count += found.length;
        return found;
      };
    });
    try {
      widget.append(hosts[0]);
      projectedDatum(widget, "a");
    } finally {
      protos.forEach((proto, at) => (proto.querySelectorAll = natives[at]));
    }
    return count;
  };
  const [few, many] = [listed(8), listed(32)];
  assert.ok(many <= 5 * few, `${few} listed for 8 nested stages, ${many} for 32`);
  document.body.replaceChildren();
});

// A widget may move a row out of itself, strip its marks and give it other words, all
// in one task, into a container that stands or one it makes for it. The widget the row
// left is presented again, so a comment on the row leaves the words it no longer
// holds, and two such rows from two widgets ask for one presentation.
test("rows moved out of their widgets, stripped and rewritten in one task present those widgets once", async () => {
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  let presented = 0;
  hearTheWalk(
    createDataProjection({
      placeAgain() {
        presented += 1;
      },
      refuse: () => {},
    }),
  );
  for (const into of ["standing", "made"]) {
    document.body.innerHTML =
      '<main><lf-marked id="one"></lf-marked><lf-marked id="two"></lf-marked>' +
      '<div id="plain"></div></main>';
    seatWidgets(document.querySelectorAll("lf-marked"));
    const widgets = [...document.querySelectorAll("lf-marked")];
    const rows = widgets.map((widget) => {
      const row = document.createElement("p");
      row.textContent = `Row of ${widget.id}`;
      mark(row, marked("a", null));
      widget.append(row);
      return row;
    });
    await settled();
    document.body.setAttribute("data-lf-presented", "");
    presented = 0;
    const plain = document.querySelector("#plain");
    for (const row of rows) {
      const container =
        into === "made" ? plain.appendChild(document.createElement("div")) : plain;
      container.append(row);
      row.removeAttribute("data-lf-item");
      row.removeAttribute("data-lf-projection");
      row.textContent = "Other words";
    }
    await settled();
    assert.deepEqual(
      {
        found: widgets.map((widget) => projectedDatum(widget, "a")),
        presented,
      },
      { found: [null, null], presented: 1 },
      into,
    );
    document.body.removeAttribute("data-lf-presented");
  }
  document.body.replaceChildren();
});

// A row moved into wrappers made one inside another in the same task tells where it
// came from and where the outermost went, and the wrappers between tell nothing the
// walk under the outermost doesn't cover, so the places heard, each of which the
// projection climbs from to its widget, don't grow with the wrappers.
test("a row moved into wrappers nested in one task tells the places it came from and the outermost", () => {
  /** @type {Set<Element>} */
  const places = new Set();
  const walkScope = openLayer(
    Layer.effectDiscard(
      Effect.gen(function* () {
        const walk = yield* PageWalk;
        yield* Stream.runForEach(walk.changes, ({ data }) =>
          Effect.sync(() => data.forEach((place) => places.add(place))),
        ).pipe(Effect.forkScoped({ startImmediately: true }));
      }),
    ),
    boot.context,
  );
  const unheard = () => walkScope.close();
  adoptRegistry({
    "lf-marked": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  /** The places heard as a row moves into `n` nested wrappers. @param {number} n */
  const heard = (n) => {
    document.body.innerHTML =
      '<main><lf-marked id="nest"></lf-marked><div id="plain"></div></main>';
    seatWidgets(document.querySelectorAll("lf-marked"));
    const widget = document.querySelector("#nest");
    const row = document.createElement("p");
    row.textContent = "Row a";
    mark(row, marked("a", null));
    widget.append(row);
    projectedDatum(widget, "a");
    // What the page held before the move, heard apart from it.
    drainReading();
    places.clear();
    const plain = document.querySelector("#plain");
    let inner = plain;
    for (let at = 0; at < n; at += 1)
      inner = inner.appendChild(document.createElement("div"));
    inner.append(row);
    assert.equal(projectedDatum(widget, "a"), null);
    // What the walk told of the move, as whoever keeps a record of the page's words
    // hears it.
    drainReading();
    return [...places].map((place) => place.id || place.localName);
  };
  assert.deepEqual(heard(8), heard(32));
  assert.deepEqual(heard(8).sort(), ["nest", "plain"]);
  unheard();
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
  hearTheWalk(
    createDataProjection({
      placeAgain() {
        presented.push(presented.length);
        return new Promise((resolve) => (finishPresenting = resolve));
      },
      refuse: () => {},
    }),
  );
  const row = '<p data-lf-projection data-lf-item="a">A</p>';
  document.body.innerHTML = `<main>
      <details><summary>One</summary><lf-marked id="one">${row}</lf-marked></details>
      <details><summary>Two</summary><lf-marked id="two">${row}</lf-marked></details>
      <lf-marked id="shown">${row}</lf-marked>
    </main>`;
  seatWidgets(document.querySelectorAll("lf-marked"));
  // The page has presented once, which read every widget's data as it then stood, and
  // what it put off until then, such as the comment field's editor (annotations/
  // composing/text-field.js), has arrived.
  await settled();
  markPagePresented();
  await whenArrived();
  let arrive = () => {};
  deferredArrival(new Promise((resolve) => (arrive = resolve)));

  document.querySelector("#one p").dataset.lfItem = "b";
  await settled();
  document.querySelector("#two p").dataset.lfItem = "b";
  await settled();
  assert.equal(presented.length, 0);

  let arrived = false;
  void whenArrived().then(() => (arrived = true));
  arrive();
  await settled();
  assert.equal(presented.length, 1);
  assert.equal(arrived, false);
  finishPresenting();
  await settled();
  assert.equal(arrived, true);

  // With nothing arriving, a closed draw is presented as soon as it is made, and a
  // shown one always is.
  document.querySelector("#one p").dataset.lfItem = "c";
  await settled();
  assert.equal(presented.length, 2);
  finishPresenting();
  deferredArrival(new Promise((resolve) => (arrive = resolve)));
  document.querySelector("#shown p").dataset.lfItem = "b";
  await settled();
  assert.equal(presented.length, 3);
  arrive();
  await whenArrived();
  document.body.removeAttribute("data-lf-presented");
  document.body.replaceChildren();
});

// ---------- A record a widget selects ----------

const { reviseSource } = await import("/runtime/records/source-revision.js");
const { Leaf } = await import("/runtime/leaf.js");

// `lf-record` reads one record of a `records` value, from a source or from `lf-records`'
// output, at the place its module selects (`["records", key]`). It draws the record's
// label as a datum whose path runs within the record, the whole record as a datum with
// none, and a field the user types in, each naming where the record came from. `lf-records` publishes
// whatever `published` holds each time its button is pressed.
let published = null;
const RecordsMessage = UiSchema.TaggedEnum({ Published: {} });
let records = 0;
const adoptRecords = ({ delivered = true } = {}) => {
  adoptRegistry({
    $layer: { identity: `project-data-records-${++records}` },
    $modules: {
      "lf-record": "widgets/lf-record.js",
      "lf-records": "widgets/lf-records.js",
    },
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
      props: Schema.Struct({ ...widgetProps, record: Schema.optional(InputReading()) }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) => {
        const origin = h.props.record?.origin ?? null;
        return renderHost(h, (root) =>
          root.children(
            h.div.children(
              itemMarks(
                h.p,
                "label",
                origin && {
                  source: origin.source,
                  value: valueDigest(h.props.record?.value?.label),
                },
              ).children(h.props.record?.value?.label ?? ""),
              itemMarks(h.p, "whole", origin, { identity: null }).children("whole"),
              h.textarea.key("words"),
            ),
          ),
        );
      },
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
        leaf: {
          provider: Leaf,
          optional: true,
          report: () => ({ outputs: { records: published } }),
        },
      },
    }).make({
      init: () => 0,
      update: { Published: ($) => $.model + 1 },
      view: (h) =>
        renderHost(h, (root) =>
          root.children(
            h.button
              .class("publish")
              .on("click", RecordsMessage.Published())
              .children("Publish"),
          ),
        ),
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
// What each datum under `root` shows, in document order.
const shownValues = (root) =>
  [...root.querySelectorAll("[data-lf-item]")].map((datum) => datum.dataset.lfValue);
const publish = async (main, value) => {
  published = value;
  main.querySelector("lf-records .publish").click();
  await settle();
};
const ROOTS = { held: "", arriving: "" };
const record = (key, binding = 'source="feed"') =>
  `<lf-record id="rec-${key}" ${binding} key="${key}"></lf-record>`;

test("a selected record's datums name what they show of it, whatever else its source or the page changes", async () => {
  adoptRecords();
  acceptData(recordPoll("r1", "Old"), 1);
  await notifyDataSubscribers();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const markup = (key) => `<lf-record id="rec" source="feed" key="${key}"></lf-record>`;
  const before = parse(markup("alpha"));
  const tree = mountTree(main, before);
  const same = [valueDigest("Same"), valueDigest({ label: "Same" })];
  try {
    await settle();
    assert.deepEqual(shownValues(main), same);
    acceptData(recordPoll("r2", "Newer"), 2);
    await notifyDataSubscribers();
    await settle();
    assert.deepEqual(shownValues(main), same);
    // A revision that selects another record names what that one holds.
    tree.revise(reviseSource(before, parse(markup("beta")), ROOTS));
    await settle();
    assert.deepEqual(shownValues(main), [
      valueDigest("Newer"),
      valueDigest({ label: "Newer" }),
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

test("a Markdown reading that moves a widget to another record names what that one shows", async () => {
  adoptRecords();
  acceptData(recordPoll("r3", "Other"), 3);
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
    assert.equal(shownValues(main)[0], valueDigest("Same"));
    tree.revise(markdownSource(fragment("beta"), before));
    await settle();
    assert.equal(shownValues(main)[0], valueDigest("Other"));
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

// A comment on a datum is outdated only while the datum shows another value: a poll that
// changes another part of the source, and a page opened afresh on it, leave it exact.
test("a comment on a selected record stays exact through a poll of another record and a reload, and is outdated once its own changes", async () => {
  adoptRecords();
  acceptData(recordPoll("r5", "Old"), 5);
  await notifyDataSubscribers();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const open = () => mountTree(main, parse(record("alpha") + record("beta")));
  let tree = open();
  const status = (anchor) => resolveAnchor(anchor)?.status;
  try {
    await settle();
    const [alpha, beta] = ["alpha", "beta"].map(
      (key) =>
        datumAimTarget(main.querySelector(`#rec-${key} [data-lf-item="whole"]`))
          ?.anchor,
    );
    acceptData(recordPoll("r6", "New"), 6);
    await notifyDataSubscribers();
    await settle();
    assert.equal(main.querySelector("#rec-beta p").textContent, "New");
    assert.deepEqual([alpha, beta].map(status), ["exact", "outdated"]);
    tree.close();
    main.replaceChildren();
    tree = open();
    await settle();
    assert.deepEqual([alpha, beta].map(status), ["exact", "outdated"]);
    // A value that returns is the one the comment was made on.
    acceptData(recordPoll("r7", "Old"), 7);
    await notifyDataSubscribers();
    await settle();
    assert.deepEqual([alpha, beta].map(status), ["exact", "exact"]);
  } finally {
    tree.close();
    main.remove();
  }
});

test("a comment whose anchor names no value follows its key and is never outdated", async () => {
  adoptRecords();
  acceptData(recordPoll("r8", "Old"), 8);
  await notifyDataSubscribers();
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  const tree = mountTree(main, parse(record("beta")));
  const anchor = { element: "rec-beta", item: "whole", source: "feed" };
  try {
    await settle();
    assert.equal(resolveAnchor(anchor)?.status, "exact");
    acceptData(recordPoll("r9", "New"), 9);
    await notifyDataSubscribers();
    await settle();
    assert.equal(resolveAnchor(anchor)?.status, "exact");
  } finally {
    tree.close();
    main.remove();
  }
});

// ---------- Rows a widget draws, by key ----------

// `lf-rows` draws each row of the `rows` value it reads as a datum keyed by the row's
// `id`, with the row's `text` as its words, naming where the value came from.
let rowsRegistered = false;
const adoptRows = () => {
  adoptRegistry({
    $layer: { identity: "project-data-rows" },
    $modules: { "lf-rows": "widgets/lf-rows.js" },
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
      props: Schema.Struct({ ...widgetProps, value: Schema.optional(InputReading()) }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        renderHost(h, (root) =>
          root.children(
            h.div.children(
              // Keyed by place, so two rows may carry one datum key.
              (h.props.value?.value?.rows ?? []).map((row, at) =>
                itemMarks(
                  h.p,
                  row.id,
                  h.props.value?.origin
                    ? {
                        source: h.props.value.origin.source,
                        value: valueDigest(row),
                      }
                    : null,
                )
                  .key(String(at))
                  .children(row.text),
              ),
            ),
          ),
        ),
    }),
  );
};
const rowsSource = (revision, rows) => ({
  contract: "rows",
  revision,
  value: { rows },
});
const deliverRows = async (sources, taken) => {
  acceptData({ version: `rows-${taken}`, sources }, taken);
  await notifyDataSubscribers();
  await settle();
};

test("a datum drawn from data names what it shows across a keyed revision", async () => {
  adoptRows();
  const rowDigest = (text) => valueDigest({ id: "x", text });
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
    return [row?.textContent, row?.dataset.lfSource, row?.dataset.lfValue];
  };
  try {
    await settle();
    const widget = main.querySelector("#list");
    assert.deepEqual(shown(), ["From a", "feed-a", rowDigest("From a")]);
    // A revision that keeps the element and its binding keeps what its item names.
    const relabeled = reviseSource(before, parse(markup("feed-a", "two")), ROOTS);
    tree.revise(relabeled);
    await settle();
    assert.equal(main.querySelector("#list"), widget);
    assert.deepEqual(shown(), ["From a", "feed-a", rowDigest("From a")]);
    // One that binds it to another source, which draws the element anew, names that
    // source's.
    tree.revise(reviseSource(relabeled, parse(markup("feed-b", "two")), ROOTS));
    await settle();
    assert.deepEqual(shown(), ["From b", "feed-b", rowDigest("From b")]);
  } finally {
    tree.close();
    main.remove();
  }
});

test("rows no comment can tell apart fail their widget until they recover, through a revision of the widget, and the page hears of it once each time", async () => {
  adoptRows();
  const deliver = (taken, ...ids) =>
    deliverRows(
      {
        "feed-d": rowsSource(
          `d${taken}`,
          ids.map((id, at) => ({ id, text: `Row ${at}` })),
        ),
      },
      taken,
    );
  await deliver(151, "x", "x");
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  /** @type {string[]} */
  const told = [];
  main.addEventListener("error", (/** @type {any} */ event) => {
    event.stopPropagation();
    told.push(event.message);
  });
  const markup = (/** @type {string} */ label) =>
    `<lf-rows id="twice" source="feed-d" label="${label}"></lf-rows>`;
  const before = parse(markup("one"));
  const tree = mountTree(main, before);
  const failed = () => {
    const widget = main.querySelector("#twice");
    return [
      widget?.querySelectorAll(".lf-error").length,
      widget?.hasAttribute("data-lf-failed"),
      widget?.hasAttribute("data-lf-rendered"),
    ];
  };
  try {
    await settle();
    assert.deepEqual(failed(), [1, true, false]);
    tree.revise(reviseSource(before, parse(markup("two")), ROOTS));
    await settle();
    assert.equal(main.querySelector("#twice")?.getAttribute("label"), "two");
    assert.equal(main.querySelectorAll("#twice p").length, 2);
    assert.deepEqual(failed(), [1, true, false]);
    assert.equal(told.length, 1);

    await deliver(152, "x", "y");
    assert.deepEqual(failed(), [0, false, true]);
    await deliver(153, "x", "x");
    assert.deepEqual(failed(), [1, true, false]);
    assert.equal(told.length, 2);
  } finally {
    tree.close();
    main.remove();
  }
});

test("each drawing of a message answers for the rows it draws", async () => {
  // A widget whose second row takes the first's key once it is pressed.
  const Pressed = UiSchema.TaggedEnum({ Pressed: {} });
  adoptRegistry({
    $layer: { identity: "project-data-drawings" },
    $modules: { "lf-own-rows": "widgets/lf-own-rows.js" },
    "lf-own-rows": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  defineTestWidget(
    "lf-own-rows",
    Html.component({
      name: "OwnRows",
      props: Schema.Struct(widgetProps),
      model: Schema.Boolean,
      message: Pressed,
    }).make({
      init: () => false,
      update: { Pressed: ($) => !$.model },
      view: (h, alike) =>
        renderHost(h, (root) =>
          root.children(
            h.div.children(
              h.button.on("click", Pressed.Pressed()).children("Alike"),
              itemMarks(h.p, "a", null).key("one").children("One"),
              itemMarks(h.p, alike ? "a" : "b", null)
                .key("two")
                .children("Two"),
            ),
          ),
        ),
    }),
  );
  const template = document.createElement("template");
  template.innerHTML = '<lf-own-rows id="own"></lf-own-rows>';
  const nodes = walkSource(template.content, {
    scope: { kind: "message", thread: "t1", message: "m1" },
  });
  const Copies = Html.component({
    name: "Copies",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.div.children(
        ["panel", "margin"].map((key) =>
          DrawingScope(h, {
            key,
            view: () => h.section.children(drawNodes(h, nodes)),
          }),
        ),
      ),
  });
  const main = document.createElement("main");
  document.body.replaceChildren(main);
  main.addEventListener("error", (event) => event.stopPropagation());
  const scope = Scope.makeUnsafe();
  Effect.runSync(
    mountRoot(Component.provide(Copies, widgetHostLayer), {}, main, {
      key: "copies",
    }).pipe(Effect.provideContext(boot.context), Scope.provide(scope)),
  );
  const failed = () =>
    [...main.querySelectorAll("lf-own-rows")].map((widget) =>
      widget.hasAttribute("data-lf-failed"),
    );
  const press = async (/** @type {number} */ copy) => {
    main.querySelectorAll("button")[copy]?.click();
    await settle();
  };
  try {
    await settle();
    assert.deepEqual(failed(), [false, false]);
    await press(0);
    assert.deepEqual(failed(), [true, false]);
    await press(1);
    await press(1);
    assert.deepEqual(failed(), [true, false]);
    await press(0);
    assert.deepEqual(failed(), [false, false]);
  } finally {
    void Effect.runFork(Scope.close(scope, Exit.void));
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
  const comment = (text, item = "a") => ({
    element: "keys",
    item,
    source: "feed-c",
    value: valueDigest({ id: item, text }),
  });
  const placed = (text) => {
    const target = resolveAnchor(comment(text));
    return target && [target.status, target.datumElement?.textContent ?? null];
  };
  try {
    await settle();
    assert.deepEqual(placed("Alpha"), ["exact", "Alpha"]);
    // The next value gives key `a` to another row: the comment made on Alpha stays off it.
    await deliverRows(rows("c2", ["a", "Another"]), 202);
    assert.deepEqual(placed("Alpha"), ["outdated", null]);
    assert.deepEqual(placed("Another"), ["exact", "Another"]);
    // A value that draws key `a` twice is refused, and names neither copy to a comment
    // on either value; its other rows stay data.
    await deliverRows(rows("c3", ["a", "One"], ["a", "Two"], ["b", "Beta"]), 203);
    const widget = main.querySelector("#keys");
    assert.match(
      widget.querySelector(".lf-error")?.textContent ?? "",
      /duplicate key a/,
    );
    assert.deepEqual(
      ["Another", "One"].map((text) => placed(text)?.[1] ?? null),
      [null, null],
    );
    const other = resolveAnchor(comment("Beta", "b"));
    assert.deepEqual(
      [other?.status, other?.datumElement?.textContent],
      ["exact", "Beta"],
    );
  } finally {
    tree.close();
    main.remove();
  }
});
