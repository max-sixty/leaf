/* Data delivery and cross-widget Output lifetime rules on single-tree `AuthoredTree` +
   `Seat` (`host/widget-seat.js`, `host/data.js`, `state/widget-output.js`). */
import assert from "node:assert/strict";
import test from "node:test";
import {
  Command,
  Html,
  Mount,
  Schema,
  Stream,
  Effect,
  Component,
  FiberHandle,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { FinishDrawing } from "/runtime/readings/code-dressing.js";
import { Busy, drawRoot, WidgetOutput, widgetProps } from "/runtime/effect-widget.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { defineTestWidget } from "./test-widgets.mjs";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import "./boot.mjs";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "./chrome-root.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import { PAGE_OUTPUT_SCOPE } from "/runtime/state/page-source.js";

document.documentElement.setAttribute("data-lf-interactive", "1");

let fixtureSequence = 0;
let seq = 0;

const settle = async () => {
  await whenApplicationPresented();
  await afterDraw(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  await afterDraw(() => {});
};

const parse = (html, scope = PAGE_OUTPUT_SCOPE) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  let unnamed = 0;
  return walkSource(tpl.content, {
    scope,
    keyOf: (el) => el.id || `${el.localName}-${++unnamed}`,
  });
};

const adopt = (entries) => {
  const modules = Object.fromEntries(
    Object.keys(entries)
      .filter((k) => !k.startsWith("$"))
      .map((tag) => [tag, true]),
  );
  adoptRegistry({
    ...entries,
    $modules: { ...modules },
    $layer: { identity: `gen-${++seq}` },
    $data: { contracts: { rows: { records: { items: "", key: "key" } } } },
  });
};

async function scene() {
  acceptData(
    {
      version: `initial-${++fixtureSequence}`,
      sources: {
        deployments: {
          contract: "rows",
          revision: "initial-revision",
          value: [{ key: "api", value: "Running" }],
        },
      },
    },
    1,
  );
  await notifyDataSubscribers();
}

function makeFeedWidget(draw) {
  const tag = `lf-feed-${++seq}`;
  const Report = Mount.make(
    `FeedReport-${seq}`,
    { args: { id: Schema.String, value: Schema.Any } },
    (node, _args, changes) =>
      Stream.runForEach(changes, ({ id, value }) =>
        Effect.sync(() => {
          const work = draw(id, value);
          if (work && typeof work.then === "function") {
            const target = document.getElementById(id) ?? node;
            target.dispatchEvent(new PendingTaskEvent(work));
          }
        }),
      ).pipe(Effect.as(Component.noop)),
  );
  const Comp = Html.component({
    name: `Feed-${seq}`,
    props: Schema.Struct({
      ...widgetProps,
      value: Schema.optional(Schema.Any),
    }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      drawRoot(h, (root) =>
        root.children(
          h.span
            .onMount(
              Report({ id: h.props.id ?? "", value: h.props.value?.value ?? null }),
            )
            .children("feed"),
        ),
      ),
  });
  adopt({
    [tag]: {
      inputs: {
        rows: { source: "source", contract: "rows", property: "value" },
      },
    },
  });
  defineTestWidget(tag, Comp);
  return tag;
}

test("a widget reads its authored source binding, and ignores live DOM attribute rewrites", async () => {
  await scene();
  const { runtime } = await import("/runtime/state/context.js");
  const seen = new Map();
  const tag = makeFeedWidget((id, value) => {
    seen.set(id, [...(seen.get(id) ?? []), value]);
  });
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(
      `<${tag} id="bound" source="deployments"></${tag}>` +
        `<${tag} id="absent" source="constructor"></${tag}>` +
        `<${tag} id="unbound"></${tag}>`,
    ),
  );
  try {
    await settle();
    assert.equal(seen.get("bound")?.at(-1)?.[0]?.value, "Running");
    assert.equal(seen.get("absent")?.at(-1), null);
    assert.equal(seen.get("unbound")?.at(-1), null);

    // Mutating the DOM attribute directly does not rebind the Seat.
    host.querySelector("#absent").setAttribute("source", "deployments");
    const next = structuredClone(runtime.data);
    next.version = `next-${++fixtureSequence}`;
    next.sources.deployments.revision = `rev-${fixtureSequence}`;
    next.sources.deployments.value = [{ key: "api", value: "Updated" }];
    acceptData(next, 1);
    await notifyDataSubscribers();
    await settle();
    assert.equal(seen.get("bound")?.at(-1)?.[0]?.value, "Updated");
    assert.equal(seen.get("absent")?.at(-1), null);

    // Unmounting via revise stops deliveries; remounting reads the current data.
    const countBeforeUnmount = seen.get("bound").length;
    tree.revise([]);
    await settle();
    const whileAway = structuredClone(runtime.data);
    whileAway.version = `away-${++fixtureSequence}`;
    whileAway.sources.deployments.revision = `rev-${fixtureSequence}`;
    whileAway.sources.deployments.value = [{ key: "api", value: "WhileAway" }];
    acceptData(whileAway, 1);
    await notifyDataSubscribers();
    await settle();
    assert.equal(seen.get("bound").length, countBeforeUnmount);

    tree.revise(parse(`<${tag} id="bound" source="deployments"></${tag}>`));
    await settle();
    assert.equal(seen.get("bound")?.at(-1)?.[0]?.value, "WhileAway");
  } finally {
    tree.close();
    host.remove();
  }
});

test("a superseded async data render cannot stamp the newer version", async () => {
  await scene();
  const { runtime } = await import("/runtime/state/context.js");
  const releases = new Map();
  const tag = makeFeedWidget((_el, rows) => {
    const value = rows?.[0]?.value;
    if (!value?.startsWith("Held")) return;
    return new Promise((resolve) => releases.set(value, resolve));
  });
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(`<${tag} id="deployments" source="deployments"></${tag}>`),
  );
  try {
    await settle();
    const waitFor = async (value) => {
      while (!releases.has(value))
        await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const dataAt = (version, value) => ({
      ...structuredClone(runtime.data),
      version,
      sources: {
        ...structuredClone(runtime.data.sources),
        deployments: {
          ...structuredClone(runtime.data.sources.deployments),
          revision: version,
          value: [{ key: "api", value }],
        },
      },
    });
    const before = document.body.getAttribute("data-lf-data-version");
    acceptData(dataAt("older", "Held older"), 1);
    const older = notifyDataSubscribers();
    await waitFor("Held older");
    acceptData(dataAt("newer", "Held newer"), 1);
    const newer = notifyDataSubscribers();
    await waitFor("Held newer");

    releases.get("Held older")();
    await older;
    const afterOlder = document.body.getAttribute("data-lf-data-version");
    releases.get("Held newer")();
    await newer;
    const afterNewer = document.body.getAttribute("data-lf-data-version");
    assert.equal(afterOlder, before);
    assert.equal(afterNewer, "newer");
  } finally {
    tree.close();
    host.remove();
  }
});

test("an unchanged source waits for its inflight drawing", async () => {
  await scene();
  const { runtime } = await import("/runtime/state/context.js");
  let release;
  let calls = 0;
  const tag = makeFeedWidget(() => {
    if (++calls > 1)
      return new Promise((resolve) => {
        release = resolve;
      });
  });
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(`<${tag} id="deployments" source="deployments"></${tag}>`),
  );
  try {
    await settle();
    const initial = document.body.dataset.lfDataVersion;
    const next = structuredClone(runtime.data);
    next.version = `next-${++fixtureSequence}`;
    next.sources.deployments.revision = `rev-${fixtureSequence}`;
    next.sources.deployments.value = [{ key: "api", value: "Updated" }];
    acceptData(next, 1);
    const first = notifyDataSubscribers();
    while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
    let complete = false;
    const again = notifyDataSubscribers().then(() => {
      complete = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const before = {
      complete,
      calls,
      ready: document.body.dataset.lfDataVersion,
    };
    release();
    await Promise.all([first, again]);
    assert.deepEqual(before, { complete: false, calls: 2, ready: initial });
    assert.equal(document.body.dataset.lfDataVersion, next.version);
  } finally {
    tree.close();
    host.remove();
  }
});

test("a delivery that leaves a source as its widget shows it still presents the data version", async () => {
  await scene();
  const { runtime } = await import("/runtime/state/context.js");
  const drawn = [];
  const tag = makeFeedWidget((_el, value) => {
    drawn.push(value);
  });
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(host, parse(`<${tag} id="absent" source="absent"></${tag}>`));
  try {
    await settle();
    const accepted = (version, sources) => acceptData({ version, sources }, 1);
    const { sources } = runtime.data;
    accepted("absent-brought", {
      ...sources,
      absent: {
        contract: "rows",
        revision: "brought",
        value: [{ key: "api" }],
      },
    });
    accepted("absent-taken", sources);
    let presented = false;
    const delivered = notifyDataSubscribers().then(() => (presented = true));
    await settle();
    await delivered;
    assert.equal(presented, true, "the delivery is presented");
    assert.equal(document.body.dataset.lfDataVersion, "absent-taken");
    assert.deepEqual(drawn, [null], "the widget draws nothing new");
  } finally {
    tree.close();
    host.remove();
  }
});

// A widget bound by `input` that draws the first row's value it has finished drawing,
// which trails the value it is given while its drawing is under way, as a diff's rows
// trail the patch it is given, with a `Busy` while the two differ.
function drawingWidget(input) {
  const drawn = createStateAtom("Running");
  const Drawn = UiAtom.share(drawn.atom, { name: `Drawn-${++seq}` });
  return {
    tag: `lf-drawing-${seq}`,
    drawn,
    declaration: {
      inputs: { rows: { ...input, contract: "rows", property: "value" } },
    },
    component: Html.component({
      name: `Drawing-${seq}`,
      props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Any) }),
      model: Schema.Null,
      message: Schema.Never,
      reads: { drawn: Drawn },
    }).make({
      init: () => null,
      update: {},
      view: (h) => {
        const given = h.props.value?.value?.[0]?.value ?? null;
        return drawRoot(h, (root) =>
          root.children(
            h.span.children(
              h.reads.drawn,
              given === h.reads.drawn ? null : Busy(h, {}),
            ),
          ),
        );
      },
    }),
  };
}

