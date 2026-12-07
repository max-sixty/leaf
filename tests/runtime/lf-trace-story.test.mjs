/* The recording's update as stories (`Story`, effect/ui/testing): how a step, a
   moment and a zoom move the playhead and the timeline's window, how playback's clock
   runs while the Model plays and waits on the image on screen, and what the tab keeps;
   and, on an element, what a recording taken out and put back keeps. Viewer's pixels,
   the timeline's gestures and the acts on the drawn nodes are the browser suites'
   (tests/browser/test_render_playwright_trace.py, tests/journeys/). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { keepMember, keptMembers } from "/runtime/state/tab-store.js";
import { Trace, keptOf } from "../../packages/playwright/widgets/lf-trace.js";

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

const props = {
  id: "walk",
  value: recording,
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

test("a step moves the playhead to the next capture, and the tab keeps where it stands", () =>
  story((s) => {
    assert.equal(here(s.model).selected, phase("click", "before"));
    s.send({ _tag: "Stepped", delta: 1 });
    assert.equal(here(s.model).selected, phase("click", "action"));
    const view = kept(s);
    assert.equal(here(view).selected, phase("click", "action"));
    assert.equal(view.archive, sha);
    // A playhead between captures steps back to the capture it shows first.
    s.send({ _tag: "SeekedTimeline", time: 250 });
    assert.deepEqual(
      [here(s.model).selected, here(s.model).cursorTime],
      [phase("click", "action"), 250],
    );
    s.send({ _tag: "Stepped", delta: -1 });
    assert.deepEqual(
      [here(s.model).selected, here(s.model).cursorTime],
      [phase("click", "action"), null],
    );
  }));

test("playback runs while the Model plays, waits on the image on screen, and ends at the last capture", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
    assert.deepEqual(s.subscriptions, ["MemberSets"]);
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
      s.subscriptions.some((/** @type {string} */ key) => /^frame:.*i3$/.test(key)),
    );
    s.send({ _tag: "DecodedFrame", id: "i3", decoded: true });
    assert.equal(s.model.frame, "i3");
    s.send({ _tag: "Ticked", delta: 2000 });
    assert.equal(here(s.model).cursorTime, 1110);
    assert.equal(here(s.model).selected, phase("goto", "after"));
    assert.equal(s.model.playing, false);
    assert.deepEqual(s.subscriptions, ["MemberSets"]);
    // Where playback stopped is the user's place, which the tab keeps.
    assert.equal(here(kept(s)).cursorTime, 1110);
  }));

test("a frame that fails to decode takes no capture's place, and playback moves past it", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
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
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "Ticked", delta: 50 });
    assert.equal(kept(s), undefined);
    s.send({ _tag: "Paused" });
    assert.equal(here(kept(s)).cursorTime, 160);
  }));

test("a press on Play carries what it saw as the pointer went down across a clock change", () =>
  story((s) => {
    s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
    s.send({ _tag: "ClickedPlay", pointerId: -1, pointer: false });
    s.send({ _tag: "PressedPlay", pointerId: 3 });
    // Playback ends before the click that ends the press.
    s.send({ _tag: "Paused" });
    s.send({ _tag: "ClickedPlay", pointerId: 3, pointer: true });
    assert.equal(s.model.playing, false);
  }));

