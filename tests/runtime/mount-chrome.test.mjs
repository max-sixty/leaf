/* How the runtime draws a view of its own chrome (`mountChrome`, readings/effect-root.js):
   drawn at once into the node the runtime gives it from its props atom, and in the flush
   on each atom update, each view its own root whose events reach only its owner, keeping
   the user's place across each draw, put away by `close`, and, where the view fails, an
   empty box in its place with the failure reported, so the page goes on without it;
   and that a presentation region whose paint updates a view commits with that draw. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  Atom,
  AtomRegistry,
  BrowserHost,
  Cause,
  Command,
  Component,
  Context,
  Effect,
  Exit,
  Fiber,
  Html,
  HtmlCommand,
  Layer,
  MessageLog,
  Mount,
  Schema,
  Scope,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { focusDestination, onCurrentLocation } from "/runtime/dom/focus.js";
import { closeLayer } from "/runtime/dom/focus-layers.js";
import { isNode } from "/runtime/lib/shadow-tree.js";
import {
  createPresentationCoordinator,
  createDocumentPass,
} from "/runtime/base/presentation.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import {
  buildDocumentBaseLayer,
  captureDocumentEntry,
  getService,
  provideDocumentLayer,
} from "/runtime/base/document-context.js";
import { aboutOpening } from "/runtime/panel/page-about.js";
import {
  acquireEnvironment,
  coreServicesLayer,
  mountDocument,
} from "/runtime/document-root.js";
import {
  pageBodyAttributesAtom,
  pageSourceAtom,
  sealed,
} from "/runtime/state/page-source.js";
import { LayerClient } from "/runtime/transport/layer-client.js";
import { Errors, errorsAtom } from "/runtime/transport/errors.js";
import {
  Adopt,
  mountChrome,
  mountRoot,
  withDevToolsFrame,
} from "/runtime/readings/effect-root.js";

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
    const props = createStateAtom({ count });
    const view = mountChrome(Count, box, props.atom, {
      onEmit: (event) => heard.push(event),
    });
    t.after(() => {
      view.close();
      props.dispose();
    });
    return { box, heard, props, view };
  };
  const one = mount(3);
  const two = mount(5);
  assert.equal(one.box.querySelector(".count")?.textContent, "3");

  one.props.set({ count: 4 });
  assert.equal(one.box.querySelector(".count")?.textContent, "3");
  await one.view.committed();
  assert.equal(one.box.querySelector(".count")?.textContent, "4");
  await one.view.committed();
  await one.view.send(CountMessage.Pressed());
  assert.deepEqual(one.heard, [{ _tag: "Pressed", count: 4 }]);
  assert.deepEqual(two.heard, []);

  // Two updates in one task commit as one, the later one's props.
  one.props.set({ count: 6 });
  const earlier = one.view.committed();
  one.props.set({ count: 7 });
  await one.view.committed();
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
  const props = createStateAtom({ words: ["first"] });
  const view = mountChrome(Written, box, props.atom);
  t.after(() => {
    view.close();
    props.dispose();
  });
  await view.committed();
  const words = () => [...box.querySelectorAll("p")].map((p) => p.textContent);
  // A Mount given new args, and one a new row starts, as a thread's message words are
  // written (records/thread/transcript.ts, `Words`), have written by then, so what
  // reads the draw reads their words.
  props.set({ words: ["second"] });
  await view.committed();
  assert.deepEqual(words(), ["second"]);
  props.set({ words: ["third", "fourth"] });
  await view.committed();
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
  const props = createStateAtom({ names: ["a", "b"] });
  const view = mountChrome(Rows, box, props.atom, { keep: { standIns: [after] } });
  t.after(() => {
    view.close();
    props.dispose();
    box.remove();
    after.remove();
  });
  const row = (name) => box.querySelector(`[data-name="${name}"]`);
  focusDestination(row("b"), "move");

  props.set({ names: ["a", "b", "c"] });
  await view.committed();
  assert.equal(document.activeElement, row("b"));

  props.set({ names: ["a"] });
  await view.committed();
  assert.equal(document.activeElement, after);

  // A view closed before its draw commits holds nothing: the draw never comes.
  focusDestination(row("a"), "move");
  props.set({ names: [] });
  const closed = view.committed();
  view.close();
  await closed;
  assert.notEqual(document.activeElement, after);
});

test("a draw that takes the user's control away hands them on, though a closing dialog put them on the box meanwhile", async (t) => {
  const box = document.createElement("div");
  box.tabIndex = 0;
  const after = document.createElement("button");
  document.body.append(box, after);
  const props = createStateAtom({ names: ["a", "b"] });
  const view = mountChrome(Rows, box, props.atom, { keep: { standIns: [after] } });
  t.after(() => {
    view.close();
    props.dispose();
    box.remove();
    after.remove();
  });
  focusDestination(box.querySelector('[data-name="b"]'), "move");
  props.set({ names: ["a"] });
  const drawn = view.committed();
  // A dialog closing hands focus back to the box that opened it, which is the dialog's
  // own move and no newer word than the hold's.
  closeLayer(() => box.focus());
  assert.equal(document.activeElement, box);
  await drawn;
  assert.equal(document.activeElement, after);
});

test("a draw inside the control the user is on keeps them there without asking whether it is drawn", async (t) => {
  // As a comment box's placeholder view is drawn inside the field the user types in.
  const field = document.createElement("div");
  field.tabIndex = 0;
  document.body.append(field);
  const props = createStateAtom({ count: 1 });
  const view = mountChrome(Count, field, props.atom);
  t.after(() => {
    view.close();
    props.dispose();
    field.remove();
  });
  focusDestination(field, "move");
  // A check of whether the field is drawn, after the draw wrote to the page, lays the
  // page out again in the task.
  let checked = 0;
  field.checkVisibility = function (...options) {
    checked += 1;
    return Element.prototype.checkVisibility.apply(this, options);
  };

  props.set({ count: 2 });
  await view.committed();
  assert.equal(field.querySelector(".count")?.textContent, "2");
  assert.equal(document.activeElement, field);
  assert.equal(checked, 0);

  // A field moved while its view draws has lost the user's focus, and gets it back.
  const elsewhere = document.createElement("section");
  document.body.append(elsewhere);
  t.after(() => elsewhere.remove());
  props.set({ count: 3 });
  const moved = view.committed();
  elsewhere.append(field);
  assert.notEqual(document.activeElement, field);
  await moved;
  assert.equal(document.activeElement, field);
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
  const held = mountChrome(Held, box, Atom.make({}));
  // Its Mount has started.
  await Promise.resolve();
  held.close();
  const next = mountChrome(Count, box, Atom.make({ count: 1 }));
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
  const view = mountChrome(Count, box, Atom.make({ count: -1 }), {
    onFailure: () => (failures += 1),
  });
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
  const props = createStateAtom({ count: 1 });
  const view = mountChrome(Count, box, props.atom, {
    onEmit: (event) => {
      heard.push(event);
      if (heard.length === 1) throw new Error("the owner's own defect");
    },
  });
  t.after(() => {
    view.close();
    props.dispose();
  });
  void view.send(CountMessage.Pressed());
  assert.deepEqual(
    reported.map((error) => error.message),
    ["the owner's own defect"],
  );
  props.set({ count: 2 });
  await view.send(CountMessage.Pressed());
  assert.equal(box.querySelector(".count")?.textContent, "2");
  assert.deepEqual(heard, [
    { _tag: "Pressed", count: 1 },
    { _tag: "Pressed", count: 2 },
  ]);
});

test("roots in the same document share one AtomRegistry, while another document gets its own", (t) => {
  const seen = [];
  const ReadRegistry = Mount.make("Test.readRegistry", { args: {} }, () =>
    Effect.gen(function* () {
      seen.push(yield* AtomRegistry.AtomRegistry);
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
    view: (h) => h.span.onMount(ReadRegistry({})),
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
  const view = mountChrome(Focusable, box, Atom.make({}));
  t.after(() => {
    view.close();
    box.remove();
  });
  const seen = [];
  const stop = onCurrentLocation((node, cause) => seen.push([node, cause]));
  t.after(stop);
  const target = box.querySelector(".target");
  const focusCalls = [];
  const originalFocus = target.focus.bind(target);
  target.focus = (options) => {
    focusCalls.push(options);
    return originalFocus(options);
  };
  await view.send(FocusMsg.Go());
  assert.equal(document.activeElement, target);
  assert.deepEqual(seen, [[target, "move"]]);
  assert.deepEqual(focusCalls, [{ preventScroll: true, focusVisible: true }]);
});

test("mountChrome compares DOM nodes in props by reference without walking getters", async (t) => {
  const NodeView = Html.component({
    name: "NodeView",
    props: Schema.Struct({
      label: Schema.String,
      items: Schema.Array(Schema.Struct({ node: Schema.declare(isNode) })),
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
  // Keep `label` constant so Effect UI must compare `items` structurally.
  const props = createStateAtom({ label: "same", items: [{ node: first }] });
  const view = mountChrome(NodeView, box, props.atom);
  t.after(() => {
    view.close();
    props.dispose();
  });
  assert.equal(box.querySelector(".node-view")?.textContent, "same:one");
  props.set({ label: "same", items: [{ node: second }] });
  await view.committed();
  assert.equal(box.querySelector(".node-view")?.textContent, "same:two");
});

test("mountChrome chains a follow-up draw triggered during focus restoration", async (t) => {
  const box = document.createElement("div");
  const after = document.createElement("button");
  document.body.append(box, after);
  const props = createStateAtom({ names: ["a", "b"] });
  const view = mountChrome(Rows, box, props.atom, {
    keep: { standIns: [after] },
  });
  let triggered = false;
  const stop = onCurrentLocation((node) => {
    if (node === after && !triggered) {
      triggered = true;
      props.set({ names: ["a", "final"] });
    }
  });
  t.after(() => {
    stop();
    view.close();
    props.dispose();
    box.remove();
    after.remove();
  });

  focusDestination(box.querySelector('[data-name="b"]'), "move");

  props.set({ names: ["a"] });
  await view.committed();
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
  const pipeline = createDocumentPass({ stages: ["margin"] });
  const box = document.createElement("div");
  const props = createStateAtom({ count: 0 });
  const view = mountChrome(Count, box, props.atom);
  t.after(() => {
    view.close();
    props.dispose();
  });
  const margin = pipeline.stage({
    stage: "margin",
    attach: () => coordinator.attach("margin"),
    paint: (count) => void props.set({ count }),
  });
  void margin.claim(1);
  const waited = margin.committed().then(() => box.textContent);
  coordinator.seal(publication);
  assert.equal(await waited, "1");
  void margin.claim(2);
  await Promise.resolve();
  assert.equal(await margin.committed().then(() => box.textContent), "2");
});

test("mountRoot provides attached DevTools MessageLog and BrowserHost.Controllables", async (t) => {
  const devTags = [];
  const registered = [];
  const unregistered = [];
  const devToolsLayer = Layer.mergeAll(
    Layer.succeed(MessageLog, {
      enabled: true,
      record: (entry) => devTags.push(entry._tag),
    }),
    Layer.succeed(BrowserHost.Controllables, {
      register: (root) => {
        registered.push(root);
        return () => unregistered.push(root);
      },
    }),
  );
  const doc = document.implementation.createHTMLDocument("devtools");
  t.after(provideDocumentLayer(doc, withDevToolsFrame(doc, devToolsLayer)));
  const scope = Scope.makeUnsafe();
  const box = doc.createElement("div");
  doc.body.append(box);
  t.after(() => {
    Effect.runSync(Scope.close(scope, Exit.void));
    box.remove();
  });

  const root = Effect.runSync(
    mountRoot(Count, { count: 1 }, box, { key: "devtools" }).pipe(Scope.provide(scope)),
  );
  root.send(CountMessage.Pressed());
  assert.ok(devTags.includes("Mounted"), "DevTools layer records mount");
  assert.ok(devTags.includes("Update"), "DevTools layer records updates");
  assert.equal(registered.length, 1, "DevTools layer registers controllable root");
  const owner = BrowserHost.instanceAt(registered[0], box.firstElementChild);
  assert.equal(
    owner?.component,
    "Count",
    "BrowserHost.instanceAt resolves mounted DOM",
  );

  Effect.runSync(Scope.close(scope, Exit.void));
  assert.equal(unregistered.length, 1, "closing scope unregisters controllable root");
});

test("mountChrome follows a derived props atom, runs latest, and waits across Atom.batch", async (t) => {
  const box = document.createElement("div");
  document.body.append(box);
  const count = createStateAtom(1);
  let commits = 0;
  const heard = [];
  const propsAtom = Atom.make((get) => ({ count: get(count.atom) }));
  const view = mountChrome(Count, box, propsAtom, {
    onEmit: (event) => heard.push(event),
    latest: () => {
      commits += 1;
    },
  });
  t.after(() => {
    view.close();
    count.dispose();
    box.remove();
  });

  // Initial mount draws synchronously from the atom's starting value.
  assert.equal(box.querySelector(".count")?.textContent, "1");
  assert.equal(commits, 0);

  // Reactive updates commit on the flush and invoke latest once.
  count.set(2);
  await view.committed();
  assert.equal(box.querySelector(".count")?.textContent, "2");
  assert.equal(commits, 1);

  // committed() called inside Atom.batch waits for the batch-exit flush and latest().
  let batchCommitted;
  Atom.batch(() => {
    count.set(3);
    count.set(4);
    batchCommitted = view.committed();
  });
  await batchCommitted;
  assert.equal(box.querySelector(".count")?.textContent, "4");
  assert.equal(commits, 2);

  // Closing removes the view and unsubscribes from the props atom.
  view.close();
  assert.equal(box.querySelector(".count"), null);
  count.set(5);
  await Promise.resolve();
  assert.equal(commits, 2);
  assert.deepEqual(heard, []);
});

test("Adopt keeps adopted leading nodes when the element's own drawn children clear", async (t) => {
  const AdoptedView = Html.component({
    name: "AdoptedView",
    props: Schema.Struct({
      node: Schema.declare(isNode),
      extras: Schema.Array(Schema.String),
    }),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      h.div
        .class("adopt-box")
        .onMount(Adopt({ nodes: [h.props.node] }))
        .children(h.props.extras.map((text) => h.span.key(text).children(text))),
  });

  const adopted = document.createElement("em");
  adopted.textContent = "kept";
  const box = document.createElement("div");
  const props = createStateAtom({ node: adopted, extras: ["a", "b"] });
  const view = mountChrome(AdoptedView, box, props.atom);
  t.after(() => {
    view.close();
    props.dispose();
  });
  const host = box.querySelector(".adopt-box");
  assert.equal(host?.firstChild, adopted);
  assert.equal(host?.childNodes.length, 3);

  props.set({ node: adopted, extras: [] });
  await view.committed();
  assert.equal(host?.firstChild, adopted);
  assert.equal(adopted.parentNode, host);
  assert.equal(host?.childNodes.length, 1);
});

test("Node runtime tests load Effect UI dev checks and reject duplicate sibling keys", () => {
  const DuplicateKeys = Html.component({
    name: "DuplicateKeys",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.children(h.span.key("dup"), h.span.key("dup")),
  });
  const box = document.createElement("div");
  const failures = [];
  const scope = Scope.makeUnsafe();
  try {
    Effect.runSync(
      mountRoot(DuplicateKeys, Effect.void, box, {
        fallback: (failure, h) => {
          failures.push(String(failure.cause));
          return h.span;
        },
      }).pipe(Scope.provide(scope)),
    );
  } finally {
    Effect.runSync(Scope.close(scope, Exit.void));
  }
  assert.equal(failures.length, 1);
  assert.match(failures[0], /two siblings share the key span\[dup\]/);
});

test("a gesture's Commands run in the task that handles it", async (t) => {
  const events = [];
  let laterTask = false;
  const settled = Promise.withResolvers();
  const GestureStep = Command.make("GestureStep", {}, () =>
    Effect.gen(function* () {
      events.push("command-sync");
      yield* Effect.yieldNow;
      events.push("command-yielded");
      settled.resolve();
    }).pipe(Effect.as(Component.noop)),
  );
  const Msg = UiSchema.TaggedEnum({ Clicked: {} });
  const GestureButton = Html.component({
    name: "GestureButton",
    model: Schema.Struct({ count: Schema.Number }),
    message: Msg,
  }).make({
    init: () => ({ count: 0 }),
    update: {
      Clicked: ($) => $.evolve({ count: (n) => n + 1 }).run(GestureStep.make({})),
    },
    view: (h, model) =>
      h.button.on("click", Msg.Clicked()).children(String(model.count)),
  });

  const box = document.createElement("div");
  document.body.append(box);
  const scope = Scope.makeUnsafe();
  const timer = setTimeout(() => {
    laterTask = true;
  }, 0);
  t.after(() => {
    clearTimeout(timer);
    Effect.runSync(Scope.close(scope, Exit.void));
    box.remove();
  });
  Effect.runSync(
    mountRoot(GestureButton, {}, box, { key: "gesture-task" }).pipe(
      Scope.provide(scope),
    ),
  );

  /** @type {HTMLButtonElement} */ (box.querySelector("button")).click();
  events.push("after-click");
  assert.equal(laterTask, false);
  assert.deepEqual(events, ["command-sync", "after-click"]);

  await settled.promise;
  assert.equal(laterTask, false);
  assert.equal(box.querySelector("button")?.textContent, "1");
  assert.deepEqual(events, ["command-sync", "after-click", "command-yielded"]);
});

