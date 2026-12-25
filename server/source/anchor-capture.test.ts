import { Result } from "effect";
import { expect, it } from "vitest";
import { captureAnchor } from "./anchor-capture";
import { parseSourceDocument } from "./html";
import { EMPTY_COMPOSED_REGISTRY } from "./registry";

it("keeps whole characters around a quote", () => {
  const balloons = "🎈".repeat(40);
  const document = parseSourceDocument(
    `<!doctype html><html><head><title>T</title></head><body><p id="p">${balloons}target${balloons}</p></body></html>`,
  );
  const captured = captureAnchor(document, EMPTY_COMPOSED_REGISTRY, "target", null);
  expect(Result.getOrThrow(captured).anchor).toMatchObject({
    prefix: "🎈".repeat(24),
    suffix: "🎈".repeat(24),
  });
});
