/* An Effect UI component on the widget protocol (runtime/effect-widget.js): when it mounts,
   what a set of `state` draws and when, where the draw leaves the user, what its
   events say to the host, and what its members give the page and the tab. A Leaf
   page's own answers to the protocol, such as recording an `lf-action`, are the
   browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import {
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import {
  Contribute,
  HoldPresentation,
  MemberSets,
  Members,
  Outlet,
  authored as authoredOutlet,
  authoredChildren,
  declare,
  defineWidget,
  widgetProps,
  RecordAction,
} from "/runtime/effect-widget.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { keptMembers, tabStore } from "/runtime/state/tab-store.js";
import { failSoft } from "/runtime/lib/failure.js";
import { onCurrentLocation } from "/runtime/dom/focus.js";
import { SourcePairs, patchTree, tree } from "/runtime/dom/dom-children.js";
import { move } from "/runtime/dom/dom-move.js";
import { authored } from "/runtime/readings/passages.js";
import { under } from "/runtime/lib/shadow-tree.js";
import { setMounted } from "/runtime/host/mounted.js";
import {
  contributionEntries,
  registerContribution,
} from "/runtime/features/contributions.js";

let tags = 0;

const Message = UiSchema.TaggedEnum({ ClickedShip: {} });

// A fact a widget's inputs read through `get`, as they read the page's readings.
const fact = (initial) => createStateAtom(initial);

// A widget that shows its `state.decide.value` and a `note` its inputs read, and
// records "ship" when its button is pressed.
const Verdict = Html.component({
  name: "Verdict",
  props: Schema.Struct({ ...widgetProps, note: Schema.optional(Schema.String) }),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    ClickedShip: ($) =>
      $.run(
        RecordAction.make({
          verb: "decide",
          detail: { value: "ship" },
          says: "Chose Ship",
        }).pipe(Command.map(() => Component.noop)),
      ),
  },
  view: (h) =>
    h.div.children(
      h.output.children(
        String(/** @type {any} */ (h.props.state)?.decide?.value ?? "none"),
      ),
      h.span.class("note").children(h.props.note ?? ""),
      h.button.on("click", Message.ClickedShip()).children("Ship"),
    ),
});

/** @param {Parameters<typeof defineWidget>[2]} [options] */
function widget(options) {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Verdict, options);
  return /** @type {HTMLElement & {state: unknown}} */ (document.createElement(tag));
}

const shown = (/** @type {HTMLElement} */ el) =>
  (el.shadowRoot ?? el).querySelector("output")?.textContent;

test("an element no host answers draws as it connects, and a set draws by the time its pending task settles", async () => {
  const el = widget();
  document.body.append(el);
  assert.equal(shown(el), "none");
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  el.state = { decide: { value: "hold" } };
  assert.equal(pending.length, 1);
  await pending[0];
  assert.equal(shown(el), "hold");
  el.remove();
});

test("an element whose lf-connect a host cancels mounts at the end of the pass that sets its state, with every set of the pass", async () => {
  const el = /** @type {HTMLElement & {state: unknown, note: string}} */ (
    widget({ shadow: true, properties: ["note"] })
  );
  const answer = (/** @type {Event} */ event) => event.preventDefault();
  document.addEventListener("lf-connect", answer);
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  try {
    document.body.append(el);
    assert.equal(shown(el), undefined);
    // The host's pass sets `state` first, then a recorded property.
    el.state = { decide: { value: "ship" } };
    el.note = "recorded";
    assert.equal(pending.length, 1);
    await pending[0];
    assert.equal(shown(el), "ship");
    assert.equal(el.shadowRoot?.querySelector(".note")?.textContent, "recorded");
  } finally {
    document.removeEventListener("lf-connect", answer);
    el.remove();
  }
});

test("a RecordAction Command is an lf-action on the element, in the protocol's shape", async () => {
  const el = widget();
  document.body.append(el);
  /** @type {unknown[]} */
  const actions = [];
  el.addEventListener("lf-action", (event) =>
    actions.push(/** @type {CustomEvent} */ (event).detail),
  );
  /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
  // A Command starts in the task that handled the click, so Leaf records the gesture
  // before the browser's next frame.
  await Promise.resolve();
  assert.deepEqual(actions, [
    { verb: "decide", detail: { value: "ship" }, says: "Chose Ship" },
  ]);
  el.remove();
});

test("a press inside a nested widget records one action from the widget that drew the button", async () => {
  const outer = widget();
  const inner = widget();
  document.body.append(outer);
  try {
    const outerButton = /** @type {HTMLButtonElement} */ (
      outer.querySelector("button")
    );
    // Leaf seats a thread's widgets inside a node the outer widget drew.
    outerButton.after(inner);
    /** @type {string[]} */
    const senders = [];
    inner.addEventListener("lf-action", () => senders.push("inner"));
    outer.addEventListener("lf-action", () => senders.push("outer"));
    inner.querySelector("button")?.click();
    await Promise.resolve();
    outerButton.click();
    await Promise.resolve();
    assert.deepEqual(senders, ["inner", "outer"]);
  } finally {
    outer.remove();
  }
});

test("what its inputs read gives it new props when an atom they read moves", async () => {
  const note = fact("first");
  const el = widget({ inputs: (_element, { get }) => ({ note: get(note.atom) }) });
  document.body.append(el);
  const text = () => el.querySelector(".note")?.textContent;
  assert.equal(text(), "first");
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  note.set("second");
  await Promise.all(pending);
  assert.equal(text(), "second");
  el.remove();
});

test("props that hold the element compare it as itself, not by what its properties reach", () => {
  const el = widget();
  document.body.append(el);
  // Field by field, the comparison would walk the document the element stands in.
  assert.equal(Equal.equals({ host: el, note: "a" }, { host: el, note: "a" }), true);
  el.remove();
});

test("a listener its inputs add with their signal lasts as long as their reading, and hears each event once", async () => {
  let readings = 0;
  let heard = 0;
  const el = widget({
    inputs: (element, { reread, signal }) => {
      readings++;
      element.addEventListener(
        "ping",
        () => {
          heard++;
          reread();
        },
        { signal },
      );
      return { note: String(readings) };
    },
  });
  document.body.append(el);
  assert.equal(readings, 1);
  // The event's own listener reads the inputs again, which adds the next reading's
  // listener during the event; the event doesn't reach that one.
  el.dispatchEvent(new Event("ping"));
  assert.deepEqual({ readings, heard }, { readings: 2, heard: 1 });
  el.dispatchEvent(new Event("ping"));
  assert.deepEqual({ readings, heard }, { readings: 3, heard: 2 });
  el.remove();
  await Promise.resolve();
  el.dispatchEvent(new Event("ping"));
  assert.deepEqual({ readings, heard }, { readings: 3, heard: 2 });
});

test("a property its host sets reaches the component as a prop of that name", async () => {
  const el = /** @type {HTMLElement & {note: unknown}} */ (
    /** @type {unknown} */ (widget({ properties: ["note"] }))
  );
  el.note = "told before it connects";
  document.body.append(el);
  const text = () => el.querySelector(".note")?.textContent;
  assert.equal(text(), "told before it connects");
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  el.note = "told again";
  assert.equal(el.note, "told again");
  await Promise.all(pending);
  assert.equal(text(), "told again");
  el.remove();
});

test("inputs that throw when an atom they read moves fail the widget, not the code that moved it", () => {
  const note = fact("first");
  const el = widget({
    inputs: (_element, { get }) => {
      if (get(note.atom) === "bad") throw new Error("cannot read");
      return { note: get(note.atom) };
    },
  });
  document.body.append(el);
  /** @type {unknown[]} */
  const errors = [];
  el.addEventListener("error", (event) =>
    errors.push(/** @type {ErrorEvent} */ (event).error),
  );
  note.set("bad");
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), /cannot read/);
  el.remove();
});

test("a property the page set before the tag was defined is a prop once it upgrades", () => {
  const tag = `lf-effect-${++tags}`;
  const el = /** @type {HTMLElement & {note?: string}} */ (document.createElement(tag));
  el.note = "early";
  document.body.append(el);
  defineWidget(tag, Verdict, { properties: ["note"] });
  try {
    assert.equal(el.querySelector(".note")?.textContent, "early");
    assert.equal(Object.hasOwn(el, "note"), false);
  } finally {
    el.remove();
  }
});

const DialMessage = UiSchema.TaggedEnum({ Set: { at: Schema.Number } });

/** What the component of a widget with members reads: Leaf's owner, to which `report`
 *  gives the members' values by name (effect-widget.js, Members). */
const reports = (/** @type {(model: any, props: any) => object} */ report) => ({
  members: { owner: Members, optional: true, report },
});

// A widget whose Model holds a number that a member gives and sets.
const Dial = Html.component({
  name: "Dial",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ at: Schema.Number }),
  message: DialMessage,
  reads: reports(({ at }) => ({ at })),
}).make({
  init: () => ({ at: 0 }),
  update: (_$, /** @type {{at: number}} */ message) => ({ at: message.at }),
  view: (h, /** @type {{at: number}} */ model) => h.output.children(String(model.at)),
  subscriptions: () => [MemberSets()],
});

const dialMembers = {
  at: { set: (/** @type {number} */ at) => DialMessage.Set({ at }) },
};

test("a member set before the element connects reaches its root, and draws before it says its layout", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Dial, { members: dialMembers });
  const el = /** @type {HTMLElement & {at: number}} */ (document.createElement(tag));
  el.lfParts = { read: () => [] };
  el.at = 3;
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  /** @type {(string | null | undefined)[]} */
  const announced = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  el.addEventListener("lf-layout", () => announced.push(shown(el)));
  document.body.append(el);
  try {
    assert.equal(pending.length, 1);
    await pending[0];
    assert.equal(el.at, 3);
    assert.equal(shown(el), "3");
    assert.equal(announced.at(-1), "3");
  } finally {
    el.remove();
  }
});

test("a set that changes no prop's value, or reaches a failed root, starts no draw and says none", async () => {
  const note = fact({ text: "same" });
  const el = widget({ inputs: (_element, { get }) => ({ note: get(note.atom).text }) });
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Broken);
  const broken = /** @type {HTMLElement & {state: unknown}} */ (
    document.createElement(tag)
  );
  broken.addEventListener("error", () => {});
  /** @type {string[]} */
  const said = [];
  for (const each of [el, broken])
    each.addEventListener("pending-task", () =>
      said.push(`${each.localName} pending-task`),
    );
  document.body.append(el, broken);
  const reading = { decide: { value: "hold" } };
  el.state = reading;
  try {
    await settled();
    said.length = 0;
    // Inputs read again to the same props, the same reading set again, and a reading
    // for a root that failed as it mounted.
    note.set({ text: "same" });
    el.state = reading;
    broken.state = { decide: { value: "ship" } };
    await settled();
    assert.deepEqual(said, []);
    assert.equal(shown(el), "hold");
  } finally {
    el.remove();
    broken.remove();
  }
});

// A dial that says `turned` as its update moves it.
const Turned = UiSchema.TaggedEnum({ Turned: { at: Schema.Number } });
const TurnedDial = Html.component({
  name: "TurnedDial",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ at: Schema.Number }),
  message: DialMessage,
  events: Turned,
  reads: reports(({ at }) => ({ at })),
}).make({
  init: () => ({ at: 0 }),
  update: { Set: ($, { at }) => $.set({ at }).emit(Turned.Turned({ at })) },
  view: (h, /** @type {{at: number}} */ model) => h.output.children(String(model.at)),
  subscriptions: () => [MemberSets()],
});

test("a listener of the component's own event reads each member as the event says", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, TurnedDial, { members: dialMembers });
  const el = /** @type {HTMLElement & {at: number}} */ (document.createElement(tag));
  document.body.append(el);
  /** @type {[unknown, number][]} */
  const read = [];
  el.addEventListener("turned", (event) =>
    read.push([/** @type {any} */ (event).detail.at, el.at]),
  );
  try {
    await settled();
    el.at = 4;
    await settled();
    el.at = 7;
    await settled();
    assert.deepEqual(read, [
      [4, 4],
      [7, 7],
    ]);
  } finally {
    el.remove();
  }
});

test("a member set as the draw of the held ones is said lands after every held one", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Dial, { members: dialMembers });
  const el = /** @type {HTMLElement & {at: number}} */ (document.createElement(tag));
  el.at = 1;
  el.at = 2;
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  // The listener also hears the pending task its own set dispatches, so it sets the
  // member only the first time. `{ once: true }` wouldn't stop that under happy-dom,
  // which removes a `once` listener only after the listener returns.
  el.addEventListener("pending-task", (event) => {
    pending.push(/** @type {any} */ (event).complete);
    if (pending.length === 1) el.at = 3;
  });
  document.body.append(el);
  try {
    assert.equal(pending.length, 2);
    await pending[1];
    assert.equal(el.at, 3);
    assert.equal(shown(el), "3");
  } finally {
    el.remove();
  }
});

test("a member whose update fails the root says that draw, and a set after it says none", async () => {
  const Faulty = Html.component({
    name: "Faulty",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({ at: Schema.Number }),
    message: DialMessage,
    reads: reports(({ at }) => ({ at })),
  }).make({
    init: () => ({ at: 0 }),
    update: (_$, /** @type {{at: number}} */ message) => {
      if (message.at < 0) throw new Error("cannot take a negative");
      return { at: message.at };
    },
    view: (h, /** @type {{at: number}} */ model) => h.output.children(String(model.at)),
    subscriptions: () => [MemberSets()],
  });
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Faulty, { members: dialMembers });
  const el = /** @type {HTMLElement & {at: number}} */ (document.createElement(tag));
  el.lfParts = { read: () => [] };
  el.addEventListener("error", () => {});
  /** @type {string[]} */
  const said = [];
  for (const name of ["pending-task", "lf-layout"])
    el.addEventListener(name, () => said.push(name));
  document.body.append(el);
  try {
    await settled();
    said.length = 0;
    // A set in the task whose set failed the root reaches no root, now or later.
    el.at = -1;
    el.at = 3;
    await settled();
    assert.deepEqual(said, ["pending-task", "lf-layout"]);
    assert.equal(shown(el), undefined);
    said.length = 0;
    el.at = 2;
    await settled();
    assert.deepEqual(said, []);
    el.remove();
    await settled();
    document.body.append(el);
    await settled();
    assert.equal(shown(el), "0");
    said.length = 0;
    // A held message that fails the root as it mounts says its draw too.
    const early = /** @type {HTMLElement & {at: number}} */ (
      document.createElement(tag)
    );
    early.addEventListener("error", () => {});
    early.addEventListener("pending-task", () => said.push("held pending-task"));
    early.at = -1;
    document.body.append(early);
    await settled();
    assert.deepEqual(said, ["held pending-task"]);
    early.remove();
  } finally {
    el.remove();
  }
});

