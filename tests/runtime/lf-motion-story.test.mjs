/* The motion study's update as a story (`Story`, effect/ui/testing): what the clock
   does with the user's presses, the frames it is sent and what its mount reads, and
   the clock the tab keeps, with no page, element or Leaf behind it. The drawing and the
   recordings on a page are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { useBoot } from "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { afterDraw } from "./chrome-root.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  Motion,
  MotionKept,
  MotionMessage,
} from "../../packages/motion/widgets/lf-motion.js";

const { mountTree } = useBoot();

const props = {
  id: "study",
  attrs: { id: "study", duration: "1000", label: "A study" },
};

/** @param {number} time @param {number} rate */
const keptClock = (time, rate) => MotionKept.set(props, { time, rate });

/** Expect and settle the `MotionKept.set` command recording `{ time, rate }` at rest. */
const expectKept = (s, time, rate) => {
  const cmd = keptClock(time, rate);
  s.expectExact(cmd).resolve(cmd, Component.noop);
};

/** @param {(s: any) => void} steps @param {{ subscribed?: boolean, initialClock?: { time: number, rate: number }, id?: string, attrs?: Record<string, string> }} [options] */
const story = (steps, { subscribed = true, initialClock, ...given } = {}) => {
  const fullProps = { ...props, ...given };
  if (initialClock !== undefined)
    documentRuntime.registry.set(MotionKept.family(fullProps), initialClock);
  try {
    return Effect.gen(function* () {
      const s = yield* Story.make(Motion, fullProps);
      if (subscribed) {
        s.send(
          MotionMessage.CollectedReports({ reports: [{ ready: true }] }),
        ).expectNone();
      }
      steps(s);
      s.expectNone();
    }).pipe(Effect.scoped, Effect.runSync);
  } finally {
    if (initialClock !== undefined)
      documentRuntime.registry.set(MotionKept.family(fullProps), undefined);
  }
};

test("the study starts paused where the tab kept it", () => {
  story(
    (s) =>
      assert.deepEqual(
        [s.model.time, s.model.rate, s.model.playing],
        [250, 0.5, false],
      ),
    { initialClock: { time: 250, rate: 0.5 } },
  );
  // A clock the tab kept in another form starts the study at its beginning.
  const staleKey = JSON.stringify(["stale-motion", "kept", "clock"]);
  sessionStorage.setItem(staleKey, JSON.stringify("250"));
  try {
    documentRuntime.registry.refresh(MotionKept.family({ id: "stale-motion" }));
    story((s) => assert.deepEqual([s.model.time, s.model.rate], [0, 1]), {
      id: "stale-motion",
    });
  } finally {
    sessionStorage.removeItem(staleKey);
    documentRuntime.registry.refresh(MotionKept.family({ id: "stale-motion" }));
  }
});

test("Play runs the clock on animation frames at the chosen speed, to rest at the end", () =>
  story((s) => {
    s.send(MotionMessage.ChoseRate({ rate: 0.5 }));
    expectKept(s, 0, 0.5);
    s.send(MotionMessage.ClickedPlay()).expectNone();
    assert.equal(s.model.playing, true);
    s.send(MotionMessage.TickedFrame({ delta: 400 })).expectNone();
    assert.equal(s.model.time, 200);
    s.send(MotionMessage.TickedFrame({ delta: 2000 }));
    expectKept(s, 1000, 0.5);
    assert.deepEqual([s.model.time, s.model.playing], [1000, false]);
    // Play at the end starts again from the beginning.
    s.send(MotionMessage.ClickedPlay()).expectNone();
    assert.deepEqual([s.model.time, s.model.playing], [0, true]);
  }));

test("the user's own input pauses playback and keeps where it stopped", () =>
  story((s) => {
    s.send(MotionMessage.ClickedPlay()).expectNone();
    s.send(MotionMessage.TickedFrame({ delta: 120 })).expectNone();
    s.send(MotionMessage.Interrupted());
    expectKept(s, 120, 1);
    assert.equal(s.model.playing, false);
  }));

test("seeking pauses, clamps to the duration and clears a failed playback", () =>
  story(
    (s) => {
      s.send(
        MotionMessage.FoundVideos({ any: true, duration: 0, complete: true }),
      ).expectNone();
      s.send(MotionMessage.ClickedPlay()).expectNone();
      s.send(MotionMessage.FailedPlayback());
      expectKept(s, 0, 1);
      assert.deepEqual([s.model.failure, s.model.playing], ["Failed", false]);
      s.send(MotionMessage.Sought({ time: 5000 }));
      expectKept(s, 1000, 1);
      assert.deepEqual([s.model.time, s.model.failure], [1000, null]);
    },
    { subscribed: false },
  ));

