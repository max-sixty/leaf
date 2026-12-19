import assert from "node:assert/strict";
import test from "node:test";
import { createPresentationCoordinator } from "../../browser/runtime/base/presentation.js";

// Complete a region immediately.
const presented = (handle) => {
  const presentation = handle.present();
  presentation.resolve();
  return presentation.ready;
};

const setup = () => {
  const failures = [];
  const coordinator = createPresentationCoordinator({
    reportFailure: (reason) => failures.push(reason),
  });
  return { coordinator, failures };
};

test("a superseded value cannot complete the current region", async () => {
  const { coordinator } = setup();
  const publication = coordinator.begin();
  const handle = coordinator.attach("widget");
  const olderPresentation = handle.present();
  const newerPresentation = handle.present();
  coordinator.seal(publication);

  olderPresentation.resolve();
  await olderPresentation.ready;
  assert.equal(coordinator.currentPresented(), false);

  newerPresentation.resolve();
  await newerPresentation.ready;
  assert.equal(coordinator.currentPresented(), true);
});

test("a handle releases the holds it supersedes and leaves running paints to report", async () => {
  const { coordinator, failures } = setup();
  const publication = coordinator.begin();
  const handle = coordinator.attach("widget");
  const hold = handle.present();
  const running = handle.present();
  const paint = Promise.withResolvers();
  running.resolve(paint.promise);
  // The newer presentation settled the hold its renderer left open.
  await hold.ready;

  const latest = handle.present();
  coordinator.seal(publication);
  const error = new Error("superseded paint failed");
  paint.reject(error);
  await running.ready;
  assert.deepEqual(failures, [error]);

  // So does disconnecting the renderer.
  handle.disconnect();
  await latest.ready;
  assert.equal(await coordinator.whenCurrentPresented(), "presented");
});

test("a disconnected renderer retires its work and ignores a late completion", async () => {
  const { coordinator, failures } = setup();
  const publication = coordinator.begin();
  const handle = coordinator.attach("widget");
  const presentation = handle.present();
  coordinator.seal(publication);
  handle.disconnect();

  await new Promise(queueMicrotask);
  assert.equal(await coordinator.whenCurrentPresented(), "presented");
  presentation.resolve();
  await presentation.ready;

  assert.deepEqual(failures, []);
});

test("a replacement renderer must complete in place of the retired instance", async () => {
  const { coordinator } = setup();
  const publication = coordinator.begin();
  const oldHandle = coordinator.attach("widget");
  const oldPresentation = oldHandle.present();
  coordinator.seal(publication);

  oldHandle.disconnect();
  const newHandle = coordinator.attach("widget");
  const newPresentation = newHandle.present();
  await new Promise(queueMicrotask);
  oldPresentation.resolve();
  await oldPresentation.ready;
  assert.equal(coordinator.currentPresented(), false);

  newPresentation.resolve();
  await newPresentation.ready;
  assert.equal(coordinator.currentPresented(), true);
});

test("a required replacement reopens readiness after its predecessor retires", async () => {
  const { coordinator } = setup();
  const publication = coordinator.begin();
  const oldHandle = coordinator.attach("widget");
  const oldPresentation = oldHandle.present();
  coordinator.seal(publication);

  oldHandle.disconnect();
  await new Promise(queueMicrotask);
  assert.equal(await coordinator.whenCurrentPresented(), "presented");
  assert.equal(coordinator.currentPresented(), true);

  const replacement = coordinator.attach("widget");
  const replacementPresentation = replacement.present();
  const readiness = coordinator.whenCurrentPresented();
  let ready = false;
  void readiness.then(() => {
    ready = true;
  });
  await Promise.resolve();
  assert.equal(ready, false);
  assert.deepEqual(coordinator.read().pending, ["widget"]);

  oldPresentation.resolve();
  await oldPresentation.ready;
  assert.equal(ready, false);

  replacementPresentation.resolve();
  await replacementPresentation.ready;
  assert.equal(await readiness, "presented");
  assert.equal(coordinator.currentPresented(), true);
});

test("a replacement repairs an already presented publication", async () => {
  const { coordinator } = setup();
  const publication = coordinator.begin();
  const oldHandle = coordinator.attach("widget");
  await presented(oldHandle);
  coordinator.seal(publication);
  assert.equal(await coordinator.whenCurrentPresented(), "presented");

  oldHandle.disconnect();
  const obsoletePresentation = oldHandle.present();
  const replacement = coordinator.attach("widget");
  const replacementPresentation = replacement.present();
  const readiness = coordinator.whenCurrentPresented();
  let ready = false;
  void readiness.then(() => {
    ready = true;
  });
  await Promise.resolve();
  assert.equal(ready, false);
  assert.deepEqual(coordinator.read().pending, ["widget"]);

  obsoletePresentation.resolve();
  await obsoletePresentation.ready;
  assert.equal(ready, false);

  replacementPresentation.resolve();
  await replacementPresentation.ready;
  assert.equal(await readiness, "presented");
  assert.equal(coordinator.currentPresented(), true);
});