test("a member the page set before the tag was defined reaches the Model once it mounts", async () => {
  const tag = `lf-effect-${++tags}`;
  const el = /** @type {HTMLElement & {at?: number}} */ (document.createElement(tag));
  el.at = 7;
  document.body.append(el);
  defineWidget(tag, Dial, { members: dialMembers });
  try {
    assert.equal(Object.hasOwn(el, "at"), false);
    await settled();
    assert.equal(el.at, 7);
  } finally {
    el.remove();
  }
});

// A widget whose outputs are the decision Leaf's reading holds and the number its
// Model holds, which it also draws in an `<output>`. A reading marked `swapped` draws a
// different sibling tag to verify DOM churn with unchanged outputs stays silent.
const Held = Html.component({
  name: "Held",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ at: Schema.Number }),
  message: DialMessage,
  reads: reports(({ at }, props) => ({
    at,
    decision: props.state?.decide ?? null,
    count: at,
  })),
}).make({
  init: () => ({ at: 0 }),
  update: (_$, /** @type {{at: number}} */ message) => ({ at: message.at }),
  subscriptions: () => [MemberSets()],
  view: (h, /** @type {{at: number}} */ model) => {
    const state = /** @type {any} */ (h.props.state);
    const decision = state?.decide ?? null;
    return h.div.children(
      (state?.swapped ? h.b : h.span).attr("hidden", ""),
      h.output.children(`${decision?.value ?? "none"}@${model.at}`),
    );
  },
});

const heldMembers = { ...dialMembers, decision: {}, count: {} };

/** An element of a new tag drawing `Held`, and what it held at each `change` it
 *  said. */
function held() {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Held, { members: heldMembers });
  const el =
    /** @type {HTMLElement & {state: unknown, at: number, decision: unknown}} */ (
      document.createElement(tag)
    );
  /** @type {unknown[][]} */
  const said = [];
  el.addEventListener("change", () =>
    said.push([el.decision, /** @type {any} */ (el).count]),
  );
  return { el, said };
}

// Every microtask queued so far has run, the draw's and the commit's after it.
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a member named as a property every element has, or as one Leaf reads, is refused as the widget is defined", () => {
  for (const name of ["id", "hidden", "lfParts"]) {
    const tag = `lf-effect-${++tags}`;
    assert.throws(
      () => defineWidget(tag, Dial, { members: { [name]: {} } }),
      new RegExp(`every element has a property ${name}`),
    );
    assert.equal(customElements.get(tag), undefined);
  }
});

test("a widget with members whose component reads no Members is refused as the widget is defined", () => {
  const tag = `lf-effect-${++tags}`;
  assert.throws(
    () => defineWidget(tag, Verdict, { members: { verdict: {} } }),
    /reads Members/,
  );
  assert.equal(customElements.get(tag), undefined);
});

test("a member with no set is an output: the element gives it, and says change as a prop or the Model leaves it another value", async () => {
  const { el, said } = held();
  // No root stands, so the element gives none.
  assert.equal(el.decision, undefined);
  document.body.append(el);
  try {
    // What the root starts with is the element's as its root stands, and said a
    // microtask on.
    assert.equal(el.decision, null);
    await settled();
    assert.deepEqual(said, [[null, 0]]);
    el.state = { decide: { value: "ship" } };
    await settled();
    assert.deepEqual(said.at(-1), [{ value: "ship" }, 0]);
    el.at = 2;
    await settled();
    assert.deepEqual(said.at(-1), [{ value: "ship" }, 2]);
    assert.equal(said.length, 3);
    assert.throws(() => {
      el.decision = null;
    }, TypeError);
  } finally {
    el.remove();
  }
});

// A property a script sets reaches the root before a member it sets next sends its
// message, so each set of props and each update after the script's first set reads
// the new property.
test("a member a script sets after a property reads the property the script set", async () => {
  const Rows = Html.component({
    name: "Rows",
    props: Schema.Struct({ ...widgetProps, rows: Schema.optional(Schema.Unknown) }),
    model: Schema.Struct({ at: Schema.Number }),
    message: DialMessage,
    reads: reports(({ at }) => ({ at })),
  }).make({
    init: () => ({ at: 0 }),
    update: (_$, /** @type {{at: number}} */ message) => ({ at: message.at }),
    view: (h) => h.output.children(String(h.props.rows)),
    subscriptions: ({ props, model }) => {
      seen.push(`${String(props.rows)}@${model.at}`);
      return [MemberSets()];
    },
  });
  /** @type {string[]} */
  const seen = [];
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Rows, { properties: ["rows"], members: dialMembers });
  const el = /** @type {HTMLElement & {rows: unknown, at: number}} */ (
    document.createElement(tag)
  );
  el.rows = "r1";
  document.body.append(el);
  try {
    await settled();
    seen.length = 0;
    el.rows = "r2";
    el.at = 2;
    await settled();
    assert.deepEqual(
      seen.filter((entry) => entry.startsWith("r1")),
      [],
      "nothing after the script's first set reads the old property",
    );
    assert.equal(seen.at(-1), "r2@2");
  } finally {
    el.remove();
  }
});

// The draw a set announces settles even where giving the root its props throws, so
// nothing waiting on the widget waits for good.
test("a widget's announced draw settles though giving its props throws", async () => {
  const { batched } = await import("/runtime/base/batched.js");
  let armed = false;
  const Noted = Html.component({
    name: "Noted",
    props: Schema.Struct({
      ...widgetProps,
      rows: Schema.optional(Schema.Unknown),
      note: Schema.optional(Schema.Unknown),
    }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.output.children(String(h.props.rows)),
  });
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Noted, {
    properties: ["rows"],
    // Read as the root is given its props, it throws once armed.
    inputs: () => ({
      get note() {
        if (armed) throw new Error("note unreadable");
        return "n";
      },
    }),
  });
  const el = /** @type {HTMLElement & {rows: unknown}} */ (document.createElement(tag));
  el.rows = "r1";
  document.body.append(el);
  try {
    await settled();
    /** @type {string[]} */
    const outcomes = [];
    el.addEventListener("pending-task", (event) =>
      /** @type {any} */ (event).complete.then(
        () => outcomes.push("settled"),
        () => outcomes.push("rejected"),
      ),
    );
    assert.throws(
      () =>
        batched(() => {
          el.rows = "r2";
          armed = true;
        }),
      /note unreadable/,
    );
    await settled();
    assert.deepEqual(outcomes, ["settled"]);
  } finally {
    armed = false;
    el.remove();
  }
});

test("a member a script sets says no change as it moves, by the script's set or the component's own message", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Stepping, {
    members: { step: { set: () => Stepped.ClickedStep() } },
  });
  const el = /** @type {HTMLElement & {step: number}} */ (document.createElement(tag));
  let changes = 0;
  el.addEventListener("change", (event) => {
    if (event.target === el) changes += 1;
  });
  document.body.append(el);
  try {
    await settled();
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    await settled();
    assert.equal(el.step, 1);
    el.step = 0;
    await settled();
    assert.equal(el.step, 2);
    assert.equal(changes, 0);
  } finally {
    el.remove();
  }
});

test("a redraw whose outputs read the same says nothing and keeps each object, which stands after the root closes", async () => {
  const { el, said } = held();
  document.body.append(el);
  try {
    el.state = { decide: { value: "ship" } };
    await settled();
    const decision = el.decision;
    const heard = said.length;
    // A new reading always redraws, here with the same decision.
    el.state = { decide: { value: "ship" } };
    await settled();
    assert.equal(said.length, heard);
    assert.equal(el.decision, decision);
    // Another node stating the same values says nothing either.
    el.state = { decide: { value: "ship" }, swapped: true };
    await settled();
    assert.equal(said.length, heard);
    // Out of the document long enough for its root to close.
    el.remove();
    await settled();
    assert.equal(el.decision, decision);
  } finally {
    el.remove();
  }
});

const BumpMessage = UiSchema.TaggedEnum({ Bumped: {} });
// Marks the node it stands on as painted when it starts, as a Mount that paints the
// author's words does.
const Paint = Mount.make("Paint", { args: {} }, (/** @type {Element} */ node) =>
  Effect.sync(() => {
    node.toggleAttribute("data-painted", true);
    return Component.noop;
  }),
);
// Sends `Bumped` when it starts, so the first draw is redrawn at once.
const Bump = Mount.makeStream("Bump", { args: {} }, () =>
  Stream.make(BumpMessage.Bumped()),
);
// A widget whose first draw starts both: `Paint` on the root node and `Bump` on a
// child, which moves the number its `n` member gives on the first commit.
const Bumped = Html.component({
  name: "Bumped",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ n: Schema.Number }),
  message: BumpMessage,
  reads: reports(({ n }) => ({ n })),
}).make({
  init: () => ({ n: 0 }),
  update: { Bumped: ($) => $.evolve({ n: $.model.n + 1 }) },
  view: (h, model) =>
    h.div
      .onMount(Paint({}))
      .children(h.span.onMount(Bump({})), h.output.children(String(model.n))),
});

test("a change follows the component's own message, one a Mount of the first draw sends included", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Bumped, { members: { n: {} } });
  const el = /** @type {HTMLElement & {n: number}} */ (document.createElement(tag));
  /** @type {number[]} */
  const said = [];
  el.addEventListener("change", () => said.push(el.n));
  document.body.append(el);
  try {
    await settled();
    // The Mount's message reaches the element through the report of its draw.
    assert.equal(said.at(-1), 1);
    assert.equal(el.n, 1);
    assert.equal(shown(el), "1");
  } finally {
    el.remove();
  }
});

// A widget whose view throws, so its root fails as it mounts.
const Broken = Html.component({
  name: "Broken",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: () => {
    throw new Error("cannot draw");
  },
});

for (const shadow of [false, true])
  test(`a ${shadow ? "shadow" : "light"} widget whose root fails keeps its authored children in view`, async () => {
    const tag = `lf-effect-${++tags}`;
    defineWidget(tag, Broken, { shadow });
    const el = document.createElement(tag);
    el.innerHTML = "<p>authored</p>";
    /** @type {unknown[]} */
    const errors = [];
    el.addEventListener("error", (event) =>
      errors.push(/** @type {ErrorEvent} */ (event).error),
    );
    document.body.append(el);
    try {
      await Promise.resolve();
      assert.match(String(errors[0]), /cannot draw/);
      assert.equal(el.querySelector("p")?.textContent, "authored");
      assert.match(el.querySelector(".lf-error")?.textContent ?? "", /cannot draw/);
      // A shadow root shows the authored children, and the box among them, through a
      // bare slot.
      if (shadow) assert.ok(el.shadowRoot?.querySelector("slot:not([name])"));
    } finally {
      el.remove();
    }
  });

for (const failedFirst of [false, true])
  test(`what a Mount moves as the first draw commits reaches the view, and the messages held for it${failedFirst ? " after inputs recover" : ""}`, async () => {
    // As a Mount that declares thread outlets registers the widget's surface, which moves
    // the opener its inputs read. Here it drops an input, which the view loses, and the
    // message a member set before the root stood reads the props as they stand.
    const ready = fact(!failedFirst);
    const gone = fact(false);
    const Drop = Mount.make("Drop", {}, () =>
      Effect.sync(() => {
        gone.set(true);
        return Component.noop;
      }),
    );
    const Copied = UiSchema.TaggedEnum({ Copied: {} });
    const Shows = Html.component({
      name: "Shows",
      props: Schema.Struct({ ...widgetProps, label: Schema.optional(Schema.String) }),
      model: Schema.Struct({ copied: Schema.String }),
      message: Copied,
      reads: reports(() => ({})),
    }).make({
      init: () => ({ copied: "" }),
      update: {
        Copied: ($) => $.set({ copied: $.props.label ?? "none" }),
      },
      view: (h, model) =>
        h.output.onMount(Drop()).children(`${h.props.label ?? "none"}/${model.copied}`),
      subscriptions: () => [MemberSets()],
    });
    const tag = `lf-effect-${++tags}`;
    defineWidget(tag, Shows, {
      inputs: (_element, { get }) => {
        if (!get(ready.atom)) throw new Error("not ready");
        return get(gone.atom) ? {} : { label: "old" };
      },
      members: { copy: { set: () => Copied.Copied() } },
    });
    const el = /** @type {HTMLElement & {copy: unknown}} */ (
      document.createElement(tag)
    );
    el.addEventListener("error", () => {});
    el.copy = true;
    /** @type {PromiseLike<unknown>[]} */
    const pending = [];
    el.addEventListener("pending-task", (event) =>
      pending.push(/** @type {any} */ (event).complete),
    );
    document.body.append(el);
    try {
      if (failedFirst) {
        ready.set(true);
        assert.equal(pending.length, 1);
      }
      await Promise.all(pending.splice(0));
      await Promise.all(pending.splice(0));
      assert.equal(el.querySelectorAll("output").length, 1);
      assert.equal(shown(el), "none/none");
    } finally {
      el.remove();
    }
  });

test("a shadow widget shows its authored children until its root draws, on each connection", async () => {
  const el = widget({ shadow: true });
  el.innerHTML = "<p>authored</p>";
  const answer = (/** @type {Event} */ event) => event.preventDefault();
  document.addEventListener("lf-connect", answer);
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  const waiting = () => el.shadowRoot?.querySelectorAll("slot:not([name])").length;
  try {
    // The host answered and has not set `state`, so the root waits for it.
    document.body.append(el);
    // A theme style inserted beside the widget's box survives waiting, mounting,
    // teardown and reconnection without being cleared by Effect UI.
    const style = document.createElement("style");
    style.setAttribute("data-lf-gen", "1");
    el.shadowRoot?.prepend(style);
    assert.equal(shown(el), undefined);
    assert.equal(waiting(), 1);
    assert.equal(style.parentNode, el.shadowRoot);
    el.state = { decide: { value: "ship" } };
    await Promise.all(pending.splice(0));
    assert.equal(shown(el), "ship");
    // The root's drawing takes the waiting slot's place and leaves the theme sibling.
    assert.equal(waiting(), 0);
    assert.equal(style.parentNode, el.shadowRoot);
    // Away long enough for its root to close, it waits again as it returns.
    el.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(style.parentNode, el.shadowRoot);
    document.body.append(el);
    assert.equal(shown(el), undefined);
    assert.equal(waiting(), 1);
    assert.equal(style.parentNode, el.shadowRoot);
    el.state = { decide: { value: "hold" } };
    await Promise.all(pending.splice(0));
    assert.equal(shown(el), "hold");
    assert.equal(waiting(), 0);
    assert.equal(style.parentNode, el.shadowRoot);
  } finally {
    document.removeEventListener("lf-connect", answer);
    el.remove();
  }
});

test("inputs that throw show the box beside the authored children until they read again, as the root holds them included", () => {
  const note = fact("first");
  const el = widget({
    inputs: (_element, { get }) => {
      if (get(note.atom) === "bad") throw new Error("cannot read");
      return { note: get(note.atom) };
    },
  });
  el.innerHTML = "<p>authored</p>";
  document.body.append(el);
  el.addEventListener("error", () => {});
  try {
    note.set("bad");
    assert.equal(el.querySelector("p")?.textContent, "authored");
    assert.ok(el.querySelector(".lf-error"));
    note.set("first");
    assert.equal(el.querySelector(".lf-error"), null);
  } finally {
    el.remove();
  }
});

