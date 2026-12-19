/* What a choice's answer reads as in On Me (`lf-options.answerWords`), from the group's
   authored markup, as a thread message keeps it while no drawing shows it, and the state
   Leaf hands the formatter, which names the options the user added. */
import assert from "node:assert/strict";
import test from "node:test";
import { readAtom } from "/runtime/base/state-atom.js";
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
  const typed = (text, id = "ship-monday") => ({
    add: {
      units: {
        [id]: {
          action: "add",
          value: "add",
          detail: { option: id, text },
        },
      },
    },
  });
  const added = typed("Ship Monday");
  assert.equal(
    answerWords(["ship-monday", "ship-friday"], group, added, readAtom),
    "Ship Friday, Ship Monday",
  );
  // When the author supplies the added row, the answer reads its current words.
  assert.equal(
    answerWords(["ship-friday"], group, typed("Old words", "ship-friday"), readAtom),
    "Ship Friday",
  );
  // A pick neither names: no name rather than "No options selected" or a wrong one.
  assert.equal(answerWords(["ship-monday"], group, {}, readAtom), "");
  assert.equal(
    answerWords(["ship-friday", "ship-tuesday"], group, added, readAtom),
    "",
  );
  // An added option is named by the words its row shows, block syntax included.
  assert.equal(answerWords(["ship-monday"], group, typed("---"), readAtom), "---");
  assert.equal(
    answerWords(["ship-monday"], group, typed("# Ship"), readAtom),
    "# Ship",
  );
});
