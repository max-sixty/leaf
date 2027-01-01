/* Host request Command services (`FetchFromConnection`, `Generate`, `ReadFile`,
   `SaveFile`): the browser sends once through `ServerClient`, never publishes page
   state or retries, and translates file failures into editor sentences. */
import assert from "node:assert/strict";
import test, { after } from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/pages/feed/";
document.head.append(canonical);
// A canonical page also posts diagnostic interactions outside the tested request.
globalThis.fetch = async () => new Response(null, { status: 204 });
const { Effect, Layer } = await import("/vendor/effect-ui.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { CommandDispatch, PageNavigation } =
  await import("/runtime/records/app-services.js");
const { ThreadActions } = await import("/runtime/records/thread/actions.js");
const { openDocumentFixture } = await import("./document-fixture.mjs");
const fixture = openDocumentFixture(
  Layer.mergeAll(
    coreServicesLayer,
    Layer.succeed(ThreadActions, /** @type {any} */ ({})),
    Layer.succeed(CommandDispatch, /** @type {any} */ ({})),
    Layer.succeed(PageNavigation, /** @type {any} */ ({})),
  ),
);
after(() => fixture.close());
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { FetchFromConnection, Generate, ReadFile, SaveFile } =
  await import("/runtime/leaf.js");
const { PAGE_OUTPUT_SCOPE } = await import("/runtime/state/page-source.js");
const { leafServicesLayer } = await import("/runtime/host/leaf-services.js");
const { LayerRefused } = await import("/runtime/transport/server-client.js");
/** @param {any} command */
const issue = (command) =>
  Effect.runPromise(
    command.effect.pipe(
      Effect.provide(
        leafServicesLayer({
          id: document.body.id,
          tag: document.body.localName,
          scope: PAGE_OUTPUT_SCOPE,
        }).pipe(Layer.provide(Layer.succeedContext(fixture.context))),
      ),
    ),
  );
const read = (/** @type {string} */ path) =>
  issue(FetchFromConnection.make({ connection: "example", path }));
/** @param {Parameters<typeof Generate.make>[0]} request */
const generate = (request) => issue(Generate.make(request));
const snapshot = { revision: "old-revision", text: "draft" };
const save = () => issue(SaveFile.make({ binding: "notes", ...snapshot }));

test("a connection returns the host response without publishing or retrying", async (t) => {
  applicationState.identify(1, null, true);
  const before = applicationState.peek();
  const answer = {
    status: 200,
    headers: { "content-type": "application/json" },
    body: '{"ok":true}',
  };
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(String(url).endsWith("/api/connections/example"));
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), { path: "/items?page=2" });
    return new Response(JSON.stringify(answer));
  });
  assert.deepEqual(await read("/items?page=2"), answer);
  assert.equal(applicationState.peek(), before);
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(
    async () =>
      new Response('{"error":"Grant exhausted"}', {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }),
  );
  await assert.rejects(read("/items"), /Grant exhausted/);
  assert.equal(fetch.mock.callCount(), 2);
});

test("generation returns the host answer at the page's address without publishing state", async (t) => {
  applicationState.identify(1, null, true);
  const before = applicationState.peek();
  const request = {
    input: "Story",
    schema: { type: "object", properties: {}, additionalProperties: false },
  };
  const answer = {
    value: { headline: "A story" },
    model: "host-model",
    usage: { inputTokens: 10, outputTokens: 5 },
    durationMs: 123,
  };
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://leaf.test/pages/feed/api/llm");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), request);
    return new Response(JSON.stringify(answer));
  });
  assert.deepEqual(await generate(request), answer);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(applicationState.peek(), before);
});

test("a failed generation surfaces the server error and never retries", async (t) => {
  applicationState.identify(1, null, true);
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(JSON.stringify({ error: "Provider refused the request" }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      }),
  );
  await assert.rejects(
    generate({
      input: "Story",
      schema: { type: "object", properties: {}, additionalProperties: false },
    }),
    {
      message: "Provider refused the request",
      status: 502,
    },
  );
  assert.equal(fetch.mock.callCount(), 1);
});

