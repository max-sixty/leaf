/* How a root Leaf mounts draws (readings/effect-root.js, `mountRoot`), through the view
   the tests draw alone (chrome-root.mjs, `mountChrome`): drawn at once into the node it
   is given from its props atom, and in the flush on each atom update, each view its own
   root whose events reach only its owner, keeping the user's place across each draw, put
   away by `close`, and, where the view fails, an empty box in its place with the failure
   reported; and how the document's root mounts, draws and closes (document-root.js). */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { effectTest } from "./effect-test.mjs";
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
import { onLocationChange } from "/runtime/dom/focus.js";
import { isNode } from "/runtime/shared/shadow-tree.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { documentRuntime, documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import {
  buildDocumentBaseLayer,
  captureDocumentBoundary,
} from "/runtime/base/document-context.js";
import { raiseError } from "/runtime/check-api.js";
import { openLayer } from "./open-layer.mjs";
import {
  acquireEnvironment,
  coreServicesLayer,
  mountDocument,
} from "/runtime/document-root.js";
import { pageSourceAtom, sealed } from "/runtime/state/page-source.js";

// The floating panel these roots draw in its slot: none, as a story stands in for a
// Feature's implementation (panel/panel.js, `FloatingPanel`).
const noPanel = FloatingPanel.toLayer(
  Html.component({
    name: "NoPanel",
    props: FloatingPanel.props,
    model: Schema.Null,
    message: Schema.Never,
  }).make({ init: () => null, update: ($) => $, view: (h) => h.span }),
);

// A document no host frames, whose `<html>` the author gave no `lang` or `dir`.
// What the application supplies the chrome beyond the core services: the margin's
// chrome, none here, as on a page that presents its own annotations
// (annotations/margin-chrome.js), the floating panel, none here, and anchor travel, which
// no test here asks for.
const withChrome = (layer) =>
  Layer.mergeAll(
    layer,
    noMarginChrome,
    noPanel,
    PageModes.layer,
    Layer.succeed(AnchorTravel, /** @type {any} */ ({})),
  );

const unframed = {
  authored: { lang: null, dir: null, title: "" },
  connection: undefined,
};

/** Run a scoped boot Effect on a fresh Closeable scope and return its async closer. */
async function runScopedMount(effect) {
  const scope = Scope.makeUnsafe();
  try {
    await Effect.runPromise(effect.pipe(Scope.provide(scope)));
  } catch (error) {
    await Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => {});
    throw error;
  }
  return () => Effect.runPromise(Scope.close(scope, Exit.void));
}
import { ServerClient } from "/runtime/transport/server-client.js";
import { noMarginChrome } from "/runtime/annotations/margin-chrome.js";
import { PageModes } from "/runtime/dom/page-modes.js";
import { FloatingPanel } from "/runtime/panel/panel-view.js";
import { errorsAtom } from "/runtime/transport/errors.js";
import { mountRoot, withDevToolsFrame } from "/runtime/readings/effect-root.js";
import { mountChrome } from "./chrome-root.mjs";
import { AnchorTravel } from "/runtime/records/app-services.js";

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
  // written (records/thread/transcript.ts, `MarkdownWords`), have written by then, so
  // what reads the draw reads their words.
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
    Effect.runSync(
      mountRoot(Probe, {}, box, { key }).pipe(
        Effect.provideContext(documentRuntimeFor(doc).context),
        Scope.provide(scope),
      ),
    );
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
  const stop = onLocationChange((node, cause) => seen.push([node, cause]));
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

test("a draw started before the last one committed carries its promise on to the newest draw", async (t) => {
  const box = document.createElement("div");
  document.body.append(box);
  const props = createStateAtom({ names: ["a", "b"] });
  const view = mountChrome(Rows, box, props.atom);
  t.after(() => {
    view.close();
    props.dispose();
    box.remove();
  });

  props.set({ names: ["a"] });
  const first = view.committed();
  props.set({ names: ["a", "final"] });
  await first;
  assert.deepEqual(
    [...box.querySelectorAll("button")].map((node) => node.textContent),
    ["a", "final"],
  );
});