test("mountDocument replaces parsed body, binds document context, and wires ReportAboutError to Errors", async (t) => {
  let closeDocument = () => Promise.resolve();
  t.after(() => closeDocument());
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const staleBody = document.body;
  staleBody.innerHTML = "<p>Stale pre-upgrade body</p>";
  documentRuntime.registry.set(pageBodyAttributesAtom, { "data-page-body": "live" });
  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Rendered body"] }),
  ]);

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const rootLayer = Layer.unwrap(
    Effect.gen(function* () {
      const core = yield* Layer.build(coreServicesLayer);
      return Layer.succeedContext(Context.omit(LayerClient)(core));
    }),
  );
  closeDocument = await mountDocument(rootLayer);

  assert.equal(staleBody.isConnected, false);
  assert.equal(document.body.getAttribute("data-page-body"), "live");
  assert.match(document.body.textContent ?? "", /Rendered body/);
  assert.ok(document.documentElement.querySelector(":scope > .lf-chrome"));

  const errors = getService(Errors);
  const raised = errors.raiseError("composition error");
  assert.equal(
    documentRuntime.registry
      .get(errorsAtom)
      .some((entry) => entry.message === "composition error"),
    true,
  );
  raised.clear();

  // Opening About without LayerClient fails inside AboutView and routes through ReportAboutError -> Errors.
  let unsubscribe = () => {};
  const aboutFailed = new Promise((resolve) => {
    unsubscribe = documentRuntime.registry.subscribe(errorsAtom, (entries) => {
      if (
        entries.some((entry) =>
          entry.message.startsWith("About this page could not open:"),
        )
      ) {
        unsubscribe();
        resolve();
      }
    });
  });
  t.after(() => unsubscribe());
  documentRuntime.registry.set(aboutOpening, {
    key: 1,
    intent: () => ({ active: true }),
  });
  await aboutFailed;
  assert.equal(
    documentRuntime.registry
      .get(errorsAtom)
      .some((entry) => entry.message.startsWith("About this page could not open:")),
    true,
  );
  assert.equal(documentRuntime.registry.get(aboutOpening), null);
  getService(Errors).dismissErrors();
});

