/* Authored margin content layout is inert until its scoped layer opens it and owns no annotation geometry. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Exit, Scope } from "/vendor/effect-ui.js";

test("import and a closed DocumentLayout schedule start no document layout owner", async () => {
  let frames = 0;
  const frame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (...args) => {
    frames += 1;
    return frame(...args);
  };
  try {
    const { DocumentLayout } = await import("/runtime/readings/content-layout.js");
    const layout = Effect.runSync(
      Effect.gen(function* () {
        return yield* DocumentLayout;
      }).pipe(Effect.provide(DocumentLayout.layer)),
    );
    const before = frames;
    layout.schedule();
    assert.equal(frames, before);
    const loaded = (path) =>
      Object.keys(import.meta.require.cache).some((file) => file.includes(path));
    assert.equal(loaded("/runtime/readings/content-layout."), true);
    assert.equal(loaded("/annotation-overlay/"), false);
    assert.equal(loaded("/page-map-dialog."), false);
  } finally {
    globalThis.requestAnimationFrame = frame;
  }
});

test("an opened DocumentLayout reads unchanged headers with no main, says nothing moved, and cleans up on scope close", async () => {
  const { DocumentLayout } = await import("/runtime/readings/content-layout.js");
  assert.equal(document.querySelector("main"), null);
  const moved = [];
  const hear = (event) => moved.push(event.type);
  document.addEventListener("lf-layout", hear);
  const scope = Scope.makeUnsafe();
  try {
    const layout = Effect.runSync(
      Effect.gen(function* () {
        const service = yield* DocumentLayout;
        yield* service.open;
        return service;
      }).pipe(Effect.provide(DocumentLayout.layer), Scope.provide(scope)),
    );
    layout.settle();
    assert.deepEqual(moved, []);
    assert.equal(
      document.documentElement.style.getPropertyValue("--lf-layout-head-h"),
      "",
    );
    Effect.runSync(Scope.close(scope, Exit.void));
    let frames = 0;
    const frame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (...args) => {
      frames += 1;
      return frame(...args);
    };
    try {
      layout.schedule();
      window.dispatchEvent(new Event("resize"));
      assert.equal(frames, 0);
    } finally {
      globalThis.requestAnimationFrame = frame;
    }
  } finally {
    Effect.runSync(Scope.close(scope, Exit.void));
    document.removeEventListener("lf-layout", hear);
  }
});
