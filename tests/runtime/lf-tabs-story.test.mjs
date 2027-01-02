/* The view switcher's update, exploration invariants, view, `TabFacts`, `rowFacts`,
   `TabSearch`, `<template>` faces, revision persistence, question/withdrawal indicators,
   walk stops, accessible tablist naming, sibling drawer ids, and drawer focus containment
   (`Story`, `Story.explore`, `HtmlPlay`, `mountTree`). Sticky headers, scroll offsets,
   container-query drawers, RTL, and history restoration live in
   `tests/e2e/browser/widgets/tabs.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlLocator } from "effect/ui/html/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { useBoot } from "./boot.mjs";
import { PageSearch } from "/runtime/annotations/composing/page-search.js";
import { EMPTY_PAGE_SEARCH } from "/runtime/state/page-search.js";
import { documentRuntime, documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import { WalkStop } from "/runtime/leaf.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import {
  authoredRootAtom,
  deliveredRoot,
  EMPTY_SOURCE,
  pageSourceAtom,
} from "/runtime/state/page-source.js";
import { freshKey, walkSource } from "/runtime/readings/authored-tree.js";
import {
  FollowStrip,
  HideDrawer,
  OpenPanel,
  ShowTab,
  TabSearch,
  TabViews,
  TabsMessage,
  default as TabsWidget,
  rowFacts,
} from "../../packages/default/widgets/lf-tabs.js";
import { EMPTY_SEARCH_COUNTS } from "../../packages/default/widgets/search-counts.js";
import { sceneTest } from "./effect-test.mjs";
import { drawSettled } from "./mount-tree.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { settled } from "./timing.mjs";
import { servedState, servedWorkListRow } from "../served.mjs";

const { mountTree } = useBoot();

defineTestWidget("lf-tabs", TabsWidget);

const TABS_REGISTRY = {
  $layer: { identity: "lf-tabs-story" },
  $modules: { "lf-tabs": "widgets/lf-tabs.js" },
  "lf-tabs": {
    content: "members",
    views: { members: "lf-tab" },
  },
  "lf-tab": {
    owners: ["lf-tabs"],
    flow: true,
  },
  $states: {},
};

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
  awaitingUser: 0,
  awaitingAgent: 0,
  open: 0,
  total: 1,
  words: "",
  ...counts,
});

test("a tab says whose turn its panel is, and what it shows only as a mark", () => {
  /** @param {object} given @param {boolean} [side] */
  const row = (given, side = true) => {
    const { answer, standing, description } = rowFacts(
      { id: "item", label: "item", ...given },
      {
        side,
        agent: "Claude",
      },
    );
    return [standing, answer, description];
  };
  const cases = [
    [{}, null, "", ""],
    [{ asked: asked({ awaitingUser: 1, open: 1 }) }, "user", "", "Waiting on me"],
    [{ asked: asked({ awaitingAgent: 1, open: 1 }) }, "agent", "", "Waiting on Claude"],
    [{ asked: asked({ words: "Alpha" }) }, "done", "Alpha", "Answered"],
    [
      { asked: asked({ total: 3, open: 2, awaitingUser: 2 }) },
      "user",
      "",
      "Waiting on me. 1 of 3 answered",
    ],
    [{ asked: asked({ total: 2 }) }, "done", "", "All 2 answered"],
    // A thread can need the user after every question has its answer.
    [
      { asked: asked({ words: "Alpha" }), questions: true },
      "user",
      "Alpha",
      "Waiting on me",
    ],
    [
      { asked: asked({ total: 2, open: 1, awaitingAgent: 1 }), questions: true },
      "user",
      "",
      "Waiting on me. Waiting on Claude. 1 of 2 answered",
    ],
    // A face leaves out the answer's words, which the description then says.
    [
      { face: "<b>a.py</b>", summary: "+1", asked: asked({ words: "Alpha" }) },
      "done",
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
    ["user", "", "Latency. Waiting on me"],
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

  search({ open: true, query: "copper", active: 4, matches });
  assert.deepEqual(registry.get(parts), { counts: [5, 1], active: 0 });
  assert.deepEqual(registry.get(inner), { counts: [2, 1], active: 1 });
  search({ open: true, query: "copper", active: 5, matches });
  assert.equal(registry.get(parts).active, 1);
  assert.equal(registry.get(inner).active, -1);
  search(EMPTY_PAGE_SEARCH);
  assert.equal(registry.get(parts), EMPTY_SEARCH_COUNTS);
});

// ---------- Story.explore invariants ----------

