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
