/* `<lf-filter>` and `NumberRange` state-machine, view, mounted DOM, and `Story.explore`
   tests. Real-browser layout, pointer/touch drag, scrolling menus, and engine checks
   live in `tests/e2e/browser/widgets/filter.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { Component } from "/vendor/effect-ui.js";
import { useBoot } from "./boot.mjs";
import { freshKey, walkSource } from "/runtime/readings/authored-tree.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";
import {
  Filter,
  FilterKept,
  FilterScope,
} from "../../packages/default/widgets/lf-filter.js";
import { ANY, NumberRange } from "../../packages/default/widgets/filter-numbers.js";
import { Options } from "../../packages/default/widgets/lf-options.js";
import MinSize from "../fixtures/widgets/min-size-filter.ts";
import { defineTestWidget } from "./test-widgets.mjs";
import { drawSettled } from "./mount-tree.mjs";
import { sceneTest, storyTest } from "./effect-test.mjs";

const { mountTree } = useBoot();

/** Acknowledge passive DOM observer mounts (`Filter.Watch`, `FilterNumbers.Drag`,
 *  `OpaqueMount`) drawn on the current scene view. */
const ackMounts = (s) => {
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.mount) s.expectMount(node.mount);
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  walk(s.view);
};

const emptyCriteria = { query: "", fields: {}, ranges: {}, state: "all" };

const keepFilter = (id, criteria) => FilterKept.set({ id }, criteria);

const applyFilter = (s, id, criteria) => {
  s.expectExact(keepFilter(id, criteria)).resolve(
    keepFilter(id, criteria),
    Component.noop,
  );
  s.shared(FilterKept, criteria);
};

const filterScene = (props, body, initial = emptyCriteria) =>
  sceneTest(Filter, props, (s) => {
    s.shared(FilterKept, initial);
    ackMounts(s);
    return body(s);
  });

const parse = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return walkSource(tpl.content, { keyOf: (el) => el.id || freshKey() });
};

const GALLERY_HTML = `
  <section data-repository="Leaf">
    <h3>Leaf changes</h3>
    <details id="d-preview" data-status="Open">
      <summary>Preview a reply</summary>
      <p>Check the formatting before posting.</p>
    </details>
    <details id="d-comments" data-status="Merged">
      <summary>Keep comments in view</summary>
      <p>During long reviews.</p>
    </details>
  </section>
  <section data-repository="Worktrunk">
    <h3>Worktrunk branches</h3>
    <details id="d-list" data-status="Merged">
      <summary>List open worktrees</summary>
      <p>For each checkout.</p>
    </details>
    <details id="d-prune" data-status="Open">
      <summary>Prune stale branches</summary>
      <p>After merge.</p>
    </details>
  </section>
`;

const RUNS_HTML = (() => {
  const rows = Array.from({ length: 10 }, (_, i) => i + 2)
    .map(
      (n) =>
        `<tr id="run-${n}"><td>Run ${n}</td><td>${n % 2 ? "api" : "web"}</td>` +
        `<td>${n} min</td><td>$${((n - 1) * 1.5).toFixed(2)}</td></tr>`,
    )
    .join("");
  return (
    `<table><thead><tr><th>Run</th><th>Repo</th><th>Duration</th><th>Cost</th></tr></thead>` +
    `<tbody>${rows}<tr id="run-queued"><td>Queued</td><td>api</td><td></td><td></td></tr></tbody></table>`
  );
})();

const facetCheckbox = (field, label) =>
  Locator.inside(
    Locator.make(`label(${label})`, (root) =>
      Locator.elements(root).filter(
        (node) => node.tag === "label" && Locator.textOf(node).includes(label),
      ),
    ),
    Locator.attr("name", `filter-${field}`),
  );

const makeFilterProps = (html, { id = "flt", attrs = {} } = {}) => ({
  id,
  attrs: { id, ...attrs },
  children: parse(html),
});

// ---------- 1. Scene & HtmlPlay: facets, search, Reset, Kept, and <details> preservation ----------

