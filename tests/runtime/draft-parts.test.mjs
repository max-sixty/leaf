/* A joined draft once the log holds one of its parts (`shared/draft-parts.ts`). */
import assert from "node:assert/strict";
import test from "node:test";

const { withoutParts } = await import("/runtime/shared/draft-parts.js");

/** A draft whose parts are the stretches in brackets, named by their first letter.
 * @param {string} marked */
const draft = (marked) => {
  const parts = [];
  let text = "";
  for (const [, plain = "", words] of marked.matchAll(/([^[]*)(?:\[([^\]]*)\])?/g)) {
    text += plain;
    if (words === undefined) continue;
    parts.push({
      attempt: words[0],
      start: text.length,
      end: text.length + words.length,
    });
    text += words;
  }
  return { text, parts };
};

test("the words of a part go with what set them apart", () => {
  for (const [before, after] of [
    ["[Sent.]\n\n[Kept.]", "[Kept.]"],
    ["[Kept.]\n\n[Sent.]", "[Kept.]"],
    ["[Kept.]\n\n[Sent.]\n\n[More.]", "[Kept.]\n\n[More.]"],
    ["[Kept.]\n\n[Sent.] Typed since.", "[Kept.]\n\nTyped since."],
    ["[Sent.]\n\n    Indented.", "    Indented."],
    ["[Sent.]", ""],
  ])
    assert.deepEqual(
      withoutParts(draft(before), (attempt) => attempt === "S"),
      draft(after),
      before,
    );

  // A draft joined twice holds one part within another.
  const { text, parts } = draft("[Sent.]\n\n[Kept.]\n\n[More.]");
  const joined = { text, parts: [...parts, { attempt: "J", start: 0, end: 12 }] };
  const left = withoutParts(joined, (attempt) => attempt === "S");
  assert.deepEqual(left.parts.at(-1), { attempt: "J", start: 0, end: 5 });
  assert.equal(withoutParts(left, (attempt) => attempt === "J").text, "More.");
});