// A widget that publishes the rows its source gives it as its `rows` output.
function rowsProducer() {
  return {
    tag: `lf-rows-producer-${++seq}`,
    declaration: {
      inputs: { rows: { source: "source", contract: "rows", property: "value" } },
      outputs: { rows: { contract: "rows" } },
    },
    component: Html.component({
      name: `RowsProducer-${seq}`,
      props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Any) }),
      model: Schema.Null,
      message: Schema.Never,
      reads: {
        output: {
          provider: WidgetOutput,
          optional: true,
          report: (_model, props) => ({ rows: props.value?.value ?? null }),
        },
      },
    }).make({
      init: () => null,
      update: {},
      view: (h) => drawRoot(h, (root) => root.children(h.span.children("rows"))),
    }),
  };
}

const defineWidgets = (...widgets) => {
  adopt(Object.fromEntries(widgets.map(({ tag, declaration }) => [tag, declaration])));
  for (const { tag, component } of widgets) defineTestWidget(tag, component);
};

// Delivers the deployments source with `value` as its one row, and reads the mark once
// the page has drawn what it can, while a widget may still hold its presentation:
// whether the delivery has ended and the version shown.
async function deliverRow(value) {
  const { runtime } = await import("/runtime/state/context.js");
  const next = structuredClone(runtime.data);
  next.version = `row-${++fixtureSequence}`;
  next.sources.deployments.revision = `rev-${fixtureSequence}`;
  next.sources.deployments.value = [{ key: "api", value }];
  acceptData(next, 1);
  const before = document.body.dataset.lfDataVersion;
  let marked = false;
  const delivered = notifyDataSubscribers().then(() => (marked = true));
  await afterDraw(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  await afterDraw(() => {});
  return {
    version: next.version,
    delivered,
    waiting: () => ({ marked, version: document.body.dataset.lfDataVersion }),
    unmarked: { marked: false, version: before },
  };
}

test("the data version waits for a widget that starts drawing its new data, which is aria-busy meanwhile", async () => {
  await scene();
  const drawing = drawingWidget({ source: "source" });
  defineWidgets(drawing);
  const { tag, drawn } = drawing;
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(`<${tag} id="drawing" source="deployments"></${tag}>`),
  );
  try {
    await settle();
    const delivery = await deliverRow("Updated");
    const widget = host.querySelector(tag);
    assert.equal(widget?.textContent, "Running");
    assert.deepEqual(delivery.waiting(), delivery.unmarked, "the mark waits");
    assert.equal(widget?.getAttribute("aria-busy"), "true");
    drawn.set("Updated");
    await delivery.delivered;
    assert.equal(document.body.dataset.lfDataVersion, delivery.version);
    assert.equal(widget?.hasAttribute("aria-busy"), false);
  } finally {
    tree.close();
    host.remove();
  }
});

