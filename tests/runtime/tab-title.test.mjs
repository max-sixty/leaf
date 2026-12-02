/* The tab's title carries On Me's count in front of the authored title, follows it to
   zero, and leaves the authored title to every reader that asks for it (All pages). */
import assert from "node:assert/strict";
import test from "node:test";

const { authoredTitle, paintTabTitle } = await import("/runtime/base/tab-title.js");
const settled = () => new Promise((resolve) => setTimeout(resolve));

test("the count leads the title while above zero and follows it to zero", async () => {
  const authored = document.createElement("title");
  authored.textContent = "Finish the ship review";
  document.head.append(authored);

  // A page that has waited on nobody keeps its head as authored.
  paintTabTitle(0);
  assert.equal(document.head.querySelectorAll("title").length, 1);
  paintTabTitle(2);
  assert.equal(document.title, "(2) Finish the ship review");
  paintTabTitle(1);
  assert.equal(document.title, "(1) Finish the ship review");
  // At zero the count's title stays and repeats the authored one, so On Me emptying
  // and filling again changes no child of the head.
  const children = [...document.head.children];
  paintTabTitle(0);
  assert.equal(document.title, "Finish the ship review");
  paintTabTitle(1);
  assert.equal(document.title, "(1) Finish the ship review");
  paintTabTitle(0);
  assert.deepEqual([...document.head.children], children);

  // A revision replaces the authored title node while a count is showing
  // (features/version-patch.js, `activateHead`).
  paintTabTitle(3);
  const revised = document.createElement("title");
  revised.textContent = "Ship review, revised";
  authored.replaceWith(revised);
  await settled();
  assert.equal(document.title, "(3) Ship review, revised");
  paintTabTitle(0);
  assert.equal(document.title, "Ship review, revised");
});

test("All pages and a thread card's trail read the authored title whatever the tab shows", () => {
  paintTabTitle(2);
  assert.match(document.title, /^\(2\) /);
  assert.doesNotMatch(authoredTitle(), /^\(/);
  paintTabTitle(0);
});
