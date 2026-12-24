import assert from "node:assert/strict";
import test from "node:test";

const { nextRender } = await import("/runtime/lib/frame-pass.js");
const { pageGeometryLayer, refreshLayout, roomChanged } =
  await import("/runtime/annotations/page-geometry.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { LAYOUT } = await import("/runtime/lib/widget-events.js");
const { openOn, placedBy, shut } =
  await import("/runtime/annotations/composing/box.js");
const { Effect, Exit, Layer, Scope } = await import("/vendor/effect-ui.js");

const frame = () => new Promise((resolve) => nextRender(resolve));

test("the page's geometry coalesces floating chrome refresh on resize", async (t) => {
  const counts = { preview: 0, box: 0 };
  // The comment box floating open on a passage, whose placement counts what asks it to
  // stand again.
  openOn({
    anchor: { element: "intro" },
    draft: "comment:intro",
    revision: 1,
    about: null,
    over: null,
    point: null,
  });
  const unplace = placedBy({ place: () => Boolean(++counts.box) });
  const unfollow = documentRuntime.registry.subscribe(
    roomChanged,
    () => counts.preview++,
  );
  // Its doors, for as long as the test holds the scope a page's root would.
  const scope = Scope.makeUnsafe();
  Effect.runSync(Layer.buildWithScope(pageGeometryLayer, scope));
  t.after(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    unfollow();
    unplace();
    shut(null);
  });

  // LAYOUT queues the box's placement without double-running when resize runs before the frame.
  document.dispatchEvent(new Event(LAYOUT));
  assert.equal(counts.box, 0);

  window.dispatchEvent(new Event("resize"));
  assert.equal(counts.preview, 1);
  assert.equal(counts.box, 1);
  await frame();
  assert.equal(counts.box, 1, "resize cancelled the earlier queued actionFrame");

  // refreshLayout refreshes floating chrome synchronously without queuing a second box pass.
  refreshLayout();
  assert.equal(counts.preview, 2);
  assert.equal(counts.box, 2);
  await frame();
  assert.equal(counts.box, 2);
});
