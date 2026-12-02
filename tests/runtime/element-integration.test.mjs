/* A custom element is given its state and data from outside
   (host/element-integration.js).

   These hold what the host and `widgetState` decide on their own: the `state` a
   reading becomes, when a plain element's bound data is set on it, what an element
   that asks as it connects is given, what the page waits for, and what becomes of a
   setter that throws. The elements here are no
   declared widgets, so each owns a region of its own; a widget's recorded state, its
   `lf-action` and its comment targets cross the page's reading, and are the browser
   suite's (tests/browser/test_plain_elements.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { hostDeclaredElements, stateAgain } from "/runtime/host/element-integration.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState, readApplication } from "/runtime/state/semantic-state.js";
import { stageWidgetDescriptors } from "/runtime/records/widget-descriptors.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import { widgetState } from "/runtime/state/widget-reading.js";
import { failureOf, placesFailure } from "/runtime/lib/failure.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { acceptData, notifyDataSubscribers } from "/runtime/host/data.js";
import { readApplicationPresentation } from "/runtime/state/semantic-state.js";

let tags = 0;

// The arrival batch that meets an element, and the sets it brings.
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// A page whose registry declares a tag bound to two sources, `value` to rows and
// `notes` to words, and a delivery of either.
function bound(declaration = {}) {
  const tag = `lf-plain-${++tags}`;
  adoptRegistry({
    [tag]: {
      inputs: {
        rows: { source: "source", contract: "rows", property: "value" },
        words: { source: "notes", contract: "rows", property: "notes" },
      },
      ...declaration,
    },
    $data: { contracts: { rows: { records: { items: "", key: "key" } } } },
  });
  hostDeclaredElements();
  const sources = {};
  const accept = async (version, revisions) => {
    for (const [source, revision] of Object.entries(revisions))
      sources[source] = {
        contract: "rows",
        revision,
        value: [{ key: "api", revision }],
      };
    acceptData({ version, sources: { ...sources } }, 1);
    await notifyDataSubscribers();
  };
  const element = (attributes = { source: "builds" }) => {
    const made = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes))
      made.setAttribute(name, value);
    return made;
  };
  return { tag, accept, element };
}

const revision = (value) => value?.[0].revision ?? null;

// The failures a page would report while `work` runs, each as its element and message.
async function reported(work) {
  const failures = [];
  const report = (event) => failures.push(failureOf(event));
  window.addEventListener("error", report);
  try {
    await work();
  } finally {
    window.removeEventListener("error", report);
  }
  return failures.map(({ element, reason }) => [element, reason.message]);
}

test("a plain element is set nothing until the page has read its data, then each delivery", async () => {
  const { tag, accept, element: make } = bound();
  const sets = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      set value(next) {
        sets.push(revision(next));
      }
    },
  );
  const element = make();
  document.body.append(element);
  await settled();
  assert.deepEqual(sets, [], "a source nobody has read is not set as empty");
  await accept("d1", { builds: "b1" });
  assert.deepEqual(sets, ["b1"]);
  await accept("d2", { builds: "b2" });
  assert.deepEqual(sets, ["b1", "b2"]);
  assert.equal(document.body.getAttribute("data-lf-data-version"), "d2");
  // Away, it is set nothing, and it is set what it missed as it returns.
  element.remove();
  await settled();
  await accept("d3", { builds: "b3" });
  assert.deepEqual(sets, ["b1", "b2"]);
  document.body.append(element);
  await settled();
  assert.deepEqual(sets, ["b1", "b2", "b3"]);
  element.remove();
});

test("a reading becomes a state saying what the user may do, why not, and what they may take back", () => {
  const picked = (candidate) => ({
    action: "pick",
    value: null,
    detail: { candidate, picked: true },
  });
  const reading = {
    state: {
      decide: { action: "decide", value: "ship", detail: { value: "ship" } },
      pick: { units: { ada: picked("ada"), grace: picked("grace") } },
      // A verb the agent writes is no action of the user's.
      status: { action: null, value: "planned", detail: {} },
    },
    actions: {
      decide: {
        available: true,
        unavailable: null,
        inForce: [{ unit: "verdict", event: { id: "e1" } }],
        undo: [{ id: "e1" }],
      },
      pick: {
        available: false,
        unavailable: "no agent or server is available",
        inForce: [
          { unit: "ada", event: { id: "e2" } },
          { unit: "grace", event: { id: "e3" } },
        ],
        undo: [{ id: "e3" }],
      },
    },
  };
  const state = widgetState(reading);
  assert.deepEqual(state, {
    decide: {
      ...reading.state.decide,
      undoable: true,
      available: true,
      unavailable: null,
    },
    pick: {
      units: {
        ada: { ...picked("ada"), undoable: false },
        grace: { ...picked("grace"), undoable: true },
      },
      available: false,
      unavailable: "no agent or server is available",
    },
    status: {
      ...reading.state.status,
      undoable: false,
      available: false,
      unavailable: null,
    },
  });
  assert.ok(Object.isFrozen(state.pick.units.ada), "the element can't write its state");
});

test("a plain data widget the markup binds to nothing is set its written <pre>", async () => {
  const { tag } = bound({ content: "data" });
  const sets = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      set value(next) {
        sets.push(next);
      }
    },
  );
  const element = document.createElement(tag);
  element.innerHTML = "<pre>**Fixed** &lt;now&gt;\n</pre>";
  document.body.append(element);
  await settled();
  assert.deepEqual(sets, ["**Fixed** <now>\n"]);
  element.remove();
});

test("the page shows a delivery only once the drawing its setter announced is in", async () => {
  const { tag, accept, element: make } = bound();
  await accept("p1", { builds: "first" });
  const drawing = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      set value(next) {
        const task = Promise.withResolvers();
        drawing.push(task);
        const complete = task.promise.then(() => {
          this.textContent = revision(next);
        });
        this.dispatchEvent(
          Object.assign(new Event("pending-task", { bubbles: true, composed: true }), {
            complete,
          }),
        );
      }
    },
  );
  const element = make();
  document.body.append(element);
  await settled();
  drawing.shift().resolve();
  const delivered = accept("p2", { builds: "second" });
  await settled();
  assert.equal(document.body.getAttribute("data-lf-data-version"), "p1");
  drawing.shift().resolve();
  await delivered;
  assert.equal(element.textContent, "second");
  assert.equal(document.body.getAttribute("data-lf-data-version"), "p2");
  element.remove();
});

test("a setter that throws is reported and owed again, and the other sets still land", async () => {
  const { tag, accept, element: make } = bound();
  await accept("f1", { builds: "good", words: "plain" });
  const notes = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      set value(next) {
        if (this.failing) throw new Error(`cannot draw ${revision(next)}`);
        this.querySelector("output").value = revision(next);
      }
      set notes(next) {
        notes.push(revision(next));
      }
    },
  );
  const element = make({ source: "builds", notes: "words" });
  element.innerHTML = "<p>Authored words</p><output></output>";
  document.body.append(element);
  await settled();
  element.failing = true;
  const failures = await reported(async () => {
    await accept("f2", { builds: "bad", words: "plain" });
    await settled();
  });
  assert.deepEqual(failures, [[element, "cannot draw bad"]]);
  // The box stands after what the element holds, which is as it was drawn.
  assert.match(element.lastElementChild.textContent, /failed: cannot draw bad/);
  assert.equal(element.querySelector("p").textContent, "Authored words");
  assert.equal(element.querySelector("output").value, "good");
  // The input declared after the one that threw is still followed, and a pass that
  // sets it alone leaves the failure owed and shown.
  await reported(async () => {
    await accept("f3", { builds: "bad", words: "revised" });
    await settled();
  });
  assert.deepEqual(notes, ["plain", "revised"]);
  assert.ok(element.querySelector(".lf-error"));
  // The value that threw is set again by the next pass, changed or not.
  element.failing = false;
  await accept("f4", { builds: "bad", words: "final" });
  assert.equal(element.querySelector("output").value, "bad");
  assert.equal(element.querySelector(".lf-error"), null);
  element.remove();
});

test("the failure box stands in the tree that shows the element, or where the element puts it", async () => {
  const { tag, accept, element: make } = bound();
  await accept("s1", { builds: "bad" });
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        if (this.dataset.shadow === undefined) placesFailure(this, () => true);
        else if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      }
      set value(next) {
        throw new Error(`cannot draw ${revision(next)}`);
      }
    },
  );
  const shadowed = make({ source: "builds", "data-shadow": "" });
  const placing = make();
  await reported(async () => {
    document.body.append(shadowed, placing);
    await settled();
  });
  assert.match(shadowed.shadowRoot.textContent, /failed: cannot draw bad/);
  assert.equal(shadowed.querySelector(".lf-error"), null);
  assert.equal(placing.querySelector(".lf-error"), null, "its own placer took the box");
  shadowed.remove();
  placing.remove();
});

test("an element that says lf-connect has its sets before the event returns", async () => {
  const { tag, accept, element: make } = bound();
  await accept("c1", { builds: "asked" });
  const seen = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        const answered = !this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
        seen.push([answered, revision(this.value), this.state]);
      }
    },
  );
  const element = make();
  document.body.append(element);
  // It reads data only, so the `state` Leaf told it to wait for is an empty one.
  assert.deepEqual(seen, [[true, "asked", {}]]);
  element.remove();
});

test("a drawing an element announces by itself holds its region until it is in", async () => {
  const { tag, accept, element: make } = bound();
  await accept("d1", { builds: "drawn" });
  customElements.define(tag, class extends HTMLElement {});
  const element = make();
  document.body.append(element);
  await settled();
  const pending = () =>
    readApplicationPresentation().pending.filter((region) =>
      region.startsWith(`element:${tag}:`),
    );
  assert.deepEqual(pending(), []);
  const drawing = Promise.withResolvers();
  element.dispatchEvent(
    Object.assign(new Event("pending-task", { bubbles: true, composed: true }), {
      complete: drawing.promise,
    }),
  );
  assert.equal(pending().length, 1, "its own region, and no preparation beside it");
  // A second drawing claims the region again, and the claim keeps the first.
  const later = Promise.withResolvers();
  element.dispatchEvent(
    Object.assign(new Event("pending-task", { bubbles: true, composed: true }), {
      complete: later.promise,
    }),
  );
  later.resolve();
  await settled();
  assert.equal(pending().length, 1, "the earlier drawing is still waited for");
  drawing.resolve();
  await settled();
  assert.deepEqual(pending(), []);
  element.remove();
});

test("an element says its failure with `error`, and `lf-error` on the window tells the user", async () => {
  const { errorsReading, dismissErrors } = await import("/runtime/transport/errors.js");
  const host = document.body.appendChild(document.createElement("section"));
  const part = host
    .attachShadow({ mode: "open" })
    .appendChild(document.createElement("div"));
  const failures = [];
  const report = (event) => failures.push(failureOf(event));
  window.addEventListener("error", report);
  try {
    // The failure is the element's the event began at, and its reason the event's
    // error, or its message where it carries none.
    const reason = new Error("cannot draw this file");
    part.dispatchEvent(
      new ErrorEvent("error", { error: reason, bubbles: true, composed: true }),
    );
    host.dispatchEvent(
      new ErrorEvent("error", { message: "no rows", bubbles: true, composed: true }),
    );
    assert.deepEqual(failures, [
      { element: part, reason },
      { element: host, reason: "no rows" },
    ]);
    dismissErrors();
    window.dispatchEvent(
      new CustomEvent("lf-error", {
        detail: "Wait for the current edit to finish saving",
      }),
    );
    assert.deepEqual(
      errorsReading().map(({ message, subject }) => [message, subject]),
      [["Wait for the current edit to finish saving", null]],
    );
  } finally {
    window.removeEventListener("error", report);
    dismissErrors();
    host.remove();
  }
});

test("a retired connection's pending drawing does not emit lf-layout after reattachment, and removal during set state emits none", async () => {
  const { tag, accept, element: make } = bound({ visual: { prefixes: ["item:"] } });
  await accept("v1", { builds: "first" });
  const pending = [];
  let stateCalls = 0;
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
      }
      set state(_next) {
        stateCalls += 1;
        if (this.detachOnState) this.remove();
      }
      set value(_next) {
        const task = Promise.withResolvers();
        pending.push(task);
        this.dispatchEvent(
          Object.assign(new Event("pending-task", { bubbles: true, composed: true }), {
            complete: task.promise,
          }),
        );
      }
    },
  );
  const element = make();
  const seen = [];
  element.addEventListener("lf-layout", () => {
    seen.push(element.isConnected);
  });
  document.body.append(element);
  try {
    await settled();
    assert.equal(stateCalls, 1);
    assert.equal(pending.length, 1);
    const retired = pending.shift();
    element.remove();
    await settled();
    await accept("v2", { builds: "second" });
    document.body.append(element);
    await settled();
    assert.equal(stateCalls, 2);
    assert.equal(pending.length, 1);
    const beforeResolve = seen.length;
    retired.resolve();
    await settled();
    assert.equal(seen.length, beforeResolve);
    pending.shift().resolve();
    await settled();
    assert.equal(seen.length, beforeResolve + 1);
    element.remove();
    await settled();
    element.detachOnState = true;
    const beforeDetach = seen.length;
    document.body.append(element);
    await settled();
    assert.equal(stateCalls, 3);
    assert.equal(seen.length, beforeDetach);
    assert.ok(seen.every(Boolean));
  } finally {
    element.remove();
  }
});

test("a returning or retained lf-connect element receives fresh data and state synchronously and retries a throwing first state", async () => {
  const { tag, accept, element: make } = bound();
  const hostTag = `lf-plain-host-${++tags}`;
  adoptRegistry({
    [tag]: {
      inputs: { rows: { source: "source", contract: "rows", property: "value" } },
    },
    [hostTag]: {
      inputs: { rows: { source: "source", contract: "rows", property: "value" } },
    },
    $data: { contracts: { rows: { records: { items: "", key: "key" } } } },
  });
  hostDeclaredElements();
  await accept("r1", { builds: "first" });
  const seen = [];
  let stateCalls = 0;
  let failState = true;
  customElements.define(
    tag,
    class extends HTMLElement {
      set state(next) {
        stateCalls += 1;
        if (failState) throw new Error("not ready for state");
        this._state = next;
      }
      get state() {
        return this._state;
      }
      connectedCallback() {
        const answered = !this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
        seen.push([answered, revision(this.value), stateCalls, this.state]);
      }
    },
  );
  customElements.define(
    hostTag,
    class extends HTMLElement {
      set value(_next) {
        if (this.reattachChild) {
          const child = this.reattachChild;
          this.reattachChild = null;
          this.append(child);
        }
      }
    },
  );
  const element = make();
  const parent = document.createElement(hostTag);
  parent.setAttribute("source", "builds");
  try {
    // First connect throws in `state`: error stays and `state` retries on next delivery.
    await reported(async () => {
      document.body.append(element);
      await settled();
    });
    assert.equal(stateCalls, 1);
    assert.ok(element.querySelector(".lf-error"));
    failState = false;
    await accept("r2", { builds: "second" });
    assert.equal(stateCalls, 2);
    assert.equal(element.querySelector(".lf-error"), null);
    assert.deepEqual(element.state, {});

    // Depart, update data while away, then return: fresh data and state land before
    // `lf-connect` returns.
    element.remove();
    await settled();
    await accept("r3", { builds: "third" });
    seen.length = 0;
    document.body.append(element);
    assert.deepEqual(seen, [[true, "third", 3, {}]]);

    // Depart, then reattach from inside a parent's data setter during delivery.
    document.body.append(parent);
    await settled();
    element.remove();
    await settled();
    seen.length = 0;
    parent.reattachChild = element;
    await accept("r4", { builds: "fourth" });
    assert.deepEqual(seen, [[true, "fourth", 4, {}]]);

    // Retained child moved by parent's setter before child's scheduled effect runs:
    // `lf-connect` delivers fresh inputs and `state` synchronously.
    seen.length = 0;
    parent.reattachChild = element;
    await accept("r5", { builds: "fifth" });
    assert.deepEqual(seen, [[true, "fifth", 5, {}]]);
  } finally {
    element.remove();
    parent.remove();
  }
});

test("a re-entrant value setter that retires and reinserts its element does not overwrite the replacement owing pass", async () => {
  const { tag, accept, element: make } = bound();
  await accept("re1", { builds: "first" });
  let failState = true;
  let flushLeave = null;
  let flushReturn = null;
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        if (!this.askOnConnect) return;
        this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
      }
      set state(next) {
        this.stateCalls = (this.stateCalls ?? 0) + 1;
        if (failState) throw new Error("not ready");
        this._state = next;
      }
      get state() {
        return this._state;
      }
      set value(next) {
        this._value = next;
        if (this.reenter) {
          this.reenter = false;
          this.askOnConnect = false;
          this.remove();
          document.body.append(flushLeave);
          document.body.append(this);
          document.body.append(flushReturn);
        }
      }
      get value() {
        return this._value;
      }
    },
  );
  const element = make();
  element.askOnConnect = true;
  flushLeave = make();
  flushLeave.askOnConnect = true;
  flushReturn = make();
  flushReturn.askOnConnect = true;
  try {
    await reported(async () => {
      document.body.append(element);
      await settled();
    });
    assert.equal(element.stateCalls, 1);
    failState = false;
    element.reenter = true;
    await accept("re2", { builds: "second" });
    assert.equal(revision(element.value), "second");
    assert.equal(element.stateCalls, 2);
    assert.equal(element.querySelector(".lf-error"), null);
    assert.equal(document.body.getAttribute("data-lf-data-version"), "re2");
    assert.deepEqual(
      readApplicationPresentation().pending.filter((region) =>
        region.startsWith(`element:${tag}:`),
      ),
      [],
    );
  } finally {
    element.remove();
    flushLeave.remove();
    flushReturn.remove();
  }
});

test("a setter failure on a pass queued in owing is still reported if a parent move supersedes it", async () => {
  const { tag, accept, element: make } = bound();
  const parentTag = `lf-plain-parent-${++tags}`;
  adoptRegistry({
    [tag]: {
      inputs: { rows: { source: "source", contract: "rows", property: "value" } },
    },
    [parentTag]: {
      inputs: { rows: { source: "source", contract: "rows", property: "value" } },
    },
    $data: { contracts: { rows: { records: { items: "", key: "key" } } } },
  });
  hostDeclaredElements();
  await accept("o1", { builds: "first" });
  let failState = true;
  let errorsBeforeMove = -1;
  let errorCount = 0;
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
      }
      set state(next) {
        if (failState) throw new Error("initial state fail");
        this._state = next;
      }
      get state() {
        return this._state;
      }
      set value(next) {
        if (this.failValueOnce) {
          this.failValueOnce = false;
          throw new Error("queued value fail");
        }
        this._value = next;
      }
      get value() {
        return this._value;
      }
    },
  );
  customElements.define(
    parentTag,
    class extends HTMLElement {
      set value(_next) {
        if (this.moveChild) {
          errorsBeforeMove = errorCount;
          const child = this.moveChild;
          this.moveChild = null;
          this.append(child);
        }
      }
    },
  );
  const child = make();
  const parent = document.createElement(parentTag);
  parent.setAttribute("source", "builds");
  const countError = () => {
    errorCount += 1;
  };
  try {
    await reported(async () => {
      document.body.append(child);
      await settled();
    });
    document.body.append(parent);
    await settled();
    failState = false;
    child.failValueOnce = true;
    parent.moveChild = child;
    window.addEventListener("error", countError);
    const failures = await reported(async () => {
      await accept("o2", { builds: "second" });
      await settled();
    });
    assert.equal(errorsBeforeMove, 1, "failure was reported before owing ran");
    assert.deepEqual(failures, [[child, "queued value fail"]]);
    assert.equal(revision(child.value), "second");
    assert.equal(child.querySelector(".lf-error"), null);
  } finally {
    window.removeEventListener("error", countError);
    child.remove();
    parent.remove();
  }
});

test("moving a hosted defineWidget whose inputs failed on connect into its required parent mounts it", async () => {
  const { Html, Schema, UiSchema } = await import("/vendor/effect-ui.js");
  const { defineWidget, widgetProps } = await import("/runtime/effect-widget.js");
  const { tag, accept, element: make } = bound();
  await accept("w1", { builds: "first" });
  const Note = Html.component({
    name: "Note",
    props: Schema.Struct({ ...widgetProps, note: Schema.String }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.span.class("note").children(h.props.note),
  });
  defineWidget(tag, Note, {
    inputs: (host) => {
      if (!host.closest(".ready")) throw new Error("missing host context");
      return { note: "ok" };
    },
  });
  const ready = document.createElement("div");
  ready.className = "ready";
  const element = make();
  try {
    await reported(async () => {
      document.body.append(element, ready);
      await settled();
    });
    assert.equal(element.querySelector(".note"), null);
    assert.ok(element.querySelector(".lf-error"));
    // Same-batch move into `.ready`: `lf-connect` supplies fresh `state` so the
    // widget mounts instead of waiting in `waiting-host`.
    ready.append(element);
    await settled();
    assert.equal(element.querySelector(".lf-error"), null);
    assert.equal(element.querySelector(".note")?.textContent, "ok");
  } finally {
    element.remove();
    ready.remove();
  }
});

test("disconnecting hosted data-bound elements releases their registry nodes", async () => {
  const { tag, accept, element: make } = bound();
  customElements.define(
    tag,
    class extends HTMLElement {
      set value(next) {
        this._value = next;
      }
      get value() {
        return this._value;
      }
    },
  );
  await accept("leak0", { builds: "zero" });
  // Prime one cycle so module-level atoms (`deliveries`, `dataRead`) are already mounted.
  const warmup = make();
  document.body.append(warmup);
  await settled();
  warmup.remove();
  await settled();
  await settled();
  const baseline = documentRuntime.registry.getNodes().size;

  const elements = Array.from({ length: 6 }, () => make());
  try {
    document.body.append(...elements);
    await settled();
    assert.ok(
      documentRuntime.registry.getNodes().size > baseline,
      "mounted elements register reactive draw nodes",
    );
    await accept("leak1", { builds: "one" });
    for (const el of elements) assert.equal(revision(el.value), "one");
  } finally {
    for (const el of elements) el.remove();
  }
  await settled();
  await settled();
  assert.equal(
    documentRuntime.registry.getNodes().size,
    baseline,
    "disconnecting releases every per-element draw and data node",
  );
});

test("re-entrant stateAgain inside a queued state setter still flushes synchronously", async () => {
  const tag = `lf-plain-reentrant-${++tags}`;
  adoptRegistry({
    $layer: { generation: tag },
    [tag]: {
      verbs: { pick: { unit: "widget", record: { kind: "value", attr: "pick" } } },
    },
  });
  const order = [];
  let triggerSecond = null;
  const first = document.createElement(tag);
  first.id = "first";
  const second = document.createElement(tag);
  second.id = "second";
  document.body.append(first, second);
  const { descriptors } = stageWidgetDescriptors(document.body);
  applicationState.identify(1);
  applicationState.captureDocument({
    ...readApplication().document,
    authored: stageAuthoredStates(document.body),
    descriptors,
  });
  hostDeclaredElements();
  customElements.define(
    tag,
    class extends HTMLElement {
      set state(next) {
        this._state = next;
        order.push(this.id);
        if (this.id === "first" && triggerSecond) {
          const ask = triggerSecond;
          triggerSecond = null;
          ask();
        }
      }
      get state() {
        return this._state;
      }
    },
  );
  await settled();
  try {
    const askFirst = stateAgain(first);
    const askSecond = stateAgain(second);
    assert.ok(askFirst && askSecond);
    order.length = 0;
    triggerSecond = askSecond;
    askFirst();
    assert.deepEqual(
      order,
      ["first", "second"],
      "re-entrant stateAgain flushes synchronously within the same batch",
    );
  } finally {
    first.remove();
    second.remove();
  }
});
