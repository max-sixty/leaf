/* The view holder's update as a story (`Story`, effect/ui/testing): which panel each
   act opens, what each tab says of its panel, and which panel a search match counts in,
   with no Leaf page behind them. What each Command does is the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { PageSearch } from "/runtime/annotations/composing/select-mode.js";
import { EMPTY_PAGE_SEARCH } from "/runtime/state/page-search.js";
import { documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import {
  HideDrawer,
  OpenPanel,
  ShowTab,
  TabSearch,
  TabViews,
  TabsMessage,
  rowFacts,
} from "../../packages/default/widgets/lf-tabs.js";
import { EMPTY_SEARCH_COUNTS } from "../../packages/default/widgets/search-counts.js";

/** @param {string | null} activeView */
const setOf = (activeView, ids = ["one", "two", "three"]) => ({
  facts: {
    panels: ids.map((id) => ({ id, label: id })),
    root: false,
    flow: false,
    label: "Views",
    agent: "Claude",
  },
  side: true,
  activeView,
  search: EMPTY_SEARCH_COUNTS,
  children: [],
});

/** Tell a story from the set's arrival. @param {(s: any) => void} story
 * @param {string | null} [activeView] */
const tell = (story, activeView = null) =>
  Effect.gen(function* () {
    const s = yield* Story.make(TabViews, setOf(activeView));
    story(s);
  }).pipe(Effect.scoped, Effect.runSync);

/** @param {any} s @param {string} id @param {string} from @param {string} how */
const opens = (s, id, from, how) =>
  s
    .expectExact(OpenPanel.make(/** @type {any} */ ({ id, from, how, flow: false })))
    .resolve(OpenPanel, Component.noop);

test("a set arrives on the panel Leaf names, else its first", () => {
  tell((s) => opens(s, "one", "", "arrival"));
  tell((s) => opens(s, "two", "", "arrival"), "two");
});

test("a press, a step and a reveal each open their panel from the one that was open", () =>
  tell((s) => {
    opens(s, "one", "", "arrival");
    s.send(TabsMessage.Opened({ id: "two", how: "press" }));
    opens(s, "two", "one", "press");
    s.send(TabsMessage.Opened({ id: "three", how: "step" }));
    opens(s, "three", "two", "step");
    s.send(TabsMessage.Opened({ id: "one", how: "reveal" }));
    opens(s, "one", "three", "reveal");
    s.send(TabsMessage.Opened({ id: "gone", how: "press" })).expectNone();
  }));

test("a press leaves the panel shown, where a revision took the one that was open", () =>
  tell((s) => {
    opens(s, "three", "", "arrival");
    s.props(setOf(null, ["one", "two"]));
    s.send(TabsMessage.Opened({ id: "two", how: "press" }));
    opens(s, "two", "one", "press");
  }, "three"));

test("a reveal, which Leaf's store has made already, still leaves the panel before it", () =>
  tell((s) => {
    opens(s, "one", "", "arrival");
    s.props(setOf("two"));
    s.send(TabsMessage.Opened({ id: "two", how: "reveal" }));
    opens(s, "two", "one", "reveal");
  }, "one"));

test("the drawer puts the user on the open tab, and closes as they leave or it widens", () =>
  tell((s) => {
    opens(s, "one", "", "arrival");
    s.send(TabsMessage.DrawerChanged({ open: true }))
      .expectExact(ShowTab.make({ id: "one", focus: true }))
      .resolve(ShowTab, Component.noop);
    s.send(TabsMessage.LeftDrawer())
      .expectExact(HideDrawer.make())
      .resolve(HideDrawer, Component.noop);
    s.send(TabsMessage.DrawerChanged({ open: false })).expectNone();
    s.send(TabsMessage.Resized())
      .expectExact(HideDrawer.make(), ShowTab.make({ id: "one", focus: false }))
      .resolve(HideDrawer, Component.noop)
      .resolve(ShowTab, Component.noop);
  }));

test("a tab a revision takes away and brings back is no new step", () =>
  tell((s) => {
    opens(s, "one", "", "arrival");
    s.send(TabsMessage.Opened({ id: "two", how: "step" }));
    opens(s, "two", "one", "step");
    s.props(setOf(null));
    assert.equal(s.model.walked.id, "two");
    s.props(setOf(null, ["one", "three"]));
    s.props(setOf(null));
    assert.equal(s.model.walked, null);
  }));

