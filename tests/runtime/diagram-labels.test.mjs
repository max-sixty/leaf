import assert from "node:assert/strict";
import test from "node:test";
import { parse, render } from "../../packages/diagram/vendor/pele.esm.js";

/** The lines a one-box flowchart draws its label in.
 *  @param {string} label */
function linesOf(label) {
  const { svg } = render(parse(`flowchart LR\n  a["${label}"]`), { fontSize: 14 });
  return [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map(([, line]) =>
    line.trim(),
  );
}

// Pele fills each line before starting the next, which left a label a word too long for
// its box with that word alone on its last line. `build/vendor.mjs` balances the lines.
test("a wrapped label's lines come out about as long as each other", () => {
  assert.deepEqual(linesOf("The parser reads every saved record"), [
    "The parser reads",
    "every saved record",
  ]);
});

test("a line the author broke is balanced on its own", () => {
  assert.deepEqual(
    linesOf("Parser<br/>The parser reads every saved record<br/>and stops"),
    ["Parser", "The parser reads", "every saved record", "and stops"],
  );
});
