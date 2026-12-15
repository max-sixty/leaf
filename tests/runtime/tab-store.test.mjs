/* What the tab keeps for a widget (state/tab-store.js): where `Kept` persists a kept
   member's value under the widget's id and scope, and what `readKeptMembers` reads back
   for the widget's next root. */
import assert from "node:assert/strict";
import test from "node:test";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom, stateOf } from "/runtime/base/state-atom.js";
import { tabValue } from "/runtime/state/storage.js";
import { Kept, readKeptMembers, widgetKey } from "/runtime/state/tab-store.js";

// What the tab's storage holds under `key`, as the browser keeps it, under the page's
// scope ("" here: dom.mjs).
const held = (/** @type {string} */ key) => sessionStorage.getItem(key);
const heldKeys = () => Object.keys(sessionStorage).sort();

/** @param {string} tag @param {string} id */
const widget = (tag, id) => {
  const element = document.createElement(tag);
  element.id = id;
  return element;
};

/** @param {Element} element @param {string} name @param {unknown} value */
const writeKept = (element, name, value) =>
  documentRuntime.registry.set(Kept.family({ id: element.id, name }), value);

/** @param {Element} element @param {readonly string[]} names */
const readKept = (element, names) => readKeptMembers(readAtom, element.id, names);

test("each widget keeps what it names for the tab, apart from every other widget", () => {
  const walk = widget("lf-code", "walk");
  const run = widget("lf-code", "run");
  const other = widget("lf-diff", "lane");
  writeKept(walk, "wrap", true);
  writeKept(walk, "notes", "hidden");
  writeKept(other, "wrap", false);
  assert.deepEqual(readKept(walk, ["wrap", "notes"]), {
    wrap: true,
    notes: "hidden",
  });
  assert.deepEqual(readKept(other, ["wrap", "notes"]), { wrap: false });
  assert.deepEqual(readKept(run, ["wrap", "notes"]), {});
  // A member the widget doesn't name is not read, whatever the tab holds for it.
  assert.deepEqual(readKept(walk, ["notes"]), { notes: "hidden" });
});

test("no id or name a widget gives stands for another's", () => {
  const draft = widget("lf-file-editor", "draft");
  const part = widget("lf-file-editor", "draft:part");
  writeKept(draft, "part:text", "the draft's");
  assert.deepEqual(readKept(part, ["text"]), {});
  writeKept(part, "text", "the part's");
  assert.deepEqual(readKept(draft, ["part:text"]), { "part:text": "the draft's" });
  // A record's entry is no member of the name its key spells.
  writeKept(draft, "drafts", { "kept,wrap": "an entry's" });
  assert.deepEqual(readKept(draft, ["wrap", "kept,wrap"]), {});
});

test("a widget with no id keeps nothing, so none takes another's choice", () => {
  const before = heldKeys();
  const first = document.createElement("lf-code");
  writeKept(first, "wrap", true);
  writeKept(first, "drafts", { "a.md": "one" });
  assert.deepEqual(heldKeys(), before);
});

test("a record is kept an entry to a key and read back whole, and any other value whole", () => {
  const editor = widget("lf-file-editor", "entries");
  const key = (/** @type {string[]} */ ...names) =>
    JSON.stringify([editor.id, "kept", ...names]);
  const first = { "a.md": { text: "one" }, "b.md": { text: "two" } };
  writeKept(editor, "drafts", first);
  assert.equal(held(key("drafts", "a.md")), '{"text":"one"}');
  assert.equal(held(key("drafts", "b.md")), '{"text":"two"}');
  assert.deepEqual(readKept(editor, ["drafts"]), { drafts: first });

  // An entry that is equal to what the tab holds is not written again: the tab's
  // entries this member keeps, by which of them changed.
  /** @type {string[]} */
  const written = [];
  const watched = [key("drafts"), key("drafts", "a.md"), key("drafts", "b.md")];
  const stops = watched.map((at) =>
    documentRuntime.registry.subscribe(tabValue(at), () => written.push(at)),
  );
  try {
    const next = { "a.md": first["a.md"], "b.md": { text: "two more" } };
    writeKept(editor, "drafts", next);
    assert.deepEqual(written, [key("drafts", "b.md")]);
    written.length = 0;
    // An entry the record lost leaves the tab, and one given as undefined is no entry.
    const last = { "b.md": next["b.md"], "c.md": undefined };
    writeKept(editor, "drafts", last);
    assert.deepEqual(written, [key("drafts", "a.md"), key("drafts")]);
    assert.equal(held(key("drafts", "a.md")), null);
    assert.deepEqual(readKept(editor, ["drafts"]), {
      drafts: { "b.md": { text: "two more" } },
    });
    // A member that stops giving a record keeps its value whole, and none of the entries.
    writeKept(editor, "drafts", ["b.md"]);
    assert.equal(held(key("drafts", "b.md")), null);
    assert.deepEqual(readKept(editor, ["drafts"]), { drafts: ["b.md"] });
    writeKept(editor, "drafts", null);
    assert.deepEqual(readKept(editor, ["drafts"]), { drafts: null });
  } finally {
    for (const stop of stops) stop();
  }
});