test("recordings keep the time while they play, and their end stops the clock", () =>
  story(
    (s) => {
      s.send(
        MotionMessage.FoundVideos({ any: true, duration: 0, complete: true }),
      ).expectNone();
      s.send(MotionMessage.ClickedPlay()).expectNone();
      // The recordings' clock, not the frame's, moves the time.
      s.send(MotionMessage.TickedFrame({ delta: 400 })).expectNone();
      assert.equal(s.model.time, 0);
      s.send(MotionMessage.ReadVideos({ time: 330, ended: false })).expectNone();
      assert.deepEqual([s.model.time, s.model.playing], [330, true]);
      s.send(MotionMessage.ReadVideos({ time: 990, ended: true }));
      expectKept(s, 1000, 1);
      assert.deepEqual([s.model.time, s.model.playing], [1000, false]);
    },
    { subscribed: false },
  ));

test("a study with nothing to play takes no press", () =>
  story(
    (s) => {
      s.send(MotionMessage.ClickedPlay()).expectNone();
      assert.equal(s.model.playing, false);
    },
    { subscribed: false },
  ));

test("a frame that fails to draw stops the clock until one draws", () =>
  story((s) => {
    s.send(MotionMessage.ClickedPlay()).expectNone();
    s.send(MotionMessage.FailedDraw({ message: "the frame broke" }));
    const keepCmd = keptClock(0, 1);
    const failCmd = s.pending.find(
      ({ command }) => command.name === "MotionReportDrawFailure",
    )?.command;
    assert.ok(failCmd);
    assert.deepEqual(failCmd.args, { message: "the frame broke" });
    s.expectExact(keepCmd, failCmd);
    s.resolve(keepCmd, Component.noop).resolve(failCmd, Component.noop);
    assert.deepEqual([s.model.broken, s.model.playing], ["the frame broke", false]);
    s.send(MotionMessage.Drew()).expectNone();
    assert.equal(s.model.broken, null);
  }));

test("under reduced motion Play shows the end, and asking for less motion ends playback", () =>
  story((s) => {
    s.send(MotionMessage.ClickedPlay()).expectNone();
    s.send(MotionMessage.ChangedMotion({ reduced: true }));
    expectKept(s, 1000, 1);
    assert.deepEqual([s.model.time, s.model.playing], [1000, false]);
    s.send(MotionMessage.Sought({ time: 0 }));
    expectKept(s, 0, 1);
    s.send(MotionMessage.ClickedPlay());
    expectKept(s, 1000, 1);
    assert.deepEqual([s.model.time, s.model.playing], [1000, false]);
  }));

