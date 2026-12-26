import assert from "node:assert/strict";
import test from "node:test";
import {
  hold,
  presented,
  read,
  whenPresented,
} from "../../browser/runtime/base/presentation.js";

// Whether `wait` has ended once every microtask queued so far has run.
const endedBy = async (wait) => {
  let ended = false;
  void wait.then(() => (ended = true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return ended;
};

test("a replacement's work stands when its predecessor's ends, and a late end of the old changes nothing", async () => {
  const old = hold("widget:a:render");
  const replacement = hold("widget:a:render");
  const wait = whenPresented(["widget:a:render"]);
  old();
  old();
  assert.equal(await endedBy(wait), false);
  assert.deepEqual(read().pending, ["widget:a:render"]);
  replacement();
  await wait;
  assert.equal(presented(), true);
});

test("work ended and work begun in one step never ends a wait", async () => {
  const leaving = hold("widget:b:render");
  const wait = whenPresented();
  leaving();
  const arriving = hold("widget:b:render");
  assert.equal(await endedBy(wait), false);
  arriving();
  await wait;
});

test("a wait sees work held later in the step that started it", async () => {
  const wait = whenPresented();
  const later = hold("reader:c");
  assert.equal(await endedBy(wait), false);
  later();
  await wait;
});

test("a scoped wait ends without an unrelated region, and a region's drawings hold it", async () => {
  const unrelated = hold("widget:busy:render");
  const first = hold("widget:shared:render:1");
  const second = hold("widget:shared:render:2");
  const wait = whenPresented(["widget:shared:render"]);
  second();
  assert.equal(await endedBy(wait), false);
  assert.equal(presented(["widget:shared:render"]), false);
  assert.equal(presented(["widget:shared:render:2"]), true);
  first();
  await wait;
  assert.equal(presented(), false);
  unrelated();
});
