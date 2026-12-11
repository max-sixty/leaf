/* The contents' disclosure on an element: the reader's fold, which the tab keeps, across
   a departure and a return, and how live page search marks matching sections via
   `PageSearch` / `TocSearch`. Its forms, its map and where the reader is are the browser
   suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Effect } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Kept } from "/runtime/effect-widget.js";
import "./boot.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import { freshKey, walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { reviseSource } from "/runtime/records/source-revision.js";
import { pageSourceAtom, sealed } from "/runtime/state/page-source.js";
import { EMPTY_PAGE_SEARCH, publishPageSearch } from "/runtime/state/page-search.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  EMPTY_TOC_SEARCH,
  FitMap,
  FollowPosture,
  FollowReading,
  Toc,
  TocOutlineAtom,
  TocSearch,
} from "../../packages/default/widgets/lf-toc.js";

const task = () => new Promise((resolve) => setTimeout(resolve));
const settle = async () => {
  await afterDraw(() => {});
  await task();
  await afterDraw(() => {});
};

/** @param {string} markup */
const parseNodes = (markup) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = markup;
  return walkSource(tpl.content);
};

test("the contents the reader opened stay open when the element leaves and comes back", async (t) => {
  adoptRegistry({
    "lf-toc": {},
    $modules: { "lf-toc": true },
  });
  const withToc =
    '<main><h1 id="title">Report</h1><lf-toc id="returning-contents"></lf-toc>' +
    '<h2 id="evidence">Evidence</h2><p>Words.</p></main>';
  const withoutToc =
    '<main><h1 id="title">Report</h1>' +
    '<h2 id="evidence">Evidence</h2><p>Words.</p></main>';

  const container = document.createElement("div");
  document.body.append(container);
  let nodes = parseNodes(withToc);
  documentRuntime.registry.set(pageSourceAtom, nodes);
  const tree = mountTree(container, nodes);
  t.after(() => {
    tree.close();
    container.remove();
    documentRuntime.registry.set(pageSourceAtom, []);
    documentRuntime.registry.set(
      Kept.family({ tag: "lf-toc", id: "returning-contents", name: "fold" }),
      undefined,
    );
  });

  const disclosure = () =>
    /** @type {HTMLDetailsElement} */ (
      container.querySelector("lf-toc details.lf-toc-disclosure")
    );

  await settle();
  const first = disclosure();
  assert.equal(first.open, false);
  first.open = true;
  await settle();
  // A thread view that closes takes the element away; one that opens again, in a
  // later task, mounts it anew and restores the kept fold from `Kept`.
  nodes = reviseSource(
    nodes,
    parseNodes(withoutToc),
    { held: null, arriving: null },
    readAtom,
  );
  documentRuntime.registry.set(pageSourceAtom, nodes);
  tree.revise(nodes);
  await settle();
  assert.equal(container.querySelector("lf-toc"), null);

  nodes = reviseSource(
    nodes,
    parseNodes(withToc),
    { held: null, arriving: null },
    readAtom,
  );
  documentRuntime.registry.set(pageSourceAtom, nodes);
  tree.revise(nodes);
  await settle();
  assert.notEqual(disclosure(), first);
  assert.equal(disclosure().open, true);
});