test("TabViews Story.explore invariants hold across every message interleaving", () => {
  const validIds = new Set(["one", "two", "three"]);
  const messages = [
    TabsMessage.Opened({ id: "one", how: "press" }),
    TabsMessage.Opened({ id: "two", how: "step" }),
    TabsMessage.Opened({ id: "three", how: "reveal" }),
    TabsMessage.Opened({ id: "gone", how: "press" }),
    TabsMessage.Focused({ id: "two" }),
    TabsMessage.DrawerChanged({ open: true }),
    TabsMessage.DrawerChanged({ open: false }),
    TabsMessage.LeftDrawer(),
    TabsMessage.Wrapped({ wrapped: true }),
    TabsMessage.DirectionRead({ rtl: true }),
    TabsMessage.Resized(),
  ];
  const explored = Story.explore(TabViews, setOf(null), {
    messages,
    commands: [
      [OpenPanel, { success: () => [Component.noop] }],
      [ShowTab, { success: () => [Component.noop] }],
      [HideDrawer, { success: () => [Component.noop] }],
    ],
    transition: ({ before, message, after }) => {
      if (message._tag === "Opened") {
        if (!validIds.has(message.id)) {
          assert.deepEqual(after, before);
        } else if (message.how === "step") {
          assert.equal(after.open, message.id);
          assert.equal(after.walked?.id, message.id);
          assert.equal(after.walked?.step, (before.walked?.step ?? 0) + 1);
        } else {
          assert.equal(after.open, message.id);
          assert.equal(after.walked, null);
        }
      }
    },
    invariant: ({ model, pending }) => {
      assert.ok(validIds.has(model.open), `open=${model.open} must be a valid panel`);
      if (model.walked) {
        assert.ok(validIds.has(model.walked.id));
        assert.ok(model.walked.step >= 1);
      }
      for (const { command } of pending) {
        if (command.name === OpenPanel.key) {
          assert.ok(validIds.has(command.args.id));
        }
      }
    },
    depth: 3,
  });
  assert.ok(explored.states > 40, `explored ${explored.states} TabViews states`);
});

// ---------- HtmlScene: WalkStop, panel tabindex/hidden, grouped runs, bar stepping ----------

const walkMarkup = (markup) => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  return walkSource(template.content, { keyOf: (el) => el.id || freshKey() });
};

test("TabViews mounts WalkStop on keyboard step, clears it on tab press, groups runs, wraps bar steps, and keeps only the open panel focusable and visible", async (t) => {
  const panels = Array.from({ length: 40 }, (_, i) => ({
    id: `view-${i + 1}`,
    label: `View ${i + 1}`,
    group: i < 20 ? "First half" : "Second half",
  }));

  sceneTest(
    TabViews,
    {
      facts: { panels, root: false, flow: false, label: "Views", agent: "Claude" },
      side: true,
      activeView: null,
      search: EMPTY_SEARCH_COUNTS,
    },
    (s) => {
      s.shared(ScopeBindings, {});
      s.shared(AdvertisesKeys, false);
      opens(s, "view-1", "", "arrival");

      // Grouped runs draw headings once per contiguous group.
      assert.deepEqual(
        s.all(Locator.className("lf-tab-group")).map((el) => Locator.textOf(el)),
        ["First half", "Second half"],
      );

      // Stepping via keyboard sets `walked` and mounts `WalkStop` for Tab 2 of 40.
      s.mounted(FollowStrip, TabsMessage.Opened({ id: "view-2", how: "step" }));
      opens(s, "view-2", "view-1", "step");
      s.expectMount(
        WalkStop({
          noun: "Tab",
          position: 2,
          total: 40,
          step: 1,
          list: ["lf-tab-view-1", "lf-tab-view-40"],
        }),
      );
      assert.equal(
        s.get(Locator.attr("aria-controls", "view-2")).attrs["aria-selected"],
        "true",
      );

      // Pressing another tab clears `walked` (unmounts WalkStop).
      s.click(Locator.attr("aria-controls", "view-4"));
      opens(s, "view-4", "view-2", "press");
      assert.throws(() =>
        s.expectMount(
          WalkStop({
            noun: "Tab",
            position: 2,
            total: 40,
            step: 1,
            list: ["lf-tab-view-1", "lf-tab-view-40"],
          }),
        ),
      );

      // Bar "Previous tab" / "Next tab" buttons step and wrap around from view-1 -> view-40.
      s.click(Locator.attr("aria-controls", "view-1"));
      opens(s, "view-1", "view-4", "press");
      s.click(HtmlLocator.role("button", { name: "Previous tab" }));
      opens(s, "view-40", "view-1", "press");
      assert.equal(
        s.get(Locator.attr("aria-controls", "view-40")).attrs["aria-selected"],
        "true",
      );
      s.click(HtmlLocator.role("button", { name: "Next tab" }));
      opens(s, "view-1", "view-40", "press");
      assert.equal(
        s.get(Locator.attr("aria-controls", "view-1")).attrs["aria-selected"],
        "true",
      );
    },
  );

  // Mounted panels: only the open panel has tabindex="0" and no hidden; closed panels have tabindex="-1" and hidden="".
  adoptTabsState({});
  const mounted = await mountTabsMarkup(
    t,
    '<main id="m"><lf-tabs id="queue" list="side">' +
      Array.from(
        { length: 4 },
        (_, i) =>
          `<lf-tab id="item-${i}" label="Item ${i}"><p>Item ${i} prose.</p></lf-tab>`,
      ).join("") +
      "</lf-tabs></main>",
  );
  const tabIndexOf = (i) =>
    mounted.host.querySelector(`#item-${i}`)?.getAttribute("tabindex");
  const hiddenOf = (i) =>
    mounted.host.querySelector(`#item-${i}`)?.hasAttribute("hidden");
  assert.deepEqual([0, 1, 2, 3].map(tabIndexOf), ["0", "-1", "-1", "-1"]);
  assert.deepEqual([0, 1, 2, 3].map(hiddenOf), [false, true, true, true]);

  mounted.host.querySelector('#queue [aria-controls="item-2"]').click();
  await drawSettled();
  assert.deepEqual([0, 1, 2, 3].map(tabIndexOf), ["-1", "-1", "0", "-1"]);
  assert.deepEqual([0, 1, 2, 3].map(hiddenOf), [true, true, false, true]);
});

