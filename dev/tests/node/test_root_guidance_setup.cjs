/**
 * Smoke of the root-guidance config, situations, and provider; makes no model call.
 */
const assert = require("node:assert/strict");
const { test } = require("node:test");

test("root-guidance config builds its arms and situations without a model call", async () => {
  const { default: config } =
    await import("../../../evals/root-guidance/promptfooconfig.mjs");
  const { default: Subject } =
    await import("../../../evals/root-guidance/provider.mjs");
  const { default: grade } = await import("../../../evals/root-guidance/grade.mjs");

  assert.equal(typeof grade, "function");
  assert.ok(config.providers.some((provider) => provider.label === "head"));
  for (const provider of config.providers) {
    assert.ok(provider.config.text.trim(), provider.label);
    assert.ok(new Subject(provider).id().endsWith(`:${provider.label}`));
  }

  assert.ok(config.tests.length > 0);
  const ids = config.tests.map((situation) => situation.description);
  assert.equal(new Set(ids).size, ids.length, "situation ids repeat");
  for (const { description, vars, metadata } of config.tests) {
    for (const value of [description, vars.text, vars.ask, metadata.rubric]) {
      assert.ok(typeof value === "string" && value.trim(), description);
    }
    assert.ok(["call", "holds"].includes(metadata.kind), description);
  }
});
