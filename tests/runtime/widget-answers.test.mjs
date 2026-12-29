/* What a widget that asks says of its question (`question`): the default rule over the
   user's acts in force (`holdsState`), lf-options' own `static answered`, and the word
   the runtime reads for a gesture (`widgetAnswered`), which the gesture carries from the
   transition that takes it. Each counts only what the user's gestures hold, never a
   value the markup holds, so the browser and the server read one word. The words an
   answer is said in follow the widget's state they are worded from
   (`answerWordsWith`). */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { readAtom } from "/runtime/base/state-atom.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { indexSource, pageSourceAtom } from "/runtime/state/page-source.js";
import { registerWidgetMeta, widgetMetaAtom } from "/runtime/state/widget-output.js";
import { stageAuthoredStates } from "/runtime/records/projection/authored.js";
import { stageWidgetDescriptors } from "/runtime/records/widget-descriptors.js";
import { holdsState } from "/runtime/state/projection/model.js";
import { applicationState, readApplication } from "/runtime/state/semantic-state.js";
import { createSemanticApplication } from "/runtime/state/semantic-application.js";
import { widgetAnswered } from "/runtime/records/questions/answer.js";

const packaged = JSON.parse(
  readFileSync(
    new URL("../../packages/default/registry.json", import.meta.url),
    "utf8",
  ),
);
// Composition writes each verb's default `unit` (`complete_declarations`).
for (const tag of ["lf-options", "lf-draft"])
  for (const spec of Object.values(packaged[tag].verbs)) spec.unit ??= "widget";
// Two plain widgets that ask, one whose class says its own word and one that leaves it
// to the default rule, and one that asks nothing. Plain elements need no mounted
// application, so the runtime's reading of each can be asked here.
const asking = {
  attributes: {
    properties: { pick: { type: "string" }, ready: { type: "boolean" } },
    required: ["id"],
  },
  content: "markup",
  verbs: { pick: { unit: "widget", record: { kind: "value", attr: "pick" } } },
  question: { answer: "pick" },
};
const { question: _question, ...quiet } = asking;
adoptRegistry({
  $layer: { identity: "widget-answers" },
  "lf-options": packaged["lf-options"],
  "lf-option": packaged["lf-option"],
  "lf-draft": packaged["lf-draft"],
  "lf-test-says": asking,
  "lf-test-plain": asking,
  "lf-test-quiet": quiet,
  "lf-test-words": asking,
});
const saysAnswered = (/** @type {unknown} */ _state, /** @type {any} */ source) =>
  Object.hasOwn(source.attrs, "ready");
registerWidgetMeta("lf-test-says", { answered: saysAnswered });
// A widget that words its answer from its state, as lf-options words an option the user
// added.
registerWidgetMeta("lf-test-words", {
  answerWords(_value, _source, state) {
    return `Picked ${state.pick?.value ?? "nothing"}`;
  },
});
await import("../../packages/default/widgets/lf-options.js");
const { answered } = /** @type {{ answered: Function }} */ (
  readAtom(widgetMetaAtom("lf-options"))
);

const MARKUP =
  '<lf-options id="one"><lf-option id="a" selected>A</lf-option>' +
  '<lf-option id="b">B</lf-option></lf-options>' +
  '<lf-options id="several" multiple><lf-option id="c" selected>C</lf-option>' +
  '<lf-option id="d">D</lf-option></lf-options>' +
  '<lf-draft id="note" required><pre>Dear team,</pre></lf-draft>';

/** The page's markup, captured as Leaf captures it before upgrade, out of the
 * document so no group upgrades. */
function captured() {
  const template = document.createElement("template");
  template.innerHTML = `<main>${MARKUP}</main>`;
  const main = /** @type {Element} */ (template.content.firstElementChild);
  const sources = indexSource(walkSource(main)).byId;
  return { main, sources, states: stageAuthoredStates(main) };
}

test("a pick only the markup holds answers nothing, by either rule", () => {
  try {
    const { sources, states } = captured();
    const one = /** @type {NonNullable<ReturnType<typeof states.get>>} */ (
      states.get("one")
    );
    const several = /** @type {NonNullable<ReturnType<typeof states.get>>} */ (
      states.get("several")
    );
    const note = /** @type {NonNullable<ReturnType<typeof states.get>>} */ (
      states.get("note")
    );
    // The authored capture holds the markup's picks and words, as no action does.
    assert.deepEqual(one.state.choose, {
      action: null,
      value: ["a"],
      detail: { value: ["a"] },
    });
    assert.equal(answered(one.state, sources.get("one")), false);
    assert.equal(answered(several.state, sources.get("several")), false);
    assert.equal(holdsState(one, "choose"), false);
    assert.equal(holdsState(note, "edit"), false);
  } finally {
    document.body.replaceChildren();
  }
});

