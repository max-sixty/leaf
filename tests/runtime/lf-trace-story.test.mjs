/* The recording's update as stories (`Story`, effect/ui/testing): how a step, a moment
   and a zoom move the playhead and the timeline's window, how playback's clock runs and
   waits on the image on screen, and what the tab keeps; and, on an element, what a
   recording taken out and put back keeps. The image's pixels and the gestures are the
   browser suites' (tests/e2e/browser/render-playwright-trace.spec.ts,
   tests/e2e/journeys/playwright-trace.spec.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { Locator, Scene, Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Announce, Tell } from "/runtime/leaf.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import { useBoot } from "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  Trace,
  TraceCompareMessage,
  TraceCompareShare,
  TraceView,
} from "../../packages/playwright/widgets/lf-trace.js";

const { mountTree } = useBoot();

const sha = "a".repeat(64);
const phase = (/** @type {string} */ action, /** @type {string} */ name) =>
  `trace-${sha}-phase-${action}-${name}`;
const image = (/** @type {string} */ id) => `trace-${sha}-image-${id}`;

/** @param {string} id @param {number} start @param {number} end @param {[string, number, string | null][]} phases @param {object} [given] */
const call = (id, start, end, phases, given = {}) => ({
  id,
  stream: "s",
  callId: id,
  pageId: "page",
  title: `The ${id} call`,
  method: id,
  input: null,
  startTime: start,
  endTime: end,
  error: null,
  phases: Object.fromEntries(
    phases.map(([name, timestamp, imageId]) => [
      name,
      { pageId: "page", timestamp, imageId, tree: null },
    ]),
  ),
  ...given,
});
const input = {
  selector: "#save",
  key: null,
  point: { x: 10, y: 10 },
  viewport: { width: 100, height: 50 },
};
const actions = [
  call(
    "click",
    1100,
    1300,
    [
      ["before", 1100, "i1"],
      ["action", 1200, "i2"],
      ["after", 1300, "i3"],
    ],
    { input },
  ),
  call("goto", 2000, 2100, [
    ["before", 2000, "i4"],
    ["after", 2100, "i5"],
  ]),
];
const recording = {
  archive: { sha256: sha, format: 10 },
  viewerUrl: "https://example.com/trace",
  streams: [
    {
      id: "s",
      origin: "test",
      playwrightVersion: null,
      wallTime: null,
      monotonicTime: 1000,
    },
  ],
  pages: [{ id: "page", stream: "s", pageId: "p" }],
  actions,
  images: actions.flatMap(({ callId, phases }) =>
    Object.entries(phases).map(([name, { timestamp, imageId: id }]) => ({
      id,
      pageId: "page",
      stream: "s",
      timestamp: timestamp + 10,
      kind: "checkpoint",
      url: `https://example.com/${id}.png`,
      width: 100,
      height: 50,
      callId,
      phase: name,
    })),
  ),
};
const withoutImages = {
  ...recording,
  images: [],
  actions: actions.map((action) => ({
    ...action,
    phases: Object.fromEntries(
      Object.entries(action.phases).map(([name, at]) => [
        name,
        { ...at, imageId: null },
      ]),
    ),
  })),
};

const read = (/** @type {object} */ value) => ({ value, origin: null });
const bookmark = (/** @type {Record<string, string>} */ attrs) => ({
  tag: "lf-trace-bookmark",
  key: JSON.stringify(attrs),
  attrs,
  children: [],
});
const props = { id: "walk", value: read(recording), children: [], readonly: false };

/** @param {(s: any) => void} steps @param {object & { initialView?: any }} [given] */
const story = (steps, { initialView, ...given } = {}) => {
  const fullProps = { ...props, ...given };
  if (initialView !== undefined)
    documentRuntime.registry.set(TraceView.family(fullProps), initialView);
  try {
    return Effect.gen(function* () {
      const s = /** @type {any} */ (yield* Story.make(Trace, fullProps));
      /** @type {any} */
      let kept;
      const settle = () => {
        for (const { command } of [...s.pending]) {
          if (command.name !== "ShowTraceEvidence") kept = command.args;
          s.resolve(command, Component.noop);
        }
      };
      steps({
        send: (
          /** @type {string} */ _tag,
          fields = {},
          /** @type {string} */ tells = "",
        ) => {
          s.send({ _tag, ...fields });
          if (tells)
            s.sent(
              TraceCompareShare,
              TraceCompareMessage.ChoseMoment({ id: "walk", key: tells }),
            );
          settle();
        },
        props: (/** @type {object} */ next) => {
          s.props((/** @type {object} */ held) => ({ ...held, ...next }));
          settle();
        },
        told: (/** @type {object} */ changes) => {
          const shared = { activeId: "walk", view: null, paired: null, ...changes };
          s.shared(TraceCompareShare, shared);
          settle();
          s.send({ _tag: "SyncedComparison", shared });
          settle();
        },
        kept: () => kept,
        stands: () => {
          const { selected, time } = s.model.places[s.model.scope];
          return time === null ? selected : [selected, time];
        },
        place: () => s.model.places[s.model.scope],
        reports: () => s.current.reports.compare,
        get model() {
          return s.model;
        },
        get subscriptions() {
          return s.subscriptions;
        },
      });
    }).pipe(Effect.scoped, Effect.runSync);
  } finally {
    if (initialView !== undefined)
      documentRuntime.registry.set(TraceView.family(fullProps), undefined);
  }
};