test("Filter combines disjunctive facets, search, Reset, and persists via Kept", () => {
  const props = makeFilterProps(GALLERY_HTML, {
    id: "bg-filter",
    attrs: { by: "Status, Repository" },
  });
  filterScene(props, (s) => {
    const status = HtmlLocator.role("status");
    const search = HtmlLocator.role("searchbox", { name: "Find" });
    const preview = Locator.attr("id", "d-preview");
    const comments = Locator.attr("id", "d-comments");
    const list = Locator.attr("id", "d-list");

    s.expect(status).toHaveText("4 of 4");
    s.expect(preview).toHaveAttribute("hidden", false);

    // Toggle Status=Merged via checkbox -> 2 of 4; hides Open rows, keeps Worktrunk visible.
    const c1 = { ...emptyCriteria, fields: { Status: ["Merged"] } };
    s.change(facetCheckbox("Status", "Merged"), true);
    applyFilter(s, "bg-filter", c1);
    s.expect(status).toHaveText("2 of 4");
    s.expect(preview).toHaveAttribute("hidden", "until-found");
    s.expect(comments).toHaveAttribute("hidden", false);
    s.expect(list).toHaveAttribute("hidden", false);
    s.expect(Locator.attr("data-repository", "Worktrunk")).toHaveAttribute(
      "hidden",
      false,
    );

    // Search "reviews" -> 1 of 4; hides empty Worktrunk section.
    const c2 = { ...c1, query: "reviews" };
    s.type(search, "reviews");
    applyFilter(s, "bg-filter", c2);
    s.expect(status).toHaveText("1 of 4");
    s.expect(comments).toHaveAttribute("hidden", false);
    s.expect(list).toHaveAttribute("hidden", "until-found");
    s.expect(Locator.attr("data-repository", "Worktrunk")).toHaveAttribute(
      "hidden",
      "until-found",
    );

    // Toggle Repository=Worktrunk -> No matches; search "checkout" -> 1 of 4.
    const c3 = {
      ...c2,
      fields: { Status: ["Merged"], Repository: ["Worktrunk"] },
    };
    s.change(facetCheckbox("Repository", "Worktrunk"), true);
    applyFilter(s, "bg-filter", c3);
    s.expect(status).toHaveText("No matches");

    const c4 = { ...c3, query: "checkout" };
    s.type(search, "checkout");
    applyFilter(s, "bg-filter", c4);
    s.expect(status).toHaveText("1 of 4");
    s.expect(list).toHaveAttribute("hidden", false);

    // Clear Repository facet -> keeps Status=Merged + search="checkout".
    const repoClear = Locator.inside(
      Locator.attr("aria-label", "Filter by Repository"),
      Locator.className("lf-filter-menu-clear"),
    );
    const c5 = { ...c4, fields: { Status: ["Merged"] } };
    s.click(repoClear);
    applyFilter(s, "bg-filter", c5);
    // Second click on Clear while empty is a no-op.
    s.click(repoClear).expectNone();

    // Reset restores all 4 rows and empties search.
    s.click(HtmlLocator.role("button", { name: "Reset" }));
    applyFilter(s, "bg-filter", emptyCriteria);
    s.expect(status).toHaveText("4 of 4");
    s.expect(preview).toHaveAttribute("hidden", false);
  });
});

test("hiding and resetting a filter keeps open <details> rows intact in the DOM", async () => {
  adoptRegistry({
    "lf-filter": { content: "markup" },
    $modules: { "lf-filter": "widgets/lf-filter.js" },
  });
  defineTestWidget("lf-filter", Filter);
  sessionStorage.clear();
  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(
    host,
    parse(
      `<lf-filter id="bg-filter" by="Status, Repository">${GALLERY_HTML}</lf-filter>`,
    ),
  );
  try {
    await whenApplicationPresented();
    await drawSettled();
    const details = host.querySelector("#d-preview");
    assert.ok(details);
    details.open = true;

    const merged = [...host.querySelectorAll('input[name="filter-Status"]')].find(
      (input) => input.parentElement?.textContent?.includes("Merged"),
    );
    merged.checked = true;
    merged.dispatchEvent(new Event("change", { bubbles: true }));
    await drawSettled();
    assert.equal(details.getAttribute("hidden"), "until-found");
    assert.equal(details.open, true);

    host.querySelector('button[aria-label="Reset"]')?.click();
    await drawSettled();
    assert.equal(details.hasAttribute("hidden"), false);
    assert.equal(details.open, true);
  } finally {
    tree.close();
    host.remove();
    sessionStorage.clear();
  }
});

