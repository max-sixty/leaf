/* The recording's update as stories (`Story`, @effect/ui/testing): how a step, a
   moment and a zoom move the playhead and the timeline's window, how playback's clock
   runs while the Model plays and waits on the image on screen, and what the tab keeps;
   and, on an element, what a recording taken out and put back keeps. Viewer's pixels,
   the timeline's gestures and the acts on the drawn nodes are the browser suites'
   (tests/browser/test_render_playwright_trace.py, tests/journeys/). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect, Equal } from "/vendor/effect-ui.js";
import { KeepInTab } from "/runtime/widget-services.js";
import { leafServices } from "/runtime/host/leaf-services.js";
import { Trace } from "../../packages/playwright/widgets/lf-trace.js";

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

const host = Equal.byReferenceUnsafe(document.createElement("lf-trace"));
const props = {
  host,
  id: "walk",
  value: recording,
  bookmarks: [],
  quoted: false,
  saved: null,
};

/** @param {(s: any) => void} steps @param {object} [given] */
const story = (steps, given = {}) =>
  Effect.gen(function* () {
    steps(yield* Story.make(Trace, { ...props, ...given }));
  }).pipe(Effect.scoped, Effect.runSync);

/** How the story looks at the scope it shows. @param {any} model */
const here = (model) => model.views[model.scope ?? ""] ?? {};

/** What the story's last message kept in the tab, settled. @param {any} s */
const kept = (s) => {
  const keeps = s.pending.filter(
    (/** @type {any} */ { command }) => command.name === "leaf/KeepInTab",
  );
  keeps.forEach(() => s.resolve(KeepInTab, Component.noop));
  return keeps.map((/** @type {any} */ { command }) => JSON.parse(command.args.value));
};

test("a step moves the playhead to the next capture, and the tab keeps where it stands", () =>
  story((s) => {
    assert.equal(here(s.model).selected, phase("click", "before"));
    s.send({ _tag: "Stepped", delta: 1 });
    assert.equal(here(s.model).selected, phase("click", "action"));
    const [view] = kept(s);
    assert.equal(here(view).selected, phase("click", "action"));
    assert.equal(view.archive, sha);
    // A playhead between captures steps back to the capture it shows first.
    s.send({ _tag: "SeekedTimeline", time: 250 });
    assert.deepEqual(
      [here(s.model).selected, here(s.model).cursorTime],
      [phase("click", "action"), 250],
    );
    kept(s);
    s.send({ _tag: "Stepped", delta: -1 });
    assert.deepEqual(
      [here(s.model).selected, here(s.model).cursorTime],
      [phase("click", "action"), null],
    );
    kept(s);
  }));

test("playback runs while the Model plays, waits on the image on screen, and ends at the last capture", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
    kept(s);
    assert.deepEqual(s.subscriptions, []);
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    assert.equal(s.model.playing, true);
    assert.ok(s.subscriptions.includes("@effect/ui/html/animationFrame"));
    // Playing, the tab keeps nothing: playback in flight starts over.
    assert.deepEqual(kept(s), []);
    s.send({ _tag: "Ticked", delta: 300 });
    assert.equal(here(s.model).cursorTime, 410);
    assert.equal(here(s.model).selected, phase("click", "after"));
    // The image on screen trails the clock by more than MAX_LAG until the next frame
    // decodes, so the clock waits for it.
    s.send({ _tag: "Ticked", delta: 300 });
    assert.equal(here(s.model).cursorTime, 410);
    assert.ok(
      s.subscriptions.some((/** @type {string} */ key) => /^frame:.*i3$/.test(key)),
    );
    s.send({ _tag: "DecodedFrame", id: "i3", decoded: true });
    assert.equal(s.model.frame, "i3");
    s.send({ _tag: "Ticked", delta: 2000 });
    assert.equal(here(s.model).cursorTime, 1110);
    assert.equal(here(s.model).selected, phase("goto", "after"));
    assert.equal(s.model.playing, false);
    assert.deepEqual(s.subscriptions, []);
    // Where playback stopped is the user's place, which the tab keeps.
    assert.equal(here(kept(s)[0]).cursorTime, 1110);
  }));

