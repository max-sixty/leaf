/* The view holder's update as a story (`Story`, effect/ui/testing): which panel each
   press, step and reveal opens and what it asks to be done with it, when the selection
   underline travels, and what each tab says of its panel, with no page, element or
   Leaf behind them. What each Command does on a page is the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { TitleWhereCut } from "/runtime/lib/tooltip.js";
import { Locator, Story } from "effect/ui/testing";
import { InKeyScope } from "/runtime/dom/keyboard/key-location.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { EMPTY_PAGE_SEARCH, publishPageSearch } from "/runtime/state/page-search.js";
import { documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import { ReadingRegion } from "/runtime/readings/reading-regions.js";
import {
  EMPTY_TAB_SEARCH,
  FocusDrawer,
  FollowStrip,
  HideDrawer,
  OpenPanel,
  PageStrip,
  ShowTab,
  TabSearch,
  TabViews,
  TabsMessage,
  WatchDrawerBar,
  TrackTravel,
  rowFacts,
} from "../../packages/default/widgets/lf-tabs.js";

/** @param {string} id @param {object} [more] */
const panel = (id, more = {}) => ({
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

const defaultPanels = ["one", "two", "three"].map((id) => panel(id));

/** @param {any[]} panels */
const memberNodes = (panels) =>
  panels.map((p) => ({
    tag: "lf-tab",
    key: p.id,
    attrs: { id: p.id, label: p.label, ...(p.group ? { group: p.group } : {}) },
    children: [],
    view: true,
  }));

/** @param {object} given */
const buildStoryInputs = (given = {}) => {
  const panels = given.panels ?? defaultPanels;
  const side = given.side ?? false;
  const children = memberNodes(panels);
  const widgetProps = {
    id: "tabs",
    attrs: {
      id: "tabs",
      ...(side ? { list: "side" } : {}),
    },
    children,
    activeView: given.initialOpen ?? "one",
  };
  const facts = {
    panels,
    root: given.root ?? false,
    flow: given.flow ?? false,
    label: given.label ?? "Views",
    agent: given.agent ?? "Claude",
  };
  const viewProps = {
    panels,
    label: facts.label,
    side,
    flow: facts.flow,
    root: facts.root,
    agent: facts.agent,
    activeView: widgetProps.activeView,
    search: EMPTY_TAB_SEARCH,
    children,
  };
  return { widgetProps, facts, viewProps };
};

/** Resolve the opening the story's last message asked for, after checking which panel
 * it opens, which it leaves and how, each by its panel's id. @param {any} s
 * @param {object} expected */
const opened = (s, expected) => {
  const [{ command }] = s.pending;
  assert.equal(command.name, "OpenPanel");
  const { open, previous = null, how } = /** @type {any} */ (expected);
  assert.equal(command.args.opens, open, "open");
  assert.equal(command.args.left, previous, "previous");
  assert.equal(command.args.how, how, "how");
  s.resolve(OpenPanel, Component.noop);
};

/** Tell a story from the set's arrival, which opens its first panel.
 * @param {(s: any) => void} story @param {object} [given] */
const tell = (story, given = {}) =>
  Effect.gen(function* () {
    const { viewProps } = buildStoryInputs(given);
    const s = yield* Story.make(TabViews, viewProps);
    s.resolve(OpenPanel, Component.noop);
    story(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("the set opens on the panel the runtime chose for it, and dresses its panels", () =>
  Effect.gen(function* () {
    const { viewProps } = buildStoryInputs({ initialOpen: "two" });
    const s = yield* Story.make(TabViews, viewProps);
    assert.equal(s.model.open, "two");
    opened(s, { open: "two", how: "arrival" });
  }).pipe(Effect.scoped, Effect.runSync));

test("a press opens its panel, and only a pointer's on the neighbour moves the underline", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true }));
    opened(s, { open: "two", previous: "one", how: "press" });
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
    opened(s, { open: "two", previous: "one", how: "step" });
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
    opened(s, { open: "three", previous: "one", how: "reveal" });
    assert.equal(s.model.open, "three");
  }));