test("captured documents cannot use host connections, generation, or files", async (t) => {
  applicationState.identify(1, null, false);
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network access");
  });
  await assert.rejects(read("/items"), /live pages/);
  await assert.rejects(generate({ input: "Story", schema: {} }), (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /available in live pages/);
    return true;
  });
  await assert.rejects(save(), /live pages/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("a refused save resolves the server's reason and the newer file it holds", async (t) => {
  applicationState.identify(1, null, true);
  const current = { label: "Notes", text: "new disk text", revision: "disk-revision" };
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(String(url).endsWith("/api/files/notes"));
    assert.deepEqual(JSON.parse(init.body), snapshot);
    return new Response(JSON.stringify({ error: "Changed on disk", current }), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    });
  });
  assert.deepEqual(await save(), {
    refused: "Changed on disk",
    current,
  });
  fetch.mock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ error: "The file is not writable" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
  );
  assert.deepEqual(await save(), {
    refused: "The file is not writable",
    current: null,
  });
  // An answer that says nothing of its own may come from a proxy, with the save
  // having reached the file.
  fetch.mock.mockImplementation(
    async () => new Response("Bad gateway", { status: 502 }),
  );
  await assert.rejects(save(), /HTTP 502/);
  // A fault in the server's words may come after the write, as when the host's store
  // refuses to keep it.
  fetch.mock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ error: "PageStoreRefused: 503" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
  );
  await assert.rejects(save(), /PageStoreRefused/);
});

test("a file request without an answer retains its original cause", async (t) => {
  applicationState.identify(1, null, true);
  const fault = new TypeError("Network unavailable");
  t.mock.method(globalThis, "fetch", async () => {
    throw fault;
  });
  await assert.rejects(issue(ReadFile.make({ binding: "notes" })), (error) => {
    assert.equal(error.message, "The page’s server did not answer.");
    assert.equal(error.cause._tag, "HttpClientError");
    assert.equal(error.cause.cause, fault);
    return true;
  });
});

test("file read and save translate unbound, malformed, and proxy answers into editor sentences", async (t) => {
  applicationState.identify(1, null, true);
  const saved = { label: "Notes", text: "draft", revision: "new-revision" };
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(JSON.stringify(saved), {
        headers: { "Content-Type": "application/json" },
      }),
  );
  assert.deepEqual(await save(), saved);
  fetch.mock.mockImplementation(
    async () =>
      new Response("null", { headers: { "Content-Type": "application/json" } }),
  );
  await assert.rejects(
    issue(ReadFile.make({ binding: "notes" })),
    /No file is bound as 'notes'/,
  );
  fetch.mock.mockImplementation(async () => new Response("not-json", { status: 200 }));
  await assert.rejects(
    issue(ReadFile.make({ binding: "notes" })),
    /answered in a form the page cannot read/,
  );
  // A 4xx response without the server's own JSON `error` is a proxy failure, not a refusal.
  fetch.mock.mockImplementation(async () => new Response("Forbidden", { status: 403 }));
  await assert.rejects(save(), /The page’s server answered HTTP 403\./);
});

// Kept last: a foreign `Leaf-Layer` starts the document's delivery reload and marks
// subsequent answers on this `ServerClient` refused.
test("a file answer from another layer rejects with the layer-changed sentence", async (t) => {
  applicationState.identify(1, null, true);
  t.mock.method(location, "reload", () => {});
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("{}", { headers: { "Leaf-Layer": "other" } }),
  );
  await assert.rejects(issue(ReadFile.make({ binding: "notes" })), (error) => {
    assert.equal(error.message, "Leaf changed while accessing the file.");
    assert.ok(error.cause instanceof LayerRefused);
    return true;
  });
});