test("a step moves the playhead to the next capture, or back to the one it shows", () =>
  story((s) => {
    assert.equal(s.stands(), phase("click", "before"));
    s.send("Stepped", { delta: 1 });
    assert.equal(s.stands(), phase("click", "action"));
    s.send("SeekedTimeline", { time: 250 });
    assert.deepEqual(s.stands(), [phase("click", "action"), 250]);
    s.send("Stepped", { delta: -1 });
    assert.equal(s.stands(), phase("click", "action"));
    s.send("SeekedTimeline", { time: 50 });
    s.send("Stepped", { delta: 1 });
    assert.equal(s.stands(), phase("click", "before"));
    s.send("PressedEnd", { end: "last" });
    assert.equal(s.stands(), phase("goto", "after"));
    s.send("SteppedEvent", { delta: -1 });
    assert.equal(s.stands(), phase("click", "action"));
    s.send("PickedMark", { lane: "calls", id: "goto", time: 1100 });
    assert.equal(s.stands(), phase("goto", "after"));
    s.send("PickedMark", { lane: "input", id: "click", time: 1100 });
    assert.equal(s.stands(), phase("click", "action"));
  }));

test("playback waits on the image on screen, and ends at the last capture", () =>
  story((s) => {
    s.send("DecodedPicture", { id: "i1", viewed: true });
    assert.deepEqual(s.subscriptions, []);
    s.send("PressedPlay");
    assert.ok(s.subscriptions.includes("effect/ui/html/animationFrame"));
    s.send("Ticked", { delta: 300 });
    assert.deepEqual(s.stands(), [phase("click", "after"), 410]);
    s.send("Ticked", { delta: 300 });
    assert.deepEqual(s.stands(), [phase("click", "after"), 410]);
    s.send("DecodedPicture", { id: "i3", viewed: true });
    s.send("Ticked", { delta: 2000 });
    assert.deepEqual(s.stands(), [phase("goto", "after"), 1110]);
    assert.equal(s.model.playing, false);
    s.send("DecodedPicture", { id: "i5", viewed: true });
    s.send("PressedPlay");
    assert.deepEqual(s.stands(), [phase("click", "before"), 110]);
  }));

test("review pace slows near an input and speeds between", () =>
  story((s) => {
    s.send("DecodedPicture", { id: "i1", viewed: true });
    s.send("ChosePace", { pace: "review" });
    s.send("PressedPlay");
    s.send("Ticked", { delta: 100 });
    assert.deepEqual(s.stands(), [phase("click", "before"), 145]);
    s.send("SeekedTimeline", { time: 800 });
    s.send("DecodedPicture", { id: "i3", viewed: true });
    s.send("PressedPlay");
    s.send("Ticked", { delta: 50 });
    assert.deepEqual(s.stands(), [phase("click", "after"), 950]);
  }));

test("a frame that can't be drawn is passed by in playback, and said at rest", () =>
  story((s) => {
    s.send("DecodedPicture", { id: "i1", viewed: true });
    s.send("PressedPlay");
    s.send("Ticked", { delta: 300 });
    s.send("DecodedPicture", { id: "i3", viewed: false });
    assert.deepEqual([s.model.shown, s.model.viewed], ["i1", true]);
    s.send("Ticked", { delta: 300 });
    assert.deepEqual(s.stands(), [phase("click", "after"), 710]);
    s.send("PressedPlay");
    s.send("DecodedPicture", { id: "i3", viewed: false });
    assert.deepEqual([s.model.shown, s.model.viewed], ["i3", false]);
  }));

test("the image zooms about a point, pans, and stops playback on the image shown", () =>
  story((s) => {
    s.send("MeasuredCanvas", { canvas: { width: 200, height: 100 } });
    s.send("DecodedPicture", { id: "i1", viewed: true });
    s.send("ZoomedImage", { factor: null });
    assert.deepEqual(s.model.image, { width: 0.5, x: 0.25, y: 0.125 });
    s.send("PannedImage", { x: 20, y: -10 });
    assert.deepEqual(s.model.image, { width: 0.5, x: 0.35, y: 0.075 });
    s.send("PressedPlay");
    s.send("Ticked", { delta: 300 });
    s.send("MovedImage", {
      factor: 2,
      from: { x: 0.35, y: 0.075 },
      to: { x: 0, y: 0 },
    });
    assert.equal(s.model.playing, false);
    assert.equal(s.stands(), phase("click", "before"));
    assert.deepEqual(s.model.image, { width: 1, x: 0, y: 0 });
    s.send("FittedImage");
    assert.equal(s.model.image, null);
  }));

