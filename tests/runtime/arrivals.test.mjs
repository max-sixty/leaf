/* Owner lifetimes retain resources across moves, release them on departure, and
   keep deferred rendering from outliving the element it paints. Real DOM mutations
   drive arrival delivery; only rendering frames are advanced explicitly. */
import assert from "node:assert/strict";
import test from "node:test";
import { gc } from "bun";

const frames = new Map();
let nextFrame = 0;
globalThis.requestAnimationFrame = (callback) => {
  frames.set(++nextFrame, callback);
  return nextFrame;
};
globalThis.cancelAnimationFrame = (id) => frames.delete(id);

const { useBoot } = await import("./boot.mjs");
useBoot();
const {
  watchOwner,
  watchArrivalsIn,
  whileConnected,
  frameFor,
  paintsAsked,
  browserScrolls,
  glideTo,
  readerScrolls,
  scrollDrawn,
  setScroll,
  startReaderScroll,
  stopWhereItStands,
  watchScrollEnds,
  watchScrolls,
} = await import("/runtime/dom/arrivals.js");
const { observeQueuedWork } = await import("/runtime/shared/queued-work.js");

// A second observer acknowledges delivery of the same mutation batch as arrivals, in
// the tree the change is made in.
async function mutate(change, tree = document.body) {
  const observed = new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(tree, { childList: true, subtree: true });
  });
  change();
  await observed;
}

