/* How long a notice stands (runtime/transport/notifications.js, `showNotice`): every notice its
   time; one answering the user's own gesture with a press then until the user's next
   input, which an input within its time doesn't end; news passes with its press; and
   each seat occupant (`idle`, `notice`, `step`) releases its own timer and watch on exit. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { Atom } from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import {
  NOTICE_MS,
  answerStep,
  answeringStepAtom,
  gesture,
  gestureAtom,
  gestureReading,
  liveEl,
  notice,
  noticeReadingAtom,
  setNoticeContext,
} from "/runtime/transport/notifications.js";
import { readAtom } from "/runtime/base/state-atom.js";

const press = {
  action: "show-changes",
  command: null,
  run: () => {},
  stands: () => true,
};
const input = () =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));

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

test("retiring a notice early clears its timer so a later step or news is not cut short", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  const valid = createStateAtom(true);
  t.after(() => valid.dispose());
  notice("First notice", { stands: (get) => get(valid.atom) });
  assert.equal(readAtom(noticeReadingAtom).visible, true);

  // Retire early via premise atom before NOTICE_MS elapses.
  t.mock.timers.tick(NOTICE_MS / 2);
  valid.set(false);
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

test("a foreground notice supersedes answerStep cleanly and releases queued news when retired", (t) => {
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

test("a notice whose press or premise does not stand is skipped without speaking or disturbing queued news", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  const newsValid = createStateAtom(true);
  t.after(() => newsValid.dispose());
  notice("Active news", { background: true, stands: (get) => get(newsValid.atom) });
  t.mock.timers.tick(30);
  liveEl.replaceChildren();
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Active news");

  // Foreground notice whose press.stands() is already false must be skipped cleanly,
  // must not speak to liveEl, and must not corrupt the active notice's premise watch.
  notice("Stale action", {
    press: { action: "undo", command: null, run: () => {}, stands: () => false },
  });
  t.mock.timers.tick(30);
  assert.equal(liveEl.textContent, "");
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Active news");

  // A valid background text notice queued behind active news is not evicted by a
  // later stale background notice whose premise is already false.
  notice("Valid queued", { background: true });
  notice("Stale queued", { background: true, stands: () => false });
  newsValid.set(false);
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

test("setNoticeContext yields active background news without dropping a foreground notice", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  notice("Background news", { background: true });
  assert.equal(readAtom(noticeReadingAtom).visible, true);

  setNoticeContext(true);
  assert.equal(readAtom(noticeReadingAtom).visible, false);

  // Foreground notice still appears during active command context.
  notice("Foreground confirmation");
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Foreground confirmation");
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, false);

  // Leaving command context restores the yielded background news.
  setNoticeContext(false);
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(readAtom(noticeReadingAtom).message, "Background news");
  t.mock.timers.tick(NOTICE_MS);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

test("repeated answerStep extends the step window without bouncing answeringStepAtom to false", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());

  const transitions = [];
  const dispose = documentRuntimeFor(document).registry.subscribe(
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

test("answeringStepAtom and gestureAtom are read-only and publish synchronously in documentRuntime", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(Atom.isWritable(answeringStepAtom), false);
  assert.equal(Atom.isWritable(gestureAtom), false);
  const { registry } = documentRuntimeFor(document);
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
  const { registry } = documentRuntimeFor(document);
  const startBeat = gestureReading().beat;
  const seen = [];
  const stop = registry.subscribe(gestureAtom, (next) => {
    seen.push(next);
  });
  t.after(stop);

  gesture("notice");
  gesture("notice");
  gesture("walk");

  assert.deepEqual(seen, [
    { moment: "notice", beat: startBeat + 1 },
    { moment: "notice", beat: startBeat + 2 },
    { moment: "walk", beat: startBeat + 3 },
  ]);
  assert.deepEqual(gestureReading(), { moment: "walk", beat: startBeat + 3 });

  // An isolated document keeps its own gesture beat alive across idle turns without
  // subscribers, and resets cleanly when its DocumentRuntime closes.
  const otherDoc = document.implementation.createHTMLDocument("other");
  assert.deepEqual(gestureReading(otherDoc), { moment: null, beat: 0 });
  gesture("error", otherDoc);
  await setImmediate();
  assert.deepEqual(gestureReading(otherDoc), { moment: "error", beat: 1 });
  assert.equal(seen.length, 3);
  documentRuntimeFor(otherDoc).close();
  assert.deepEqual(gestureReading(otherDoc), { moment: null, beat: 0 });
});

test("retiring notices with premise watches leaves no extra registry nodes behind", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => window.happyDOM.cancelAsync());
  const { registry } = documentRuntimeFor(document);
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
