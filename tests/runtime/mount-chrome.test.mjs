/* How the runtime draws a view of its own chrome (`mountChrome`, readings/effect-root.js):
   drawn at once into the node the runtime gives it on its first draw, and in the flush
   on each later one, each view its own root whose events reach only its owner, keeping
   the user's place across each draw, put away by `close`, and, where the view fails, an
   empty box in its place with the failure reported, so the page goes on without it;
   how an owner that draws from signals paints (`signalPaints`); and that a presentation
   region whose paint draws a view commits with that draw. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  Component,
  Effect,
  Exit,
  Html,
  HtmlCommand,
  Mount,
  Renderer,
  Schema,
  Scope,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { focusDestination, onCurrentLocation } from "/runtime/dom/focus.js";
import { SameNode } from "/runtime/lib/effect-helpers.js";
import {
  createPresentationCoordinator,
  createPresentationPipeline,
} from "/runtime/base/presentation.js";
import { mountChrome, mountRoot, signalPaints } from "/runtime/readings/effect-root.js";
import { signal } from "/vendor/signals-core.js";

const CountMessage = UiSchema.TaggedEnum({ Pressed: {} });
const CountEvent = UiSchema.TaggedEnum({ Pressed: { count: Schema.Number } });

const Count = Html.component({
  name: "Count",
  props: Schema.Struct({ count: Schema.Number }),
  model: Schema.Struct({}),
  message: CountMessage,
  events: CountEvent,
}).make({
  init: () => ({}),
  update: {
    Pressed: ($) => $.emit(CountEvent.Pressed({ count: $.props.count })),
  },
  view: (h) => {
    if (h.props.count < 0) throw new Error("no count below zero");
    return h.span.class("count").children(String(h.props.count));
  },
});

test("each chrome view draws as it mounts, updates and emits to its own owner, and closes", async (t) => {
  const mount = (count) => {
    const box = document.createElement("div");
    const heard = [];
    const view = mountChrome(Count, box, { onEmit: (event) => heard.push(event) });
    view.draw({ count });
    t.after(view.close);
    return { box, heard, view };
  };
  const one = mount(3);
  const two = mount(5);
  assert.equal(one.box.querySelector(".count")?.textContent, "3");

  const drawn = one.view.draw({ count: 4 });
  assert.equal(one.box.querySelector(".count")?.textContent, "3");
  // Code that reads the view after a draw another owner started waits on the same
  // promise, and on a settled one once no draw is pending.
  assert.equal(one.view.committed(), drawn);
  await drawn;
  assert.equal(one.box.querySelector(".count")?.textContent, "4");
  await one.view.committed();
  await one.view.send(CountMessage.Pressed());
  assert.deepEqual(one.heard, [{ _tag: "Pressed", count: 4 }]);
  assert.deepEqual(two.heard, []);

  // Two draws in one task commit as one, the later one's props.
  const earlier = one.view.draw({ count: 6 });
  await one.view.draw({ count: 7 });
  await earlier;
  assert.equal(one.box.querySelector(".count")?.textContent, "7");

  one.view.close();
  assert.equal(one.box.querySelector(".count"), null);
});

// A Mount that writes the word its args give into its element.
const Writes = Mount.make(
  "Test.writes",
  { args: { word: Schema.String } },
  (element, _args, changes) =>
    Stream.runForEach(changes, ({ word }) =>
      Effect.sync(() => {
        element.textContent = word;
      }),
    ).pipe(Effect.as(Component.noop)),
);
const Written = Html.component({
  name: "Written",
  props: Schema.Struct({ words: Schema.Array(Schema.String) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.div.children(
      h.props.words.map((word, index) =>
        h.p.key(String(index)).onMount(Writes({ word })),
      ),
    ),
});

test("a draw's promise settles once its Mounts have written what it gave them", async (t) => {
  const box = document.createElement("div");
  const view = mountChrome(Written, box);
  view.draw({ words: ["first"] });
  t.after(view.close);
  await view.committed();
  const words = () => [...box.querySelectorAll("p")].map((p) => p.textContent);
  // A Mount given new args, and one a new row starts, as a thread's message words are
  // written (records/thread/transcript.ts, `Words`), have written by then, so what
  // reads the draw reads their words.
  await view.draw({ words: ["second"] });
  assert.deepEqual(words(), ["second"]);
  await view.draw({ words: ["third", "fourth"] });
  assert.deepEqual(words(), ["third", "fourth"]);
});

const Rows = Html.component({
  name: "Rows",
  props: Schema.Struct({ names: Schema.Array(Schema.String) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.div.children(
      h.props.names.map((name) =>
        h.button.key(name).attr("data-name", name).children(name),
      ),
    ),
});

test("a draw keeps the user on their control, or hands them to the stand-in where it takes it away", async (t) => {
  const box = document.createElement("div");
  const after = document.createElement("button");
  document.body.append(box, after);
  const view = mountChrome(Rows, box, { keep: { standIns: [after] } });
  view.draw({ names: ["a", "b"] });
  t.after(() => {
    view.close();
    box.remove();
    after.remove();
  });
  const row = (name) => box.querySelector(`[data-name="${name}"]`);
  focusDestination(row("b"), "move");

  await view.draw({ names: ["a", "b", "c"] });
  assert.equal(document.activeElement, row("b"));

  await view.draw({ names: ["a"] });
  assert.equal(document.activeElement, after);

  // A view closed before its draw commits holds nothing: the draw never comes.
  focusDestination(row("a"), "move");
  const closed = view.draw({ names: [] });
  view.close();
  await closed;
  assert.notEqual(document.activeElement, after);
});

// A view whose Mount takes a while to let go, as one holding a library's element may.
const LetGo = Mount.make("LetGo", { args: {} }, () =>
  Effect.never.pipe(
    Effect.ensuring(Effect.sleep("5 millis")),
    Effect.as(Component.noop),
  ),
);
const Held = Html.component({
  name: "Held",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.span.class("held").onMount(LetGo({})),
});

test("closing a view whose cleanup waits frees its box for the next view at once", async () => {
  const box = document.createElement("div");
  const held = mountChrome(Held, box);
  await held.draw({});
  // Its Mount has started.
  await Promise.resolve();
  held.close();
  const next = mountChrome(Count, box);
  next.draw({ count: 1 });
  assert.equal(box.querySelector(".held"), null);
  assert.equal(box.querySelector(".count")?.textContent, "1");
  next.close();
});

test("a chrome view that fails stands as an empty box and is reported once", async (t) => {
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error);
  t.after(() => (globalThis.reportError = report));
  const box = document.createElement("div");
  // The owner hears of the failure in the draw that failed, as the preview does to put
  // itself away and mount its face afresh for the next reading.
  let failures = 0;
  const view = mountChrome(Count, box, { onFailure: () => (failures += 1) });
  view.draw({ count: -1 });
  t.after(view.close);
  assert.equal(failures, 1);
  // An element stands where the view would, as a caller that measures it reads one.
  assert.deepEqual(
    [...box.children].map((node) => [node.localName, node.textContent]),
    [["span", ""]],
  );
  await Promise.resolve();
  assert.deepEqual(
    reported.map((error) => error.message),
    ["no count below zero"],
  );
  assert.equal(failures, 1);
});

test("an owner whose handling of an event throws is reported, and its view stays", async (t) => {
  const reported = [];
  const report = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error);
  t.after(() => (globalThis.reportError = report));
  const box = document.createElement("div");
  const heard = [];
  const view = mountChrome(Count, box, {
    onEmit: (event) => {
      heard.push(event);
      if (heard.length === 1) throw new Error("the owner's own defect");
    },
  });
  view.draw({ count: 1 });
  t.after(view.close);
  void view.send(CountMessage.Pressed());
  assert.deepEqual(
    reported.map((error) => error.message),
    ["the owner's own defect"],
  );
  void view.draw({ count: 2 });
  await view.send(CountMessage.Pressed());
  assert.equal(box.querySelector(".count")?.textContent, "2");
  assert.deepEqual(heard, [
    { _tag: "Pressed", count: 1 },
    { _tag: "Pressed", count: 2 },
  ]);
});

test("roots in the same document share one BrowserHost renderer, while another document gets its own", (t) => {
  const seen = [];
  const ReadHost = Mount.make("Test.readHost", { args: {} }, () =>
    Effect.gen(function* () {
      const renderer = yield* Renderer.Renderer;
      seen.push(renderer.host);
      return Component.noop;
    }),
  );
  const Probe = Html.component({
    name: "HostProbe",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.span.onMount(ReadHost({})),
  });

  const mountIn = (doc, key) => {
    const scope = Scope.makeUnsafe();
    const box = doc.createElement("div");
    Effect.runSync(mountRoot(Probe, {}, box, { key }).pipe(Scope.provide(scope)));
    t.after(() => void Effect.runFork(Scope.close(scope, Exit.void)));
  };
  mountIn(document, "same-1");
  mountIn(document, "same-2");
  const other = document.implementation.createHTMLDocument("other");
  mountIn(other, "other-1");

  assert.equal(seen.length, 3);
  assert.equal(seen[0], seen[1]);
  assert.notEqual(seen[0], seen[2]);
});

test("HtmlCommand.focus on a chrome root routes through Leaf's Html.Host", async (t) => {
  const TargetRef = Html.ref("Test.focusTarget", "div");
  const FocusMsg = UiSchema.TaggedEnum({ Go: {} });
  const Focusable = Html.component({
    name: "Focusable",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: FocusMsg,
  }).make({
    init: () => ({}),
    update: {
      Go: ($) => $.run(HtmlCommand.focus(TargetRef, () => Component.noop)),
    },
    view: (h) => h.div.ref(TargetRef).class("target"),
  });
  const box = document.createElement("div");
  document.body.append(box);
  const view = mountChrome(Focusable, box);
  t.after(() => {
    view.close();
    box.remove();
  });
  const seen = [];
  const stop = onCurrentLocation((node, cause) => seen.push([node, cause]));
  t.after(stop);
  view.draw({});
  await view.send(FocusMsg.Go());
  const target = box.querySelector(".target");
  assert.equal(document.activeElement, target);
  assert.deepEqual(seen, [[target, "move"]]);
});

test("signal paints run once for the asks before them, follow what they read, and settle only the latest", async () => {
  const read = signal(0);
  const painted = [];
  const settled = [];
  const draws = [];
  const paints = signalPaints(
    () => {
      painted.push(read.value);
      const draw = Promise.withResolvers();
      draws.push(draw);
      return draw.promise;
    },
    () => settled.push(read.value),
  );
  paints.paint();
  assert.deepEqual(painted, [0]);

  // An ask, another, and a change to what the paint read come to one paint.
  paints.ask();
  paints.ask();
  read.value = 1;
  assert.deepEqual(painted, [0]);
  await Promise.resolve();
  assert.deepEqual(painted, [0, 1]);

  // The overtaken paint's draws settle nothing; the latest's settle once.
  draws[0].resolve();
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(settled, []);
  draws[1].resolve();
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(settled, [1]);

  // Stopped, the owner follows nothing it read.
  paints.stop();
  read.value = 2;
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(painted, [0, 1]);
});

test("a paint the settled work starts or asks for is still pending, and earlier paints wait for it", async () => {
  const draws = [];
  const pendingAfter = [];
  let follow = null;
  const paints = signalPaints(
    () => {
      const draw = Promise.withResolvers();
      draws.push(draw);
      return draw.promise;
    },
    () => {
      follow?.();
      follow = null;
      pendingAfter.push(paints.pending());
    },
  );
  const tick = () => new Promise((resolve) => setTimeout(resolve));
  for (const start of [() => paints.paint(), () => paints.ask()]) {
    draws.length = 0;
    pendingAfter.length = 0;
    let done = false;
    void paints.paint().then(() => (done = true));
    follow = start;
    draws[0].resolve();
    await tick();
    // The work after the first draw started another paint, so the first is not done.
    assert.deepEqual(pendingAfter, [true]);
    assert.equal(done, false);
    assert.equal(draws.length, 2);
    draws[1].resolve();
    await tick();
    assert.deepEqual(pendingAfter, [true, false]);
    assert.equal(done, true);
    assert.equal(paints.pending(), false);
  }
});

test("a paint that throws fails its promise and every paint waiting on it", async () => {
  let fail = false;
  const inside = [];
  let follow = null;
  const paints = signalPaints(
    () => {
      inside.push(paints.pending());
      if (fail) throw new Error("no paint");
      return Promise.resolve();
    },
    () => {
      follow?.();
      follow = null;
    },
  );
  // The work after the first paint asks for another, and a paint that throws takes
  // that ask over before it runs: what waits on either fails rather than waiting on.
  let waiting;
  follow = () => {
    paints.ask();
    waiting = paints.committed();
    fail = true;
    void paints.paint().catch(() => undefined);
  };
  await assert.rejects(paints.paint(), /no paint/);
  await assert.rejects(waiting, /no paint/);
  assert.deepEqual(inside, [true, true]);
  assert.equal(paints.pending(), false);
});

test("mountChrome marks DOM nodes in props for reference equality so redrawing never walks them", async (t) => {
  const NodeView = Html.component({
    name: "NodeView",
    props: Schema.Struct({
      label: Schema.String,
      items: Schema.Array(Schema.Struct({ node: SameNode })),
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      h.span
        .class("node-view")
        .children(
          `${h.props.label}:${h.props.items.map((item) => item.node.textContent).join(",")}`,
        ),
  });

  // Simulate an SVG element whose length getter throws when structurally walked.
  const first = document.createElement("span");
  first.textContent = "one";
  const second = document.createElement("span");
  second.textContent = "two";
  for (const el of [first, second]) {
    Object.defineProperty(el, "badGetter", {
      enumerable: true,
      get() {
        throw new Error("getter must not be walked by Equal.equals");
      },
    });
  }
  const box = document.createElement("div");
  const view = mountChrome(NodeView, box);
  t.after(view.close);
  // Keep `label` constant so Effect UI must compare `items` structurally.
  view.draw({ label: "same", items: [{ node: first }] });
  assert.equal(box.querySelector(".node-view")?.textContent, "same:one");
  await view.draw({ label: "same", items: [{ node: second }] });
  assert.equal(box.querySelector(".node-view")?.textContent, "same:two");
});

test("mountChrome chains a follow-up draw triggered during focus restoration", async (t) => {
  const box = document.createElement("div");
  const after = document.createElement("button");
  document.body.append(box, after);
  const view = mountChrome(Rows, box, {
    keep: { standIns: [after] },
  });
  let triggered = false;
  const stop = onCurrentLocation((node) => {
    if (node === after && !triggered) {
      triggered = true;
      void view.draw({ names: ["a", "final"] });
    }
  });
  t.after(() => {
    stop();
    view.close();
    box.remove();
    after.remove();
  });

  view.draw({ names: ["a", "b"] });
  focusDestination(box.querySelector('[data-name="b"]'), "move");

  await view.draw({ names: ["a"] });
  assert.equal(triggered, true);
  assert.deepEqual(
    [...box.querySelectorAll("button")].map((node) => node.textContent),
    ["a", "final"],
  );
});

// A region whose paint draws a view of the chrome commits with that draw: the draw's
// flush is queued in the paint, before `committed` can settle, so what waits on the
// region reads the view as the paint drew it (readings/effect-root.js, `afterDraw`).
test("a region's commit follows the chrome draws its paint started", async (t) => {
  const coordinator = createPresentationCoordinator({ reportFailure: assert.fail });
  const publication = coordinator.begin();
  const pipeline = createPresentationPipeline({ stages: ["margin"] });
  const box = document.createElement("div");
  const view = mountChrome(Count, box);
  view.draw({ count: 0 });
  t.after(view.close);
  const margin = pipeline.presenter({
    stage: "margin",
    attach: () => coordinator.attach("margin"),
    paint: (count) => void view.draw({ count }),
  });
  void margin.sync(1);
  const waited = margin.committed().then(() => box.textContent);
  coordinator.seal(publication);
  assert.equal(await waited, "1");
  void margin.sync(2);
  await Promise.resolve();
  assert.equal(await margin.committed().then(() => box.textContent), "2");
});