test("a root mounted in its document's context records to the attached DevTools MessageLog and BrowserHost.Controllables", async (t) => {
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
  const env = openLayer(
    withDevToolsFrame(doc, devToolsLayer),
    documentRuntimeFor(doc).context,
  );
  t.after(() => env.close());
  const scope = Scope.makeUnsafe();
  const box = doc.createElement("div");
  doc.body.append(box);
  t.after(() => {
    Effect.runSync(Scope.close(scope, Exit.void));
    box.remove();
  });

  const root = Effect.runSync(
    mountRoot(Count, { count: 1 }, box, { key: "devtools" }).pipe(
      Effect.provideContext(env.context),
      Scope.provide(scope),
    ),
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

test("mountChrome follows a derived props atom and waits across Atom.batch", async (t) => {
  const box = document.createElement("div");
  document.body.append(box);
  const count = createStateAtom(1);
  const heard = [];
  const propsAtom = Atom.make((get) => ({ count: get(count.atom) }));
  const view = mountChrome(Count, box, propsAtom, {
    onEmit: (event) => heard.push(event),
  });
  t.after(() => {
    view.close();
    count.dispose();
    box.remove();
  });

  // Initial mount draws synchronously from the atom's starting value.
  assert.equal(box.querySelector(".count")?.textContent, "1");

  // Reactive updates commit on the flush.
  count.set(2);
  await view.committed();
  assert.equal(box.querySelector(".count")?.textContent, "2");

  // committed() called inside Atom.batch waits for the batch-exit flush.
  let batchCommitted;
  Atom.batch(() => {
    count.set(3);
    count.set(4);
    batchCommitted = view.committed();
  });
  await batchCommitted;
  assert.equal(box.querySelector(".count")?.textContent, "4");

  // Closing removes the view and unsubscribes from the props atom.
  view.close();
  assert.equal(box.querySelector(".count"), null);
  count.set(5);
  await Promise.resolve();
  assert.equal(box.querySelector(".count"), null);
  assert.deepEqual(heard, []);
});

test("runtime tests load Effect UI dev checks and reject duplicate sibling keys", () => {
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
      }).pipe(Effect.provideContext(documentRuntime.context), Scope.provide(scope)),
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
      Effect.provideContext(documentRuntime.context),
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

test("mountDocument draws the page and then the chrome into the parsed body, and binds document context", async (t) => {
  let closeDocument = () => Promise.resolve();
  t.after(() => closeDocument());
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const { body } = document;
  body.innerHTML = '\n<template id="lf-source"><p>Page source</p></template>\n';
  body.setAttribute("data-page-body", "live");
  t.after(() => body.removeAttribute("data-page-body"));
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
      return Layer.succeedContext(Context.omit(ServerClient)(core));
    }),
  );
  closeDocument = await runScopedMount(
    mountDocument(withChrome(rootLayer), unframed, Effect.void, Layer.empty),
  );

  assert.equal(document.body, body);
  assert.equal(body.getAttribute("data-page-body"), "live");
  const [drawn, chrome, ...rest] = body.childNodes;
  assert.equal(drawn?.textContent, "Rendered body");
  assert.ok(chrome instanceof Element && chrome.matches("div.lf-chrome"));
  assert.deepEqual(rest, []);

  const raised = raiseError("composition error");
  assert.equal(
    documentRuntime.registry
      .get(errorsAtom)
      .some((entry) => entry.message === "composition error"),
    true,
  );
  raised.clear();
});