// The consumer falls behind only as its producer publishes, so this holds only while a
// producer publishes no later than the task in which it stands drawn (host/data.ts).
test("the data version waits for a consumer that starts drawing what its producer published", async () => {
  await scene();
  const producer = rowsProducer();
  const consumer = drawingWidget({ reference: "for" });
  defineWidgets(producer, consumer);
  const { tag, drawn } = consumer;
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(
      `<${producer.tag} id="feed" source="deployments"></${producer.tag}>` +
        `<${tag} id="consumer" for="feed"></${tag}>`,
    ),
  );
  try {
    await settle();
    const delivery = await deliverRow("Published");
    assert.equal(host.querySelector(tag)?.textContent, "Running");
    assert.deepEqual(delivery.waiting(), delivery.unmarked, "the mark waits");
    drawn.set("Published");
    await delivery.delivered;
    assert.equal(document.body.dataset.lfDataVersion, delivery.version);
  } finally {
    tree.close();
    host.remove();
  }
});

test("the data version waits for work that finishes a widget's drawing of its new data", async () => {
  await scene();
  // The work that finishes each value's drawing, as a formula's typesetting finishes a
  // draw that placed it, held for the updated value until the test lets it end.
  const finishing = Promise.withResolvers();
  const Finish = Mount.make(
    `Finish-${++seq}`,
    { args: { value: Schema.Any } },
    (_node, _args, changes) =>
      Effect.gen(function* () {
        const finish = yield* FinishDrawing;
        const work = yield* FiberHandle.make();
        yield* Stream.runForEach(changes, ({ value }) =>
          FiberHandle.run(
            work,
            finish(
              Effect.promise(() => (value === "Typeset" ? finishing.promise : null)),
            ),
          ),
        );
        return Component.noop;
      }),
  );
  const tag = `lf-finishing-${seq}`;
  defineWidgets({
    tag,
    declaration: {
      inputs: { rows: { source: "source", contract: "rows", property: "value" } },
    },
    component: Html.component({
      name: `Finishing-${seq}`,
      props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Any) }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) => {
        const value = h.props.value?.value?.[0]?.value ?? null;
        return drawRoot(h, (root) =>
          root.children(h.span.onMount(Finish({ value })).children(value)),
        );
      },
    }),
  });
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(`<${tag} id="finishing" source="deployments"></${tag}>`),
  );
  try {
    await settle();
    const delivery = await deliverRow("Typeset");
    assert.equal(host.querySelector(tag)?.textContent, "Typeset");
    assert.deepEqual(delivery.waiting(), delivery.unmarked, "the mark waits");
    finishing.resolve();
    await delivery.delivered;
    assert.equal(document.body.dataset.lfDataVersion, delivery.version);
  } finally {
    tree.close();
    host.remove();
  }
});