test("mountDocument acquires async DevTools in the mounting Effect environment and awaits it before removing parsed body", async (t) => {
  let closeDocument = () => Promise.resolve();
  /** @type {unknown} */
  let pendingMount;
  t.after(async () => {
    if (typeof pendingMount === "function") await pendingMount();
    await closeDocument();
    if (!document.body) document.documentElement.append(document.createElement("body"));
  });
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const staleBody = document.body ?? document.createElement("body");
  if (!staleBody.isConnected) document.documentElement.append(staleBody);
  staleBody.innerHTML = "<p>Stale pre-upgrade body</p>";
  documentRuntime.registry.set(pageBodyAttributesAtom, { "data-page-body": "live" });
  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Rendered body"] }),
  ]);

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const devTags = [];
  const registered = [];
  const frameLoaded = Promise.withResolvers();
  /** @type {HTMLIFrameElement | null} */
  let frame = null;
  const asyncDevToolsLayer = withDevToolsFrame(
    document,
    Layer.effectContext(
      Effect.gen(function* () {
        const installedFrame = document.createElement("iframe");
        installedFrame.setAttribute("data-effect-ui-devtools", "");
        frame = installedFrame;
        document.body.append(installedFrame);
        yield* Effect.addFinalizer(() => Effect.sync(() => installedFrame.remove()));
        yield* Effect.promise(() => frameLoaded.promise);
        return Context.make(MessageLog, {
          enabled: true,
          record: (entry) => devTags.push(entry._tag),
        }).pipe(
          Context.add(BrowserHost.Controllables, {
            register: (root) => {
              registered.push(root);
              return () => {};
            },
          }),
        );
      }),
    ),
  );

  class BootState extends Context.Service()("leaf/TestBootState") {}
  const scope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const coreContext = buildDocumentBaseLayer(
    document,
    coreServicesLayer,
    scope,
    memoMap,
  );
  pendingMount = (async () => {
    const envContext = await acquireEnvironment(
      scope,
      memoMap,
      coreContext,
      Effect.succeed(asyncDevToolsLayer),
      (error) => {
        throw error;
      },
    );
    if (!envContext) return () => Promise.resolve();
    const rootLayer = Layer.succeed(BootState, { ready: true }).pipe(
      Layer.provideMerge(Layer.succeedContext(Context.merge(coreContext, envContext))),
    );
    return mountDocument(rootLayer, scope, memoMap);
  })();
  await Promise.resolve();
  // While DevTools iframe load is pending, the parsed body stays connected so the iframe stays live.
  assert.equal(staleBody.isConnected, true);
  assert.ok(
    frame?.isConnected,
    "DevTools iframe appends into live body while awaiting load",
  );

  frameLoaded.resolve();
  closeDocument = await pendingMount;

  assert.equal(staleBody.isConnected, false);
  assert.equal(
    document.documentElement.querySelector(":scope > iframe[data-effect-ui-devtools]"),
    frame,
  );
  assert.equal(getService(BootState).ready, true);
  assert.equal(
    registered.length,
    1,
    "DevTools Controllables attaches to LeafDocument root",
  );
  const mountedBeforeChrome = devTags.filter((tag) => tag === "Mounted").length;
  assert.ok(
    mountedBeforeChrome >= 1,
    "DevTools MessageLog attaches to LeafDocument root",
  );

  // A separately mounted chrome root (such as Page Map or Floating Panel) must inherit
  // the same DevTools preview environment on `document`.
  const chromeHost = document.createElement("div");
  document.body.append(chromeHost);
  const secondProps = createStateAtom({ count: 2 });
  const secondView = mountChrome(Count, chromeHost, secondProps.atom);
  t.after(() => {
    secondView.close();
    secondProps.dispose();
    chromeHost.remove();
  });
  assert.equal(
    registered.length,
    2,
    "DevTools Controllables attaches to subsequent mountChrome roots too",
  );
  assert.ok(
    devTags.filter((tag) => tag === "Mounted").length > mountedBeforeChrome,
    "DevTools MessageLog attaches to subsequent mountChrome roots too",
  );
});

