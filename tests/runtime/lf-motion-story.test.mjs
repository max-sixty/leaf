/* The motion study's update as a story (`Story`, effect/ui/testing): what the clock
   does with the user's presses, the frames it is sent and what its mount reads, and
   the clock the tab keeps, with no page, element or Leaf behind it. The drawing and the
   recordings on a page are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";

// Verify pre-upgrade `el.renderFrame = ...` replay BEFORE importing `lf-motion.js`
// defines the custom element (effect-widget.ts property replay).
const preUpgradeElement =
  /** @type {HTMLElement & { renderFrame?: (t: number) => void }} */ (
    document.createElement("lf-motion")
  );
preUpgradeElement.id = "pre-upgrade-motion";
preUpgradeElement.setAttribute("duration", "500");
preUpgradeElement.setAttribute("aria-label", "Pre-upgrade study");
/** @type {number[]} */
const preUpgradeDrawn = [];
preUpgradeElement.renderFrame = (t) => preUpgradeDrawn.push(t);
const hadOwnBeforeUpgrade = Object.hasOwn(preUpgradeElement, "renderFrame");
document.body.append(preUpgradeElement);

const { Motion, MotionMessage, clockOf, normalizeVideo } =
  await import("../../packages/motion/widgets/lf-motion.js");

const props = {
  duration: 1000,
  label: "A study",
  renderFrame: () => {},
};

/** @param {(s: any) => void} steps @param {object} [given] */
const story = (steps, given = {}) =>
  Effect.gen(function* () {
    steps(yield* Story.make(Motion, { ...props, ...given }));
  }).pipe(Effect.scoped, Effect.runSync);

/** The clock the tab keeps as the story stands (lf-motion.ts, `members`): its time and
 *  speed at rest, and nothing while it plays. @param {any} s */
const kept = (s) => clockOf(s.model);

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
    assert.deepEqual(kept(s), { time: 0, rate: 0.5 });
    s.send(MotionMessage.ClickedPlay());
    assert.equal(s.model.playing, true);
    assert.equal(kept(s), undefined);
    s.send(MotionMessage.TickedFrame({ delta: 400 }));
    assert.equal(s.model.time, 200);
    assert.equal(kept(s), undefined);
    s.send(MotionMessage.TickedFrame({ delta: 2000 }));
    assert.deepEqual(kept(s), { time: 1000, rate: 0.5 });
    assert.deepEqual([s.model.time, s.model.playing], [1000, false]);
    // Play at the end starts again from the beginning.
    s.send(MotionMessage.ClickedPlay());
    assert.deepEqual([s.model.time, s.model.playing], [0, true]);
  }));

test("the user's own input pauses playback and keeps where it stopped", () =>
  story((s) => {
    s.send(MotionMessage.ClickedPlay());
    s.send(MotionMessage.TickedFrame({ delta: 120 }));
    assert.equal(kept(s), undefined);
    s.send(MotionMessage.Interrupted());
    assert.deepEqual(kept(s), { time: 120, rate: 1 });
    assert.equal(s.model.playing, false);
  }));

test("seeking pauses, clamps to the duration and clears a failed playback", () =>
  story(
    (s) => {
      s.send(MotionMessage.FoundVideos({ any: true, duration: 0, complete: true }));
      s.send(MotionMessage.ClickedPlay());
      s.send(MotionMessage.FailedPlayback());
      assert.deepEqual(kept(s), { time: 0, rate: 1 });
      assert.deepEqual([s.model.failure, s.model.playing], ["Failed", false]);
      s.send(MotionMessage.Sought({ time: 5000 }));
      assert.deepEqual(kept(s), { time: 1000, rate: 1 });
      assert.deepEqual([s.model.time, s.model.failure], [1000, null]);
    },
    { renderFrame: undefined },
  ));

test("recordings keep the time while they play, and their end stops the clock", () =>
  story(
    (s) => {
      s.send(MotionMessage.FoundVideos({ any: true, duration: 0, complete: true }));
      s.send(MotionMessage.ClickedPlay());
      // The recordings' clock, not the frame's, moves the time.
      s.send(MotionMessage.TickedFrame({ delta: 400 }));
      assert.equal(s.model.time, 0);
      s.send(MotionMessage.ReadVideos({ time: 330, ended: false }));
      assert.deepEqual([s.model.time, s.model.playing], [330, true]);
      assert.equal(kept(s), undefined);
      s.send(MotionMessage.ReadVideos({ time: 990, ended: true }));
      assert.deepEqual(kept(s), { time: 1000, rate: 1 });
      assert.deepEqual([s.model.time, s.model.playing], [1000, false]);
    },
    { renderFrame: undefined },
  ));

test("a study with nothing to play takes no press", () =>
  story(
    (s) => {
      s.send(MotionMessage.ClickedPlay());
      assert.equal(s.model.playing, false);
    },
    { renderFrame: undefined },
  ));

test("a frame that fails to draw stops the clock until one draws", () =>
  story((s) => {
    s.send(MotionMessage.ClickedPlay());
    s.send(MotionMessage.FailedDraw({ message: "the frame broke" }));
    assert.deepEqual(kept(s), { time: 0, rate: 1 });
    assert.deepEqual([s.model.broken, s.model.playing], ["the frame broke", false]);
    s.send(MotionMessage.Drew());
    assert.equal(s.model.broken, null);
  }));