async function renderFrame() {
  const due = [...frames.values()];
  frames.clear();
  // Invoke callbacks before yielding, including when departure delivery is pending.
  await Promise.all(due.map((callback) => callback(performance.now())));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

// Run before the `?copy=` GC test dynamically imports extra copies of `arrivals.js`,
// each of which registers its own document-level `reportUnheardIn` listener.
test("an lf-hold that does not bubble or cross its shadow stage reports its element's failure", async () => {
  const { HOLD } = await import("/runtime/shared/widget-events.js");
  const { mountShadowRoot } = await import("/runtime/shadow-root.js");
  const { failureContext, failureOf } = await import("/runtime/shared/failure.js");

  const host = document.createElement("lf-verdict");
  host.id = "verdict";
  document.body.append(host);
  /** @type {Array<{ context: string; message: string }>} */
  const failures = [];
  const onError = (event) => {
    const found = failureOf(event);
    if (!found) return;
    failures.push({
      context: failureContext(found.element),
      message:
        found.reason instanceof Error ? found.reason.message : String(found.reason),
    });
  };
  window.addEventListener("error", onError);
  const dispatchHold = (origin, options) => {
    const hold = Object.assign(new window.Event(HOLD, options), {
      complete: Promise.resolve(),
    });
    origin.dispatchEvent(hold);
  };
  try {
    // Document-level: bubbling+composed reaches Leaf silently; non-bubbling fails on the host.
    dispatchHold(host, { bubbles: true, composed: true });
    assert.deepEqual(failures, []);
    dispatchHold(host, {});
    assert.equal(failures.length, 1);
    assert.equal(failures[0].context, '<lf-verdict id="verdict"> failed');
    assert.match(failures[0].message, /`lf-hold` did not reach Leaf/);

    // Shadow stage: bubbling+composed crosses silently; bubbling without composed fails on the part.
    failures.length = 0;
    const part = document.createElement("lf-part");
    mountShadowRoot(host, [part]);
    dispatchHold(part, { bubbles: true, composed: true });
    assert.deepEqual(failures, []);
    dispatchHold(part, { bubbles: true });
    assert.equal(failures.length, 1);
    assert.equal(failures[0].context, "<lf-part> failed");
    assert.match(failures[0].message, /`lf-hold` did not reach Leaf/);
  } finally {
    window.removeEventListener("error", onError);
    host.remove();
  }
});

// Bun's collector keeps whatever a stale word on the stack happens to point at, so one
// owner says nothing. Each copy of the module has a first owner of its own, and a watch
// that held it would hold them all.
test("the first owner the shared watch serves is collected once it leaves", async () => {
  const refs = [];
  for (let copy = 0; copy < 8; copy++) {
    const fresh = await import(`/runtime/dom/arrivals.js?copy=${copy}`);
    const owner = document.createElement("section");
    document.body.append(owner);
    fresh.whileConnected(owner, () => {});
    owner.remove();
    refs.push(new WeakRef(owner));
  }
  const collected = () => refs.filter((ref) => !ref.deref()).length;
  for (let turn = 0; turn < 12 && collected() < refs.length / 2; turn++) {
    await new Promise((resolve) => setTimeout(resolve));
    gc(true);
  }
  assert.ok(
    collected() >= refs.length / 2,
    `${collected()} of ${refs.length} collected`,
  );
});

test("resources survive a move, release on departure, and restart with a fresh signal", async () => {
  const owner = document.createElement("section");
  const holder = document.createElement("div");
  document.body.append(holder);
  const signals = [];
  const released = [];
  let heard = 0;
  const stop = whileConnected(owner, (signal) => {
    signals.push(signal);
    document.addEventListener("owner-probe", () => heard++, { signal });
    return () => released.push(signal.aborted);
  });
  const send = () => document.dispatchEvent(new Event("owner-probe"));
  try {
    assert.equal(signals.length, 0);
    await mutate(() => holder.append(owner));
    send();
    assert.equal(heard, 1);
    await mutate(() => document.body.append(owner));
    assert.equal(signals.length, 1);
    assert.equal(signals[0].aborted, false);
    await mutate(() => owner.remove());
    send();
    assert.equal(heard, 1);
    assert.deepEqual(released, [true]);
    await mutate(() => holder.append(owner));
    assert.equal(signals.length, 2);
    assert.notEqual(signals[0], signals[1]);
    send();
    assert.equal(heard, 2);
    stop();
    stop();
    send();
    assert.equal(heard, 2);
    assert.deepEqual(released, [true, true]);
    await mutate(() => owner.remove());
    await mutate(() => holder.append(owner));
    assert.equal(signals.length, 2);
  } finally {
    stop();
    owner.remove();
    holder.remove();
  }
});

// An owner arrives inside what a change adds, not only as the added node itself: a
// widget inside a section a revision patches in, or inside a shadow stage's content.
/** @param {Element} owner */
function connections(owner) {
  /** @type {string[]} */
  const log = [];
  const stop = watchOwner(owner, {
    connect: () => log.push("connect"),
    disconnect: () => log.push("disconnect"),
  });
  return { log, stop };
}

test("an owner inside an added subtree connects, leaves with it and returns with it", async () => {
  const section = document.createElement("section");
  const paragraph = document.createElement("p");
  const owner = document.createElement("span");
  paragraph.append(owner);
  section.append(paragraph);
  const { log, stop } = connections(owner);
  try {
    assert.deepEqual(log, []);
    await mutate(() => document.body.append(section));
    assert.deepEqual(log, ["connect"]);
    await mutate(() => section.remove());
    assert.deepEqual(log, ["connect", "disconnect"]);
    await mutate(() => document.body.append(section));
    assert.deepEqual(log, ["connect", "disconnect", "connect"]);
  } finally {
    stop();
    section.remove();
  }
});

test("an owner inside a shadow stage connects, leaves with its host and returns with it", async () => {
  const outer = document.createElement("div");
  const host = document.createElement("div");
  outer.append(host);
  document.body.append(outer);
  const stage = host.attachShadow({ mode: "open" });
  watchArrivalsIn(stage);
  const content = document.createElement("div");
  const owner = document.createElement("span");
  content.append(owner);
  const { log, stop } = connections(owner);
  try {
    await mutate(() => stage.append(content), stage);
    assert.deepEqual(log, ["connect"]);
    await mutate(() => outer.remove());
    assert.deepEqual(log, ["connect", "disconnect"]);
    await mutate(() => document.body.append(outer));
    assert.deepEqual(log, ["connect", "disconnect", "connect"]);
  } finally {
    stop();
    outer.remove();
  }
});

test("an owner in a stage inside an open root no stage holds leaves and returns with that root's host", async () => {
  const outer = document.createElement("div");
  const unstaged = outer.attachShadow({ mode: "open" });
  const inner = document.createElement("div");
  const stage = inner.attachShadow({ mode: "open" });
  watchArrivalsIn(stage);
  const owner = document.createElement("span");
  stage.append(owner);
  unstaged.append(inner);
  const { log, stop } = connections(owner);
  try {
    await mutate(() => document.body.append(outer));
    assert.deepEqual(log, ["connect"]);
    await mutate(() => outer.remove());
    assert.deepEqual(log, ["connect", "disconnect"]);
  } finally {
    stop();
    outer.remove();
  }
});

// A web component's own roots are no stage: an owner there stands while it is
// connected, and leaves with its own removal or a host's, however deep.
test("an owner two open roots deep that no stage holds leaves with either host", async () => {
  const outer = document.createElement("div");
  const outerRoot = outer.attachShadow({ mode: "open" });
  const inner = document.createElement("div");
  const innerRoot = inner.attachShadow({ mode: "open" });
  const owner = document.createElement("span");
  innerRoot.append(owner);
  outerRoot.append(inner);
  document.body.append(outer);
  const { log, stop } = connections(owner);
  try {
    assert.deepEqual(log, ["connect"]);
    await mutate(() => inner.remove(), outerRoot);
    assert.deepEqual(log, ["connect", "disconnect"]);
    await mutate(() => outerRoot.append(inner), outerRoot);
    assert.deepEqual(log, ["connect", "disconnect", "connect"]);
    await mutate(() => owner.remove(), innerRoot);
    assert.deepEqual(log, ["connect", "disconnect", "connect", "disconnect"]);
  } finally {
    stop();
    outer.remove();
  }
});

// An owner a script moves into a web component's closed root in one batch keeps its
// connection.
test("an owner moved into a closed root no stage holds stays, and leaves with its host", async () => {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  const seat = root.appendChild(document.createElement("div"));
  document.body.append(host);
  const owner = document.body.appendChild(document.createElement("dialog"));
  const { log, stop } = connections(owner);
  try {
    await mutate(() => seat.append(owner));
    assert.deepEqual(log, ["connect"]);
    await mutate(() => host.remove());
    assert.deepEqual(log, ["connect", "disconnect"]);
  } finally {
    stop();
    host.remove();
  }
});

// A component builds its closed root, and the owner in it, before it is placed.
test("an owner in a closed root no stage holds arrives with a host placed after it registered", async () => {
  const host = document.createElement("div");
  const owner = host
    .attachShadow({ mode: "closed" })
    .appendChild(document.createElement("span"));
  const { log, stop } = connections(owner);
  try {
    assert.deepEqual(log, []);
    await mutate(() => document.body.append(host));
    assert.deepEqual(log, ["connect"]);
    await mutate(() => host.remove());
    assert.deepEqual(log, ["connect", "disconnect"]);
  } finally {
    stop();
    host.remove();
  }
});

test("a record naming thousands of nested stages is read through to the innermost", () => {
  // The shared watch hears the stage below only once it stands.
  watchOwner(document.createElement("i"), {})();
  const holder = document.createElement("div");
  const stage = holder.attachShadow({ mode: "open" });
  watchArrivalsIn(stage);
  const outer = document.createElement("div");
  stage.append(outer);
  // Each tree is built inside the last and enrolled once all stand, so the record of the
  // outer host's arrival is read with every stage beneath it.
  const trees = [outer.attachShadow({ mode: "open" })];
  for (let depth = 0; depth < 10000; depth++) {
    const host = document.createElement("div");
    trees.at(-1).append(host);
    trees.push(host.attachShadow({ mode: "open" }));
  }
  for (const tree of trees) watchArrivalsIn(tree);
  // A connected owner's registration reads the records already made, that one first.
  const owner = document.body.appendChild(document.createElement("span"));
  const { log, stop } = connections(owner);
  try {
    assert.deepEqual(log, ["connect"]);
  } finally {
    stop();
    owner.remove();
  }
});

test("an owner inside a form that names a control shadowRoot arrives with the form", async () => {
  const form = document.createElement("form");
  form.innerHTML = '<input name="shadowRoot"><input name="shadowRoot"><p></p>';
  // A browser answers a form's `shadowRoot` with its controls of that name, which
  // happy-dom doesn't, so the form is given that answer as its own.
  Object.defineProperty(form, "shadowRoot", {
    get: () => form.elements.namedItem("shadowRoot"),
  });
  assert.ok(form.shadowRoot, "the form names its controls");
  const owner = form.querySelector("p");
  const { log, stop } = connections(owner);
  try {
    await mutate(() => document.body.append(form));
    assert.deepEqual(log, ["connect"]);
  } finally {
    stop();
    form.remove();
  }
});

test("an owner beside hosts whose shadowRoot answers no root of theirs arrives", async () => {
  const lazy = document.createElement("div");
  Object.defineProperty(lazy, "shadowRoot", { get: () => false });
  const child = document.createElement("div");
  child.attachShadow({ mode: "open" });
  const wrapper = document.createElement("div");
  Object.defineProperty(wrapper, "shadowRoot", { get: () => child.shadowRoot });
  wrapper.append(child);
  const owner = document.createElement("p");
  const holder = document.createElement("div");
  holder.append(lazy, wrapper, owner);
  const { log, stop } = connections(owner);
  try {
    await mutate(() => document.body.append(holder));
    assert.deepEqual(log, ["connect"]);
  } finally {
    stop();
    holder.remove();
  }
});

test("an owner in a stage inside another stage leaves and returns with the outer host", async () => {
  const outer = document.createElement("div");
  const outerStage = outer.attachShadow({ mode: "open" });
  watchArrivalsIn(outerStage);
  const inner = document.createElement("div");
  const innerStage = inner.attachShadow({ mode: "open" });
  watchArrivalsIn(innerStage);
  const owner = document.createElement("span");
  innerStage.append(owner);
  outerStage.append(inner);
  const { log, stop } = connections(owner);
  try {
    await mutate(() => document.body.append(outer));
    assert.deepEqual(log, ["connect"]);
    await mutate(() => outer.remove());
    assert.deepEqual(log, ["connect", "disconnect"]);
    await mutate(() => document.body.append(outer));
    assert.deepEqual(log, ["connect", "disconnect", "connect"]);
  } finally {
    stop();
    outer.remove();
  }
});

test("connected registration starts synchronously and may own only signal listeners", () => {
  const owner = document.createElement("section");
  document.body.append(owner);
  let signal;
  const stop = whileConnected(owner, (value) => {
    signal = value;
  });
  assert.equal(signal.aborted, false);
  stop();
  assert.equal(signal.aborted, true);
  owner.remove();
});

test("synchronous setup is released when its owner leaves before its first arrival", async () => {
  for (const leaveDuringSetup of [false, true]) {
    const owner = document.createElement("section");
    document.body.append(owner);
    let signal;
    let released = false;
    let stop;
    await mutate(() => {
      stop = whileConnected(owner, (value) => {
        signal = value;
        if (leaveDuringSetup) owner.remove();
        return () => (released = true);
      });
      if (!leaveDuringSetup) owner.remove();
    });
    assert.equal(signal.aborted, true);
    assert.equal(released, true);
    stop();
  }
});

// A revision evicts a replaced widget before its replacement connects, in one batch.
// A registration only one element may hold passes from the first to the second.
test("an owner replaced within one batch releases before its replacement starts", async () => {
  const held = [];
  const hold = (owner) =>
    whileConnected(owner, () => {
      if (held.length) throw new Error("already held");
      held.push(owner);
      return () => held.splice(held.indexOf(owner), 1);
    });
  const outgoing = document.createElement("section");
  const arriving = document.createElement("section");
  document.body.append(outgoing);
  const stops = [hold(outgoing)];
  try {
    await mutate(() => {
      outgoing.remove();
      document.body.append(arriving);
      stops.push(hold(arriving));
    });
    assert.deepEqual(held, [arriving]);
    // A returning owner arrives through the batch, which still releases first.
    await mutate(() => arriving.remove());
    assert.deepEqual(held, []);
    await mutate(() => document.body.append(outgoing));
    assert.deepEqual(held, [outgoing]);
    await mutate(() => outgoing.replaceWith(arriving));
    assert.deepEqual(held, [arriving]);
  } finally {
    for (const stop of stops) stop();
    outgoing.remove();
    arriving.remove();
  }
});

test("failed setup aborts its listeners and permanently retires the subscription", async () => {
  const owner = document.createElement("section");
  document.body.append(owner);
  const failure = new Error("owner setup failed");
  let signal;
  let starts = 0;
  let heard = 0;
  assert.throws(
    () =>
      whileConnected(owner, (value) => {
        starts++;
        signal = value;
        document.addEventListener("failed-owner-probe", () => heard++, {
          signal,
        });
        throw failure;
      }),
    (error) => error === failure,
  );
  assert.equal(signal.aborted, true);
  document.dispatchEvent(new Event("failed-owner-probe"));
  assert.equal(heard, 0);
  await mutate(() => owner.remove());
  await mutate(() => document.body.append(owner));
  assert.equal(starts, 1);
  owner.remove();
});

test("owner frames coalesce calls and keep pending work through a same-batch move", async () => {
  const owner = document.createElement("section");
  const holder = document.createElement("div");
  document.body.append(owner, holder);
  let paints = 0;
  const schedule = frameFor(owner, () => paints++);
  schedule();
  schedule();
  await mutate(() => holder.append(owner));
  schedule();
  await renderFrame();
  assert.equal(paints, 1);
  schedule();
  await renderFrame();
  assert.equal(paints, 2);
  owner.remove();
  holder.remove();
});

test("the owners of queued paints are named until each paint runs or departs", async () => {
  const painted = document.createElement("section");
  const departing = document.createElement("section");
  document.body.append(painted, departing);
  const paint = frameFor(painted, () => {});
  const leave = frameFor(departing, () => {});
  paint();
  paint();
  leave();
  assert.deepEqual(paintsAsked(), [painted, departing]);
  await mutate(() => departing.remove());
  assert.deepEqual(paintsAsked(), [painted]);
  await renderFrame();
  assert.deepEqual(paintsAsked(), []);
  painted.remove();
});

test("departure cancels queued rendering and reconnection accepts fresh work", async () => {
  const owner = document.createElement("section");
  document.body.append(owner);
  // Only this frame's own job: the runtime queues other work on any mutation.
  const phases = [];
  const own = new Set();
  let scheduling = false;
  const stop = observeQueuedWork((phase, job) => {
    if (scheduling && phase === "enqueue") own.add(job);
    if (own.has(job)) phases.push(phase);
  });
  let paints = 0;
  const frame = frameFor(owner, () => paints++);
  const schedule = () => {
    scheduling = true;
    try {
      frame();
    } finally {
      scheduling = false;
    }
  };
  try {
    schedule();
    await mutate(() => owner.remove());
    assert.deepEqual(phases, ["enqueue", "cancel"]);
    schedule();
    assert.deepEqual(phases, ["enqueue", "cancel"]);
    await mutate(() => document.body.append(owner));
    await renderFrame();
    assert.equal(paints, 0);
    schedule();
    await renderFrame();
    assert.equal(paints, 1);
  } finally {
    stop();
    owner.remove();
  }
});

test("a frame refuses to paint after removal even before departure delivery", async () => {
  const owner = document.createElement("section");
  document.body.append(owner);
  let paints = 0;
  let departed = false;
  const stop = whileConnected(owner, () => () => (departed = true));
  const schedule = frameFor(owner, () => paints++);
  schedule();
  owner.remove();
  assert.equal(departed, false);
  await renderFrame();
  assert.equal(paints, 0);
  stop();
});

const scrolled = (/** @type {Element} */ box) => {
  box.dispatchEvent(new window.Event("scroll"));
  box.dispatchEvent(new window.Event("scrollend"));
};

test("time spent handling input cannot settle a scroll before its first draw", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const box = document.createElement("div");
  startReaderScroll(box);
  now += 1000;
  await renderFrame();
  await renderFrame();
  assert.equal(readerScrolls(box), true);
  now += 1000;
  await renderFrame();
  assert.equal(readerScrolls(box), false);
});