test("inputs that throw as the element connects draw no root until a reading succeeds", async () => {
  const note = fact("bad");
  const el = widget({
    inputs: (_element, { get }) => {
      if (get(note.atom) === "bad") throw new Error("cannot read");
      return { note: get(note.atom) };
    },
  });
  /** @type {unknown[]} */
  const failures = [];
  el.addEventListener("error", (event) => failures.push(event.error));
  document.body.append(el);
  try {
    assert.ok(el.querySelector(".lf-error"));
    assert.equal(shown(el), undefined);
    assert.deepEqual(
      failures.map((failure) => String(failure)),
      ["Error: cannot read"],
    );
    note.set("good");
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(el.querySelector(".lf-error"), null);
    assert.equal(shown(el), "none");
  } finally {
    el.remove();
  }
});

// A widget whose drawing fails on the value "bad", as a Mount reports a failure of
// what it draws (`failSoft`), and draws any other.
const Drawing = Mount.make(
  "Drawing",
  { args: { value: Schema.String } },
  (/** @type {HTMLElement} */ node, _args, changes) =>
    Stream.runForEach(changes, ({ value }) =>
      Effect.sync(() => {
        const host = /** @type {HTMLElement} */ (node.closest("[id]"));
        if (value === "bad") failSoft(host, new Error("cannot draw bad"));
      }),
    ).pipe(Effect.as(Component.noop)),
);
const Failing = Html.component({
  name: "Failing",
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.String) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.div.onMount(Drawing({ value: h.props.value ?? "" })),
});

test("a failure its drawing reported goes with the next draw a set starts", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Failing, { properties: ["value"] });
  const el = /** @type {HTMLElement & {value: string}} */ (document.createElement(tag));
  el.id = "failing";
  el.addEventListener("error", () => {});
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  const settled = async () => {
    await Promise.all(pending.splice(0));
    await new Promise((resolve) => setTimeout(resolve));
  };
  el.value = "bad";
  document.body.append(el);
  try {
    await settled();
    assert.match(el.querySelector(".lf-error")?.textContent ?? "", /cannot draw bad/);
    el.value = "good";
    await settled();
    assert.equal(el.querySelector(".lf-error"), null);
    el.value = "bad";
    await settled();
    assert.equal(el.querySelectorAll(".lf-error").length, 1);
  } finally {
    el.remove();
  }
});

// The author's words in a widget's box are what its outlets hold, not whatever
// `inputs` returns: a node the view drew stays generated though `inputs` hands it back.
test("a node the view drew that inputs returns stays generated", () => {
  const el = widget({ inputs: (host) => ({ drawn: host.querySelector("output") }) });
  el.innerHTML = "<p>authored</p>";
  document.body.append(el);
  try {
    el.querySelector("p")?.dispatchEvent(new Event("lf-connect", { bubbles: true }));
    const output = el.querySelector("output");
    assert.ok(output);
    assert.equal(authored(el)(output), false);
    assert.equal(authored(el)(el.querySelector("p")), true);
  } finally {
    el.remove();
  }
});

/** The places of the author's elements among their children.
 * @param {HTMLElement} element */
const elementPlaces = (element) =>
  authoredChildren(element).flatMap((node, place) =>
    node instanceof Element ? [place] : [],
  );

const PlacedMessage = UiSchema.TaggedEnum({ Hid: {} });
// A view that draws words beside its outlets, which a message takes away, and places
// the author's later elements in an outlet it draws before the one for the first.
const Placed = Html.component({
  name: "Placed",
  props: Schema.Struct({
    ...widgetProps,
    first: Schema.Array(Schema.Number),
    rest: Schema.Array(Schema.Number),
  }),
  model: Schema.Struct({ shown: Schema.Boolean }),
  message: PlacedMessage,
}).make({
  init: () => ({ shown: true }),
  update: { Hid: ($) => $.evolve({ shown: false }) },
  view: (h, { shown }) =>
    h.div.children(
      shown ? h.p.children("drawn") : null,
      h.div.class("rest").onMount(Outlet({ children: h.props.rest })),
      h.div.class("first").onMount(Outlet({ children: h.props.first })),
      h.button.on("click", PlacedMessage.Hid()).children("hide"),
    ),
});

test("an outlet keeps the author's nodes and their words as the view's own drawing changes", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Placed, {
    inputs: (element) => {
      const [first, ...rest] = elementPlaces(element);
      return { first: first === undefined ? [] : [first], rest };
    },
  });
  const el = document.createElement(tag);
  el.innerHTML = '<aside id="a"><input id="typed"></aside><p id="b">B</p>';
  document.body.append(el);
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  try {
    await settled();
    const outlet = el.querySelector(".first");
    assert.equal(el.querySelector("#b")?.parentElement, el.querySelector(".rest"));
    const typed = /** @type {HTMLInputElement} */ (el.querySelector("#typed"));
    assert.equal(typed.parentElement?.parentElement, outlet);
    typed.value = "kept words";
    el.querySelector("button")?.click();
    await settled();
    assert.equal(el.querySelector("p:not([id])"), null);
    assert.equal(typed.isConnected, true);
    assert.equal(typed.value, "kept words");
    assert.equal(el.querySelector("#a")?.parentElement, outlet);
    assert.deepEqual(
      authoredChildren(el).map((node) => /** @type {Element} */ (node).id),
      ["a", "b"],
    );
  } finally {
    el.remove();
  }
  await settled();
  assert.deepEqual(
    [...el.children].map((child) => child.id),
    ["a", "b"],
  );
});

test("a child a script adds after the outlets took the author's comes after them, read and given back, marked or not", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Placed, {
    inputs: (element) => {
      const [first, ...rest] = elementPlaces(element);
      return { first: first === undefined ? [] : [first], rest };
    },
  });
  const el = document.createElement(tag);
  el.innerHTML = '<aside id="a"></aside><p id="b">B</p>';
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  /** @param {Iterable<Node>} nodes */
  const ids = (nodes) => [...nodes].map((node) => /** @type {Element} */ (node).id);
  document.body.append(el);
  await settled();
  // An author's node marked generated stays the author's, as a playground's output
  // does once a script writes its words.
  el.querySelector("#b")?.setAttribute("data-lf-gen", "1");
  const script = document.createElement("p");
  script.id = "script";
  el.append(script);
  assert.deepEqual(ids(authoredChildren(el)), ["a", "b", "script"]);
  el.remove();
  await settled();
  assert.deepEqual(ids(el.children), ["a", "b", "script"]);
  // Connected again, the next root reads the order the release left and takes the
  // script's child with the rest.
  document.body.append(el);
  try {
    await settled();
    assert.deepEqual(ids(el.querySelector(".rest")?.children ?? []), ["b", "script"]);
    assert.deepEqual(ids(authoredChildren(el)), ["a", "b", "script"]);
  } finally {
    el.remove();
  }
  await settled();
  assert.deepEqual(ids(el.children), ["a", "b", "script"]);
});

// A view that draws a child inside its outlet, which the outlet refuses.
const Crowded = Html.component({
  name: "Crowded",
  props: Schema.Struct({ ...widgetProps, children: Schema.Array(Schema.Number) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.div
      .onMount(Outlet({ children: h.props.children }))
      .children(h.p.children("drawn")),
});

test("an outlet the view drew inside fails the widget and leaves the author's nodes where they were written", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Crowded, {
    inputs: (element) => ({ children: elementPlaces(element) }),
  });
  const el = document.createElement(tag);
  el.innerHTML = '<aside id="a"><input id="typed"></aside>';
  /** @type {unknown[]} */
  const errors = [];
  el.addEventListener("error", (event) =>
    errors.push(/** @type {ErrorEvent} */ (event).error),
  );
  document.body.append(el);
  try {
    await new Promise((resolve) => setTimeout(resolve));
    assert.match(String(errors[0]), /drew inside an outlet/);
    assert.equal(el.querySelector("#a")?.parentElement, el);
    assert.ok(el.querySelector("#typed"));
  } finally {
    el.remove();
  }
});

// A view that shows all the author's children between two lines of its own, as a slot
// would, and marks the child named `a`, and one a script names `script`.
const Holding = Html.component({
  name: "Holding",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.div.children(
      h.p.class("before").children("before"),
      authoredOutlet(h, {
        attrs: { a: { "data-marked": "" }, script: { "data-marked": "" } },
      }),
      h.p.class("after").children("after"),
    ),
});

test("authored shows the author's children in order between what the view draws, marks those it names, and gives them back in order", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Holding);
  const el = document.createElement(tag);
  el.innerHTML = '<aside id="a"><input id="typed"></aside><p id="b">B</p>';
  const typed = /** @type {HTMLInputElement} */ (el.querySelector("#typed"));
  typed.value = "kept words";
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  /** @param {Iterable<Node>} nodes */
  const ids = (nodes) => [...nodes].map((node) => /** @type {Element} */ (node).id);
  document.body.append(el);
  try {
    await settled();
    const outlet = el.querySelector("[data-lf-authored]");
    assert.deepEqual(
      [...(outlet?.parentElement?.children ?? [])].map((child) => child.className),
      ["before", "", "after"],
    );
    assert.deepEqual(ids(outlet?.children ?? []), ["a", "b"]);
    assert.deepEqual(ids(authoredChildren(el)), ["a", "b"]);
    assert.equal(el.querySelector("#a")?.hasAttribute("data-marked"), true);
    assert.equal(el.querySelector("#b")?.hasAttribute("data-marked"), false);
    assert.equal(el.querySelector("#typed"), typed);
    assert.equal(typed.value, "kept words");
    // A child a script appends to the element joins the rest, and takes what the view
    // states on it.
    const script = document.createElement("p");
    script.id = "script";
    el.append(script);
    await settled();
    assert.deepEqual(ids(outlet?.children ?? []), ["a", "b", "script"]);
    assert.equal(script.hasAttribute("data-marked"), true);
  } finally {
    el.remove();
  }
  await settled();
  assert.deepEqual(ids(el.children), ["a", "b", "script"]);
  assert.equal(el.querySelector("#typed"), typed);
  // Connected again, a fresh root holds them again.
  document.body.append(el);
  try {
    await settled();
    assert.deepEqual(ids(el.querySelector("[data-lf-authored]")?.children ?? []), [
      "a",
      "b",
      "script",
    ]);
  } finally {
    el.remove();
  }
});

test("a revision that adds or reorders the authored members leaves the drawing before them", () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Verdict);
  const two = '<p id="a">A</p><p id="b">B</p>';
  for (const [members, order] of [
    [`${two}<p id="c">C</p>`, ["a", "b", "c"]],
    [`<p id="z">Z</p>${two}`, ["z", "a", "b"]],
    ['<p id="b">B</p><p id="a">A</p>', ["b", "a"]],
  ]) {
    const page = (/** @type {string} */ inner) => {
      const main = document.createElement("main");
      main.innerHTML = `<${tag} id="w">${inner}</${tag}>`;
      return main;
    };
    const before = page(two);
    const after = page(members);
    const live = /** @type {HTMLElement} */ (before.cloneNode(true));
    const pairs = new SourcePairs();
    /** @param {Node} source @param {Node} node */
    const pair = (source, node) => {
      pairs.pair(source, node);
      [...source.childNodes].forEach((child, i) => pair(child, node.childNodes[i]));
    };
    pair(before, live);
    document.body.replaceChildren(live);
    const el = /** @type {HTMLElement} */ (live.querySelector(tag));
    const isAuthored = authored(live);
    // A revision keeps the widget and patches its children in place where its class
    // declares `lfPatch: "members"` and its content is the author's markup with no
    // `views` (features/version.js, `reachesMembers`); it walks past what the runtime
    // drew there.
    patchTree(before, after, {
      pairs,
      contains: under,
      declared: (node) => node.localName === tag,
      reaches: () => true,
      traversed: () => false,
      same: (held, wanted) => held.isEqualNode(wanted),
      sameValue: (held, wanted) => held === wanted,
      diffWork: Infinity,
      touched: () => {},
      generated: (node) => !isAuthored(node),
      arrive: (node) => document.importNode(node, true),
      holder: tree,
    });
    const [drawing, ...rest] = el.children;
    assert.ok(drawing.querySelector("output"), "the drawing stands first");
    assert.deepEqual(
      rest.map((child) => child.id),
      order,
    );
    live.remove();
  }
});

// A widget that draws the items `state.shelves` names, each list on a shelf of its
// own, each item a field keyed by its name. With `kept`, each item is a bound
// child, which Effect UI moves between shelves with its nodes.
const ShelfItem = Html.component({
  name: "ShelfItem",
  props: Schema.Struct({ name: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.input.attr("data-lf-datum", h.props.name),
});
const Shelves = Html.component({
  name: "Shelves",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Schema.Never,
  children: ({ props }) => {
    const state = /** @type {{ shelves: string[][], kept?: boolean }} */ (props.state);
    return {
      items: Component.childMany(ShelfItem, {
        keys: state.kept ? state.shelves.flat() : [],
        props: (name) => ({ name }),
      }),
    };
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { shelves, kept } = /** @type {{shelves: string[][], kept?: boolean}} */ (
      h.props.state
    );
    const items = (/** @type {string[]} */ list) =>
      kept
        ? list.map((name) => h.children.items(name))
        : list.map((name) => h.input.key(name).attr("data-lf-datum", name));
    return h.div.children(
      shelves.map((list, shelf) =>
        h.section.key(`shelf-${shelf}`).children(items(list)),
      ),
    );
  },
});

/** @param {{shelves: string[][], kept?: boolean}} state */
function shelves(state) {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Shelves);
  const el = /** @type {HTMLElement & {state: unknown}} */ (
    document.createElement(tag)
  );
  el.state = state;
  document.body.append(el);
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  const item = (/** @type {string} */ name) =>
    /** @type {HTMLInputElement | null} */ (
      el.querySelector(`[data-lf-datum="${name}"]`)
    );
  return { el, pending, item };
}

test("an item a new state moves along its shelf keeps its node, the user and their words", async () => {
  const { el, pending, item } = shelves({ shelves: [["moved", "kept"]] });
  const before = /** @type {HTMLInputElement} */ (item("moved"));
  before.focus();
  before.value = "unsent";
  try {
    el.state = { shelves: [["kept", "moved"]] };
    await Promise.all(pending);
    assert.equal(item("moved"), before);
    assert.equal(el.querySelector("section")?.lastElementChild, before);
    assert.equal(document.activeElement, before);
    assert.equal(before.value, "unsent");
  } finally {
    el.remove();
  }
});

test("an item a new state moves to another shelf, or removes, leaves the user on the datum carrying its key, else the nearest", async () => {
  const { el, pending, item } = shelves({ shelves: [["a", "moved", "c"], []] });
  /** @type {HTMLInputElement} */ (item("moved")).focus();
  try {
    el.state = { shelves: [["a", "c"], ["moved"]] };
    await Promise.all(pending);
    assert.equal(document.activeElement, item("moved"));
    el.state = { shelves: [["a", "c"], []] };
    await Promise.all(pending);
    assert.equal(document.activeElement, item("c"));
  } finally {
    el.remove();
  }
});

test("a row a new state moves or removes lands the user on the row, never on a control chosen by its look", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(
    tag,
    Html.component({
      name: "Acts",
      props: Schema.Struct({ ...widgetProps }),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: {},
      view: (h) =>
        h.div.children(
          /** @type {{shelves: string[][]}} */ (h.props.state).shelves.map(
            (items, shelf) =>
              h.section.key(`shelf-${shelf}`).children(
                items.map((item) =>
                  h.div
                    .key(item)
                    .attr("data-lf-datum", item)
                    .children(
                      // A moved row gains a control like the user's before theirs.
                      shelf ? h.button.class("act").children("Undo") : null,
                      h.button.class("act").children("Remove"),
                      h.button.class("act").children("Move"),
                    ),
                ),
              ),
          ),
        ),
    }),
  );
  const el = /** @type {HTMLElement & {state: unknown}} */ (
    document.createElement(tag)
  );
  el.state = { shelves: [["a", "b", "c"], []] };
  document.body.append(el);
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  const row = (/** @type {string} */ item) =>
    el.querySelector(`[data-lf-datum="${item}"]`);
  try {
    const remove = /** @type {HTMLButtonElement} */ (
      el.querySelectorAll('[data-lf-datum="b"] .act')[1]
    );
    remove.focus();
    el.state = { shelves: [["a", "c"], ["b"]] };
    await Promise.all(pending);
    assert.equal(document.activeElement, row("b"));
    el.state = { shelves: [["a", "c"], []] };
    await Promise.all(pending);
    assert.equal(document.activeElement, row("c"));
  } finally {
    el.remove();
  }
});