test("data readiness does not wait for an unrelated widget region", async () => {
  await scene();
  const { attachApplicationPresentation } =
    await import("/runtime/state/semantic-state.js");
  const release = attachApplicationPresentation("widget:unrelated:render");
  let ready = false;
  const data = notifyDataSubscribers().then(() => {
    ready = true;
  });
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const beforeRelease = ready;
  release();
  await data;
  assert.equal(beforeRelease, true);
});

function makeOutputPair(drawConsumer) {
  const id = ++seq;
  const producerTag = `lf-out-prod-${id}`;
  const consumerTag = `lf-out-cons-${id}`;
  const setters = new Map();

  const ProdMsg = Schema.TaggedStruct("SetRows", { rows: Schema.Any });
  const ProdWatch = Mount.makeStream(
    `ProdWatch-${id}`,
    { args: { key: Schema.String } },
    (_node, { key }) =>
      Stream.callback((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            setters.set(key, (rows) =>
              queue.unsafeOffer ? queue.unsafeOffer(ProdMsg.make({ rows })) : null,
            );
            return key;
          }),
          (k) => Effect.sync(() => setters.delete(k)),
        ),
      ),
  );
  // Use `Stream.callback` + `Queue.offerUnsafe` via a simple Atom-less imperative sink
  // stored on the producer host element (`el.__setRows`).
  const Producer = Html.component({
    name: `Producer-${id}`,
    props: Schema.Struct({
      ...widgetProps,
      value: Schema.optional(Schema.Any),
    }),
    model: Schema.Struct({ rows: Schema.Any }),
    message: ProdMsg,
    reads: {
      output: {
        provider: WidgetOutput,
        optional: true,
        report: (model, props) => ({
          rows: model.rows !== undefined ? model.rows : (props.value?.value ?? null),
        }),
      },
    },
  }).make({
    init: () => ({ rows: undefined }),
    update: {
      SetRows: ($, { rows }) => $.evolve({ rows: () => rows }),
    },
    view: (h) =>
      drawRoot(h, (root) =>
        root.children(
          h.span
            .onMount(
              Mount.makeStream(`ProdHook-${id}`, { args: {} }, (node) =>
                Stream.callback((queue) =>
                  Effect.acquireRelease(
                    Effect.sync(() => {
                      const host = node.closest(producerTag);
                      if (host) {
                        host.__setRows = (rows) => {
                          // Queue.offerUnsafe equivalent via Queue import below
                          offerToQueue(queue, ProdMsg.make({ rows }));
                        };
                      }
                      return host;
                    }),
                    (host) =>
                      Effect.sync(() => {
                        if (host) delete host.__setRows;
                      }),
                  ),
                ),
              )({}),
            )
            .children("prod"),
        ),
      ),
  });

  const ConsReport = Mount.make(
    `ConsReport-${id}`,
    { args: { value: Schema.Any } },
    (node, _args, changes) =>
      Stream.runForEach(changes, ({ value }) =>
        Effect.sync(() => {
          const host = node.closest(consumerTag);
          const work = drawConsumer(host, value);
          if (work && typeof work.then === "function") {
            host?.dispatchEvent(new PendingTaskEvent(work));
          }
        }),
      ).pipe(Effect.as(Component.noop)),
  );
  const Consumer = Html.component({
    name: `Consumer-${id}`,
    props: Schema.Struct({
      ...widgetProps,
      value: Schema.optional(Schema.Any),
    }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      drawRoot(h, (root) =>
        root.children(
          h.span
            .onMount(ConsReport({ value: h.props.value?.value ?? null }))
            .children("cons"),
        ),
      ),
  });

  adopt({
    [producerTag]: {
      inputs: {
        rows: { source: "source", contract: "rows", property: "value" },
      },
      outputs: { rows: { contract: "rows" } },
    },
    [consumerTag]: {
      inputs: {
        rows: { reference: "for", contract: "rows", property: "value" },
      },
    },
  });
  defineTestWidget(producerTag, Producer);
  defineTestWidget(consumerTag, Consumer);
  return { producerTag, consumerTag, ProdWatch };
}