test("lazy runtime layers attach under the root entry scope without trapping finalized root services in getService", async (t) => {
  const { ensureSampleRuntime } = await import("/runtime/host/sample.js");
  let closeDocument = () => Promise.resolve();
  t.after(async () => {
    await closeDocument();
    if (!document.body) document.documentElement.append(document.createElement("body"));
  });
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const staleBody = document.body ?? document.createElement("body");
  if (!staleBody.isConnected) document.documentElement.append(staleBody);
  documentRuntime.registry.set(pageBodyAttributesAtom, {});
  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
  ]);

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  let rootFinalized = false;
  class ProbeRootService extends Context.Service()("leaf/TestProbeRootService") {}
  const probeLayer = Layer.effect(
    ProbeRootService,
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => (rootFinalized = true)));
      return { alive: () => !rootFinalized };
    }),
  );

  const rootLayer = Layer.mergeAll(probeLayer, coreServicesLayer);
  closeDocument = await mountDocument(rootLayer);

  assert.equal(getService(ProbeRootService).alive(), true);
  // Install a lazy Layer after mount (production ensureSampleRuntime path).
  const entry = captureDocumentEntry(document);
  assert.ok(entry);
  const sampleRuntime = await Effect.runPromise(ensureSampleRuntime(entry));
  assert.equal(typeof sampleRuntime.mountSample, "function");

  await closeDocument();
  closeDocument = () => Promise.resolve();
  assert.equal(rootFinalized, true);
  assert.throws(() => getService(ProbeRootService), /Service not found/);
});

