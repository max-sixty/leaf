/* Cross-runtime parity for declared registry marks (`readings/declared-marks.ts`
   vs Python's `revision_delivery.mark_declared`) over `tests/declared_marks_cases.json`. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { computeDeclaredMarks } from "/runtime/readings/declared-marks.js";

const casesFile = new URL("../declared_marks_cases.json", import.meta.url);
const { cases } = JSON.parse(await readFile(casesFile, "utf8"));

const toNode = (element) => {
  const attrs = {};
  for (const { name, value } of element.attributes) attrs[name] = value;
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
                ? [toNode(n)]
                : [],
          ),
  };
};

for (const fixture of cases) {
  test(`declared marks parity: ${fixture.name}`, () => {
    const holder = document.createElement("div");
    holder.innerHTML = fixture.html;
    const nodes = [...holder.children].map(toNode);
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
  const nodes = [...holder.children].map(toNode);
  const painted = computeDeclaredMarks(
    nodes,
    {
      "lf-board": { space: "wide" },
      "lf-feed": { bound: "end" },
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
  assert.deepEqual(byId.get("f"), { "data-lf-bound": "end" });
  assert.deepEqual(byId.get("z"), {
    "data-lf-reading-role": "pane",
    role: "region",
    "aria-label": "Pane",
  });
});
