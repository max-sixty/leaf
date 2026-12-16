/* How long the place a widget's walk stop says stands (runtime/records/walk-position.js,
   `WalkStop`): for the step's moment, no longer than the part stands on its stop and no
   longer than focus stays on a stop that held it, and a step onto the place the last one
   said is a step of its own. Where the widget's walk stands (`widgetPlace`) lasts as long
   as the part. A step whose list stands whole in view says none, which takes a laid-out
   page to show (tests/browser/test_render_floating_panel.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers";

import "./boot.mjs";
import { Atom, Effect, Fiber, Mount, Queue, Stream } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { NOTICE_MS } from "/runtime/transport/notifications.js";
import {
  beginWalk,
  onWalkLeavingInput,
  onWalkLocation,
  retireWalk,
  walkPosition,
  walkPositionAtom,
  walkStops,
  WalkStop,
  widgetPlace,
} from "/runtime/records/walk-position.js";

const settled = () => new Promise((resolve) => setImmediate(resolve));
/** @param {number} position @param {number} [step] */
const hunk = (position, step = position) => ({
  noun: "Hunk",
  position,
  total: 7,
  step,
});
const said = () => walkPosition()?.text ?? null;

/** Stands the walk stop on `stop` at `place`, as a widget's view applies it, and returns
 *  what moves it on and what takes it away.
 *  @param {import("node:test").TestContext} t @param {Element} stop
 *  @param {ReturnType<typeof hunk>} place */
async function stand(t, stop, place) {
  const places = Effect.runSync(Queue.unbounded());
  const fiber = Effect.runFork(
    Effect.scoped(
      Mount.run(WalkStop, {
        node: stop,
        args: place,
        changes: Stream.fromQueue(places),
        send: () => Effect.void,
      }),
    ),
  );
  const away = async () => {
    await Effect.runPromise(Fiber.interrupt(fiber));
    await settled();
  };
  t.after(away);
  await settled();
  return {
    /** @param {ReturnType<typeof hunk>} next */
    to: async (next) => {
      Queue.offerUnsafe(places, next);
      await settled();
    },
    away,
  };
}
// A stop in the page, on a clock the test runs, so no step's moment outlives its test.
/** @param {import("node:test").TestContext} t */
function row(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = document.body.appendChild(document.createElement("div"));
  t.after(() => stop.remove());
  return stop;
}
/** @param {import("node:test").TestContext} t @param {number} ms */
async function wait(t, ms) {
  t.mock.timers.tick(ms);
  await settled();
}

test("a place a widget's walk stop says stands for the step's moment", async (t) => {
  const stop = row(t);
  const walk = await stand(t, stop, hunk(3));
  assert.deepEqual([said(), walkPosition()?.target], ["Hunk 3 of 7", stop]);
  // A later step's moment runs from that step.
  await wait(t, NOTICE_MS - 1);
  await walk.to(hunk(4));
  await wait(t, NOTICE_MS - 1);
  assert.equal(said(), "Hunk 4 of 7");
  await wait(t, 1);
  assert.equal(said(), null);
  // Where the walk stands outlasts the moment, as long as the part does.
  assert.deepEqual(widgetPlace(readAtom), hunk(4));
});

test("a step onto the place the last one said is a step of its own", async (t) => {
  const stop = row(t);
  const walk = await stand(t, stop, hunk(3, 1));
  await wait(t, NOTICE_MS - 1);
  await walk.to(hunk(3, 2));
  await wait(t, NOTICE_MS - 1);
  assert.equal(said(), "Hunk 3 of 7");
  await wait(t, 1);
  assert.equal(said(), null);
});

test("a place the widget keeps current follows its list within the moment", async (t) => {
  const stop = row(t);
  const walk = await stand(t, stop, hunk(3, 1));
  await wait(t, NOTICE_MS - 1);
  // The list lost a stop before this one: the same step, at a new place.
  await walk.to({ noun: "Hunk", position: 2, total: 6, step: 1 });
  assert.equal(said(), "Hunk 2 of 6");
  assert.deepEqual(widgetPlace(readAtom), {
    noun: "Hunk",
    position: 2,
    total: 6,
    step: 1,
  });
  await wait(t, 1);
  assert.equal(said(), null);
});

test("a list that changes after the moment says no place again", async (t) => {
  const stop = row(t);
  const walk = await stand(t, stop, hunk(3, 1));
  await wait(t, NOTICE_MS);
  assert.equal(said(), null);
  await walk.to({ noun: "Hunk", position: 2, total: 6, step: 1 });
  assert.equal(said(), null);
});

test("a place goes as its part does, as when the stop leaves", async (t) => {
  const stop = row(t);
  const walk = await stand(t, stop, hunk(3));
  assert.equal(said(), "Hunk 3 of 7");
  await walk.away();
  assert.equal(said(), null);
  assert.equal(widgetPlace(readAtom), null);
});

// A box the test can focus, in the page until the test ends.
/** @param {import("node:test").TestContext} t @param {Element} [within] */
function stopIn(t, within = document.body) {
  const box = within.appendChild(document.createElement("button"));
  t.after(() => box.remove());
  return box;
}

test("a place goes as focus leaves a stop that held it", async (t) => {
  const stop = row(t);
  const [inside, also, away] = [stopIn(t, stop), stopIn(t, stop), stopIn(t)];
  inside.focus();
  const walk = await stand(t, stop, hunk(3));
  // Focus that moves within the stop is the user still at it.
  also.focus();
  assert.equal(said(), "Hunk 3 of 7");
  away.focus();
  assert.equal(said(), null);
  // A widget may stand its stop before it moves focus there.
  await walk.to(hunk(4));
  inside.focus();
  assert.equal(said(), "Hunk 4 of 7");
  away.focus();
  assert.equal(said(), null);
});

