/* The recording's update as stories (`Story`, effect/ui/testing): how a step, a
   moment and a zoom move the playhead and the timeline's window, how playback's clock
   runs while the Model plays and waits on the image on screen, and what the tab keeps;
   and, on an element, what a recording taken out and put back keeps. The image's pixels,
   the timeline's gestures and the acts on the drawn nodes are the browser suites'
   (tests/browser/test_render_playwright_trace.py, tests/journeys/). */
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
  keptOf,
} from "../../packages/playwright/widgets/lf-trace.js";

const sha = "a".repeat(64);
/** @param {string} id @param {number} timestamp @param {string} callId @param {string} phase */
const image = (id, timestamp, callId, phase) => ({
  id,
  pageId: "page",
  stream: "s",
  timestamp,
  kind: "checkpoint",
  url: `/media/${id}.png`,
  width: 100,
  height: 50,
  callId,
  phase,
});
/** @param {number} timestamp @param {string} imageId */
const checkpoint = (timestamp, imageId) => ({
  pageId: "page",
  timestamp,
  imageId,
  tree: null,
});
// A click whose checkpoints capture at 1110, 1210 and 1310 ms, and a navigation at
// 2010 and 2110 ms, on a clock that starts at 1000 ms.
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
  actions: [
    {
      id: "click",
      stream: "s",
      callId: "c1",
      pageId: "page",
      title: "Click Save",
      method: "click",
      input: {
        selector: "#save",
        key: null,
        point: { x: 10, y: 10 },
        viewport: { width: 100, height: 50 },
      },
      startTime: 1100,
      endTime: 1300,
      error: null,
      phases: {
        before: checkpoint(1100, "i1"),
        action: checkpoint(1200, "i2"),
        after: checkpoint(1300, "i3"),
      },
    },
    {
      id: "goto",
      stream: "s",
      callId: "c2",
      pageId: "page",
      title: "Open the report",
      method: "goto",
      input: null,
      startTime: 2000,
      endTime: 2100,
      error: null,
      phases: { before: checkpoint(2000, "i4"), after: checkpoint(2100, "i5") },
    },
  ],
  images: [
    image("i1", 1110, "c1", "before"),
    image("i2", 1210, "c1", "action"),
    image("i3", 1310, "c1", "after"),
    image("i4", 2010, "c2", "before"),
    image("i5", 2110, "c2", "after"),
  ],
};
const phase = (/** @type {string} */ action, /** @type {string} */ name) =>
  `trace-${sha}-phase-${action}-${name}`;

// A recording as the reading Leaf hands the trace.
const read = (/** @type {object} */ value) => ({ value, origin: null });
const props = {
  id: "walk",
  value: read(recording),
  bookmarks: [],
  exhibit: false,
};

/** @param {(s: any) => void} steps @param {object} [given] */
const story = (steps, given = {}) =>
  Effect.gen(function* () {
    steps(yield* Story.make(Trace, { ...props, ...given }));
  }).pipe(Effect.scoped, Effect.runSync);

/** How the story looks at the scope it shows. @param {any} model */
const here = (model) => model.views[model.scope ?? ""] ?? {};

/** What the tab keeps of the story's Model, or undefined where it keeps what it holds
 *  (lf-trace.ts, `keptOf`). @param {any} s */
const kept = (s) => /** @type {any} */ (keptOf(s.model));

// Answer each travel a moment's press ran (`TravelToTraceMoment`) with no move, and
// return the bookmarks they went to.
const settleTravels = (s) =>
  s.pending
    .filter(({ command }) => JSON.stringify(command).includes("TravelToTraceMoment"))
    .map(({ command }) => {
      s.resolve(command, Component.noop);
      return command.args.bookmark;
    });

/** Assert and resolve the pending `Kept.set` command matching `keptOf(s.model)`. @param {any} s */
const settleKept = (s) => {
  const cmd = Kept.set(
    {
      id: s.current.props.id ?? "walk",
      name: "view",
      scope: undefined,
    },
    keptOf(s.model),
  );
  s.expectExact(cmd).resolve(cmd, Component.noop);
};

