/* What a choice's answer reads as in Questions (`lf-options.answerWords`), from the
   group's authored markup, as a thread message keeps it while no drawing shows it, and
   the state Leaf hands the formatter, which holds what the user answered in their own
   words. */
import assert from "node:assert/strict";
import test from "node:test";
import { readAtom } from "/runtime/base/state-atom.js";
import { inlineText } from "/runtime/lib/inline.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { widgetMetaAtom } from "/runtime/state/widget-output.js";

await import("../../packages/default/widgets/lf-options.js");

test("a choice names the picks its markup and its state hold, and none it can't find", () => {
  const template = document.createElement("template");
  template.innerHTML =
    '<lf-options id="ship">' +
    '<lf-option id="ship-friday" label="Ship Friday"><strong>Ship Friday</strong> before the freeze</lf-option>' +
    '<lf-option id="ship-wait" label="Wait a week"><strong>Wait a week</strong></lf-option>' +
    "</lf-options>";
  const [group] = walkSource(template.content, {
    declarations: { "lf-options": undefined, "lf-option": undefined },
  });
  assert.ok(group);
  const { answerWords } = readAtom(widgetMetaAtom("lf-options"));
  assert.equal(
    answerWords(["ship-wait", "ship-friday"], group, {}, readAtom),
    "Ship Friday, Wait a week",
  );
  assert.equal(answerWords([], group, {}, readAtom), "No options selected");
  const typed = (...words) => ({ choose: { detail: { words } } });
  assert.equal(
    inlineText(
      answerWords(
        ["ship-friday"],
        group,
        typed("Ship Monday", "or **never**"),
        readAtom,
      ),
    ),
    "Ship Friday, Ship Monday, or never",
  );
  assert.equal(answerWords([], group, typed("Ship Monday"), readAtom), "Ship Monday");
  // A pick the markup no longer holds: no name rather than "No options selected" or a
  // wrong one.
  assert.equal(answerWords(["ship-monday"], group, {}, readAtom), "");
  assert.equal(
    answerWords(["ship-friday", "ship-tuesday"], group, typed("Or Monday"), readAtom),
    "",
  );
  // The user's words read as their row shows them, block syntax included.
  assert.equal(answerWords([], group, typed("---"), readAtom), "---");
});
