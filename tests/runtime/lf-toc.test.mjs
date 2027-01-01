/* Which headings the contents list, which row each part of the page belongs to, and how
   a row draws what it counts. The page's drawing of them is the browser suite's
   (`tests/e2e/browser/widgets/contents.spec.ts`). */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { useBoot } from "./boot.mjs";
import { PageSearch } from "/runtime/annotations/composing/page-search.js";
import { buildPageSource } from "/runtime/records/leaf-root.js";
import { reviseSource } from "/runtime/records/source-revision.js";
import { EMPTY_PAGE_SEARCH } from "/runtime/state/page-search.js";
import { pageSourceAtom } from "/runtime/state/page-source.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  drawnAtom,
  FollowPage,
  readOutline,
  Toc,
  TocKept,
  TocMessage,
  TocRows,
} from "../../packages/default/widgets/lf-toc.js";
import { drawSettled } from "./mount-tree.mjs";

const { mountTree } = useBoot();

adoptRegistry({
  "lf-toc": {},
  "lf-group": { "reading-role": "group" },
  "lf-note": { content: "markdown" },
  "lf-steps": { views: { members: "section" } },
  $modules: { "lf-toc": "widgets/lf-toc.js" },
});

/** @param {string} markup */
const source = (markup) =>
  buildPageSource(
    new DOMParser().parseFromString(`<body>${markup}</body>`, "text/html").body,
  );

const TOC = '<lf-toc id="toc"></lf-toc>';
/** @param {string} markup */
const outline = (markup, maxLevel = 6) =>
  readOutline(readAtom, source(markup), { id: "toc", maxLevel }).sections.map(
    ({ label, href, depth }) => [label, href, depth],
  );

test("the contents list the headings of the page, or of the view that holds them", () => {
  const page = (/** @type {string} */ aside, /** @type {string} */ step) =>
    `<main><h1>Plan</h1><h2 id="a">A</h2><lf-steps id="steps"><aside>${aside}</aside>` +
    `<section id="s"><h2>B</h2>${step}<h4 id="c">C</h4></section></lf-steps></main>`;
  assert.deepEqual(outline(page(TOC, "")), [
    ["Plan", null, 0],
    ["A", "#a", 0],
    ["B", "#s", 0],
    ["C", "#c", 2],
  ]);
  assert.deepEqual(outline(page(TOC, ""), 2), [
    ["Plan", null, 0],
    ["A", "#a", 0],
    ["B", "#s", 0],
  ]);
  assert.deepEqual(outline(page("", TOC)), [
    ["B", "#s", 0],
    ["B", null, 0],
    ["C", "#c", 2],
  ]);
  assert.deepEqual(outline(`<main>${TOC}<h1>Plan</h1><h2> </h2></main>`), []);
});

test("a row goes to the outermost addressed part its heading titles", () => {
  const cases = {
    '<h2 id="own">T</h2>': "#own",
    "<h2>T</h2>": null,
    '<section id="s"><h2 id="own">T</h2></section>': "#s",
    '<section id="s"><p>Before.</p><h2 id="own">T</h2></section>': "#own",
    '<section id="s"><div><h2 id="own">T</h2></div></section>': "#own",
    '<section id="s"><section><h2>T</h2></section></section>': "#s",
    '<article id="card"><hgroup id="g"><p>Eyebrow</p><h2>T</h2></hgroup></article>':
      "#card",
    '<hgroup id="g"><p>Eyebrow</p><h2 id="own">T</h2></hgroup>': "#g",
    '<lf-group id="ask"><h2>T</h2></lf-group>': "#ask",
    '<h2 id="own">T</h2><lf-note id="n"><pre>## Invitation</pre></lf-note>': "#own",
  };
  for (const [markup, href] of Object.entries(cases))
    assert.deepEqual(
      outline(`<main>${TOC}${markup}</main>`).slice(1),
      [["T", href, 0]],
      markup,
    );
});

/** @param {import("node:test").TestContext} t @param {string} markup */
async function mounted(t, markup) {
  const container = document.body.appendChild(document.createElement("div"));
  let nodes = source(markup);
  documentRuntime.registry.set(pageSourceAtom, nodes);
  const tree = mountTree(container, nodes);
  t.after(() => {
    tree.close();
    container.remove();
    documentRuntime.registry.set(pageSourceAtom, []);
  });
  await drawSettled();
  return {
    find: (/** @type {string} */ selector) =>
      /** @type {HTMLElement} */ (container.querySelector(selector)),
    revise: async (/** @type {string} */ next) => {
      nodes = reviseSource(nodes, source(next), { held: null, arriving: null });
      documentRuntime.registry.set(pageSourceAtom, nodes);
      tree.revise(nodes);
      document.dispatchEvent(new CustomEvent("lf-page-interface"));
      await drawSettled();
    },
  };
}