test("a step moves the playhead to the next capture, and the tab keeps where it stands", () =>
  story((s) => {
    assert.equal(here(s.model).selected, phase("click", "before"));
    s.send({ _tag: "Stepped", delta: 1 });
    settleKept(s);
    assert.equal(here(s.model).selected, phase("click", "action"));
    const view = kept(s);
    assert.equal(here(view).selected, phase("click", "action"));
    assert.equal(view.archive, sha);
    // A playhead between captures steps back to the capture it shows first.
    s.send({ _tag: "SeekedTimeline", time: 250 });
    settleKept(s);
    assert.deepEqual(
      [here(s.model).selected, here(s.model).cursorTime],
      [phase("click", "action"), 250],
    );
    s.send({ _tag: "Stepped", delta: -1 });
    settleKept(s);
    assert.deepEqual(
      [here(s.model).selected, here(s.model).cursorTime],
      [phase("click", "action"), null],
    );
  }));

test("playback runs while the Model plays, waits on the image on screen, and ends at the last capture", () => {
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true });
    assert.deepEqual(s.subscriptions, []);
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    assert.equal(s.model.playing, true);
    assert.ok(s.subscriptions.includes("effect/ui/html/animationFrame"));
    // Playing, the tab keeps what it holds: playback in flight starts over.
    assert.equal(kept(s), undefined);
    s.send({ _tag: "Ticked", delta: 300 });
    assert.equal(kept(s), undefined);
    assert.equal(here(s.model).cursorTime, 410);
    assert.equal(here(s.model).selected, phase("click", "after"));
    // The image on screen trails the clock by more than MAX_LAG until the next frame
    // decodes, so the clock waits for it.
    s.send({ _tag: "Ticked", delta: 300 });
    assert.equal(here(s.model).cursorTime, 410);
    assert.ok(
      s.subscriptions.some((/** @type {string} */ key) => /^picture:.*i3$/.test(key)),
    );
    s.send({ _tag: "CommittedPicture", id: "i3", viewed: true });
    assert.equal(s.model.shown, "i3");
    s.send({ _tag: "Ticked", delta: 2000 });
    settleKept(s);
    assert.equal(here(s.model).cursorTime, 1110);
    assert.equal(here(s.model).selected, phase("goto", "after"));
    assert.equal(s.model.playing, false);
    assert.equal(here(kept(s)).cursorTime, 1110);
  });

  // In Scene, Busy holds until `CommittedPicture` clears the pending image.
  const withUrls = {
    ...recording,
    images: recording.images.map((entry) => ({
      ...entry,
      url: `https://example.com${entry.url}`,
    })),
  };
  const scene = Scene.start(Trace, { ...props, value: read(withUrls) });
  scene.shared(InKeyScope, false);
  scene.shared(ScopeBindings, {});
  scene.shared(AdvertisesKeys, true);
  assert.equal(Scene.children(scene.view, Busy).length, 1);
  scene.given((model) => ({ ...model, shown: "i1", viewed: true }));
  assert.deepEqual(Scene.children(scene.view, Busy), []);
});

test("a frame that fails to decode takes no capture's place during playback, and commits as unavailable at rest", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true });
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "Ticked", delta: 300 });
    s.send({ _tag: "CommittedPicture", id: "i3", viewed: false });
    assert.equal(s.model.shown, "i1");
    assert.equal(s.model.viewed, true);
    assert.equal(s.model.failed, "i3");
    s.send({ _tag: "Ticked", delta: 300 });
    assert.equal(here(s.model).cursorTime, 710);
    // At rest, a failed decode commits as unavailable so the error status shows.
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    settleKept(s);
    s.send({ _tag: "CommittedPicture", id: "i3", viewed: false });
    assert.equal(s.model.shown, "i3");
    assert.equal(s.model.viewed, false);
  }));

