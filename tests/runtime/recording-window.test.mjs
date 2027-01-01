/* The recorder's window: its picture is the page as it stood when the window began, and
   nothing older is anywhere in it. */
import assert from "node:assert/strict";
import test from "node:test";
import { RecordingWindow } from "/runtime/shared/recording-window.js";

const WINDOW = 1000;
/** @param {number} id @param {string} textContent */
const text = (id, textContent) => ({ type: 3, id, textContent });
/** @param {number} id @param {string} tagName @param {any[]} childNodes @param {any} [attributes] */
const element = (id, tagName, childNodes, attributes = {}) => ({
  type: 2,
  id,
  tagName,
  attributes,
  childNodes,
});
/** @param {number} timestamp @param {any} data @returns {any} */
const change = (timestamp, data) => ({
  type: 3,
  timestamp,
  data: {
    source: 0,
    texts: [],
    attributes: [],
    removes: [],
    adds: [],
    ...data,
  },
});
const opened = () => {
  const kept = new RecordingWindow(WINDOW);
  const body = element(2, "body", [
    element(3, "p", [text(4, "one")], { style: "color: red;" }),
    element(5, "input", [], { type: "text" }),
  ]);
  /** @type {any[]} */
  const first = [
    { type: 4, timestamp: 0, data: { href: "", width: 800, height: 600 } },
    {
      type: 2,
      timestamp: 0,
      data: {
        node: { type: 0, id: 1, childNodes: [body] },
        initialOffset: { left: 0, top: 0 },
      },
    },
  ];
  for (const event of first) kept.add(event);
  return kept;
};
/** @param {RecordingWindow} kept @param {number} now @returns {any[]} */
const taken = (kept, now) => JSON.parse(JSON.stringify(kept.take(now)));

test("what passes out of the window goes into the picture it starts from", () => {
  const kept = opened();
  kept.add(
    change(100, { adds: [{ parentId: 2, nextId: 5, node: element(6, "ul", []) }] }),
  );
  // rrweb can name a sibling before the addition that brings it.
  kept.add(
    change(200, {
      texts: [{ id: 4, value: "two" }],
      attributes: [
        { id: 3, attributes: { style: { color: false, top: "1px" }, title: "t" } },
      ],
      adds: [
        { parentId: 6, nextId: 8, node: element(7, "li", []) },
        { parentId: 6, nextId: null, node: element(8, "li", []) },
      ],
    }),
  );
  kept.add({ type: 3, timestamp: 300, data: { source: 3, id: 1, x: 0, y: 90 } });
  kept.add({ type: 3, timestamp: 1500, data: { source: 3, id: 1, x: 0, y: 120 } });

  const [meta, { data }, , ...rest] = taken(kept, 1600);
  assert.equal(meta.timestamp, 600);
  assert.deepEqual(data.initialOffset, { left: 0, top: 90 });
  assert.deepEqual(data.node.childNodes[0].childNodes, [
    element(3, "p", [text(4, "two")], { style: "top: 1px;", title: "t" }),
    element(6, "ul", [element(7, "li", []), element(8, "li", [])]),
    element(5, "input", [], { type: "text" }),
  ]);
  assert.deepEqual(
    rest.map(({ timestamp }) => timestamp),
    [1500, 1600],
  );
});

test("a field opened in the window wears the sheets told before it, from its first frame", () => {
  const sheet = { styleId: 1, rules: [{ rule: "p { color: red }", index: 0 }] };
  /** @param {number} timestamp @param {any} data @returns {any} */
  const adopts = (timestamp, data) => ({
    type: 3,
    timestamp,
    data: { source: 15, ...data },
  });
  const kept = opened();
  kept.add(adopts(10, { id: 3, styleIds: [1], styles: [sheet] }));
  kept.add(change(20, { removes: [{ parentId: 2, id: 3 }] }));
  const field = { ...element(9, "leaf-text", []), isShadowHost: true };
  kept.add(change(2000, { adds: [{ parentId: 2, nextId: null, node: field }] }));
  kept.add(adopts(2090, { id: 9, styleIds: [1] }));
  const sheets = taken(kept, 2100).filter(({ data }) => data.source === 15);
  assert.deepEqual(
    sheets.map(({ timestamp, data }) => [timestamp, data.id, data.styles?.length]),
    [
      [1100, 1, 1],
      [2000, 9, undefined],
    ],
  );
});

test("words typed and removed before the window are not in it", () => {
  const kept = opened();
  kept.add({
    type: 3,
    timestamp: 100,
    data: { source: 5, id: 5, text: "draft", isChecked: false },
  });
  kept.add(
    change(200, { adds: [{ parentId: 3, nextId: null, node: text(9, "said") }] }),
  );
  kept.add(change(300, { removes: [{ parentId: 3, id: 9 }] }));
  kept.add({
    type: 3,
    timestamp: 400,
    data: { source: 5, id: 5, text: "", isChecked: false },
  });
  // While the window holds them they are there, so their absence below is their age's.
  assert.match(JSON.stringify(taken(kept, 1050)), /draft.*said/);
  // No change has come since, so taking the recording is what ages it.
  assert.doesNotMatch(JSON.stringify(taken(kept, 5000)), /draft|said/);
});
