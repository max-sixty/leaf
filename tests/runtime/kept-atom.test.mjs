/* What the tab keeps for a widget (state/storage.js): where `Kept.atom` persists a typed
   value under the widget's id and scope, and where `tabKey` and `tabValue` keep runtime
   tab entries. */
import assert from "node:assert/strict";
import test from "node:test";
import { Schema } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom, stateOf } from "/runtime/base/state-atom.js";
import { Kept, tabKey, tabValue } from "/runtime/state/storage.js";
import { scopeKeyOf } from "/runtime/state/widget-output.js";

// What the tab's storage holds under `key`, as the browser keeps it, under the page's
// scope ("" here: dom.mjs).
const held = (/** @type {string} */ key) => sessionStorage.getItem(key);
const heldKeys = () => Object.keys(sessionStorage).sort();

const Wrap = Kept.atom({
  key: "wrap",
  schema: Schema.UndefinedOr(Schema.Boolean),
  defaultValue: () => undefined,
});
const Notes = Kept.atom({
  key: "notes",
  schema: Schema.UndefinedOr(Schema.String),
  defaultValue: () => undefined,
});
const Text = Kept.atom({
  key: "text",
  schema: Schema.UndefinedOr(Schema.String),
  defaultValue: () => undefined,
});
const PartText = Kept.atom({
  key: "part:text",
  schema: Schema.UndefinedOr(Schema.String),
  defaultValue: () => undefined,
});
const Drafts = Kept.atom({
  key: "drafts",
  schema: Schema.UndefinedOr(Schema.NullOr(Schema.Record(Schema.String, Schema.Any))),
  defaultValue: () => undefined,
});
const View = Kept.atom({
  key: "view",
  schema: Schema.UndefinedOr(
    Schema.Struct({
      pace: Schema.String,
      chosenBookmark: Schema.NullOr(Schema.String),
      at: Schema.Number,
    }),
  ),
  defaultValue: () => undefined,
});

test("each widget keeps what it names for the tab, apart from every other widget", () => {
  documentRuntime.registry.set(Wrap.family({ id: "walk" }), true);
  documentRuntime.registry.set(Notes.family({ id: "walk" }), "hidden");
  documentRuntime.registry.set(Wrap.family({ id: "lane" }), false);
  assert.equal(readAtom(Wrap.family({ id: "walk" })), true);
  assert.equal(readAtom(Notes.family({ id: "walk" })), "hidden");
  assert.equal(readAtom(Wrap.family({ id: "lane" })), false);
  assert.equal(readAtom(Notes.family({ id: "lane" })), undefined);
  assert.equal(readAtom(Wrap.family({ id: "run" })), undefined);
  assert.equal(readAtom(Notes.family({ id: "run" })), undefined);
});

test("no id or name a widget gives stands for another's", () => {
  documentRuntime.registry.set(PartText.family({ id: "draft" }), "the draft's");
  assert.equal(readAtom(Text.family({ id: "draft:part" })), undefined);
  documentRuntime.registry.set(Text.family({ id: "draft:part" }), "the part's");
  assert.equal(readAtom(PartText.family({ id: "draft" })), "the draft's");
  // A record's entry is no member of the name its key spells.
  documentRuntime.registry.set(Drafts.family({ id: "draft" }), {
    "kept,wrap": "an entry's",
  });
  assert.equal(readAtom(Wrap.family({ id: "draft" })), undefined);
});

test("a widget with no id keeps nothing in storage, so none takes another's choice", () => {
  const before = heldKeys();
  documentRuntime.registry.set(Wrap.family({ id: "" }), true);
  documentRuntime.registry.set(Drafts.family({ id: "" }), { "a.md": "one" });
  assert.deepEqual(heldKeys(), before);
});

test("a record is kept whole under one key, and drops what it no longer holds", () => {
  const key = JSON.stringify(["entries", "kept", "drafts"]);
  const first = { "a.md": { text: "one" }, "b.md": { text: "two" } };
  documentRuntime.registry.set(Drafts.family({ id: "entries" }), first);
  assert.equal(held(key), JSON.stringify(first));
  assert.deepEqual(readAtom(Drafts.family({ id: "entries" })), first);
  documentRuntime.registry.set(Drafts.family({ id: "entries" }), {
    "b.md": first["b.md"],
  });
  assert.deepEqual(readAtom(Drafts.family({ id: "entries" })), {
    "b.md": first["b.md"],
  });
  documentRuntime.registry.set(Drafts.family({ id: "entries" }), null);
  assert.equal(readAtom(Drafts.family({ id: "entries" })), null);
});

// A document the browser holds for Back still has what it last wrote, though the page
// after it has since taken that out of the store.
test("a value the store has lost is written again, though it is what the page last wrote", () => {
  const entry = tabValue("lf-lost-value");
  documentRuntime.registry.set(entry, { revision: 2 });
  assert.equal(held("lf-lost-value"), '{"revision":2}');
  sessionStorage.removeItem("lf-lost-value");
  documentRuntime.registry.set(entry, { revision: 2 });
  assert.equal(held("lf-lost-value"), '{"revision":2}');
});

test("a widget's tabKey stays distinct where messages hold widgets of the same id", () => {
  const page = tabKey("same", "page", "fold", "tree");
  const m1 = tabKey(
    "same",
    scopeKeyOf({ kind: "message", thread: "t1", message: "m1" }),
    "fold",
    "tree",
  );
  const m2 = tabKey(
    "same",
    scopeKeyOf({ kind: "message", thread: "t1", message: "m2" }),
    "fold",
    "tree",
  );
  assert.equal(new Set([page, m1, m2]).size, 3);
  // Another drawing of the same message shows the same fold.
  const again = tabKey(
    "same",
    scopeKeyOf({ kind: "message", thread: "t1", message: "m1", drawing: "d2" }),
    "fold",
    "tree",
  );
  assert.equal(again, m1);
});

test("what the tab holds that fails schema decoding reads as defaultValue", () => {
  const stale = JSON.stringify(["stale", "kept", "wrap"]);
  sessionStorage.setItem(stale, "true}");
  documentRuntime.registry.refresh(Wrap.family({ id: "stale" }));
  documentRuntime.registry.set(Notes.family({ id: "stale" }), "hidden");
  assert.equal(readAtom(Wrap.family({ id: "stale" })), undefined);
  assert.equal(readAtom(Notes.family({ id: "stale" })), "hidden");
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
  const view = { pace: "review", chosenBookmark: null, at: 3.368 };
  documentRuntime.registry.set(View.family({ id: "paced" }), view);
  assert.deepEqual(readAtom(View.family({ id: "paced" })), view);
  assert.deepEqual(View.read({ id: "paced" }), view);
  assert.equal(View.read({ id: "paced", scope: "message:t1:m1" }), undefined);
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
