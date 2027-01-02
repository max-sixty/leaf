/* Version comparison cancellation and error recovery (`features/version.ts` and
   `features/version-comparison.ts`): superseding or ending a comparison aborts in-flight
   document and view fetches immediately and releases its rendering hold, and interrupting
   `changesSince` aborts its in-flight fetches. The comparison loads while `Versions`
   stands, so the page's root provides it here as it does on a page. */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { setImmediate } from "node:timers/promises";

import { servedState } from "../served.mjs";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/page/";
document.head.append(canonical);
// A canonical page also posts diagnostic interactions outside the tested requests.
globalThis.fetch = async () => new Response(null, { status: 204 });

const { Effect, Layer } = await import("/vendor/effect-ui.js");
const { openDocumentFixture } = await import("./document-fixture.mjs");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { PageModes } = await import("/runtime/dom/page-modes.js");
const { AnchorPlacement } = await import("/runtime/records/thread/anchor-placement.js");
const { renderingState } = await import("/runtime/base/rendering.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { pageSourceDrawn } = await import("/runtime/state/page-source.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
const { Errors, errorsAtom } = await import("/runtime/transport/errors.js");
const { Versions, captureInitialDocument, changesSince, selectedBaseAtom } =
  await import("/runtime/features/version.js");

// A page delivered and drawn with no content, under a chrome that holds no revision out.
document.body.innerHTML = '<template id="lf-source"></template>';
pageSourceDrawn.set([]);
const versionsScope = openDocumentFixture(
  Versions.layer(captureInitialDocument(), {
    midComposition: () => false,
    refreshLayout: () => {},
  }).pipe(
    Layer.provideMerge(
      AnchorPlacement.layer({
        pending: () => null,
        placed: () => {},
      }),
    ),
    Layer.provideMerge(PageModes.layer),
    Layer.provideMerge(coreServicesLayer),
  ),
);
const { showComparison, endComparison } = versionsScope.get(Versions);
const serverClient = versionsScope.get(ServerClient);

const clearErrors = () => {
  const { dismissError } = versionsScope.get(Errors);
  for (const error of readAtom(errorsAtom)) dismissError(error.id);
};

applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
  registry: {},
  authored: new Map(),
  descriptors: new Map(),
});
applicationState.adopt(servedState({ taken: 1 }));

/** @param {AbortSignal | undefined} signal @returns {Promise<Response>} */
function hangUntilAborted(signal) {
  return new Promise((_, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("aborted", "AbortError"));
      return;
    }
    signal?.addEventListener(
      "abort",
      () => reject(new DOMException("aborted", "AbortError")),
      { once: true },
    );
  });
}

/** @param {(url: string, init?: RequestInit) => Promise<Response>} handler */
function mockComparisonFetch(handler) {
  const prior = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = String(input);
    // Ignore the background interaction-log flush scheduled when the test document loads.
    if (url.includes("api/interaction"))
      return Promise.resolve(new Response(null, { status: 204 }));
    return handler(url, init);
  };
  return () => {
    globalThis.fetch = prior;
  };
}

test("superseding or ending showComparison aborts in-flight fetches and releases its rendering hold", async () => {
  /** @type {{ url: string; signal: AbortSignal | undefined }[]} */
  const calls = [];
  const restore = mockComparisonFetch((url, init) => {
    const signal = init?.signal ?? undefined;
    calls.push({ url, signal });
    return hangUntilAborted(signal);
  });
  try {
    showComparison({ revision: 1, url: "https://leaf.test/page/v1.html", name: "v1" });
    assert.equal(renderingState().preparationsSettled, false);
    await setImmediate();
    assert.equal(calls.length, 2);
    const firstSignals = calls.slice(0, 2).map((c) => c.signal);
    assert.equal(
      firstSignals.every((s) => s && !s.aborted),
      true,
    );

    // Starting a second comparison aborts the first comparison's fetches.
    showComparison({ revision: 2, url: "https://leaf.test/page/v2.html", name: "v2" });
    await setImmediate();
    assert.equal(
      firstSignals.every((s) => s?.aborted === true),
      true,
    );
    assert.equal(calls.length, 4);
    assert.equal(renderingState().preparationsSettled, false);
    const secondSignals = calls.slice(2, 4).map((c) => c.signal);
    assert.equal(
      secondSignals.every((s) => s && !s.aborted),
      true,
    );

    // Ending the comparison aborts its fetches and cancels its hold without raising an error.
    endComparison({ spoken: false });
    assert.equal(readAtom(selectedBaseAtom), null);
    await setImmediate();
    assert.equal(
      secondSignals.every((s) => s?.aborted === true),
      true,
    );
    assert.equal(renderingState().preparationsSettled, true);
    assert.equal(readAtom(errorsAtom).length, 0);
  } finally {
    restore();
  }
});

test("failed showComparison aborts the sibling fetch, clears selection, releases its rendering hold, and raises an error", async () => {
  clearErrors();
  /** @type {AbortSignal | undefined} */
  let documentSignal;
  const restore = mockComparisonFetch((url, init) => {
    if (url.includes("api/view"))
      return Promise.resolve(new Response("nope", { status: 500 }));
    documentSignal = init?.signal ?? undefined;
    return hangUntilAborted(documentSignal);
  });
  try {
    showComparison({ revision: 1, url: "https://leaf.test/page/v1.html", name: "v1" });
    assert.equal(renderingState().preparationsSettled, false);

    await setImmediate();
    assert.equal(documentSignal?.aborted, true);
    assert.equal(readAtom(selectedBaseAtom), null);
    assert.equal(renderingState().preparationsSettled, true);
    assert.deepEqual(
      readAtom(errorsAtom).map((e) => e.message),
      ["v1 not loaded"],
    );
    clearErrors();
  } finally {
    restore();
  }
});