// ---------- 2. Scene: numeric Find search (leading zeros, punctuation, fullwidth) ----------

test("a number typed in Find matches numbers starting with it across zero-padding, currency, and NFKC", () => {
  const bookings = [
    ["b-choir", "Choir, 6 March, 09:30, £64.50"],
    ["b-judo", "Judo, 16 March, 10:00, £264"],
    ["b-chess", "Chess, 26 March, 19:30, £1,200"],
    ["b-yoga", "Yoga, 2026-03-06, 18:00, £40"],
  ];
  const html = `<ul>${bookings.map(([id, text]) => `<li id="${id}">${text}</li>`).join("")}</ul>`;
  filterScene(makeFilterProps(html, { id: "hall" }), (s) => {
    const search = HtmlLocator.role("searchbox", { name: "Find" });
    for (const [typed, expected] of [
      ["6 march", ["b-choir"]],
      ["6", ["b-choir", "b-yoga"]],
      ["£26", ["b-judo"]],
      ["9:30", ["b-choir"]],
      ["09:30", ["b-choir"]],
      ["1,200", ["b-chess"]],
      ["６", ["b-choir", "b-yoga"]],
      ["03-06", ["b-yoga"]],
    ]) {
      const next = { ...emptyCriteria, query: typed };
      s.type(search, typed);
      applyFilter(s, "hall", next);
      s.expect(HtmlLocator.role("status")).toHaveText(`${expected.length} of 4`);
      for (const [id] of bookings) {
        s.expect(Locator.attr("id", id)).toHaveAttribute(
          "hidden",
          expected.includes(id) ? false : "until-found",
        );
      }
    }
  });
});

// ---------- 3. Scene: nested <lf-options> ignored; FilterShare only on direct children ----------

test("Filter over rows ignores nested <lf-options> inside <details> or <lf-group> rows", () => {
  const detailsHtml = `
    <details id="r1" data-status="Open"><summary>First row</summary>
      <lf-group id="g1" label="Ship it?"><lf-options id="q1">
        <lf-option id="a1">Yes</lf-option><lf-option id="b1">No</lf-option>
      </lf-options></lf-group>
    </details>
    <details id="r2" data-status="Done"><summary>Second row</summary><p>plain</p></details>
  `;
  filterScene(
    makeFilterProps(detailsHtml, { id: "f-details", attrs: { by: "Status" } }),
    (s) => {
      s.expect(HtmlLocator.role("status")).toHaveText("2 of 2");
      s.expect(HtmlLocator.role("button", { name: "Filter by Status" })).toExist();
      s.expect(HtmlLocator.role("radio", { name: "Selected" })).toHaveCount(0);
      const next = { ...emptyCriteria, query: "second" };
      s.type(HtmlLocator.role("searchbox", { name: "Find" }), "second");
      applyFilter(s, "f-details", next);
      s.expect(HtmlLocator.role("status")).toHaveText("1 of 2");
      s.expect(Locator.attr("id", "r1")).toHaveAttribute("hidden", "until-found");
      s.expect(Locator.attr("id", "r2")).toHaveAttribute("hidden", false);
    },
  );

  const groupsHtml = `
    <lf-group id="g2" data-status="Open">
      <h3>First decision</h3>
      <lf-options id="q2"><lf-option id="a2">Ship</lf-option><lf-option id="b2">Hold</lf-option></lf-options>
    </lf-group>
    <lf-group id="g3" data-status="Done">
      <h3>Second decision</h3>
      <lf-options id="q3"><lf-option id="a3">Keep</lf-option></lf-options>
    </lf-group>
  `;
  filterScene(
    makeFilterProps(groupsHtml, { id: "f-groups", attrs: { by: "Status" } }),
    (s) => {
      s.expect(HtmlLocator.role("status")).toHaveText("2 of 2");
      s.expect(HtmlLocator.role("radio", { name: "Selected" })).toHaveCount(0);
      const next = { ...emptyCriteria, fields: { Status: ["Done"] } };
      s.change(facetCheckbox("Status", "Done"), true);
      applyFilter(s, "f-groups", next);
      s.expect(HtmlLocator.role("status")).toHaveText("1 of 2");
      s.expect(Locator.attr("id", "g2")).toHaveAttribute("hidden", "until-found");
      s.expect(Locator.attr("id", "g3")).toHaveAttribute("hidden", false);
    },
  );
});