test("a frame that fails to decode takes no capture's place, and playback moves past it", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
    kept(s);
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "Ticked", delta: 300 });
    s.send({ _tag: "DecodedFrame", id: "i3", decoded: false });
    assert.equal(s.model.frame, null);
    s.send({ _tag: "Ticked", delta: 300 });
    assert.equal(here(s.model).cursorTime, 710);
  }));

test("pausing keeps where playback stood for the tab", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
    kept(s);
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "Ticked", delta: 50 });
    assert.deepEqual(kept(s), []);
    s.send({ _tag: "Paused" });
    assert.equal(here(kept(s)[0]).cursorTime, 160);
  }));

test("a press on Play carries what it saw as the pointer went down across a clock change", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
    kept(s);
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "PressedPlay", pointerId: 3 });
    // Playback ends before the click that ends the press.
    s.send({ _tag: "Paused" });
    kept(s);
    s.send({ _tag: "ClickedPlay", pointerId: 3, pointer: true });
    assert.equal(s.model.playing, false);
  }));

test("a moment from the list settles on its capture, names its key, and brings it into view", () =>
  story(
    (s) => {
      assert.equal(here(s.model).selected, phase("goto", "after"));
      s.send({ _tag: "Stepped", delta: -4 });
      kept(s);
      s.send({ _tag: "PressedMoment", index: 0 });
      assert.equal(here(s.model).selected, phase("goto", "after"));
      assert.equal(s.model.chosenBookmark, 0);
      assert.deepEqual(s.model.travel, { bookmark: 0, visit: 1 });
      s.emitted({ _tag: "lf-trace-moment", key: "done" });
      kept(s);
      // A second visit before the first lands replaces it.
      s.send({ _tag: "PressedMoment", index: 0 });
      assert.deepEqual(s.model.travel, { bookmark: 0, visit: 2 });
      s.emitted({ _tag: "lf-trace-moment", key: "done" });
      kept(s);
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
    kept(s);
    s.send({ _tag: "PressedZoom", kind: "in" });
    assert.equal(here(s.model).zoom, 2);
    kept(s);
    s.send({ _tag: "PressedZoom", kind: "fit" });
    assert.deepEqual([here(s.model).zoom, here(s.model).start], [1, 0]);
    kept(s);
  }));

const saved = JSON.stringify({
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
});

// The same view, zoomed to twice the fit.
const zoomed = JSON.stringify({
  ...JSON.parse(saved),
  views: { s: { ...JSON.parse(saved).views.s, image: { width: 2, x: 0, y: 0 } } },
});

test("a view the tab kept for this recording is where it opens", () =>
  story(
    (s) => {
      assert.equal(here(s.model).selected, phase("goto", "before"));
      assert.equal(s.model.pace, "review");
      assert.equal(here(s.model).zoom, 2);
    },
    { saved },
  ));

test("a view the tab kept waits for its recording to arrive", () =>
  story(
    (s) => {
      s.send({ _tag: "ChosePace", pace: "review" });
      kept(s);
      s.props((given) => ({ ...given, value: recording }));
      s.send({ _tag: "Stepped", delta: 0 });
      kept(s);
      assert.equal(here(s.model).selected, phase("goto", "before"));
    },
    { saved, value: undefined },
  ));

test("a paired moment lands once a later delivery of the archive holds its target", () =>
  story(
    (s) => {
      const before = here(s.model).selected;
      s.send({ _tag: "Paired", key: "later" });
      kept(s);
      assert.equal(here(s.model).selected, before);
      s.props((given) => ({
        ...given,
        value: { ...recording },
        bookmarks: [
          {
            index: 0,
            target: phase("goto", "after"),
            label: "Report open",
            key: "later",
          },
        ],
      }));
      s.send({ _tag: "Stepped", delta: 0 });
      kept(s);
      assert.equal(here(s.model).selected, phase("goto", "after"));
      assert.equal(s.model.pairing, null);
      s.send({ _tag: "Paired", key: null });
      kept(s);
      assert.equal(s.model.compared, null);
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
      kept(s);
      s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
      kept(s);
      assert.equal(s.model.shown, "i1");
      s.send({ _tag: "ChoseScope", scope: "blank" });
      kept(s);
      assert.equal(here(s.model).selected, phase("type", "before"));
      assert.deepEqual([s.model.shown, s.model.viewed], [null, false]);
    },
    { value: twoPages },
  ));

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
/** Keep `value` as the trace `element`'s view for the tab, as its `KeepInTab` does.
 *  @param {Element} element @param {string | null} value */
