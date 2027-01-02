/* How long a notice stands (runtime/transport/notifications.js, `showNotice`): every notice its
   time; one answering the user's own gesture with a press then until the user's next
   input, which an input within its time doesn't end; news passes with its press; and
   whatever takes the seat ends the moment before it. A notice whose premise falls is gone
   once its scheduled reaction runs under Effect's scheduler. */
import assert from "node:assert/strict";
import * as TestClock from "effect/testing/TestClock";
import { byUser } from "./user-event.mjs";

import {
  AtomRegistry,
  BrowserHost,
  Context,
  Effect,
  Exit,
  Layer,
  Scope,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { ANNOUNCE } from "/runtime/shared/widget-events.js";
import {
  LiveRegion,
  NOTICE_MS,
  Notifications,
  announcementAtom,
  answeringStepAtom,
  gestureAtom,
  noticeReadingAtom,
} from "/runtime/transport/notifications.js";
import { effectTest } from "./effect-test.mjs";

// Words of the user's own the seat gives way to while they stand, as Go-to's.
const usersWords = createStateAtom(false);
const noticeTest = (name, body) =>
  effectTest(
    name,
    (t) =>
      Effect.gen(function* () {
        usersWords.set(false);
        yield* body(yield* Notifications, t);
      }),
    { layer: Notifications.layer((get) => get(usersWords.atom)) },
  );

const press = {
  action: "show-changes",
  command: null,
  run: () => {},
  stands: () => true,
};
const input = () =>
  window.dispatchEvent(byUser(new KeyboardEvent("keydown", { key: "ArrowDown" })));

noticeTest(
  "news passes with its press, and a gesture's press stays until the next input",
  ({ notice }) =>
    Effect.gen(function* () {
      notice("2 changes since v1", { background: true, press });
      assert.equal(readAtom(noticeReadingAtom).press, press);
      yield* TestClock.adjust(NOTICE_MS);
      assert.equal(readAtom(noticeReadingAtom).visible, false);

      notice("Annotations hidden", { press });
      input();
      yield* TestClock.adjust(NOTICE_MS * 2);
      assert.deepEqual(
        [readAtom(noticeReadingAtom).visible, readAtom(noticeReadingAtom).press],
        [true, press],
      );
      input();
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

noticeTest(
  "a finger that scrolls on leaves a gesture's press standing, and its tap ends it",
  ({ notice }) =>
    Effect.gen(function* () {
      const finger = (type) =>
        window.dispatchEvent(byUser(new PointerEvent(type, { pointerType: "touch" })));
      notice("Sent “Which pier?”", { press });
      yield* TestClock.adjust(NOTICE_MS);
      finger("pointerdown");
      window.dispatchEvent(byUser(new Event("touchstart")));
      finger("pointercancel");
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      finger("pointerdown");
      finger("click");
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

noticeTest(
  "newer news replaces news with no press, and waits behind news with one",
  ({ notice }) =>
    Effect.gen(function* () {
      notice("Updated to Edited since v1", { background: true });
      notice("2 changes since v1", { background: true, press });
      assert.equal(readAtom(noticeReadingAtom).message, "2 changes since v1");
      notice("Updated to v2", { background: true });
      assert.equal(readAtom(noticeReadingAtom).message, "2 changes since v1");
      yield* TestClock.adjust(NOTICE_MS);
      assert.equal(readAtom(noticeReadingAtom).message, "Updated to v2");
    }),
);

noticeTest(
  "retiring a notice early clears its timer so a later step or news is not cut short",
  ({ notice }, t) =>
    Effect.gen(function* () {
      const valid = createStateAtom(true);
      t.after(() => valid.dispose());
      notice("First notice", { stands: (get) => get(valid.atom) });
      assert.equal(readAtom(noticeReadingAtom).visible, true);

      // Retire early via premise atom before NOTICE_MS elapses.
      yield* TestClock.adjust(NOTICE_MS / 2);
      valid.set(false);
      yield* TestClock.adjust(0);
      assert.equal(readAtom(noticeReadingAtom).visible, false);

      // Start a queued background notice after the early retirement.
      notice("Later news", { background: true });
      assert.equal(readAtom(noticeReadingAtom).message, "Later news");
      assert.equal(readAtom(noticeReadingAtom).visible, true);

      // Advancing past the first notice's original deadline must not retire "Later news".
      yield* TestClock.adjust(NOTICE_MS / 2);
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      assert.equal(readAtom(noticeReadingAtom).message, "Later news");

      yield* TestClock.adjust(NOTICE_MS / 2);
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

noticeTest(
  "a foreground notice supersedes answerStep cleanly and releases queued news when retired",
  ({ notice, answerStep }, t) =>
    Effect.gen(function* () {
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
      yield* TestClock.adjust(NOTICE_MS / 4);
      valid.set(false);
      yield* TestClock.adjust(0);
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      assert.equal(readAtom(noticeReadingAtom).message, "Queued news");

      yield* TestClock.adjust(NOTICE_MS);
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

noticeTest(
  "yielding a holding notice for a step does not leak holding into a later notice",
  ({ notice, answerStep }) =>
    Effect.gen(function* () {
      notice("Undoable action", { holds: true });
      yield* TestClock.adjust(NOTICE_MS);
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
      yield* TestClock.adjust(NOTICE_MS);
      input();
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

noticeTest(
  "a notice replaces one whose premise falls in the same task with no blank between",
  ({ notice }, t) =>
    Effect.gen(function* () {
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
      yield* TestClock.adjust(0);
      assert.deepEqual(said, ["Resolved", "Undone"]);

      // The replaced notice's own time ends nothing.
      yield* TestClock.adjust(NOTICE_MS - 1);
      assert.equal(readAtom(noticeReadingAtom).held, false);
    }),
);

noticeTest(
  "a notice whose press or premise does not stand is skipped without speaking or disturbing queued news",
  ({ notice }, t) =>
    Effect.gen(function* () {
      const newsValid = createStateAtom(true);
      t.after(() => newsValid.dispose());
      notice("Active news", { background: true, stands: (get) => get(newsValid.atom) });
      yield* TestClock.adjust(30);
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
      yield* TestClock.adjust(30);
      assert.equal(readAtom(announcementAtom), said);
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      assert.equal(readAtom(noticeReadingAtom).message, "Active news");

      // A valid background text notice queued behind active news is not evicted by a
      // later stale background notice whose premise is already false.
      notice("Valid queued", { background: true });
      notice("Stale queued", { background: true, stands: () => false });
      newsValid.set(false);
      yield* TestClock.adjust(0);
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
      yield* TestClock.adjust(NOTICE_MS);
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

noticeTest(
  "the user's own words yield active background news without dropping a foreground notice",
  ({ notice }) =>
    Effect.gen(function* () {
      notice("Background news", { background: true });
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      yield* TestClock.adjust(30);
      assert.equal(readAtom(announcementAtom)?.words, "Background news");

      usersWords.set(true);
      assert.equal(readAtom(noticeReadingAtom).visible, false);

      // A foreground notice still shows while the user's words stand.
      notice("Foreground confirmation");
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      assert.equal(readAtom(noticeReadingAtom).message, "Foreground confirmation");
      yield* TestClock.adjust(NOTICE_MS);
      assert.equal(readAtom(noticeReadingAtom).visible, false);

      // The user's words going restores the yielded background news, which was announced
      // as it first showed.
      const said = readAtom(announcementAtom);
      usersWords.set(false);
      yield* TestClock.adjust(0);
      assert.equal(readAtom(noticeReadingAtom).visible, true);
      assert.equal(readAtom(noticeReadingAtom).message, "Background news");
      yield* TestClock.adjust(30);
      assert.equal(readAtom(announcementAtom), said);
      yield* TestClock.adjust(NOTICE_MS);
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

noticeTest(
  "news the user's own words displace waits however long they stand",
  ({ notice }) =>
    Effect.gen(function* () {
      notice("Background news", { background: true });
      usersWords.set(true);
      yield* TestClock.adjust(NOTICE_MS * 2);
      assert.equal(readAtom(noticeReadingAtom).visible, false);
      usersWords.set(false);
      yield* TestClock.adjust(0);
      assert.equal(readAtom(noticeReadingAtom).message, "Background news");
      yield* TestClock.adjust(NOTICE_MS);
      assert.equal(readAtom(noticeReadingAtom).visible, false);
    }),
);

noticeTest(
  "a foreground notice interrupts background news, which comes back unannounced",
  ({ notice }) =>
    Effect.gen(function* () {
      notice("Agent replied — open Threads", { background: true });
      yield* TestClock.adjust(30);
      assert.equal(readAtom(announcementAtom)?.words, "Agent replied — open Threads");

      notice("Saved");
      assert.equal(readAtom(noticeReadingAtom).message, "Saved");
      yield* TestClock.adjust(30);
      const said = readAtom(announcementAtom);
      assert.equal(said?.words, "Saved");

      yield* TestClock.adjust(NOTICE_MS);
      assert.deepEqual(
        [readAtom(noticeReadingAtom).visible, readAtom(noticeReadingAtom).message],
        [true, "Agent replied — open Threads"],
      );
      yield* TestClock.adjust(30);
      assert.equal(readAtom(announcementAtom), said);
    }),
);

noticeTest(
  "repeated answerStep extends the step window without bouncing answeringStepAtom to false",
  ({ answerStep }, t) =>
    Effect.gen(function* () {
      const transitions = [];
      t.after(
        documentRuntime.registry.subscribe(
          answeringStepAtom,
          (active) => {
            transitions.push(active);
          },
          { immediate: true },
        ),
      );

      answerStep();
      yield* TestClock.adjust(NOTICE_MS / 2);
      answerStep();
      assert.deepEqual(transitions, [false, true]);

      // Halfway past the original timer, the extended step is still active.
      yield* TestClock.adjust(NOTICE_MS / 2);
      assert.equal(readAtom(answeringStepAtom), true);
      yield* TestClock.adjust(NOTICE_MS / 2);
      assert.deepEqual(transitions, [false, true, false]);
    }),
);

// The readings are the atoms the service writes, typed read-only, so the type checker
// refuses a write from any other module (transport/notifications.js).
noticeTest(
  "answeringStepAtom publishes synchronously in documentRuntime",
  ({ answerStep }, t) =>
    Effect.gen(function* () {
      const { registry } = documentRuntime;
      const seenSteps = [];
      t.after(
        registry.subscribe(answeringStepAtom, (active) => {
          seenSteps.push(active);
        }),
      );

      answerStep();
      yield* TestClock.adjust(NOTICE_MS);

      assert.deepEqual(seenSteps, [true, false]);
    }),
);

noticeTest(
  "gestureAtom notifies document-registry subscribers on repeated identical moments with distinct beats",
  ({ gesture }, t) =>
    Effect.gen(function* () {
      const { registry } = documentRuntime;
      const startBeat = readAtom(gestureAtom).beat;
      const seen = [];
      t.after(
        registry.subscribe(gestureAtom, (next) => {
          seen.push(next);
        }),
      );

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
      const isolatedCtx = yield* Layer.buildWithScope(
        Notifications.layer(() => false).pipe(Layer.provideMerge(AtomRegistry.layer)),
        isolatedScope,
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
      assert.deepEqual(isolatedRegistry.get(gestureAtom), {
        moment: "notice",
        beat: 2,
      });
      assert.equal(isolatedRegistry.get(answeringStepAtom), true);
      assert.equal(readAtom(answeringStepAtom), false);
      assert.equal(readAtom(noticeReadingAtom).visible, false);
      assert.deepEqual(seen, expectedSeen);
      assert.deepEqual(readAtom(gestureAtom), { moment: "walk", beat: startBeat + 3 });

      yield* Scope.close(isolatedScope, Exit.void);
      assert.deepEqual(isolatedSeen, [
        { moment: "error", beat: 1 },
        { moment: "notice", beat: 2 },
        { moment: null, beat: 0 },
      ]);
      assert.deepEqual(seen, expectedSeen);
      assert.deepEqual(readAtom(gestureAtom), { moment: "walk", beat: startBeat + 3 });
    }),
);

noticeTest(
  "retiring notices with premise watches leaves no extra registry nodes behind",
  ({ notice }, t) =>
    Effect.gen(function* () {
      const { registry } = documentRuntime;
      const valid = createStateAtom(true);
      t.after(() => valid.dispose());
      notice("Warm", { stands: (get) => get(valid.atom) });
      yield* TestClock.adjust(NOTICE_MS);
      yield* Effect.yieldNow;
      const baseline = registry.getNodes().size;
      for (let i = 0; i < 5; i += 1) {
        notice(`Notice ${i}`, { stands: (get) => get(valid.atom) });
        yield* TestClock.adjust(NOTICE_MS);
      }
      yield* Effect.yieldNow;
      assert.equal(registry.getNodes().size, baseline);
    }),
);

noticeTest(
  "overlapping announcements deliver each announcement instead of cancelling the earlier one",
  ({ announce }, t) =>
    Effect.gen(function* () {
      // Each announcement the live region draws (`LiveRegion`).
      const spoken = [];
      t.after(
        documentRuntime.registry.subscribe(announcementAtom, (said) => {
          if (said?.words) spoken.push(said.words);
        }),
      );

      announce("First");
      yield* TestClock.adjust(10);
      announce("Second");
      yield* TestClock.adjust(30);
      assert.deepEqual(spoken, ["First", "Second"]);

      spoken.length = 0;
      announce("Same update");
      yield* TestClock.adjust(10);
      announce("Same update");
      yield* TestClock.adjust(30);
      assert.deepEqual(spoken, ["Same update", "Same update"]);
    }),
);

noticeTest(
  "overlapping identical ANNOUNCE events render distinct live-region texts without moving focus",
  (_notifications, t) =>
    Effect.gen(function* () {
      const host = document.createElement("div");
      const btn = document.createElement("button");
      btn.textContent = "Keep focus";
      document.body.append(host, btn);
      btn.focus();
      t.after(() => {
        host.remove();
        btn.remove();
      });

      yield* Effect.forkScoped(
        Layer.launch(BrowserHost.mount(LiveRegion, {}, host)).pipe(
          Effect.provide(documentRuntime.layer),
        ),
      );
      yield* Effect.yieldNow;
      const region = host.querySelector(".lf-live");
      assert.ok(region);

      // Two identical `lf-announce` events overlapping in flight render distinct text
      // (`"Same update"` then `"Same update\u00a0"`) on the same node without moving focus.
      window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail: "Same update" }));
      yield* TestClock.adjust(10);
      window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail: "Same update" }));

      yield* TestClock.adjust(20);
      yield* Effect.yieldNow;
      const firstText = region.textContent;
      assert.equal(firstText, "Same update");

      yield* TestClock.adjust(10);
      yield* Effect.yieldNow;
      const secondText = region.textContent;
      assert.equal(secondText, "Same update\u00a0");
      assert.notEqual(secondText, firstText);
      assert.equal(host.querySelector(".lf-live"), region);
      assert.equal(document.activeElement, btn);
    }),
);