// ---------- Mounted Tabs: <template> faces, revisions, question outcomes, naming, drawers ----------

let tabsTaken = 9000;
function adoptTabsState({ questions = [] } = {}) {
  adoptRegistry(TABS_REGISTRY);
  const state = servedState({ taken: ++tabsTaken, agent: "Claude" });
  const view = state.browser.views[1];
  view.questions = questions;
  const row = (record) =>
    servedWorkListRow(record, { kind: "question", owner: "user" });
  view.work_lists.questions = questions.filter((q) => q.next_actor === "user").map(row);
  view.work_lists.done = questions.filter((q) => q.next_actor === null).map(row);
  applicationState.identify(1);
  applicationState.adopt(state);
}

async function mountTabsMarkup(t, markup) {
  const host = document.createElement("div");
  document.body.append(host);
  const nodes = walkMarkup(markup);
  documentRuntime.registry.set(pageSourceAtom, nodes);
  const tree = mountTree(host, nodes);
  t.after(async () => {
    tree.close();
    await settled();
    host.remove();
    documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
    adoptTabsState({});
  });
  await drawSettled();
  return {
    host,
    revise: async (nextMarkup) => {
      const nextNodes = walkMarkup(nextMarkup);
      documentRuntime.registry.set(pageSourceAtom, nextNodes);
      tree.revise(nextNodes);
      await drawSettled();
    },
  };
}

test("mounted Tabs renders <template> faces, suppresses summary on faced rows, isolates panel text, and updates on revision", async (t) => {
  const queue = (added) =>
    '<main id="m"><h1 id="title">Review</h1><lf-tabs id="queue" list="side">' +
    '<lf-tab id="plain" label="Overview" summary="What changed">' +
    '<p id="p-plain">Overview.</p></lf-tab>' +
    '<lf-tab id="file" label="README.md" summary="+120 −45 lines">' +
    `<template><code>README.md</code> <span class="added">+${added}</span></template>` +
    '<p id="p-file">The install section.</p></lf-tab></lf-tabs></main>';

  adoptTabsState({});
  const mounted = await mountTabsMarkup(t, queue(120));
  const tabs = () => [...mounted.host.querySelectorAll('#queue [role="tab"]')];

  assert.equal(tabs().length, 2);
  assert.equal(tabs()[1].getAttribute("aria-label"), "README.md");
  assert.equal(tabs()[1].getAttribute("aria-description"), "+120 −45 lines");
  assert.equal(tabs()[1].querySelector("code")?.textContent, "README.md");
  assert.equal(tabs()[1].querySelector(".added")?.textContent, "+120");
  assert.equal(tabs()[1].querySelector(".lf-tab-summary"), null);
  assert.equal(tabs()[0].querySelector(".lf-tab-summary")?.textContent, "What changed");

  // Switching to tab 1 reveals #p-file without leaking template markup into the panel's text.
  tabs()[1].click();
  await drawSettled();
  assert.equal(mounted.host.querySelector("#file")?.hasAttribute("hidden"), false);
  assert.equal(
    mounted.host.querySelector("#file")?.textContent.includes("+120"),
    false,
  );

  // Revision updates the template face live.
  await mounted.revise(queue(130));
  assert.equal(tabs()[1].querySelector(".added")?.textContent, "+130");
});

