/* A gesture's post asks the browser to carry it past the page that sends it
   (`keepalive`), so an edit recorded as the tab closes can still reach the log. A body
   the browser would refuse that for, at 64 KiB, goes out as an ordinary request, which
   still gets through while the page stays; the limit counts bytes, not characters. */
import assert from "node:assert/strict";
import test from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
document.documentElement.dataset.lfPageScope = "page-scope-test";
/** @type {RequestInit[]} */
const sent = [];
// The log's door answers every post; only the events' requests are read here.
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith("/api/event")) sent.push(init);
  return new Response(null, { status: 204 });
};
const { Context, Effect, FetchHttpClient, HttpClient, HttpClientResponse, Layer } =
  await import("/vendor/effect-ui.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
const { PAGE_SCOPE } = await import("/runtime/state/storage.js");
provideDocumentLayer(document, coreServicesLayer);
const serverClient = getService(ServerClient);

test("a gesture's post asks to outlive its page unless it is too long to", async () => {
  /** @param {string} text */
  const comment = (text) => ({ kind: "comment", attempt: "a1", text });
  await Effect.runPromise(serverClient.postEvent(comment("The corners are too round")));
  // 35,000 characters, 70,000 bytes.
  await Effect.runPromise(serverClient.postEvent(comment("é".repeat(35_000))));
  assert.deepEqual(
    sent.map((init) => init.keepalive),
    [true, false],
  );
});

test("ServerClient uses an injected HttpClient, sets Leaf-Page, and omits trace headers", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("globalThis.fetch must not run when HttpClient is injected");
  });
  /** @type {{ headers: Record<string, string | undefined>; init: RequestInit | undefined }[]} */
  const seen = [];
  const mockHttp = HttpClient.make((request, _url, _signal, fiber) => {
    seen.push({
      headers: { ...request.headers },
      init: Context.getOrUndefined(fiber.context, FetchHttpClient.RequestInit),
    });
    return Effect.succeed(
      HttpClientResponse.fromWeb(request, Response.json({ ok: true })),
    );
  });
  const restore = provideDocumentLayer(
    document,
    ServerClient.layer.pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, mockHttp)),
    ),
  );
  t.after(restore);

  const client = getService(ServerClient);
  await Effect.runPromise(
    client
      .postEvent({ kind: "comment", attempt: "di-1", text: "via mock HttpClient" })
      .pipe(Effect.withSpan("parent-span")),
  );
  assert.equal(seen.length, 1);
  assert.equal(PAGE_SCOPE, "page-scope-test");
  assert.equal(seen[0].headers["leaf-page"], "page-scope-test");
  assert.equal(seen[0].headers["b3"], undefined);
  assert.equal(seen[0].headers["traceparent"], undefined);
  assert.equal(seen[0].init?.keepalive, true);
});