test("a nested widget's hold that puts the user back ends the hold of the widget around it", async () => {
  const inner = `lf-effect-${++tags}`;
  defineWidget(
    inner,
    Html.component({
      name: "InnerRows",
      props: Schema.Struct({ ...widgetProps }),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: {},
      view: (h) => {
        const state = /** @type {{shelves?: string[][]}} */ (h.props.state);
        return h.div.children(
          (state?.shelves ?? [["a", "b"], []]).map((items, shelf) =>
            h.section
              .key(`shelf-${shelf}`)
              .children(
                items.map((item) =>
                  h.button.key(item).class("edit").attr("data-lf-datum", item),
                ),
              ),
          ),
        );
      },
    }),
  );
  const tag = `lf-effect-${++tags}`;
  defineWidget(
    tag,
    Html.component({
      name: "Around",
      props: Schema.Struct({ ...widgetProps }),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: {},
      view: (h) =>
        h.div.children(
          h.p.children(/** @type {{label?: string}} */ (h.props.state)?.label ?? ""),
          h.el(inner).key("inner"),
        ),
    }),
  );
  const el = /** @type {HTMLElement & {state: unknown}} */ (
    document.createElement(tag)
  );
  el.state = { label: "before" };
  document.body.append(el);
  const rows = /** @type {HTMLElement & {state: unknown}} */ (el.querySelector(inner));
  rows.state = { shelves: [["a", "b"], []] };
  await new Promise((resolve) => setTimeout(resolve));
  const edit = () => el.querySelector('[data-lf-datum="b"]');
  try {
    /** @type {HTMLButtonElement} */ (edit()).focus();
    // In one task, the nested widget moves the row and the widget around it redraws.
    rows.state = { shelves: [["a"], ["b"]] };
    el.state = { label: "after" };
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(document.activeElement, edit());
  } finally {
    el.remove();
  }
});

test("a widget's hold finds the user's item among its own, not a nested widget's of the same key", async () => {
  const inner = `lf-effect-${++tags}`;
  defineWidget(
    inner,
    Html.component({
      name: "Inner",
      props: Schema.Struct({ ...widgetProps }),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: {},
      view: (h) => h.input.class("inner").attr("data-lf-datum", "same"),
    }),
  );
  const tag = `lf-effect-${++tags}`;
  defineWidget(
    tag,
    Html.component({
      name: "Outer",
      props: Schema.Struct({ ...widgetProps }),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: {},
      view: (h) => {
        const moved = /** @type {{moved?: boolean}} */ (h.props.state)?.moved;
        const row = h.input.key("same").class("outer").attr("data-lf-datum", "same");
        return h.div.children(
          h.section.key("first").children(moved ? null : row),
          h.el(inner).key("inner"),
          h.section.key("second").children(moved ? row : null),
        );
      },
    }),
  );
  const el = /** @type {HTMLElement & {state: unknown}} */ (
    document.createElement(tag)
  );
  el.state = {};
  document.body.append(el);
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  try {
    /** @type {HTMLInputElement} */ (el.querySelector(".outer")).focus();
    el.state = { moved: true };
    await Promise.all(pending);
    assert.equal(document.activeElement, el.querySelector(".outer"));
  } finally {
    el.remove();
  }
});

test("a new state that empties the list leaves the user on the widget, not the body", async () => {
  const { el, pending, item } = shelves({ shelves: [["only"]] });
  /** @type {HTMLInputElement} */ (item("only")).focus();
  try {
    el.state = { shelves: [[]] };
    await Promise.all(pending);
    assert.equal(document.activeElement, el);
  } finally {
    el.remove();
  }
});

test("a bound item a new state moves to another shelf keeps its node and the words in it", async () => {
  const { el, pending, item } = shelves({ shelves: [["moved"], []], kept: true });
  const before = /** @type {HTMLInputElement} */ (item("moved"));
  before.value = "unsent";
  try {
    el.state = { shelves: [[], ["moved"]], kept: true };
    await Promise.all(pending);
    assert.equal(item("moved"), before);
    assert.equal(before.parentElement, el.querySelectorAll("section")[1]);
    assert.equal(before.value, "unsent");
  } finally {
    el.remove();
  }
});

const Pressed = UiSchema.TaggedEnum({ Pressed: {} });

// A widget that counts its button's presses in its Model, and draws a field for each
// item `state.items` names, keyed by its name.
const Tally = Html.component({
  name: "Tally",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ presses: Schema.Number }),
  message: Pressed,
}).make({
  init: () => ({ presses: 0 }),
  update: { Pressed: ($) => ({ presses: $.model.presses + 1 }) },
  view: (h, /** @type {{presses: number}} */ model) =>
    h.div.children(
      h.button.on("click", Pressed.Pressed()).children(String(model.presses)),
      /** @type {{items: string[]}} */ (h.props.state).items.map((name) =>
        h.input.key(name).attr("data-lf-datum", name),
      ),
    ),
});

/** An element of a new tag drawing `Tally` with `items`, what it said, and its field
 *  for each item. */
function tally(/** @type {string[]} */ items) {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Tally);
  const el = /** @type {HTMLElement & {state: unknown}} */ (
    document.createElement(tag)
  );
  el.state = { items };
  el.lfParts = { read: () => [] };
  document.body.append(el);
  const item = (/** @type {string} */ name) =>
    /** @type {HTMLInputElement | null} */ (
      el.querySelector(`[data-lf-datum="${name}"]`)
    );
  const drawn = () =>
    [...el.querySelectorAll("input")].map((input) => input.dataset.lfDatum).join();
  /** @type {string[]} */
  const said = [];
  el.addEventListener("lf-layout", () => said.push(`layout ${drawn()}`));
  el.addEventListener("pending-task", (event) => {
    said.push("pending-task");
    /** @type {any} */ (event).complete.then(() => said.push(`settled ${drawn()}`));
  });
  return { el, item, drawn, said };
}

test("sets before their draws are said hold the user's place and say the draws once, after the latest, a draw of a later flush included", async () => {
  const { el, item, drawn, said } = tally(["a", "b", "c"]);
  item("b")?.focus();
  /** @type {string[]} */
  const before = [];
  try {
    // The press's own draw queues Effect UI's flush. The first set draws in it, and
    // the second, made once it has run, in the next, which takes the user's field away.
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    queueMicrotask(() => {
      before.push(drawn());
      el.state = { items: ["a", "c"] };
    });
    el.state = { items: ["a", "b", "c", "d"] };
    await settled();
    assert.deepEqual(before, ["a,b,c,d"]);
    assert.equal(el.querySelector("button")?.textContent, "1");
    // What waits on either set's pending task finds both draws in, and said.
    assert.deepEqual(said, [
      "pending-task",
      "pending-task",
      "layout a,c",
      "settled a,c",
      "settled a,c",
    ]);
    assert.equal(document.activeElement, item("c"));
  } finally {
    el.remove();
  }
});

test("the user's place a pass holds is where they stood at its latest draw that found them in the widget", async () => {
  const { el, item } = tally(["a", "b", "c"]);
  try {
    // Focus is outside the widget at the first set, and on `b` at the second, which
    // takes `b` away.
    el.state = { items: ["a", "b", "c", "d"] };
    item("b")?.focus();
    el.state = { items: ["a", "c"] };
    await settled();
    assert.equal(document.activeElement, item("c"));
  } finally {
    el.remove();
  }
});

const Stepped = UiSchema.TaggedEnum({ ClickedStep: {} });

const Stepping = Html.component({
  name: "Stepping",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ step: Schema.Number }),
  message: Stepped,
  reads: reports(({ step }) => ({ step })),
}).make({
  init: () => ({ step: 0 }),
  update: { ClickedStep: ($) => ({ step: $.model.step + 1 }) },
  subscriptions: () => [MemberSets()],
  // First is there to press past the first step, as lf-timeline's Home is.
  view: (h, /** @type {{step: number}} */ model) =>
    h.button
      .on("click", Stepped.ClickedStep())
      .onMount(
        Contribute({
          keys: {
            title: "Here",
            rows: [{ id: "step.first", title: "First step", when: model.step > 0 }],
          },
        }),
      )
      .children("Next"),
});

test("a view's keys stand on its element, stated again when a draw changes them, until its root closes", async () => {
  const { scopesAt } = await import("/runtime/dom/keyboard/scopes.js");
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Stepping, { shadow: true });
  const el = document.createElement(tag);
  const standing = () => scopesAt(el).some((scope) => scope.title === "Here");
  document.body.append(el);
  const drawn = () => new Promise((resolve) => setTimeout(resolve));
  await drawn();
  // On the view's own node, they stand for the whole widget, on its element.
  const first = el.lfCommands;
  assert.equal(first?.title, "Here");
  assert.equal(first?.rows[0].when?.(), false);
  assert.equal(standing(), true);
  el.shadowRoot?.querySelector("button")?.click();
  await drawn();
  const second = el.lfCommands;
  assert.notEqual(second, first);
  assert.equal(second?.rows[0].when?.(), true);
  // A draw that writes the same rows states nothing.
  el.shadowRoot?.querySelector("button")?.click();
  await drawn();
  assert.equal(el.lfCommands, second);
  el.remove();
  await drawn();
  assert.equal(el.lfCommands, null);
});

const Shown = UiSchema.TaggedEnum({ PressedShow: {} });

// A widget whose margin offers Show while its note is hidden and Hide once it shows,
// both pressing PressedShow, which the drawn note answers.
const Noting = Html.component({
  name: "Noting",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ shown: Schema.Boolean }),
  message: Shown,
}).make({
  init: () => ({ shown: false }),
  update: { PressedShow: ($) => ({ shown: !$.model.shown }) },
  view: (h, /** @type {{shown: boolean}} */ model) =>
    h.div
      .onMount(
        Contribute({
          margin: {
            subject: "Note",
            entries: [
              {
                key: "show",
                icon: "question",
                label: model.shown ? "Hide" : "Show",
                behavior: "disclosure",
                message: Shown.PressedShow(),
              },
            ],
          },
        }),
      )
      .children(h.output.children(model.shown ? "shown" : "hidden")),
});

test("a view's margin entries stand beside its element, a press sends their message, and they leave with its root", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Noting);
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({ registerContribution })
    ),
  );
  const el = document.createElement(tag);
  el.id = "noted";
  const offered = () =>
    [...contributionEntries()].filter((source) => source.target() === el);
  const label = () => offered()[0]?.reading.entries[0]?.label;
  const drawn = () => new Promise((resolve) => setTimeout(resolve));
  try {
    document.body.append(el);
    await drawn();
    assert.equal(offered().length, 1);
    assert.equal(label(), "Show");
    // A press reaches the update of the instance that drew the entry, and its draw
    // states the entry again.
    assert.equal(offered()[0]?.registration.activate("show"), true);
    await drawn();
    assert.equal(el.querySelector("output")?.textContent, "shown");
    assert.equal(label(), "Hide");
    el.remove();
    await drawn();
    assert.deepEqual(offered(), []);
  } finally {
    el.remove();
    setMounted(/** @type {any} */ (null));
  }
});

// A widget that states a second contribution beside its first, and once pressed draws
// an entry whose press would do nothing.
const Twice = Html.component({
  name: "Twice",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ shown: Schema.Boolean }),
  message: Shown,
}).make({
  init: () => ({ shown: false }),
  update: { PressedShow: ($) => ({ shown: true }) },
  view: (h, /** @type {{shown: boolean}} */ model) => {
    const entry = { key: "show", icon: "question", label: "Show" };
    return h.div.children(
      h.span.onMount(
        Contribute({
          margin: {
            entries: [model.shown ? entry : { ...entry, message: Shown.PressedShow() }],
          },
        }),
      ),
      h.span.onMount(Contribute({ margin: {} })),
    );
  },
});

test("a widget's second margin contribution and an entry that sends nothing are refused on its element, and its first contribution stands", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Twice);
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({ registerContribution })
    ),
  );
  const el = document.createElement(tag);
  el.id = "twice";
  /** @type {string[]} */
  const refused = [];
  el.addEventListener("error", (event) => {
    refused.push(/** @type {ErrorEvent} */ (event).message);
    event.stopPropagation();
  });
  const offered = () =>
    [...contributionEntries()].filter((source) => source.target() === el);
  const drawn = () => new Promise((resolve) => setTimeout(resolve));
  try {
    document.body.append(el);
    await drawn();
    assert.equal(offered().length, 1);
    assert.match(refused.join("\n"), /one margin contribution/);
    offered()[0]?.registration.activate("show");
    await drawn();
    assert.match(refused.join("\n"), /sends no message/);
    assert.equal(offered().length, 1);
    assert.equal(offered()[0]?.reading.entries[0]?.key, "show");
  } finally {
    el.remove();
    setMounted(/** @type {any} */ (null));
  }
});

// A widget whose one node states its keys and its margin entry, then, a step on, its
// keys alone, and a step further its margin entry alone. Each step's press is the
// entry's or the key's.
const Both = Html.component({
  name: "Both",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ step: Schema.Number }),
  message: Shown,
}).make({
  init: () => ({ step: 0 }),
  update: { PressedShow: ($) => ({ step: $.model.step + 1 }) },
  view: (h, /** @type {{step: number}} */ model) =>
    h.div.onMount(
      Contribute({
        ...(model.step < 2 && {
          keys: {
            title: "On a note",
            rows: [{ id: "note.step", title: "Step", message: Shown.PressedShow() }],
          },
        }),
        ...(model.step !== 1 && {
          margin: {
            entries: [
              {
                key: "step",
                icon: "question",
                label: "Step",
                message: Shown.PressedShow(),
              },
            ],
          },
        }),
      }),
    ),
});