test("a press on the open tab opens nothing new, and still brings its tab back", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true })).resolve(
      OpenPanel,
      Component.noop,
    );
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true }));
    opened(s, { open: "two", previous: "two", how: "press" });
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

test("scrolling or finishing the transition ends the underline's travel", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true })).resolve(
      OpenPanel,
      Component.noop,
    );
    s.send(TabsMessage.ScrolledStrip());
    assert.equal(s.model.travel, false);
    s.expectNone();
    s.send(TabsMessage.PressedTab({ id: "three", pointer: true })).resolve(
      OpenPanel,
      Component.noop,
    );
    assert.equal(s.model.travel, true);
    s.send(TabsMessage.EndedTravel());
    assert.equal(s.model.travel, false);
    s.expectNone();
  }));

test("a vertical side list never enables underline travel on pointer selection", () =>
  tell(
    (s) => {
      s.send(TabsMessage.PressedTab({ id: "two", pointer: true })).resolve(
        OpenPanel,
        Component.noop,
      );
      assert.equal(s.model.travel, false);
    },
    { side: true },
  ));

test("a resized horizontal strip ends underline travel and keeps its open tab in it", () =>
  tell((s) => {
    s.send(TabsMessage.PressedTab({ id: "two", pointer: true })).resolve(
      OpenPanel,
      Component.noop,
    );
    s.send(TabsMessage.ResizedStrip())
      .expectExact(ShowTab.make({ id: "two" }))
      .resolve(ShowTab, Component.noop);
    assert.equal(s.model.travel, false);
  }));

test("a thin side list's popover drawer opens, steps, and closes on Tab or widen", () =>
  tell(
    (s) => {
      // Native popover toggle opening focuses the open tab inside the drawer.
      s.send(TabsMessage.DrawerChanged({ open: true }))
        .expectExact(FocusDrawer.make({ id: "one" }))
        .resolve(FocusDrawer, Component.noop);
      assert.equal(s.model.drawerOpen, true);

      // Stepping by arrow key switches panels while keeping the drawer open.
      s.send(TabsMessage.SteppedToTab({ id: "two" }));
      opened(s, { open: "two", previous: "one", how: "step" });
      assert.equal(s.model.drawerOpen, true);

      // Leaving the drawer with Tab/Shift+Tab hides the popover.
      s.send(TabsMessage.LeftDrawer())
        .expectExact(HideDrawer.make())
        .resolve(HideDrawer, Component.noop);
      s.send(TabsMessage.DrawerChanged({ open: false })).expectNone();
      s.send(TabsMessage.LeftDrawer()).expectNone();

      // Widening back past the thin cutoff hides an open drawer and shows the open tab.
      s.send(TabsMessage.DrawerChanged({ open: true })).resolve(
        FocusDrawer,
        Component.noop,
      );
      s.send(TabsMessage.DrawerWidened());
      s.expectExact(HideDrawer.make(), ShowTab.make({ id: "two" }))
        .resolve(HideDrawer, Component.noop)
        .resolve(ShowTab, Component.noop);
    },
    { side: true },
  ));

test("a root side list closes its thin drawer when widened back to a side rail", () =>
  tell(
    (s) => {
      s.send(TabsMessage.DrawerChanged({ open: true }))
        .expectExact(FocusDrawer.make({ id: "one" }))
        .resolve(FocusDrawer, Component.noop);
      s.send(TabsMessage.DrawerWidened());
      s.expectExact(HideDrawer.make(), ShowTab.make({ id: "one" }))
        .resolve(HideDrawer, Component.noop)
        .resolve(ShowTab, Component.noop);
    },
    { side: true, root: true, flow: true },
  ));