import { Queue } from "/vendor/effect-ui.js";
const offerToQueue = (queue, msg) => Queue.offerUnsafe(queue, msg);

test("cross-widget Output atoms isolate page vs message scopes, keep values from consumers' writes, and handle arrival/departure", async () => {
  const readings = new Map();
  const { producerTag, consumerTag } = makeOutputPair((el, value) => {
    const id = el?.id ?? "";
    readings.set(id, [...(readings.get(id) ?? []), value]);
  });

  const pageHost = document.createElement("main");
  const msgHost = document.createElement("div");
  msgHost.className = "lf-msg-body";
  document.body.replaceChildren(pageHost, msgHost);

  const msgScope = { kind: "message", thread: "t1", message: "m1" };
  const pageTree = mountTree(
    pageHost,
    parse(
      `<${producerTag} id="feed"></${producerTag}><${consumerTag} id="page" for="feed"></${consumerTag}>`,
      PAGE_OUTPUT_SCOPE,
    ),
  );
  const msgTree = mountTree(
    msgHost,
    parse(
      `<${producerTag} id="feed"></${producerTag}><${consumerTag} id="message" for="feed"></${consumerTag}>`,
      msgScope,
    ),
  );
  try {
    await settle();
    const pageProd = pageHost.querySelector("#feed");
    const msgProd = msgHost.querySelector("#feed");
    pageProd.__setRows({ rows: ["page"] });
    msgProd.__setRows({ rows: ["message"] });
    await settle();

    assert.deepEqual(readings.get("page").at(-1), { rows: ["page"] });
    assert.deepEqual(readings.get("message").at(-1), { rows: ["message"] });

    // Every consumer of an output reads one copy of its value, which no consumer can
    // change under the producer or the others.
    const prevCount = readings.get("page").length;
    assert.throws(() => {
      readings.get("page").at(-1).rows[0] = "consumer mutation";
    }, TypeError);
    assert.deepEqual(readings.get("page").at(-1), { rows: ["page"] });
    // Re-reporting an equal value does not repaint the consumer.
    pageProd.__setRows({ rows: ["page"] });
    await settle();
    assert.equal(
      readings.get("page").length,
      prevCount,
      "equal value does not repaint",
    );

    // Removing the producer clears the consumer's reading to null.
    pageTree.revise(
      parse(
        `<${consumerTag} id="page" for="feed"></${consumerTag}>`,
        PAGE_OUTPUT_SCOPE,
      ),
    );
    await settle();
    assert.equal(readings.get("page").at(-1), null);

    // A late-arriving consumer reads what its producer already published.
    pageTree.revise(
      parse(
        `<${producerTag} id="feed"></${producerTag}><${consumerTag} id="page" for="feed"></${consumerTag}>`,
        PAGE_OUTPUT_SCOPE,
      ),
    );
    await settle();
    pageHost.querySelector("#feed").__setRows({ rows: ["held"] });
    await settle();
    pageTree.revise(
      parse(
        `<${producerTag} id="feed"></${producerTag}><${consumerTag} id="page" for="feed"></${consumerTag}><${consumerTag} id="late" for="feed"></${consumerTag}>`,
        PAGE_OUTPUT_SCOPE,
      ),
    );
    await settle();
    assert.deepEqual(readings.get("late").at(-1), { rows: ["held"] });
  } finally {
    pageTree.close();
    msgTree.close();
    pageHost.remove();
    msgHost.remove();
  }
});