test("a pick the user made answers a single choice, and only Done a multiple one", () => {
  const pick = (/** @type {string[]} */ value) => ({
    action: "choose",
    value,
    detail: { value },
  });
  const done = { action: "answer", value: "answer", detail: {} };
  const template = document.createElement("template");
  template.innerHTML = "<lf-options></lf-options><lf-options multiple></lf-options>";
  const [one, several] = walkSource(template.content);
  assert.equal(answered({ choose: pick(["a"]) }, one), true);
  // A pick the user emptied answers nothing.
  assert.equal(answered({ choose: pick([]) }, one), false);
  assert.equal(answered({ choose: pick(["c", "d"]) }, several), false);
  assert.equal(answered({ choose: pick(["c"]), answer: done }, several), true);
  assert.equal(answered({ choose: pick([]), answer: done }, several), true);
});

test("the default rule reads the user's acts in force at the verb its question names", () => {
  const specs = new Map([
    ["edit", { unit: "widget", record: { kind: "body" } }],
    ["choose", { unit: "widget" }],
    ["move", { unit: "card", record: { kind: "position" } }],
  ]);
  const widget = (/** @type {Record<string, unknown>} */ state) =>
    /** @type {Parameters<typeof holdsState>[0]} */ ({ state, specs });
  const edited = (/** @type {string} */ value) => ({
    edit: { action: "edit", value, detail: { value } },
  });
  assert.equal(holdsState(widget(edited("Green room.")), "edit"), true);
  assert.equal(holdsState(widget(edited("")), "edit"), false);
  assert.equal(
    holdsState(
      widget({ choose: { action: "choose", value: "choose", detail: {} } }),
      "choose",
    ),
    true,
  );
  assert.equal(
    holdsState(widget({ choose: { action: null, value: null, detail: {} } }), "choose"),
    false,
  );
  const moved = {
    value: {},
    ranks: {},
    units: { "card-a": { action: "move" } },
  };
  assert.equal(holdsState(widget({ move: moved }), "move"), true);
  assert.equal(holdsState(widget({ move: { ...moved, units: {} } }), "move"), false);
  assert.equal(holdsState(widget({}), "edit"), false);
});

/** Capture `markup` in the page, as Leaf does before upgrade. */
function capturePage(/** @type {string} */ markup) {
  document.body.innerHTML = markup;
  documentRuntime.registry.set(pageSourceAtom, walkSource(document.body));
  const descriptors = stageWidgetDescriptors(document.body);
  applicationState.identify(1);
  applicationState.captureDocument({
    ...readApplication().document,
    authored: stageAuthoredStates(document.body),
    descriptors,
  });
}

test("the runtime asks a widget that asks for its word, and one that asks nothing for none", () => {
  try {
    capturePage(
      '<lf-test-says id="says" pick="x"></lf-test-says>' +
        '<lf-test-says id="ready" ready></lf-test-says>' +
        '<lf-test-plain id="plain" pick="x"></lf-test-plain>' +
        '<lf-test-quiet id="quiet" pick="x"></lf-test-quiet>',
    );
    const asked = (/** @type {string} */ id, /** @type {string | null} */ tag) =>
      widgetAnswered(id, tag, readApplication);
    // A class that says has its word read, whatever the default rule would say.
    assert.equal(asked("says", "lf-test-says"), false);
    assert.equal(asked("ready", "lf-test-says"), true);
    // The default rule speaks for a class that says nothing, and the markup's value
    // counts for nothing.
    assert.equal(asked("plain", "lf-test-plain"), false);
    // A widget that asks nothing says nothing, nor one nothing names the kind of; one
    // whose kind is named where no descriptor is captured still says.
    assert.equal(asked("quiet", "lf-test-quiet"), undefined);
    assert.equal(asked("missing", null), undefined);
    assert.equal(asked("missing", "lf-test-plain"), false);
  } finally {
    document.body.replaceChildren();
  }
});

// Each lf-options verb as composition stamps it (`$states`): one the user writes, so a
// gesture on it draws in the widget's state.
const STAMPED = {
  $states: {
    "lf-options": Object.fromEntries(
      Object.keys(packaged["lf-options"].verbs).map((verb) => [
        verb,
        { writer: "user", definition: { origin: "lf-options", verb } },
      ]),
    ),
  },
};