test("a key's sequence waits for the move the browser owes it, unless a listener took the key", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  let top = 0;
  const box = document.createElement("div");
  Object.defineProperty(box, "scrollTop", { get: () => top });
  const key = new window.KeyboardEvent("keydown", { key: " ", cancelable: true });
  startReaderScroll(box, undefined, key);
  await renderFrame();
  now += 500;
  await renderFrame();
  await renderFrame();
  assert.equal(readerScrolls(box), true);
  // The late move is the reader's, and the spell counts from it.
  top = 240;
  box.dispatchEvent(new window.Event("scroll"));
  await renderFrame();
  now += 100;
  await renderFrame();
  await renderFrame();
  assert.equal(readerScrolls(box), false);
  // A key a listener took owes no move, so the spell ends its sequence.
  const taken = new window.KeyboardEvent("keydown", { key: " ", cancelable: true });
  taken.preventDefault();
  startReaderScroll(box, undefined, taken);
  await renderFrame();
  now += 100;
  await renderFrame();
  await renderFrame();
  assert.equal(readerScrolls(box), false);
  // Past OWED_MS, a move that never came ends the sequence too.
  startReaderScroll(box, undefined, key);
  await renderFrame();
  now += 2000;
  await renderFrame();
  await renderFrame();
  assert.equal(readerScrolls(box), false);
});

