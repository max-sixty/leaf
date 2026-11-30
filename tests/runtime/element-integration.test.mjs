/* A custom element that is no `LeafElement` is given its state and data from outside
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
import { widgetState } from "/runtime/host/widget-state.js";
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
    // Advance data while away, reattach on a fresh connection, then resolve both the
    // retired draw and the live draw: only the live connection's draw may emit lf-layout.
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
    // Detaching inside `set state` on return must not emit a synchronous `lf-layout`.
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

test("a same-batch move during a data delivery runs setters while connected and settles its ticket", async () => {
  const { tag, accept, element: make } = bound();
  await accept("m1", { builds: "first" });
  const sets = [];
  const connectedOnSet = [];
  const connectSeen = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        if (!this.askOnConnect) return;
        const answered = !this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
        connectSeen.push([answered, revision(this.value)]);
      }
      set value(next) {
        this._value = next;
        connectedOnSet.push(this.isConnected);
        if (this.isConnected) sets.push(revision(next));
      }
      get value() {
        return this._value;
      }
    },
  );
  const element = make();
  document.body.append(element);
  try {
    await settled();
    assert.deepEqual(sets, ["first"]);
    // Remove, deliver new data synchronously, and reappend in the same stack: the
    // setter must wait until the element is connected again and settle its ticket.
    element.remove();
    const delivered = accept("m2", { builds: "second" });
    document.body.append(element);
    await delivered;
    assert.deepEqual(sets, ["first", "second"]);
    assert.ok(connectedOnSet.every(Boolean));
    assert.equal(document.body.getAttribute("data-lf-data-version"), "m2");
    assert.deepEqual(
      readApplicationPresentation().pending.filter((region) =>
        region.startsWith(`element:${tag}:`),
      ),
      [],
    );
    // Same-batch move on an element that says `lf-connect`: `connectedCallback` sees
    // the new revision synchronously before `lf-connect` returns.
    element.askOnConnect = true;
    element.remove();
    const moved = accept("m3", { builds: "third" });
    document.body.append(element);
    assert.deepEqual(connectSeen, [[true, "third"]]);
    await moved;
    assert.deepEqual(sets, ["first", "second", "third"]);
    assert.ok(connectedOnSet.every(Boolean));
  } finally {
    element.remove();
  }
});

test("a returning lf-connect element receives fresh data and state synchronously, including inside a parent setter, and retries a throwing first state", async () => {
  const { tag, accept, element: make } = bound();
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
    // First connect: `state = {}` throws, so the error stays and `state` must retry on
    // the next delivery rather than clearing the error box without retrying.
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

    // Depart, update data while away, then return: `connectedCallback` must see the
    // updated revision and a fresh `state` delivery before `lf-connect` returns.
    element.remove();
    await settled();
    await accept("r3", { builds: "third" });
    seen.length = 0;
    document.body.append(element);
    assert.deepEqual(seen, [[true, "third", 3, {}]]);

    // Depart again, then reattach from inside a parent's data setter during a delivery
    // batch: `lf-connect` must still deliver fresh `state` synchronously.
    document.body.append(parent);
    await settled();
    element.remove();
    await settled();
    seen.length = 0;
    parent.reattachChild = element;
    await accept("r4", { builds: "fourth" });
    assert.deepEqual(seen, [[true, "fourth", 4, {}]]);

    // Retained child already mounted beside its parent: when the parent's setter moves
    // the child before the child's scheduled effect runs, `lf-connect` delivers the new
    // revision synchronously rather than reading the stale one.
    seen.length = 0;
    parent.reattachChild = element;
    await accept("r5", { builds: "fifth" });
    assert.deepEqual(seen, [[true, "fifth", 4, {}]]);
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
          // Flush departure (retiring the old connection), reinsert without
          // `lf-connect`, then flush arrival so the replacement queues into `owing`.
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

test("detaching mid-delivery skips remaining bound inputs until connected and reports a thrown error once even if a retry succeeds", async () => {
  const { tag, accept, element: make } = bound();
  await accept("i1", { builds: "one", words: "one" });
  const notesSeen = [];
  const valueSeen = [];
  customElements.define(
    tag,
    class extends HTMLElement {
      set value(next) {
        this._value = next;
        valueSeen.push([revision(next), this.isConnected]);
        if (this.detachOnValue) {
          this.detachOnValue = false;
          this.remove();
          if (this.throwOnce) {
            this.throwOnce = false;
            throw new Error("detached fail");
          }
        }
      }
      get value() {
        return this._value;
      }
      set notes(next) {
        if (this.isConnected) notesSeen.push(revision(next));
        else notesSeen.push(`detached:${revision(next)}`);
      }
    },
  );
  const element = make({ source: "builds", notes: "words" });
  try {
    document.body.append(element);
    await settled();
    assert.deepEqual(notesSeen, ["one"]);

    // First input detaches the element: second input must not run while detached, and
    // must deliver once the element returns in the same batch.
    element.detachOnValue = true;
    const delivered = accept("i2", { builds: "two", words: "two" });
    assert.deepEqual(notesSeen, ["one"]);
    document.body.append(element);
    await delivered;
    assert.deepEqual(notesSeen, ["one", "two"]);
    assert.equal(document.body.getAttribute("data-lf-data-version"), "i2");

    // Detaching AND throwing once in `value`, followed by synchronous reattachment:
    // the error is reported once even though the retry settles cleanly.
    element.detachOnValue = true;
    element.throwOnce = true;
    const failures = await reported(async () => {
      const recovered = accept("i3", { builds: "three", words: "three" });
      document.body.append(element);
      await recovered;
    });
    assert.deepEqual(failures, [[element, "detached fail"]]);
    assert.equal(revision(element.value), "three");
    assert.deepEqual(notesSeen, ["one", "two", "three"]);
    assert.equal(element.querySelector(".lf-error"), null);
    assert.equal(document.body.getAttribute("data-lf-data-version"), "i3");
  } finally {
    element.remove();
  }
});

test("moving a visual lf-connect element from its lf-layout listener does not install a duplicate effect", async () => {
  const { tag, accept, element: make } = bound({ visual: { prefixes: ["item:"] } });
  await accept("l1", { builds: "first" });
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
      }
    },
  );
  const element = make();
  let layouts = 0;
  let moved = false;
  element.addEventListener("lf-layout", () => {
    layouts += 1;
    if (!moved) {
      moved = true;
      element.remove();
      document.body.append(element);
    }
  });
  try {
    document.body.append(element);
    await settled();
    assert.equal(layouts, 1);
    const before = layouts;
    await accept("l2", { builds: "second" });
    assert.equal(layouts - before, 1);
  } finally {
    element.remove();
  }
});

test("reconnecting between acceptData and notifyDataSubscribers keeps the acceptance ticket pending until delivery, even if state retries", async () => {
  const { tag, accept, element: make } = bound();
  await accept("a1", { builds: "first" });
  let failState = true;
  let stateCalls = 0;
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
      }
      set state(next) {
        stateCalls += 1;
        if (failState) throw new Error("state not ready");
        this._state = next;
      }
      get state() {
        return this._state;
      }
    },
  );
  const element = make();
  const pending = () =>
    readApplicationPresentation().pending.filter((region) =>
      region.startsWith(`element:${tag}:`),
    );
  try {
    await reported(async () => {
      document.body.append(element);
      await settled();
    });
    assert.equal(revision(element.value), "first");
    assert.equal(stateCalls, 1);
    assert.deepEqual(pending(), []);

    // Accept revision B without notifying subscribers yet, then move the element so
    // `lf-connect` retries `state` cleanly: the region must stay pending after
    // microtasks drain until `notifyDataSubscribers` delivers B.
    failState = false;
    acceptData(
      {
        version: "a2",
        sources: {
          builds: {
            contract: "rows",
            revision: "second",
            value: [{ key: "api", revision: "second" }],
          },
        },
      },
      1,
    );
    assert.equal(pending().length, 1);
    element.remove();
    document.body.append(element);
    await settled();
    assert.equal(stateCalls, 2);
    assert.equal(revision(element.value), "first");
    assert.equal(pending().length, 1, "acceptance ticket stays open after state retry");

    await notifyDataSubscribers();
    assert.equal(revision(element.value), "second");
    assert.deepEqual(pending(), []);

    // Same check with no pending state retry: moving between acceptData and notify
    // still keeps the acceptance ticket open after microtasks drain.
    acceptData(
      {
        version: "a3",
        sources: {
          builds: {
            contract: "rows",
            revision: "third",
            value: [{ key: "api", revision: "third" }],
          },
        },
      },
      1,
    );
    element.remove();
    document.body.append(element);
    await settled();
    assert.equal(revision(element.value), "second");
    assert.equal(pending().length, 1, "acceptance ticket stays open on no-op move");

    await notifyDataSubscribers();
    assert.equal(revision(element.value), "third");
    assert.deepEqual(pending(), []);
  } finally {
    element.remove();
  }
});

test("an unchanged return of a data-only visual still emits lf-layout on the new connection", async () => {
  const { tag, accept, element: make } = bound({ visual: { prefixes: ["item:"] } });
  await accept("u1", { builds: "first" });
  customElements.define(tag, class extends HTMLElement {});
  const element = make();
  let layouts = 0;
  element.addEventListener("lf-layout", () => {
    layouts += 1;
  });
  try {
    document.body.append(element);
    await settled();
    assert.equal(layouts, 1);
    element.remove();
    await settled();
    // Return with no data change: the fresh connection still emits its first layout.
    document.body.append(element);
    await settled();
    assert.equal(layouts, 2);
  } finally {
    element.remove();
  }
});

test("a superseded failing pass does not drop its error report or place an obsolete failure box after recovery", async () => {
  const { tag, accept, element: make } = bound({ visual: { prefixes: ["item:"] } });
  await accept("s1", { builds: "first" });
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        this.dispatchEvent(
          new Event("lf-connect", { bubbles: true, composed: true, cancelable: true }),
        );
      }
      set value(next) {
        if (this.failOnce) {
          this.failOnce = false;
          throw new Error("transient draw error");
        }
        this._value = next;
      }
      get value() {
        return this._value;
      }
    },
  );
  const element = make();
  let moveOnLayout = false;
  element.addEventListener("lf-layout", () => {
    if (!moveOnLayout) return;
    moveOnLayout = false;
    element.remove();
    document.body.append(element);
  });
  try {
    document.body.append(element);
    await settled();
    assert.equal(revision(element.value), "first");

    // Pass 1 fails; its `lf-layout` listener moves the element, triggering `lf-connect`
    // Pass 2 which succeeds. The error must be reported once and leave no `.lf-error`.
    element.failOnce = true;
    moveOnLayout = true;
    const failures = await reported(async () => {
      await accept("s2", { builds: "second" });
      await settled();
    });
    assert.deepEqual(failures, [[element, "transient draw error"]]);
    assert.equal(revision(element.value), "second");
    assert.equal(element.querySelector(".lf-error"), null);
  } finally {
    element.remove();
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
  try {
    // Child mounts FIRST so its effect runs before parent's, and its first `state`
    // throws so `child` owes `state` (and will queue `finish` into `owing`) on `o2`.
    await reported(async () => {
      document.body.append(child);
      await settled();
    });
    document.body.append(parent);
    await settled();
    failState = false;
    child.failValueOnce = true;
    parent.moveChild = child;
    const failures = await reported(async () => {
      await accept("o2", { builds: "second" });
      await settled();
    });
    assert.deepEqual(failures, [[child, "queued value fail"]]);
    assert.equal(revision(child.value), "second");
    assert.equal(child.querySelector(".lf-error"), null);
  } finally {
    child.remove();
    parent.remove();
  }
});

test("an asynchronous pending-task rejection shows a failure box on the element when still current", async () => {
  const { tag, accept, element: make } = bound();
  await accept("d1", { builds: "first" });
  const task = Promise.withResolvers();
  customElements.define(
    tag,
    class extends HTMLElement {
      set value(next) {
        if (revision(next) === "second") {
          this.dispatchEvent(
            Object.assign(
              new Event("pending-task", { bubbles: true, composed: true }),
              {
                complete: task.promise,
              },
            ),
          );
        } else {
          this.textContent = revision(next);
        }
      }
    },
  );
  const element = make();
  try {
    document.body.append(element);
    await settled();
    const delivering = accept("d2", { builds: "second" });
    task.reject(new Error("drawing second failed"));
    await delivering;
    await settled();
    assert.match(
      element.querySelector(".lf-error")?.textContent ?? "",
      /drawing second failed/,
    );
    assert.deepEqual(
      readApplicationPresentation().pending.filter((region) =>
        region.startsWith(`element:${tag}:`),
      ),
      [],
    );
  } finally {
    element.remove();
  }
});

test("a pending-task started inside lf-layout emits a follow-up lf-layout once that drawing completes", async () => {
  const { tag, accept, element: make } = bound({ visual: { prefixes: ["item:"] } });
  await accept("fl1", { builds: "first" });
  customElements.define(tag, class extends HTMLElement {});
  const element = make();
  const task = Promise.withResolvers();
  const seen = [];
  let started = false;
  element.addEventListener("lf-layout", () => {
    seen.push(element.textContent);
    if (started) return;
    started = true;
    const complete = task.promise.then(() => {
      element.textContent = "drawn";
    });
    element.dispatchEvent(
      Object.assign(new Event("pending-task", { bubbles: true, composed: true }), {
        complete,
      }),
    );
  });
  try {
    document.body.append(element);
    await settled();
    assert.deepEqual(seen, [""]);
    task.resolve();
    await settled();
    assert.deepEqual(seen, ["", "drawn"]);
  } finally {
    element.remove();
  }
});

test("overlapping acceptData calls that revert a source before notifyDataSubscribers release the acceptance ticket", async () => {
  const { tag, accept, element: make } = bound();
  await accept("ov1", {});
  customElements.define(tag, class extends HTMLElement {});
  const element = make();
  const pending = () =>
    readApplicationPresentation().pending.filter((region) =>
      region.startsWith(`element:${tag}:`),
    );
  try {
    document.body.append(element);
    await settled();
    assert.deepEqual(pending(), []);
    // Accept a value, then accept its removal before notifying: the delivered value
    // remains null, so notifyDataSubscribers must still release the acceptance hold.
    acceptData(
      {
        version: "ov2",
        sources: {
          builds: {
            contract: "rows",
            revision: "transient",
            value: [{ key: "api", revision: "transient" }],
          },
        },
      },
      1,
    );
    assert.equal(pending().length, 1);
    acceptData({ version: "ov3", sources: {} }, 2);
    // A pending-task announced while the acceptance ticket is open must still show
    // its failure box if it rejects when the release path settles the ticket.
    const task = Promise.withResolvers();
    element.dispatchEvent(
      Object.assign(new Event("pending-task", { bubbles: true, composed: true }), {
        complete: task.promise,
      }),
    );
    const notifying = notifyDataSubscribers();
    task.reject(new Error("reverted draw failed"));
    await notifying;
    await settled();
    assert.deepEqual(pending(), []);
    assert.equal(document.body.getAttribute("data-lf-data-version"), "ov3");
    assert.match(
      element.querySelector(".lf-error")?.textContent ?? "",
      /reverted draw failed/,
    );
  } finally {
    element.remove();
  }
});