test("a widget's fold is its own where messages hold widgets of the same id", () => {
  /** @param {import("/runtime/state/page-source.js").OutputScope | undefined} scope */
  const drawn = (scope) => {
    const element = widget("lf-trace", "same");
    element.lfDrawn = {
      source: {
        tag: "lf-trace",
        key: "same",
        attrs: { id: "same" },
        children: [],
        scope,
      },
    };
    return element;
  };
  const message = (/** @type {string} */ id) =>
    drawn({ kind: "message", thread: "t1", message: id });
  const keys = [drawn(undefined), message("m1"), message("m2")].map((element) =>
    widgetKey(element, "fold", "tree"),
  );
  assert.equal(new Set(keys).size, keys.length);
  // Another drawing of the same message shows the same fold.
  const again = drawn({ kind: "message", thread: "t1", message: "m1", drawing: "d2" });
  assert.equal(widgetKey(again, "fold", "tree"), keys[1]);
});

test("what the tab holds that no member wrote reads as nothing kept", () => {
  const code = widget("lf-code", "stale");
  const stale = JSON.stringify([code.id, "kept", "wrap"]);
  sessionStorage.setItem(stale, "true}");
  documentRuntime.registry.refresh(tabValue(stale));
  writeKept(code, "notes", "hidden");
  assert.deepEqual(readKept(code, ["wrap", "notes"]), { notes: "hidden" });
});

test("a tab value is kept as JSON.stringify writes it, and undefined keeps nothing", () => {
  const place = tabValue("lf-test-place");
  // A place as the runtime reads it, with fields it leaves undefined.
  documentRuntime.registry.set(place, { quote: "Held", section: undefined, y: 3 });
  assert.equal(held("lf-test-place"), '{"quote":"Held","y":3}');
  assert.deepEqual(readAtom(place), { quote: "Held", y: 3 });
  // A null is a value like any other.
  documentRuntime.registry.set(place, null);
  assert.equal(held("lf-test-place"), "null");
  assert.equal(readAtom(place), null);
  documentRuntime.registry.set(place, undefined);
  assert.equal(held("lf-test-place"), null);
  assert.equal(readAtom(place), undefined);
});

test("a record's field that holds null comes back holding it", () => {
  const trace = widget("lf-trace", "paced");
  const view = { pace: "review", chosenBookmark: null, at: 3.368 };
  writeKept(trace, "view", view);
  assert.deepEqual(readKept(trace, ["view"]), { view });
});

test("each handle on a tab value is the same entry, which hears the store once", () => {
  const added = [];
  const { addEventListener } = window;
  window.addEventListener = function (type, ...rest) {
    if (type === "storage") added.push(type);
    return addEventListener.call(this, type, ...rest);
  };
  try {
    for (let n = 0; n < 4; n++) {
      const handle = stateOf(tabValue("lf-test-handles"));
      handle.set(n);
      assert.equal(handle.peek(), n);
      assert.equal(readAtom(handle.atom), n);
    }
  } finally {
    window.addEventListener = addEventListener;
  }
  assert.equal(added.length, 1);
});