test("userViewLayer aborts native listeners and stops forkScoped heartbeat when its scope closes", async (t) => {
  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/user-view-scope/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const { userViewLayer } = await import("/runtime/panel/user-view.js");
  const { DocumentConfig, readDocumentConfig } =
    await import("/runtime/state/context.js");
  const { documentContextFor } = await import("/runtime/base/document-context.js");
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const priorCw = Object.getOwnPropertyDescriptor(
    document.documentElement,
    "clientWidth",
  );
  const priorCh = Object.getOwnPropertyDescriptor(
    document.documentElement,
    "clientHeight",
  );
  Object.defineProperty(document.documentElement, "clientWidth", {
    configurable: true,
    get: () => 1024,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    configurable: true,
    get: () => 768,
  });
  applicationState.identify(1, null, true);

  const posted = [];
  const priorFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    posted.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  };
  const restore = provideDocumentLayer(document, coreServicesLayer);
  const viewScope = Scope.makeUnsafe();
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(async () => {
    t.mock.timers.reset();
    if (priorCw)
      Object.defineProperty(document.documentElement, "clientWidth", priorCw);
    else delete (/** @type {any} */ (document.documentElement).clientWidth);
    if (priorCh)
      Object.defineProperty(document.documentElement, "clientHeight", priorCh);
    else delete (/** @type {any} */ (document.documentElement).clientHeight);
    globalThis.fetch = priorFetch;
    await Effect.runPromise(Scope.close(viewScope, Exit.void)).catch(() => {});
    window.dispatchEvent(
      Object.assign(new window.Event("pageshow"), { persisted: true }),
    );
    restore();
  });

  await Effect.runPromise(
    Layer.buildWithScope(
      userViewLayer.pipe(
        Layer.provide(Layer.succeed(DocumentConfig, readDocumentConfig(document))),
        Layer.provide(Layer.succeedContext(documentContextFor(document))),
      ),
      viewScope,
    ),
  );
  const countPosts = () =>
    posted.filter((call) => call.url.endsWith("/api/user-view")).length;

  document.dispatchEvent(new window.Event("visibilitychange"));
  t.mock.timers.tick(0);
  await setImmediate();
  const afterVisibility = countPosts();
  assert.ok(afterVisibility >= 1);

  t.mock.timers.tick(10_000);
  await setImmediate();
  const afterHeartbeat = countPosts();
  assert.ok(afterHeartbeat > afterVisibility);

  await Effect.runPromise(Scope.close(viewScope, Exit.void));
  document.dispatchEvent(new window.Event("visibilitychange"));
  window.dispatchEvent(new window.Event("pagehide"));
  t.mock.timers.tick(20_000);
  await setImmediate();
  assert.equal(countPosts(), afterHeartbeat);
});

