/* How an Effect UI view draws a key sequence (`KeySequence`, dom/keyboard/key-sequence.js):
   one group a listener hears by its words, each key a cap of its own, a step's
   alternatives apart, and the steps the user has pressed marked. How the caps look is
   chrome.css's, and a browser's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene } from "@effect/ui/testing";
import { Effect, Html, Schema } from "/vendor/effect-ui.js";
import { render } from "/vendor/lit.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import {
  KeySequence,
  keySequenceModel,
  keySequenceTemplate,
  progressSteps,
} from "/runtime/dom/keyboard/key-sequence.js";

// Draws `steps`, and where `id` is set, adds what a surface chains onto the group: the
// id, and the class labelled keys wear.
const Keys = Html.component({
  name: "Keys",
  props: Schema.Struct({
    steps: Schema.Array(Schema.Any),
    id: Schema.optional(Schema.String),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const keys = KeySequence(h, keySequenceModel(h.props.steps));
    return h.props.id === undefined ? keys : keys.class("lf-key-label").id(h.props.id);
  },
});

/** @param {object[]} steps */
const drawn = (steps) =>
  Effect.gen(function* () {
    const s = yield* Scene.make(Keys, { steps });
    const group = s.get(Locator.attr("role", "group"));
    return {
      group: group.attrs,
      caps: s
        .all(Locator.tag("kbd"))
        .map(({ attrs, children }) => [
          children?.map(({ text }) => text).join(""),
          attrs?.["data-lf-sequence-step-state"],
          attrs?.["data-lf-key-or"] !== undefined,
          attrs?.["aria-hidden"],
        ]),
    };
  }).pipe(Effect.scoped, Effect.runSync);

test("a sequence is one group named by its words, the steps pressed so far marked", () => {
  const { group, caps } = drawn(progressSteps(["g", "t", "a"], ["g", "t"]));
  assert.equal(group?.class, "lf-binding-sequence");
  assert.equal(group?.["aria-label"], "g then t then a");
  assert.deepEqual(caps, [
    ["g", "pressed", false, "true"],
    ["t", "pressed", false, "true"],
    ["a", "neutral", false, "true"],
  ]);
});

// While Lit views still draw keys, both forms draw the same nodes, so chrome.css's rules
// and every reader of the caps find one shape.
test("the Effect UI form draws the nodes the Lit form draws", () => {
  const steps = [
    ...progressSteps(["g"], ["g"]),
    { text: "z / ⌘z", keys: ["z", "⌘z"], spoken: "z / ⌘z", state: "neutral" },
  ];
  /** @param {{ id?: string, label?: boolean }} options */
  const both = (options) =>
    Effect.gen(function* () {
      const lit = document.createElement("div");
      render(keySequenceTemplate(keySequenceModel(steps), options), lit);
      const effect = document.createElement("div");
      yield* mountRoot(
        Keys,
        { steps, ...(options.id ? { id: options.id } : {}) },
        effect,
        {
          key: "keys",
        },
      );
      return [shape(effect), shape(lit)];
    }).pipe(Effect.scoped, Effect.runSync);
  // Each element as its tag, its attributes in any order, and its elements and text.
  /** @param {Node} node @returns {unknown} */
  const shape = (node) =>
    node instanceof Element
      ? [
          node.localName,
          Object.fromEntries(
            [...node.attributes].map(({ name, value }) => [name, value]).sort(),
          ),
          [...node.childNodes].flatMap((child) =>
            child.nodeType === Node.COMMENT_NODE ? [] : [shape(child)],
          ),
        ]
      : node.textContent;
  const [plain, plainLit] = both({});
  assert.deepEqual(plain, plainLit);
  const [labelled, labelledLit] = both({ id: "keys", label: true });
  assert.deepEqual(labelled, labelledLit);
});

test("a step's alternatives each take a cap, apart from the first, and are said with or", () => {
  const { group, caps } = drawn([
    { text: "z / ⌘z", keys: ["z", "⌘z"], spoken: "z / ⌘z", state: "neutral" },
  ]);
  assert.equal(group?.["aria-label"], "z or ⌘z");
  assert.deepEqual(caps, [
    ["z", "neutral", false, "true"],
    ["⌘z", "neutral", true, "true"],
  ]);
});
