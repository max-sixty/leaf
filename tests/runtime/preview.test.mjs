/** Preview lifecycle state machines: per-preview `decide` cancellation, `PointerState`
 * (`riding` / `dwelling` / `lingering` transitions), presentation refresh scoping, and
 * `Hold` (`pending` -> `armed`) transitions (`annotations/preview.ts`). */
import assert from "node:assert/strict";
import test from "node:test";

// Minimal Popover API shim for Happy-DOM (`nativeLayerKind` checks `:popover-open`).
const originalMatches = window.HTMLElement.prototype.matches;
window.HTMLElement.prototype.matches = function matches(selector) {
  if (selector === ":popover-open") return this.hasAttribute("data-lf-test-open");
  if (selector === "dialog:modal") return false;
  return originalMatches.call(this, selector);
};
window.HTMLElement.prototype.showPopover = function showPopover() {
  if (this.hasAttribute("data-lf-test-open")) return;
  this.setAttribute("data-lf-test-open", "");
};
window.HTMLElement.prototype.hidePopover = function hidePopover() {
  if (!this.hasAttribute("data-lf-test-open")) return;
  this.removeAttribute("data-lf-test-open");
};

// Deterministic animation-frame queue so `nextRender` / `cancelRender` run on demand.
let nextRafId = 1;
const rafQueue = new Map();
globalThis.requestAnimationFrame = (callback) => {
  const id = nextRafId++;
  rafQueue.set(id, callback);
  return id;
};
globalThis.cancelAnimationFrame = (id) => {
  rafQueue.delete(id);
};
async function flushFrames() {
  for (let pass = 0; pass < 4 && rafQueue.size > 0; pass++) {
    const batch = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, callback] of batch) callback(performance.now());
    // `frame-pass.ts` awaits a microtask between each callback in a pass;
    // yielding a turn drains every queued callback cleanly.
    await new Promise((resolve) => globalThis.setImmediate(resolve));
  }
}

await import("./boot.mjs");
const { mountPreviews, pointRange, PREVIEW_TIMERS } =
  await import("/runtime/annotations/preview.js");
const { previewDrawer, readFrom } =
  await import("/runtime/annotations/preview-reading.js");
const { PREVIEW } = await import("/runtime/lib/widget-events.js");
const { applicationState, whenDocumentPresented } =
  await import("/runtime/state/semantic-state.js");

const chrome = document.createElement("div");
document.body.append(chrome);
mountPreviews(chrome);

function makeBox(x, y, width = 80, height = 24) {
  return {
    x,
    y,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
    width,
    height,
    toJSON() {},
  };
}

function makeTarget(t, label, rect, { nestSurface = false } = {}) {
  const target = document.createElement("div");
  target.textContent = label;
  target.getBoundingClientRect = () => rect;
  const surface = document.createElement("div");
  surface.setAttribute("popover", "manual");
  surface.textContent = `${label} preview`;
  surface.getBoundingClientRect = () => makeBox(rect.left, rect.bottom + 4, 120, 32);
  let reads = 0;
  target.lfPreview = () => {
    reads += 1;
    return { surface };
  };
  if (nestSurface) {
    target.append(surface);
    document.body.append(target);
  } else {
    document.body.append(target, surface);
  }
  t.after(() => {
    target.remove();
    surface.remove();
  });
  return {
    target,
    surface,
    isOpen: () => surface.hasAttribute("data-lf-test-open"),
    reads: () => reads,
  };
}

function pointerEvent(
  type,
  { x, y, pointerType = "mouse", pointerId = 1, relatedTarget = null } = {},
) {
  return new window.PointerEvent(type, {
    bubbles: true,
    composed: true,
    clientX: x,
    clientY: y,
    pointerType,
    pointerId,
    isPrimary: true,
    button: 0,
    relatedTarget,
  });
}

function pressKey(key) {
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
}

function resetPreviewState() {
  document.body.dispatchEvent(
    pointerEvent("pointerout", { x: 0, y: 0, relatedTarget: null }),
  );
  pressKey("a");
  rafQueue.clear();
}