test("one node states a widget's keys and margin entries, and a draw that leaves one out withdraws only it", async () => {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Both);
  setMounted(
    /** @type {import("/runtime/host/mounted.js").MountedApplication} */ (
      /** @type {unknown} */ ({ registerContribution })
    ),
  );
  const el = document.createElement(tag);
  el.id = "both";
  const offered = () =>
    [...contributionEntries()].filter((source) => source.target() === el);
  const drawn = () => new Promise((resolve) => setTimeout(resolve));
  try {
    document.body.append(el);
    await drawn();
    assert.equal(el.lfCommands?.title, "On a note");
    assert.equal(offered().length, 1);
    offered()[0]?.registration.activate("step");
    await drawn();
    assert.deepEqual(offered(), []);
    assert.equal(el.lfCommands?.title, "On a note");
    el.lfCommands?.rows[0]?.run?.();
    await drawn();
    assert.equal(el.lfCommands, null);
    assert.equal(offered().length, 1);
  } finally {
    el.remove();
    setMounted(/** @type {any} */ (null));
  }
});

const Picked = UiSchema.TaggedEnum({
  ClickedDone: { name: Schema.String },
  ClickedLater: { name: Schema.String },
  ClickedShow: { name: Schema.String },
});
// A control on each row, `Row.at(name)`.
const Row = Html.ref("Rows.row", "button");
const silent = () => Component.noop;

// A list of rows whose own messages take the row the user pressed away, or move it to
// the shelf after the list, and put the user where the update says, or bring a row
// into view.
const Rows = Html.component({
  name: "Rows",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    open: Schema.Array(Schema.String),
    later: Schema.Array(Schema.String),
  }),
  message: Picked,
}).make({
  init: () => ({ open: ["a", "b", "c"], later: [] }),
  update: {
    ClickedDone: ($, { name }) => {
      const open = $.model.open;
      const next = open[open.indexOf(name) + 1] ?? open[open.indexOf(name) - 1];
      return $.evolve({ open: open.filter((row) => row !== name) }).run(
        HtmlCommand.focus(Row.at(next ?? ""), silent),
      );
    },
    ClickedLater: ($, { name }) =>
      $.evolve({
        open: $.model.open.filter((row) => row !== name),
        later: [...$.model.later, name],
      }).run(HtmlCommand.focus(Row.at(name), silent)),
    ClickedShow: ($, { name }) =>
      $.run(HtmlCommand.scrollIntoView(Row.at(name), silent, { block: "nearest" })),
  },
  view: (h, /** @type {{open: string[], later: string[]}} */ model) =>
    h.div.children(
      h.section.children(
        model.open.map((name) =>
          h.button
            .key(name)
            .ref(Row.at(name))
            .on("click", Picked.ClickedDone({ name }))
            .on("keydown", (/** @type {{key: string}} */ { key }) =>
              key === "l"
                ? Picked.ClickedLater({ name })
                : key === "s"
                  ? Picked.ClickedShow({ name })
                  : undefined,
            )
            .children(name),
        ),
      ),
      h.section.children(
        model.later.map((name) => h.button.key(name).ref(Row.at(name)).children(name)),
      ),
    ),
});

/** @returns {[HTMLElement, (name: string) => HTMLButtonElement | undefined]} */
function rows() {
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Rows);
  const el = document.createElement(tag);
  document.body.append(el);
  const row = (/** @type {string} */ name) =>
    [...el.querySelectorAll("button")].find((button) => button.textContent === name);
  return [el, row];
}

test("a row its own message takes away leaves the user where its update's HtmlCommand.focus names, placed as Leaf places focus", async () => {
  const [el, row] = rows();
  /** @type {[Element | null, string][]} */
  const heard = [];
  const stop = onCurrentLocation((node, cause) => heard.push([node, cause]));
  const { focus } = HTMLElement.prototype;
  /** @type {[HTMLElement, FocusOptions | undefined][]} */
  const asked = [];
  HTMLElement.prototype.focus = function (options) {
    asked.push([this, options]);
    focus.call(this, options);
  };
  try {
    row("b")?.focus();
    heard.length = asked.length = 0;
    row("b")?.click();
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(row("b"), undefined);
    assert.equal(document.activeElement, row("c"));
    // Through `focusDestination`: it says the move, and it never scrolls the page.
    assert.deepEqual(heard.at(-1), [row("c"), "move"]);
    assert.deepEqual(
      asked.map(([node, options]) => [node, options?.preventScroll]),
      [[row("c"), true]],
    );
  } finally {
    HTMLElement.prototype.focus = focus;
    stop();
    el.remove();
  }
});

test("a row its own message moves to another parent keeps the user on it, where it now stands", async () => {
  const [el, row] = rows();
  try {
    const before = row("a");
    before?.focus();
    before?.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(row("a")?.parentElement, el.querySelectorAll("section")[1]);
    assert.equal(document.activeElement, row("a"));
  } finally {
    el.remove();
  }
});

test("a row its update brings into view moves by Leaf's reveal, never the browser's", async () => {
  const [el, row] = rows();
  const { scrollIntoView } = Element.prototype;
  /** @type {Element[]} */
  const native = [];
  Element.prototype.scrollIntoView = function () {
    native.push(this);
  };
  /** @type {unknown[]} */
  const failed = [];
  el.addEventListener("error", (event) => failed.push(event));
  try {
    row("c")?.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve));
    assert.deepEqual(native, []);
    assert.deepEqual(failed, []);
  } finally {
    Element.prototype.scrollIntoView = scrollIntoView;
    el.remove();
  }
});

test("a Mount that moves an atom the inputs read during first draw updates the one standing root", async () => {
  const note = fact("first");
  let mountedCount = 0;
  const Notify = Mount.make("NotifyInput", {}, () =>
    Effect.sync(() => {
      mountedCount += 1;
      if (note.peek() === "first") note.set("from-mount");
      return Component.noop;
    }),
  );
  const Reentrant = Html.component({
    name: "Reentrant",
    props: Schema.Struct({ ...widgetProps, note: Schema.String }),
    model: Schema.Struct({}),
    message: UiSchema.TaggedEnum({}),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      h.div.onMount(Notify()).children(h.span.class("note").children(h.props.note)),
  });
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Reentrant, {
    shadow: true,
    inputs: (_element, { get }) => ({ note: get(note.atom) }),
  });
  const el = document.createElement(tag);
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  document.body.append(el);
  try {
    assert.equal(pending.length, 1);
    await Promise.all(pending.splice(0));
    assert.equal(mountedCount, 1);
    assert.equal(el.shadowRoot?.querySelectorAll(".note").length, 1);
    assert.equal(el.shadowRoot?.querySelector(".note")?.textContent, "from-mount");
    note.set("after");
    await Promise.all(pending.splice(0));
    assert.equal(el.shadowRoot?.querySelector(".note")?.textContent, "after");
  } finally {
    el.remove();
  }
});

test("disconnecting, reconnecting, and setting state before a scheduled mount schedules the new connection's own mount", async () => {
  const el = widget({ shadow: true });
  const answer = (/** @type {Event} */ event) => event.preventDefault();
  document.addEventListener("lf-connect", answer);
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  el.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  try {
    document.body.append(el);
    el.state = { decide: { value: "first" } };
    assert.equal(pending.length, 1);
    // Reconnect and deliver the new connection's state before the first microtask runs:
    // the new connection must announce its own pending mount rather than piggybacking on
    // the cancelled one.
    el.remove();
    document.body.append(el);
    el.state = { decide: { value: "second" } };
    assert.equal(pending.length, 2);
    await Promise.all(pending);
    assert.equal(shown(el), "second");
  } finally {
    document.removeEventListener("lf-connect", answer);
    el.remove();
  }
});

test("moving a widget whose inputs failed on connect reads inputs again in the new parent", () => {
  const el = widget({
    inputs: (host) => {
      if (!host.closest(".ready")) throw new Error("missing host context");
      return { note: "ok" };
    },
  });
  const ready = document.createElement("div");
  ready.className = "ready";
  el.addEventListener("error", () => {});
  document.body.append(el, ready);
  try {
    assert.equal(shown(el), undefined);
    assert.ok(el.querySelector(".lf-error"));
    move(ready, el, null);
    assert.equal(el.querySelector(".lf-error"), null);
    assert.equal(shown(el), "none");
    assert.equal(el.querySelector(".note")?.textContent, "ok");
  } finally {
    ready.remove();
    el.remove();
  }
});

test("an arriving child wakes a parent waiting for inputs, and an error listener moving it leaves no stale error box", async () => {
  const parent = widget({
    inputs: (host) => {
      const child = host.querySelector(".needed");
      if (!child) throw new Error("missing child");
      return { note: child.textContent ?? "" };
    },
  });
  parent.addEventListener("error", () => {});
  /** @type {PromiseLike<unknown>[]} */
  const pending = [];
  parent.addEventListener("pending-task", (event) =>
    pending.push(/** @type {any} */ (event).complete),
  );
  document.body.append(parent);
  try {
    assert.equal(shown(parent), undefined);
    const child = document.createElement("span");
    child.className = "needed";
    child.textContent = "arrived";
    parent.append(child);
    child.dispatchEvent(new Event("lf-connect", { bubbles: true, composed: true }));
    await Promise.all(pending);
    assert.equal(parent.querySelector(".lf-error"), null);
    assert.equal(parent.querySelector(".note")?.textContent, "arrived");
  } finally {
    parent.remove();
  }

  // A child connecting during its parent's first draw also wakes the parent's watch.
  const childTag = `lf-effect-${++tags}`;
  defineWidget(childTag, Verdict);
  const parentTag = `lf-effect-${++tags}`;
  const InstallChild = Mount.make("InstallChild", {}, (node) =>
    Effect.sync(() => {
      const host = node.closest(parentTag);
      if (host && !host.querySelector(childTag))
        host.append(document.createElement(childTag));
      return Component.noop;
    }),
  );
  const Parent = Html.component({
    name: "ParentWithChild",
    props: Schema.Struct({ ...widgetProps, count: Schema.Number }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.output.onMount(InstallChild()).children(String(h.props.count)),
  });
  defineWidget(parentTag, Parent, {
    inputs: (host) => ({ count: host.querySelectorAll(`:scope > ${childTag}`).length }),
  });
  const firstDrawParent = document.createElement(parentTag);
  /** @type {PromiseLike<unknown>[]} */
  const parentPending = [];
  firstDrawParent.addEventListener("pending-task", (event) =>
    parentPending.push(/** @type {any} */ (event).complete),
  );
  document.body.append(firstDrawParent);
  try {
    await Promise.all(parentPending);
    assert.equal(shown(firstDrawParent), "1");
  } finally {
    firstDrawParent.remove();
  }

  // Moving the widget to a valid parent inside its own `error` listener must not leave
  // the obsolete failure box on the healthy replacement.
  const ready = document.createElement("div");
  ready.className = "ready";
  document.body.append(ready);
  const moved = widget({
    inputs: (host) => {
      if (!host.closest(".ready")) throw new Error("old context");
      return { note: "good" };
    },
  });
  moved.addEventListener("error", () => ready.append(moved), { once: true });
  document.body.append(moved);
  try {
    assert.equal(moved.querySelector(".lf-error"), null);
    assert.equal(moved.querySelector(".note")?.textContent, "good");
  } finally {
    moved.remove();
    ready.remove();
  }
});

test("a surviving redraw that finishes while detached says its layout on reconnect", async () => {
  const el = widget();
  el.lfParts = { read: () => [] };
  /** @type {(string | null | undefined)[]} */
  const announced = [];
  const hear = (/** @type {Event} */ event) => {
    if (event.composedPath()[0] === el) announced.push(shown(el));
  };
  document.addEventListener("lf-layout", hear);
  try {
    document.body.append(el);
    assert.deepEqual(announced, ["none"]);
    el.state = { decide: { value: "updated" } };
    queueMicrotask(() => document.body.append(el));
    el.remove();
    await settled();
    assert.equal(shown(el), "updated");
    assert.deepEqual(announced, ["none", "updated"]);
  } finally {
    document.removeEventListener("lf-layout", hear);
    el.remove();
  }
});

test("a widget removed and queued for reattachment during first draw says its layout once it survives", async () => {
  let runs = 0;
  const tag = `lf-effect-${++tags}`;
  const Reattach = Mount.make("ReattachOnFirst", {}, (node) =>
    Effect.sync(() => {
      runs += 1;
      if (runs === 1) {
        const host = node.closest(tag);
        // Queue reattachment before removing so it runs before the deferred close.
        queueMicrotask(() => {
          if (host) document.body.append(host);
        });
        host?.remove();
      }
      return Component.noop;
    }),
  );
  const Surviving = Html.component({
    name: "Surviving",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.output.onMount(Reattach()).children("live"),
  });
  defineWidget(tag, Surviving);
  const el = document.createElement(tag);
  el.lfParts = { read: () => [] };
  let layouts = 0;
  const hear = (/** @type {Event} */ event) => {
    if (event.composedPath()[0] === el) layouts += 1;
  };
  document.addEventListener("lf-layout", hear);
  try {
    document.body.append(el);
    await settled();
    assert.equal(runs, 1);
    assert.equal(shown(el), "live");
    assert.equal(layouts, 1);
  } finally {
    document.removeEventListener("lf-layout", hear);
    el.remove();
  }
});

test("reattaching a widget from its inputs abort listener mounts cleanly from waiting-inputs and mounted", async () => {
  for (const initiallyBad of [true, false]) {
    let reattached = false;
    let failed = initiallyBad;
    const el = widget({
      inputs: (host, { signal }) => {
        signal.addEventListener("abort", () => {
          if (reattached) return;
          reattached = true;
          failed = false;
          document.body.append(host);
        });
        if (failed) throw new Error("not ready");
        return { note: reattached ? "reattached" : "first" };
      },
    });
    el.addEventListener("error", () => {});
    document.body.append(el);
    try {
      el.remove();
      await settled();
      assert.equal(el.isConnected, true);
      assert.equal(el.querySelector(".lf-error"), null);
      assert.equal(el.querySelector(".note")?.textContent, "reattached");
    } finally {
      reattached = true;
      el.remove();
    }
  }
});

for (const shadow of [false, true])
  test(`a ${shadow ? "hosted shadow" : "light"} widget moved during its own first draw keeps one root and draws cleanly`, async () => {
    let runs = 0;
    let closed = 0;
    let connects = 0;
    const tag = `lf-effect-${++tags}`;
    const MoveSelf = Mount.make("MoveOnFirst", {}, (node) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          runs += 1;
          if (runs === 1) {
            const host = shadow
              ? /** @type {ShadowRoot} */ (node.getRootNode()).host
              : node.closest(tag);
            host?.remove();
            if (host) document.body.append(host);
          }
          return Component.noop;
        }),
        () =>
          Effect.sync(() => {
            closed += 1;
          }),
      ),
    );
    const Moving = Html.component({
      name: "Moving",
      props: Schema.Struct({ ...widgetProps }),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: {},
      view: (h) =>
        h.output
          .onMount(MoveSelf())
          .children(
            String(/** @type {any} */ (h.props.state)?.decide?.value ?? "live"),
          ),
    });
    defineWidget(tag, Moving, { shadow });
    const el = /** @type {HTMLElement & {state: unknown}} */ (
      document.createElement(tag)
    );
    const answer = (/** @type {Event} */ event) => {
      if (event.composedPath()[0] !== el) return;
      connects += 1;
      if (shadow) event.preventDefault();
    };
    document.addEventListener("lf-connect", answer);
    try {
      document.body.append(el);
      if (shadow) el.state = { decide: { value: "first" } };
      await settled();
      const root = el.shadowRoot ?? el;
      assert.equal(connects, 1);
      assert.equal(runs, 1);
      assert.equal(closed, 0);
      assert.equal(root.querySelectorAll("output").length, 1);
      assert.equal(shown(el), shadow ? "first" : "live");
      el.remove();
      await settled();
      assert.equal(closed, 1);
      assert.equal(root.querySelectorAll("output").length, 0);
    } finally {
      document.removeEventListener("lf-connect", answer);
      el.remove();
    }
  });