test("a key at the edge it heads for owes no move, so the spell ends its sequence", async (t) => {
  const { aimScroll } = await import("/runtime/dom/scrolling.js");
  let now = 0;
  t.mock.method(performance, "now", () => now);
  let top = 900;
  const box = document.createElement("div");
  Object.defineProperties(box, {
    scrollTop: { get: () => top },
    scrollHeight: { get: () => 1000 },
    clientHeight: { get: () => 100 },
  });
  for (const [key, at] of [
    ["End", 900],
    ["Home", 0],
  ]) {
    top = at;
    aimScroll(box, new window.KeyboardEvent("keydown", { key }));
    await renderFrame();
    now += 100;
    await renderFrame();
    await renderFrame();
    assert.equal(readerScrolls(box), false, `${key} waited for a move`);
  }
});

test("an instant write reaches a box only where it moves it, and a stop writes where it stands", () => {
  /** @param {number} low @param {number} high @param {number} at */
  const scroller = (low, high, at) => {
    const box = document.createElement("div");
    document.body.append(box);
    /** @type {number[]} */
    const writes = [];
    let top = at;
    Object.defineProperties(box, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 100 + high - low },
      clientWidth: { value: 100 },
      scrollWidth: { value: 100 },
      scrollLeft: { value: 0 },
      scrollTop: { get: () => top },
      scrollTo: {
        value: (/** @type {ScrollToOptions} */ { top: to = top }) => {
          writes.push(to);
          top = Math.min(Math.max(to, low), high);
        },
      },
    });
    return { box, writes };
  };
  // At its end, a box takes no write that would leave it there, clamped or a pixel short.
  const ended = scroller(0, 300, 300);
  setScroll(ended.box, { top: 300.4 });
  setScroll(ended.box, { top: 1000 });
  assert.deepEqual(ended.writes, []);
  setScroll(ended.box, { top: 250 });
  assert.deepEqual(ended.writes, [250]);
  ended.box.remove();
  // Off zero, the side the box stands on is the side it scrolls on.
  const reversed = scroller(-300, 0, -300);
  setScroll(reversed.box, { top: -1000 });
  setScroll(reversed.box, { top: 0 });
  assert.deepEqual(reversed.writes, [0]);
  reversed.box.remove();
  // While the browser drives a scroll in the box, an invalidated position still writes
  // nothing, and only a stop writes where the box stands, smoothly and then at once,
  // which leaves it the script's.
  const moving = scroller(0, 300, 120);
  moving.box.dispatchEvent(new window.Event("scroll"));
  assert.equal(browserScrolls(moving.box), true);
  assert.equal(readerScrolls(moving.box), false);
  setScroll(moving.box, { top: moving.box.scrollTop });
  assert.deepEqual(moving.writes, []);
  stopWhereItStands(moving.box);
  assert.deepEqual(moving.writes, [120, 120]);
  assert.equal(browserScrolls(moving.box), false);
  moving.box.dispatchEvent(new window.Event("scrollend"));
  // The reader's input makes the box the browser's, and the reader's, before it moves,
  // and the end of a scroll heard while it still stands where the input found it ends
  // nothing of theirs.
  startReaderScroll(moving.box);
  assert.equal(browserScrolls(moving.box), true);
  assert.equal(readerScrolls(moving.box), true);
  moving.box.dispatchEvent(new window.Event("scrollend"));
  assert.equal(browserScrolls(moving.box), true);
  assert.equal(readerScrolls(moving.box), true);
  moving.box.scrollTo({ top: 60 });
  moving.box.dispatchEvent(new window.Event("scrollend"));
  assert.equal(browserScrolls(moving.box), false);
  assert.equal(readerScrolls(moving.box), false);
  // Where the browser may have applied a wheel's scroll before the wheel was heard, as
  // Chromium can, a wheel the box moved the way of found it where the page last heard
  // it, so the end of that scroll ends the reader's sequence.
  scrolled(moving.box);
  moving.box.scrollTo({ top: 200 });
  startReaderScroll(moving.box, { deltaY: 100, deltaX: 0 });
  assert.equal(browserScrolls(moving.box), true);
  moving.box.dispatchEvent(new window.Event("scrollend"));
  assert.equal(browserScrolls(moving.box), false);
  // A wheel up can't have carried the box down, so a move down the page has yet to hear
  // of was a script's, and the wheel found the box where it stands: that move's
  // `scrollend` ends nothing of the reader's.
  scrolled(moving.box);
  moving.box.scrollTo({ top: 260 });
  startReaderScroll(moving.box, { deltaY: -100, deltaX: 0 });
  scrolled(moving.box);
  assert.equal(readerScrolls(moving.box), true);
  moving.box.scrollTo({ top: 160 });
  scrolled(moving.box);
  assert.equal(readerScrolls(moving.box), false);
  // A key's scroll comes after the key, so the key found the box where it stands, even
  // where a script's write put it there unheard: that write's own `scroll` and
  // `scrollend` end nothing of the reader's, and the end of the key's scroll does.
  moving.box.scrollTo({ top: 100 });
  startReaderScroll(moving.box);
  scrolled(moving.box);
  assert.equal(readerScrolls(moving.box), true);
  moving.box.scrollTo({ top: 40 });
  scrolled(moving.box);
  assert.equal(readerScrolls(moving.box), false);
  moving.box.remove();
  // A script's pan across, unheard, then Chromium's move up before a wheel up: the box
  // moved the wheel's way along the axis it moves on, so that move stays the wheel's own,
  // and that scroll's end ends the reader's sequence.
  const wide = document.createElement("div");
  document.body.append(wide);
  wide.scrollTop = 300;
  scrolled(wide);
  wide.scrollLeft = 200;
  wide.scrollTop = 240;
  startReaderScroll(wide, { deltaY: -60, deltaX: 0 });
  scrolled(wide);
  assert.equal(readerScrolls(wide), false);
  wide.remove();
});

