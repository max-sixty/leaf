/* Keyboard scope resolution, ARIA keyshortcuts, disclosure arrows, native control key
   preservation, duplicate live-key refusal, widget-in-thread precedence, and file-tree keys
   running on Effect UI (`TestGlobalEvents` + `Keys` and `mountTree`). */
import assert from "node:assert/strict";
import test from "node:test";
import { TestHost } from "effect/ui/testing";
import { Effect, Layer } from "/vendor/effect-ui.js";
import "./boot.mjs";

// Avoid real network fetches when happy-dom loads `/shadow.css` for shadow-DOM widgets.
window.fetch = async () =>
  new Response("", { status: 200, headers: { "content-type": "text/css" } });

import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { checkedScope } from "/runtime/dom/keyboard/key-reading.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { acceptData } from "/runtime/host/data.js";
import { PageKeys } from "/runtime/panel/page-keys/page.js";
import { QuestionKeys, ReadingKeys } from "/runtime/panel/page-walk-keys.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { CommandDispatch } from "/runtime/records/app-services.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import { withFocusedWindow, withTestGlobalKeys } from "./keyboard-host.mjs";
import { mountTree } from "./mount-tree.mjs";
import { createProjectedPage, settleProjection } from "./served-projection.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { settled } from "./timing.mjs";

const flushLocation = () =>
  Effect.gen(function* () {
    yield* Effect.promise(settled);
    yield* TestHost.settle;
  });

const deepAll = (root, selector) =>
  [...root.querySelectorAll("*")].flatMap((node) => [
    ...(node.matches(selector) ? [node] : []),
    ...(node.shadowRoot ? deepAll(node.shadowRoot, selector) : []),
  ]);

let fileTreeDataSeq = 0;

test("browser rows and option/write-field aria-keyshortcuts match focused controls", async (t) => {
  withFocusedWindow(t);
  const html = `<main>
<lf-group id="live-question-decision" label="Which option?">
  <h2 id="live-question-h">Which option?</h2>
  <lf-options id="live-question">
    <lf-option id="opt-a">Option A</lf-option>
    <lf-option id="opt-b">Option B</lf-option>
  </lf-options>
</lf-group>
</main>`;
  const page = createProjectedPage({ html });
  const { default: Options } =
    await import("../../packages/default/widgets/lf-options.ts");
  defineTestWidget("lf-options", Options);
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes, { keys: true });
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  // 1. PageKeys + ReadingKeys + QuestionKeys expose Page down, Page up, Caret browsing.
  await withTestGlobalKeys(
    [],
    () =>
      Effect.sync(() => {
        const titles = keyReading(readAtom).reading.commands.map(({ title }) =>
          title.toLowerCase(),
        );
        assert.ok(titles.includes("page down"), "missing Page down");
        assert.ok(titles.includes("page up"), "missing Page up");
        assert.ok(titles.includes("caret browsing"), "missing Caret browsing");
      }),
    [
      (h, key) => ReadingKeys(h, { key }),
      (h, key) => QuestionKeys(h, { key }),
      (h, key) => PageKeys(h, { key }),
    ],
  );

  // 2. Write-your-own field exposes Enter / Meta+Enter / Control+Enter ONLY while focused.
  const writeField = host.querySelector("#live-question .lf-options-write leaf-text");
  assert.ok(writeField, "lf-options write field rendered");
  assert.equal(writeField.hasAttribute("aria-keyshortcuts"), false);
  writeField.focus();
  await settleProjection();
  assert.equal(
    writeField.getAttribute("aria-keyshortcuts"),
    "Enter Meta+Enter Control+Enter",
  );
  writeField.blur();
  await settleProjection();
  assert.equal(writeField.hasAttribute("aria-keyshortcuts"), false);

  // 3. Option mark exposes its walk, press, and digit keys ONLY while focused.
  const mark = host.querySelector("#live-question .lf-pick");
  assert.ok(mark);
  mark.focus();
  await settleProjection();
  assert.equal(
    mark.getAttribute("aria-keyshortcuts"),
    "ArrowUp ArrowDown Home End Space 1",
  );
  mark.blur();
  await settleProjection();
  assert.equal(mark.hasAttribute("aria-keyshortcuts"), false);
});