test("inputs that reread or move the host during their first read mount one root with the latest reading", async () => {
  // Case 1: first `inputs` run calls `reread()` synchronously.
  let count = 0;
  const rereadEl = widget({
    inputs: (_host, { reread }) => {
      count += 1;
      if (count === 1) reread();
      return { note: `n${count}` };
    },
  });
  document.body.append(rereadEl);
  try {
    assert.equal(rereadEl.querySelector(".note")?.textContent, "n2");
  } finally {
    rereadEl.remove();
  }

  // Case 2: first `inputs` run moves the element into another parent, then throws:
  // the healthy replacement mounts one root without inheriting the obsolete error.
  const target = document.createElement("div");
  document.body.append(target);
  let moved = false;
  /** @type {unknown[]} */
  const errors = [];
  const movedEl = widget({
    inputs: (host) => {
      if (!moved) {
        moved = true;
        target.append(host);
        throw new Error("obsolete read failed");
      }
      return { note: host.parentElement === target ? "moved" : "before" };
    },
  });
  movedEl.addEventListener("error", (event) => errors.push(event.error));
  document.body.append(movedEl);
  try {
    assert.deepEqual(errors, []);
    assert.equal(movedEl.querySelector(".lf-error"), null);
    assert.equal(movedEl.querySelectorAll("output").length, 1);
    assert.equal(movedEl.querySelector(".note")?.textContent, "moved");
    movedEl.remove();
    await settled();
    assert.equal(movedEl.querySelectorAll("output").length, 0);
  } finally {
    movedEl.remove();
    target.remove();
  }
});

test("a root that closes gives what its last task left, and puts the user nowhere", async () => {
  const OutputWidget = Html.component({
    name: "OutputWidget",
    props: Schema.Struct({ ...widgetProps, note: Schema.String }),
    model: Schema.Struct({}),
    message: Schema.Never,
    reads: reports((_model, { note }) => ({ note })),
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.children(h.button.attr("type", "button").children(h.props.note)),
  });
  const note = fact("first");
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, OutputWidget, {
    inputs: (_element, { get }) => ({ note: get(note.atom) }),
    members: { note: {} },
  });
  const el = /** @type {HTMLElement & {note?: string}} */ (document.createElement(tag));
  const elsewhere = document.createElement("button");
  elsewhere.type = "button";
  elsewhere.textContent = "Elsewhere";
  let changes = 0;
  el.addEventListener("change", () => {
    changes += 1;
  });
  document.body.append(el, elsewhere);
  try {
    await settled();
    assert.equal(el.note, "first");
    assert.equal(changes, 1);

    // Focus inside the widget and start a redraw, which queues the keeper's work
    // after it, then disconnect before any of it runs.
    const inner = /** @type {HTMLButtonElement | null} */ (el.querySelector("button"));
    inner?.focus();
    note.set("second");
    el.remove();
    elsewhere.focus();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(el.note, "second");
    assert.equal(changes, 2);
    assert.equal(document.activeElement, elsewhere);
  } finally {
    el.remove();
    elsewhere.remove();
  }
});

test("mountChrome.send before the first draw resolves without arming a focus hold", async () => {
  const host = document.createElement("div");
  const elsewhere = document.createElement("button");
  elsewhere.type = "button";
  document.body.append(host, elsewhere);
  const Ping = UiSchema.TaggedEnum({ Ping: {} });
  const View = Html.component({
    name: "IdleChrome",
    props: Schema.Struct({ label: Schema.String }),
    model: Schema.Struct({ pings: Schema.Number }),
    message: Ping,
  }).make({
    init: () => ({ pings: 0 }),
    update: { Ping: ($) => $.evolve({ pings: $.model.pings + 1 }) },
    view: (h, model) => h.span.children(`${h.props.label}:${model.pings}`),
  });
  const view = mountChrome(View, host);
  try {
    elsewhere.focus();
    await view.send(Ping.Ping());
    assert.equal(host.childNodes.length, 0);
    assert.equal(document.activeElement, elsewhere);
    await view.draw({ label: "ok" });
    assert.equal(host.textContent, "ok:0");
  } finally {
    view.close();
    host.remove();
    elsewhere.remove();
  }
});

test("HoldPresentation dispatches pending-task when active and resolves when its key disappears or the root closes", async () => {
  const HoldWidget = Html.component({
    name: "HoldWidget",
    props: Schema.Struct({
      ...widgetProps,
      keys: Schema.Array(Schema.String),
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    subscriptions: ({ props }) => props.keys.map((key) => HoldPresentation(key)),
    view: (h) => h.output.children(h.props.keys.join(",")),
  });
  const active = fact(["a", "b"]);
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, HoldWidget, {
    inputs: (_element, { get }) => ({ keys: get(active.atom) }),
  });
  const el = document.createElement(tag);
  /** @type {Array<{ settled: boolean, promise: Promise<void> }>} */
  const holds = [];
  el.addEventListener("pending-task", (event) => {
    const entry = {
      settled: false,
      promise: Promise.resolve(/** @type {any} */ (event).complete).then(() => {
        entry.settled = true;
      }),
    };
    holds.push(entry);
  });
  document.body.append(el);
  try {
    // Both keyed holds dispatch synchronously on connect and stay pending while active.
    assert.equal(holds.length, 2);
    await settled();
    assert.deepEqual(
      holds.map((h) => h.settled),
      [false, false],
    );
    // Dropping key "a" resolves only "a"'s hold; "b" stays pending.
    active.set(["b"]);
    await settled();
    assert.equal(holds[0].settled, true);
    assert.equal(holds[1].settled, false);
    // Removing the element closes its root and settles the remaining hold.
    el.remove();
    await settled();
    assert.equal(holds[1].settled, true);
  } finally {
    el.remove();
  }
});

test("defineWidget styles adopts one shared CSSStyleSheet on shadow roots and rejects non-shadow widgets", () => {
  const Plain = Html.component({
    name: "StyledPlain",
    props: Schema.Struct({ ...widgetProps }),
    model: Schema.Struct({}),
  }).make({
    init: () => ({}),
    view: (h) => h.span.children("ok"),
  });

  assert.throws(
    () =>
      defineWidget(`lf-effect-${++tags}`, Plain, {
        styles: ":host { display: block; }",
      }),
    /styles requires shadow: true/,
  );

  const stringTag = `lf-effect-${++tags}`;
  defineWidget(stringTag, Plain, {
    shadow: true,
    styles: "@layer lf-base { :host { display: block; } }",
  });
  const first = document.createElement(stringTag);
  const second = document.createElement(stringTag);
  assert.equal(first.shadowRoot?.adoptedStyleSheets.length, 1);
  assert.equal(
    first.shadowRoot?.adoptedStyleSheets[0],
    second.shadowRoot?.adoptedStyleSheets[0],
  );
});

test("widgetProps.state schema accepts WidgetState objects and undefined, and rejects non-objects", () => {
  const Props = Schema.Struct({ ...widgetProps });
  const isProps = Schema.is(Props);
  assert.equal(isProps({}), true);
  assert.equal(isProps({ state: undefined }), true);
  assert.equal(
    isProps({
      state: {
        choose: {
          action: "choose",
          value: ["a"],
          detail: { value: ["a"] },
          undoable: true,
          available: true,
          unavailable: null,
        },
      },
    }),
    true,
  );
  assert.equal(isProps({ state: null }), false);
  assert.equal(isProps({ state: "not-a-state" }), false);
});

test("declare() cleanup withdraws only keys it still owns and notifies layout for non-preview keys", async () => {
  /** @type {(() => void)[]} */
  const cleanups = [];
  const Install = Mount.make(
    "InstallDeclared",
    { args: { label: Schema.String } },
    (node, _initial, changes) =>
      Effect.gen(function* () {
        yield* Stream.runForEach(changes, ({ label }) =>
          Effect.sync(() => {
            cleanups.push(
              declare(node, {
                lfPreview: () => ({ name: label }),
                lfWord: () => label,
              }),
            );
          }),
        );
        return Component.noop;
      }),
  );
  const View = Html.component({
    name: "DeclaredOwnership",
    props: Schema.Struct({ ...widgetProps, label: Schema.String }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.onMount(Install({ label: h.props.label })),
  });
  const label = fact("first");
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, View, {
    inputs: (_element, { get }) => ({ label: get(label.atom) }),
  });
  const el =
    /** @type {HTMLElement & {lfPreview?: () => unknown, lfWord?: () => unknown}} */ (
      document.createElement(tag)
    );
  let layouts = 0;
  el.addEventListener("lf-layout", () => {
    layouts += 1;
  });
  document.body.append(el);
  try {
    await settled();
    assert.deepEqual(el.lfPreview?.(), { name: "first" });
    assert.equal(el.lfWord?.(), "first");

    // Re-declare with a new label, then run the older cleanup: replacement stays intact.
    label.set("second");
    await settled();
    assert.equal(cleanups.length, 2);
    assert.deepEqual(el.lfPreview?.(), { name: "second" });
    const layoutsBefore = layouts;
    cleanups[0]();
    assert.deepEqual(el.lfPreview?.(), { name: "second" });
    assert.equal(el.lfWord?.(), "second");
    assert.equal(layouts, layoutsBefore);

    // Running the owning cleanup withdraws both keys and fires lf-layout for lfWord.
    cleanups[1]();
    assert.equal(el.lfPreview, undefined);
    assert.equal(el.lfWord, undefined);
    assert.equal(layouts, layoutsBefore + 1);
  } finally {
    el.remove();
  }
});

test("the updates of one task say change once, and an equal value in a fresh object says nothing", async () => {
  const big = "x".repeat(20_000);
  const { el, said } = held();
  document.body.append(el);
  try {
    await settled();
    said.length = 0;
    el.state = { decide: { text: big } };
    el.at = 1;
    el.at = 2;
    await settled();
    assert.equal(said.length, 1);
    assert.deepEqual(said[0], [{ text: big }, 2]);
    const heldDecision = el.decision;
    // A fresh wrapper around the same large string is the value the element held.
    el.state = { decide: { text: big } };
    await settled();
    assert.equal(said.length, 1);
    assert.equal(el.decision, heldDecision);
  } finally {
    el.remove();
  }
});

const KeptMessage = UiSchema.TaggedEnum({
  Toggled: {},
  Rested: { on: Schema.Boolean },
  Typed: { file: Schema.String, text: Schema.String },
  Closed: { file: Schema.String },
});
// A widget that keeps a choice, a value it keeps only while it rests, and a draft for
// each file, and starts from what the tab kept of each.
const Keeper = Html.component({
  name: "Keeper",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    wrap: Schema.Boolean,
    resting: Schema.Boolean,
    drafts: Schema.Record(Schema.String, Schema.String),
  }),
  message: KeptMessage,
  reads: reports(({ wrap, resting, drafts }) => ({
    wrap,
    atRest: resting ? wrap : undefined,
    drafts,
  })),
}).make({
  init: ({ props }) => ({
    wrap: props.kept?.wrap === true,
    resting: true,
    drafts: /** @type {Record<string, string>} */ (props.kept?.drafts ?? {}),
  }),
  update: {
    Toggled: ($) => $.evolve({ wrap: !$.model.wrap }),
    Rested: ($, { on }) => $.evolve({ resting: on }),
    Typed: ($, { file, text }) =>
      $.evolve({ drafts: { ...$.model.drafts, [file]: text } }),
    Closed: ($, { file }) => {
      const { [file]: _closed, ...drafts } = $.model.drafts;
      return $.evolve({ drafts });
    },
  },
  subscriptions: () => [MemberSets()],
  view: (h, model) =>
    h.button
      .on("click", KeptMessage.Toggled())
      .children(model.wrap ? "wrapped" : "plain"),
});
const keeperMembers = {
  wrap: { kept: true },
  atRest: { kept: true },
  drafts: { kept: true },
  // Sends the component a message, as a script's set does.
  send: { set: (/** @type {any} */ message) => message },
};
const keeperTag = `lf-effect-${++tags}`;
defineWidget(keeperTag, Keeper, { members: keeperMembers });
/** A keeper under `id`, and the tab's keys it wrote since `written` was last emptied,
 *  each without its tag and id. */
function keeper(/** @type {string} */ id) {
  const el = /** @type {HTMLElement & {send: unknown, wrap: boolean}} */ (
    document.createElement(keeperTag)
  );
  el.id = id;
  /** @type {string[][]} */
  const written = [];
  const { set } = tabStore;
  tabStore.set = (key, value) => {
    const [, at, ...names] = JSON.parse(key);
    if (at === id) written.push(names);
    return set.call(tabStore, key, value);
  };
  const restore = () => {
    tabStore.set = set;
    el.remove();
  };
  document.body.append(el);
  return { el, written, restore };
}
const keptNames = Object.keys(keeperMembers).filter((name) => name !== "send");

test("a kept member is kept as an update leaves it another value, never as its root starts, and the next root starts from it", async () => {
  const { el, written, restore } = keeper("keeps");
  let changes = 0;
  el.addEventListener("change", () => changes++);
  try {
    await settled();
    assert.deepEqual(written, []);
    assert.deepEqual(keptMembers(el, keptNames), {});
    // The component's own message.
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    await settled();
    assert.deepEqual(keptMembers(el, keptNames), { wrap: true, atRest: true });
    // The tab is a kept member's reader, so the element tells no other of it.
    assert.equal(changes, 0);
    el.remove();
    await settled();
    written.length = 0;
    document.body.append(el);
    await settled();
    assert.equal(el.querySelector("button")?.textContent, "wrapped");
    assert.equal(el.wrap, true);
    // The values a root starts with are the tab's own, so it writes none.
    assert.deepEqual(written, []);
  } finally {
    restore();
  }
});