test("mountDocument acquires async DevTools in the mounting Effect environment and awaits it before drawing over the parsed page", async (t) => {
  let closeDocument = () => Promise.resolve();
  /** @type {unknown} */
  let pendingMount;
  t.after(async () => {
    if (typeof pendingMount === "function") await pendingMount();
    await closeDocument();
  });
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  document.body.innerHTML = '<p id="parsed">Parsed page</p>';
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
  let bootReady = false;
  let mergedContext = null;
  pendingMount = runScopedMount(
    Effect.gen(function* () {
      const coreContext = yield* buildDocumentBaseLayer(document, coreServicesLayer);
      const envContext = yield* acquireEnvironment(
        Effect.succeed(asyncDevToolsLayer),
        (error) => {
          throw error;
        },
      ).pipe(Effect.provideContext(coreContext));
      mergedContext = Context.merge(coreContext, envContext);
      const rootLayer = Layer.succeed(BootState, { ready: true }).pipe(
        Layer.provideMerge(Layer.succeedContext(mergedContext)),
      );
      yield* mountDocument(
        withChrome(rootLayer),
        unframed,
        Effect.map(BootState, (state) => {
          bootReady = state.ready;
        }),
        Layer.empty,
      );
    }),
  );
  await Promise.resolve();
  // While the DevTools iframe loads, the parsed page stands.
  assert.ok(document.getElementById("parsed"));
  assert.ok(
    frame?.isConnected,
    "DevTools iframe appends into live body while awaiting load",
  );

  frameLoaded.resolve();
  closeDocument = await pendingMount;

  assert.equal(document.getElementById("parsed"), null);
  assert.equal(
    document.documentElement.querySelector(":scope > iframe[data-effect-ui-devtools]"),
    frame,
  );
  assert.equal(bootReady, true);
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

  // A separately mounted chrome root inherits the DevTools environment only when given
  // that context explicitly (no ambient document context leakage).
  const chromeHost = document.createElement("div");
  document.body.append(chromeHost);
  const secondProps = createStateAtom({ count: 2 });
  const secondView = mountChrome(Count, chromeHost, secondProps.atom, {
    context: mergedContext,
  });
  t.after(() => {
    secondView.close();
    secondProps.dispose();
    chromeHost.remove();
  });
  assert.equal(
    registered.length,
    2,
    "DevTools Controllables attaches to explicit-context mountChrome roots",
  );
  assert.ok(
    devTags.filter((tag) => tag === "Mounted").length > mountedBeforeChrome,
    "DevTools MessageLog attaches to explicit-context mountChrome roots",
  );
});

test("lazy runtime layers attach under the root boundary scope and release on root close", async (t) => {
  let closeDocument = () => Promise.resolve();
  t.after(async () => {
    await closeDocument();
  });
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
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
  let probeAlive = false;
  class ProbeRootService extends Context.Service()("leaf/TestProbeRootService") {}
  const probeLayer = Layer.effect(
    ProbeRootService,
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => (rootFinalized = true)));
      return { alive: () => !rootFinalized };
    }),
  );

  const rootLayer = Layer.mergeAll(probeLayer, coreServicesLayer);
  closeDocument = await runScopedMount(
    mountDocument(
      withChrome(rootLayer),
      unframed,
      Effect.map(ProbeRootService, (probe) => {
        probeAlive = probe.alive();
      }),
      Layer.empty,
    ),
  );

  assert.equal(probeAlive, true);
  // Acquire the root-owned cached SampleRuntime after mount.
  const boundary = captureDocumentBoundary(document);
  assert.ok(boundary);
  const sampleRuntime = await Effect.runPromise(boundary.sampleRuntime);
  assert.equal(typeof sampleRuntime.mountSample, "function");

  await closeDocument();
  closeDocument = () => Promise.resolve();
  assert.equal(rootFinalized, true);
  assert.equal(captureDocumentBoundary(document), null);
});