test("a wheel starts from the heard offset only where the box moved its way", () => {
  /** @param {number} height */
  const scroller = (height) => {
    const box = document.createElement("div");
    document.body.append(box);
    const extent = { height };
    Object.defineProperties(box, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => extent.height },
    });
    return { box, extent };
  };
  // A box that grew under a reader at its end, with no scroll to say so: a wheel down
  // heard before it moves the box found it as far from its end as it now stands, so the
  // wheel's own scroll, which takes the box to its new end, ends at its `scrollend`.
  const grown = scroller(400);
  grown.box.scrollTop = 300;
  scrolled(grown.box);
  grown.extent.height = 450;
  startReaderScroll(grown.box, { deltaY: 100, deltaX: 0 });
  grown.box.scrollTop = 350;
  scrolled(grown.box);
  assert.equal(readerScrolls(grown.box), false);
  grown.box.remove();
  // A script's jump down and across, unheard, then a wheel up with a little drift across:
  // the wheel can't have carried the box down, so it found the box where it stands on
  // both axes, and the jump's own `scrollend` ends nothing of the reader's.
  const diagonal = document.createElement("div");
  document.body.append(diagonal);
  diagonal.scrollTop = 300;
  scrolled(diagonal);
  diagonal.scrollTop = 400;
  diagonal.scrollLeft = 100;
  startReaderScroll(diagonal, { deltaY: -100, deltaX: 5 });
  scrolled(diagonal);
  assert.equal(readerScrolls(diagonal), true);
  diagonal.scrollTop = 200;
  scrolled(diagonal);
  assert.equal(readerScrolls(diagonal), false);
  diagonal.remove();
  // A reader panned across a rolling log, then a wheel straight up as the log drops its
  // widest row: the browser carries the box up and back across with the row, keeping its
  // end where it stood, and the page has yet to hear of either move. The wheel explains
  // the move up but not the one across, so it found the box at the heard offset from the
  // top and where it stands across, and the prune's own `scrollend` ends nothing of the
  // reader's; the wheel's own scroll does.
  const pruned = scroller(600);
  pruned.box.scrollTop = 300;
  pruned.box.scrollLeft = 50;
  scrolled(pruned.box);
  pruned.extent.height = 560;
  pruned.box.scrollTop = 260;
  pruned.box.scrollLeft = 30;
  startReaderScroll(pruned.box, { deltaY: -100, deltaX: 0 });
  scrolled(pruned.box);
  assert.equal(readerScrolls(pruned.box), true);
  pruned.box.scrollTop = 160;
  scrolled(pruned.box);
  assert.equal(readerScrolls(pruned.box), false);
  pruned.box.remove();
});

