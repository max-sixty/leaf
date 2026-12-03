/* The passes a publication owes elements run once every listener it reached has heard
   it, in rendered order, before it returns (host/owed.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { owe } from "/runtime/host/owed.js";

test("a pass a listener owes runs after every listener of its publication, before it returns", () => {
  const { registry } = documentRuntime;
  const elements = [document.createElement("p"), document.createElement("p")];
  document.body.append(...elements);
  /** @type {string[]} */
  const order = [];
  // Each listener owes a pass, so whichever hears the publication first owes one that
  // waits for the other.
  const atoms = elements.map(() => Atom.make(0));
  const stops = atoms.map((atom, index) =>
    registry.subscribe(atom, () => {
      order.push(`heard ${index}`);
      owe(elements[index], "host", () => order.push(`pass ${index}`));
    }),
  );
  try {
    Atom.batch(() => {
      for (const atom of atoms) registry.set(atom, 1);
    });
    assert.deepEqual(order, ["heard 0", "heard 1", "pass 0", "pass 1"]);
  } finally {
    for (const stop of stops) stop();
    for (const element of elements) element.remove();
  }
});
