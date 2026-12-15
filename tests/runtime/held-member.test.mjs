/* Which member a holder shows once a revision changes its members: the one it held,
   wherever it now stands, else the first that came after it then and still stands,
   else the last. */
import assert from "node:assert/strict";
import test from "node:test";
import { heldMember } from "/runtime/lib/held-member.js";

test("a held member stays held wherever a revision puts it", () => {
  assert.equal(heldMember("c", ["a", "b", "c"], ["a", "c", "b"]), "c");
  assert.equal(heldMember(null, ["a", "b"], ["b", "a"]), null);
});

test("a member a revision took away gives way to the first after it that stands", () => {
  // The member after it in the order before, wherever that one now stands.
  assert.equal(heldMember("b", ["a", "b", "c", "d"], ["a", "d", "c"]), "c");
  // The members after it went too: the last that stands.
  assert.equal(heldMember("c", ["a", "b", "c", "d"], ["a", "b"]), "b");
  assert.equal(heldMember("a", ["a"], []), null);
});