// A container draws its children a second time as its module arrives, which replaces the
// seats among them.
test("a producer drawn again in another place leaves its consumer's reading standing", async () => {
  await scene();
  const readings = [];
  const { producerTag, consumerTag } = makeOutputPair((_el, value) => {
    readings.push(value);
  });
  const consumer = `<${consumerTag} id="consumer" for="feed"></${consumerTag}>`;
  const producer = `<${producerTag} id="feed" source="deployments"></${producerTag}>`;
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(host, parse(consumer + producer));
  try {
    await settle();
    const [last] = readings.splice(0).slice(-1);
    assert.notEqual(last, null);
    tree.revise(parse(`${consumer}<section>${producer}</section>`));
    await settle();
    assert.ok(host.querySelector(`section #feed`));
    assert.deepEqual(readings, []);
  } finally {
    tree.close();
    host.remove();
  }
});

test("source readiness includes asynchronous output consumers", async () => {
  await scene();
  let release;
  let started;
  const begun = new Promise((resolve) => (started = resolve));
  const rendering = new Promise((resolve) => (release = resolve));
  const { producerTag, consumerTag } = makeOutputPair((_el, value) => {
    if (value === "next") {
      started();
      return rendering;
    }
  });
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(
      `<${producerTag} id="feed" source="deployments"></${producerTag}><${consumerTag} id="consumer" for="feed"></${consumerTag}>`,
    ),
  );
  try {
    await settle();
    acceptData(
      {
        version: `outputs-${++fixtureSequence}`,
        sources: {
          deployments: { contract: "rows", revision: "next", value: "next" },
        },
      },
      1,
    );
    let presented = false;
    const completed = notifyDataSubscribers().then(() => (presented = true));
    await begun;
    await Promise.resolve();
    assert.equal(presented, false, "derived rendering holds source readiness");
    release();
    await completed;
    assert.equal(presented, true);
  } finally {
    tree.close();
    host.remove();
  }
});