test("deferred document-entry work rejects after root close without creating an orphan entry or crossing into a later root", async (t) => {
  const { captureDocumentEntry } = await import("/runtime/base/document-context.js");
  const { ensureSampleRuntime } = await import("/runtime/host/sample.js");
  const { arrivalsOutstanding } = await import("/runtime/readings/presentation.js");
  const { mountSample: publicMountSample } = await import("/runtime/widget-api.js");
  let closeA = () => Promise.resolve();
  let closeB = () => Promise.resolve();
  t.after(async () => {
    await closeB();
    await closeA();
    if (!document.body) document.documentElement.append(document.createElement("body"));
  });
  t.mock.method(globalThis, "reportError", () => {});
  const fetchedUrls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    fetchedUrls.push(String(input));
    return new Response(JSON.stringify({ url: "/s/1", page: "1" }), { status: 200 });
  });

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/c-race/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const resetBody = () => {
    const staleBody = document.body ?? document.createElement("body");
    if (!staleBody.isConnected) document.documentElement.append(staleBody);
    documentRuntime.registry.set(pageBodyAttributesAtom, {});
    documentRuntime.registry.set(pageSourceAtom, [
      sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
    ]);
  };

  resetBody();
  closeA = await mountDocument(coreServicesLayer);
  const entryA = captureDocumentEntry(document);
  assert.ok(entryA);

  const frame = document.createElement("iframe");
  const beforeArrivals = arrivalsOutstanding();
  const settledSample = publicMountSample(frame, {
    source: "<p>race</p>",
    signal: new AbortController().signal,
  }).then(
    () => ({ ok: true }),
    (error) => ({ ok: false, error }),
  );
  // `mountSample` starts its scoped fiber immediately so arrivals register synchronously.
  assert.ok(arrivalsOutstanding() > beforeArrivals);

  await closeA();
  closeA = () => Promise.resolve();

  // After root close with no active document entry, sample acquisition inside entryA.scope
  // interrupts cleanly rather than creating a bare fallback entry missing DocumentConfig.
  assert.equal(captureDocumentEntry(document), null);
  const closedExit = await Effect.runPromise(
    Effect.forkIn(ensureSampleRuntime(entryA), entryA.scope).pipe(
      Effect.flatMap(Fiber.await),
    ),
  );
  assert.ok(Exit.isFailure(closedExit) && Cause.hasInterruptsOnly(closedExit.cause));

  // Even after a later root B opens, deferred work bound to entryA stays closed and
  // publicMountSample started under A rejects instead of mounting onto B.
  resetBody();
  closeB = await mountDocument(coreServicesLayer);
  const entryB = captureDocumentEntry(document);
  assert.ok(entryB);
  assert.notEqual(entryB, entryA);
  const staleExit = await Effect.runPromise(
    Effect.forkIn(ensureSampleRuntime(entryA), entryA.scope).pipe(
      Effect.flatMap(Fiber.await),
    ),
  );
  assert.ok(Exit.isFailure(staleExit) && Cause.hasInterruptsOnly(staleExit.cause));

  const sampleOutcome = await settledSample;
  assert.equal(sampleOutcome.ok, false);
  assert.match(sampleOutcome.error.message, /Cannot mount sample on a closed document/);
  assert.equal(fetchedUrls.filter((url) => url.includes("/api/samples")).length, 0);

  // SampleRuntime acquisition caches on entryB without retaining duplicate finalizers.
  const sampleB = await Effect.runPromise(
    Effect.forkIn(ensureSampleRuntime(entryB), entryB.scope).pipe(
      Effect.flatMap(Fiber.await),
    ),
  );
  assert.ok(Exit.isSuccess(sampleB));
  const finalizersAfterFirst =
    entryB.scope.state._tag === "Open" ? (entryB.scope.state.finalizers?.size ?? 1) : 0;
  for (let i = 0; i < 100; i += 1) {
    const again = await Effect.runPromise(
      Effect.forkIn(ensureSampleRuntime(entryB), entryB.scope).pipe(
        Effect.flatMap(Fiber.await),
      ),
    );
    assert.ok(Exit.isSuccess(again));
    assert.equal(again.value, sampleB.value);
  }
  const finalizersAfterHundred =
    entryB.scope.state._tag === "Open" ? (entryB.scope.state.finalizers?.size ?? 1) : 0;
  assert.equal(finalizersAfterHundred, finalizersAfterFirst);
});

test("mountDocument recovers when optional mountEnv fails and reports via onError while keeping document live", async (t) => {
  let closeDocument = () => Promise.resolve();
  t.after(async () => {
    await closeDocument();
    if (!document.body) document.documentElement.append(document.createElement("body"));
  });
  t.mock.method(globalThis, "reportError", () => {});
  const logged = [];
  const reportedError = Promise.withResolvers();
  t.mock.method(console, "error", (...args) => {
    const text = args.map(String).join(" ");
    logged.push(text);
    if (text.includes("Effect UI DevTools failed to start"))
      reportedError.resolve(text);
  });
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/d-recovery/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const staleBody = document.body ?? document.createElement("body");
  if (!staleBody.isConnected) document.documentElement.append(staleBody);
  documentRuntime.registry.set(pageBodyAttributesAtom, {});
  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
  ]);

  const entryScope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const coreContext = buildDocumentBaseLayer(
    document,
    coreServicesLayer,
    entryScope,
    memoMap,
  );
  const layerClient = Context.get(coreContext, LayerClient);

  const seenErrors = [];
  const envContext = await acquireEnvironment(
    entryScope,
    memoMap,
    coreContext,
    Effect.succeed(Layer.effectDiscard(Effect.fail(new Error("devtools init failed")))),
    (error) => {
      seenErrors.push(error);
      layerClient.reportPageError(error, "Effect UI DevTools failed to start");
    },
  );
  assert.ok(envContext);
  closeDocument = await mountDocument(
    Layer.succeedContext(Context.merge(coreContext, envContext)),
    entryScope,
    memoMap,
  );

  const reportedLine = await reportedError.promise;
  assert.equal(seenErrors.length, 1);
  assert.match(seenErrors[0].message, /devtools init failed/);
  assert.equal(staleBody.isConnected, false);
  assert.match(document.body.textContent ?? "", /Body/);
  assert.equal(typeof getService(LayerClient).reportPageError, "function");
  assert.match(
    reportedLine,
    /Effect UI DevTools failed to start:.*devtools init failed/,
  );
});