test("lf-tabs inside a thread scope take precedence over thread and page, and lf-file-tree keys follow row vs filter focus", async (t) => {
  withFocusedWindow(t);
  const html = `<main>
<div id="thread-box" data-lf-key-scope="thread-surface" tabindex="-1">
  <lf-tabs id="said">
    <lf-tab id="said-a" label="Cost">A replica.</lf-tab>
    <lf-tab id="said-b" label="Gain">Revocation.</lf-tab>
  </lf-tabs>
</div>
</main>`;

  const page = createProjectedPage({ html });
  const { default: Tabs } = await import("../../packages/default/widgets/lf-tabs.ts");
  defineTestWidget("lf-tabs", Tabs);
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes, { keys: true });
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  // 1. Tabs inside a thread scope order sections ["On a tab", "In a thread", "On this page"]
  //    and ArrowRight moves the tab while thread commands stay available underneath.
  const threadScope = {
    scope: "thread-surface",
    stands: "around",
    title: "In a thread",
    rows: [
      {
        command: "thread.resolution.resolve",
        title: "Resolve",
        keys: ["r"],
        does: "runs",
      },
    ],
  };
  const pageScope = {
    scope: "page",
    stands: "page",
    title: "On this page",
    rows: [{ command: "thread.next", title: "Next thread", keys: ["t"], does: "runs" }],
  };

  await withTestGlobalKeys([threadScope, pageScope], () =>
    Effect.gen(function* () {
      const tabs = [...host.querySelectorAll('#said [role="tab"]')];
      assert.equal(tabs.length, 2);
      tabs[0].focus();
      yield* flushLocation();

      const sections = [
        ...new Set(
          keyReading(readAtom)
            .reading.commands.map((c) => c.section)
            .filter(Boolean),
        ),
      ];
      assert.deepEqual(sections.slice(0, 3), [
        "On a tab",
        "In a thread",
        "On this page",
      ]);

      tabs[0].dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "ArrowRight",
          bubbles: true,
          cancelable: true,
        }),
      );
      yield* Effect.promise(settleProjection);
      assert.equal(tabs[1].getAttribute("aria-selected"), "true");
    }),
  );

  // 2. `lf-file-tree` lists `files.open` & `files.walk` (`runs: false`) on a treeitem,
  //    and drops all `files.*` commands once focus enters the filter `<input>`.
  adoptRegistry({
    "lf-file-tree": {
      inputs: {
        document: { contract: "file-list", source: "source", property: "value" },
      },
    },
    $modules: { "lf-file-tree": true },
    $data: { contracts: { "file-list": {} } },
  });
  const { default: FileTree } =
    await import("../../packages/file-tree/widgets/lf-file-tree.ts");
  defineTestWidget("lf-file-tree", FileTree);
  fileTreeDataSeq += 1;
  acceptData(
    {
      version: `nav-file-tree-${fileTreeDataSeq}`,
      sources: {
        "nav-tree-files": {
          contract: "file-list",
          revision: `rev-${fileTreeDataSeq}`,
          value: { files: [{ path: "values.yaml", key: "values" }] },
        },
      },
    },
    fileTreeDataSeq,
  );
  await notifyDataSubscribers();

  const fileHost = document.createElement("div");
  document.body.append(fileHost);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-file-tree id="files" source="nav-tree-files"></lf-file-tree>`;
  const ftScope = mountTree(fileHost, walkSource(tpl.content), { keys: true });
  t.after(() => {
    ftScope.close();
    fileHost.remove();
  });
  await settleProjection();

  const ftEl = fileHost.querySelector("lf-file-tree");
  assert.ok(ftEl, "lf-file-tree rendered");
  const row = deepAll(ftEl, '[role="treeitem"]')[0];
  assert.ok(row, "treeitem rendered");
  row.focus();
  await settleProjection();
  const fileCommands = () =>
    keyReading(readAtom).reading.commands.filter(({ at }) =>
      at.command.startsWith("files."),
    );
  assert.deepEqual(
    fileCommands().map(({ at, runs }) => [at.command, runs]),
    [
      ["files.open", false],
      ["files.walk", false],
    ],
  );
  const filter = deepAll(ftEl, "input")[0];
  assert.ok(filter, "filter input rendered");
  filter.focus();
  await settleProjection();
  assert.deepEqual(fileCommands(), []);
});

test("role-renamed tabs activate on Enter and Space, and disclosure arrows follow open/closed state and yield inside panel scope", async (t) => {
  withFocusedWindow(t);
  const html = `<main>