test("hiding a preview cancels its pending decide frame and does not refresh a replacement preview", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = makeTarget(t, "Alpha", makeBox(20, 40));
  const b = makeTarget(t, "Beta", makeBox(200, 40));
  t.after(resetPreviewState);

  a.target.dispatchEvent(pointerEvent("pointerover", { x: 30, y: 50 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(a.isOpen(), true);
  assert.equal(a.reads(), 1);

  // Schedule a `decide(true)` re-read on Alpha, then hide Alpha before the frame runs.
  window.dispatchEvent(new Event("resize"));
  pressKey("a");
  assert.equal(a.isOpen(), false);

  // Open Beta before flushing animation frames; Alpha's cancelled decide must not
  // trigger a spurious extra `lfPreview` read on Beta.
  b.target.dispatchEvent(pointerEvent("pointerover", { x: 210, y: 50 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(b.isOpen(), true);
  assert.equal(b.reads(), 1);

  await flushFrames();
  assert.equal(b.reads(), 1);
});

test("dismissing a ridden pointer preview clears riding so moving the pointer preserves quiet, and returning onto the target keeps it open", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = makeTarget(t, "RideTarget", makeBox(40, 120), { nestSurface: true });
  t.after(resetPreviewState);

  a.target.dispatchEvent(pointerEvent("pointerover", { x: 50, y: 130 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(a.isOpen(), true);

  // Move pointer onto the preview surface (`riding`), then back onto the target:
  // the standing preview stays open with no hide/reopen flicker.
  a.surface.dispatchEvent(pointerEvent("pointerover", { x: 55, y: 155 }));
  a.target.dispatchEvent(pointerEvent("pointerover", { x: 52, y: 132 }));
  assert.equal(a.isOpen(), true);
  assert.equal(a.reads(), 1);

  // Move onto the preview surface again (`riding`), then dismiss with a key (`quieten`).
  a.surface.dispatchEvent(pointerEvent("pointerover", { x: 55, y: 155 }));
  pressKey("x");
  assert.equal(a.isOpen(), false);

  // Moving 1px on the same node must NOT trigger a stale `riding -> point(null)`
  // that wipes `quiet` and lets a subsequent `lf-preview` redraw reopen the preview.
  a.surface.dispatchEvent(pointerEvent("pointermove", { x: 56, y: 156 }));
  a.target.dispatchEvent(new CustomEvent(PREVIEW, { bubbles: true, composed: true }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(a.isOpen(), false);
  assert.equal(a.reads(), 1);
});

test("a presentation refresh started for one preview does not refresh a replacement preview", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = makeTarget(t, "PresA", makeBox(20, 160));
  const b = makeTarget(t, "PresB", makeBox(200, 160));
  t.after(resetPreviewState);

  a.target.dispatchEvent(pointerEvent("pointerover", { x: 30, y: 170 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(a.isOpen(), true);
  assert.equal(a.reads(), 1);

  // Publish application state while PresA is shown, then immediately switch to PresB
  // before `whenDocumentPresented()` resolves.
  applicationState.markRead([]);
  b.target.dispatchEvent(pointerEvent("pointerover", { x: 210, y: 170 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(b.isOpen(), true);
  assert.equal(b.reads(), 1);

  await whenDocumentPresented();
  // Let `presented()`'s `.then(...)` microtask schedule `decide(true)` before flushing frames.
  await Promise.resolve();
  await flushFrames();
  assert.equal(b.reads(), 1);
});

// A task that publishes and then presents the document asks one pass of the page. The
// standing preview reads its target again once, after that pass has painted, not once
// against the page as it stood and again after.
test("a standing preview reads again once for a publication and the presentation its task asks", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = makeTarget(t, "PresOnce", makeBox(20, 160));
  t.after(resetPreviewState);
  const { presentDocument } = await import("/runtime/state/semantic-state.js");

  a.target.dispatchEvent(pointerEvent("pointerover", { x: 30, y: 170 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(a.reads(), 1);

  applicationState.markRead([]);
  void presentDocument();
  // A frame the page draws before the pass has painted reads what the preview asked for
  // by then.
  for (let hop = 0; hop < 5; hop++) await Promise.resolve();
  await flushFrames();
  await whenDocumentPresented();
  for (let turn = 0; turn < 2; turn++) {
    await new Promise((resolve) => globalThis.setImmediate(resolve));
    await flushFrames();
  }
  assert.equal(a.reads(), 2);
});

// A renderer that draws a region of its own, as a page root would, resolves its claim
// after its own commit. A publication that claims nothing presents the page as it seals,
// and the renderer claims its region in the same task; the standing preview reads its
// target again once that commit is on the page, and not before.
test("a standing preview reads again only once a renderer's own region has committed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = makeTarget(t, "RootOnce", makeBox(300, 300));
  t.after(resetPreviewState);
  const { applicationPresented, attachApplicationPresentation } =
    await import("/runtime/state/semantic-state.js");
  a.target.dispatchEvent(pointerEvent("pointerover", { x: 310, y: 310 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(a.reads(), 1);

  applicationState.setHostAvailable(!applicationState.peek().hostAvailable);
  assert.equal(applicationPresented(), true, "the publication claimed nothing");
  const root = attachApplicationPresentation("page:root");
  t.after(() => root.disconnect());
  const commit = root.present();
  for (let turn = 0; turn < 2; turn++) {
    await new Promise((resolve) => globalThis.setImmediate(resolve));
    await flushFrames();
  }
  assert.equal(a.reads(), 1, "the root has not committed");
  commit.resolve();
  await commit.ready;
  for (let turn = 0; turn < 2; turn++) {
    await new Promise((resolve) => globalThis.setImmediate(resolve));
    await flushFrames();
  }
  assert.equal(a.reads(), 2);
});

test("touch hold cancels touchend only after arming and reading a preview", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = makeTarget(t, "TouchTarget", makeBox(40, 280));
  t.after(resetPreviewState);

  // Quick tap: `pending` hold ends on `pointerup` before `contextmenu` -> `touchend` stays uncanceled.
  a.target.dispatchEvent(
    pointerEvent("pointerdown", { x: 50, y: 290, pointerType: "touch", pointerId: 10 }),
  );
  a.target.dispatchEvent(
    pointerEvent("pointerup", { x: 50, y: 290, pointerType: "touch", pointerId: 10 }),
  );
  const tapEnd = new Event("touchend", { bubbles: true, cancelable: true });
  a.target.dispatchEvent(tapEnd);
  assert.equal(tapEnd.defaultPrevented, false);
  assert.equal(a.isOpen(), false);

  // Long press: `contextmenu` arms the hold and opens the surface preview -> `touchend` is canceled.
  a.target.dispatchEvent(
    pointerEvent("pointerdown", { x: 50, y: 290, pointerType: "touch", pointerId: 11 }),
  );
  const ctx = new Event("contextmenu", { bubbles: true, cancelable: true });
  a.target.dispatchEvent(ctx);
  assert.equal(ctx.defaultPrevented, true);
  assert.equal(a.isOpen(), true);

  a.target.dispatchEvent(
    pointerEvent("pointerup", { x: 50, y: 290, pointerType: "touch", pointerId: 11 }),
  );
  const holdEnd = new Event("touchend", { bubbles: true, cancelable: true });
  a.target.dispatchEvent(holdEnd);
  assert.equal(holdEnd.defaultPrevented, true);
  // Preview remains standing after release until the next press.
  assert.equal(a.isOpen(), true);
});

test("in-place surface replacement while riding exits riding so pointer moves do not hide the new surface", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const target = document.createElement("div");
  target.textContent = "Switcher";
  target.getBoundingClientRect = () => makeBox(40, 340);
  const surfaceA = document.createElement("div");
  surfaceA.setAttribute("popover", "manual");
  surfaceA.getBoundingClientRect = () => makeBox(40, 370, 120, 32);
  const surfaceB = document.createElement("div");
  surfaceB.setAttribute("popover", "manual");
  surfaceB.getBoundingClientRect = () => makeBox(40, 370, 120, 32);
  let activeSurface = surfaceA;
  target.lfPreview = () => ({ surface: activeSurface });
  document.body.append(target, surfaceA, surfaceB);
  t.after(() => {
    resetPreviewState();
    target.remove();
    surfaceA.remove();
    surfaceB.remove();
  });

  // Hover target -> surfaceA opens; move pointer onto surfaceA (`riding`).
  target.dispatchEvent(pointerEvent("pointerover", { x: 50, y: 350 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(surfaceA.hasAttribute("data-lf-test-open"), true);
  surfaceA.dispatchEvent(pointerEvent("pointerover", { x: 60, y: 380 }));

  // Target swaps to surfaceB in place (`lf-preview`); riding must clear because surfaceA closed.
  activeSurface = surfaceB;
  target.dispatchEvent(new CustomEvent(PREVIEW, { bubbles: true, composed: true }));
  assert.equal(surfaceA.hasAttribute("data-lf-test-open"), false);
  assert.equal(surfaceB.hasAttribute("data-lf-test-open"), true);

  // Moving 1px on the now-closed surfaceA must not linger-hide surfaceB via stale riding.
  surfaceA.dispatchEvent(pointerEvent("pointermove", { x: 61, y: 381 }));
  t.mock.timers.tick(PREVIEW_TIMERS.LINGER);
  assert.equal(surfaceB.hasAttribute("data-lf-test-open"), true);
});

test("returning to a standing range preview with a cloned Range updates its words and keeps refreshes live", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const p = document.createElement("p");
  p.textContent = "annotated passage";
  p.getBoundingClientRect = () => makeBox(20, 420, 160, 20);
  const surface = document.createElement("div");
  surface.setAttribute("popover", "manual");
  surface.getBoundingClientRect = () => makeBox(20, 444, 120, 32);
  document.body.append(p, surface);
  t.after(() => {
    pointRange(null);
    resetPreviewState();
    p.remove();
    surface.remove();
  });

  const makeRange = () => {
    const r = document.createRange();
    r.selectNodeContents(p.firstChild);
    r.getClientRects = () => [makeBox(20, 420, 120, 20)];
    r.getBoundingClientRect = () => makeBox(20, 420, 120, 20);
    return r;
  };
  const seenWords = [];
  const readWith = (word) => () => {
    seenWords.push(word);
    return { surface };
  };

  pointRange(makeRange(), readWith("v1"), { x: 40, y: 430 });
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(surface.hasAttribute("data-lf-test-open"), true);
  assert.deepEqual(seenWords, ["v1"]);

  // Leave the range briefly (entering `lingering`), then return with a fresh cloned Range
  // carrying updated `read` within `LINGER`, and update once more.
  pointRange(null);
  pointRange(makeRange(), readWith("v2"), { x: 42, y: 430 });
  pointRange(makeRange(), readWith("v3"), { x: 42, y: 430 });
  t.mock.timers.tick(PREVIEW_TIMERS.LINGER);
  assert.equal(surface.hasAttribute("data-lf-test-open"), true);
  assert.deepEqual(seenWords, ["v1", "v2", "v3"]);
});

test("a throwing stand during decide does not wedge subsequent decide frames", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = makeTarget(t, "Flaky", makeBox(20, 480));
  const originalReportError = globalThis.reportError;
  const reported = [];
  globalThis.reportError = (error) => reported.push(error);
  t.after(() => {
    globalThis.reportError = originalReportError;
    resetPreviewState();
  });

  let shouldThrow = false;
  const baseRect = a.target.getBoundingClientRect;
  a.target.getBoundingClientRect = () => {
    if (shouldThrow) throw new Error("transient layout error");
    return baseRect.call(a.target);
  };

  a.target.dispatchEvent(pointerEvent("pointerover", { x: 30, y: 490 }));
  t.mock.timers.tick(PREVIEW_TIMERS.DWELL);
  assert.equal(a.isOpen(), true);
  assert.equal(a.reads(), 1);

  // First resize throws inside `stand()`; `finally` must clear `record.decide`.
  shouldThrow = true;
  window.dispatchEvent(new Event("resize"));
  await flushFrames();
  assert.equal(reported.length, 1);
  assert.equal(a.reads(), 2);

  // Second resize recovers and refreshes normally.
  shouldThrow = false;
  window.dispatchEvent(new Event("resize"));
  await flushFrames();
  assert.equal(a.reads(), 3);
});

test("a declared preview repeating the control's accessible name restates unless it adds detail", (t) => {
  const button = (label, preview) => {
    const el = document.createElement("button");
    el.type = "button";
    el.setAttribute("aria-label", label);
    if (preview) el.lfPreview = () => preview;
    document.body.append(el);
    t.after(() => el.remove());
    return el;
  };
  const numbered = button("View image, 1 of 2", { name: "View image" });
  const numberedRead = readFrom(numbered, "focus", null, chrome);
  assert.equal(numberedRead?.reading.name, "View image");
  assert.equal(numberedRead?.reading.restates, true);

  const detailed = button("Inspect drawing, 1 stroke", {
    name: "Inspect drawing",
    detail: ["Capture refused"],
  });
  const detailedRead = readFrom(detailed, "focus", null, chrome);
  assert.deepEqual(detailedRead?.reading.detail, ["Capture refused"]);
  assert.equal(detailedRead?.reading.restates, false);

  const distinct = button("Attachment", { name: "View image" });
  assert.equal(readFrom(distinct, "focus", null, chrome)?.reading.restates, false);

  const plain = button("View image", null);
  assert.equal(readFrom(plain, "focus", null, chrome)?.reading.restates, true);
});

test("previewDrawer matches lfDrawsPreview containers without swallowing authored or sibling controls", (t) => {
  const host = document.createElement("lf-dial");
  host.lfSourceNode = {};
  const bar = document.createElement("div");
  bar.lfDrawsPreview = true;
  const depthButton = document.createElement("button");
  const authoredInBar = document.createElement("span");
  authoredInBar.setAttribute("data-lf-authored", "");
  const nestedLink = document.createElement("a");
  authoredInBar.append(nestedLink);
  bar.append(depthButton, authoredInBar);

  const section = document.createElement("section");
  section.lfSourceNode = {};
  const authoredLink = document.createElement("a");
  authoredLink.lfSourceNode = {};
  const nestedGap = document.createElement("button");
  section.append(authoredLink, nestedGap);

  const topGap = document.createElement("button");
  host.append(bar, section, topGap);
  document.body.append(host);
  t.after(() => host.remove());

  assert.equal(previewDrawer(depthButton), bar);
  assert.equal(previewDrawer(bar), bar);
  assert.equal(previewDrawer(nestedLink), null);
  assert.equal(previewDrawer(authoredLink), null);
  assert.equal(previewDrawer(nestedGap), null);
  assert.equal(previewDrawer(topGap), null);
});