test("defect in showComparison clears selection, releases hold, and reports it to the agent", async (t) => {
  clearErrors();
  /** @type {string[]} */
  const reported = [];
  const original = console.error;
  console.error = (/** @type {unknown} */ line) => {
    const first = String(line).split("\n")[0];
    if (first.startsWith("leaf:")) reported.push(first);
  };
  t.after(() => (console.error = original));
  const restore = mockComparisonFetch((url) => {
    if (url.includes("api/view"))
      return Promise.resolve(
        new Response(JSON.stringify({ document: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    return Promise.resolve(
      new Response(
        '<!doctype html><html><body><template id="lf-source"><p>base</p></template></body></html>',
        { status: 200, headers: { "Content-Type": "text/html" } },
      ),
    );
  });
  try {
    showComparison({ revision: 1, url: "https://leaf.test/page/v1.html", name: "v1" });
    await setImmediate();
    await setImmediate();
    assert.equal(readAtom(selectedBaseAtom), null);
    assert.equal(renderingState().preparationsSettled, true);
    assert.deepEqual(readAtom(errorsAtom), []);
    // ServerClient takes the fault from the document's queue.
    while (!reported.length) await setImmediate();
    assert.equal(reported.length, 1);
    assert.match(reported[0], /^leaf: Version comparison failed: /);
  } finally {
    restore();
  }
});

test("interrupting changesSince aborts both in-flight fetches", async () => {
  /** @type {(AbortSignal | undefined)[]} */
  const signals = [];
  const restore = mockComparisonFetch((_url, init) => {
    const signal = init?.signal ?? undefined;
    signals.push(signal);
    return hangUntilAborted(signal);
  });
  try {
    const fiber = Effect.runFork(
      changesSince({
        revision: 1,
        url: "https://leaf.test/page/v1.html",
        name: "v1",
      }).pipe(
        Effect.provideService(ServerClient, serverClient),
        Effect.provide(documentRuntime.layer),
        Effect.ignore,
      ),
    );
    await setImmediate();
    assert.equal(signals.length, 2);
    assert.equal(
      signals.every((s) => s && !s.aborted),
      true,
    );

    fiber.interruptUnsafe();
    await setImmediate();
    assert.equal(
      signals.every((s) => s?.aborted === true),
      true,
    );
  } finally {
    restore();
  }
});

test("changesSince unwraps the body source template past commented and scripted decoys, nested templates, and trailing markup", async () => {
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { pageSourceAtom } = await import("/runtime/state/page-source.js");
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  const { drawSettled, mountTree } = await import("./mount-tree.mjs");
  adoptRegistry({ $layer: { identity: "test" } });
  const current = document.createElement("template");
  current.innerHTML =
    '<main><p id="p1">base body</p>' +
    '<div id="host"><template shadowrootmode="closed"><p>Shadow</p></template></div></main>';
  const walked = walkSource(current.content);
  const priorSource = readAtom(pageSourceAtom);
  const priorBody = document.body.innerHTML;
  document.body.innerHTML = "";
  const tree = mountTree(document.body, walked, {
    layer: Layer.succeedContext(versionsScope.context),
  });
  await drawSettled();
  documentRuntime.registry.set(pageSourceAtom, walked);
  let bodyWord = "base body";
  const restore = mockComparisonFetch((url) => {
    if (url.includes("api/view"))
      return Promise.resolve(
        new Response(JSON.stringify({ document: servedState({ taken: 1 }) }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    const html =
      "<!doctype html><html><head>" +
      '<!-- <template id="lf-source"><p>comment decoy</p></template> -->' +
      "<script>const open = '<template id=\"lf-source\">';</script>" +
      '</head><body><template id="lf-source">' +
      `<main><p id="p1">${bodyWord}</p>` +
      '<div id="host"><template shadowrootmode="closed"><p>Shadow</p></template></div>' +
      "</main></body></html></template>" +
      "<noscript data-lf-runtime><p>Fallback</p></noscript>" +
      '<template id="after"><p>Trailing</p></template>';
    return Promise.resolve(
      new Response(html, { status: 200, headers: { "Content-Type": "text/html" } }),
    );
  });
  const countChanges = () =>
    Effect.runPromise(
      changesSince({
        revision: 1,
        url: "https://leaf.test/page/v1.html",
        name: "v1",
      }).pipe(
        Effect.provideService(ServerClient, serverClient),
        Effect.provide(documentRuntime.layer),
      ),
    );
  try {
    assert.equal((await countChanges()).length, 0);
    bodyWord = "changed body";
    assert.equal((await countChanges()).length, 1);
  } finally {
    restore();
    tree.close();
    document.body.innerHTML = priorBody;
    documentRuntime.registry.set(pageSourceAtom, priorSource);
  }
});

after(async () => {
  await versionsScope.close();
  documentRuntime.registry.reset();
});