effectTest(
  "readerLayer posts on open/focus/resize, skips webdriver, and aborts listeners on scope close",
  (t) =>
    Effect.gen(function* () {
      const canonical = document.createElement("link");
      canonical.rel = "canonical";
      canonical.dataset.lfRuntime = "";
      canonical.href = "https://leaf.test/pages/reader-scope/";
      document.head.append(canonical);
      t.after(() => canonical.remove());

      const { readerLayer } = yield* Effect.promise(
        () => import("/runtime/panel/reader.js"),
      );
      const { DocumentConfig, readDocumentConfig } = yield* Effect.promise(
        () => import("/runtime/state/context.js"),
      );
      let width = 1024;
      const height = 768;
      let webdriver = false;
      const priorCw = Object.getOwnPropertyDescriptor(
        document.documentElement,
        "clientWidth",
      );
      const priorCh = Object.getOwnPropertyDescriptor(
        document.documentElement,
        "clientHeight",
      );
      const priorWebdriver = Object.getOwnPropertyDescriptor(navigator, "webdriver");
      Object.defineProperty(document.documentElement, "clientWidth", {
        configurable: true,
        get: () => width,
      });
      Object.defineProperty(document.documentElement, "clientHeight", {
        configurable: true,
        get: () => height,
      });
      Object.defineProperty(navigator, "webdriver", {
        configurable: true,
        get: () => webdriver,
      });

      const posted = [];
      const priorFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        posted.push({ url: String(url), init });
        return new Response(null, { status: 204 });
      };
      const viewScope = yield* Scope.make();
      const driverScope = yield* Scope.make();
      t.after(() => {
        if (priorCw)
          Object.defineProperty(document.documentElement, "clientWidth", priorCw);
        else delete (/** @type {any} */ (document.documentElement).clientWidth);
        if (priorCh)
          Object.defineProperty(document.documentElement, "clientHeight", priorCh);
        else delete (/** @type {any} */ (document.documentElement).clientHeight);
        if (priorWebdriver)
          Object.defineProperty(navigator, "webdriver", priorWebdriver);
        else delete (/** @type {any} */ (navigator).webdriver);
        globalThis.fetch = priorFetch;
      });
      const coreCtx = yield* Layer.build(coreServicesLayer);

      const build = (scope) =>
        Layer.buildWithScope(
          readerLayer.pipe(
            Layer.provide(Layer.succeed(DocumentConfig, readDocumentConfig(document))),
            Layer.provide(Layer.succeedContext(coreCtx)),
          ),
          scope,
        );
      const readerPosts = () =>
        posted.filter((call) => call.url.endsWith("/api/reader"));

      // A script-driven browser sends nothing.
      webdriver = true;
      yield* build(driverScope);
      yield* TestClock.adjust(500);
      window.dispatchEvent(new window.Event("focus"));
      yield* TestClock.adjust(500);
      assert.equal(readerPosts().length, 0);
      yield* Scope.close(driverScope, Exit.void);

      // A human browser posts on mount, resize, and focus, skips zero-sized viewports,
      // and stops when its scope closes.
      webdriver = false;
      yield* build(viewScope);
      yield* TestClock.adjust(300);
      assert.equal(readerPosts().length, 1);
      assert.deepEqual(JSON.parse(readerPosts()[0].init.body).viewport, {
        width: 1024,
        height: 768,
      });

      // Unallocated zero-width viewports (e.g. a sample inside a closed disclosure) send nothing.
      width = 0;
      window.dispatchEvent(new window.Event("resize"));
      yield* TestClock.adjust(300);
      assert.equal(readerPosts().length, 1);

      width = 1440;
      window.dispatchEvent(new window.Event("resize"));
      yield* TestClock.adjust(300);
      assert.equal(readerPosts().length, 2);
      assert.deepEqual(JSON.parse(readerPosts()[1].init.body).viewport, {
        width: 1440,
        height: 768,
      });

      window.dispatchEvent(new window.Event("focus"));
      yield* TestClock.adjust(300);
      assert.equal(readerPosts().length, 3);

      yield* Scope.close(viewScope, Exit.void);
      document.dispatchEvent(new window.Event("visibilitychange"));
      window.dispatchEvent(new window.Event("focus"));
      width = 800;
      window.dispatchEvent(new window.Event("resize"));
      yield* TestClock.adjust(20_000);
      assert.equal(readerPosts().length, 3);
    }),
);