test("a gesture carries the word its widget says of the state the gesture leaves", () => {
  try {
    document.body.innerHTML = MARKUP;
    documentRuntime.registry.set(pageSourceAtom, walkSource(document.body));
    const app = createSemanticApplication();
    app.identify(1);
    app.captureDocument({
      ...app.peek().document,
      registry: STAMPED,
      authored: stageAuthoredStates(document.body),
      descriptors: stageWidgetDescriptors(document.body),
    });
    const send = (/** @type {any} */ event) =>
      app.enqueue(event, "now", { answered: widgetAnswered });
    const act = (
      /** @type {string} */ widget,
      /** @type {string} */ action,
      /** @type {object} */ detail,
      /** @type {string} */ attempt,
    ) => send({ kind: "action", widget, verb: action, detail, revision: 1, attempt });
    // A pick answers a single choice, which the markup's pick never did, and emptying
    // it asks again.
    assert.equal(act("one", "choose", { value: ["b"] }, "p1")?.event.answered, true);
    assert.equal(act("one", "choose", { value: [] }, "p2")?.event.answered, false);
    // A pick on a multiple choice waits for Done, and taking Done back asks again.
    assert.equal(
      act("several", "choose", { value: ["d"] }, "p3")?.event.answered,
      false,
    );
    const done = act("several", "answer", {}, "p4");
    assert.equal(done?.event.answered, true);
    const undo = send({ kind: "undo", undoes: done?.localId, attempt: "u1" });
    assert.equal(undo?.event.answered, false);
  } finally {
    document.body.replaceChildren();
  }
});

test("an answered that throws is the widget's failure, and leaves its question open", async () => {
  /** @type {unknown[]} */
  const failures = [];
  // A listener that hears the failure and sends a gesture of its own.
  const heard = (/** @type {Event} */ event) => {
    failures.push(/** @type {ErrorEvent} */ (event).error);
    applicationState.enqueue(
      { kind: "comment", text: "It broke.", revision: 1, attempt: "after-failure" },
      "now",
    );
  };
  try {
    capturePage('<lf-test-says id="says" ready></lf-test-says>');
    registerWidgetMeta("lf-test-says", {
      answered: () => {
        throw new Error("no word");
      },
    });
    document.addEventListener("error", heard);
    const pick = applicationState.enqueue(
      {
        kind: "action",
        widget: "says",
        verb: "pick",
        detail: { pick: "y" },
        revision: 1,
        attempt: "failing-pick",
      },
      "now",
      { answered: widgetAnswered },
    );
    // The widget would say `ready` answers it; failing, it says nothing, and the
    // gesture says its question is open, so it stays in Questions.
    assert.equal(pick?.event.answered, false);
    await Promise.resolve();
    assert.equal(failures.length, 1);
    assert.match(String(failures[0]), /no word/);
    // The listener's gesture joins the ledger after the pick rather than being lost.
    assert.ok(applicationState.entry("failing-pick"));
    assert.ok(applicationState.entry("after-failure"));
  } finally {
    registerWidgetMeta("lf-test-says", { answered: saysAnswered });
    document.removeEventListener("error", heard);
    applicationState.refuse("failing-pick");
    applicationState.refuse("after-failure");
    document.body.replaceChildren();
  }
});

// A reader of an answer's words that takes `get` follows the widget's state the class
// words them from, as it moves, and the widget's state alone.
test("an answer's words follow the state of the widget that words them", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const { answerWordsWith } = await import("/runtime/records/questions/answer.js");
  const item = /** @type {any} */ ({
    id: "widget:w",
    source: { kind: "widget", id: "w", tag: "lf-test-words" },
    answer: { value: { picked: true } },
  });
  /** @param {string} pick */
  const pickIn = (pick) => {
    document.getElementById("w")?.setAttribute("pick", pick);
    applicationState.captureDocument({
      ...readApplication().document,
      authored: stageAuthoredStates(document.body),
    });
  };
  try {
    capturePage('<lf-test-words id="w" pick="x"></lf-test-words>');
    const words = Atom.make((get) => answerWordsWith(get, item));
    /** @type {string | undefined} */
    let latest;
    const stop = documentRuntime.registry.subscribe(
      words,
      (value) => (latest = value),
      {
        immediate: true,
      },
    );
    try {
      assert.equal(latest, "Picked x");
      pickIn("y");
      assert.equal(latest, "Picked y");
    } finally {
      stop();
    }
  } finally {
    document.body.replaceChildren();
  }
});
