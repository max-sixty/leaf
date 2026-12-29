/* The rendering loop and the settled reading: which update runs a callback, and which
   updates leave the page settled.

   A rendering update here is the browser's order written out: the animation-frame
   callbacks queued before it run, each followed by the microtasks it queued, then the
   size observers deliver, then the tasks those callbacks queued run. The reading's own
   check is one of those tasks. */

import assert from "node:assert/strict";
import test from "node:test";

const queued = new Map();
let nextId = 1;
globalThis.requestAnimationFrame = (callback) => {
  queued.set(nextId, callback);
  return nextId++;
};
globalThis.cancelAnimationFrame = (id) => queued.delete(id);
const reported = [];
globalThis.reportError = (error) => reported.push(error);
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
  }
  observed = new Map();
  observe(target, options) {
    this.observed.set(target, options);
  }
  unobserve(target) {
    this.observed.delete(target);
  }
  disconnect() {
    this.observed.clear();
  }
};

const {
  afterScript,
  afterOwedFrame,
  afterSettling,
  renderingState,
  holdRendering,
  withRenderingHold,
  observePreparations,
} = await import("/runtime/base/rendering.js");
const { Cause, Effect, Exit, Fiber, Latch } = await import("/vendor/effect-ui.js");
const { nextRender, nextFrame, cancelRender, sizeObserver } =
  await import("/runtime/lib/frame-pass.js");

const { observeQueuedWork } = await import("/runtime/lib/queued-work.js");