test("a kept member that gives undefined keeps what the tab holds", async () => {
  const { el, restore } = keeper("rests");
  try {
    await settled();
    el.send = KeptMessage.Toggled();
    await settled();
    assert.equal(keptMembers(el, ["atRest"]).atRest, true);
    el.send = KeptMessage.Rested({ on: false });
    el.send = KeptMessage.Toggled();
    await settled();
    assert.deepEqual(keptMembers(el, ["wrap", "atRest"]), {
      wrap: false,
      atRest: true,
    });
    el.send = KeptMessage.Rested({ on: true });
    await settled();
    assert.equal(keptMembers(el, ["atRest"]).atRest, false);
  } finally {
    restore();
  }
});

test("a kept record is kept an entry to a key, so an update writes the entries it changed and no other", async () => {
  const { el, written, restore } = keeper("drafts");
  const typed = async (/** @type {string} */ file, /** @type {string} */ text) => {
    written.length = 0;
    el.send = KeptMessage.Typed({ file, text });
    await settled();
    return [...written];
  };
  try {
    await settled();
    // A new entry writes itself, then the member's own key, which lists the entries.
    assert.deepEqual(await typed("a.md", "one"), [
      ["kept", "drafts", "a.md"],
      ["kept", "drafts"],
    ]);
    assert.deepEqual(await typed("b.md", "two"), [
      ["kept", "drafts", "b.md"],
      ["kept", "drafts"],
    ]);
    // Typing in one file moves that file's words alone.
    assert.deepEqual(await typed("b.md", "two more"), [["kept", "drafts", "b.md"]]);
    assert.deepEqual(await typed("b.md", "two more"), []);
    written.length = 0;
    el.send = KeptMessage.Closed({ file: "a.md" });
    await settled();
    assert.deepEqual(written, [
      ["kept", "drafts", "a.md"],
      ["kept", "drafts"],
    ]);
    assert.deepEqual(keptMembers(el, ["drafts"]), { drafts: { "b.md": "two more" } });
    // The next root starts from the entries, and its first change writes one of them.
    el.remove();
    await settled();
    document.body.append(el);
    await settled();
    assert.deepEqual(await typed("c.md", "three"), [
      ["kept", "drafts", "c.md"],
      ["kept", "drafts"],
    ]);
    assert.deepEqual(keptMembers(el, ["drafts"]), {
      drafts: { "b.md": "two more", "c.md": "three" },
    });
  } finally {
    restore();
  }
});

test("an element with no id keeps nothing", async () => {
  const el = /** @type {HTMLElement & {send: unknown}} */ (
    document.createElement(keeperTag)
  );
  const before = tabStore.keys().length;
  document.body.append(el);
  try {
    await settled();
    el.send = KeptMessage.Toggled();
    await settled();
    assert.equal(tabStore.keys().length, before);
  } finally {
    el.remove();
  }
});

test("a set a script made before the root stood is kept, and nothing else the root starts with", async () => {
  const el = /** @type {HTMLElement & {send: unknown}} */ (
    document.createElement(keeperTag)
  );
  el.id = "ahead";
  el.send = KeptMessage.Toggled();
  document.body.append(el);
  try {
    await settled();
    assert.equal(el.querySelector("button")?.textContent, "wrapped");
    // `drafts`, which the message left as the root started it, is not written.
    assert.deepEqual(keptMembers(el, keptNames), { wrap: true, atRest: true });
  } finally {
    el.remove();
  }
});

test("a kept member that reads a prop is kept as the prop moves it, and a member reads the props the view holds", async () => {
  /** @type {unknown} */
  let drawnFrom;
  /** @type {unknown} */
  let readFrom;
  const Noted = Html.component({
    name: "Noted",
    props: Schema.Struct({
      ...widgetProps,
      note: Schema.String,
      list: Schema.Array(Schema.Number),
    }),
    model: Schema.Struct({ presses: Schema.Number }),
    message: BumpMessage,
    reads: reports((_model, props) => {
      readFrom = props;
      return { note: props.note };
    }),
  }).make({
    init: () => ({ presses: 0 }),
    update: { Bumped: ($) => $.evolve({ presses: $.model.presses + 1 }) },
    view: (h) => {
      drawnFrom = h.props;
      return h.button.on("click", BumpMessage.Bumped()).children(h.props.note);
    },
  });
  const note = fact("authored");
  const again = fact(0);
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, Noted, {
    // A fresh, equal list at each reading, as an inputs reading of the page gives.
    inputs: (_element, { get }) => (
      void get(again.atom),
      { note: get(note.atom), list: [1, 2] }
    ),
    members: { note: { kept: true } },
  });
  const el = /** @type {HTMLElement & {note: string}} */ (document.createElement(tag));
  el.id = "noted";
  document.body.append(el);
  try {
    await settled();
    // What the root started with is not written.
    assert.deepEqual(keptMembers(el, ["note"]), {});
    note.set("revised");
    await settled();
    assert.equal(el.note, "revised");
    assert.deepEqual(keptMembers(el, ["note"]), { note: "revised" });
    // The inputs read again to equal props, which Effect UI doesn't take: the root
    // holds the props it held, and those are the ones the member is given.
    again.set(1);
    await settled();
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    await settled();
    assert.equal(readFrom, drawnFrom);
  } finally {
    el.remove();
  }
});

test("RecordAction supports draft delivery, strips draft from lf-action, and rejects draft with attempt", async () => {
  const { leafServices, RecordAction } = await import("/runtime/host/leaf-services.js");
  const { mounted, setMounted } = await import("/runtime/host/mounted.js");
  const previousApp = mounted();
  const el = document.body.appendChild(document.createElement("div"));
  /** @type {Array<{ detail: Record<string, unknown>, answer: (ok: boolean) => void }>} */
  const actions = [];
  let nextOutcome = true;
  el.addEventListener("lf-action", (event) => {
    const detail = /** @type {CustomEvent} */ (event).detail;
    actions.push({ detail, answer: () => {} });
    /** @type {any} */ (event).delivery = Promise.resolve(
      nextOutcome ? { id: "e1" } : null,
    );
  });

  const runRecord = (args) =>
    Effect.runPromise(
      Effect.flatMap(RecordAction, (record) => record(args)).pipe(leafServices(el)),
    );

  try {
    // Passing both draft and attempt fails before dispatching lf-action.
    await assert.rejects(
      runRecord({
        verb: "edit",
        detail: { value: "x" },
        draft: "edit:plan",
        attempt: "a1",
      }),
      /either draft or attempt/,
    );
    assert.equal(actions.length, 0);

    // Off Leaf (no mounted app), draft mode returns unrecorded without dispatching.
    setMounted(null);
    assert.equal(
      await runRecord({ verb: "edit", detail: { value: "x" }, draft: "edit:plan" }),
      "unrecorded",
    );
    assert.equal(actions.length, 0);

    // Admitted draft delivery strips `draft` and supplies the draft's own `attempt`.
    let retained = { text: "New words" };
    setMounted({
      ...(previousApp ?? {}),
      draft: () => ({
        read: () => retained,
        send: async (_ready, dispatch) => {
          if (!retained) return false;
          const delivered = await dispatch("draft-attempt-1");
          return Boolean(delivered);
        },
      }),
    });
    nextOutcome = true;
    assert.equal(
      await runRecord({
        verb: "edit",
        detail: { value: "New words" },
        says: "Edited plan",
        draft: "edit:plan",
      }),
      "admitted",
    );
    assert.equal(actions.length, 1);
    assert.deepEqual(actions[0].detail, {
      verb: "edit",
      detail: { value: "New words" },
      says: "Edited plan",
      attempt: "draft-attempt-1",
    });
    assert.equal("draft" in actions[0].detail, false);

    // Refused delivery while draft still holds words returns "refused".
    nextOutcome = false;
    assert.equal(
      await runRecord({
        verb: "edit",
        detail: { value: "New words" },
        draft: "edit:plan",
      }),
      "refused",
    );
    assert.equal(actions.length, 2);

    // Another tab already cleared the draft before claim -> "unrecorded" with no dispatch.
    retained = null;
    assert.equal(
      await runRecord({
        verb: "edit",
        detail: { value: "New words" },
        draft: "edit:plan",
      }),
      "unrecorded",
    );
    assert.equal(actions.length, 2);
  } finally {
    el.remove();
    setMounted(previousApp);
  }
});