// ---------- 4. Story + mounted DOM: two direct <lf-options> kept selection + custom FilterShare + nested filter ----------

test("Filter with two direct <lf-options> freezes heldHidden only once both report and holds newly ticked rows", () => {
  const twoGroupsHtml = `
    <lf-options id="a" multiple no-other>
      <lf-option id="a1" selected data-kind="app">A1</lf-option>
      <lf-option id="a2" data-kind="app">A2</lf-option>
    </lf-options>
    <lf-options id="b" multiple no-other>
      <lf-option id="b1" selected data-kind="cli">B1</lf-option>
      <lf-option id="b2" data-kind="cli">B2</lf-option>
    </lf-options>
  `;
  const repA = [
    [
      { key: "a1", selected: true, attrs: { "data-kind": "app" }, text: "A1" },
      { key: "a2", selected: false, attrs: { "data-kind": "app" }, text: "A2" },
    ],
  ];
  const repB = (b2Selected = false) => [
    [
      { key: "b1", selected: true, attrs: { "data-kind": "cli" }, text: "B1" },
      { key: "b2", selected: b2Selected, attrs: { "data-kind": "cli" }, text: "B2" },
    ],
  ];
  const unselected = { ...emptyCriteria, state: "unselected" };

  // Reload with kept `state: "unselected"`: heldHidden waits until BOTH groups report,
  // hides a1 & b1, and keeps b2 visible when ticked afterward.
  storyTest(
    Filter,
    makeFilterProps(twoGroupsHtml, { id: "two-filter", attrs: { by: "Kind" } }),
    (s) => {
      s.shared(FilterKept, unselected);
      assert.equal(s.model.heldHidden, null);
      s.send({ _tag: "Reported", key: "a", reports: repA }).expectNone();
      assert.equal(s.model.heldHidden, null);

      s.send({ _tag: "Reported", key: "b", reports: repB(false) }).expectNone();
      assert.deepEqual(s.model.heldHidden, ["a1", "b1"]);

      // Ticking b2 updates reports without adding b2 to heldHidden, so b2 stays visible.
      s.send({ _tag: "Reported", key: "b", reports: repB(true) }).expectNone();
      assert.deepEqual(s.model.heldHidden, ["a1", "b1"]);
    },
  );

  // Verify rendered status reflects 2 of 4 · 2 selected -> 2 of 4 · 3 selected via FilterScope events.
  filterScene(
    makeFilterProps(twoGroupsHtml, { id: "two-filter", attrs: { by: "Kind" } }),
    (s) => {
      s.childEmit(FilterScope, "filter-scope-a", {
        _tag: "Collected",
        reports: repA,
      });
      s.childEmit(FilterScope, "filter-scope-b", {
        _tag: "Collected",
        reports: repB(false),
      });
      s.expect(HtmlLocator.role("status")).toHaveText("2 of 4 · 2 selected");
      s.childEmit(FilterScope, "filter-scope-b", {
        _tag: "Collected",
        reports: repB(true),
      });
      s.expect(HtmlLocator.role("status")).toHaveText("2 of 4 · 3 selected");
    },
    unselected,
  );
});

