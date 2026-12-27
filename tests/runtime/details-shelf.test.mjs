/* Note ownership and authored-detail restoration, through the notes a view draws
   (`relatedNote`). Browser navigation tests retain the native ARIA relation and
   shadow-tree accessibility checks. happy-dom lacks ariaDetailsElements, so this rule
   test models that native setter's empty attribute. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Html, Schema } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { relatedNote } from "/runtime/features/details-shelf.js";
import { mountChrome } from "./chrome-root.mjs";

test("a view's notes stand after authored details, which come back with the last", async (t) => {
  const root = document.createElement("section");
  root.innerHTML =
    '<p id="shelf-held" aria-details="shelf-own">Held.</p>' +
    '<p id="shelf-own">Own details.</p><p id="shelf-later">Later details.</p>';
  document.body.append(root);
  const held = root.querySelector("#shelf-held");
  let relation = [];
  let writes = 0;
  Object.defineProperty(held, "ariaDetailsElements", {
    get: () => relation,
    set: (value) => {
      relation = value;
      writes++;
      held.setAttribute("aria-details", "");
    },
  });
  const elements = Atom.make(new Map());
  const Name = relatedNote("ShelfTest.name", elements, { says: "Noted" });
  const Notes = Html.component({
    name: "ShelfTest",
    props: Schema.Struct({ keys: Schema.Array(Schema.String) }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.div.class("lf-details-shelf").children(
        h.props.keys.map((key) =>
          h.button
            .key(key)
            .attrs({ id: `shelf-${key}` })
            .onMount(Name({ key })),
        ),
      ),
  });
  const host = document.createElement("div");
  document.body.append(host);
  const props = Atom.make({ keys: ["one", "two"] });
  const chrome = mountChrome(Notes, host, props);
  t.after(() => {
    chrome.close();
    host.remove();
    root.remove();
  });
  const named = () => relation.map((node) => node.id);
  const draw = async (keys) => {
    documentRuntime.registry.set(elements, new Map(keys.map((key) => [key, held])));
    documentRuntime.registry.set(props, { keys });
    await chrome.committed();
  };

  await draw(["one", "two"]);
  assert.deepEqual(named(), ["shelf-own", "shelf-one", "shelf-two"]);
  assert.equal(held.getAttribute("aria-description"), "Noted");
  // The page's own value, as a revision patching the element writes it while notes
  // stand, is the one the notes stand after and the last one gives back.
  held.setAttribute("aria-details", "shelf-later");
  await draw(["two"]);
  assert.deepEqual(named(), ["shelf-later", "shelf-two"]);
  const before = writes;
  await draw(["two"]);
  assert.equal(writes, before, "an unchanged relation writes nothing");
  assert.equal(held.getAttribute("aria-description"), "Noted");
  await draw([]);
  assert.equal(held.hasAttribute("aria-description"), false);
  assert.equal(held.getAttribute("aria-details"), "shelf-later");

  // The page's own description stands while the notes do, and after.
  held.setAttribute("aria-description", "The page's own.");
  await draw(["one"]);
  assert.equal(held.getAttribute("aria-description"), "The page's own.");
  await draw([]);
  assert.equal(held.getAttribute("aria-description"), "The page's own.");
});
