/* The contents' disclosure on an element: the reader's fold, which the tab keeps, across
   a departure and a return. Its forms, its map and where the reader is are the browser
   suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import "../../packages/default/widgets/lf-toc.js";

const task = () => new Promise((resolve) => setTimeout(resolve));

test("the contents the reader opened stay open when the element leaves and comes back", async () => {
  const main = document.createElement("main");
  main.innerHTML =
    '<h1 id="title">Report</h1><lf-toc id="returning-contents"></lf-toc>' +
    '<h2 id="evidence">Evidence</h2><p>Words.</p>';
  document.body.append(main);
  const toc = /** @type {HTMLElement} */ (main.querySelector("lf-toc"));
  const disclosure = () =>
    /** @type {HTMLDetailsElement} */ (toc.querySelector("details.lf-toc-disclosure"));
  try {
    await task();
    const first = disclosure();
    assert.equal(first.open, false);
    first.open = true;
    await task();
    // A thread view that closes takes the element away; one that opens again, in a
    // later task, puts the same element back, and its root draws anew.
    toc.remove();
    await task();
    main.insertBefore(toc, main.querySelector("#evidence"));
    await task();
    assert.notEqual(disclosure(), first);
    assert.equal(disclosure().open, true);
  } finally {
    main.remove();
  }
});
