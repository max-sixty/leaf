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
import { hostDeclaredElements } from "/runtime/host/element-integration.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState, readApplication } from "/runtime/state/semantic-state.js";
import { stageWidgetDescriptors } from "/runtime/records/widget-descriptors.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import { widgetState } from "/runtime/state/widget-reading.js";
import { failureOf, placesFailure } from "/runtime/lib/failure.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { CONNECT } from "/runtime/lib/widget-events.js";
import { setMounted } from "/runtime/host/mounted.js";
import { acceptData, notifyDataSubscribers } from "/runtime/host/data.js";
import { readApplicationPresentation } from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";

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

// A widget says `lf-connect` as the tree puts it in, so Leaf sets its body as it
// connects, which finds the `<pre>`'s words only where the tree drew them first.
test("a data widget a tree draws is set the <pre> its source wrote", async () => {
  const { Html, Schema, UiSchema } = await import("/vendor/effect-ui.js");
  const { defineWidget, widgetProps } = await import("/runtime/effect-widget.js");
  const { mountTree, sourceChildren } =
    await import("/runtime/readings/authored-tree.js");
  const { tag } = bound({ content: "data" });
  const Body = Html.component({
    name: "Body",
    props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Unknown) }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.output.children(String(h.props.value ?? "")),
  });
  defineWidget(tag, Body, { properties: ["value"] });
  const source = document.implementation.createHTMLDocument("");
  source.body.innerHTML = `<${tag}><pre>**Fixed** &lt;now&gt;\n</pre></${tag}>`;
  const container = document.createElement("div");
  document.body.append(container);
  const tree = mountTree(container, sourceChildren(source.body.childNodes));
  try {
    await settled();
    assert.equal(
      container.querySelector(`${tag} output`)?.textContent,
      "**Fixed** <now>\n",
    );
  } finally {
    tree.close();
    container.remove();
  }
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
  const { errorsAtom, dismissErrors } = await import("/runtime/transport/errors.js");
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
      readAtom(errorsAtom).map(({ message, subject }) => [message, subject]),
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

// Widgets of a fresh tag the page captured, standing in the body with the reading the
// application holds for each, on a page that is ready and has a host to send to. The
// tag's declaration is `{verbs}`, and may bind inputs too.
let captures = 0;
function captureWidgets(tag, declaration, ...elements) {
  const { verbs } = declaration;
  const $states = {
    [tag]: Object.fromEntries(
      Object.entries(verbs).map(([verb, definition]) => [
        verb,
        { writer: "user", definition },
      ]),
    ),
  };
  adoptRegistry({
    $layer: { generation: `capture-${++captures}` },
    [tag]: declaration,
    $states,
  });
  document.body.append(...elements);
  const { document: captured } = readApplication();
  applicationState.identify(1);
  applicationState.captureDocument({
    ...captured,
    authored: stageAuthoredStates(document.body),
    descriptors: stageWidgetDescriptors(document.body).descriptors,
    registry: { ...captured.registry, $states },
  });
  applicationState.setPhase("ready");
  applicationState.setHostAvailable(true);
  hostDeclaredElements();
}
const PICK = {
  verbs: { pick: { unit: "widget", record: { kind: "value", attr: "pick" } } },
};
const connectEvent = () =>
  new Event(CONNECT, { bubbles: true, composed: true, cancelable: true });

// An Effect UI widget of `tag` whose view shows `show(props)`. It counts its views and
// records what each set of props it is given shows, since its `subscriptions` read
// each set. `fields` are the props it takes besides `state`.
async function shownWidget(tag, fields, show, options = {}) {
  const { Html, Schema, UiSchema } = await import("/vendor/effect-ui.js");
  const { defineWidget, widgetProps } = await import("/runtime/effect-widget.js");
  const seen = { views: 0, given: /** @type {string[]} */ ([]) };
  const Shown = Html.component({
    name: "Shown",
    props: Schema.Struct({
      ...widgetProps,
      ...Object.fromEntries(
        fields.map((name) => [name, Schema.optional(Schema.Unknown)]),
      ),
    }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => {
      seen.views++;
      return h.output.children(show(h.props));
    },
    subscriptions: ({ props }) => {
      seen.given.push(show(props));
      return [];
    },
  });
  defineWidget(tag, Shown, options);
  return seen;
}
// What a widget's `state` says its `pick` is.
const picked = (props) => String(props.state?.pick?.value ?? "none");
// The application's reading again, with the authored states the body now holds.
const recapture = () =>
  applicationState.captureDocument({
    ...readApplication().document,
    authored: stageAuthoredStates(document.body),
  });
// The `pending-task`s `element` dispatches on itself from now on.
const pendingTasks = (element) => {
  const counted = { count: 0 };
  element.addEventListener("pending-task", (event) => {
    if (event.composedPath()[0] === element) counted.count++;
  });
  return counted;
};

// A widget's inputs and its `state` are both read from the application's reading, so a
// publication can move both, and the widget draws the two together, once.
test("a publication that moves a widget's inputs and its state draws it once", async () => {
  const tag = `lf-both-${++tags}`;
  const element = document.createElement(tag);
  element.id = `both-${tags}`;
  element.setAttribute("pick", "a");
  captureWidgets(tag, PICK, element);
  // What the page's markup says the widget picked, as the inputs read it.
  const authoredPick = applicationState.select(
    (root) => root.document.authored.get(element.id)?.state?.pick?.value ?? null,
  );
  const seen = await shownWidget(
    tag,
    ["authored"],
    (props) => `${String(props.authored)}/${picked(props)}`,
    { inputs: (_host, { get }) => ({ authored: get(authoredPick.atom) }) },
  );
  try {
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "a/a");
    const views = seen.views;
    seen.given.length = 0;
    const pending = pendingTasks(element);
    element.setAttribute("pick", "b");
    recapture();
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "b/b");
    assert.equal(seen.views - views, 1);
    // One set of props, holding both, and one task its draw announces.
    assert.deepEqual(seen.given, ["b/b"]);
    assert.equal(pending.count, 1);
  } finally {
    element.remove();
  }
});

