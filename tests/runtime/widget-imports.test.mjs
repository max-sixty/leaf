import assert from "node:assert/strict";
import test from "node:test";
import { prepareAuthoredMessage } from "/runtime/records/thread/messages.js";
import { lazyWidgetFor } from "/runtime/records/widget-loader.js";
import { adoptRegistry } from "/runtime/state/registry.js";

test("a creator loads its child's shadow rules without making its message depend on them", async (t) => {
  adoptRegistry({
    $layer: { generation: "garden" },
    $modules: { "lf-nursery": "widgets/lf-nursery.js" },
    "lf-nursery": {
      verbs: { sow: { creates: { child: "lf-seedling", words: "label" } } },
    },
    "lf-seedling": { shadow: true },
  });
  const asked = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 503 }),
  );
  const prepared = prepareAuthoredMessage(
    { id: "plant", text: '<lf-nursery id="n">A seedling</lf-nursery>' },
    "garden",
  );
  await lazyWidgetFor("lf-nursery").preload();
  assert.equal(prepared.body.text.trim(), "A seedling");
  assert.ok(
    asked.mock.calls.some(({ arguments: [url] }) =>
      String(url).endsWith("/shadow.css"),
    ),
  );
});