test("under reduced motion Play shows the end, and asking for less motion ends playback", () =>
  story((s) => {
    s.send(MotionMessage.ClickedPlay());
    s.send(MotionMessage.ChangedMotion({ reduced: true }));
    assert.deepEqual(kept(s), { time: 1000, rate: 1 });
    assert.deepEqual([s.model.time, s.model.playing], [1000, false]);
    s.send(MotionMessage.Sought({ time: 0 }));
    assert.deepEqual(kept(s), { time: 0, rate: 1 });
    s.send(MotionMessage.ClickedPlay());
    assert.deepEqual(kept(s), { time: 1000, rate: 1 });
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

test("omitted duration infers video duration while explicit duration overrides it", () => {
  story(
    (s) => {
      s.send(MotionMessage.FoundVideos({ any: true, duration: 2400, complete: true }));
      s.send(MotionMessage.Sought({ time: 2000 }));
      assert.equal(s.model.time, 2000);
      s.send(MotionMessage.Sought({ time: 5000 }));
      assert.equal(s.model.time, 2400);
      s.send(MotionMessage.ClickedPlay());
      s.send(MotionMessage.ReadVideos({ time: 2400, ended: true }));
      assert.deepEqual([s.model.time, s.model.playing], [2400, false]);
    },
    { duration: null, renderFrame: undefined },
  );
  // Explicit `duration` overrides inferred video duration.
  story(
    (s) => {
      s.send(MotionMessage.FoundVideos({ any: true, duration: 2400, complete: true }));
      s.send(MotionMessage.Sought({ time: 2000 }));
      assert.equal(s.model.time, 1000);
    },
    { duration: 1000, renderFrame: undefined },
  );
});

test("pre-upgrade renderFrame assignment replays through defineWidget on upgrade", async () => {
  try {
    assert.equal(hadOwnBeforeUpgrade, true);
    assert.equal(Object.hasOwn(preUpgradeElement, "renderFrame"), false);
    await new Promise((resolve) => setTimeout(resolve));
    assert.deepEqual(preUpgradeDrawn, [0]);
  } finally {
    preUpgradeElement.remove();
  }
});

test("illustration with renderFrame but omitted duration reports a failure", async () => {
  const el = /** @type {HTMLElement & { renderFrame?: (t: number) => void }} */ (
    document.createElement("lf-motion")
  );
  el.id = "missing-duration-motion";
  el.setAttribute("aria-label", "Missing duration");
  el.innerHTML = "<svg></svg>";
  /** @type {unknown[]} */
  const errors = [];
  el.addEventListener("error", (event) =>
    errors.push(/** @type {any} */ (event).error),
  );
  el.renderFrame = () => {};
  document.body.append(el);
  try {
    await new Promise((resolve) => setTimeout(resolve));
    assert.match(el.querySelector(".lf-error")?.textContent ?? "", /Give duration/);
    assert.ok(errors.some((err) => /Give duration/.test(String(err))));
  } finally {
    el.remove();
  }
});

test("shorter video metadata arriving before a longer video preserves restored time until all videos load", async () => {
  // Story-level check: 2 s arrives first (`complete: false`), 5 s arrives second (`complete: true`).
  story(
    (s) => {
      assert.equal(s.model.time, 4000);
      s.send(MotionMessage.FoundVideos({ any: true, duration: 2000, complete: false }));
      assert.deepEqual([s.model.time, s.model.inferredDuration], [4000, 2000]);
      s.send(MotionMessage.FoundVideos({ any: true, duration: 5000, complete: true }));
      assert.deepEqual([s.model.time, s.model.inferredDuration], [4000, 5000]);
    },
    {
      duration: null,
      renderFrame: undefined,
      kept: { clock: { time: 4000, rate: 1 } },
    },
  );
  // Once all videos have reported and the longest is shorter than the restored time, clamp then.
  story(
    (s) => {
      s.send(MotionMessage.FoundVideos({ any: true, duration: 2000, complete: false }));
      assert.equal(s.model.time, 4000);
      s.send(MotionMessage.FoundVideos({ any: true, duration: 3000, complete: true }));
      assert.deepEqual([s.model.time, s.model.inferredDuration], [3000, 3000]);
    },
    {
      duration: null,
      renderFrame: undefined,
      kept: { clock: { time: 4000, rate: 1 } },
    },
  );

  // Element-level check through DriveStudy with two <video> elements loading out of order.
  const el = /** @type {HTMLElement & { currentTime?: number }} */ (
    document.createElement("lf-motion")
  );
  el.id = "multi-video-motion";
  el.setAttribute("aria-label", "Multi-video study");
  const shortVideo = document.createElement("video");
  const longVideo = document.createElement("video");
  let shortDur = Number.NaN;
  let longDur = Number.NaN;
  Object.defineProperty(shortVideo, "duration", { get: () => shortDur });
  Object.defineProperty(longVideo, "duration", { get: () => longDur });
  el.append(shortVideo, longVideo);
  el.currentTime = 4000;
  document.body.append(el);
  try {
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(el.currentTime, 4000);
    // 2 s video loads first while 5 s video is still NaN.
    shortDur = 2;
    shortVideo.dispatchEvent(new Event("loadedmetadata"));
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(el.currentTime, 4000);
    // 5 s video loads second -> max becomes 5000 ms and 4000 ms survives intact.
    longDur = 5;
    longVideo.dispatchEvent(new Event("loadedmetadata"));
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(el.currentTime, 4000);
    const range = /** @type {HTMLInputElement} */ (
      el.querySelector('input[type="range"]')
    );
    assert.equal(range.max, "5000");
    assert.equal(range.value, "4000");
  } finally {
    el.remove();
  }
});