// A widget bound to `producer`'s rows that records a pick.
function boundWidget(producer) {
  const tag = `lf-bound-${++tags}`;
  const element = document.createElement(tag);
  element.id = `bound-${tags}`;
  element.setAttribute("pick", "a");
  element.setAttribute("for", producer.id);
  const declaration = {
    ...PICK,
    inputs: { rows: { reference: "for", contract: "rows", property: "rows" } },
  };
  return { tag, element, declaration };
}
const rowsAndPick = (props) => `${String(props.rows)}/${picked(props)}`;

test("a publication that moves a widget's bound property and its state draws it once", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const producer = rowsProducer("r1");
  const { tag, element, declaration } = boundWidget(producer);
  captureWidgets(tag, declaration, element);
  const seen = await shownWidget(tag, ["rows"], rowsAndPick, { properties: ["rows"] });
  try {
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "r1/a");
    const views = seen.views;
    seen.given.length = 0;
    const pending = pendingTasks(element);
    Atom.batch(() => {
      producer.rows = "r2";
      producer.dispatchEvent(new Event("change"));
      element.setAttribute("pick", "b");
      recapture();
    });
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "r2/b");
    assert.equal(seen.views - views, 1);
    assert.deepEqual(seen.given, ["r2/b"]);
    assert.equal(pending.count, 1);
  } finally {
    element.remove();
    producer.remove();
  }
});

// The widget stands before its producer, so its pass reads the producer's old value,
// and the producer's own pass then moves the value. The widget draws the value the
// publication ends with, once.
test("a widget whose bound input reads a value its producer's pass moves draws once", async () => {
  const producerTag = `lf-plain-picker-${++tags}`;
  const producer = document.createElement(producerTag);
  producer.id = `picker-${tags}`;
  producer.setAttribute("pick", "v1");
  const { tag, element, declaration } = boundWidget(producer);
  adoptRegistry({
    [producerTag]: {
      verbs: {
        pick: {
          unit: "widget",
          record: { kind: "value", attr: "pick", property: "pick" },
        },
      },
      outputs: { pick: { contract: "rows" } },
    },
  });
  declaration.inputs = {
    rows: { reference: "for", contract: "rows", property: "rows" },
  };
  captureWidgets(tag, declaration, element, producer);
  customElements.define(producerTag, class extends HTMLElement {});
  const seen = await shownWidget(tag, ["rows"], rowsAndPick, { properties: ["rows"] });
  try {
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "v1/a");
    seen.given.length = 0;
    const pending = pendingTasks(element);
    element.setAttribute("pick", "b");
    producer.setAttribute("pick", "v2");
    recapture();
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "v2/b");
    assert.deepEqual(seen.given, ["v2/b"]);
    assert.equal(pending.count, 1);
  } finally {
    element.remove();
    producer.remove();
  }
});

// A sibling's `state` setter moves what the widget's inputs read, in the publication
// that moves the widget's own `state`.
test("a widget whose inputs a sibling's pass moves draws once", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const note = Atom.make("n1");
  const tag = `lf-noted-${++tags}`;
  const element = document.createElement(tag);
  element.id = `noted-${tags}`;
  element.setAttribute("pick", "a");
  const siblingTag = `lf-plain-noter-${tags}`;
  const sibling = document.createElement(siblingTag);
  sibling.id = `noter-${tags}`;
  sibling.setAttribute("pick", "a");
  adoptRegistry({ [siblingTag]: PICK });
  captureWidgets(tag, PICK, element, sibling);
  customElements.define(
    siblingTag,
    class extends HTMLElement {
      set state(next) {
        if (next.pick.value === "b") documentRuntime.registry.set(note, "n2");
      }
    },
  );
  const seen = await shownWidget(
    tag,
    ["note"],
    (props) => `${String(props.note)}/${picked(props)}`,
    { inputs: (_host, { get }) => ({ note: get(note) }) },
  );
  try {
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "n1/a");
    seen.given.length = 0;
    const pending = pendingTasks(element);
    element.setAttribute("pick", "b");
    sibling.setAttribute("pick", "b");
    recapture();
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "n2/b");
    assert.deepEqual(seen.given, ["n2/b"]);
    assert.equal(pending.count, 1);
  } finally {
    element.remove();
    sibling.remove();
  }
});