test("Toc marks matching and active-match sections and rolls off-map matches up in a Scene", () =>
  Effect.gen(function* () {
    const noMarks = { threads: 0, onMe: 0, changes: 0 };
    const props = {
      id: "scene-toc",
      attrs: { id: "scene-toc", open: "" },
    };
    const rows = [
      {
        key: "start",
        label: "Report",
        href: "#title",
        depth: 0,
        marks: noMarks,
      },
      {
        key: "#s1",
        label: "Overview",
        href: "#s1",
        depth: 0,
        marks: { threads: 0, onMe: 1, changes: 0 },
      },
      {
        key: "#s2",
        label: "Detail",
        href: "#s2",
        depth: 1,
        marks: noMarks,
      },
    ];

    const scene = yield* HtmlScene.make(Toc, props);
    scene.shared(TocOutlineAtom, { rows });
    scene.shared(TocSearch, EMPTY_TOC_SEARCH);
    const hrefs = ["#title", "#s1", "#s2"];
    const keys = ["start", "#s1", "#s2"];
    scene.expectMount(FollowReading({ maxLevel: 6, hrefs, keys }));
    scene.expectMount(FollowPosture());
    scene.expectMount(FitMap({ maxLevel: 6, hrefs, depths: [0, 0, 1], keys }));

    const markerStates = () =>
      scene
        .all(Locator.className("lf-toc-marker"))
        .map((marker) => marker.attrs["data-lf-toc-match"]);
    const itemStates = () =>
      scene.all(Locator.tag("li")).map((row) => row.attrs["data-lf-toc-match"]);
    const linkPreviews = () =>
      scene
        .all(Locator.className("lf-toc-link"))
        .map((link) => /** @type {any} */ (link.props.lfPreview)());

    assert.deepEqual(markerStates(), [undefined, undefined, undefined]);

    scene.shared(TocSearch, { open: true, counts: [1, 2, 3], active: 2 });
    assert.deepEqual(markerStates(), ["match", "match", "active"]);
    assert.deepEqual(itemStates(), ["match", "active"]);
    assert.deepEqual(linkPreviews(), [
      { name: "1 match" },
      { name: "2 matches · 1 waiting on me" },
      { name: "3 matches" },
    ]);

    // Dropping section 2 off the map rolls its matches and active state up to section 1.
    scene.mounted(FitMap, [2]);
    assert.deepEqual(markerStates(), ["match", "active", undefined]);
    assert.deepEqual(itemStates(), ["active", undefined]);
    assert.deepEqual(linkPreviews(), [
      { name: "1 match" },
      { name: "5 matches · 1 waiting on me" },
      null,
    ]);

    scene.shared(TocSearch, EMPTY_TOC_SEARCH);
    assert.deepEqual(markerStates(), [undefined, undefined, undefined]);
    assert.deepEqual(itemStates(), [undefined, undefined]);
  }).pipe(Effect.scoped, Effect.runSync));