test("mounted custom FilterShare widget (MinSize) and nested <lf-filter> beforematch isolate cleanly", async () => {
  adoptRegistry({
    "lf-filter": { content: "markup" },
    "lf-options": {
      content: "members",
      question: "choose",
      verbs: {
        choose: { record: { kind: "attribute", attr: "selected" }, words: true },
        mark: { record: { kind: "attribute", attr: "selected" }, words: true },
      },
    },
    "lf-option": {},
    "lf-min-size": { content: "markup" },
    $modules: {
      "lf-filter": "widgets/lf-filter.js",
      "lf-options": "widgets/lf-options.js",
      "lf-min-size": "widgets/lf-min-size.js",
    },
  });
  defineTestWidget("lf-filter", Filter);
  defineTestWidget("lf-options", Options);
  defineTestWidget("lf-min-size", MinSize);

  const mount = (html) => {
    const host = document.createElement("div");
    document.body.append(host);
    const tree = mountTree(host, parse(html));
    return {
      host,
      revise: (nextHtml) => tree.revise(parse(nextHtml)),
      close: () => {
        tree.close();
        host.remove();
      },
    };
  };

  // 1. Custom MinSize composes with Options via FilterShare.
  const minSizeHtml = (mediumSelected = false) => `
    <lf-min-size id="size-filter">
      <lf-options id="size-opts" multiple no-other>
        <lf-option id="small" selected data-size="12">Small (12 KB)</lf-option>
        <lf-option id="medium"${mediumSelected ? " selected" : ""} data-size="150">Medium (150 KB)</lf-option>
        <lf-option id="large" selected data-size="800">Large (800 KB)</lf-option>
      </lf-options>
    </lf-min-size>
  `;
  const custom = mount(minSizeHtml(false));
  try {
    await whenApplicationPresented();
    await drawSettled();
    const status = () => custom.host.querySelector('[role="status"]')?.textContent;
    assert.equal(status(), "3 shown · 2 picked");
    custom.host.querySelector("button")?.click();
    await drawSettled();
    assert.equal(status(), "2 shown · 2 picked");
    assert.equal(
      custom.host.querySelector("#small")?.getAttribute("hidden"),
      "until-found",
    );
    assert.equal(custom.host.querySelector("#medium")?.hasAttribute("hidden"), false);
    assert.equal(custom.host.querySelector("#large")?.hasAttribute("hidden"), false);

    // Selecting #medium updates child Options' FilterShare report while MinSize stays filtered.
    custom.revise(minSizeHtml(true));
    await drawSettled();
    assert.equal(status(), "2 shown · 3 picked");
  } finally {
    custom.close();
  }

  // 2. Bubbling `beforematch` in a nested <lf-filter> reveals inner row without affecting outer.
  const nested = mount(`
    <lf-filter id="outer" by="Status">
      <section id="outer-one" data-status="Open"><h3>Outer one</h3>
        <lf-filter id="inner" by="Kind">
          <p id="inner-a" data-kind="a">Inner a</p>
          <p id="inner-b" data-kind="b">Inner b</p>
        </lf-filter>
      </section>
      <section id="outer-two" data-status="Done"><h3>Outer two</h3><p>Plain</p></section>
    </lf-filter>
  `);
  try {
    await whenApplicationPresented();
    await drawSettled();
    const outer = nested.host.querySelector("#outer");
    const inner = nested.host.querySelector("#inner");
    const outerStatus = () => outer.querySelector('[role="status"]')?.textContent;

    const openBox = [...outer.querySelectorAll('input[name="filter-Status"]')].find(
      (input) => input.parentElement?.textContent?.includes("Open"),
    );
    openBox.checked = true;
    openBox.dispatchEvent(new Event("change", { bubbles: true }));
    await drawSettled();
    assert.equal(outerStatus(), "1 of 2");
    assert.equal(
      nested.host.querySelector("#outer-two")?.getAttribute("hidden"),
      "until-found",
    );

    const bBox = [...inner.querySelectorAll('input[name="filter-Kind"]')].find(
      (input) => input.parentElement?.textContent?.includes("b"),
    );
    bBox.checked = true;
    bBox.dispatchEvent(new Event("change", { bubbles: true }));
    await drawSettled();
    const innerA = nested.host.querySelector("#inner-a");
    assert.equal(innerA?.getAttribute("hidden"), "until-found");

    innerA.dispatchEvent(new Event("beforematch", { bubbles: true }));
    await drawSettled();
    assert.equal(innerA.hasAttribute("hidden"), false);
    assert.equal(outerStatus(), "1 of 2");
    assert.equal(
      nested.host.querySelector("#outer-two")?.getAttribute("hidden"),
      "until-found",
    );
  } finally {
    nested.close();
    sessionStorage.clear();
  }
});

