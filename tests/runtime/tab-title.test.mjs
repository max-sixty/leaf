/* The tab's title carries On Me's count in front of the authored title, follows it to
   zero and a revision of the authored title, and leaves the authored title to every
   reader that asks for it (All pages). */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";

const { authoredTitle, authoredTitleAtom, countedTitle, paintTabTitle } =
  await import("/runtime/base/tab-title.js");
const settled = () => new Promise((resolve) => setTimeout(resolve));

// The tab's title as the page status draws it, from a count of the test's own.
function tabTitle() {
  const count = Atom.make(0);
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => countedTitle(get(count), get(authoredTitleAtom))),
    paintTabTitle,
    { immediate: true },
  );
  return {
    count: (/** @type {number} */ n) => documentRuntime.registry.set(count, n),
    stop: () => {
      stop();
      paintTabTitle(null);
    },
  };
}

test("the count leads the title while above zero and follows it to zero", async () => {
  const authored = document.createElement("title");
  authored.textContent = "Finish the ship review";
  document.head.append(authored);
  const tab = tabTitle();
  try {
    tab.count(2);
    assert.equal(document.title, "(2) Finish the ship review");
    tab.count(1);
    assert.equal(document.title, "(1) Finish the ship review");
    tab.count(0);
    assert.equal(document.title, "Finish the ship review");
    assert.equal(document.head.querySelectorAll("title").length, 1);

    // A revision replaces the authored title node while a count is showing
    // (features/version.js, `activateHead`).
    tab.count(3);
    const revised = document.createElement("title");
    revised.textContent = "Ship review, revised";
    authored.replaceWith(revised);
    await settled();
    assert.equal(document.title, "(3) Ship review, revised");
    tab.count(0);
    assert.equal(document.title, "Ship review, revised");
  } finally {
    tab.stop();
  }
});

test("All pages and a thread card's trail read the authored title whatever the tab shows", () => {
  const tab = tabTitle();
  try {
    tab.count(2);
    assert.match(document.title, /^\(2\) /);
    assert.doesNotMatch(authoredTitle(), /^\(/);
  } finally {
    tab.stop();
  }
});
