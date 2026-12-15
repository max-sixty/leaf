/* What the comment marks read of the user's focus (annotations/comment-marks.js,
   `located`): the box that wears its ring only where the marks can draw that focus,
   since reading it styles the page. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Effect, Stream } from "/vendor/effect-ui.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import {
  CommentMarkSurface,
  commentMarksLayer,
} from "/runtime/annotations/comment-marks.js";
import { focusDestination } from "/runtime/dom/focus.js";

const ringReads = (t) => {
  const read = window.getComputedStyle;
  const reads = { count: 0 };
  window.getComputedStyle = (element, pseudo) => {
    const style = read(element, pseudo);
    return new Proxy(style, {
      get(target, name) {
        const value = target[name];
        if (name !== "getPropertyValue")
          return value?.bind ? value.bind(target) : value;
        return (property) => {
          if (property === "--lf-focus-box") reads.count += 1;
          return target.getPropertyValue(property);
        };
      },
    });
  };
  t.after(() => {
    window.getComputedStyle = read;
  });
  return reads;
};

test("the marks read which box wears the ring only for focus they can draw", async (t) => {
  // A comment box in the runtime's own chrome, and a control among the page's words.
  document.body.innerHTML = `
    <div class="lf-chrome"><input id="box" /></div>
    <main><article><p>Words <button id="control">Pick</button></p></article></main>`;
  const close = provideDocumentLayer(
    document,
    commentMarksLayer({
      rowThread: () => null,
      threadRow: () => null,
      marginThread: () => null,
    }),
  );
  t.after(() => {
    close();
    document.body.innerHTML = "";
  });
  const marks = getService(CommentMarkSurface);
  const reads = ringReads(t);
  const located = () => Effect.runPromise(Stream.runHead(marks.located));

  // Typing in the comment box: the box is no page control and wears no draft's
  // outline, so the marks draw no focus there and read no ring.
  focusDestination(document.getElementById("box"), "move");
  await located();
  assert.equal(reads.count, 0);

  // A page control's focus is the marks' to draw, ringed where it wears its own ring.
  focusDestination(document.getElementById("control"), "move");
  await located();
  assert.ok(reads.count > 0);
});
