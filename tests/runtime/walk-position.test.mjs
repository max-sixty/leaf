/* How long the place a widget's walk stop says stands (runtime/records/walk-position.js,
   `WalkStop`): for the step's moment, no longer than the part stands on its stop and no
   longer than focus stays on a stop that held it, and a step onto the place the last one
   said is a step of its own. Where the widget's walk stands (`widgetPlace`) lasts as long
   as the part. A step whose list stands whole in view says none, which takes a laid-out
   page to show (tests/e2e/browser/floating-panel/status-errors-walks.spec.ts). The panel shows a walk as
   of the frame (`shownWalk`), whose publication retires a walk its reader reads null at
   then, and none whose reader reads null only within a task. */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";

import "./boot.mjs";
import {
  AtomRegistry,
  Effect,
  Fiber,
  Layer,
  Mount,
  Queue,
  Stream,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import { NOTICE_MS, Notifications } from "/runtime/transport/notifications.js";
import { walkStops } from "/runtime/records/walk-pips.js";
import {
  beginWalk,
  retireWalk,
  shownWalk,
  walkPosition,
  walkPublication,
  WalkStop,
  widgetPlace,
} from "/runtime/records/walk-position.js";
import { effectTest, provideDocumentTestLayer } from "./effect-test.mjs";

const frame = () => Effect.promise(() => new Promise((resolve) => nextRender(resolve)));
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
 *  @param {Element} stop @param {ReturnType<typeof hunk>} place */
const stand = (stop, place) =>
  Effect.gen(function* () {
    const places = yield* Queue.unbounded();
    const fiber = yield* Effect.forkScoped(
      Mount.run(WalkStop, {
        node: stop,
        args: place,
        changes: Stream.fromQueue(places),
        send: () => Effect.void,
      }),
    );
    yield* Effect.yieldNow;
    return {
      /** @param {ReturnType<typeof hunk>} next */
      to: (next) =>
        Effect.gen(function* () {
          Queue.offerUnsafe(places, next);
          yield* Effect.yieldNow;
        }),
      away: () => Fiber.interrupt(fiber).pipe(Effect.andThen(Effect.yieldNow)),
    };
  });

// A stop in the page, with `Notifications` on `TestClock`, so no step's moment outlives
// its test.
const row = (t) =>
  Effect.gen(function* () {
    yield* provideDocumentTestLayer(Notifications.layer(() => false));
    const stop = document.body.appendChild(document.createElement("div"));
    t.after(() => stop.remove());
    return stop;
  });

effectTest("a place a widget's walk stop says stands for the step's moment", (t) =>
  Effect.gen(function* () {
    const stop = yield* row(t);
    const walk = yield* stand(stop, hunk(3));
    assert.deepEqual([said(), walkPosition()?.target], ["Hunk 3 of 7", stop]);
    // A later step's moment runs from that step.
    yield* TestClock.adjust(NOTICE_MS - 1);
    yield* walk.to(hunk(4));
    yield* TestClock.adjust(NOTICE_MS - 1);
    assert.equal(said(), "Hunk 4 of 7");
    yield* TestClock.adjust(1);
    assert.equal(said(), null);
    // Where the walk stands outlasts the moment, as long as the part does.
    assert.deepEqual(widgetPlace(readAtom), hunk(4));
  }),
);

effectTest("a step onto the place the last one said is a step of its own", (t) =>
  Effect.gen(function* () {
    const stop = yield* row(t);
    const walk = yield* stand(stop, hunk(3, 1));
    yield* TestClock.adjust(NOTICE_MS - 1);
    yield* walk.to(hunk(3, 2));
    yield* TestClock.adjust(NOTICE_MS - 1);
    assert.equal(said(), "Hunk 3 of 7");
    yield* TestClock.adjust(1);
    assert.equal(said(), null);
  }),
);

effectTest("a place the widget keeps current follows its list within the moment", (t) =>
  Effect.gen(function* () {
    const stop = yield* row(t);
    const walk = yield* stand(stop, hunk(3, 1));
    yield* TestClock.adjust(NOTICE_MS - 1);
    // The list lost a stop before this one: the same step, at a new place.
    yield* walk.to({ noun: "Hunk", position: 2, total: 6, step: 1 });
    assert.equal(said(), "Hunk 2 of 6");
    assert.deepEqual(widgetPlace(readAtom), {
      noun: "Hunk",
      position: 2,
      total: 6,
      step: 1,
    });
    yield* TestClock.adjust(1);
    assert.equal(said(), null);
  }),
);

effectTest("a list that changes after the moment says no place again", (t) =>
  Effect.gen(function* () {
    const stop = yield* row(t);
    const walk = yield* stand(stop, hunk(3, 1));
    yield* TestClock.adjust(NOTICE_MS);
    assert.equal(said(), null);
    yield* walk.to({ noun: "Hunk", position: 2, total: 6, step: 1 });
    assert.equal(said(), null);
  }),
);

effectTest("a place goes as its part does, as when the stop leaves", (t) =>
  Effect.gen(function* () {
    const stop = yield* row(t);
    const walk = yield* stand(stop, hunk(3));
    assert.equal(said(), "Hunk 3 of 7");
    yield* walk.away();
    assert.equal(said(), null);
    assert.equal(widgetPlace(readAtom), null);
  }),
);

// A box the test can focus, in the page until the test ends.
/** @param {import("node:test").TestContext} t @param {Element} [within] */
function stopIn(t, within = document.body) {
  const box = within.appendChild(document.createElement("button"));
  t.after(() => box.remove());
  return box;
}

effectTest("a place goes as focus leaves a stop that held it", (t) =>
  Effect.gen(function* () {
    const stop = yield* row(t);
    const [inside, also, away] = [stopIn(t, stop), stopIn(t, stop), stopIn(t)];
    inside.focus();
    const walk = yield* stand(stop, hunk(3));
    // Focus that moves within the stop is the user still at it. The walk hears each move
    // once the script that made it ends.
    also.focus();
    yield* Effect.promise(() => Promise.resolve());
    assert.equal(said(), "Hunk 3 of 7");
    away.focus();
    yield* Effect.promise(() => Promise.resolve());
    assert.equal(said(), null);
    // A widget may stand its stop before it moves focus there.
    yield* walk.to(hunk(4));
    inside.focus();
    yield* Effect.promise(() => Promise.resolve());
    assert.equal(said(), "Hunk 4 of 7");
    away.focus();
    yield* Effect.promise(() => Promise.resolve());
    assert.equal(said(), null);
  }),
);

effectTest(
  "focus moving elsewhere leaves a place said on a stop that never held it",
  (t) =>
    Effect.gen(function* () {
      const stop = yield* row(t);
      const [here, there] = [stopIn(t), stopIn(t)];
      here.focus();
      yield* stand(stop, hunk(3));
      there.focus();
      assert.equal(said(), "Hunk 3 of 7");
    }),
);

effectTest("a walk whose stops have a standing says each stop's mark", (t) =>
  Effect.gen(function* () {
    yield* row(t);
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
  }),
);

test("every walk's stops draw as pips, marked where they have a standing", () => {
  const marks = [
    { mark: "user", unread: true, working: false },
    { mark: "thread", unread: false, working: false },
  ];
  assert.deepEqual(
    walkStops({ kind: "thread", marks, position: 2, total: 2, text: "Thread 2 of 2" }),
    {
      walk: "thread",
      stops: marks,
      at: 1,
      label: "Thread 2 of 2",
    },
  );
  // A walk whose stops have no standing, as a comparison's changes, draws a plain pip
  // per stop, named by its words.
  const plain = { mark: "plain", unread: false, working: false };
  assert.deepEqual(
    walkStops({
      kind: "change",
      marks: null,
      position: 2,
      total: 3,
      text: "Change 2 of 3",
    }),
    { walk: "change", stops: [plain, plain, plain], at: 1, label: "Change 2 of 3" },
  );
});

effectTest(
  "a walk follows its reader, and retires once the frame the panel shows finds it null",
  (t) =>
    Effect.gen(function* () {
      yield* row(t);
      t.after(retireWalk);
      t.after(
        provideDocumentLayer(
          document,
          walkPublication.pipe(
            Layer.provide(
              Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
            ),
          ),
        ),
      );
      const stops = createStateAtom({
        stops: ["a", "b"],
        current: /** @type {string | null} */ ("a"),
        noun: /** @type {string | null} */ ("Thread"),
        qualifier: "",
        active: true,
      });
      t.after(stops.dispose);
      /** @param {import("/runtime/base/state-atom.js").AtomRead} get */
      const read = (get) => {
        const state = get(stops.atom);
        if (!state.active || !state.stops.length) return null;
        const index = state.current ? state.stops.indexOf(state.current) : -1;
        return {
          target: index >= 0 ? state.current : null,
          position: index + 1,
          total: state.stops.length,
          noun: state.noun,
          qualifier: state.qualifier,
        };
      };
      const shown = () => shownWalk(readAtom)?.text ?? null;

      assert.equal(beginWalk("thread", read), "Thread 1 of 2");
      assert.equal(walkPosition()?.text, "Thread 1 of 2");
      // The panel shows the walk as of the frame.
      assert.equal(shown(), null);
      yield* frame();
      assert.equal(shown(), "Thread 1 of 2");

      // Moving to another stop of the same walk and changing noun/qualifier stays live.
      stops.set({
        stops: ["a", "b", "d1"],
        current: "b",
        noun: null,
        qualifier: "threads and drafts",
        active: true,
      });
      assert.equal(walkPosition()?.text, "2 of 3 threads and drafts");
      yield* frame();
      assert.equal(shown(), "2 of 3 threads and drafts");

      // Standing off any stop (`position: 0`) stays live while the reader reports remaining stops.
      stops.set({
        stops: ["a"],
        current: null,
        noun: "Thread",
        qualifier: "",
        active: true,
      });
      assert.equal(walkPosition()?.position, 0);
      assert.equal(walkPosition()?.text, "1 thread");

      // A reader that reads null for a moment within one task, as one gesture's steps can,
      // retires nothing: the frame finds it reading again.
      stops.set({ ...stops.peek(), active: false });
      assert.equal(walkPosition(), null);
      stops.set({ ...stops.peek(), active: true });
      yield* frame();
      assert.equal(shown(), "1 thread");

      // Once the frame finds the reader null (the user left the walk or the list emptied),
      // the walk retires.
      stops.set({ ...stops.peek(), active: false });
      yield* frame();
      assert.equal(shown(), null);
      // Returning a reading later does not revive a retired walk without a new `beginWalk`.
      stops.set({ ...stops.peek(), active: true });
      assert.equal(walkPosition(), null);
      yield* frame();
      assert.equal(shown(), null);

      // A walk begun where its reader finds no stop says nothing, so its caller's own
      // announcement stands, and it leaves no position behind.
      assert.equal(beginWalk("thread", read), "1 thread");
      assert.equal(
        beginWalk("thread", () => null),
        null,
      );
      assert.equal(walkPosition(), null);
    }),
);
