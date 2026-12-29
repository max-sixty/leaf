/**
 * Smoke of the root-guidance config, situations, and provider; makes no model call.
 */
import { expect, it } from "vitest";
import grade from "../../evals/root-guidance/grade.ts";
import config from "../../evals/root-guidance/promptfooconfig.ts";
import Subject from "../../evals/root-guidance/provider.ts";

it("root-guidance config builds its arms and situations without a model call", () => {
  expect(typeof grade).toBe("function");
  expect(config.providers.some((provider) => provider.label === "head")).toBe(true);
  for (const provider of config.providers) {
    expect(provider.config.text.trim(), provider.label).not.toBe("");
    expect(new Subject(provider).id().endsWith(`:${provider.label}`)).toBe(true);
  }

  expect(config.tests.length).toBeGreaterThan(0);
  const ids = config.tests.map((situation) => situation.description);
  expect(new Set(ids).size, "situation ids repeat").toBe(ids.length);
  for (const { description, vars, metadata } of config.tests) {
    for (const value of [description, vars.text, vars.ask, metadata.rubric]) {
      expect(typeof value === "string" && value.trim().length > 0, description).toBe(
        true,
      );
    }
    expect(["call", "holds"], description).toContain(metadata.kind);
  }
});