test("each part of the page belongs to the last row above it", async (t) => {
  const { find } = await mounted(
    t,
    `<aside id="out">Aside.</aside><main>${TOC}<h1>Plan</h1><p id="lede">Why.</p>
    <section id="a"><h2>A</h2><p id="in-a">Words.</p>
      <section id="b"><h3>B</h3><p id="in-b">Words.</p></section>
      <p id="after-b">Words.</p></section>
    <section id="outer"><section id="ask"><hgroup id="group"><p id="eyebrow">One</p>
      <h2>C</h2></hgroup><div id="host"></div></section></section>
    <p id="after-c">Words.</p></main>`,
  );
  const host = find("#host").attachShadow({ mode: "open" });
  host.append("Inside.");
  const { rowOf } = readAtom(drawnAtom({ id: "toc", maxLevel: 6 }));
  const names = ["Plan", "A", "B", "C"];
  const rows = Object.entries({
    lede: "Plan",
    a: "A",
    "in-a": "A",
    b: "B",
    "in-b": "B",
    "after-b": "B",
    outer: "C",
    ask: "C",
    group: "C",
    eyebrow: "C",
    "after-c": "C",
    out: undefined,
  });
  for (const [id, name] of rows) assert.equal(names[rowOf(find(`#${id}`))], name, id);
  assert.equal(names[rowOf(host.firstChild)], "C");
  assert.equal(names[rowOf(find("#a"), true)], "Plan");
  assert.equal(names[rowOf(find("#outer"), true)], "B");
  assert.equal(rowOf(null), -1);
});

test("a search marks its rows as its matches change and the page changes under it", async (t) => {
  const page = (/** @type {string} */ last) =>
    `<main>${TOC}<h1>Plan</h1><section id="a"><h2>A</h2><p>alpha</p></section>` +
    `<section id="b"><h2>B</h2><p>beta</p></section>${last}</main>`;
  const stop = documentRuntime.registry.mount(PageSearch.atom);
  t.after(stop);
  const { find, revise } = await mounted(t, page(""));
  const search = async (/** @type {string[]} */ at, active = 0) => {
    const matches = at.map((selector) => {
      const text = find(`${selector} p`).firstChild;
      return { startContainer: text, startOffset: 0, endContainer: text, endOffset: 1 };
    });
    documentRuntime.registry
      .getNodes()
      .get(PageSearch.atom)
      ?.setValue({ ...EMPTY_PAGE_SEARCH, open: at.length > 0, active, matches });
    await drawSettled();
    return [...find("lf-toc").querySelectorAll("li")].map((row) =>
      row.getAttribute("data-lf-toc-match"),
    );
  };
  assert.deepEqual(await search(["#a"]), [null, "active", null]);
  assert.deepEqual(await search(["#a", "#b"]), [null, "active", "match"]);
  assert.deepEqual(await search(["#a", "#b"], 1), [null, "match", "active"]);
  await revise(page('<article id="c"><h2>C</h2><p>gamma</p></article>'));
  assert.deepEqual(await search(["#a", "#c"], 1), [null, "match", null, "active"]);
  assert.deepEqual(await search([]), [null, null, null, null]);
});

test("a version's marks stay beside their sections before the page says it is drawn", async (t) => {
  const page = (/** @type {string} */ words) =>
    `<main>${TOC}<h1>Plan</h1><section id="a"><h2>A</h2><p>alpha</p></section>` +
    `<section id="b"><h2>B</h2><p>${words}</p></section></main>`;
  const container = document.body.appendChild(document.createElement("div"));
  let nodes = source(page("beta"));
  documentRuntime.registry.set(pageSourceAtom, nodes);
  const tree = mountTree(container, nodes);
  t.after(() => {
    tree.close();
    container.remove();
    documentRuntime.registry.set(pageSourceAtom, []);
  });
  await drawSettled();
  document.dispatchEvent(new CustomEvent("lf-page-interface"));
  const rows = () => {
    const { rowOf } = readAtom(drawnAtom({ id: "toc", maxLevel: 6 }));
    return ["#a", "#b"].map((at) => rowOf(container.querySelector(at)));
  };
  assert.deepEqual(rows(), [1, 2]);
  nodes = reviseSource(nodes, source(page("beta two")), { held: null, arriving: null });
  documentRuntime.registry.set(pageSourceAtom, nodes);
  assert.deepEqual(rows(), [1, 2]);
  tree.revise(nodes);
  await drawSettled();
  assert.deepEqual(rows(), [1, 2]);
});

test("a row counts what the rows under it off the map hold, Questions first", () =>
  Effect.gen(function* () {
    const marks = { matches: 0, questions: 0, threads: 0, changes: 0, active: 0 };
    const row = (/** @type {string} */ key, depth = 0, held = {}) => ({
      key,
      label: key,
      href: `#${key}`,
      depth,
      marks: { ...marks, ...held },
    });
    const rows = [
      row("start"),
      row("a", 0, { threads: 2 }),
      row("b", 1, { questions: 1, changes: 1, matches: 3, active: 1 }),
      row("c"),
    ];
    const scene = yield* HtmlScene.make(Toc, { id: "toc", attrs: { open: "" } });
    scene.shared(TocKept, null);
    scene.shared(TocRows, rows);
    scene.expectMount(
      FollowPage({ id: "toc", maxLevel: 6, keys: rows.map(({ key }) => key) }),
    );
    const drawn = () =>
      scene
        .all(Locator.tag("li"))
        .map(({ attrs }) =>
          ["mark", "changed", "match"].map((name) => attrs[`data-lf-toc-${name}`]),
        );
    const none = [undefined, undefined, undefined];
    assert.deepEqual(drawn(), [
      none,
      ["thread", undefined, undefined],
      ["question", "", "active"],
      none,
    ]);
    scene.mounted(FollowPage, TocMessage.Fitted({ off: [2] }));
    scene.mounted(FollowPage, TocMessage.Read({ current: 2 }));
    assert.deepEqual(drawn(), [none, ["question", "", "active"], none, none]);
    assert.deepEqual(
      scene.all(Locator.tag("a")).map(({ attrs }) => attrs["aria-current"]),
      [undefined, "location", undefined, undefined],
    );
  }).pipe(Effect.scoped, Effect.runSync));