test("image zoom, pan, actual size, fit, and direct inspection derive from the measured canvas", () =>
  story((s) => {
    s.send({ _tag: "MeasuredCanvas", canvas: { width: 200, height: 100 } });
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true });
    assert.equal(here(s.model).image, null);
    // Actual size on a 100x50 image inside a 200x100 canvas is width fraction 0.5, centered.
    s.send({ _tag: "PressedScale", scale: "actual" });
    s.pending
      .filter(({ command }) => !JSON.stringify(command).includes("Kept"))
      .forEach(({ command }) => s.resolve(command, Component.noop));
    settleKept(s);
    assert.deepEqual(here(s.model).image, { width: 0.5, x: 0.25, y: 0.125 });
    // Panning moves x and y in canvas-width fractions.
    s.send({ _tag: "PannedImage", x: 20, y: -10 });
    settleKept(s);
    assert.deepEqual(here(s.model).image, { width: 0.5, x: 0.35, y: 0.075 });
    // Direct pointer inspection stores the view directly and pauses playback.
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "InspectedPicture", view: { width: 1.5, x: -0.2, y: -0.1 } });
    settleKept(s);
    assert.equal(s.model.playing, false);
    assert.deepEqual(here(s.model).image, { width: 1.5, x: -0.2, y: -0.1 });
    // Fit clears the inspected view back to null.
    s.send({ _tag: "PressedScale", scale: "fit" });
    s.pending
      .filter(({ command }) => !JSON.stringify(command).includes("Kept"))
      .forEach(({ command }) => s.resolve(command, Component.noop));
    settleKept(s);
    assert.equal(here(s.model).image, null);
  }));

test("pausing keeps where playback stood for the tab", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true });
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "Ticked", delta: 50 });
    assert.equal(kept(s), undefined);
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    settleKept(s);
    assert.equal(here(kept(s)).cursorTime, 160);
  }));

test("a press on Play carries what it saw as the pointer went down across a clock change", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true });
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "PressedPlay", pointerId: 3 });
    // Playback ends before the click that ends the press.
    s.send({ _tag: "Ticked", delta: 5000 });
    settleKept(s);
    s.send({ _tag: "ClickedPlay", pointerId: 3, pointer: true }).expectNone();
    assert.equal(s.model.playing, false);
  }));

test("a moment from the list settles on its capture, names its key, and brings it into view", () =>
  story(
    (s) => {
      s.shared(TraceCompareShare, {
        activeId: "walk",
        paired: null,
        inspection: null,
      });
      assert.equal(here(s.model).selected, phase("goto", "after"));
      s.send({ _tag: "Stepped", delta: -4 });
      settleKept(s);
      s.send({ _tag: "PressedMoment", index: 0 });
      s.sent(
        TraceCompareShare,
        TraceCompareMessage.ChoseMoment({ id: "walk", key: "done" }),
      );
      // The press travels to the moment once its capture stands.
      assert.deepEqual(settleTravels(s), [0]);
      settleKept(s);
      assert.equal(here(s.model).selected, phase("goto", "after"));
      assert.equal(s.model.chosenBookmark, 0);
      // A second visit travels again.
      s.send({ _tag: "PressedMoment", index: 0 });
      s.sent(
        TraceCompareShare,
        TraceCompareMessage.ChoseMoment({ id: "walk", key: "done" }),
      );
      assert.deepEqual(settleTravels(s), [0]);
      settleKept(s);
    },
    {
      bookmarks: [
        { index: 0, target: phase("goto", "after"), label: "Report open", key: "done" },
      ],
    },
  ));

test("the timeline zooms within its measured box, and a fit shows the whole recording", () =>
  story((s) => {
    s.send({ _tag: "MeasuredTimeline", width: 500, font: "600 12px sans-serif" });
    settleKept(s);
    s.send({ _tag: "PressedZoom", kind: "in" });
    settleKept(s);
    assert.equal(here(s.model).zoom, 2);
    s.send({ _tag: "PressedZoom", kind: "fit" });
    settleKept(s);
    assert.deepEqual([here(s.model).zoom, here(s.model).start], [1, 0]);
  }));

const saved = {
  archive: sha,
  scope: "s",
  chosenBookmark: null,
  views: {
    s: {
      selected: phase("goto", "before"),
      cursorTime: null,
      image: null,
      zoom: 2,
      start: 100,
    },
  },
  pace: "review",
};