test("a widget whose bound input fails as its state moves shows the failure", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const producer = rowsProducer("r1");
  let failing = false;
  Object.defineProperty(producer, "rows", {
    get: () => {
      if (failing) throw new Error("rows unreadable");
      return "r1";
    },
  });
  const { tag, element, declaration } = boundWidget(producer);
  captureWidgets(tag, declaration, element);
  await shownWidget(tag, ["rows"], rowsAndPick, { properties: ["rows"] });
  try {
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "r1/a");
    const failures = await reported(async () => {
      Atom.batch(() => {
        failing = true;
        producer.dispatchEvent(new Event("change"));
        element.setAttribute("pick", "b");
        recapture();
      });
      await settled();
      await settled();
    });
    assert.deepEqual(failures, [[element, "rows unreadable"]]);
    assert.equal(element.querySelector("output")?.textContent, "r1/b");
    assert.ok(element.querySelector(".lf-error"), "the failure box stands");
  } finally {
    element.remove();
    producer.remove();
  }
});

test("a visual widget says its layout again once a later state has drawn", async () => {
  const tag = `lf-visual-${++tags}`;
  const element = document.createElement(tag);
  element.id = `visual-${tags}`;
  element.setAttribute("pick", "a");
  captureWidgets(tag, { ...PICK, visual: { prefixes: ["item:"] } }, element);
  await shownWidget(tag, [], picked);
  /** @type {(string | undefined)[]} */
  const layouts = [];
  element.addEventListener("lf-layout", () =>
    layouts.push(element.querySelector("output")?.textContent),
  );
  try {
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "a");
    layouts.length = 0;
    element.setAttribute("pick", "b");
    recapture();
    await settled();
    assert.equal(layouts.at(-1), "b", "the last layout said is of the drawn state");
  } finally {
    element.remove();
  }
});

// Its tag declares nothing as it connects, so it mounts with no state, and Leaf drives
// it from the pass that first sets its state.
test("a widget Leaf starts driving once it has mounted is announced as mounted once its state has drawn", async () => {
  const tag = `lf-early-${++tags}`;
  const element = document.createElement(tag);
  element.id = `early-${tags}`;
  element.setAttribute("pick", "a");
  await shownWidget(tag, [], picked);
  /** @type {(string | undefined)[]} */
  const mounts = [];
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({
        invalidateDom: () => mounts.push(element.querySelector("output")?.textContent),
      })
    ),
  );
  try {
    document.body.append(element);
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "none");
    captureWidgets(tag, PICK, element);
    await settled();
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "a");
    assert.deepEqual(mounts, ["a"]);
  } finally {
    element.remove();
    setMounted(/** @type {any} */ (null));
  }
});

// A document-wide stage paints on the pass after a publication, by which time the
// publication's sets have drawn, so it reads the widget's nodes as the publication
// left them (state/semantic-state.js).
test("a document stage that paints after a publication reads the widget as drawn", async () => {
  const { regionPresenter } = await import("/runtime/state/semantic-state.js");
  const tag = `lf-staged-${++tags}`;
  const element = document.createElement(tag);
  element.id = `staged-${tags}`;
  element.setAttribute("pick", "a");
  captureWidgets(tag, PICK, element);
  await shownWidget(tag, [], picked);
  const authoredPick = applicationState.select(
    (root) => root.document.authored.get(element.id)?.state?.pick?.value ?? null,
  );
  let watching = true;
  /** @type {(string | undefined)[]} */
  const painted = [];
  regionPresenter({
    region: "thread",
    reading: (get) => (watching ? { pick: get(authoredPick.atom) } : null),
    paint: () => void painted.push(element.querySelector("output")?.textContent),
  });
  try {
    await settled();
    assert.equal(element.querySelector("output")?.textContent, "a");
    painted.length = 0;
    element.setAttribute("pick", "b");
    recapture();
    await settled();
    assert.deepEqual(painted, ["b"]);
  } finally {
    watching = false;
    element.remove();
  }
});

// A page search moves what every widget that reads it is given, so they are given it
// in rendered order, whichever subscribed first.
test("widgets that read the page search are given a new search in rendered order", async () => {
  const { PageSearch, publishPageSearch, EMPTY_PAGE_SEARCH } =
    await import("/runtime/state/page-search.js");
  const tag = `lf-searching-${++tags}`;
  const seen = await shownWidget(
    tag,
    ["who", "query"],
    (props) => `${String(props.who)}:${String(props.query)}`,
    {
      inputs: (/** @type {Element} */ host, { get }) => ({
        who: host.id,
        query: get(PageSearch.atom).query,
      }),
    },
  );
  const first = document.createElement(tag);
  first.id = "first";
  const second = document.createElement(tag);
  second.id = "second";
  try {
    // The second stands first, so its reading subscribes first.
    document.body.append(second);
    await settled();
    second.before(first);
    await settled();
    seen.given.length = 0;
    publishPageSearch({ ...EMPTY_PAGE_SEARCH, open: true, query: "words" });
    // Each draws what it is given in the flush the publication queues.
    await Promise.resolve();
    assert.deepEqual(seen.given, ["first:words", "second:words"]);
  } finally {
    publishPageSearch(EMPTY_PAGE_SEARCH);
    first.remove();
    second.remove();
  }
});