<lf-tabs id="projects">
  <lf-tab id="tab-a" label="First">First panel.</lf-tab>
  <lf-tab id="tab-b" label="Second">Second panel.</lf-tab>
</lf-tabs>
<details id="dsc"><summary id="dsc-head">Details</summary><p>Hidden body.</p></details>
<lf-options id="settled" settled>
  <lf-option id="st-keep" selected>Keep</lf-option>
  <lf-option id="st-drop">Drop</lf-option>
</lf-options>
<div id="panel-box" data-lf-key-scope="panel">
  <details id="panel-dsc"><summary id="panel-head">In panel</summary><p>Body.</p></details>
</div>
</main>`;
  const page = createProjectedPage({ html });
  const [{ default: Tabs }, { default: Options }] = await Promise.all([
    import("../../packages/default/widgets/lf-tabs.ts"),
    import("../../packages/default/widgets/lf-options.ts"),
  ]);
  defineTestWidget("lf-tabs", Tabs);
  defineTestWidget("lf-options", Options);
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes, { keys: true });
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  // 1. Role-renamed tab button activates on both Enter and Space (Space prevented).
  const tabBtns = [...host.querySelectorAll("#projects .lf-tab-btn")];
  assert.equal(tabBtns.length, 2);
  tabBtns[1].click();
  await settleProjection();
  assert.equal(tabBtns[1].getAttribute("aria-selected"), "true");

  tabBtns[0].focus();
  await settleProjection();
  tabBtns[0].dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  await settleProjection();
  assert.equal(tabBtns[0].getAttribute("aria-selected"), "true");

  tabBtns[1].click();
  await settleProjection();
  tabBtns[0].focus();
  await settleProjection();
  const spaceEv = new window.KeyboardEvent("keydown", {
    key: " ",
    bubbles: true,
    cancelable: true,
  });
  tabBtns[0].dispatchEvent(spaceEv);
  await settleProjection();
  assert.equal(spaceEv.defaultPrevented, true);
  assert.equal(tabBtns[0].getAttribute("aria-selected"), "true");

  // 2. Real `PageKeys` disclosure arrows on `<details>`, settled `lf-options`, and panel-shadowed `<details>`.
  const panelTabScope = {
    scope: "panel",
    stands: "around",
    title: "In the floating panel",
    rows: [
      {
        command: "panel.floating.tabs",
        title: "Move through tabs",
        keys: ["ArrowLeft", "ArrowRight"],
        does: "runs",
      },
    ],
  };
  await withTestGlobalKeys(
    [panelTabScope],
    ({ fire }) =>
      Effect.gen(function* () {
        const offeredKeys = () =>
          new Set(keyReading(readAtom).reading.bindings.map(({ binding }) => binding));

        // Closed `<details>`: ArrowRight opens, Shift+ArrowLeft is a no-op, ArrowLeft closes.
        const dsc = host.querySelector("#dsc");
        const head = host.querySelector("#dsc-head");
        head.tabIndex = 0;
        head.focus();
        yield* flushLocation();
        assert.equal(document.activeElement, head);
        assert.equal(dsc.open, false);
        assert.equal(offeredKeys().has("ArrowRight"), true);
        assert.equal(offeredKeys().has("ArrowLeft"), false);

        yield* fire({ key: "ArrowRight" });
        yield* flushLocation();
        assert.equal(dsc.open, true);
        assert.equal(offeredKeys().has("ArrowLeft"), true);
        assert.equal(offeredKeys().has("ArrowRight"), false);

        yield* fire({ key: "ArrowLeft", shift: true });
        yield* flushLocation();
        assert.equal(dsc.open, true);

        yield* fire({ key: "ArrowLeft" });
        yield* flushLocation();
        assert.equal(dsc.open, false);

        // Settled `<lf-options>` `.lf-settled`: ArrowRight expands, ArrowLeft collapses.
        const settledRow = host.querySelector("#settled .lf-settled");
        assert.ok(settledRow);
        settledRow.focus();
        yield* flushLocation();
        assert.equal(settledRow.getAttribute("aria-expanded"), "false");
        assert.equal(offeredKeys().has("ArrowRight"), true);
        yield* fire({ key: "ArrowRight" });
        yield* Effect.promise(settleProjection);
        yield* TestHost.settle;
        assert.equal(settledRow.getAttribute("aria-expanded"), "true");
        assert.equal(offeredKeys().has("ArrowLeft"), true);
        yield* fire({ key: "ArrowLeft" });
        yield* Effect.promise(settleProjection);
        yield* TestHost.settle;
        assert.equal(settledRow.getAttribute("aria-expanded"), "false");

        // `<details>` inside `panel` scope: panel's ArrowLeft/ArrowRight shadows disclosure arrows.
        const panelDsc = host.querySelector("#panel-dsc");
        const panelHead = host.querySelector("#panel-head");
        panelHead.tabIndex = 0;
        panelHead.focus();
        yield* flushLocation();
        const beforeOpen = panelDsc.open;
        yield* fire({ key: "ArrowRight" });
        yield* fire({ key: "ArrowLeft" });
        yield* flushLocation();
        assert.equal(panelDsc.open, beforeOpen);
      }),
    [(h, key) => PageKeys(h, { key })],
  );
});

test("native controls keep their own keys from enclosing scopes and leave the page the rest", async (t) => {
  const host = document.createElement("div");
  host.innerHTML = `