// The same view, zoomed to twice the fit.
const zoomed = {
  ...saved,
  views: { s: { ...saved.views.s, image: { width: 2, x: 0, y: 0 } } },
};

test("a view the tab kept for this recording is where it opens", () =>
  story(
    (s) => {
      assert.equal(here(s.model).selected, phase("goto", "before"));
      assert.equal(s.model.pace, "review");
      assert.equal(here(s.model).zoom, 2);
    },
    { kept: { view: saved } },
  ));

test("a view the tab kept waits for its recording to arrive", () =>
  story(
    (s) => {
      s.send({ _tag: "ChosePace", pace: "review" }).expectNone();
      s.props((given) => ({ ...given, value: read(recording) }));
      assert.equal(here(s.model).selected, phase("goto", "before"));
    },
    { kept: { view: saved }, value: undefined },
  ));

test("a paired moment lands once a later delivery of the archive holds its target", () =>
  story(
    (s) => {
      const before = here(s.model).selected;
      s.send({
        _tag: "SyncedComparison",
        shared: {
          activeId: "walk",
          paired: { sourceId: "other", key: "later", seq: 1 },
          inspection: null,
        },
      }).expectNone();
      assert.equal(here(s.model).selected, before);
      s.props((given) => ({
        ...given,
        value: read({ ...recording }),
        bookmarks: [
          {
            index: 0,
            target: phase("goto", "after"),
            label: "Report open",
            key: "later",
          },
        ],
      }));
      settleKept(s);
      assert.equal(here(s.model).selected, phase("goto", "after"));
      assert.equal(s.model.pairing, null);
      assert.equal(s.model.compared, "later");
    },
    {
      bookmarks: [
        {
          index: 0,
          target: `trace-${sha}-phase-absent-after`,
          label: "Later",
          key: "x",
        },
      ],
    },
  ));

// A second page whose call left checkpoints but no image.
const twoPages = {
  ...recording,
  pages: [...recording.pages, { id: "blank", stream: "s", pageId: "q" }],
  actions: [
    ...recording.actions,
    {
      id: "type",
      stream: "s",
      callId: "c3",
      pageId: "blank",
      title: "Type a name",
      method: "fill",
      input: null,
      startTime: 2200,
      endTime: 2300,
      error: null,
      phases: {
        before: { pageId: "blank", timestamp: 2200, imageId: null, tree: null },
        after: { pageId: "blank", timestamp: 2300, imageId: null, tree: null },
      },
    },
  ],
};

test("a page with no image shows none, so no capture stands for it", () =>
  story(
    (s) => {
      s.send({ _tag: "ChoseScope", scope: "page" });
      settleKept(s);
      s.send({ _tag: "CommittedPicture", id: "i1", viewed: true });
      assert.equal(s.model.shown, "i1");
      s.send({ _tag: "ChoseScope", scope: "blank" });
      settleKept(s);
      assert.equal(here(s.model).selected, phase("type", "before"));
      assert.deepEqual([s.model.shown, s.model.viewed], [null, false]);
    },
    { value: read(twoPages) },
  ));

// Gives happy-dom's form internals the validity the scope chooser's radios read, and
// says how to take it back.
const formInternals = () => {
  const attach = HTMLElement.prototype.attachInternals;
  HTMLElement.prototype.attachInternals = function () {
    const internals = attach.call(this);
    return Object.assign(internals, {
      setValidity: () => {},
      setFormValue: () => {},
      checkValidity: () => true,
      reportValidity: () => true,
      validity: { valid: true },
      validationMessage: "",
      willValidate: false,
    });
  };
  return () => {
    HTMLElement.prototype.attachInternals = attach;
  };
};