// The child is hosted first, as its class is defined first, so its draw subscribes
// first. Both wait for a reading that holds their verbs, and once it comes the parent
// is set its state first.
test("widgets waiting for their verbs are set their state in rendered order", async () => {
  const parentTag = `lf-plain-outer-${++tags}`;
  const childTag = `lf-plain-inner-${tags}`;
  const parent = document.createElement(parentTag);
  parent.id = `outer-${tags}`;
  const child = document.createElement(childTag);
  child.id = `inner-${tags}`;
  for (const element of [parent, child]) element.setAttribute("pick", "a");
  parent.append(child);
  const $states = Object.fromEntries(
    [parentTag, childTag].map((tag) => [
      tag,
      { pick: { writer: "user", definition: PICK.verbs.pick } },
    ]),
  );
  adoptRegistry({
    $layer: { generation: `capture-${++captures}` },
    [parentTag]: PICK,
    [childTag]: PICK,
    $states,
  });
  document.body.append(parent);
  // Captured with no authored states, the reading holds neither widget's verbs.
  const { document: captured } = readApplication();
  applicationState.identify(1);
  applicationState.captureDocument({
    ...captured,
    authored: new Map(),
    descriptors: stageWidgetDescriptors(document.body).descriptors,
    registry: { ...captured.registry, $states },
  });
  applicationState.setPhase("ready");
  applicationState.setHostAvailable(true);
  hostDeclaredElements();
  /** @type {string[]} */
  const order = [];
  const define = (tag, name) =>
    customElements.define(
      tag,
      class extends HTMLElement {
        set state(_next) {
          order.push(name);
        }
      },
    );
  try {
    define(childTag, "child");
    await settled();
    define(parentTag, "parent");
    await settled();
    assert.deepEqual(order, []);
    recapture();
    assert.deepEqual(order, ["parent", "child"]);
  } finally {
    parent.remove();
  }
});

test("a setter that moves what another of its element's inputs reads leaves that input set to the new value", async () => {
  const producerTag = `lf-plain-producer-${++tags}`;
  const tag = `lf-plain-${tags}`;
  adoptRegistry({
    [producerTag]: { outputs: { rows: { contract: "rows" } } },
    [tag]: {
      inputs: {
        first: { reference: "first", contract: "rows", property: "first" },
        second: { reference: "second", contract: "rows", property: "second" },
      },
    },
  });
  hostDeclaredElements();
  customElements.define(producerTag, class extends HTMLElement {});
  const producer = document.createElement(producerTag);
  producer.id = `producer-${tags}`;
  producer.rows = "old";
  document.body.append(producer);
  const seconds = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(connectEvent());
      }
      // Its answer to the old value is to have the producer hold a new one.
      set first(value) {
        if (value !== "old") return;
        producer.rows = "new";
        producer.dispatchEvent(new Event("change"));
      }
      set second(value) {
        seconds.push(value);
      }
    },
  );
  const element = document.createElement(tag);
  element.setAttribute("first", producer.id);
  element.setAttribute("second", producer.id);
  try {
    document.body.append(element);
    await settled();
    assert.deepEqual(seconds, ["new"], "the second input is set only the new value");
  } finally {
    element.remove();
    producer.remove();
  }
});

test("a reading a widget's state setter moves on its first pass is the one its recorded property ends at", async () => {
  const tag = `lf-plain-pick-${++tags}`;
  const element = document.createElement(tag);
  element.id = `pick-${tags}`;
  element.setAttribute("pick", "a");
  const verb = {
    unit: "widget",
    record: { kind: "value", attr: "pick", property: "pick" },
  };
  captureWidgets(tag, { verbs: { pick: verb } }, element);
  customElements.define(
    tag,
    class extends HTMLElement {
      // Its answer to its first state moves the reading, as a gesture it sent from the
      // setter would.
      set state(next) {
        this._state = next;
        if (next.pick.value !== "a") return;
        element.setAttribute("pick", "b");
        applicationState.captureDocument({
          ...readApplication().document,
          authored: stageAuthoredStates(document.body),
        });
      }
      get state() {
        return this._state;
      }
    },
  );
  try {
    await settled();
    assert.equal(element.state.pick.value, "b");
    assert.equal(element.pick, "b", "the recorded property holds the reading's value");
  } finally {
    element.remove();
  }
});