<section id="box-owner" data-lf-key-scope="box-owner">
  <textarea id="ta"></textarea>
</section>
<section id="ctrl-owner" data-lf-key-scope="ctrl-owner">
  <input id="radio-1" type="radio" name="choice" value="one" checked>
  <input id="slider-1" type="range" min="0" max="100" value="50" data-lf-key-scope="slider-own">
</section>
<select id="sel"><option>dog</option><option>cat</option></select>
<div role="menu" aria-label="Actions"><div role="menuitem" tabindex="-1" id="mi">Rename</div></div>
<input id="txt" type="text">`;
  document.body.append(host);
  t.after(() => host.remove());

  const scopes = [
    {
      scope: "box-owner",
      stands: "around",
      title: "Box owner",
      rows: [
        {
          command: "test.box-keys",
          title: "Box keys",
          keys: ["a", "Enter", "Shift+ArrowLeft", "Mod+z", "Escape"],
          does: "runs",
        },
      ],
    },
    {
      scope: "ctrl-owner",
      stands: "around",
      title: "Control owner",
      rows: [
        {
          command: "test.ctrl-keys",
          title: "Control keys",
          keys: ["ArrowDown", "Shift+ArrowRight", "Home"],
          does: "runs",
        },
      ],
    },
    {
      scope: "slider-own",
      stands: "around",
      title: "Exact slider",
      rows: [
        {
          command: "test.slider-down",
          title: "Step",
          keys: ["ArrowDown"],
          does: "runs",
        },
      ],
    },
    {
      scope: "page",
      stands: "page",
      title: null,
      rows: [
        { command: "comment.create", title: "Comment", keys: ["c"], does: "runs" },
        { command: "page.down", title: "Page down", keys: ["d"], does: "runs" },
        { command: "page.up", title: "Page up", keys: ["u"], does: "runs" },
        { command: "help.open", title: "Help", keys: ["?"], does: "runs" },
      ],
    },
  ];

  await withTestGlobalKeys(scopes, ({ fire, ran, clear }) =>
    Effect.gen(function* () {
      const boundCommands = () =>
        new Set(keyReading(readAtom).reading.bindings.map(({ to }) => to.command));

      // 1. `<textarea>` keeps typing/editing keys from enclosing scope, lets Escape run it.
      host.querySelector("#ta").focus();
      yield* flushLocation();
      for (const payload of [
        { key: "a" },
        { key: "Enter" },
        { key: "ArrowLeft", shift: true },
        { key: "z", ctrl: true, meta: true },
      ]) {
        assert.equal(yield* fire(payload), false);
      }
      assert.deepEqual(ran(), []);
      assert.equal(yield* fire({ key: "Escape" }), true);
      assert.deepEqual(ran(), [["test.box-keys", "Escape"]]);

      // 2. `<input type="radio">` keeps ArrowDown from outer scope, leaves page c/?/d/u.
      clear();
      host.querySelector("#radio-1").focus();
      yield* flushLocation();
      assert.equal(yield* fire({ key: "ArrowDown" }), false);
      assert.deepEqual(ran(), []);
      for (const cmd of ["comment.create", "page.down", "page.up", "help.open"])
        assert.ok(boundCommands().has(cmd), `radio should keep ${cmd}`);

      // 3. `<input type="range">` keeps Shift+ArrowRight & Home from outer scope, while a
      //    scope ON the slider itself claims ArrowDown.
      clear();
      host.querySelector("#slider-1").focus();
      yield* flushLocation();
      assert.equal(yield* fire({ key: "ArrowRight", shift: true }), false);
      assert.equal(yield* fire({ key: "Home" }), false);
      assert.deepEqual(ran(), []);
      assert.equal(yield* fire({ key: "ArrowDown" }), true);
      assert.deepEqual(ran(), [["test.slider-down", "ArrowDown"]]);

      // 4. `<select>` keeps `c` (typeahead) from `comment.create`.
      host.querySelector("#sel").focus();
      yield* flushLocation();
      assert.equal(boundCommands().has("comment.create"), false);

      // 5. `[role="menu"] > [role="menuitem"]` keeps `d` (typeahead) from `page.down`, keeps `?`.
      host.querySelector("#mi").focus();
      yield* flushLocation();
      assert.equal(boundCommands().has("page.down"), false);
      assert.equal(boundCommands().has("help.open"), true);

      // 6. `<input type="text">` keeps both `c` and `?`.
      host.querySelector("#txt").focus();
      yield* flushLocation();
      assert.equal(boundCommands().has("comment.create"), false);
      assert.equal(boundCommands().has("help.open"), false);
    }),
  );
});

test("scopes refuse duplicate live keys and shadow outer scopes binding by binding", async (t) => {
  assert.throws(
    () =>
      checkedScope({
        scope: "ambiguous",
        stands: "around",
        title: "Ambiguous",
        rows: [
          { command: "test.first", title: "First meaning", keys: ["F2"], does: "runs" },
          {
            command: "test.second",
            title: "Second meaning",
            keys: ["F2"],
            does: "runs",
          },
        ],
      }),
    /two live meanings for F2/,
  );

  const exclusive = {
    scope: "exclusive",
    stands: "around",
    title: "Exclusive",
    rows: [
      { command: "test.first", title: "First meaning", keys: ["F2"], does: "runs" },
      {
        command: "test.second",
        title: "Second meaning",
        keys: ["F2"],
        does: "unavailable",
      },
    ],
  };
  assert.doesNotThrow(() => checkedScope(exclusive));

  const host = document.createElement("div");
  host.innerHTML = `