test("reading the details stops playback where it stood, and the tab keeps it", () =>
  story((s) => {
    s.send("DecodedPicture", { id: "i1", viewed: true });
    s.send("PressedPlay");
    const before = s.kept();
    s.send("Ticked", { delta: 120 });
    assert.equal(s.kept(), before);
    s.send("Paused");
    assert.deepEqual(s.stands(), [phase("click", "action"), 230]);
    assert.match(JSON.stringify(s.kept()), /"time":230/);
  }));

test("the timeline zooms within its measured box, stops when hidden, and shows the whole", () =>
  story((s) => {
    s.send("MeasuredTimeline", { width: 500 });
    s.send("ZoomedTimeline", { factor: 2, anchor: null });
    assert.equal(s.place().zoom, 2);
    s.send("ZoomedTimeline", { factor: 1e9, anchor: 0 });
    assert.equal(s.place().zoom, 111);
    s.send("PressedWhole");
    assert.deepEqual([s.place().zoom, s.place().start], [1, 0]);
    s.send("PressedPlay");
    s.send("MeasuredTimeline", { width: 0 });
    assert.equal(s.model.playing, false);
  }));

const kept = {
  archive: sha,
  scope: "s",
  moment: null,
  places: { s: { selected: phase("goto", "before"), time: null, zoom: 2, start: 100 } },
  image: { width: 2, x: 0, y: 0 },
  pace: "review",
};

test("a view the tab kept is where its recording opens, however late it arrives", () => {
  const opens = (/** @type {any} */ s) => {
    assert.equal(s.stands(), phase("goto", "before"));
    assert.deepEqual(
      [s.model.pace, s.place().zoom, s.model.image],
      ["review", 2, kept.image],
    );
  };
  story(opens, { initialView: kept });
  story(
    (s) => {
      s.props({ value: read(recording) });
      opens(s);
      s.props({ value: read({ ...recording, archive: { sha256: "b", format: 10 } }) });
      assert.deepEqual(
        [s.place().zoom, s.model.image, s.model.pace],
        [1, null, "review"],
      );
    },
    { initialView: kept, value: undefined },
  );
});

test("a moment chosen here is told to the comparison, and one paired there is found", () =>
  story(
    (s) => {
      s.told({});
      s.send("PressedEnd", { end: "last" });
      s.send("PressedMoment", { index: 0 }, "open");
      assert.equal(s.stands(), phase("click", "before"));
      assert.equal(s.model.moment, 0);
      s.told({ paired: { sourceId: "other", key: "later", seq: 1 } });
      assert.equal(s.stands(), phase("click", "before"));
      s.props({
        children: [
          bookmark({ target: phase("click", "before"), key: "open" }),
          bookmark({ target: phase("goto", "after"), key: "later" }),
        ],
      });
      assert.equal(s.stands(), phase("goto", "after"));
      s.told({ paired: { sourceId: "other", key: "never", seq: 2 } });
      s.send("PressedMoment", { index: 0 }, "open");
      s.props({
        children: [bookmark({ target: phase("goto", "after"), key: "never" })],
      });
      assert.equal(s.stands(), phase("click", "before"));
    },
    { children: [bookmark({ target: phase("click", "before"), key: "open" })] },
  ));

test("a recording a comparison hides takes the shown one's view and reports its own", () =>
  story(
    (s) => {
      s.told({ activeId: "other", view: kept.image });
      assert.deepEqual(s.reports(), { id: "walk", view: kept.image });
      s.told({ activeId: "other" });
      s.props({ value: read(recording) });
      assert.equal(s.model.image, null);
    },
    { value: undefined },
  ));

test("a page with no image shows none, so no capture stands for it", () => {
  const blank = call("type", 2200, 2300, [["before", 2200, null]], { pageId: "blank" });
  blank.phases.before.pageId = "blank";
  const pages = [...recording.pages, { id: "blank", stream: "s", pageId: "q" }];
  const value = read({ ...recording, pages, actions: [...actions, blank] });
  story(
    (s) => {
      s.send("ChoseScope", { scope: "page" });
      s.send("DecodedPicture", { id: "i1", viewed: true });
      assert.equal(s.model.shown, "i1");
      s.send("ChoseScope", { scope: "blank" });
      assert.equal(s.stands(), phase("type", "before"));
      assert.equal(s.model.shown, null);
    },
    { value },
  );
});