test("a glide holds its scroll open until it lands, and lands past what moves the box meanwhile", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const frame = (/** @type {number} */ ms) => {
    now += ms;
    return renderFrame();
  };
  const box = document.createElement("div");
  document.body.append(box);
  Object.defineProperties(box, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 1000 },
  });
  box.scrollTo = (/** @type {ScrollToOptions} */ { top = 0 }) => {
    box.scrollTop = top;
  };
  let ends = 0;
  const stop = watchScrollEnds((at) => {
    if (at === box) ends++;
  });
  setScroll(box, { top: 100 });
  glideTo(box, 400);
  // The write before the glide ends while it runs, and the glide's first frames come
  // late, as where the page draws a card for the same key.
  box.dispatchEvent(new window.Event("scrollend"));
  await frame(500);
  assert.equal(box.scrollTop, 100);
  await frame(500);
  const passing = box.scrollTop;
  assert.ok(passing > 100 && passing < 400, String(passing));
  // Content above draws 40px taller, and scroll anchoring carries the box along.
  box.scrollTop += 40;
  scrolled(box);
  assert.equal(ends, 0);
  for (let drawn = 0; drawn < 4; drawn++) await frame(500);
  assert.equal(box.scrollTop, 440);
  scrolled(box);
  assert.equal(ends, 1);
  stop();
  box.remove();
});