test("a recording taken out and put back in a later task keeps how the user looked at it", async () => {
  adoptRegistry({
    "lf-trace": {
      content: "members",
      inputs: {
        trace: {
          contract: "playwright-trace",
          source: "source",
          property: "value",
        },
      },
    },
    "lf-trace-bookmark": {
      content: "empty",
      owners: ["lf-trace"],
    },
    $modules: { "lf-trace": true },
  });

  const restore = formInternals();
  const sourceId = `kept-trace-src-${Math.random().toString(36).slice(2)}`;
  const traceId = `kept-trace-${Math.random().toString(36).slice(2)}`;
  // Off a Leaf page no media resolves, so this recording keeps no images.
  const withoutImages = {
    ...recording,
    images: [],
    actions: recording.actions.map((action) => ({
      ...action,
      phases: Object.fromEntries(
        Object.entries(action.phases).map(([name, at]) => [
          name,
          { ...at, imageId: null },
        ]),
      ),
    })),
  };
  acceptData(
    {
      version: "1",
      sources: {
        [sourceId]: {
          contract: "playwright-trace",
          revision: 1,
          value: withoutImages,
        },
      },
    },
    1,
  );
  await notifyDataSubscribers();

  const traceMarkup =
    `<lf-trace id="${traceId}" source="${sourceId}">` +
    `<lf-trace-bookmark label="Saved" target="${phase("click", "after")}" key="saved"></lf-trace-bookmark>` +
    `<lf-trace-bookmark label="Report open" target="${phase("goto", "after")}" key="open"></lf-trace-bookmark>` +
    `</lf-trace>`;
  const parse = (markup) => {
    const tpl = document.createElement("template");
    tpl.innerHTML = markup;
    return walkSource(tpl.content);
  };

  const container = document.createElement("div");
  document.body.append(container);
  const tree = mountTree(container, parse(traceMarkup));
  const el = () => /** @type {HTMLElement} */ (container.querySelector("lf-trace"));
  const position = () => el().querySelector(".lf-trace-position")?.textContent;
  const pace = () =>
    /** @type {HTMLSelectElement} */ (el().querySelector(".lf-trace-pace select"));
  try {
    await drawSettled();
    assert.equal(position(), "0.300 s");
    const moments = el().querySelectorAll(".lf-trace-bookmark");
    /** @type {HTMLButtonElement} */ (moments[1]).click();
    pace().value = "review";
    pace().dispatchEvent(new Event("change", { bubbles: true }));
    await drawSettled();
    assert.equal(position(), "1.100 s");
    // Away past a microtask, the root closes, as a thread view that closes takes its
    // message's widgets out until it opens again.
    tree.revise([]);
    await drawSettled();
    assert.equal(container.querySelector("lf-trace"), null);
    tree.revise(parse(traceMarkup));
    await drawSettled();
    assert.equal(position(), "1.100 s");
    assert.equal(pace().value, "review");
    assert.equal(
      el()
        .querySelector('.lf-trace-bookmark[aria-current="true"]')
        ?.getAttribute("aria-label"),
      "Moment 2 · Report open · 1.100 s",
    );
  } finally {
    tree.close();
    container.remove();
    documentRuntime.registry.set(Kept.family({ id: traceId, name: "view" }), undefined);
    restore();
  }
});

test("a moment the user chooses replaces a pairing still waiting for its target", () =>
  story(
    (s) => {
      s.shared(TraceCompareShare, {
        activeId: "walk",
        paired: null,
        inspection: null,
      });
      s.shared(TraceCompareShare, {
        activeId: "walk",
        paired: { sourceId: "other", key: "earlier", seq: 1 },
        inspection: null,
      }).expectNone();
      s.send({ _tag: "PressedMoment", index: 0 });
      s.sent(
        TraceCompareShare,
        TraceCompareMessage.ChoseMoment({ id: "walk", key: "chosen" }),
      );
      settleTravels(s);
      settleKept(s);
      s.props((given) => ({
        ...given,
        value: read({ ...recording }),
        bookmarks: [
          ...given.bookmarks,
          {
            index: 1,
            target: phase("goto", "after"),
            label: "Earlier",
            key: "earlier",
          },
        ],
      }));
      assert.deepEqual(
        [here(s.model).selected, s.model.compared],
        [phase("click", "after"), "chosen"],
      );
    },
    {
      bookmarks: [
        { index: 0, target: phase("click", "after"), label: "Chosen", key: "chosen" },
      ],
    },
  ));

