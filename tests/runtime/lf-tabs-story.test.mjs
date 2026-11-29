/* The tab set's update as a story (`Story`, @effect/ui/testing): which panel each
   press, step and reveal opens, when the selection underline travels, and what each
   tab says of its panel, with no page, element or Leaf behind them. What the Mount
   does with an opening, and the drawing on a page, are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import {
  TabSet,
  TabsMessage,
  rowFacts,
} from "../../packages/default/widgets/lf-tabs.js";

/** @param {string} id @param {object} [more] */
const panel = (id, more = {}) => ({
  node: document.createElement("lf-tab"),
  id,
  label: id,
  summary: null,
  group: null,
  face: null,
  changes: 0,
  asked: null,
  ...more,
});

const props = {
  host: document.createElement("lf-tabs"),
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

/** @param {(s: any) => void} story @param {object} [given] */
const tell = (story, given = {}) =>
  Effect.gen(function* () {
    story(yield* Story.make(TabSet, { ...props, ...given }));
  }).pipe(Effect.scoped, Effect.runSync);

test("the set opens on the panel the runtime chose for it", () =>
  tell(
    (s) => {
      assert.equal(s.model.open, "two");
      assert.equal(s.model.cue, "arrival");
    },
    { initialOpen: "two" },
  ));

test("only a pointer's press on the neighbouring tab moves the underline", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true }));
    assert.deepEqual(
      { open: s.model.open, travel: s.model.travel, cue: s.model.cue },
      { open: "two", travel: true, cue: "press" },
    );
    // Two tabs off, the line lands at once.
    s.send(TabsMessage.PressedTab({ id: "one", pointer: false }));
    s.send(TabsMessage.PressedTab({ id: "three", pointer: true }));
    assert.equal(s.model.travel, false);
    // A step repeats, so it never travels, even to the tab beside.
    s.send(TabsMessage.SteppedToTab({ id: "two" }));
    assert.deepEqual(
      { open: s.model.open, travel: s.model.travel, cue: s.model.cue },
      { open: "two", travel: false, cue: "step" },
    );
  }));

test("a reveal opens its panel as travel into it, which the Mount highlights", () =>
  tell((s) => {
    s.send(TabsMessage.RevealedPanel({ id: "three" }));
    assert.deepEqual(
      { open: s.model.open, cue: s.model.cue },
      { open: "three", cue: "reveal" },
    );
  }));

test("a press on the open tab opens nothing new, and still counts as an opening", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true }));
    const { cues } = s.model;
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true }));
    assert.equal(s.model.open, "two");
    // The line keeps travelling to where it was going.
    assert.equal(s.model.travel, true);
    assert.equal(
      s.model.cues,
      cues + 1,
      "the Mount brings the tab back into the strip",
    );
  }));

test("scrolling or resizing the strip ends the underline's travel", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true }));
    s.send(TabsMessage.ScrolledStrip());
    assert.equal(s.model.travel, false);
    s.send(TabsMessage.PressedTab({ id: "three", pointer: true }));
    s.send(TabsMessage.ResizedStrip({ vertical: false, holds: false, over: false }));
    assert.equal(s.model.travel, false);
  }));

test("a press at the strip's edge pages its names and opens nothing", () =>
  tell((s) => {
    s.send(TabsMessage.PressedStripEdge({ to: "end" }));
    assert.deepEqual(
      { open: s.model.open, cue: s.model.cue, cues: s.model.cues },
      { open: "one", cue: "end", cues: 1 },
    );
  }));

test("the strip draws what its last measure found", () =>
  tell((s) => {
    s.send(TabsMessage.ResizedStrip({ vertical: true, holds: true, over: false }));
    assert.deepEqual(
      { vertical: s.model.vertical, holds: s.model.holds, over: s.model.over },
      { vertical: true, holds: true, over: false },
    );
  }));

test("a press naming no panel the set holds opens nothing", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "gone", pointer: true }));
    assert.equal(s.model.open, "one");
    assert.equal(s.model.cues, 0);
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