test("an explicit lf-connect after a widget's id changed tells it its verbs are unavailable", async () => {
  const tag = `lf-plain-renamed-${++tags}`;
  const element = document.createElement(tag);
  element.id = `renamed-${tags}`;
  element.setAttribute("pick", "apples");
  captureWidgets(tag, PICK, element);
  customElements.define(
    tag,
    class extends HTMLElement {
      set state(next) {
        this._state = next;
      }
      get state() {
        return this._state;
      }
    },
  );
  try {
    await settled();
    assert.equal(element.state.pick.available, true);
    element.id = `renamed-elsewhere-${tags}`;
    element.dispatchEvent(connectEvent());
    assert.equal(element.state.pick.available, false);
  } finally {
    element.remove();
  }
});

test("a widget a parent's set renames and reconnects keeps the state its reconnection set", async () => {
  const tag = `lf-plain-nested-${++tags}`;
  const parent = document.createElement(tag);
  parent.id = `parent-${tags}`;
  const child = parent.appendChild(document.createElement(tag));
  child.id = `child-${tags}`;
  for (const element of [parent, child]) element.setAttribute("pick", "a");
  captureWidgets(tag, PICK, parent);
  const renamed = `renamed-${tags}`;
  customElements.define(
    tag,
    class extends HTMLElement {
      // The parent's draw of the new reading renames its child, which says `lf-connect`
      // again, while the child's own pass for that reading is still owed.
      set state(next) {
        this._state = next;
        if (this !== parent || next.pick.value !== "b" || child.id === renamed) return;
        child.id = renamed;
        child.dispatchEvent(connectEvent());
      }
      get state() {
        return this._state;
      }
    },
  );
  try {
    await settled();
    for (const element of [parent, child]) element.setAttribute("pick", "b");
    applicationState.captureDocument({
      ...readApplication().document,
      authored: stageAuthoredStates(document.body),
    });
    await settled();
    assert.equal(
      child.state.pick.available,
      false,
      "the renamed child stays unavailable",
    );
  } finally {
    parent.remove();
  }
});

test("an input setter that renames its widget and reconnects it leaves the state the reconnection set", async () => {
  const producerTag = `lf-plain-producer-${++tags}`;
  const tag = `lf-plain-input-renamed-${tags}`;
  adoptRegistry({ [producerTag]: { outputs: { rows: { contract: "rows" } } } });
  customElements.define(producerTag, class extends HTMLElement {});
  const producer = document.createElement(producerTag);
  producer.id = `producer-${tags}`;
  producer.rows = "rows";
  const element = document.createElement(tag);
  element.id = `input-named-${tags}`;
  element.setAttribute("pick", "a");
  element.setAttribute("for", producer.id);
  captureWidgets(
    tag,
    {
      ...PICK,
      inputs: { rows: { reference: "for", contract: "rows", property: "rows" } },
    },
    producer,
    element,
  );
  const renamed = `input-renamed-${tags}`;
  customElements.define(
    tag,
    class extends HTMLElement {
      // Its answer to its first rows is to stand under another id and say so.
      set rows(_value) {
        if (this.id === renamed) return;
        this.id = renamed;
        this.dispatchEvent(connectEvent());
      }
      set state(next) {
        this._state = next;
      }
      get state() {
        return this._state;
      }
    },
  );
  try {
    await settled();
    assert.equal(element.state.pick.available, false);
  } finally {
    element.remove();
    producer.remove();
  }
});

test("a widget whose state setter has it leave is set nothing more once Leaf sees it go", async () => {
  const tag = `lf-plain-leaving-${++tags}`;
  const element = document.createElement(tag);
  element.id = `leaving-${tags}`;
  const sibling = document.createElement(tag);
  sibling.id = `staying-${tags}`;
  for (const widget of [element, sibling]) widget.setAttribute("pick", "a");
  const verb = {
    unit: "widget",
    record: { kind: "value", attr: "pick", property: "pick" },
  };
  captureWidgets(tag, { verbs: { pick: verb } }, element, sibling);
  const picks = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      // The widget leaves, and a sibling's `lf-connect` has Leaf read the page's
      // mutations, so Leaf sees it go before the setter returns.
      set state(_next) {
        if (this !== element || !this.isConnected) return;
        this.remove();
        sibling.dispatchEvent(connectEvent());
      }
      set pick(value) {
        if (this === element) picks.push({ value, connected: this.isConnected });
      }
    },
  );
  try {
    await settled();
    assert.deepEqual(
      picks,
      [],
      "the recorded property is not set on the element that left",
    );
  } finally {
    element.remove();
    sibling.remove();
  }
});