// ---------- 5. Story & Scene: NumberRange hover, drag, move, toggle, type, Clear, blanks ----------

test("NumberRange handles hover counts, drag, move, single-bar toggle, typed ends, invalid units, and Clear", () => {
  const durations = Array.from({ length: 10 }, (_, i) => i + 2);
  const costs = durations.map((n) => (n - 1) * 1.5);
  const costProps = (left = costs, range = ANY) => ({
    label: "Cost",
    unit: "$",
    decimals: 2,
    lang: "en",
    values: costs,
    left,
    range,
  });
  const durProps = (range = ANY) => ({
    label: "Duration",
    unit: "min",
    decimals: 0,
    lang: "en",
    values: durations,
    left: durations,
    range,
  });

  // 1. Hover axis label reflects cross-filtered `left` counts ($1.00–$1.99: 1 -> 0).
  sceneTest(NumberRange, costProps(), (s) => {
    s.given({ bar: 0, held: null, typed: null });
    ackMounts(s);
    s.expect(Locator.className("lf-filter-axis")).toHaveText(/\$1\.00 – \$1\.99\s*1/);
    s.props(costProps([3, 4.5, 6]));
    s.expect(Locator.className("lf-filter-axis")).toHaveText(/\$1\.00 – \$1\.99\s*0/);
  });

  // 2. Drag range 3..5, drag whole range to 6..8, click single bar 11..11 then clear,
  //    cancel restores initial range, and typed ends / invalid unit / end-past-end / Clear.
  storyTest(NumberRange, durProps(), (s) => {
    const barAt = (i) => (i + 0.5) / 10;

    // Drag from bar 1 (3) to bar 3 (5).
    s.send({ _tag: "Pressed", at: barAt(1), knob: null }).expectNone();
    s.send({ _tag: "Pointed", at: barAt(3) }).emitted({
      _tag: "Changed",
      range: { from: 3, to: 5 },
    });
    s.props(durProps({ from: 3, to: 5 }));
    s.send({ _tag: "Released" }).expectNone();

    // Drag the active range starting inside it (bar 2 -> bar 5 shifts by +3 -> 6..8).
    s.send({ _tag: "Pressed", at: barAt(2), knob: null }).expectNone();
    s.send({ _tag: "Pointed", at: barAt(5) }).emitted({
      _tag: "Changed",
      range: { from: 6, to: 8 },
    });
    s.props(durProps({ from: 6, to: 8 }));
    s.send({ _tag: "Released" }).expectNone();

    // Cancelling a drag reverts to the range held at press.
    s.send({ _tag: "Pressed", at: barAt(0), knob: null }).expectNone();
    s.send({ _tag: "Pointed", at: barAt(2) }).emitted({
      _tag: "Changed",
      range: { from: null, to: 4 },
    });
    s.props(durProps({ from: null, to: 4 }));
    s.send({ _tag: "Cancelled" }).emitted({
      _tag: "Changed",
      range: { from: 6, to: 8 },
    });
    s.props(durProps({ from: 6, to: 8 }));

    // Clicking bar 9 (11..11 -> { from: 11, to: null }) sets single bar; clicking again clears.
    s.send({ _tag: "Pressed", at: barAt(9), knob: null }).expectNone();
    s.send({ _tag: "Released" }).emitted({
      _tag: "Changed",
      range: { from: 11, to: null },
    });
    s.props(durProps({ from: 11, to: null }));
    s.send({ _tag: "Pressed", at: barAt(9), knob: null }).expectNone();
    s.send({ _tag: "Released" }).emitted({ _tag: "Changed", range: ANY });
  });

  // 2b. Scene: DOM input/change/blur/click on `from`, `to`, and `Clear Duration` buttons.
  sceneTest(NumberRange, durProps(), (s) => {
    ackMounts(s);
    const from = HtmlLocator.role("textbox", { name: "Duration from" });
    const to = HtmlLocator.role("textbox", { name: "Duration to" });
    const clear = HtmlLocator.role("button", { name: "Clear Duration" });

    s.expect(from).toHaveValue("2");
    s.expect(to).toHaveValue("11");

    // Type "4" into `to` and commit via change -> emits { from: null, to: 4 }.
    s.type(to, "4");
    s.fire(to, "change", {}).emitted({
      _tag: "Changed",
      range: { from: null, to: 4 },
    });
    s.props(durProps({ from: null, to: 4 }));
    s.expect(to).toHaveValue("4");

    // Invalid unit "5h" keeps { from: null, to: 4 } on blur.
    s.type(to, "5h");
    s.fire(to, "blur", {}).emitted({
      _tag: "Changed",
      range: { from: null, to: 4 },
    });
    s.expect(to).toHaveValue("4");

    // Typing `from` past `to` ("8" > 4) opens `to` ({ from: 8, to: null }).
    s.type(from, "8");
    s.fire(from, "change", {}).emitted({
      _tag: "Changed",
      range: { from: 8, to: null },
    });
    s.props(durProps({ from: 8, to: null }));
    s.expect(from).toHaveValue("8");
    s.expect(to).toHaveValue("11");

    // Clicking Clear Duration resets to ANY.
    s.click(clear).emitted({ _tag: "Changed", range: ANY });
  });

  // 2c. The range reads and writes its column's language, in any digits. Words that are no
  // number there, such as one with the other marks, change nothing.
  for (const [lang, shown, cases] of [
    [
      "en",
      "1.50",
      {
        "1,200.50": 1200.5,
        "1’200.50": 1200.5,
        "1,200": 1200,
        "1.200": 1.2,
        "1,20,000": 120000,
        "۱٬۲۰۰٫۵": 1200.5,
        "１２００": 1200,
        "1.2K": 1200,
        "1.200,50": null,
        "12,5": null,
      },
    ],
    [
      "de",
      "1,50",
      {
        "1.200,50": 1200.5,
        "1 200,50": 1200.5,
        "1.200": 1200,
        "1.200.000": 1200000,
        "1,200": 1.2,
        "1,200.50": null,
        "28.12.2026": null,
      },
    ],
    ["fr", "1,50", { "1\u202f200,50": 1200.5, "1 200": 1200 }],
    ["de_DE", "1,50", { "1.200,50": 1200.5 }],
    // A language the browser doesn't know writes as English does.
    ["qaa", "1.50", { "1,200.50": 1200.5 }],
  ])
    sceneTest(NumberRange, { ...costProps(), lang }, (s) => {
      ackMounts(s);
      const from = HtmlLocator.role("textbox", { name: "Cost from" });
      s.expect(from).toHaveValue(shown);
      for (const [typed, read] of Object.entries(cases)) {
        s.type(from, typed);
        s.fire(from, "change", {}).emitted({
          _tag: "Changed",
          range: { from: read, to: null },
        });
      }
    });

  // 3. Filter status reports blank rows excluded by active numeric range and hides them.
  filterScene(
    makeFilterProps(RUNS_HTML, {
      id: "runs",
      attrs: { by: "Repo", numbers: "Duration:min, Cost:$" },
    }),
    (s) => {
      s.expect(HtmlLocator.role("status")).toHaveText("11 of 11");
      const r1 = { ...emptyCriteria, ranges: { Duration: { from: 3, to: 5 } } };
      s.childEmit(NumberRange, "number-Duration", {
        _tag: "Changed",
        range: { from: 3, to: 5 },
      });
      applyFilter(s, "runs", r1);
      s.expect(HtmlLocator.role("status")).toHaveText("3 of 11 · 1 has no Duration");
      s.expect(Locator.attr("id", "run-3")).toHaveAttribute("hidden", false);
      s.expect(Locator.attr("id", "run-2")).toHaveAttribute("hidden", "until-found");
      s.expect(Locator.attr("id", "run-queued")).toHaveAttribute(
        "hidden",
        "until-found",
      );

      // Clearing Duration range drops the key and restores all 11 rows.
      s.childEmit(NumberRange, "number-Duration", {
        _tag: "Changed",
        range: ANY,
      });
      applyFilter(s, "runs", emptyCriteria);
      s.expect(HtmlLocator.role("status")).toHaveText("11 of 11");
    },
  );
});

