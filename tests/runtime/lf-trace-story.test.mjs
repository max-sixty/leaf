/* The recording's update as stories (`Story`, effect/ui/testing): how a step, a moment
   and a zoom move the playhead and the timeline's window, how playback's clock runs and
   waits on the image on screen, and what the tab keeps; and, on an element, what a
   recording taken out and put back keeps. The image's pixels and the gestures are the
   browser suites' (tests/browser/test_render_playwright_trace.py, tests/journeys/). */
import assert from "node:assert/strict";
import test from "node:test";
import { InKeyScope } from "/runtime/dom/keyboard/key-location.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { Scene, Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Busy, Kept } from "/runtime/effect-widget.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled, mountTree } from "./mount-tree.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  Trace,
  TraceCompareMessage,
  TraceCompareShare,
} from "../../packages/playwright/widgets/lf-trace.js";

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
// A click captured at 1110, 1210 and 1310 ms and a navigation at 2010 and 2110 ms, on a
// clock that starts at 1000 ms.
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
const props = { id: "walk", value: read(recording), children: [], exhibit: false };

/** A story whose commands are answered with nothing as they run; `s.kept()` is what the
 *  tab was last told to keep, and `s.stands()` the capture and time the playhead is at.
 *  `tells` is the key a send tells the comparison.
 *  @param {(s: any) => void} steps @param {object} [given] */
const story = (steps, given = {}) =>
  Effect.gen(function* () {
    const s = /** @type {any} */ (yield* Story.make(Trace, { ...props, ...given }));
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

test("a step moves the playhead to the next capture, or back to the one it shows", () =>
  story((s) => {
    assert.equal(s.stands(), phase("click", "before"));
    s.send("Stepped", { delta: 1 });
    assert.equal(s.stands(), phase("click", "action"));
    s.send("SeekedTimeline", { time: 250 });
    assert.deepEqual(s.stands(), [phase("click", "action"), 250]);
    s.send("Stepped", { delta: -1 });
    assert.equal(s.stands(), phase("click", "action"));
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
    // Playing from the end starts over.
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
    // Actual size of a 100×50 image in a 200×100 canvas.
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
  story(opens, { kept: { view: kept } });
  story(
    (s) => {
      s.props({ value: read(recording) });
      opens(s);
      // Another archive starts over, but for its pace.
      s.props({ value: read({ ...recording, archive: { sha256: "b", format: 10 } }) });
      assert.deepEqual(
        [s.place().zoom, s.model.image, s.model.pace],
        [1, null, "review"],
      );
    },
    { kept: { view: kept }, value: undefined },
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
      // A pairing whose target hasn't come waits for it.
      s.told({ paired: { sourceId: "other", key: "later", seq: 1 } });
      assert.equal(s.stands(), phase("click", "before"));
      s.props({
        children: [
          bookmark({ target: phase("click", "before"), key: "open" }),
          bookmark({ target: phase("goto", "after"), key: "later" }),
        ],
      });
      assert.equal(s.stands(), phase("goto", "after"));
      // One the user chose since replaces it.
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
        // The earliest moment is where the recording opens, its target over its group.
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

test("the recording is busy until the image it waits for is on screen", () => {
  const scene = Scene.start(Trace, props);
  scene.shared(InKeyScope, false);
  scene.shared(ScopeBindings, {});
  scene.shared(AdvertisesKeys, true);
  assert.equal(Scene.children(scene.view, Busy).length, 1);
  scene.given((model) => ({ ...model, shown: "i1", viewed: true }));
  assert.deepEqual(Scene.children(scene.view, Busy), []);
});

/** Mounts `markup` over `source`'s recording while `steps` runs. Off a Leaf page no media
 *  resolves, so the recording holds no images; and happy-dom's form internals lack the
 *  validity the scope chooser's radios read.
 *  @param {string} markup @param {(container: HTMLElement, tree: any, parse: (markup: string) => any) => Promise<void>} steps */
async function mounted(markup, steps) {
  adoptRegistry({
    "lf-trace": {
      content: "members",
      inputs: {
        trace: { contract: "playwright-trace", source: "source", property: "value" },
      },
    },
    "lf-trace-bookmark": { content: "empty", owners: ["lf-trace"] },
    $modules: { "lf-trace": true },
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
    documentRuntime.registry.set(Kept.family({ id: "kept", name: "view" }), undefined);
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
      /** @type {HTMLSelectElement} */ (
        container.querySelector(".lf-trace-pace select")
      );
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
    // Away past a microtask, as a thread view that closes takes its message's widgets.
    tree.revise([]);
    await drawSettled();
    assert.equal(container.querySelector("lf-trace"), null);
    tree.revise(parse(markup));
    await drawSettled();
    assert.deepEqual(says(), left);
  });
});

test("a labelled recording is a region unless its author gave it a role", () =>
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