test("an input whose producer's getter has the widget leave is set when the widget returns, not while it is away", async () => {
  const producerTag = `lf-plain-producer-${++tags}`;
  const tag = `lf-plain-${tags}`;
  adoptRegistry({
    [producerTag]: { outputs: { rows: { contract: "rows" } } },
    [tag]: {
      inputs: {
        first: { reference: "first", contract: "rows", property: "first" },
        second: { reference: "second", contract: "rows", property: "second" },
      },
    },
  });
  hostDeclaredElements();
  customElements.define(
    producerTag,
    class extends HTMLElement {
      get rows() {
        this.onRead?.();
        return this.held;
      }
      set rows(value) {
        this.held = value;
      }
    },
  );
  const [first, second] = ["first", "second"].map((name) => {
    const producer = document.createElement(producerTag);
    producer.id = `${name}-producer-${tags}`;
    return producer;
  });
  first.rows = "old";
  second.rows = "initial";
  document.body.append(first, second);
  const seconds = [];
  let element = null;
  let sibling = null;
  let moved = false;
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(connectEvent());
      }
      // Its answer to the first rows is to have the second producer hold new ones,
      // which that producer hands over only after having the widget leave, where a
      // sibling's `lf-connect` has Leaf see it go.
      set first(value) {
        if (this !== element || value !== "old" || moved) return;
        moved = true;
        second.rows = "second";
        second.onRead = () => {
          second.onRead = null;
          element.remove();
          sibling.dispatchEvent(connectEvent());
        };
        second.dispatchEvent(new Event("change"));
      }
      set second(value) {
        if (this === element) seconds.push({ value, connected: this.isConnected });
      }
    },
  );
  sibling = document.createElement(tag);
  element = document.createElement(tag);
  element.setAttribute("first", first.id);
  element.setAttribute("second", second.id);
  try {
    document.body.append(sibling, element);
    await settled();
    assert.deepEqual(seconds, []);
    document.body.append(element);
    await settled();
    assert.deepEqual(seconds, [{ value: "second", connected: true }]);
  } finally {
    element.remove();
    sibling.remove();
    first.remove();
    second.remove();
  }
});

test("a widget whose recorded property's getter has it leave is not set that property once Leaf sees it go", async () => {
  const tag = `lf-plain-leaving-getter-${++tags}`;
  const element = document.createElement(tag);
  element.id = `leaving-getter-${tags}`;
  const sibling = document.createElement(tag);
  sibling.id = `staying-getter-${tags}`;
  for (const widget of [element, sibling]) widget.setAttribute("pick", "a");
  const verb = {
    unit: "widget",
    record: { kind: "value", attr: "pick", property: "pick" },
  };
  captureWidgets(tag, { verbs: { pick: verb } }, element, sibling);
  const picks = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      // Reading the property has the widget leave, and a sibling's `lf-connect` has
      // Leaf see it go before the getter returns.
      get pick() {
        if (this === element && this.isConnected) {
          this.remove();
          sibling.dispatchEvent(connectEvent());
        }
        return this.held;
      }
      set pick(value) {
        this.held = value;
        if (this === element) picks.push({ value, connected: this.isConnected });
      }
    },
  );
  try {
    await settled();
    assert.deepEqual(
      picks,
      [],
      "the recorded property is not set on the element that left",
    );
  } finally {
    element.remove();
    sibling.remove();
  }
});

test("a widget whose first state setter moves it, and so reconnects it, is announced as mounted once", async () => {
  const tag = `lf-plain-moved-${++tags}`;
  const element = document.createElement(tag);
  element.id = `moved-${tags}`;
  element.setAttribute("pick", "a");
  const from = document.createElement("div");
  const to = document.createElement("div");
  from.append(element);
  captureWidgets(tag, PICK, from, to);
  let mounts = 0;
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({ invalidateDom: () => void (mounts += 1) })
    ),
  );
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(connectEvent());
      }
      // Its first state moves it to the other container, where it says `lf-connect`
      // again as it connects there.
      set state(_next) {
        if (this.parentElement === from) to.append(this);
      }
    },
  );
  try {
    await settled();
    await settled();
    assert.equal(element.parentElement, to);
    assert.equal(mounts, 1);
  } finally {
    element.remove();
    from.remove();
    to.remove();
    setMounted(/** @type {any} */ (null));
  }
});

test("a producer's getter that has the widget leave and then throws reports its failure", async () => {
  const producerTag = `lf-plain-producer-${++tags}`;
  const tag = `lf-plain-${tags}`;
  adoptRegistry({
    [producerTag]: { outputs: { rows: { contract: "rows" } } },
    [tag]: {
      inputs: {
        first: { reference: "first", contract: "rows", property: "first" },
        second: { reference: "second", contract: "rows", property: "second" },
      },
    },
  });
  hostDeclaredElements();
  customElements.define(
    producerTag,
    class extends HTMLElement {
      get rows() {
        this.onRead?.();
        return this.held;
      }
      set rows(value) {
        this.held = value;
      }
    },
  );
  const [first, second] = ["first", "second"].map((name) => {
    const producer = document.createElement(producerTag);
    producer.id = `${name}-producer-${tags}`;
    return producer;
  });
  first.rows = "old";
  second.rows = "initial";
  document.body.append(first, second);
  let element = null;
  let sibling = null;
  let moved = false;
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(connectEvent());
      }
      // Its answer to the first rows is to have the second producer hold new ones,
      // which that producer fails to hand over once it has had the widget leave, where
      // a sibling's `lf-connect` has Leaf see it go.
      set first(value) {
        if (this !== element || value !== "old" || moved) return;
        moved = true;
        second.rows = "second";
        second.onRead = () => {
          second.onRead = null;
          element.remove();
          sibling.dispatchEvent(connectEvent());
          throw new Error("cannot hand over rows");
        };
        second.dispatchEvent(new Event("change"));
      }
    },
  );
  sibling = document.createElement(tag);
  element = document.createElement(tag);
  element.setAttribute("first", first.id);
  element.setAttribute("second", second.id);
  try {
    const failures = await reported(async () => {
      document.body.append(sibling, element);
      await settled();
    });
    assert.deepEqual(failures, [[element, "cannot hand over rows"]]);
  } finally {
    element.remove();
    sibling.remove();
    first.remove();
    second.remove();
  }
});