// ---------- 6. Exhaustive Story.explore state-space invariants ----------

test("Story.explore: Filter criteria, revealed reset, and heldHidden invariants hold across all transitions", () => {
  const props = makeFilterProps(GALLERY_HTML, {
    id: "exp-flt",
    attrs: { by: "Status, Repository" },
  });
  const keepName = keepFilter("exp-flt", emptyCriteria).name;
  const explored = Story.explore(Filter, props, {
    shared: [[FilterKept, emptyCriteria]],
    messages: [
      { _tag: "ToggleValue", field: "Status", value: "Merged" },
      { _tag: "ToggleValue", field: "Status", value: "Open" },
      { _tag: "ClearField", field: "Status" },
      { _tag: "Changed", criteria: { ...emptyCriteria, query: "reviews" } },
      { _tag: "Changed", criteria: { ...emptyCriteria, state: "unselected" } },
      { _tag: "Changed", criteria: emptyCriteria },
      { _tag: "Ranged", field: "Duration", range: { from: 3, to: 5 } },
      { _tag: "Ranged", field: "Duration", range: ANY },
      { _tag: "Found", key: "d-preview" },
      { _tag: "Found", key: "foreign-key" },
    ],
    commands: [[{ name: keepName }, { success: () => [Component.noop] }]],
    transition: ({ message, after }) => {
      if (
        message._tag === "Changed" ||
        message._tag === "ToggleValue" ||
        message._tag === "Ranged"
      ) {
        assert.deepEqual(
          after.revealed,
          [],
          `${message._tag} must clear revealed rows`,
        );
      }
    },
    invariant: ({ model, pending }) => {
      assert.equal(new Set(model.revealed).size, model.revealed.length);
      for (const { command } of pending) {
        if (command.name === keepName) {
          const next = command.args.value;
          for (const [field, vals] of Object.entries(next.fields)) {
            assert.ok(vals.length > 0, `empty array written to fields.${field}`);
          }
          for (const [field, range] of Object.entries(next.ranges)) {
            assert.ok(
              range.from !== null || range.to !== null,
              `inactive ANY range written to ranges.${field}`,
            );
          }
        }
      }
    },
    depth: 3,
    states: 15_000,
  });
  assert.ok(explored.states > 100, `explored ${explored.states} filter states`);
});

