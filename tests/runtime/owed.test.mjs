/* The passes a publication owes elements run once every listener it reached has heard
   it, in rendered order, before it returns (host/owed.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { owe } from "/runtime/host/owed.js";

const { registry } = documentRuntime;

// Elements standing in the body in the order given, each with an atom whose listener
// owes the element `pass(index)`, and the order things happen in.
function owers(count, pass) {
  const elements = Array.from({ length: count }, () => document.createElement("p"));
  document.body.append(...elements);
  const atoms = elements.map(() => Atom.make(0));
  /** @type {string[]} */
  const order = [];
  const stops = atoms.map((atom, index) =>
    registry.subscribe(atom, () => {
      order.push(`heard ${index}`);
      owe(elements[index], () => pass(index, { elements, order }));
    }),
  );
  const stop = () => {
    for (const unsubscribe of stops) unsubscribe();
    for (const element of elements) element.remove();
  };
  return { elements, atoms, order, stop };
}

test("a pass a listener owes runs after every listener of its publication, before it returns", () => {
  const { atoms, order, stop } = owers(2, (index, { order }) =>
    order.push(`pass ${index}`),
  );
  try {
    // Each listener owes a pass, so whichever hears the publication first owes one
    // that waits for the other.
    Atom.batch(() => {
      for (const atom of atoms) registry.set(atom, 1);
    });
    assert.deepEqual(order, ["heard 0", "heard 1", "pass 0", "pass 1"]);
  } finally {
    stop();
  }
});

test("the passes a publication owes run in rendered order, a parent before what it holds", () => {
  const { elements, atoms, order, stop } = owers(2, (index, { order }) =>
    order.push(`pass ${index}`),
  );
  // The second element holds the first, so it is set first, though its atom moves last.
  elements[1].append(elements[0]);
  try {
    Atom.batch(() => {
      for (const atom of atoms) registry.set(atom, 1);
    });
    assert.deepEqual(order, ["heard 0", "heard 1", "pass 1", "pass 0"]);
  } finally {
    stop();
  }
});

test("a pass that a pass owes runs once that pass returns, before the publication does", () => {
  const { atoms, order, stop } = owers(1, (_index, { elements, order }) => {
    order.push("pass 0");
    owe(elements[0], () => order.push("owed pass"));
    order.push("pass 0 returns");
  });
  try {
    registry.set(atoms[0], 1);
    assert.deepEqual(order, ["heard 0", "pass 0", "pass 0 returns", "owed pass"]);
  } finally {
    stop();
  }
});
