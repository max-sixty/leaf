/* The tab set's update as a story (`Story`, @effect/ui/testing): which panel each
   press, step and reveal opens and what it asks to be done with it, when the selection
   underline travels, and what each tab says of its panel, with no page, element or
   Leaf behind them. What each Command does on a page is the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import {
  OpenPanel,
  PageStrip,
  ShowTab,
  TabSet,
  TabsMessage,
  rowFacts,
} from "../../packages/default/widgets/lf-tabs.js";

// A node is the same arg only as itself, as `inputs` marks the panels it reads.
/** @param {string} tag */
const node = (tag) => Equal.byReferenceUnsafe(document.createElement(tag));

/** @param {string} id @param {object} [more] */
const panel = (id, more = {}) => ({
  node: node("lf-tab"),
  id,
  label: id,
  summary: null,
  group: null,
  face: null,
  changes: 0,
  asked: null,
  onMe: false,
  ...more,
});

const props = {
  host: node("lf-tabs"),
  panels: ["one", "two", "three"].map((id) => panel(id)),
  side: false,
  parts: false,
  root: false,
  flow: false,
  back: "ArrowLeft",
  ahead: "ArrowRight",
  label: "Views",
  agent: "Claude",
  initialOpen: "one",
};
const [one, two, three] = props.panels.map((each) => each.node);

/** Resolve the opening the story's last message asked for, after checking which panel
 * it opens, which it leaves and how. Its args hold the set's nodes, which are checked
 * as themselves. @param {any} s @param {object} expected */
const opened = (s, expected) => {
  const [{ command }] = s.pending;
  assert.equal(command.name, "OpenPanel");
  const { open, previous = null, how } = /** @type {any} */ (expected);
  assert.equal(command.args.open, open, "open");
  assert.equal(command.args.previous, previous, "previous");
  assert.equal(command.args.how, how, "how");
  assert.equal(command.args.host, props.host, "host");
  assert.deepEqual(command.args.panels, [one, two, three], "panels");
  s.resolve(OpenPanel, Component.noop);
};

/** Tell a story from the set's arrival, which opens its first panel.
 * @param {(s: any) => void} story @param {object} [given] */
const tell = (story, given = {}) =>
  Effect.gen(function* () {
    const s = yield* Story.make(TabSet, { ...props, ...given });
    s.resolve(OpenPanel, Component.noop);
    story(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("the set opens on the panel the runtime chose for it, and dresses its panels", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(TabSet, { ...props, initialOpen: "two" });
    assert.equal(s.model.open, "two");
    opened(s, { open: two, how: "arrival" });
  }).pipe(Effect.scoped, Effect.runSync));

test("a press opens its panel, and only a pointer's on the neighbour moves the underline", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true }));
    opened(s, { open: two, previous: one, how: "press" });
    assert.deepEqual(
      { open: s.model.open, travel: s.model.travel },
      {
        open: "two",
        travel: true,
      },
    );
    // Two tabs off, the line lands at once.
    s.send(TabsMessage.PressedTab({ id: "one", pointer: false })).resolve(
      OpenPanel,
      Component.noop,
    );
    s.send(TabsMessage.PressedTab({ id: "three", pointer: true })).resolve(
      OpenPanel,
      Component.noop,
    );
    assert.equal(s.model.travel, false);
  }));

test("a step opens its panel as a walk's step, without moving the underline", () =>
  tell((s) => {
    s.send(TabsMessage.SteppedToTab({ id: "two" }));
    opened(s, { open: two, previous: one, how: "step" });
    assert.deepEqual(
      { open: s.model.open, travel: s.model.travel },
      {
        open: "two",
        travel: false,
      },
    );
  }));

test("a reveal opens its panel as travel into it, which highlights its name", () =>
  tell((s) => {
    s.send(TabsMessage.RevealedPanel({ id: "three" }));
    opened(s, { open: three, previous: one, how: "reveal" });
    assert.equal(s.model.open, "three");
  }));

test("a press on the open tab opens nothing new, and still brings its tab back", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true })).resolve(
      OpenPanel,
      Component.noop,
    );
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true }));
    opened(s, { open: two, previous: two, how: "press" });
    // The line keeps travelling to where it was going.
    assert.equal(s.model.travel, true);
  }));

