/* The motion study's update as a story (`Story`, effect/ui/testing): what the clock
   does with the user's presses, the frames it is sent and what its mount reads, and
   the clock the tab keeps, with no page, element or Leaf behind it. The drawing and the
   recordings on a page are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Kept } from "/runtime/effect-widget.js";
import {
  Motion,
  MotionMessage,
  normalizeVideo,
} from "../../packages/motion/widgets/lf-motion.js";

const props = {
  id: "study",
  duration: 1000,
  label: "A study",
};

/** @param {number} time @param {number} rate */
const keptClock = (time, rate) =>
  Kept.set(
    { id: "study", name: "clock", tag: "lf-motion", scope: undefined },
    { time, rate },
  );

/** Expect and settle the `Kept.set` command recording `{ time, rate }` at rest. */
const expectKept = (s, time, rate) => {
  const cmd = keptClock(time, rate);
  s.expectExact(cmd).resolve(cmd, Component.noop);
};

/** @param {(s: any) => void} steps @param {{ subscribed?: boolean, kept?: Record<string, unknown> }} [options] */
const story = (steps, { subscribed = true, ...given } = {}) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Motion, { ...props, ...given });
    if (subscribed) {
      s.send(
        MotionMessage.CollectedReports({ reports: [{ ready: true }] }),
      ).expectNone();
    }
    steps(s);
    s.expectNone();
  }).pipe(Effect.scoped, Effect.runSync);

test("the study starts paused where the tab kept it", () => {
  story(
    (s) =>
      assert.deepEqual(
        [s.model.time, s.model.rate, s.model.playing],
        [250, 0.5, false],
      ),
    { kept: { clock: { time: 250, rate: 0.5 } } },
  );
  // A clock the tab kept in another form starts the study at its beginning.
  story((s) => assert.deepEqual([s.model.time, s.model.rate], [0, 1]), {
    kept: { clock: "250" },
  });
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
      s.send(MotionMessage.FoundVideos({ any: true })).expectNone();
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
      s.send(MotionMessage.FoundVideos({ any: true })).expectNone();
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

test("child video normalization enforces muted playsinline and strips conflicting native attributes", () => {
  const video = document.createElement("video");
  video.setAttribute("autoplay", "");
  video.setAttribute("loop", "");
  video.setAttribute("controls", "");
  video.autoplay = true;
  video.loop = true;
  video.controls = true;
  video.muted = false;

  normalizeVideo(video);

  assert.equal(video.muted, true);
  assert.equal(video.playsInline, true);
  assert.equal(video.hasAttribute("playsinline"), true);
  assert.equal(video.autoplay, false);
  assert.equal(video.hasAttribute("autoplay"), false);
  assert.equal(video.loop, false);
  assert.equal(video.hasAttribute("loop"), false);
  assert.equal(video.controls, false);
  assert.equal(video.hasAttribute("controls"), false);
});