<button id="ex" data-lf-key-scope="exclusive">Exclusive</button>
<button id="first" data-lf-key-scope="rep-first">First</button>
<button id="second" data-lf-key-scope="rep-second">Second</button>
<button id="local-down" data-lf-key-scope="local-down">Local down</button>
<div id="outer-esc" data-lf-key-scope="outer-esc">
  <button id="inner-esc" data-lf-key-scope="inner-esc">Inner escape</button>
</div>
<div id="outer-f" data-lf-key-scope="outer-f">
  <button id="inner-f" data-lf-key-scope="inner-f">Inner F</button>
</div>`;
  document.body.append(host);
  t.after(() => host.remove());

  const scopes = [
    exclusive,
    {
      scope: "rep-first",
      stands: "around",
      title: "Repeated",
      rows: [
        { command: "test.repeated", title: "Work First", keys: ["F3"], does: "runs" },
      ],
    },
    {
      scope: "rep-second",
      stands: "around",
      title: "Repeated",
      rows: [
        { command: "test.repeated", title: "Work Second", keys: ["F3"], does: "runs" },
        {
          command: "test.second-only",
          title: "Work only the second",
          keys: ["F6"],
          does: "runs",
        },
      ],
    },
    {
      scope: "local-down",
      stands: "around",
      title: "Local",
      rows: [{ command: "test.local-d", title: "Local d", keys: ["d"], does: "runs" }],
    },
    {
      scope: "outer-esc",
      stands: "around",
      title: "Outer escape",
      rows: [
        {
          command: "test.outer-esc",
          title: "Outer Esc",
          keys: ["Escape"],
          does: "runs",
        },
      ],
    },
    {
      scope: "inner-esc",
      stands: "around",
      title: "Inner escape",
      rows: [
        {
          command: "test.inner-esc",
          title: "Inner Esc",
          keys: ["Escape"],
          does: "unavailable",
        },
      ],
    },
    {
      scope: "outer-f",
      stands: "around",
      title: "Outer F",
      rows: [
        { command: "test.outer-f2", title: "Run outer F2", keys: ["F2"], does: "runs" },
        { command: "test.outer-f3", title: "Run outer F3", keys: ["F3"], does: "runs" },
      ],
    },
    {
      scope: "inner-f",
      stands: "around",
      title: "Inner F",
      rows: [
        {
          command: "test.inner-f2",
          title: "Run inner F2",
          keys: ["F2"],
          does: "unavailable",
        },
      ],
    },
    {
      scope: "page",
      stands: "page",
      title: null,
      rows: [
        { command: "page.down", title: "Page down", keys: ["d"], does: "runs" },
        { command: "page.up", title: "Page up", keys: ["u"], does: "runs" },
      ],
    },
  ];

  await withTestGlobalKeys(scopes, ({ fire, ran, clear }) =>
    Effect.gen(function* () {
      host.querySelector("#ex").focus();
      yield* flushLocation();
      assert.equal(yield* fire({ key: "F2" }), true);
      assert.deepEqual(ran(), [["test.first", "F2"]]);

      clear();
      host.querySelector("#first").focus();
      yield* flushLocation();
      const titlesOnFirst = keyReading(readAtom).reading.commands.map((c) => c.title);
      assert.equal(titlesOnFirst.includes("Work only the second"), false);
      assert.equal(titlesOnFirst.includes("Work First"), true);
      assert.equal(yield* fire({ key: "F3" }), true);
      assert.deepEqual(ran(), [["test.repeated", "F3"]]);

      clear();
      host.querySelector("#local-down").focus();
      yield* flushLocation();
      const byCmd = Object.fromEntries(
        keyReading(readAtom).reading.bindings.map(({ binding, to }) => [
          to.command,
          binding,
        ]),
      );
      assert.equal(byCmd["page.up"], "u");
      assert.equal("page.down" in byCmd, false);
      assert.equal(yield* fire({ key: "u" }), true);
      assert.deepEqual(ran(), [["page.up", "u"]]);

      clear();
      host.querySelector("#inner-esc").focus();
      yield* flushLocation();
      assert.equal(yield* fire({ key: "Escape" }), true);
      assert.deepEqual(ran(), [["test.outer-esc", "Escape"]]);

      clear();
      host.querySelector("#inner-f").focus();
      yield* flushLocation();
      assert.equal(yield* fire({ key: "F2" }), false);
      assert.deepEqual(ran(), []);
      const listedTitles = keyReading(readAtom).reading.commands.map((c) => c.title);
      assert.equal(listedTitles.includes("Run outer F2"), false);
      assert.equal(listedTitles.includes("Run outer F3"), true);
      assert.equal(yield* fire({ key: "F3" }), true);
      assert.deepEqual(ran(), [["test.outer-f3", "F3"]]);
    }),
  );
});

test("options pick keeps focus after Space and board grip declares Space/Escape without generic control section", async (t) => {
  withFocusedWindow(t);
  const html = `<main>