const asked = (counts) => ({
  onUser: 0,
  onAgent: 0,
  open: 0,
  total: 1,
  words: "",
  ...counts,
});

test("a tab says whose turn its panel is, and what it shows only as a mark", () => {
  /** @param {object} given @param {boolean} [side] */
  const row = (given, side = true) => {
    const { answer, icon, description } = rowFacts(
      { id: "item", label: "item", ...given },
      {
        side,
        agent: "Claude",
      },
    );
    return [icon, answer, description];
  };
  const cases = [
    [{}, null, "", ""],
    [{ asked: asked({ onUser: 1, open: 1 }) }, "inbox", "", "To answer"],
    [{ asked: asked({ onAgent: 1, open: 1 }) }, "waiting", "", "Waiting on Claude"],
    [{ asked: asked({ words: "Alpha" }) }, "check", "Alpha", "Answered"],
    [
      { asked: asked({ total: 3, open: 2, onUser: 2 }) },
      "inbox",
      "",
      "To answer. 1 of 3 answered",
    ],
    [{ asked: asked({ total: 2 }) }, "check", "", "All 2 answered"],
    // A thread can need the user after every question has its answer.
    [
      { asked: asked({ words: "Alpha" }), questions: true },
      "inbox",
      "Alpha",
      "To answer",
    ],
    [
      { asked: asked({ total: 2, open: 1, onAgent: 1 }), questions: true },
      "inbox",
      "",
      "To answer. Waiting on Claude. 1 of 2 answered",
    ],
    // A face leaves out the answer's words, which the description then says.
    [
      { face: "<b>a.py</b>", summary: "+1", asked: asked({ words: "Alpha" }) },
      "check",
      "Alpha",
      "+1. Answered. Alpha",
    ],
    [
      { group: "Canary", summary: "Latency", changes: 2 },
      null,
      "",
      "Canary group. 2 changes",
    ],
  ];
  for (const [given, ...says] of cases)
    assert.deepEqual(row(/** @type {object} */ (given)), says);
  assert.deepEqual(
    row({ summary: "Latency", group: "Canary", questions: true }, false),
    ["inbox", "", "Latency. To answer"],
  );
});

test("a search match counts in each panel around it, shadow trees and closed panels included", (t) => {
  const main = document.createElement("main");
  main.innerHTML =
    '<div id="part-a"><p id="a">copper</p><span id="strip">copper</span>' +
    '<div id="tab-1"><p id="t1">copper copper</p></div><div id="tab-2" hidden></div></div>' +
    '<div id="part-b" hidden><p id="b">copper</p></div>';
  document.body.append(main);
  t.after(() => main.remove());
  const shadow = /** @type {Element} */ (main.querySelector("#tab-2")).attachShadow({
    mode: "open",
  });
  shadow.innerHTML = "<p>copper</p>";
  const at = (/** @type {Element | null} */ el) =>
    /** @type {any} */ ({ startContainer: el?.firstChild, startOffset: 0 });
  const matches = [
    ...["#a", "#strip", "#t1", "#t1"].map((id) => at(main.querySelector(id))),
    at(shadow.querySelector("p")),
    at(main.querySelector("#b")),
  ];

  const { registry } = documentRuntimeFor(document);
  const parts = TabSearch.family(["part-a", "part-b"]);
  const inner = TabSearch.family(["tab-1", "tab-2"]);
  const stops = [PageSearch.atom, parts, inner].map((atom) => registry.mount(atom));
  t.after(() => stops.forEach((stop) => stop()));
  /** @param {any} state */
  const search = (state) => registry.getNodes().get(PageSearch.atom)?.setValue(state);

  search({ open: true, query: "copper", finding: false, active: 4, matches });
  assert.deepEqual(registry.get(parts), { open: true, counts: [5, 1], active: 0 });
  assert.deepEqual(registry.get(inner), { open: true, counts: [2, 1], active: 1 });
  search({ open: true, query: "copper", finding: false, active: 5, matches });
  assert.equal(registry.get(parts).active, 1);
  assert.equal(registry.get(inner).active, -1);
  search(EMPTY_PAGE_SEARCH);
  assert.equal(registry.get(parts), EMPTY_SEARCH_COUNTS);
});