test("defineElement inside rootLayer receives DevTools MessageLog when acquireEnvironment precedes mountDocument", async (t) => {
  let closeDocument = () => Promise.resolve();
  t.after(async () => {
    await closeDocument();
    if (!document.body) document.documentElement.append(document.createElement("body"));
  });
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const staleBody = document.body ?? document.createElement("body");
  if (!staleBody.isConnected) document.documentElement.append(staleBody);
  documentRuntime.registry.set(pageBodyAttributesAtom, {});
  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
  ]);

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/a-element/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const devTags = [];
  const devEnvLayer = Layer.succeedContext(
    Context.make(MessageLog, {
      enabled: true,
      record: (entry) => devTags.push(entry._tag),
    }).pipe(
      Context.add(BrowserHost.Controllables, {
        register: () => () => {},
      }),
    ),
  );
  const TestElementComponent = Html.component({
    name: "leaf/TestEnvElement",
    props: Schema.Struct({ label: Schema.String }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => h.text(h.props.label),
  });
  const TestElementLayer = BrowserHost.defineElement(
    "lf-test-env-element",
    TestElementComponent,
    { props: { label: "ok" } },
  );

  const scope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const coreContext = buildDocumentBaseLayer(
    document,
    coreServicesLayer,
    scope,
    memoMap,
  );
  const envContext = await acquireEnvironment(
    scope,
    memoMap,
    coreContext,
    Effect.succeed(devEnvLayer),
    (error) => {
      throw error;
    },
  );
  assert.ok(envContext);
  closeDocument = await mountDocument(
    TestElementLayer.pipe(
      Layer.provideMerge(Layer.succeedContext(Context.merge(coreContext, envContext))),
    ),
    scope,
    memoMap,
  );
  const beforeConnect = devTags.filter((tag) => tag === "Mounted").length;
  const el = document.createElement("lf-test-env-element");
  document.body.append(el);
  t.after(() => el.remove());

  assert.equal(el.textContent, "ok");
  assert.ok(
    devTags.filter((tag) => tag === "Mounted").length > beforeConnect,
    "defineElement custom element must record Mounted into DevTools MessageLog",
  );
});

test("suspending A's mountEnv, closing A, mounting B, and releasing A leaves B's services intact", async (t) => {
  const scopeA = Scope.makeUnsafe();
  let closeB = () => Promise.resolve();
  t.after(async () => {
    await closeB();
    await Effect.runPromise(Scope.close(scopeA, Exit.void)).catch(() => {});
    if (!document.body) document.documentElement.append(document.createElement("body"));
  });
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/b-race/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const resetBody = () => {
    const staleBody = document.body ?? document.createElement("body");
    if (!staleBody.isConnected) document.documentElement.append(staleBody);
    documentRuntime.registry.set(pageBodyAttributesAtom, {});
    documentRuntime.registry.set(pageSourceAtom, [
      sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
    ]);
  };

  class ServiceA extends Context.Service()("leaf/TestRaceServiceA") {}
  class ServiceB extends Context.Service()("leaf/TestRaceServiceB") {}
  const acquiredStarted = Promise.withResolvers();
  const gateA = Promise.withResolvers();
  let builtAfterImport = 0;

  resetBody();
  const memoA = Layer.makeMemoMapUnsafe();
  const coreA = buildDocumentBaseLayer(document, coreServicesLayer, scopeA, memoA);
  const pendingA = (async () => {
    const envA = await acquireEnvironment(
      scopeA,
      memoA,
      coreA,
      Effect.gen(function* () {
        acquiredStarted.resolve();
        yield* Effect.promise(() => gateA.promise);
        return Layer.effectContext(
          Effect.sync(() => {
            builtAfterImport += 1;
            return Context.make(MessageLog, { enabled: true, record: () => {} });
          }),
        );
      }),
      () => {},
    );
    if (!envA) return () => Promise.resolve();
    return mountDocument(
      Layer.succeed(ServiceA, { id: "A" }).pipe(
        Layer.provideMerge(Layer.succeedContext(Context.merge(coreA, envA))),
      ),
      scopeA,
      memoA,
    );
  })();
  await acquiredStarted.promise;

  // Close A while A's environment acquisition is still awaiting, then mount B.
  await Effect.runPromise(Scope.close(scopeA, Exit.void));
  resetBody();
  closeB = await mountDocument(
    Layer.mergeAll(Layer.succeed(ServiceB, { id: "B" }), coreServicesLayer),
  );
  assert.equal(getService(ServiceB).id, "B");

  // Releasing A's import gate must interrupt the scope-owned fiber before building
  // its Layer or overwriting B in documentEntries.
  gateA.resolve();
  await pendingA;
  assert.equal(builtAfterImport, 0);
  assert.equal(getService(ServiceB).id, "B");
});

