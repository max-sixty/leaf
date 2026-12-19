import assert from "node:assert/strict";
import test from "node:test";

const { nextRender } = await import("/runtime/lib/frame-pass.js");
const { createPageGeometry } = await import("/runtime/panel/page-geometry.js");
const { LAYOUT } = await import("/runtime/lib/widget-events.js");
const { Effect, Exit, Layer, Scope } = await import("/vendor/effect-ui.js");

const frame = () => new Promise((resolve) => nextRender(resolve));

test("createPageGeometry coalesces floating chrome refresh on resize and honors reactArmed", async (t) => {
  const counts = {
    preview: 0,
    box: 0,
  };
  let reactActive = false;
  let activeAnchor = { element: "intro" };

  const geometry = createPageGeometry({
    activeActionAnchor: () => activeAnchor,
    refreshBox: () => counts.box++,
    scheduleMarginCardPosition: () => counts.preview++,
    reactArmed: () => reactActive,
  });
  // Its doors, for as long as the test holds the scope a page's root would.
  const scope = Scope.makeUnsafe();
  Effect.runSync(Layer.buildWithScope(geometry.layer, scope));
  t.after(() => Effect.runPromise(Scope.close(scope, Exit.void)));

  // LAYOUT queues the box's placement without double-running when resize runs before the frame.
  document.dispatchEvent(new Event(LAYOUT));
  assert.equal(counts.box, 0);

  window.dispatchEvent(new Event("resize"));
  assert.equal(counts.preview, 1);
  assert.equal(counts.box, 1);
  await frame();
  assert.equal(counts.box, 1, "resize cancelled the earlier queued actionFrame");

  // When reactions own the layout, queued action placement skips refreshBox.
  reactActive = true;
  geometry.pageShifted();
  await frame();
  assert.equal(counts.box, 1);

  // refreshLayout refreshes floating chrome synchronously without queuing a second box pass.
  reactActive = false;
  activeAnchor = { element: "intro" };
  geometry.refreshLayout();
  assert.equal(counts.preview, 2);
  assert.equal(counts.box, 2);
  await frame();
  assert.equal(counts.box, 2);
});