// A widget bound by `reference=` that answers a value it is given a flush later: its
// update answers the new value with a Command, whose answer places the `Busy` it holds
// until the value is drawn (`drawn`).
function answeringConsumer() {
  const drawn = createStateAtom("Running");
  const Drawn = UiAtom.share(drawn.atom, { name: `Answered-${++seq}` });
  const Given = UiSchema.TaggedEnum({ Arrived: {}, Started: { given: Schema.Any } });
  const Start = Command.make(`test/Start-${seq}`, { given: Schema.Any }, ({ given }) =>
    Effect.succeed(Given.Started({ given })),
  );
  const givenOf = (props) => props.value?.value?.[0]?.value ?? null;
  return {
    tag: `lf-answering-${seq}`,
    drawn,
    declaration: {
      inputs: { rows: { reference: "for", contract: "rows", property: "value" } },
    },
    component: Html.component({
      name: `Answering-${seq}`,
      props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Any) }),
      model: Schema.Struct({ started: Schema.Any }),
      message: Given,
      reads: { drawn: Drawn },
    }).make({
      init: () => ({ started: null }),
      onPropsChange: (props, previous) =>
        props.value === previous.value ? undefined : Given.Arrived(),
      update: {
        Arrived: ($) => $.run(Start.make({ given: givenOf($.props) })),
        Started: ($, { given }) => $.evolve({ started: () => given }),
      },
      view: (h, { started }) => {
        const given = givenOf(h.props);
        return drawRoot(h, (root) =>
          root.children(
            h.span.children(
              h.reads.drawn,
              started === given && given !== h.reads.drawn ? Busy(h, {}) : null,
            ),
          ),
        );
      },
    }),
  };
}

// The consumer's seat is behind from the step its producer publishes until its place has
// reported again after its draw of the value committed (host/widget-seat.ts, `settle`),
// by when the `Busy` its answer places stands.
test("the page stands presented after a publication only once a consumer that answers it a flush later has drawn", async () => {
  await scene();
  const producer = rowsProducer();
  const consumer = answeringConsumer();
  defineWidgets(producer, consumer);
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(
      `<${producer.tag} id="feed" source="deployments"></${producer.tag}>` +
        `<${consumer.tag} id="consumer" for="feed"></${consumer.tag}>`,
    ),
  );
  // What the consumer showed when the page next stood presented after the producer
  // published "Published", which a wait started as it published reads.
  let presentedShowing = null;
  window.lfOutputPublished = ({ widget, outputs }) => {
    if (widget !== "feed" || outputs.rows?.[0]?.value !== "Published") return;
    void whenApplicationPresented().then(() => {
      presentedShowing = host.querySelector(consumer.tag)?.textContent ?? null;
    });
  };
  try {
    await settle();
    await deliverRow("Published");
    assert.equal(host.querySelector(consumer.tag)?.textContent, "Running");
    assert.equal(presentedShowing, null, "the page waits for the consumer's drawing");
    consumer.drawn.set("Published");
    await settle();
    assert.equal(presentedShowing, "Published");
  } finally {
    delete window.lfOutputPublished;
    tree.close();
    host.remove();
  }
});

test("an uncloneable producer output withdraws its consumer's value, says why once, and recovers cleanly", async () => {
  const { errorsAtom } = await import("/runtime/transport/errors.js");
  const { readAtom } = await import("/runtime/base/state-atom.js");
  const received = [];
  const { producerTag, consumerTag } = makeOutputPair((_el, value) => {
    received.push(value);
  });
  const host = document.createElement("main");
  document.body.replaceChildren(host);
  const tree = mountTree(
    host,
    parse(
      `<${producerTag} id="feed"></${producerTag}>` +
        `<${consumerTag} id="consumer" for="feed"></${consumerTag}>` +
        `<${consumerTag} id="other" for="feed"></${consumerTag}>`,
    ),
  );
  const said = () =>
    readAtom(errorsAtom)
      .map(({ message }) => message)
      .filter((message) => message.includes("cannot be copied"));
  try {
    await settle();
    const producer = host.querySelector("#feed");
    const consumer = host.querySelector("#consumer");
    const drawn = consumer.firstElementChild;
    producer.__setRows({ fn: () => {} });
    await settle();
    // Each consumer stays drawn, with no value to show as current and no box of its
    // own, and the failure is said once for both.
    assert.equal(consumer.firstElementChild, drawn, "the consumer stays mounted");
    assert.equal(received.at(-1), null);
    assert.equal(host.querySelectorAll(".lf-error").length, 0);
    assert.equal(said().length, 1);

    producer.__setRows({ rows: ["recovered"] });
    await settle();
    assert.deepEqual(received.at(-1), { rows: ["recovered"] });
    assert.deepEqual(said(), [], "the failure clears once the output can be read");
  } finally {
    tree.close();
    host.remove();
  }
});
