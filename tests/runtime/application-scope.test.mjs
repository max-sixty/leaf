/* What the application's owners hear stands in the scope of the document's root
   (application.js, `applicationLayer`): closing that scope lets go of every listener, key and row
   of the page's controls they added, and a root mounted again in a new scope adds each
   of them once. In a page a revision that replaces the document reloads it, so only
   this test closes and mounts the root again. */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Exit, Layer, Scope } from "/vendor/effect-ui.js";
import { settled } from "./timing.mjs";

// Each listener standing on the document and the window, as the browser keeps them: one
// per target, type, listener and phase, gone once removed or its signal aborts.
const listening = [];
const targetName = (target) =>
  target === window ? "window" : target === document ? "document" : null;
const captures = (options) =>
  typeof options === "boolean" ? options : Boolean(options?.capture);
const at = (target, type, listener, capture) =>
  listening.findIndex(
    (one) =>
      one.target === target &&
      one.type === type &&
      one.listener === listener &&
      one.capture === capture,
  );
// The document's methods are its EventTarget prototype's, and the window's its own.
const holder = (target) => {
  let at = target;
  while (!Object.hasOwn(at, "addEventListener")) at = Object.getPrototypeOf(at);
  return at;
};
for (const owner of new Set([holder(document), holder(window)])) {
  const { addEventListener, removeEventListener } = owner;
  owner.addEventListener = function (type, listener, options) {
    const target = this ?? window;
    const name = targetName(target);
    const capture = captures(options);
    if (
      name &&
      listener &&
      at(target, type, listener, capture) < 0 &&
      !options?.signal?.aborted
    ) {
      const one = { target, name, type, listener, capture };
      listening.push(one);
      options?.signal?.addEventListener("abort", () => {
        const index = listening.indexOf(one);
        if (index >= 0) listening.splice(index, 1);
      });
    }
    return addEventListener.call(target, type, listener, options);
  };
  owner.removeEventListener = function (type, listener, options) {
    const target = this ?? window;
    const index = at(target, type, listener, captures(options));
    if (index >= 0) listening.splice(index, 1);
    return removeEventListener.call(target, type, listener, options);
  };
}
// The listeners standing, counted by target, type and phase.
const standing = () => {
  const counts = new Map();
  for (const { name, type, capture } of listening) {
    const key = `${name} ${type}${capture ? " capture" : ""}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
};

const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { buildDocumentBaseLayer } = await import("/runtime/base/document-context.js");
const { coreServicesLayer, mountDocument } = await import("/runtime/document-root.js");
const { pageSourceAtom, sealed } = await import("/runtime/state/page-source.js");
const { applicationLayer } = await import("/runtime/application.js");
const { readPageControls } = await import("/runtime/base/page-controls.js");
const { keyReading } = await import("/runtime/dom/keyboard/shown-keys.js");
const { handKey } = await import("/runtime/base/field-keys.js");
const annotationRenderer =
  await import("/runtime/annotations/annotation-overlay/index.js");

const unframed = {
  authored: { lang: null, dir: null, title: "" },
  connection: undefined,
};
// The commands the owners' keys offer, and the page's controls they add, as the
// keyboard and the panel's menu read them.
const commands = () =>
  keyReading((atom) => documentRuntime.registry.get(atom)).input.scopes.flatMap(
    ({ rows }) => rows.map(({ command }) => command),
  );
const rows = () =>
  readPageControls((atom) => documentRuntime.registry.get(atom)).map(({ key }) => key);

test("closing the root's scope lets go of what the owners hear, and a new root hears it once", async (t) => {
  t.mock.method(globalThis, "reportError", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.dataset.lfRuntime = "";
  canonical.href = "https://leaf.test/pages/application-scope/";
  document.head.append(canonical);
  t.after(() => canonical.remove());
  documentRuntime.registry.set(pageSourceAtom, [
    sealed({ tag: "p", key: "doc-p", attrs: {}, children: ["Body"] }),
  ]);
  const source = document.createElement("body");
  source.innerHTML = "<p>Body</p>";
  const fragment = document.createDocumentFragment();
  fragment.append(...source.childNodes);
  const application = applicationLayer({
    initialDocument: { source, fragment, scripts: [] },
    annotationRenderer,
  });

  // The document's root, in a scope of its own, as boot mounts it (browser/leaf.js).
  const mount = async () => {
    const scope = Scope.makeUnsafe();
    await Effect.runPromise(
      Effect.gen(function* () {
        const core = yield* buildDocumentBaseLayer(document, coreServicesLayer);
        yield* mountDocument(
          application.pipe(Layer.provideMerge(Layer.succeedContext(core))),
          unframed,
          Effect.void,
          Layer.empty,
        );
      }).pipe(Scope.provide(scope)),
    );
    return () => Effect.runPromise(Scope.close(scope, Exit.void));
  };

  // What stands of the page's controls before the root, as its modules declare them when
  // they load.
  const rowsBefore = rows();
  // A root settled: its draws done, and the rows a finger reaches the page's commands by,
  // which the keyboard's reading lists once anchoring opens (touch-controls.js), standing.
  const settle = async () => {
    while (!rows().includes("command:draw.mode.enter")) await settled();
    await settled();
  };
  const close = await mount();
  await settle();
  const first = standing();
  const firstCommands = commands();
  const firstRows = rows();
  assert.ok(firstCommands.includes("command.reference.open"), "`?` is offered");
  assert.ok(firstRows.includes("keyboard"), "Keyboard shortcuts stands");

  await close();
  await settled();
  // The owners' keys and rows go with the scope, and so do listeners the root added. The
  // page field's row is its module's, offered while the keyboard's last reading names
  // its command (panel/field.js).
  const pressed = new KeyboardEvent("keydown", { key: "?", cancelable: true });
  assert.equal(handKey(pressed), false, "a closed root runs no key");
  assert.deepEqual(
    rows().filter((key) => key !== "command:comment.page"),
    rowsBefore,
  );
  const closed = standing();
  assert.ok(
    [...first].some(([key, count]) => (closed.get(key) ?? 0) < count),
    "closing the scope let go of listeners the root added",
  );

  // Mounted again, the root adds each listener, key and row once more and no more: none
  // the first root added answers beside its replacement.
  const closeAgain = await mount();
  t.after(() => closeAgain());
  await settle();
  assert.deepEqual(new Map([...standing()].sort()), new Map([...first].sort()));
  assert.deepEqual(commands(), firstCommands);
  assert.deepEqual(rows(), firstRows);
});