async function update({ delivering = [] } = {}) {
  const due = [...queued.values()];
  queued.clear();
  // Awaiting a callback stands for the microtask checkpoint after it.
  for (const callback of due) await callback(0);
  for (const observer of delivering) observer.callback([], observer);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test("a page starts unsettled and settles on its first quiet update", async () => {
  assert.equal(Object.values(renderingState()).every(Boolean), false);
  await update();
  assert.equal(Object.values(renderingState()).every(Boolean), true);
});

test("queued work unsettles at once and settles with the update that runs it", async () => {
  let ran = false;
  nextRender(() => (ran = true));
  assert.equal(Object.values(renderingState()).every(Boolean), false);
  await update();
  assert.equal(ran, true);
  assert.equal(Object.values(renderingState()).every(Boolean), true);
});

test("finite preparation retires once and owes its final quiet update", async () => {
  const first = holdRendering();
  const second = holdRendering();
  assert.equal(renderingState().updatesSettled, false);
  for (let i = 0; i < 10; i++) await update();
  assert.deepEqual(
    renderingState(),
    { updatesSettled: true, preparationsSettled: false },
    "the counted queue rests while preparation waits",
  );
  assert.equal(queued.size, 0, "a pending preparation does not poll frames");

  let painted = false;
  nextRender(() => (painted = true));
  assert.equal(renderingState().updatesSettled, false);
  const observer = sizeObserver(() => {});
  await update({ delivering: [observer] });
  assert.equal(painted, true);
  assert.deepEqual(
    renderingState(),
    { updatesSettled: false, preparationsSettled: false },
    "the observer still owes a quiet update",
  );
  await update();
  assert.deepEqual(
    renderingState(),
    { updatesSettled: true, preparationsSettled: false },
    "queue quietness does not retire preparation",
  );

  first();
  first();
  await update();
  assert.equal(
    Object.values(renderingState()).every(Boolean),
    false,
    "another preparation still stands",
  );
  second();
  assert.deepEqual(
    renderingState(),
    { updatesSettled: false, preparationsSettled: true },
    "the preparation's commit owes a quiet update",
  );
  await update();
  assert.deepEqual(renderingState(), {
    updatesSettled: true,
    preparationsSettled: true,
  });
});

test("preparation observers follow one hold through exactly one terminal", async () => {
  const first = [];
  const stopFirst = observePreparations((...event) => first.push(event));
  const cancel = holdRendering();
  stopFirst();
  const second = [];
  const stopSecond = observePreparations((...event) => second.push(event));
  cancel("cancel");
  cancel();
  const settle = holdRendering();
  settle();
  settle("cancel");
  stopSecond();
  assert.deepEqual(
    first.map(([phase]) => phase),
    ["begin", "cancel"],
  );
  assert.deepEqual(
    second.map(([phase]) => phase),
    ["begin", "settle"],
  );
  assert.equal(first[0][1], first[1][1]);
  assert.equal(second[0][1], second[1][1]);
  assert.notEqual(first[0][1], second[0][1]);
  assert.ok(Object.isFrozen(first[0][1]));
  assert.ok(Object.isFrozen(second[0][1]));
  await update();
  assert.equal(Object.values(renderingState()).every(Boolean), true);
});

test("withRenderingHold settles on success and cancels on failure, defect, and interruption", async () => {
  await update();
  const seen = [];
  const stop = observePreparations((phase, identity) => seen.push([phase, identity]));
  const expectTerminal = async (terminal) => {
    assert.deepEqual(
      seen.splice(0).map(([phase]) => phase),
      ["begin", terminal],
    );
    assert.equal(renderingState().preparationsSettled, true);
    await update();
  };
  try {
    const started = Latch.makeUnsafe();
    const gate = Latch.makeUnsafe();
    const running = Effect.runPromise(
      started.open
        .pipe(Effect.andThen(gate.await), Effect.as("landed"))
        .pipe(withRenderingHold),
    );
    await Effect.runPromise(started.await);
    assert.equal(renderingState().preparationsSettled, false);
    assert.deepEqual(
      seen.map(([phase]) => phase),
      ["begin"],
    );
    await Effect.runPromise(gate.open);
    assert.equal(await running, "landed");
    assert.equal(seen[0][1], seen[1][1]);
    assert.deepEqual(renderingState(), {
      updatesSettled: false,
      preparationsSettled: true,
    });
    await expectTerminal("settle");

    const failed = await Effect.runPromiseExit(withRenderingHold(Effect.fail("nope")));
    assert.equal(Exit.isFailure(failed), true);
    assert.equal(seen[0][1], seen[1][1]);
    await expectTerminal("cancel");

    const died = await Effect.runPromiseExit(withRenderingHold(Effect.die("crash")));
    assert.equal(Exit.isFailure(died), true);
    assert.equal(Cause.hasDies(died.cause), true);
    assert.equal(seen[0][1], seen[1][1]);
    await expectTerminal("cancel");

    const begun = Latch.makeUnsafe();
    const fiber = Effect.runFork(
      withRenderingHold(begun.open.pipe(Effect.andThen(Effect.never))),
    );
    await Effect.runPromise(begun.await);
    assert.equal(renderingState().preparationsSettled, false);
    await Effect.runPromise(Fiber.interrupt(fiber));
    const interrupted = await Effect.runPromise(Fiber.await(fiber));
    assert.equal(Exit.isFailure(interrupted), true);
    assert.equal(Cause.hasInterruptsOnly(interrupted.cause), true);
    assert.equal(seen[0][1], seen[1][1]);
    await expectTerminal("cancel");
    assert.equal(Object.values(renderingState()).every(Boolean), true);
  } finally {
    stop();
  }
});

test("work a callback queues runs before the same update paints", async () => {
  const ran = [];
  nextRender(() => {
    ran.push("repaint");
    nextRender(() => ran.push("follower"));
  });
  nextRender(() => ran.push("other owner"));
  await update();
  assert.deepEqual(ran, ["repaint", "other owner", "follower"]);
  assert.equal(Object.values(renderingState()).every(Boolean), true);
});

test("a step that asks for the next frame waits for it and holds the reading open", async () => {
  const ran = [];
  nextRender(() => nextFrame(() => ran.push("tick")));
  await update();
  assert.deepEqual(ran, []);
  assert.equal(Object.values(renderingState()).every(Boolean), false);
  await update();
  assert.deepEqual(ran, ["tick"]);
  assert.equal(Object.values(renderingState()).every(Boolean), true);
});

test("the next frame asked for outside a pass is the one about to paint", async () => {
  let ran = false;
  nextFrame(() => (ran = true));
  await update();
  assert.equal(ran, true);
});

// A long task arriving on its own, such as the server's reading, while a gesture's
// frame is still owed waits for that frame, so the gesture's result paints first.
test("a task waiting on the frame already asked for runs once that frame has painted", async () => {
  await update();
  const order = [];
  void afterOwedFrame().then(() => order.push("nothing owed"));
  await null;
  assert.deepEqual(order, ["nothing owed"]);
  nextRender(() => order.push("frame"));
  void afterOwedFrame().then(() => order.push("task"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(order, ["nothing owed"]);
  await update();
  assert.deepEqual(order, ["nothing owed", "frame", "task"]);
  // A page nobody sees paints no frame to wait for.
  nextRender(() => {});
  Object.defineProperty(document, "visibilityState", {
    value: "hidden",
    configurable: true,
  });
  try {
    void afterOwedFrame().then(() => order.push("hidden"));
    await null;
    assert.equal(order.at(-1), "hidden");
  } finally {
    delete document.visibilityState;
  }
  await update();
});

// The reading that answers a gesture is part of the gesture's rendering: the task that
// waited for the gesture's frame runs before the check that would settle the page, so
// the work it starts keeps the page unsettled.
test("a task that waited for the owed frame runs before the page settles", async () => {
  await update();
  const order = [];
  nextRender(() => order.push("frame"));
  afterSettling(() => order.push("settled"));
  void afterOwedFrame().then(() => {
    order.push("task");
    nextRender(() => order.push("the task's paint"));
  });
  await update();
  assert.deepEqual(order, ["frame", "task"]);
  await update();
  assert.deepEqual(order, ["frame", "task", "the task's paint", "settled"]);
});

test("a chain that keeps asking finishes on the next frame", async () => {
  let runs = 0;
  const again = () => {
    runs += 1;
    if (runs < 20) nextRender(again);
  };
  nextRender(again);
  await update();
  assert.ok(runs > 1 && runs < 20, `ran ${runs} times in one update`);
  await update();
  await update();
  assert.equal(runs, 20);
});

test("each callback reads what the microtasks before it did", async () => {
  let published = false;
  let seen = null;
  nextRender(() => queueMicrotask(() => (published = true)));
  nextRender(() => (seen = published));
  await update();
  assert.equal(seen, true);
});

test("a rendering turn drains direct publication before the next callback, not a deeper tail", async () => {
  const seen = [];
  let state = "before";
  nextRender(() =>
    queueMicrotask(() => {
      state = "published";
      queueMicrotask(() => {
        state = "tail";
      });
    }),
  );
  nextRender(() => seen.push(state));
  await update();
  assert.deepEqual(seen, ["published"]);
  assert.equal(state, "tail");
});

test("job observation follows an enqueued cohort through cancellation and failure", async () => {
  const events = [];
  const phases = new Map();
  const stop = observeQueuedWork((phase, job) => {
    assert.equal(Object.isFrozen(job), true);
    const heard = phases.get(job) ?? [];
    heard.push(phase);
    phases.set(job, heard);
    events.push([phase, job.callback]);
  });
  const cancelled = () => assert.fail("cancelled work ran");
  const failure = new Error("observed callback failure");
  const broken = () => {
    throw failure;
  };
  const id = nextRender(cancelled);
  nextRender(broken);
  stop();
  cancelRender(id);
  nextRender(() => {});
  await update();
  assert.deepEqual(
    [...phases.values()],
    [
      ["enqueue", "cancel"],
      ["enqueue", "run", "finish"],
    ],
  );
  assert.deepEqual(
    events.map(([phase, callback]) => [
      phase,
      callback === cancelled ? "cancelled" : "broken",
    ]),
    [
      ["enqueue", "cancelled"],
      ["enqueue", "broken"],
      ["cancel", "cancelled"],
      ["run", "broken"],
      ["finish", "broken"],
    ],
  );
  assert.deepEqual(reported.splice(0), [failure]);
});

test("afterScript observes one coalesced job and jobs its callback appends", async () => {
  const events = [];
  const stop = observeQueuedWork((phase, job) => events.push([phase, job.callback]));
  const appended = () => {};
  const first = () => afterScript(appended);
  afterScript(first);
  afterScript(first);
  await Promise.resolve();
  stop();
  assert.deepEqual(events, [
    ["enqueue", first],
    ["run", first],
    ["enqueue", appended],
    ["finish", first],
    ["run", appended],
    ["finish", appended],
  ]);
});

test("a callback cancelled by an earlier one in the same pass does not run", async () => {
  let ran = false;
  nextRender(() => cancelRender(later));
  const later = nextRender(() => (ran = true));
  await update();
  assert.equal(ran, false);
});

test("a failing callback is reported and the rest still run", async () => {
  const failure = new Error("one owner broke");
  let ran = false;
  nextRender(() => {
    throw failure;
  });
  nextRender(() => (ran = true));
  await update();
  assert.equal(ran, true);
  assert.deepEqual(reported.splice(0), [failure]);
});

test("an observer delivery after the callbacks holds the reading for one more update", async () => {
  const observer = sizeObserver(() => {});
  nextRender(() => {});
  await update({ delivering: [observer] });
  assert.equal(Object.values(renderingState()).every(Boolean), false);
  await update();
  assert.equal(Object.values(renderingState()).every(Boolean), true);
});

test("cancellation reentry preserves its successor and retires every queued job", async () => {
  const phases = new Map();
  const ran = [];
  let id;
  const stop = observeQueuedWork((phase, job) => {
    const heard = phases.get(job) ?? [];
    heard.push(phase);
    phases.set(job, heard);
    if (phase === "cancel") {
      cancelRender(id);
      nextRender(() => ran.push("successor"));
    }
  });
  try {
    id = nextRender(() => ran.push("cancelled"));
    cancelRender(id);
    await update();
    assert.deepEqual(ran, ["successor"]);
    assert.deepEqual(
      [...phases.values()],
      [
        ["enqueue", "cancel"],
        ["enqueue", "run", "finish"],
      ],
    );
    assert.equal(Object.values(renderingState()).every(Boolean), true);
  } finally {
    stop();
  }
});

test("a hidden page reads settled while work waits for an update it will not get", () => {
  nextRender(() => {});
  assert.equal(Object.values(renderingState()).every(Boolean), false);
  Object.defineProperty(document, "visibilityState", {
    value: "hidden",
    configurable: true,
  });
  try {
    assert.equal(Object.values(renderingState()).every(Boolean), true);
  } finally {
    delete document.visibilityState;
  }
});

test("work waiting on settling waits for an update after it and the preparations begun since", async () => {
  const unrelated = holdRendering();
  await update();
  assert.equal(renderingState().updatesSettled, true);
  let settled = 0;
  afterSettling(() => settled++);
  assert.equal(settled, 0, "settled updates still owe the update after the ask");
  const preparing = holdRendering();
  await update();
  await update();
  assert.equal(settled, 0, "a preparation begun since the ask holds it");
  preparing();
  await update();
  assert.equal(settled, 1, "a preparation waiting before the ask is not the asker's");
  unrelated();
  await update();
});

test("a preparation released between an update and its check owes another update", async () => {
  await update();
  let settled = 0;
  const preparing = holdRendering();
  afterSettling(() => settled++);
  // The update's frame callbacks run, then the preparation lands before their check.
  const due = [...queued.values()];
  queued.clear();
  for (const callback of due) await callback(0);
  preparing();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(settled, 0, "the release's commit has had no update yet");
  assert.equal(renderingState().updatesSettled, false);
  await update();
  assert.equal(settled, 1);
});

test("size subscriptions started during delivery wait for the next update and can retire first", async () => {
  const target = {};
  const retired = {};
  const stopped = sizeObserver(() => {});
  const receiver = sizeObserver(() => {});
  const source = sizeObserver(() => {
    receiver.observe(target);
    receiver.observe(retired);
    receiver.unobserve(retired);
    stopped.observe(target);
    stopped.disconnect();
  });
  await update({ delivering: [source] });
  assert.equal(receiver.observed.size, 0);
  assert.equal(renderingState().updatesSettled, false);
  await update();
  assert.deepEqual([...receiver.observed.keys()], [target]);
  assert.equal(stopped.observed.size, 0);
  receiver.disconnect();
});

test("a size subscription a delivery's microtask starts waits for the next update", async () => {
  // An owner's redraw runs in a microtask of the callback, and still inside the
  // browser's delivery: a node it marks, which another module then observes, may stand
  // at a depth the delivery has passed.
  const target = {};
  const receiver = sizeObserver(() => {});
  const source = sizeObserver(() => queueMicrotask(() => receiver.observe(target)));
  await update({ delivering: [source] });
  assert.equal(receiver.observed.size, 0);
  await update();
  assert.equal(receiver.observed.has(target), true);
  receiver.disconnect();
});

test("uncounted size subscriptions stay outside the settled reading", async () => {
  await update();
  const target = {};
  const receiver = sizeObserver(() => {}, { counted: false });
  const source = sizeObserver(() => receiver.observe(target), { counted: false });
  source.callback([], source);
  assert.equal(receiver.observed.size, 0);
  assert.equal(renderingState().updatesSettled, true);
  await update();
  assert.equal(receiver.observed.has(target), true);
  assert.equal(renderingState().updatesSettled, true);
  receiver.disconnect();
});