test("a glide lands at its destination when a scroll moves the box meanwhile", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const frame = () => {
    now += 500;
    return renderFrame();
  };
  const box = document.createElement("div");
  document.body.append(box);
  Object.defineProperties(box, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 1000 },
  });
  box.scrollTo = (/** @type {ScrollToOptions} */ { top = 0 }) => {
    box.scrollTop = top;
  };
  // How far down the box's content the destination stands.
  let standsAt = 400;
  setScroll(box, { top: 300 });
  glideTo(box, 400, () => standsAt - box.scrollTop);
  // Firefox puts the page back where a stop found it, frames after the stop.
  box.scrollTop = 100;
  scrolled(box);
  await frame();
  await frame();
  // Content above draws 40px taller, and scroll anchoring carries the box along.
  standsAt += 40;
  box.scrollTop += 40;
  scrolled(box);
  for (let drawn = 0; drawn < 5; drawn++) await frame();
  assert.equal(box.scrollTop, 440);
  box.remove();
});

test("a glide whose destination turns out nearer than planned never leaves it", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const frame = () => {
    now += 16;
    return renderFrame();
  };
  const box = document.createElement("div");
  document.body.append(box);
  Object.defineProperties(box, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 1000 },
  });
  /** @type {number[]} */
  const drawn = [];
  box.scrollTo = (/** @type {ScrollToOptions} */ { top = 0 }) => {
    box.scrollTop = top;
    drawn.push(top);
  };
  // What the key does on arriving, as focus landing does, changes how far there is to go:
  // for the first box nothing, for the second less than half.
  for (const [standsAt, planned] of [
    [300, 310],
    [340, 400],
  ]) {
    setScroll(box, { top: 300 });
    drawn.length = 0;
    let to = planned;
    glideTo(box, planned, () => to - box.scrollTop);
    to = standsAt;
    for (let at = 0; at < 14; at++) await frame();
    assert.equal(box.scrollTop, standsAt);
    assert.deepEqual(
      drawn,
      drawn.toSorted((a, b) => a - b),
    );
    assert.ok(
      drawn.every((top) => top >= 300 && top <= standsAt),
      String(drawn),
    );
  }
  box.remove();
});