<lf-group id="cards-decision" label="Which card?">
  <h2 id="cards-h">Which card?</h2>
  <lf-options id="cards">
    <lf-option id="c-heater">Heater</lf-option>
    <lf-option id="c-roof">Roof</lf-option>
  </lf-options>
</lf-group>
<lf-board id="jobs">
  <lf-column id="col-todo" label="Todo"><lf-card id="card-heater">Heater</lf-card></lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
</main>`;
  const page = createProjectedPage({ html });
  const [{ default: Options }, { default: Board }] = await Promise.all([
    import("../../packages/default/widgets/lf-options.ts"),
    import("../../packages/default/widgets/lf-board.ts"),
  ]);
  defineTestWidget("lf-options", Options);
  defineTestWidget("lf-board", Board);
  const restoreDispatch = provideDocumentLayer(
    document,
    Layer.succeed(CommandDispatch, {
      recordWidgetAction: (target, payload) => {
        page.action(target.id, payload.verb, payload.detail);
        page.adopt();
      },
      takeBackWidgetAction: () => {},
    }),
  );
  t.after(restoreDispatch);
  page.adopt();

  const host = document.createElement("div");
  document.body.append(host);
  const tree = mountTree(host, page.nodes, { keys: true });
  t.after(() => {
    tree.close();
    host.remove();
  });
  await settleProjection();

  // 1. Pressing Space on an option pick answers and keeps focus on the pick inside the group.
  const pick = host.querySelector("#cards .lf-pick");
  pick.focus();
  await settleProjection();
  pick.dispatchEvent(
    new window.KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
  );
  await settleProjection();
  assert.equal(
    host.querySelector("#c-heater .lf-pick").getAttribute("aria-checked"),
    "true",
  );
  assert.equal(document.activeElement, pick);
  assert.ok(document.activeElement.closest("#cards-decision"));

  // 2. Board grip declares Space (`Grab the card`) with no generic "On a control" section,
  //    and Space lifts / Escape cancels the lift.
  const grip = host.querySelector("lf-board .lf-grip");
  assert.ok(grip);
  grip.focus();
  await settleProjection();
  const gripCommands = keyReading(readAtom).reading.commands;
  assert.equal(
    gripCommands.some((c) => c.section === "On a control"),
    false,
  );
  assert.ok(
    gripCommands.some((c) => /grab/i.test(c.title) && c.keys.some((k) => k === " ")),
  );
  grip.dispatchEvent(
    new window.KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
  );
  await settleProjection();
  assert.equal(host.querySelectorAll(".lf-lift").length, 1);

  grip.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  await settleProjection();
  assert.equal(host.querySelectorAll(".lf-lift").length, 0);
});