test("a fit asked for before the recording arrives replaces the view the tab kept", () =>
  story(
    (s) => {
      s.send({
        _tag: "SyncedComparison",
        shared: {
          activeId: "walk",
          paired: null,
          inspection: { targetId: "walk", view: null, seq: 1 },
        },
      }).expectNone();
      s.props((given) => ({ ...given, value: read(recording) }));
      settleKept(s);
      assert.equal(here(s.model).image, null);
    },
    { value: undefined, kept: { view: zoomed } },
  ));

test("a member asked to fit before its recording arrives reports the fit", () =>
  story(
    (s) => {
      s.shared(TraceCompareShare, {
        activeId: "fit-trace",
        paired: null,
        inspection: null,
      });
      assert.deepEqual(s.current.reports.compare, {
        id: "fit-trace",
        inspectionView: { width: 2, x: 0, y: 0 },
      });
      // A comparison sends a fit (`view: null`) before the recording arrives.
      s.shared(TraceCompareShare, {
        activeId: "fit-trace",
        paired: null,
        inspection: { targetId: "fit-trace", view: null, seq: 1 },
      });
      assert.deepEqual(s.current.reports.compare, {
        id: "fit-trace",
        inspectionView: null,
      });
    },
    { id: "fit-trace", value: undefined, kept: { view: zoomed } },
  ));

