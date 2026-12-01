import assert from "node:assert/strict";
import test from "node:test";

const { nextRender } = await import("/runtime/lib/frame-pass.js");
const { mountRepaint, repaint } = await import("/runtime/dom/repaint.js");
const { createPageGeometry } = await import("/runtime/panel/page-geometry.js");
const { LAYOUT } = await import("/runtime/lib/widget-events.js");

const frame = () => new Promise((resolve) => nextRender(resolve));

test("mountRepaint runs painters in order, coalesces bursts, and re-queues mid-flush invalidations", async (t) => {
  const order = [];
  let requeue = true;
  mountRepaint([
    () => order.push("first"),
    () => {
      order.push("second");
      if (requeue) {
        requeue = false;
        repaint();
      }
    },
    () => order.push("third"),
  ]);
  t.after(() => mountRepaint([]));

  // Multiple synchronous invalidations coalesce into the mounted frame.
  repaint();
  repaint();
  await frame();
  await frame();

  // First flush ran all 3 painters and re-queued one follow-up pass.
  assert.deepEqual(order, ["first", "second", "third", "first", "second", "third"]);
});

test("mountRepaint([]) cancels an already-queued frame", async () => {
  let ran = 0;
  mountRepaint([() => ran++]);
  mountRepaint([]);
  await frame();
  assert.equal(ran, 0);
});

test("createPageGeometry coalesces floating chrome refresh on resize and honors syncReactLayout", async (t) => {
  const counts = {
    preview: 0,
    actionBar: 0,
    geometryChanged: 0,
    legend: 0,
    drawings: 0,
    legendScrolled: 0,
    repaints: 0,
  };
  let reactActive = false;
  let activeAnchor = { section: "intro" };
  const inspect = document.createElement("div");

  mountRepaint([() => counts.repaints++]);
  t.after(() => mountRepaint([]));
  await frame();
  counts.repaints = 0;

  const geometry = createPageGeometry({
    aim: { isOn: () => false, target: () => null },
    pointer: () => ({ x: -1, y: -1 }),
    designMode: {
      active: () => false,
      target: () => null,
      inspectElement: inspect,
      name: () => "",
    },
    pointerModeActive: () => false,
    targetPaint: {
      clearAim: () => {},
      geometryChanged: () => counts.geometryChanged++,
      labelAim: () => {},
      paintAim: () => false,
    },
    shiftDrawings: () => counts.drawings++,
    queueLegend: () => counts.legend++,
    legendScrolled: () => counts.legendScrolled++,
    activeActionAnchor: () => activeAnchor,
    refreshActionBar: () => counts.actionBar++,
    scheduleThreadPreviewPosition: () => counts.preview++,
    syncReactLayout: () => reactActive,
  });
  geometry.mount();
  t.after(() => geometry.destroy());

  // LAYOUT queues action-bar placement without double-running when resize runs before the frame.
  document.dispatchEvent(new Event(LAYOUT));
  assert.equal(counts.legend, 1);
  assert.equal(counts.actionBar, 0);

  window.dispatchEvent(new Event("resize"));
  assert.equal(counts.preview, 1);
  assert.equal(counts.actionBar, 1);
  await frame();
  assert.equal(counts.actionBar, 1, "resize cancelled the earlier queued actionFrame");
  assert.equal(counts.repaints, 1);

  // When reactions own the layout, queued action placement skips refreshActionBar.
  reactActive = true;
  geometry.pageShifted();
  await frame();
  assert.equal(counts.actionBar, 1);

  // refreshLayout refreshes floating chrome synchronously without queuing a second actionBar pass.
  reactActive = false;
  activeAnchor = { section: "intro" };
  geometry.refreshLayout();
  assert.equal(counts.preview, 2);
  assert.equal(counts.actionBar, 2);
  await frame();
  assert.equal(counts.actionBar, 2);
});