test("an asynchronous descendant joins a sealed barrier", async () => {
  const { coordinator } = setup();
  const publication = coordinator.begin();
  const parent = coordinator.attach("parent");
  const parentPresentation = parent.present();
  coordinator.seal(publication);

  const child = coordinator.attach("child");
  const childPresentation = child.present();
  parentPresentation.resolve();
  await parentPresentation.ready;
  assert.deepEqual(coordinator.read().pending, ["child"]);

  childPresentation.resolve();
  await childPresentation.ready;
  assert.equal(coordinator.currentPresented(), true);
});

test("a new publication carries unchanged work and supersedes changed work", async () => {
  const { coordinator } = setup();
  const first = coordinator.begin();
  const stable = coordinator.attach("stable");
  const changed = coordinator.attach("changed");
  const stablePresentation = stable.present();
  const oldChangedPresentation = changed.present();
  coordinator.seal(first);

  const second = coordinator.begin();
  const newChangedPresentation = changed.present();
  coordinator.seal(second);
  stablePresentation.resolve();
  await stablePresentation.ready;
  oldChangedPresentation.resolve();
  await oldChangedPresentation.ready;
  assert.deepEqual(coordinator.read().pending, ["changed"]);

  newChangedPresentation.resolve();
  await newChangedPresentation.ready;
  assert.equal(await coordinator.whenCurrentPresented(), "presented");
});

test("only the current publication seal can present work completed before sealing", async () => {
  const { coordinator } = setup();
  const older = coordinator.begin();
  const current = coordinator.begin();
  const handle = coordinator.attach("widget");
  await presented(handle);

  assert.equal(coordinator.currentPresented(), false);
  assert.equal(coordinator.seal(older), false);
  assert.equal(coordinator.currentPresented(), false);
  assert.equal(coordinator.seal(current), true);
  assert.equal(coordinator.currentPresented(), true);
});

test("an unhandled presentation failure keeps its region pending", async () => {
  const { coordinator, failures } = setup();
  const publication = coordinator.begin();
  const handle = coordinator.attach("document");
  const error = new Error("document rendering failed");
  const presentation = handle.present();
  presentation.reject(error);
  coordinator.seal(publication);
  await assert.rejects(presentation.ready, error);

  assert.deepEqual(failures, [error]);
  assert.equal(coordinator.currentPresented(), false);
  assert.deepEqual(coordinator.read().pending, ["document"]);
});

test("scoped readiness does not wait for an unrelated deferred region", async () => {
  const coordinator = createPresentationCoordinator({ reportFailure: assert.fail });
  const publication = coordinator.begin();
  const page = coordinator.attach("page-widget");
  const thread = coordinator.attach("thread-widget");
  const pagePresentation = page.present();
  const threadPresentation = thread.present();
  coordinator.seal(publication);

  let ready = false;
  const readiness = coordinator
    .whenCurrentRegionsPresented(["thread-widget"])
    .then((outcome) => {
      ready = true;
      return outcome;
    });
  threadPresentation.resolve();
  await threadPresentation.ready;
  assert.equal(await readiness, "presented");
  assert.equal(ready, true);
  assert.deepEqual(coordinator.read().pending, ["page-widget"]);
  pagePresentation.resolve();
  await pagePresentation.ready;
});

test("a domain-scoped wait retires when its value is superseded in the same publication", async () => {
  const coordinator = createPresentationCoordinator({ reportFailure: assert.fail });
  const publication = coordinator.begin();
  const data = coordinator.attach("data:feed:rows");
  const older = data.present();
  coordinator.seal(publication);

  let wanted = true;
  const readiness = coordinator.whenCurrentRegionsPresented(
    ["data:feed:rows"],
    () => wanted,
  );
  wanted = false;
  const newer = data.present();
  newer.resolve();

  assert.equal(await readiness, "superseded");
  await newer.ready;
  older.resolve();
  await older.ready;
});

const flushed = () => new Promise((resolve) => setTimeout(resolve, 0));

test("region readiness observes completion and same-publication replacement without other domains", async () => {
  const { coordinator } = setup();
  const publication = coordinator.begin();
  const first = coordinator.attach("widget");
  const other = coordinator.attach("data");
  const painting = first.present();
  other.present();
  assert.equal(coordinator.currentRegionsPresented(["widget"]), false);
  coordinator.seal(publication);
  painting.resolve();
  await painting.ready;
  assert.equal(coordinator.currentRegionsPresented(["widget"]), true);
  assert.equal(coordinator.currentPresented(), false);

  const replacement = coordinator.attach("widget");
  assert.equal(coordinator.currentRegionsPresented(["widget"]), false);
  const replacementPaint = replacement.present();
  first.disconnect();
  assert.equal(coordinator.currentRegionsPresented(["widget"]), false);
  replacementPaint.resolve();
  await replacementPaint.ready;
  assert.equal(coordinator.currentRegionsPresented(["widget"]), true);

  replacement.present();
  assert.equal(coordinator.currentRegionsPresented(["widget"]), false);
  replacement.disconnect();
  assert.equal(coordinator.currentRegionsPresented(["widget"]), false);
  await Promise.resolve();
  assert.equal(coordinator.currentRegionsPresented(["widget"]), true);
  other.disconnect();
});