test("a group's moment is its last call that succeeded, at the phase asked for", () => {
  const groups = ["ask"];
  const grouped = {
    ...recording,
    actions: [
      call("group", 1050, 2400, [], { method: "tracingGroup", groups }),
      ...actions.map((action) => ({ ...action, groups })),
      call("expect", 2200, 2300, [["after", 2300, null]], { error: "timeout", groups }),
    ],
  };
  const paired = (/** @type {string} */ key, /** @type {string} */ stands) =>
    story(
      (s) => {
        assert.equal(s.stands(), phase("click", "before"));
        s.told({ paired: { sourceId: "other", key, seq: 1 } });
        assert.equal(s.stands(), stands);
      },
      {
        value: read(grouped),
        children: [
          bookmark({ group: "ask" }),
          bookmark({ group: "ask", target: phase("click", "before") }),
          bookmark({ group: "ask", phase: "action" }),
        ],
      },
    );
  paired("ask", phase("goto", "after"));
  paired("ask:action", phase("click", "action"));
});

test("a trip of Leaf's is answered once its part is drawn, or left behind", () =>
  story((s) => {
    const trip = (/** @type {string} */ id, /** @type {number} */ trip) => {
      s.send("Revealed", { id, trip });
      return s.model.answered;
    };
    s.send("DecodedPicture", { id: "i1", viewed: true });
    assert.deepEqual(trip(phase("goto", "after"), 1), {
      id: 1,
      at: phase("goto", "after"),
    });
    assert.equal(trip(image("i2"), 2).id, 1);
    s.send("DecodedPicture", { id: "i2", viewed: true });
    assert.deepEqual(s.model.answered, { id: 2, at: image("i2") });
    trip(image("i4"), 3);
    s.send("PressedEnd", { end: "first" });
    assert.deepEqual(s.model.answered, { id: 3, at: null });
    s.send("PressedPlay");
    assert.deepEqual(trip(image("missing"), 4), { id: 4, at: null });
    assert.equal(s.model.playing, false);
  }));

/** What the player draws at each place the steps bring it to. The steps are `story`'s,
 *  with `says` and `drawn` beside them, each reading by the class it was drawn with.
 * @param {(s: any) => void} steps @param {object} [given] */
const drawnStory = (steps, given = {}) =>
  story((s) => {
    const all = (/** @type {string} */ name) => {
      const scene = Scene.start(Trace, { ...props, ...given });
      scene.shared(ScopeBindings, {});
      scene.shared(AdvertisesKeys, true);
      scene.given(() => s.model);
      return scene.all(Locator.className(`lf-trace-${name}`));
    };
    steps(
      Object.assign(Object.create(s), {
        drawn: all,
        says: (/** @type {string} */ name) => all(name).map(Locator.textOf).join("|"),
      }),
    );
  }, given);

const node = { path: "0", role: "button", name: "Save", text: null, box: null };
const frame = {
  ...recording.images[0],
  id: "f1",
  kind: "frame",
  timestamp: 2050,
  callId: null,
  phase: null,
};
/** The recording with `nodes` saved at a checkpoint of each call named.
 * @param {Record<string, object[]>} saved */
const withTrees = (saved, value = recording) => ({
  ...value,
  actions: value.actions.map((action) => ({
    ...action,
    phases: Object.fromEntries(
      Object.entries(action.phases).map(([name, at]) => {
        const nodes = saved[`${action.id}-${name}`];
        return [
          name,
          { ...at, tree: nodes ? { timestamp: at.timestamp, nodes } : null },
        ];
      }),
    ),
  })),
});

test("a recording opens on the first evidence it holds, and steps to what holds none", () => {
  const trees = { "click-before": [], "click-after": [node] };
  drawnStory(
    (s) => {
      assert.equal(s.stands(), phase("click", "after"));
      s.send("ToggledTree", { open: true });
      assert.equal(s.says("node"), "button · Savepath 0");
      s.send("PressedEnd", { end: "first" });
      assert.equal(s.stands(), phase("click", "before"));
      assert.deepEqual(s.drawn("node"), []);
    },
    { value: read(withTrees(trees, withoutImages)) },
  );
  const frames = [{ ...frame, id: "f2", timestamp: 2060 }, frame];
  story((s) => assert.equal(s.stands(), image("f1")), {
    value: read({ ...recording, actions: [], images: frames }),
  });
});

