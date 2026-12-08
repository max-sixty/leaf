/* A composer's media projection removes only the suffix its writer appended, and an
   image link pressed before startup seats the viewer keeps its own destination. */
import assert from "node:assert/strict";
import test from "node:test";

import {
  isZoomableImage,
  mediaViewer,
  readAttachedMedia,
  writeAttachedMedia,
} from "/runtime/records/media.js";

test("a stored draft preserves its exact text through the attached-media projection", () => {
  const images = ["/media/051bee487bfb5d13.png", "/media/aaaaaaaaaaaaaaaa.png"];
  for (const text of [
    "",
    "First line",
    "\nFirst line\n",
    "First line\n\n\n\n",
    "\n\n",
    "First\n\n\n\nLast",
  ])
    for (const paths of [[], images.slice(0, 1), images]) {
      const written = writeAttachedMedia(text, paths);
      const read = readAttachedMedia(written);
      assert.deepEqual(read, { text, paths }, JSON.stringify({ text, paths }));
      assert.equal(writeAttachedMedia(read.text, read.paths), written);
    }
  const inline =
    "An authored image ![Attached image](/media/051bee487bfb5d13.png) stays here.";
  assert.deepEqual(readAttachedMedia(inline), { text: inline, paths: [] });
});

test("an image link pressed before the viewer has a home keeps its own destination", () => {
  // Startup attaches the viewer to the chrome after the module registers its press
  // handler; a press between the two follows the link rather than opening nothing.
  assert.equal(mediaViewer.isConnected, false);
  const link = document.createElement("a");
  link.href = "/media/051bee487bfb5d13.png";
  const image = document.createElement("img");
  image.src = link.href;
  link.append(image);
  document.body.append(link);
  const press = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  /** @type {unknown[]} */
  const errors = [];
  const report = (/** @type {ErrorEvent} */ event) => errors.push(event.error);
  window.addEventListener("error", report);
  try {
    link.dispatchEvent(press);
  } finally {
    window.removeEventListener("error", report);
    link.remove();
  }
  assert.deepEqual(errors, []);
  assert.equal(press.defaultPrevented, false);
  assert.equal(mediaViewer.open, false);
});

test("standalone authored /media/ images are zoomable and non-standalone or decorative ones are not", () => {
  const host = document.createElement("div");
  host.innerHTML = `
    <img id="standalone" src="/media/051bee487bfb5d13.png" alt="Chart screenshot">
    <img id="decorative" src="/media/051bee487bfb5d13.png" alt="">
    <img id="whitespace-alt" src="/media/051bee487bfb5d13.png" alt="   ">
    <img id="hidden-self" src="/media/051bee487bfb5d13.png" alt="Hidden" aria-hidden="true">
    <div aria-hidden="true"><img id="hidden-ancestor" src="/media/051bee487bfb5d13.png" alt="Hidden"></div>
    <img id="mapped" src="/media/051bee487bfb5d13.png" alt="Mapped" usemap="#m">
    <a href="/media/051bee487bfb5d13.png"><img id="in-link" src="/media/051bee487bfb5d13.png" alt="Linked"></a>
    <button type="button"><img id="in-button" src="/media/051bee487bfb5d13.png" alt="Button"></button>
    <div role="button"><img id="in-role-button" src="/media/051bee487bfb5d13.png" alt="Role button"></div>
    <details><summary><img id="in-summary" src="/media/051bee487bfb5d13.png" alt="Summary"></summary></details>
    <label><input type="checkbox"><img id="in-label" src="/media/051bee487bfb5d13.png" alt="Label"></label>
    <div data-lf-gen="1"><img id="in-gen" src="/media/051bee487bfb5d13.png" alt="Widget generated"></div>
    <lf-worktree id="wt"><div data-lf-gen="1"><div data-lf-authored="1"><img id="in-outlet" src="/media/051bee487bfb5d13.png" alt="Worktree capture"></div></div></lf-worktree>
    <div class="lf-ui"><img id="in-ui" src="/media/051bee487bfb5d13.png" alt="Chrome"></div>
    <img id="page-asset" src="/page/logo.png" alt="Page asset">
    <img id="external" src="https://example.com/media/051bee487bfb5d13.png" alt="External">
  `;
  document.body.append(host, mediaViewer);
  try {
    assert.equal(isZoomableImage(host.querySelector("#standalone")), true);
    assert.equal(isZoomableImage(host.querySelector("#in-outlet")), true);
    for (const id of [
      "decorative",
      "whitespace-alt",
      "hidden-self",
      "hidden-ancestor",
      "mapped",
      "in-link",
      "in-button",
      "in-role-button",
      "in-summary",
      "in-label",
      "in-gen",
      "in-ui",
      "page-asset",
      "external",
    ])
      assert.equal(isZoomableImage(host.querySelector(`#${id}`)), false, id);

    // Clicking the standalone /media/ image opens mediaViewer; clicking decorative does not.
    const decorativeClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    host.querySelector("#decorative").dispatchEvent(decorativeClick);
    assert.equal(decorativeClick.defaultPrevented, false);
    assert.equal(mediaViewer.open, false);

    const standaloneClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    host.querySelector("#standalone").dispatchEvent(standaloneClick);
    assert.equal(standaloneClick.defaultPrevented, true);
    assert.equal(mediaViewer.open, true);
    mediaViewer.close();
  } finally {
    if (mediaViewer.open) mediaViewer.close();
    mediaViewer.remove();
    host.remove();
  }
});