test("HoldPresentation supports until: 'arrived' alongside 'presented' under the same key", async () => {
  const { mounted, setMounted } = await import("/runtime/host/mounted.js");
  const { arrivalsOutstanding, deferredArrival } =
    await import("/runtime/readings/presentation.js");
  const previousApp = mounted();

  const DualHoldWidget = Html.component({
    name: "DualHoldWidget",
    props: Schema.Struct({
      ...widgetProps,
      holdPresented: Schema.Boolean,
      holdArrived: Schema.Boolean,
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    subscriptions: ({ props }) => [
      props.holdPresented && HoldPresentation(),
      props.holdArrived && HoldPresentation(undefined, { until: "arrived" }),
    ],
    view: (h) => h.span.children("ok"),
  });

  // In a Story, both subscriptions coexist with distinct identities and need no service.
  Effect.gen(function* () {
    const story = yield* Story.make(DualHoldWidget, {
      holdPresented: true,
      holdArrived: true,
    });
    assert.deepEqual(story.subscriptions, ["HoldPresentation", "HoldArrival"]);
  }).pipe(Effect.scoped, Effect.runSync);

  setMounted({ ...(previousApp ?? {}), deferredArrival });
  const holdPresented = fact(true);
  const holdArrived = fact(true);
  const tag = `lf-effect-${++tags}`;
  defineWidget(tag, DualHoldWidget, {
    inputs: (_element, { get }) => ({
      holdPresented: get(holdPresented.atom),
      holdArrived: get(holdArrived.atom),
    }),
  });
  const el = document.createElement(tag);
  /** @type {Array<{ settled: boolean }>} */
  const presentedHolds = [];
  el.addEventListener("pending-task", (event) => {
    const entry = { settled: false };
    Promise.resolve(/** @type {any} */ (event).complete).then(() => {
      entry.settled = true;
    });
    presentedHolds.push(entry);
  });

  const before = arrivalsOutstanding();
  document.body.append(el);
  try {
    // `presented` dispatches one pending-task; `arrived` registers with deferredArrival only.
    assert.equal(presentedHolds.length, 1);
    assert.equal(arrivalsOutstanding(), before + 1);

    // Releasing `presented` leaves `arrived` outstanding.
    holdPresented.set(false);
    await settled();
    assert.equal(presentedHolds[0].settled, true);
    assert.equal(arrivalsOutstanding(), before + 1);

    // Releasing `arrived` settles the deferred arrival.
    holdArrived.set(false);
    await settled();
    assert.equal(arrivalsOutstanding(), before);

    // Re-enabling `arrived` and removing the element settles on root close.
    holdArrived.set(true);
    await settled();
    assert.equal(arrivalsOutstanding(), before + 1);
    el.remove();
    await settled();
    assert.equal(arrivalsOutstanding(), before);
  } finally {
    el.remove();
    setMounted(previousApp);
  }
});

test("a writable member takes each set in the order made, ones made before its root stood included", async () => {
  const el = /** @type {HTMLElement & {send: unknown, drafts: unknown}} */ (
    document.createElement(keeperTag)
  );
  el.send = KeptMessage.Typed({ file: "a.md", text: "one" });
  el.send = KeptMessage.Typed({ file: "a.md", text: "two" });
  document.body.append(el);
  try {
    await settled();
    assert.deepEqual(el.drafts, { "a.md": "two" });
    el.send = KeptMessage.Typed({ file: "a.md", text: "three" });
    el.send = KeptMessage.Typed({ file: "a.md", text: "four" });
    await settled();
    assert.deepEqual(el.drafts, { "a.md": "four" });
  } finally {
    el.remove();
  }
});

// A change's report reaches the element in the flush the change queues, so the root
// closes past that flush (effect-widget.js, Members). This fails where Effect UI stops
// reporting inside a flush it queues with `queueMicrotask` as the change is made.
test("a change made in the task that removes the element is kept, before it leaves or after", async () => {
  const { el, restore } = keeper("leaving");
  try {
    await settled();
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    el.remove();
    await settled();
    assert.deepEqual(keptMembers(el, keptNames), { wrap: true, atRest: true });
    document.body.append(el);
    await settled();
    el.remove();
    el.send = KeptMessage.Typed({ file: "last.md", text: "the last words" });
    await settled();
    assert.deepEqual(keptMembers(el, keptNames), {
      wrap: true,
      atRest: true,
      drafts: { "last.md": "the last words" },
    });
  } finally {
    restore();
  }
});

test("Contribute translates scope when, route controls/badges/when, Html.Ref targets, earlier-sibling insertions, and rejects chrome-only fields", async () => {
  const { readAtom } = await import("/runtime/base/state-atom.js");
  const { sameDrawn } = await import("/runtime/base/command-declaration.js");
  const { reflectFirstScopes, paintKeys } =
    await import("/runtime/dom/keyboard/scopes.js");
  const { dispatchKey } = await import("/runtime/dom/keyboard/dispatch.js");
  const { controlKeys, paintCoreControls } =
    await import("/runtime/dom/keyboard/control-keys.js");

  const ActionBtn = Html.ref("Probe.action", "button");
  const BadgeSeat = Html.ref("Probe.badge", "span");
  const RowRef = Html.ref("Probe.row", "button");
  // Derived Row.at(id) refs with matching keys compare equal in sameDrawn.
  assert.equal(
    sameDrawn({ control: RowRef.at("a") }, { control: RowRef.at("a") }),
    true,
  );
  assert.equal(
    sameDrawn({ control: RowRef.at("a") }, { control: RowRef.at("b") }),
    false,
  );

  const ProbeMsg = UiSchema.TaggedEnum({ FiredRef: {} });
  const scopeLive = fact(false);
  const prepended = fact(false);
  const badField = fact(false);
  const fired = [];
  const Probe = Html.component({
    name: "ContributeContractProbe",
    props: Schema.Struct({
      ...widgetProps,
      scopeLive: Schema.Boolean,
      prepended: Schema.Boolean,
      badField: Schema.Boolean,
    }),
    model: Schema.Struct({}),
    message: ProbeMsg,
  }).make({
    init: () => ({}),
    update: {
      FiredRef: ($) => {
        fired.push("ref");
        return $.model;
      },
    },
    view: (h) =>
      h.div
        .onMount(
          Contribute({
            keys: {
              title: "Probe",
              when: h.props.scopeLive,
              rows: [
                {
                  id: "probe.ref-action",
                  title: "Ref action",
                  keys: ["x"],
                  control: ActionBtn,
                  bindingBadge: BadgeSeat,
                  ...(h.props.badField ? { /** @type {any} */ touch: false } : {}),
                },
                {
                  id: "probe.routed",
                  title: "Routed",
                  keys: ["r"],
                  routes: [
                    {
                      id: "probe.routed.one",
                      title: "Route one",
                      binding: "r",
                      when: true,
                      control: ".target-btn",
                      bindingBadge: ".target-badge",
                    },
                  ],
                },
              ],
            },
          }),
        )
        .children(
          h.button
            .ref(ActionBtn)
            .on("click", ProbeMsg.FiredRef())
            .children("Act", h.span.ref(BadgeSeat)),
          h.props.prepended
            ? h.button.key("first").class("target-btn").children("First")
            : null,
          h.button.key("second").class("target-btn").children("Second"),
          h.span.class("target-badge"),
        ),
  });

  const tag = `lf-contribute-probe-${++tags}`;
  defineWidget(tag, Probe, {
    inputs: (_, { get }) => ({
      scopeLive: get(scopeLive.atom),
      prepended: get(prepended.atom),
      badField: get(badField.atom),
    }),
  });
  const el = /** @type {any} */ (document.createElement(tag));
  document.body.append(el);
  const errors = [];
  const onFail = (/** @type {Event} */ e) => {
    e.stopPropagation();
    errors.push(/** @type {ErrorEvent} */ (e).message);
  };
  el.addEventListener("error", onFail);
  try {
    await settled();
    reflectFirstScopes();
    paintKeys();
    paintCoreControls();

    const refBtn = /** @type {HTMLButtonElement} */ (el.querySelector("button"));
    refBtn.focus();
    // Scope starts with `when: false` — neither key runs or advertises.
    assert.equal(el.lfCommands.when(readAtom), false);
    assert.deepEqual(controlKeys(refBtn), []);
    assert.equal(dispatchKey(new window.KeyboardEvent("keydown", { key: "x" })), false);

    // Flip scope `when: true` — translates boolean without throwing and activates ref + route.
    scopeLive.set(true);
    await settled();
    reflectFirstScopes();
    paintKeys();
    paintCoreControls();
    assert.equal(el.lfCommands.when(readAtom), true);
    assert.deepEqual(controlKeys(refBtn), [["x"]]);
    assert.equal(dispatchKey(new window.KeyboardEvent("keydown", { key: "x" })), true);
    assert.deepEqual(fired, ["ref"]);

    // Route `control` and `bindingBadge` selector strings resolve to elements, not raw strings.
    const route = el.lfCommands.rows[1].routes[0];
    assert.equal(typeof route.when, "function");
    assert.equal(route.when(readAtom), true);
    const secondBtn = el.querySelectorAll(".target-btn")[0];
    assert.equal(route.control(readAtom), secondBtn);
    assert.equal(route.bindingBadge(readAtom), el.querySelector(".target-badge"));

    // Prepending an earlier matching sibling updates drawnControls instead of staying pinned.
    prepended.set(true);
    await settled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const firstBtn = el.querySelectorAll(".target-btn")[0];
    assert.notEqual(firstBtn, secondBtn);
    assert.equal(el.lfCommands.rows[1].routes[0].control(readAtom), firstBtn);

    // Schema rejects chrome-only excess fields (e.g. `touch: false`) and keeps prior scope.
    const priorScope = el.lfCommands;
    badField.set(true);
    await settled();
    assert.equal(el.lfCommands, priorScope);
    assert.equal(errors.length > 0, true);
  } finally {
    el.removeEventListener("error", onFail);
    el.remove();
  }
});

test("Contribute resolves swapped Html.Refs, normalizes function routes, rejects route handlers, and respects Escape and custom disabled controls", async () => {
  const { DeclareKeys, keys, reflectFirstScopes, reflectKeys, paintKeys } =
    await import("/runtime/dom/keyboard/scopes.js");
  const { dispatchKey } = await import("/runtime/dom/keyboard/dispatch.js");
  const { paintCoreControls } = await import("/runtime/dom/keyboard/control-keys.js");
  const { pageScope } = await import("/runtime/dom/keyboard/register.js");
  const { mountRepaint } = await import("/runtime/dom/repaint.js");
  const { mountChrome } = await import("/runtime/readings/effect-root.js");

  const nextPaint = () =>
    new Promise((resolve) =>
      window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)),
    );

  const ActiveBtn = Html.ref("Swap.active", "button");
  const swapped = fact(false);
  const routeLive = fact(false);
  const badRoute = fact(false);
  const clicked = [];
  const tag = `lf-test-swap-${++tags}`;
  const SwapMsg = UiSchema.TaggedEnum({ Clicked: { which: Schema.String } });
  // Reused scope object across renders: swapping ActiveBtn must still refresh
  // aria-keyshortcuts through the normal repaint path.
  const reusedKeys = {
    title: "Swap probe",
    rows: [
      {
        id: "swap.act",
        title: "Act",
        keys: ["x"],
        control: ActiveBtn,
      },
      {
        id: "swap.fn-routes",
        title: "Fn routes",
        keys: ["y"],
        routes: (get) => [
          {
            id: "swap.fn-route",
            title: "Fn route",
            binding: "y",
            control: ActiveBtn,
            when: get(routeLive.atom),
          },
        ],
      },
    ],
  };
  const Swap = Html.component({
    name: "SwapProbe",
    props: Schema.Struct({
      ...widgetProps,
      swapped: Schema.Boolean,
      badRoute: Schema.Boolean,
    }),
    model: Schema.Struct({}),
    message: SwapMsg,
  }).make({
    init: () => ({}),
    update: {
      Clicked: ($, { which }) => {
        clicked.push(which);
        return $.model;
      },
    },
    view: (h) =>
      h.div
        .onMount(
          Contribute({
            keys: h.props.badRoute
              ? {
                  title: "Swap probe",
                  rows: [
                    {
                      id: "swap.bad-routes",
                      title: "Bad routes",
                      keys: ["y"],
                      routes: [
                        {
                          id: "swap.bad-route",
                          title: "Bad route",
                          binding: "y",
                          control: ActiveBtn,
                          run: () => {},
                        },
                      ],
                    },
                  ],
                }
              : reusedKeys,
          }),
        )
        .children(
          (h.props.swapped ? h.button : h.button.ref(ActiveBtn))
            .key("a")
            .on("click", SwapMsg.Clicked({ which: "a" }))
            .children("A"),
          (h.props.swapped ? h.button.ref(ActiveBtn) : h.button)
            .key("b")
            .on("click", SwapMsg.Clicked({ which: "b" }))
            .children("B"),
        ),
  });
  defineWidget(tag, Swap, {
    inputs: (_, { get }) => ({
      swapped: get(swapped.atom),
      badRoute: get(badRoute.atom),
    }),
  });
  const el = /** @type {any} */ (document.createElement(tag));
  document.body.append(el);
  const errors = [];
  const onFail = (/** @type {Event} */ e) => {
    e.stopPropagation();
    errors.push(/** @type {ErrorEvent} */ (e).message);
  };
  el.addEventListener("error", onFail);
  mountRepaint([reflectFirstScopes, paintCoreControls, reflectKeys]);
  try {
    await settled();
    const [btnA, btnB] = [...el.querySelectorAll("button")];
    btnA.focus();
    await nextPaint();
    assert.equal(btnA.getAttribute("aria-keyshortcuts"), "x");
    assert.equal(btnB.getAttribute("aria-keyshortcuts"), null);
    assert.equal(dispatchKey(new window.KeyboardEvent("keydown", { key: "x" })), true);
    assert.deepEqual(clicked, ["a"]);

    // Swapping Html.Ref between two connected buttons while reusing the same `keys`
    // object updates dispatch AND moves aria-keyshortcuts through normal repaint.
    swapped.set(true);
    await settled();
    await nextPaint();
    assert.equal(btnA.getAttribute("aria-keyshortcuts"), null);
    assert.equal(btnB.getAttribute("aria-keyshortcuts"), "x");
    assert.equal(dispatchKey(new window.KeyboardEvent("keydown", { key: "x" })), true);
    assert.deepEqual(clicked, ["a", "b"]);

    // Reusing the same `keys` object on DeclareKeys also moves aria-keyshortcuts on ref swap.
    const ChromeBtn = Html.ref("ChromeSwap.active", "button");
    const chromeClicked = [];
    const ChromeMsg = UiSchema.TaggedEnum({ Clicked: { which: Schema.String } });
    const reusedChromeKeys = {
      title: "Chrome swap",
      rows: [
        {
          id: "chrome.swap",
          title: "Chrome act",
          keys: ["q"],
          control: ChromeBtn,
        },
      ],
    };
    const ChromeSwap = Html.component({
      name: "ChromeSwapProbe",
      props: Schema.Struct({ swapped: Schema.Boolean }),
      model: Schema.Struct({}),
      message: ChromeMsg,
    }).make({
      init: () => ({}),
      update: {
        Clicked: ($, { which }) => {
          chromeClicked.push(which);
          return $.model;
        },
      },
      view: (h) =>
        h.div.onMount(DeclareKeys({ keys: reusedChromeKeys })).children(
          (h.props.swapped ? h.button : h.button.ref(ChromeBtn))
            .key("ca")
            .on("click", ChromeMsg.Clicked({ which: "ca" }))
            .children("CA"),
          (h.props.swapped ? h.button.ref(ChromeBtn) : h.button)
            .key("cb")
            .on("click", ChromeMsg.Clicked({ which: "cb" }))
            .children("CB"),
        ),
    });
    const chromeHost = document.createElement("div");
    document.body.append(chromeHost);
    const chromeRoot = mountChrome(ChromeSwap, chromeHost);
    try {
      await chromeRoot.draw({ swapped: false });
      const [cBtnA, cBtnB] = [...chromeHost.querySelectorAll("button")];
      cBtnA.focus();
      await nextPaint();
      assert.equal(cBtnA.getAttribute("aria-keyshortcuts"), "q");
      assert.equal(cBtnB.getAttribute("aria-keyshortcuts"), null);
      await chromeRoot.draw({ swapped: true });
      await nextPaint();
      assert.equal(cBtnA.getAttribute("aria-keyshortcuts"), null);
      assert.equal(cBtnB.getAttribute("aria-keyshortcuts"), "q");
      assert.equal(
        dispatchKey(new window.KeyboardEvent("keydown", { key: "q" })),
        true,
      );
      assert.deepEqual(chromeClicked, ["cb"]);
    } finally {
      chromeRoot.close();
      chromeHost.remove();
    }
    btnA.focus();
    await nextPaint();

    // Function-valued routes normalize boolean `when` and `Html.Ref` targets.
    assert.equal(dispatchKey(new window.KeyboardEvent("keydown", { key: "y" })), false);
    routeLive.set(true);
    await settled();
    assert.equal(dispatchKey(new window.KeyboardEvent("keydown", { key: "y" })), true);
    assert.deepEqual(clicked, ["a", "b", "b"]);

    // Static route schema rejects `run` handlers (dispatch reads handlers on the row).
    const prior = el.lfCommands;
    badRoute.set(true);
    await settled();
    assert.equal(el.lfCommands, prior);
    assert.equal(errors.length > 0, true);

    // Function-valued routes also reject `run` and retire old watched selectors as
    // their returned targets change.
    const { bindDrawnScope, drawnControls } =
      await import("/runtime/base/command-declaration.js");
    const host = document.createElement("div");
    for (let i = 1; i <= 5; i++) {
      const b = document.createElement("button");
      b.className = `s${i}`;
      host.append(b);
    }
    document.body.append(host);
    let activeIdx = 1;
    let returnBadRun = false;
    let tracked = null;
    const makeControls = () => (tracked ??= drawnControls(host));
    try {
      const bound = bindDrawnScope(
        {
          title: "Dynamic routes",
          rows: [
            {
              id: "probe.dyn",
              title: "Dynamic",
              keys: ["d"],
              routes: () =>
                returnBadRun
                  ? [{ id: "probe.dyn.bad", title: "Bad", run: () => {} }]
                  : [
                      {
                        id: `probe.dyn.${activeIdx}`,
                        title: "Step",
                        control: `.s${activeIdx}`,
                      },
                    ],
            },
          ],
        },
        host,
        makeControls,
        () => {},
      );
      const routesFn = /** @type {(get: any) => any[]} */ (bound.rows[0].routes);
      for (let i = 1; i <= 5; i++) {
        activeIdx = i;
        const list = routesFn((atom) => atom);
        list[0].control(() => 0);
      }
      const queried = [];
      const origQuery = host.querySelector.bind(host);
      host.querySelector = (sel) => {
        queried.push(sel);
        return origQuery(sel);
      };
      host.setAttribute("aria-label", "changed");
      await settled();
      assert.deepEqual(queried, [".s5"]);
      returnBadRun = true;
      assert.throws(() => routesFn((atom) => atom), /run or runKey/);
    } finally {
      tracked?.stop();
      host.remove();
    }

    // Focused control's Escape is withheld from aria-keyshortcuts when an outer Escape
    // wins OR when an inner Escape scope is pending unread input.
    const escBtn = document.createElement("button");
    document.body.append(escBtn);
    keys(escBtn, "Local escape", [
      { id: "probe.local-esc", title: "Local", keys: ["Escape"], run: () => {} },
    ]);
    let previewOpen = false;
    let previewReady = true;
    const removePreview = pageScope("preview", {
      when: () => previewOpen,
      ready: () => previewReady,
      escape: "inner",
      rows: [
        {
          id: "probe.preview-esc",
          title: "Close preview",
          keys: ["Escape"],
          touch: false,
          run: () => {},
        },
      ],
    });
    try {
      escBtn.focus();
      reflectFirstScopes();
      paintCoreControls();
      reflectKeys();
      assert.equal(escBtn.getAttribute("aria-keyshortcuts"), "Escape");
      previewOpen = true;
      paintKeys();
      paintCoreControls();
      reflectKeys();
      assert.equal(escBtn.getAttribute("aria-keyshortcuts"), null);
      // Pending inner Escape scope also withholds Escape from the focused control.
      previewReady = false;
      paintKeys();
      paintCoreControls();
      reflectKeys();
      assert.equal(escBtn.getAttribute("aria-keyshortcuts"), null);
    } finally {
      removePreview();
      escBtn.remove();
    }

    // A non-form custom element exposing `disabled = false` inside a disabled fieldset stays live.
    const fieldset = document.createElement("fieldset");
    fieldset.disabled = true;
    const custom = /** @type {any} */ (document.createElement("div"));
    custom.tabIndex = 0;
    custom.disabled = false;
    let customRan = 0;
    fieldset.append(custom);
    document.body.append(fieldset);
    keys(custom, "Custom", [
      {
        id: "probe.custom-disabled",
        title: "Custom",
        keys: ["z"],
        control: custom,
        run: () => customRan++,
      },
    ]);
    try {
      reflectFirstScopes();
      custom.focus();
      assert.equal(
        dispatchKey(new window.KeyboardEvent("keydown", { key: "z" })),
        true,
      );
      assert.equal(customRan, 1);
    } finally {
      fieldset.remove();
    }
  } finally {
    mountRepaint([]);
    el.removeEventListener("error", onFail);
    el.remove();
  }
});