test("lf-toc reacts live to PageSearch updates and clears when search closes", async (t) => {
  adoptRegistry({
    "lf-toc": {},
    $modules: { "lf-toc": true },
  });
  const baseMarkup =
    '<main><h1 id="title">Report</h1><lf-toc id="live-search-toc" open></lf-toc>' +
    '<section id="s1"><h2>First</h2><p id="p1">alpha and alpha</p></section>' +
    '<section id="s2"><h2>Second</h2><p id="p2">beta</p></section>' +
    '<section id="s3"><h2>Third</h2><p id="p3">alpha end</p></section></main>';
  const withFourthMarkup =
    '<main><h1 id="title">Report</h1><lf-toc id="live-search-toc" open></lf-toc>' +
    '<section id="s1"><h2>First</h2><p id="p1">alpha and alpha</p></section>' +
    '<section id="s2"><h2>Second</h2><p id="p2">beta</p></section>' +
    '<section id="s3"><h2>Third</h2><p id="p3">alpha end</p></section>' +
    '<section id="s4"><h2>Fourth</h2><p>tail</p></section></main>';

  const container = document.createElement("div");
  document.body.append(container);
  let nodes = parseNodes(baseMarkup);
  documentRuntime.registry.set(pageSourceAtom, nodes);
  const tree = mountTree(container, nodes);
  t.after(() => {
    publishPageSearch(EMPTY_PAGE_SEARCH);
    tree.close();
    container.remove();
    documentRuntime.registry.set(pageSourceAtom, []);
  });

  await settle();
  const main = /** @type {HTMLElement} */ (container.querySelector("main"));
  const toc = () => /** @type {HTMLElement} */ (main.querySelector("lf-toc"));

  const p1Text = /** @type {Text} */ (main.querySelector("#p1")?.firstChild);
  const p3Text = /** @type {Text} */ (main.querySelector("#p3")?.firstChild);
  const matches = /** @type {any} */ ([
    {
      startContainer: p1Text,
      startOffset: 0,
      endContainer: p1Text,
      endOffset: 5,
      collapsed: false,
    },
    {
      startContainer: p1Text,
      startOffset: 10,
      endContainer: p1Text,
      endOffset: 15,
      collapsed: false,
    },
    {
      startContainer: p3Text,
      startOffset: 0,
      endContainer: p3Text,
      endOffset: 5,
      collapsed: false,
    },
  ]);

  const rowStates = () =>
    [...toc().querySelectorAll("li")].map((row) =>
      row.getAttribute("data-lf-toc-match"),
    );

  // Open search with no matches marks nothing.
  publishPageSearch({
    open: true,
    query: "zzz",
    finding: false,
    active: -1,
    matches: [],
  });
  await settle();
  assert.deepEqual(rowStates(), [null, null, null]);

  // First streaming slice publishes matches 0..1; second slice appends match 2.
  const firstSlice = matches.slice(0, 2);
  publishPageSearch({
    open: true,
    query: "alpha",
    finding: true,
    active: 0,
    matches: firstSlice,
  });
  await settle();
  assert.deepEqual(rowStates(), ["active", null, null]);

  publishPageSearch({
    open: true,
    query: "alpha",
    finding: false,
    active: 0,
    matches,
  });
  await settle();
  assert.deepEqual(rowStates(), ["active", null, "match"]);

  // Stepping within First (match 0 -> 1) keeps First active without changing rows.
  publishPageSearch({
    open: true,
    query: "alpha",
    finding: false,
    active: 1,
    matches,
  });
  await settle();
  assert.deepEqual(rowStates(), ["active", null, "match"]);

  // Stepping to match 2 moves active to Third.
  publishPageSearch({
    open: true,
    query: "alpha",
    finding: false,
    active: 2,
    matches,
  });
  await settle();
  assert.deepEqual(rowStates(), ["match", null, "active"]);

  // Adding a heading while search is open updates the outline rows.
  nodes = reviseSource(
    nodes,
    parseNodes(withFourthMarkup),
    {
      held: null,
      arriving: null,
    },
    readAtom,
  );
  documentRuntime.registry.set(pageSourceAtom, nodes);
  tree.revise(nodes);
  document.dispatchEvent(new CustomEvent("lf-page-interface"));
  await settle();
  assert.deepEqual(rowStates(), ["match", null, "active", null]);

  // A revision that recreates a section unchanged leaves the rows as they were, and
  // the counts place matches by the new section, on either side of its start.
  const thirdBefore = main.querySelector("#s3");
  const mainSource = /** @type {any} */ (nodes[0]);
  const recreatedMain = sealed({
    ...mainSource,
    children: sealed(
      mainSource.children.map((/** @type {any} */ child) =>
        typeof child !== "string" && child.attrs?.id === "s3"
          ? sealed({ ...child, key: freshKey() })
          : child,
      ),
    ),
  });
  nodes = sealed([recreatedMain]);
  documentRuntime.registry.set(pageSourceAtom, nodes);
  tree.revise(nodes);
  document.dispatchEvent(new CustomEvent("lf-page-interface"));
  await settle();
  const recreated = /** @type {Element} */ (main.querySelector("#s3"));
  assert.notEqual(recreated, thirdBefore);

  /** @param {Node | null | undefined} text @param {number} start @param {number} end */
  const range = (text, start, end) => ({
    startContainer: text,
    startOffset: start,
    endContainer: text,
    endOffset: end,
    collapsed: false,
  });
  publishPageSearch({
    open: true,
    query: "e",
    finding: false,
    active: 0,
    matches: /** @type {any} */ ([
      range(main.querySelector("#p2")?.firstChild, 1, 2),
      range(recreated.querySelector("p")?.firstChild, 6, 7),
    ]),
  });
  await settle();
  assert.deepEqual(rowStates(), [null, "active", "match", null]);

  // Closing search clears every match mark.
  publishPageSearch(EMPTY_PAGE_SEARCH);
  await settle();
  assert.deepEqual(rowStates(), [null, null, null, null]);
});