test("closing-in-progress root entry rejects overlapping mountSample before registering the frame", async (t) => {
  const { captureDocumentEntry } = await import("/runtime/base/document-context.js");
  const { mountSample: publicMountSample } = await import("/runtime/widget-api.js");
  const { ensureSampleRuntime } = await import("/runtime/host/sample.js");
  let closeA = () => Promise.resolve();
  const releaseFinalizer = Promise.withResolvers();
  t.after(async () => {
    releaseFinalizer.resolve();
    await closeA();
    if (!document.body) document.documentElement.append(document.createElement("body"));
  });
  t.mock.method(globalThis, "reportError", () => {});
  const fetchedUrls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    fetchedUrls.push(String(input));
    return new Response(null, { status: 204 });
  });

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/c-closing/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const staleBody = document.body ?? document.createElement("body");
  if (!staleBody.isConnected) document.documentElement.append(staleBody);
  documentRuntime.registry.set(pageBodyAttributesAtom, {});
  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
  ]);

  closeA = await mountDocument(coreServicesLayer);
  const entryA = captureDocumentEntry(document);
  assert.ok(entryA);
  // Pre-seed the cached sample runtime and add a blocking finalizer so teardown holds
  // entryA.scope in "Closed" while publicMountSample crosses the async import boundary.
  await Effect.runPromise(
    Effect.forkIn(ensureSampleRuntime(entryA), entryA.scope).pipe(
      Effect.flatMap(Fiber.await),
    ),
  );
  Effect.runSync(
    Scope.addFinalizer(
      entryA.scope,
      Effect.promise(() => releaseFinalizer.promise),
    ),
  );

  const overlappingFrame = document.createElement("iframe");
  const overlapping = publicMountSample(overlappingFrame, {
    source: "<p>race</p>",
    signal: new AbortController().signal,
  }).then(
    () => ({ ok: true }),
    (error) => ({ ok: false, error }),
  );
  const closingPromise = closeA();
  closeA = () => closingPromise;
  try {
    assert.equal(
      captureDocumentEntry(document),
      null,
      "captureDocumentEntry must return null while root close finalizers are still running",
    );
    const closingExit = await Effect.runPromise(
      Effect.forkIn(ensureSampleRuntime(entryA), entryA.scope).pipe(
        Effect.flatMap(Fiber.await),
      ),
    );
    assert.ok(
      Exit.isFailure(closingExit) && Cause.hasInterruptsOnly(closingExit.cause),
    );

    const outcome = await overlapping;
    assert.equal(outcome.ok, false);
    assert.match(outcome.error.message, /Cannot mount sample on a closed document/);
    assert.equal(fetchedUrls.filter((url) => url.includes("/api/samples")).length, 0);

    const lateFrame = document.createElement("iframe");
    await assert.rejects(
      () =>
        publicMountSample(lateFrame, {
          source: "<p>teardown</p>",
          signal: new AbortController().signal,
        }),
      /Cannot mount sample on a closed document/,
    );
  } finally {
    releaseFinalizer.resolve();
    await closingPromise;
  }
});

test("overlay boot publishes documentEntries once and attaches MarginCard under DevTools", async (t) => {
  const { captureDocumentEntry } = await import("/runtime/base/document-context.js");
  const { chromeForeground, chromeRoot } = await import("/runtime/base/chrome.js");
  const { mountApplication } = await import("/runtime/application.js");
  const annotationRenderer =
    await import("/runtime/annotations/annotation-overlay/index.js");
  let closeDocument = () => Promise.resolve();
  t.after(async () => {
    await closeDocument();
    chromeForeground.replaceChildren();
    chromeRoot.replaceChildren();
    if (!document.body) document.documentElement.append(document.createElement("body"));
  });
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/overlay-devtools/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

  const staleBody = document.body ?? document.createElement("body");
  if (!staleBody.isConnected) document.documentElement.append(staleBody);
  documentRuntime.registry.set(pageBodyAttributesAtom, {});
  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
  ]);

  const registeredPaths = [];
  const mountedPaths = [];
  const devEnvLayer = Layer.succeedContext(
    Context.make(MessageLog, {
      enabled: true,
      record: (entry) => {
        if (entry._tag === "Mounted") mountedPaths.push(entry.path);
      },
    }).pipe(
      Context.add(BrowserHost.Controllables, {
        register: (root) => {
          registeredPaths.push(root.path);
          return () => {};
        },
      }),
    ),
  );

  const scope = Scope.makeUnsafe();
  const memoMap = Layer.makeMemoMapUnsafe();
  const coreContext = buildDocumentBaseLayer(
    document,
    coreServicesLayer,
    scope,
    memoMap,
  );
  const envContext = await acquireEnvironment(
    scope,
    memoMap,
    coreContext,
    Effect.succeed(devEnvLayer),
    (error) => {
      throw error;
    },
  );
  assert.ok(envContext);

  const source = document.createElement("body");
  source.innerHTML = "<p>Body</p>";
  const fragment = document.createDocumentFragment();
  fragment.append(...[...source.childNodes]);
  const app = mountApplication({
    initialDocument: { source, fragment, scripts: [] },
    annotationRenderer,
  });

  // Constructing application + overlay must never publish documentEntries or mount chrome early.
  assert.equal(captureDocumentEntry(document), null);
  assert.deepEqual(registeredPaths, []);
  assert.deepEqual(mountedPaths, []);

  const baseAndEnv = Context.merge(coreContext, envContext);
  closeDocument = await mountDocument(
    app.layer.pipe(Layer.provideMerge(Layer.succeedContext(baseAndEnv))),
    scope,
    memoMap,
  );
  const publishedEntry = captureDocumentEntry(document);
  assert.ok(publishedEntry);
  assert.deepEqual(registeredPaths, ["/leaf/Document[document]"]);

  chromeRoot.append(chromeForeground);
  const chrome = app.mountChrome();
  chrome.floatingPanel.mount(chromeForeground);
  app.overlay?.mount();

  assert.equal(captureDocumentEntry(document), publishedEntry);
  assert.ok(
    registeredPaths.some((path) => path.startsWith("/FloatingPanelView")),
    `FloatingPanelView must register under the single DevTools entry, got ${JSON.stringify(registeredPaths)}`,
  );
  assert.ok(
    registeredPaths.some((path) => path.startsWith("/MarginCard")),
    `MarginCard must register under the single DevTools entry, got ${JSON.stringify(registeredPaths)}`,
  );
  assert.ok(
    mountedPaths.some((path) => path.startsWith("/MarginCard")),
    `MarginCard must log Mounted into DevTools, got ${JSON.stringify(mountedPaths)}`,
  );
});