test("a moment from the list settles on its capture, names its key, and brings it into view", () =>
  story(
    (s) => {
      assert.equal(here(s.model).selected, phase("goto", "after"));
      s.send({ _tag: "Stepped", delta: -4 });
      s.send({ _tag: "PressedMoment", index: 0 });
      assert.equal(here(s.model).selected, phase("goto", "after"));
      assert.equal(s.model.chosenBookmark, 0);
      assert.deepEqual(s.model.travel, { bookmark: 0, visit: 1 });
      s.emitted({ _tag: "lf-trace-moment", key: "done" });
      // A second visit before the first lands replaces it.
      s.send({ _tag: "PressedMoment", index: 0 });
      assert.deepEqual(s.model.travel, { bookmark: 0, visit: 2 });
      s.emitted({ _tag: "lf-trace-moment", key: "done" });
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
    s.send({ _tag: "PressedZoom", kind: "in" });
    assert.equal(here(s.model).zoom, 2);
    s.send({ _tag: "PressedZoom", kind: "fit" });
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
      s.send({ _tag: "ChosePace", pace: "review" });
      s.props((given) => ({ ...given, value: recording }));
      s.send({ _tag: "Stepped", delta: 0 });
      assert.equal(here(s.model).selected, phase("goto", "before"));
    },
    { kept: { view: saved }, value: undefined },
  ));

test("a paired moment lands once a later delivery of the archive holds its target", () =>
  story(
    (s) => {
      const before = here(s.model).selected;
      s.send({ _tag: "Paired", key: "later" });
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
      assert.equal(here(s.model).selected, phase("goto", "after"));
      assert.equal(s.model.pairing, null);
      s.send({ _tag: "Paired", key: null });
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
      s.send({ _tag: "CommittedPicture", id: "i1", viewed: true, focused: false });
      assert.equal(s.model.shown, "i1");
      s.send({ _tag: "ChoseScope", scope: "blank" });
      assert.equal(here(s.model).selected, phase("type", "before"));
      assert.deepEqual([s.model.shown, s.model.viewed], [null, false]);
    },
    { value: twoPages },
  ));

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
/** Keep `view` as the trace `element`'s view for the tab, as Leaf keeps its `view`
 *  member, or null for none it can read.
 *  @param {Element} element @param {object | null} view */
const keep = (element, view) =>
  keepMember(element, "view", keptMembers(element, ["view"]).view, view);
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
      s.send({ _tag: "PressedMoment", index: 0 });
      s.emitted({ _tag: "lf-trace-moment", key: "chosen" });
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
      assert.equal(here(s.model).image, null);
    },
    { value: undefined, kept: { view: zoomed } },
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
      s.send({ _tag: "Paired", key: "enter-ask" });
      assert.equal(
        here(s.model).selected,
        `trace-${sha}-phase-stream-s1-call-c1-after`,
      );
      // Explicit `phase="action"` resolves to the action checkpoint.
      s.send({ _tag: "Paired", key: "click-action" });
      assert.equal(
        here(s.model).selected,
        `trace-${sha}-phase-stream-s1-call-c1-action`,
      );
    },
    {
      value: prefixedRecording,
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

  // Element check: absent viewerUrl hides `.lf-trace-viewer`, group bookmark defaults `key` to `group`.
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
  const el = /** @type {HTMLElement & { value: unknown }} */ (
    document.createElement("lf-trace")
  );
  el.id = "group-bookmark-trace";
  el.innerHTML =
    '<lf-trace-bookmark label="Ask entered" group="enter-ask"></lf-trace-bookmark>';
  const restore = formInternals();
  el.value = noImagesRecording;
  document.body.append(el);
  try {
    await settled();
    const viewer = el.querySelector(".lf-trace-viewer");
    assert.ok(viewer?.hasAttribute("hidden"));
    const momentButton = el.querySelector(".lf-trace-bookmark");
    assert.ok(momentButton && !momentButton.hasAttribute("disabled"));
    assert.equal(momentButton.getAttribute("aria-current"), "true");
    // Providing viewerUrl shows the link again.
    el.value = { ...noImagesRecording, viewerUrl: "https://trace.example/" };
    await settled();
    assert.equal(el.querySelector(".lf-trace-viewer")?.hasAttribute("hidden"), false);
    assert.equal(
      el.querySelector(".lf-trace-viewer")?.getAttribute("href"),
      "https://trace.example/",
    );
  } finally {
    el.remove();
    keep(el, null);
    restore();
  }
});