test("deferred document-boundary work rejects after root close without creating an orphan boundary or crossing into a later root", async (t) => {
  const { arrivalsOutstanding } = await import("/runtime/readings/presentation.js");
  const { mountSample: publicMountSample } = await import("/runtime/leaf.js");
  let closeA = () => Promise.resolve();
  let closeB = () => Promise.resolve();
  t.after(async () => {
    await closeB();
    await closeA();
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
    documentRuntime.registry.set(pageSourceAtom, [
      sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
    ]);
  };

  resetBody();
  closeA = await runScopedMount(
    mountDocument(withChrome(coreServicesLayer), unframed, Effect.void, Layer.empty),
  );
  const boundaryA = captureDocumentBoundary(document);
  assert.ok(boundaryA);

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

  // After root close with no active document boundary, sample acquisition inside boundaryA.scope
  // interrupts cleanly rather than creating a bare fallback boundary missing DocumentConfig.
  assert.equal(captureDocumentBoundary(document), null);
  const closedExit = await Effect.runPromise(
    Effect.forkIn(boundaryA.sampleRuntime, boundaryA.scope).pipe(
      Effect.flatMap(Fiber.await),
    ),
  );
  assert.ok(Exit.isFailure(closedExit) && Cause.hasInterruptsOnly(closedExit.cause));

  // Even after a later root B opens, deferred work bound to boundaryA stays closed and
  // publicMountSample started under A rejects instead of mounting onto B.
  resetBody();
  closeB = await runScopedMount(
    mountDocument(withChrome(coreServicesLayer), unframed, Effect.void, Layer.empty),
  );
  const boundaryB = captureDocumentBoundary(document);
  assert.ok(boundaryB);
  assert.notEqual(boundaryB, boundaryA);
  const staleExit = await Effect.runPromise(
    Effect.forkIn(boundaryA.sampleRuntime, boundaryA.scope).pipe(
      Effect.flatMap(Fiber.await),
    ),
  );
  assert.ok(Exit.isFailure(staleExit) && Cause.hasInterruptsOnly(staleExit.cause));

  const sampleOutcome = await settledSample;
  assert.equal(sampleOutcome.ok, false);
  assert.match(sampleOutcome.error.message, /Cannot mount sample on a closed document/);
  assert.equal(fetchedUrls.filter((url) => url.includes("/api/samples")).length, 0);

  // SampleRuntime acquisition caches on boundaryB without retaining duplicate finalizers.
  const sampleB = await Effect.runPromise(
    Effect.forkIn(boundaryB.sampleRuntime, boundaryB.scope).pipe(
      Effect.flatMap(Fiber.await),
    ),
  );
  assert.ok(Exit.isSuccess(sampleB));
  const finalizersAfterFirst =
    boundaryB.scope.state._tag === "Open"
      ? (boundaryB.scope.state.finalizers?.size ?? 1)
      : 0;
  for (let i = 0; i < 100; i += 1) {
    const again = await Effect.runPromise(
      Effect.forkIn(boundaryB.sampleRuntime, boundaryB.scope).pipe(
        Effect.flatMap(Fiber.await),
      ),
    );
    assert.ok(Exit.isSuccess(again));
    assert.equal(again.value, sampleB.value);
  }
  const finalizersAfterHundred =
    boundaryB.scope.state._tag === "Open"
      ? (boundaryB.scope.state.finalizers?.size ?? 1)
      : 0;
  assert.equal(finalizersAfterHundred, finalizersAfterFirst);
});

test("mountDocument recovers when optional mountEnv fails and reports via onError while keeping document live", async (t) => {
  let closeDocument = () => Promise.resolve();
  t.after(async () => {
    await closeDocument();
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

  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
  ]);

  const seenErrors = [];
  closeDocument = await runScopedMount(
    Effect.gen(function* () {
      const coreContext = yield* buildDocumentBaseLayer(document, coreServicesLayer);
      const serverClient = Context.get(coreContext, ServerClient);
      const envContext = yield* acquireEnvironment(
        Effect.succeed(
          Layer.effectDiscard(Effect.fail(new Error("devtools init failed"))),
        ),
        (error) => {
          seenErrors.push(error);
          serverClient.reportPageError(error, "Effect UI DevTools failed to start");
        },
      ).pipe(Effect.provideContext(coreContext));
      yield* mountDocument(
        withChrome(Layer.succeedContext(Context.merge(coreContext, envContext))),
        unframed,
        Effect.void,
        Layer.empty,
      );
    }),
  );

  const reportedLine = await reportedError.promise;
  assert.equal(seenErrors.length, 1);
  assert.match(seenErrors[0].message, /devtools init failed/);
  assert.match(document.body.textContent ?? "", /Body/);
  assert.equal(typeof captureDocumentBoundary(document)?.reportPageError, "function");
  assert.match(
    reportedLine,
    /Effect UI DevTools failed to start:.*devtools init failed/,
  );
});

test("defineElement inside rootLayer receives DevTools MessageLog when acquireEnvironment precedes mountDocument", async (t) => {
  let closeDocument = () => Promise.resolve();
  t.after(async () => {
    await closeDocument();
  });
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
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

  closeDocument = await runScopedMount(
    Effect.gen(function* () {
      const coreContext = yield* buildDocumentBaseLayer(document, coreServicesLayer);
      const envContext = yield* acquireEnvironment(
        Effect.succeed(devEnvLayer),
        (error) => {
          throw error;
        },
      ).pipe(Effect.provideContext(coreContext));
      yield* mountDocument(
        withChrome(
          TestElementLayer.pipe(
            Layer.provideMerge(
              Layer.succeedContext(Context.merge(coreContext, envContext)),
            ),
          ),
        ),
        unframed,
        Effect.void,
        Layer.empty,
      );
    }),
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

test("suspending A's mountEnv, interrupting A, mounting B, and releasing A leaves B's services intact", async (t) => {
  /** @type {Fiber.Fiber<void, unknown> | undefined} */
  let fiberA;
  let closeB = () => Promise.resolve();
  t.after(async () => {
    await closeB();
    if (fiberA) await Effect.runPromise(Fiber.interrupt(fiberA)).catch(() => {});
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
  fiberA = Effect.runFork(
    Effect.scoped(
      Effect.gen(function* () {
        const coreA = yield* buildDocumentBaseLayer(document, coreServicesLayer);
        const envA = yield* acquireEnvironment(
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
        ).pipe(Effect.provideContext(coreA));
        yield* mountDocument(
          withChrome(
            Layer.succeed(ServiceA, { id: "A" }).pipe(
              Layer.provideMerge(Layer.succeedContext(Context.merge(coreA, envA))),
            ),
          ),
          unframed,
          Effect.void,
          Layer.empty,
        );
      }),
    ),
  );
  await acquiredStarted.promise;

  // Interrupt A while A's environment acquisition is still awaiting, then mount B.
  await Effect.runPromise(Fiber.interrupt(fiberA));
  resetBody();
  let mountedId = "";
  closeB = await runScopedMount(
    mountDocument(
      withChrome(
        Layer.mergeAll(Layer.succeed(ServiceB, { id: "B" }), coreServicesLayer),
      ),
      unframed,
      Effect.map(ServiceB, (service) => {
        mountedId = service.id;
      }),
      Layer.empty,
    ),
  );
  const boundaryB = captureDocumentBoundary(document);
  assert.equal(mountedId, "B");
  assert.ok(boundaryB);

  // Releasing A's import gate must not build its Layer or overwrite B's boundary.
  gateA.resolve();
  const exitA = await Effect.runPromise(Fiber.await(fiberA));
  assert.ok(Exit.isFailure(exitA) && Cause.hasInterruptsOnly(exitA.cause));
  assert.equal(builtAfterImport, 0);
  assert.equal(captureDocumentBoundary(document), boundaryB);
});

test("closing-in-progress root boundary rejects overlapping mountSample before registering the frame", async (t) => {
  const { mountSample: publicMountSample } = await import("/runtime/leaf.js");
  let closeA = () => Promise.resolve();
  const releaseFinalizer = Promise.withResolvers();
  t.after(async () => {
    releaseFinalizer.resolve();
    await closeA();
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

  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
  ]);

  closeA = await runScopedMount(
    mountDocument(withChrome(coreServicesLayer), unframed, Effect.void, Layer.empty),
  );
  const boundaryA = captureDocumentBoundary(document);
  assert.ok(boundaryA);
  // Pre-seed the cached sample runtime and add a blocking finalizer so teardown holds
  // boundaryA.scope in "Closed" while publicMountSample crosses the async import boundary.
  await Effect.runPromise(
    Effect.forkIn(boundaryA.sampleRuntime, boundaryA.scope).pipe(
      Effect.flatMap(Fiber.await),
    ),
  );
  Effect.runSync(
    Scope.addFinalizer(
      boundaryA.scope,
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
      captureDocumentBoundary(document),
      null,
      "captureDocumentBoundary must return null while root close finalizers are still running",
    );
    const closingExit = await Effect.runPromise(
      Effect.forkIn(boundaryA.sampleRuntime, boundaryA.scope).pipe(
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

test("overlay boot publishes document boundary once and draws the floating panel and MarginCard under its root in DevTools", async (t) => {
  const { applicationLayer } = await import("/runtime/application.js");
  const annotationRenderer =
    await import("/runtime/annotations/annotation-overlay/index.js");
  let closeDocument = () => Promise.resolve();
  t.after(() => closeDocument());
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));

  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/overlay-devtools/";
  document.head.append(canonical);
  t.after(() => canonical.remove());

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

  closeDocument = await runScopedMount(
    Effect.gen(function* () {
      const coreContext = yield* buildDocumentBaseLayer(document, coreServicesLayer);
      const envContext = yield* acquireEnvironment(
        Effect.succeed(devEnvLayer),
        (error) => {
          throw error;
        },
      ).pipe(Effect.provideContext(coreContext));

      const source = document.createElement("body");
      source.innerHTML = "<p>Body</p>";
      const fragment = document.createDocumentFragment();
      fragment.append(...[...source.childNodes]);
      const application = applicationLayer({
        initialDocument: { source, fragment, scripts: [] },
        annotationRenderer,
      });

      // Constructing application + overlay must never publish document boundary or mount chrome early.
      assert.equal(captureDocumentBoundary(document), null);
      assert.deepEqual(registeredPaths, []);
      assert.deepEqual(mountedPaths, []);

      const baseAndEnv = Context.merge(coreContext, envContext);
      yield* mountDocument(
        application.pipe(Layer.provideMerge(Layer.succeedContext(baseAndEnv))),
        unframed,
        Effect.void,
        Layer.empty,
      );
    }),
  );
  const publishedBoundary = captureDocumentBoundary(document);
  assert.ok(publishedBoundary);
  assert.deepEqual(registeredPaths, ["/leaf/Document[document]"]);
  assert.ok(
    mountedPaths.some(
      (path) =>
        path.startsWith("/leaf/Document[document]/") &&
        path.endsWith("/FloatingPanel[panel]/FloatingPanelView[]"),
    ),
    `FloatingPanelView must draw in the document's root, got ${JSON.stringify(mountedPaths.filter((path) => path.includes("Panel")))}`,
  );
  assert.ok(
    !registeredPaths.some((path) => path.startsWith("/MarginCard")),
    `MarginCard draws under the document's root rather than a root of its own, got ${JSON.stringify(registeredPaths)}`,
  );
  assert.ok(
    mountedPaths.some(
      (path) =>
        path.startsWith("/leaf/Document[document]") && path.includes("MarginCard"),
    ),
    `MarginCard must log Mounted under the document's root, got ${JSON.stringify(mountedPaths)}`,
  );
});