const keep = (element, value) =>
  Effect.runSync(
    KeepInTab.make({ name: "view", value }).effect.pipe(leafServices(element)),
  );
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
  const restore = formInternals();
  const el = /** @type {HTMLElement & {value: unknown, pairedMoment: unknown}} */ (
    document.createElement("lf-trace")
  );
  el.id = "kept-trace";
  for (const [label, target, key] of [
    ["Saved", phase("click", "after"), "saved"],
    ["Report open", phase("goto", "after"), "open"],
  ]) {
    const bookmark = document.createElement("lf-trace-bookmark");
    bookmark.setAttribute("label", label);
    bookmark.setAttribute("target", target);
    bookmark.setAttribute("key", key);
    el.append(bookmark);
  }
  // Off a Leaf page no media resolves, so this recording keeps no images.
  el.value = {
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
  const position = () => el.querySelector(".lf-trace-position")?.textContent;
  const pace = () =>
    /** @type {HTMLSelectElement} */ (el.querySelector(".lf-trace-pace select"));
  document.body.append(el);
  try {
    await settled();
    assert.equal(position(), "0.300 s");
    // Without Leaf no command row runs a press, so the playhead moves as a comparison
    // moves it, and the member takes back the value it gives.
    el.pairedMoment = "open";
    const pair = el.pairedMoment;
    el.pairedMoment = pair;
    pace().value = "review";
    pace().dispatchEvent(new Event("change", { bubbles: true }));
    await settled();
    assert.equal(position(), "1.100 s");
    // Away past a microtask, the root closes, as a thread view that closes takes its
    // message's widgets out until it opens again.
    el.remove();
    await settled();
    document.body.append(el);
    await settled();
    assert.equal(position(), "1.100 s");
    assert.equal(pace().value, "review");
    assert.equal(
      el
        .querySelector('.lf-trace-bookmark[aria-current="true"]')
        ?.getAttribute("aria-label"),
      "Moment 2 · Report open · 1.100 s",
    );
  } finally {
    el.remove();
    keep(el, null);
    restore();
  }
});

test("a moment the user chooses replaces a pairing still waiting for its target", () =>
  story(
    (s) => {
      s.send({ _tag: "Paired", key: "earlier" });
      kept(s);
      s.send({ _tag: "PressedMoment", index: 0 });
      s.emitted({ _tag: "lf-trace-moment", key: "chosen" });
      kept(s);
      s.props((given) => ({
        ...given,
        value: { ...recording },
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
      s.send({ _tag: "Stepped", delta: 0 });
      kept(s);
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
      s.send({ _tag: "SetInspection", view: null });
      s.props((given) => ({ ...given, value: recording }));
      s.send({ _tag: "Stepped", delta: 0 });
      kept(s);
      assert.equal(here(s.model).image, null);
    },
    { value: undefined, saved: zoomed },
  ));

test("a member asked to fit before its recording arrives reports the fit", async () => {
  const el = /** @type {HTMLElement & {inspectionView: unknown}} */ (
    document.createElement("lf-trace")
  );
  el.id = "fit-trace";
  const restore = formInternals();
  keep(el, zoomed);
  document.body.append(el);
  try {
    await settled();
    assert.deepEqual(el.inspectionView, { width: 2, x: 0, y: 0 });
    // A comparison reads the view as it leaves a member, to give the next one.
    el.inspectionView = null;
    await settled();
    assert.equal(el.inspectionView, null);
  } finally {
    el.remove();
    keep(el, null);
    restore();
  }
});
