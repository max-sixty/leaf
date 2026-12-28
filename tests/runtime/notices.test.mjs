/* How long a notice stands (runtime/transport/notifications.js, `showNotice`): every notice its
   time; one answering the user's own gesture with a press then until the user's next
   input, which an input within its time doesn't end; news passes with its press; and
   whatever takes the seat ends the moment before it. A notice whose premise falls is gone
   by the browser's next paint, which `setImmediate` stands for here. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { byUser } from "./user-event.mjs";

import {
  AtomRegistry,
  Context,
  Effect,
  Exit,
  Layer,
  Scope,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import {
  NOTICE_MS,
  Notifications,
  announcementAtom,
  answeringStepAtom,
  gestureAtom,
  noticeReadingAtom,
} from "/runtime/transport/notifications.js";

/** @type {ReturnType<typeof getService<typeof Notifications>>} */
let notifications;
// Words of the user's own the seat gives way to while they stand, as Go-to's.
const usersWords = createStateAtom(false);
test.beforeEach((t) => {
  usersWords.set(false);
  t.after(
    provideDocumentLayer(
      document,
      Notifications.layer((get) => get(usersWords.atom)).pipe(
        Layer.provide(
          Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
        ),
      ),
    ),
  );
  notifications = getService(Notifications);
});
const notice = (...args) => notifications.notice(...args);
const answerStep = () => notifications.answerStep();
const gesture = (moment) => notifications.gesture(moment);

const press = {
  action: "show-changes",
  command: null,
  run: () => {},
  stands: () => true,
};
const input = () =>
  window.dispatchEvent(byUser(new KeyboardEvent("keydown", { key: "ArrowDown" })));

test("news passes with its press, and a gesture's press stays until the next input", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());
  notice("2 changes since v1", { background: true, press });
  assert.equal(readAtom(noticeReadingAtom).press, press);
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, false);

  notice("Annotations hidden", { press });
  input();
  t.mock.timers.tick(NOTICE_MS * 2);
  assert.deepEqual(
    [readAtom(noticeReadingAtom).visible, readAtom(noticeReadingAtom).press],
    [true, press],
  );
  input();
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

test("newer news replaces news with no press, and waits behind news with one", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());
  notice("Updated to Draft after v1", { background: true });
  notice("2 changes since v1", { background: true, press });
  assert.equal(readAtom(noticeReadingAtom).message, "2 changes since v1");
  notice("Updated to v2", { background: true });
  assert.equal(readAtom(noticeReadingAtom).message, "2 changes since v1");
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).message, "Updated to v2");
});

test("retiring a notice early clears its timer so a later step or news is not cut short", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  const valid = createStateAtom(true);
  t.after(() => valid.dispose());
  notice("First notice", { stands: (get) => get(valid.atom) });
  assert.equal(readAtom(noticeReadingAtom).visible, true);

  // Retire early via premise atom before NOTICE_MS elapses.
  t.mock.timers.tick(NOTICE_MS / 2);
  valid.set(false);
  await setImmediate();
  assert.equal(readAtom(noticeReadingAtom).visible, false);

  // Start a queued background notice after the early retirement.
  notice("Later news", { background: true });
  assert.equal(readAtom(noticeReadingAtom).message, "Later news");
  assert.equal(readAtom(noticeReadingAtom).visible, true);

  // Advancing past the first notice's original deadline must not retire "Later news".
  t.mock.timers.tick(NOTICE_MS / 2);
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Later news");

  t.mock.timers.tick(NOTICE_MS / 2);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

test("a foreground notice supersedes answerStep cleanly and releases queued news when retired", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  answerStep();
  assert.equal(readAtom(answeringStepAtom), true);

  // Queue background news while stepping, then interrupt with a foreground notice.
  notice("Queued news", { background: true });
  const valid = createStateAtom(true);
  t.after(() => valid.dispose());
  notice("Foreground override", { stands: (get) => get(valid.atom) });
  assert.equal(readAtom(answeringStepAtom), false);
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Foreground override");

  // Retiring the foreground notice immediately releases the queued background news
  // instead of staying blocked behind a stale `stepping` flag.
  t.mock.timers.tick(NOTICE_MS / 4);
  valid.set(false);
  await setImmediate();
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Queued news");

  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

test("yielding a holding notice for a step does not leak holding into a later notice", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  notice("Undoable action", { holds: true });
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, true);

  // Yield the holding notice for a walk step.
  answerStep();
  assert.equal(readAtom(noticeReadingAtom).visible, false);
  assert.equal(readAtom(answeringStepAtom), true);

  // A new notice shown before its timer expires must ignore input inside NOTICE_MS.
  notice("Fresh notice", { holds: true });
  assert.equal(readAtom(answeringStepAtom), false);
  input();
  assert.equal(readAtom(noticeReadingAtom).visible, true);

  // Retires only after NOTICE_MS and a subsequent input.
  t.mock.timers.tick(NOTICE_MS);
  input();
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

test("a notice replaces one whose premise falls in the same task with no blank between", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());
  const resolved = createStateAtom(true);
  t.after(() => resolved.dispose());
  const said = [];
  t.after(
    documentRuntime.registry.subscribe(noticeReadingAtom, ({ message }) => {
      said.push(message);
    }),
  );

  notice("Resolved", { press: { ...press, stands: (get) => get(resolved.atom) } });
  resolved.set(false);
  notice("Undone", { holds: true });
  await setImmediate();
  assert.deepEqual(said, ["Resolved", "Undone"]);

  // The replaced notice's own time ends nothing.
  t.mock.timers.tick(NOTICE_MS - 1);
  assert.equal(readAtom(noticeReadingAtom).held, false);
});