test("focus moving elsewhere leaves a place said on a stop that never held it", async (t) => {
  const stop = row(t);
  const [here, there] = [stopIn(t), stopIn(t)];
  here.focus();
  await stand(t, stop, hunk(3));
  there.focus();
  assert.equal(said(), "Hunk 3 of 7");
});

test("a walk whose stops have a standing says each stop's mark", (t) => {
  row(t);
  t.after(retireWalk);
  const marks = [
    { mark: "user", unread: true, working: false },
    { mark: "thread", unread: false, working: true },
    { mark: "draft", unread: false, working: false },
  ];
  const read = () => ({
    target: "b",
    position: 2,
    total: 3,
    noun: "Thread",
    qualifier: "",
    marks,
  });
  assert.equal(beginWalk("marked", read), "Thread 2 of 3");
  assert.deepEqual(walkPosition()?.marks, marks);
  // A walk whose stops have none says no marks.
  beginWalk("plain", () => ({
    target: 4,
    position: 4,
    total: 9,
    noun: "Match",
    qualifier: "",
  }));
  assert.equal(walkPosition()?.marks, null);
});

test("every walk's stops draw as pips, marked where they have a standing", () => {
  const marks = [
    { mark: "user", unread: true, working: false },
    { mark: "thread", unread: false, working: false },
  ];
  assert.deepEqual(walkStops({ marks, position: 2, total: 2, text: "Thread 2 of 2" }), {
    stops: marks,
    at: 1,
    label: "Thread 2 of 2",
  });
  // A walk whose stops have no standing, as a comparison's changes, draws a plain pip
  // per stop, named by its words.
  const plain = { mark: "plain", unread: false, working: false };
  assert.deepEqual(
    walkStops({ marks: null, position: 2, total: 3, text: "Change 2 of 3" }),
    { stops: [plain, plain, plain], at: 1, label: "Change 2 of 3" },
  );
});

test("walkPositionAtom reacts to list changes and retires on departure or leaving input", (t) => {
  row(t);
  t.after(retireWalk);
  const { registry } = documentRuntime;
  const chrome = document.body.appendChild(document.createElement("div"));
  chrome.className = "lf-chrome";
  const card = chrome.appendChild(document.createElement("div"));
  const pageNode = document.body.appendChild(document.createElement("button"));
  t.after(() => {
    chrome.remove();
    pageNode.remove();
  });

  const listAtom = Atom.make({
    stops: ["a", "b"],
    current: /** @type {string | null} */ ("a"),
    noun: /** @type {string | null} */ ("Thread"),
    qualifier: "",
  });
  const read = (get) => {
    const { stops, current, noun, qualifier } = get(listAtom);
    if (!stops.length) return null;
    const index = current ? stops.indexOf(current) : -1;
    return {
      target: index >= 0 ? current : null,
      position: index + 1,
      total: stops.length,
      noun,
      qualifier,
      has: (key) => stops.includes(/** @type {string} */ (key)),
    };
  };

  assert.equal(beginWalk("thread", read), "Thread 1 of 2");
  assert.equal(readAtom(walkPositionAtom)?.text, "Thread 1 of 2");

  // Moving to another stop of the same walk and updating noun/qualifier stays live.
  registry.set(listAtom, {
    stops: ["a", "b", "d1"],
    current: "b",
    noun: null,
    qualifier: "threads and drafts",
  });
  onWalkLocation(card, card);
  assert.equal(readAtom(walkPositionAtom)?.text, "2 of 3 threads and drafts");

  // When the stop stood on leaves the list and its chrome closes onto the page,
  // remaining stops stand at rest until a leaving input retires the walk.
  registry.set(listAtom, {
    stops: ["a"],
    current: null,
    noun: "Thread",
    qualifier: "",
  });
  onWalkLocation(null, card);
  assert.equal(readAtom(walkPositionAtom)?.position, 0);
  assert.equal(readAtom(walkPositionAtom)?.text, "1 thread");

  onWalkLeavingInput();
  assert.equal(readAtom(walkPositionAtom), null);

  // Leaving a stop that still stands in the list retires the walk immediately.
  registry.set(listAtom, {
    stops: ["a", "b"],
    current: "a",
    noun: "Thread",
    qualifier: "",
  });
  assert.equal(beginWalk("thread", read), "Thread 1 of 2");
  registry.set(listAtom, {
    stops: ["a", "b"],
    current: null,
    noun: "Thread",
    qualifier: "",
  });
  onWalkLocation(null, card);
  assert.equal(readAtom(walkPositionAtom), null);

  // Leaving an answered page stop (`!inChrome`) also retires the walk.
  registry.set(listAtom, {
    stops: ["a", "b"],
    current: "a",
    noun: null,
    qualifier: "waiting on me",
  });
  assert.equal(beginWalk("queue", read), "1 of 2 waiting on me");
  registry.set(listAtom, {
    stops: ["b"],
    current: null,
    noun: null,
    qualifier: "waiting on me",
  });
  assert.equal(readAtom(walkPositionAtom)?.text, "1 waiting on me");
  onWalkLocation(null, pageNode);
  assert.equal(readAtom(walkPositionAtom), null);
});
