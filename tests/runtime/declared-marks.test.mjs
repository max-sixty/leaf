/* Declared registry and structural layout marks (`readings/declared-marks.ts`)
   over `tests/declared_marks_cases.json`. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { computeDeclaredMarks } from "/runtime/readings/declared-marks.js";

const casesFile = new URL("../declared_marks_cases.json", import.meta.url);
const { cases } = JSON.parse(await readFile(casesFile, "utf8"));
// The name cases `addressableName` and the server's `element_name` answer, which a
// group's painted `aria-label` answers too.
const nameCases = JSON.parse(
  await readFile(new URL("../name_cases.json", import.meta.url), "utf8"),
);

// The Source the authored tree walks from `element`, whose children the `registry`'s
// declared `views.members` match are views (readings/authored-tree.js, `walkSource`).
const toNode = (element, registry = {}) => {
  const attrs = {};
  for (const { name, value } of element.attributes) attrs[name] = value;
  const members = registry[element.localName]?.views?.members;
  return {
    tag: element.localName,
    attrs,
    children:
      element.localName === "template"
        ? []
        : [...element.childNodes].flatMap((n) =>
            n.nodeType === Node.TEXT_NODE
              ? [n.data]
              : n.nodeType === Node.ELEMENT_NODE
                ? [
                    {
                      ...toNode(n, registry),
                      ...(members && n.matches(members) && { view: true }),
                    },
                  ]
                : [],
          ),
  };
};

for (const fixture of cases) {
  test(`declared marks: ${fixture.name}`, () => {
    const holder = document.createElement("div");
    holder.innerHTML = fixture.html;
    const nodes = [...holder.children].map((element) =>
      toNode(element, fixture.registry),
    );
    const painted = computeDeclaredMarks(nodes, fixture.registry, "page");
    const byId = new Map();
    const collect = (node) => {
      if (node.attrs.id) byId.set(node.attrs.id, painted.get(node) ?? {});
      for (const child of node.children) if (typeof child !== "string") collect(child);
    };
    for (const node of nodes) collect(node);
    for (const [id, expected] of Object.entries(fixture.expected)) {
      assert.deepEqual(byId.get(id), expected, `marks mismatch on #${id}`);
    }
  });
}

test("declared marks on message surface omit space and flow while keeping inline/bound/role", () => {
  const holder = document.createElement("div");
  holder.innerHTML =
    '<section id="s"><lf-board id="b" data-width="available"></lf-board><lf-feed id="f"></lf-feed><lf-zone id="z" label="Pane"></lf-zone></section>';
  const nodes = [...holder.children].map((element) => toNode(element));
  const painted = computeDeclaredMarks(
    nodes,
    {
      "lf-board": { space: "wide" },
      "lf-feed": { scrollable: "end" },
      "lf-zone": { "reading-role": "pane" },
    },
    "message",
  );
  const byId = new Map();
  const collect = (node) => {
    if (node.attrs.id) byId.set(node.attrs.id, painted.get(node) ?? {});
    for (const child of node.children) if (typeof child !== "string") collect(child);
  };
  for (const node of nodes) collect(node);
  assert.deepEqual(byId.get("s"), {});
  assert.deepEqual(byId.get("b"), {});
  assert.deepEqual(byId.get("f"), {
    "data-lf-scrollable": "end",
    "data-lf-scroll": "",
  });
  assert.deepEqual(byId.get("z"), {
    "data-lf-reading-role": "pane",
    "data-lf-scroll-host": "body",
    role: "region",
    "aria-label": "Pane",
  });
});

for (const fixture of nameCases.filter(
  (c) => c.registry?.["lf-group"]?.["reading-role"] === "group",
)) {
  test(`a group's aria-label is its name: ${fixture.id}`, () => {
    const holder = document.createElement("div");
    holder.innerHTML = fixture.markup;
    const [node] = [...holder.children].map((element) => toNode(element));
    const painted =
      computeDeclaredMarks([node], fixture.registry, "page").get(node) ?? {};
    assert.equal(painted["aria-label"] ?? "", fixture.name);
  });
}

test("available picture blocks paint --lf-media-width from markup without touching widgets or multi-item wrappers", () => {
  const holder = document.createElement("div");
  holder.innerHTML = `
    <figure id="fig-svg-w" data-width="available"><div class="lf-scroll"><svg width="820" viewBox="0 0 1640 552"></svg></div><figcaption>Cap</figcaption></figure>
    <figure id="fig-svg-vb" data-width="available"><div class="wrap"><svg viewBox="0,0,880,282"></svg></div></figure>
    <figure id="fig-svg-pct" data-width="available"><svg width="100%" viewBox="0 0 820 276"></svg></figure>
    <figure id="fig-svg-none" data-width="available"><svg></svg></figure>
    <figure id="fig-pic" data-width="available"><a href="#x"><picture><source srcset="a.webp"><img width="820" src="a.png"></picture></a></figure>
    <figure id="fig-img-no-w" data-width="available"><img src="a.png"></figure>
    <figure id="fig-img-named" data-width="available"><img src="/media/0123456789abcdef.820x276.png"></figure>
    <canvas id="bare-canvas" width="900" data-width="available"></canvas>
    <canvas id="bare-canvas-no-w" data-width="available"></canvas>
    <video id="bare-video" width="960" data-width="available"></video>
    <figure id="fig-two" data-width="available"><svg width="400"></svg><svg width="400"></svg></figure>
    <figure id="fig-text" data-width="available">Label <svg width="820"></svg></figure>
    <figure id="fig-widget" data-width="available"><lf-diagram><pre>graph LR</pre></lf-diagram></figure>
    <lf-custom id="custom-widget" data-width="available"><svg width="820"></svg></lf-custom>
    <figure id="fig-wide" data-width="wide"><svg width="820"></svg></figure>
  `;
  const registry = { "lf-diagram": { space: "available" }, "lf-custom": {} };
  const nodes = [...holder.children].map((element) => toNode(element, registry));
  const painted = computeDeclaredMarks(nodes, registry, "page");
  const styleOf = (id) =>
    painted.get(nodes.find((n) => n.attrs.id === id))?.style ?? null;

  assert.equal(styleOf("fig-svg-w"), "--lf-media-width: 820px;");
  assert.equal(styleOf("fig-svg-vb"), "--lf-media-width: 880px;");
  assert.equal(styleOf("fig-svg-pct"), null);
  assert.equal(styleOf("fig-svg-none"), null);
  assert.equal(styleOf("fig-pic"), "--lf-media-width: 820px;");
  assert.equal(styleOf("fig-img-no-w"), null);
  assert.equal(styleOf("fig-img-named"), "--lf-media-width: 820px;");
  assert.equal(styleOf("bare-canvas"), "--lf-media-width: 900px;");
  assert.equal(styleOf("bare-canvas-no-w"), null);
  assert.equal(styleOf("bare-video"), "--lf-media-width: 960px;");
  assert.equal(styleOf("fig-two"), null);
  assert.equal(styleOf("fig-text"), null);
  assert.equal(styleOf("fig-widget"), null);
  assert.equal(styleOf("custom-widget"), null);
  assert.equal(styleOf("fig-wide"), null);
});