// A producer of `rows`, which it holds in a plain property, standing in the body.
function rowsProducer(rows) {
  const tag = `lf-plain-producer-${++tags}`;
  adoptRegistry({ [tag]: { outputs: { rows: { contract: "rows" } } } });
  customElements.define(tag, class extends HTMLElement {});
  const producer = document.createElement(tag);
  producer.id = `producer-${tags}`;
  producer.rows = rows;
  document.body.append(producer);
  return producer;
}

test("a layout listener that reconnects a visual widget after a failed set leaves no failure box once the reconnection draws", async () => {
  const producer = rowsProducer("rows");
  const tag = `lf-plain-visual-${tags}`;
  adoptRegistry({
    [tag]: {
      visual: { prefixes: ["item:"] },
      inputs: { rows: { reference: "for", contract: "rows", property: "rows" } },
    },
  });
  hostDeclaredElements();
  let refuse = true;
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(connectEvent());
      }
      set rows(_value) {
        if (refuse) throw new Error("not yet");
        this.textContent = "OK";
      }
    },
  );
  const element = document.createElement(tag);
  element.setAttribute("for", producer.id);
  // The first layout Leaf says, after the failed set, has the widget ready and connect
  // again.
  element.addEventListener("lf-layout", () => {
    if (!refuse) return;
    refuse = false;
    element.dispatchEvent(connectEvent());
  });
  try {
    const failures = await reported(async () => {
      document.body.append(element);
      await settled();
      await settled();
    });
    assert.deepEqual(failures, [[element, "not yet"]]);
    assert.equal(refuse, false, "the listener reconnected the widget");
    assert.equal(element.textContent, "OK");
    assert.equal(element.querySelector(".lf-error"), null);
  } finally {
    element.remove();
    producer.remove();
  }
});

test("a failed pass that a later pass in the same stack replaces leaves no failure box", async () => {
  const producer = rowsProducer("old");
  const tag = `lf-plain-replaced-${tags}`;
  adoptRegistry({
    [tag]: {
      inputs: { rows: { reference: "for", contract: "rows", property: "rows" } },
    },
  });
  hostDeclaredElements();
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(connectEvent());
      }
      // It refuses the old rows, having had the producer hold new ones, which the
      // next pass sets.
      set rows(value) {
        if (value === "old") {
          producer.rows = "new";
          producer.dispatchEvent(new Event("change"));
          throw new Error("old rows");
        }
        this.textContent = value;
      }
    },
  );
  const element = document.createElement(tag);
  element.setAttribute("for", producer.id);
  try {
    const failures = await reported(async () => {
      document.body.append(element);
      await settled();
      await settled();
    });
    assert.deepEqual(failures, [[element, "old rows"]]);
    assert.equal(element.textContent, "new");
    assert.equal(element.querySelector(".lf-error"), null);
  } finally {
    element.remove();
    producer.remove();
  }
});

// The reconnection's delivery sets the new rows inside the throwing setter, so the
// failed delivery no longer owns the element and leaves what that delivery recorded.
test("a setter that moves its producer, reconnects and then throws is set the new value once", async () => {
  const producer = rowsProducer("old");
  const tag = `lf-plain-throws-${tags}`;
  adoptRegistry({
    [tag]: {
      inputs: { rows: { reference: "for", contract: "rows", property: "rows" } },
    },
  });
  hostDeclaredElements();
  const values = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(connectEvent());
      }
      set rows(value) {
        values.push(value);
        if (value !== "old") return;
        producer.rows = "new";
        producer.dispatchEvent(new Event("change"));
        this.dispatchEvent(connectEvent());
        throw new Error("rows refused");
      }
    },
  );
  const element = document.createElement(tag);
  element.setAttribute("for", producer.id);
  try {
    await reported(async () => {
      document.body.append(element);
      await settled();
    });
    assert.deepEqual(values, ["old", "new"]);
  } finally {
    element.remove();
    producer.remove();
  }
});