test("an arrival sync updates the open tab without re-opening or travelling", () =>
  tell((s) => {
    s.send(TabsMessage.SyncedOpen({ id: "two" })).expectNone();
    assert.deepEqual(
      { open: s.model.open, travel: s.model.travel },
      { open: "two", travel: false },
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
const facts = (given, where = { side: true }) =>
  rowFacts(panel("item", given), { agent: "Claude", ...where });

test("a queue row describes its status icon and keeps the answer in its name", () => {
  // Waiting on the user, the line stays empty and On Me's symbol stands at the name.
  assert.deepEqual(pick(facts({ asked: asked({ onUser: 1, open: 1 }) })), {
    answer: "",
    icon: "inbox",
    description: "To answer",
  });
  // The clock's description names the agent.
  assert.deepEqual(pick(facts({ asked: asked({ onAgent: 1, open: 1 }) })), {
    answer: "",
    icon: "waiting",
    description: "On Claude",
  });
  // Answered, the line shows the answer's words, and the description its state.
  assert.deepEqual(pick(facts({ asked: asked({ words: "Alpha" }) })), {
    answer: "Alpha",
    icon: "check",
    description: "Answered",
  });
  // Several, it counts them where the line shows no count.
  assert.deepEqual(pick(facts({ asked: asked({ total: 3, open: 2, onUser: 2 }) })), {
    answer: "",
    icon: "inbox",
    description: "To answer, 1 of 3 answered",
  });
  // An anchored thread waiting on the user marks the row On Me without shifting widget
  // answer progress or hiding an existing widget answer label.
  assert.deepEqual(pick(facts({ onMe: true })), {
    answer: "",
    icon: "inbox",
    description: "To answer",
  });
  assert.deepEqual(pick(facts({ asked: asked({ words: "Alpha" }), onMe: true })), {
    answer: "Alpha",
    icon: "inbox",
    description: "To answer",
  });
  assert.deepEqual(pick(facts({ asked: asked({ total: 2 }), onMe: true })), {
    answer: "",
    icon: "inbox",
    description: "To answer. 2 questions answered",
  });
  assert.deepEqual(pick(facts({ asked: asked({ onUser: 1, open: 1 }), onMe: true })), {
    answer: "",
    icon: "inbox",
    description: "To answer",
  });
  // Horizontal tabs also surface On Me waiting state without reserving an answer line.
  assert.deepEqual(pick(facts({ onMe: true }, { side: false })), {
    answer: "",
    icon: "inbox",
    description: "To answer",
  });
  assert.deepEqual(pick(facts({ onMe: false }, { side: false })), {
    answer: "",
    icon: null,
    description: "",
  });
});

test("a row says its group, its summary where it doesn't show it, and its changes", () => {
  const row = { group: "Canary", summary: "Latency since Monday", changes: 2 };
  // Down a side list the summary stands under the name.
  assert.equal(facts(row).description, "Canary group. 2 changes");
  assert.equal(facts(row).summarized, true);
  // Along a row the tab shows only its name, and only a side list names groups.
  assert.equal(
    facts(row, { side: false }).description,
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
function pick({ answer, icon, description }) {
  return { answer, icon, description };
}

test("Tabs badges matching and active-match panels in a Scene, grouped side lists included", () =>
  Effect.gen(function* () {
    const { viewProps } = buildStoryInputs({
      side: true,
      panels: [
        panel("one", { group: "Alpha", asked: asked({ words: "Alpha" }) }),
        panel("two", { group: "Alpha" }),
        panel("three", { group: "Beta" }),
      ],
    });
    const scene = yield* HtmlScene.make(TabViews, viewProps);
    scene.shared(InKeyScope, false);
    scene.shared(ScopeBindings, {});
    scene.shared(AdvertisesKeys, true);
    scene.resolve(OpenPanel, Component.noop);
    scene.expectMount(FollowStrip({ watchWidth: false }));
    // Side lists omit horizontal-only edges, selection underline, and idle observers.
    assert.equal(scene.all(Locator.className("lf-tabstrip-scroll")).length, 0);
    assert.equal(scene.all(Locator.className("lf-tab-selection")).length, 0);
    // Only an answer line truncates with an ellipsis, so only it mounts TitleWhereCut.
    scene.expectMount(Locator.className("lf-tab-answer"), TitleWhereCut({}));
    // In a side list each panel and the list itself are reading regions immediately.
    for (const id of ["one", "two", "three"])
      scene.expectMount(Locator.attr("id", id), ReadingRegion({ name: "panel" }));
    const [strip] = scene.all(Locator.className("lf-tabstrip"));
    assert.equal(strip.attrs["data-lf-scroll"], "list");
    assert.equal(strip.attrs["aria-orientation"], "vertical");

    // Side lists draw the thin-width queue bar showing the active group, label, and count.
    const [toggle] = scene.all(Locator.className("lf-tabbar-toggle"));
    assert.equal(toggle.attrs["aria-expanded"], "false");
    // The toggle opens this set's own strip, by the id the strip wears.
    assert.ok(toggle.attrs.popovertarget);
    assert.equal(toggle.attrs.popovertarget, strip.attrs.id);
    // Opening the thin drawer mounts the bar width watcher (`layer-stack.js` keeps
    // `aria-expanded` current on `beforetoggle`).
    scene
      .fire(Locator.className("lf-tabstrip"), "toggle", { open: true })
      .resolve(FocusDrawer, Component.noop);
    scene.expectMount(WatchDrawerBar);
    scene
      .mounted(WatchDrawerBar, TabsMessage.DrawerWidened())
      .resolve(HideDrawer, Component.noop)
      .resolve(ShowTab, Component.noop);
    scene.fire(Locator.className("lf-tabstrip"), "toggle", { open: false });
    assert.equal(
      scene.all(Locator.className("lf-tabbar-group"))[0].children[0].text,
      "Alpha",
    );
    assert.equal(
      scene.all(Locator.className("lf-tabbar-label"))[0].children[0].text,
      "one",
    );
    assert.equal(
      scene.all(Locator.className("lf-tabbar-count"))[0].children[0].text,
      "1 / 3",
    );

    // Chips stay mounted with no children so updates touch only attributes (never
    // changing the page's words via childList/characterData mutations).
    const chips = () =>
      scene.all(Locator.className("lf-tab-matches")).map((chip) => ({
        hidden: chip.attrs["aria-hidden"],
        count: chip.attrs["data-lf-tab-matches"],
        tone: chip.attrs["data-lf-tone"],
        match: chip.attrs["data-lf-tab-match"],
        children: chip.children,
      }));
    const descriptions = () =>
      scene
        .all(Locator.attr("role", "tab"))
        .map((tab) => tab.attrs["aria-description"]);

    assert.deepEqual(chips(), [
      {
        hidden: "true",
        count: undefined,
        tone: undefined,
        match: undefined,
        children: [],
      },
      {
        hidden: "true",
        count: undefined,
        tone: undefined,
        match: undefined,
        children: [],
      },
      {
        hidden: "true",
        count: undefined,
        tone: undefined,
        match: undefined,
        children: [],
      },
    ]);

    scene.props({ ...viewProps, search: { open: true, counts: [2, 0, 1], active: 2 } });
    assert.deepEqual(chips(), [
      { hidden: "true", count: "2", tone: "warn", match: "match", children: [] },
      {
        hidden: "true",
        count: undefined,
        tone: undefined,
        match: undefined,
        children: [],
      },
      { hidden: "true", count: "1", tone: "ok", match: "active", children: [] },
    ]);
    assert.deepEqual(descriptions(), [
      "Alpha group. 2 matches. Answered",
      "Alpha group",
      "Beta group. 1 match",
    ]);

    scene.props({ ...viewProps, search: EMPTY_TAB_SEARCH });
    assert.deepEqual(chips(), [
      {
        hidden: "true",
        count: undefined,
        tone: undefined,
        match: undefined,
        children: [],
      },
      {
        hidden: "true",
        count: undefined,
        tone: undefined,
        match: undefined,
        children: [],
      },
      {
        hidden: "true",
        count: undefined,
        tone: undefined,
        match: undefined,
        children: [],
      },
    ]);
    assert.deepEqual(descriptions(), [
      "Alpha group. Answered",
      "Alpha group",
      "Beta group",
    ]);
  }).pipe(Effect.scoped, Effect.runSync));

test("horizontal TabViews watches strip width and only mounts TrackTravel while travelling", () =>
  Effect.gen(function* () {
    const { viewProps } = buildStoryInputs({ side: false });
    const scene = yield* HtmlScene.make(TabViews, viewProps);
    scene.shared(InKeyScope, false);
    scene.shared(ScopeBindings, {});
    scene.shared(AdvertisesKeys, true);
    scene.resolve(OpenPanel, Component.noop);
    scene.expectMount(FollowStrip({ watchWidth: true }));
    for (const id of ["one", "two", "three"])
      scene.expectMount(Locator.attr("id", id), ReadingRegion({ name: "" }));
    assert.equal(scene.all(Locator.className("lf-tabstrip-scroll")).length, 2);
    assert.equal(scene.all(Locator.className("lf-tab-selection")).length, 1);
    scene
      .click(Locator.attr("aria-controls", "two"))
      .resolve(OpenPanel, Component.noop);
    scene.expectMount(TrackTravel);
    scene.mounted(TrackTravel, TabsMessage.EndedTravel());
    assert.equal(
      scene.all(Locator.className("lf-tabstrip"))[0].attrs["data-lf-selection-travel"],
      undefined,
    );
  }).pipe(Effect.scoped, Effect.runSync));

test("TabSearch counts matches across inactive panels, nested sets, shadow trees, and streaming slices", (t) => {
  const main = document.createElement("main");
  main.innerHTML =
    '<lf-tabs id="page-parts" list="side">' +
    '<lf-tab id="part-a" label="Overview">' +
    '<p id="a-prose">copper intro</p>' +
    '<lf-tabs id="inner-tabs">' +
    '<div data-lf-gen="1"><span class="lf-tab-name" id="strip-label">First copper</span></div>' +
    '<lf-tab id="tab-1" label="First copper"><p id="t1-p">copper one and copper two</p></lf-tab>' +
    '<lf-tab id="tab-2" label="Second" data-lf-view hidden><p id="t2-p">plain</p></lf-tab>' +
    '<lf-tab id="tab-3" label="Third" data-lf-view hidden><div id="t3-host"></div></lf-tab>' +
    "</lf-tabs>" +
    "</lf-tab>" +
    '<lf-tab id="part-b" label="Details" data-lf-view hidden><p id="b-prose">copper detail</p></lf-tab>' +
    "</lf-tabs>" +
    '<lf-tabs id="other-tabs">' +
    '<lf-tab id="o1" label="Other"><p>nothing</p></lf-tab>' +
    "</lf-tabs>";
  document.body.append(main);
  t.after(() => {
    publishPageSearch(EMPTY_PAGE_SEARCH);
    main.remove();
  });

  const shadow = /** @type {HTMLElement} */ (
    main.querySelector("#t3-host")
  ).attachShadow({ mode: "open" });
  const shadowP = document.createElement("p");
  shadowP.textContent = "copper shadow";
  shadow.append(shadowP);

  const rangeOn = (/** @type {Node} */ target, start = 0, end = 6) =>
    /** @type {any} */ ({
      startContainer: target,
      startOffset: start,
      endContainer: target,
      endOffset: end,
      collapsed: false,
    });

  const partsEl = /** @type {HTMLElement} */ (main.querySelector("#page-parts"));
  const innerEl = /** @type {HTMLElement} */ (main.querySelector("#inner-tabs"));
  const otherEl = /** @type {HTMLElement} */ (main.querySelector("#other-tabs"));

  const { registry } = documentRuntimeFor(document);
  // Each set's panel ids as `searchScopeFor` builds them, a fresh object per pick.
  /** @param {HTMLElement} host @param {string} selector */
  const scope = (host, selector) => ({
    holderId: host.id,
    panelIds: [...host.querySelectorAll(selector)].map((el) => el.id),
  });
  const partsAtom = TabSearch.family(scope(partsEl, ":scope > lf-tab"));
  const innerAtom = TabSearch.family(scope(innerEl, ":scope > lf-tab"));
  const otherAtom = TabSearch.family(scope(otherEl, ":scope > lf-tab"));
  // An equal scope finds the same member, so a re-pick keeps the set's counts.
  assert.equal(TabSearch.family(scope(partsEl, ":scope > lf-tab")), partsAtom);
  const unsub = [
    registry.mount(partsAtom),
    registry.mount(innerAtom),
    registry.mount(otherAtom),
  ];
  t.after(() => unsub.forEach((stop) => stop()));

  const t1Text = /** @type {Node} */ (main.querySelector("#t1-p")?.firstChild);
  const allMatches = [
    rangeOn(/** @type {Node} */ (main.querySelector("#a-prose")?.firstChild)),
    // Match inside inner-tabs's own generated strip label: must count in part-a, NOT inside tab-1's panel.
    rangeOn(/** @type {Node} */ (main.querySelector("#strip-label")?.firstChild)),
    rangeOn(t1Text, 0, 6),
    rangeOn(t1Text, 15, 21),
    rangeOn(/** @type {Node} */ (shadowP.firstChild)),
    rangeOn(/** @type {Node} */ (main.querySelector("#b-prose")?.firstChild)),
  ];

  // First streaming slice: matches 0..3
  publishPageSearch({
    open: true,
    query: "copper",
    finding: true,
    active: 2,
    matches: allMatches.slice(0, 4),
  });
  assert.deepEqual(registry.get(partsAtom), {
    open: true,
    counts: [4, 0],
    active: 0,
  });
  const innerAt2 = registry.get(innerAtom);
  assert.deepEqual(innerAt2, { open: true, counts: [2, 0, 0], active: 0 });
  assert.equal(registry.get(otherAtom), EMPTY_TAB_SEARCH);

  // Stepping active within tab-1 (match 2 -> 3) returns the exact same object reference.
  publishPageSearch({
    open: true,
    query: "copper",
    finding: true,
    active: 3,
    matches: allMatches.slice(0, 4),
  });
  assert.equal(registry.get(innerAtom), innerAt2);

  // Second streaming slice appends shadow match in inactive tab-3.
  publishPageSearch({
    open: true,
    query: "copper",
    finding: true,
    active: 4,
    matches: allMatches.slice(0, 5),
  });
  const innerAt4 = registry.get(innerAtom);
  assert.deepEqual(innerAt4, { open: true, counts: [2, 0, 1], active: 2 });

  // Third streaming slice appends match in inactive part-b (outside inner-tabs):
  // partsAtom updates while innerAtom keeps the exact same state reference.
  publishPageSearch({
    open: true,
    query: "copper",
    finding: false,
    active: 4,
    matches: allMatches,
  });
  assert.deepEqual(registry.get(partsAtom), {
    open: true,
    counts: [5, 1],
    active: 0,
  });
  assert.equal(registry.get(innerAtom), innerAt4);
  assert.equal(registry.get(otherAtom), EMPTY_TAB_SEARCH);

  // Stepping active into part-b marks part-b active and clears active on inner-tabs.
  publishPageSearch({
    open: true,
    query: "copper",
    finding: false,
    active: 5,
    matches: allMatches,
  });
  assert.deepEqual(registry.get(partsAtom), {
    open: true,
    counts: [5, 1],
    active: 1,
  });
  assert.deepEqual(registry.get(innerAtom), {
    open: true,
    counts: [2, 0, 1],
    active: -1,
  });

  // Closing search returns EMPTY_TAB_SEARCH everywhere.
  publishPageSearch(EMPTY_PAGE_SEARCH);
  assert.equal(registry.get(partsAtom), EMPTY_TAB_SEARCH);
  assert.equal(registry.get(innerAtom), EMPTY_TAB_SEARCH);
});
