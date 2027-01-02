import assert from "node:assert/strict";
import test from "node:test";
import { parse, render } from "../../packages/diagram/vendor/pele.esm.js";
import { spokenWords } from "../../packages/diagram/widgets/lf-diagram.js";

/** The lines a one-box flowchart draws its label in.
 *  @param {string} label */
function linesOf(label) {
  const { svg } = render(parse(`flowchart LR\n  a["${label}"]`), { fontSize: 14 });
  return [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map(([, line]) =>
    line.trim(),
  );
}

// Pele fills each line before starting the next, which left a label a word too long for
// its box with that word alone on its last line. `build/vendor.ts` balances the lines.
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

// Mermaid's grammar refuses these lines in some kinds of diagram and draws them as words
// in others, so the widget reads them itself.
test("a diagram of any kind takes the title and description Leaf asks for", () => {
  for (const [kind, body] of [
    ["flowchart LR", "  A --> B"],
    ["mindmap", "  root((C))\n    A"],
    ["kanban", "  todo\n    a[Do]"],
    ["block-beta", "  a b"],
    ["sankey-beta", "a,b,3"],
    ["C4Context", '  Person(a, "A")'],
  ]) {
    const { drawn, title, description } = spokenWords(
      `${kind}\n  accTitle: The name\n  accDescr {\n    What it\n    shows\n  }\n${body}\n`,
    );
    assert.deepEqual([title, description], ["The name", "What it shows"]);
    const { svg } = render(parse(drawn), { fontSize: 14 });
    assert.doesNotMatch(svg, /The name|What it/, kind);
  }
});

test("the line a diagram's error names is the author's, whatever Leaf read before it", () => {
  const { drawn } = spokenWords(
    "flowchart LR\n  accTitle: The name\n  accDescr {\n    What it\n\n    shows\n  }\n  A --> B\n  C[x (y)]\n",
  );
  assert.throws(() => parse(drawn), /Parse error on line 9:/);
});

test("a node that shares the name of a diagram's title stays in the drawing", () => {
  const source = "flowchart LR\n  accTitle{Ready?} --> B\n";
  assert.deepEqual(spokenWords(source), {
    drawn: source,
    title: undefined,
    description: undefined,
  });
});

test("a description with a brace inside it is refused rather than cut short", () => {
  const { drawn, description } = spokenWords(
    "flowchart LR\n  accDescr {Call {id} now}\n  A --> B\n",
  );
  assert.equal(description, undefined);
  assert.throws(() => parse(drawn), /error on line 2\./);
});
