/* Authored margin content layout is inert until boot opens it and owns no annotation geometry. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { cache } = createRequire(import.meta.url);

test("import and a closed readDocumentHeaders schedule start no document layout owner", async () => {
  let frames = 0;
  const frame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (...args) => {
    frames += 1;
    return frame(...args);
  };
  try {
    const owner = await import("/runtime/readings/content-layout.js");
    const before = frames;
    owner.scheduleDocumentLayout();
    assert.equal(frames, before);
    const loaded = (path) => Object.keys(cache).some((file) => file.includes(path));
    assert.equal(loaded("/runtime/readings/content-layout."), true);
    assert.equal(loaded("/annotation-overlay/"), false);
    assert.equal(loaded("/page-map-dialog."), false);
  } finally {
    globalThis.requestAnimationFrame = frame;
  }
});

test("an opened document layout reads unchanged headers with no main and says nothing moved", async () => {
  const owner = await import("/runtime/readings/content-layout.js");
  assert.equal(document.querySelector("main"), null);
  const moved = [];
  const hear = (event) => moved.push(event.type);
  document.addEventListener("lf-layout", hear);
  try {
    owner.openDocumentLayout();
    owner.settleDocumentLayout();
    assert.deepEqual(moved, []);
    assert.equal(
      document.documentElement.style.getPropertyValue("--lf-layout-head-h"),
      "",
    );
  } finally {
    document.removeEventListener("lf-layout", hear);
  }
});
