/* What the comment marks read of the user's focus (annotations/comment-marks.js,
   `located`): a page control's own ring is drawn when it is not delegated to an
   enclosing `data-lf-focus-face`, and `ringBox` resolves that from the DOM without
   reading computed styles. */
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
import { ringBox } from "/runtime/dom/focus-box.js";

test("the marks emit ring only for non-delegated page focus and resolve faces without computed styles", async (t) => {
  document.body.innerHTML = `
    <div class="lf-chrome"><input id="box" /></div>
    <main><article>
      <p>Words <button id="control">Pick</button></p>
      <div id="face" data-lf-focus-face=""><button id="delegated" data-lf-focus-face="control">Row</button></div>
    </article></main>`;
  const close = provideDocumentLayer(
    document,
    commentMarksLayer({
      rowThread: () => null,
      threadRow: () => null,
      marginThread: () => null,
    }),
  );
  const read = window.getComputedStyle;
  let styleReads = 0;
  window.getComputedStyle = (element, pseudo) => {
    styleReads += 1;
    return read(element, pseudo);
  };
  t.after(() => {
    window.getComputedStyle = read;
    close();
    document.body.innerHTML = "";
  });
  const marks = getService(CommentMarkSurface);
  const located = () => Effect.runPromise(Stream.runHead(marks.located));

  // Chrome focus holds no page focus ring.
  focusDestination(document.getElementById("box"), "move");
  const chromeLoc = await located();
  assert.equal(chromeLoc._tag === "Some" ? chromeLoc.value.ring : undefined, null);

  // Delegated focus resolves to its enclosing face with zero getComputedStyle reads,
  // so comment marks leave the ring to the face.
  const delegated = document.getElementById("delegated");
  const face = document.getElementById("face");
  focusDestination(delegated, "move");
  styleReads = 0;
  assert.equal(ringBox(delegated), face);
  assert.equal(styleReads, 0);
  const delegatedLoc = await located();
  assert.equal(
    delegatedLoc._tag === "Some" ? delegatedLoc.value.ring : undefined,
    null,
  );

  // A standalone page control wears its own focus ring.
  const control = document.getElementById("control");
  focusDestination(control, "move");
  styleReads = 0;
  assert.equal(ringBox(control), control);
  assert.equal(styleReads, 0);
  const pageLoc = await located();
  assert.equal(pageLoc._tag === "Some" ? pageLoc.value.ring : undefined, control);
});