test("per-drawing child regions keep their widget prefix pending until every active drawing finishes", async () => {
  const { coordinator } = setup();
  const publication = coordinator.begin();
  const first = coordinator.attach("widget:shared:render:1");
  const second = coordinator.attach("widget:shared:render:2");
  const paintA = first.present();
  const paintB = second.present();
  coordinator.seal(publication);

  // Completing the second drawing must not mark the widget prefix presented while the first is pending.
  paintB.resolve();
  await paintB.ready;
  assert.equal(coordinator.currentRegionsPresented(["widget:shared:render"]), false);
  assert.deepEqual(coordinator.read().pending, ["widget:shared:render:1"]);

  // Disconnecting the second drawing while the first is still pending also keeps it pending.
  second.disconnect();
  assert.equal(coordinator.currentRegionsPresented(["widget:shared:render"]), false);

  paintA.resolve();
  await paintA.ready;
  assert.equal(coordinator.currentRegionsPresented(["widget:shared:render"]), true);
  assert.equal(coordinator.currentPresented(), true);
});

// A subscriber that reads the page once it is presented reads it once per pass: as the publication
// is sealed and every region claimed in it has painted, a region a renderer attached
// and resolves after its own commit included, so it never reads the page as it stood
// before a paint. A region the task that sealed claims after the seal joins that pass.
for (const claimed of ["before the seal", "after the seal"])
  test(`a pass's subscriber hears it once, after a region claimed ${claimed} has painted`, async () => {
    const { coordinator } = setup();
    coordinator.seal(coordinator.begin());
    const heard = [];
    const stop = coordinator.subscribe(() =>
      heard.push(coordinator.currentPresented()),
    );
    await Promise.resolve();
    heard.length = 0;
    const next = coordinator.begin();
    const claim = () => coordinator.attach("page:root").present();
    const committing = claimed === "before the seal" ? claim() : null;
    coordinator.seal(next);
    const root = committing ?? claim();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(heard, [], "the page root has not committed");
    root.resolve();
    await root.ready;
    await Promise.resolve();
    stop();
    assert.deepEqual(heard, [true]);
  });

test("a failing completion observer cannot fail or starve renderer completion", async () => {
  const { coordinator, failures } = setup();
  const publication = coordinator.begin();
  const handle = coordinator.attach("widget");
  const stopFailed = coordinator.subscribe(() => {
    throw new Error("observer broke");
  });
  let observed = false;
  const stopHealthy = coordinator.subscribe(() => {
    observed = coordinator.currentRegionsPresented(["widget"]);
  });
  coordinator.seal(publication);
  await presented(handle);
  assert.equal(observed, true);
  assert.equal(coordinator.currentPresented(), true);
  assert.ok(failures.every((reason) => reason.message === "observer broke"));
  assert.ok(failures.length > 0);
  stopFailed();
  stopHealthy();
});

test("a departure cannot briefly complete an unfinished publication", async () => {
  const { coordinator } = setup();
  const publication = coordinator.begin();
  const leaving = coordinator.attach("leaving");
  await presented(leaving);
  const remaining = coordinator.attach("remaining").present();
  coordinator.seal(publication);
  const readings = [];
  const stop = coordinator.subscribe(() => readings.push(coordinator.read()));
  readings.length = 0;

  // Completion runs first in the microtask queue, before retirement removes the
  // departed region. A replacement can still take its seat until retirement runs, so
  // the departure stays owed until then.
  remaining.resolve();
  leaving.disconnect();
  assert.deepEqual(coordinator.read().pending, ["leaving", "remaining"]);
  await remaining.ready;
  await Promise.resolve();
  stop();

  assert.deepEqual(readings, [{ sealed: true, pending: [] }]);
  assert.equal(coordinator.currentPresented(), true);
});

test("a new publication excludes a region already departing", async () => {
  const { coordinator } = setup();
  const first = coordinator.begin();
  const leaving = coordinator.attach("leaving");
  leaving.present();
  coordinator.seal(first);

  leaving.disconnect();
  const next = coordinator.begin();
  assert.deepEqual(coordinator.read().pending, []);
  coordinator.seal(next);
  assert.equal(await coordinator.whenCurrentPresented(), "presented");
});