// Each widget Leaf drives says the page changed as it mounts (`widgetMounted`), and a
// widget naming itself reads the page. With the page presented once per mount, each
// widget would read its inputs again for every widget that mounts after it.
test("a page of widgets naming themselves reads each one's inputs as often however many of them mount", async () => {
  const { Html, Schema, UiSchema } = await import("/vendor/effect-ui.js");
  const { defineWidget, widgetProps } = await import("/runtime/effect-widget.js");
  const { nameOf } = await import("/runtime/widget-api.js");
  const { presentDocument } = await import("/runtime/state/semantic-state.js");
  const Named = Html.component({
    name: "Named",
    props: Schema.Struct({ ...widgetProps, named: Schema.String }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.output.children(h.props.named),
  });
  // Mounts `count` such widgets and answers how many times their inputs were read.
  const mounting = async (count) => {
    const tag = `lf-named-${++tags}`;
    const elements = Array.from({ length: count }, (_, at) => {
      const element = document.createElement(tag);
      element.id = `named-${tags}-${at}`;
      element.setAttribute("label", `Widget ${at}`);
      element.setAttribute("pick", "a");
      return element;
    });
    captureWidgets(tag, PICK, ...elements);
    let reads = 0;
    defineWidget(tag, Named, {
      inputs: (element, { get }) => {
        reads++;
        return { named: nameOf(get, element) };
      },
    });
    try {
      await settled();
      assert.equal(
        elements.at(-1)?.querySelector("output")?.textContent,
        `Widget ${count - 1}`,
      );
      return reads;
    } finally {
      for (const element of elements) element.remove();
    }
  };
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({ invalidateDom: presentDocument })
    ),
  );
  try {
    const few = await mounting(4);
    const many = await mounting(32);
    assert.equal(many / 32, few / 4, `${few} reads for 4 widgets, ${many} for 32`);
  } finally {
    setMounted(/** @type {any} */ (null));
  }
});

// A test presenter, counting the claims it reads and the paints it makes, until `end`.
async function countingPresenter(region) {
  const { regionPresenter } = await import("/runtime/state/semantic-state.js");
  const counts = { claims: 0, paints: 0 };
  let active = true;
  const presenter = regionPresenter({
    region,
    reading: () => {
      if (!active) return null;
      counts.claims++;
      return {};
    },
    paint: () => void counts.paints++,
  });
  const end = () => {
    active = false;
    presenter.disconnect();
  };
  return { counts, end };
}

test("whoever waits for the page to be presented after a widget mounts waits for the mount's presentation", async () => {
  const { presentDocument, whenDocumentPresented } =
    await import("/runtime/state/semantic-state.js");
  const { widgetMounted } = await import("/runtime/host/widget-controller.js");
  const { counts, end } = await countingPresenter(`test:mounted-${++tags}`);
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({ invalidateDom: presentDocument })
    ),
  );
  try {
    await whenDocumentPresented();
    const before = counts.paints;
    widgetMounted();
    await whenDocumentPresented();
    assert.equal(counts.paints, before + 1);
  } finally {
    end();
    setMounted(/** @type {any} */ (null));
  }
});

// A widget's drawing that settles in a later task completes its render region, and its
// mount's presentation is owed from the same moment, so no reading between the two sees
// the page presented.
test("a widget whose drawing settles in a later task never leaves the page reading presented before its mount's presentation", async () => {
  const { applicationPresented, presentDocument, watchPresentation } =
    await import("/runtime/state/semantic-state.js");
  const { counts, end } = await countingPresenter(`test:late-drawing-${++tags}`);
  const tag = `lf-plain-late-${tags}`;
  const element = document.createElement(tag);
  element.id = `late-${tags}`;
  element.setAttribute("pick", "a");
  captureWidgets(tag, PICK, element);
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({ invalidateDom: presentDocument })
    ),
  );
  const drawn = Promise.withResolvers();
  // Each reading of the page's presentation once the drawing has settled, with how many
  // times the page had claimed the presenter by then.
  const seen = [];
  let claimsAtSettle = null;
  const stop = watchPresentation(() => {
    if (claimsAtSettle !== null)
      seen.push({ presented: applicationPresented(), claims: counts.claims });
  });
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(connectEvent());
      }
      set state(_next) {
        if (this.announced) return;
        this.announced = true;
        const complete = new Promise((resolve) =>
          setTimeout(() => {
            claimsAtSettle = counts.claims;
            resolve(undefined);
            drawn.resolve(undefined);
          }),
        );
        this.dispatchEvent(
          Object.assign(new Event("pending-task", { bubbles: true, composed: true }), {
            complete,
          }),
        );
      }
    },
  );
  try {
    await drawn.promise;
    await settled();
    await settled();
    assert.ok(
      seen.every(({ presented, claims }) => !presented || claims > claimsAtSettle),
      JSON.stringify({ claimsAtSettle, seen }),
    );
    assert.ok(counts.claims > claimsAtSettle, "the mount presents the page");
    assert.ok(seen.at(-1)?.presented, "the page reads presented once that is painted");
  } finally {
    stop();
    end();
    element.remove();
    setMounted(/** @type {any} */ (null));
  }
});