test("each stream runs on its own clock and keeps its own place", () => {
  const bare = (/** @type {string} */ id, start = 0, end = 0, given = {}) =>
    call(id, start, end, [], given);
  const value = {
    ...recording,
    streams: [
      recording.streams[0],
      { ...recording.streams[0], id: "t", monotonicTime: 9000 },
    ],
    pages: [],
    actions: [bare("one", 1100, 1300), bare("two", 9015, 9030, { stream: "t" })],
    images: [],
  };
  drawnStory(
    (s) => {
      assert.equal(s.says("position"), "0.100 s");
      assert.equal(s.says("missing-image"), "No image yet.");
      s.send("Stepped", { delta: 1 });
      assert.deepEqual(
        [s.says("phase"), s.says("position")],
        ["Completion", "0.300 s"],
      );
      s.send("ChoseScope", { scope: "t" });
      assert.equal(s.says("position"), "0.015 s");
      s.send("ChoseScope", { scope: "s" });
      assert.equal(s.says("position"), "0.300 s");
    },
    { value: read(value) },
  );
  const unstarted = [{ ...recording.streams[0], monotonicTime: null }];
  drawnStory(
    (s) => assert.match(s.says("note"), /Times start at the first captured event/),
    { value: read({ ...recording, streams: unstarted }) },
  );
});

test("the image names the input it shows, only while it shows one", () =>
  drawnStory((s) => {
    const at = (/** @type {number} */ time, /** @type {string} */ picture) => {
      s.send("SeekedTimeline", { time });
      s.send("DecodedPicture", { id: picture, viewed: true });
      return s.says("input-badge");
    };
    // The call starts at 0.100 s, is about to send its input at 0.200 s and ends at
    // 0.300 s, and its images come 10 ms after each.
    assert.equal(at(150, "i1"), "");
    s.send("PickedMark", { lane: "input", id: "click", time: 200 });
    s.send("DecodedPicture", { id: "i2", viewed: true });
    assert.equal(s.says("input-badge"), "next: Click");
    assert.equal(s.drawn("input-point").length, 1);
    s.send("PressedPlay");
    assert.equal(s.says("input-badge"), "Click");
    s.send("Paused");
    assert.equal(at(400, "i3"), "after Click");
    assert.equal(at(800, "i3"), "");
    assert.deepEqual(s.drawn("input-point"), []);
  }));

test("an image away from the playhead says when it was taken", () =>
  drawnStory((s) => {
    s.send("DecodedPicture", { id: "i1", viewed: true });
    s.send("SeekedTimeline", { time: 900 });
    s.send("DecodedPicture", { id: "i3", viewed: true });
    assert.equal(s.says("selection"), "Image from 0.310 s");
    s.send("SeekedTimeline", { time: 310 });
    assert.equal(s.says("selection"), "");
    s.send("PressedEnd", { end: "last" });
    s.send("DecodedPicture", { id: "i5", viewed: false });
    assert.equal(s.says("missing-image"), "Image couldn’t be loaded");
  }));

test("a caption's row stands for the whole recording, or not at all", () => {
  const rows = (/** @type {object} */ value) => {
    /** @type {string[][]} */
    const seen = [];
    drawnStory(
      (s) => {
        s.send("PressedEnd", { end: "first" });
        for (const { id } of recording.images) {
          s.send("DecodedPicture", { id, viewed: true });
          seen.push(s.drawn("caption").map(Locator.textOf));
          s.send("Stepped", { delta: 1 });
        }
        s.send("PressedMoment", { index: 0 });
        s.send("DecodedPicture", { id: "f1", viewed: true });
        seen.push(s.drawn("caption").map(Locator.textOf));
      },
      { value: read(value), children: [bookmark({ target: image("f1") })] },
    );
    return seen;
  };
  assert.deepEqual(rows(recording).flat(), []);
  const framed = rows({ ...recording, images: [...recording.images, frame] });
  assert.ok(framed.every((row) => row.length === 1));
  assert.deepEqual(framed[0], [""]);
  assert.deepEqual(framed.at(-1), ["Captured frame"]);
});

test("moments number in time order across pages, and a page lists its own", () => {
  const pages = [...recording.pages, { id: "other", stream: "s", pageId: "q" }];
  const setup = call("setup", 1050, 1060, [], { pageId: null });
  const at = (/** @type {string} */ target) => bookmark({ target, label: target });
  drawnStory(
    (s) => {
      const numbers = () => s.says("moment-number");
      assert.equal(numbers(), "1|2|3");
      s.send("ChoseScope", { scope: "page" });
      assert.equal(numbers(), "2|3");
      assert.equal(s.says("moment-time"), "0.210 s|1.110 s");
      s.send("PressedEnd", { end: "last" });
      s.send("ChoseScope", { scope: "s" });
      s.send("PressedMoment", { index: 2 });
      assert.equal(s.stands(), phase("setup", "end"));
      s.send("DecodedPicture", { id: "i1", viewed: true });
      assert.match(s.says("caption"), /First capture after this point/);
      s.send("ChoseScope", { scope: "page" });
      assert.equal(s.stands(), phase("goto", "after"));
    },
    {
      value: read({ ...recording, pages, actions: [setup, ...actions] }),
      children: [
        at(phase("goto", "after")),
        at(phase("click", "action")),
        at(phase("setup", "end")),
      ],
    },
  );
});

