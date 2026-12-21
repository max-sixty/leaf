import assert from "node:assert/strict";
import test from "node:test";
import {
  hold,
  presented,
  read,
  subscribe,
  whenPresented,
} from "../../browser/runtime/base/presentation.js";

// Whether `wait` has ended once every microtask queued so far has run.
const endedBy = async (wait) => {
  let outcome = null;
  void wait.then((value) => (outcome = value));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return outcome;
};

test("a replacement's work stands when its predecessor's ends, and a late end of the old changes nothing", async () => {
  const old = hold("widget:a:render");
  const replacement = hold("widget:a:render");
  const wait = whenPresented(["widget:a:render"]);
  old();
  old();
  assert.equal(await endedBy(wait), null);
  assert.deepEqual(read().pending, ["widget:a:render"]);
  replacement();
  assert.equal(await wait, "presented");
  assert.equal(presented(), true);
});

test("work ended and work begun in one step never ends a wait", async () => {
  const leaving = hold("widget:b:render");
  const wait = whenPresented();
  leaving();
  const arriving = hold("widget:b:render");
  assert.equal(await endedBy(wait), null);
  arriving();
  assert.equal(await wait, "presented");
});

test("a wait sees work held later in the step that started it", async () => {
  const wait = whenPresented();
  const later = hold("reader:c");
  assert.equal(await endedBy(wait), null);
  later();
  assert.equal(await wait, "presented");
});

test("a scoped wait ends without an unrelated region, and a region's drawings hold it", async () => {
  const unrelated = hold("widget:busy:render");
  const first = hold("widget:shared:render:1");
  const second = hold("widget:shared:render:2");
  const wait = whenPresented(["widget:shared:render"]);
  second();
  assert.equal(await endedBy(wait), null);
  assert.equal(presented(["widget:shared:render"]), false);
  assert.equal(presented(["widget:shared:render:2"]), true);
  first();
  assert.equal(await wait, "presented");
  assert.equal(presented(), false);
  unrelated();
});

test("a wait no longer wanted ends as superseded", async () => {
  const release = hold("data:feed:rows");
  let wanted = true;
  const wait = whenPresented(["data:feed:rows"], () => wanted);
  wanted = false;
  hold("data:feed:rows")();
  assert.equal(await wait, "superseded");
  release();
});

test("a subscriber hears once each time the page comes to be presented, after work the same step held", async () => {
  const heard = [];
  const stop = subscribe(() => heard.push(presented()));
  heard.length = 0;
  const first = hold("page:root");
  first();
  const second = hold("page:root");
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(heard, []);
  second();
  await Promise.resolve();
  stop();
  assert.deepEqual(heard, [true]);
});