test("a notice whose press or premise does not stand is skipped without speaking or disturbing queued news", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  const newsValid = createStateAtom(true);
  t.after(() => newsValid.dispose());
  notice("Active news", { background: true, stands: (get) => get(newsValid.atom) });
  t.mock.timers.tick(30);
  const said = readAtom(announcementAtom);
  assert.equal(said?.words, "Active news");
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Active news");

  // Foreground notice whose press.stands() is already false must be skipped cleanly,
  // must not speak in the live region, and must not corrupt the active notice's premise
  // watch.
  notice("Stale action", {
    press: { action: "undo", command: null, run: () => {}, stands: () => false },
  });
  t.mock.timers.tick(30);
  assert.equal(readAtom(announcementAtom), said);
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Active news");

  // A valid background text notice queued behind active news is not evicted by a
  // later stale background notice whose premise is already false.
  notice("Valid queued", { background: true });
  notice("Stale queued", { background: true, stands: () => false });
  newsValid.set(false);
  await setImmediate();
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Valid queued");

  // A queued background notice whose press stops standing before its turn is skipped.
  const pressValid = createStateAtom(true);
  t.after(() => pressValid.dispose());
  notice("Expiring press news", {
    background: true,
    press: {
      action: "show",
      command: null,
      run: () => {},
      stands: (get) => get(pressValid.atom),
    },
  });
  pressValid.set(false);
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

test("the user's own words yield active background news without dropping a foreground notice", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  notice("Background news", { background: true });
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  t.mock.timers.tick(30);
  assert.equal(readAtom(announcementAtom)?.words, "Background news");

  usersWords.set(true);
  assert.equal(readAtom(noticeReadingAtom).visible, false);

  // A foreground notice still shows while the user's words stand.
  notice("Foreground confirmation");
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Foreground confirmation");
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, false);

  // The user's words going restores the yielded background news, which was announced
  // as it first showed.
  const said = readAtom(announcementAtom);
  usersWords.set(false);
  await setImmediate();
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Background news");
  t.mock.timers.tick(30);
  assert.equal(readAtom(announcementAtom), said);
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

test("news the user's own words displace waits however long they stand", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  notice("Background news", { background: true });
  usersWords.set(true);
  t.mock.timers.tick(NOTICE_MS * 2);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
  usersWords.set(false);
  await setImmediate();
  assert.equal(readAtom(noticeReadingAtom).message, "Background news");
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

test("a foreground notice interrupts background news, which comes back unannounced", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());
  notice("Agent replied — open Threads", { background: true });
  t.mock.timers.tick(30);
  assert.equal(readAtom(announcementAtom)?.words, "Agent replied — open Threads");

  notice("Saved");
  assert.equal(readAtom(noticeReadingAtom).message, "Saved");
  t.mock.timers.tick(30);
  const said = readAtom(announcementAtom);
  assert.equal(said?.words, "Saved");

  t.mock.timers.tick(NOTICE_MS);
  assert.deepEqual(
    [readAtom(noticeReadingAtom).visible, readAtom(noticeReadingAtom).message],
    [true, "Agent replied — open Threads"],
  );
  t.mock.timers.tick(30);
  assert.equal(readAtom(announcementAtom), said);
});

test("repeated answerStep extends the step window without bouncing answeringStepAtom to false", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  const transitions = [];
  const dispose = documentRuntime.registry.subscribe(
    answeringStepAtom,
    (active) => {
      transitions.push(active);
    },
    { immediate: true },
  );
  t.after(dispose);

  answerStep();
  t.mock.timers.tick(NOTICE_MS / 2);
  answerStep();
  assert.deepEqual(transitions, [false, true]);

  // Halfway past the original timer, the extended step is still active.
  t.mock.timers.tick(NOTICE_MS / 2);
  assert.equal(readAtom(answeringStepAtom), true);
  t.mock.timers.tick(NOTICE_MS / 2);
  assert.deepEqual(transitions, [false, true, false]);
});