test("a press at the strip's edge pages its names and opens nothing", () =>
  tell((s) => {
    s.send(TabsMessage.PressedStripEdge({ to: "end" }))
      .expectExact(PageStrip.make({ to: "end" }))
      .resolve(PageStrip, Component.noop);
    assert.equal(s.model.open, "one");
  }));

test("scrolling the strip ends the underline's travel", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true })).resolve(
      OpenPanel,
      Component.noop,
    );
    s.send(TabsMessage.ScrolledStrip());
    assert.equal(s.model.travel, false);
    s.expectNone();
  }));

test("a resized strip draws its measure, ends the travel and keeps its open tab in it", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true })).resolve(
      OpenPanel,
      Component.noop,
    );
    s.send(TabsMessage.ResizedStrip({ vertical: true, holds: true, over: false }))
      .expectExact(ShowTab.make({ id: "two" }))
      .resolve(ShowTab, Component.noop);
    assert.deepEqual(
      {
        travel: s.model.travel,
        vertical: s.model.vertical,
        holds: s.model.holds,
        over: s.model.over,
      },
      { travel: false, vertical: true, holds: true, over: false },
    );
  }));

test("a press naming no panel the set holds opens nothing", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "gone", pointer: true }));
    assert.equal(s.model.open, "one");
    s.expectNone();
  }));

const asked = (counts) => ({
  onUser: 0,
  onAgent: 0,
  open: 0,
  total: 1,
  words: "",
  ...counts,
});
const facts = (given, where = { side: true, down: true }) =>
  rowFacts(panel("item", given), { agent: "Claude", ...where });

test("a queue's row says whose turn its question is, on its line or in its name", () => {
  // Waiting on the user, the line stays empty and On Me's symbol stands at the name.
  assert.deepEqual(pick(facts({ asked: asked({ onUser: 1, open: 1 }) })), {
    answer: "",
    waiting: true,
    description: "To answer",
  });
  // The agent's turn is on the line, so the description doesn't say it again.
  assert.deepEqual(pick(facts({ asked: asked({ onAgent: 1, open: 1 }) })), {
    answer: "On Claude",
    waiting: false,
    description: "",
  });
  // Answered, the line shows the answer's words, and the description its state.
  assert.deepEqual(pick(facts({ asked: asked({ words: "Alpha" }) })), {
    answer: "Alpha",
    waiting: false,
    description: "Answered",
  });
  // Several, it counts them where the line shows no count.
  assert.deepEqual(pick(facts({ asked: asked({ total: 3, open: 2, onUser: 2 }) })), {
    answer: "",
    waiting: true,
    description: "To answer, 1 of 3 answered",
  });
  // An anchored thread waiting on the user marks the row On Me without shifting widget
  // answer progress or hiding an existing widget answer label.
  assert.deepEqual(pick(facts({ onMe: true })), {
    answer: "",
    waiting: true,
    description: "To answer",
  });
  assert.deepEqual(pick(facts({ asked: asked({ words: "Alpha" }), onMe: true })), {
    answer: "Alpha",
    waiting: true,
    description: "To answer",
  });
  assert.deepEqual(pick(facts({ asked: asked({ total: 2 }), onMe: true })), {
    answer: "",
    waiting: true,
    description: "To answer. 2 widget questions answered",
  });
  assert.deepEqual(pick(facts({ asked: asked({ onUser: 1, open: 1 }), onMe: true })), {
    answer: "",
    waiting: true,
    description: "To answer",
  });
});

test("a row says its group, its summary where it doesn't show it, and its changes", () => {
  const row = { group: "Canary", summary: "Latency since Monday", changes: 2 };
  // Down a side list the summary stands under the name.
  assert.equal(facts(row).description, "Canary group. 2 changes");
  assert.equal(facts(row).summarized, true);
  // Along a row the tab shows only its name, and only a side list names groups.
  assert.equal(
    facts(row, { side: false, down: false }).description,
    "Latency since Monday. 2 changes",
  );
  // A face shows in place of the name and the summary, so the description says the
  // answer's words the face leaves out.
  assert.equal(
    facts({ face: "<code>a.py</code>", asked: asked({ words: "Alpha" }) }).description,
    "Answered: Alpha",
  );
});

/** @param {ReturnType<typeof rowFacts>} row */
function pick({ answer, waiting, description }) {
  return { answer, waiting, description };
}