test("the runtime's own write is heard as it is made, and another script's by its events", () => {
  const box = document.createElement("div");
  document.body.append(box);
  Object.defineProperties(box, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 400 },
  });
  /** @type {(Element | null)[]} */
  const told = [];
  /** @type {Element[]} */
  const ended = [];
  const stops = [
    watchScrolls((at) => told.push(at)),
    watchScrollEnds((at) => ended.push(at)),
  ];
  const scroll = () => box.dispatchEvent(new window.Event("scroll"));
  const end = () => box.dispatchEvent(new window.Event("scrollend"));
  try {
    // Another script's write is told by the `scroll` event the browser sends for it,
    // from which the box is the browser's, and its `scrollend` ends the scroll. Nothing
    // waits for it to be drawn.
    const drawn = scrollDrawn();
    box.scrollTop = 40;
    assert.deepEqual(told, []);
    scroll();
    assert.deepEqual(told, [box]);
    assert.equal(browserScrolls(box), true);
    assert.equal(scrollDrawn(), drawn);
    end();
    assert.deepEqual(ended, [box]);
    // The runtime's own write is told as it is made, the box stays the runtime's at the
    // write's own events, and readers of the whole scene wait for it to be drawn.
    told.length = 0;
    ended.length = 0;
    setScroll(box, { top: 90 });
    assert.deepEqual(told, [box]);
    assert.notEqual(scrollDrawn(), null);
    scroll();
    assert.equal(browserScrolls(box), false);
    end();
    assert.deepEqual(ended, [box]);
  } finally {
    for (const stop of stops) stop();
    box.remove();
  }
});