test("child video normalization enforces muted playsinline and strips conflicting native attributes", async () => {
  adoptRegistry({
    "lf-motion": {},
    $modules: { "lf-motion": "widgets/lf-motion.js" },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML =
    '<lf-motion id="norm-motion" label="Normalized study"><figure><video id="v-norm" autoplay loop controls></video></figure></lf-motion>';
  const tree = mountTree(container, walkSource(tpl.content));
  try {
    await new Promise((resolve) => setTimeout(resolve));
    await afterDraw(() => {});
    const video = /** @type {HTMLVideoElement} */ (container.querySelector("#v-norm"));
    assert.equal(video.muted, true);
    assert.equal(video.hasAttribute("muted"), true);
    assert.equal(video.hasAttribute("playsinline"), true);
    assert.equal(video.hasAttribute("autoplay"), false);
    assert.equal(video.hasAttribute("loop"), false);
    assert.equal(video.hasAttribute("controls"), false);
  } finally {
    tree.close();
    container.remove();
  }
});

test("omitted duration infers video duration while explicit duration overrides it", () => {
  story(
    (s) => {
      s.send(
        MotionMessage.FoundVideos({ any: true, duration: 2400, complete: true }),
      ).expectNone();
      s.send(MotionMessage.Sought({ time: 2000 }));
      expectKept(s, 2000, 1);
      assert.equal(s.model.time, 2000);
      s.send(MotionMessage.Sought({ time: 5000 }));
      expectKept(s, 2400, 1);
      assert.equal(s.model.time, 2400);
      s.send(MotionMessage.ClickedPlay()).expectNone();
      s.send(MotionMessage.ReadVideos({ time: 2400, ended: true }));
      expectKept(s, 2400, 1);
      assert.deepEqual([s.model.time, s.model.playing], [2400, false]);
    },
    { attrs: { id: "study", label: "A study" }, subscribed: false },
  );
  // Explicit `duration` overrides inferred video duration.
  story(
    (s) => {
      s.send(
        MotionMessage.FoundVideos({ any: true, duration: 2400, complete: true }),
      ).expectNone();
      s.send(MotionMessage.Sought({ time: 2000 }));
      expectKept(s, 1000, 1);
      assert.equal(s.model.time, 1000);
    },
    { subscribed: false },
  );
});

test("illustration with omitted duration reports a failure", () =>
  story(
    (s) => {
      s.send(MotionMessage.CollectedReports({ reports: [{ ready: true }] }));
      const keepCmd = keptClock(0, 1);
      const failCmd = s.pending.find(
        ({ command }) => command.name === "MotionReportDrawFailure",
      )?.command;
      assert.ok(failCmd);
      assert.match(failCmd.args.message, /Give duration/);
      s.expectExact(keepCmd, failCmd);
      s.resolve(keepCmd, Component.noop).resolve(failCmd, Component.noop);
      assert.match(s.model.broken ?? "", /Give duration/);
    },
    { attrs: { id: "study", label: "A study" }, subscribed: false },
  ));

test("shorter video metadata arriving before a longer video preserves restored time until all videos load", async () => {
  // Story-level check: 2 s arrives first (`complete: false`), 5 s arrives second (`complete: true`).
  story(
    (s) => {
      assert.equal(s.model.time, 4000);
      s.send(
        MotionMessage.FoundVideos({ any: true, duration: 2000, complete: false }),
      ).expectNone();
      assert.deepEqual([s.model.time, s.model.inferredDuration], [4000, 2000]);
      s.send(
        MotionMessage.FoundVideos({ any: true, duration: 5000, complete: true }),
      ).expectNone();
      assert.deepEqual([s.model.time, s.model.inferredDuration], [4000, 5000]);
    },
    {
      attrs: { id: "study", label: "A study" },
      subscribed: false,
      initialClock: { time: 4000, rate: 1 },
    },
  );
  // Once all videos have reported and the longest is shorter than the restored time, clamp then.
  story(
    (s) => {
      s.send(
        MotionMessage.FoundVideos({ any: true, duration: 2000, complete: false }),
      ).expectNone();
      assert.equal(s.model.time, 4000);
      s.send(
        MotionMessage.FoundVideos({ any: true, duration: 3000, complete: true }),
      ).expectNone();
      assert.deepEqual([s.model.time, s.model.inferredDuration], [3000, 3000]);
    },
    {
      attrs: { id: "study", label: "A study" },
      subscribed: false,
      initialClock: { time: 4000, rate: 1 },
    },
  );

  // Single-tree element check through DriveStudy with two <video> elements loading out of order.
  adoptRegistry({
    "lf-motion": {},
    $modules: { "lf-motion": "widgets/lf-motion.js" },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML =
    '<lf-motion id="multi-video-motion" label="Multi-video study"><video id="v-short"></video><video id="v-long"></video></lf-motion>';
  const tree = mountTree(container, walkSource(tpl.content));
  try {
    await new Promise((resolve) => setTimeout(resolve));
    await afterDraw(() => {});
    const el = /** @type {HTMLElement} */ (
      container.querySelector("#multi-video-motion")
    );
    const shortVideo = /** @type {HTMLVideoElement} */ (el.querySelector("#v-short"));
    const longVideo = /** @type {HTMLVideoElement} */ (el.querySelector("#v-long"));
    let shortDur = Number.NaN;
    let longDur = Number.NaN;
    Object.defineProperty(shortVideo, "duration", { get: () => shortDur });
    Object.defineProperty(longVideo, "duration", { get: () => longDur });
    // 2 s video loads first while 5 s video is still NaN.
    shortDur = 2;
    shortVideo.dispatchEvent(new Event("loadedmetadata"));
    await afterDraw(() => {});
    const range = /** @type {HTMLInputElement} */ (
      el.querySelector('input[type="range"]')
    );
    assert.equal(range.max, "2000");
    // 5 s video loads second -> max becomes 5000 ms.
    longDur = 5;
    longVideo.dispatchEvent(new Event("loadedmetadata"));
    await afterDraw(() => {});
    assert.equal(range.max, "5000");
  } finally {
    tree.close();
    container.remove();
  }
});

test("Story.explore: Motion clock bounds, reduced motion, video precedence, failure stops, and Kept invariants", () => {
  const keptCmd = { name: MotionKept.set(props, { time: 0, rate: 1 }).name };
  const failCmd = { name: "MotionReportDrawFailure" };
  const explored = Story.explore(Motion, props, {
    messages: [
      MotionMessage.CollectedReports({ reports: [{ ready: true }] }),
      MotionMessage.FoundVideos({ any: true, duration: 2400, complete: true }),
      MotionMessage.FoundVideos({ any: false, duration: 0, complete: true }),
      MotionMessage.ClickedPlay(),
      MotionMessage.RequestedPlay(),
      MotionMessage.TickedFrame({ delta: 400 }),
      MotionMessage.ReadVideos({ time: 600, ended: false }),
      MotionMessage.ReadVideos({ time: 1200, ended: true }),
      MotionMessage.Sought({ time: 1500 }),
      MotionMessage.Sought({ time: -50 }),
      MotionMessage.ChoseRate({ rate: 0.5 }),
      MotionMessage.Interrupted(),
      MotionMessage.FailedPlayback(),
      MotionMessage.FailedDraw({ message: "frame broke" }),
      MotionMessage.Drew(),
      MotionMessage.ChangedMotion({ reduced: true }),
      MotionMessage.ChangedMotion({ reduced: false }),
    ],
    commands: [
      [keptCmd, { success: () => [Component.noop] }],
      [failCmd, { success: () => [Component.noop] }],
    ],
    transition: ({ before, message, after }) => {
      // Video clock owns time while videos stand; animation frames never advance it.
      if (message._tag === "TickedFrame" && before.videos) {
        assert.equal(after.time, before.time);
        assert.equal(after.playing, before.playing);
      }
      // Seeking always pauses and clears any playback failure.
      if (message._tag === "Sought") {
        assert.equal(after.playing, false);
        assert.equal(after.failure, null);
      }
      // Interrupted, FailedPlayback, and FailedDraw always stop playback.
      if (
        message._tag === "Interrupted" ||
        message._tag === "FailedPlayback" ||
        message._tag === "FailedDraw"
      ) {
        assert.equal(after.playing, false);
      }
      // Nothing playable can start playback.
      if (
        (message._tag === "ClickedPlay" || message._tag === "RequestedPlay") &&
        !before.videos &&
        !before.subscribers
      ) {
        assert.equal(after.playing, false, "nothing playable cannot start playback");
      }
      // Reduced motion never leaves playback running.
      if (message._tag === "ChangedMotion" && message.reduced && before.playing) {
        assert.equal(after.playing, false);
        assert.equal(after.time, 1000);
      }
    },
    invariant: ({ model, pending }) => {
      assert.ok(
        model.time >= 0 && model.time <= 1000,
        `time ${model.time} stays within [0, 1000]`,
      );
      if (model.reduced) {
        assert.equal(model.playing, false, "reduced motion never plays");
      }
      if (model.failure !== null) {
        assert.equal(model.playing, false, "playback failure stops playback");
      }
      for (const { command } of pending) {
        if (command.name !== keptCmd.name) continue;
        assert.ok(
          command.args.value.time >= 0 && command.args.value.time <= 1000,
          "MotionKept clock time stays within [0, 1000]",
        );
        assert.ok(
          [1, 0.5, 0.25].includes(command.args.value.rate),
          "MotionKept clock rate is valid",
        );
      }
    },
    depth: 3,
    states: 15_000,
  });
  assert.ok(explored.states > 200, `explored ${explored.states} motion states`);

  // Omitted explicit duration: partial video metadata never prematurely clamps restored time.
  const partialProps = {
    id: "study",
    attrs: { id: "study", label: "Deferred duration" },
  };
  documentRuntime.registry.set(MotionKept.family(partialProps), {
    time: 4000,
    rate: 1,
  });
  let partial;
  try {
    partial = Story.explore(Motion, partialProps, {
      messages: [
        MotionMessage.FoundVideos({ any: true, duration: 2000, complete: false }),
        MotionMessage.FoundVideos({ any: true, duration: 3000, complete: true }),
        MotionMessage.FoundVideos({ any: true, duration: 5000, complete: true }),
      ],
      commands: [[keptCmd, { success: () => [Component.noop] }]],
      transition: ({ before, message, after }) => {
        if (message._tag === "FoundVideos" && !message.complete) {
          assert.equal(
            after.time,
            before.time,
            "incomplete video metadata never clamps restored time",
          );
        }
        if (
          message._tag === "FoundVideos" &&
          message.complete &&
          message.duration > 0
        ) {
          assert.ok(after.time <= message.duration);
        }
      },
      depth: 3,
    });
  } finally {
    documentRuntime.registry.set(MotionKept.family(partialProps), undefined);
  }
  assert.equal(partial.closed, true);
});