test("Story.explore: NumberRange never emits inverted ranges and always clears held/typed on end", () => {
  const durations = Array.from({ length: 10 }, (_, i) => i + 2);
  const explored = Story.explore(
    NumberRange,
    {
      label: "Duration",
      unit: "min",
      decimals: 0,
      lang: "en",
      values: durations,
      left: durations,
      range: { from: 4, to: 8 },
    },
    {
      messages: [
        { _tag: "Pressed", at: 0.15, knob: null },
        { _tag: "Pressed", at: 0.45, knob: null },
        { _tag: "Pressed", at: 0.2, knob: "from" },
        { _tag: "Pointed", at: 0.75 },
        { _tag: "Pointed", at: null },
        { _tag: "Released" },
        { _tag: "Cancelled" },
        { _tag: "Typed", end: "from", text: "10" },
        { _tag: "Typed", end: "to", text: "bad" },
        { _tag: "Settled" },
        { _tag: "Cleared" },
      ],
      transition: ({ message, after }) => {
        if (message._tag === "Released" || message._tag === "Cancelled") {
          assert.equal(after.held, null, `${message._tag} must clear held`);
        }
        if (message._tag === "Settled") {
          assert.equal(after.typed, null, "Settled must clear typed");
        }
      },
      invariant: ({ emitted }) => {
        for (const event of emitted) {
          if (event._tag === "Changed") {
            const { from, to } = event.range;
            assert.ok(
              from === null || to === null || from <= to,
              `emitted inverted range ${from}..${to}`,
            );
          }
        }
      },
      depth: 4,
      states: 15_000,
    },
  );
  assert.ok(explored.states >= 40, `explored ${explored.states} NumberRange states`);
});