test("mounted side Tabs distinguishes withdrawn questions from answers and marks newly added questions open", async (t) => {
  const optQuestion = (
    id,
    { answered = false, dropped = false, summary = null } = {},
  ) => ({
    id: `widget:${id}`,
    source: { kind: "widget", id, tag: "lf-options" },
    thread: null,
    message: null,
    prompt: { text: `Question ${id}`, target: id },
    answer: answered ? { event: { id: `ev-${id}` }, summary } : null,
    end: null,
    next_actor: answered || dropped ? null : "user",
    state: answered || dropped ? "ended" : "waiting",
    reason: null,
    outcome: dropped ? "dropped" : answered ? "done" : null,
    answered,
  });

  const markup =
    '<main id="m"><lf-tabs id="queue" list="side">' +
    '<lf-tab id="only" label="Only withdrawn"><div id="only-options"></div></lf-tab>' +
    '<lf-tab id="mixed" label="Answer and withdrawal"><div id="answered-options"></div><div id="withdrawn-options"></div></lf-tab>' +
    "</lf-tabs></main>";

  adoptTabsState({
    questions: [
      optQuestion("only-options"),
      optQuestion("answered-options", { answered: true, summary: "Keep" }),
      optQuestion("withdrawn-options"),
    ],
  });
  const mounted = await mountTabsMarkup(t, markup);
  const rows = () => [...mounted.host.querySelectorAll('#queue [role="tab"]')];

  assert.equal(
    mounted.host.querySelectorAll('#queue [role="tab"] [data-lf-symbol="inbox"]')
      .length,
    2,
  );
  assert.equal(rows()[0].querySelector(".lf-tab-answer"), null);
  assert.equal(rows()[0].getAttribute("aria-description"), "Waiting on me");

  // Withdrawing the two unanswered questions leaves `only` plain (no status mark) and `mixed` checked with "Keep".
  adoptTabsState({
    questions: [
      optQuestion("only-options", { dropped: true }),
      optQuestion("answered-options", { answered: true, summary: "Keep" }),
      optQuestion("withdrawn-options", { dropped: true }),
    ],
  });
  await drawSettled();
  assert.equal(rows()[0].querySelector(".lf-tab-status"), null);
  assert.ok(rows()[1].querySelector('[data-lf-symbol="check"]'));
  assert.equal(rows()[1].querySelector(".lf-tab-answer")?.textContent, "Keep");

  // Revision adding a brand-new question to an empty panel marks its side tab open with inbox.
  adoptTabsState({ questions: [] });
  await mounted.revise(
    '<main id="m"><lf-tabs id="queue" list="side">' +
      '<lf-tab id="first" label="First"><p>Nothing to decide.</p></lf-tab>' +
      '<lf-tab id="last" label="Last"><p id="last-words">Nothing yet.</p></lf-tab>' +
      "</lf-tabs></main>",
  );
  assert.equal(mounted.host.querySelectorAll("#queue .lf-tab-answer").length, 0);
  assert.equal(
    mounted.host.querySelectorAll('#queue [data-lf-symbol="inbox"]').length,
    0,
  );

  adoptTabsState({ questions: [optQuestion("pick")] });
  await mounted.revise(
    '<main id="m"><lf-tabs id="queue" list="side">' +
      '<lf-tab id="first" label="First"><p>Nothing to decide.</p></lf-tab>' +
      '<lf-tab id="last" label="Last"><div id="pick"></div></lf-tab>' +
      "</lf-tabs></main>",
  );
  assert.ok(rows()[1].querySelector('[data-lf-symbol="inbox"]'));
  assert.equal(rows()[0].querySelector(".lf-tab-answer"), null);
});

