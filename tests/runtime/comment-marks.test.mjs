/* Which focus the comment marks draw: a page control's own, never one in the chrome nor
   one a control delegates to the `data-lf-focus-face` around it, whose face `ringBox`
   finds from the DOM without reading computed styles. The element drawn wears
   `data-lf-projected-mark`; which box draws the mark needs layout. */
import assert from "node:assert/strict";
import test from "node:test";
import { Layer } from "/vendor/effect-ui.js";
import { openLayer } from "./open-layer.mjs";
import { commentMarksLayer } from "/runtime/annotations/comment-marks.js";
import { coreServicesLayer } from "/runtime/document-root.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { ringBox } from "/runtime/dom/focus-box.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { readThreads } from "/runtime/records/thread/placement.js";

test("the marks draw focus on a page control, and leave a delegated face its own", async (t) => {
  document.body.innerHTML = `
    <div class="lf-chrome"><input id="box" /></div>
    <main><article>
      <p>Words <button id="control">Pick</button></p>
      <div id="face" data-lf-focus-face=""><button id="delegated" data-lf-focus-face="control">Row</button></div>
    </article></main>`;
  const scope = openLayer(
    commentMarksLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          coreServicesLayer,
          Layer.succeed(ThreadActions, /** @type {any} */ ({ readThreads })),
        ),
      ),
    ),
  );
  const read = window.getComputedStyle;
  let styleReads = 0;
  window.getComputedStyle = (element, pseudo) => {
    styleReads += 1;
    return read(element, pseudo);
  };
  let open = true;
  const shut = () => {
    if (open) scope.close();
    open = false;
  };
  t.after(() => {
    window.getComputedStyle = read;
    shut();
    document.body.innerHTML = "";
  });
  const focusOn = async (id) => {
    focusDestination(document.getElementById(id), "move");
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => setTimeout(resolve));
    return [...document.querySelectorAll("[data-lf-projected-mark]")].map(
      (marked) => marked.id,
    );
  };
  const face = (id) => {
    styleReads = 0;
    const box = ringBox(document.getElementById(id));
    assert.equal(styleReads, 0);
    return box?.id;
  };

  assert.deepEqual(await focusOn("control"), ["control"]);
  assert.equal(face("control"), "control");
  assert.deepEqual(await focusOn("box"), []);
  assert.deepEqual(await focusOn("delegated"), []);
  assert.equal(face("delegated"), "face");

  assert.deepEqual(await focusOn("control"), ["control"]);
  shut();
  assert.equal(document.querySelector("[data-lf-projected-mark]"), null);
});
