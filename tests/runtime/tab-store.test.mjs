/* What the tab keeps for a widget (state/tab-store.js): where `keepMember` keeps a
   kept member's value, under the widget's own element, and what `keptMembers` reads
   back for the widget's next root. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  keepMember,
  keptMembers,
  tabStore,
  widgetKey,
} from "/runtime/state/tab-store.js";

/** @param {string} tag @param {string} id */
const widget = (tag, id) => {
  const element = document.createElement(tag);
  element.id = id;
  return element;
};

test("each widget keeps what it names for the tab, apart from every other widget", () => {
  const walk = widget("lf-code", "walk");
  const run = widget("lf-code", "run");
  const other = widget("lf-diff", "walk");
  keepMember(walk, "wrap", undefined, true);
  keepMember(walk, "notes", undefined, "hidden");
  keepMember(other, "wrap", undefined, false);
  assert.deepEqual(keptMembers(walk, ["wrap", "notes"]), {
    wrap: true,
    notes: "hidden",
  });
  assert.deepEqual(keptMembers(other, ["wrap", "notes"]), { wrap: false });
  assert.deepEqual(keptMembers(run, ["wrap", "notes"]), {});
  // A member the widget doesn't name is not read, whatever the tab holds for it.
  assert.deepEqual(keptMembers(walk, ["notes"]), { notes: "hidden" });
});

test("no id or name a widget gives stands for another's", () => {
  const draft = widget("lf-file-editor", "draft");
  const part = widget("lf-file-editor", "draft:part");
  keepMember(draft, "part:text", undefined, "the draft's");
  assert.deepEqual(keptMembers(part, ["text"]), {});
  keepMember(part, "text", undefined, "the part's");
  assert.deepEqual(keptMembers(draft, ["part:text"]), { "part:text": "the draft's" });
  // A record's entry is no member of the name its key spells.
  keepMember(draft, "drafts", undefined, { "kept,wrap": "an entry's" });
  assert.deepEqual(keptMembers(draft, ["wrap", "kept,wrap"]), {});
});

test("a widget with no id keeps nothing, so none takes another's choice", () => {
  const before = tabStore.keys();
  const first = document.createElement("lf-code");
  keepMember(first, "wrap", undefined, true);
  keepMember(first, "drafts", undefined, { "a.md": "one" });
  assert.deepEqual(keptMembers(first, ["wrap", "drafts"]), {});
  assert.deepEqual(keptMembers(document.createElement("lf-code"), ["wrap"]), {});
  assert.deepEqual(tabStore.keys(), before);
});

test("a record is kept an entry to a key and read back whole, and any other value whole", () => {
  const editor = widget("lf-file-editor", "entries");
  const key = (/** @type {string[]} */ ...names) =>
    /** @type {string} */ (widgetKey(editor, "kept", ...names));
  const first = { "a.md": { text: "one" }, "b.md": { text: "two" } };
  keepMember(editor, "drafts", undefined, first);
  assert.equal(tabStore.get(key("drafts", "a.md")), '{"text":"one"}');
  assert.equal(tabStore.get(key("drafts", "b.md")), '{"text":"two"}');
  assert.deepEqual(keptMembers(editor, ["drafts"]), { drafts: first });

  // An entry that is the object the tab holds is not written again.
  const { set } = tabStore;
  /** @type {string[]} */
  const written = [];
  tabStore.set = (at, value) => {
    written.push(at);
    return set.call(tabStore, at, value);
  };
  try {
    const next = { "a.md": first["a.md"], "b.md": { text: "two more" } };
    keepMember(editor, "drafts", first, next);
    assert.deepEqual(written, [key("drafts", "b.md")]);
    written.length = 0;
    // An entry the record lost leaves the tab, and one given as undefined is no entry.
    const last = { "b.md": next["b.md"], "c.md": undefined };
    keepMember(editor, "drafts", next, last);
    assert.deepEqual(written, [key("drafts", "a.md"), key("drafts")]);
    assert.equal(tabStore.get(key("drafts", "a.md")), null);
    assert.deepEqual(keptMembers(editor, ["drafts"]), {
      drafts: { "b.md": { text: "two more" } },
    });
    // A member that stops giving a record keeps its value whole, and none of the entries.
    keepMember(editor, "drafts", last, ["b.md"]);
    assert.equal(tabStore.get(key("drafts", "b.md")), null);
    assert.deepEqual(keptMembers(editor, ["drafts"]), { drafts: ["b.md"] });
    keepMember(editor, "drafts", ["b.md"], null);
    assert.deepEqual(keptMembers(editor, ["drafts"]), { drafts: null });
  } finally {
    tabStore.set = set;
  }
});

test("what the tab holds that no member wrote reads as nothing kept", () => {
  const code = widget("lf-code", "stale");
  tabStore.set(/** @type {string} */ (widgetKey(code, "kept", "wrap")), "true}");
  keepMember(code, "notes", undefined, "hidden");
  assert.deepEqual(keptMembers(code, ["wrap", "notes"]), { notes: "hidden" });
});