test("mounted Tabs keeps the active tab through a revision adding a tab, names tablists from page/section/aria-label, separates sibling drawers, and contains drawer focus", async (t) => {
  documentRuntime.registry.set(authoredRootAtom, {
    ...deliveredRoot,
    title: "Kitchen plan",
  });
  t.after(() => {
    documentRuntime.registry.set(authoredRootAtom, deliveredRoot);
  });

  // 1. Keeping the active tab across a revision adding a tab.
  const pageWith = (ids) =>
    '<main id="m"><h1 id="h">Kept tab</h1><lf-tabs id="set">' +
    ids
      .map(
        (id) =>
          `<lf-tab id="${id}" label="${id.toUpperCase()}"><p>${id} words.</p></lf-tab>`,
      )
      .join("") +
    "</lf-tabs></main>";
  adoptTabsState({});
  const mounted = await mountTabsMarkup(t, pageWith(["a", "b"]));
  mounted.host.querySelector('#set [aria-controls="b"]').click();
  await drawSettled();
  assert.equal(mounted.host.querySelector("#b")?.hasAttribute("hidden"), false);
  await mounted.revise(pageWith(["a", "b", "c"]));
  assert.equal(mounted.host.querySelectorAll('#set [role="tab"]').length, 3);
  assert.equal(mounted.host.querySelector("#b")?.hasAttribute("hidden"), false);
  assert.equal(mounted.host.querySelector("#a")?.hasAttribute("hidden"), true);

  // 2. Tablist accessible names from document title, enclosing section heading, and aria-label.
  await mounted.revise(
    '<main id="m"><h1 id="h">Redo the kitchen</h1>' +
      '<lf-tabs id="views"><lf-tab id="view-plan" label="Plan"><p>Cabinets first.</p></lf-tab>' +
      '<lf-tab id="view-costs" label="Costs"><p>Under budget.</p></lf-tab></lf-tabs>' +
      '<section id="finishes"><h2 id="finishes-h">Finishes</h2>' +
      '<lf-tabs id="finish-sets"><lf-tab id="finish-oak" label="Oak"><p>Warm.</p></lf-tab></lf-tabs>' +
      '<lf-tabs id="handle-sets" aria-label="Handles"><lf-tab id="handle-bar" label="Bar"><p>Long.</p></lf-tab></lf-tabs>' +
      "</section></main>",
  );
  const tablistNames = [...mounted.host.querySelectorAll('[role="tablist"]')].map(
    (el) => el.getAttribute("aria-label"),
  );
  assert.deepEqual(tablistNames, ["Kitchen plan", "Finishes", "Handles"]);

  // 3. Two sibling side lists get distinct strip ids matching each toggle's popovertarget,
  //    and opening a drawer moves focus to the open tab ONLY when focus stood inside its set.
  await mounted.revise(
    '<main id="m"><button id="outside" type="button">Outside</button>' +
      '<lf-tabs id="first" list="side"><lf-tab id="first-a" label="First one"><p>One.</p></lf-tab><lf-tab id="first-b" label="First two"><p>Two.</p></lf-tab></lf-tabs>' +
      '<lf-tabs id="second" list="side"><lf-tab id="second-a" label="Second one"><p>One.</p></lf-tab></lf-tabs></main>',
  );
  const firstToggle = mounted.host.querySelector("#first .lf-tabbar-toggle");
  const firstStrip = mounted.host.querySelector("#first > .lf-tabstrip");
  const secondToggle = mounted.host.querySelector("#second .lf-tabbar-toggle");
  const secondStrip = mounted.host.querySelector("#second > .lf-tabstrip");
  assert.ok(firstStrip.id && secondStrip.id && firstStrip.id !== secondStrip.id);
  assert.equal(firstToggle.getAttribute("popovertarget"), firstStrip.id);
  assert.equal(secondToggle.getAttribute("popovertarget"), secondStrip.id);

  // Focus inside #first (on its toggle) + drawer toggle open -> ShowTab focuses open tab #lf-tab-first-a.
  firstToggle.focus();
  const toggleOpen = new Event("toggle");
  Object.defineProperty(toggleOpen, "newState", { value: "open" });
  firstStrip.dispatchEvent(toggleOpen);
  await drawSettled();
  assert.equal(document.activeElement?.getAttribute("aria-controls"), "first-a");

  // Close drawer, move focus to #outside, then open drawer -> ShowTab leaves focus on #outside.
  const toggleClosed = new Event("toggle");
  Object.defineProperty(toggleClosed, "newState", { value: "closed" });
  firstStrip.dispatchEvent(toggleClosed);
  await drawSettled();
  const outside = mounted.host.querySelector("#outside");
  outside.focus();
  firstStrip.dispatchEvent(toggleOpen);
  await drawSettled();
  assert.equal(document.activeElement, outside);
});