test("group bookmarks resolve to the last successful action's phase, explicit target overrides, idOf avoids duplicate sha prefix, and missing viewerUrl hides the link", async () => {
  const prefixedRecording = {
    archive: { sha256: sha, format: 10 },
    streams: [
      {
        id: `trace-${sha}-stream-s1`,
        origin: "library",
        playwrightVersion: null,
        wallTime: null,
        monotonicTime: 1000,
      },
    ],
    pages: [
      {
        id: `trace-${sha}-stream-s1-page-p1`,
        stream: `trace-${sha}-stream-s1`,
        pageId: "p1",
      },
    ],
    actions: [
      {
        id: `trace-${sha}-stream-s1-call-g1`,
        stream: `trace-${sha}-stream-s1`,
        callId: "g1",
        pageId: `trace-${sha}-stream-s1-page-p1`,
        title: "enter-ask",
        groups: ["enter-ask"],
        method: "tracingGroup",
        input: null,
        startTime: 1050,
        endTime: 1400,
        error: null,
        phases: {},
      },
      {
        id: `trace-${sha}-stream-s1-call-c1`,
        stream: `trace-${sha}-stream-s1`,
        callId: "c1",
        pageId: `trace-${sha}-stream-s1-page-p1`,
        title: "enter-ask · Click",
        groups: ["enter-ask"],
        method: "click",
        input: null,
        startTime: 1100,
        endTime: 1300,
        error: null,
        phases: {
          before: {
            pageId: `trace-${sha}-stream-s1-page-p1`,
            timestamp: 1100,
            imageId: `trace-${sha}-stream-s1-image-1`,
            tree: null,
          },
          action: {
            pageId: `trace-${sha}-stream-s1-page-p1`,
            timestamp: 1200,
            imageId: `trace-${sha}-stream-s1-image-2`,
            tree: null,
          },
          after: {
            pageId: `trace-${sha}-stream-s1-page-p1`,
            timestamp: 1300,
            imageId: `trace-${sha}-stream-s1-image-3`,
            tree: null,
          },
        },
      },
      {
        id: `trace-${sha}-stream-s1-call-c2`,
        stream: `trace-${sha}-stream-s1`,
        callId: "c2",
        pageId: `trace-${sha}-stream-s1-page-p1`,
        title: "enter-ask · Failed check",
        groups: ["enter-ask"],
        method: "expect",
        input: null,
        startTime: 1310,
        endTime: 1350,
        error: "timeout",
        phases: {
          after: {
            pageId: `trace-${sha}-stream-s1-page-p1`,
            timestamp: 1350,
            imageId: null,
            tree: null,
          },
        },
      },
    ],
    images: [
      {
        id: `trace-${sha}-stream-s1-image-1`,
        pageId: `trace-${sha}-stream-s1-page-p1`,
        stream: `trace-${sha}-stream-s1`,
        timestamp: 1110,
        kind: "checkpoint",
        url: "/media/i1.png",
        width: 100,
        height: 50,
        callId: "c1",
        phase: "before",
      },
      {
        id: `trace-${sha}-stream-s1-image-2`,
        pageId: `trace-${sha}-stream-s1-page-p1`,
        stream: `trace-${sha}-stream-s1`,
        timestamp: 1210,
        kind: "checkpoint",
        url: "/media/i2.png",
        width: 100,
        height: 50,
        callId: "c1",
        phase: "action",
      },
      {
        id: `trace-${sha}-stream-s1-image-3`,
        pageId: `trace-${sha}-stream-s1-page-p1`,
        stream: `trace-${sha}-stream-s1`,
        timestamp: 1310,
        kind: "checkpoint",
        url: "/media/i3.png",
        width: 100,
        height: 50,
        callId: "c1",
        phase: "after",
      },
    ],
  };

  // Explicit target without duplicate sha prefix, plus group defaults and explicit phase.
  const explicitBefore = `trace-${sha}-phase-stream-s1-call-c1-before`;
  story(
    (s) => {
      // Opens at earliest moment: explicit target override (`before` at 1110ms) beats group (`after` at 1310ms).
      assert.equal(here(s.model).selected, explicitBefore);
      assert.ok(!here(s.model).selected.includes(`phase-trace-${sha}-`));
      // Pairing by defaulted key `enter-ask` jumps to the group's last successful action's `after` phase.
      s.send({
        _tag: "SyncedComparison",
        shared: {
          activeId: "walk",
          paired: { sourceId: "other", key: "enter-ask", seq: 1 },
          inspection: null,
        },
      });
      settleKept(s);
      assert.equal(
        here(s.model).selected,
        `trace-${sha}-phase-stream-s1-call-c1-after`,
      );
      // Explicit `phase="action"` resolves to the action checkpoint.
      s.send({
        _tag: "SyncedComparison",
        shared: {
          activeId: "walk",
          paired: { sourceId: "other", key: "click-action", seq: 2 },
          inspection: null,
        },
      });
      settleKept(s);
      assert.equal(
        here(s.model).selected,
        `trace-${sha}-phase-stream-s1-call-c1-action`,
      );
    },
    {
      value: read(prefixedRecording),
      bookmarks: [
        {
          index: 0,
          target: null,
          group: "enter-ask",
          phase: null,
          label: "Ask entered",
          key: "enter-ask",
        },
        {
          index: 1,
          target: explicitBefore,
          group: "enter-ask",
          phase: null,
          label: "Explicit wins",
          key: "explicit",
        },
        {
          index: 2,
          target: null,
          group: "enter-ask",
          phase: "action",
          label: "Click dispatched",
          key: "click-action",
        },
      ],
    },
  );

  // Single-tree element check: absent viewerUrl hides `.lf-trace-viewer`, group bookmark defaults `key` to `group`.
  // Off a Leaf page no media resolves, so clear images for the element draw.
  const noImagesRecording = {
    ...prefixedRecording,
    images: [],
    actions: prefixedRecording.actions.map((action) => ({
      ...action,
      phases: Object.fromEntries(
        Object.entries(action.phases).map(([name, at]) => [
          name,
          { ...at, imageId: null },
        ]),
      ),
    })),
  };
  adoptRegistry({
    "lf-trace": {
      content: "members",
      inputs: {
        trace: {
          contract: "playwright-trace",
          source: "source",
          property: "value",
        },
      },
    },
    "lf-trace-bookmark": {
      content: "empty",
      owners: ["lf-trace"],
    },
    $modules: { "lf-trace": true },
  });
  const sourceId = `group-bookmark-src-${Math.random().toString(36).slice(2)}`;
  const traceId = `group-bookmark-trace-${Math.random().toString(36).slice(2)}`;
  acceptData(
    {
      version: "group-1",
      sources: {
        [sourceId]: {
          contract: "playwright-trace",
          revision: 1,
          value: noImagesRecording,
        },
      },
    },
    2,
  );
  await notifyDataSubscribers();

  const restore = formInternals();
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-trace id="${traceId}" label="Checkout recording" source="${sourceId}"><lf-trace-bookmark label="Ask entered" group="enter-ask"></lf-trace-bookmark></lf-trace>`;
  const tree = mountTree(container, walkSource(tpl.content));
  try {
    await drawSettled();
    const el = /** @type {HTMLElement} */ (container.querySelector("lf-trace"));
    assert.equal(el.getAttribute("role"), "region");
    assert.equal(el.getAttribute("aria-label"), "Checkout recording");
    const viewer = el.querySelector(".lf-trace-viewer");
    assert.ok(viewer?.hasAttribute("hidden"));
    const momentButton = el.querySelector(".lf-trace-bookmark");
    assert.ok(momentButton && !momentButton.hasAttribute("disabled"));
    assert.equal(momentButton.getAttribute("aria-current"), "true");
    // Providing viewerUrl shows the link again.
    acceptData(
      {
        version: "group-2",
        sources: {
          [sourceId]: {
            contract: "playwright-trace",
            revision: 2,
            value: { ...noImagesRecording, viewerUrl: "https://trace.example/" },
          },
        },
      },
      3,
    );
    await notifyDataSubscribers();
    await drawSettled();
    assert.equal(el.querySelector(".lf-trace-viewer")?.hasAttribute("hidden"), false);
    assert.equal(
      el.querySelector(".lf-trace-viewer")?.getAttribute("href"),
      "https://trace.example/",
    );
  } finally {
    tree.close();
    container.remove();
    documentRuntime.registry.set(Kept.family({ id: traceId, name: "view" }), undefined);
    restore();
  }
});

test("reveal trips settle from the Model for phases immediately and for images on commit or move", () =>
  story((s) => {
    const phaseKey = phase("goto", "after");
    s.send({ _tag: "Revealed", id: phaseKey, trip: 1 });
    settleKept(s);
    assert.deepEqual(s.model.answered, { id: 1, at: phaseKey });
    assert.equal(s.model.trip, null);

    const imageKey = `trace-${sha}-image-i2`;
    s.send({ _tag: "Revealed", id: imageKey, trip: 2 });
    settleKept(s);
    assert.deepEqual(s.model.answered, { id: 1, at: phaseKey });
    assert.equal(s.model.trip?.id, 2);
    s.send({ _tag: "CommittedPicture", id: "i2", viewed: true });
    assert.deepEqual(s.model.answered, { id: 2, at: imageKey });
    assert.equal(s.model.trip, null);

    const nextImageKey = `trace-${sha}-image-i4`;
    s.send({ _tag: "Revealed", id: nextImageKey, trip: 3 });
    settleKept(s);
    assert.equal(s.model.trip?.id, 3);
    s.send({ _tag: "PressedFirst" });
    settleKept(s);
    assert.deepEqual(s.model.answered, { id: 3, at: null });
    assert.equal(s.model.trip, null);
  }));

test("a hidden timeline clears visibility and pauses playback", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true });
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    assert.equal(s.model.playing, true);
    s.send({ _tag: "MeasuredTimeline", width: 0, font: "" });
    settleKept(s);
    assert.deepEqual([s.model.playing, s.model.visible], [false, false]);
    s.send({ _tag: "MeasuredTimeline", width: 500, font: "600 12px sans-serif" });
    settleKept(s);
    assert.equal(s.model.visible, true);
  }));

test("a labelled recording is a region unless its author gave it a role", async () => {
  adoptRegistry({
    "lf-trace": {
      content: "members",
      inputs: {
        trace: { contract: "playwright-trace", source: "source", property: "value" },
      },
    },
    $modules: { "lf-trace": true },
  });
  const restore = formInternals();
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML =
    '<lf-trace label="Checkout recording"></lf-trace>' +
    '<lf-trace label="Login recording" role="figure"></lf-trace>';
  const tree = mountTree(container, walkSource(tpl.content));
  try {
    await drawSettled();
    const [labelled, authored] = container.querySelectorAll("lf-trace");
    assert.equal(labelled?.getAttribute("role"), "region");
    assert.equal(authored?.getAttribute("role"), "figure");
    assert.equal(authored?.getAttribute("aria-label"), "Login recording");
  } finally {
    tree.close();
    container.remove();
    restore();
  }
});