// The readings are the atoms the service writes, typed read-only, so the type checker
// refuses a write from any other module (transport/notifications.js).
test("answeringStepAtom publishes synchronously in documentRuntime", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { registry } = documentRuntime;
  const seenSteps = [];
  const stopStep = registry.subscribe(answeringStepAtom, (active) => {
    seenSteps.push(active);
  });
  t.after(stopStep);

  answerStep();
  t.mock.timers.tick(NOTICE_MS);

  assert.deepEqual(seenSteps, [true, false]);
});

test("gestureAtom notifies document-registry subscribers on repeated identical moments with distinct beats", async (t) => {
  const { registry } = documentRuntime;
  const startBeat = readAtom(gestureAtom).beat;
  const seen = [];
  const stop = registry.subscribe(gestureAtom, (next) => {
    seen.push(next);
  });
  t.after(stop);

  gesture("notice");
  gesture("notice");
  gesture("walk");

  const expectedSeen = [
    { moment: "notice", beat: startBeat + 1 },
    { moment: "notice", beat: startBeat + 2 },
    { moment: "walk", beat: startBeat + 3 },
  ];
  assert.deepEqual(seen, expectedSeen);
  assert.deepEqual(readAtom(gestureAtom), { moment: "walk", beat: startBeat + 3 });

  // An isolated Notifications layer scope keeps its own registry's gesture, notice, and
  // stepping atoms independent from A's panel and leaves A's intact when closed.
  const isolatedScope = Scope.makeUnsafe();
  const isolatedCtx = Effect.runSync(
    Layer.buildWithScope(
      Notifications.layer(() => false).pipe(Layer.provideMerge(AtomRegistry.layer)),
      isolatedScope,
    ),
  );
  const isolated = Context.get(isolatedCtx, Notifications);
  const isolatedRegistry = Context.get(isolatedCtx, AtomRegistry.AtomRegistry);
  const isolatedSeen = [];
  t.after(
    isolatedRegistry.subscribe(gestureAtom, (next) => {
      isolatedSeen.push(next);
    }),
  );

  assert.deepEqual(isolatedRegistry.get(gestureAtom), { moment: null, beat: 0 });
  isolated.gesture("error");
  assert.deepEqual(isolatedRegistry.get(gestureAtom), { moment: "error", beat: 1 });
  isolated.notice("Isolated notice", { announce: false });
  isolated.answerStep();
  assert.deepEqual(isolatedRegistry.get(gestureAtom), { moment: "notice", beat: 2 });
  assert.equal(isolatedRegistry.get(answeringStepAtom), true);
  assert.equal(readAtom(answeringStepAtom), false);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
  assert.deepEqual(seen, expectedSeen);
  assert.deepEqual(readAtom(gestureAtom), { moment: "walk", beat: startBeat + 3 });

  Effect.runSync(Scope.close(isolatedScope, Exit.void));
  assert.deepEqual(isolatedSeen, [
    { moment: "error", beat: 1 },
    { moment: "notice", beat: 2 },
    { moment: null, beat: 0 },
  ]);
  assert.deepEqual(seen, expectedSeen);
  assert.deepEqual(readAtom(gestureAtom), { moment: "walk", beat: startBeat + 3 });
});

test("retiring notices with premise watches leaves no extra registry nodes behind", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());
  const { registry } = documentRuntime;
  const valid = createStateAtom(true);
  t.after(() => valid.dispose());
  notice("Warm", { stands: (get) => get(valid.atom) });
  t.mock.timers.tick(NOTICE_MS);
  await setImmediate();
  const baseline = registry.getNodes().size;
  for (let i = 0; i < 5; i += 1) {
    notice(`Notice ${i}`, { stands: (get) => get(valid.atom) });
    t.mock.timers.tick(NOTICE_MS);
  }
  await setImmediate();
  assert.equal(registry.getNodes().size, baseline);
});

test("overlapping announcements deliver each announcement instead of cancelling the earlier one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  // Each announcement the live region draws in a node of its own (`LiveRegion`).
  const spoken = [];
  t.after(
    documentRuntime.registry.subscribe(announcementAtom, (said) => {
      if (said?.words) spoken.push(said.words);
    }),
  );

  notifications.announce("First");
  t.mock.timers.tick(10);
  notifications.announce("Second");
  t.mock.timers.tick(20);
  await setImmediate();
  t.mock.timers.tick(10);
  await setImmediate();
  assert.deepEqual(spoken, ["First", "Second"]);

  spoken.length = 0;
  notifications.announce("Same update");
  t.mock.timers.tick(10);
  notifications.announce("Same update");
  t.mock.timers.tick(20);
  await setImmediate();
  t.mock.timers.tick(10);
  await setImmediate();
  assert.deepEqual(spoken, ["Same update", "Same update"]);
});