test("saved elements stay through a frame, and open only when asked", () => {
  const value = withTrees(
    { "goto-before": [node] },
    { ...recording, images: [...recording.images, frame] },
  );
  drawnStory(
    (s) => {
      s.send("PressedMoment", { index: 0 });
      assert.equal(s.stands(), image("f1"));
      assert.equal(s.model.treeOpen, false);
      s.send("ToggledTree", { open: true });
      assert.equal(s.drawn("node").length, 1);
      s.send("PressedEnd", { end: "first" });
      assert.equal(s.model.treeOpen, true);
      s.send("ToggledTree", { open: false });
      s.send("PressedMoment", { index: 0 });
      assert.equal(s.model.treeOpen, false);
    },
    { value: read(value), children: [bookmark({ target: image("f1") })] },
  );
});

test("a recording in a sample takes no press or key", () =>
  drawnStory(
    (s) => {
      const [moment] = s.drawn("bookmark");
      assert.equal(moment.attrs.disabled, "");
      const [timeline] = s.drawn("timeline");
      assert.equal(timeline.attrs.tabindex, "-1");
      for (const name of ["play", "next", "zoom-in", "image-zoom-in", "pace"])
        assert.equal(s.drawn(name)[0].attrs.disabled, "", name);
    },
    { readonly: true, children: [bookmark({ target: phase("click", "after") })] },
  ));

test("the recording is busy until the image it waits for is on screen", () => {
  const busyTells = (view) =>
    Scene.children(view, Tell).filter(({ props }) => props.busy === true);
  const scene = Scene.start(Trace, props);
  scene.shared(ScopeBindings, {});
  scene.shared(AdvertisesKeys, true);
  assert.equal(busyTells(scene.view).length, 1);
  scene.given((model) => ({ ...model, shown: "i1", viewed: true }));
  assert.deepEqual(busyTells(scene.view), []);
});

/** @param {string} markup @param {(container: HTMLElement, tree: any, parse: (markup: string) => any) => Promise<void>} steps */
async function mounted(markup, steps) {
  adoptRegistry({
    "lf-trace": {
      content: "members",
      inputs: {
        trace: { contract: "playwright-trace", source: "source", property: "value" },
      },
    },
    "lf-trace-bookmark": { content: "empty", owners: ["lf-trace"] },
    $modules: { "lf-trace": "widgets/lf-trace.js" },
  });
  const contract = "playwright-trace";
  acceptData(
    {
      version: "1",
      sources: { recording: { contract, revision: 1, value: withoutImages } },
    },
    1,
  );
  await notifyDataSubscribers();
  const attach = HTMLElement.prototype.attachInternals;
  HTMLElement.prototype.attachInternals = function () {
    return Object.assign(attach.call(this), {
      setValidity: () => {},
      setFormValue: () => {},
      validity: { valid: true },
    });
  };
  const parse = (/** @type {string} */ text) => {
    const template = document.createElement("template");
    template.innerHTML = text;
    return walkSource(template.content);
  };
  const container = document.createElement("div");
  document.body.append(container);
  const tree = mountTree(container, parse(markup));
  try {
    await drawSettled();
    await steps(container, tree, parse);
  } finally {
    tree.close();
    container.remove();
    documentRuntime.registry.set(TraceView.family({ id: "kept" }), undefined);
    HTMLElement.prototype.attachInternals = attach;
  }
}

test("a recording taken out and put back in a later task keeps how the user looked at it", () => {
  const markup =
    `<lf-trace id="kept" source="recording">` +
    `<lf-trace-bookmark label="Saved" target="${phase("click", "after")}"></lf-trace-bookmark>` +
    `<lf-trace-bookmark label="Report open" target="${phase("goto", "after")}"></lf-trace-bookmark>` +
    `</lf-trace>`;
  return mounted(markup, async (container, tree, parse) => {
    const pace = () =>
      /** @type {HTMLSelectElement} */ (container.querySelector(".lf-trace-pace"));
    const says = () => [
      container.querySelector(".lf-trace-position")?.textContent,
      container.querySelector('[aria-current="true"]')?.getAttribute("aria-label"),
      pace().value,
    ];
    assert.deepEqual(says(), ["0.300 s", "Moment 1 · Saved · 0.300 s", "recorded"]);
    /** @type {HTMLElement} */ (
      container.querySelectorAll(".lf-trace-bookmark")[1]
    ).click();
    pace().value = "review";
    pace().dispatchEvent(new Event("change", { bubbles: true }));
    await drawSettled();
    const left = ["1.100 s", "Moment 2 · Report open · 1.100 s", "review"];
    assert.deepEqual(says(), left);
    tree.revise([]);
    await drawSettled();
    assert.equal(container.querySelector("lf-trace"), null);
    tree.revise(parse(markup));
    await drawSettled();
    assert.deepEqual(says(), left);
  });
});

test("a step along a recording announces its step count, label, and timestamp", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(Trace, props);
    const announcements = [];
    const step = (msg) => {
      s.send(msg);
      for (const { command } of [...s.pending]) {
        if (command.name === Announce.key) announcements.push(command.args.words);
        s.resolve(command, Component.noop);
      }
    };
    step({ _tag: "PressedEnd", end: "first" });
    step({ _tag: "Stepped", delta: 1 });
    step({ _tag: "PressedEnd", end: "last" });
    assert.equal(announcements.length, 3);
    assert.match(announcements[0], /^Step 1 of 5\. .+ · 0\.110 s$/);
    assert.match(announcements[1], /^Step 2 of 5\. .+ · 0\.210 s$/);
    assert.match(announcements[2], /^Step 5 of 5\. .+ · 1\.110 s$/);
  }).pipe(Effect.scoped, Effect.runSync));

test("a moment paired to a saved element opens the tree and marks that node", () => {
  const target = `${phase("click", "after")}-node-30`; // hex("0")
  const value = withTrees({ "click-after": [node] });
  drawnStory(
    (s) => {
      assert.equal(s.model.treeOpen, false);
      assert.equal(s.drawn("node")[0]?.attrs["data-lf-item"], undefined);
      s.told({ paired: { sourceId: "before", key: "element", seq: 1 } });
      assert.equal(s.model.treeOpen, true);
      const [drawnNode] = s.drawn("node");
      assert.equal(drawnNode?.attrs["data-lf-item"], target);
    },
    {
      value: read(value),
      children: [bookmark({ label: "Element", target, key: "element" })],
    },
  );
});

test("initial moment skips empty streams and unavailable targets, picks earliest capture order, and resets on Home", () => {
  const orphan = recording.images[0];
  const earlier = { ...frame, id: "f-early", timestamp: 2050 };
  const later = { ...frame, id: "f-late", timestamp: 2090 };
  const earliest = call("setup", 1050, 1080, []);
  const orphanedActions = [
    earliest,
    ...recording.actions.map((a) =>
      a.callId === orphan.callId
        ? {
            ...a,
            phases: {
              ...a.phases,
              [orphan.phase]: { ...a.phases[orphan.phase], imageId: null },
            },
          }
        : a,
    ),
  ];
  const value = {
    ...recording,
    streams: [{ ...recording.streams[0], id: "empty-stream" }, ...recording.streams],
    actions: orphanedActions,
    images: [...recording.images, earlier, later],
  };
  drawnStory(
    (s) => {
      // Skips empty first stream and lands on the earlier available capture moment.
      assert.equal(s.model.scope, "s");
      assert.equal(s.stands(), image("f-early"));
      const row = (label) =>
        s.drawn("bookmark").find((n) => n.attrs["aria-label"]?.includes(label));
      assert.equal(row("Missing capture")?.attrs["aria-disabled"], "true");
      assert.equal(row("Orphaned checkpoint")?.attrs["aria-disabled"], "true");
      assert.equal(row("Review begins")?.attrs["aria-current"], "true");
      assert.equal(row("Later")?.attrs["aria-current"], undefined);
      assert.match(s.says("note"), /Nothing saved here\./);

      // Switching to the empty stream reports no recorded points and hides the timeline.
      s.send("ChoseScope", { scope: "empty-stream" });
      assert.equal(s.says("position"), "No recorded points");
      assert.match(s.says("note"), /Each stream has its own clock/);
      assert.equal(s.drawn("timeline").length, 0);

      // Returning to stream 2 keeps the chosen moment; Home moves to earliest action start.
      s.send("ChoseScope", { scope: "s" });
      assert.equal(row("Review begins")?.attrs["aria-current"], "true");
      s.send("PressedEnd", { end: "first" });
      assert.equal(s.says("action"), earliest.title);
      assert.equal(s.says("phase"), "Start");
    },
    {
      value: read(value),
      children: [
        bookmark({ label: "Missing capture", target: image("absent") }),
        bookmark({ label: "Orphaned checkpoint", target: image(orphan.id) }),
        bookmark({ label: "Later", target: image(later.id) }),
        bookmark({ label: "Review begins", target: image(earlier.id) }),
      ],
    },
  );
});

test("a labeled recording is a region unless its author gave it a role", () =>
  mounted(
    '<lf-trace label="Checkout recording"></lf-trace>' +
      '<lf-trace label="Login recording" role="figure"></lf-trace>',
    async (container) => {
      const says = [...container.querySelectorAll("lf-trace")].map((trace) => [
        trace.getAttribute("role"),
        trace.getAttribute("aria-label"),
      ]);
      assert.deepEqual(says, [
        ["region", "Checkout recording"],
        ["figure", "Login recording"],
      ]);
    },
  ));

test("Story.explore: Trace playback, lag gating, zoom bounds, decode failures, and reveal trip invariants", () => {
  const evidenceCmd = { name: "ShowTraceEvidence" };
  const exploreProps = {
    id: "walk",
    value: read(recording),
    children: [
      bookmark({ target: phase("click", "before"), key: "open" }),
      bookmark({ target: phase("goto", "after"), key: "later" }),
    ],
    readonly: false,
  };
  const keptCmd = { name: TraceView.set(exploreProps, undefined).name };
  const lastTime = 1110; // goto after image timestamp 2110 - monotonic 1000
  const pausingTags = new Set([
    "Stepped",
    "SteppedEvent",
    "PressedEnd",
    "SeekedTimeline",
    "PressedWhole",
    "Paused",
    "InspectedImage",
    "FittedImage",
    "ZoomedImage",
    "PannedImage",
  ]);
  const explored = Story.explore(Trace, exploreProps, {
    shared: [[TraceCompareShare, { activeId: "walk", view: null, paired: null }]],
    messages: [
      { _tag: "MeasuredTimeline", width: 500 },
      { _tag: "MeasuredTimeline", width: 0 },
      { _tag: "MeasuredCanvas", canvas: { width: 200, height: 100 } },
      { _tag: "DecodedPicture", id: "i1", viewed: true },
      { _tag: "DecodedPicture", id: "i3", viewed: false },
      { _tag: "DecodedPicture", id: "i5", viewed: true },
      { _tag: "PressedPlay" },
      { _tag: "Ticked", delta: 300 },
      { _tag: "Ticked", delta: 2000 },
      { _tag: "Paused" },
      { _tag: "Stepped", delta: 1 },
      { _tag: "PressedEnd", end: "first" },
      { _tag: "PressedEnd", end: "last" },
      { _tag: "SeekedTimeline", time: 500 },
      { _tag: "ZoomedTimeline", factor: 2, anchor: null },
      { _tag: "ZoomedTimeline", factor: 0.5, anchor: null },
      { _tag: "PressedWhole" },
      { _tag: "ChosePace", pace: "review" },
      { _tag: "ZoomedImage", factor: null },
      { _tag: "FittedImage" },
      { _tag: "Revealed", id: image("i3"), trip: 1 },
      { _tag: "Revealed", id: image("missing"), trip: 2 },
      {
        _tag: "SyncedComparison",
        shared: {
          activeId: "other",
          view: { width: 0.5, x: 0.1, y: 0.1 },
          paired: { sourceId: "other", key: "later", seq: 1 },
        },
      },
    ],
    commands: [
      [Announce, { success: () => [Component.noop] }],
      [keptCmd, { success: () => [Component.noop] }],
      [evidenceCmd, { success: () => [Component.noop] }],
    ],
    transition: ({ before, message, after }) => {
      assert.ok(after.pairSeq >= before.pairSeq, "pairSeq is monotonic");
      if (pausingTags.has(message._tag)) {
        assert.equal(
          after.playing,
          false,
          `${message._tag} always leaves playback paused`,
        );
      }
      if (message._tag === "MeasuredTimeline" && message.width === 0) {
        assert.equal(after.playing, false, "hiding timeline pauses playback");
      }
      if (message._tag === "SyncedComparison" && message.shared.activeId !== "walk") {
        assert.equal(after.playing, false, "hiding trace in comparison pauses it");
      }
      // During playback, a failed picture decode is passed over without replacing `shown`.
      if (
        message._tag === "DecodedPicture" &&
        !message.viewed &&
        before.playing &&
        before.shown !== message.id
      ) {
        assert.equal(
          after.shown,
          before.shown,
          "failed decode during playback never overwrites the shown frame",
        );
      }
      // Pressing End while a reveal trip waits resolves the trip cleanly with at: null.
      if (message._tag === "PressedEnd" && before.trip !== null) {
        assert.equal(after.trip, null);
        assert.equal(after.answered?.id, before.trip.id);
      }
    },
    invariant: ({ model }) => {
      for (const place of Object.values(model.places)) {
        assert.ok(place.zoom >= 1, `zoom ${place.zoom} >= 1`);
        assert.ok(Number.isFinite(place.start), `start ${place.start} is finite`);
        assert.ok(
          place.time === null || (place.time >= 0 && place.time <= lastTime),
          `time ${place.time} stays within recording bounds`,
        );
      }
      if (model.answered !== null) {
        assert.ok(model.answered.at === null || typeof model.answered.at === "string");
      }
    },
    depth: 3,
    states: 15_000,
  });
  assert.ok(explored.states > 200, `explored ${explored.states} trace states`);
});
